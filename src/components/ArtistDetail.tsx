import { useMemo, useState } from "react";
import { api } from "../api";
import { usePlayer } from "../context/PlayerContext";
import type { Track } from "../types";
import { classifyAlbumType, plural, type AlbumKind } from "../utils";
import AlbumGrid from "./AlbumGrid";
import DefaultCover from "./DefaultCover";
import { IconArrowLeft, IconClock, IconDisc, IconShuffle } from "../Icons";

interface Props {
  artist: string;
  tracks: Track[];
  onBack: () => void;
  onAlbum: (album: string, artist: string) => void;
}

export default function ArtistDetail({ artist, tracks, onBack, onAlbum }: Props) {
  const { playTrack, playShuffled } = usePlayer();
  const [mode, setMode] = useState<"timeline" | "grid">("timeline");

  const sorted = useMemo(
    () =>
      [...tracks].sort(
        (a, b) =>
          (a.year ?? 0) - (b.year ?? 0) ||
          a.album.localeCompare(b.album) ||
          (a.discNumber ?? 0) - (b.discNumber ?? 0) ||
          (a.trackNumber ?? 0) - (b.trackNumber ?? 0)
      ),
    [tracks]
  );

  const albumEntries = useMemo(() => {
    const map = new Map<
      string,
      { album: string; year: number | null; coverPath: string | null; tracks: Track[]; kind: AlbumKind }
    >();
    for (const t of sorted) {
      let entry = map.get(t.album);
      if (!entry) {
        entry = { album: t.album, year: t.year, coverPath: t.coverPath, tracks: [], kind: "Estudio" };
        map.set(t.album, entry);
      }
      entry.tracks.push(t);
      if (!entry.year && t.year) entry.year = t.year;
      if (!entry.coverPath && t.coverPath) entry.coverPath = t.coverPath;
    }
    const list = [...map.values()].map((e) => ({
      ...e,
      kind: classifyAlbumType(e.album, e.tracks.length),
    }));
    list.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || a.album.localeCompare(b.album));
    return list;
  }, [sorted]);

  const byYear = useMemo(() => {
    const groups = new Map<string, typeof albumEntries>();
    for (const e of albumEntries) {
      const label = e.year ? String(e.year) : "Sin año";
      const arr = groups.get(label) ?? [];
      arr.push(e);
      groups.set(label, arr);
    }
    return [...groups.entries()];
  }, [albumEntries]);

  return (
    <div>
      <button onClick={onBack} style={{ marginBottom: 16, display: "flex", alignItems: "center", gap: 6 }}>
        <IconArrowLeft /> Volver
      </button>
      <div className="detail-header">
        <div className="detail-info">
          <h2>{artist}</h2>
          <p className="meta">
            {plural(sorted.length, "canción", "canciones")}, {plural(albumEntries.length, "disco")}
          </p>
          <div className="detail-actions">
            <button
              className="btn-primary"
              disabled={sorted.length === 0}
              onClick={() => {
                if (sorted.length > 0) playTrack(sorted[0], sorted);
              }}
            >
              Reproducir todo
            </button>
            <button
              className="btn-secondary"
              disabled={sorted.length === 0}
              onClick={() => playShuffled(sorted)}
            >
              <IconShuffle /> Aleatorio
            </button>
            <button
              className={`btn-secondary${mode === "timeline" ? " active-pill" : ""}`}
              onClick={() => setMode(mode === "timeline" ? "grid" : "timeline")}
            >
              {mode === "timeline" ? <IconDisc /> : <IconClock />}
              {mode === "timeline" ? "Ver cuadrícula" : "Línea del tiempo"}
            </button>
          </div>
        </div>
      </div>

      {sorted.length === 0 ? (
        <div className="state-msg">
          <p>No hay canciones de este artista.</p>
        </div>
      ) : mode === "grid" ? (
        <AlbumGrid tracks={sorted} onSelect={(g) => onAlbum(g.album, g.artist)} />
      ) : (
        <div className="discography-timeline">
          {byYear.map(([yearLabel, entries]) => (
            <section key={yearLabel} className="timeline-year-group">
              <div className="timeline-year-dot" aria-hidden="true" />
              <h3 className="timeline-year-label">{yearLabel}</h3>
              <div className="timeline-albums">
                {entries.map((entry) => (
                  <button
                    key={entry.album}
                    className="timeline-album-card"
                    onClick={() => onAlbum(entry.album, artist)}
                  >
                    <div className="timeline-album-cover">
                      {entry.coverPath ? (
                        <img src={api.fileUrl(entry.coverPath)} alt="" loading="lazy" />
                      ) : (
                        <DefaultCover name={entry.album} size={64} />
                      )}
                    </div>
                    <div className="timeline-album-info">
                      <strong>{entry.album}</strong>
                      <div className="timeline-album-meta">
                        <span className={`album-kind-badge kind-${entry.kind.toLowerCase().replace(/[^a-z]+/g, "-")}`}>
                          {entry.kind}
                        </span>
                        <span>{plural(entry.tracks.length, "canción", "canciones")}</span>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
