import { useRef, useState } from "react";
import { useLibrary } from "../context/LibraryContext";
import { usePlayer } from "../context/PlayerContext";
import { plural } from "../utils";
import Modal from "./Modal";
import TrackRow from "./TrackRow";
import { TrackListHeader } from "./TrackList";
import {
  IconArrowLeft,
  IconChevronDown,
  IconChevronUp,
  IconGripVertical,
  IconShuffle,
  IconTrash,
  IconX,
} from "../Icons";

interface Props {
  playlistId: number;
  onBack: () => void;
}

export default function PlaylistView({ playlistId, onBack }: Props) {
  const { playlists, setPlaylistTracks, deletePlaylist, getTrack } = useLibrary();
  const { playTrack, playShuffled } = usePlayer();
  const [confirming, setConfirming] = useState(false);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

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
    if (from === to || to < 0 || to >= tracks.length) return;
    const ids = tracks.map((t) => t.id);
    const [id] = ids.splice(from, 1);
    ids.splice(to, 0, id);
    void setPlaylistTracks(pl.id, ids);
  };

  const onHandlePointerDown = (e: React.PointerEvent, index: number) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragFrom(index);
    setDragOver(index);
  };

  const onHandlePointerMove = (e: React.PointerEvent) => {
    if (dragFrom === null || !listRef.current) return;
    const rows = listRef.current.querySelectorAll<HTMLElement>("[data-pidx]");
    let found: number | null = null;
    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      if (e.clientY >= rect.top && e.clientY <= rect.bottom) {
        found = Number(row.dataset.pidx);
        break;
      }
    }
    if (found !== null && found !== dragOver) setDragOver(found);
  };

  const onHandlePointerUp = (e: React.PointerEvent) => {
    if (dragFrom === null) return;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (dragOver !== null && dragOver !== dragFrom) {
      move(dragFrom, dragOver);
    }
    setDragFrom(null);
    setDragOver(null);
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
        <div ref={listRef}>
          <TrackListHeader />
          {tracks.map((t, i) => (
            <div
              key={t.id}
              data-pidx={i}
              className={`pl-drag-wrap${dragFrom === i ? " dragging" : ""}${dragOver === i && dragFrom !== null && dragFrom !== i ? " drag-over" : ""}`}
            >
              <TrackRow
                track={t}
                index={i}
                queue={tracks}
                actions={
                  <>
                    <button
                      className="drag-handle"
                      aria-label="Arrastrar para reordenar"
                      onPointerDown={(e) => onHandlePointerDown(e, i)}
                      onPointerMove={onHandlePointerMove}
                      onPointerUp={onHandlePointerUp}
                      onPointerCancel={onHandlePointerUp}
                    >
                      <IconGripVertical width={16} height={16} />
                    </button>
                    <button onClick={() => move(i, i - 1)} aria-label="Subir" disabled={i === 0}>
                      <IconChevronUp />
                    </button>
                    <button onClick={() => move(i, i + 1)} aria-label="Bajar" disabled={i === tracks.length - 1}>
                      <IconChevronDown />
                    </button>
                    <button
                      onClick={() => void setPlaylistTracks(pl.id, tracks.filter((x) => x.id !== t.id).map((x) => x.id))}
                      aria-label="Quitar de la playlist"
                    >
                      <IconX />
                    </button>
                  </>
                }
              />
            </div>
          ))}
        </div>
      )}

      {confirming && (
        <Modal
          title="Borrar playlist"
          message={`¿Seguro que quieres borrar "${pl.name}"? Las canciones no se borran.`}
          confirmLabel="Borrar"
          danger
          onConfirm={() => void deletePlaylist(pl.id)}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  );
}
