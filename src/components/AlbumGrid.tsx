import { api } from "../api";
import type { Track } from "../types";
import DefaultCover from "./DefaultCover";

interface AlbumGroup {
  artist: string;
  album: string;
  coverPath: string | null;
  tracks: Track[];
}

interface Props {
  tracks: Track[];
  onSelect: (group: AlbumGroup) => void;
}

export default function AlbumGrid({ tracks, onSelect }: Props) {
  const groups = groupAlbums(tracks);

  if (groups.length === 0) {
    return (
      <div className="state-msg">
        <p>No se encontraron discos.</p>
      </div>
    );
  }

  return (
    <div className="album-grid">
      {groups.map((g) => (
        <div
          key={`${g.artist}|||${g.album}`}
          className="album-card"
          onClick={() => onSelect(g)}
          role="button"
          tabIndex={0}
          aria-label={`Ver disco ${g.album} de ${g.artist}`}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") onSelect(g);
          }}
        >
          <div className="album-cover-wrap">
            {g.coverPath ? (
              <img src={api.fileUrl(g.coverPath)} alt="" loading="lazy" />
            ) : (
              <DefaultCover name={g.album} />
            )}
          </div>
          <div className="album-name">{g.album}</div>
          <div className="album-artist">{g.artist}</div>
        </div>
      ))}
    </div>
  );
}

function groupAlbums(tracks: Track[]): AlbumGroup[] {
  const map = new Map<string, AlbumGroup>();
  for (const t of tracks) {
    const key = `${t.artist}|||${t.album}`;
    if (!map.has(key)) {
      map.set(key, {
        artist: t.artist,
        album: t.album,
        coverPath: t.coverPath,
        tracks: [],
      });
    }
    map.get(key)!.tracks.push(t);
  }
  // Rust ya las entrega por artista y año, y el Map conserva ese orden.
  return [...map.values()];
}
