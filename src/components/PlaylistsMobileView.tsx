import { useState } from "react";
import { useLibrary } from "../context/LibraryContext";
import { plural } from "../utils";
import { IconEdit, IconList, IconPlus, IconTrash } from "../Icons";
import Modal from "./Modal";

interface Props {
  onOpenPlaylist: (id: number) => void;
}

export default function PlaylistsMobileView({ onOpenPlaylist }: Props) {
  const { playlists, createPlaylist, renamePlaylist, deletePlaylist } = useLibrary();
  const [name, setName] = useState("");
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameText, setRenameText] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);

  const plToDelete = playlists.find((p) => p.id === confirmDelete);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await createPlaylist(name.trim());
    setName("");
  };

  const handleRename = async () => {
    if (renamingId !== null && renameText.trim()) {
      await renamePlaylist(renamingId, renameText.trim());
    }
    setRenamingId(null);
    setRenameText("");
  };

  return (
    <div className="pl-mobile-view">
      <h2 className="view-title">Playlists</h2>
      <form className="pl-mobile-create" onSubmit={(e) => void handleCreate(e)}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nueva playlist…"
          maxLength={100}
          aria-label="Nombre de la nueva playlist"
        />
        <button className="btn-primary" type="submit" disabled={!name.trim()}>
          <IconPlus /> Crear
        </button>
      </form>

      {playlists.length === 0 ? (
        <div className="state-msg">
          <IconList />
          <p>Aún no tienes playlists. Crea la primera arriba.</p>
        </div>
      ) : (
        <div className="pl-mobile-list">
          {playlists.map((p) => (
            <div key={p.id} className="pl-mobile-card">
              {renamingId === p.id ? (
                <div className="pl-mobile-rename">
                  <input
                    value={renameText}
                    onChange={(e) => setRenameText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleRename();
                      if (e.key === "Escape") setRenamingId(null);
                    }}
                    autoFocus
                  />
                  <button onClick={() => void handleRename()} className="btn-primary">Guardar</button>
                  <button onClick={() => setRenamingId(null)} className="icon-btn">Cancelar</button>
                </div>
              ) : (
                <>
                  <button className="pl-mobile-main" onClick={() => onOpenPlaylist(p.id)}>
                    <strong>{p.name}</strong>
                    <span>{plural(p.trackIds.length, "canción", "canciones")}</span>
                  </button>
                  <div className="pl-mobile-actions">
                    <button
                      aria-label={`Renombrar ${p.name}`}
                      onClick={() => {
                        setRenamingId(p.id);
                        setRenameText(p.name);
                      }}
                    >
                      <IconEdit />
                    </button>
                    <button
                      aria-label={`Borrar ${p.name}`}
                      style={{ color: "var(--error)" }}
                      onClick={() => setConfirmDelete(p.id)}
                    >
                      <IconTrash />
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}

      {confirmDelete !== null && plToDelete && (
        <Modal
          title="Borrar playlist"
          message={`¿Seguro que quieres borrar "${plToDelete.name}"? Las canciones no se borran.`}
          confirmLabel="Borrar"
          danger
          onConfirm={() => void deletePlaylist(plToDelete.id)}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  );
}
