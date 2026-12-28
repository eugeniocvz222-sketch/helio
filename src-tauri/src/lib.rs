mod commands;
mod db;
#[cfg(not(target_os = "android"))]
mod desktop_updater;
#[cfg(target_os = "android")]
mod mobile;
mod models;
mod scanner;
mod wifi_sync;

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
            // Sin bandeja (p. ej. si el sistema no la ofrece) la app funciona igual.
            #[cfg(not(target_os = "android"))]
            if let Err(e) = tray::setup(app.handle()) {
                eprintln!("No se pudo crear el icono de la bandeja: {e}");
            }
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
            commands::get_excluded_folders,
            commands::set_excluded_folders,
            commands::get_track_bookmarks,
            commands::add_track_bookmark,
            commands::delete_track_bookmark,
            commands::record_play,
            commands::get_wrapped_stats,
            commands::save_lyrics,
            commands::update_track_metadata,
            commands::scan_library_health,
            commands::wifi_sync_start,
            commands::wifi_sync_stop,
            commands::wifi_sync_status,
            commands::wifi_sync_fetch_manifest,
            commands::wifi_sync_pull,
            commands::get_close_to_tray,
            commands::set_close_to_tray,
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
            mobile::android_download_and_install_update,
            mobile::android_set_equalizer,
            mobile::android_set_playback_params,
            mobile::android_set_audio_options,
            mobile::android_save_or_share_image
        ]);

    #[cfg(not(target_os = "android"))]
    let builder = builder.on_window_event(tray::on_window_event);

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
        commands::get_excluded_folders,
        commands::set_excluded_folders,
        commands::get_track_bookmarks,
        commands::add_track_bookmark,
        commands::delete_track_bookmark,
        commands::record_play,
        commands::get_wrapped_stats,
        commands::save_lyrics,
        commands::update_track_metadata,
        commands::scan_library_health,
        commands::wifi_sync_start,
        commands::wifi_sync_stop,
        commands::wifi_sync_status,
        commands::wifi_sync_fetch_manifest,
        commands::wifi_sync_pull,
        commands::get_close_to_tray,
        commands::set_close_to_tray,
        desktop_updater::desktop_get_app_version,
        desktop_updater::desktop_check_update,
        desktop_updater::desktop_download_and_install_update
    ]);

    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(not(target_os = "android"))]
mod tray {
    use crate::commands::{self, AppState};
    use tauri::{
        AppHandle, Emitter, Manager, Window, WindowEvent,
        menu::{Menu, MenuItem, PredefinedMenuItem},
        tray::TrayIconBuilder,
    };

    const TRAY_ID: &str = "helio";
    const MAIN_WINDOW: &str = "main";

    pub fn setup(app: &AppHandle) -> tauri::Result<()> {
        let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
        let menu = Menu::with_items(
            app,
            &[
                &item("show", "Mostrar Helio")?,
                &PredefinedMenuItem::separator(app)?,
                &item("toggle", "Reproducir / Pausar")?,
                &item("next", "Siguiente")?,
                &item("prev", "Anterior")?,
                &PredefinedMenuItem::separator(app)?,
                &item("quit", "Salir")?,
            ],
        )?;
        let mut tray = TrayIconBuilder::with_id(TRAY_ID)
            .tooltip("Helio")
            .menu(&menu)
            .on_menu_event(|app, event| match event.id().as_ref() {
                "show" => show_main_window(app),
                action @ ("toggle" | "next" | "prev") => {
                    let _ = app.emit("tray-action", action);
                }
                "quit" => app.exit(0),
                _ => {}
            });
        if let Some(icon) = app.default_window_icon() {
            tray = tray.icon(icon.clone());
        }
        tray.build(app)?;
        Ok(())
    }

    fn show_main_window(app: &AppHandle) {
        if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }

    pub fn on_window_event(window: &Window, event: &WindowEvent) {
        let WindowEvent::CloseRequested { api, .. } = event else {
            return;
        };
        // Sin icono en la bandeja no habría forma de recuperar la ventana oculta.
        if window.label() == MAIN_WINDOW
            && window.app_handle().tray_by_id(TRAY_ID).is_some()
            && commands::close_to_tray_enabled(&window.state::<AppState>().config_path)
            && window.hide().is_ok()
        {
            api.prevent_close();
        }
    }
}
