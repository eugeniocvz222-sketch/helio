import { useEffect, useMemo } from "react";
import { IconX, IconChart, IconShare, IconDownload, IconDisc, IconUser, IconMusic } from "../Icons";
import type { WrappedStats, DailyPlay } from "../types";

interface WrappedViewProps {
  stats: WrappedStats | null;
  loading: boolean;
  fileUrl: (path: string) => string;
  onRefresh: () => void;
  onExportPoster: (base64Png: string, share: boolean) => Promise<void>;
  onPlayTrackById: (trackId: number) => void;
  onClose: () => void;
}

export function WrappedView({ stats, loading, fileUrl, onRefresh, onExportPoster, onPlayTrackById, onClose }: WrappedViewProps) {
  // Hooks siempre al principio y en el mismo orden
  const heatmapDays = useMemo(() => buildHeatmapDays(stats?.dailyHeatmap ?? []), [stats?.dailyHeatmap]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const formatHours = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    if (h > 0) return `${h} h ${m} min`;
    return `${m} min`;
  };

  const handleExportPoster = async (share: boolean) => {
    const canvas = buildPosterCanvas(stats);
    if (!canvas) return;
    const dataUrl = canvas.toDataURL("image/png");
    await onExportPoster(dataUrl, share);
  };

  return (
    <div className="modal-backdrop wrapped-view" role="dialog" aria-modal="true" aria-label="Helio Wrapped" onClick={onClose}>
      <div className="wrapped-box" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="wrapped-header-row">
          <h2 className="wrapped-brand">🌻 Helio Wrapped</h2>
          <button className="sheet-close" onClick={onClose} aria-label="Cerrar Wrapped">
            <IconX />
          </button>
        </div>

        {loading && <p className="wrapped-loading">Generando tu resumen musical…</p>}

        {!loading && !stats && (
          <p className="wrapped-loading">Aún no hay suficientes datos de reproducción.</p>
        )}

        {!loading && stats && (
          <>
            {/* KPI cards */}
            <div className="wrapped-kpis">
              <div className="wrapped-kpi-card">
                <span className="wrapped-kpi-value">{stats.totalPlays.toLocaleString("es")}</span>
                <span className="wrapped-kpi-label">Reproducciones</span>
              </div>
              <div className="wrapped-kpi-card">
                <span className="wrapped-kpi-value">{formatHours(stats.totalSecs)}</span>
                <span className="wrapped-kpi-label">Escuchado offline</span>
              </div>
              <div className="wrapped-kpi-card">
                <span className="wrapped-kpi-value">{stats.uniqueTracks.toLocaleString("es")}</span>
                <span className="wrapped-kpi-label">Canciones únicas</span>
              </div>
              <div className="wrapped-kpi-card">
                <span className="wrapped-kpi-value">{stats.streakDays}</span>
                <span className="wrapped-kpi-label">Racha de días</span>
              </div>
            </div>

            {/* Heatmap */}
            <div className="wrapped-heatmap-section">
              <h4>Actividad del año</h4>
              <div className="wrapped-heatmap">
                {heatmapDays.map((day, i) => (
                  <div
                    key={i}
                    className={`heatmap-cell intensity-${day.level}`}
                    title={`${day.date}: ${day.count} reproducciones`}
                  />
                ))}
              </div>
              <div className="heatmap-legend">
                <span>Menos</span>
                {[0, 1, 2, 3, 4].map((l) => (
                  <div key={l} className={`heatmap-cell intensity-${l}`} />
                ))}
                <span>Más</span>
              </div>
            </div>

            {/* Top Tracks */}
            <div className="wrapped-top-section">
              <h4><IconMusic /> Top Canciones</h4>
              <ul className="wrapped-list">
                {stats.topTracks.slice(0, 5).map((t, i) => (
                  <li key={t.trackId} className="wrapped-list-item" onClick={() => onPlayTrackById(t.trackId)}>
                    <span className="wrapped-rank">{i + 1}</span>
                    <div className="wrapped-cover-wrap">
                      {t.coverPath ? (
                        <img src={fileUrl(t.coverPath)} alt="" />
                      ) : (
                        <div className="wrapped-cover-placeholder"><IconDisc /></div>
                      )}
                    </div>
                    <div className="wrapped-item-info">
                      <strong>{t.title}</strong>
                      <span>{t.artist}</span>
                    </div>
                    <span className="wrapped-item-count">{t.plays} ×</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Top Artists */}
            <div className="wrapped-top-section">
              <h4><IconUser /> Top Artistas</h4>
              <ul className="wrapped-list">
                {stats.topArtists.slice(0, 5).map((a, i) => (
                  <li key={`${a.artist}-${i}`} className="wrapped-list-item">
                    <span className="wrapped-rank">{i + 1}</span>
                    <div className="wrapped-item-info no-cover">
                      <strong>{a.artist}</strong>
                      <span>{a.plays} reproducciones · {formatHours(a.totalSecs)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            {/* Top Albums */}
            <div className="wrapped-top-section">
              <h4><IconDisc /> Top Álbumes</h4>
              <ul className="wrapped-list">
                {stats.topAlbums.slice(0, 5).map((a, i) => (
                  <li key={`${a.album}-${i}`} className="wrapped-list-item">
                    <span className="wrapped-rank">{i + 1}</span>
                    <div className="wrapped-cover-wrap">
                      {a.coverPath ? (
                        <img src={fileUrl(a.coverPath)} alt="" />
                      ) : (
                        <div className="wrapped-cover-placeholder"><IconDisc /></div>
                      )}
                    </div>
                    <div className="wrapped-item-info">
                      <strong>{a.album}</strong>
                      <span>{a.artist}</span>
                    </div>
                    <span className="wrapped-item-count">{a.plays} ×</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Actions */}
            <div className="wrapped-actions">
              <button className="btn-secondary" onClick={onRefresh}>
                <IconChart /> Actualizar
              </button>
              <button className="btn-secondary" onClick={() => handleExportPoster(false)}>
                <IconDownload /> Exportar póster PNG
              </button>
              <button className="btn-secondary" onClick={() => handleExportPoster(true)}>
                <IconShare /> Compartir
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ─── Heatmap helpers ─── */

function buildHeatmapDays(dailyHeatmap: DailyPlay[]): { date: string; count: number; level: number }[] {
  const days: { date: string; count: number; level: number }[] = [];
  // Build a map for O(1) lookup
  const map = new Map<string, number>();
  for (const d of dailyHeatmap) map.set(d.date, d.count);

  // Last 365 days
  const today = new Date();
  for (let i = 364; i >= 0; i--) {
    const dt = new Date(today);
    dt.setDate(dt.getDate() - i);
    const key = dt.toISOString().slice(0, 10);
    const count = map.get(key) ?? 0;
    const level = count === 0 ? 0 : count <= 2 ? 1 : count <= 5 ? 2 : count <= 10 ? 3 : 4;
    days.push({ date: key, count, level });
  }
  return days;
}

/* ─── Poster Canvas builder ─── */

function buildPosterCanvas(stats: WrappedStats | null): HTMLCanvasElement | null {
  if (!stats) return null;
  const W = 720;
  const H = 960;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // Background gradient (ochre/gold)
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, "#2a1d08");
  grad.addColorStop(0.5, "#3d2f10");
  grad.addColorStop(1, "#1a1408");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Decorative border
  ctx.strokeStyle = "#d9a93f";
  ctx.lineWidth = 3;
  ctx.strokeRect(12, 12, W - 24, H - 24);

  // Title
  ctx.fillStyle = "#d9a93f";
  ctx.font = 'bold 48px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.textAlign = "center";
  ctx.fillText("🌻 HELIO WRAPPED", W / 2, 70);

  // Subtitle year
  ctx.font = '18px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = "#c2b9a8";
  ctx.fillText(`Tu año en música`, W / 2, 100);

  // KPI row
  const kpiY = 145;
  const kpiW = (W - 60) / 2;
  const kpiH = 72;
  const kpis = [
    { label: "Reproducciones", value: stats.totalPlays.toLocaleString("es") },
    { label: "Tiempo escuchado", value: formatTimeShort(stats.totalSecs) },
    { label: "Canciones únicas", value: stats.uniqueTracks.toLocaleString("es") },
    { label: "Racha", value: `${stats.streakDays} días` },
  ];
  kpis.forEach((kpi, i) => {
    const x = 30 + (i % 2) * (kpiW + 15);
    const y = kpiY + Math.floor(i / 2) * (kpiH + 10);
    drawKpiCard(ctx, x, y, kpiW, kpiH, kpi.value, kpi.label);
  });

  // Top tracks
  let y = kpiY + 2 * (kpiH + 10) + 20;
  ctx.textAlign = "left";
  ctx.fillStyle = "#d9a93f";
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.fillText("Top 5 Canciones", 30, y);
  y += 10;

  ctx.font = '15px system-ui, sans-serif';
  ctx.fillStyle = "#e9e2d3";
  stats.topTracks.slice(0, 5).forEach((t, i) => {
    ctx.fillStyle = "#d9a93f";
    ctx.fillText(`${i + 1}.`, 30, y);
    ctx.fillStyle = "#e9e2d3";
    ctx.fillText(t.title, 58, y);
    ctx.fillStyle = "#a39b8c";
    ctx.fillText(t.artist, 58, y + 18);
    y += 40;
  });

  // Top artists
  y += 8;
  ctx.fillStyle = "#d9a93f";
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.fillText("Top 3 Artistas", 30, y);
  y += 28;

  ctx.font = '16px system-ui, sans-serif';
  ctx.fillStyle = "#e9e2d3";
  stats.topArtists.slice(0, 3).forEach((a, i) => {
    ctx.fillText(`${i + 1}. ${a.artist}`, 30, y);
    y += 28;
  });

  // Footer branding
  ctx.fillStyle = "#c2b9a8";
  ctx.font = 'italic 14px Georgia, serif';
  ctx.textAlign = "center";
  ctx.fillText("Helio · Reproductor offline · Sin nube · Tu música siempre contigo", W / 2, H - 30);

  return canvas;
}

function drawKpiCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  value: string,
  label: string
) {
  // Card background
  ctx.fillStyle = "rgba(217, 169, 63, 0.08)";
  roundRect(ctx, x, y, w, h, 8);
  ctx.fill();
  ctx.strokeStyle = "rgba(217, 169, 63, 0.25)";
  ctx.lineWidth = 1;
  roundRect(ctx, x, y, w, h, 8);
  ctx.stroke();

  // Value
  ctx.fillStyle = "#d9a93f";
  ctx.font = 'bold 28px system-ui, sans-serif';
  ctx.textAlign = "center";
  ctx.fillText(value, x + w / 2, y + h / 2 - 2);

  // Label
  ctx.fillStyle = "#c2b9a8";
  ctx.font = '13px system-ui, sans-serif';
  ctx.fillText(label, x + w / 2, y + h / 2 + 18);
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function formatTimeShort(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (h > 0) return `${h} h ${m} min`;
  return `${m} min`;
}
