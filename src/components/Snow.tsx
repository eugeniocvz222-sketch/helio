import type { CSSProperties } from "react";
import { useSettings } from "../context/SettingsContext";

// Se calcula una vez para que la nieve no salte cuando la pantalla se vuelve a pintar.
const FLAKES = Array.from({ length: 45 }, () => {
  const size = 2 + Math.random() * 4;
  const seconds = 22 + Math.random() * 26;
  return {
    left: `${Math.random() * 100}%`,
    width: size,
    height: size,
    opacity: 0.14 + Math.random() * 0.24,
    animationDuration: `${seconds}s`,
    animationDelay: `${-Math.random() * seconds}s`,
    "--drift": `${Math.random() * 80 - 40}px`,
    "--rest": `${Math.random() * 100}%`,
  } as CSSProperties;
});

/** Nieve decorativa detrás del contenido. */
export default function Snow() {
  const { snowEnabled, isMobile } = useSettings();
  if (!snowEnabled) return null;
  const list = isMobile ? FLAKES.slice(0, 16) : FLAKES;

  return (
    <div className="snow" aria-hidden="true">
      {list.map((style, i) => (
        <span key={i} style={style} />
      ))}
    </div>
  );
}
