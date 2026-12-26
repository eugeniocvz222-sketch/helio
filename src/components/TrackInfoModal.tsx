import { useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { useLibrary } from "../context/LibraryContext";
import { usePlayer } from "../context/PlayerContext";
import { useSettings } from "../context/SettingsContext";
import type { Track } from "../types";
import { findAlternateVersions, formatTime, isLosslessTrack } from "../utils";
import { IconImage, IconInfo, IconPlay, IconTag, IconX } from "../Icons";
import DefaultCover from "./DefaultCover";

const UNKNOWN = "Desconocido";

export default function TrackInfoModal() {
  const { infoTrackId } = useSettings();
  const { getTrack } = useLibrary();
  const track = infoTrackId !== null ? getTrack(infoTrackId) : undefined;
  if (!track) return null;
  return createPortal(<TrackInfo track={track} />, document.body);
}

function channelsLabel(channels: number | null): string {
  if (!channels) return UNKNOWN;
  if (channels === 1) return "Mono";
  if (channels === 2) return "Estéreo";
  return `${channels} canales`;
}

function TrackInfo({ track }: { track: Track }) {
  const { setInfoTrackId, moodTrackId, setMoodTrackId, bookletTrackId, setBookletTrackId } = useSettings();
  const { library } = useLibrary();
  const { playTrack } = usePlayer();
  const covered = moodTrackId !== null || bookletTrackId !== null;

  useEffect(() => {
    // Si hay otra ventana encima, Esc le toca a ella.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || covered) return;
      e.stopPropagation();
      setInfoTrackId(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [covered, setInfoTrackId]);

  const versions = useMemo(() => findAlternateVersions(track, library?.tracks ?? []), [track, library]);
  const close = () => setInfoTrackId(null);

  const specs: [string, string][] = [
    ["Formato", track.format?.toUpperCase() ?? UNKNOWN],
    ["Bitrate", track.bitrateKbps ? `${track.bitrateKbps} kbps` : UNKNOWN],
    ["Frecuencia", track.sampleRateHz ? `${(track.sampleRateHz / 1000).toFixed(1)} kHz` : UNKNOWN],
    ["Profundidad de bits", track.bitDepth ? `${track.bitDepth} bits` : UNKNOWN],
    ["Canales", channelsLabel(track.channels)],
    ["Ruta del archivo", track.path],
  ];

  return (
    <div className="modal-backdrop" onClick={close}>
      <div
        className="modal-box track-info-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="track-info-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header-row">
          <h3 id="track-info-title" className="modal-icon-title">
            <IconInfo /> Información de la canción
          </h3>
          <button className="sheet-close" onClick={close} aria-label="Cerrar">
            <IconX />
          </button>
        </div>

        <div className="track-info-head">
          <div className="track-info-cover">
            {track.coverPath ? (
              <img src={api.fileUrl(track.coverPath)} alt="" />
            ) : (
              <DefaultCover name={track.album} size={96} />
            )}
          </div>
          <div className="track-info-meta">
            <strong>{track.title}</strong>
            <span>{track.artist}</span>
            <span>
              {track.album}
              {track.year ? ` · ${track.year}` : ""}
            </span>
            <span>{formatTime(track.durationSecs)}</span>
            {isLosslessTrack(track) && <span className="lossless-badge">Lossless</span>}
          </div>
        </div>

        <table className="track-info-specs">
          <tbody>
            {specs.map(([label, value]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td>{value}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <section className="track-info-section">
          <h4>Etiquetas de ánimo</h4>
          <div className="mood-chips">
            {track.moods.map((mood) => (
              <span key={mood} className="chip">
                {mood}
              </span>
            ))}
            <button className="btn-secondary" onClick={() => setMoodTrackId(track.id)}>
              <IconTag /> {track.moods.length > 0 ? "Editar etiquetas" : "Agregar etiquetas"}
            </button>
          </div>
        </section>

        {versions.length > 0 && (
          <section className="track-info-section">
            <h4>Otras versiones</h4>
            <div className="track-info-versions">
              {versions.map((v) => (
                <button
                  key={v.id}
                  className="track-info-version"
                  onClick={() => {
                    playTrack(v);
                    close();
                  }}
                >
                  <IconPlay />
                  <span className="track-info-version-text">
                    <strong>{v.title}</strong>
                    <span>{v.album}</span>
                  </span>
                  <span>{formatTime(v.durationSecs)}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        <button className="btn-secondary track-info-booklet" onClick={() => setBookletTrackId(track.id)}>
          <IconImage /> Librillo del disco
        </button>
      </div>
    </div>
  );
}
