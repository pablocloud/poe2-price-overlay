//! Segunda pantalla y web de mercado: servidor HTTP mínimo. Con la segunda pantalla escucha en la
//! red local; solo con la web de mercado, únicamente en este equipo (127.0.0.1).
//!
//! Sirve la misma interfaz que la ventana (los archivos de `src/`) en
//! `http://<ip del PC>:<puerto>/<código>/`. El código secreto va en la dirección: sin él no se
//! responde nada. El móvil no habla con GGG: espera novedades (`api/poll`) y pide las búsquedas a
//! la ventana del PC (`api/call`), que decide qué métodos acepta (src/remote.js).
//!
//! No depende de Tauri (recibe dos funciones), así se puede probar con `cargo test`.

use std::collections::{HashMap, VecDeque};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Value};

const MAX_CONNECTIONS: usize = 48;
const MAX_HEAD: u64 = 8 * 1024;
const MAX_BODY: usize = 64 * 1024;
const MAX_PHONES: usize = 16;
const MAX_CALLS: usize = 16;
const KEPT_EVENTS: usize = 64;
const PORT_TRIES: u16 = 10;
/// Un `poll` sin novedades se contesta vacío pasado este tiempo.
const POLL_WAIT: Duration = Duration::from_secs(20);
/// Sin noticias de un móvil durante este tiempo, se da por desconectado (más que POLL_WAIT).
const PHONE_TTL: Duration = Duration::from_secs(25);
/// Cada cuánto se mira si quien espera ha cortado la conexión (pestaña o navegador cerrados de golpe).
const GONE_CHECK: Duration = Duration::from_secs(1);
/// Safari corta una petición a los 60 s.
const CALL_TIMEOUT: Duration = Duration::from_secs(55);
const READ_TIMEOUT: Duration = Duration::from_secs(10);
const WRITE_TIMEOUT: Duration = Duration::from_secs(15);

const CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https://web.poecdn.com; \
connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const EXPIRED: &str = "This link is no longer valid. Scan the QR code in the app settings again.\n\
Este enlace ya no vale. Vuelve a escanear el código QR en los ajustes de la app.\n";

/// Archivo de la interfaz: ruta → (contenido, tipo).
type Assets = dyn Fn(&str) -> Option<(Vec<u8>, String)> + Send + Sync;
/// Pasa una petición del móvil a la ventana: (número, método, argumentos).
type Caller = dyn Fn(u64, String, Value) + Send + Sync;

/// Un móvil, o una pestaña con la web de mercado.
struct Client {
    seen: Instant,
    web: bool,
}

struct State {
    running: bool,
    /// Cambia al parar o arrancar: las esperas del servidor anterior terminan.
    epoch: u64,
    seq: u64,
    events: VecDeque<(u64, Value)>,
    last_item: Option<(u64, Value)>,
    phones: HashMap<String, Client>,
    calls: HashMap<u64, SyncSender<(bool, Value)>>,
    next_call: u64,
}

/// Lo que comparten el servidor y la app: novedades, móviles conectados y peticiones en curso.
pub struct Hub {
    state: Mutex<State>,
    changed: Condvar,
    assets: Box<Assets>,
    caller: Box<Caller>,
}

impl Hub {
    pub fn new(
        assets: impl Fn(&str) -> Option<(Vec<u8>, String)> + Send + Sync + 'static,
        caller: impl Fn(u64, String, Value) + Send + Sync + 'static,
    ) -> Arc<Self> {
        // La numeración empieza en la hora actual: sigue creciendo aunque se reinicie la app,
        // y un móvil que se quedó con un número antiguo no se pierde nada.
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(1);
        Arc::new(Self {
            state: Mutex::new(State {
                running: false,
                epoch: 0,
                seq: now.max(1),
                events: VecDeque::new(),
                last_item: None,
                phones: HashMap::new(),
                calls: HashMap::new(),
                next_call: 1,
            }),
            changed: Condvar::new(),
            assets: Box::new(assets),
            caller: Box::new(caller),
        })
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Novedad para los móviles: 'item', 'loading', 'error' o 'progress'.
    pub fn push(&self, kind: &str, data: Value) {
        let mut st = self.lock();
        st.seq += 1;
        let entry = (st.seq, json!({ "kind": kind, "data": data }));
        if kind == "item" {
            // Lo anterior ya no importa: quien llegue ahora empieza por este objeto.
            st.events.clear();
            st.last_item = Some(entry);
        } else {
            st.events.push_back(entry);
            if st.events.len() > KEPT_EVENTS {
                st.events.pop_front();
            }
        }
        drop(st);
        self.changed.notify_all();
    }

    /// Respuesta de la ventana a una petición del móvil.
    pub fn reply(&self, id: u64, ok: bool, data: Value) {
        if let Some(tx) = self.lock().calls.remove(&id) {
            let _ = tx.try_send((ok, data));
        }
    }

    fn connected(&self, web: bool) -> usize {
        let mut st = self.lock();
        if !st.running {
            return 0;
        }
        st.phones.retain(|_, c| c.seen.elapsed() < PHONE_TTL);
        st.phones.values().filter(|c| c.web == web).count()
    }

    /// Móviles conectados ahora mismo.
    pub fn phones(&self) -> usize {
        self.connected(false)
    }

    /// Pestañas abiertas con la web de mercado.
    pub fn webs(&self) -> usize {
        self.connected(true)
    }

    fn poll(&self, since: u64, phone: &str, web: bool, gone: impl Fn() -> bool) -> Value {
        let arrived = Instant::now();
        let end = arrived + POLL_WAIT;
        let mut st = self.lock();
        let epoch = st.epoch;
        st.phones.retain(|_, c| c.seen.elapsed() < PHONE_TTL);
        if st.phones.contains_key(phone) || st.phones.len() < MAX_PHONES {
            st.phones.insert(phone.to_string(), Client { seen: arrived, web });
        }
        loop {
            let events = st.after(since);
            let left = end.saturating_duration_since(Instant::now());
            // Un móvil recién llegado (since = 0) se contesta al momento, haya objeto o no.
            if !events.is_empty() || since == 0 || left.is_zero() || !st.running || st.epoch != epoch {
                // Si entretanto se ha despedido (`bye`), no se le vuelve a apuntar.
                if let Some(client) = st.phones.get_mut(phone) {
                    client.seen = Instant::now();
                }
                return json!({ "seq": st.seq, "events": events });
            }
            if gone() {
                // Salvo que haya vuelto a conectarse mientras tanto.
                if st.phones.get(phone).is_some_and(|c| c.seen == arrived) {
                    st.phones.remove(phone);
                }
                return Value::Null;
            }
            st = self.changed.wait_timeout(st, left.min(GONE_CHECK)).unwrap_or_else(|e| e.into_inner()).0;
        }
    }

    fn call(&self, method: String, args: Value) -> Option<(bool, Value)> {
        let (tx, rx) = sync_channel(1);
        let id = {
            let mut st = self.lock();
            if !st.running || st.calls.len() >= MAX_CALLS {
                return None;
            }
            let id = st.next_call;
            st.next_call += 1;
            st.calls.insert(id, tx);
            id
        };
        (self.caller)(id, method, args);
        let answer = rx.recv_timeout(CALL_TIMEOUT).ok();
        self.lock().calls.remove(&id);
        answer
    }

    fn start(&self) -> u64 {
        let mut st = self.lock();
        st.running = true;
        st.epoch += 1;
        st.epoch
    }

    fn stop(&self) {
        let mut st = self.lock();
        st.running = false;
        st.epoch += 1;
        st.phones.clear();
        st.calls.clear(); // las peticiones en espera terminan ya
        drop(st);
        self.changed.notify_all();
    }

    fn current(&self, epoch: u64) -> bool {
        let st = self.lock();
        st.running && st.epoch == epoch
    }
}

impl State {
    /// Novedades posteriores a `since`. Si hay un objeto más nuevo, se empieza por él.
    fn after(&self, since: u64) -> Vec<Value> {
        let item = self.last_item.iter().filter(|(seq, _)| *seq > since);
        let rest = self.events.iter().filter(|(seq, _)| *seq > since && (since > 0 || self.last_item.is_some()));
        item.chain(rest).map(|(_, event)| event.clone()).collect()
    }
}

// ---------- Servidor ----------

/// ¿Ha cerrado la conexión el otro lado?
fn hung_up(stream: &TcpStream) -> bool {
    if stream.set_nonblocking(true).is_err() {
        return false;
    }
    let peeked = stream.peek(&mut [0]);
    let _ = stream.set_nonblocking(false);
    match peeked {
        Ok(n) => n == 0,
        Err(e) => e.kind() != io::ErrorKind::WouldBlock,
    }
}

pub struct Server {
    hub: Arc<Hub>,
    pub code: String,
    pub port: u16,
    /// ¿Escucha en la red local, o solo en este equipo?
    pub lan: bool,
    thread: Option<JoinHandle<()>>,
}

pub fn valid_code(code: &str) -> bool {
    (12..=64).contains(&code.len()) && code.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

/// Abre el puerto en todas las redes (`lan`) o solo en este equipo.
fn listen(port: u16, lan: bool) -> io::Result<TcpListener> {
    let address = if lan { Ipv4Addr::UNSPECIFIED } else { Ipv4Addr::LOCALHOST };
    let open = |port: u16| {
        // macOS deja abrir 0.0.0.0 aunque otro programa ya escuche en 127.0.0.1 con el mismo puerto
        // (y al revés), y las conexiones de este equipo irían al otro. Si alguien contesta, está ocupado.
        if port != 0 && knock(port).is_ok() {
            return Err(io::Error::from(io::ErrorKind::AddrInUse));
        }
        TcpListener::bind((address, port))
    };
    let mut listener = open(port);
    for next in (1..PORT_TRIES).filter_map(|i| port.checked_add(i)) {
        if listener.is_ok() || port == 0 {
            break;
        }
        listener = open(next);
    }
    listener
}

/// Conexión a un puerto de este equipo.
fn knock(port: u16) -> io::Result<TcpStream> {
    TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, port)), Duration::from_millis(300))
}

impl Server {
    /// Escucha en `port` o, si está ocupado, en uno de los siguientes.
    pub fn start(hub: Arc<Hub>, code: &str, port: u16, lan: bool) -> io::Result<Self> {
        if !valid_code(code) {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "código no válido"));
        }
        let listener = listen(port, lan)?;
        let port = listener.local_addr()?.port();
        let epoch = hub.start();
        let (accept_hub, accept_code) = (hub.clone(), code.to_string());
        let thread = std::thread::Builder::new()
            .name("segunda-pantalla".into())
            .spawn(move || accept(listener, accept_hub, epoch, accept_code))?;
        Ok(Self { hub, code: code.to_string(), port, lan, thread: Some(thread) })
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.hub.stop();
        // Despierta al hilo que espera conexiones para que vea que hay que terminar, y lo espera: así
        // el puerto ya está libre si se vuelve a encender enseguida. Como mucho 1 s, por si la
        // conexión le llega a otro programa.
        let _ = knock(self.port);
        let end = Instant::now() + Duration::from_secs(1);
        while self.thread.as_ref().is_some_and(|t| !t.is_finished()) && Instant::now() < end {
            std::thread::sleep(Duration::from_millis(5));
        }
        if let Some(thread) = self.thread.take().filter(|t| t.is_finished()) {
            let _ = thread.join();
        }
    }
}

/// Descuenta la conexión al terminar su hilo, acabe como acabe.
struct Slot(Arc<AtomicUsize>);
impl Drop for Slot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

fn accept(listener: TcpListener, hub: Arc<Hub>, epoch: u64, code: String) {
    let open = Arc::new(AtomicUsize::new(0));
    let failing = AtomicBool::new(false);
    for stream in listener.incoming() {
        if !hub.current(epoch) {
            return;
        }
        let Ok(stream) = stream else {
            // Sin descriptores libres, por ejemplo: se espera un poco en vez de girar en vacío.
            if !failing.swap(true, Ordering::Relaxed) {
                eprintln!("segunda pantalla: no se pueden aceptar conexiones");
            }
            std::thread::sleep(Duration::from_millis(200));
            continue;
        };
        failing.store(false, Ordering::Relaxed);
        if open.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
            open.fetch_sub(1, Ordering::SeqCst);
            continue;
        }
        let slot = Slot(open.clone());
        let (hub, code) = (hub.clone(), code.clone());
        let _ = std::thread::Builder::new().spawn(move || {
            let _slot = slot;
            let _ = serve(stream, &hub, &code);
        });
    }
}

/// Solo equipos de la red local (o este mismo).
fn is_local(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => ip.is_private() || ip.is_loopback() || ip.is_link_local(),
        IpAddr::V6(ip) => ip.to_ipv4_mapped().is_some_and(|v4| is_local(IpAddr::V4(v4))),
    }
}

struct Request {
    method: String,
    path: String,
    query: String,
    body: Vec<u8>,
}

fn bad(msg: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, msg)
}

fn read_request(stream: &TcpStream) -> io::Result<Request> {
    let mut reader = BufReader::new(stream).take(MAX_HEAD);
    let line = |reader: &mut io::Take<BufReader<&TcpStream>>| -> io::Result<String> {
        let mut buf = Vec::new();
        reader.read_until(b'\n', &mut buf)?;
        if buf.pop() != Some(b'\n') {
            return Err(bad("cabecera incompleta o demasiado larga"));
        }
        if buf.last() == Some(&b'\r') {
            buf.pop();
        }
        String::from_utf8(buf).map_err(|_| bad("cabecera no válida"))
    };
    let first = line(&mut reader)?;
    let mut parts = first.split(' ');
    let (Some(method), Some(target), Some(version)) = (parts.next(), parts.next(), parts.next()) else {
        return Err(bad("petición no válida"));
    };
    if !version.starts_with("HTTP/1.") {
        return Err(bad("versión no válida"));
    }
    let mut length = 0usize;
    loop {
        let header = line(&mut reader)?;
        if header.is_empty() {
            break;
        }
        let Some((name, value)) = header.split_once(':') else { return Err(bad("cabecera no válida")) };
        if name.eq_ignore_ascii_case("content-length") {
            length = value.trim().parse().map_err(|_| bad("longitud no válida"))?;
        } else if name.eq_ignore_ascii_case("transfer-encoding") {
            return Err(bad("codificación no admitida"));
        }
    }
    if length > MAX_BODY {
        return Err(bad("cuerpo demasiado grande"));
    }
    reader.set_limit(length as u64);
    let mut body = Vec::with_capacity(length);
    reader.read_to_end(&mut body)?;
    if body.len() != length {
        return Err(bad("cuerpo incompleto"));
    }
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    Ok(Request { method: method.into(), path: path.into(), query: query.into(), body })
}

fn respond(mut stream: &TcpStream, status: &str, kind: &str, extra: &str, body: &[u8]) -> io::Result<()> {
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\
         X-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nCross-Origin-Resource-Policy: same-origin\r\n\
         {extra}\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(body)?;
    stream.flush()?;
    stream.shutdown(Shutdown::Write)
}

fn respond_json(stream: &TcpStream, status: &str, body: &Value) -> io::Result<()> {
    respond(stream, status, "application/json", "Cache-Control: no-store\r\n", body.to_string().as_bytes())
}

/// Compara sin revelar por el tiempo cuántos caracteres coinciden.
fn same_code(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn param<'a>(query: &'a str, name: &str) -> Option<&'a str> {
    query.split('&').find_map(|p| p.split_once('=').filter(|(k, _)| *k == name).map(|(_, v)| v))
}

fn phone_id(query: &str) -> Option<&str> {
    param(query, "c").filter(|c| (1..=32).contains(&c.len()) && c.bytes().all(|b| b.is_ascii_alphanumeric()))
}

fn serve(stream: TcpStream, hub: &Hub, code: &str) -> io::Result<()> {
    if !is_local(stream.peer_addr()?.ip()) {
        return Ok(());
    }
    stream.set_read_timeout(Some(READ_TIMEOUT))?;
    stream.set_write_timeout(Some(WRITE_TIMEOUT))?;
    let _ = stream.set_nodelay(true);
    let text = "text/plain; charset=utf-8";
    let request = match read_request(&stream) {
        Ok(r) => r,
        Err(e) if e.kind() == io::ErrorKind::InvalidData => {
            return respond(&stream, "400 Bad Request", text, "", b"");
        }
        Err(e) => return Err(e),
    };

    let mut parts = request.path.trim_start_matches('/').splitn(2, '/');
    if !same_code(parts.next().unwrap_or(""), code) {
        return respond(&stream, "404 Not Found", text, "Cache-Control: no-store\r\n", EXPIRED.as_bytes());
    }
    let not_found = || respond(&stream, "404 Not Found", text, "Cache-Control: no-store\r\n", b"");
    match (request.method.as_str(), parts.next().unwrap_or("")) {
        ("GET", "") => {
            let location = format!("Location: /{code}/renderer/index.html\r\nCache-Control: no-store\r\n");
            respond(&stream, "302 Found", text, &location, b"")
        }
        ("GET", "api/poll") => {
            let since = param(&request.query, "since").and_then(|s| s.parse().ok()).unwrap_or(0);
            let Some(phone) = phone_id(&request.query) else { return not_found() };
            let web = param(&request.query, "k") == Some("web");
            respond_json(&stream, "200 OK", &hub.poll(since, phone, web, || hung_up(&stream)))
        }
        ("POST", "api/bye") => {
            if let Some(phone) = phone_id(&request.query) {
                hub.lock().phones.remove(phone);
            }
            respond(&stream, "204 No Content", text, "", b"")
        }
        ("POST", "api/call") => {
            let Ok(Value::Object(mut body)) = serde_json::from_slice::<Value>(&request.body) else {
                return respond(&stream, "400 Bad Request", text, "", b"");
            };
            let Some(Value::String(method)) = body.remove("method") else {
                return respond(&stream, "400 Bad Request", text, "", b"");
            };
            match hub.call(method, body.remove("args").unwrap_or_default()) {
                Some((ok, data)) => respond_json(&stream, "200 OK", &json!({ "ok": ok, "data": data })),
                None => respond_json(&stream, "503 Service Unavailable", &json!({ "ok": false })),
            }
        }
        ("GET", path) if is_asset_path(path) => match (hub.assets)(path) {
            Some((bytes, kind)) => {
                let extra = format!("Cache-Control: no-cache\r\nContent-Security-Policy: {CSP}\r\n");
                respond(&stream, "200 OK", &kind, &extra, &bytes)
            }
            None => not_found(),
        },
        _ => not_found(),
    }
}

/// Rutas de archivos sin sorpresas: ni «..», ni barras invertidas, ni caracteres codificados.
fn is_asset_path(path: &str) -> bool {
    !path.starts_with("api/")
        && path.split('/').all(|part| {
            !part.is_empty()
                && !part.starts_with('.')
                && part.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
        })
}

// ---------- Dirección del PC en la red ----------

/// Redes de máquinas virtuales, contenedores y VPN: el móvil no llega por ellas.
const VIRTUAL: [&str; 17] = [
    "docker", "br-", "bridge", "veth", "vethernet", "virbr", "vmnet", "vmware", "vboxnet", "virtualbox", "utun", "tun",
    "tap", "wg", "zt", "zerotier", "tailscale",
];

fn is_virtual(name: &str) -> bool {
    let name = name.to_lowercase();
    VIRTUAL.iter().any(|v| name.starts_with(v))
}

/// Dirección con la que el sistema saldría a internet (UDP: no se envía nada).
fn default_route() -> Option<Ipv4Addr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?;
    match socket.local_addr().ok()?.ip() {
        IpAddr::V4(ip) => Some(ip),
        IpAddr::V6(_) => None,
    }
}

/// Ordena las direcciones candidatas: la más probable, primero. (nombre, dirección, punto a punto)
fn rank_addresses(found: Vec<(String, Ipv4Addr, bool)>, default: Option<Ipv4Addr>) -> Vec<Ipv4Addr> {
    let mut list: Vec<(bool, bool, u8, Ipv4Addr)> = found
        .into_iter()
        .filter(|(_, ip, _)| ip.is_private())
        .map(|(name, ip, p2p)| {
            let class = match ip.octets()[0] {
                192 => 0,
                10 => 1,
                _ => 2, // 172.16–31: casi siempre Docker o WSL
            };
            (p2p || is_virtual(&name), Some(ip) != default, class, ip)
        })
        .collect();
    list.sort();
    list.dedup();
    // Las virtuales solo se ofrecen si no hay otra cosa.
    let real = list.iter().any(|(virt, ..)| !virt);
    list.into_iter().filter(|(virt, ..)| !(real && *virt)).map(|(.., ip)| ip).collect()
}

pub fn addresses() -> Vec<Ipv4Addr> {
    let found = if_addrs::get_if_addrs().unwrap_or_default();
    let found = found.into_iter().filter_map(|i| match i.ip() {
        IpAddr::V4(ip) => Some((i.name.clone(), ip, i.is_p2p())),
        IpAddr::V6(_) => None,
    });
    rank_addresses(found.collect(), default_route())
}

// ---------- Código QR ----------

/// `cells`: una letra por módulo, fila a fila ('1' = oscuro).
#[derive(Serialize)]
pub struct Qr {
    pub size: i32,
    pub cells: String,
}

pub fn qr(text: &str) -> Option<Qr> {
    let code = qrcodegen::QrCode::encode_text(text, qrcodegen::QrCodeEcc::Medium).ok()?;
    let size = code.size();
    let cells = (0..size).flat_map(|y| (0..size).map(move |x| (x, y)));
    Some(Qr { size, cells: cells.map(|(x, y)| if code.get_module(x, y) { '1' } else { '0' }).collect() })
}

#[cfg(test)]
mod tests {
    use super::*;

    const CODE: &str = "abcdefgh2345";

    fn hub() -> Arc<Hub> {
        // La «ventana» de las pruebas repite el método; con "silencio" no contesta.
        let slot: Arc<Mutex<Option<Arc<Hub>>>> = Arc::default();
        let answer = slot.clone();
        let hub = Hub::new(
            |path| (path == "renderer/index.html").then(|| (b"<h1>hola</h1>".to_vec(), "text/html".into())),
            move |id, method, args| {
                let hub = answer.lock().unwrap().clone().unwrap();
                std::thread::spawn(move || hub.reply(id, method != "falla", json!({ "method": method, "args": args })));
            },
        );
        *slot.lock().unwrap() = Some(hub.clone());
        hub
    }

    fn raw(port: u16, request: &str) -> String {
        let mut s = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        s.write_all(request.as_bytes()).unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        out
    }
    fn get(port: u16, path: &str) -> String {
        raw(port, &format!("GET {path} HTTP/1.1\r\nHost: x\r\n\r\n"))
    }
    fn post(port: u16, path: &str, body: &str) -> String {
        raw(port, &format!("POST {path} HTTP/1.1\r\nHost: x\r\nContent-Length: {}\r\n\r\n{body}", body.len()))
    }
    fn body(response: &str) -> Value {
        serde_json::from_str(response.split_once("\r\n\r\n").unwrap().1).unwrap()
    }

    #[test]
    fn sin_el_codigo_no_se_sirve_nada() {
        let hub = hub();
        let s = Server::start(hub.clone(), CODE, 0, true).unwrap();
        hub.push("item", json!({ "id": "secreto" }));
        for path in ["/", "/renderer/index.html", "/api/poll?since=0&c=a", "/abcdefgh2346/api/poll?since=0&c=a", "/abcdefgh234/"] {
            let r = get(s.port, path);
            assert!(r.starts_with("HTTP/1.1 404"), "{path}: {r}");
            assert!(!r.contains("secreto") && !r.contains("hola"));
        }
        assert!(get(s.port, &format!("/{CODE}/")).contains(&format!("Location: /{CODE}/renderer/index.html")));
        let page = get(s.port, &format!("/{CODE}/renderer/index.html"));
        assert!(page.starts_with("HTTP/1.1 200") && page.contains("hola") && page.contains("Content-Security-Policy"));
    }

    #[test]
    fn rutas_y_peticiones_malas() {
        let s = Server::start(hub(), CODE, 0, true).unwrap();
        for path in ["../lib.rs", "renderer/../../x", "%2e%2e/x", "renderer//index.html", ".git/config", "a\\b", "api/otra"] {
            assert!(get(s.port, &format!("/{CODE}/{path}")).starts_with("HTTP/1.1 404"), "{path}");
        }
        assert!(raw(s.port, "basura\r\n\r\n").starts_with("HTTP/1.1 400"));
        assert!(raw(s.port, "\u{0}\u{1}\n").starts_with("HTTP/1.1 400"));
        assert!(raw(s.port, "POST / HTTP/1.1\r\nContent-Length: 99999999\r\n\r\n").starts_with("HTTP/1.1 400"));
        assert!(raw(s.port, "POST / HTTP/1.1\r\nContent-Length: -1\r\n\r\n").starts_with("HTTP/1.1 400"));
        assert!(raw(s.port, "POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n").starts_with("HTTP/1.1 400"));
        let long = format!("GET /{} HTTP/1.1\r\n\r\n", "a".repeat(MAX_HEAD as usize + 10));
        assert!(!raw(s.port, &long).starts_with("HTTP/1.1 200"));
        // Y después de todo eso sigue funcionando.
        assert!(get(s.port, &format!("/{CODE}/renderer/index.html")).starts_with("HTTP/1.1 200"));
    }

    #[test]
    fn el_movil_recibe_el_ultimo_objeto_y_las_novedades() {
        let hub = hub();
        hub.push("item", json!({ "id": "a" }));
        hub.push("item", json!({ "id": "b" }));
        hub.push("loading", json!({ "message": "…" }));
        let s = Server::start(hub.clone(), CODE, 0, true).unwrap();
        assert_eq!(hub.phones(), 0);
        let first = body(&get(s.port, &format!("/{CODE}/api/poll?since=0&c=movil1")));
        let kinds: Vec<_> = first["events"].as_array().unwrap().iter().map(|e| e["kind"].as_str().unwrap()).collect();
        assert_eq!(kinds, ["item", "loading"]);
        assert_eq!(first["events"][0]["data"]["id"], "b");
        assert_eq!(hub.phones(), 1);

        // Espera hasta que se copia otro objeto.
        let later = hub.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            later.push("item", json!({ "id": "c" }));
        });
        let start = Instant::now();
        let next = body(&get(s.port, &format!("/{CODE}/api/poll?since={}&c=movil1", first["seq"])));
        assert!(start.elapsed() >= Duration::from_millis(250));
        assert_eq!(next["events"].as_array().unwrap().len(), 1);
        assert_eq!(next["events"][0]["data"]["id"], "c");

        assert!(post(s.port, &format!("/{CODE}/api/bye?c=movil1"), "").starts_with("HTTP/1.1 204"));
        assert_eq!(hub.phones(), 0);
    }

    #[test]
    fn la_web_de_mercado_se_cuenta_aparte_y_puede_ser_solo_local() {
        let hub = hub();
        // Puerto fuera del rango que el sistema reparte a las demás pruebas.
        let s = Server::start(hub.clone(), CODE, 42731, false).unwrap();
        get(s.port, &format!("/{CODE}/api/poll?since=0&c=web1&k=web"));
        assert_eq!((hub.phones(), hub.webs()), (0, 1));
        get(s.port, &format!("/{CODE}/api/poll?since=0&c=movil1"));
        assert_eq!((hub.phones(), hub.webs()), (1, 1));
        post(s.port, &format!("/{CODE}/api/bye?c=web1"), "");
        assert_eq!((hub.phones(), hub.webs()), (1, 0));
        // Sin segunda pantalla no se escucha en las direcciones de la red.
        assert!(listen(42751, false).unwrap().local_addr().unwrap().ip().is_loopback());
        assert!(listen(42751, true).unwrap().local_addr().unwrap().ip().is_unspecified());
    }

    #[test]
    fn si_se_corta_la_conexion_se_nota_enseguida() {
        let hub = hub();
        let s = Server::start(hub.clone(), CODE, 0, true).unwrap();
        let since = body(&get(s.port, &format!("/{CODE}/api/poll?since=0&c=web1&k=web")))["seq"].clone();
        let wait = || {
            let mut c = TcpStream::connect(("127.0.0.1", s.port)).unwrap();
            write!(c, "GET /{CODE}/api/poll?since={since}&c=web1&k=web HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
            std::thread::sleep(Duration::from_millis(150));
            c
        };
        // Corta y vuelve a conectarse (recargar): sigue contando.
        drop(wait());
        let open = wait();
        std::thread::sleep(GONE_CHECK * 2);
        assert_eq!(hub.webs(), 1);
        drop(open);
        std::thread::sleep(GONE_CHECK * 2);
        assert_eq!(hub.webs(), 0);
    }

    #[test]
    fn otro_programa_en_el_mismo_puerto() {
        let other = listen(42771, false).unwrap();
        let port = other.local_addr().unwrap().port();
        // En la red local se elige el siguiente puerto, aunque macOS dejaría abrir el mismo.
        let s = Server::start(hub(), CODE, port, true).unwrap();
        assert_ne!(s.port, port);
        // Y apagar no se queda esperando si el aviso le llega a otro.
        let mut s = s;
        s.port = port;
        let start = Instant::now();
        drop(s);
        assert!(start.elapsed() < Duration::from_secs(3));
    }

    #[test]
    fn sin_objeto_todavia_contesta_al_momento_y_con_numero() {
        let hub = hub();
        let s = Server::start(hub, CODE, 0, true).unwrap();
        let r = body(&get(s.port, &format!("/{CODE}/api/poll?since=0&c=x")));
        assert_eq!(r["events"], json!([]));
        assert!(r["seq"].as_u64().unwrap() > 0); // con 0 el móvil preguntaría sin parar
    }

    #[test]
    fn las_llamadas_llegan_a_la_ventana_y_vuelven() {
        let s = Server::start(hub(), CODE, 0, true).unwrap();
        let url = format!("/{CODE}/api/call");
        let r = body(&post(s.port, &url, r#"{"method":"search","args":[{"min":"ñ"}]}"#));
        assert_eq!(r, json!({ "ok": true, "data": { "method": "search", "args": [{ "min": "ñ" }] } }));
        assert_eq!(body(&post(s.port, &url, r#"{"method":"falla"}"#))["ok"], false);
        assert!(post(s.port, &url, "[1]").starts_with("HTTP/1.1 400"));
        assert!(post(s.port, &url, "{").starts_with("HTTP/1.1 400"));
    }

    #[test]
    fn al_apagarla_se_cortan_las_esperas_y_se_libera_el_puerto() {
        let hub = hub();
        let s = Server::start(hub.clone(), CODE, 0, true).unwrap();
        let port = s.port;
        let seq = body(&get(port, &format!("/{CODE}/api/poll?since=0&c=x")))["seq"].clone();
        let waiting = std::thread::spawn(move || {
            let start = Instant::now();
            get(port, &format!("/{CODE}/api/poll?since={seq}&c=x"));
            start.elapsed()
        });
        std::thread::sleep(Duration::from_millis(200));
        drop(s);
        assert!(waiting.join().unwrap() < Duration::from_secs(3));
        assert_eq!(hub.phones(), 0);
        // Con otro código en el mismo puerto, el enlace antiguo deja de valer.
        let again = Server::start(hub, "zzzzzzzz9999", port, true).unwrap();
        assert_eq!(again.port, port);
        assert!(get(port, &format!("/{CODE}/")).starts_with("HTTP/1.1 404"));
        assert!(get(port, "/zzzzzzzz9999/").starts_with("HTTP/1.1 302"));
    }

    #[test]
    fn si_el_puerto_esta_ocupado_usa_otro() {
        let busy = TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0)).unwrap();
        let port = busy.local_addr().unwrap().port();
        if port > u16::MAX - PORT_TRIES {
            return;
        }
        let s = Server::start(hub(), CODE, port, true).unwrap();
        assert_ne!(s.port, port);
    }

    #[test]
    fn solo_red_local() {
        for ip in ["192.168.1.20", "10.0.0.3", "172.16.4.4", "127.0.0.1", "169.254.1.1"] {
            assert!(is_local(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["8.8.8.8", "172.32.0.1", "198.18.0.1", "2001:db8::1"] {
            assert!(!is_local(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn elige_la_direccion_de_la_wifi() {
        let ip = |s: &str| s.parse::<Ipv4Addr>().unwrap();
        let found = vec![
            ("utun5".to_string(), ip("198.18.0.1"), true),
            ("docker0".to_string(), ip("172.17.0.1"), false),
            ("eth0".to_string(), ip("10.0.0.5"), false),
            ("en0".to_string(), ip("192.168.1.50"), false),
        ];
        assert_eq!(rank_addresses(found.clone(), None), [ip("192.168.1.50"), ip("10.0.0.5")]);
        assert_eq!(rank_addresses(found.clone(), Some(ip("10.0.0.5"))), [ip("10.0.0.5"), ip("192.168.1.50")]);
        // Si solo hay redes virtuales, mejor eso que nada.
        assert_eq!(rank_addresses(found[..2].to_vec(), None), [ip("172.17.0.1")]);
    }

    #[test]
    fn qr_de_la_direccion() {
        let code = qr(&format!("http://192.168.100.196:41780/{CODE}/")).unwrap();
        assert_eq!(code.cells.len() as i32, code.size * code.size);
        assert!(code.cells.starts_with("1111111")); // esquina de posición
    }
}
