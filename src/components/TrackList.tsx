import type { Track } from "../types";
import TrackRow from "./TrackRow";

interface Props {
  tracks: Track[];
  queue?: Track[];
  showDedicationEditor?: boolean;
  showHeader?: boolean;
}

export default function TrackList({
  tracks,
  queue,
  showDedicationEditor = false,
  showHeader = true,
}: Props) {
  if (tracks.length === 0) {
    return (
      <div className="state-msg">
        <p>No hay canciones para mostrar.</p>
      </div>
    );
  }

  return (
    <div>
      {showHeader && <TrackListHeader />}
      {tracks.map((t, i) => (
        <TrackRow
          key={t.id}
          track={t}
          index={i}
          queue={queue}
          showDedicationEditor={showDedicationEditor}
        />
      ))}
    </div>
  );
}

export function TrackListHeader() {
  return (
    <div className="track-list-header" aria-hidden="true">
      <span>#</span>
      <span>Título</span>
      <span className="col-artist">Artista</span>
      <span className="col-album">Disco</span>
      <span>Duración</span>
      <span></span>
    </div>
  );
}
