import { useState } from "react";
import { IconX, IconWifi, IconDownload, IconUpload, IconCheck, IconShare } from "../Icons";
import type { WifiSyncStatus, RemoteManifest, WifiSyncPullResult } from "../types";

interface WifiSyncModalProps {
  open: boolean;
  status: WifiSyncStatus;
  onStartServer: () => Promise<void>;
  onStopServer: () => Promise<void>;
  onFetchManifest: (url: string, pin: string) => Promise<RemoteManifest>;
  onPull: (url: string, pin: string, trackIds: number[], syncBackup: boolean) => Promise<WifiSyncPullResult>;
  onClose: () => void;
}

type Tab = "send" | "receive";

export function WifiSyncModal({ open, status, onStartServer, onStopServer, onFetchManifest, onPull, onClose }: WifiSyncModalProps) {
  const [tab, setTab] = useState<Tab>("send");
  // Receive form
  const [recvUrl, setRecvUrl] = useState("");
  const [recvPin, setRecvPin] = useState("");
  const [manifest, setManifest] = useState<RemoteManifest | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [syncBackup, setSyncBackup] = useState(true);
  const [pullResult, setPullResult] = useState<WifiSyncPullResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleConnect = async () => {
    setLoading(true);
    setError(null);
    setManifest(null);
    setSelected(new Set());
    setPullResult(null);
    try {
      const m = await onFetchManifest(recvUrl, recvPin);
      setManifest(m);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo conectar con el dispositivo remoto.");
    } finally {
      setLoading(false);
    }
  };

  const handleSelectAll = () => {
    if (!manifest) return;
    if (selected.size === manifest.tracks.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(manifest.tracks.map((t) => t.id)));
    }
  };

  const toggleTrack = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDownload = async () => {
    if (!manifest) return;
    setLoading(true);
    setError(null);
    setPullResult(null);
    try {
      const result = await onPull(recvUrl, recvPin, [...selected], syncBackup);
      setPullResult(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al descargar las canciones.");
    } finally {
      setLoading(false);
    }
  };

  const copyUrl = async () => {
    if (status.url) {
      try {
        await navigator.clipboard.writeText(status.url);
      } catch {
        // clipboard not available
      }
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Sincronización por Wi-Fi">
      <div className="modal-box wifi-modal" role="document" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row">
          <h3 className="modal-icon-title">
            <IconWifi /> Sincronización por Wi-Fi
          </h3>
          <button className="sheet-close" onClick={onClose} aria-label="Cerrar">
            <IconX />
          </button>
        </div>

        {/* Tabs */}
        <div className="wifi-tabs">
          <button className={`wifi-tab-btn${tab === "send" ? " active" : ""}`} onClick={() => setTab("send")}>
            <IconUpload /> Enviar por Wi-Fi
          </button>
          <button className={`wifi-tab-btn${tab === "receive" ? " active" : ""}`} onClick={() => setTab("receive")}>
            <IconDownload /> Recibir por Wi-Fi
          </button>
        </div>

        {/* === ENVIAR === */}
        {tab === "send" && (
          <div className="wifi-send-panel">
            <div className="wifi-server-controls">
              {!status.running ? (
                <button className="btn-primary" onClick={onStartServer} disabled={loading}>
                  Iniciar servidor
                </button>
              ) : (
                <button className="btn-secondary" onClick={onStopServer} disabled={loading}>
                  Detener servidor
                </button>
              )}
            </div>

            {status.running && status.url && (
              <>
                <div className="wifi-info-block">
                  <label>URL del servidor</label>
                  <div className="wifi-url-row">
                    <code>{status.url}</code>
                    <button className="btn-secondary btn-sm" onClick={copyUrl} title="Copiar URL">
                      <IconShare /> Copiar
                    </button>
                  </div>
                </div>

                {status.pin && (
                  <div className="wifi-pin-block">
                    <label>PIN de emparejamiento</label>
                    <span className="wifi-pin-display">{status.pin}</span>
                  </div>
                )}

                {/* Visual pairing code */}
                <div className="wifi-pairing-visual">
                  <PairingCode pin={status.pin ?? "0000"} url={status.url} />
                  <p className="wifi-pairing-caption">Código visual · usa URL + PIN para conectar</p>
                </div>
              </>
            )}
          </div>
        )}

        {/* === RECIBIR === */}
        {tab === "receive" && (
          <div className="wifi-receive-panel">
            <div className="wifi-form-row">
              <input
                type="url"
                placeholder="http://192.168.x.x:47821"
                value={recvUrl}
                onChange={(e) => setRecvUrl(e.target.value)}
                className="wifi-url-input"
              />
              <input
                type="text"
                placeholder="PIN"
                value={recvPin}
                maxLength={4}
                onChange={(e) => setRecvPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                className="wifi-pin-input"
              />
              <button className="btn-primary" onClick={handleConnect} disabled={loading || !recvUrl || recvPin.length !== 4}>
                {loading ? "Conectando…" : "Conectar"}
              </button>
            </div>

            {error && <p className="wifi-error">{error}</p>}

            {/* Manifest / track selection */}
            {manifest && (
              <>
                <div className="wifi-manifest-header">
                  <strong>{manifest.app}</strong>
                  <span>v{manifest.version} · {manifest.trackCount} canciones</span>
                  <div className="wifi-manifest-actions">
                    <button className="btn-secondary btn-sm" onClick={handleSelectAll}>
                      {selected.size === manifest.tracks.length ? "Deseleccionar todas" : "Seleccionar todas"}
                    </button>
                    <span className="wifi-selected-count">{selected.size} seleccionadas</span>
                  </div>
                </div>

                <ul className="wifi-track-list">
                  {manifest.tracks.map((t) => (
                    <li key={t.id} className="wifi-track-item">
                      <label className="wifi-track-checkbox">
                        <input
                          type="checkbox"
                          checked={selected.has(t.id)}
                          onChange={() => toggleTrack(t.id)}
                        />
                        <span className="wifi-track-title">{t.title}</span>
                        <span className="wifi-track-sub">{t.artist}{t.album ? ` — ${t.album}` : ""}</span>
                      </label>
                    </li>
                  ))}
                </ul>

                <div className="wifi-receive-footer">
                  <label className="wifi-sync-backup-check">
                    <input
                      type="checkbox"
                      checked={syncBackup}
                      onChange={(e) => setSyncBackup(e.target.checked)}
                    />
                    Sincronizar favoritas, notas, moods y playlists
                  </label>
                  <button
                    className="btn-primary"
                    onClick={handleDownload}
                    disabled={loading || selected.size === 0}
                  >
                    {loading ? "Descargando…" : `Descargar (${selected.size})`}
                  </button>
                </div>

                {/* Pull result */}
                {pullResult && (
                  <div className="wifi-pull-result">
                    <p><IconCheck /> Descarga completada</p>
                    <ul>
                      <li>{pullResult.downloadedTracks} canciones descargadas</li>
                      <li>{pullResult.importedMeta} metadatos importados</li>
                      <li>{pullResult.importedPlaylists} listas de reproducción importadas</li>
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Deterministic small matrix-like visual based on PIN + URL for honest pairing. */
function PairingCode({ pin, url }: { pin: string; url: string }) {
  const seed = `${pin}${url}`;
  const rows = 6;
  const cols = 6;

  // Simple deterministic hash -> bool grid
  const cells: boolean[][] = [];
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = ((h << 5) - h + seed.charCodeAt(i)) | 0;
  }
  for (let r = 0; r < rows; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < cols; c++) {
      h = (h * 1103515245 + 12345) & 0x7fffffff;
      row.push((h % 3) !== 0);
    }
    cells.push(row);
  }

  return (
    <svg className="wifi-matrix-svg" viewBox="0 0 72 72" xmlns="http://www.w3.org/2000/svg">
      {cells.map((row, r) =>
        row.map((filled, c) => (
          <rect
            key={`${r}-${c}`}
            x={c * 12 + 2}
            y={r * 12 + 2}
            width={8}
            height={8}
            rx={1}
            fill={filled ? "var(--ochre, #d9a93f)" : "transparent"}
            stroke="var(--border, #45433c)"
            strokeWidth={0.5}
          />
        ))
      )}
    </svg>
  );
}
