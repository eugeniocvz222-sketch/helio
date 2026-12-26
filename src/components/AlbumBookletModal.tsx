import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { useLibrary } from "../context/LibraryContext";
import { useSettings } from "../context/SettingsContext";
import { IconArrowLeft, IconImage, IconX } from "../Icons";

const SWIPE_PX = 50;

export default function AlbumBookletModal() {
  const { bookletTrackId } = useSettings();
  if (bookletTrackId === null) return null;
  return createPortal(<BookletViewer key={bookletTrackId} trackId={bookletTrackId} />, document.body);
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

function BookletViewer({ trackId }: { trackId: number }) {
  const { setBookletTrackId } = useSettings();
  const { getTrack } = useLibrary();
  /** null mientras carga. */
  const [images, setImages] = useState<string[] | null>(null);
  const [index, setIndex] = useState(0);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const thumbRef = useRef<HTMLButtonElement>(null);

  const album = getTrack(trackId)?.album;
  const count = images?.length ?? 0;
  const close = useCallback(() => setBookletTrackId(null), [setBookletTrackId]);
  const step = useCallback(
    (delta: number) => setIndex((i) => Math.min(Math.max(0, count - 1), Math.max(0, i + delta))),
    [count]
  );

  useEffect(() => {
    let active = true;
    api
      .getAlbumImages(trackId)
      .then((list) => active && setImages(list))
      .catch(() => active && setImages([]));
    return () => {
      active = false;
    };
  }, [trackId]);

  useEffect(() => {
    // En captura: aqui las flechas pasan pagina, no adelantan la cancion.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "ArrowRight") step(1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [close, step]);

  useEffect(() => {
    thumbRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [index, images]);

  const onTouchStart = (e: React.TouchEvent) => {
    // Con dos dedos se esta haciendo zoom, no pasando pagina.
    const t = e.touches[0];
    touchStart.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
  };

  const onTouchEnd = (e: React.TouchEvent) => {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.4) step(dx < 0 ? 1 : -1);
  };

  return (
    <div className="booklet-backdrop" onClick={close}>
      <div
        className="booklet-viewer"
        role="dialog"
        aria-modal="true"
        aria-label={album ? `Librillo de ${album}` : "Librillo del disco"}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="booklet-header">
          <h3>{album ?? "Librillo del disco"}</h3>
          <button className="booklet-close" onClick={close} aria-label="Cerrar librillo">
            <IconX />
          </button>
        </div>

        {images === null ? (
          <div className="booklet-empty">Buscando imágenes…</div>
        ) : count === 0 ? (
          <div className="booklet-empty">
            <IconImage width={40} height={40} />
            <p>Este disco todavía no tiene librillo.</p>
            <p className="booklet-hint">
              Guarda las imágenes del disco (portada, contraportada, páginas) en la misma carpeta que sus canciones.
            </p>
          </div>
        ) : (
          <>
            <div className="booklet-stage" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
              <button
                className="booklet-nav prev"
                onClick={() => step(-1)}
                disabled={index === 0}
                aria-label="Imagen anterior"
              >
                <IconArrowLeft />
              </button>
              <img
                className="booklet-image"
                src={api.fileUrl(images[index])}
                alt={`Página ${index + 1} del librillo`}
                draggable={false}
              />
              <button
                className="booklet-nav next"
                onClick={() => step(1)}
                disabled={index === count - 1}
                aria-label="Imagen siguiente"
              >
                <IconArrowLeft style={{ transform: "rotate(180deg)" }} />
              </button>
            </div>

            <div className="booklet-caption">
              <span className="booklet-filename">{fileName(images[index])}</span>
              <span className="booklet-counter" aria-live="polite">
                {index + 1} / {count}
              </span>
            </div>

            {count > 1 && (
              <div className="booklet-thumbs">
                {images.map((path, i) => (
                  <button
                    key={path}
                    ref={i === index ? thumbRef : null}
                    className={`booklet-thumb${i === index ? " active" : ""}`}
                    onClick={() => setIndex(i)}
                    aria-label={`Ver imagen ${i + 1}`}
                    aria-current={i === index ? "true" : undefined}
                  >
                    <img src={api.fileUrl(path)} alt="" loading="lazy" draggable={false} />
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
