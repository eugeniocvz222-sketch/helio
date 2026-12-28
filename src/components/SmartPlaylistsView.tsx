import { useMemo, useState } from "react";
import { IconPlay, IconShuffle, IconMusic, IconFlame, IconClock, IconHeart } from "../Icons";
import type { Track } from "../types";

interface SmartPlaylistsViewProps {
  tracks: Track[];
  playedTrackIds: number[];
  onPlayTrack: (track: Track, queue: Track[]) => void;
  onPlayShuffled: (queue: Track[]) => void;
  fileUrl: (path: string) => string;
}

const LOSSLESS_FORMATS = ["FLAC", "WAV", "ALAC", "AIFF", "APE"];

interface SmartPlaylist {
  id: string;
  name: string;
  icon: React.ReactNode;
  tracks: Track[];
}

export function SmartPlaylistsView({ tracks, playedTrackIds, onPlayTrack, onPlayShuffled }: SmartPlaylistsViewProps) {
  const [expanded, setExpanded] = useState<string | null>(null);

  // --- Build smart playlists ---
  const playlists = useMemo<SmartPlaylist[]>(() => {
    const lists: SmartPlaylist[] = [];

    // FLAC / Lossless
    const lossless = tracks.filter((t) => LOSSLESS_FORMATS.includes(t.format ?? ""));
    if (lossless.length > 0) {
      lists.push({ id: "lossless", name: "FLAC / Lossless", icon: <IconMusic />, tracks: lossless });
    }

    // Agregados recientemente (top 30)
    const recent = [...tracks]
      .filter((t) => t.addedAt != null && t.addedAt > 0)
      .sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0))
      .slice(0, 30);
    if (recent.length > 0) {
      lists.push({ id: "recent", name: "Agregados recientemente", icon: <IconClock />, tracks: recent });
    }

    // Nunca escuchadas
    const unplayed = tracks.filter((t) => !playedTrackIds.includes(t.id));
    if (unplayed.length > 0) {
      lists.push({ id: "unplayed", name: "Nunca escuchadas", icon: <IconMusic />, tracks: unplayed });
    }

    // Favoritas con dedicatoria
    const dedicated = tracks.filter((t) => t.favorite && t.dedication);
    if (dedicated.length > 0) {
      lists.push({ id: "dedicated", name: "Favoritas con dedicatoria", icon: <IconHeart filled />, tracks: dedicated });
    }

    // Pistas largas (> 6 min = 360s)
    const longTracks = tracks.filter((t) => t.durationSecs > 360);
    if (longTracks.length > 0) {
      lists.push({ id: "long", name: "Pistas largas (> 6 min)", icon: <IconClock />, tracks: longTracks });
    }

    // Dynamic mood playlists: top 3 moods
    const moodCounts = new Map<string, number>();
    for (const t of tracks) {
      for (const m of t.moods) {
        moodCounts.set(m, (moodCounts.get(m) ?? 0) + 1);
      }
    }
    const topMoods = [...moodCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);
    for (const [moodName] of topMoods) {
      const moodTracks = tracks.filter((t) => t.moods.includes(moodName));
      if (moodTracks.length > 0) {
        lists.push({
          id: `mood-${moodName}`,
          name: moodName,
          icon: <IconFlame />,
          tracks: moodTracks,
        });
      }
    }

    return lists;
  }, [tracks, playedTrackIds]);

  const toggle = (id: string) => {
    setExpanded((prev) => (prev === id ? null : id));
  };

  if (playlists.length === 0) {
    return (
      <div className="state-msg">
        <IconMusic />
        <p>Aún no hay listas inteligentes. ¡Empieza a escuchar y etiquetar!</p>
      </div>
    );
  }

  return (
    <div className="smart-playlists-view">
      {/* Cards grid */}
      <div className="smart-cards-grid">
        {playlists.map((pl) => (
          <button key={pl.id} className="smart-card" onClick={() => toggle(pl.id)}>
            <div className="smart-card-icon">{pl.icon}</div>
            <div className="smart-card-info">
              <strong>{pl.name}</strong>
              <span>{pl.tracks.length} {pl.tracks.length === 1 ? "pista" : "pistas"}</span>
            </div>
          </button>
        ))}
      </div>

      {/* Expanded playlist tracks */}
      {expanded &&
        playlists
          .filter((pl) => pl.id === expanded)
          .map((pl) => (
            <div key={pl.id} className="smart-expanded">
              <div className="smart-expanded-header">
                <h4>{pl.name}</h4>
                <div className="smart-expanded-actions">
                  <button
                    className="btn-secondary"
                    onClick={() => onPlayTrack(pl.tracks[0], pl.tracks)}
                    disabled={pl.tracks.length === 0}
                  >
                    <IconPlay /> Reproducir
                  </button>
                  <button
                    className="btn-secondary"
                    onClick={() => onPlayShuffled(pl.tracks)}
                    disabled={pl.tracks.length === 0}
                  >
                    <IconShuffle /> Aleatorio
                  </button>
                </div>
              </div>
              <ul className="smart-track-list">
                {pl.tracks.map((t, i) => (
                  <li key={t.id} className="smart-track-item">
                    <span className="smart-track-num">{i + 1}</span>
                    <div className="smart-track-info" onClick={() => onPlayTrack(t, pl.tracks)}>
                      <span className="smart-track-title">{t.title}</span>
                      <span className="smart-track-sub">{t.artist}{t.album ? ` — ${t.album}` : ""}</span>
                    </div>
                    <span className="smart-track-duration">{formatDuration(t.durationSecs)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
    </div>
  );
}

function formatDuration(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}
