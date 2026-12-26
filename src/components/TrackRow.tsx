import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Track } from "../types";
import { usePlayer } from "../context/PlayerContext";
import { useLibrary } from "../context/LibraryContext";
import { useSettings } from "../context/SettingsContext";
import { formatTime, isLosslessTrack } from "../utils";
import { IconHeart, IconInfo, IconMessage, IconMoreVertical, IconPlayNext, IconQueue, IconX } from "../Icons";
import AddToPlaylist from "./AddToPlaylist";
import DedicationEditor from "./DedicationEditor";
import TrackActionSheet from "./TrackActionSheet";

interface Props {
  track: Track;
  index: number;
  queue?: Track[];
  showDedicationEditor?: boolean;
  /** Reemplaza los botones de siempre, por ejemplo en una playlist. */
  actions?: React.ReactNode;
}

export default function TrackRow({ track, index, queue, showDedicationEditor, actions }: Props) {
  const { playTrack, playNext, addToQueue, currentTrack, startPreview, stopPreview } = usePlayer();
  const { setFavorite, playlists, setPlaylistTracks, createPlaylist } = useLibrary();
  const { isMobile, giftMode, setInfoTrackId } = useSettings();
  const [editing, setEditing] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [plSheetOpen, setPlSheetOpen] = useState(false);
  const [newPlName, setNewPlName] = useState("");
  const [previewing, setPreviewing] = useState(false);

  const pressTimerRef = useRef<number | undefined>(undefined);
  const pressStartRef = useRef<{ x: number; y: number } | null>(null);
  const didPreviewRef = useRef(false);

  const lossless = isLosslessTrack(track);

  const clearPress = () => {
    window.clearTimeout(pressTimerRef.current);
    pressTimerRef.current = undefined;
    pressStartRef.current = null;
    if (didPreviewRef.current) {
      setPreviewing(false);
      stopPreview();
    }
  };

  const onRowPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if ((e.target as HTMLElement).closest("button, input, textarea, .actions, .tr-mobile-actions")) return;
    didPreviewRef.current = false;
    pressStartRef.current = { x: e.clientX, y: e.clientY };
    window.clearTimeout(pressTimerRef.current);
    pressTimerRef.current = window.setTimeout(() => {
      didPreviewRef.current = true;
      setPreviewing(true);
      startPreview(track);
    }, 450);
  };

  const onRowPointerMove = (e: React.PointerEvent) => {
    if (!pressStartRef.current || didPreviewRef.current) return;
    const dx = Math.abs(e.clientX - pressStartRef.current.x);
    const dy = Math.abs(e.clientY - pressStartRef.current.y);
    if (dx > 10 || dy > 10) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = undefined;
      pressStartRef.current = null;
    }
  };

  const play = () => {
    if (didPreviewRef.current) {
      didPreviewRef.current = false;
      return;
    }
    playTrack(track, queue);
  };

  const handleAddPl = async (id: number, ids: number[]) => {
    setPlSheetOpen(false);
    await setPlaylistTracks(id, [...ids, track.id]);
  };

  const handleCreatePl = async () => {
    if (!newPlName.trim()) return;
    const created = await createPlaylist(newPlName.trim());
    setNewPlName("");
    if (created) await handleAddPl(created.id, []);
  };

  if (isMobile) {
    return (
      <div
        className={`track-row mobile${currentTrack?.id === track.id ? " playing" : ""}${previewing ? " previewing" : ""}`}
        onClick={play}
        onPointerDown={onRowPointerDown}
        onPointerMove={onRowPointerMove}
        onPointerUp={clearPress}
        onPointerLeave={clearPress}
        onPointerCancel={clearPress}
        onContextMenu={(e) => {
          if (didPreviewRef.current) e.preventDefault();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.target === e.currentTarget) play();
        }}
        role="button"
        tabIndex={0}
        aria-label={`Reproducir ${track.title} de ${track.artist}`}
      >
        <div className="tr-mobile-main">
          <div className="title">
            {track.title}
            {lossless && <span className="lossless-badge inline">Lossless</span>}
          </div>
          <div className="tr-mobile-sub">
            <span className="artist">{track.artist}</span>
            <span className="tr-dot">·</span>
            <span className="duration">{formatTime(track.durationSecs)}</span>
            {track.favorite && (
              <span className="tr-badge" aria-label="Favorita">
                <IconHeart filled width={13} height={13} />
              </span>
            )}
            {track.dedication && (
              <span className="tr-badge" aria-label="Con dedicatoria">
                <IconMessage width={13} height={13} />
              </span>
            )}
          </div>
        </div>
        <div className="tr-mobile-actions" onClick={(e) => e.stopPropagation()}>
          {actions ?? (
            <button
              className="more-btn"
              onClick={() => setSheetOpen(true)}
              aria-label={`Opciones de ${track.title}`}
            >
              <IconMoreVertical />
            </button>
          )}
        </div>
        {editing && <DedicationEditor track={track} onClose={() => setEditing(false)} />}
        {sheetOpen && (
          <TrackActionSheet
            track={track}
            onClose={() => setSheetOpen(false)}
            onEditDedication={() => setEditing(true)}
            onAddToPlaylist={() => setPlSheetOpen(true)}
          />
        )}
        {plSheetOpen &&
          createPortal(
            <div className="sheet-backdrop" onClick={() => setPlSheetOpen(false)}>
              <div className="action-sheet" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
                <div className="sheet-header">
                  <div className="sheet-title">Agregar a playlist</div>
                  <button className="sheet-close" onClick={() => setPlSheetOpen(false)} aria-label="Cerrar">
                    <IconX />
                  </button>
                </div>
                <div className="sheet-list">
                  {playlists.map((pl) => {
                    const included = pl.trackIds.includes(track.id);
                    return (
                      <button
                        key={pl.id}
                        className="sheet-item"
                        disabled={included}
                        onClick={() => void handleAddPl(pl.id, pl.trackIds)}
                      >
                        <span>
                          {pl.name}
                          {included && " (ya está)"}
                        </span>
                      </button>
                    );
                  })}
                  <form
                    className="sheet-pl-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleCreatePl();
                    }}
                  >
                    <input
                      value={newPlName}
                      onChange={(e) => setNewPlName(e.target.value)}
                      placeholder="Nueva playlist…"
                      maxLength={100}
                    />
                    <button className="btn-primary" type="submit" disabled={!newPlName.trim()}>
                      Crear
                    </button>
                  </form>
                </div>
              </div>
            </div>,
            document.body
          )}
      </div>
    );
  }

  return (
    <div
      className={`track-row${currentTrack?.id === track.id ? " playing" : ""}${previewing ? " previewing" : ""}`}
      onClick={play}
      onPointerDown={onRowPointerDown}
      onPointerMove={onRowPointerMove}
      onPointerUp={clearPress}
      onPointerLeave={clearPress}
      onPointerCancel={clearPress}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target === e.currentTarget) play();
      }}
      role="button"
      tabIndex={0}
      aria-label={`Reproducir ${track.title} de ${track.artist}`}
      title="Mantén presionado para previsualizar"
    >
      <span className="num">{index + 1}</span>
      <span className="title" title={track.title}>
        {track.title}
        {lossless && <span className="lossless-badge inline">Lossless</span>}
      </span>
      <span className="artist">{track.artist}</span>
      <span className="album">{track.album}</span>
      <span className="duration">{formatTime(track.durationSecs)}</span>
      <span className="actions" onClick={(e) => e.stopPropagation()}>
        {actions ?? (
          <>
            <button
              className={track.favorite ? "on" : ""}
              onClick={() => void setFavorite(track.id, !track.favorite)}
              aria-label={track.favorite ? "Quitar de favoritas" : "Agregar a favoritas"}
              title="Favorita"
            >
              <IconHeart filled={track.favorite} />
            </button>
            {showDedicationEditor && !giftMode && (
              <button
                className={track.dedication ? "on" : ""}
                onClick={() => setEditing(!editing)}
                aria-label={track.dedication ? "Editar dedicatoria" : "Escribir dedicatoria"}
                title={track.dedication ?? "Escribir dedicatoria"}
              >
                <IconMessage />
              </button>
            )}
            <button
              onClick={() => setInfoTrackId(track.id)}
              aria-label="Ficha técnica y versiones"
              title="Ficha técnica y versiones"
            >
              <IconInfo />
            </button>
            <button
              onClick={() => playNext(track)}
              aria-label="Reproducir siguiente"
              title="Reproducir siguiente"
            >
              <IconPlayNext />
            </button>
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
