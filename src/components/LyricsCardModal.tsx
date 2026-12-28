import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, isAndroid } from "../api";
import { nativeAndroid } from "../nativeAndroid";
import { useLibrary } from "../context/LibraryContext";
import { useSettings } from "../context/SettingsContext";
import type { AmbientColor, Track } from "../types";
import { parseLrc } from "../utils";
import { extractCoverColor } from "../utils/coverColor";
import { IconDownload, IconImage, IconShare, IconX } from "../Icons";

const W = 1080;
const H = 1350;
const MARGIN = 96;
const MAX_LINES = 5;
const SERIF = 'Georgia, "Times New Roman", serif';

type CardStyle = "sunflower" | "snow" | "cover";

const STYLES: { id: CardStyle; label: string }[] = [
  { id: "sunflower", label: "Girasol Ocre" },
  { id: "snow", label: "Noche Nevada" },
  { id: "cover", label: "Color del disco" },
];

interface Palette {
  from: string;
  to: string;
  text: string;
  muted: string;
  accent: string;
}

function paletteFor(style: CardStyle, color: AmbientColor | null): Palette {
  if (style === "sunflower") {
    return { from: "#8a6420", to: "#33260f", text: "#fbf3df", muted: "#e2cfa6", accent: "#f0c35a" };
  }
  if (style === "snow") {
    return { from: "#2b3442", to: "#14171d", text: "#eef1f5", muted: "#b3bcc9", accent: "#d9a93f" };
  }
  const { r, g, b } = color ?? { r: 71, g: 71, b: 65 };
  const dark = [r, g, b].map((c) => Math.round(c * 0.35)).join(", ");
  return { from: `rgb(${r}, ${g}, ${b})`, to: `rgb(${dark})`, text: "#f5efe2", muted: "#d3cab9", accent: "#e2b655" };
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const rows: string[] = [];
  let row = "";
  for (const word of text.split(/\s+/)) {
    const candidate = row ? `${row} ${word}` : word;
    if (row && ctx.measureText(candidate).width > maxWidth) {
      rows.push(row);
      row = word;
    } else {
      row = candidate;
    }
  }
  if (row) rows.push(row);
  return rows;
}

function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

function roundedPath(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + size, y, x + size, y + size, r);
  ctx.arcTo(x + size, y + size, x, y + size, r);
  ctx.arcTo(x, y + size, x, y, r);
  ctx.arcTo(x, y, x + size, y, r);
  ctx.closePath();
}

function drawOrnament(ctx: CanvasRenderingContext2D, style: CardStyle, palette: Palette) {
  ctx.save();
  if (style === "sunflower") {
    // Girasol asomando por la esquina.
    ctx.translate(W - 40, 40);
    ctx.fillStyle = palette.accent;
    ctx.globalAlpha = 0.16;
    for (let i = 0; i < 20; i++) {
      ctx.rotate((Math.PI * 2) / 20);
      ctx.beginPath();
      ctx.ellipse(0, -235, 30, 105, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(0, 0, 125, 0, Math.PI * 2);
    ctx.fill();
  } else if (style === "snow") {
    // Posiciones fijas para que la nieve no salte al volver a dibujar.
    ctx.fillStyle = "#ffffff";
    for (let i = 0; i < 90; i++) {
      ctx.globalAlpha = 0.08 + ((i * 7) % 10) / 32;
      ctx.beginPath();
      ctx.arc((i * 397 + 53) % W, (i * 631 + 91) % H, 2 + ((i * 5) % 6), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  track: Track,
  cover: HTMLImageElement | null,
  palette: Palette,
  x: number,
  y: number,
  size: number
) {
  ctx.save();
  roundedPath(ctx, x, y, size, 20);
  ctx.clip();
  if (cover) {
    const side = Math.min(cover.naturalWidth, cover.naturalHeight);
    const sx = (cover.naturalWidth - side) / 2;
    const sy = (cover.naturalHeight - side) / 2;
    ctx.drawImage(cover, sx, sy, side, side, x, y, size, size);
  } else {
    ctx.fillStyle = "rgba(0, 0, 0, 0.3)";
    ctx.fillRect(x, y, size, size);
    const initials = track.album
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("");
    ctx.fillStyle = palette.accent;
    ctx.font = `700 ${size * 0.36}px ${SERIF}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(initials || "♪", x + size / 2, y + size / 2);
  }
  ctx.restore();
}

function drawCard(
  ctx: CanvasRenderingContext2D,
  track: Track,
  lines: string[],
  style: CardStyle,
  color: AmbientColor | null,
  cover: HTMLImageElement | null
) {
  const palette = paletteFor(style, color);
  const width = W - MARGIN * 2;

  const bg = ctx.createLinearGradient(0, 0, W * 0.4, H);
  bg.addColorStop(0, palette.from);
  bg.addColorStop(1, palette.to);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  drawOrnament(ctx, style, palette);

  // Frase: la letra mas grande que quepa en su zona.
  const top = 120;
  const room = 810;
  let size = 80;
  let blocks: string[][] = [];
  let height = 0;
  for (; ; size -= 4) {
    ctx.font = `${size}px ${SERIF}`;
    blocks = lines.map((line) => wrap(ctx, line, width));
    const rows = blocks.reduce((n, b) => n + b.length, 0);
    height = rows * size * 1.3 + (blocks.length - 1) * size * 0.4;
    if (height <= room || size <= 28) break;
  }
  ctx.fillStyle = palette.text;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  let y = top + Math.max(0, (room - height) / 2);
  for (const block of blocks) {
    for (const row of block) {
      ctx.fillText(row, MARGIN, y, width);
      y += size * 1.3;
    }
    y += size * 0.4;
  }

  ctx.fillStyle = palette.accent;
  ctx.fillRect(MARGIN, 985, 120, 4);

  const coverSize = 190;
  const coverY = 1035;
  drawCover(ctx, track, cover, palette, MARGIN, coverY, coverSize);

  const textX = MARGIN + coverSize + 36;
  const textWidth = W - MARGIN - textX;
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = palette.text;
  ctx.font = `700 46px ${SERIF}`;
  ctx.fillText(ellipsize(ctx, track.title, textWidth), textX, coverY + 88);
  ctx.fillStyle = palette.muted;
  ctx.font = `34px ${SERIF}`;
  ctx.fillText(ellipsize(ctx, track.artist, textWidth), textX, coverY + 142);

  ctx.textAlign = "right";
  ctx.font = `italic 26px ${SERIF}`;
  ctx.globalAlpha = 0.7;
  ctx.fillText("Helio", W - MARGIN, H - 56);
  ctx.globalAlpha = 1;
}

function toPngFile(canvas: HTMLCanvasElement, track: Track): Promise<File> {
  const name = `${track.artist} - ${track.title}`.replace(/[\\/:*?"<>|]/g, "_");
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(new File([blob], `${name}.png`, { type: "image/png" }));
      else reject(new Error("No se pudo crear la imagen."));
    }, "image/png");
  });
}

function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export default function LyricsCardModal() {
  const { lyricsCardTrackId } = useSettings();
  const { getTrack } = useLibrary();
  const track = lyricsCardTrackId !== null ? getTrack(lyricsCardTrackId) : undefined;
  if (!track) return null;
  return createPortal(<LyricsCardEditor key={track.id} track={track} />, document.body);
}

function LyricsCardEditor({ track }: { track: Track }) {
  const { setLyricsCardTrackId } = useSettings();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** null mientras carga. */
  const [lines, setLines] = useState<string[] | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [style, setStyle] = useState<CardStyle>("sunflower");
  const [cover, setCover] = useState<HTMLImageElement | null>(null);
  const [color, setColor] = useState<AmbientColor | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setLyricsCardTrackId(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [setLyricsCardTrackId]);

  useEffect(() => {
    let active = true;
    const load = (raw: string | null) => {
      if (!active) return;
      const texts = raw ? parseLrc(raw).lines.map((l) => l.text.trim()).filter(Boolean) : [];
      setLines(texts);
      setSelected(texts.slice(0, 4).map((_, i) => i));
    };
    api.getLyrics(track.id).then(load).catch(() => load(null));
    return () => {
      active = false;
    };
  }, [track.id]);

  useEffect(() => {
    setCover(null);
    setColor(null);
    if (!track.coverPath) return;
    let active = true;
    const url = api.fileUrl(track.coverPath);
    const img = new Image();
    // Sin CORS el lienzo quedaria bloqueado para exportar.
    img.crossOrigin = "anonymous";
    img.onload = () => active && setCover(img);
    img.src = url;
    void extractCoverColor(url).then((c) => active && setColor(c));
    return () => {
      active = false;
    };
  }, [track.coverPath]);

  const chosen = useMemo(() => (lines ? selected.map((i) => lines[i]) : []), [lines, selected]);

  useEffect(() => {
    const ctx = canvasRef.current?.getContext("2d");
    if (ctx && chosen.length > 0) drawCard(ctx, track, chosen, style, color, cover);
  }, [track, chosen, style, color, cover]);

  const toggleLine = (i: number) => {
    setStatus(null);
    if (selected.includes(i)) {
      if (selected.length > 1) setSelected(selected.filter((x) => x !== i));
    } else if (selected.length < MAX_LINES) {
      setSelected([...selected, i].sort((a, b) => a - b));
    } else {
      setStatus(`Puedes elegir hasta ${MAX_LINES} líneas.`);
    }
  };

  const save = (file: File) => {
    downloadFile(file);
    setStatus(
      isAndroid()
        ? "Si la imagen no aparece en Descargas, haz una captura de pantalla de la tarjeta."
        : `Descarga iniciada: ${file.name}`
    );
  };

  const exportCard = async (share: boolean) => {
    if (!canvasRef.current) return;
    setStatus(null);
    const safeName = `${track.artist} - ${track.title}`.replace(/[\\/:*?"<>|]/g, "_") + ".png";
    if (isAndroid()) {
      try {
        const dataUrl = canvasRef.current.toDataURL("image/png");
        const res = await nativeAndroid.saveOrShareImage(dataUrl, safeName, share);
        setStatus(share ? "Abriendo menú para compartir…" : `Guardada en Pictures/Helio (${res.path})`);
        return;
      } catch (e) {
        setStatus(e instanceof Error ? e.message : "No se pudo guardar en Android.");
        return;
      }
    }
    try {
      const file = await toPngFile(canvasRef.current, track);
      if (!share || !navigator.canShare?.({ files: [file] })) {
        save(file);
        return;
      }
      try {
        await navigator.share({ files: [file], title: track.title });
      } catch (e) {
        if (!(e instanceof DOMException && e.name === "AbortError")) save(file);
      }
    } catch {
      setStatus("No se pudo crear la imagen.");
    }
  };

  const close = () => setLyricsCardTrackId(null);

  return (
    <div className="modal-backdrop" onClick={close}>
      <div
        className="modal-box lyrics-card-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lyrics-card-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header-row">
          <h3 id="lyrics-card-title" className="modal-icon-title">
            <IconImage /> Tarjeta de letra
          </h3>
          <button className="sheet-close" onClick={close} aria-label="Cerrar">
            <IconX />
          </button>
        </div>

        {lines === null ? (
          <p className="lyrics-card-empty">Buscando letra…</p>
        ) : lines.length === 0 ? (
          <p className="lyrics-card-empty">
            Esta canción no tiene letra. Coloca un archivo .lrc o .txt con el mismo nombre junto al audio.
          </p>
        ) : (
          <>
            <div className="lyrics-card-body">
              <canvas
                ref={canvasRef}
                className="lyrics-card-canvas"
                width={W}
                height={H}
                style={{ aspectRatio: "4 / 5" }}
                role="img"
                aria-label={`Tarjeta con la letra: ${chosen.join(" / ")}`}
              />
              <div className="lyrics-card-options">
                <div className="lyrics-card-styles" role="group" aria-label="Estilo">
                  {STYLES.map((s) => (
                    <button
                      key={s.id}
                      className={`chip${style === s.id ? " active" : ""}`}
                      aria-pressed={style === s.id}
                      onClick={() => setStyle(s.id)}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
                <span className="lyrics-card-count">
                  Líneas elegidas: {selected.length} de {MAX_LINES}
                </span>
                <div className="lyrics-card-lines" role="group" aria-label="Líneas de la letra">
                  {lines.map((text, i) => (
                    <button
                      key={i}
                      className={`lyrics-card-line${selected.includes(i) ? " selected" : ""}`}
                      aria-pressed={selected.includes(i)}
                      onClick={() => toggleLine(i)}
                    >
                      {text}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="lyrics-card-status" role="status">
              {status}
            </div>
            <div className="lyrics-card-actions">
              <button className="btn-secondary" onClick={() => void exportCard(true)}>
                <IconShare /> Compartir
              </button>
              <button className="btn-primary" onClick={() => void exportCard(false)}>
                <IconDownload /> Guardar PNG
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
