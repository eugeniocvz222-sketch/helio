import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  ImportSummary,
  Library,
  LibraryHealth,
  LyricsSearchHit,
  Playlist,
  RemoteManifest,
  ScanProgress,
  Track,
  TrackBookmark,
  WifiSyncPullResult,
  WifiSyncStatus,
  WrappedStats,
} from "./types";

export function isAndroid(): boolean {
  return isTauri() && /Android/i.test(navigator.userAgent);
}

export interface UpdateMetadataPayload {
  trackId: number;
  title: string;
  artist: string;
  album: string;
  year: number | null;
  trackNumber: number | null;
  coverBase64: string | null;
}

// Unico punto de contacto con Rust.
export interface Api {
  getLibrary(): Promise<Library>;
  pickFolder(): Promise<string | null>;
  scanFolder(path: string): Promise<Library>;
  setFavorite(trackId: number, favorite: boolean): Promise<void>;
  setDedication(trackId: number, text: string | null): Promise<void>;
  listPlaylists(): Promise<Playlist[]>;
  createPlaylist(name: string): Promise<Playlist>;
  renamePlaylist(playlistId: number, name: string): Promise<void>;
  deletePlaylist(playlistId: number): Promise<void>;
  setPlaylistTracks(playlistId: number, trackIds: number[]): Promise<void>;
  setTrackMoods(trackId: number, moods: string[]): Promise<void>;
  getAlbumImages(trackId: number): Promise<string[]>;
  getWaveform(trackId: number, bins?: number): Promise<number[]>;
  saveWaveform(trackId: number, peaks: number[]): Promise<void>;
  searchLyrics(query: string): Promise<LyricsSearchHit[]>;
  getLyrics(trackId: number): Promise<string | null>;
  saveLyrics(trackId: number, lrc: string): Promise<string>;
  updateTrackMetadata(payload: UpdateMetadataPayload): Promise<Track>;
  getTrackBookmarks(trackId: number): Promise<TrackBookmark[]>;
  addTrackBookmark(trackId: number, timeSecs: number, label: string): Promise<TrackBookmark>;
  deleteTrackBookmark(id: number): Promise<void>;
  recordPlay(trackId: number, secs: number): Promise<void>;
  getWrappedStats(): Promise<WrappedStats>;
  scanLibraryHealth(): Promise<LibraryHealth>;
  getExcludedFolders(): Promise<string[]>;
  setExcludedFolders(folders: string[]): Promise<void>;
  wifiSyncStart(): Promise<WifiSyncStatus>;
  wifiSyncStop(): Promise<WifiSyncStatus>;
  wifiSyncStatus(): Promise<WifiSyncStatus>;
  wifiSyncFetchManifest(url: string, pin: string): Promise<RemoteManifest>;
  wifiSyncPull(
    url: string,
    pin: string,
    trackIds: number[],
    syncBackup: boolean
  ): Promise<WifiSyncPullResult>;
  getCloseToTray(): Promise<boolean>;
  setCloseToTray(enabled: boolean): Promise<void>;
  onTrayAction(cb: (action: "toggle" | "next" | "prev") => void): Promise<() => void>;
  exportBackup(): Promise<string>;
  importBackup(json: string): Promise<ImportSummary>;
  listSuggestedFolders(): Promise<string[]>;
  onScanProgress(cb: (progress: ScanProgress) => void): Promise<() => void>;
  fileUrl(path: string): string;
}

const tauriApi: Api = {
  getLibrary: () => invoke("get_library"),
  pickFolder: () => open({ directory: true, title: "Elige la carpeta de música" }),
  scanFolder: (path) => invoke("scan_folder", { path }),
  setFavorite: (trackId, favorite) => invoke("set_favorite", { trackId, favorite }),
  setDedication: (trackId, text) => invoke("set_dedication", { trackId, text }),
  listPlaylists: () => invoke("list_playlists"),
  createPlaylist: (name) => invoke("create_playlist", { name }),
  renamePlaylist: (playlistId, name) => invoke("rename_playlist", { playlistId, name }),
  deletePlaylist: (playlistId) => invoke("delete_playlist", { playlistId }),
  setPlaylistTracks: (playlistId, trackIds) =>
    invoke("set_playlist_tracks", { playlistId, trackIds }),
  setTrackMoods: (trackId, moods) => invoke("set_track_moods", { trackId, moods }),
  getAlbumImages: (trackId) => invoke("get_album_images", { trackId }),
  getWaveform: (trackId, bins = 64) => invoke("get_waveform", { trackId, bins }),
  saveWaveform: (trackId, peaks) => invoke("save_waveform", { trackId, peaks }),
  searchLyrics: (query) => invoke("search_lyrics", { query }),
  getLyrics: (trackId) => invoke("get_lyrics", { trackId }),
  saveLyrics: (trackId, lrc) => invoke("save_lyrics", { trackId, lrc }),
  updateTrackMetadata: (payload) =>
    invoke("update_track_metadata", {
      trackId: payload.trackId,
      title: payload.title,
      artist: payload.artist,
      album: payload.album,
      year: payload.year,
      trackNumber: payload.trackNumber,
      coverBase64: payload.coverBase64,
    }),
  getTrackBookmarks: (trackId) => invoke("get_track_bookmarks", { trackId }),
  addTrackBookmark: (trackId, timeSecs, label) =>
    invoke("add_track_bookmark", { trackId, timeSecs, label }),
  deleteTrackBookmark: (id) => invoke("delete_track_bookmark", { id }),
  recordPlay: (trackId, secs) => invoke("record_play", { trackId, secs }),
  getWrappedStats: () => invoke("get_wrapped_stats"),
  scanLibraryHealth: () => invoke("scan_library_health"),
  getExcludedFolders: () => invoke("get_excluded_folders"),
  setExcludedFolders: (folders) => invoke("set_excluded_folders", { folders }),
  wifiSyncStart: () => invoke("wifi_sync_start"),
  wifiSyncStop: () => invoke("wifi_sync_stop"),
  wifiSyncStatus: () => invoke("wifi_sync_status"),
  wifiSyncFetchManifest: (url, pin) => invoke("wifi_sync_fetch_manifest", { url, pin }),
  wifiSyncPull: (url, pin, trackIds, syncBackup) =>
    invoke("wifi_sync_pull", { url, pin, trackIds, syncBackup }),
  getCloseToTray: () => invoke("get_close_to_tray"),
  setCloseToTray: (enabled) => invoke("set_close_to_tray", { enabled }),
  onTrayAction: (cb) => listen<"toggle" | "next" | "prev">("tray-action", (e) => cb(e.payload)),
  exportBackup: () => invoke("export_backup"),
  importBackup: (json) => invoke("import_backup", { json }),
  listSuggestedFolders: () => invoke("list_suggested_folders"),
  onScanProgress: (cb) => listen<ScanProgress>("scan-progress", (e) => cb(e.payload)),
  fileUrl: (path) => convertFileSrc(path),
};

/** Datos falsos para probar en navegador sin Tauri. */
function createMockApi(): Api {
  const tone = (freq: number) => {
    const rate = 8000, n = rate * 5, buf = new ArrayBuffer(44 + n), v = new DataView(buf);
    const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    str(0, "RIFF"); v.setUint32(4, 36 + n, true); str(8, "WAVEfmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate, true);
    v.setUint16(32, 1, true); v.setUint16(34, 8, true);
    str(36, "data"); v.setUint32(40, n, true);
    for (let i = 0; i < n; i++) v.setUint8(44 + i, 128 + 20 * Math.sin((2 * Math.PI * freq * i) / rate));
    return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
  };
  const tracks: Track[] = Array.from({ length: 24 }, (_, i) => ({
    id: i + 1,
    path: tone(220 + i * 20),
    title: i === 6 ? "Canción de prueba 1 (MTV Unplugged)" : `Canción de prueba ${i + 1}`,
    artist: `Artista ${Math.floor(i / 12) + 1}`,
    album: i >= 6 && i < 12 ? "Disco 2 (Deluxe)" : `Disco ${Math.floor(i / 6) + 1}`,
    trackNumber: (i % 6) + 1,
    discNumber: 1,
    year: 2010 + Math.floor(i / 6),
    durationSecs: 5,
    coverPath: null,
    favorite: i % 7 === 0,
    dedication: i === 0 ? "Esta me recuerda a cuando nos conocimos." : null,
    format: i % 3 === 0 ? "FLAC" : "MP3",
    bitrateKbps: i % 3 === 0 ? null : 320,
    sampleRateHz: 44100,
    bitDepth: i % 3 === 0 ? 16 : null,
    channels: 2,
    moods: i === 0 ? ["Nostalgia", "Noche"] : i === 1 ? ["Lluvia"] : [],
    replayGainDb: i % 2 === 0 ? -3.2 : 0.8,
    addedAt: Date.now() - i * 86_400_000,
  }));
  let folder: string | null = null;
  let playlists: Playlist[] = [{ id: 1, name: "Para ti", trackIds: [1, 5, 9] }];
  let bookmarks: TrackBookmark[] = [];
  let excludedFolders: string[] = [];
  let closeToTray = false;
  let nextId = 2;
  const library = (): Library => structuredClone({ folder, tracks: folder ? tracks : [] });
  return {
    getLibrary: async () => library(),
    pickFolder: async () => "C:\\Musica",
    scanFolder: async (path) => { folder = path; return library(); },
    setFavorite: async (id, favorite) => { tracks.find((t) => t.id === id)!.favorite = favorite; },
    setDedication: async (id, text) => { tracks.find((t) => t.id === id)!.dedication = text?.trim() || null; },
    listPlaylists: async () => structuredClone(playlists),
    createPlaylist: async (name) => { const p = { id: nextId++, name, trackIds: [] }; playlists.push(p); return structuredClone(p); },
    renamePlaylist: async (id, name) => { playlists.find((p) => p.id === id)!.name = name; },
    deletePlaylist: async (id) => { playlists = playlists.filter((p) => p.id !== id); },
    setPlaylistTracks: async (id, trackIds) => { playlists.find((p) => p.id === id)!.trackIds = [...trackIds]; },
    setTrackMoods: async (id, moods) => { const t = tracks.find((x) => x.id === id); if (t) t.moods = [...moods]; },
    getAlbumImages: async () => [],
    getWaveform: async (trackId, bins = 64) =>
      Array.from({ length: bins }, (_, i) => Math.max(0.12, Math.min(1, Math.abs(Math.sin(i * 0.25 + trackId) * 0.65 + Math.cos(i * 0.11) * 0.35)))),
    saveWaveform: async () => {},
    searchLyrics: async (query) => query.trim() ? [{ trackId: 1, snippet: "Girasoles bajo la nieve" }] : [],
    getLyrics: async (trackId) =>
      trackId === 1
        ? "[00:00.00] Girasoles bajo la nieve\n[00:01.50] Cada nota guarda un recuerdo"
        : null,
    saveLyrics: async (trackId) => `mock/${trackId}.lrc`,
    updateTrackMetadata: async (p) => {
      const t = tracks.find((x) => x.id === p.trackId)!;
      t.title = p.title;
      t.artist = p.artist;
      t.album = p.album;
      t.year = p.year;
      t.trackNumber = p.trackNumber;
      return structuredClone(t);
    },
    getTrackBookmarks: async (trackId) => bookmarks.filter((b) => b.trackId === trackId),
    addTrackBookmark: async (trackId, timeSecs, label) => {
      const bm = { id: Date.now(), trackId, timeSecs, label: label || "Marcador", createdAt: Date.now() };
      bookmarks.push(bm);
      return bm;
    },
    deleteTrackBookmark: async (id) => { bookmarks = bookmarks.filter((b) => b.id !== id); },
    recordPlay: async () => {},
    getWrappedStats: async () => ({
      totalPlays: 0,
      totalSecs: 0,
      uniqueTracks: 0,
      streakDays: 0,
      topTracks: [],
      topArtists: [],
      topAlbums: [],
      dailyHeatmap: [],
      playedTrackIds: [],
    }),
    scanLibraryHealth: async () => ({
      duplicateGroups: [],
      missingCoverAlbums: [],
      missingMetadataTrackIds: [],
      losslessCount: tracks.filter((t) => t.format === "FLAC").length,
      totalCount: tracks.length,
    }),
    getExcludedFolders: async () => [...excludedFolders],
    setExcludedFolders: async (f) => { excludedFolders = [...f]; },
    wifiSyncStart: async () => ({ running: true, url: "http://127.0.0.1:47821", ip: "127.0.0.1", port: 47821, pin: "1234" }),
    wifiSyncStop: async () => ({ running: false, url: null, ip: null, port: null, pin: null }),
    wifiSyncStatus: async () => ({ running: false, url: null, ip: null, port: null, pin: null }),
    wifiSyncFetchManifest: async () => ({ app: "Helio", version: "0.3.0", trackCount: 0, tracks: [] }),
    wifiSyncPull: async () => ({ downloadedTracks: 0, importedMeta: 0, importedPlaylists: 0 }),
    getCloseToTray: async () => closeToTray,
    setCloseToTray: async (enabled) => { closeToTray = enabled; },
    onTrayAction: async () => () => {},
    exportBackup: async () => JSON.stringify({ version: 1, tracks: [], playlists: [] }, null, 2),
    importBackup: async () => ({ matchedTracks: 0, importedPlaylists: 0 }),
    listSuggestedFolders: async () => ["C:\\Musica"],
    onScanProgress: async () => () => {},
    fileUrl: (path) => path,
  };
}

export const api: Api = isTauri() ? tauriApi : createMockApi();
