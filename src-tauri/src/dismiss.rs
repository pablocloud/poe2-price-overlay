//! Cierra la ventana con Esc o con un clic fuera de ella mientras el foco lo tiene el juego.
//!
//! La ventana aparece sin quitar el foco, así que ni recibe las teclas ni llega a perderlo.
//! Solo se vigila mientras está a la vista, sin foco y sin fijar: con el foco, de Esc se
//! encarga app.js y del clic fuera, `WindowEvent::Focused(false)`.

use std::sync::atomic::Ordering;

use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut};

use crate::{hide_overlay_now, prefs, Shared};

pub fn escape_shortcut() -> Shortcut {
    Shortcut::new(None, Code::Escape)
}

/// Empieza o deja de vigilar según el estado de la ventana. Se llama cada vez que cambia.
pub fn sync(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let shared = handle.state::<Shared>();
        let armed = shared.shown.load(Ordering::SeqCst)
            && !shared.had_focus.load(Ordering::SeqCst)
            && !shared.smoke_script
            && prefs(&handle).hide_on_blur;
        if shared.dismiss_armed.swap(armed, Ordering::SeqCst) == armed {
            return;
        }
        // Esc es del juego y de las demás apps: se reserva solo mientras hay algo que cerrar.
        let shortcuts = handle.global_shortcut();
        let result = if armed {
            shortcuts.register(escape_shortcut())
        } else if shortcuts.is_registered(escape_shortcut()) {
            shortcuts.unregister(escape_shortcut())
        } else {
            Ok(())
        };
        if let Err(err) = result {
            eprintln!("No se pudo {} Esc: {err}", if armed { "registrar" } else { "liberar" });
        }
        if shared.smoke {
            eprintln!("[smoke] cerrar con Esc o clic fuera={armed}");
        }
    });
}

/// Se ha pulsado Esc o se ha hecho clic fuera.
pub fn dismiss(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if handle.state::<Shared>().dismiss_armed.load(Ordering::SeqCst) {
            hide_overlay_now(&handle);
        }
    });
}

/// macOS avisa de los clics en otras apps, sin pedir permisos (los de esta no llegan aquí).
#[cfg(target_os = "macos")]
pub fn watch_clicks(app: &AppHandle) {
    use objc2_app_kit::{NSEvent, NSEventMask};
    let handle = app.clone();
    let monitor = NSEvent::addGlobalMonitorForEventsMatchingMask_handler(
        NSEventMask::LeftMouseDown | NSEventMask::RightMouseDown,
        &block2::RcBlock::new(move |_| dismiss(&handle)),
    );
    // Dura lo que la app.
    std::mem::forget(monitor);
}

/// Windows y Linux: se mira el estado de los botones, solo mientras hay algo que cerrar.
/// Un gancho global de ratón añadiría latencia a los clics del juego.
#[cfg(not(target_os = "macos"))]
pub fn watch_clicks(app: &AppHandle) {
    use std::time::Duration;
    let app = app.clone();
    std::thread::spawn(move || {
        let Some(mouse) = Mouse::new() else { return };
        let mut was_armed = false;
        let mut was_down = false;
        loop {
            let armed = app.state::<Shared>().dismiss_armed.load(Ordering::SeqCst);
            if armed {
                let down = mouse.is_down();
                // La primera lectura no cuenta: puede ser un clic anterior a la ventana.
                if was_armed && down && !was_down && cursor_outside(&app) {
                    dismiss(&app);
                }
                was_down = down;
            }
            was_armed = armed;
            std::thread::sleep(Duration::from_millis(if armed { 20 } else { 100 }));
        }
    });
}

#[cfg(not(target_os = "macos"))]
fn cursor_outside(app: &AppHandle) -> bool {
    let Some(win) = app.get_webview_window(crate::MAIN) else { return false };
    let (Ok(cursor), Ok(pos), Ok(size)) = (app.cursor_position(), win.outer_position(), win.outer_size()) else {
        return false;
    };
    let (x, y) = (cursor.x as i32 - pos.x, cursor.y as i32 - pos.y);
    x < 0 || y < 0 || x >= size.width as i32 || y >= size.height as i32
}

#[cfg(windows)]
struct Mouse;

#[cfg(windows)]
impl Mouse {
    fn new() -> Option<Self> {
        Some(Self)
    }

    /// Pulsado ahora (bit alto) o desde la lectura anterior (bit bajo: clics muy cortos).
    fn is_down(&self) -> bool {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
        // SAFETY: solo consulta el estado de un botón. Se leen los dos para vaciar su bit bajo.
        let (left, right) = unsafe { (GetAsyncKeyState(VK_LBUTTON as i32), GetAsyncKeyState(VK_RBUTTON as i32)) };
        left != 0 || right != 0
    }
}

#[cfg(target_os = "linux")]
struct Mouse {
    conn: x11rb::rust_connection::RustConnection,
    root: u32,
}

#[cfg(target_os = "linux")]
impl Mouse {
    /// `None` sin servidor X (Wayland puro): allí tampoco hay atajos globales.
    fn new() -> Option<Self> {
        use x11rb::connection::Connection;
        let (conn, screen) = x11rb::connect(None).ok()?;
        let root = conn.setup().roots.get(screen)?.root;
        Some(Self { conn, root })
    }

    fn is_down(&self) -> bool {
        use x11rb::protocol::xproto::{ConnectionExt, KeyButMask};
        self.conn
            .query_pointer(self.root)
            .ok()
            .and_then(|c| c.reply().ok())
            .is_some_and(|r| r.mask.intersects(KeyButMask::BUTTON1 | KeyButMask::BUTTON3))
    }
}
