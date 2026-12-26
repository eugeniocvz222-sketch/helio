/** Normaliza texto para busqueda: sin acentos, minusculas, sin espacios extra. */
export function normalizeText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** Formatea segundos a mm:ss. */
export function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

import type { LyricLine, Track } from "./types";

/** Cantidad con su nombre: "1 disco", "3 discos". */
export function plural(n: number, noun: string, many = `${noun}s`): string {
  return `${n} ${n === 1 ? noun : many}`;
}

const LRC_TAG = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const LRC_META = /^\[[a-zA-Z]+:.*\]$/;

/** Parsea letras en formato .lrc (sincronizado) o texto plano. */
export function parseLrc(raw: string): { synced: boolean; lines: LyricLine[] } {
  const syncedLines: LyricLine[] = [];
  const plainLines: LyricLine[] = [];

  for (const rawLine of raw.replace(/\r\n/g, "\n").split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      plainLines.push({ time: null, text: "" });
      continue;
    }
    const tags = [...trimmed.matchAll(LRC_TAG)];
    if (tags.length > 0) {
      const text = trimmed.replace(LRC_TAG, "").trim();
      for (const m of tags) {
        const min = Number(m[1]);
        const sec = Number(m[2]);
        const fracRaw = m[3] ?? "0";
        const frac = Number(fracRaw) / Math.pow(10, fracRaw.length);
        syncedLines.push({ time: min * 60 + sec + frac, text });
      }
    } else if (!LRC_META.test(trimmed)) {
      plainLines.push({ time: null, text: trimmed });
    }
  }

  if (syncedLines.length > 0) {
    syncedLines.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
    return { synced: true, lines: syncedLines };
  }
  while (plainLines.length > 0 && plainLines[0].text === "") plainLines.shift();
  while (plainLines.length > 0 && plainLines[plainLines.length - 1].text === "") plainLines.pop();
  return { synced: false, lines: plainLines };
}

/** Formatea una cuenta regresiva corta en m:ss. */
export function formatCountdown(ms: number): string {
  const totalSecs = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSecs / 60);
  const s = totalSecs % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export const PRESET_MOODS = [
  "Nostalgia",
  "Lluvia",
  "Noche",
  "Energía",
  "Viaje",
  "Calma",
  "Amor",
  "Desamor",
];

/** Normaliza el título base quitando sufijos de edición/versión para agrupar versiones. */
export function baseTrackTitle(title: string): string {
  let s = title.trim();
  const parenSuffix =
    /\s*[\(\[]\s*(?:mtv\s+unplugged|en\s+vivo|live|deluxe(?:\s+edition)?|acoustic|ac[uú]stic[oa]|remaster(?:ed|izado)?|versi[oó]n\s+[^\)\]]*|radio\s+edit|bonus\s+track|con\s+[^\)\]]*|feat\.?\s+[^\)\]]*|ft\.?\s+[^\)\]]*|demo|unplugged|edici[oó]n\s+[^\)\]]*)\s*[\)\]]/gi;
  let prev: string;
  do {
    prev = s;
    s = s.replace(parenSuffix, "");
  } while (s !== prev);
  s = s.replace(
    /\s*[-–—]\s*(?:mtv\s+unplugged|en\s+vivo|live|acoustic|ac[uú]stic[oa]|remaster(?:ed|izado)?|deluxe|demo|unplugged)\s*$/i,
    ""
  );
  return normalizeText(s.replace(/\s+/g, " "));
}

/** Busca otras versiones de la misma canción (estudio, Deluxe, En vivo, etc.). */
export function findAlternateVersions(track: Track, allTracks: Track[]): Track[] {
  const base = baseTrackTitle(track.title);
  if (!base) return [];
  const artistNorm = normalizeText(track.artist);
  return allTracks.filter(
    (other) =>
      other.id !== track.id &&
      normalizeText(other.artist) === artistNorm &&
      baseTrackTitle(other.title) === base
  );
}

export type AlbumKind = "Estudio" | "En vivo" | "Deluxe" | "Sencillo / EP";

/** Clasifica un disco según su nombre y número de canciones. */
export function classifyAlbumType(album: string, trackCount: number): AlbumKind {
  const n = normalizeText(album);
  if (/(unplugged|en vivo|\blive\b|concierto|auditorio|arena)/.test(n)) return "En vivo";
  if (/(deluxe|edicion especial|expanded|bonus|anniversary|aniversario)/.test(n)) return "Deluxe";
  if (trackCount <= 5) return "Sencillo / EP";
  return "Estudio";
}

/** Determina si la pista está en formato sin pérdida. */
export function isLosslessTrack(track: Track): boolean {
  const f = (track.format ?? "").toUpperCase();
  return f === "FLAC" || f === "WAV" || f === "ALAC" || f === "AIFF";
}

/** Formatea la ficha técnica compacta de una pista. */
export function formatAudioSpecs(track: Track): string {
  const parts: string[] = [];
  if (track.format) parts.push(track.format.toUpperCase());
  if (track.bitDepth && track.sampleRateHz) {
    parts.push(`${track.bitDepth}-bit / ${(track.sampleRateHz / 1000).toFixed(1)} kHz`);
  } else if (track.sampleRateHz) {
    parts.push(`${(track.sampleRateHz / 1000).toFixed(1)} kHz`);
  }
  if (track.bitrateKbps && !isLosslessTrack(track)) {
    parts.push(`${track.bitrateKbps} kbps`);
  } else if (isLosslessTrack(track)) {
    parts.push("Lossless");
  }
  if (track.channels === 1) parts.push("Mono");
  else if (track.channels === 2) parts.push("Estéreo");
  else if (track.channels && track.channels > 2) parts.push(`${track.channels} ch`);
  return parts.join(" · ");
}
