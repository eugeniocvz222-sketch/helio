import { useRef, useState } from "react";
import { api } from "../api";
import { useLibrary } from "../context/LibraryContext";
import { usePlayer, type RepeatMode } from "../context/PlayerContext";
import { usePlayerTime } from "../context/PlayerTimeContext";
import { useSettings } from "../context/SettingsContext";
import { formatTime } from "../utils";
import DefaultCover from "./DefaultCover";
import LyricsView from "./LyricsView";
import Snow from "./Snow";
import { Petals } from "./Sunflower";
import {
  IconChevronDown,
  IconFileText,
  IconHeart,
  IconMoon,
  IconPause,
  IconPlay,
  IconQueue,
  IconRepeat,
  IconRepeatOne,
  IconShuffle,
  IconSkipBack,
  IconSkipForward,
  IconX,
} from "../Icons";

const NEXT_REPEAT: Record<RepeatMode, RepeatMode> = { off: "all", all: "one", one: "off" };
const REPEAT_LABEL: Record<RepeatMode, string> = { off: "no", all: "todas", one: "una" };

function VinylProgress() {
  const { seek } = usePlayer();
  const { currentTime, duration } = usePlayerTime();
  const percent = duration > 0 ? (currentTime / duration) * 100 : 0;
  return (
    <div className="vinyl-progress">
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
      <div className="vinyl-times">
        <span>{formatTime(currentTime)}</span>
        <span>{formatTime(duration)}</span>
      </div>
    </div>
  );
}

export default function VinylMode() {
  const p = usePlayer();
  const { setFavorite } = useLibrary();
  const { isMobile, setShowSleepTimer } = useSettings();
  const [showLyrics, setShowLyrics] = useState(false);
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);

  const track = p.currentTrack;
  if (!p.showVinyl || !track) return null;

  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (!t) return;
    touchStartX.current = t.clientX;
    touchStartY.current = t.clientY;
  };

  const onTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null || touchStartY.current === null) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - touchStartX.current;
    const dy = t.clientY - touchStartY.current;
    touchStartX.current = null;
    touchStartY.current = null;
    if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) p.next();
      else p.prev();
    }
  };

  return (
    <div
      className="vinyl-view"
      onTouchStart={!showLyrics ? onTouchStart : undefined}
      onTouchEnd={!showLyrics ? onTouchEnd : undefined}
    >
      <Snow />
      <div className="vinyl-topbar">
        <button
          className="vinyl-close"
          onClick={() => p.setShowVinyl(false)}
          aria-label="Salir del modo vinilo"
        >
          {isMobile ? <IconChevronDown /> : <IconX />}
        </button>
        <div className="vinyl-topbar-actions">
          <button
            className={`vinyl-tool-btn${showLyrics ? " active" : ""}`}
            onClick={() => setShowLyrics(!showLyrics)}
            aria-label={showLyrics ? "Mostrar vinilo" : "Mostrar letra"}
            aria-pressed={showLyrics}
            title="Letra"
          >
            <IconFileText />
          </button>
          <button
            className={`vinyl-tool-btn${p.sleepTimer.mode !== "off" ? " active" : ""}`}
            onClick={() => setShowSleepTimer(true)}
            aria-label="Temporizador de apagado"
            title="Temporizador"
          >
            <IconMoon />
          </button>
          <button
            className={`vinyl-tool-btn${p.showQueue ? " active" : ""}`}
            onClick={() => p.setShowQueue(!p.showQueue)}
            aria-label="Ver cola"
            title="Cola"
          >
            <IconQueue />
          </button>
        </div>
      </div>

      {showLyrics ? (
        <div className="vinyl-lyrics-box">
          <LyricsView trackId={track.id} />
        </div>
      ) : (
        <button
          type="button"
          className={`vinyl-disc-wrap${p.isPlaying ? " playing" : ""}`}
          onClick={p.togglePlay}
          aria-label={p.isPlaying ? "Pausar canción" : "Reproducir canción"}
        >
          <div className="vinyl-spin">
            <svg className="vinyl-petals" viewBox="-72 -72 144 144" aria-hidden="true">
              <Petals count={18} inner={42} outer={71} width={6.5} />
            </svg>
            <div className="vinyl-disc">
              <div className="vinyl-label">
                {track.coverPath ? <img src={api.fileUrl(track.coverPath)} alt="" /> : <DefaultCover name={track.album} />}
              </div>
            </div>
          </div>
          <div className="vinyl-arm" />
        </button>
      )}

      <div className="vinyl-info">
        <h3>{track.title}</h3>
        <p>{track.artist} — {track.album}</p>
      </div>

      {track.dedication && !showLyrics && (
        <div className="vinyl-dedication">{track.dedication}</div>
      )}

      <div className="vinyl-controls-wrap">
        <VinylProgress />
        <div className="vinyl-buttons">
          <button
            className={p.shuffle ? "active-toggle" : ""}
            onClick={() => p.setShuffle(!p.shuffle)}
            aria-label="Aleatorio"
            aria-pressed={p.shuffle}
          >
            <IconShuffle />
          </button>
          <button onClick={p.prev} aria-label="Anterior">
            <IconSkipBack />
          </button>
          <button
            className="vinyl-play-btn"
            onClick={p.togglePlay}
            aria-label={p.isPlaying ? "Pausar" : "Reproducir"}
          >
            {p.isPlaying ? <IconPause /> : <IconPlay />}
          </button>
          <button onClick={p.next} aria-label="Siguiente">
            <IconSkipForward />
          </button>
          <button
            className={p.repeat !== "off" ? "active-toggle" : ""}
            onClick={() => p.setRepeat(NEXT_REPEAT[p.repeat])}
            aria-label={`Repetir: ${REPEAT_LABEL[p.repeat]}`}
          >
            {p.repeat === "one" ? <IconRepeatOne /> : <IconRepeat />}
          </button>
          <button
            className={track.favorite ? "active-toggle" : ""}
            onClick={() => void setFavorite(track.id, !track.favorite)}
            aria-label={track.favorite ? "Quitar de favoritas" : "Agregar a favoritas"}
          >
            <IconHeart filled={track.favorite} />
          </button>
        </div>
      </div>
    </div>
  );
}
