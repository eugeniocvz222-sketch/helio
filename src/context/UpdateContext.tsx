import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { isAndroid } from "../api";
import { nativeAndroid, type NativeUpdateInfo } from "../nativeAndroid";

const LAST_CHECK_KEY = "helio-last-update-check";
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_REPO = "eugeniocvz222-sketch/helio";

interface UpdateCtx {
  supported: boolean;
  repo: string;
  currentVersion: string;
  updateInfo: NativeUpdateInfo | null;
  checking: boolean;
  downloading: boolean;
  downloadProgress: number | null;
  statusMessage: string | null;
  needsPermission: boolean;
  dismissed: boolean;
  dismiss: () => void;
  checkForUpdates: (manual: boolean) => Promise<void>;
  installUpdate: () => Promise<void>;
}

const Ctx = createContext<UpdateCtx | null>(null);

export function UpdateProvider({ children }: { children: React.ReactNode }) {
  const supported = isAndroid();
  const [repo, setRepo] = useState(DEFAULT_REPO);
  const [currentVersion, setCurrentVersion] = useState("0.1.0");
  const [updateInfo, setUpdateInfo] = useState<NativeUpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [needsPermission, setNeedsPermission] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  const checkForUpdates = useCallback(
    async (manual: boolean) => {
      if (!supported) return;
      setChecking(true);
      if (manual) setStatusMessage(null);
      try {
        const info = await nativeAndroid.checkUpdate();
        setUpdateInfo(info);
        setCurrentVersion(info.currentVersion);
        setNeedsPermission(false);
        try {
          localStorage.setItem(LAST_CHECK_KEY, String(Date.now()));
        } catch {
          // ignore storage errors
        }
        if (info.available) {
          setDismissed(false);
          if (manual) setStatusMessage(`Nueva versión v${info.latestVersion} disponible.`);
        } else if (manual) {
          if (info.noReleasesYet) {
            setStatusMessage("Aún no hay versiones publicadas en GitHub Releases.");
          } else {
            setStatusMessage("Ya tienes la versión más reciente.");
          }
        }
      } catch (e) {
        if (manual) {
          setStatusMessage(e instanceof Error ? e.message : String(e));
        }
      } finally {
        setChecking(false);
      }
    },
    [supported]
  );

  const installUpdate = useCallback(async () => {
    if (!supported || !updateInfo?.apkUrl) return;
    setDownloading(true);
    setDownloadProgress(0);
    setNeedsPermission(false);
    setStatusMessage("Descargando actualización…");
    try {
      const res = await nativeAndroid.downloadAndInstallUpdate(updateInfo.apkUrl);
      if (res.status === "needs_install_permission") {
        setNeedsPermission(true);
        setStatusMessage(
          "Permite instalar apps desde Helio en Ajustes y vuelve a tocar Actualizar."
        );
      } else {
        setStatusMessage("Abriendo instalador de Android…");
      }
    } catch (e) {
      setStatusMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setDownloading(false);
      setDownloadProgress(null);
    }
  }, [supported, updateInfo]);

  useEffect(() => {
    if (!supported) return;
    void nativeAndroid
      .getAppVersion()
      .then((v) => {
        setCurrentVersion(v.versionName);
        if (v.repo) setRepo(v.repo);
      })
      .catch(() => {});

    const unsub = nativeAndroid.onUpdateProgress((p) => {
      if (p.percent >= 0) setDownloadProgress(p.percent);
      else setDownloadProgress(null);
    });

    const timer = window.setTimeout(() => {
      let last = 0;
      try {
        last = Number(localStorage.getItem(LAST_CHECK_KEY) ?? "0");
      } catch {
        last = 0;
      }
      if (Date.now() - last >= CHECK_INTERVAL_MS) {
        void checkForUpdates(false);
      }
    }, 3000);

    return () => {
      unsub();
      window.clearTimeout(timer);
    };
  }, [supported, checkForUpdates]);

  return (
    <Ctx.Provider
      value={{
        supported,
        repo,
        currentVersion,
        updateInfo,
        checking,
        downloading,
        downloadProgress,
        statusMessage,
        needsPermission,
        dismissed,
        dismiss: () => setDismissed(true),
        checkForUpdates,
        installUpdate,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useUpdate(): UpdateCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useUpdate must be used inside UpdateProvider");
  return ctx;
}
