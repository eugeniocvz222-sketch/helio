import { useLibrary } from "../context/LibraryContext";
import { IconFolder } from "../Icons";

export default function WelcomeScreen() {
  const { chooseFolder, loading, error } = useLibrary();

  if (loading) {
    return (
      <div className="welcome">
        <div className="welcome-icon">
          <IconFolder />
        </div>
        <h1>Cargando...</h1>
        <p>Preparando tu biblioteca.</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="welcome">
        <div className="welcome-icon" style={{ color: "var(--error)" }}>
          <IconFolder />
        </div>
        <h1>Algo salió mal</h1>
        <p className="state-error">{error}</p>
        <button className="btn-primary" onClick={chooseFolder}>
          <IconFolder /> Elegir carpeta de música
        </button>
      </div>
    );
  }

  return (
    <div className="welcome">
      <div className="welcome-icon">
        <IconFolder />
      </div>
      <h1>Hola</h1>
      <p>
        Este reproductor es un regalo hecho con cariño.
        Para empezar, elige la carpeta donde guardas tu música.
      </p>
      <button className="btn-primary" onClick={chooseFolder}>
        <IconFolder /> Elegir carpeta de música
      </button>
    </div>
  );
}
