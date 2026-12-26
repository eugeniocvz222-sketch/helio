import { IconHeart, IconHome, IconLibrary, IconList, IconMessage } from "../Icons";
import type { View } from "./Sidebar";

export type MobileTab = "home" | "library" | "favorites" | "dedications" | "playlists";

interface Props {
  view: View;
  showPlaylists: boolean;
  onSelect: (tab: MobileTab) => void;
}

export default function BottomNav({ view, showPlaylists, onSelect }: Props) {
  const activeTab: MobileTab = showPlaylists || view === "playlist"
    ? "playlists"
    : view === "home"
      ? "home"
      : view === "favorites"
        ? "favorites"
        : view === "dedications"
          ? "dedications"
          : "library";

  return (
    <nav className="bottom-nav" aria-label="Navegación móvil">
      <button
        className={`bnav-item${activeTab === "home" ? " active" : ""}`}
        onClick={() => onSelect("home")}
      >
        <IconHome /> <span>Inicio</span>
      </button>
      <button
        className={`bnav-item${activeTab === "library" ? " active" : ""}`}
        onClick={() => onSelect("library")}
      >
        <IconLibrary /> <span>Biblioteca</span>
      </button>
      <button
        className={`bnav-item${activeTab === "favorites" ? " active" : ""}`}
        onClick={() => onSelect("favorites")}
      >
        <IconHeart /> <span>Favoritas</span>
      </button>
      <button
        className={`bnav-item${activeTab === "dedications" ? " active" : ""}`}
        onClick={() => onSelect("dedications")}
      >
        <IconMessage /> <span>Notas</span>
      </button>
      <button
        className={`bnav-item${activeTab === "playlists" ? " active" : ""}`}
        onClick={() => onSelect("playlists")}
      >
        <IconList /> <span>Playlists</span>
      </button>
    </nav>
  );
}
