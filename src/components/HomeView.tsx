import { useState } from "react";
import { usePlayer } from "../context/PlayerContext";
import { useSettings } from "../context/SettingsContext";
import { IconPlay, IconSettings, IconShuffle } from "../Icons";
import type { Track } from "../types";
import { plural } from "../utils";
import AlbumGrid from "./AlbumGrid";
import Sunflower from "./Sunflower";

interface HomeViewProps {
  tracks: Track[];
  onAlbum: (album: string, artist: string) => void;
  onArtist: (artist: string) => void;
}

/** Vista de inicio: la biblioteca como un álbum de recuerdos. */
export default function HomeView({ tracks, onAlbum, onArtist }: HomeViewProps) {
  const { playTrack, playShuffled, closeDedication } = usePlayer();
  const { isMobile, setShowSettings } = useSettings();
  // Cada visita al inicio muestra una dedicatoria al azar.
  const [pick] = useState(Math.random);

  if (tracks.length === 0) {
    return (
      <div className="state-msg">
        <p>La biblioteca está vacía.</p>
      </div>
    );
  }

  const dedicated = tracks.filter((t) => t.dedication);
  const noted = dedicated[Math.floor(pick * dedicated.length)];

  const playNoted = () => {
    playTrack(noted, tracks);
    // La dedicatoria ya se lee en la nota; no hace falta repetirla en la tarjeta.
    closeDedication();
  };

  // Artistas con mas canciones
  const artistCounts = new Map<string, number>();
  for (const t of tracks) {
    artistCounts.set(t.artist, (artistCounts.get(t.artist) || 0) + 1);
  }
  const topArtists = [...artistCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);

  return (
    <div>
      <header className="home-header">
        <div className="home-title">
          <div className="home-title-row">
            <h2>Tu biblioteca</h2>
            {isMobile && (
              <button
                className="home-settings-btn"
                onClick={() => setShowSettings(true)}
                aria-label="Ajustes"
              >
                <IconSettings />
              </button>
            )}
          </div>
          <p>
            {plural(tracks.length, "canción", "canciones")}, {plural(artistCounts.size, "artista")},{" "}
            {plural(new Set(tracks.map((t) => `${t.artist}|||${t.album}`)).size, "disco")}
          </p>
          <div className="home-cta-row">
            <button className="btn-secondary" onClick={() => playShuffled(tracks)}>
              <IconShuffle /> Aleatorio
            </button>
          </div>
        </div>
        {noted && (
          <div className="home-note">
            <p className="home-note-text">{noted.dedication}</p>
            <div className="home-note-foot">
              <span title={noted.title}>{noted.title}</span>
              <button className="btn-primary" onClick={playNoted}>
                <IconPlay /> Reproducir
              </button>
            </div>
          </div>
        )}
        <Sunflower className="home-flower" stem />
      </header>

      <h3 className="home-section">Discos</h3>
      <AlbumGrid tracks={tracks} onSelect={(g) => onAlbum(g.album, g.artist)} />

      <h3 className="home-section">Artistas principales</h3>
      <div className="home-artists">
        {topArtists.map(([name, count]) => (
          <button key={name} onClick={() => onArtist(name)}>
            {name} <span>{plural(count, "canción", "canciones")}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
