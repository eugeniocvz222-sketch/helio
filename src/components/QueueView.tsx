import { useRef, useState } from "react";
import { usePlayer } from "../context/PlayerContext";
import { formatTime } from "../utils";
import { IconX, IconChevronUp, IconChevronDown, IconTrash, IconGripVertical } from "../Icons";

export default function QueueView() {
  const { queue, queueIndex, removeFromQueue, reorderQueue, setShowQueue, clearQueue } = usePlayer();
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const onHandlePointerDown = (e: React.PointerEvent, index: number) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragFrom(index);
    setDragOver(index);
  };

  const onHandlePointerMove = (e: React.PointerEvent) => {
    if (dragFrom === null || !listRef.current) return;
    const rows = listRef.current.querySelectorAll<HTMLElement>("[data-qidx]");
    let found: number | null = null;
    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      if (e.clientY >= rect.top && e.clientY <= rect.bottom) {
        found = Number(row.dataset.qidx);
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
      reorderQueue(dragFrom, dragOver);
    }
    setDragFrom(null);
    setDragOver(null);
  };

  if (queue.length === 0) {
    return (
      <div className="queue-panel">
        <div className="queue-header">
          <span>Cola de reproducción</span>
          <button onClick={() => setShowQueue(false)} aria-label="Cerrar cola">
            <IconX />
          </button>
        </div>
        <div className="state-msg" style={{ padding: 24 }}>
          <p>La cola está vacía.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="queue-panel">
      <div className="queue-header">
        <span>Cola de reproducción ({queue.length})</span>
        <div style={{ display: "flex", gap: 4 }}>
          <button onClick={() => clearQueue()} aria-label="Limpiar cola" style={{ color: "var(--error)" }}>
            <IconTrash />
          </button>
          <button onClick={() => setShowQueue(false)} aria-label="Cerrar cola">
            <IconX />
          </button>
        </div>
      </div>
      <div className="queue-list" ref={listRef}>
        {queue.map((t, i) => (
          <div
            key={`${t.id}-${i}`}
            data-qidx={i}
            className={`queue-item${i === queueIndex ? " playing" : ""}${dragFrom === i ? " dragging" : ""}${dragOver === i && dragFrom !== null && dragFrom !== i ? " drag-over" : ""}`}
            style={i === queueIndex ? { background: "var(--accent-soft)" } : {}}
          >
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
            <div className="qi-info">
              <div className="qi-title">{t.title}</div>
              <div className="qi-artist">{t.artist}</div>
            </div>
            <span style={{ fontSize: "var(--text-sm)", color: "var(--text-muted)", minWidth: 36, textAlign: "right" }}>
              {formatTime(t.durationSecs)}
            </span>
            <div className="qi-btns">
              <button
                onClick={() => { if (i > 0) reorderQueue(i, i - 1); }}
                aria-label="Subir"
                disabled={i === 0}
              >
                <IconChevronUp />
              </button>
              <button
                onClick={() => { if (i < queue.length - 1) reorderQueue(i, i + 1); }}
                aria-label="Bajar"
                disabled={i === queue.length - 1}
              >
                <IconChevronDown />
              </button>
              <button onClick={() => removeFromQueue(i)} aria-label="Quitar de la cola">
                <IconX />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
