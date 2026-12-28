use crate::{
    db,
    models::{
        BackupData, ImportSummary, Library, LibraryHealth, LyricsSearchHit, RemoteManifest,
        ScanProgress, Track, TrackBookmark, WifiSyncPullResult, WifiSyncStatus, WrappedStats,
    },
    scanner,
    wifi_sync::{self, WifiSyncServer},
};
use lofty::{
    config::WriteOptions,
    file::{AudioFile, TaggedFileExt},
    picture::{MimeType, Picture, PictureType},
    probe::Probe,
    tag::{Accessor, ItemKey, Tag, items::Timestamp},
};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter, Manager, State};

pub struct RuntimeState {
    pub folder: Option<PathBuf>,
    pub conn: Option<Connection>,
}
pub struct AppState {
    pub inner: Arc<Mutex<RuntimeState>>,
    pub config_path: PathBuf,
    pub wifi_sync: Mutex<WifiSyncServer>,
}
impl AppState {
    pub fn new(config_path: PathBuf) -> Self {
        Self {
            inner: Arc::new(Mutex::new(RuntimeState {
                folder: None,
                conn: None,
            })),
            config_path,
            wifi_sync: Mutex::new(WifiSyncServer::default()),
        }
    }
}

/// Contenido de `config.json`.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct AppConfig {
    #[serde(skip_serializing_if = "Option::is_none")]
    folder: Option<String>,
    excluded_folders: Vec<String>,
    close_to_tray: bool,
}

pub fn load_config(path: &Path) -> AppConfig {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

#[cfg(not(target_os = "android"))]
pub fn close_to_tray_enabled(path: &Path) -> bool {
    load_config(path).close_to_tray
}

/// Cambia una parte de la configuración sin perder el resto.
fn update_config(path: &Path, change: impl FnOnce(&mut AppConfig)) -> Result<(), String> {
    static LOCK: Mutex<()> = Mutex::new(());
    let _guard = LOCK.lock().map_err(|_| lock_error())?;
    let error = |e: std::io::Error| format!("No se pudo guardar la configuración: {e}");
    let mut config = load_config(path);
    change(&mut config);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(error)?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec(&config).map_err(|e| e.to_string())?).map_err(error)?;
    std::fs::rename(&tmp, path).map_err(error)
}

fn lock_error() -> String {
    "No se pudo acceder al estado de la biblioteca.".into()
}
fn config_folder(path: &Path) -> Option<PathBuf> {
    load_config(path).folder.map(PathBuf::from)
}
/// Carpeta `Musica` junto al programa (escritorio) o rutas estándar (Android).
fn portable_folder() -> Option<PathBuf> {
    #[cfg(target_os = "android")]
    {
        for candidate in [
            "/storage/emulated/0/Musica",
            "/storage/emulated/0/Music/Reproductor",
            "/storage/emulated/0/Music/Musica",
        ] {
            let p = PathBuf::from(candidate);
            if p.is_dir() {
                return Some(p);
            }
        }
        let music = PathBuf::from("/storage/emulated/0/Music");
        if music.is_dir() && (music.join(".reproductor").is_dir() || has_audio_file(&music, 3)) {
            return Some(music);
        }
        return None;
    }
    #[cfg(not(target_os = "android"))]
    {
        let beside = std::env::current_exe().ok()?.parent()?.join("Musica");
        if beside.is_dir() {
            return Some(beside);
        }
        if cfg!(debug_assertions) {
            let dev = Path::new(env!("CARGO_MANIFEST_DIR"))
                .parent()?
                .join("Musica");
            if dev.is_dir() {
                return Some(dev);
            }
        }
        None
    }
}

#[cfg(target_os = "android")]
fn has_audio_file(dir: &Path, max_depth: usize) -> bool {
    walkdir::WalkDir::new(dir)
        .max_depth(max_depth)
        .follow_links(false)
        .into_iter()
        .flatten()
        .any(|e| e.file_type().is_file() && scanner::is_audio_path(e.path()))
}
/// La carpeta elegida a mano manda; si no hay o ya no existe, la que viaja con el programa.
fn resolve_folder(config_path: &Path) -> Option<PathBuf> {
    config_folder(config_path)
        .filter(|f| f.is_dir())
        .or_else(portable_folder)
}
fn scan_into(
    folder: &Path,
    excluded_folders: &[String],
    app: Option<&AppHandle>,
) -> Result<(Connection, Library), String> {
    let mut conn = db::open(folder)?;
    let existing = db::existing(&conn)?;
    let scanned =
        scanner::scan_with_progress(folder, &existing, excluded_folders, |current, total| {
            if let Some(handle) = app {
                let _ = handle.emit("scan-progress", ScanProgress { current, total });
            }
        })?;
    db::apply_scan(&mut conn, &scanned.tracks)?;
    let tracks = db::library(&conn, folder)?;
    Ok((
        conn,
        Library {
            folder: Some(clean_path(folder)),
            tracks,
        },
    ))
}
fn library_locked(
    state: &mut RuntimeState,
    config_path: &Path,
    app: Option<&AppHandle>,
) -> Result<Library, String> {
    if let (Some(folder), Some(conn)) = (&state.folder, &state.conn)
        && folder.is_dir()
    {
        return Ok(Library {
            folder: Some(clean_path(folder)),
            tracks: db::library(conn, folder)?,
        });
    }
    state.conn = None;
    let Some(folder) = resolve_folder(config_path) else {
        state.folder = None;
        return Ok(Library {
            folder: None,
            tracks: vec![],
        });
    };
    // Al abrir se revisa la carpeta; solo se releen los archivos nuevos o cambiados.
    let excluded = load_config(config_path).excluded_folders;
    let (conn, library) = scan_into(&folder, &excluded, app)?;
    state.folder = Some(folder);
    state.conn = Some(conn);
    Ok(library)
}
fn clean_path(p: &Path) -> String {
    let s = p.to_string_lossy().into_owned();
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_owned()
}
fn allow_folder(app: &AppHandle, folder: &str) -> Result<(), String> {
    app.asset_protocol_scope()
        .allow_directory(folder, true)
        .map_err(|e| format!("No se pudo habilitar el acceso a la carpeta: {e}"))?;
    let covers = Path::new(folder).join(".reproductor").join("covers");
    app.asset_protocol_scope()
        .allow_directory(covers, true)
        .map_err(|e| format!("No se pudo habilitar el acceso a las portadas: {e}"))
}
#[tauri::command]
pub async fn get_library(state: State<'_, AppState>, app: AppHandle) -> Result<Library, String> {
    let shared = state.inner.clone();
    let config = state.config_path.clone();
    let app_clone = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut s = shared.lock().map_err(|_| lock_error())?;
        library_locked(&mut s, &config, Some(&app_clone))
    })
    .await
    .map_err(|e| format!("No se pudo cargar la biblioteca: {e}"))??;
    if let Some(folder) = result.folder.as_deref() {
        allow_folder(&app, folder)?;
    }
    Ok(result)
}

#[tauri::command]
pub async fn scan_folder(
    path: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Library, String> {
    let requested = PathBuf::from(path);
    if !requested.is_dir() {
        return Err("La carpeta seleccionada no existe o no es una carpeta.".into());
    }
    let canonical = std::fs::canonicalize(&requested)
        .map_err(|e| format!("No se pudo abrir la carpeta: {e}"))?;
    let shared = state.inner.clone();
    let config = state.config_path.clone();
    let app_clone = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let excluded = load_config(&config).excluded_folders;
        let (conn, library) = scan_into(&canonical, &excluded, Some(&app_clone))?;
        // La carpeta portatil no se guarda como ruta fija: asi se puede mover todo junto.
        let portable = portable_folder().and_then(|p| std::fs::canonicalize(p).ok());
        let is_portable = portable.as_deref() == Some(canonical.as_path());
        let folder = (!is_portable).then(|| clean_path(&canonical));
        update_config(&config, |c| c.folder = folder)?;
        let mut s = shared.lock().map_err(|_| lock_error())?;
        s.folder = Some(canonical);
        s.conn = Some(conn);
        Ok::<Library, String>(library)
    })
    .await
    .map_err(|e| format!("No se pudo escanear la carpeta: {e}"))??;
    if let Some(folder) = result.folder.as_deref() {
        allow_folder(&app, folder)?;
    }
    Ok(result)
}

fn with_conn<T>(
    state: &AppState,
    f: impl FnOnce(&mut Connection) -> Result<T, String>,
) -> Result<T, String> {
    with_library(state, |conn, _| f(conn))
}

/// Como `with_conn`, pero también entrega la carpeta de la biblioteca.
fn with_library<T>(
    state: &AppState,
    f: impl FnOnce(&mut Connection, &Path) -> Result<T, String>,
) -> Result<T, String> {
    let mut s = state.inner.lock().map_err(|_| lock_error())?;
    if s.conn.is_none() {
        library_locked(&mut s, &state.config_path, None)?;
    }
    let RuntimeState { folder, conn } = &mut *s;
    match (folder, conn) {
        (Some(folder), Some(conn)) => f(conn, folder),
        _ => Err("Primero elige una carpeta de música.".into()),
    }
}

#[tauri::command(async)]
pub fn set_favorite(
    track_id: i64,
    favorite: bool,
    state: State<'_, AppState>,
) -> Result<(), String> {
    with_conn(&state, |c| db::set_favorite(c, track_id, favorite))
}
#[tauri::command(async)]
pub fn set_dedication(
    track_id: i64,
    text: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    with_conn(&state, |c| db::set_dedication(c, track_id, text.as_deref()))
}
#[tauri::command(async)]
pub fn list_playlists(state: State<'_, AppState>) -> Result<Vec<crate::models::Playlist>, String> {
    with_conn(&state, |c| db::list_playlists(c))
}
#[tauri::command(async)]
pub fn create_playlist(
    name: String,
    state: State<'_, AppState>,
) -> Result<crate::models::Playlist, String> {
    with_conn(&state, |c| db::create_playlist(c, &name))
}
#[tauri::command(async)]
pub fn rename_playlist(
    playlist_id: i64,
    name: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    with_conn(&state, |c| db::rename_playlist(c, playlist_id, &name))
}
#[tauri::command(async)]
pub fn delete_playlist(playlist_id: i64, state: State<'_, AppState>) -> Result<(), String> {
    with_conn(&state, |c| db::delete_playlist(c, playlist_id))
}
#[tauri::command(async)]
pub fn set_playlist_tracks(
    playlist_id: i64,
    track_ids: Vec<i64>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    with_conn(&state, |c| {
        db::set_playlist_tracks(c, playlist_id, &track_ids)
    })
}

pub fn read_lyrics_for_path(audio_path: &Path) -> Option<String> {
    let dir = audio_path.parent()?;
    let stem = audio_path.file_stem()?.to_str()?;
    let entries = std::fs::read_dir(dir).ok()?;
    let mut txt_fallback: Option<PathBuf> = None;
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let e_stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("");
        if !e_stem.eq_ignore_ascii_case(stem) {
            continue;
        }
        let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("");
        if ext.eq_ignore_ascii_case("lrc") {
            return read_text_utf8_or_latin1(&p);
        }
        if ext.eq_ignore_ascii_case("txt") && txt_fallback.is_none() {
            txt_fallback = Some(p);
        }
    }
    txt_fallback.and_then(|p| read_text_utf8_or_latin1(&p))
}

fn read_text_utf8_or_latin1(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&bytes);
    let text = match std::str::from_utf8(bytes) {
        Ok(s) => s.to_owned(),
        Err(_) => bytes.iter().map(|&b| b as char).collect(),
    };
    let trimmed = text.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(text)
    }
}

#[tauri::command(async)]
pub fn get_lyrics(track_id: i64, state: State<'_, AppState>) -> Result<Option<String>, String> {
    let mut s = state.inner.lock().map_err(|_| lock_error())?;
    if s.conn.is_none() {
        library_locked(&mut s, &state.config_path, None)?;
    }
    let folder = s
        .folder
        .clone()
        .ok_or("Primero elige una carpeta de música.")?;
    let rel = {
        let conn = s
            .conn
            .as_ref()
            .ok_or("Primero elige una carpeta de música.")?;
        db::track_relative_path(conn, track_id)?
    };
    drop(s);
    let Some(rel) = rel else {
        return Ok(None);
    };
    let abs = folder.join(PathBuf::from(
        rel.replace('/', std::path::MAIN_SEPARATOR_STR),
    ));
    Ok(read_lyrics_for_path(&abs))
}

/// Carpeta y ruta absoluta de una pista presente (sin mantener el candado después).
fn track_abs_path(state: &AppState, track_id: i64) -> Result<Option<PathBuf>, String> {
    let mut s = state.inner.lock().map_err(|_| lock_error())?;
    if s.conn.is_none() {
        library_locked(&mut s, &state.config_path, None)?;
    }
    let folder = s
        .folder
        .clone()
        .ok_or("Primero elige una carpeta de música.")?;
    let conn = s
        .conn
        .as_ref()
        .ok_or("Primero elige una carpeta de música.")?;
    Ok(db::track_relative_path(conn, track_id)?
        .map(|rel| folder.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR))))
}

/// Minúsculas, sin tildes ni diéresis (á→a, ñ→n, ü→u...) y sin espacios a los lados.
pub fn normalize_search(s: &str) -> String {
    s.trim()
        .chars()
        .flat_map(char::to_lowercase)
        .map(|c| match c {
            'á' | 'à' | 'â' | 'ä' | 'ã' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'ö' | 'õ' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ñ' => 'n',
            'ç' => 'c',
            other => other,
        })
        .collect()
}

/// Quita las marcas de tiempo `[mm:ss.xx]` de una línea LRC. Las líneas de metadatos
/// (`[ar:...]`, `[ti:...]`, `[offset:...]`) devuelven cadena vacía.
pub fn strip_lrc_timestamps(line: &str) -> String {
    let mut rest = line.trim();
    while let Some(inner_end) = rest.strip_prefix('[').and_then(|r| r.find(']')) {
        let tag = &rest[1..=inner_end];
        let is_time = tag
            .split_once(':')
            .is_some_and(|(m, s)| {
                !m.is_empty()
                    && m.chars().all(|c| c.is_ascii_digit())
                    && !s.is_empty()
                    && s.chars().all(|c| c.is_ascii_digit() || c == '.' || c == ':')
            });
        if is_time {
            rest = rest[inner_end + 2..].trim_start();
            continue;
        }
        let is_meta = tag.split_once(':').is_some_and(|(k, _)| {
            !k.is_empty() && k.chars().all(|c| c.is_ascii_alphabetic())
        });
        if is_meta {
            return String::new();
        }
        break;
    }
    rest.trim().to_owned()
}

const IMAGE_EXTS: &[&str] = &["jpg", "jpeg", "png", "webp"];
const PREFERRED_COVER_NAMES: &[&str] = &[
    "cover",
    "folder",
    "front",
    "front_cover",
    "album",
    "artwork",
    "caratula",
    "portada",
];

/// Imágenes junto al audio: primero los nombres típicos de portada (en ese orden),
/// luego el resto alfabéticamente.
pub fn list_album_images(audio_path: &Path) -> Vec<String> {
    let Some(dir) = audio_path.parent() else {
        return vec![];
    };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return vec![];
    };
    let mut images: Vec<(usize, String, PathBuf)> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file())
        .filter(|p| {
            p.extension()
                .and_then(|x| x.to_str())
                .is_some_and(|x| IMAGE_EXTS.iter().any(|e| x.eq_ignore_ascii_case(e)))
        })
        .map(|p| {
            let stem = p
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_lowercase();
            let rank = PREFERRED_COVER_NAMES
                .iter()
                .position(|n| *n == stem)
                .unwrap_or(PREFERRED_COVER_NAMES.len());
            let name = p
                .file_name()
                .map(|n| n.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            (rank, name, p)
        })
        .collect();
    images.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    images.into_iter().map(|(_, _, p)| clean_path(&p)).collect()
}

/// Busca `query` (ya normalizada) en las letras `.lrc`/`.txt` de las pistas.
pub fn search_lyrics_in(tracks: &[(i64, PathBuf)], query: &str, limit: usize) -> Vec<LyricsSearchHit> {
    let mut hits = Vec::new();
    for (id, path) in tracks {
        if hits.len() >= limit {
            break;
        }
        let Some(text) = read_lyrics_for_path(path) else {
            continue;
        };
        for raw in text.lines() {
            let line = strip_lrc_timestamps(raw);
            if line.is_empty() {
                continue;
            }
            if normalize_search(&line).contains(query) {
                let snippet: String = line.chars().take(160).collect();
                hits.push(LyricsSearchHit {
                    track_id: *id,
                    snippet,
                });
                break;
            }
        }
    }
    hits
}

#[tauri::command(async)]
pub fn set_track_moods(
    track_id: i64,
    moods: Vec<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    with_conn(&state, |c| db::set_track_moods(c, track_id, &moods))
}

#[tauri::command(async)]
pub fn get_album_images(track_id: i64, state: State<'_, AppState>) -> Result<Vec<String>, String> {
    Ok(track_abs_path(&state, track_id)?
        .map(|abs| list_album_images(&abs))
        .unwrap_or_default())
}

#[tauri::command]
pub async fn get_waveform(
    track_id: i64,
    bins: Option<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<f32>, String> {
    let wanted = bins.unwrap_or(64);
    if let Some(cache) = with_conn(&state, |c| db::get_waveform_cache(c, track_id))?
        && cache.len() == wanted
    {
        return Ok(cache);
    }
    let abs = track_abs_path(&state, track_id)?.ok_or("No se encontró la pista.")?;
    let peaks = tauri::async_runtime::spawn_blocking(move || scanner::compute_waveform(&abs, wanted))
        .await
        .map_err(|e| format!("No se pudo calcular la forma de onda: {e}"))??;
    with_conn(&state, |c| db::save_waveform_cache(c, track_id, &peaks))?;
    Ok(peaks)
}

pub fn sanitize_peaks(peaks: &[f32]) -> Result<Vec<f32>, String> {
    if !(scanner::WAVEFORM_MIN_BINS..=scanner::WAVEFORM_MAX_BINS).contains(&peaks.len()) {
        return Err(format!(
            "La forma de onda debe tener entre {} y {} valores.",
            scanner::WAVEFORM_MIN_BINS,
            scanner::WAVEFORM_MAX_BINS
        ));
    }
    Ok(peaks
        .iter()
        .map(|v| if v.is_finite() { v.clamp(0.0, 1.0) } else { 0.0 })
        .collect())
}

#[tauri::command(async)]
pub fn save_waveform(
    track_id: i64,
    peaks: Vec<f32>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let peaks = sanitize_peaks(&peaks)?;
    with_conn(&state, |c| db::save_waveform_cache(c, track_id, &peaks))
}

#[tauri::command]
pub async fn search_lyrics(
    query: String,
    state: State<'_, AppState>,
) -> Result<Vec<LyricsSearchHit>, String> {
    let q = normalize_search(&query);
    if q.chars().count() < 2 {
        return Ok(vec![]);
    }
    let tracks = {
        let mut s = state.inner.lock().map_err(|_| lock_error())?;
        if s.conn.is_none() {
            library_locked(&mut s, &state.config_path, None)?;
        }
        match (&s.folder, &s.conn) {
            (Some(folder), Some(conn)) => db::present_track_paths(conn, folder)?,
            _ => return Ok(vec![]),
        }
    };
    tauri::async_runtime::spawn_blocking(move || search_lyrics_in(&tracks, &q, 40))
        .await
        .map_err(|e| format!("No se pudo buscar en las letras: {e}"))
}

#[tauri::command(async)]
pub fn export_backup(state: State<'_, AppState>) -> Result<String, String> {
    let data = with_conn(&state, |c| db::export_backup(c))?;
    serde_json::to_string_pretty(&data).map_err(|e| format!("No se pudo generar el respaldo: {e}"))
}

#[tauri::command(async)]
pub fn import_backup(json: String, state: State<'_, AppState>) -> Result<ImportSummary, String> {
    let data: BackupData = serde_json::from_str(&json)
        .map_err(|e| format!("El archivo de respaldo no es válido: {e}"))?;
    with_conn(&state, |c| db::import_backup(c, &data))
}

#[tauri::command(async)]
pub fn list_suggested_folders() -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    let mut push_unique = |p: &Path| {
        if p.is_dir() {
            let s = clean_path(p);
            if !out.contains(&s) {
                out.push(s);
            }
        }
    };
    #[cfg(target_os = "android")]
    {
        for base in [
            "/storage/emulated/0/Musica",
            "/storage/emulated/0/Music/Reproductor",
            "/storage/emulated/0/Music/Musica",
            "/storage/emulated/0/Music",
        ] {
            push_unique(Path::new(base));
        }
        if let Ok(entries) = std::fs::read_dir("/storage/emulated/0/Music") {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_dir() {
                    let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
                    if !name.starts_with('.') {
                        push_unique(&p);
                    }
                }
            }
        }
        if let Ok(entries) = std::fs::read_dir("/storage") {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if name == "emulated" || name == "self" {
                    continue;
                }
                let root = entry.path();
                for sub in ["Musica", "Music"] {
                    push_unique(&root.join(sub));
                }
            }
        }
    }
    #[cfg(not(target_os = "android"))]
    {
        if let Some(p) = portable_folder() {
            push_unique(&p);
        }
    }
    Ok(out)
}

#[tauri::command(async)]
pub fn get_excluded_folders(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    Ok(load_config(&state.config_path).excluded_folders)
}

/// Se aplica en el siguiente escaneo.
#[tauri::command(async)]
pub fn set_excluded_folders(
    folders: Vec<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut clean: Vec<String> = Vec::new();
    for folder in folders {
        let folder = folder.trim();
        if !folder.is_empty() && !clean.iter().any(|f| f == folder) {
            clean.push(folder.to_owned());
        }
    }
    update_config(&state.config_path, |c| c.excluded_folders = clean)
}

#[tauri::command(async)]
pub fn get_close_to_tray(state: State<'_, AppState>) -> Result<bool, String> {
    Ok(load_config(&state.config_path).close_to_tray)
}

#[tauri::command(async)]
pub fn set_close_to_tray(enabled: bool, state: State<'_, AppState>) -> Result<(), String> {
    update_config(&state.config_path, |c| c.close_to_tray = enabled)
}

#[tauri::command(async)]
pub fn get_track_bookmarks(
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<Vec<TrackBookmark>, String> {
    with_conn(&state, |c| db::get_track_bookmarks(c, track_id))
}

#[tauri::command(async)]
pub fn add_track_bookmark(
    track_id: i64,
    time_secs: f64,
    label: String,
    state: State<'_, AppState>,
) -> Result<TrackBookmark, String> {
    with_conn(&state, |c| db::add_track_bookmark(c, track_id, time_secs, &label))
}

#[tauri::command(async)]
pub fn delete_track_bookmark(id: i64, state: State<'_, AppState>) -> Result<(), String> {
    with_conn(&state, |c| db::delete_track_bookmark(c, id))
}

#[tauri::command(async)]
pub fn record_play(track_id: i64, secs: i64, state: State<'_, AppState>) -> Result<(), String> {
    with_conn(&state, |c| db::record_play(c, track_id, secs))
}

#[tauri::command(async)]
pub fn get_wrapped_stats(state: State<'_, AppState>) -> Result<WrappedStats, String> {
    with_library(&state, |c, root| db::get_wrapped_stats(c, root))
}

#[tauri::command(async)]
pub fn scan_library_health(state: State<'_, AppState>) -> Result<LibraryHealth, String> {
    with_conn(&state, |c| db::scan_library_health(c))
}

#[tauri::command(async)]
pub fn save_lyrics(
    track_id: i64,
    lrc: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let audio = track_abs_path(&state, track_id)?.ok_or("No se encontró la pista.")?;
    let path = audio.with_extension("lrc");
    std::fs::write(&path, lrc).map_err(|e| format!("No se pudo guardar la letra: {e}"))?;
    Ok(clean_path(&path))
}

/// Decodifica base64 estándar; acepta el prefijo `data:...;base64,`, espacios y relleno ausente.
fn decode_base64(text: &str) -> Option<Vec<u8>> {
    let text = match text.trim_start().strip_prefix("data:") {
        Some(rest) => rest.split_once(";base64,")?.1,
        None => text,
    };
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let (mut buffer, mut bits, mut symbols, mut padding) = (0u32, 0u32, 0usize, 0usize);
    for b in text.bytes().filter(|b| !b.is_ascii_whitespace()) {
        let value = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' => {
                padding += 1;
                continue;
            }
            _ => return None,
        };
        if padding > 0 {
            return None;
        }
        symbols += 1;
        buffer = (buffer << 6) | u32::from(value);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
            buffer &= (1 << bits) - 1;
        }
    }
    let padding_ok = padding == 0 || (padding <= 2 && (symbols + padding).is_multiple_of(4));
    (symbols % 4 != 1 && padding_ok).then_some(out)
}

fn decode_cover(base64: &str) -> Result<Picture, String> {
    let data = decode_base64(base64)
        .filter(|d| !d.is_empty())
        .ok_or("La imagen de portada no es válida.")?;
    let mime = if data.starts_with(&[0xFF, 0xD8, 0xFF]) {
        MimeType::Jpeg
    } else if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        MimeType::Png
    } else {
        return Err("La portada debe ser una imagen JPG o PNG.".into());
    };
    Ok(Picture::unchecked(data)
        .pic_type(PictureType::CoverFront)
        .mime_type(mime)
        .build())
}

pub struct MetadataEdit {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub year: Option<u32>,
    pub track_number: Option<u32>,
    pub cover_base64: Option<String>,
}

fn set_text(tag: &mut Tag, key: ItemKey, value: &str) {
    tag.remove_key(key);
    if !value.is_empty() {
        tag.insert_text(key, value.to_owned());
    }
}

/// Escribe los cambios en las etiquetas del archivo. Solo toca los campos que cambian respecto a
/// lo que muestra la biblioteca, así no se pierden fechas completas ni listas de artistas.
fn write_metadata(root: &Path, audio: &Path, edit: &MetadataEdit) -> Result<(), String> {
    let title = edit.title.trim();
    let (artist, album) = (edit.artist.trim(), edit.album.trim());
    let track_number = edit.track_number.filter(|n| *n > 0);
    if title.is_empty() {
        return Err("El título no puede estar vacío.".into());
    }
    let year = match edit.year.filter(|y| *y > 0) {
        Some(y) if !(1000..=9999).contains(&y) => {
            return Err("El año debe tener 4 cifras.".into());
        }
        y => y,
    };
    let cover = edit
        .cover_base64
        .as_deref()
        .filter(|c| !c.trim().is_empty())
        .map(decode_cover)
        .transpose()?;

    let current = scanner::scan_file(root, audio)?;
    let mut file = Probe::open(audio)
        .map_err(|e| format!("No se pudo abrir la canción: {e}"))?
        .guess_file_type()
        .map_err(|e| format!("No se pudo abrir la canción: {e}"))?
        .read()
        .map_err(|_| "Este archivo no permite editar sus datos: no se pudo leer su formato.")?;
    let kind = file.primary_tag_type();
    if !file.tag_support(kind).is_writable() {
        return Err("Este formato no permite guardar datos en el archivo.".into());
    }
    let mut tag = match file.primary_tag().or_else(|| file.first_tag()) {
        Some(existing) => {
            let mut tag = existing.clone();
            if tag.tag_type() != kind {
                tag.re_map(kind);
            }
            tag
        }
        None => Tag::new(kind),
    };

    // El título mostrado puede incluir a los invitados ("(con ...)"), que salen de la lista de
    // artistas: si cambia uno de los dos se escriben ambos para que un reescaneo dé lo mismo.
    if title != current.title || artist != current.artist {
        set_text(&mut tag, ItemKey::TrackTitle, title);
        let artist = if artist == scanner::UNKNOWN_ARTIST { "" } else { artist };
        tag.remove_key(ItemKey::TrackArtists);
        set_text(&mut tag, ItemKey::TrackArtist, artist);
        let keeps_album_artist = tag
            .get_string(ItemKey::AlbumArtist)
            .is_none_or(|a| scanner::is_various(a.trim()));
        if !keeps_album_artist {
            set_text(&mut tag, ItemKey::AlbumArtist, artist);
        }
    }
    if album != current.album {
        let album = if album == scanner::UNKNOWN_ALBUM { "" } else { album };
        set_text(&mut tag, ItemKey::AlbumTitle, album);
    }
    if year != current.year {
        match year.and_then(|y| u16::try_from(y).ok()) {
            Some(year) => tag.set_date(Timestamp {
                year,
                ..Timestamp::default()
            }),
            None => tag.remove_date(),
        }
    }
    if track_number != current.track_number.filter(|n| *n > 0) {
        match track_number {
            Some(n) => tag.set_track(n),
            None => tag.remove_track(),
        }
    }
    if let Some(cover) = cover {
        tag.remove_picture_type(PictureType::CoverFront);
        tag.push_picture(cover);
    }

    // Se escribe sobre una copia y se reemplaza al final: si algo falla, el original queda intacto.
    let tmp_dir = root.join(".reproductor").join("tmp");
    let name = audio.file_name().ok_or("No se encontró la pista.")?;
    let tmp = tmp_dir.join(name);
    file.clear();
    file.insert_tag(tag);
    let result = std::fs::create_dir_all(&tmp_dir)
        .and_then(|()| std::fs::copy(audio, &tmp))
        .map_err(|e| format!("No se pudo preparar la canción para editarla: {e}"))
        .and_then(|_| {
            file.save_to_path(&tmp, WriteOptions::default())
                .map_err(|e| format!("No se pudieron guardar los datos en este archivo: {e}"))
        })
        .and_then(|()| {
            std::fs::rename(&tmp, audio).map_err(|e| {
                format!("No se pudo reemplazar la canción (¿está en uso o es de solo lectura?): {e}")
            })
        });
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result
}

#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn update_track_metadata(
    track_id: i64,
    title: String,
    artist: String,
    album: String,
    year: Option<u32>,
    track_number: Option<u32>,
    cover_base64: Option<String>,
    state: State<'_, AppState>,
) -> Result<Track, String> {
    let edit = MetadataEdit {
        title,
        artist,
        album,
        year,
        track_number,
        cover_base64,
    };
    let (root, audio) = with_library(&state, |c, root| {
        let rel = db::track_relative_path(c, track_id)?.ok_or("No se encontró la pista.")?;
        Ok((
            root.to_path_buf(),
            root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR)),
        ))
    })?;
    write_metadata(&root, &audio, &edit)?;
    with_conn(&state, |c| refresh_track(c, &root, &audio, track_id))
}

/// Relee el archivo editado igual que un escaneo y actualiza su fila.
fn refresh_track(
    conn: &Connection,
    root: &Path,
    audio: &Path,
    track_id: i64,
) -> Result<Track, String> {
    let item = scanner::scan_file(root, audio)?;
    db::update_track_metadata_row(
        conn,
        root,
        track_id,
        &item.title,
        &item.artist,
        &item.album,
        item.year,
        item.track_number,
        item.size,
        item.modified_ns,
        item.cover_relative.as_deref(),
    )
}

fn wifi_server<'a>(
    state: &'a State<'_, AppState>,
) -> Result<std::sync::MutexGuard<'a, WifiSyncServer>, String> {
    state
        .wifi_sync
        .lock()
        .map_err(|_| "No se pudo acceder a la sincronización WiFi.".into())
}

#[tauri::command(async)]
pub fn wifi_sync_start(state: State<'_, AppState>) -> Result<WifiSyncStatus, String> {
    // Falla pronto si todavía no hay biblioteca que compartir.
    with_conn(&state, |_| Ok(()))?;
    wifi_server(&state)?.start(state.inner.clone())
}

#[tauri::command(async)]
pub fn wifi_sync_stop(state: State<'_, AppState>) -> Result<WifiSyncStatus, String> {
    Ok(wifi_server(&state)?.stop())
}

#[tauri::command(async)]
pub fn wifi_sync_status(state: State<'_, AppState>) -> Result<WifiSyncStatus, String> {
    Ok(wifi_server(&state)?.status())
}

#[tauri::command]
pub async fn wifi_sync_fetch_manifest(url: String, pin: String) -> Result<RemoteManifest, String> {
    tauri::async_runtime::spawn_blocking(move || wifi_sync::fetch_remote_manifest(&url, &pin))
        .await
        .map_err(|e| format!("No se pudo consultar el otro dispositivo: {e}"))?
}

#[tauri::command]
pub async fn wifi_sync_pull(
    url: String,
    pin: String,
    track_ids: Vec<i64>,
    sync_backup: bool,
    state: State<'_, AppState>,
) -> Result<WifiSyncPullResult, String> {
    let folder = with_library(&state, |_, root| Ok(root.to_path_buf()))?;
    tauri::async_runtime::spawn_blocking(move || {
        // Conexión propia: la app sigue respondiendo durante la descarga y dos dispositivos que
        // se sincronizan a la vez no se bloquean entre sí.
        let mut conn = db::open(&folder)?;
        wifi_sync::pull_from_peer(&url, &pin, &track_ids, sync_backup, &folder, &mut conn)
    })
    .await
    .map_err(|e| format!("No se pudo sincronizar: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_utf8_and_latin1_lyrics() {
        let d = tempfile::tempdir().unwrap();
        let mp3 = d.path().join("cancion.mp3");
        std::fs::write(&mp3, b"").unwrap();
        let lrc = d.path().join("cancion.LRC");
        std::fs::write(&lrc, "[00:01.00] Corazón bajo la nieve\n").unwrap();
        let got = read_lyrics_for_path(&mp3).unwrap();
        assert!(got.contains("Corazón bajo la nieve"));

        // Latin-1: "niño" -> n, i, 0xF1, o
        std::fs::write(&lrc, &[0x6e, 0x69, 0xf1, 0x6f]).unwrap();
        assert_eq!(read_lyrics_for_path(&mp3).as_deref(), Some("niño"));

        // Fallback to .txt
        std::fs::remove_file(&lrc).unwrap();
        let txt = d.path().join("cancion.txt");
        std::fs::write(&txt, "Letra plana").unwrap();
        assert_eq!(read_lyrics_for_path(&mp3).as_deref(), Some("Letra plana"));
    }

    #[test]
    fn normalize_search_strips_spanish_accents() {
        assert_eq!(normalize_search("  CORAZÓN Niño Pingüino  "), "corazon nino pinguino");
        assert_eq!(normalize_search("ÁÉÍÓÚ àèìòù âêîôû Ñ"), "aeiou aeiou aeiou n");
    }

    #[test]
    fn strips_lrc_tags() {
        assert_eq!(strip_lrc_timestamps("[00:12.34] Hola mundo"), "Hola mundo");
        assert_eq!(strip_lrc_timestamps("[01:02.03][01:30.00]Coro"), "Coro");
        assert_eq!(strip_lrc_timestamps("[ar:Artista]"), "");
        assert_eq!(strip_lrc_timestamps("[ti: Canción]"), "");
        assert_eq!(strip_lrc_timestamps("Línea sin tiempo"), "Línea sin tiempo");
        assert_eq!(strip_lrc_timestamps("[00:05]"), "");
    }

    #[test]
    fn album_images_cover_first_then_alphabetical() {
        let d = tempfile::tempdir().unwrap();
        let audio = d.path().join("cancion.mp3");
        std::fs::write(&audio, b"").unwrap();
        for n in ["zeta.png", "Back.jpg", "Cover.JPG", "folder.webp", "notas.txt", "alfa.jpeg"] {
            std::fs::write(d.path().join(n), b"x").unwrap();
        }
        let names: Vec<String> = list_album_images(&audio)
            .iter()
            .map(|p| {
                assert!(!p.starts_with(r"\\?\"));
                Path::new(p).file_name().unwrap().to_string_lossy().into_owned()
            })
            .collect();
        assert_eq!(
            names,
            vec!["Cover.JPG", "folder.webp", "alfa.jpeg", "Back.jpg", "zeta.png"]
        );
    }

    #[test]
    fn search_lyrics_matches_accent_insensitive() {
        let d = tempfile::tempdir().unwrap();
        let a = d.path().join("a.mp3");
        let b = d.path().join("b.flac");
        let c = d.path().join("c.mp3");
        for p in [&a, &b, &c] {
            std::fs::write(p, b"").unwrap();
        }
        std::fs::write(
            d.path().join("a.lrc"),
            "[ar:Corazón]\n[00:01.00] Primera línea\n[00:05.00] Mi corazón late\n",
        )
        .unwrap();
        std::fs::write(d.path().join("b.txt"), "Sin coincidencias\nCORAZON EN MAYÚSCULAS\n").unwrap();
        let tracks = vec![(1, a), (2, b), (3, c)];
        let q = normalize_search("Corazón");
        let hits = search_lyrics_in(&tracks, &q, 40);
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].track_id, 1);
        assert_eq!(hits[0].snippet, "Mi corazón late");
        assert_eq!(hits[1].track_id, 2);
        assert_eq!(hits[1].snippet, "CORAZON EN MAYÚSCULAS");
        assert_eq!(search_lyrics_in(&tracks, &q, 1).len(), 1);
        assert!(search_lyrics_in(&tracks, &normalize_search("nada así"), 40).is_empty());
    }

    #[test]
    fn peaks_are_validated() {
        assert!(sanitize_peaks(&[0.5; 15]).is_err());
        assert!(sanitize_peaks(&[0.5; 129]).is_err());
        let mut v = vec![0.5f32; 16];
        v[0] = 2.0;
        v[1] = -1.0;
        v[2] = f32::NAN;
        let out = sanitize_peaks(&v).unwrap();
        assert_eq!(&out[..4], &[1.0, 0.0, 0.0, 0.5]);
    }

    #[test]
    fn config_keeps_other_settings() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("sub").join("config.json");
        assert!(!load_config(&p).close_to_tray);
        update_config(&p, |c| c.excluded_folders = vec!["Podcasts".into()]).unwrap();
        update_config(&p, |c| c.close_to_tray = true).unwrap();
        update_config(&p, |c| c.folder = Some("X".into())).unwrap();
        update_config(&p, |c| c.folder = None).unwrap();
        let c = load_config(&p);
        assert_eq!((c.folder, c.close_to_tray), (None, true));
        assert_eq!(c.excluded_folders, ["Podcasts"]);
        // Configuración de una versión anterior.
        std::fs::write(&p, r#"{"folder":"C:\\Musica"}"#).unwrap();
        assert_eq!(config_folder(&p), Some(PathBuf::from(r"C:\Musica")));
        assert!(load_config(&p).excluded_folders.is_empty());
    }

    #[test]
    fn decodes_base64() {
        assert_eq!(decode_base64("aG9sYQ==").as_deref(), Some(&b"hola"[..]));
        assert_eq!(decode_base64("aG9s\nYQ").as_deref(), Some(&b"hola"[..]));
        assert_eq!(decode_base64("data:image/png;base64,/+8=").as_deref(), Some(&[0xFF, 0xEF][..]));
        assert_eq!(decode_base64("").as_deref(), Some(&[][..]));
        for bad in ["a", "aG9sY", "aG9s*", "aG=9", "aG9sYQ=", "data:image/png,xx"] {
            assert_eq!(decode_base64(bad), None, "{bad}");
        }
        assert!(decode_cover("aG9sYQ==").is_err());
    }

    fn wav(path: &Path) {
        let mut v = Vec::new();
        v.extend(b"RIFF");
        v.extend(8036u32.to_le_bytes());
        v.extend(b"WAVEfmt ");
        v.extend(16u32.to_le_bytes());
        v.extend([1, 0, 1, 0]);
        v.extend(8000u32.to_le_bytes());
        v.extend(8000u32.to_le_bytes());
        v.extend([1, 0, 8, 0]);
        v.extend(b"data");
        v.extend(8000u32.to_le_bytes());
        v.resize(8044, 128);
        std::fs::write(path, v).unwrap();
    }

    #[test]
    fn metadata_edit_writes_file_and_survives_rescan() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        let audio = root.join("a.wav");
        wav(&audio);
        let (mut conn, lib) = scan_into(root, &[], None).unwrap();
        let id = lib.tracks[0].id;
        db::set_favorite(&conn, id, true).unwrap();
        let edit = |title: &str, artist: &str, year, cover: Option<&str>| MetadataEdit {
            title: title.into(),
            artist: artist.into(),
            album: "Disco".into(),
            year,
            track_number: Some(7),
            cover_base64: cover.map(str::to_owned),
        };
        // "/9j/4A==" son los primeros bytes de un JPEG.
        write_metadata(root, &audio, &edit(" Título ", "Artista", Some(1999), Some("/9j/4A=="))).unwrap();
        let t = refresh_track(&conn, root, &audio, id).unwrap();
        assert_eq!((t.title.as_str(), t.artist.as_str(), t.album.as_str()), ("Título", "Artista", "Disco"));
        assert_eq!((t.year, t.track_number, t.favorite), (Some(1999), Some(7), true));
        assert_eq!(std::fs::read(t.cover_path.unwrap()).unwrap(), [0xFF, 0xD8, 0xFF, 0xE0]);
        assert_eq!(t.duration_secs, 1);

        // Quitar el año y el artista; la portada se conserva.
        write_metadata(root, &audio, &edit("Otro", "", None, None)).unwrap();
        let t = refresh_track(&conn, root, &audio, id).unwrap();
        assert_eq!((t.title.as_str(), t.artist.as_str(), t.year), ("Otro", "Artista desconocido", None));
        assert!(t.cover_path.is_some());

        // Un reescaneo desde cero da los mismos datos.
        let r = scanner::scan(root, &[]).unwrap();
        db::apply_scan(&mut conn, &r.tracks).unwrap();
        let again = &db::library(&conn, root).unwrap()[0];
        assert_eq!((&again.title, &again.artist, &again.album), (&t.title, &t.artist, &t.album));

        // Los errores dejan el archivo como estaba y no quedan copias temporales.
        let before = std::fs::read(&audio).unwrap();
        assert!(write_metadata(root, &audio, &edit(" ", "x", None, None)).is_err());
        assert!(write_metadata(root, &audio, &edit("x", "x", Some(12), None)).is_err());
        assert!(write_metadata(root, &audio, &edit("x", "x", None, Some("aG9sYQ=="))).is_err());
        let broken = root.join("rota.mp3");
        std::fs::write(&broken, b"broken").unwrap();
        assert!(write_metadata(root, &broken, &edit("x", "x", None, None)).is_err());
        assert_eq!(std::fs::read(&broken).unwrap(), b"broken");
        assert_eq!(std::fs::read(&audio).unwrap(), before);
        assert_eq!(std::fs::read_dir(root.join(".reproductor/tmp")).unwrap().count(), 0);
    }

    #[test]
    fn metadata_edit_keeps_untouched_fields() {
        use lofty::tag::{ItemValue, TagExt, TagItem, TagType};
        let d = tempfile::tempdir().unwrap();
        let audio = d.path().join("a.wav");
        wav(&audio);
        let mut tag = Tag::new(TagType::Id3v2);
        tag.set_title("Codependientes".into());
        tag.insert_text(ItemKey::AlbumArtist, "José".into());
        tag.insert_text(ItemKey::RecordingDate, "2019-05-01".into());
        for a in ["José", "Cami"] {
            tag.push(TagItem::new(ItemKey::TrackArtist, ItemValue::Text(a.into())));
        }
        tag.save_to_path(&audio, WriteOptions::default()).unwrap();
        let mut edit = MetadataEdit {
            title: "Codependientes (con Cami)".into(),
            artist: "José".into(),
            album: "Nuevo".into(),
            year: Some(2019),
            track_number: None,
            cover_base64: None,
        };
        let read = || {
            let f = lofty::read_from_path(&audio).unwrap();
            f.primary_tag().unwrap().clone()
        };
        write_metadata(d.path(), &audio, &edit).unwrap();
        let tag = read();
        assert_eq!(tag.get_string(ItemKey::AlbumTitle), Some("Nuevo"));
        assert_eq!(tag.get_string(ItemKey::TrackTitle), Some("Codependientes"));
        assert_eq!(tag.get_string(ItemKey::RecordingDate), Some("2019-05-01"));
        assert_eq!(tag.get_strings(ItemKey::TrackArtist).count(), 2);

        // Al cambiar el título, lo que se escribió es lo que se ve después.
        edit.title = "Solo".into();
        write_metadata(d.path(), &audio, &edit).unwrap();
        let t = scanner::scan_file(d.path(), &audio).unwrap();
        assert_eq!((t.title.as_str(), t.artist.as_str()), ("Solo", "José"));
    }
}
