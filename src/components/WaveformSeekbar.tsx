import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { usePlayer } from "../context/PlayerContext";
import { usePlayerTime } from "../context/PlayerTimeContext";
import { formatTime } from "../utils";

const BINS = 64;
const FLAT: number[] = Array.from({ length: BINS }, () => 0.35);

interface Props {
  trackId: number;
  fallbackDuration?: number;
  className?: string;
  onWaveformLoaded?: (peaks: number[]) => void;
}

/** Barra de avance con la forma de onda de la cancion. */
export default function WaveformSeekbar({ trackId, fallbackDuration = 0, className, onWaveformLoaded }: Props) {
  const { seek } = usePlayer();
  const { currentTime, duration } = usePlayerTime();
  const [peaks, setPeaks] = useState<number[]>(FLAT);
  // Mientras se arrastra solo se mueve la barra; el salto se hace al soltar.
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const onLoadedRef = useRef(onWaveformLoaded);

  useEffect(() => {
    onLoadedRef.current = onWaveformLoaded;
  }, [onWaveformLoaded]);

  useEffect(() => {
    let active = true;
    setPeaks(FLAT);
    setDragRatio(null);
    api
      .getWaveform(trackId, BINS)
      .then((loaded) => {
        if (!active || loaded.length === 0) return;
        setPeaks(loaded);
        onLoadedRef.current?.(loaded);
      })
      .catch(() => {
        // Sin forma de onda se queda la barra uniforme.
      });
    return () => {
      active = false;
    };
  }, [trackId]);

  const dur = duration > 0 ? duration : fallbackDuration;
  const ratio = dragRatio ?? (dur > 0 ? Math.min(1, currentTime / dur) : 0);
  const shownTime = dragRatio !== null ? dragRatio * dur : currentTime;

  const ratioAt = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return rect.width > 0 ? Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) : 0;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || dur <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragRatio(ratioAt(e));
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) setDragRatio(ratioAt(e));
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    seek(ratioAt(e) * dur);
    setDragRatio(null);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (dur <= 0 || e.ctrlKey || e.altKey || e.metaKey) return;
    let target: number;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") target = currentTime - 5;
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") target = currentTime + 5;
    else if (e.key === "Home") target = 0;
    else if (e.key === "End") target = dur;
    else return;
    e.preventDefault();
    // Evita que el atajo global de flechas salte por segunda vez.
    e.stopPropagation();
    seek(Math.min(dur, Math.max(0, target)));
  };

  return (
    <div className={`waveform${className ? ` ${className}` : ""}`}>
      <div
        className="waveform-seekbar"
        role="slider"
        tabIndex={0}
        aria-label="Avance de la canción"
        aria-valuemin={0}
        aria-valuemax={Math.round(dur)}
        aria-valuenow={Math.round(currentTime)}
        aria-valuetext={`${formatTime(currentTime)} de ${formatTime(dur)}`}
        style={{ touchAction: "none" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDragRatio(null)}
        // El modo vinilo cambia de cancion al deslizar: arrastrar aqui no debe contar.
        onTouchStart={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        {peaks.map((peak, i) => {
          const played = i / peaks.length < ratio;
          return (
            <span
              key={i}
              className={`waveform-bar${played ? " played" : ""}`}
              style={{
                height: `${Math.round(Math.min(1, Math.max(0.08, peak)) * 100)}%`,
                background: played ? "var(--accent)" : "var(--bg-hover)",
              }}
            />
          );
        })}
      </div>
      <div className="waveform-times">
        <span>{formatTime(shownTime)}</span>
        <span>{formatTime(dur)}</span>
      </div>
    </div>
  );
}
