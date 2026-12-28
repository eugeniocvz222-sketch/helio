use crate::models::{
    AlbumRef, BackupBookmark, BackupData, BackupPlaylist, BackupTrack, DailyPlay, DuplicateGroup,
    ExistingTrack, ImportSummary, LibraryHealth, Playlist, RemoteManifestTrack, ScannedTrack, Track,
    TrackBookmark, WrappedAlbumStat, WrappedArtistStat, WrappedStats, WrappedTrackStat,
};
use rusqlite::{Connection, OptionalExtension, params};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis().min(i64::MAX as u128) as i64)
        .unwrap_or(0)
}

pub fn open(root: &Path) -> Result<Connection, String> {
    let app_dir = root.join(".reproductor");
    std::fs::create_dir_all(app_dir.join("covers"))
        .map_err(|e| format!("No se pudo preparar la biblioteca: {e}"))?;
    let conn = Connection::open(app_dir.join("library.db"))
        .map_err(|e| format!("No se pudo abrir la biblioteca: {e}"))?;
    conn.pragma_update(None, "journal_mode", "DELETE")
        .map_err(db_error)?;
    conn.pragma_update(None, "foreign_keys", "ON")
        .map_err(db_error)?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS tracks (
            id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, size INTEGER NOT NULL DEFAULT 0,
            modified_ns INTEGER NOT NULL DEFAULT 0, title TEXT NOT NULL, artist TEXT NOT NULL,
            album TEXT NOT NULL, track_number INTEGER, disc_number INTEGER, year INTEGER,
            duration_secs INTEGER NOT NULL DEFAULT 0, cover_relative TEXT, favorite INTEGER NOT NULL DEFAULT 0,
            dedication TEXT, present INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS playlists (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS playlist_tracks (
            playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
            track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
            position INTEGER NOT NULL, PRIMARY KEY(playlist_id, track_id)
        );"
    ).map_err(db_error)?;
    migrate(&conn)?;
    Ok(conn)
}

/// Columnas añadidas después de la v1; se agregan solo si faltan (idempotente).
const EXTRA_TRACK_COLUMNS: &[(&str, &str)] = &[
    ("format", "TEXT"),
    ("bitrate_kbps", "INTEGER"),
    ("sample_rate_hz", "INTEGER"),
    ("bit_depth", "INTEGER"),
    ("channels", "INTEGER"),
    ("waveform", "TEXT"),
    ("replay_gain_db", "REAL"),
    ("added_at", "INTEGER NOT NULL DEFAULT 0"),
];

fn migrate(conn: &Connection) -> Result<(), String> {
    let existing: Vec<String> = {
        let mut stmt = conn
            .prepare("PRAGMA table_info(tracks)")
            .map_err(db_error)?;
        stmt.query_map([], |r| r.get::<_, String>(1))
            .map_err(db_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_error)?
    };
    for (name, kind) in EXTRA_TRACK_COLUMNS {
        if !existing.iter().any(|c| c.eq_ignore_ascii_case(name)) {
            conn.execute_batch(&format!("ALTER TABLE tracks ADD COLUMN {name} {kind};"))
                .map_err(db_error)?;
        }
    }
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS track_moods (
            track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
            mood TEXT NOT NULL,
            PRIMARY KEY(track_id, mood)
        );
        CREATE TABLE IF NOT EXISTS track_bookmarks (
            id INTEGER PRIMARY KEY AUTOINCREMENT, track_id INTEGER NOT NULL,
            time_secs REAL NOT NULL, label TEXT NOT NULL, created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_track_bookmarks_track_id ON track_bookmarks(track_id);
        CREATE TABLE IF NOT EXISTS play_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT, track_id INTEGER NOT NULL,
            title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL,
            secs INTEGER NOT NULL, played_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_play_history_played_at ON play_history(played_at);",
    )
    .map_err(db_error)
}

fn db_error(e: rusqlite::Error) -> String {
    format!("Error de biblioteca: {e}")
}
fn opt_u32(v: Option<i64>) -> Option<u32> {
    v.and_then(|n| u32::try_from(n).ok())
}

pub fn existing(conn: &Connection) -> Result<Vec<ExistingTrack>, String> {
    let mut stmt = conn.prepare("SELECT path,size,modified_ns,title,artist,album,track_number,disc_number,year,duration_secs,cover_relative,
                                 format,bitrate_kbps,sample_rate_hz,bit_depth,channels,replay_gain_db,added_at FROM tracks")
        .map_err(db_error)?;
    let rows = stmt
        .query_map([], |r| {
            Ok(ExistingTrack {
                relative_path: r.get(0)?,
                size: r.get::<_, i64>(1)?.max(0) as u64,
                modified_ns: r.get(2)?,
                title: r.get(3)?,
                artist: r.get(4)?,
                album: r.get(5)?,
                track_number: opt_u32(r.get(6)?),
                disc_number: opt_u32(r.get(7)?),
                year: opt_u32(r.get(8)?),
                duration_secs: r.get::<_, i64>(9)?.max(0) as u64,
                cover_relative: r.get(10)?,
                format: r.get(11)?,
                bitrate_kbps: opt_u32(r.get(12)?),
                sample_rate_hz: opt_u32(r.get(13)?),
                bit_depth: opt_u32(r.get(14)?),
                channels: opt_u32(r.get(15)?),
                replay_gain_db: r.get(16)?,
                added_at: r.get(17)?,
            })
        })
        .map_err(db_error)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_error)
}

pub fn apply_scan(conn: &mut Connection, scanned: &[ScannedTrack]) -> Result<(), String> {
    let tx = conn.transaction().map_err(db_error)?;
    tx.execute("UPDATE tracks SET present=0", [])
        .map_err(db_error)?;
    for item in scanned {
        upsert_track(&tx, item)?;
    }
    tx.commit().map_err(db_error)
}

/// Inserta o actualiza una pista por su ruta y la marca como presente.
/// `added_at` solo se escribe la primera vez.
pub fn upsert_track(conn: &Connection, item: &ScannedTrack) -> Result<(), String> {
    // Si el archivo cambió (tamaño o fecha), la forma de onda guardada ya no vale.
    conn.execute("INSERT INTO tracks(path,size,modified_ns,title,artist,album,track_number,disc_number,year,duration_secs,cover_relative,
                format,bitrate_kbps,sample_rate_hz,bit_depth,channels,replay_gain_db,added_at,present)
                VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,1)
                ON CONFLICT(path) DO UPDATE SET
                waveform=CASE WHEN tracks.size=excluded.size AND tracks.modified_ns=excluded.modified_ns THEN tracks.waveform ELSE NULL END,
                size=excluded.size,modified_ns=excluded.modified_ns,title=excluded.title,
                artist=excluded.artist,album=excluded.album,track_number=excluded.track_number,disc_number=excluded.disc_number,
                year=excluded.year,duration_secs=excluded.duration_secs,cover_relative=excluded.cover_relative,
                format=excluded.format,bitrate_kbps=excluded.bitrate_kbps,sample_rate_hz=excluded.sample_rate_hz,
                bit_depth=excluded.bit_depth,channels=excluded.channels,replay_gain_db=excluded.replay_gain_db,
                added_at=CASE WHEN tracks.added_at>0 THEN tracks.added_at ELSE excluded.added_at END,present=1",
        params![item.relative_path,item.size.min(i64::MAX as u64) as i64,item.modified_ns,item.title,item.artist,item.album,
            item.track_number.map(i64::from),item.disc_number.map(i64::from),item.year.map(i64::from),
            item.duration_secs.min(i64::MAX as u64) as i64,item.cover_relative,
            item.format,item.bitrate_kbps.map(i64::from),item.sample_rate_hz.map(i64::from),
            item.bit_depth.map(i64::from),item.channels.map(i64::from),
            item.replay_gain_db,item.added_at]).map_err(db_error)?;
    Ok(())
}

fn all_moods(conn: &Connection) -> Result<HashMap<i64, Vec<String>>, String> {
    let mut stmt = conn
        .prepare("SELECT track_id, mood FROM track_moods ORDER BY mood COLLATE NOCASE")
        .map_err(db_error)?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
        .map_err(db_error)?;
    let mut map: HashMap<i64, Vec<String>> = HashMap::new();
    for row in rows {
        let (id, mood) = row.map_err(db_error)?;
        map.entry(id).or_default().push(mood);
    }
    Ok(map)
}

const TRACK_COLUMNS: &str = "id,path,title,artist,album,track_number,disc_number,year,duration_secs,cover_relative,favorite,dedication,
    format,bitrate_kbps,sample_rate_hz,bit_depth,channels,replay_gain_db,added_at";

fn cover_abs(root: &Path, relative: &str) -> String {
    clean_path(&root.join(".reproductor").join("covers").join(relative))
}

/// Convierte una fila de `TRACK_COLUMNS`; `moods` queda vacío para que lo complete quien llama.
fn track_from_row(r: &rusqlite::Row<'_>, root: &Path) -> rusqlite::Result<Track> {
    let rel: String = r.get(1)?;
    let abs = root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
    let cover: Option<String> = r.get(9)?;
    Ok(Track {
        id: r.get(0)?,
        path: clean_path(&abs),
        title: r.get(2)?,
        artist: r.get(3)?,
        album: r.get(4)?,
        track_number: opt_u32(r.get(5)?),
        disc_number: opt_u32(r.get(6)?),
        year: opt_u32(r.get(7)?),
        duration_secs: r.get::<_, i64>(8)?.max(0) as u64,
        cover_path: cover.map(|p| cover_abs(root, &p)),
        favorite: r.get::<_, i64>(10)? != 0,
        dedication: r.get(11)?,
        format: r.get(12)?,
        bitrate_kbps: opt_u32(r.get(13)?),
        sample_rate_hz: opt_u32(r.get(14)?),
        bit_depth: opt_u32(r.get(15)?),
        channels: opt_u32(r.get(16)?),
        replay_gain_db: r.get(17)?,
        added_at: r.get(18)?,
        moods: vec![],
    })
}

pub fn library(conn: &Connection, root: &Path) -> Result<Vec<Track>, String> {
    let mut moods = all_moods(conn)?;
    let mut stmt = conn
        .prepare(&format!(
            "SELECT {TRACK_COLUMNS} FROM tracks WHERE present=1
             ORDER BY artist COLLATE NOCASE, year, album COLLATE NOCASE, disc_number, track_number, title COLLATE NOCASE"
        ))
        .map_err(db_error)?;
    let rows = stmt
        .query_map([], |r| {
            let mut track = track_from_row(r, root)?;
            track.moods = moods.remove(&track.id).unwrap_or_default();
            Ok(track)
        })
        .map_err(db_error)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_error)
}

/// Guarda los datos editados de una pista. Con `cover_relative = None` conserva la portada actual.
#[allow(clippy::too_many_arguments)]
pub fn update_track_metadata_row(
    conn: &Connection,
    root: &Path,
    track_id: i64,
    title: &str,
    artist: &str,
    album: &str,
    year: Option<u32>,
    track_number: Option<u32>,
    size: u64,
    modified_ns: i64,
    cover_relative: Option<&str>,
) -> Result<Track, String> {
    let changed = conn
        .execute(
            "UPDATE tracks SET title=?1,artist=?2,album=?3,year=?4,track_number=?5,size=?6,modified_ns=?7,
             cover_relative=COALESCE(?8,cover_relative) WHERE id=?9",
            params![
                title,
                artist,
                album,
                year.map(i64::from),
                track_number.map(i64::from),
                size.min(i64::MAX as u64) as i64,
                modified_ns,
                cover_relative,
                track_id
            ],
        )
        .map_err(db_error)?;
    if changed == 0 {
        return Err("No se encontró la pista.".into());
    }
    let mut track = conn
        .query_row(
            &format!("SELECT {TRACK_COLUMNS} FROM tracks WHERE id=?1"),
            [track_id],
            |r| track_from_row(r, root),
        )
        .map_err(db_error)?;
    track.moods = all_moods(conn)?.remove(&track_id).unwrap_or_default();
    Ok(track)
}

/// Pistas presentes con su ruta absoluta (para buscar en letras).
pub fn present_track_paths(conn: &Connection, root: &Path) -> Result<Vec<(i64, PathBuf)>, String> {
    let mut stmt = conn
        .prepare("SELECT id,path FROM tracks WHERE present=1 ORDER BY artist COLLATE NOCASE, album COLLATE NOCASE, disc_number, track_number, title COLLATE NOCASE")
        .map_err(db_error)?;
    let rows = stmt
        .query_map([], |r| {
            let rel: String = r.get(1)?;
            Ok((
                r.get::<_, i64>(0)?,
                root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR)),
            ))
        })
        .map_err(db_error)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_error)
}

pub const MAX_MOODS: usize = 12;
pub const MAX_MOOD_CHARS: usize = 30;

/// Recorta, quita vacíos y duplicados (sin distinguir mayúsculas) y valida límites.
pub fn normalize_moods(moods: &[String]) -> Result<Vec<String>, String> {
    let mut out: Vec<String> = Vec::new();
    for m in moods {
        let m = m.trim();
        if m.is_empty() {
            continue;
        }
        if m.chars().count() > MAX_MOOD_CHARS {
            return Err(format!(
                "Cada estado de ánimo puede tener como máximo {MAX_MOOD_CHARS} caracteres."
            ));
        }
        let lower = m.to_lowercase();
        if out.iter().any(|o| o.to_lowercase() == lower) {
            continue;
        }
        out.push(m.to_owned());
    }
    if out.len() > MAX_MOODS {
        return Err(format!(
            "Una pista puede tener como máximo {MAX_MOODS} estados de ánimo."
        ));
    }
    Ok(out)
}

fn replace_moods(tx: &rusqlite::Transaction<'_>, track_id: i64, moods: &[String]) -> Result<(), String> {
    tx.execute("DELETE FROM track_moods WHERE track_id=?1", [track_id])
        .map_err(db_error)?;
    for m in moods {
        tx.execute(
            "INSERT OR IGNORE INTO track_moods(track_id,mood) VALUES(?1,?2)",
            params![track_id, m],
        )
        .map_err(db_error)?;
    }
    Ok(())
}

pub fn set_track_moods(conn: &mut Connection, track_id: i64, moods: &[String]) -> Result<(), String> {
    let moods = normalize_moods(moods)?;
    let tx = conn.transaction().map_err(db_error)?;
    let exists: bool = tx
        .query_row("SELECT EXISTS(SELECT 1 FROM tracks WHERE id=?1)", [track_id], |r| r.get(0))
        .map_err(db_error)?;
    if !exists {
        return Err("No se encontró la pista.".into());
    }
    replace_moods(&tx, track_id, &moods)?;
    tx.commit().map_err(db_error)
}

pub fn get_waveform_cache(conn: &Connection, track_id: i64) -> Result<Option<Vec<f32>>, String> {
    let raw: Option<Option<String>> = conn
        .query_row("SELECT waveform FROM tracks WHERE id=?1", [track_id], |r| r.get(0))
        .optional()
        .map_err(db_error)?;
    Ok(raw
        .flatten()
        .and_then(|s| serde_json::from_str::<Vec<f32>>(&s).ok())
        .filter(|v| !v.is_empty()))
}

pub fn save_waveform_cache(conn: &Connection, track_id: i64, peaks: &[f32]) -> Result<(), String> {
    let parts: Vec<String> = peaks
        .iter()
        .map(|p| {
            let v = if p.is_finite() { (*p * 1000.0).round() / 1000.0 } else { 0.0 };
            // Formato compacto: "0.5" en vez de "0.500".
            let s = format!("{v:.3}");
            let s = s.trim_end_matches('0').trim_end_matches('.');
            if s.is_empty() || s == "-" { "0".to_owned() } else { s.to_owned() }
        })
        .collect();
    let json = format!("[{}]", parts.join(","));
    if conn
        .execute("UPDATE tracks SET waveform=?1 WHERE id=?2", params![json, track_id])
        .map_err(db_error)?
        == 0
    {
        return Err("No se encontró la pista.".into());
    }
    Ok(())
}

fn clean_path(path: &Path) -> String {
    let s = path.to_string_lossy().into_owned();
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_owned()
}

pub fn list_playlists(conn: &Connection) -> Result<Vec<Playlist>, String> {
    let mut stmt = conn
        .prepare("SELECT id,name FROM playlists ORDER BY name COLLATE NOCASE,id")
        .map_err(db_error)?;
    let pairs = stmt
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
        .map_err(db_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(db_error)?;
    pairs.into_iter().map(|(id,name)| {
        let mut s=conn.prepare("SELECT pt.track_id FROM playlist_tracks pt JOIN tracks t ON t.id=pt.track_id WHERE pt.playlist_id=?1 AND t.present=1 ORDER BY pt.position").map_err(db_error)?;
        let ids=s.query_map([id],|r|r.get(0)).map_err(db_error)?.collect::<Result<Vec<i64>,_>>().map_err(db_error)?;
        Ok(Playlist{id,name,track_ids:ids})
    }).collect()
}

pub fn validate_name(name: &str) -> Result<String, String> {
    let value = name.trim();
    if value.is_empty() {
        return Err("El nombre de la playlist no puede estar vacío.".into());
    }
    if value.chars().count() > 100 {
        return Err("El nombre de la playlist no puede superar 100 caracteres.".into());
    }
    Ok(value.to_owned())
}

pub fn create_playlist(conn: &Connection, name: &str) -> Result<Playlist, String> {
    let name = validate_name(name)?;
    conn.execute("INSERT INTO playlists(name) VALUES(?1)", [&name])
        .map_err(db_error)?;
    Ok(Playlist {
        id: conn.last_insert_rowid(),
        name,
        track_ids: vec![],
    })
}
pub fn rename_playlist(conn: &Connection, id: i64, name: &str) -> Result<(), String> {
    let name = validate_name(name)?;
    if conn
        .execute(
            "UPDATE playlists SET name=?1 WHERE id=?2",
            params![name, id],
        )
        .map_err(db_error)?
        == 0
    {
        return Err("No se encontró la playlist.".into());
    }
    Ok(())
}
pub fn delete_playlist(conn: &Connection, id: i64) -> Result<(), String> {
    if conn
        .execute("DELETE FROM playlists WHERE id=?1", [id])
        .map_err(db_error)?
        == 0
    {
        return Err("No se encontró la playlist.".into());
    }
    Ok(())
}

pub fn set_playlist_tracks(conn: &mut Connection, id: i64, ids: &[i64]) -> Result<(), String> {
    let tx = conn.transaction().map_err(db_error)?;
    let exists: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM playlists WHERE id=?1)",
            [id],
            |r| r.get(0),
        )
        .map_err(db_error)?;
    if !exists {
        return Err("No se encontró la playlist.".into());
    }
    let absent;
    {
        let mut s=tx.prepare("SELECT pt.track_id FROM playlist_tracks pt JOIN tracks t ON t.id=pt.track_id WHERE pt.playlist_id=?1 AND t.present=0 ORDER BY pt.position").map_err(db_error)?;
        absent = s
            .query_map([id], |r| r.get::<_, i64>(0))
            .map_err(db_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_error)?;
    }
    let mut unique = std::collections::HashSet::new();
    for tid in ids {
        if !unique.insert(*tid) {
            return Err("La lista contiene pistas repetidas.".into());
        }
        let present: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM tracks WHERE id=?1 AND present=1)",
                [tid],
                |r| r.get(0),
            )
            .map_err(db_error)?;
        if !present {
            return Err("No se encontró una pista disponible.".into());
        }
    }
    tx.execute("DELETE FROM playlist_tracks WHERE playlist_id=?1", [id])
        .map_err(db_error)?;
    for (pos, tid) in ids.iter().chain(absent.iter()).enumerate() {
        tx.execute(
            "INSERT INTO playlist_tracks(playlist_id,track_id,position) VALUES(?1,?2,?3)",
            params![id, tid, pos as i64],
        )
        .map_err(db_error)?;
    }
    tx.commit().map_err(db_error)
}

pub fn set_favorite(conn: &Connection, id: i64, value: bool) -> Result<(), String> {
    if conn
        .execute(
            "UPDATE tracks SET favorite=?1 WHERE id=?2",
            params![value as i64, id],
        )
        .map_err(db_error)?
        == 0
    {
        return Err("No se encontró la pista.".into());
    }
    Ok(())
}
pub fn set_dedication(conn: &Connection, id: i64, text: Option<&str>) -> Result<(), String> {
    if text.is_some_and(|s| s.chars().count() > 2000) {
        return Err("La dedicatoria no puede superar 2000 caracteres.".into());
    }
    let value = text.map(str::trim).filter(|s| !s.is_empty());
    if conn
        .execute(
            "UPDATE tracks SET dedication=?1 WHERE id=?2",
            params![value, id],
        )
        .map_err(db_error)?
        == 0
    {
        return Err("No se encontró la pista.".into());
    }
    Ok(())
}

pub fn track_relative_path(conn: &Connection, id: i64) -> Result<Option<String>, String> {
    conn.query_row("SELECT path FROM tracks WHERE id=?1 AND present=1", [id], |r| {
        r.get(0)
    })
    .optional()
    .map_err(db_error)
}

pub fn export_backup(conn: &Connection) -> Result<BackupData, String> {
    let mut moods = all_moods(conn)?;
    let mut stmt = conn
        .prepare("SELECT id,path,favorite,dedication FROM tracks
                  WHERE favorite=1 OR dedication IS NOT NULL
                     OR EXISTS(SELECT 1 FROM track_moods m WHERE m.track_id=tracks.id)
                  ORDER BY path")
        .map_err(db_error)?;
    let tracks = stmt
        .query_map([], |r| {
            let id: i64 = r.get(0)?;
            Ok(BackupTrack {
                path: r.get(1)?,
                favorite: r.get::<_, i64>(2)? != 0,
                dedication: r.get(3)?,
                moods: moods.remove(&id).unwrap_or_default(),
            })
        })
        .map_err(db_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(db_error)?;

    let mut pl_stmt = conn
        .prepare("SELECT id,name FROM playlists ORDER BY name COLLATE NOCASE,id")
        .map_err(db_error)?;
    let pl_pairs = pl_stmt
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
        .map_err(db_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(db_error)?;

    let mut playlists = Vec::with_capacity(pl_pairs.len());
    for (id, name) in pl_pairs {
        let mut s = conn
            .prepare("SELECT t.path FROM playlist_tracks pt JOIN tracks t ON t.id=pt.track_id WHERE pt.playlist_id=?1 ORDER BY pt.position")
            .map_err(db_error)?;
        let track_paths = s
            .query_map([id], |r| r.get::<_, String>(0))
            .map_err(db_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_error)?;
        playlists.push(BackupPlaylist { name, track_paths });
    }

    let mut bm_stmt = conn
        .prepare("SELECT t.path,b.time_secs,b.label FROM track_bookmarks b JOIN tracks t ON t.id=b.track_id
                  ORDER BY t.path,b.time_secs,b.id")
        .map_err(db_error)?;
    let bookmarks = bm_stmt
        .query_map([], |r| {
            Ok(BackupBookmark {
                track_path: r.get(0)?,
                time_secs: r.get(1)?,
                label: r.get(2)?,
            })
        })
        .map_err(db_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(db_error)?;

    Ok(BackupData {
        version: 1,
        tracks,
        playlists,
        bookmarks,
    })
}

pub fn import_backup(conn: &mut Connection, data: &BackupData) -> Result<ImportSummary, String> {
    let tx = conn.transaction().map_err(db_error)?;
    let mut path_to_id: HashMap<String, i64> = HashMap::new();
    {
        let mut s = tx
            .prepare("SELECT id,path FROM tracks")
            .map_err(db_error)?;
        let rows = s
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
            .map_err(db_error)?;
        for row in rows {
            let (id, path) = row.map_err(db_error)?;
            path_to_id.insert(path.replace('\\', "/").to_lowercase(), id);
        }
    }

    let mut matched_tracks = 0usize;
    for bt in &data.tracks {
        let key = bt.path.replace('\\', "/").to_lowercase();
        let Some(&track_id) = path_to_id.get(&key) else {
            continue;
        };
        matched_tracks += 1;
        if bt.favorite {
            tx.execute("UPDATE tracks SET favorite=1 WHERE id=?1", [track_id])
                .map_err(db_error)?;
        }
        if let Some(ref text) = bt.dedication {
            let trimmed = text.trim();
            if !trimmed.is_empty() && trimmed.chars().count() <= 2000 {
                tx.execute(
                    "UPDATE tracks SET dedication=?1 WHERE id=?2",
                    params![trimmed, track_id],
                )
                .map_err(db_error)?;
            }
        }
        // Solo se tocan los estados de ánimo de las pistas que traen alguno en el respaldo.
        if !bt.moods.is_empty()
            && let Ok(moods) = normalize_moods(&bt.moods)
            && !moods.is_empty()
        {
            replace_moods(&tx, track_id, &moods)?;
        }
    }

    let mut imported_playlists = 0usize;
    for bp in &data.playlists {
        let Ok(name) = validate_name(&bp.name) else {
            continue;
        };
        let existing_id: Option<i64> = tx
            .query_row(
                "SELECT id FROM playlists WHERE name=?1 COLLATE NOCASE ORDER BY id LIMIT 1",
                [&name],
                |r| r.get(0),
            )
            .optional()
            .map_err(db_error)?;
        let pl_id = match existing_id {
            Some(id) => id,
            None => {
                tx.execute("INSERT INTO playlists(name) VALUES(?1)", [&name])
                    .map_err(db_error)?;
                tx.last_insert_rowid()
            }
        };
        let mut seen = std::collections::HashSet::new();
        let mut ids = Vec::new();
        for p in &bp.track_paths {
            let key = p.replace('\\', "/").to_lowercase();
            if let Some(&tid) = path_to_id.get(&key)
                && seen.insert(tid)
            {
                ids.push(tid);
            }
        }
        tx.execute("DELETE FROM playlist_tracks WHERE playlist_id=?1", [pl_id])
            .map_err(db_error)?;
        for (pos, tid) in ids.iter().enumerate() {
            tx.execute(
                "INSERT INTO playlist_tracks(playlist_id,track_id,position) VALUES(?1,?2,?3)",
                params![pl_id, tid, pos as i64],
            )
            .map_err(db_error)?;
        }
        imported_playlists += 1;
    }

    for bb in &data.bookmarks {
        let key = bb.track_path.replace('\\', "/").to_lowercase();
        let Some(&track_id) = path_to_id.get(&key) else {
            continue;
        };
        let (time, label) = normalize_bookmark(bb.time_secs, &bb.label);
        // Importar dos veces el mismo respaldo no duplica marcadores.
        tx.execute(
            "INSERT INTO track_bookmarks(track_id,time_secs,label,created_at)
             SELECT ?1,?2,?3,?4 WHERE NOT EXISTS(
                SELECT 1 FROM track_bookmarks WHERE track_id=?1 AND label=?3 AND ABS(time_secs-?2)<0.001)",
            params![track_id, time, label, now_millis()],
        )
        .map_err(db_error)?;
    }

    tx.commit().map_err(db_error)?;
    Ok(ImportSummary {
        matched_tracks,
        imported_playlists,
    })
}

fn normalize_bookmark(time_secs: f64, label: &str) -> (f64, String) {
    let time = if time_secs.is_finite() { time_secs.max(0.0) } else { 0.0 };
    let label = label.trim();
    (time, if label.is_empty() { "Marcador" } else { label }.to_owned())
}

pub fn get_track_bookmarks(conn: &Connection, track_id: i64) -> Result<Vec<TrackBookmark>, String> {
    let mut stmt = conn
        .prepare("SELECT id,track_id,time_secs,label,created_at FROM track_bookmarks WHERE track_id=?1 ORDER BY time_secs ASC, id ASC")
        .map_err(db_error)?;
    stmt.query_map([track_id], |r| {
        Ok(TrackBookmark {
            id: r.get(0)?,
            track_id: r.get(1)?,
            time_secs: r.get(2)?,
            label: r.get(3)?,
            created_at: r.get(4)?,
        })
    })
    .map_err(db_error)?
    .collect::<Result<Vec<_>, _>>()
    .map_err(db_error)
}

pub fn add_track_bookmark(
    conn: &Connection,
    track_id: i64,
    time_secs: f64,
    label: &str,
) -> Result<TrackBookmark, String> {
    let (time_secs, label) = normalize_bookmark(time_secs, label);
    let created_at = now_millis();
    let inserted = conn
        .execute(
            "INSERT INTO track_bookmarks(track_id,time_secs,label,created_at)
             SELECT id,?2,?3,?4 FROM tracks WHERE id=?1",
            params![track_id, time_secs, label, created_at],
        )
        .map_err(db_error)?;
    if inserted == 0 {
        return Err("No se encontró la pista.".into());
    }
    Ok(TrackBookmark {
        id: conn.last_insert_rowid(),
        track_id,
        time_secs,
        label,
        created_at,
    })
}

pub fn delete_track_bookmark(conn: &Connection, id: i64) -> Result<(), String> {
    if conn
        .execute("DELETE FROM track_bookmarks WHERE id=?1", [id])
        .map_err(db_error)?
        == 0
    {
        return Err("No se encontró el marcador.".into());
    }
    Ok(())
}

pub fn record_play(conn: &Connection, track_id: i64, secs: i64) -> Result<(), String> {
    let inserted = conn
        .execute(
            "INSERT INTO play_history(track_id,title,artist,album,secs,played_at)
             SELECT id,title,artist,album,?2,?3 FROM tracks WHERE id=?1",
            params![track_id, secs.max(0), now_millis()],
        )
        .map_err(db_error)?;
    if inserted == 0 {
        return Err("No se encontró la pista.".into());
    }
    Ok(())
}

/// Historial con los datos actuales de cada pista (o los guardados al reproducirla si ya no existe).
const PLAYS: &str = "(SELECT h.id AS hid, h.track_id AS track_id, h.secs AS secs,
        COALESCE(t.title,h.title) AS title, COALESCE(t.artist,h.artist) AS artist,
        COALESCE(t.album,h.album) AS album, t.cover_relative AS cover
    FROM play_history h LEFT JOIN tracks t ON t.id=h.track_id)";

/// Día local de una reproducción.
const PLAY_DAY: &str = "date(played_at/1000,'unixepoch','localtime')";

fn collect_rows<T>(
    conn: &Connection,
    sql: &str,
    f: impl FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<T>,
) -> Result<Vec<T>, String> {
    conn.prepare(sql)
        .map_err(db_error)?
        .query_map([], f)
        .map_err(db_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(db_error)
}

fn count(r: &rusqlite::Row<'_>, idx: usize) -> rusqlite::Result<u64> {
    Ok(r.get::<_, i64>(idx)?.max(0) as u64)
}

pub fn get_wrapped_stats(conn: &Connection, root: &Path) -> Result<WrappedStats, String> {
    let cover = |c: Option<String>| c.map(|p| cover_abs(root, &p));
    let (total_plays, total_secs, unique_tracks) = conn
        .query_row(
            "SELECT COUNT(*),COALESCE(SUM(secs),0),COUNT(DISTINCT track_id) FROM play_history",
            [],
            |r| Ok((count(r, 0)?, count(r, 1)?, count(r, 2)?)),
        )
        .map_err(db_error)?;

    let top_tracks = collect_rows(
        conn,
        &format!(
            "SELECT track_id,title,artist,album,cover,COUNT(*) AS plays,SUM(secs) AS total,MAX(hid)
             FROM {PLAYS} GROUP BY track_id ORDER BY plays DESC,total DESC,track_id LIMIT 10"
        ),
        |r| {
            Ok(WrappedTrackStat {
                track_id: r.get(0)?,
                title: r.get(1)?,
                artist: r.get(2)?,
                album: r.get(3)?,
                cover_path: cover(r.get(4)?),
                plays: count(r, 5)?,
                total_secs: count(r, 6)?,
            })
        },
    )?;
    let top_artists = collect_rows(
        conn,
        &format!(
            "SELECT artist,COUNT(*) AS plays,SUM(secs) AS total FROM {PLAYS}
             GROUP BY artist COLLATE NOCASE ORDER BY plays DESC,total DESC,artist COLLATE NOCASE LIMIT 10"
        ),
        |r| {
            Ok(WrappedArtistStat {
                artist: r.get(0)?,
                plays: count(r, 1)?,
                total_secs: count(r, 2)?,
            })
        },
    )?;
    let top_albums = collect_rows(
        conn,
        &format!(
            "SELECT album,artist,MAX(cover),COUNT(*) AS plays,SUM(secs) AS total FROM {PLAYS}
             GROUP BY album COLLATE NOCASE,artist COLLATE NOCASE
             ORDER BY plays DESC,total DESC,album COLLATE NOCASE LIMIT 10"
        ),
        |r| {
            Ok(WrappedAlbumStat {
                album: r.get(0)?,
                artist: r.get(1)?,
                cover_path: cover(r.get(2)?),
                plays: count(r, 3)?,
                total_secs: count(r, 4)?,
            })
        },
    )?;
    let daily_heatmap = collect_rows(
        conn,
        &format!(
            "SELECT {PLAY_DAY} AS day,COUNT(*),SUM(secs) FROM play_history
             WHERE day BETWEEN date('now','localtime','-364 days') AND date('now','localtime')
             GROUP BY day ORDER BY day"
        ),
        |r| {
            Ok(DailyPlay {
                date: r.get(0)?,
                count: count(r, 1)?,
                secs: count(r, 2)?,
            })
        },
    )?;
    // Antigüedad en días de cada día con reproducciones: 0 = hoy, 1 = ayer...
    let days_ago = collect_rows(
        conn,
        &format!(
            "SELECT DISTINCT CAST(julianday(date('now','localtime'))-julianday({PLAY_DAY}) AS INTEGER) AS ago
             FROM play_history WHERE {PLAY_DAY}<=date('now','localtime') ORDER BY ago"
        ),
        |r| r.get::<_, i64>(0),
    )?;
    let played_track_ids = collect_rows(
        conn,
        "SELECT DISTINCT track_id FROM play_history ORDER BY track_id",
        |r| r.get(0),
    )?;

    Ok(WrappedStats {
        total_plays,
        total_secs,
        unique_tracks,
        streak_days: streak(&days_ago),
        top_tracks,
        top_artists,
        top_albums,
        daily_heatmap,
        played_track_ids,
    })
}

/// Días seguidos con reproducciones. La racha sigue viva si hoy todavía no se escuchó nada
/// pero ayer sí. `days_ago` viene ordenado y sin repetidos.
fn streak(days_ago: &[i64]) -> u64 {
    match days_ago.first() {
        Some(&first) if first <= 1 => days_ago
            .iter()
            .zip(first..)
            .take_while(|(day, expected)| **day == *expected)
            .count() as u64,
        _ => 0,
    }
}

/// Minúsculas, sin puntuación y con espacios simples.
fn normalize_key(text: &str) -> String {
    let lower = text.to_lowercase();
    let kept: String = lower
        .chars()
        .filter(|c| c.is_alphanumeric() || c.is_whitespace())
        .collect();
    let key = kept.split_whitespace().collect::<Vec<_>>().join(" ");
    // Un título hecho solo de signos ("???") se compara tal cual, no como vacío.
    if key.is_empty() { lower.trim().to_owned() } else { key }
}

fn is_generic(text: &str) -> bool {
    matches!(
        normalize_key(text).as_str(),
        "" | "desconocido"
            | "desconocida"
            | "artista desconocido"
            | "disco desconocido"
            | "álbum desconocido"
            | "album desconocido"
            | "unknown"
            | "unknown artist"
            | "unknown album"
    )
}

/// Un M4A solo informa profundidad de bits cuando contiene audio sin pérdida (ALAC).
fn is_lossless(format: Option<&str>, bit_depth: Option<i64>) -> bool {
    match format.map(str::to_ascii_uppercase).as_deref() {
        Some("FLAC" | "WAV" | "ALAC" | "AIFF" | "AIF" | "APE") => true,
        Some("M4A") => bit_depth.is_some(),
        _ => false,
    }
}

pub fn scan_library_health(conn: &Connection) -> Result<LibraryHealth, String> {
    let mut stmt = conn
        .prepare("SELECT id,title,artist,album,year,cover_relative,format,bit_depth FROM tracks WHERE present=1
                  ORDER BY artist COLLATE NOCASE, album COLLATE NOCASE, disc_number, track_number, id")
        .map_err(db_error)?;
    let mut rows = stmt.query([]).map_err(db_error)?;

    let mut groups: Vec<DuplicateGroup> = Vec::new();
    let mut group_index: HashMap<String, usize> = HashMap::new();
    let mut albums: Vec<(AlbumRef, bool)> = Vec::new();
    let mut album_index: HashMap<(String, String), usize> = HashMap::new();
    let mut missing_metadata_track_ids = Vec::new();
    let (mut lossless_count, mut total_count) = (0usize, 0usize);

    while let Some(r) = rows.next().map_err(db_error)? {
        let id: i64 = r.get(0).map_err(db_error)?;
        let title: String = r.get(1).map_err(db_error)?;
        let artist: String = r.get(2).map_err(db_error)?;
        let album: String = r.get(3).map_err(db_error)?;
        let year: Option<i64> = r.get(4).map_err(db_error)?;
        let cover: Option<String> = r.get(5).map_err(db_error)?;
        let format: Option<String> = r.get(6).map_err(db_error)?;
        let bit_depth: Option<i64> = r.get(7).map_err(db_error)?;

        total_count += 1;
        if is_lossless(format.as_deref(), bit_depth) {
            lossless_count += 1;
        }
        if is_generic(&artist) || is_generic(&album) || year.is_none_or(|y| y <= 0) {
            missing_metadata_track_ids.push(id);
        }

        let has_cover = cover.is_some_and(|c| !c.is_empty());
        let at = *album_index
            .entry((album.to_lowercase(), artist.to_lowercase()))
            .or_insert_with(|| {
                albums.push((
                    AlbumRef {
                        album: album.clone(),
                        artist: artist.clone(),
                        track_count: 0,
                    },
                    false,
                ));
                albums.len() - 1
            });
        albums[at].0.track_count += 1;
        albums[at].1 |= has_cover;

        let key = format!("{}|{}", normalize_key(&title), normalize_key(&artist));
        let at = *group_index.entry(key.clone()).or_insert_with(|| {
            groups.push(DuplicateGroup {
                key,
                title,
                artist,
                track_ids: vec![],
            });
            groups.len() - 1
        });
        groups[at].track_ids.push(id);
    }

    groups.retain(|g| g.track_ids.len() > 1);
    Ok(LibraryHealth {
        duplicate_groups: groups,
        missing_cover_albums: albums
            .into_iter()
            .filter(|(_, has_cover)| !has_cover)
            .map(|(album, _)| album)
            .collect(),
        missing_metadata_track_ids,
        lossless_count,
        total_count,
    })
}

/// Pistas presentes tal como se anuncian a otro dispositivo por WiFi.
pub fn manifest_tracks(conn: &Connection) -> Result<Vec<RemoteManifestTrack>, String> {
    collect_rows(
        conn,
        "SELECT id,title,artist,album,path,size,duration_secs FROM tracks WHERE present=1
         ORDER BY artist COLLATE NOCASE, album COLLATE NOCASE, disc_number, track_number, title COLLATE NOCASE",
        |r| {
            Ok(RemoteManifestTrack {
                id: r.get(0)?,
                title: r.get(1)?,
                artist: r.get(2)?,
                album: r.get(3)?,
                relative_path: r.get(4)?,
                size: count(r, 5)?,
                duration_secs: count(r, 6)?,
            })
        },
    )
}
