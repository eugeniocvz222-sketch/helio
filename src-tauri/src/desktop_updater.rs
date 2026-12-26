use serde::Serialize;
use serde_json::Value;
use std::io::Write;
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const GITHUB_REPO: &str = "eugeniocvz222-sketch/helio";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppVersionInfo {
    pub version_name: String,
    pub version_code: u32,
    pub repo: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckInfo {
    pub available: bool,
    pub current_version: String,
    pub latest_version: String,
    pub notes: String,
    pub apk_url: Option<String>,
    pub apk_size: u64,
    pub release_url: Option<String>,
    pub no_releases_yet: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub percent: i32,
    pub downloaded_bytes: u64,
    pub total_bytes: i64,
}

#[derive(Serialize)]
pub struct InstallResult {
    pub status: String,
}

pub fn cleanup_old_exe() {
    if let Ok(exe) = std::env::current_exe() {
        let old = old_exe_path(&exe);
        if old.is_file() {
            let _ = std::fs::remove_file(old);
        }
    }
}

fn old_exe_path(exe: &std::path::Path) -> PathBuf {
    let mut name = exe.as_os_str().to_os_string();
    name.push(".old");
    PathBuf::from(name)
}

fn parse_version_parts(raw: &str) -> Vec<u32> {
    let clean = raw
        .trim()
        .trim_start_matches(['v', 'V'])
        .split('-')
        .next()
        .unwrap_or("");
    clean
        .split('.')
        .map(|s| s.parse::<u32>().unwrap_or(0))
        .collect()
}

pub fn is_newer_version(latest: &str, current: &str) -> bool {
    let a = parse_version_parts(latest);
    let b = parse_version_parts(current);
    let max_len = a.len().max(b.len());
    for i in 0..max_len {
        let av = a.get(i).copied().unwrap_or(0);
        let bv = b.get(i).copied().unwrap_or(0);
        if av != bv {
            return av > bv;
        }
    }
    false
}

fn is_allowed_download_url(url: &str) -> bool {
    url.starts_with("https://github.com/")
        || url.starts_with("https://objects.githubusercontent.com/")
        || url.starts_with("https://release-assets.githubusercontent.com/")
}

fn build_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .user_agent(format!("Helio-Windows/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("No se pudo iniciar la conexión: {e}"))
}

#[tauri::command]
pub fn desktop_get_app_version() -> AppVersionInfo {
    AppVersionInfo {
        version_name: env!("CARGO_PKG_VERSION").to_owned(),
        version_code: 1,
        repo: GITHUB_REPO.to_owned(),
    }
}

#[tauri::command]
pub async fn desktop_check_update() -> Result<UpdateCheckInfo, String> {
    let current = env!("CARGO_PKG_VERSION").to_owned();
    let client = build_client(10)?;
    let url = format!("https://api.github.com/repos/{GITHUB_REPO}/releases/latest");
    let resp = client
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|_| "Sin conexión para buscar actualizaciones.".to_owned())?;

    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(UpdateCheckInfo {
            available: false,
            current_version: current.clone(),
            latest_version: current,
            notes: String::new(),
            apk_url: None,
            apk_size: 0,
            release_url: None,
            no_releases_yet: true,
        });
    }
    if !resp.status().is_success() {
        return Err(format!(
            "No se pudo comprobar actualizaciones (HTTP {}).",
            resp.status().as_u16()
        ));
    }
    let body_text = resp
        .text()
        .await
        .map_err(|_| "No se pudo leer la respuesta de GitHub.".to_owned())?;
    let json: Value = serde_json::from_str(&body_text)
        .map_err(|_| "Respuesta inválida al buscar actualizaciones.".to_owned())?;

    let tag = json
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or(&current);
    let latest_version = tag.trim().trim_start_matches(['v', 'V']).to_owned();
    let notes = json
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .chars()
        .take(600)
        .collect::<String>();
    let release_url = json
        .get("html_url")
        .and_then(|v| v.as_str())
        .map(str::to_owned);

    let mut exe_url: Option<String> = None;
    let mut exe_size: u64 = 0;
    let mut best_score = 0u8;

    if let Some(assets) = json.get("assets").and_then(|v| v.as_array()) {
        for asset in assets {
            let name = asset.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let lower = name.to_lowercase();
            if !lower.ends_with(".exe") {
                continue;
            }
            let dl_url = asset
                .get("browser_download_url")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if dl_url.is_empty() {
                continue;
            }
            let is_installer = lower.contains("setup") || lower.contains("installer");
            let score = if (lower.contains("helio") || lower.contains("reproductor")) && !is_installer
            {
                3
            } else if !is_installer {
                2
            } else {
                1
            };
            if score > best_score {
                best_score = score;
                exe_url = Some(dl_url.to_owned());
                exe_size = asset.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
            }
        }
    }

    let available = exe_url.is_some() && is_newer_version(&latest_version, &current);
    Ok(UpdateCheckInfo {
        available,
        current_version: current,
        latest_version,
        notes,
        apk_url: exe_url,
        apk_size: exe_size,
        release_url,
        no_releases_yet: false,
    })
}

#[tauri::command]
pub async fn desktop_download_and_install_update(
    url: String,
    app: AppHandle,
) -> Result<InstallResult, String> {
    let url = url.trim().to_owned();
    if !is_allowed_download_url(&url) {
        return Err("Enlace de actualización no válido.".into());
    }

    let client = build_client(120)?;
    let mut resp = client
        .get(&url)
        .send()
        .await
        .map_err(|_| "Error al descargar la actualización. Revisa tu conexión.".to_owned())?;
    if !resp.status().is_success() {
        return Err(format!(
            "No se pudo descargar la actualización (HTTP {}).",
            resp.status().as_u16()
        ));
    }

    let current_exe =
        std::env::current_exe().map_err(|e| format!("No se pudo ubicar el ejecutable: {e}"))?;
    let exe_dir = current_exe.parent().map(PathBuf::from);
    let preferred_tmp = exe_dir
        .as_ref()
        .map(|d| d.join("Helio-update.exe.tmp"));
    let fallback_tmp = std::env::temp_dir().join("Helio-update.exe.tmp");

    let (tmp_path, mut file, in_exe_dir) = match preferred_tmp.and_then(|p| {
        std::fs::File::create(&p).ok().map(|f| (p, f))
    }) {
        Some((p, f)) => (p, f, true),
        None => {
            let f = std::fs::File::create(&fallback_tmp)
                .map_err(|e| format!("No se pudo crear el archivo temporal: {e}"))?;
            (fallback_tmp, f, false)
        }
    };

    let total_bytes = resp.content_length().map(|n| n as i64).unwrap_or(-1);
    let mut downloaded: u64 = 0;
    let mut first_bytes: [u8; 2] = [0; 2];
    let mut got_header = false;
    let mut last_emit = Instant::now() - Duration::from_secs(1);

    let _ = app.emit(
        "update-progress",
        UpdateProgressEvent {
            percent: 0,
            downloaded_bytes: 0,
            total_bytes,
        },
    );

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|_| {
            let _ = std::fs::remove_file(&tmp_path);
            "Error al descargar la actualización.".to_owned()
        })?
    {
        if !got_header && chunk.len() >= 2 {
            first_bytes = [chunk[0], chunk[1]];
            got_header = true;
        }
        file.write_all(&chunk).map_err(|e| {
            let _ = std::fs::remove_file(&tmp_path);
            format!("No se pudo guardar la actualización: {e}")
        })?;
        downloaded += chunk.len() as u64;
        if last_emit.elapsed() >= Duration::from_millis(150) {
            last_emit = Instant::now();
            let percent = if total_bytes > 0 {
                ((downloaded as i128 * 100) / total_bytes as i128).clamp(0, 99) as i32
            } else {
                -1
            };
            let _ = app.emit(
                "update-progress",
                UpdateProgressEvent {
                    percent,
                    downloaded_bytes: downloaded,
                    total_bytes,
                },
            );
        }
    }
    drop(file);

    if downloaded < 1_000_000 || first_bytes != *b"MZ" {
        let _ = std::fs::remove_file(&tmp_path);
        return Err("El archivo descargado parece incompleto o no es un ejecutable válido.".into());
    }

    let _ = app.emit(
        "update-progress",
        UpdateProgressEvent {
            percent: 100,
            downloaded_bytes: downloaded,
            total_bytes: if total_bytes > 0 {
                total_bytes
            } else {
                downloaded as i64
            },
        },
    );

    if in_exe_dir {
        let old = old_exe_path(&current_exe);
        if old.exists() {
            let _ = std::fs::remove_file(&old);
        }
        if std::fs::rename(&current_exe, &old).is_ok() {
            if std::fs::rename(&tmp_path, &current_exe).is_ok() {
                if std::process::Command::new(&current_exe).spawn().is_ok() {
                    let app_clone = app.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_millis(250));
                        app_clone.exit(0);
                    });
                    return Ok(InstallResult {
                        status: "restarting".into(),
                    });
                }
            } else {
                // Rollback rename if move failed
                let _ = std::fs::rename(&old, &current_exe);
            }
        }
    }

    // Fallback when executable folder is read-only
    let fallback_exe = std::env::temp_dir().join("Helio-update.exe");
    let _ = std::fs::remove_file(&fallback_exe);
    let target = if std::fs::rename(&tmp_path, &fallback_exe).is_ok() {
        fallback_exe
    } else {
        tmp_path
    };
    std::process::Command::new(&target)
        .spawn()
        .map_err(|e| format!("No se pudo abrir la nueva versión: {e}"))?;
    Ok(InstallResult {
        status: "installing".into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_versions_correctly() {
        assert!(is_newer_version("0.2.0", "0.1.0"));
        assert!(is_newer_version("v1.0.0", "0.9.9"));
        assert!(is_newer_version("0.1.10", "0.1.2"));
        assert!(is_newer_version("0.2.0-beta.1", "0.1.9"));
        assert!(!is_newer_version("0.1.0", "0.1.0"));
        assert!(!is_newer_version("v0.1.0", "0.1.0"));
        assert!(!is_newer_version("0.0.9", "0.1.0"));
    }

    #[test]
    fn validates_github_download_urls() {
        assert!(is_allowed_download_url(
            "https://github.com/eugeniocvz222-sketch/helio/releases/download/v0.2.0/Helio.exe"
        ));
        assert!(is_allowed_download_url(
            "https://objects.githubusercontent.com/some/asset"
        ));
        assert!(!is_allowed_download_url("http://github.com/evil.exe"));
        assert!(!is_allowed_download_url("https://example.com/Helio.exe"));
    }
}
