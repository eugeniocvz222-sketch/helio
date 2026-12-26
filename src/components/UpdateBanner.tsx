import { useUpdate } from "../context/UpdateContext";
import { IconDownload, IconX } from "../Icons";

export default function UpdateBanner() {
  const {
    supported,
    updateInfo,
    downloading,
    downloadProgress,
    statusMessage,
    needsPermission,
    dismissed,
    dismiss,
    installUpdate,
  } = useUpdate();

  if (!supported || !updateInfo?.available || dismissed) return null;

  const sizeMb = updateInfo.apkSize > 0 ? ` (${(updateInfo.apkSize / (1024 * 1024)).toFixed(1)} MB)` : "";
  const preview = updateInfo.notes.trim().split("\n")[0]?.slice(0, 140);

  return (
    <div className="update-banner" role="status" aria-live="polite">
      <div className="update-banner-body">
        <div className="update-banner-head">
          <strong>Nueva versión v{updateInfo.latestVersion} disponible{sizeMb}</strong>
          {!downloading && (
            <button className="update-dismiss" onClick={dismiss} aria-label="Posponer actualización">
              <IconX width={16} height={16} />
            </button>
          )}
        </div>
        {preview && !downloading && <p className="update-notes">{preview}</p>}
        {downloading && (
          <div className="update-progress-wrap">
            <div className="update-progress-bar">
              <div
                className="update-progress-fill"
                style={{ width: `${Math.max(4, downloadProgress ?? 15)}%` }}
              />
            </div>
            <span>
              {downloadProgress !== null ? `Descargando ${downloadProgress}%…` : "Descargando…"}
            </span>
          </div>
        )}
        {needsPermission && statusMessage && (
          <p className="update-notes">{statusMessage}</p>
        )}
        {!downloading && (
          <div className="update-actions">
            <button className="btn-primary" onClick={() => void installUpdate()}>
              <IconDownload width={16} height={16} />{" "}
              {needsPermission ? "Reintentar instalación" : "Actualizar"}
            </button>
            <button className="btn-secondary" onClick={dismiss}>
              Luego
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
