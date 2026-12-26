import { useEffect, useState } from "react";
import { api, isAndroid } from "../api";
import { useLibrary } from "../context/LibraryContext";
import { nativeAndroid } from "../nativeAndroid";
import { IconFolder, IconLock } from "../Icons";

export default function WelcomeScreen() {
  const { chooseFolder, selectFolderPath, loading, error, scanProgress } = useLibrary();
  const android = isAndroid();
  const [permGranted, setPermGranted] = useState(!android);
  const [suggested, setSuggested] = useState<string[]>([]);

  useEffect(() => {
    if (!android) return;
    let active = true;
    const refresh = async () => {
      try {
        const status = await nativeAndroid.checkStoragePermission();
        if (!active) return;
        setPermGranted(status.granted);
        if (status.granted) {
          const folders = await api.listSuggestedFolders();
          if (active) setSuggested(folders);
        }
      } catch {
        // ignore if plugin unavailable
      }
    };
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [android]);

  const requestPerm = async () => {
    try {
      const status = await nativeAndroid.requestStoragePermission();
      setPermGranted(status.granted);
      if (status.granted) {
        setSuggested(await api.listSuggestedFolders());
      }
    } catch {
      // ignore
    }
  };

  if (loading) {
    const progressLabel =
      scanProgress && scanProgress.total > 0
        ? `Escaneando ${scanProgress.current} de ${scanProgress.total} canciones…`
        : "Preparando tu biblioteca.";
    return (
      <div className="welcome">
        <div className="welcome-icon">
          <IconFolder />
        </div>
        <h1>Cargando...</h1>
        <p>{progressLabel}</p>
        {scanProgress && scanProgress.total > 0 && (
          <div className="welcome-progress">
            <div
              className="welcome-progress-fill"
              style={{ width: `${Math.round((scanProgress.current / scanProgress.total) * 100)}%` }}
            />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="welcome">
      <div className="welcome-icon" style={error ? { color: "var(--error)" } : undefined}>
        <IconFolder />
      </div>
      <h1>{error ? "Algo salió mal" : "Hola"}</h1>
      {error && <p className="state-error">{error}</p>}
      <p>
        Este reproductor es un regalo hecho con cariño.
        {android && !permGranted
          ? " Primero permite el acceso a los archivos del teléfono para encontrar tu carpeta de música."
          : " Para empezar, elige la carpeta donde guardas tu música."}
      </p>

      {android && !permGranted && (
        <button className="btn-primary" onClick={() => void requestPerm()}>
          <IconLock /> Permitir acceso a archivos
        </button>
      )}

      {(!android || permGranted) && (
        <>
          {suggested.length > 0 && (
            <div className="welcome-suggested">
              <div className="welcome-suggested-title">Carpetas encontradas</div>
              {suggested.map((folder) => (
                <button
                  key={folder}
                  className="welcome-folder-btn"
                  onClick={() => void selectFolderPath(folder)}
                >
                  <IconFolder /> <span>{folder}</span>
                </button>
              ))}
            </div>
          )}
          <button className="btn-primary" onClick={() => void chooseFolder()}>
            <IconFolder /> Elegir carpeta de música
          </button>
        </>
      )}
    </div>
  );
}
