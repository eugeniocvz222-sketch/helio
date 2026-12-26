use serde::Serialize;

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
}

pub struct ScanResult {
    pub tracks: Vec<ScannedTrack>,
}
