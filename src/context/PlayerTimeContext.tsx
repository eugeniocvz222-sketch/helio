import { useSyncExternalStore } from "react";

// El tiempo vive fuera de React: solo se vuelve a pintar quien lo usa, no las listas.
interface PlayerTime {
  currentTime: number;
  duration: number;
}

let snapshot: PlayerTime = { currentTime: 0, duration: 0 };
const listeners = new Set<() => void>();

export function setPlayerTime(currentTime: number, duration: number) {
  snapshot = { currentTime, duration: Number.isFinite(duration) ? duration : 0 };
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function usePlayerTime(): PlayerTime {
  return useSyncExternalStore(subscribe, () => snapshot);
}
