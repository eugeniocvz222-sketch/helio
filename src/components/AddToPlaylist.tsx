import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLibrary } from "../context/LibraryContext";
import { IconPlusCircle } from "../Icons";

const WIDTH = 220;
const HEIGHT = 260;

/** Menu para agregar una cancion a una playlist, o crear una nueva con ella. */
export default function AddToPlaylist({ trackId }: { trackId: number }) {
  const { playlists, setPlaylistTracks, createPlaylist } = useLibrary();
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [name, setName] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);
  const open = pos !== null;

  useEffect(() => {
    if (!open) return;
    const close = () => setPos(null);
    const onDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const add = async (id: number, ids: number[]) => {
    setPos(null);
    await setPlaylistTracks(id, [...ids, trackId]);
  };

  const create = async () => {
    if (!name.trim()) return;
    const created = await createPlaylist(name.trim());
    setName("");
    if (created) await add(created.id, []);
  };

  return (
    <>
      <button
        onClick={(e) => {
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          setPos({
            left: Math.max(8, r.right - WIDTH),
            top: r.bottom + HEIGHT > window.innerHeight ? Math.max(8, r.top - HEIGHT) : r.bottom + 4,
          });
        }}
        aria-label="Agregar a playlist"
        title="Agregar a playlist"
      >
        <IconPlusCircle />
      </button>
      {/* Fuera de la fila: ahi quedaria recortado. */}
      {pos &&
        createPortal(
          <div
            ref={menuRef}
            className="pl-menu"
            style={{ ...pos, width: WIDTH, maxHeight: HEIGHT }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <div className="pl-menu-title">Agregar a playlist</div>
            {playlists.map((pl) => {
              const included = pl.trackIds.includes(trackId);
              return (
                <button key={pl.id} disabled={included} onClick={() => add(pl.id, pl.trackIds)}>
                  {pl.name}
                  {included && " (ya está)"}
                </button>
              );
            })}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nueva playlist…"
                maxLength={100}
                aria-label="Nombre de la nueva playlist"
              />
            </form>
          </div>,
          document.body
        )}
    </>
  );
}
