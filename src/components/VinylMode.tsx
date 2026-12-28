import { useMemo, useRef, useState } from "react";
import { api } from "../api";
import { useLibrary } from "../context/LibraryContext";
import { usePlayer, type RepeatMode } from "../context/PlayerContext";
import { useSettings } from "../context/SettingsContext";
import { findAlternateVersions, formatAudioSpecs, formatTime, isLosslessTrack } from "../utils";
import AudioVisualizer from "./AudioVisualizer";
import DefaultCover from "./DefaultCover";
import LyricsView from "./LyricsView";
import Snow from "./Snow";
import { Petals } from "./Sunflower";
import WaveformSeekbar from "./WaveformSeekbar";
import {
  IconBookmark,
  IconCar,
  IconChevronDown,
  IconEdit,
  IconFileText,
  IconHeart,
  IconImage,
  IconInfo,
  IconMoon,
  IconPause,
  IconPlay,
  IconQueue,
  IconRepeat,
  IconRepeatOne,
  IconShuffle,
  IconSkipBack,
  IconSkipForward,
  IconSliders,
  IconTag,
  IconTrash,
  IconX,
} from "../Icons";

const NEXT_REPEAT: Record<RepeatMode, RepeatMode> = { off: "all", all: "one", one: "off" };
const REPEAT_LABEL: Record<RepeatMode, string> = { off: "no", all: "todas", one: "una" };

export default function VinylMode() {
  const p = usePlayer();
  const { library, setFavorite } = useLibrary();
  const {
    isMobile,
    visualizerEnabled,
    setShowSleepTimer,
    setShowDriveMode,
    setShowEq,
    setEditMetadataTrackId,
    setInfoTrackId,
    setBookletTrackId,
    setMoodTrackId,
  } = useSettings();
  const [showLyrics, setShowLyrics] = useState(false);
  const [waveform, setWaveform] = useState<number[] | null>(null);
  const [bmLabel, setBmLabel] = useState("");
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);
  const lastTapRef = useRef<number>(0);

  const track = p.currentTrack;
  const altVersions = useMemo(
    () => (track ? findAlternateVersions(track, library?.tracks ?? []) : []),
    [track, library?.tracks]
  );

  if (!p.showVinyl || !track) return null;

  const specs = formatAudioSpecs(track);
  const lossless = isLosslessTrack(track);

  const bgStyle = p.ambientColor
    ? ({
        background: `radial-gradient(circle at 50% 38%, rgba(${p.ambientColor.r}, ${p.ambientColor.g}, ${p.ambientColor.b}, 0.72), var(--bg-deep) 74%)`,
      } as React.CSSProperties)
    : undefined;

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
    if (dy > 85 && dy > Math.abs(dx) * 1.4) {
      p.setShowVinyl(false);
      return;
    }
    if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) p.next();
      else p.prev();
    }
  };

  const handleCoverTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 280) {
      lastTapRef.current = 0;
      void setFavorite(track.id, !track.favorite);
      return;
    }
    lastTapRef.current = now;
    p.togglePlay();
  };

  return (
    <div
      className="vinyl-view"
      style={bgStyle}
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
            className="vinyl-tool-btn"
            onClick={() => setBookletTrackId(track.id)}
            aria-label="Librillo del disco"
            title="Librillo del disco"
          >
            <IconImage />
          </button>
          <button
            className="vinyl-tool-btn"
            onClick={() => setMoodTrackId(track.id)}
            aria-label="Etiquetas de ánimo"
            title="Etiquetas de ánimo"
          >
            <IconTag />
          </button>
          <button
            className="vinyl-tool-btn"
            onClick={() => setShowEq(true)}
            aria-label="Ecualizador"
            title="Ecualizador"
          >
            <IconSliders />
          </button>
          <button
            className="vinyl-tool-btn"
            onClick={() => setEditMetadataTrackId(track.id)}
            aria-label="Editar metadatos"
            title="Editar metadatos"
          >
            <IconEdit />
          </button>
          <button
            className="vinyl-tool-btn"
            onClick={() => setInfoTrackId(track.id)}
            aria-label="Ficha técnica y versiones"
            title="Ficha técnica"
          >
            <IconInfo />
          </button>
          <button
            className="vinyl-tool-btn"
            onClick={() => setShowDriveMode(true)}
            aria-label="Modo conducción"
            title="Modo conducción"
          >
            <IconCar />
          </button>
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
          onClick={handleCoverTap}
          aria-label={p.isPlaying ? "Pausar canción" : "Reproducir canción"}
        >
          {visualizerEnabled && (
            <AudioVisualizer isPlaying={p.isPlaying} waveform={waveform} />
          )}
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
        {(specs || lossless) && (
          <div className="vinyl-meta-row">
            {lossless && <span className="lossless-badge">Lossless</span>}
            {specs && <span>{specs}</span>}
          </div>
        )}
      </div>

      {altVersions.length > 0 && !showLyrics && (
        <div className="vinyl-alt-versions">
          {altVersions.slice(0, 3).map((alt) => (
            <button
              key={alt.id}
              className="alt-version-chip"
              onClick={() => p.playTrack(alt)}
            >
              Otra versión: {alt.album}
            </button>
          ))}
        </div>
      )}

      {track.dedication && !showLyrics && (
        <div className="vinyl-dedication">{track.dedication}</div>
      )}

      <div className="vinyl-controls-wrap">
        <WaveformSeekbar
          trackId={track.id}
          fallbackDuration={track.durationSecs}
          onWaveformLoaded={setWaveform}
        />
        <div className="vinyl-ab-bar">
          <button className={`mini-chip-btn${p.abLoop.a !== null ? " active" : ""}`} onClick={p.setLoopA}>
            A{p.abLoop.a !== null ? ` ${formatTime(p.abLoop.a)}` : ""}
          </button>
          <button className={`mini-chip-btn${p.abLoop.b !== null ? " active" : ""}`} onClick={p.setLoopB}>
            B{p.abLoop.b !== null ? ` ${formatTime(p.abLoop.b)}` : ""}
          </button>
          {(p.abLoop.a !== null || p.abLoop.b !== null) && (
            <button className="mini-chip-btn" onClick={p.clearLoop}>Quitar loop</button>
          )}
          <input
            className="bm-inline-input"
            value={bmLabel}
            onChange={(e) => setBmLabel(e.target.value)}
            placeholder="Marcador…"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                void p.addBookmark(bmLabel.trim() || "Marcador");
                setBmLabel("");
              }
            }}
          />
          <button
            className="mini-chip-btn active"
            onClick={() => {
              void p.addBookmark(bmLabel.trim() || "Marcador");
              setBmLabel("");
            }}
            aria-label="Fijar marcador"
          >
            <IconBookmark width={12} height={12} /> Fijar
          </button>
        </div>
        {p.bookmarks.length > 0 && (
          <div className="vinyl-bm-list">
            {p.bookmarks.map((bm) => (
              <span key={bm.id} className="bm-chip">
                <button onClick={() => p.seek(bm.timeSecs)}>
                  <strong>{formatTime(bm.timeSecs)}</strong> {bm.label}
                </button>
                <button className="bm-del" onClick={() => void p.deleteBookmark(bm.id)} aria-label="Eliminar marcador">
                  <IconTrash width={11} height={11} />
                </button>
              </span>
            ))}
          </div>
        )}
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
