import { createContext, useContext, useState, useCallback, useEffect } from "react";
import { api } from "../api";
import type { Library, Playlist, Track } from "../types";

interface LibraryCtx {
  library: Library | null;
  loading: boolean;
  error: string | null;
  playlists: Playlist[];
  clearError: () => void;
  chooseFolder: () => Promise<void>;
  rescan: () => Promise<void>;
  setFavorite: (trackId: number, fav: boolean) => Promise<void>;
  /** false si no se pudo guardar. */
  setDedication: (trackId: number, text: string | null) => Promise<boolean>;
  /** undefined si no se pudo crear. */
  createPlaylist: (name: string) => Promise<Playlist | undefined>;
  renamePlaylist: (id: number, name: string) => Promise<void>;
  deletePlaylist: (id: number) => Promise<void>;
  setPlaylistTracks: (id: number, ids: number[]) => Promise<void>;
  getTrack: (id: number) => Track | undefined;
}

const Ctx = createContext<LibraryCtx | null>(null);

export function LibraryProvider({ children }: { children: React.ReactNode }) {
  const [library, setLibrary] = useState<Library | null>(null);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  const loadWith = useCallback(
    async (getter: () => Promise<Library>) => {
      setLoading(true);
      await attempt(async () => {
        const lib = await getter();
        const pls = lib.folder ? await api.listPlaylists() : [];
        setLibrary(lib);
        setPlaylists(pls);
      });
      setLoading(false);
    },
    [attempt]
  );

  useEffect(() => {
    void loadWith(api.getLibrary);
  }, [loadWith]);

  const chooseFolder = useCallback(async () => {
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

  const getTrack = useCallback(
    (id: number) => library?.tracks.find((t) => t.id === id),
    [library]
  );

  return (
    <Ctx.Provider
      value={{
        library,
        loading,
        error,
        playlists,
        clearError: () => setError(null),
        chooseFolder,
        rescan,
        setFavorite: doFav,
        setDedication: doDed,
        createPlaylist: doCreatePl,
        renamePlaylist: doRenamePl,
        deletePlaylist: doDeletePl,
        setPlaylistTracks: doSetPlTracks,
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
