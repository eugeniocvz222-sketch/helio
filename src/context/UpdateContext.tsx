import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isAndroid } from "../api";
import {
  nativeAndroid,
  type NativeAppVersion,
  type NativeInstallResult,
  type NativeUpdateInfo,
  type NativeUpdateProgress,
} from "../nativeAndroid";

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
  const android = isAndroid();
  const supported = isTauri();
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
        const info = android
          ? await nativeAndroid.checkUpdate()
          : await invoke<NativeUpdateInfo>("desktop_check_update");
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
    [supported, android]
  );

  const installUpdate = useCallback(async () => {
    if (!supported || !updateInfo?.apkUrl) return;
    setDownloading(true);
    setDownloadProgress(0);
    setNeedsPermission(false);
    setStatusMessage("Descargando actualización…");
    try {
      const res = android
        ? await nativeAndroid.downloadAndInstallUpdate(updateInfo.apkUrl)
        : await invoke<NativeInstallResult & { status: string }>(
            "desktop_download_and_install_update",
            { url: updateInfo.apkUrl }
          );
      if (res.status === "needs_install_permission") {
        setNeedsPermission(true);
        setStatusMessage(
          "Permite instalar apps desde Helio en Ajustes y vuelve a tocar Actualizar."
        );
      } else if (res.status === "restarting") {
        setStatusMessage("Reiniciando Helio con la nueva versión…");
      } else {
        setStatusMessage(
          android
            ? "Abriendo instalador de Android…"
            : "Abriendo la nueva versión de Helio…"
        );
      }
    } catch (e) {
      setStatusMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setDownloading(false);
      setDownloadProgress(null);
    }
  }, [supported, android, updateInfo]);

  useEffect(() => {
    if (!supported) return;
    const versionPromise = android
      ? nativeAndroid.getAppVersion()
      : invoke<NativeAppVersion>("desktop_get_app_version");

    void versionPromise
      .then((v) => {
        setCurrentVersion(v.versionName);
        if (v.repo) setRepo(v.repo);
      })
      .catch(() => {});

    let unsub: (() => void) | undefined;
    if (android) {
      unsub = nativeAndroid.onUpdateProgress((p) => {
        if (p.percent >= 0) setDownloadProgress(p.percent);
        else setDownloadProgress(null);
      });
    } else {
      let active = true;
      void listen<NativeUpdateProgress>("update-progress", (ev) => {
        if (!active) return;
        const p = ev.payload;
        if (p.percent >= 0) setDownloadProgress(p.percent);
        else setDownloadProgress(null);
      }).then((fn) => {
        if (active) unsub = fn;
        else fn();
      });
      const prevCleanup = () => {
        active = false;
        unsub?.();
      };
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
        prevCleanup();
        window.clearTimeout(timer);
      };
    }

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
      unsub?.();
      window.clearTimeout(timer);
    };
  }, [supported, android, checkForUpdates]);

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
