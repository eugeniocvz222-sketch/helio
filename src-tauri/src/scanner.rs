use crate::db::now_millis;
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

pub const UNKNOWN_ARTIST: &str = "Artista desconocido";
pub const UNKNOWN_ALBUM: &str = "Disco desconocido";

pub fn is_audio_path(path: &Path) -> bool {
    path.extension()
        .and_then(|x| x.to_str())
        .is_some_and(|x| AUDIO_EXTS.iter().any(|a| x.eq_ignore_ascii_case(a)))
}

#[cfg(test)]
pub fn scan(root: &Path, old: &[ExistingTrack]) -> Result<ScanResult, String> {
    scan_with_progress(root, old, &[], |_, _| {})
}

/// Barras `/`, minúsculas, sin prefijo `\\?\` ni barras en los extremos.
fn normalize_folder(path: &str) -> String {
    let path = path.trim();
    path.strip_prefix(r"\\?\")
        .unwrap_or(path)
        .replace('\\', "/")
        .trim_matches('/')
        .to_lowercase()
}

/// `excluded` ya normalizado: coincide por ruta relativa, nombre de carpeta o ruta absoluta.
fn is_excluded_dir(root: &Path, dir: &Path, excluded: &[String]) -> bool {
    if excluded.is_empty() {
        return false;
    }
    let candidates = [
        dir.strip_prefix(root).ok().map(|p| p.to_string_lossy()),
        dir.file_name().map(|n| n.to_string_lossy()),
        Some(dir.to_string_lossy()),
    ];
    candidates
        .iter()
        .flatten()
        .any(|c| excluded.contains(&normalize_folder(c)))
}

pub fn scan_with_progress<F: FnMut(usize, usize)>(
    root: &Path,
    old: &[ExistingTrack],
    excluded_folders: &[String],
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
    let excluded: Vec<String> = excluded_folders
        .iter()
        .map(|f| normalize_folder(f))
        .filter(|f| !f.is_empty())
        .collect();
    let mut paths: Vec<PathBuf> = Vec::new();
    for entry in WalkDir::new(&root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            let n = e.file_name().to_string_lossy();
            if n.eq_ignore_ascii_case(".reproductor") || e.file_type().is_symlink() {
                return false;
            }
            !(e.file_type().is_dir() && is_excluded_dir(&root, e.path(), &excluded))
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
        let (Some((size, modified_ns)), Some(rel)) = (file_stamp(path), relative_path(&root, path))
        else {
            if emit {
                on_progress(current, total);
            }
            continue;
        };
        let known = old_map.get(rel.as_str()).copied();
        let previous = known.filter(|x| x.size == size && x.modified_ns == modified_ns);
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
                format: x.format.clone(),
                bitrate_kbps: x.bitrate_kbps,
                sample_rate_hz: x.sample_rate_hz,
                bit_depth: x.bit_depth,
                channels: x.channels,
                replay_gain_db: x.replay_gain_db,
                added_at: x.added_at,
            },
            None => fallback(path, &rel, size, modified_ns),
        };
        // `format` vacío o `added_at` en 0 = fila de una versión anterior: se relee para
        // completar la ficha técnica y el ReplayGain.
        if previous.is_none()
            || !cover_ok(&item.cover_relative)
            || item.format.is_none()
            || item.added_at <= 0
        {
            fill_from_file(&root, path, &cover_dir, &mut item);
        }
        // Editar un archivo no lo convierte en "recién añadido".
        item.added_at = known
            .map(|x| x.added_at)
            .filter(|t| *t > 0)
            .unwrap_or_else(|| added_at_from(modified_ns));
        found.push(item);
        if emit {
            on_progress(current, total);
        }
    }
    Ok(ScanResult { tracks: found })
}

/// Tamaño y fecha de modificación (ns) de un archivo.
fn file_stamp(path: &Path) -> Option<(u64, i64)> {
    let md = std::fs::metadata(path).ok()?;
    let modified_ns = md
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos().min(i64::MAX as u128) as i64)
        .unwrap_or(0);
    Some((md.len(), modified_ns))
}

pub fn relative_path(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    Some(
        rel.components()
            .map(|c| c.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/"),
    )
}

fn added_at_from(modified_ns: i64) -> i64 {
    match modified_ns / 1_000_000 {
        ms if ms > 0 => ms,
        _ => now_millis(),
    }
}

fn fill_from_file(root: &Path, path: &Path, cover_dir: &Path, item: &mut ScannedTrack) {
    let picture = read_tags(path, item);
    if item.format.is_none() {
        item.format = format_from_ext(path);
    }
    item.cover_relative = picture
        .and_then(|b| save_cover(cover_dir, &b))
        .or_else(|| {
            local_cover(path.parent().unwrap_or(root)).and_then(|c| read_cover_file(cover_dir, &c))
        });
}

/// Lee un solo archivo de la biblioteca, igual que lo haría un escaneo completo.
pub fn scan_file(root: &Path, path: &Path) -> Result<ScannedTrack, String> {
    let (size, modified_ns) =
        file_stamp(path).ok_or("No se pudo leer el archivo de la canción.")?;
    let rel = relative_path(root, path).ok_or("El archivo no está dentro de la biblioteca.")?;
    let mut item = fallback(path, &rel, size, modified_ns);
    let cover_dir = root.join(".reproductor").join("covers");
    fill_from_file(root, path, &cover_dir, &mut item);
    Ok(item)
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
        artist: UNKNOWN_ARTIST.into(),
        album: UNKNOWN_ALBUM.into(),
        track_number: None,
        disc_number: None,
        year: None,
        duration_secs: 0,
        cover_relative: None,
        format: format_from_ext(path),
        bitrate_kbps: None,
        sample_rate_hz: None,
        bit_depth: None,
        channels: None,
        replay_gain_db: None,
        added_at: added_at_from(modified_ns),
    }
}

fn format_from_ext(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|x| x.to_str())
        .map(str::trim)
        .filter(|x| !x.is_empty())
        .map(str::to_ascii_uppercase)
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
    // Las propiedades de audio se leen aunque el archivo no tenga etiquetas.
    let props = file.properties();
    track.duration_secs = props.duration().as_secs();
    track.bitrate_kbps = props
        .audio_bitrate()
        .filter(|b| *b > 0)
        .or_else(|| props.overall_bitrate().filter(|b| *b > 0));
    track.sample_rate_hz = props.sample_rate();
    track.bit_depth = props.bit_depth().map(u32::from);
    track.channels = props.channels().map(u32::from);
    let gain = |key: ItemKey| {
        file.tags()
            .iter()
            .find_map(|t| t.get_string(key).and_then(parse_gain_db))
    };
    track.replay_gain_db =
        gain(ItemKey::ReplayGainTrackGain).or_else(|| gain(ItemKey::ReplayGainAlbumGain));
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

/// Interpreta valores como `"-4.52 dB"` o `"+1.2 db"`.
fn parse_gain_db(text: &str) -> Option<f32> {
    let lower = text.trim().to_ascii_lowercase();
    let number = lower.strip_suffix("db").unwrap_or(&lower).trim();
    number
        .replace(',', ".")
        .parse::<f32>()
        .ok()
        .filter(|v| v.is_finite())
}

pub fn is_various(a: &str) -> bool {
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

pub const WAVEFORM_MIN_BINS: usize = 16;
pub const WAVEFORM_MAX_BINS: usize = 128;
const WAVEFORM_FLAT: f32 = 0.35;
const WAVEFORM_FLOOR: f32 = 0.10;

/// Calcula una forma de onda aproximada (`bins` valores en `0.10..=1.0`) sin decodificar.
/// - WAV PCM (8/16/24 bits): energía RMS real por tramo.
/// - Formatos comprimidos: se muestrean ventanas del contenido y se mide su variación
///   byte a byte; los tramos silenciosos comprimen en datos muy repetitivos y los fuertes
///   en datos densos, así que intro tranquila y coro fuerte se distinguen.
///
/// Si el archivo no se puede leer o es demasiado pequeño devuelve una línea plana (0.35).
pub fn compute_waveform(path: &Path, bins: usize) -> Result<Vec<f32>, String> {
    use std::fs::File;
    let bins = bins.clamp(WAVEFORM_MIN_BINS, WAVEFORM_MAX_BINS);
    let flat = vec![WAVEFORM_FLAT; bins];
    let Ok(mut file) = File::open(path) else {
        return Ok(flat);
    };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    if len < 1024 {
        return Ok(flat);
    }
    let is_wav = path
        .extension()
        .and_then(|x| x.to_str())
        .is_some_and(|x| x.eq_ignore_ascii_case("wav"));
    if is_wav && let Some(pcm) = wav_layout(&mut file, len) {
        return Ok(match wav_rms(&mut file, &pcm, bins) {
            Some(e) => normalize_energy(&e, false),
            None => flat,
        });
    }
    Ok(match compressed_energy(&mut file, len, bins) {
        Some(e) => normalize_energy(&e, true),
        None => flat,
    })
}

struct PcmLayout {
    data_offset: u64,
    data_size: u64,
    channels: u16,
    bits: u16,
}

fn read_at(file: &mut std::fs::File, offset: u64, buf: &mut [u8]) -> Option<usize> {
    use std::io::{Read, Seek, SeekFrom};
    file.seek(SeekFrom::Start(offset)).ok()?;
    let mut filled = 0;
    while filled < buf.len() {
        match file.read(&mut buf[filled..]) {
            Ok(0) => break,
            Ok(n) => filled += n,
            Err(_) => return None,
        }
    }
    Some(filled)
}

fn wav_layout(file: &mut std::fs::File, len: u64) -> Option<PcmLayout> {
    let mut head = [0u8; 12];
    if read_at(file, 0, &mut head)? < 12 || &head[0..4] != b"RIFF" || &head[8..12] != b"WAVE" {
        return None;
    }
    let mut pos = 12u64;
    let mut fmt: Option<(u16, u16, u16)> = None; // (formato, canales, bits)
    while pos + 8 <= len {
        let mut ch = [0u8; 8];
        if read_at(file, pos, &mut ch)? < 8 {
            return None;
        }
        let size = u64::from(u32::from_le_bytes([ch[4], ch[5], ch[6], ch[7]]));
        let body = pos + 8;
        match &ch[0..4] {
            b"fmt " => {
                let mut f = [0u8; 16];
                if size < 16 || read_at(file, body, &mut f)? < 16 {
                    return None;
                }
                let format = u16::from_le_bytes([f[0], f[1]]);
                let channels = u16::from_le_bytes([f[2], f[3]]);
                let bits = u16::from_le_bytes([f[14], f[15]]);
                fmt = Some((format, channels, bits));
            }
            b"data" => {
                let (format, channels, bits) = fmt?;
                // 1 = PCM, 0xFFFE = WAVE_FORMAT_EXTENSIBLE (normalmente PCM).
                if !(format == 1 || format == 0xFFFE)
                    || channels == 0
                    || !matches!(bits, 8 | 16 | 24)
                {
                    return None;
                }
                let data_size = size.min(len.saturating_sub(body));
                return Some(PcmLayout {
                    data_offset: body,
                    data_size,
                    channels,
                    bits,
                });
            }
            _ => {}
        }
        pos = body + size + (size & 1);
    }
    None
}

fn wav_rms(file: &mut std::fs::File, pcm: &PcmLayout, bins: usize) -> Option<Vec<f32>> {
    const MAX_WINDOW: u64 = 32 * 1024;
    let bytes_per_sample = u64::from(pcm.bits / 8);
    let frame = bytes_per_sample * u64::from(pcm.channels);
    let frames = pcm.data_size / frame;
    if frames < bins as u64 {
        return None;
    }
    let frames_per_bin = frames / bins as u64;
    let window = (frames_per_bin * frame).min(MAX_WINDOW / frame * frame).max(frame);
    let mut buf = vec![0u8; window as usize];
    let mut out = Vec::with_capacity(bins);
    for i in 0..bins as u64 {
        let start = pcm.data_offset + i * frames_per_bin * frame;
        let n = read_at(file, start, &mut buf)?;
        let n = n - n % bytes_per_sample as usize;
        if n == 0 {
            out.push(0.0);
            continue;
        }
        let mut sum = 0f64;
        let mut count = 0u64;
        for s in buf[..n].chunks_exact(bytes_per_sample as usize) {
            let v = match pcm.bits {
                8 => (f64::from(s[0]) - 128.0) / 128.0,
                16 => f64::from(i16::from_le_bytes([s[0], s[1]])) / 32768.0,
                _ => {
                    let raw = i32::from_le_bytes([0, s[0], s[1], s[2]]) >> 8;
                    f64::from(raw) / 8_388_608.0
                }
            };
            sum += v * v;
            count += 1;
        }
        out.push((sum / count as f64).sqrt() as f32);
    }
    Some(out)
}

/// Tamaño de una etiqueta ID3v2 al inicio (portadas incrustadas pueden pesar cientos de KB).
fn id3v2_len(file: &mut std::fs::File) -> u64 {
    let mut h = [0u8; 10];
    if read_at(file, 0, &mut h).unwrap_or(0) < 10 || &h[0..3] != b"ID3" {
        return 0;
    }
    let size = h[6..10]
        .iter()
        .fold(0u64, |acc, b| (acc << 7) | u64::from(b & 0x7F));
    let footer = if h[5] & 0x10 != 0 { 10 } else { 0 };
    10 + size + footer
}

fn compressed_energy(file: &mut std::fs::File, len: u64, bins: usize) -> Option<Vec<f32>> {
    const WINDOW: usize = 2048;
    const WINDOWS_PER_BIN: u64 = 2;
    let mut start = id3v2_len(file).min(len);
    // Cabecera del contenedor: se salta un poco del inicio si el archivo es grande.
    if len > 64 * 1024 {
        start += (len / 100).min(4096);
    }
    // ID3v1 / APE al final.
    let end = len.saturating_sub(128);
    if end <= start {
        return None;
    }
    let payload = end - start;
    if payload < (bins as u64) * 64 {
        return None;
    }
    let bin_span = payload / bins as u64;
    let win = (WINDOW as u64).min(bin_span / WINDOWS_PER_BIN).max(32) as usize;
    let mut buf = vec![0u8; win];
    let mut out = Vec::with_capacity(bins);
    for i in 0..bins as u64 {
        let bin_start = start + i * bin_span;
        let mut total = 0f64;
        let mut samples = 0u64;
        for w in 0..WINDOWS_PER_BIN {
            let off = bin_start + w * (bin_span / WINDOWS_PER_BIN);
            let n = read_at(file, off, &mut buf)?;
            if n < 2 {
                continue;
            }
            let data = &buf[..n];
            // Variación entre bytes vecinos + desviación absoluta respecto a la media.
            let mean = data.iter().map(|&b| f64::from(b)).sum::<f64>() / n as f64;
            let mad = data.iter().map(|&b| (f64::from(b) - mean).abs()).sum::<f64>() / n as f64;
            let diff = data
                .windows(2)
                .map(|p| f64::from(p[0].abs_diff(p[1])))
                .sum::<f64>()
                / (n - 1) as f64;
            total += mad + diff;
            samples += 1;
        }
        out.push(if samples == 0 { 0.0 } else { (total / samples as f64) as f32 });
    }
    Some(out)
}

/// Lleva la energía a `0.10..=1.0`. `stretch` usa mínimo-máximo (datos comprimidos, donde
/// todos los tramos tienen un nivel base alto); si no, se escala respecto al máximo.
fn normalize_energy(e: &[f32], stretch: bool) -> Vec<f32> {
    let max = e.iter().copied().filter(|v| v.is_finite()).fold(0f32, f32::max);
    let min = if stretch {
        e.iter().copied().filter(|v| v.is_finite()).fold(f32::INFINITY, f32::min)
    } else {
        0.0
    };
    if max <= 1e-9 {
        return vec![WAVEFORM_FLOOR; e.len()];
    }
    let range = max - min;
    if range <= max * 1e-4 {
        return vec![WAVEFORM_FLAT; e.len()];
    }
    e.iter()
        .map(|v| {
            let t = if v.is_finite() { ((v - min) / range).clamp(0.0, 1.0) } else { 0.0 };
            (WAVEFORM_FLOOR + (1.0 - WAVEFORM_FLOOR) * t).clamp(WAVEFORM_FLOOR, 1.0)
        })
        .collect()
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
        let r = scan_with_progress(d.path(), &[], &[], |cur, tot| events.push((cur, tot))).unwrap();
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

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| (*x).to_owned()).collect()
    }

    #[test]
    fn moods_set_dedup_and_validation() {
        let d = tempfile::tempdir().unwrap();
        wav(&d.path().join("a.wav"), 1);
        let mut c = db::open(d.path()).unwrap();
        rescan(d.path(), &mut c);
        let id = db::library(&c, d.path()).unwrap()[0].id;
        db::set_track_moods(&mut c, id, &s(&[" Triste ", "alegre", "TRISTE", "", "  "])).unwrap();
        assert_eq!(
            db::library(&c, d.path()).unwrap()[0].moods,
            s(&["alegre", "Triste"])
        );
        // Errores: pista inexistente, mood demasiado largo, demasiados moods.
        assert!(db::set_track_moods(&mut c, 999, &s(&["x"])).is_err());
        assert!(db::set_track_moods(&mut c, id, &[ "x".repeat(31)]).is_err());
        let many: Vec<String> = (0..13).map(|i| format!("m{i}")).collect();
        assert!(db::set_track_moods(&mut c, id, &many).is_err());
        // Los errores no modifican lo guardado.
        assert_eq!(db::library(&c, d.path()).unwrap()[0].moods.len(), 2);
        // 20 variantes que solo difieren en mayúsculas cuentan como una.
        let dup: Vec<String> = (0..20).map(|i| if i % 2 == 0 { "Calma".into() } else { "calma".into() }).collect();
        db::set_track_moods(&mut c, id, &dup).unwrap();
        assert_eq!(db::library(&c, d.path()).unwrap()[0].moods, s(&["Calma"]));
        db::set_track_moods(&mut c, id, &[]).unwrap();
        assert!(db::library(&c, d.path()).unwrap()[0].moods.is_empty());
    }

    #[test]
    fn backup_round_trip_with_moods_and_v1_compat() {
        let d1 = tempfile::tempdir().unwrap();
        wav(&d1.path().join("a.wav"), 1);
        wav(&d1.path().join("b.wav"), 1);
        let mut c1 = db::open(d1.path()).unwrap();
        rescan(d1.path(), &mut c1);
        let t1 = db::library(&c1, d1.path()).unwrap();
        // "b" solo tiene moods: también debe ir en el respaldo.
        db::set_track_moods(&mut c1, t1[1].id, &s(&["Noche", "Viaje"])).unwrap();
        let json = serde_json::to_string(&db::export_backup(&c1).unwrap()).unwrap();
        assert!(json.contains("\"moods\""));

        let d2 = tempfile::tempdir().unwrap();
        wav(&d2.path().join("a.wav"), 1);
        wav(&d2.path().join("b.wav"), 1);
        let mut c2 = db::open(d2.path()).unwrap();
        rescan(d2.path(), &mut c2);
        let t2 = db::library(&c2, d2.path()).unwrap();
        db::set_track_moods(&mut c2, t2[0].id, &s(&["Fiesta"])).unwrap();
        let parsed: crate::models::BackupData = serde_json::from_str(&json).unwrap();
        let summary = db::import_backup(&mut c2, &parsed).unwrap();
        assert_eq!(summary.matched_tracks, 1);
        let t2 = db::library(&c2, d2.path()).unwrap();
        assert_eq!(t2[1].moods, s(&["Noche", "Viaje"]));
        // Las pistas que no vienen en el respaldo conservan sus moods.
        assert_eq!(t2[0].moods, s(&["Fiesta"]));

        // Respaldo v1 sin campo "moods".
        let v1 = r#"{"version":1,"tracks":[{"path":"a.wav","favorite":true,"dedication":null}],"playlists":[]}"#;
        let parsed: crate::models::BackupData = serde_json::from_str(v1).unwrap();
        assert!(parsed.tracks[0].moods.is_empty());
        db::import_backup(&mut c2, &parsed).unwrap();
        let t2 = db::library(&c2, d2.path()).unwrap();
        assert!(t2[0].favorite);
        assert_eq!(t2[0].moods, s(&["Fiesta"]));
    }

    #[test]
    fn migrates_legacy_tracks_table() {
        let d = tempfile::tempdir().unwrap();
        let app = d.path().join(".reproductor");
        std::fs::create_dir_all(&app).unwrap();
        {
            let c = Connection::open(app.join("library.db")).unwrap();
            c.execute_batch(
                "CREATE TABLE tracks (
                    id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, size INTEGER NOT NULL DEFAULT 0,
                    modified_ns INTEGER NOT NULL DEFAULT 0, title TEXT NOT NULL, artist TEXT NOT NULL,
                    album TEXT NOT NULL, track_number INTEGER, disc_number INTEGER, year INTEGER,
                    duration_secs INTEGER NOT NULL DEFAULT 0, cover_relative TEXT, favorite INTEGER NOT NULL DEFAULT 0,
                    dedication TEXT, present INTEGER NOT NULL DEFAULT 1
                );
                INSERT INTO tracks(path,title,artist,album,favorite) VALUES('a.wav','Vieja','X','Y',1);",
            )
            .unwrap();
        }
        wav(&d.path().join("a.wav"), 2);
        let mut c = db::open(d.path()).unwrap();
        // Abrir dos veces no falla (migración idempotente).
        drop(c);
        c = db::open(d.path()).unwrap();
        let cols: Vec<String> = c
            .prepare("PRAGMA table_info(tracks)")
            .unwrap()
            .query_map([], |r| r.get(1))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        for col in ["format", "bitrate_kbps", "sample_rate_hz", "bit_depth", "channels", "waveform"] {
            assert!(cols.iter().any(|c| c == col), "falta {col}");
        }
        let t = db::library(&c, d.path()).unwrap();
        assert_eq!(t[0].format, None);
        assert!(t[0].favorite);
        // Al reescanear, la fila antigua (sin formato) se relee y se completa la ficha técnica.
        rescan(d.path(), &mut c);
        let t = db::library(&c, d.path()).unwrap();
        assert_eq!(t.len(), 1);
        assert!(t[0].favorite);
        assert_eq!(t[0].format.as_deref(), Some("WAV"));
        assert_eq!(t[0].sample_rate_hz, Some(8000));
        assert_eq!(t[0].channels, Some(1));
        assert_eq!(t[0].bit_depth, Some(8));
        assert_eq!(t[0].duration_secs, 2);
        // Una fila sin formato con el archivo intacto también se relee.
        c.execute("UPDATE tracks SET format=NULL, sample_rate_hz=NULL", []).unwrap();
        rescan(d.path(), &mut c);
        let t = db::library(&c, d.path()).unwrap();
        assert_eq!(t[0].format.as_deref(), Some("WAV"));
        assert_eq!(t[0].sample_rate_hz, Some(8000));
        db::set_track_moods(&mut c, t[0].id, &s(&["ok"])).unwrap();
    }

    #[test]
    fn untagged_and_broken_files_get_format() {
        let d = tempfile::tempdir().unwrap();
        wav(&d.path().join("sin etiquetas.wav"), 1);
        std::fs::write(d.path().join("rota.flac"), b"broken").unwrap();
        let r = scan(d.path(), &[]).unwrap();
        let w = r.tracks.iter().find(|t| t.relative_path.ends_with(".wav")).unwrap();
        assert_eq!(w.format.as_deref(), Some("WAV"));
        assert_eq!(w.sample_rate_hz, Some(8000));
        assert!(w.bitrate_kbps.is_some());
        let f = r.tracks.iter().find(|t| t.relative_path.ends_with(".flac")).unwrap();
        assert_eq!(f.format.as_deref(), Some("FLAC"));
        assert_eq!(f.sample_rate_hz, None);
    }

    /// WAV PCM 16 bits mono: 1 s de silencio relativo, 1 s fuerte.
    fn wav16_quiet_then_loud(path: &Path) {
        let rate = 8000u32;
        let mut samples: Vec<i16> = Vec::new();
        for i in 0..rate * 2 {
            let amp = if i < rate { 500.0 } else { 20000.0 };
            let v = (f64::from(i) * 0.3).sin() * amp;
            samples.push(v as i16);
        }
        let data_len = (samples.len() * 2) as u32;
        let mut v = Vec::new();
        v.extend(b"RIFF");
        v.extend((36 + data_len).to_le_bytes());
        v.extend(b"WAVEfmt ");
        v.extend(16u32.to_le_bytes());
        v.extend(1u16.to_le_bytes());
        v.extend(1u16.to_le_bytes());
        v.extend(rate.to_le_bytes());
        v.extend((rate * 2).to_le_bytes());
        v.extend(2u16.to_le_bytes());
        v.extend(16u16.to_le_bytes());
        v.extend(b"data");
        v.extend(data_len.to_le_bytes());
        for s in samples {
            v.extend(s.to_le_bytes());
        }
        std::fs::write(path, v).unwrap();
    }

    fn in_range(w: &[f32]) -> bool {
        w.iter().all(|v| (0.10..=1.0).contains(v))
    }

    #[test]
    fn waveform_wav_uses_real_rms() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("x.wav");
        wav16_quiet_then_loud(&p);
        let w = compute_waveform(&p, 64).unwrap();
        assert_eq!(w.len(), 64);
        assert!(in_range(&w));
        let quiet = w[..32].iter().sum::<f32>() / 32.0;
        let loud = w[32..].iter().sum::<f32>() / 32.0;
        assert!(loud > 0.9 && quiet < 0.2, "quiet={quiet} loud={loud}");
        // Límites de bins.
        assert_eq!(compute_waveform(&p, 1).unwrap().len(), 16);
        assert_eq!(compute_waveform(&p, 1000).unwrap().len(), 128);
    }

    #[test]
    fn waveform_compressed_and_unreadable() {
        let d = tempfile::tempdir().unwrap();
        // "Intro" muy repetitiva (silencio comprimido) y luego datos densos.
        let mut bytes = vec![0u8; 100_000];
        let mut x: u32 = 12345;
        for _ in 0..100_000 {
            x = x.wrapping_mul(1_103_515_245).wrapping_add(12345);
            bytes.push((x >> 16) as u8);
        }
        let p = d.path().join("x.mp3");
        std::fs::write(&p, &bytes).unwrap();
        let w = compute_waveform(&p, 32).unwrap();
        assert_eq!(w.len(), 32);
        assert!(in_range(&w));
        assert!(w[2] < 0.3 && w[29] > 0.7, "{w:?}");

        let missing = compute_waveform(&d.path().join("no.mp3"), 40).unwrap();
        assert_eq!(missing, vec![0.35; 40]);
        let tiny = d.path().join("tiny.ogg");
        std::fs::write(&tiny, b"abc").unwrap();
        assert_eq!(compute_waveform(&tiny, 16).unwrap(), vec![0.35; 16]);
    }

    #[test]
    fn waveform_cache_round_trip() {
        let d = tempfile::tempdir().unwrap();
        wav(&d.path().join("a.wav"), 1);
        let mut c = db::open(d.path()).unwrap();
        rescan(d.path(), &mut c);
        let id = db::library(&c, d.path()).unwrap()[0].id;
        assert_eq!(db::get_waveform_cache(&c, id).unwrap(), None);
        db::save_waveform_cache(&c, id, &[0.12345, 1.0, 0.5]).unwrap();
        let raw: String = c
            .query_row("SELECT waveform FROM tracks WHERE id=?1", [id], |r| r.get(0))
            .unwrap();
        assert_eq!(raw, "[0.123,1,0.5]");
        assert_eq!(db::get_waveform_cache(&c, id).unwrap(), Some(vec![0.123, 1.0, 0.5]));
        assert!(db::save_waveform_cache(&c, 999, &[0.5]).is_err());
        // Un rescan sin cambios conserva la caché.
        rescan(d.path(), &mut c);
        assert!(db::get_waveform_cache(&c, id).unwrap().is_some());
    }

    #[test]
    fn parses_replay_gain_values() {
        assert_eq!(parse_gain_db("-4.52 dB"), Some(-4.52));
        assert_eq!(parse_gain_db("+1.2 db"), Some(1.2));
        assert_eq!(parse_gain_db(" -7,5DB "), Some(-7.5));
        assert_eq!(parse_gain_db("3"), Some(3.0));
        for bad in ["", "dB", "fuerte", "nan dB", "inf"] {
            assert_eq!(parse_gain_db(bad), None, "{bad}");
        }
    }

    fn with_gain(path: &Path, items: &[(ItemKey, &str)]) {
        wav(path, 1);
        let mut t = Tag::new(TagType::Id3v2);
        t.set_title("x".into());
        for (k, v) in items {
            assert!(t.insert_text(*k, (*v).into()));
        }
        t.save_to_path(path, WriteOptions::default()).unwrap();
    }

    #[test]
    fn replay_gain_prefers_track_and_refreshes_old_rows() {
        let d = tempfile::tempdir().unwrap();
        with_gain(
            &d.path().join("a.wav"),
            &[
                (ItemKey::ReplayGainAlbumGain, "-9.00 dB"),
                (ItemKey::ReplayGainTrackGain, "-4.52 dB"),
            ],
        );
        with_gain(&d.path().join("b.wav"), &[(ItemKey::ReplayGainAlbumGain, "+1.2 db")]);
        wav(&d.path().join("c.wav"), 1);
        std::fs::write(d.path().join("cover.jpg"), b"img").unwrap();
        let mut c = db::open(d.path()).unwrap();
        rescan(d.path(), &mut c);
        let gains = |c: &Connection| -> Vec<Option<f32>> {
            let mut t = db::existing(c).unwrap();
            t.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
            t.iter().map(|t| t.replay_gain_db).collect()
        };
        let expected = vec![Some(-4.52), Some(1.2), None];
        assert_eq!(gains(&c), expected);
        // Fila migrada desde la v0.2: sin ganancia ni fecha, se completa sin tocar el archivo.
        c.execute("UPDATE tracks SET replay_gain_db=NULL, added_at=0", []).unwrap();
        rescan(d.path(), &mut c);
        assert_eq!(gains(&c), expected);
        assert!(db::library(&c, d.path()).unwrap().iter().all(|t| t.added_at > 0));
    }

    #[test]
    fn added_at_survives_file_changes() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.wav");
        wav(&p, 1);
        let mut c = db::open(d.path()).unwrap();
        rescan(d.path(), &mut c);
        let (_, ns) = file_stamp(&p).unwrap();
        assert_eq!(db::library(&c, d.path()).unwrap()[0].added_at, ns / 1_000_000);
        c.execute("UPDATE tracks SET added_at=1234", []).unwrap();
        wav(&p, 3);
        rescan(d.path(), &mut c);
        let t = &db::library(&c, d.path()).unwrap()[0];
        assert_eq!((t.added_at, t.duration_secs), (1234, 3));
    }

    #[test]
    fn excluded_folders_are_skipped() {
        let d = tempfile::tempdir().unwrap();
        for sub in ["Rock/Vivo", "Pop/Vivo", "Podcasts", "Rock2"] {
            std::fs::create_dir_all(d.path().join(sub)).unwrap();
            wav(&d.path().join(sub).join("a.wav"), 1);
        }
        let found = |ex: &[&str]| -> Vec<String> {
            let mut v: Vec<String> = scan_with_progress(d.path(), &[], &s(ex), |_, _| {})
                .unwrap()
                .tracks
                .into_iter()
                .map(|t| t.relative_path)
                .collect();
            v.sort();
            v
        };
        let all = ["Podcasts/a.wav", "Pop/Vivo/a.wav", "Rock/Vivo/a.wav", "Rock2/a.wav"];
        assert_eq!(found(&["", " / "]), all);
        // Ruta relativa con barras y mayúsculas distintas.
        assert_eq!(found(&[r"rock\vivo\"]), [all[0], all[1], all[3]]);
        // Nombre de carpeta en cualquier nivel; "Rock" no arrastra a "Rock2".
        assert_eq!(found(&["VIVO"]), [all[0], all[3]]);
        assert_eq!(found(&["rock"]), [all[0], all[1], all[3]]);
        let root = std::fs::canonicalize(d.path()).unwrap();
        let abs = root.join("Podcasts").to_string_lossy().into_owned();
        assert_eq!(found(&[&abs]), all[1..]);
        assert_eq!(found(&[abs.trim_start_matches(r"\\?\")]), all[1..]);
    }

    #[test]
    fn bookmarks_are_ordered_clamped_and_backed_up() {
        let d = tempfile::tempdir().unwrap();
        wav(&d.path().join("a.wav"), 1);
        let mut c = db::open(d.path()).unwrap();
        rescan(d.path(), &mut c);
        let id = db::library(&c, d.path()).unwrap()[0].id;
        db::add_track_bookmark(&c, id, 30.5, " Coro ").unwrap();
        let first = db::add_track_bookmark(&c, id, -3.0, "  ").unwrap();
        assert_eq!((first.time_secs, first.label.as_str()), (0.0, "Marcador"));
        assert!(db::add_track_bookmark(&c, 999, 1.0, "x").is_err());
        let labels = |c: &Connection| -> Vec<String> {
            db::get_track_bookmarks(c, id).unwrap().into_iter().map(|b| b.label).collect()
        };
        assert_eq!(labels(&c), ["Marcador", "Coro"]);

        let json = serde_json::to_string(&db::export_backup(&c).unwrap()).unwrap();
        let data: crate::models::BackupData = serde_json::from_str(&json).unwrap();
        db::import_backup(&mut c, &data).unwrap();
        assert_eq!(labels(&c).len(), 2, "reimportar no duplica");
        db::delete_track_bookmark(&c, first.id).unwrap();
        assert!(db::delete_track_bookmark(&c, first.id).is_err());
        db::import_backup(&mut c, &data).unwrap();
        assert_eq!(labels(&c), ["Marcador", "Coro"]);
    }

    #[test]
    fn wrapped_stats_count_plays_streak_and_ignore_future_days() {
        let d = tempfile::tempdir().unwrap();
        let p = |n: &str| d.path().join(n);
        tagged(&p("1.wav"), "Uno", &["A"], "A", "X", "2001", 1);
        tagged(&p("2.wav"), "Dos", &["A"], "A", "X", "2001", 2);
        tagged(&p("3.wav"), "Tres", &["B"], "B", "Y", "2002", 1);
        std::fs::write(p("cover.jpg"), b"img").unwrap();
        let mut c = db::open(d.path()).unwrap();
        let empty = db::get_wrapped_stats(&c, d.path()).unwrap();
        assert_eq!((empty.total_plays, empty.total_secs, empty.streak_days), (0, 0, 0));
        rescan(d.path(), &mut c);
        let t = db::library(&c, d.path()).unwrap();
        let (a1, a2, b1) = (t[0].id, t[1].id, t[2].id);
        for (id, secs) in [(a1, 100), (a1, 50), (b1, 300), (a2, -5)] {
            db::record_play(&c, id, secs).unwrap();
        }
        assert!(db::record_play(&c, 999, 1).is_err());
        let w = db::get_wrapped_stats(&c, d.path()).unwrap();
        assert_eq!((w.total_plays, w.total_secs, w.unique_tracks, w.streak_days), (4, 450, 3, 1));
        assert_eq!((w.top_tracks[0].track_id, w.top_tracks[0].plays), (a1, 2));
        assert!(Path::new(w.top_tracks[0].cover_path.as_ref().unwrap()).is_file());
        assert_eq!((w.top_artists[0].artist.as_str(), w.top_artists[0].plays), ("A", 3));
        assert_eq!((w.top_albums[0].album.as_str(), w.top_albums[0].total_secs), ("X", 150));
        assert_eq!(w.played_track_ids.len(), 3);
        assert_eq!(w.daily_heatmap.len(), 1);

        // Días -1, -2 y -4 (hueco en -3), uno futuro y uno fuera del último año.
        let day = 86_400_000i64;
        for offset in [-1, -2, -4, 3, -400] {
            c.execute(
                "INSERT INTO play_history(track_id,title,artist,album,secs,played_at) VALUES(?1,'t','a','b',10,?2)",
                rusqlite::params![a1, now_millis() + offset * day],
            )
            .unwrap();
        }
        let w = db::get_wrapped_stats(&c, d.path()).unwrap();
        assert_eq!(w.streak_days, 3);
        assert_eq!(w.daily_heatmap.len(), 4);
        // Sin reproducciones hoy la racha sigue viva desde ayer.
        c.execute("DELETE FROM play_history WHERE played_at>?1", [now_millis() - day / 2]).unwrap();
        c.execute(
            "INSERT INTO play_history(track_id,title,artist,album,secs,played_at) VALUES(?1,'t','a','b',10,?2)",
            rusqlite::params![a1, now_millis() - day],
        )
        .unwrap();
        assert_eq!(db::get_wrapped_stats(&c, d.path()).unwrap().streak_days, 2);
    }

    #[test]
    fn library_health_reports_problems() {
        let d = tempfile::tempdir().unwrap();
        for sub in ["x", "y", "z"] {
            std::fs::create_dir(d.path().join(sub)).unwrap();
        }
        let p = |n: &str| d.path().join(n);
        tagged(&p("x/1.wav"), "Don't  Stop!", &["A"], "A", "X", "2001", 1);
        tagged(&p("y/1.wav"), "dont stop", &["a"], "a", "Y", "2001", 1);
        tagged(&p("y/2.wav"), "Otra", &["a"], "a", "Y", "2001", 2);
        std::fs::write(p("x/cover.jpg"), b"img").unwrap();
        wav(&p("z/suelta.wav"), 1);
        std::fs::write(p("z/rota.mp3"), b"broken").unwrap();
        let mut c = db::open(d.path()).unwrap();
        rescan(d.path(), &mut c);
        let h = db::scan_library_health(&c).unwrap();
        assert_eq!((h.total_count, h.lossless_count), (5, 4));
        assert_eq!(h.duplicate_groups.len(), 1);
        assert_eq!(h.duplicate_groups[0].key, "dont stop|a");
        assert_eq!(h.duplicate_groups[0].track_ids.len(), 2);
        assert_eq!(h.missing_metadata_track_ids.len(), 2);
        let albums: Vec<_> = h
            .missing_cover_albums
            .iter()
            .map(|a| (a.album.as_str(), a.track_count))
            .collect();
        assert_eq!(albums, [("Y", 2), ("Disco desconocido", 2)]);
    }
}
