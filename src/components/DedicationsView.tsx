import { useState } from "react";
import { useLibrary } from "../context/LibraryContext";
import type { Track } from "../types";
import { formatTime } from "../utils";
import DedicationEditor from "./DedicationEditor";
import { IconMessage, IconTrash, IconEdit } from "../Icons";

interface Props {
  tracks: Track[];
}

export default function DedicationsView({ tracks }: Props) {
  const { setDedication } = useLibrary();
  const [editingId, setEditingId] = useState<number | null>(null);

  const withDed = tracks.filter((t) => t.dedication);

  if (withDed.length === 0) {
    return (
      <div>
        <h2 style={{ marginBottom: 16 }}>Dedicatorias</h2>
        <div className="state-msg">
          <IconMessage />
          <p>Todavía no hay dedicatorias. Escribe la primera con el botón de mensaje de cualquier canción.</p>
        </div>
      </div>
    );
  }

  const deleteDed = (trackId: number) => {
    setDedication(trackId, null);
  };

  return (
    <div>
      <h2 style={{ marginBottom: 16 }}>Dedicatorias</h2>
      {withDed.map((t) => (
        <div
          key={t.id}
          style={{
            padding: "12px 16px",
            marginBottom: 8,
            background: "var(--bg-surface)",
            borderRadius: "var(--radius)",
            borderLeft: "3px solid var(--accent)",
          }}
        >
          {editingId === t.id ? (
            <DedicationEditor track={t} onClose={() => setEditingId(null)} />
          ) : (
            <>
              <p className="ded-quote">{t.dedication}</p>
              <p style={{ fontSize: "var(--text-sm)", color: "var(--text-secondary)" }}>
                {t.title} — {t.artist} ({formatTime(t.durationSecs)})
              </p>
              <div style={{ display: "flex", gap: 4, marginTop: 6 }}>
                <button onClick={() => setEditingId(t.id)} aria-label="Editar dedicatoria">
                  <IconEdit />
                </button>
                <button onClick={() => deleteDed(t.id)} aria-label="Borrar dedicatoria" style={{ color: "var(--error)" }}>
                  <IconTrash />
                </button>
              </div>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
