use crate::models::{ExistingTrack, ScanResult, ScannedTrack};
use lofty::picture::PictureType;
use lofty::prelude::*;
use lofty::probe::Probe;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};
use walkdir::WalkDir;

pub const AUDIO_EXTS: &[&str] = &["mp3", "m4a", "aac", "flac", "wav", "ogg", "opus"];

pub fn is_audio_path(path: &Path) -> bool {
    path.extension()
        .and_then(|x| x.to_str())
        .is_some_and(|x| AUDIO_EXTS.iter().any(|a| x.eq_ignore_ascii_case(a)))
}

#[cfg(test)]
pub fn scan(root: &Path, old: &[ExistingTrack]) -> Result<ScanResult, String> {
    scan_with_progress(root, old, |_, _| {})
}

pub fn scan_with_progress<F: FnMut(usize, usize)>(
    root: &Path,
    old: &[ExistingTrack],
    mut on_progress: F,
) -> Result<ScanResult, String> {
    if !root.is_dir() {
        return Err("La carpeta seleccionada no existe o no es una carpeta.".into());
    }
    let root =
        std::fs::canonicalize(root).map_err(|e| format!("No se pudo abrir la carpeta: {e}"))?;
    let old_map: HashMap<&str, &ExistingTrack> =
        old.iter().map(|x| (x.relative_path.as_str(), x)).collect();
    let cover_dir = root.join(".reproductor").join("covers");
    std::fs::create_dir_all(&cover_dir)
        .map_err(|e| format!("No se pudo preparar la carpeta de portadas: {e}"))?;
    let mut paths: Vec<PathBuf> = Vec::new();
    for entry in WalkDir::new(&root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            let n = e.file_name().to_string_lossy();
            !(n.eq_ignore_ascii_case(".reproductor") || e.file_type().is_symlink())
        })
    {
        let entry = match entry {
            Ok(e) => e,
            Err(_) => continue,
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if path.components().any(|c| {
            c.as_os_str()
                .to_string_lossy()
                .eq_ignore_ascii_case(".reproductor")
        }) {
            continue;
        }
        if !is_audio_path(path) {
            continue;
        }
        paths.push(path.to_path_buf());
    }
    let total = paths.len();
    on_progress(0, total);
    let mut found = Vec::with_capacity(total);
    for (idx, path_buf) in paths.iter().enumerate() {
        let path = path_buf.as_path();
        let current = idx + 1;
        let emit = current == 1 || current % 5 == 0 || current == total;
        let md = match std::fs::metadata(path) {
            Ok(x) => x,
            Err(_) => {
                if emit {
                    on_progress(current, total);
                }
                continue;
            }
        };
        let size = md.len();
        let modified_ns = md
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_nanos().min(i64::MAX as u128) as i64)
            .unwrap_or(0);
        let rel = match path.strip_prefix(&root) {
            Ok(p) => p
                .components()
                .map(|c| c.as_os_str().to_string_lossy())
                .collect::<Vec<_>>()
                .join("/"),
            Err(_) => {
                if emit {
                    on_progress(current, total);
                }
                continue;
            }
        };
        let previous = old_map
            .get(rel.as_str())
            .copied()
            .filter(|x| x.size == size && x.modified_ns == modified_ns);
        let cover_ok =
            |name: &Option<String>| name.as_ref().is_some_and(|n| cover_dir.join(n).is_file());
        let mut item = match previous {
            Some(x) => ScannedTrack {
                relative_path: rel,
                size,
                modified_ns,
                title: x.title.clone(),
                artist: x.artist.clone(),
                album: x.album.clone(),
                track_number: x.track_number,
                disc_number: x.disc_number,
                year: x.year,
                duration_secs: x.duration_secs,
                cover_relative: x.cover_relative.clone(),
            },
            None => fallback(path, &rel, size, modified_ns),
        };
        if previous.is_none() || !cover_ok(&item.cover_relative) {
            let picture = read_tags(path, &mut item);
            item.cover_relative = picture
                .and_then(|b| save_cover(&cover_dir, &b))
                .or_else(|| {
                    local_cover(path.parent().unwrap_or(&root))
                        .and_then(|c| read_cover_file(&cover_dir, &c))
                });
        }
        found.push(item);
        if emit {
            on_progress(current, total);
        }
    }
    Ok(ScanResult { tracks: found })
}

fn fallback(path: &Path, rel: &str, size: u64, modified_ns: i64) -> ScannedTrack {
    let title = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Audio")
        .to_owned();
    ScannedTrack {
        relative_path: rel.to_owned(),
        size,
        modified_ns,
        title,
        artist: "Artista desconocido".into(),
        album: "Disco desconocido".into(),
        track_number: None,
        disc_number: None,
        year: None,
        duration_secs: 0,
        cover_relative: None,
    }
}

/// Completa `track` con las etiquetas del archivo y devuelve la portada incrustada.
/// Si el archivo no se puede leer, deja los valores que ya tenia.
fn read_tags(path: &Path, track: &mut ScannedTrack) -> Option<Vec<u8>> {
    let file = Probe::open(path)
        .ok()?
        .guess_file_type()
        .ok()?
        .read()
        .ok()?;
    track.duration_secs = file.properties().duration().as_secs();
    let tag = file.primary_tag().or_else(|| file.first_tag())?;
    let text = |key: ItemKey| tag.get_string(key).map(str::trim).filter(|s| !s.is_empty());
    let artists: Vec<&str> = tag
        .get_strings(ItemKey::TrackArtist)
        .flat_map(|s| s.split([';', '\0']))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    // El artista del disco mantiene juntas las colaboraciones; "Various Artists" no aporta nada.
    let main = text(ItemKey::AlbumArtist)
        .filter(|a| !is_various(a))
        .or(artists.first().copied());
    if let Some(title) = text(ItemKey::TrackTitle) {
        track.title = title.to_owned();
        let mut guests: Vec<&str> = Vec::new();
        for g in artists.iter().copied() {
            if main.is_some_and(|m| display_artist(m) == display_artist(g))
                || guests.contains(&g)
                || title.to_lowercase().contains(&g.to_lowercase())
            {
                continue;
            }
            guests.push(g);
        }
        if !guests.is_empty() {
            track.title = format!("{title} (con {})", guests.join(", "));
        }
    }
    if let Some(m) = main {
        track.artist = display_artist(m).to_owned();
    }
    if let Some(a) = text(ItemKey::AlbumTitle) {
        track.album = a.to_owned();
    }
    track.track_number = tag.track();
    track.disc_number = tag.disk().filter(|n| *n > 0);
    track.year = tag.date().map(|d| u32::from(d.year));
    let pics = tag.pictures();
    pics.iter()
        .find(|p| p.pic_type() == PictureType::CoverFront)
        .or(pics.first())
        .map(|p| p.data().to_vec())
}

fn is_various(a: &str) -> bool {
    ["various artists", "various", "varios artistas", "varios"]
        .iter()
        .any(|v| a.eq_ignore_ascii_case(v))
}
/// La banda aparece como "Panda" o "PXNDX" segun el disco; se muestra con un solo nombre.
fn display_artist(a: &str) -> &str {
    if a.eq_ignore_ascii_case("panda") {
        "PXNDX"
    } else {
        a
    }
}

fn local_cover(dir: &Path) -> Option<PathBuf> {
    const EXTS: &[&str] = &["jpg", "jpeg", "png", "webp"];
    const PREFERRED: &[&str] = &[
        "cover",
        "folder",
        "front",
        "front_cover",
        "album",
        "artwork",
        "caratula",
        "portada",
    ];
    let entries = std::fs::read_dir(dir).ok()?;
    let mut images: Vec<PathBuf> = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("");
        if EXTS.iter().any(|e| ext.eq_ignore_ascii_case(e)) {
            let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("");
            if PREFERRED.iter().any(|n| stem.eq_ignore_ascii_case(n)) {
                return Some(p);
            }
            images.push(p);
        }
    }
    if images.len() == 1 {
        images.pop()
    } else {
        None
    }
}
fn save_cover(dir: &Path, bytes: &[u8]) -> Option<String> {
    if bytes.is_empty() {
        return None;
    }
    let hash = Sha256::digest(bytes);
    let mut name = String::with_capacity(64);
    for b in hash {
        use std::fmt::Write;
        let _ = write!(&mut name, "{b:02x}");
    }
    let path = dir.join(&name);
    if !path.exists() && std::fs::write(&path, bytes).is_err() {
        return None;
    }
    Some(name)
}
fn read_cover_file(dir: &Path, path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    save_cover(dir, &bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use lofty::{
        config::WriteOptions,
        tag::{ItemValue, Tag, TagItem, TagType},
    };
    use rusqlite::Connection;

    fn wav(path: &Path, secs: u32) {
        let n = 8000 * secs;
        let mut v = Vec::new();
        v.extend(b"RIFF");
        v.extend((36 + n).to_le_bytes());
        v.extend(b"WAVEfmt ");
        v.extend(16u32.to_le_bytes());
        for x in [1u16, 1] {
            v.extend(x.to_le_bytes());
        }
        for x in [8000u32, 8000] {
            v.extend(x.to_le_bytes());
        }
        for x in [1u16, 8] {
            v.extend(x.to_le_bytes());
        }
        v.extend(b"data");
        v.extend(n.to_le_bytes());
        v.resize(44 + n as usize, 128);
        std::fs::write(path, v).unwrap();
    }
    fn tagged(
        path: &Path,
        title: &str,
        artists: &[&str],
        album_artist: &str,
        album: &str,
        year: &str,
        n: u32,
    ) {
        wav(path, 1);
        let mut t = Tag::new(TagType::Id3v2);
        t.set_title(title.into());
        t.set_album(album.into());
        t.set_track(n);
        t.insert_text(ItemKey::AlbumArtist, album_artist.into());
        t.insert_text(ItemKey::RecordingDate, year.into());
        for a in artists {
            t.push(TagItem::new(
                ItemKey::TrackArtist,
                ItemValue::Text((*a).into()),
            ));
        }
        t.save_to_path(path, WriteOptions::default()).unwrap();
    }
    fn rescan(root: &Path, c: &mut Connection) {
        let old = db::existing(c).unwrap();
        let r = scan(root, &old).unwrap();
        db::apply_scan(c, &r.tracks).unwrap();
    }

    #[test]
    fn corrupt_file_does_not_stop_scan() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("mala canción ñ.mp3"), b"broken").unwrap();
        wav(&d.path().join("ok.wav"), 2);
        let mut c = db::open(d.path()).unwrap();
        rescan(d.path(), &mut c);
        let t = db::library(&c, d.path()).unwrap();
        assert_eq!(t.len(), 2);
        let bad = t.iter().find(|t| t.title == "mala canción ñ").unwrap();
        assert_eq!(bad.duration_secs, 0);
        assert!(Path::new(&bad.path).is_file());
        assert!(!bad.path.starts_with(r"\\?\"));
        assert_eq!(t.iter().find(|t| t.title == "ok").unwrap().duration_secs, 2);
    }
    #[test]
    fn tags_guests_alias_and_order() {
        let d = tempfile::tempdir().unwrap();
        let p = |n: &str| d.path().join(n);
        tagged(
            &p("1.wav"),
            "Dos",
            &["Panda"],
            "Various Artists",
            "B",
            "2013",
            2,
        );
        tagged(&p("2.wav"), "Uno", &["PXNDX"], "Panda", "B", "2013", 1);
        tagged(&p("3.wav"), "Vieja", &["Panda"], "Panda", "A", "2000", 9);
        tagged(
            &p("4.wav"),
            "Codependientes",
            &["José", "Cami"],
            "José",
            "P",
            "2019",
            4,
        );
        let mut c = db::open(d.path()).unwrap();
        rescan(d.path(), &mut c);
        let got: Vec<_> = db::library(&c, d.path())
            .unwrap()
            .into_iter()
            .map(|t| (t.artist, t.title, t.year))
            .collect();
        let w = |a: &str, t: &str, y| (a.to_owned(), t.to_owned(), Some(y));
        assert_eq!(
            got,
            vec![
                w("José", "Codependientes (con Cami)", 2019),
                w("PXNDX", "Vieja", 2000),
                w("PXNDX", "Uno", 2013),
                w("PXNDX", "Dos", 2013)
            ]
        );
    }
    #[test]
    fn data_survives_missing_file_and_moved_folder() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("uno");
        std::fs::create_dir(&root).unwrap();
        let a = root.join("a.wav");
        wav(&a, 1);
        wav(&root.join("b.wav"), 1);
        std::fs::write(root.join("Cover.JPG"), b"img").unwrap();
        let mut c = db::open(&root).unwrap();
        rescan(&root, &mut c);
        let t = db::library(&c, &root).unwrap();
        let (ia, ib) = (t[0].id, t[1].id);
        db::set_favorite(&c, ia, true).unwrap();
        db::set_dedication(&c, ia, Some(" Para ti ")).unwrap();
        let p = db::create_playlist(&c, " Mix ").unwrap();
        assert_eq!(p.name, "Mix");
        db::set_playlist_tracks(&mut c, p.id, &[ia, ib]).unwrap();
        std::fs::remove_file(&a).unwrap();
        rescan(&root, &mut c);
        assert_eq!(db::library(&c, &root).unwrap().len(), 1);
        assert_eq!(db::list_playlists(&c).unwrap()[0].track_ids, vec![ib]);
        db::set_playlist_tracks(&mut c, p.id, &[ib]).unwrap();
        wav(&a, 1);
        drop(c);
        let moved = d.path().join("otra ñ");
        std::fs::rename(&root, &moved).unwrap();
        let mut c = db::open(&moved).unwrap();
        rescan(&moved, &mut c);
        let t = db::library(&c, &moved).unwrap();
        let x = t.iter().find(|t| t.id == ia).unwrap();
        assert!(x.favorite);
        assert_eq!(x.dedication.as_deref(), Some("Para ti"));
        assert!(x.path.contains("otra ñ"));
        assert!(Path::new(x.cover_path.as_ref().unwrap()).is_file());
        assert_eq!(db::list_playlists(&c).unwrap()[0].track_ids, vec![ib, ia]);
    }
    #[test]
    fn missing_cover_is_rebuilt() {
        let d = tempfile::tempdir().unwrap();
        wav(&d.path().join("a.wav"), 1);
        std::fs::write(d.path().join("front.png"), b"img").unwrap();
        let mut c = db::open(d.path()).unwrap();
        rescan(d.path(), &mut c);
        let cover = db::library(&c, d.path()).unwrap()[0]
            .cover_path
            .clone()
            .unwrap();
        std::fs::remove_file(&cover).unwrap();
        rescan(d.path(), &mut c);
        assert!(Path::new(&cover).is_file());
    }
    #[test]
    fn validations_and_atomic_playlist() {
        let d = tempfile::tempdir().unwrap();
        wav(&d.path().join("a.wav"), 1);
        let mut c = db::open(d.path()).unwrap();
        rescan(d.path(), &mut c);
        let id = db::library(&c, d.path()).unwrap()[0].id;
        assert!(db::create_playlist(&c, "  ").is_err());
        assert!(db::create_playlist(&c, &"x".repeat(101)).is_err());
        let p = db::create_playlist(&c, "P").unwrap().id;
        db::set_playlist_tracks(&mut c, p, &[id]).unwrap();
        assert!(db::set_playlist_tracks(&mut c, p, &[id, 999]).is_err());
        assert_eq!(db::list_playlists(&c).unwrap()[0].track_ids, vec![id]);
        assert!(db::set_dedication(&c, id, Some(&"x".repeat(2001))).is_err());
        assert!(db::set_favorite(&c, 999, true).is_err());
        db::set_dedication(&c, id, Some("  ")).unwrap();
        assert!(db::library(&c, d.path()).unwrap()[0].dedication.is_none());
        db::delete_playlist(&c, p).unwrap();
        assert!(db::delete_playlist(&c, p).is_err());
    }
    #[test]
    fn front_cover_and_single_image_fallback() {
        let d1 = tempfile::tempdir().unwrap();
        wav(&d1.path().join("a.wav"), 1);
        std::fs::write(d1.path().join("Front_Cover.jpg"), b"img1").unwrap();
        std::fs::write(d1.path().join("other.png"), b"img2").unwrap();
        let r1 = scan(d1.path(), &[]).unwrap();
        assert!(r1.tracks[0].cover_relative.is_some());

        let d2 = tempfile::tempdir().unwrap();
        wav(&d2.path().join("a.wav"), 1);
        std::fs::write(d2.path().join("scan_unico.webp"), b"img3").unwrap();
        let r2 = scan(d2.path(), &[]).unwrap();
        assert!(r2.tracks[0].cover_relative.is_some());

        let d3 = tempfile::tempdir().unwrap();
        wav(&d3.path().join("a.wav"), 1);
        std::fs::write(d3.path().join("uno.jpg"), b"img4").unwrap();
        std::fs::write(d3.path().join("dos.jpg"), b"img5").unwrap();
        let r3 = scan(d3.path(), &[]).unwrap();
        assert!(r3.tracks[0].cover_relative.is_none());
    }
    #[test]
    fn scan_reports_progress() {
        let d = tempfile::tempdir().unwrap();
        for i in 0..7 {
            wav(&d.path().join(format!("{i}.wav")), 1);
        }
        let mut events = Vec::new();
        let r = scan_with_progress(d.path(), &[], |cur, tot| events.push((cur, tot))).unwrap();
        assert_eq!(r.tracks.len(), 7);
        assert_eq!(events.first().copied(), Some((0, 7)));
        assert_eq!(events.last().copied(), Some((7, 7)));
        assert!(events.len() >= 3);
    }
    #[test]
    fn backup_round_trip_restores_data() {
        let d1 = tempfile::tempdir().unwrap();
        wav(&d1.path().join("a.wav"), 1);
        wav(&d1.path().join("b.wav"), 1);
        let mut c1 = db::open(d1.path()).unwrap();
        rescan(d1.path(), &mut c1);
        let t1 = db::library(&c1, d1.path()).unwrap();
        let (ia, ib) = (t1[0].id, t1[1].id);
        db::set_favorite(&c1, ia, true).unwrap();
        db::set_dedication(&c1, ia, Some("Te quiero")).unwrap();
        let pl = db::create_playlist(&c1, "Favoritas viaje").unwrap();
        db::set_playlist_tracks(&mut c1, pl.id, &[ib, ia]).unwrap();
        let backup = db::export_backup(&c1).unwrap();
        let json = serde_json::to_string(&backup).unwrap();

        let d2 = tempfile::tempdir().unwrap();
        wav(&d2.path().join("a.wav"), 1);
        wav(&d2.path().join("b.wav"), 1);
        let mut c2 = db::open(d2.path()).unwrap();
        rescan(d2.path(), &mut c2);
        let parsed: crate::models::BackupData = serde_json::from_str(&json).unwrap();
        let summary = db::import_backup(&mut c2, &parsed).unwrap();
        assert_eq!(summary.matched_tracks, 1);
        assert_eq!(summary.imported_playlists, 1);
        let t2 = db::library(&c2, d2.path()).unwrap();
        assert!(t2[0].favorite);
        assert_eq!(t2[0].dedication.as_deref(), Some("Te quiero"));
        let pls = db::list_playlists(&c2).unwrap();
        assert_eq!(pls.len(), 1);
        assert_eq!(pls[0].name, "Favoritas viaje");
        assert_eq!(pls[0].track_ids, vec![t2[1].id, t2[0].id]);
    }
}
