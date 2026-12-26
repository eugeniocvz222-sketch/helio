import { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { LibraryProvider, useLibrary } from "./context/LibraryContext";
import { PlayerProvider, usePlayer } from "./context/PlayerContext";
import { SettingsProvider, useSettings } from "./context/SettingsContext";
import { UpdateProvider } from "./context/UpdateContext";
import { normalizeText, plural } from "./utils";
import type { LyricsSearchHit, Track } from "./types";
import WelcomeScreen from "./components/WelcomeScreen";
import Sidebar, { type View } from "./components/Sidebar";
import BottomNav, { type MobileTab } from "./components/BottomNav";
import PlayerBar from "./components/PlayerBar";
import SearchBar from "./components/SearchBar";
import TrackList from "./components/TrackList";
import AlbumGrid from "./components/AlbumGrid";
import AlbumDetail from "./components/AlbumDetail";
import ArtistDetail from "./components/ArtistDetail";
import FavoritesView from "./components/FavoritesView";
import DedicationsView from "./components/DedicationsView";
import MoodsView from "./components/MoodsView";
import PlaylistView from "./components/PlaylistView";
import PlaylistsMobileView from "./components/PlaylistsMobileView";
import HomeView from "./components/HomeView";
import QueueView from "./components/QueueView";
import VinylMode from "./components/VinylMode";
import KaraokeMode from "./components/KaraokeMode";
import DriveMode from "./components/DriveMode";
import AlbumBookletModal from "./components/AlbumBookletModal";
import LyricsCardModal from "./components/LyricsCardModal";
import TrackInfoModal from "./components/TrackInfoModal";
import MoodEditorModal from "./components/MoodEditorModal";
import DedicationCard from "./components/DedicationCard";
import SleepTimerModal from "./components/SleepTimerModal";
import SettingsModal from "./components/SettingsModal";
import UpdateBanner from "./components/UpdateBanner";
import Snow from "./components/Snow";
import "./styles.css";

type Detail =
  | { kind: "album"; album: string; artist: string }
  | { kind: "artist"; artist: string };

const NO_TRACKS: Track[] = [];

function AppContent() {
  const { library, error, clearError, getTrack, setTrackMoods } = useLibrary();
  const { showQueue, playTrack } = usePlayer();
  const { isMobile } = useSettings();
  const [view, setView] = useState<View>("home");
  const [playlistId, setPlaylistId] = useState<number | null>(null);
  const [showMobilePlaylists, setShowMobilePlaylists] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [search, setSearch] = useState("");
  const [lyricHits, setLyricHits] = useState<LyricsSearchHit[]>([]);

  const tracks = library?.tracks ?? NO_TRACKS;
  const index = useMemo(
    () => tracks.map((t) => [t, normalizeText(`${t.title}\n${t.artist}\n${t.album}`)] as const),
    [tracks]
  );
  const query = normalizeText(search);
  const found = useMemo(
    () => (query ? index.filter(([, text]) => text.includes(query)).map(([t]) => t) : NO_TRACKS),
    [index, query]
  );

  // Búsqueda dentro de letras locales (.lrc / .txt) con debounce de 300ms
  useEffect(() => {
    if (query.length < 2 || !library?.folder) {
      setLyricHits([]);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      void api
        .searchLyrics(query)
        .then((hits) => {
          if (active) setLyricHits(hits);
        })
        .catch(() => {
          if (active) setLyricHits([]);
        });
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, library?.folder]);

  if (!library?.folder) return <WelcomeScreen />;

  const navigate = (next: View, id: number | null = null) => {
    setView(next);
    setPlaylistId(id);
    setShowMobilePlaylists(false);
    setDetail(null);
    setSearch("");
  };
  const openDetail = (next: Detail) => {
    setDetail(next);
    setShowMobilePlaylists(false);
    setSearch("");
  };
  const openAlbum = (album: string, artist: string) => openDetail({ kind: "album", album, artist });
  const openArtist = (artist: string) => openDetail({ kind: "artist", artist });

  const handleMobileTab = (tab: MobileTab) => {
    setDetail(null);
    setSearch("");
    if (tab === "playlists") {
      setShowMobilePlaylists(true);
      setPlaylistId(null);
      return;
    }
    setShowMobilePlaylists(false);
    if (tab === "library") {
      if (view !== "albums" && view !== "tracks" && view !== "artists" && view !== "moods") {
        setView("albums");
      }
      setPlaylistId(null);
      return;
    }
    setView(tab);
    setPlaylistId(null);
  };

  const librarySubNav = isMobile && !query && !detail && !showMobilePlaylists &&
    (view === "albums" || view === "tracks" || view === "artists" || view === "moods") && (
      <div className="library-subtabs four" role="tablist" aria-label="Vista de biblioteca">
        <button role="tab" aria-selected={view === "albums"} className={view === "albums" ? "active" : ""} onClick={() => setView("albums")}>
          Discos
        </button>
        <button role="tab" aria-selected={view === "tracks"} className={view === "tracks" ? "active" : ""} onClick={() => setView("tracks")}>
          Canciones
        </button>
        <button role="tab" aria-selected={view === "artists"} className={view === "artists" ? "active" : ""} onClick={() => setView("artists")}>
          Artistas
        </button>
        <button role="tab" aria-selected={view === "moods"} className={view === "moods" ? "active" : ""} onClick={() => setView("moods")}>
          Ánimos
        </button>
      </div>
    );

  const content = () => {
    if (query) {
      return (
        <div>
          <h2 className="view-title">Resultados</h2>
          <TrackList tracks={found} queue={found} showDedicationEditor />
          {lyricHits.length > 0 && (
            <section className="lyrics-search-section">
              <h3 className="home-section">En las letras</h3>
              <div className="lyrics-search-list">
                {lyricHits.map((hit) => {
                  const track = getTrack(hit.trackId);
                  if (!track) return null;
                  return (
                    <button
                      key={`${hit.trackId}-${hit.snippet}`}
                      className="lyrics-hit-card"
                      onClick={() => playTrack(track)}
                    >
                      <span className="lyrics-hit-snippet">“{hit.snippet}”</span>
                      <span className="lyrics-hit-meta">
                        {track.title} — {track.artist}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      );
    }
    if (detail?.kind === "album") {
      const list = tracks.filter((t) => t.album === detail.album && t.artist === detail.artist);
      return (
        <AlbumDetail
          group={{ ...detail, coverPath: list.find((t) => t.coverPath)?.coverPath ?? null, tracks: list }}
          onBack={() => setDetail(null)}
          onArtist={openArtist}
        />
      );
    }
    if (detail?.kind === "artist") {
      return (
        <ArtistDetail
          artist={detail.artist}
          tracks={tracks.filter((t) => t.artist === detail.artist)}
          onBack={() => setDetail(null)}
          onAlbum={openAlbum}
        />
      );
    }
    if (isMobile && showMobilePlaylists) {
      return (
        <PlaylistsMobileView
          onOpenPlaylist={(id) => navigate("playlist", id)}
        />
      );
    }
    switch (view) {
      case "home":
        return <HomeView tracks={tracks} onAlbum={openAlbum} onArtist={openArtist} />;
      case "tracks":
        return (
          <div>
            {!isMobile && <h2 className="view-title">Canciones</h2>}
            <TrackList tracks={tracks} queue={tracks} showDedicationEditor />
          </div>
        );
      case "albums":
        return (
          <div>
            {!isMobile && <h2 className="view-title">Discos</h2>}
            <AlbumGrid tracks={tracks} onSelect={(g) => openAlbum(g.album, g.artist)} />
          </div>
        );
      case "artists": {
        const counts = new Map<string, number>();
        for (const t of tracks) counts.set(t.artist, (counts.get(t.artist) ?? 0) + 1);
        return (
          <div>
            {!isMobile && <h2 className="view-title">Artistas</h2>}
            <div className="artist-list">
              {[...counts].map(([name, count]) => (
                <button key={name} className="artist-item" onClick={() => openArtist(name)}>
                  {name} <span>{plural(count, "canción", "canciones")}</span>
                </button>
              ))}
            </div>
          </div>
        );
      }
      case "favorites":
        return <FavoritesView tracks={tracks} />;
      case "dedications":
        return <DedicationsView tracks={tracks} />;
      case "moods":
        return <MoodsView tracks={tracks} />;
      case "playlist":
        return playlistId === null ? null : (
          <PlaylistView
            key={playlistId}
            playlistId={playlistId}
            onBack={() => (isMobile ? handleMobileTab("playlists") : navigate("home"))}
          />
        );
    }
  };

  return (
    <div className={`app-layout${isMobile ? " mobile" : ""}`}>
      <Snow />
      <div className="app-body">
        {!isMobile && <Sidebar view={view} playlistId={playlistId} onNavigate={navigate} />}
        <main className="app-main">
          <UpdateBanner />
          <SearchBar value={search} onChange={setSearch} />
          {librarySubNav}
          {error && (
            <div className="error-banner" role="alert">
              <span>{error}</span>
              <button onClick={clearError}>Cerrar</button>
            </div>
          )}
          {content()}
        </main>
      </div>
      <PlayerBar />
      {isMobile && (
        <BottomNav view={view} showPlaylists={showMobilePlaylists} onSelect={handleMobileTab} />
      )}
      {showQueue && <QueueView />}
      <VinylMode />
      <KaraokeMode />
      <DriveMode />
      <AlbumBookletModal />
      <LyricsCardModal />
      <TrackInfoModal />
      <MoodEditorModal onSaveMoods={setTrackMoods} />
      <DedicationCard />
      <SleepTimerModal />
      <SettingsModal />
    </div>
  );
}

export default function App() {
  return (
    <SettingsProvider>
      <UpdateProvider>
        <LibraryProvider>
          <PlayerProvider>
            <AppContent />
          </PlayerProvider>
        </LibraryProvider>
      </UpdateProvider>
    </SettingsProvider>
  );
}
