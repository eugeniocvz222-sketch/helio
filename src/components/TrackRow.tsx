import { useState } from "react";
import type { Track } from "../types";
import { usePlayer } from "../context/PlayerContext";
import { useLibrary } from "../context/LibraryContext";
import { formatTime } from "../utils";
import { IconHeart, IconMessage, IconQueue } from "../Icons";
import AddToPlaylist from "./AddToPlaylist";
import DedicationEditor from "./DedicationEditor";

interface Props {
  track: Track;
  index: number;
  queue?: Track[];
  showDedicationEditor?: boolean;
  /** Reemplaza los botones de siempre, por ejemplo en una playlist. */
  actions?: React.ReactNode;
}

export default function TrackRow({ track, index, queue, showDedicationEditor, actions }: Props) {
  const { playTrack, addToQueue, currentTrack } = usePlayer();
  const { setFavorite } = useLibrary();
  const [editing, setEditing] = useState(false);
  const play = () => playTrack(track, queue);

  return (
    <div
      className={`track-row${currentTrack?.id === track.id ? " playing" : ""}`}
      onClick={play}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target === e.currentTarget) play();
      }}
      role="button"
      tabIndex={0}
      aria-label={`Reproducir ${track.title} de ${track.artist}`}
    >
      <span className="num">{index + 1}</span>
      <span className="title" title={track.title}>{track.title}</span>
      <span className="artist">{track.artist}</span>
      <span className="album">{track.album}</span>
      <span className="duration">{formatTime(track.durationSecs)}</span>
      <span className="actions" onClick={(e) => e.stopPropagation()}>
        {actions ?? (
          <>
            <button
              className={track.favorite ? "on" : ""}
              onClick={() => setFavorite(track.id, !track.favorite)}
              aria-label={track.favorite ? "Quitar de favoritas" : "Agregar a favoritas"}
              title="Favorita"
            >
              <IconHeart filled={track.favorite} />
            </button>
            {showDedicationEditor && (
              <button
                className={track.dedication ? "on" : ""}
                onClick={() => setEditing(!editing)}
                aria-label={track.dedication ? "Editar dedicatoria" : "Escribir dedicatoria"}
                title={track.dedication ?? "Escribir dedicatoria"}
              >
                <IconMessage />
              </button>
            )}
            <button onClick={() => addToQueue(track)} aria-label="Agregar a la cola" title="Agregar a la cola">
              <IconQueue />
            </button>
            <AddToPlaylist trackId={track.id} />
          </>
        )}
      </span>
      {editing && <DedicationEditor track={track} onClose={() => setEditing(false)} />}
    </div>
  );
}
