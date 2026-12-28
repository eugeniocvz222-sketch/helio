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
    pub replay_gain_db: Option<f32>,
    /// Milisegundos Unix en que la pista entró a la biblioteca (0 = todavía sin calcular).
    pub added_at: i64,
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
    /// Ausente en respaldos anteriores a la v0.3: se trata como lista vacía.
    #[serde(default)]
    pub bookmarks: Vec<BackupBookmark>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupBookmark {
    pub track_path: String,
    pub time_secs: f64,
    pub label: String,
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
    pub replay_gain_db: Option<f32>,
    /// Milisegundos Unix en que la pista entró a la biblioteca (0 = todavía sin calcular).
    pub added_at: i64,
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
    pub replay_gain_db: Option<f32>,
    /// Milisegundos Unix en que la pista entró a la biblioteca (0 = todavía sin calcular).
    pub added_at: i64,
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

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackBookmark {
    pub id: i64,
    pub track_id: i64,
    pub time_secs: f64,
    pub label: String,
    pub created_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyPlay {
    pub date: String,
    pub count: u64,
    pub secs: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WrappedTrackStat {
    pub track_id: i64,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub cover_path: Option<String>,
    pub plays: u64,
    pub total_secs: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WrappedArtistStat {
    pub artist: String,
    pub plays: u64,
    pub total_secs: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WrappedAlbumStat {
    pub album: String,
    pub artist: String,
    pub cover_path: Option<String>,
    pub plays: u64,
    pub total_secs: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WrappedStats {
    pub total_plays: u64,
    pub total_secs: u64,
    pub unique_tracks: u64,
    pub streak_days: u64,
    pub top_tracks: Vec<WrappedTrackStat>,
    pub top_artists: Vec<WrappedArtistStat>,
    pub top_albums: Vec<WrappedAlbumStat>,
    pub daily_heatmap: Vec<DailyPlay>,
    pub played_track_ids: Vec<i64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub key: String,
    pub title: String,
    pub artist: String,
    pub track_ids: Vec<i64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlbumRef {
    pub album: String,
    pub artist: String,
    pub track_count: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryHealth {
    pub duplicate_groups: Vec<DuplicateGroup>,
    pub missing_cover_albums: Vec<AlbumRef>,
    pub missing_metadata_track_ids: Vec<i64>,
    pub lossless_count: usize,
    pub total_count: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WifiSyncStatus {
    pub running: bool,
    pub url: Option<String>,
    pub ip: Option<String>,
    pub port: Option<u16>,
    pub pin: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WifiSyncPullResult {
    pub downloaded_tracks: usize,
    pub imported_meta: usize,
    pub imported_playlists: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteManifestTrack {
    pub id: i64,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub relative_path: String,
    pub size: u64,
    pub duration_secs: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteManifest {
    pub app: String,
    pub version: String,
    pub track_count: usize,
    pub tracks: Vec<RemoteManifestTrack>,
}
