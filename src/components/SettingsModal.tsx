import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, isAndroid } from "../api";
import { useLibrary } from "../context/LibraryContext";
import { useSettings } from "../context/SettingsContext";
import { useUpdate } from "../context/UpdateContext";
import type { HelioTheme } from "../types";
import {
  IconDownload,
  IconFolderOpen,
  IconLock,
  IconPlus,
  IconRadio,
  IconRefresh,
  IconSettings,
  IconShield,
  IconSliders,
  IconSnowflake,
  IconSparkles,
  IconTrash,
  IconUnlock,
  IconUpload,
  IconWifi,
  IconX,
} from "../Icons";
import Modal from "./Modal";

const HELIO_THEMES: Array<{ id: HelioTheme; label: string; desc: string; swatch: string }> = [
  { id: "girasoles", label: "Girasoles", desc: "Clásico ocre", swatch: "linear-gradient(135deg, #d4a64a, #474741 65%, #1d1c19)" },
  { id: "amoled", label: "AMOLED", desc: "Negro puro", swatch: "linear-gradient(135deg, #e2b857, #0b0b0b 60%, #000000)" },
  { id: "ocre", label: "Ocre Vintage", desc: "Cálido sepia", swatch: "linear-gradient(135deg, #d98d4b, #473222 60%, #1c130d)" },
  { id: "cristal", label: "Cristal 3D", desc: "Blur táctil", swatch: "linear-gradient(135deg, #e2a26d, #6aa7ad 55%, #141418)" },
];

export default function SettingsModal() {
  const {
    showSettings,
    setShowSettings,
    snowEnabled,
    setSnowEnabled,
    giftMode,
    setGiftMode,
    dynamicColorEnabled,
    setDynamicColorEnabled,
    visualizerEnabled,
    setVisualizerEnabled,
    localRadioEnabled,
    setLocalRadioEnabled,
    theme,
    setTheme,
    autoResumeBt,
    setAutoResumeBt,
    setShowEq,
    setShowHealth,
    setShowWifiSync,
  } = useSettings();
  const {
    library,
    loading,
    scanProgress,
    rescan,
    chooseFolder,
    selectFolderPath,
    exportBackup,
    importBackup,
  } = useLibrary();
  const update = useUpdate();

  const [suggested, setSuggested] = useState<string[]>([]);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [newExcluded, setNewExcluded] = useState("");
  const [closeToTray, setCloseToTrayState] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [backupText, setBackupText] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [confirmUnlock, setConfirmUnlock] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!showSettings) return;
    setStatusMsg(null);
    void api.listSuggestedFolders().then(setSuggested).catch(() => setSuggested([]));
    void api.getExcludedFolders().then(setExcluded).catch(() => setExcluded([]));
    if (!isAndroid()) {
      void api.getCloseToTray().then(setCloseToTrayState).catch(() => {});
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowSettings(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showSettings]);

  const addExcludedFolder = async () => {
    const clean = newExcluded.trim();
    if (!clean || excluded.includes(clean)) return;
    const next = [...excluded, clean];
    setExcluded(next);
    setNewExcluded("");
    await api.setExcludedFolders(next).catch(() => {});
  };

  const removeExcludedFolder = async (folder: string) => {
    const next = excluded.filter((f) => f !== folder);
    setExcluded(next);
    await api.setExcludedFolders(next).catch(() => {});
  };

  const toggleCloseToTray = async () => {
    const next = !closeToTray;
    setCloseToTrayState(next);
    await api.setCloseToTray(next).catch(() => {});
  };

  if (!showSettings) return null;

  const progressText =
    loading && scanProgress && scanProgress.total > 0
      ? `Escaneando ${scanProgress.current} de ${scanProgress.total}…`
      : loading
        ? "Buscando…"
        : "Buscar canciones nuevas";

  const handleExport = async () => {
    setStatusMsg(null);
    const json = await exportBackup();
    if (!json) return;
    try {
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "respaldo-reproductor.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatusMsg("Respaldo descargado (respaldo-reproductor.json).");
    } catch {
      // Fallback: copy to clipboard
      await navigator.clipboard?.writeText(json).catch(() => {});
      setBackupText(json);
      setShowPaste(true);
      setStatusMsg("Respaldo listo abajo (y copiado si tu navegador lo permite).");
    }
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const text = await file.text();
    const summary = await importBackup(text);
    if (summary) {
      setStatusMsg(
        `Importado: ${summary.matchedTracks} canciones y ${summary.importedPlaylists} playlists.`
      );
    }
  };

  const handlePasteImport = async () => {
    if (!backupText.trim()) return;
    const summary = await importBackup(backupText.trim());
    if (summary) {
      setBackupText("");
      setShowPaste(false);
      setStatusMsg(
        `Importado: ${summary.matchedTracks} canciones y ${summary.importedPlaylists} playlists.`
      );
    }
  };

  const toggleGift = () => {
    if (giftMode) setConfirmUnlock(true);
    else setGiftMode(true);
  };

  return createPortal(
    <div className="modal-backdrop" onClick={() => setShowSettings(false)}>
      <div
        className="modal-box settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header-row">
          <h3 id="settings-title" className="modal-icon-title">
            <IconSettings /> Ajustes
          </h3>
          <button className="sheet-close" onClick={() => setShowSettings(false)} aria-label="Cerrar ajustes">
            <IconX />
          </button>
        </div>

        <div className="settings-section">
          <div className="settings-label">Tema visual</div>
          <div className="helio-theme-grid">
            {HELIO_THEMES.map((t) => (
              <button
                key={t.id}
                className={`helio-theme-card${theme === t.id ? " active" : ""}`}
                onClick={() => setTheme(t.id)}
              >
                <span className="helio-theme-swatch" style={{ background: t.swatch }} />
                <strong>{t.label}</strong>
                <small>{t.desc}</small>
              </button>
            ))}
          </div>
        </div>

        <div className="settings-section">
          <div className="settings-label">Herramientas</div>
          <div className="settings-btn-row">
            <button className="settings-btn" onClick={() => { setShowSettings(false); setShowEq(true); }}>
              <IconSliders /> <span>Ecualizador</span>
            </button>
            <button className="settings-btn" onClick={() => { setShowSettings(false); setShowHealth(true); }}>
              <IconShield /> <span>Salud</span>
            </button>
            <button className="settings-btn" onClick={() => { setShowSettings(false); setShowWifiSync(true); }}>
              <IconWifi /> <span>Wi-Fi Sync</span>
            </button>
          </div>
        </div>

        <div className="settings-section">
          <button className="settings-toggle" onClick={() => setSnowEnabled(!snowEnabled)} aria-pressed={snowEnabled}>
            <span className="settings-toggle-info">
              <IconSnowflake />
              <span>
                <strong>Nieve decorativa</strong>
                <small>Desactívala si quieres ahorrar batería</small>
              </span>
            </span>
            <span className={`toggle-pill${snowEnabled ? " on" : ""}`} aria-hidden="true" />
          </button>

          <button className="settings-toggle" onClick={toggleGift} aria-pressed={giftMode}>
            <span className="settings-toggle-info">
              {giftMode ? <IconLock /> : <IconUnlock />}
              <span>
                <strong>Modo regalo</strong>
                <small>Oculta editar y borrar dedicatorias</small>
              </span>
            </span>
            <span className={`toggle-pill${giftMode ? " on" : ""}`} aria-hidden="true" />
          </button>

          <button className="settings-toggle" onClick={() => setDynamicColorEnabled(!dynamicColorEnabled)} aria-pressed={dynamicColorEnabled}>
            <span className="settings-toggle-info">
              <IconSparkles />
              <span>
                <strong>Color ambiental dinámico</strong>
                <small>Tiñe el vinilo y mini-player según la portada</small>
              </span>
            </span>
            <span className={`toggle-pill${dynamicColorEnabled ? " on" : ""}`} aria-hidden="true" />
          </button>

          <button className="settings-toggle" onClick={() => setVisualizerEnabled(!visualizerEnabled)} aria-pressed={visualizerEnabled}>
            <span className="settings-toggle-info">
              <IconSparkles />
              <span>
                <strong>Visualizador de espectro</strong>
                <small>Aro reactivo alrededor del disco girasol</small>
              </span>
            </span>
            <span className={`toggle-pill${visualizerEnabled ? " on" : ""}`} aria-hidden="true" />
          </button>

          <button className="settings-toggle" onClick={() => setLocalRadioEnabled(!localRadioEnabled)} aria-pressed={localRadioEnabled}>
            <span className="settings-toggle-info">
              <IconRadio />
              <span>
                <strong>Radio local automática</strong>
                <small>Continúa con canciones afines al terminar la cola</small>
              </span>
            </span>
            <span className={`toggle-pill${localRadioEnabled ? " on" : ""}`} aria-hidden="true" />
          </button>

          {isAndroid() ? (
            <button className="settings-toggle" onClick={() => setAutoResumeBt(!autoResumeBt)} aria-pressed={autoResumeBt}>
              <span className="settings-toggle-info">
                <IconSparkles />
                <span>
                  <strong>Reanudar con Bluetooth</strong>
                  <small>Continúa la música al conectar tus audífonos</small>
                </span>
              </span>
              <span className={`toggle-pill${autoResumeBt ? " on" : ""}`} aria-hidden="true" />
            </button>
          ) : (
            <button className="settings-toggle" onClick={() => void toggleCloseToTray()} aria-pressed={closeToTray}>
              <span className="settings-toggle-info">
                <IconSettings />
                <span>
                  <strong>Minimizar a la bandeja (System Tray)</strong>
                  <small>Al cerrar con X sigue sonando junto al reloj</small>
                </span>
              </span>
              <span className={`toggle-pill${closeToTray ? " on" : ""}`} aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="settings-section">
          <div className="settings-label">Carpetas excluidas al escanear</div>
          <div className="excluded-add-row">
            <input
              value={newExcluded}
              onChange={(e) => setNewExcluded(e.target.value)}
              placeholder="Ej: WhatsApp Audio, Grabaciones…"
              onKeyDown={(e) => {
                if (e.key === "Enter") void addExcludedFolder();
              }}
            />
            <button className="settings-btn" onClick={() => void addExcludedFolder()}>
              <IconPlus width={14} height={14} /> Añadir
            </button>
          </div>
          {excluded.length > 0 && (
            <div className="excluded-list">
              {excluded.map((f) => (
                <span key={f} className="excluded-chip">
                  <span>{f}</span>
                  <button onClick={() => void removeExcludedFolder(f)} aria-label={`Quitar ${f}`}>
                    <IconTrash width={12} height={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="settings-section">
          <div className="settings-label">Biblioteca</div>
          {library?.folder && <div className="settings-path" title={library.folder}>{library.folder}</div>}
          <div className="settings-btn-row">
            <button className="settings-btn" onClick={() => void rescan()} disabled={loading}>
              <IconRefresh /> <span>{progressText}</span>
            </button>
            <button className="settings-btn" onClick={() => void chooseFolder()} disabled={loading}>
              <IconFolderOpen /> <span>Cambiar carpeta</span>
            </button>
          </div>
          {suggested.length > 0 && (
            <div className="suggested-list">
              {suggested.map((p) => (
                <button
                  key={p}
                  className="suggested-item"
                  disabled={loading || p === library?.folder}
                  onClick={() => void selectFolderPath(p)}
                >
                  {p}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="settings-section">
          <div className="settings-label">Respaldo de dedicatorias y playlists</div>
          <div className="settings-btn-row">
            <button className="settings-btn" onClick={() => void handleExport()}>
              <IconDownload /> <span>Exportar JSON</span>
            </button>
            <button className="settings-btn" onClick={() => fileRef.current?.click()}>
              <IconUpload /> <span>Importar JSON</span>
            </button>
            <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => void handleFileImport(e)} />
          </div>
          <button className="settings-link" onClick={() => setShowPaste(!showPaste)}>
            {showPaste ? "Ocultar cuadro de texto" : "Pegar respaldo manualmente"}
          </button>
          {showPaste && (
            <div className="settings-paste">
              <textarea
                rows={4}
                value={backupText}
                onChange={(e) => setBackupText(e.target.value)}
                placeholder="Pega aquí el contenido del archivo respaldo-reproductor.json…"
              />
              <button className="btn-primary" onClick={() => void handlePasteImport()}>
                Aplicar respaldo
              </button>
            </div>
          )}
          {statusMsg && <p className="settings-status">{statusMsg}</p>}
        </div>

        <div className="settings-section">
          <div className="settings-label">Acerca de y actualizaciones</div>
          <div className="settings-version-line">
            <span>Helio v{update.currentVersion}</span>
            <span className="settings-repo">{update.repo}</span>
          </div>
          {update.supported && (
            <>
              <div className="settings-btn-row">
                <button
                  className="settings-btn"
                  disabled={update.checking || update.downloading}
                  onClick={() => void update.checkForUpdates(true)}
                >
                  <IconRefresh />{" "}
                  <span>{update.checking ? "Buscando…" : "Buscar actualizaciones"}</span>
                </button>
                {update.updateInfo?.available && (
                  <button
                    className="btn-primary settings-install-btn"
                    disabled={update.downloading}
                    onClick={() => void update.installUpdate()}
                  >
                    <IconDownload />{" "}
                    <span>
                      {update.downloading
                        ? update.downloadProgress !== null
                          ? `Descargando ${update.downloadProgress}%`
                          : "Descargando…"
                        : `Instalar v${update.updateInfo.latestVersion}`}
                    </span>
                  </button>
                )}
              </div>
              {update.statusMessage && (
                <p className="settings-status">{update.statusMessage}</p>
              )}
            </>
          )}
        </div>
      </div>

      {confirmUnlock && (
        <Modal
          title="Desactivar modo regalo"
          message="Volverán a mostrarse los botones para editar y borrar dedicatorias."
          confirmLabel="Desactivar"
          onConfirm={() => {
            setGiftMode(false);
            setConfirmUnlock(false);
          }}
          onCancel={() => setConfirmUnlock(false)}
        />
      )}
    </div>,
    document.body
  );
}
