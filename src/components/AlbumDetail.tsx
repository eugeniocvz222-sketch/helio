import { api } from "../api";
import { usePlayer } from "../context/PlayerContext";
import { useSettings } from "../context/SettingsContext";
import type { Track } from "../types";
import { classifyAlbumType, plural } from "../utils";
import DefaultCover from "./DefaultCover";
import TrackList from "./TrackList";
import { IconArrowLeft, IconImage, IconListOrdered, IconShuffle } from "../Icons";

interface AlbumGroup {
  artist: string;
  album: string;
  coverPath: string | null;
  tracks: Track[];
}

interface Props {
  group: AlbumGroup;
  onBack: () => void;
  onArtist: (artist: string) => void;
}

export default function AlbumDetail({ group, onBack, onArtist }: Props) {
  const { playTrack, playAlbumInOrder, playShuffled } = usePlayer();
  const { setBookletTrackId } = useSettings();
  const sorted = [...group.tracks].sort(
    (a, b) => (a.discNumber ?? 0) - (b.discNumber ?? 0) || (a.trackNumber ?? 0) - (b.trackNumber ?? 0)
  );
  const year = sorted.find((t) => t.year)?.year;
  const kind = classifyAlbumType(group.album, sorted.length);
  const firstTrackId = sorted[0]?.id ?? null;

  return (
    <div>
      <button onClick={onBack} style={{ marginBottom: 16, display: "flex", alignItems: "center", gap: 6 }}>
        <IconArrowLeft /> Volver
      </button>
      <div className="detail-header">
        <button
          type="button"
          className="detail-cover detail-cover-btn"
          onClick={() => firstTrackId !== null && setBookletTrackId(firstTrackId)}
          aria-label={`Ver librillo de ${group.album}`}
          title="Ver imágenes / librillo del disco"
        >
          {group.coverPath ? (
            <img src={api.fileUrl(group.coverPath)} alt={group.album} />
          ) : (
            <DefaultCover name={group.album} size={200} />
          )}
        </button>
        <div className="detail-info">
          <h2>{group.album}</h2>
          <p>
            <button
              onClick={() => onArtist(group.artist)}
              style={{ color: "var(--accent)", background: "none", border: "none", cursor: "pointer", padding: 0, font: "inherit", fontSize: "inherit" }}
            >
              {group.artist}
            </button>
          </p>
          <p className="meta">
            <span className="album-kind-badge">{kind}</span>
            {year ? ` · ${year}` : ""} · {plural(sorted.length, "canción", "canciones")}
          </p>
          <div className="detail-actions">
            <button
              className="btn-primary"
              disabled={sorted.length === 0}
              onClick={() => {
                if (sorted.length > 0) playTrack(sorted[0], sorted);
              }}
            >
              Reproducir todo
            </button>
            <button
              className="btn-secondary"
              disabled={sorted.length === 0}
              onClick={() => playAlbumInOrder(sorted)}
              title="Reproducir el disco completo en orden sin perder tu modo aleatorio global"
            >
              <IconListOrdered /> En orden
            </button>
            <button
              className="btn-secondary"
              disabled={sorted.length === 0}
              onClick={() => playShuffled(sorted)}
            >
              <IconShuffle /> Aleatorio
            </button>
            {firstTrackId !== null && (
              <button
                className="btn-secondary"
                onClick={() => setBookletTrackId(firstTrackId)}
                title="Ver imágenes del disco"
              >
                <IconImage /> Librillo
              </button>
            )}
          </div>
        </div>
      </div>
      <TrackList tracks={sorted} queue={sorted} showDedicationEditor />
    </div>
  );
}
