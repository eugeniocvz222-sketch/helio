import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, isAndroid } from "../api";
import { nativeAndroid, type NativePlayerSnapshot, type NativeTrackItem } from "../nativeAndroid";
import { useLibrary } from "./LibraryContext";
import { useSettings } from "./SettingsContext";
import { setPlayerTime } from "./PlayerTimeContext";
import { extractCoverColor } from "../utils/coverColor";
import type { AmbientColor, SleepTimerMode, SleepTimerState, Track } from "../types";

export type RepeatMode = "off" | "all" | "one";

const SESSION_KEY = "reproductor-session";

interface PersistedSession {
  folder: string;
  currentId: number | null;
  positionSecs: number;
  queue: number[];
  original: number[] | null;
  repeat: RepeatMode;
}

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
  sleepTimer: SleepTimerState;
}

interface PlayerActions {
  playTrack: (track: Track, queue?: Track[]) => void;
  playAlbumInOrder: (tracks: Track[]) => void;
  playShuffled: (tracks: Track[]) => void;
  playNext: (track: Track) => void;
  startPreview: (track: Track) => void;
  stopPreview: () => void;
  togglePlay: () => void;
  next: () => void;
  prev: () => void;
  seek: (seconds: number) => void;
  setShuffle: (on: boolean) => void;
  setRepeat: (mode: RepeatMode) => void;
  setSleepTimer: (mode: SleepTimerMode, minutes?: number) => void;
  addToQueue: (track: Track) => void;
  removeFromQueue: (index: number) => void;
  reorderQueue: (from: number, to: number) => void;
  clearQueue: () => void;
  closeDedication: () => void;
}

interface PlayerCtx extends PlayerActions {
  currentTrack: Track | null;
  previewTrack: Track | null;
  ambientColor: AmbientColor | null;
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
  sleepTimer: SleepTimerState;
}

const Ctx = createContext<PlayerCtx | null>(null);

const NO_SLEEP: SleepTimerState = { mode: "off", endsAt: null };

const EMPTY: PlayerState = {
  queue: [],
  index: -1,
  currentId: null,
  original: null,
  repeat: "off",
  isPlaying: false,
  showDedication: false,
  playError: null,
  sleepTimer: NO_SLEEP,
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

function readSession(): PersistedSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedSession>;
    if (!parsed.folder || !Array.isArray(parsed.queue)) return null;
    return {
      folder: parsed.folder,
      currentId: typeof parsed.currentId === "number" ? parsed.currentId : null,
      positionSecs:
        typeof parsed.positionSecs === "number" && Number.isFinite(parsed.positionSecs)
          ? Math.max(0, parsed.positionSecs)
          : 0,
      queue: parsed.queue.filter((x): x is number => typeof x === "number"),
      original: Array.isArray(parsed.original)
        ? parsed.original.filter((x): x is number => typeof x === "number")
        : null,
      repeat: parsed.repeat === "all" || parsed.repeat === "one" ? parsed.repeat : "off",
    };
  } catch {
    return null;
  }
}

function writeSession(session: PersistedSession) {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore storage quota errors
  }
}

function toNativeItems(ids: number[], map: Map<number, Track>): NativeTrackItem[] {
  return ids.flatMap((id) => {
    const t = map.get(id);
    if (!t) return [];
    return [
      {
        id: t.id,
        path: t.path,
        title: t.title,
        artist: t.artist,
        album: t.album,
        coverPath: t.coverPath,
      },
    ];
  });
}

function coverMime(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

/** Selecciona hasta 12 canciones afines de la biblioteca para la Radio local. */
function pickLocalRadioTracks(seed: Track | undefined, queueIds: number[], map: Map<number, Track>): number[] {
  const recentSet = new Set(queueIds.slice(-30));
  const candidates = [...map.values()].filter((t) => !recentSet.has(t.id));
  if (candidates.length === 0) return [];
  const seedMoods = new Set((seed?.moods ?? []).map((m) => m.toLowerCase()));

  const scored = candidates.map((t) => {
    let score = Math.random() * 1.5;
    if (seed) {
      for (const m of t.moods ?? []) {
        if (seedMoods.has(m.toLowerCase())) score += 4;
      }
      if (t.artist.toLowerCase() === seed.artist.toLowerCase()) score += 3;
      if (t.year && seed.year && Math.abs(t.year - seed.year) <= 3) score += 2;
      if (t.favorite) score += 1;
    }
    return { id: t.id, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 12).map((s) => s.id);
}

export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const { library } = useLibrary();
  const { localRadioEnabled, dynamicColorEnabled } = useSettings();
  const [state, setState] = useState<PlayerState>(EMPTY);
  const [volume, setVolume] = useState(savedVolume);
  const [showQueue, setShowQueue] = useState(false);
  const [showVinyl, setShowVinyl] = useState(false);
  const [previewTrack, setPreviewTrack] = useState<Track | null>(null);
  const [ambientColor, setAmbientColor] = useState<AmbientColor | null>(null);

  const trackMap = useMemo(
    () => new Map((library?.tracks ?? []).map((t) => [t.id, t] as const)),
    [library]
  );

  const useNative = useMemo(() => isAndroid(), []);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewTimerRef = useRef<number | undefined>(undefined);
  const previewWasPlayingRef = useRef(false);
  const restoreShuffleRef = useRef(false);
  const localRadioRef = useRef(localRadioEnabled);
  const mapRef = useRef(trackMap);
  const volumeRef = useRef(volume);
  const folderRef = useRef<string | null>(library?.folder ?? null);
  const restoredFolderRef = useRef<string | null>(null);
  // Copia siempre al dia: los eventos del audio nunca leen un estado viejo.
  const stateRef = useRef<PlayerState>(EMPTY);
  const failsRef = useRef(0);
  const skipTimer = useRef<number | undefined>(undefined);
  const sleepTimerId = useRef<number | undefined>(undefined);
  const lastTimeRef = useRef<number>(0);
  const lastSaveMsRef = useRef<number>(0);

  useEffect(() => {
    localRadioRef.current = localRadioEnabled;
  }, [localRadioEnabled]);

  // Las acciones solo usan refs, por eso basta con crearlas una vez.
  const [{ actions, update, onEnded, onError, onPlaying, applyNativeSnapshot, persistNow }] = useState(() => {
    const update = (patch: Partial<PlayerState>) => {
      stateRef.current = { ...stateRef.current, ...patch };
      setState(stateRef.current);
    };

    const persistNow = (positionOverride?: number) => {
      const folder = folderRef.current;
      if (!folder) return;
      const s = stateRef.current;
      const positionSecs =
        positionOverride ?? (useNative ? lastTimeRef.current : (audioRef.current?.currentTime ?? lastTimeRef.current));
      writeSession({
        folder,
        currentId: s.currentId,
        positionSecs: Number.isFinite(positionSecs) ? Math.max(0, positionSecs) : 0,
        queue: s.queue,
        original: s.original,
        repeat: s.repeat,
      });
    };

    const stopPreviewInternal = (resumeMain: boolean) => {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = undefined;
      const pAudio = previewAudioRef.current;
      if (pAudio) {
        pAudio.pause();
        pAudio.removeAttribute("src");
        previewAudioRef.current = null;
      }
      setPreviewTrack(null);
      if (resumeMain && previewWasPlayingRef.current) {
        previewWasPlayingRef.current = false;
        if (useNative) {
          void nativeAndroid.play().catch(() => {});
        } else {
          void audioRef.current?.play().catch(() => {});
        }
      } else {
        previewWasPlayingRef.current = false;
      }
    };

    const syncNativeQueue = (queueIds: number[], index: number, autoPlay: boolean, startPositionMs = 0) => {
      if (!useNative) return;
      const items = toNativeItems(queueIds, mapRef.current);
      if (items.length === 0) return;
      const clamped = Math.max(0, Math.min(items.length - 1, index));
      void nativeAndroid
        .setQueue({ tracks: items, startIndex: clamped, autoPlay, startPositionMs })
        .catch((e) => update({ playError: String(e) }));
    };

    const start = (index: number, patch: Partial<PlayerState> = {}, autoPlay = true, startPositionSecs = 0) => {
      stopPreviewInternal(false);
      const queue = patch.queue ?? stateRef.current.queue;
      const track = mapRef.current.get(queue[index]);
      if (!track) return;
      window.clearTimeout(skipTimer.current);
      lastTimeRef.current = startPositionSecs;
      update({
        ...patch,
        index,
        currentId: track.id,
        playError: null,
        showDedication: autoPlay ? Boolean(track.dedication) : false,
      });
      setPlayerTime(startPositionSecs, track.durationSecs);
      if (useNative) {
        syncNativeQueue(queue, index, autoPlay, Math.round(startPositionSecs * 1000));
        persistNow(startPositionSecs);
        return;
      }
      const audio = audioRef.current;
      if (!audio) return;
      audio.src = api.fileUrl(track.path);
      if (startPositionSecs > 0) {
        const onMeta = () => {
          audio.removeEventListener("loadedmetadata", onMeta);
          if (Number.isFinite(audio.duration)) {
            audio.currentTime = Math.min(startPositionSecs, audio.duration);
            setPlayerTime(audio.currentTime, audio.duration);
          }
        };
        audio.addEventListener("loadedmetadata", onMeta);
      }
      if (autoPlay) resume();
      persistNow(startPositionSecs);
    };

    const resume = () => {
      if (useNative) {
        void nativeAndroid.play().catch((e) => update({ playError: String(e) }));
        return;
      }
      // Los archivos danados avisan por el evento "error"; aqui solo queda el bloqueo de audio.
      audioRef.current?.play().catch((e: unknown) => {
        if (e instanceof DOMException && e.name === "NotAllowedError") {
          update({ playError: "Presiona reproducir para empezar." });
        }
      });
    };

    const tryLocalRadio = (): boolean => {
      if (!localRadioRef.current) return false;
      const s = stateRef.current;
      const seed = s.currentId !== null ? mapRef.current.get(s.currentId) : undefined;
      const picks = pickLocalRadioTracks(seed, s.queue, mapRef.current);
      if (picks.length === 0) return false;
      const nextQueue = [...s.queue, ...picks];
      const nextIndex = s.index + 1;
      const nextOriginal = restoreShuffleRef.current ? nextQueue : s.original;
      restoreShuffleRef.current = false;
      start(nextIndex, { queue: nextQueue, original: nextOriginal });
      return true;
    };

    /** Avanza a la siguiente. Devuelve false si ya no hay mas. */
    const advance = (wrap: boolean, allowRadio = false): boolean => {
      const s = stateRef.current;
      if (s.index + 1 < s.queue.length) {
        start(s.index + 1);
        return true;
      }
      if (wrap && s.queue.length > 0) {
        if (restoreShuffleRef.current) {
          restoreShuffleRef.current = false;
          const mixed = shuffled(s.queue);
          start(0, { queue: mixed, original: s.queue });
        } else {
          start(0, s.original ? { queue: shuffled(s.queue) } : {});
        }
        return true;
      }
      if (allowRadio && tryLocalRadio()) {
        return true;
      }
      if (restoreShuffleRef.current) {
        restoreShuffleRef.current = false;
        update({ original: s.queue });
      }
      return false;
    };

    const onEnded = () => {
      const s = stateRef.current;
      if (s.sleepTimer.mode === "end_of_track") {
        update({ isPlaying: false, sleepTimer: NO_SLEEP });
        persistNow(0);
        return;
      }
      if (s.repeat === "one" && audioRef.current) {
        audioRef.current.currentTime = 0;
        resume();
      } else {
        advance(s.repeat === "all", s.repeat === "off");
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

    const applyNativeSnapshot = (snap: NativePlayerSnapshot) => {
      const prev = stateRef.current;
      const nextCurrentId = snap.currentId ?? prev.currentId;
      const trackChanged = nextCurrentId !== null && nextCurrentId !== prev.currentId;
      const nextTrack = nextCurrentId !== null ? mapRef.current.get(nextCurrentId) : undefined;
      const posSecs = Math.max(0, snap.positionMs / 1000);
      const durSecs = snap.durationMs > 0 ? snap.durationMs / 1000 : (nextTrack?.durationSecs ?? 0);
      lastTimeRef.current = posSecs;
      setPlayerTime(posSecs, durSecs);

      const nextIndex =
        snap.queueIndex >= 0 && snap.queueIndex < prev.queue.length
          ? snap.queueIndex
          : nextCurrentId !== null
            ? prev.queue.indexOf(nextCurrentId)
            : prev.index;

      // Detectar fin natural de cola en Android para activar Radio local
      const endedAtQueueTail =
        prev.isPlaying &&
        !snap.isPlaying &&
        snap.repeatMode === "off" &&
        snap.sleepMode === "off" &&
        prev.queue.length > 0 &&
        nextIndex === prev.queue.length - 1 &&
        durSecs > 0 &&
        posSecs >= durSecs - 1.5;

      update({
        isPlaying: snap.isPlaying,
        currentId: nextCurrentId,
        index: nextIndex,
        repeat: snap.repeatMode,
        sleepTimer: { mode: snap.sleepMode, endsAt: snap.sleepEndsAt },
        playError: snap.error,
        ...(trackChanged && nextTrack?.dedication ? { showDedication: true } : {}),
      });

      if (endedAtQueueTail) {
        if (tryLocalRadio()) return;
      }

      const now = Date.now();
      if (trackChanged || !snap.isPlaying || now - lastSaveMsRef.current > 5000) {
        lastSaveMsRef.current = now;
        persistNow(posSecs);
      }
    };

    const actions: PlayerActions = {
      playTrack(track, list) {
        failsRef.current = 0;
        restoreShuffleRef.current = false;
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
      playAlbumInOrder(list) {
        if (list.length === 0) return;
        failsRef.current = 0;
        // Recordar si el modo aleatorio global estaba activo para restaurarlo después.
        if (stateRef.current.original !== null) {
          restoreShuffleRef.current = true;
        }
        const ids = list.map((t) => t.id);
        start(0, { queue: ids, original: null });
      },
      playShuffled(list) {
        if (list.length === 0) return;
        failsRef.current = 0;
        restoreShuffleRef.current = false;
        const base = list.map((t) => t.id);
        const mixed = shuffled(base);
        start(0, { queue: mixed, original: base });
      },
      playNext(track) {
        const s = stateRef.current;
        if (s.queue.length === 0 || s.currentId === null) {
          start(0, { queue: [track.id], original: s.original ? [track.id] : null });
          return;
        }
        const insertAt = Math.max(0, s.index + 1);
        const queue = [...s.queue];
        queue.splice(insertAt, 0, track.id);
        let original = s.original;
        if (original) {
          const origIdx = original.indexOf(s.currentId);
          original = [...original];
          original.splice(origIdx >= 0 ? origIdx + 1 : original.length, 0, track.id);
        }
        update({ queue, original });
        if (useNative) {
          syncNativeQueue(queue, s.index, s.isPlaying, Math.round(lastTimeRef.current * 1000));
        }
        persistNow();
      },
      startPreview(track) {
        stopPreviewInternal(false);
        const wasPlaying = stateRef.current.isPlaying;
        previewWasPlayingRef.current = wasPlaying;
        if (wasPlaying) {
          if (useNative) void nativeAndroid.pause().catch(() => {});
          else audioRef.current?.pause();
        }
        const pAudio = new Audio();
        pAudio.preload = "auto";
        pAudio.volume = Math.min(1, Math.max(0.2, volumeRef.current));
        previewAudioRef.current = pAudio;
        setPreviewTrack(track);
        const startOffset = track.durationSecs >= 20 ? Math.floor(track.durationSecs * 0.3) : 0;
        pAudio.src = api.fileUrl(track.path);
        const onMeta = () => {
          pAudio.removeEventListener("loadedmetadata", onMeta);
          if (Number.isFinite(pAudio.duration) && startOffset > 0) {
            pAudio.currentTime = Math.min(startOffset, Math.max(0, pAudio.duration - 5));
          }
        };
        pAudio.addEventListener("loadedmetadata", onMeta);
        void pAudio.play().catch(() => {});
        previewTimerRef.current = window.setTimeout(() => stopPreviewInternal(true), 12_000);
      },
      stopPreview() {
        stopPreviewInternal(true);
      },
      togglePlay() {
        stopPreviewInternal(false);
        const s = stateRef.current;
        if (s.currentId === null) return;
        if (useNative) {
          if (s.isPlaying) void nativeAndroid.pause().catch((e) => update({ playError: String(e) }));
          else void nativeAndroid.play().catch((e) => update({ playError: String(e) }));
          return;
        }
        const audio = audioRef.current;
        if (!audio) return;
        if (!audio.getAttribute("src") && s.index >= 0) {
          start(s.index, {}, true, lastTimeRef.current);
          return;
        }
        if (audio.paused) resume();
        else audio.pause();
      },
      next() {
        failsRef.current = 0;
        if (useNative) {
          void nativeAndroid.next().catch((e) => update({ playError: String(e) }));
          return;
        }
        advance(stateRef.current.repeat !== "off", stateRef.current.repeat === "off");
      },
      prev() {
        const s = stateRef.current;
        if (s.currentId === null) return;
        failsRef.current = 0;
        if (useNative) {
          if (lastTimeRef.current > 3) void nativeAndroid.seek(0);
          else void nativeAndroid.prev().catch((e) => update({ playError: String(e) }));
          return;
        }
        const audio = audioRef.current;
        if (!audio) return;
        if (audio.currentTime > 3 || (s.index <= 0 && s.repeat === "off")) {
          audio.currentTime = 0;
        } else {
          start(s.index > 0 ? s.index - 1 : s.queue.length - 1);
        }
      },
      seek(seconds) {
        if (useNative) {
          const target = Math.max(0, seconds);
          lastTimeRef.current = target;
          const dur = stateRef.current.currentId
            ? (mapRef.current.get(stateRef.current.currentId)?.durationSecs ?? 0)
            : 0;
          setPlayerTime(target, dur);
          void nativeAndroid.seek(target * 1000).catch((e) => update({ playError: String(e) }));
          return;
        }
        const audio = audioRef.current;
        if (!audio || !Number.isFinite(audio.duration)) return;
        audio.currentTime = Math.max(0, Math.min(audio.duration, seconds));
        lastTimeRef.current = audio.currentTime;
        setPlayerTime(audio.currentTime, audio.duration);
      },
      setShuffle(on) {
        restoreShuffleRef.current = false;
        const s = stateRef.current;
        if (on === (s.original !== null)) return;
        if (on) {
          const rest = s.index >= 0 ? without(s.queue, s.index) : s.queue;
          const head = s.index >= 0 ? [s.queue[s.index]] : [];
          const nextQueue = [...head, ...shuffled(rest)];
          const nextIndex = s.index >= 0 ? 0 : -1;
          update({ original: s.queue, queue: nextQueue, index: nextIndex });
          if (useNative && nextQueue.length > 0 && nextIndex >= 0) {
            syncNativeQueue(nextQueue, nextIndex, s.isPlaying, Math.round(lastTimeRef.current * 1000));
          }
        } else {
          const queue = s.original ?? s.queue;
          const nextIndex = s.currentId === null ? -1 : queue.indexOf(s.currentId);
          update({ original: null, queue, index: nextIndex });
          if (useNative && queue.length > 0 && nextIndex >= 0) {
            syncNativeQueue(queue, nextIndex, s.isPlaying, Math.round(lastTimeRef.current * 1000));
          }
        }
        persistNow();
      },
      setRepeat(repeat) {
        update({ repeat });
        if (useNative) {
          void nativeAndroid.setRepeat(repeat).catch((e) => update({ playError: String(e) }));
        }
        persistNow();
      },
      setSleepTimer(mode, minutes) {
        window.clearTimeout(sleepTimerId.current);
        if (useNative) {
          const endsAt = mode === "timed" && minutes ? Date.now() + minutes * 60_000 : null;
          update({ sleepTimer: { mode, endsAt } });
          void nativeAndroid.setSleepTimer(mode, minutes).catch((e) => update({ playError: String(e) }));
          return;
        }
        if (mode === "timed" && minutes && minutes > 0) {
          const ms = minutes * 60_000;
          update({ sleepTimer: { mode: "timed", endsAt: Date.now() + ms } });
          sleepTimerId.current = window.setTimeout(() => {
            audioRef.current?.pause();
            update({ isPlaying: false, sleepTimer: NO_SLEEP });
            persistNow();
          }, ms);
        } else if (mode === "end_of_track") {
          update({ sleepTimer: { mode: "end_of_track", endsAt: null } });
        } else {
          update({ sleepTimer: NO_SLEEP });
        }
      },
      addToQueue(track) {
        const s = stateRef.current;
        const queue = [...s.queue, track.id];
        update({
          queue,
          original: s.original && [...s.original, track.id],
        });
        if (useNative && s.currentId !== null && s.index >= 0) {
          syncNativeQueue(queue, s.index, s.isPlaying, Math.round(lastTimeRef.current * 1000));
        }
        persistNow();
      },
      removeFromQueue(i) {
        const s = stateRef.current;
        const inOriginal = s.original?.indexOf(s.queue[i]) ?? -1;
        const queue = without(s.queue, i);
        const index = i <= s.index ? s.index - 1 : s.index;
        update({
          queue,
          original: s.original && without(s.original, inOriginal),
          // Si se quita la que suena, sigue sonando y despues va la que ocupo su lugar.
          index,
        });
        if (useNative && index >= 0 && queue.length > 0 && i !== s.index) {
          syncNativeQueue(queue, index, s.isPlaying, Math.round(lastTimeRef.current * 1000));
        }
        persistNow();
      },
      reorderQueue(from, to) {
        const s = stateRef.current;
        if (to < 0 || to >= s.queue.length || from === to) return;
        const queue = without(s.queue, from);
        queue.splice(to, 0, s.queue[from]);
        let index = s.index;
        if (from === index) index = to;
        else if (from < index && to >= index) index -= 1;
        else if (from > index && to <= index) index += 1;
        update({ queue, index });
        if (useNative && index >= 0 && queue.length > 0) {
          syncNativeQueue(queue, index, s.isPlaying, Math.round(lastTimeRef.current * 1000));
        }
        persistNow();
      },
      clearQueue() {
        restoreShuffleRef.current = false;
        const s = stateRef.current;
        const queue = s.currentId === null ? [] : [s.currentId];
        update({ queue, original: s.original && queue, index: queue.length - 1 });
        if (useNative && queue.length > 0) {
          syncNativeQueue(queue, 0, s.isPlaying, Math.round(lastTimeRef.current * 1000));
        }
        persistNow();
      },
      closeDedication: () => update({ showDedication: false }),
    };
    return { actions, update, onEnded, onError, onPlaying, applyNativeSnapshot, persistNow };
  });

  useEffect(() => {
    if (useNative) {
      const unsub = nativeAndroid.onState(applyNativeSnapshot);
      void nativeAndroid.getState().then(applyNativeSnapshot).catch(() => {});
      return () => {
        unsub();
        window.clearTimeout(sleepTimerId.current);
        window.clearTimeout(previewTimerRef.current);
      };
    }
    const audio = new Audio();
    audio.preload = "auto";
    audioRef.current = audio;
    const onTime = () => {
      lastTimeRef.current = audio.currentTime;
      setPlayerTime(audio.currentTime, audio.duration);
      const now = Date.now();
      if (now - lastSaveMsRef.current > 5000) {
        lastSaveMsRef.current = now;
        persistNow(audio.currentTime);
      }
    };
    const onPause = () => {
      update({ isPlaying: false });
      persistNow(audio.currentTime);
    };
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("durationchange", onTime);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);
    return () => {
      window.clearTimeout(skipTimer.current);
      window.clearTimeout(sleepTimerId.current);
      window.clearTimeout(previewTimerRef.current);
      previewAudioRef.current?.pause();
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
  }, [useNative, update, onEnded, onError, onPlaying, applyNativeSnapshot, persistNow]);

  useEffect(() => {
    volumeRef.current = volume;
    if (audioRef.current) audioRef.current.volume = volume;
    if (previewAudioRef.current) previewAudioRef.current.volume = Math.min(1, Math.max(0.2, volume));
    localStorage.setItem("player-volume", String(volume));
  }, [volume]);

  // Otra carpeta tiene otros ids: hay que vaciar el reproductor; al abrir la misma carpeta se restaura la sesion.
  const folder = library?.folder ?? null;
  useEffect(() => {
    mapRef.current = trackMap;
    const s = stateRef.current;

    if (folder && trackMap.size > 0 && restoredFolderRef.current !== folder) {
      restoredFolderRef.current = folder;
      folderRef.current = folder;
      if (s.currentId === null) {
        const saved = readSession();
        if (saved && saved.folder === folder) {
          const validQueue = saved.queue.filter((id) => trackMap.has(id));
          const validOriginal = saved.original?.filter((id) => trackMap.has(id)) ?? null;
          const idx = saved.currentId !== null ? validQueue.indexOf(saved.currentId) : -1;
          if (idx >= 0 && saved.currentId !== null) {
            const track = trackMap.get(saved.currentId)!;
            lastTimeRef.current = saved.positionSecs;
            update({
              queue: validQueue,
              original: validOriginal && validOriginal.length > 0 ? validOriginal : null,
              index: idx,
              currentId: saved.currentId,
              repeat: saved.repeat,
              isPlaying: false,
              showDedication: false,
            });
            setPlayerTime(saved.positionSecs, track.durationSecs);
            if (!useNative && audioRef.current) {
              audioRef.current.src = api.fileUrl(track.path);
              const restorePos = saved.positionSecs;
              const onMeta = () => {
                audioRef.current?.removeEventListener("loadedmetadata", onMeta);
                if (audioRef.current && Number.isFinite(audioRef.current.duration) && restorePos > 0) {
                  audioRef.current.currentTime = Math.min(restorePos, audioRef.current.duration);
                  setPlayerTime(audioRef.current.currentTime, audioRef.current.duration);
                }
              };
              audioRef.current.addEventListener("loadedmetadata", onMeta);
            }
            return;
          }
        }
      }
    }

    const gone = s.currentId !== null && !trackMap.has(s.currentId);
    if (folderRef.current !== folder || gone) {
      folderRef.current = folder;
      const audio = audioRef.current;
      audio?.pause();
      audio?.removeAttribute("src");
      if (useNative) void nativeAndroid.pause().catch(() => {});
      setPlayerTime(0, 0);
      update({ ...EMPTY, repeat: s.repeat, original: s.original && [], sleepTimer: s.sleepTimer });
    } else if (s.queue.some((id) => !trackMap.has(id))) {
      const has = (id: number) => trackMap.has(id);
      update({
        queue: s.queue.filter(has),
        original: s.original && s.original.filter(has),
        index: s.queue.slice(0, s.index + 1).filter(has).length - 1,
      });
    }
  }, [trackMap, folder, update, useNative]);

  const currentTrack = state.currentId === null ? null : (trackMap.get(state.currentId) ?? null);

  // Extraer color ambiental dominante de la portada actual
  useEffect(() => {
    if (!dynamicColorEnabled || !currentTrack?.coverPath) {
      setAmbientColor(null);
      return;
    }
    let active = true;
    void extractCoverColor(api.fileUrl(currentTrack.coverPath)).then((c) => {
      if (active) setAmbientColor(c);
    });
    return () => {
      active = false;
    };
  }, [dynamicColorEnabled, currentTrack?.coverPath]);

  useEffect(() => {
    if (useNative || !("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    session.metadata = currentTrack
      ? new MediaMetadata({
          title: currentTrack.title,
          artist: currentTrack.artist,
          album: currentTrack.album,
          artwork: currentTrack.coverPath
            ? [{ src: api.fileUrl(currentTrack.coverPath), type: coverMime(currentTrack.coverPath) }]
            : [],
        })
      : null;
    session.setActionHandler("play", actions.togglePlay);
    session.setActionHandler("pause", actions.togglePlay);
    session.setActionHandler("previoustrack", actions.prev);
    session.setActionHandler("nexttrack", actions.next);
  }, [currentTrack, actions, useNative]);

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
        actions.seek(lastTimeRef.current + (e.key === "ArrowLeft" ? -5 : 5));
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [actions]);

  const value = useMemo<PlayerCtx>(
    () => ({
      ...actions,
      currentTrack,
      previewTrack,
      ambientColor,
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
      sleepTimer: state.sleepTimer,
    }),
    [actions, currentTrack, previewTrack, ambientColor, state, trackMap, volume, showQueue, showVinyl]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePlayer(): PlayerCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("usePlayer debe usarse dentro de PlayerProvider");
  return ctx;
}
