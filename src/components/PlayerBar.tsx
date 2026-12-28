import { api } from "../api";
import { usePlayer, type RepeatMode } from "../context/PlayerContext";
import { usePlayerTime } from "../context/PlayerTimeContext";
import { useLibrary } from "../context/LibraryContext";
import { useSettings } from "../context/SettingsContext";
import { formatTime } from "../utils";
import DefaultCover from "./DefaultCover";
import {
  IconPlay,
  IconPause,
  IconSkipBack,
  IconSkipForward,
  IconShuffle,
  IconRepeat,
  IconRepeatOne,
  IconVolume,
  IconVolumeMute,
  IconHeart,
  IconQueue,
  IconVinyl,
  IconMoon,
  IconSettings,
  IconCar,
  IconSliders,
} from "../Icons";

const NEXT_REPEAT: Record<RepeatMode, RepeatMode> = { off: "all", all: "one", one: "off" };
const REPEAT_LABEL: Record<RepeatMode, string> = { off: "no", all: "todas", one: "una" };

/** Aparte para que el avance del audio solo vuelva a pintar esta fila. */
function Progress({ disabled }: { disabled: boolean }) {
  const { seek } = usePlayer();
  const { currentTime, duration } = usePlayerTime();
  const percent = duration > 0 ? (currentTime / duration) * 100 : 0;
  return (
    <div className="progress-row">
      <span className="progress-time">{formatTime(currentTime)}</span>
      <input
        type="range"
        className="slider"
        min={0}
        max={duration || 1}
        step="any"
        value={Math.min(currentTime, duration || 1)}
        disabled={disabled}
        onChange={(e) => seek(Number(e.target.value))}
        style={{ "--fill": `${percent}%` } as React.CSSProperties}
        aria-label="Avance de la canción"
        aria-valuetext={`${formatTime(currentTime)} de ${formatTime(duration)}`}
      />
      <span className="progress-time">{formatTime(duration)}</span>
    </div>
  );
}

function MiniProgress() {
  const { currentTime, duration } = usePlayerTime();
  const percent = duration > 0 ? (currentTime / duration) * 100 : 0;
  return (
    <div className="mini-progress-track" aria-hidden="true">
      <div className="mini-progress-fill" style={{ width: `${percent}%` }} />
    </div>
  );
}

export default function PlayerBar() {
  const p = usePlayer();
  const { setFavorite } = useLibrary();
  const { isMobile, eq, setShowSleepTimer, setShowSettings, setShowDriveMode, setShowEq } = useSettings();
  const track = p.currentTrack;
  const muted = p.volume === 0;

  const ambientStyle = p.ambientColor
    ? ({
        background: `linear-gradient(90deg, rgba(${p.ambientColor.r}, ${p.ambientColor.g}, ${p.ambientColor.b}, 0.35), var(--bg-base) 72%)`,
      } as React.CSSProperties)
    : undefined;

  if (isMobile) {
    return (
      <div className="player-bar mini-player" style={ambientStyle}>
        <MiniProgress />
        {p.previewTrack && (
          <div className="preview-pill" role="status">
            Vista previa: {p.previewTrack.title}
          </div>
        )}
        <button
          className="mini-now"
          disabled={!track}
          onClick={() => track && p.setShowVinyl(true)}
          aria-label={track ? `Abrir reproductor de ${track.title}` : "Elige una canción"}
        >
          {track ? (
            <>
              <div className="player-cover">
                {track.coverPath ? (
                  <img src={api.fileUrl(track.coverPath)} alt="" />
                ) : (
                  <DefaultCover name={track.album} size={44} />
                )}
              </div>
              <div className="player-track-info">
                <div className="t-title">{track.title}</div>
                <div className="t-artist">{track.artist}</div>
              </div>
            </>
          ) : (
            <span className="player-empty">Elige una canción</span>
          )}
        </button>

        <div className="mini-actions">
          <button
            className={track?.favorite ? "active-toggle" : ""}
            onClick={() => track && void setFavorite(track.id, !track.favorite)}
            disabled={!track}
            aria-label={track?.favorite ? "Quitar de favoritas" : "Agregar a favoritas"}
          >
            <IconHeart filled={track?.favorite ?? false} />
          </button>
          <button
            className="play-btn"
            onClick={p.togglePlay}
            disabled={!track}
            aria-label={p.isPlaying ? "Pausar" : "Reproducir"}
          >
            {p.isPlaying ? <IconPause /> : <IconPlay />}
          </button>
        </div>

        {p.playError && (
          <div className="player-error" role="alert">
            {p.playError}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="player-bar" style={ambientStyle}>
      {p.previewTrack && (
        <div className="preview-pill" role="status">
          Vista previa: {p.previewTrack.title} (suelta para volver)
        </div>
      )}
      <div className="player-now">
        {track ? (
          <>
            <div className="player-cover">
              {track.coverPath ? (
                <img src={api.fileUrl(track.coverPath)} alt="" />
              ) : (
                <DefaultCover name={track.album} size={48} />
              )}
            </div>
            <div className="player-track-info">
              <div className="t-title" title={track.title}>{track.title}</div>
              <div className="t-artist">{track.artist}</div>
            </div>
          </>
        ) : (
          <span className="player-empty">Elige una canción</span>
        )}
      </div>

      <div className="player-controls">
        <div className="player-buttons">
          <button
            className={p.shuffle ? "active-toggle" : ""}
            onClick={() => p.setShuffle(!p.shuffle)}
            aria-label="Aleatorio"
            aria-pressed={p.shuffle}
          >
            <IconShuffle />
          </button>
          <button aria-label="Anterior" onClick={p.prev} disabled={!track}>
            <IconSkipBack />
          </button>
          <button
            className="play-btn"
            aria-label={p.isPlaying ? "Pausar" : "Reproducir"}
            onClick={p.togglePlay}
            disabled={!track}
          >
            {p.isPlaying ? <IconPause /> : <IconPlay />}
          </button>
          <button aria-label="Siguiente" onClick={p.next} disabled={!track}>
            <IconSkipForward />
          </button>
          <button
            className={p.repeat !== "off" ? "active-toggle" : ""}
            onClick={() => p.setRepeat(NEXT_REPEAT[p.repeat])}
            aria-label={`Repetir: ${REPEAT_LABEL[p.repeat]}`}
          >
            {p.repeat === "one" ? <IconRepeatOne /> : <IconRepeat />}
          </button>
        </div>
        <Progress disabled={!track} />
      </div>

      <div className="player-extra">
        <button
          className={track?.favorite ? "active-toggle" : ""}
          onClick={() => track && void setFavorite(track.id, !track.favorite)}
          disabled={!track}
          aria-label={track?.favorite ? "Quitar de favoritas" : "Agregar a favoritas"}
        >
          <IconHeart filled={track?.favorite ?? false} />
        </button>
        <button
          aria-label="Modo conducción"
          onClick={() => setShowDriveMode(true)}
          disabled={!track}
          title="Modo conducción / bolsillo"
        >
          <IconCar />
        </button>
        <button
          aria-label="Ecualizador"
          className={eq.enabled || eq.slowedReverb ? "active-toggle" : ""}
          onClick={() => setShowEq(true)}
          title="Ecualizador y Audio DSP"
        >
          <IconSliders />
        </button>
        <button
          aria-label="Temporizador de apagado"
          className={p.sleepTimer.mode !== "off" ? "active-toggle" : ""}
          onClick={() => setShowSleepTimer(true)}
          title="Temporizador de apagado"
        >
          <IconMoon />
        </button>
        <button
          aria-label="Ver cola"
          aria-pressed={p.showQueue}
          className={p.showQueue ? "active-toggle" : ""}
          onClick={() => p.setShowQueue(!p.showQueue)}
        >
          <IconQueue />
        </button>
        <button
          aria-label="Modo vinilo"
          aria-pressed={p.showVinyl}
          className={p.showVinyl ? "active-toggle" : ""}
          disabled={!track}
          onClick={() => p.setShowVinyl(!p.showVinyl)}
        >
          <IconVinyl />
        </button>
        <button
          aria-label="Ajustes"
          onClick={() => setShowSettings(true)}
          title="Ajustes"
        >
          <IconSettings />
        </button>
        <button onClick={() => p.setVolume(muted ? 0.7 : 0)} aria-label={muted ? "Activar volumen" : "Silenciar"}>
          {muted ? <IconVolumeMute /> : <IconVolume />}
        </button>
        <input
          type="range"
          className="slider volume-slider"
          min={0}
          max={1}
          step={0.01}
          value={p.volume}
          onChange={(e) => p.setVolume(Number(e.target.value))}
          style={{ "--fill": `${p.volume * 100}%` } as React.CSSProperties}
          aria-label="Volumen"
        />
      </div>

      {p.playError && (
        <div className="player-error" role="alert">
          {p.playError}
        </div>
      )}
    </div>
  );
}
