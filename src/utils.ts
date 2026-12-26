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

import type { LyricLine } from "./types";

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
