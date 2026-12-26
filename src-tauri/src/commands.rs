use crate::{db, models::Library, scanner};
use rusqlite::Connection;
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Manager, State};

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
/// Carpeta `Musica` junto al programa: permite llevar todo en una sola carpeta.
fn portable_folder() -> Option<PathBuf> {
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
/// La carpeta elegida a mano manda; si no hay o ya no existe, la que viaja con el programa.
fn resolve_folder(config_path: &Path) -> Option<PathBuf> {
    config_folder(config_path)
        .filter(|f| f.is_dir())
        .or_else(portable_folder)
}
fn scan_into(folder: &Path) -> Result<(Connection, Library), String> {
    let mut conn = db::open(folder)?;
    let scanned = scanner::scan(folder, &db::existing(&conn)?)?;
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
fn library_locked(state: &mut RuntimeState, config_path: &Path) -> Result<Library, String> {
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
    let (conn, library) = scan_into(&folder)?;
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
    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut s = shared.lock().map_err(|_| lock_error())?;
        library_locked(&mut s, &config)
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
    let result = tauri::async_runtime::spawn_blocking(move || {
        let (conn, library) = scan_into(&canonical)?;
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
        library_locked(&mut s, &state.config_path)?;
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
