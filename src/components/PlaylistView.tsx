import { useState } from "react";
import { useLibrary } from "../context/LibraryContext";
import { usePlayer } from "../context/PlayerContext";
import { plural } from "../utils";
import Modal from "./Modal";
import TrackRow from "./TrackRow";
import { TrackListHeader } from "./TrackList";
import { IconArrowLeft, IconChevronDown, IconChevronUp, IconShuffle, IconTrash, IconX } from "../Icons";

interface Props {
  playlistId: number;
  onBack: () => void;
}

export default function PlaylistView({ playlistId, onBack }: Props) {
  const { playlists, setPlaylistTracks, deletePlaylist, getTrack } = useLibrary();
  const { playTrack, playShuffled } = usePlayer();
  const [confirming, setConfirming] = useState(false);

  const pl = playlists.find((p) => p.id === playlistId);
  if (!pl) {
    return (
      <div className="state-msg">
        <p>Esta playlist ya no existe.</p>
        <button className="btn-primary" onClick={onBack}>Ir al inicio</button>
      </div>
    );
  }

  const tracks = pl.trackIds.flatMap((id) => getTrack(id) ?? []);
  const move = (from: number, to: number) => {
    const ids = tracks.map((t) => t.id);
    const [id] = ids.splice(from, 1);
    ids.splice(to, 0, id);
    void setPlaylistTracks(pl.id, ids);
  };

  return (
    <div>
      <button className="back-btn" onClick={onBack}>
        <IconArrowLeft /> Volver
      </button>
      <div className="detail-header">
        <div className="detail-info">
          <h2>{pl.name}</h2>
          <p className="meta">{plural(tracks.length, "canción", "canciones")}</p>
          <div className="detail-actions">
            <button className="btn-primary" disabled={tracks.length === 0} onClick={() => playTrack(tracks[0], tracks)}>
              Reproducir todo
            </button>
            <button className="btn-secondary" disabled={tracks.length === 0} onClick={() => playShuffled(tracks)}>
              <IconShuffle /> Aleatorio
            </button>
            <button className="icon-btn" onClick={() => setConfirming(true)} aria-label="Borrar playlist" title="Borrar playlist">
              <IconTrash />
            </button>
          </div>
        </div>
      </div>

      {tracks.length === 0 ? (
        <div className="state-msg">
          <p>Esta playlist está vacía. Agrega canciones con el botón + de cada una.</p>
        </div>
      ) : (
        <>
          <TrackListHeader />
          {tracks.map((t, i) => (
            <TrackRow
              key={t.id}
              track={t}
              index={i}
              queue={tracks}
              actions={
                <>
                  <button onClick={() => move(i, i - 1)} aria-label="Subir" disabled={i === 0}>
                    <IconChevronUp />
                  </button>
                  <button onClick={() => move(i, i + 1)} aria-label="Bajar" disabled={i === tracks.length - 1}>
                    <IconChevronDown />
                  </button>
                  <button
                    onClick={() => setPlaylistTracks(pl.id, tracks.filter((x) => x.id !== t.id).map((x) => x.id))}
                    aria-label="Quitar de la playlist"
                  >
                    <IconX />
                  </button>
                </>
              }
            />
          ))}
        </>
      )}

      {confirming && (
        <Modal
          title="Borrar playlist"
          message={`¿Seguro que quieres borrar "${pl.name}"? Las canciones no se borran.`}
          confirmLabel="Borrar"
          danger
          onConfirm={() => deletePlaylist(pl.id)}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  );
}
