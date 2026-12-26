use crate::{
    db,
    models::{BackupData, ImportSummary, Library, ScanProgress},
    scanner,
};
use rusqlite::Connection;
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
}
impl AppState {
    pub fn new(config_path: PathBuf) -> Self {
        Self {
            inner: Arc::new(Mutex::new(RuntimeState {
                folder: None,
                conn: None,
            })),
            config_path,
        }
    }
}

fn lock_error() -> String {
    "No se pudo acceder al estado de la biblioteca.".into()
}
fn config_folder(path: &Path) -> Option<PathBuf> {
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str::<serde_json::Value>(&text)
        .ok()?
        .get("folder")?
        .as_str()
        .map(PathBuf::from)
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
fn scan_into(folder: &Path, app: Option<&AppHandle>) -> Result<(Connection, Library), String> {
    let mut conn = db::open(folder)?;
    let scanned = scanner::scan_with_progress(folder, &db::existing(&conn)?, |current, total| {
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
    let (conn, library) = scan_into(&folder, app)?;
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
fn config_save(path: &Path, folder: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("No se pudo guardar la carpeta: {e}"))?;
    }
    let tmp = path.with_extension("json.tmp");
    let value = serde_json::json!({"folder":clean_path(folder)});
    std::fs::write(&tmp, serde_json::to_vec(&value).map_err(|e| e.to_string())?)
        .map_err(|e| format!("No se pudo guardar la carpeta: {e}"))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("No se pudo guardar la carpeta: {e}"))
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
        let (conn, library) = scan_into(&canonical, Some(&app_clone))?;
        // La carpeta portatil no se guarda como ruta fija: asi se puede mover todo junto.
        let portable = portable_folder().and_then(|p| std::fs::canonicalize(p).ok());
        if portable.as_deref() == Some(canonical.as_path()) {
            if config.exists() {
                std::fs::remove_file(&config)
                    .map_err(|e| format!("No se pudo guardar la carpeta: {e}"))?;
            }
        } else {
            config_save(&config, &canonical)?;
        }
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
    let mut s = state.inner.lock().map_err(|_| lock_error())?;
    if s.conn.is_none() {
        library_locked(&mut s, &state.config_path, None)?;
    }
    f(s.conn
        .as_mut()
        .ok_or("Primero elige una carpeta de música.")?)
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
}
