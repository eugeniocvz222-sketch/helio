import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { usePlayer } from "../context/PlayerContext";
import { usePlayerTime } from "../context/PlayerTimeContext";
import { useSettings } from "../context/SettingsContext";
import type { Track } from "../types";
import { formatTime, parseLrc } from "../utils";
import { IconImage, IconPause, IconPlay, IconSkipBack, IconSkipForward, IconX } from "../Icons";

const HIDE_AFTER_MS = 3000;

export default function KaraokeMode() {
  const { showKaraoke } = useSettings();
  const { currentTrack } = usePlayer();
  if (!showKaraoke || !currentTrack) return null;
  return createPortal(<KaraokeStage track={currentTrack} />, document.body);
}

function KaraokeStage({ track }: { track: Track }) {
  const { setShowKaraoke, lyricsCardTrackId, setLyricsCardTrackId } = useSettings();
  const { isPlaying, togglePlay, next, prev } = usePlayer();
  const [controlsVisible, setControlsVisible] = useState(true);
  const hideTimer = useRef<number | undefined>(undefined);
  const cardOpen = lyricsCardTrackId !== null;

  const wakeControls = useCallback(() => {
    setControlsVisible(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setControlsVisible(false), HIDE_AFTER_MS);
  }, []);

  useEffect(() => {
    wakeControls();
    return () => window.clearTimeout(hideTimer.current);
  }, [wakeControls]);

  useEffect(() => {
    // En captura: Esc cierra solo esta capa, no tambien el modo vinilo de abajo.
    const onKey = (e: KeyboardEvent) => {
      if (cardOpen) return;
      wakeControls();
      if (e.key === "Escape") {
        e.stopPropagation();
        setShowKaraoke(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [cardOpen, setShowKaraoke, wakeControls]);

  return (
    <div
      className={`karaoke-view${controlsVisible ? "" : " controls-hidden"}`}
      role="dialog"
      aria-modal="true"
      aria-label="Modo karaoke"
      onPointerMove={wakeControls}
      onPointerDown={wakeControls}
    >
      <div className="karaoke-topbar">
        <button className="karaoke-close" onClick={() => setShowKaraoke(false)} aria-label="Salir del karaoke">
          <IconX />
        </button>
        <div className="karaoke-track">
          <strong>{track.title}</strong>
          <span>{track.artist}</span>
        </div>
        <button className="karaoke-card-btn" onClick={() => setLyricsCardTrackId(track.id)}>
          <IconImage /> Tarjeta
        </button>
      </div>

      <KaraokeLyrics key={track.id} trackId={track.id} />

      <div className="karaoke-bottombar">
        <KaraokeProgress />
        <div className="karaoke-buttons">
          <button onClick={prev} aria-label="Anterior">
            <IconSkipBack />
          </button>
          <button className="karaoke-play-btn" onClick={togglePlay} aria-label={isPlaying ? "Pausar" : "Reproducir"}>
            {isPlaying ? <IconPause /> : <IconPlay />}
          </button>
          <button onClick={next} aria-label="Siguiente">
            <IconSkipForward />
          </button>
        </div>
      </div>
    </div>
  );
}

function KaraokeProgress() {
  const { seek } = usePlayer();
  const { currentTime, duration } = usePlayerTime();
  const percent = duration > 0 ? (currentTime / duration) * 100 : 0;
  return (
    <div className="karaoke-progress">
      <span>{formatTime(currentTime)}</span>
      <input
        type="range"
        className="slider"
        min={0}
        max={duration || 1}
        step="any"
        value={Math.min(currentTime, duration || 1)}
        onChange={(e) => seek(Number(e.target.value))}
        style={{ "--fill": `${percent}%` } as React.CSSProperties}
        aria-label="Avance de la canción"
        aria-valuetext={`${formatTime(currentTime)} de ${formatTime(duration)}`}
      />
      <span>{formatTime(duration)}</span>
    </div>
  );
}

function KaraokeLyrics({ trackId }: { trackId: number }) {
  const { seek } = usePlayer();
  const { currentTime } = usePlayerTime();
  /** undefined mientras carga. */
  const [raw, setRaw] = useState<string | null | undefined>(undefined);
  const activeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    api
      .getLyrics(trackId)
      .then((text) => active && setRaw(text))
      .catch(() => active && setRaw(null));
    return () => {
      active = false;
    };
  }, [trackId]);

  const parsed = useMemo(() => (raw ? parseLrc(raw) : null), [raw]);

  let activeIndex = -1;
  if (parsed?.synced) {
    for (let i = 0; i < parsed.lines.length; i++) {
      const time = parsed.lines[i].time;
      if (time === null || time > currentTime + 0.15) break;
      activeIndex = i;
    }
  }

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    activeRef.current?.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
  }, [activeIndex]);

  if (raw === undefined) return <div className="karaoke-empty">Buscando letra…</div>;

  if (!parsed || parsed.lines.length === 0) {
    return (
      <div className="karaoke-empty">
        <p>No se encontró letra para esta canción.</p>
        <p className="lyrics-hint">Coloca un archivo .lrc o .txt con el mismo nombre junto al audio.</p>
      </div>
    );
  }

  return (
    <div className={`karaoke-lyrics${parsed.synced ? " synced" : ""}`}>
      {parsed.lines.map((line, i) => {
        const time = line.time;
        if (time === null) {
          return (
            <p key={i} className={`karaoke-line plain${line.text ? "" : " gap"}`}>
              {line.text}
            </p>
          );
        }
        const isActive = i === activeIndex;
        return (
          <button
            key={i}
            ref={isActive ? activeRef : null}
            className={`karaoke-line${isActive ? " active" : i < activeIndex ? " past" : ""}`}
            aria-current={isActive ? "true" : undefined}
            onClick={() => seek(time)}
          >
            {line.text || "♪"}
          </button>
        );
      })}
    </div>
  );
}
