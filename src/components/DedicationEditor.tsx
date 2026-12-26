import { useState } from "react";
import { useLibrary } from "../context/LibraryContext";
import type { Track } from "../types";

/** Enter guarda, Shift+Enter agrega un renglon. */
export default function DedicationEditor({ track, onClose }: { track: Track; onClose: () => void }) {
  const { setDedication } = useLibrary();
  const [text, setText] = useState(track.dedication ?? "");
  // Si falla, el editor sigue abierto para no perder lo escrito.
  const save = async () => {
    if (await setDedication(track.id, text.trim() || null)) onClose();
  };
  return (
    <div className="ded-editor" onClick={(e) => e.stopPropagation()}>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Escribe una dedicatoria…"
        aria-label={`Dedicatoria de ${track.title}`}
        maxLength={2000}
        rows={2}
        autoFocus
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            void save();
          }
          if (e.key === "Escape") onClose();
        }}
      />
      <button onClick={save}>Guardar</button>
      <button onClick={onClose}>Cancelar</button>
    </div>
  );
}
