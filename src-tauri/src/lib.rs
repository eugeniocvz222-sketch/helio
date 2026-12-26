mod commands;
mod db;
#[cfg(not(target_os = "android"))]
mod desktop_updater;
#[cfg(target_os = "android")]
mod mobile;
mod models;
mod scanner;

use commands::AppState;
use std::path::PathBuf;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            #[cfg(not(target_os = "android"))]
            desktop_updater::cleanup_old_exe();
            let config_path: PathBuf = app.path().app_config_dir()?.join("config.json");
            app.manage(AppState::new(config_path));
            Ok(())
        });

    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(mobile::init())
        .invoke_handler(tauri::generate_handler![
            commands::get_library,
            commands::scan_folder,
            commands::set_favorite,
            commands::set_dedication,
            commands::list_playlists,
            commands::create_playlist,
            commands::rename_playlist,
            commands::delete_playlist,
            commands::set_playlist_tracks,
            commands::get_lyrics,
            commands::export_backup,
            commands::import_backup,
            commands::list_suggested_folders,
            commands::set_track_moods,
            commands::get_album_images,
            commands::get_waveform,
            commands::save_waveform,
            commands::search_lyrics,
            mobile::android_set_queue,
            mobile::android_play,
            mobile::android_pause,
            mobile::android_next,
            mobile::android_prev,
            mobile::android_seek,
            mobile::android_set_repeat,
            mobile::android_set_sleep_timer,
            mobile::android_get_state,
            mobile::android_check_storage_permission,
            mobile::android_request_storage_permission,
            mobile::android_pick_folder_tree,
            mobile::android_get_app_version,
            mobile::android_check_update,
            mobile::android_download_and_install_update
        ]);

    #[cfg(not(target_os = "android"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        commands::get_library,
        commands::scan_folder,
        commands::set_favorite,
        commands::set_dedication,
        commands::list_playlists,
        commands::create_playlist,
        commands::rename_playlist,
        commands::delete_playlist,
        commands::set_playlist_tracks,
        commands::get_lyrics,
        commands::export_backup,
        commands::import_backup,
        commands::list_suggested_folders,
        commands::set_track_moods,
        commands::get_album_images,
        commands::get_waveform,
        commands::save_waveform,
        commands::search_lyrics,
        desktop_updater::desktop_get_app_version,
        desktop_updater::desktop_check_update,
        desktop_updater::desktop_download_and_install_update
    ]);

    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
