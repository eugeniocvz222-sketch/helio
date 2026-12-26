use crate::models::{
    BackupData, BackupPlaylist, BackupTrack, ExistingTrack, ImportSummary, Playlist, ScannedTrack,
    Track,
};
use rusqlite::{Connection, OptionalExtension, params};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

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
        );",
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
                                 format,bitrate_kbps,sample_rate_hz,bit_depth,channels FROM tracks")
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
        // Si el archivo cambió (tamaño o fecha), la forma de onda guardada ya no vale.
        tx.execute("INSERT INTO tracks(path,size,modified_ns,title,artist,album,track_number,disc_number,year,duration_secs,cover_relative,
                    format,bitrate_kbps,sample_rate_hz,bit_depth,channels,present)
                    VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,1)
                    ON CONFLICT(path) DO UPDATE SET
                    waveform=CASE WHEN tracks.size=excluded.size AND tracks.modified_ns=excluded.modified_ns THEN tracks.waveform ELSE NULL END,
                    size=excluded.size,modified_ns=excluded.modified_ns,title=excluded.title,
                    artist=excluded.artist,album=excluded.album,track_number=excluded.track_number,disc_number=excluded.disc_number,
                    year=excluded.year,duration_secs=excluded.duration_secs,cover_relative=excluded.cover_relative,
                    format=excluded.format,bitrate_kbps=excluded.bitrate_kbps,sample_rate_hz=excluded.sample_rate_hz,
                    bit_depth=excluded.bit_depth,channels=excluded.channels,present=1",
            params![item.relative_path,item.size.min(i64::MAX as u64) as i64,item.modified_ns,item.title,item.artist,item.album,
                item.track_number.map(i64::from),item.disc_number.map(i64::from),item.year.map(i64::from),
                item.duration_secs.min(i64::MAX as u64) as i64,item.cover_relative,
                item.format,item.bitrate_kbps.map(i64::from),item.sample_rate_hz.map(i64::from),
                item.bit_depth.map(i64::from),item.channels.map(i64::from)]).map_err(db_error)?;
    }
    tx.commit().map_err(db_error)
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

pub fn library(conn: &Connection, root: &Path) -> Result<Vec<Track>, String> {
    let mut moods = all_moods(conn)?;
    let mut stmt = conn.prepare("SELECT id,path,title,artist,album,track_number,disc_number,year,duration_secs,cover_relative,favorite,dedication,
                                 format,bitrate_kbps,sample_rate_hz,bit_depth,channels
                                 FROM tracks WHERE present=1 ORDER BY artist COLLATE NOCASE, year, album COLLATE NOCASE, disc_number, track_number, title COLLATE NOCASE")
        .map_err(db_error)?;
    let rows = stmt
        .query_map([], |r| {
            let rel: String = r.get(1)?;
            let abs = root.join(PathBuf::from(
                rel.replace('/', std::path::MAIN_SEPARATOR_STR),
            ));
            let cover: Option<String> = r.get(9)?;
            let id: i64 = r.get(0)?;
            Ok(Track {
                id,
                path: clean_path(&abs),
                title: r.get(2)?,
                artist: r.get(3)?,
                album: r.get(4)?,
                track_number: opt_u32(r.get(5)?),
                disc_number: opt_u32(r.get(6)?),
                year: opt_u32(r.get(7)?),
                duration_secs: r.get::<_, i64>(8)?.max(0) as u64,
                cover_path: cover
                    .map(|p| clean_path(&root.join(".reproductor").join("covers").join(p))),
                favorite: r.get::<_, i64>(10)? != 0,
                dedication: r.get(11)?,
                format: r.get(12)?,
                bitrate_kbps: opt_u32(r.get(13)?),
                sample_rate_hz: opt_u32(r.get(14)?),
                bit_depth: opt_u32(r.get(15)?),
                channels: opt_u32(r.get(16)?),
                moods: moods.remove(&id).unwrap_or_default(),
            })
        })
        .map_err(db_error)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_error)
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

    Ok(BackupData {
        version: 1,
        tracks,
        playlists,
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

    tx.commit().map_err(db_error)?;
    Ok(ImportSummary {
        matched_tracks,
        imported_playlists,
    })
}
