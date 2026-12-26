import { usePlayer } from "../context/PlayerContext";
import type { Track } from "../types";
import { plural } from "../utils";
import AlbumGrid from "./AlbumGrid";
import { IconArrowLeft, IconShuffle } from "../Icons";

interface Props {
  artist: string;
  tracks: Track[];
  onBack: () => void;
  onAlbum: (album: string, artist: string) => void;
}

export default function ArtistDetail({ artist, tracks, onBack, onAlbum }: Props) {
  const { playTrack, playShuffled } = usePlayer();
  const sorted = [...tracks].sort(
    (a, b) =>
      (a.year ?? 0) - (b.year ?? 0) ||
      a.album.localeCompare(b.album) ||
      (a.discNumber ?? 0) - (b.discNumber ?? 0) ||
      (a.trackNumber ?? 0) - (b.trackNumber ?? 0)
  );

  // Agrupar por album para mostrar secciones
  const albums = new Map<string, Track[]>();
  for (const t of sorted) {
    if (!albums.has(t.album)) albums.set(t.album, []);
    albums.get(t.album)!.push(t);
  }

  return (
    <div>
      <button onClick={onBack} style={{ marginBottom: 16, display: "flex", alignItems: "center", gap: 6 }}>
        <IconArrowLeft /> Volver
      </button>
      <div className="detail-header">
        <div className="detail-info">
          <h2>{artist}</h2>
          <p className="meta">{plural(sorted.length, "canción", "canciones")}, {plural(albums.size, "disco")}</p>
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
      {sorted.length === 0 ? (
        <div className="state-msg">
          <p>No hay canciones de este artista.</p>
        </div>
      ) : (
        <AlbumGrid tracks={sorted} onSelect={(g) => onAlbum(g.album, g.artist)} />
      )}
    </div>
  );
}
