import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLibrary } from "../context/LibraryContext";
import { useSettings } from "../context/SettingsContext";
import type { Track } from "../types";
import { normalizeText, PRESET_MOODS } from "../utils";
import { IconPlus, IconTag, IconX } from "../Icons";

const MAX_MOODS = 12;
const MAX_LENGTH = 30;

interface Props {
  onSaveMoods: (trackId: number, moods: string[]) => Promise<void>;
}

export default function MoodEditorModal({ onSaveMoods }: Props) {
  const { moodTrackId } = useSettings();
  const { getTrack } = useLibrary();
  const track = moodTrackId !== null ? getTrack(moodTrackId) : undefined;
  if (!track) return null;
  return createPortal(<MoodEditor key={track.id} track={track} onSaveMoods={onSaveMoods} />, document.body);
}

function MoodEditor({ track, onSaveMoods }: Props & { track: Track }) {
  const { setMoodTrackId } = useSettings();
  const [selected, setSelected] = useState<string[]>(track.moods);
  const [options, setOptions] = useState<string[]>(() => [...new Set([...PRESET_MOODS, ...track.moods])]);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setMoodTrackId(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [setMoodTrackId]);

  const full = selected.length >= MAX_MOODS;
  const close = () => setMoodTrackId(null);

  const toggle = (mood: string) => {
    setError(null);
    if (selected.includes(mood)) setSelected(selected.filter((m) => m !== mood));
    else if (!full) setSelected([...selected, mood]);
  };

  /** Pasa lo escrito a la seleccion y la devuelve; null si ya no cabe. */
  const commitDraft = (): string[] | null => {
    const text = draft.trim().replace(/\s+/g, " ");
    if (!text) return selected;
    // "energia" y "Energía" son la misma etiqueta.
    const existing = options.find((o) => normalizeText(o) === normalizeText(text));
    const mood = existing ?? text;
    if (!selected.includes(mood) && full) {
      setError(`Puedes usar hasta ${MAX_MOODS} etiquetas por canción.`);
      return null;
    }
    const result = selected.includes(mood) ? selected : [...selected, mood];
    if (!existing) setOptions([...options, mood]);
    setSelected(result);
    setDraft("");
    setError(null);
    return result;
  };

  const save = async () => {
    const moods = commitDraft();
    if (!moods) return;
    setSaving(true);
    setError(null);
    try {
      await onSaveMoods(track.id, moods);
      close();
    } catch (e) {
      setError(typeof e === "string" ? e : "No se pudieron guardar las etiquetas.");
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={close}>
      <div
        className="modal-box mood-editor-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mood-editor-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header-row">
          <h3 id="mood-editor-title" className="modal-icon-title">
            <IconTag /> Etiquetas de ánimo
          </h3>
          <button className="sheet-close" onClick={close} aria-label="Cerrar">
            <IconX />
          </button>
        </div>

        <p className="mood-editor-track">
          {track.title} — {track.artist}
        </p>

        <div className="mood-chips" role="group" aria-label="Etiquetas">
          {options.map((mood) => {
            const on = selected.includes(mood);
            return (
              <button
                key={mood}
                className={`chip${on ? " active" : ""}`}
                aria-pressed={on}
                disabled={!on && full}
                onClick={() => toggle(mood)}
              >
                {mood}
              </button>
            );
          })}
        </div>

        <form
          className="mood-custom"
          onSubmit={(e) => {
            e.preventDefault();
            commitDraft();
          }}
        >
          <input
            type="text"
            value={draft}
            maxLength={MAX_LENGTH}
            placeholder="Otra etiqueta…"
            aria-label="Nueva etiqueta de ánimo"
            onChange={(e) => setDraft(e.target.value)}
          />
          <button type="submit" className="btn-secondary" disabled={!draft.trim()}>
            <IconPlus /> Agregar
          </button>
        </form>

        <div className="mood-editor-count">
          {selected.length} de {MAX_MOODS}
        </div>
        {error && (
          <div className="mood-editor-error" role="alert">
            {error}
          </div>
        )}

        <div className="modal-actions">
          <button className="btn-cancel" onClick={close}>
            Cancelar
          </button>
          <button className="btn-confirm" disabled={saving} onClick={() => void save()}>
            {saving ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </div>
    </div>
  );
}
