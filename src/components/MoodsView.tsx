import { useMemo, useState } from "react";
import { usePlayer } from "../context/PlayerContext";
import { useSettings } from "../context/SettingsContext";
import type { Track } from "../types";
import { plural, PRESET_MOODS } from "../utils";
import { IconPlay, IconShuffle, IconTag } from "../Icons";
import TrackList from "./TrackList";

interface Props {
  tracks: Track[];
}

export default function MoodsView({ tracks }: Props) {
  const { currentTrack, playTrack, playShuffled } = usePlayer();
  const { setMoodTrackId } = useSettings();
  const [picked, setPicked] = useState<string[]>([]);
  const [matchAll, setMatchAll] = useState(true);

  /** Etiquetas en uso con su cantidad: primero las predefinidas, luego las propias. */
  const moods = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of tracks) for (const m of t.moods) counts.set(m, (counts.get(m) ?? 0) + 1);
    const custom = [...counts.keys()]
      .filter((m) => !PRESET_MOODS.includes(m))
      .sort((a, b) => a.localeCompare(b, "es"));
    return [...PRESET_MOODS.filter((m) => counts.has(m)), ...custom].map((name) => ({
      name,
      count: counts.get(name) ?? 0,
    }));
  }, [tracks]);

  // Una etiqueta elegida puede desaparecer al editar canciones.
  const selected = useMemo(() => picked.filter((p) => moods.some((m) => m.name === p)), [picked, moods]);

  const filtered = useMemo(
    () =>
      tracks.filter((t) => {
        if (selected.length === 0) return t.moods.length > 0;
        return matchAll ? selected.every((m) => t.moods.includes(m)) : selected.some((m) => t.moods.includes(m));
      }),
    [tracks, selected, matchAll]
  );

  const tagCurrent = currentTrack && (
    <button className="btn-secondary" onClick={() => setMoodTrackId(currentTrack.id)}>
      <IconTag /> Etiquetar la que suena
    </button>
  );

  if (moods.length === 0) {
    return (
      <div className="moods-view">
        <h2>Ánimos</h2>
        <div className="state-msg">
          <p>Aún no hay canciones con etiquetas de ánimo.</p>
          <p>
            Abre la información de una canción y elige «Agregar etiquetas» para marcarla como Nostalgia, Lluvia, Noche o
            lo que te haga sentir.
          </p>
          {tagCurrent}
        </div>
      </div>
    );
  }

  const toggle = (name: string) =>
    setPicked(selected.includes(name) ? selected.filter((m) => m !== name) : [...selected, name]);

  return (
    <div className="moods-view">
      <h2>Ánimos</h2>

      <div className="mood-chips" role="group" aria-label="Filtrar por ánimo">
        {moods.map(({ name, count }) => {
          const on = selected.includes(name);
          return (
            <button key={name} className={`chip${on ? " active" : ""}`} aria-pressed={on} onClick={() => toggle(name)}>
              {name} <span className="chip-count">{count}</span>
            </button>
          );
        })}
      </div>

      {selected.length > 1 && (
        <div className="moods-match" role="group" aria-label="Cómo combinar los ánimos">
          <button className={`chip${matchAll ? " active" : ""}`} aria-pressed={matchAll} onClick={() => setMatchAll(true)}>
            Con todos
          </button>
          <button
            className={`chip${matchAll ? "" : " active"}`}
            aria-pressed={!matchAll}
            onClick={() => setMatchAll(false)}
          >
            Con cualquiera
          </button>
        </div>
      )}

      <div className="moods-actions">
        <button
          className="btn-primary"
          disabled={filtered.length === 0}
          onClick={() => playTrack(filtered[0], filtered)}
        >
          <IconPlay /> Reproducir todo
        </button>
        <button className="btn-secondary" disabled={filtered.length === 0} onClick={() => playShuffled(filtered)}>
          <IconShuffle /> Aleatorio
        </button>
        {tagCurrent}
        <span className="moods-count">{plural(filtered.length, "canción", "canciones")}</span>
      </div>

      <TrackList tracks={filtered} queue={filtered} showDedicationEditor />
    </div>
  );
}
