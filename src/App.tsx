import { Component, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, isAndroid } from "./api";
import { nativeAndroid } from "./nativeAndroid";
import { LibraryProvider, useLibrary } from "./context/LibraryContext";
import { PlayerProvider, usePlayer } from "./context/PlayerContext";
import { SettingsProvider, useSettings } from "./context/SettingsContext";
import { UpdateProvider } from "./context/UpdateContext";
import { normalizeText, plural } from "./utils";
import type { LibraryHealth, LyricsSearchHit, Track, WifiSyncStatus, WrappedStats } from "./types";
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
import { EqualizerModal } from "./components/EqualizerModal";
import { MetadataEditorModal } from "./components/MetadataEditorModal";
import { SmartPlaylistsView } from "./components/SmartPlaylistsView";
import { LibraryHealthModal } from "./components/LibraryHealthModal";
import { WifiSyncModal } from "./components/WifiSyncModal";
import { WrappedView } from "./components/WrappedView";
import UpdateBanner from "./components/UpdateBanner";
import Snow from "./components/Snow";
import "./styles.css";

type Detail =
  | { kind: "album"; album: string; artist: string }
  | { kind: "artist"; artist: string };

const NO_TRACKS: Track[] = [];

function AppContent() {
  const { library, error, clearError, getTrack, setTrackMoods, updateTrackMetadata, refreshLibrary } = useLibrary();
  const { showQueue, playTrack, playShuffled } = usePlayer();
  const {
    isMobile,
    eq,
    updateEq,
    showEq,
    setShowEq,
    showHealth,
    setShowHealth,
    showWifiSync,
    setShowWifiSync,
    editMetadataTrackId,
    setEditMetadataTrackId,
  } = useSettings();
  const [view, setView] = useState<View>("home");
  const [playlistId, setPlaylistId] = useState<number | null>(null);
  const [showMobilePlaylists, setShowMobilePlaylists] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [search, setSearch] = useState("");
  const [lyricHits, setLyricHits] = useState<LyricsSearchHit[]>([]);
  const [wrappedStats, setWrappedStats] = useState<WrappedStats | null>(null);
  const [wrappedLoading, setWrappedLoading] = useState(false);
  const [health, setHealth] = useState<LibraryHealth | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [wifiStatus, setWifiStatus] = useState<WifiSyncStatus>({
    running: false,
    url: null,
    ip: null,
    port: null,
    pin: null,
  });

  const loadWrapped = () => {
    setWrappedLoading(true);
    void api
      .getWrappedStats()
      .then(setWrappedStats)
      .catch(() => {})
      .finally(() => setWrappedLoading(false));
  };

  const loadHealth = () => {
    setHealthLoading(true);
    void api
      .scanLibraryHealth()
      .then(setHealth)
      .catch(() => {})
      .finally(() => setHealthLoading(false));
  };

  useEffect(() => {
    if (view === "wrapped" || view === "smart") loadWrapped();
  }, [view]);

  useEffect(() => {
    if (showHealth) loadHealth();
  }, [showHealth]);

  useEffect(() => {
    if (showWifiSync) {
      void api.wifiSyncStatus().then(setWifiStatus).catch(() => {});
    }
  }, [showWifiSync]);

  const exportPoster = async (base64Png: string, share: boolean) => {
    if (isAndroid()) {
      await nativeAndroid.saveOrShareImage(base64Png, `helio-wrapped-${new Date().toISOString().slice(0, 10)}.png`, share);
      return;
    }
    const a = document.createElement("a");
    a.href = base64Png;
    a.download = `helio-wrapped-${new Date().toISOString().slice(0, 10)}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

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
        return (
          <HomeView
            tracks={tracks}
            onAlbum={openAlbum}
            onArtist={openArtist}
            onNavigate={(v) => navigate(v)}
          />
        );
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
      case "smart":
        return (
          <SmartPlaylistsView
            tracks={tracks}
            playedTrackIds={wrappedStats?.playedTrackIds ?? []}
            onPlayTrack={(t, q) => playTrack(t, q)}
            onPlayShuffled={(q) => playShuffled(q)}
            fileUrl={api.fileUrl}
          />
        );
      case "wrapped":
        return (
          <WrappedView
            stats={wrappedStats}
            loading={wrappedLoading}
            fileUrl={api.fileUrl}
            onRefresh={loadWrapped}
            onExportPoster={exportPoster}
            onPlayTrackById={(id) => {
              const t = getTrack(id);
              if (t) playTrack(t);
            }}
            onClose={() => navigate("home")}
          />
        );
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
      <EqualizerModal
        open={showEq}
        eq={eq}
        onChange={updateEq}
        onClose={() => setShowEq(false)}
      />
      <MetadataEditorModal
        open={editMetadataTrackId !== null}
        track={editMetadataTrackId !== null ? (getTrack(editMetadataTrackId) ?? null) : null}
        coverUrl={
          editMetadataTrackId !== null && getTrack(editMetadataTrackId)?.coverPath
            ? api.fileUrl(getTrack(editMetadataTrackId)!.coverPath!)
            : null
        }
        onSave={async (payload) => {
          await updateTrackMetadata(payload);
        }}
        onClose={() => setEditMetadataTrackId(null)}
      />
      <LibraryHealthModal
        open={showHealth}
        health={health}
        loading={healthLoading}
        tracks={tracks}
        onRefresh={loadHealth}
        onEditTrack={(t) => {
          setShowHealth(false);
          setEditMetadataTrackId(t.id);
        }}
        onClose={() => setShowHealth(false)}
      />
      <WifiSyncModal
        open={showWifiSync}
        status={wifiStatus}
        onStartServer={async () => setWifiStatus(await api.wifiSyncStart())}
        onStopServer={async () => setWifiStatus(await api.wifiSyncStop())}
        onFetchManifest={(url, pin) => api.wifiSyncFetchManifest(url, pin)}
        onPull={async (url, pin, ids, syncBackup) => {
          const res = await api.wifiSyncPull(url, pin, ids, syncBackup);
          await refreshLibrary();
          return res;
        }}
        onClose={() => setShowWifiSync(false)}
      />
    </div>
  );
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || "Error inesperado en la interfaz." };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: "100vh",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 14,
            padding: 24,
            background: "var(--bg-deep, #1c1b18)",
            color: "var(--text-primary, #f5efe2)",
            textAlign: "center",
          }}
        >
          <h2 style={{ margin: 0 }}>Algo salió mal en Helio</h2>
          <p style={{ margin: 0, opacity: 0.78, maxWidth: 420 }}>{this.state.message}</p>
          <button
            className="btn-primary"
            onClick={() => this.setState({ hasError: false, message: "" })}
          >
            Recargar vista
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <SettingsProvider>
      <UpdateProvider>
        <LibraryProvider>
          <PlayerProvider>
            <ErrorBoundary>
              <AppContent />
            </ErrorBoundary>
          </PlayerProvider>
        </LibraryProvider>
      </UpdateProvider>
    </SettingsProvider>
  );
}
