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
  replayGainDb?: number | null;
  addedAt?: number;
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

export type SleepTimerMode = "off" | "timed" | "end_of_track" | "end_of_album";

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

export type HelioTheme = "girasoles" | "amoled" | "ocre" | "cristal";

export interface EqSettings {
  enabled: boolean;
  /** 10 bandas en dB (-12..+12): 32, 64, 125, 250, 500, 1k, 2k, 4k, 8k, 16k */
  bands: number[];
  /** 0..100 */
  bassBoost: number;
  /** 0.75..1.5 */
  speed: number;
  pitchPreserve: boolean;
  slowedReverb: boolean;
  /** 0..12 segundos */
  crossfadeSecs: number;
  replayGainEnabled: boolean;
}

export interface TrackBookmark {
  id: number;
  trackId: number;
  timeSecs: number;
  label: string;
  createdAt: number;
}

export interface AbLoopState {
  a: number | null;
  b: number | null;
  active: boolean;
}

export interface DailyPlay {
  date: string;
  count: number;
  secs: number;
}

export interface WrappedTrackStat {
  trackId: number;
  title: string;
  artist: string;
  album: string;
  coverPath: string | null;
  plays: number;
  totalSecs: number;
}

export interface WrappedArtistStat {
  artist: string;
  plays: number;
  totalSecs: number;
}

export interface WrappedAlbumStat {
  album: string;
  artist: string;
  coverPath: string | null;
  plays: number;
  totalSecs: number;
}

export interface WrappedStats {
  totalPlays: number;
  totalSecs: number;
  uniqueTracks: number;
  streakDays: number;
  topTracks: WrappedTrackStat[];
  topArtists: WrappedArtistStat[];
  topAlbums: WrappedAlbumStat[];
  dailyHeatmap: DailyPlay[];
  playedTrackIds: number[];
}

export interface DuplicateGroup {
  key: string;
  title: string;
  artist: string;
  trackIds: number[];
}

export interface AlbumRef {
  album: string;
  artist: string;
  trackCount: number;
}

export interface LibraryHealth {
  duplicateGroups: DuplicateGroup[];
  missingCoverAlbums: AlbumRef[];
  missingMetadataTrackIds: number[];
  losslessCount: number;
  totalCount: number;
}

export interface WifiSyncStatus {
  running: boolean;
  url: string | null;
  ip: string | null;
  port: number | null;
  pin: string | null;
}

export interface RemoteManifestTrack {
  id: number;
  title: string;
  artist: string;
  album: string;
  relativePath: string;
  size: number;
  durationSecs: number;
}

export interface RemoteManifest {
  app: string;
  version: string;
  trackCount: number;
  tracks: RemoteManifestTrack[];
}

export interface WifiSyncPullResult {
  downloadedTracks: number;
  importedMeta: number;
  importedPlaylists: number;
}
