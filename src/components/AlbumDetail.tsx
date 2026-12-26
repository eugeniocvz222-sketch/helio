import { api } from "../api";
import { usePlayer } from "../context/PlayerContext";
import type { Track } from "../types";
import { plural } from "../utils";
import DefaultCover from "./DefaultCover";
import TrackList from "./TrackList";
import { IconArrowLeft, IconShuffle } from "../Icons";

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
  const { playTrack, playShuffled } = usePlayer();
  const sorted = [...group.tracks].sort(
    (a, b) => (a.discNumber ?? 0) - (b.discNumber ?? 0) || (a.trackNumber ?? 0) - (b.trackNumber ?? 0)
  );
  const year = sorted.find((t) => t.year)?.year;

  return (
    <div>
      <button onClick={onBack} style={{ marginBottom: 16, display: "flex", alignItems: "center", gap: 6 }}>
        <IconArrowLeft /> Volver
      </button>
      <div className="detail-header">
        <div className="detail-cover">
          {group.coverPath ? (
            <img src={api.fileUrl(group.coverPath)} alt={group.album} />
          ) : (
            <DefaultCover name={group.album} size={200} />
          )}
        </div>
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
          {year && <p className="meta">{year}</p>}
          <p className="meta">{plural(sorted.length, "canción", "canciones")}</p>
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
              onClick={() => playShuffled(sorted)}
            >
              <IconShuffle /> Aleatorio
            </button>
          </div>
        </div>
      </div>
      <TrackList tracks={sorted} queue={sorted} showDedicationEditor />
    </div>
  );
}
