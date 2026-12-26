export interface Track {
  id: number;
  /** Ruta absoluta del archivo; usar api.fileUrl(path) para reproducirlo. */
  path: string;
  title: string;
  artist: string;
  album: string;
  trackNumber: number | null;
  discNumber: number | null;
  year: number | null;
  durationSecs: number;
  /** Ruta absoluta de la portada; usar api.fileUrl(coverPath). */
  coverPath: string | null;
  favorite: boolean;
  dedication: string | null;
  format: string | null;
  bitrateKbps: number | null;
  sampleRateHz: number | null;
  bitDepth: number | null;
  channels: number | null;
  moods: string[];
}

export interface Library {
  /** null si todavia no se elige carpeta o si ya no existe. */
  folder: string | null;
  tracks: Track[];
}

export interface Playlist {
  id: number;
  name: string;
  trackIds: number[];
}

export interface ScanProgress {
  current: number;
  total: number;
}

export interface ImportSummary {
  matchedTracks: number;
  importedPlaylists: number;
}

export interface LyricLine {
  /** Tiempo en segundos; null para texto plano sin marcas. */
  time: number | null;
  text: string;
}

export type SleepTimerMode = "off" | "timed" | "end_of_track";

export interface SleepTimerState {
  mode: SleepTimerMode;
  /** Timestamp epoch ms cuando termina el temporizador (si mode === "timed"). */
  endsAt: number | null;
}

export interface LyricsSearchHit {
  trackId: number;
  snippet: string;
}

export interface AmbientColor {
  r: number;
  g: number;
  b: number;
  css: string;
}
