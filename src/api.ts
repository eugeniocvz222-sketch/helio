import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import type { ImportSummary, Library, LyricsSearchHit, Playlist, ScanProgress, Track } from "./types";

export function isAndroid(): boolean {
  return isTauri() && /Android/i.test(navigator.userAgent);
}

// Unico punto de contacto con Rust. Contrato completo en CONTRATO.md.
// Los errores llegan como string en español, listos para mostrar.
export interface Api {
  getLibrary(): Promise<Library>;
  /** Abre el dialogo del sistema. null si se cancela. */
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
  exportBackup: () => invoke("export_backup"),
  importBackup: (json) => invoke("import_backup", { json }),
  listSuggestedFolders: () => invoke("list_suggested_folders"),
  onScanProgress: (cb) => listen<ScanProgress>("scan-progress", (e) => cb(e.payload)),
  fileUrl: (path) => convertFileSrc(path),
};

/** Datos falsos para abrir las pantallas en un navegador, sin Tauri. */
function createMockApi(): Api {
  // WAV corto generado en memoria para poder probar el reproductor.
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
    title:
      i === 6
        ? "Canción de prueba 1 (MTV Unplugged)"
        : `Canción de prueba ${i + 1}`,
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
  }));
  let folder: string | null = null;
  let playlists: Playlist[] = [{ id: 1, name: "Para ti", trackIds: [1, 5, 9] }];
  let nextId = 2;
  const library = (): Library =>
    structuredClone({ folder, tracks: folder ? tracks : [] });
  return {
    getLibrary: async () => library(),
    pickFolder: async () => "C:\\Musica",
    scanFolder: async (path) => { folder = path; return library(); },
    setFavorite: async (id, favorite) => { tracks.find((t) => t.id === id)!.favorite = favorite; },
    setDedication: async (id, text) => { tracks.find((t) => t.id === id)!.dedication = text?.trim() || null; },
    listPlaylists: async () => structuredClone(playlists),
    createPlaylist: async (name) => {
      const p = { id: nextId++, name, trackIds: [] };
      playlists.push(p);
      return structuredClone(p);
    },
    renamePlaylist: async (id, name) => { playlists.find((p) => p.id === id)!.name = name; },
    deletePlaylist: async (id) => { playlists = playlists.filter((p) => p.id !== id); },
    setPlaylistTracks: async (id, trackIds) => { playlists.find((p) => p.id === id)!.trackIds = [...trackIds]; },
    setTrackMoods: async (id, moods) => {
      const t = tracks.find((x) => x.id === id);
      if (t) t.moods = [...moods];
    },
    getAlbumImages: async () => [],
    getWaveform: async (trackId, bins = 64) =>
      Array.from({ length: bins }, (_, i) => {
        const v = Math.abs(Math.sin(i * 0.25 + trackId) * 0.65 + Math.cos(i * 0.11) * 0.35);
        return Math.max(0.12, Math.min(1, v));
      }),
    saveWaveform: async () => {},
    searchLyrics: async (query) => {
      const q = query.toLowerCase().trim();
      if (!q) return [];
      const sample = "Girasoles bajo la nieve, cada nota guarda un recuerdo";
      return sample.toLowerCase().includes(q) ? [{ trackId: 1, snippet: sample }] : [];
    },
    getLyrics: async (trackId) =>
      trackId === 1
        ? "[00:00.00] Girasoles bajo la nieve\n[00:01.50] Cada nota guarda un recuerdo\n[00:03.00] Escucha esta canción despacio\n[00:04.20] Hecha para ti con cariño"
        : null,
    exportBackup: async () =>
      JSON.stringify(
        {
          version: 1,
          tracks: tracks
            .filter((t) => t.favorite || t.dedication)
            .map((t) => ({ path: `mock/${t.id}.wav`, favorite: t.favorite, dedication: t.dedication })),
          playlists: playlists.map((p) => ({
            name: p.name,
            trackPaths: p.trackIds.map((id) => `mock/${id}.wav`),
          })),
        },
        null,
        2
      ),
    importBackup: async () => ({ matchedTracks: 1, importedPlaylists: 1 }),
    listSuggestedFolders: async () => ["C:\\Musica"],
    onScanProgress: async () => () => {},
    fileUrl: (path) => path,
  };
}

export const api: Api = isTauri() ? tauriApi : createMockApi();
