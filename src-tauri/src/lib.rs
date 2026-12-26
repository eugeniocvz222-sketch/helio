mod commands;
mod db;
mod models;
mod scanner;

use commands::AppState;
use std::path::PathBuf;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config_path: PathBuf = app.path().app_config_dir()?.join("config.json");
            app.manage(AppState::new(config_path));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_library,
            commands::scan_folder,
            commands::set_favorite,
            commands::set_dedication,
            commands::list_playlists,
            commands::create_playlist,
            commands::rename_playlist,
            commands::delete_playlist,
            commands::set_playlist_tracks
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
