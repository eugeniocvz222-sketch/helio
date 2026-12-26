import { useEffect } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { useLibrary } from "../context/LibraryContext";
import { usePlayer } from "../context/PlayerContext";
import { usePlayerTime } from "../context/PlayerTimeContext";
import { useSettings } from "../context/SettingsContext";
import type { Track } from "../types";
import { IconCar, IconHeart, IconPause, IconPlay, IconSkipBack, IconSkipForward, IconX } from "../Icons";
import DefaultCover from "./DefaultCover";

// Tamaño minimo en el propio boton: al conducir no puede depender de otra regla.
const BIG = { minWidth: 76, minHeight: 76 };
const HUGE = { minWidth: 92, minHeight: 92 };

export default function DriveMode() {
  const { showDriveMode } = useSettings();
  const { currentTrack } = usePlayer();
  if (!showDriveMode || !currentTrack) return null;
  return createPortal(<DriveScreen track={currentTrack} />, document.body);
}

function DriveProgress() {
  const { currentTime, duration } = usePlayerTime();
  const percent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  return (
    <div className="drive-progress" aria-hidden="true">
      <div className="drive-progress-fill" style={{ width: `${percent}%` }} />
    </div>
  );
}

function DriveScreen({ track }: { track: Track }) {
  const { setShowDriveMode } = useSettings();
  const { isPlaying, togglePlay, next, prev } = usePlayer();
  const { setFavorite } = useLibrary();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setShowDriveMode(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [setShowDriveMode]);

  return (
    <div className="drive-view" role="dialog" aria-modal="true" aria-label="Modo auto">
      <div className="drive-topbar">
        <span className="drive-label">
          <IconCar /> Modo auto
        </span>
        <button className="drive-exit" onClick={() => setShowDriveMode(false)}>
          <IconX width={28} height={28} /> Salir
        </button>
      </div>

      <div className="drive-cover">
        {track.coverPath ? <img src={api.fileUrl(track.coverPath)} alt="" /> : <DefaultCover name={track.album} />}
      </div>

      <div className="drive-info">
        <h2>{track.title}</h2>
        <p>{track.artist}</p>
      </div>

      <DriveProgress />

      <div className="drive-controls">
        <button className="drive-btn" style={BIG} onClick={prev} aria-label="Anterior">
          <IconSkipBack width={40} height={40} />
        </button>
        <button
          className="drive-btn drive-play-btn"
          style={HUGE}
          onClick={togglePlay}
          aria-label={isPlaying ? "Pausar" : "Reproducir"}
        >
          {isPlaying ? <IconPause width={48} height={48} /> : <IconPlay width={48} height={48} />}
        </button>
        <button className="drive-btn" style={BIG} onClick={next} aria-label="Siguiente">
          <IconSkipForward width={40} height={40} />
        </button>
      </div>

      <button
        className={`drive-btn drive-fav-btn${track.favorite ? " active" : ""}`}
        style={BIG}
        onClick={() => void setFavorite(track.id, !track.favorite)}
        aria-pressed={track.favorite}
      >
        <IconHeart filled={track.favorite} width={34} height={34} /> Favorita
      </button>
    </div>
  );
}
