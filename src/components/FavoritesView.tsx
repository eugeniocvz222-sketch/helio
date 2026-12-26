import type { Track } from "../types";
import TrackList from "./TrackList";

interface Props {
  tracks: Track[];
}

export default function FavoritesView({ tracks }: Props) {
  const favs = tracks.filter((t) => t.favorite);

  return (
    <div>
      <h2 style={{ marginBottom: 16 }}>Canciones favoritas</h2>
      {favs.length === 0 ? (
        <div className="state-msg">
          <p>Aún no hay canciones favoritas. Marca las que más te gusten con el corazón.</p>
        </div>
      ) : (
        <TrackList tracks={favs} queue={favs} showDedicationEditor />
      )}
    </div>
  );
}
