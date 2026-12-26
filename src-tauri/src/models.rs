use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: i64,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    pub year: Option<u32>,
    pub duration_secs: u64,
    pub cover_path: Option<String>,
    pub favorite: bool,
    pub dedication: Option<String>,
    pub format: Option<String>,
    pub bitrate_kbps: Option<u32>,
    pub sample_rate_hz: Option<u32>,
    pub bit_depth: Option<u32>,
    pub channels: Option<u32>,
    pub moods: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Library {
    pub folder: Option<String>,
    pub tracks: Vec<Track>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub id: i64,
    pub name: String,
    pub track_ids: Vec<i64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub current: usize,
    pub total: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupTrack {
    pub path: String,
    pub favorite: bool,
    pub dedication: Option<String>,
    /// Ausente en respaldos v1: se trata como lista vacía.
    #[serde(default)]
    pub moods: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupPlaylist {
    pub name: String,
    pub track_paths: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupData {
    pub version: u32,
    pub tracks: Vec<BackupTrack>,
    pub playlists: Vec<BackupPlaylist>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub matched_tracks: usize,
    pub imported_playlists: usize,
}

#[derive(Clone, Debug)]
pub struct ExistingTrack {
    pub relative_path: String,
    pub size: u64,
    pub modified_ns: i64,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    pub year: Option<u32>,
    pub duration_secs: u64,
    pub cover_relative: Option<String>,
    pub format: Option<String>,
    pub bitrate_kbps: Option<u32>,
    pub sample_rate_hz: Option<u32>,
    pub bit_depth: Option<u32>,
    pub channels: Option<u32>,
}

#[derive(Clone, Debug)]
pub struct ScannedTrack {
    pub relative_path: String,
    pub size: u64,
    pub modified_ns: i64,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    pub year: Option<u32>,
    pub duration_secs: u64,
    pub cover_relative: Option<String>,
    pub format: Option<String>,
    pub bitrate_kbps: Option<u32>,
    pub sample_rate_hz: Option<u32>,
    pub bit_depth: Option<u32>,
    pub channels: Option<u32>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsSearchHit {
    pub track_id: i64,
    pub snippet: String,
}

pub struct ScanResult {
    pub tracks: Vec<ScannedTrack>,
}
