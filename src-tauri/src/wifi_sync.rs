//! Sincronización entre dispositivos de la misma red WiFi, solo con la biblioteca estándar:
//! un servidor HTTP/1.1 mínimo protegido con PIN y el cliente que descarga de él.

use crate::commands::RuntimeState;
use crate::db;
use crate::models::{
    BackupData, ImportSummary, RemoteManifest, RemoteManifestTrack, WifiSyncPullResult,
    WifiSyncStatus,
};
use crate::scanner;
use rusqlite::Connection;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::hash::{BuildHasher, Hasher};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream, ToSocketAddrs, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicUsize, Ordering},
};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const DEFAULT_PORT: u16 = 47821;
const APP_NAME: &str = "Helio";
const SYNC_FOLDER: &str = "WiFi-Sync";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(6);
const IO_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_CONNECTIONS: usize = 16;
const MAX_HEADER_BYTES: u64 = 16 * 1024;
const MAX_JSON_BYTES: u64 = 64 * 1024 * 1024;
/// Tras varios PIN incorrectos seguidos, esa IP queda bloqueada un rato: un PIN de
/// 4 dígitos se adivinaría en segundos si se pudiera probar sin límite.
const MAX_PIN_FAILURES: u32 = 8;
const PIN_LOCKOUT: Duration = Duration::from_secs(60);

type SharedState = Arc<Mutex<RuntimeState>>;

// ---------------------------------------------------------------- Servidor

struct Running {
    stop: Arc<AtomicBool>,
    port: u16,
    pin: String,
    handle: JoinHandle<()>,
}

#[derive(Default)]
pub struct WifiSyncServer {
    running: Option<Running>,
}

struct Context {
    state: SharedState,
    pin: String,
    stop: Arc<AtomicBool>,
    connections: AtomicUsize,
    failures: Mutex<HashMap<IpAddr, (u32, Instant)>>,
}

impl WifiSyncServer {
    /// Si ya está encendido devuelve el estado actual sin cambiar el PIN.
    pub fn start(&mut self, state: SharedState) -> Result<WifiSyncStatus, String> {
        self.start_on(
            state,
            &[
                SocketAddr::from((Ipv4Addr::UNSPECIFIED, DEFAULT_PORT)),
                SocketAddr::from((Ipv4Addr::UNSPECIFIED, 0)),
            ],
        )
    }

    fn start_on(&mut self, state: SharedState, addrs: &[SocketAddr]) -> Result<WifiSyncStatus, String> {
        if self.running.is_none() {
            let fail = |e: io::Error| format!("No se pudo iniciar la sincronización WiFi: {e}");
            let listener = TcpListener::bind(addrs).map_err(fail)?;
            let port = listener.local_addr().map_err(fail)?.port();
            let stop = Arc::new(AtomicBool::new(false));
            let pin = generate_pin();
            let ctx = Arc::new(Context {
                state,
                pin: pin.clone(),
                stop: stop.clone(),
                connections: AtomicUsize::new(0),
                failures: Mutex::new(HashMap::new()),
            });
            let handle = thread::Builder::new()
                .name("helio-wifi-sync".into())
                .spawn(move || accept_loop(&listener, &ctx))
                .map_err(fail)?;
            self.running = Some(Running {
                stop,
                port,
                pin,
                handle,
            });
        }
        Ok(self.status())
    }

    pub fn stop(&mut self) -> WifiSyncStatus {
        if let Some(running) = self.running.take() {
            running.stop.store(true, Ordering::SeqCst);
            // Conexión vacía para que `accept()` despierte y vea la señal.
            let wake = SocketAddr::from((Ipv4Addr::LOCALHOST, running.port));
            if TcpStream::connect_timeout(&wake, Duration::from_secs(2)).is_ok() {
                let _ = running.handle.join();
            }
        }
        self.status()
    }

    pub fn status(&self) -> WifiSyncStatus {
        match &self.running {
            Some(r) => {
                // Se recalcula cada vez: el dispositivo puede cambiar de red.
                let ip = local_ipv4().to_string();
                WifiSyncStatus {
                    running: true,
                    url: Some(format!("http://{ip}:{}", r.port)),
                    ip: Some(ip),
                    port: Some(r.port),
                    pin: Some(r.pin.clone()),
                }
            }
            None => WifiSyncStatus {
                running: false,
                url: None,
                ip: None,
                port: None,
                pin: None,
            },
        }
    }
}

impl Drop for WifiSyncServer {
    fn drop(&mut self) {
        self.stop();
    }
}

/// IPv4 de la red local. `connect` en UDP no envía nada: solo elige la interfaz de salida.
fn local_ipv4() -> Ipv4Addr {
    UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0))
        .and_then(|s| {
            s.connect("8.8.8.8:80")?;
            s.local_addr()
        })
        .ok()
        .and_then(|a| match a.ip() {
            IpAddr::V4(ip) if !ip.is_unspecified() => Some(ip),
            _ => None,
        })
        .unwrap_or(Ipv4Addr::LOCALHOST)
}

fn generate_pin() -> String {
    // `RandomState` se siembra con aleatoriedad del sistema; la hora y el proceso solo se suman.
    let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    hasher.write_u128(nanos);
    hasher.write_u32(std::process::id());
    format!("{:04}", hasher.finish() % 10_000)
}

fn accept_loop(listener: &TcpListener, ctx: &Arc<Context>) {
    for stream in listener.incoming() {
        if ctx.stop.load(Ordering::SeqCst) {
            break;
        }
        let Ok(stream) = stream else {
            // Evita girar en vacío si el sistema se queda sin descriptores.
            thread::sleep(Duration::from_millis(50));
            continue;
        };
        if ctx.connections.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
            ctx.connections.fetch_sub(1, Ordering::SeqCst);
            continue;
        }
        let worker = ctx.clone();
        let spawned = thread::Builder::new()
            .name("helio-wifi-client".into())
            .spawn(move || {
                let _ = handle_connection(stream, &worker);
                worker.connections.fetch_sub(1, Ordering::SeqCst);
            });
        if spawned.is_err() {
            ctx.connections.fetch_sub(1, Ordering::SeqCst);
        }
    }
}

/// Error HTTP con un mensaje para mostrar.
struct HttpError(u16, String);

impl HttpError {
    fn new(status: u16, message: &str) -> Self {
        Self(status, message.to_owned())
    }
}

enum Reply {
    Json(String),
    File(File, u64),
}

fn handle_connection(stream: TcpStream, ctx: &Context) -> io::Result<()> {
    stream.set_read_timeout(Some(IO_TIMEOUT))?;
    stream.set_write_timeout(Some(IO_TIMEOUT))?;
    let peer = stream.peer_addr()?.ip();
    let mut out = stream.try_clone()?;
    let mut reader = BufReader::new(stream);
    match respond(&mut reader, ctx, peer) {
        Ok(Reply::Json(body)) => write_json(&mut out, 200, &body)?,
        Ok(Reply::File(file, len)) => {
            write_head(&mut out, 200, "application/octet-stream", len)?;
            let mut file = file.take(len);
            let mut buf = vec![0u8; 64 * 1024];
            while !ctx.stop.load(Ordering::SeqCst) {
                let n = file.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                out.write_all(&buf[..n])?;
            }
        }
        Err(HttpError(status, message)) => {
            let body = serde_json::json!({ "error": message }).to_string();
            write_json(&mut out, status, &body)?;
        }
    }
    out.flush()?;
    out.shutdown(Shutdown::Write)
}

fn write_json(out: &mut TcpStream, status: u16, body: &str) -> io::Result<()> {
    write_head(out, status, "application/json; charset=utf-8", body.len() as u64)?;
    out.write_all(body.as_bytes())
}

fn write_head(out: &mut TcpStream, status: u16, kind: &str, len: u64) -> io::Result<()> {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        411 => "Length Required",
        413 => "Payload Too Large",
        503 => "Service Unavailable",
        _ => "Internal Server Error",
    };
    out.write_all(
        format!(
            "HTTP/1.1 {status} {reason}\r\nContent-Type: {kind}\r\nContent-Length: {len}\r\n\
             Cache-Control: no-store\r\nConnection: close\r\n\r\n"
        )
        .as_bytes(),
    )
}

/// Primera línea y `Content-Length` (si viene) de una petición o respuesta.
fn read_head(reader: &mut impl BufRead) -> io::Result<(String, Option<u64>)> {
    let invalid = |m: &str| io::Error::new(io::ErrorKind::InvalidData, m.to_owned());
    let mut limited = reader.take(MAX_HEADER_BYTES);
    let mut first = String::new();
    limited.read_line(&mut first)?;
    if !first.ends_with('\n') {
        return Err(invalid("cabecera incompleta"));
    }
    let mut length = None;
    loop {
        let mut line = String::new();
        limited.read_line(&mut line)?;
        if !line.ends_with('\n') {
            return Err(invalid("cabecera incompleta"));
        }
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':')
            && name.trim().eq_ignore_ascii_case("content-length")
        {
            length = Some(value.trim().parse().map_err(|_| invalid("Content-Length"))?);
        }
    }
    Ok((first.trim_end().to_owned(), length))
}

fn respond(reader: &mut impl BufRead, ctx: &Context, peer: IpAddr) -> Result<Reply, HttpError> {
    let bad_request = || HttpError::new(400, "Petición no válida.");
    let (line, length) = read_head(reader).map_err(|_| bad_request())?;
    let mut parts = line.split(' ');
    let (Some(method), Some(target)) = (parts.next(), parts.next()) else {
        return Err(bad_request());
    };
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let pin = query
        .split('&')
        .find_map(|p| p.strip_prefix("pin="))
        .unwrap_or("");
    check_pin(ctx, peer, pin)?;

    match (method, path) {
        ("GET", "/api/manifest") => {
            let tracks = with_library(ctx, |conn, _| db::manifest_tracks(conn))?;
            to_json(&RemoteManifest {
                app: APP_NAME.into(),
                version: env!("CARGO_PKG_VERSION").into(),
                track_count: tracks.len(),
                tracks,
            })
        }
        ("GET", "/api/backup") => to_json(&with_library(ctx, |conn, _| db::export_backup(conn))?),
        ("POST", "/api/backup") => {
            let length = length.ok_or_else(|| HttpError::new(411, "Falta Content-Length."))?;
            if length > MAX_JSON_BYTES {
                return Err(HttpError::new(413, "El respaldo es demasiado grande."));
            }
            let body = read_exact_body(reader, length).map_err(|_| bad_request())?;
            let data: BackupData = serde_json::from_slice(&body)
                .map_err(|_| HttpError::new(400, "El respaldo recibido no es válido."))?;
            to_json(&with_library(ctx, |conn, _| merge_backup(conn, data))?)
        }
        ("GET", _) if path.starts_with("/api/file/") => {
            let not_found = || HttpError::new(404, "No se encontró la canción.");
            let id: i64 = path["/api/file/".len()..].parse().map_err(|_| not_found())?;
            // El candado se suelta antes de enviar: una descarga lenta no bloquea la app.
            let file_path = with_library(ctx, |conn, root| {
                Ok(db::track_relative_path(conn, id)?.map(|rel| join_relative(root, &rel)))
            })?
            .ok_or_else(not_found)?;
            let file = File::open(file_path).map_err(|_| not_found())?;
            let len = file.metadata().map_err(|_| not_found())?.len();
            Ok(Reply::File(file, len))
        }
        (_, "/api/manifest" | "/api/backup") => Err(HttpError::new(405, "Método no permitido.")),
        _ => Err(HttpError::new(404, "Ruta no encontrada.")),
    }
}

fn check_pin(ctx: &Context, peer: IpAddr, pin: &str) -> Result<(), HttpError> {
    let mut failures = ctx
        .failures
        .lock()
        .map_err(|_| HttpError::new(500, "Error interno."))?;
    if let Some((count, last)) = failures.get(&peer).copied()
        && count >= MAX_PIN_FAILURES
    {
        if last.elapsed() < PIN_LOCKOUT {
            return Err(HttpError::new(
                403,
                "Demasiados intentos con un PIN incorrecto. Espera un minuto.",
            ));
        }
        failures.remove(&peer);
    }
    if pin == ctx.pin {
        failures.remove(&peer);
        return Ok(());
    }
    let entry = failures.entry(peer).or_insert((0, Instant::now()));
    *entry = (entry.0 + 1, Instant::now());
    Err(HttpError::new(403, "PIN incorrecto."))
}

fn with_library<T>(
    ctx: &Context,
    f: impl FnOnce(&mut Connection, &Path) -> Result<T, String>,
) -> Result<T, HttpError> {
    let mut state = ctx
        .state
        .lock()
        .map_err(|_| HttpError::new(500, "Error interno."))?;
    let RuntimeState { folder, conn } = &mut *state;
    let (Some(folder), Some(conn)) = (folder, conn) else {
        return Err(HttpError::new(
            503,
            "El otro dispositivo todavía no tiene una biblioteca abierta.",
        ));
    };
    f(conn, folder).map_err(|e| HttpError(500, e))
}

fn to_json<T: serde::Serialize>(value: &T) -> Result<Reply, HttpError> {
    serde_json::to_string(value)
        .map(Reply::Json)
        .map_err(|_| HttpError::new(500, "No se pudo preparar la respuesta."))
}

fn read_exact_body(reader: &mut impl Read, length: u64) -> io::Result<Vec<u8>> {
    let mut body = Vec::new();
    reader.take(length).read_to_end(&mut body)?;
    if body.len() as u64 != length {
        return Err(io::ErrorKind::UnexpectedEof.into());
    }
    Ok(body)
}

fn join_relative(root: &Path, relative: &str) -> PathBuf {
    root.join(relative.replace('/', std::path::MAIN_SEPARATOR_STR))
}

// ----------------------------------------------------------------- Cliente

struct Peer {
    host: String,
    port: u16,
    pin: String,
}

impl Peer {
    /// Acepta `http://192.168.1.5:47821/`, `192.168.1.5:47821` o solo la IP.
    fn parse(url: &str, pin: &str) -> Result<Self, String> {
        let invalid = || "La dirección del otro dispositivo no es válida.".to_owned();
        let url = url.trim();
        let rest = match url.split_once("://") {
            Some((scheme, rest)) if scheme.eq_ignore_ascii_case("http") => rest,
            Some(_) => return Err(invalid()),
            None => url,
        };
        let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
        let (host, port) = match authority.split_once(':') {
            Some((host, port)) => (host, port.parse().map_err(|_| invalid())?),
            None => (authority, DEFAULT_PORT),
        };
        let valid_host = !host.is_empty()
            && host
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'));
        if !valid_host || port == 0 {
            return Err(invalid());
        }
        let pin = pin.trim();
        if pin.len() != 4 || !pin.chars().all(|c| c.is_ascii_digit()) {
            return Err("El PIN debe tener 4 dígitos.".into());
        }
        Ok(Self {
            host: host.to_owned(),
            port,
            pin: pin.to_owned(),
        })
    }

    /// Hace un GET y devuelve el lector del cuerpo con su longitud.
    fn get(&self, path: &str) -> Result<(BufReader<TcpStream>, u64), String> {
        let offline = |_: io::Error| {
            "No se pudo conectar con el otro dispositivo. Revisa que ambos estén en la misma red WiFi."
                .to_owned()
        };
        let mut last = io::Error::from(io::ErrorKind::NotFound);
        let mut stream = None;
        for addr in (self.host.as_str(), self.port).to_socket_addrs().map_err(offline)? {
            match TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT) {
                Ok(s) => {
                    stream = Some(s);
                    break;
                }
                Err(e) => last = e,
            }
        }
        let Some(mut stream) = stream else {
            return Err(offline(last));
        };
        stream.set_read_timeout(Some(IO_TIMEOUT)).map_err(offline)?;
        stream.set_write_timeout(Some(IO_TIMEOUT)).map_err(offline)?;
        let request = format!(
            "GET {path}?pin={} HTTP/1.1\r\nHost: {}:{}\r\nConnection: close\r\n\r\n",
            self.pin, self.host, self.port
        );
        stream.write_all(request.as_bytes()).map_err(offline)?;

        let unexpected = || "El otro dispositivo respondió algo inesperado.".to_owned();
        let mut reader = BufReader::new(stream);
        let (line, length) = read_head(&mut reader).map_err(|_| unexpected())?;
        let status: u16 = line
            .strip_prefix("HTTP/1.")
            .and_then(|l| l.split(' ').nth(1))
            .and_then(|s| s.parse().ok())
            .ok_or_else(unexpected)?;
        let length = length.ok_or_else(unexpected)?;
        if status != 200 {
            let message = read_exact_body(&mut reader, length.min(MAX_HEADER_BYTES))
                .ok()
                .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
                .and_then(|v| v.get("error")?.as_str().map(str::to_owned));
            return Err(message.unwrap_or_else(unexpected));
        }
        Ok((reader, length))
    }

    fn get_json<T: serde::de::DeserializeOwned>(&self, path: &str) -> Result<T, String> {
        let (mut reader, length) = self.get(path)?;
        if length > MAX_JSON_BYTES {
            return Err("La respuesta del otro dispositivo es demasiado grande.".into());
        }
        let body = read_exact_body(&mut reader, length)
            .map_err(|_| "Se cortó la conexión con el otro dispositivo.".to_owned())?;
        serde_json::from_slice(&body)
            .map_err(|_| "El otro dispositivo respondió algo inesperado.".to_owned())
    }

    /// Descarga a `partial` y solo si llega completo lo mueve a `dest`.
    fn download(&self, id: i64, partial: &Path, dest: &Path) -> Result<(), String> {
        let (reader, length) = self.get(&format!("/api/file/{id}"))?;
        let save = |e: io::Error| format!("No se pudo guardar la canción: {e}");
        let result = (|| {
            for dir in [partial.parent(), dest.parent()].into_iter().flatten() {
                std::fs::create_dir_all(dir).map_err(save)?;
            }
            let mut file = File::create(partial).map_err(save)?;
            let copied = io::copy(&mut reader.take(length), &mut file)
                .map_err(|e| format!("Se interrumpió la descarga: {e}"))?;
            if copied != length {
                return Err("Se interrumpió la descarga de una canción.".to_owned());
            }
            drop(file);
            std::fs::rename(partial, dest).map_err(save)
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(partial);
        }
        result
    }
}

pub fn fetch_remote_manifest(url: &str, pin: &str) -> Result<RemoteManifest, String> {
    Peer::parse(url, pin)?.get_json("/api/manifest")
}

/// Descarga las pistas pedidas a `<carpeta>/WiFi-Sync/<artista>/<disco>/` y, si se pide,
/// combina favoritas, dedicatorias, playlists y marcadores del otro dispositivo.
///
/// `conn` debe ser una conexión propia: la descarga puede durar minutos.
pub fn pull_from_peer(
    url: &str,
    pin: &str,
    track_ids: &[i64],
    sync_backup: bool,
    folder: &Path,
    conn: &mut Connection,
) -> Result<WifiSyncPullResult, String> {
    const MAX_CONSECUTIVE_ERRORS: usize = 3;
    let peer = Peer::parse(url, pin)?;
    let manifest: RemoteManifest = peer.get_json("/api/manifest")?;
    let requested: HashSet<i64> = track_ids.iter().copied().collect();
    let local: HashSet<String> = db::manifest_tracks(conn)?
        .into_iter()
        .map(|t| path_key(&t.relative_path))
        .collect();
    let tmp_dir = folder.join(".reproductor").join("tmp");

    // Ruta en el otro dispositivo -> ruta aquí, para que el respaldo encuentre las pistas.
    let mut renamed: HashMap<String, String> = HashMap::new();
    let mut downloaded = 0usize;
    let mut first_error: Option<String> = None;
    let mut consecutive_errors = 0usize;

    for track in &manifest.tracks {
        // Las rutas peligrosas o que no son audio se ignoran.
        let Some(target) = target_for(folder, track) else {
            continue;
        };
        let wanted = requested.contains(&track.id);
        let same_path = local.contains(&path_key(&track.relative_path));
        if same_path && (!wanted || has_size(&join_relative(folder, &track.relative_path), track.size)) {
            continue; // Ya está en la misma ruta.
        }
        let dest = match target {
            Target::Existing(path) => path,
            Target::New(path) => {
                if !wanted || consecutive_errors >= MAX_CONSECUTIVE_ERRORS {
                    continue;
                }
                let partial = tmp_dir.join(format!("wifi-{}-{}.part", std::process::id(), track.id));
                if let Err(e) = peer.download(track.id, &partial, &path) {
                    first_error.get_or_insert(e);
                    consecutive_errors += 1;
                    continue;
                }
                consecutive_errors = 0;
                downloaded += 1;
                path
            }
        };
        let Some(here) = scanner::relative_path(folder, &dest) else {
            continue;
        };
        if !local.contains(&path_key(&here)) {
            db::upsert_track(conn, &scanner::scan_file(folder, &dest)?)?;
        }
        renamed.insert(path_key(&track.relative_path), here);
    }
    if downloaded == 0
        && let Some(error) = first_error
    {
        return Err(error);
    }

    let mut result = WifiSyncPullResult {
        downloaded_tracks: downloaded,
        imported_meta: 0,
        imported_playlists: 0,
    };
    if sync_backup {
        let mut data: BackupData = peer.get_json("/api/backup")?;
        let translate = |path: &mut String| {
            if let Some(here) = renamed.get(&path_key(path)) {
                path.clone_from(here);
            }
        };
        data.tracks.iter_mut().for_each(|t| translate(&mut t.path));
        data.bookmarks.iter_mut().for_each(|b| translate(&mut b.track_path));
        data.playlists
            .iter_mut()
            .flat_map(|p| p.track_paths.iter_mut())
            .for_each(translate);
        let summary = merge_backup(conn, data)?;
        result.imported_meta = summary.matched_tracks;
        result.imported_playlists = summary.imported_playlists;
    }
    Ok(result)
}

/// `db::import_backup` reemplaza el contenido de las playlists con el mismo nombre. Eso sirve para
/// restaurar un archivo, pero entre dispositivos borraría canciones que el otro no tiene: aquí se
/// conservan las locales y se agregan las nuevas al final.
fn merge_backup(conn: &mut Connection, mut data: BackupData) -> Result<ImportSummary, String> {
    let local_paths: HashSet<String> = db::existing(conn)?
        .into_iter()
        .map(|t| path_key(&t.relative_path))
        .collect();
    data.playlists
        .retain(|p| p.track_paths.iter().any(|t| local_paths.contains(&path_key(t))));
    let mine = db::export_backup(conn)?.playlists;
    for playlist in &mut data.playlists {
        let name = playlist.name.trim();
        if let Some(own) = mine.iter().find(|p| p.name.eq_ignore_ascii_case(name)) {
            let incoming = std::mem::replace(&mut playlist.track_paths, own.track_paths.clone());
            playlist.track_paths.extend(incoming);
        }
    }
    db::import_backup(conn, &data)
}

/// Misma normalización que usa `db::import_backup`.
fn path_key(path: &str) -> String {
    path.replace('\\', "/").to_lowercase()
}

fn has_size(path: &Path, size: u64) -> bool {
    std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() == size)
}

enum Target {
    /// El archivo ya se había descargado antes.
    Existing(PathBuf),
    New(PathBuf),
}

/// Dónde guardar una pista remota, o `None` si su ruta no es de fiar. Nunca se sobrescribe
/// un archivo distinto que ya exista: se busca un nombre libre.
fn target_for(folder: &Path, track: &RemoteManifestTrack) -> Option<Target> {
    let name = safe_file_name(&track.relative_path)?;
    let dir = folder
        .join(SYNC_FOLDER)
        .join(sanitize_component(&track.artist, "Artista desconocido"))
        .join(sanitize_component(&track.album, "Disco desconocido"));
    let (stem, ext) = name.rsplit_once('.')?;
    (1..1000)
        .map(|n| match n {
            1 => dir.join(&name),
            _ => dir.join(format!("{stem} ({n}).{ext}")),
        })
        .find_map(|path| {
            if has_size(&path, track.size) {
                Some(Target::Existing(path))
            } else if path.exists() {
                None
            } else {
                Some(Target::New(path))
            }
        })
}

/// Nombre de archivo seguro a partir de una ruta remota. Rechaza rutas absolutas, con unidad
/// (`C:`), con `..` y lo que no sea audio.
fn safe_file_name(relative_path: &str) -> Option<String> {
    let path = relative_path.replace('\\', "/");
    let bytes = path.as_bytes();
    let has_drive = bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':';
    if path.starts_with('/') || has_drive || path.split('/').any(|c| c.trim() == "..") {
        return None;
    }
    let name = path.rsplit('/').next()?;
    if !scanner::is_audio_path(Path::new(name)) {
        return None;
    }
    let (stem, ext) = name.rsplit_once('.')?;
    Some(format!("{}.{ext}", sanitize_component(stem, "Audio")))
}

/// Convierte un texto en un nombre de carpeta o archivo válido en Windows y Android.
fn sanitize_component(text: &str, fallback: &str) -> String {
    // Android limita los nombres a 255 bytes; se deja margen para sufijos y extensión.
    const MAX_BYTES: usize = 120;
    let mut out = String::new();
    for c in text.trim().trim_start_matches('.').chars() {
        let c = if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '_' } else { c };
        if out.len() + c.len_utf8() > MAX_BYTES {
            break;
        }
        out.push(c);
    }
    let out = out.trim().trim_end_matches(['.', ' ']);
    if out.is_empty() {
        return fallback.to_owned();
    }
    let base = out.split('.').next().unwrap_or("").trim().to_ascii_uppercase();
    let numbered = |prefix: &str| {
        base.strip_prefix(prefix)
            .is_some_and(|n| n.len() == 1 && n.chars().all(|c| c.is_ascii_digit()))
    };
    if matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL") || numbered("COM") || numbered("LPT") {
        return format!("_{out}");
    }
    out.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Device {
        dir: tempfile::TempDir,
        conn: Connection,
    }

    impl Device {
        /// Crea una biblioteca con archivos "de audio" (ilegibles, pero el escáner los acepta).
        fn new(files: &[(&str, &[u8])]) -> Self {
            let dir = tempfile::tempdir().unwrap();
            for (rel, bytes) in files {
                let p = join_relative(dir.path(), rel);
                std::fs::create_dir_all(p.parent().unwrap()).unwrap();
                std::fs::write(p, bytes).unwrap();
            }
            let mut conn = db::open(dir.path()).unwrap();
            let r = scanner::scan(dir.path(), &[]).unwrap();
            db::apply_scan(&mut conn, &r.tracks).unwrap();
            Self { dir, conn }
        }
        fn id(&self, rel: &str) -> i64 {
            self.conn
                .query_row("SELECT id FROM tracks WHERE path=?1", [rel], |r| r.get(0))
                .unwrap()
        }
        fn state(&self) -> SharedState {
            Arc::new(Mutex::new(RuntimeState {
                folder: Some(self.dir.path().to_path_buf()),
                conn: Some(db::open(self.dir.path()).unwrap()),
            }))
        }
    }

    /// Servidor solo en loopback; devuelve también su URL y PIN.
    fn serve(state: SharedState) -> (WifiSyncServer, String, String) {
        let mut server = WifiSyncServer::default();
        let st = server
            .start_on(state, &[SocketAddr::from((Ipv4Addr::LOCALHOST, 0))])
            .unwrap();
        assert!(st.running);
        let url = format!("http://127.0.0.1:{}", st.port.unwrap());
        (server, url, st.pin.unwrap())
    }

    fn other_pin(pin: &str) -> &'static str {
        if pin == "0000" { "1111" } else { "0000" }
    }

    fn raw(url: &str, request: &str) -> String {
        let mut s = TcpStream::connect(url.strip_prefix("http://").unwrap()).unwrap();
        s.write_all(request.as_bytes()).unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).unwrap();
        out
    }

    #[test]
    fn pin_has_four_digits() {
        for _ in 0..50 {
            let pin = generate_pin();
            assert!(pin.len() == 4 && pin.chars().all(|c| c.is_ascii_digit()));
        }
    }

    #[test]
    fn parses_peer_addresses() {
        let ok = |u: &str| Peer::parse(u, " 1234 ").map(|p| (p.host, p.port)).unwrap();
        assert_eq!(ok("http://192.168.1.5:5000/"), ("192.168.1.5".into(), 5000));
        assert_eq!(ok(" 192.168.1.5 "), ("192.168.1.5".into(), DEFAULT_PORT));
        for bad in ["", "https://x", "http://", "a b", "x:0", "x:99999", "x\r\nY: 1", "u@h"] {
            assert!(Peer::parse(bad, "1234").is_err(), "{bad:?}");
        }
        for bad in ["", "123", "12a4", "1&23"] {
            assert!(Peer::parse("x", bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn rejects_dangerous_paths_and_sanitizes_names() {
        for bad in [
            "../x.mp3",
            "a/../../x.mp3",
            r"a\..\x.mp3",
            "/etc/x.mp3",
            r"\\srv\x.mp3",
            "C:/x.mp3",
            "c:x.mp3",
            "a/x.exe",
            "a/.mp3",
            "",
        ] {
            assert_eq!(safe_file_name(bad), None, "{bad:?}");
        }
        assert_eq!(safe_file_name("Rock/01. Canción ñ.mp3").as_deref(), Some("01. Canción ñ.mp3"));
        assert_eq!(safe_file_name("a/b:c?.MP3").as_deref(), Some("b_c_.MP3"));
        assert_eq!(sanitize_component("AC/DC", "x"), "AC_DC");
        assert_eq!(sanitize_component("..", "x"), "x");
        assert_eq!(sanitize_component("  Fin... ", "x"), "Fin");
        assert_eq!(sanitize_component("nul", "x"), "_nul");
        assert_eq!(sanitize_component("Com1.a", "x"), "_Com1.a");
        assert_eq!(sanitize_component("Común", "x"), "Común");
        assert!(sanitize_component(&"ñ".repeat(500), "x").len() <= 120);
    }

    #[test]
    fn server_checks_pin_routes_and_stops() {
        let a = Device::new(&[("a.mp3", b"hola")]);
        let id = a.id("a.mp3");
        let (mut server, url, pin) = serve(a.state());

        let err = fetch_remote_manifest(&url, other_pin(&pin)).unwrap_err();
        assert_eq!(err, "PIN incorrecto.");
        let r = raw(&url, "GET /api/manifest HTTP/1.1\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 403 ") && r.contains("\"error\""), "{r}");

        let m = fetch_remote_manifest(&url, &pin).unwrap();
        assert_eq!((m.app.as_str(), m.track_count), ("Helio", 1));
        assert_eq!((m.tracks[0].relative_path.as_str(), m.tracks[0].size), ("a.mp3", 4));

        let r = raw(&url, &format!("GET /api/file/{id}?pin={pin} HTTP/1.1\r\n\r\n"));
        assert!(r.contains("application/octet-stream") && r.contains("Content-Length: 4\r\n"));
        assert!(r.ends_with("\r\n\r\nhola"));
        for (req, status) in [
            (format!("GET /api/file/999?pin={pin}"), 404),
            (format!("GET /api/file/..%2Fa?pin={pin}"), 404),
            (format!("GET /otra?pin={pin}"), 404),
            (format!("DELETE /api/backup?pin={pin}"), 405),
            (format!("POST /api/backup?pin={pin}"), 411),
        ] {
            let r = raw(&url, &format!("{req} HTTP/1.1\r\n\r\n"));
            assert!(r.starts_with(&format!("HTTP/1.1 {status} ")), "{req}: {r}");
        }

        let body = r#"{"version":1,"tracks":[{"path":"a.mp3","favorite":true,"dedication":null}],"playlists":[]}"#;
        let r = raw(
            &url,
            &format!("POST /api/backup?pin={pin} HTTP/1.1\r\nContent-Length: {}\r\n\r\n{body}", body.len()),
        );
        assert!(r.contains("\"matchedTracks\":1"), "{r}");
        assert!(db::library(&a.conn, a.dir.path()).unwrap()[0].favorite);

        assert!(!server.stop().running);
        assert!(fetch_remote_manifest(&url, &pin).is_err());
        assert!(!server.stop().running);
    }

    #[test]
    fn repeated_wrong_pins_are_locked_out() {
        let a = Device::new(&[]);
        let (_server, url, pin) = serve(a.state());
        for _ in 0..MAX_PIN_FAILURES {
            assert!(fetch_remote_manifest(&url, other_pin(&pin)).is_err());
        }
        let err = fetch_remote_manifest(&url, &pin).unwrap_err();
        assert!(err.contains("Demasiados intentos"), "{err}");
    }

    #[test]
    fn pull_downloads_tracks_and_merges_backup() {
        let mut a = Device::new(&[
            ("Rock/uno.mp3", b"uno"),
            ("Rock/dos.mp3", b"dos!"),
            ("Pop/uno.mp3", b"otro uno"),
            ("comun.mp3", b"igual"),
        ]);
        let ids = [a.id("Rock/uno.mp3"), a.id("Pop/uno.mp3"), a.id("comun.mp3")];
        let dos = a.id("Rock/dos.mp3");
        db::set_favorite(&a.conn, ids[0], true).unwrap();
        db::add_track_bookmark(&a.conn, ids[0], 12.0, "Coro").unwrap();
        let mix = db::create_playlist(&a.conn, "mix").unwrap().id;
        db::set_playlist_tracks(&mut a.conn, mix, &[ids[1], dos]).unwrap();
        let only_there = db::create_playlist(&a.conn, "Sin descargar").unwrap().id;
        db::set_playlist_tracks(&mut a.conn, only_there, &[dos]).unwrap();
        let (_server, url, pin) = serve(a.state());

        let mut b = Device::new(&[("comun.mp3", b"igual"), ("mia.mp3", b"mia")]);
        let mine = b.id("mia.mp3");
        let mix_b = db::create_playlist(&b.conn, "Mix").unwrap().id;
        db::set_playlist_tracks(&mut b.conn, mix_b, &[mine]).unwrap();

        let root = b.dir.path().to_path_buf();
        let r = pull_from_peer(&url, &pin, &ids, true, &root, &mut b.conn).unwrap();
        // "comun.mp3" ya estaba; los dos "uno.mp3" conviven aunque compartan nombre.
        assert_eq!((r.downloaded_tracks, r.imported_meta, r.imported_playlists), (2, 1, 1));
        let lib = db::library(&b.conn, &root).unwrap();
        assert_eq!(lib.len(), 4);
        let fav = lib.iter().find(|t| t.favorite).unwrap();
        assert!(fav.path.contains(SYNC_FOLDER));
        assert_eq!(std::fs::read(&fav.path).unwrap(), b"uno");
        assert_eq!(db::get_track_bookmarks(&b.conn, fav.id).unwrap()[0].label, "Coro");
        // La playlist local conserva su canción y suma la descargada.
        let lists = db::list_playlists(&b.conn).unwrap();
        assert_eq!(lists.len(), 1);
        assert_eq!((lists[0].track_ids.len(), lists[0].track_ids[0]), (2, mine));

        // Repetir no descarga ni duplica nada.
        let r = pull_from_peer(&url, &pin, &ids, true, &root, &mut b.conn).unwrap();
        assert_eq!(r.downloaded_tracks, 0);
        assert_eq!(db::library(&b.conn, &root).unwrap().len(), 4);
        assert_eq!(db::list_playlists(&b.conn).unwrap()[0].track_ids.len(), 2);
        // Un reescaneo completo ve las mismas pistas y no quedan descargas a medias.
        let scanned = scanner::scan(&root, &db::existing(&b.conn).unwrap()).unwrap();
        assert_eq!(scanned.tracks.len(), 4);
        assert_eq!(std::fs::read_dir(root.join(".reproductor/tmp")).unwrap().count(), 0);
    }
}
