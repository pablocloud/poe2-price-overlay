//! Parte nativa de POE2 Price Overlay: ventana superpuesta, bandeja, atajo global
//! y vigilancia del portapapeles. La lógica de precios vive en JavaScript
//! (src/renderer/backend.js) y se comunica con esto mediante comandos y eventos.

mod dismiss;
mod remote;

use std::net::Ipv4Addr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::image::Image;
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::window::Color;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent, Wry,
};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

const MAIN: &str = "main";
const TRAY: &str = "main";
const CLIPBOARD_POLL: Duration = Duration::from_millis(250);
/// Al salir la ventana, el juego puede recuperar el foco enseguida: en ese rato perderlo no la cierra.
const BLUR_GRACE: Duration = Duration::from_millis(500);

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
struct Bounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

/// Preferencias que la parte en JavaScript envía con `set_prefs`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Prefs {
    focus_on_show: bool,
    position_fixed: bool,
    bounds: Option<Bounds>,
    restore_clipboard: bool,
    hide_on_blur: bool,
    /// Con un móvil conectado, al copiar un objeto no se abre la ventana en el PC.
    phone_only: bool,
    /// Con la web de mercado abierta, tampoco: el objeto se busca allí.
    market_only: bool,
}

impl Default for Prefs {
    fn default() -> Self {
        Self {
            focus_on_show: false,
            position_fixed: false,
            bounds: None,
            restore_clipboard: true,
            hide_on_blur: true,
            phone_only: false,
            market_only: true,
        }
    }
}

struct Shared {
    prefs: Mutex<Prefs>,
    /// La ventana se oculta al perder el foco solo si llegó a tenerlo.
    had_focus: AtomicBool,
    /// Cuándo salió por última vez (BLUR_GRACE).
    shown_at: Mutex<Option<Instant>>,
    /// La ventana está a la vista (en Linux, `is_visible` tarda en enterarse).
    shown: AtomicBool,
    /// Esc o un clic fuera la cierran aunque el foco lo tenga el juego (dismiss.rs).
    dismiss_armed: AtomicBool,
    /// Modo prueba (POE2_OVERLAY_SMOKE): carpeta de datos aparte, sin instancia única
    /// y con registro por la terminal. "1" ejecuta la prueba de extremo a extremo
    /// (sin portapapeles); "watch" vigila el portapapeles como en uso normal.
    smoke: bool,
    smoke_script: bool,
}

/// Segunda pantalla: el servidor, si está encendida, y lo que se envía a los móviles.
struct Remote {
    hub: Arc<remote::Hub>,
    server: Mutex<Option<remote::Server>>,
}

fn prefs(app: &AppHandle) -> Prefs {
    app.state::<Shared>().prefs.lock().unwrap().clone()
}

fn looks_like_item(text: &str) -> bool {
    let first = text.trim_start().lines().next().unwrap_or("");
    ["Item Class:", "Rarity:", "Clase de objeto:", "Rareza:"]
        .iter()
        .any(|p| first.starts_with(p))
}

// ---------- Ventana ----------

fn show_overlay(app: &AppHandle, focus: bool) {
    let handle = app.clone();
    // Las operaciones de ventana (y de AppKit en macOS) van en el hilo principal.
    let _ = app.run_on_main_thread(move || show_overlay_main(&handle, focus));
}

fn show_overlay_main(app: &AppHandle, focus: bool) {
    let Some(win) = app.get_webview_window(MAIN) else { return };
    // Minimizada (Windows la sigue dando por visible) o fuera de las pantallas (se ha quitado un
    // monitor) no se ve: se vuelve a sacar como si estuviera oculta.
    let visible = win.is_visible().unwrap_or(false);
    let minimized = visible && win.is_minimized().unwrap_or(false);
    let in_view = visible && !minimized && window_bounds(&win).is_none_or(|b| bounds_visible(app, &b));
    if minimized {
        let _ = win.hide();
        let _ = win.unminimize();
    }
    if !in_view {
        position_window(app, &win, &prefs(app));
        *app.state::<Shared>().shown_at.lock().unwrap() = Some(Instant::now());
    }
    if focus {
        let _ = win.show();
        let _ = win.set_focus();
    } else if !visible || minimized {
        show_without_focus(&win);
    }
    // También si ya estaba: el juego u otra ventana puede haberse puesto delante.
    raise(&win);
    app.state::<Shared>().shown.store(true, Ordering::SeqCst);
    dismiss::sync(app);
    if app.state::<Shared>().smoke {
        let pos = win.outer_position().map(|p| (p.x, p.y)).unwrap_or_default();
        eprintln!(
            "[smoke] ventana visible={} enfocada={} posición={:?}",
            win.is_visible().unwrap_or(false),
            win.is_focused().unwrap_or(false),
            pos
        );
    }
}

fn hide_overlay_now(app: &AppHandle) {
    let shared = app.state::<Shared>();
    shared.had_focus.store(false, Ordering::SeqCst);
    shared.shown.store(false, Ordering::SeqCst);
    if let Some(win) = app.get_webview_window(MAIN) {
        let _ = win.hide();
    }
    dismiss::sync(app);
}

fn toggle_overlay(app: &AppHandle) {
    let visible = app
        .get_webview_window(MAIN)
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    if visible {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || hide_overlay_now(&handle));
    } else {
        show_overlay(app, true);
    }
}

fn window_bounds(win: &WebviewWindow) -> Option<Bounds> {
    let (pos, size) = (win.outer_position().ok()?, win.outer_size().ok()?);
    Some(Bounds { x: pos.x, y: pos.y, width: size.width, height: size.height })
}

/// Minimizada, Windows da un tamaño diminuto: no hay que recordarlo ni volver a usarlo.
fn usable_size(b: &Bounds) -> bool {
    b.width >= 200 && b.height >= 200
}

fn bounds_visible(app: &AppHandle, b: &Bounds) -> bool {
    if !usable_size(b) {
        return false;
    }
    let Ok(monitors) = app.available_monitors() else { return false };
    monitors.iter().any(|m| {
        let a = m.work_area();
        let (ax, ay) = (a.position.x, a.position.y);
        let (aw, ah) = (a.size.width as i32, a.size.height as i32);
        b.x < ax + aw - 50
            && b.x + b.width as i32 > ax + 50
            && b.y < ay + ah - 50
            && b.y + b.height as i32 > ay + 50
    })
}

/// Junto al cursor (a la derecha si cabe; si no, a la izquierda), o donde la dejaste.
fn position_window(app: &AppHandle, win: &WebviewWindow, prefs: &Prefs) {
    if prefs.position_fixed {
        if let Some(b) = prefs.bounds {
            if bounds_visible(app, &b) {
                let _ = win.set_size(PhysicalSize::new(b.width, b.height));
                let _ = win.set_position(PhysicalPosition::new(b.x, b.y));
                return;
            }
        }
    }
    // Si no se sabe dónde está el cursor, en la pantalla principal: que salga siempre a la vista.
    let cursor = app.cursor_position().ok();
    let monitor = cursor
        .and_then(|c| app.monitor_from_point(c.x, c.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())
        .or_else(|| app.available_monitors().ok()?.into_iter().next());
    let Some(monitor) = monitor else { return };
    let area = monitor.work_area();
    let cursor = cursor.unwrap_or(PhysicalPosition::new(area.position.x as f64, area.position.y as f64));
    let scale = monitor.scale_factor();
    let size = win.outer_size().unwrap_or(PhysicalSize::new(500, 720));
    let (w, h) = (size.width as i32, size.height as i32);
    let (ax, ay) = (area.position.x, area.position.y);
    let (aw, ah) = (area.size.width as i32, area.size.height as i32);
    let (cx, cy) = (cursor.x as i32, cursor.y as i32);
    let margin = (24.0 * scale) as i32;

    let mut x = cx + margin;
    if x + w > ax + aw {
        x = cx - w - margin;
    }
    let x = x.clamp(ax, (ax + aw - w).max(ax));
    let y = (cy - (80.0 * scale) as i32).clamp(ay, (ay + ah - h).max(ay));
    let _ = win.set_position(PhysicalPosition::new(x, y));
}

#[cfg(target_os = "macos")]
fn ns_window(win: &WebviewWindow) -> Option<&objc2_app_kit::NSWindow> {
    let ptr = win.ns_window().ok()?;
    // SAFETY: Tauri devuelve el NSWindow de esta ventana, que vive mientras exista `win`.
    unsafe { (ptr as *const objc2_app_kit::NSWindow).as_ref() }
}

/// macOS: la trae al frente sin hacerla ventana activa, así el juego conserva el foco.
#[cfg(target_os = "macos")]
fn show_without_focus(win: &WebviewWindow) {
    match ns_window(win) {
        Some(ns) => ns.orderFrontRegardless(),
        None => {
            let _ = win.show();
        }
    }
}

/// Windows/Linux: se muestra sin poder recibir el foco y luego se vuelve a permitir,
/// para que el clic del usuario sí la active.
#[cfg(not(target_os = "macos"))]
fn show_without_focus(win: &WebviewWindow) {
    let _ = win.set_focusable(false);
    let _ = win.show();
    let _ = win.set_focusable(true);
}

/// La pone delante sin darle el foco.
#[cfg(target_os = "macos")]
fn raise(win: &WebviewWindow) {
    if let Some(ns) = ns_window(win) {
        ns.orderFrontRegardless();
    }
}

/// Windows: «siempre encima» no basta si otra ventana que también lo está se pone delante, y
/// `set_always_on_top` no hace nada si ya lo estaba.
#[cfg(windows)]
fn raise(win: &WebviewWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE};
    if let Ok(hwnd) = win.hwnd() {
        // SAFETY: es la ventana de Tauri, que vive mientras exista `win`; solo cambia su orden.
        unsafe { SetWindowPos(hwnd.0 as _, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE) };
    }
}

#[cfg(target_os = "linux")]
fn raise(win: &WebviewWindow) {
    let _ = win.set_always_on_top(true);
}

/// macOS: por encima de juegos a pantalla completa y en todos los escritorios.
#[cfg(target_os = "macos")]
fn setup_overlay_level(win: &WebviewWindow) {
    use objc2_app_kit::{NSScreenSaverWindowLevel, NSWindowCollectionBehavior};
    if let Some(ns) = ns_window(win) {
        ns.setLevel(NSScreenSaverWindowLevel);
        ns.setCollectionBehavior(
            ns.collectionBehavior()
                | NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::FullScreenAuxiliary,
        );
    }
}

#[cfg(not(target_os = "macos"))]
fn setup_overlay_level(_win: &WebviewWindow) {}

fn create_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let win = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("renderer/index.html".into()))
        .title("POE2 Price Overlay")
        .inner_size(500.0, 720.0)
        .min_inner_size(380.0, 360.0)
        .visible(false)
        .focused(false)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(true)
        .maximizable(false)
        .minimizable(false)
        .visible_on_all_workspaces(true)
        .background_color(Color(0x15, 0x12, 0x0e, 0xff))
        // Con la ventana oculta, las búsquedas que pide el móvil no pueden quedarse dormidas.
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .build()?;
    setup_overlay_level(&win);

    let handle = app.clone();
    win.on_window_event(move |event| {
        let shared = handle.state::<Shared>();
        match event {
            WindowEvent::Focused(true) => {
                shared.had_focus.store(true, Ordering::SeqCst);
                dismiss::sync(&handle);
            }
            WindowEvent::Focused(false) => {
                if shared.had_focus.load(Ordering::SeqCst) && prefs(&handle).hide_on_blur {
                    let just_shown = shared.shown_at.lock().unwrap().is_some_and(|t| t.elapsed() < BLUR_GRACE);
                    if just_shown {
                        // El juego ha recuperado el foco: se queda, y se cierra con Esc o un clic fuera.
                        shared.had_focus.store(false, Ordering::SeqCst);
                        dismiss::sync(&handle);
                    } else {
                        hide_overlay_now(&handle);
                    }
                }
            }
            WindowEvent::Moved(_) | WindowEvent::Resized(_) => remember_bounds(&handle),
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                hide_overlay_now(&handle);
            }
            _ => {}
        }
    });
    Ok(win)
}

/// Guarda tamaño y posición (JavaScript los persiste en config.json).
fn remember_bounds(app: &AppHandle) {
    let Some(win) = app.get_webview_window(MAIN) else { return };
    if !win.is_visible().unwrap_or(false) || win.is_minimized().unwrap_or(false) {
        return;
    }
    let Some(bounds) = window_bounds(&win).filter(usable_size) else { return };
    app.state::<Shared>().prefs.lock().unwrap().bounds = Some(bounds);
    let _ = app.emit_to(MAIN, "bounds-changed", bounds);
}

// ---------- Portapapeles ----------

/// Cuando el juego copia un objeto: muestra la ventana y se lo pasa a JavaScript.
/// Con restore_clipboard devuelve al portapapeles lo que había antes; así, volver a
/// copiar el mismo objeto cambia otra vez el portapapeles y se detecta.
fn start_clipboard_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        let read = |app: &AppHandle| app.clipboard().read_text().unwrap_or_default();
        let mut last = read(&app);
        let mut last_plain = if looks_like_item(&last) { String::new() } else { last.clone() };
        loop {
            std::thread::sleep(CLIPBOARD_POLL);
            let text = read(&app);
            if text == last {
                continue;
            }
            if !looks_like_item(&text) {
                last = text.clone();
                last_plain = text;
                continue;
            }
            let p = prefs(&app);
            if p.restore_clipboard {
                let _ = if last_plain.is_empty() {
                    app.clipboard().clear()
                } else {
                    app.clipboard().write_text(last_plain.clone())
                };
                last = read(&app);
            } else {
                last = text.clone();
            }
            if app.state::<Shared>().smoke {
                eprintln!("[smoke] objeto copiado; portapapeles restaurado={}", p.restore_clipboard);
            }
            item_copied(&app, text);
        }
    });
}

/// Si al copiar un objeto se abre la ventana, según las webs de mercado y los móviles conectados.
fn opens_window(p: &Prefs, webs: usize, phones: usize) -> bool {
    !(p.market_only && webs > 0) && !(p.phone_only && phones > 0)
}

fn item_copied(app: &AppHandle, text: String) {
    let p = prefs(app);
    let hub = &app.state::<Remote>().hub;
    if opens_window(&p, hub.webs(), hub.phones()) {
        show_overlay(app, p.focus_on_show);
    }
    let _ = app.emit_to(MAIN, "item-copied", text);
}

// ---------- Bandeja ----------

fn tray_menu(app: &AppHandle, show: &str, market: &str, quit: &str) -> tauri::Result<Menu<Wry>> {
    let show = MenuItem::with_id(app, "show", show, true, None::<&str>)?;
    let market = MenuItem::with_id(app, "market", market, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", quit, true, None::<&str>)?;
    Menu::with_items(app, &[&show, &market, &PredefinedMenuItem::separator(app)?, &quit])
}

fn create_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = tray_menu(app, "Show (Alt+Shift+P)", "Market (Alt+Shift+Y)", "Quit")?;
    let mut builder = TrayIconBuilder::with_id(TRAY)
        .tooltip("POE2 Price Overlay")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_overlay(app, true),
            "market" => ask_market(app),
            "quit" => app.exit(0),
            _ => {}
        });
    // macOS: silueta monocroma que se adapta a la barra de menú clara u oscura.
    #[cfg(target_os = "macos")]
    {
        builder = builder
            .icon(Image::from_bytes(include_bytes!("../icons/tray-template.png"))?)
            .icon_as_template(true);
    }
    #[cfg(not(target_os = "macos"))]
    {
        builder = builder.icon(Image::from_bytes(include_bytes!("../icons/tray.png"))?);
    }
    builder.build(app)?;
    Ok(())
}

// ---------- Comandos para JavaScript ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    os: &'static str,
    version: String,
    smoke: bool,
    smoke_script: bool,
    /// "1": prueba completa; "update": actualización; "phone": segunda pantalla (ver smoke.js).
    smoke_mode: String,
}

#[tauri::command]
fn app_info(app: AppHandle, shared: State<Shared>) -> AppInfo {
    if shared.smoke {
        eprintln!("[smoke] la ventana ha cargado");
    }
    AppInfo {
        os: std::env::consts::OS,
        version: app.package_info().version.to_string(),
        smoke: shared.smoke,
        smoke_script: shared.smoke_script,
        smoke_mode: std::env::var("POE2_OVERLAY_SMOKE").unwrap_or_default(),
    }
}

#[tauri::command]
fn set_prefs(app: AppHandle, shared: State<Shared>, prefs: Prefs) {
    let apply_size = prefs.bounds.filter(usable_size);
    *shared.prefs.lock().unwrap() = prefs;
    dismiss::sync(&app);
    // El tamaño guardado se aplica ya (la posición, al mostrarla).
    if let (Some(b), Some(win)) = (apply_size, app.get_webview_window(MAIN)) {
        if !win.is_visible().unwrap_or(false) {
            let _ = win.set_size(PhysicalSize::new(b.width, b.height));
        }
    }
}

#[tauri::command]
fn set_tray_labels(app: AppHandle, show: String, market: String, quit: String, tooltip: String) -> Result<(), String> {
    let tray = app.tray_by_id(TRAY).ok_or("sin bandeja")?;
    let menu = tray_menu(&app, &show, &market, &quit).map_err(|e| e.to_string())?;
    tray.set_menu(Some(menu)).map_err(|e| e.to_string())?;
    tray.set_tooltip(Some(tooltip)).map_err(|e| e.to_string())
}

#[tauri::command]
fn hide_overlay(app: AppHandle) {
    hide_overlay_now(&app);
}

/// La enseña con el foco: el resumen de novedades al reabrirse tras actualizarse.
#[tauri::command]
fn open_overlay(app: AppHandle) {
    show_overlay(&app, true);
}

/// Copia un texto (el nombre de Discord). En las pruebas no se toca el portapapeles.
#[tauri::command]
fn copy_text(app: AppHandle, shared: State<Shared>, text: String) -> Result<(), String> {
    if shared.smoke {
        return Ok(());
    }
    app.clipboard().write_text(text).map_err(|e| e.to_string())
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

// ---------- Segunda pantalla (remote.rs) ----------

fn remote_hub(app: &AppHandle) -> Arc<remote::Hub> {
    let (assets, window) = (app.clone(), app.clone());
    remote::Hub::new(
        move |path| assets.asset_resolver().get(path.to_string()).map(|a| (a.bytes, a.mime_type)),
        move |id, method, args| {
            let _ = window.emit_to(MAIN, "remote-call", serde_json::json!({ "id": id, "method": method, "args": args }));
        },
    )
}

#[derive(Serialize)]
struct RemoteInfo {
    /// 0 si está apagada.
    port: u16,
    addresses: Vec<Ipv4Addr>,
    phones: usize,
    /// Pestañas abiertas con la web de mercado.
    webs: usize,
}

#[tauri::command(async)]
fn remote_info(remote: State<Remote>) -> RemoteInfo {
    let (port, lan) = remote.server.lock().unwrap().as_ref().map_or((0, false), |s| (s.port, s.lan));
    let addresses = if lan { remote::addresses() } else { Vec::new() };
    RemoteInfo { port, addresses, phones: remote.hub.phones(), webs: remote.hub.webs() }
}

/// Enciende el servidor: en la red local (`lan`, segunda pantalla) o solo en este equipo (web de mercado).
/// Si cambia algo se reinicia; con otro código, los enlaces anteriores dejan de valer.
#[tauri::command(async)]
fn remote_start(remote: State<Remote>, code: String, port: u16, lan: bool) -> Result<RemoteInfo, String> {
    {
        let mut server = remote.server.lock().unwrap();
        if !server.as_ref().is_some_and(|s| s.code == code && s.lan == lan) {
            *server = None; // libera el puerto antes de volver a escuchar
            *server = Some(remote::Server::start(remote.hub.clone(), &code, port, lan).map_err(|e| e.to_string())?);
        }
    }
    Ok(remote_info(remote))
}

#[tauri::command(async)]
fn remote_stop(remote: State<Remote>) {
    *remote.server.lock().unwrap() = None;
}

#[tauri::command]
fn remote_push(remote: State<Remote>, kind: String, data: serde_json::Value) {
    remote.hub.push(&kind, data);
}

#[tauri::command]
fn remote_reply(remote: State<Remote>, id: u64, ok: bool, data: serde_json::Value) {
    remote.hub.reply(id, ok, data);
}

/// Abre la web de mercado en el navegador (en las pruebas solo devuelve la dirección).
#[tauri::command(async)]
fn market_open(app: AppHandle, remote: State<Remote>, shared: State<Shared>) -> Result<String, String> {
    let url = match remote.server.lock().unwrap().as_ref() {
        Some(s) => format!("http://127.0.0.1:{}/{}/market/index.html#app", s.port, s.code),
        None => return Err("servidor apagado".into()),
    };
    if !shared.smoke {
        app.opener().open_url(&url, None::<&str>).map_err(|e| e.to_string())?;
    }
    Ok(url)
}

/// Atajo o bandeja: JavaScript enciende el servidor si hace falta y llama a `market_open`.
fn ask_market(app: &AppHandle) {
    let _ = app.emit_to(MAIN, "open-market", ());
}

#[tauri::command]
fn remote_qr(text: String) -> Option<remote::Qr> {
    remote::qr(&text)
}

/// Con POE2_OVERLAY_SMOKE_LOG, las líneas de la prueba también se añaden a ese archivo: tras
/// actualizarse, macOS reinicia la app con LaunchServices y su salida ya no llega a la terminal.
fn smoke_file_line(line: &str) {
    if let Ok(path) = std::env::var("POE2_OVERLAY_SMOKE_LOG") {
        use std::io::Write;
        if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
            let _ = writeln!(file, "{line}");
        }
    }
}

/// En las pruebas, como si el juego hubiera copiado un objeto (sin tocar el portapapeles).
#[tauri::command]
fn smoke_copy(app: AppHandle, shared: State<Shared>, text: String) {
    if shared.smoke {
        item_copied(&app, text);
    }
}

/// En las pruebas, saca la ventana de las pantallas (`lose`) o dice si está a la vista.
#[tauri::command]
fn smoke_in_view(app: AppHandle, shared: State<Shared>, lose: bool) -> bool {
    let Some(win) = app.get_webview_window(MAIN) else { return false };
    if shared.smoke && lose {
        let _ = win.set_position(PhysicalPosition::new(-30000, -30000));
    }
    win.is_visible().unwrap_or(false) && window_bounds(&win).is_some_and(|b| bounds_visible(&app, &b))
}

/// En las pruebas, como si se hubiera pulsado Alt+Shift+Y. Dice si el atajo está registrado.
#[tauri::command]
fn smoke_market(app: AppHandle, shared: State<Shared>) -> bool {
    if shared.smoke {
        ask_market(&app);
    }
    app.global_shortcut().is_registered(market_shortcut())
}

/// Fin de la prueba de extremo a extremo: imprime el informe y sale con su resultado.
#[tauri::command]
fn smoke_done(app: AppHandle, shared: State<Shared>, report: String, ok: bool) {
    if shared.smoke {
        println!("{report}");
        smoke_file_line(&report);
        app.exit(if ok { 0 } else { 1 });
    }
}

/// Errores de JavaScript durante la prueba de extremo a extremo.
#[tauri::command]
fn smoke_log(shared: State<Shared>, msg: String) {
    if shared.smoke {
        eprintln!("[js] {msg}");
        smoke_file_line(&format!("[js] {msg}"));
    }
}

// ---------- Atajos ----------

/// Muestra u oculta la ventana.
fn toggle_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), Code::KeyP)
}

/// Abre la web de mercado. La Y es la única letra que PoE2 no usa por defecto, y Alt+Shift+Y
/// tampoco es un atajo de los navegadores.
fn market_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), Code::KeyY)
}

// ---------- Arranque ----------

pub fn run() {
    let smoke_var = std::env::var("POE2_OVERLAY_SMOKE").unwrap_or_default();
    let smoke = !smoke_var.is_empty();
    // "1": prueba completa; "update": comprueba e instala una actualización (scripts/test-update.sh);
    // "phone" y "phone-manual": segunda pantalla (scripts/smoke-phone.js); "market" y
    // "market-manual": web de mercado (scripts/smoke-market.js).
    let smoke_script = matches!(smoke_var.as_str(), "1" | "update" | "phone" | "phone-manual" | "market" | "market-manual");
    let mut builder = tauri::Builder::default();
    if !smoke {
        // Una sola instancia: abrirla otra vez solo muestra la ventana.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| show_overlay(app, true)));
    }
    builder
        .manage(Shared {
            prefs: Mutex::new(Prefs::default()),
            had_focus: AtomicBool::new(false),
            shown_at: Mutex::new(None),
            shown: AtomicBool::new(false),
            dismiss_armed: AtomicBool::new(false),
            smoke,
            smoke_script,
        })
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        // Actualizaciones firmadas desde GitHub Releases (plugins.updater en tauri.conf.json).
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        if *shortcut == market_shortcut() {
                            ask_market(app);
                        } else if *shortcut == dismiss::escape_shortcut() {
                            dismiss::dismiss(app);
                        } else {
                            toggle_overlay(app);
                        }
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            app_info,
            set_prefs,
            set_tray_labels,
            hide_overlay,
            open_overlay,
            copy_text,
            quit_app,
            remote_info,
            remote_start,
            remote_stop,
            remote_push,
            remote_reply,
            remote_qr,
            market_open,
            smoke_done,
            smoke_copy,
            smoke_in_view,
            smoke_market,
            smoke_log
        ])
        .setup(move |app| {
            // macOS: sin icono en el Dock, solo en la barra de menú.
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let handle = app.handle().clone();
            app.manage(Remote { hub: remote_hub(&handle), server: Mutex::new(None) });
            create_window(&handle)?;
            create_tray(&handle)?;
            for (name, shortcut) in [("Alt+Shift+P", toggle_shortcut()), ("Alt+Shift+Y", market_shortcut())] {
                if let Err(err) = handle.global_shortcut().register(shortcut) {
                    eprintln!("No se pudo registrar {name}: {err}");
                }
            }
            if smoke_script {
                // Visible (sin quitar el foco): macOS frena los temporizadores de las ventanas ocultas.
                show_overlay(&handle, false);
            } else {
                dismiss::watch_clicks(&handle);
                start_clipboard_watcher(handle);
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error al arrancar la app");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cuando_se_abre_la_ventana_al_copiar() {
        let mut p = Prefs::default();
        assert!(opens_window(&p, 0, 0));
        assert!(opens_window(&p, 0, 1)); // con el móvil también, salvo que se pida lo contrario
        assert!(!opens_window(&p, 1, 0));
        p.phone_only = true;
        assert!(!opens_window(&p, 0, 1));
        assert!(opens_window(&p, 0, 0)); // sin móviles conectados, vuelve a salir
        p.market_only = false;
        assert!(opens_window(&p, 1, 0));
        assert!(!opens_window(&p, 1, 1));
        p.phone_only = false;
        assert!(opens_window(&p, 1, 1));
    }

    #[test]
    fn no_se_recuerda_el_tamano_de_una_ventana_minimizada() {
        assert!(!usable_size(&Bounds { x: -32000, y: -32000, width: 160, height: 28 }));
        assert!(!usable_size(&Bounds { x: 0, y: 0, width: 0, height: 0 }));
        assert!(usable_size(&Bounds { x: 0, y: 0, width: 380, height: 360 }));
    }
}
