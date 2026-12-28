import { useEffect } from "react";
import { createPortal } from "react-dom";
import type { Track } from "../types";
import { useLibrary } from "../context/LibraryContext";
import { usePlayer } from "../context/PlayerContext";
import { useSettings } from "../context/SettingsContext";
import {
  IconEdit,
  IconHeart,
  IconImage,
  IconInfo,
  IconMessage,
  IconPlayNext,
  IconPlusCircle,
  IconQueue,
  IconTag,
  IconX,
} from "../Icons";

interface Props {
  track: Track;
  onClose: () => void;
  onEditDedication: () => void;
  onAddToPlaylist: () => void;
}

export default function TrackActionSheet({ track, onClose, onEditDedication, onAddToPlaylist }: Props) {
  const { setFavorite } = useLibrary();
  const { playNext, addToQueue } = usePlayer();
  const { giftMode, setInfoTrackId, setMoodTrackId, setBookletTrackId, setEditMetadataTrackId } = useSettings();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="action-sheet" role="dialog" aria-modal="true" aria-label={`Opciones de ${track.title}`} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-header">
          <div className="sheet-title-wrap">
            <div className="sheet-title">{track.title}</div>
            <div className="sheet-sub">{track.artist} — {track.album}</div>
          </div>
          <button className="sheet-close" onClick={onClose} aria-label="Cerrar opciones">
            <IconX />
          </button>
        </div>

        <div className="sheet-list">
          <button
            className="sheet-item"
            onClick={() => {
              playNext(track);
              onClose();
            }}
          >
            <IconPlayNext /> <span>Reproducir siguiente</span>
          </button>
          <button
            className="sheet-item"
            onClick={() => {
              addToQueue(track);
              onClose();
            }}
          >
            <IconQueue /> <span>Agregar a la cola</span>
          </button>
          <button
            className="sheet-item"
            onClick={() => {
              void setFavorite(track.id, !track.favorite);
              onClose();
            }}
          >
            <IconHeart filled={track.favorite} />
            <span>{track.favorite ? "Quitar de favoritas" : "Agregar a favoritas"}</span>
          </button>
          <button
            className="sheet-item"
            onClick={() => {
              onClose();
              onAddToPlaylist();
            }}
          >
            <IconPlusCircle /> <span>Agregar a playlist</span>
          </button>
          <button
            className="sheet-item"
            onClick={() => {
              onClose();
              setMoodTrackId(track.id);
            }}
          >
            <IconTag /> <span>Etiquetas de ánimo</span>
          </button>
          <button
            className="sheet-item"
            onClick={() => {
              onClose();
              setInfoTrackId(track.id);
            }}
          >
            <IconInfo /> <span>Ficha técnica y versiones</span>
          </button>
          <button
            className="sheet-item"
            onClick={() => {
              onClose();
              setBookletTrackId(track.id);
            }}
          >
            <IconImage /> <span>Librillo del disco</span>
          </button>
          <button
            className="sheet-item"
            onClick={() => {
              onClose();
              setEditMetadataTrackId(track.id);
            }}
          >
            <IconEdit /> <span>Editar metadatos / portada</span>
          </button>
          {!giftMode && (
            <button
              className="sheet-item"
              onClick={() => {
                onClose();
                onEditDedication();
              }}
            >
              <IconMessage />
              <span>{track.dedication ? "Editar dedicatoria" : "Escribir dedicatoria"}</span>
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
