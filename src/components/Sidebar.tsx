import { useState } from "react";
import { useLibrary } from "../context/LibraryContext";
import {
  IconHome,
  IconMusic,
  IconDisc,
  IconUser,
  IconHeart,
  IconMessage,
  IconPlus,
  IconEdit,
  IconTrash,
  IconRefresh,
  IconFolderOpen,
  IconTag,
} from "../Icons";
import Modal from "./Modal";
import Sunflower from "./Sunflower";

export type View =
  | "home"
  | "tracks"
  | "albums"
  | "artists"
  | "favorites"
  | "dedications"
  | "moods"
  | "playlist";

interface Props {
  view: View;
  playlistId: number | null;
  onNavigate: (view: View, playlistId?: number | null) => void;
}

export default function Sidebar({ view, playlistId, onNavigate: nav }: Props) {
  const { playlists, loading, scanProgress, createPlaylist, renamePlaylist, deletePlaylist, rescan, chooseFolder } = useLibrary();
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameText, setRenameText] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [createText, setCreateText] = useState("");

  const plToDelete = playlists.find((p) => p.id === confirmDelete);

  const handleCreate = () => {
    if (createText.trim()) {
      createPlaylist(createText.trim());
      setCreateText("");
      setShowCreate(false);
    }
  };

  const handleRename = () => {
    if (renamingId !== null && renameText.trim()) {
      renamePlaylist(renamingId, renameText.trim());
    }
    setRenamingId(null);
    setRenameText("");
  };

  return (
    <nav className="sidebar" aria-label="Navegación principal">
      <div className="sidebar-section">
        <button className={`nav-item${view === "home" ? " active" : ""}`} onClick={() => nav("home")}>
          <IconHome /> <span>Inicio</span>
        </button>
        <button className={`nav-item${view === "tracks" ? " active" : ""}`} onClick={() => nav("tracks")}>
          <IconMusic /> <span>Canciones</span>
        </button>
        <button className={`nav-item${view === "albums" ? " active" : ""}`} onClick={() => nav("albums")}>
          <IconDisc /> <span>Discos</span>
        </button>
        <button className={`nav-item${view === "artists" ? " active" : ""}`} onClick={() => nav("artists")}>
          <IconUser /> <span>Artistas</span>
        </button>
        <button className={`nav-item${view === "favorites" ? " active" : ""}`} onClick={() => nav("favorites")}>
          <IconHeart /> <span>Favoritas</span>
        </button>
        <button className={`nav-item${view === "dedications" ? " active" : ""}`} onClick={() => nav("dedications")}>
          <IconMessage /> <span>Dedicatorias</span>
        </button>
        <button className={`nav-item${view === "moods" ? " active" : ""}`} onClick={() => nav("moods")}>
          <IconTag /> <span>Ánimos</span>
        </button>
      </div>

      <div className="sidebar-section">
        <div className="sidebar-label">Playlists</div>
        {playlists.map((p) => (
          <div
            key={p.id}
            className={`playlist-item${view === "playlist" && playlistId === p.id ? " active" : ""}`}
            onClick={() => nav("playlist", p.id)}
          >
            {renamingId === p.id ? (
              <input
                value={renameText}
                onChange={(e) => setRenameText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleRename();
                  if (e.key === "Escape") setRenamingId(null);
                }}
                onClick={(e) => e.stopPropagation()}
                autoFocus
                style={{ fontSize: "var(--text-sm)", padding: "2px 4px" }}
              />
            ) : (
              <>
                <button className="pl-name">{p.name}</button>
                <span className="pl-actions">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setRenamingId(p.id);
                      setRenameText(p.name);
                    }}
                    aria-label={`Renombrar ${p.name}`}
                  >
                    <IconEdit />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDelete(p.id);
                    }}
                    aria-label={`Borrar ${p.name}`}
                    style={{ color: "var(--error)" }}
                  >
                    <IconTrash />
                  </button>
                </span>
              </>
            )}
          </div>
        ))}
        {showCreate ? (
          <div style={{ padding: "4px 16px" }}>
            <input
              value={createText}
              onChange={(e) => setCreateText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleCreate();
                if (e.key === "Escape") setShowCreate(false);
              }}
              placeholder="Nombre de la playlist…"
              autoFocus
              style={{ width: "100%", fontSize: "var(--text-sm)", padding: "4px 8px" }}
            />
            <div style={{ display: "flex", gap: 4, marginTop: 4 }}>
              <button onClick={handleCreate} style={{ fontSize: "var(--text-sm)", color: "var(--accent)" }}>
                Crear
              </button>
              <button onClick={() => setShowCreate(false)} style={{ fontSize: "var(--text-sm)" }}>
                Cancelar
              </button>
            </div>
          </div>
        ) : (
          <button className="pl-create-btn" onClick={() => setShowCreate(true)}>
            <IconPlus /> <span>Nueva playlist</span>
          </button>
        )}
      </div>

      <div className="sidebar-actions">
        <Sunflower className="sidebar-flower" />
        <button className="sidebar-action-btn" onClick={rescan} disabled={loading}>
          <IconRefresh />{" "}
          <span>
            {loading && scanProgress && scanProgress.total > 0
              ? `Escaneando ${scanProgress.current}/${scanProgress.total}…`
              : loading
                ? "Buscando…"
                : "Buscar canciones nuevas"}
          </span>
        </button>
        <button className="sidebar-action-btn" onClick={chooseFolder} disabled={loading}>
          <IconFolderOpen /> <span>Cambiar carpeta</span>
        </button>
      </div>

      {confirmDelete !== null && plToDelete && (
        <Modal
          title="Borrar playlist"
          message={`¿Seguro que quieres borrar "${plToDelete.name}"? Las canciones no se borran.`}
          confirmLabel="Borrar"
          danger
          onConfirm={() => deletePlaylist(plToDelete.id)}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </nav>
  );
}
