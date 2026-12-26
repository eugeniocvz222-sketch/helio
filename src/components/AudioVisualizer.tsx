import { useEffect, useRef } from "react";
import { usePlayerTime } from "../context/PlayerTimeContext";

const BARS = 48;
/** Radio donde nacen las barras, relativo al lienzo; el centro queda libre para el disco. */
const INNER = 0.8;

interface Props {
  isPlaying: boolean;
  analyser?: AnalyserNode | null;
  waveform?: number[] | null;
  size?: number;
  className?: string;
}

/** Energia (0-1) de la forma de onda en un punto de la cancion, interpolada entre picos. */
function energyAt(waveform: number[] | null | undefined, ratio: number): number {
  if (!waveform || waveform.length === 0) return 0.5;
  const pos = Math.min(1, Math.max(0, ratio)) * (waveform.length - 1);
  const i = Math.floor(pos);
  const a = waveform[i];
  const b = waveform[Math.min(i + 1, waveform.length - 1)];
  return a + (b - a) * (pos - i);
}

/** Corona de barras alrededor del vinilo. Decorativa. */
export default function AudioVisualizer({ isPlaying, analyser, waveform, size = 320, className }: Props) {
  const { currentTime, duration } = usePlayerTime();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const timeRef = useRef({ time: 0, duration: 0, at: 0 });
  const levelsRef = useRef<number[]>(Array.from({ length: BARS }, () => 0.1));

  useEffect(() => {
    timeRef.current = { time: currentTime, duration, at: performance.now() };
  }, [currentTime, duration]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    const accent = getComputedStyle(canvas).getPropertyValue("--accent").trim() || "#d9a93f";
    const levels = levelsRef.current;
    const freq = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;

    const updateLevels = (now: number) => {
      if (analyser && freq) analyser.getByteFrequencyData(freq);
      const { time, duration: dur, at } = timeRef.current;
      const energy = energyAt(waveform, dur > 0 ? (time + (now - at) / 1000) / dur : 0);
      const t = now / 1000;
      for (let i = 0; i < BARS; i++) {
        // Espejo: el circulo cierra sin un salto entre graves y agudos.
        const k = i < BARS / 2 ? i : BARS - 1 - i;
        let target: number;
        if (freq) {
          const bin = Math.floor(Math.pow(k / (BARS / 2), 1.6) * freq.length * 0.6);
          target = freq[bin] / 255;
        } else {
          const motion = 0.5 + 0.3 * Math.sin(t * 2.6 + k * 0.7) + 0.2 * Math.sin(t * 4.3 - k * 1.3);
          target = energy * (0.35 + 0.65 * motion);
        }
        levels[i] += (target - levels[i]) * 0.18;
      }
    };

    const draw = () => {
      const half = size / 2;
      const inner = half * INNER;
      const room = half - inner - 2;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);
      ctx.translate(half, half);
      ctx.strokeStyle = accent;
      ctx.lineCap = "round";
      ctx.lineWidth = Math.max(2, size * 0.009);
      for (let i = 0; i < BARS; i++) {
        const level = Math.min(1, Math.max(0.06, levels[i]));
        const angle = (i / BARS) * Math.PI * 2 - Math.PI / 2;
        const outer = inner + room * level;
        ctx.globalAlpha = 0.25 + level * 0.5;
        ctx.beginPath();
        ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
        ctx.lineTo(Math.cos(angle) * outer, Math.sin(angle) * outer);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    };

    draw();
    if (!isPlaying) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const loop = (now: number) => {
      updateLevels(now);
      draw();
      frame = requestAnimationFrame(loop);
    };
    const start = () => {
      cancelAnimationFrame(frame);
      if (!reduced.matches) frame = requestAnimationFrame(loop);
    };
    start();
    reduced.addEventListener("change", start);
    return () => {
      cancelAnimationFrame(frame);
      reduced.removeEventListener("change", start);
    };
  }, [isPlaying, analyser, waveform, size]);

  return (
    <canvas
      ref={canvasRef}
      className={`audio-visualizer${className ? ` ${className}` : ""}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  );
}
