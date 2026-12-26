import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { useLibrary } from "./LibraryContext";
import { setPlayerTime } from "./PlayerTimeContext";
import type { Track } from "../types";

export type RepeatMode = "off" | "all" | "one";

interface PlayerState {
  /** Ids en el orden en que van a sonar. */
  queue: number[];
  index: number;
  currentId: number | null;
  /** Orden sin mezclar; null si el aleatorio esta apagado. */
  original: number[] | null;
  repeat: RepeatMode;
  isPlaying: boolean;
  showDedication: boolean;
  playError: string | null;
}

interface PlayerActions {
  playTrack: (track: Track, queue?: Track[]) => void;
  togglePlay: () => void;
  next: () => void;
  prev: () => void;
  seek: (seconds: number) => void;
  setShuffle: (on: boolean) => void;
  setRepeat: (mode: RepeatMode) => void;
  addToQueue: (track: Track) => void;
  removeFromQueue: (index: number) => void;
  reorderQueue: (from: number, to: number) => void;
  clearQueue: () => void;
  closeDedication: () => void;
}

interface PlayerCtx extends PlayerActions {
  currentTrack: Track | null;
  isPlaying: boolean;
  queue: Track[];
  queueIndex: number;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  setVolume: (v: number) => void;
  showQueue: boolean;
  setShowQueue: (v: boolean) => void;
  showVinyl: boolean;
  setShowVinyl: (v: boolean) => void;
  showDedication: boolean;
  playError: string | null;
}

const Ctx = createContext<PlayerCtx | null>(null);

const EMPTY: PlayerState = {
  queue: [],
  index: -1,
  currentId: null,
  original: null,
  repeat: "off",
  isPlaying: false,
  showDedication: false,
  playError: null,
};

function shuffled(ids: number[]): number[] {
  const a = [...ids];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function without(ids: number[], index: number): number[] {
  return ids.filter((_, i) => i !== index);
}

function savedVolume(): number {
  const saved = Number(localStorage.getItem("player-volume") ?? "0.7");
  return saved >= 0 && saved <= 1 ? saved : 0.7;
}

export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const { library } = useLibrary();
  const [state, setState] = useState<PlayerState>(EMPTY);
  const [volume, setVolume] = useState(savedVolume);
  const [showQueue, setShowQueue] = useState(false);
  const [showVinyl, setShowVinyl] = useState(false);

  const trackMap = useMemo(
    () => new Map((library?.tracks ?? []).map((t) => [t.id, t] as const)),
    [library]
  );

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const mapRef = useRef(trackMap);
  // Copia siempre al dia: los eventos del audio nunca leen un estado viejo.
  const stateRef = useRef<PlayerState>(EMPTY);
  const failsRef = useRef(0);
  const skipTimer = useRef<number | undefined>(undefined);

  // Las acciones solo usan refs, por eso basta con crearlas una vez.
  const [{ actions, update, onEnded, onError, onPlaying }] = useState(() => {
    const update = (patch: Partial<PlayerState>) => {
      stateRef.current = { ...stateRef.current, ...patch };
      setState(stateRef.current);
    };

    const start = (index: number, patch: Partial<PlayerState> = {}) => {
      const queue = patch.queue ?? stateRef.current.queue;
      const track = mapRef.current.get(queue[index]);
      const audio = audioRef.current;
      if (!track || !audio) return;
      window.clearTimeout(skipTimer.current);
      update({
        ...patch,
        index,
        currentId: track.id,
        playError: null,
        showDedication: Boolean(track.dedication),
      });
      setPlayerTime(0, track.durationSecs);
      audio.src = api.fileUrl(track.path);
      resume();
    };

    const resume = () => {
      // Los archivos danados avisan por el evento "error"; aqui solo queda el bloqueo de audio.
      audioRef.current?.play().catch((e: unknown) => {
        if (e instanceof DOMException && e.name === "NotAllowedError") {
          update({ playError: "Presiona reproducir para empezar." });
        }
      });
    };

    /** Avanza a la siguiente. Devuelve false si ya no hay mas. */
    const advance = (wrap: boolean): boolean => {
      const s = stateRef.current;
      if (s.index + 1 < s.queue.length) {
        start(s.index + 1);
        return true;
      }
      if (!wrap || s.queue.length === 0) return false;
      start(0, s.original ? { queue: shuffled(s.queue) } : {});
      return true;
    };

    const onEnded = () => {
      const { repeat } = stateRef.current;
      if (repeat === "one" && audioRef.current) {
        audioRef.current.currentTime = 0;
        resume();
      } else {
        advance(repeat === "all");
      }
    };

    const onError = () => {
      const audio = audioRef.current;
      if (!audio?.getAttribute("src")) return;
      failsRef.current += 1;
      const s = stateRef.current;
      if (failsRef.current >= Math.max(1, s.queue.length)) {
        update({ isPlaying: false, playError: "No se pudo reproducir la música." });
        return;
      }
      update({ isPlaying: false, playError: "No se pudo abrir esta canción. Pasando a la siguiente…" });
      window.clearTimeout(skipTimer.current);
      skipTimer.current = window.setTimeout(() => {
        if (!advance(stateRef.current.repeat !== "off")) update({ playError: null });
      }, 1500);
    };

    const onPlaying = () => {
      failsRef.current = 0;
      update({ isPlaying: true, playError: null });
    };

    const actions: PlayerActions = {
      playTrack(track, list) {
        failsRef.current = 0;
        const s = stateRef.current;
        const ids = list ? list.map((t) => t.id) : (s.original ?? s.queue);
        const base = ids.includes(track.id) ? ids : [...ids, track.id];
        const at = base.indexOf(track.id);
        if (s.original) {
          start(0, { queue: [track.id, ...shuffled(without(base, at))], original: base });
        } else {
          start(at, { queue: base });
        }
      },
      togglePlay() {
        const audio = audioRef.current;
        if (!audio || stateRef.current.currentId === null) return;
        if (audio.paused) resume();
        else audio.pause();
      },
      next() {
        failsRef.current = 0;
        advance(stateRef.current.repeat !== "off");
      },
      prev() {
        const audio = audioRef.current;
        const s = stateRef.current;
        if (!audio || s.currentId === null) return;
        failsRef.current = 0;
        if (audio.currentTime > 3 || (s.index <= 0 && s.repeat === "off")) {
          audio.currentTime = 0;
        } else {
          start(s.index > 0 ? s.index - 1 : s.queue.length - 1);
        }
      },
      seek(seconds) {
        const audio = audioRef.current;
        if (!audio || !Number.isFinite(audio.duration)) return;
        audio.currentTime = Math.max(0, Math.min(audio.duration, seconds));
        setPlayerTime(audio.currentTime, audio.duration);
      },
      setShuffle(on) {
        const s = stateRef.current;
        if (on === (s.original !== null)) return;
        if (on) {
          const rest = s.index >= 0 ? without(s.queue, s.index) : s.queue;
          const head = s.index >= 0 ? [s.queue[s.index]] : [];
          update({
            original: s.queue,
            queue: [...head, ...shuffled(rest)],
            index: s.index >= 0 ? 0 : -1,
          });
        } else {
          const queue = s.original ?? s.queue;
          update({
            original: null,
            queue,
            index: s.currentId === null ? -1 : queue.indexOf(s.currentId),
          });
        }
      },
      setRepeat: (repeat) => update({ repeat }),
      addToQueue(track) {
        const s = stateRef.current;
        update({
          queue: [...s.queue, track.id],
          original: s.original && [...s.original, track.id],
        });
      },
      removeFromQueue(i) {
        const s = stateRef.current;
        const inOriginal = s.original?.indexOf(s.queue[i]) ?? -1;
        update({
          queue: without(s.queue, i),
          original: s.original && without(s.original, inOriginal),
          // Si se quita la que suena, sigue sonando y despues va la que ocupo su lugar.
          index: i <= s.index ? s.index - 1 : s.index,
        });
      },
      reorderQueue(from, to) {
        const s = stateRef.current;
        if (to < 0 || to >= s.queue.length) return;
        const queue = without(s.queue, from);
        queue.splice(to, 0, s.queue[from]);
        let index = s.index;
        if (from === index) index = to;
        else if (from < index && to >= index) index -= 1;
        else if (from > index && to <= index) index += 1;
        update({ queue, index });
      },
      clearQueue() {
        const s = stateRef.current;
        const queue = s.currentId === null ? [] : [s.currentId];
        update({ queue, original: s.original && queue, index: queue.length - 1 });
      },
      closeDedication: () => update({ showDedication: false }),
    };
    return { actions, update, onEnded, onError, onPlaying };
  });

  useEffect(() => {
    const audio = new Audio();
    audio.preload = "auto";
    audioRef.current = audio;
    const onTime = () => setPlayerTime(audio.currentTime, audio.duration);
    const onPause = () => update({ isPlaying: false });
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("durationchange", onTime);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);
    return () => {
      window.clearTimeout(skipTimer.current);
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("durationchange", onTime);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
      audio.pause();
      audio.removeAttribute("src");
      audioRef.current = null;
    };
  }, [update, onEnded, onError, onPlaying]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
    localStorage.setItem("player-volume", String(volume));
  }, [volume]);

  // Otra carpeta tiene otros ids: hay que vaciar el reproductor.
  const folder = library?.folder ?? null;
  const folderRef = useRef(folder);
  useEffect(() => {
    mapRef.current = trackMap;
    const s = stateRef.current;
    const gone = s.currentId !== null && !trackMap.has(s.currentId);
    if (folderRef.current !== folder || gone) {
      folderRef.current = folder;
      const audio = audioRef.current;
      audio?.pause();
      audio?.removeAttribute("src");
      setPlayerTime(0, 0);
      update({ ...EMPTY, repeat: s.repeat, original: s.original && [] });
    } else if (s.queue.some((id) => !trackMap.has(id))) {
      const has = (id: number) => trackMap.has(id);
      update({
        queue: s.queue.filter(has),
        original: s.original && s.original.filter(has),
        index: s.queue.slice(0, s.index + 1).filter(has).length - 1,
      });
    }
  }, [trackMap, folder, update]);

  const currentTrack = state.currentId === null ? null : (trackMap.get(state.currentId) ?? null);

  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    session.metadata = currentTrack
      ? new MediaMetadata({
          title: currentTrack.title,
          artist: currentTrack.artist,
          album: currentTrack.album,
        })
      : null;
    session.setActionHandler("play", actions.togglePlay);
    session.setActionHandler("pause", actions.togglePlay);
    session.setActionHandler("previoustrack", actions.prev);
    session.setActionHandler("nexttrack", actions.next);
  }, [currentTrack, actions]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || !(e.target instanceof HTMLElement)) return;
      if (e.key === "Escape") {
        setShowQueue(false);
        setShowVinyl(false);
        actions.closeDedication();
        return;
      }
      const isRange = e.target instanceof HTMLInputElement && e.target.type === "range";
      if (!isRange && e.target.closest("input, textarea")) return;
      if (e.key === " ") {
        // Con teclado, espacio activa el boton enfocado como siempre.
        if (e.target.matches("button:focus-visible, [role=button]:focus-visible")) return;
        e.preventDefault();
        if (!e.repeat) actions.togglePlay();
      } else if (!isRange && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        actions.seek((audioRef.current?.currentTime ?? 0) + (e.key === "ArrowLeft" ? -5 : 5));
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [actions]);

  const value = useMemo<PlayerCtx>(
    () => ({
      ...actions,
      currentTrack,
      isPlaying: state.isPlaying,
      queue: state.queue.flatMap((id) => trackMap.get(id) ?? []),
      queueIndex: state.index,
      shuffle: state.original !== null,
      repeat: state.repeat,
      volume,
      setVolume,
      showQueue,
      setShowQueue,
      showVinyl,
      setShowVinyl,
      showDedication: state.showDedication,
      playError: state.playError,
    }),
    [actions, currentTrack, state, trackMap, volume, showQueue, showVinyl]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePlayer(): PlayerCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("usePlayer debe usarse dentro de PlayerProvider");
  return ctx;
}
