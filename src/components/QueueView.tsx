import { usePlayer } from "../context/PlayerContext";
import { formatTime } from "../utils";
import { IconX, IconChevronUp, IconChevronDown, IconTrash } from "../Icons";

export default function QueueView() {
  const { queue, queueIndex, removeFromQueue, reorderQueue, setShowQueue, clearQueue } = usePlayer();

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
      <div className="queue-list">
        {queue.map((t, i) => (
          <div
            key={`${t.id}-${i}`}
            className={`queue-item${i === queueIndex ? " playing" : ""}`}
            style={i === queueIndex ? { background: "var(--accent-soft)" } : {}}
          >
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
