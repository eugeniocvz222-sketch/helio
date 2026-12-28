#[cfg(target_os = "android")]
mod android {
    use serde::{Deserialize, Serialize};
    use serde_json::Value;
    use tauri::{
        Manager, Runtime, State,
        plugin::{Builder, PluginHandle, TauriPlugin},
    };

    pub struct MobileState<R: Runtime>(pub PluginHandle<R>);

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct SeekPayload {
        position_ms: u64,
    }

    #[derive(Serialize)]
    struct RepeatPayload {
        mode: String,
    }

    #[derive(Serialize)]
    struct SleepPayload {
        mode: String,
        minutes: u32,
    }

    #[derive(Deserialize, Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct StorageStatus {
        pub granted: bool,
        pub sdk_int: u32,
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct UpdateUrlPayload {
        apk_url: String,
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct EqualizerPayload {
        enabled: bool,
        bands: Vec<f64>,
        bass_boost: i32,
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct PlaybackParamsPayload {
        speed: f64,
        pitch: f64,
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct AudioOptionsPayload {
        replay_gain_linear: f64,
        crossfade_secs: i32,
        auto_resume_bt: bool,
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct SaveImagePayload {
        base64_png: String,
        filename: String,
        share: bool,
    }

    #[derive(Deserialize, Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct FolderPickResult {
        pub path: Option<String>,
        pub cancelled: bool,
    }

    pub fn init<R: Runtime>() -> TauriPlugin<R> {
        Builder::new("reproductor-mobile")
            .setup(|app, api| {
                let handle = api.register_android_plugin("com.reproductor.app", "ReproductorPlugin")?;
                app.manage(MobileState(handle));
                Ok(())
            })
            .build()
    }

    fn err(e: impl std::fmt::Display) -> String {
        format!("Error de reproducción en Android: {e}")
    }

    #[tauri::command]
    pub async fn android_set_queue(
        payload: Value,
        state: State<'_, MobileState<tauri::Wry>>,
    ) -> Result<(), String> {
        let _: Value = state
            .0
            .run_mobile_plugin_async("setQueue", payload)
            .await
            .map_err(err)?;
        Ok(())
    }

    #[tauri::command]
    pub async fn android_play(state: State<'_, MobileState<tauri::Wry>>) -> Result<(), String> {
        let _: Value = state
            .0
            .run_mobile_plugin_async("play", serde_json::json!({}))
            .await
            .map_err(err)?;
        Ok(())
    }

    #[tauri::command]
    pub async fn android_pause(state: State<'_, MobileState<tauri::Wry>>) -> Result<(), String> {
        let _: Value = state
            .0
            .run_mobile_plugin_async("pause", serde_json::json!({}))
            .await
            .map_err(err)?;
        Ok(())
    }

    #[tauri::command]
    pub async fn android_next(state: State<'_, MobileState<tauri::Wry>>) -> Result<(), String> {
        let _: Value = state
            .0
            .run_mobile_plugin_async("next", serde_json::json!({}))
            .await
            .map_err(err)?;
        Ok(())
    }

    #[tauri::command]
    pub async fn android_prev(state: State<'_, MobileState<tauri::Wry>>) -> Result<(), String> {
        let _: Value = state
            .0
            .run_mobile_plugin_async("prev", serde_json::json!({}))
            .await
            .map_err(err)?;
        Ok(())
    }

    #[tauri::command]
    pub async fn android_seek(
        position_ms: u64,
        state: State<'_, MobileState<tauri::Wry>>,
    ) -> Result<(), String> {
        let _: Value = state
            .0
            .run_mobile_plugin_async("seek", SeekPayload { position_ms })
            .await
            .map_err(err)?;
        Ok(())
    }

    #[tauri::command]
    pub async fn android_set_repeat(
        mode: String,
        state: State<'_, MobileState<tauri::Wry>>,
    ) -> Result<(), String> {
        let _: Value = state
            .0
            .run_mobile_plugin_async("setRepeat", RepeatPayload { mode })
            .await
            .map_err(err)?;
        Ok(())
    }

    #[tauri::command]
    pub async fn android_set_sleep_timer(
        mode: String,
        minutes: u32,
        state: State<'_, MobileState<tauri::Wry>>,
    ) -> Result<(), String> {
        let _: Value = state
            .0
            .run_mobile_plugin_async("setSleepTimer", SleepPayload { mode, minutes })
            .await
            .map_err(err)?;
        Ok(())
    }

    #[tauri::command]
    pub async fn android_get_state(
        state: State<'_, MobileState<tauri::Wry>>,
    ) -> Result<Value, String> {
        state
            .0
            .run_mobile_plugin_async("getState", serde_json::json!({}))
            .await
            .map_err(err)
    }

    #[tauri::command]
    pub async fn android_check_storage_permission(
        state: State<'_, MobileState<tauri::Wry>>,
    ) -> Result<StorageStatus, String> {
        state
            .0
            .run_mobile_plugin_async("checkStoragePermission", serde_json::json!({}))
            .await
            .map_err(err)
    }

    #[tauri::command]
    pub async fn android_request_storage_permission(
        state: State<'_, MobileState<tauri::Wry>>,
    ) -> Result<StorageStatus, String> {
        state
            .0
            .run_mobile_plugin_async("requestStoragePermission", serde_json::json!({}))
            .await
            .map_err(err)
    }

    #[tauri::command]
    pub async fn android_pick_folder_tree(
        state: State<'_, MobileState<tauri::Wry>>,
    ) -> Result<FolderPickResult, String> {
        state
            .0
            .run_mobile_plugin_async("pickFolderTree", serde_json::json!({}))
            .await
            .map_err(err)
    }

    #[tauri::command]
    pub async fn android_get_app_version(
        state: State<'_, MobileState<tauri::Wry>>,
    ) -> Result<Value, String> {
        state
            .0
            .run_mobile_plugin_async("getAppVersion", serde_json::json!({}))
            .await
            .map_err(err)
    }

    #[tauri::command]
    pub async fn android_check_update(
        state: State<'_, MobileState<tauri::Wry>>,
    ) -> Result<Value, String> {
        state
            .0
            .run_mobile_plugin_async("checkUpdate", serde_json::json!({}))
            .await
            .map_err(err)
    }

    #[tauri::command]
    pub async fn android_download_and_install_update(
        apk_url: String,
        state: State<'_, MobileState<tauri::Wry>>,
    ) -> Result<Value, String> {
        state
            .0
            .run_mobile_plugin_async("downloadAndInstallUpdate", UpdateUrlPayload { apk_url })
            .await
            .map_err(err)
    }

    #[tauri::command]
    pub async fn android_set_equalizer(
        enabled: bool,
        bands: Vec<f64>,
        bass_boost: i32,
        state: State<'_, MobileState<tauri::Wry>>,
    ) -> Result<(), String> {
        let _: Value = state
            .0
            .run_mobile_plugin_async("setEqualizer", EqualizerPayload { enabled, bands, bass_boost })
            .await
            .map_err(err)?;
        Ok(())
    }

    #[tauri::command]
    pub async fn android_set_playback_params(
        speed: f64,
        pitch: f64,
        state: State<'_, MobileState<tauri::Wry>>,
    ) -> Result<(), String> {
        let _: Value = state
            .0
            .run_mobile_plugin_async("setPlaybackParams", PlaybackParamsPayload { speed, pitch })
            .await
            .map_err(err)?;
        Ok(())
    }

    #[tauri::command]
    pub async fn android_set_audio_options(
        replay_gain_linear: f64,
        crossfade_secs: i32,
        auto_resume_bt: bool,
        state: State<'_, MobileState<tauri::Wry>>,
    ) -> Result<(), String> {
        let _: Value = state
            .0
            .run_mobile_plugin_async(
                "setAudioOptions",
                AudioOptionsPayload {
                    replay_gain_linear,
                    crossfade_secs,
                    auto_resume_bt,
                },
            )
            .await
            .map_err(err)?;
        Ok(())
    }

    #[tauri::command]
    pub async fn android_save_or_share_image(
        base64_png: String,
        filename: String,
        share: bool,
        state: State<'_, MobileState<tauri::Wry>>,
    ) -> Result<Value, String> {
        state
            .0
            .run_mobile_plugin_async(
                "saveOrShareImage",
                SaveImagePayload {
                    base64_png,
                    filename,
                    share,
                },
            )
            .await
            .map_err(err)
    }
}

#[cfg(target_os = "android")]
pub use android::*;
