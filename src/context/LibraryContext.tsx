import { createContext, useContext, useState, useCallback, useEffect, useMemo } from "react";
import { api, isAndroid } from "../api";
import { nativeAndroid } from "../nativeAndroid";
import type { ImportSummary, Library, Playlist, ScanProgress, Track } from "../types";

interface LibraryCtx {
  library: Library | null;
  loading: boolean;
  error: string | null;
  playlists: Playlist[];
  scanProgress: ScanProgress | null;
  clearError: () => void;
  chooseFolder: () => Promise<void>;
  selectFolderPath: (path: string) => Promise<void>;
  rescan: () => Promise<void>;
  setFavorite: (trackId: number, fav: boolean) => Promise<void>;
  /** false si no se pudo guardar. */
  setDedication: (trackId: number, text: string | null) => Promise<boolean>;
  /** undefined si no se pudo crear. */
  createPlaylist: (name: string) => Promise<Playlist | undefined>;
  renamePlaylist: (id: number, name: string) => Promise<void>;
  deletePlaylist: (id: number) => Promise<void>;
  setPlaylistTracks: (id: number, ids: number[]) => Promise<void>;
  setTrackMoods: (id: number, moods: string[]) => Promise<void>;
  exportBackup: () => Promise<string | undefined>;
  importBackup: (json: string) => Promise<ImportSummary | undefined>;
  updateTrackMetadata: (payload: {
    trackId: number;
    title: string;
    artist: string;
    album: string;
    year: number | null;
    trackNumber: number | null;
    coverBase64: string | null;
  }) => Promise<Track>;
  refreshLibrary: () => Promise<void>;
  getTrack: (id: number) => Track | undefined;
}

const Ctx = createContext<LibraryCtx | null>(null);

export function LibraryProvider({ children }: { children: React.ReactNode }) {
  const [library, setLibrary] = useState<Library | null>(null);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);

  /** Ejecuta una accion y, si falla, muestra el error en lugar de perderlo. */
  const attempt = useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    setError(null);
    try {
      return await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return undefined;
    }
  }, []);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void api.onScanProgress((progress) => {
      if (active) setScanProgress(progress);
    }).then((fn) => {
      if (active) unlisten = fn;
      else fn();
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const loadWith = useCallback(
    async (getter: () => Promise<Library>) => {
      setLoading(true);
      setScanProgress(null);
      await attempt(async () => {
        const lib = await getter();
        const pls = lib.folder ? await api.listPlaylists() : [];
        setLibrary(lib);
        setPlaylists(pls);
      });
      setLoading(false);
      setScanProgress(null);
    },
    [attempt]
  );

  useEffect(() => {
    void loadWith(api.getLibrary);
  }, [loadWith]);

  const selectFolderPath = useCallback(
    async (path: string) => {
      await loadWith(() => api.scanFolder(path));
    },
    [loadWith]
  );

  const chooseFolder = useCallback(async () => {
    if (isAndroid()) {
      const picked = await attempt(() => nativeAndroid.pickFolderTree());
      if (!picked || picked.cancelled) return;
      if (!picked.path) {
        setError("No se pudo obtener la ruta de la carpeta elegida. Prueba con una de las carpetas sugeridas.");
        return;
      }
      await loadWith(() => api.scanFolder(picked.path!));
      return;
    }
    const path = await attempt(api.pickFolder);
    if (path) await loadWith(() => api.scanFolder(path));
  }, [attempt, loadWith]);

  const folder = library?.folder;
  const rescan = useCallback(async () => {
    if (folder) await loadWith(() => api.scanFolder(folder));
  }, [folder, loadWith]);

  const patchTrack = useCallback((id: number, patch: Partial<Track>) => {
    setLibrary((prev) => prev && { ...prev, tracks: prev.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
  }, []);

  const doFav = useCallback(
    async (id: number, favorite: boolean) => {
      await attempt(async () => {
        await api.setFavorite(id, favorite);
        patchTrack(id, { favorite });
      });
    },
    [attempt, patchTrack]
  );

  const doDed = useCallback(
    async (id: number, text: string | null) => {
      const saved = await attempt(async () => {
        await api.setDedication(id, text);
        patchTrack(id, { dedication: text?.trim() || null });
        return true;
      });
      return saved ?? false;
    },
    [attempt, patchTrack]
  );

  const doCreatePl = useCallback(
    (name: string) =>
      attempt(async () => {
        const pl = await api.createPlaylist(name);
        setPlaylists((prev) => [...prev, pl]);
        return pl;
      }),
    [attempt]
  );

  const doRenamePl = useCallback(
    async (id: number, name: string) => {
      await attempt(async () => {
        await api.renamePlaylist(id, name);
        setPlaylists((prev) => prev.map((p) => (p.id === id ? { ...p, name } : p)));
      });
    },
    [attempt]
  );

  const doDeletePl = useCallback(
    async (id: number) => {
      await attempt(async () => {
        await api.deletePlaylist(id);
        setPlaylists((prev) => prev.filter((p) => p.id !== id));
      });
    },
    [attempt]
  );

  const doSetPlTracks = useCallback(
    async (id: number, trackIds: number[]) => {
      await attempt(async () => {
        await api.setPlaylistTracks(id, trackIds);
        setPlaylists((prev) => prev.map((p) => (p.id === id ? { ...p, trackIds } : p)));
      });
    },
    [attempt]
  );

  const doSetTrackMoods = useCallback(
    async (id: number, moods: string[]) => {
      await api.setTrackMoods(id, moods);
      patchTrack(id, { moods });
    },
    [patchTrack]
  );

  const doExportBackup = useCallback(
    () => attempt(() => api.exportBackup()),
    [attempt]
  );

  const doImportBackup = useCallback(
    (json: string) =>
      attempt(async () => {
        const summary = await api.importBackup(json);
        const [lib, pls] = await Promise.all([api.getLibrary(), api.listPlaylists()]);
        setLibrary(lib);
        setPlaylists(pls);
        return summary;
      }),
    [attempt]
  );

  const doUpdateMetadata = useCallback(
    async (payload: {
      trackId: number;
      title: string;
      artist: string;
      album: string;
      year: number | null;
      trackNumber: number | null;
      coverBase64: string | null;
    }) => {
      const updated = await api.updateTrackMetadata(payload);
      patchTrack(updated.id, updated);
      return updated;
    },
    [patchTrack]
  );

  const refreshLibrary = useCallback(async () => {
    await attempt(async () => {
      const [lib, pls] = await Promise.all([api.getLibrary(), api.listPlaylists()]);
      setLibrary(lib);
      setPlaylists(pls);
    });
  }, [attempt]);

  const trackMap = useMemo(
    () => new Map((library?.tracks ?? []).map((t) => [t.id, t] as const)),
    [library]
  );

  const getTrack = useCallback((id: number) => trackMap.get(id), [trackMap]);

  return (
    <Ctx.Provider
      value={{
        library,
        loading,
        error,
        playlists,
        scanProgress,
        clearError: () => setError(null),
        chooseFolder,
        selectFolderPath,
        rescan,
        setFavorite: doFav,
        setDedication: doDed,
        createPlaylist: doCreatePl,
        renamePlaylist: doRenamePl,
        deletePlaylist: doDeletePl,
        setPlaylistTracks: doSetPlTracks,
        setTrackMoods: doSetTrackMoods,
        exportBackup: doExportBackup,
        importBackup: doImportBackup,
        updateTrackMetadata: doUpdateMetadata,
        refreshLibrary,
        getTrack,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useLibrary(): LibraryCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useLibrary must be used inside LibraryProvider");
  return ctx;
}
