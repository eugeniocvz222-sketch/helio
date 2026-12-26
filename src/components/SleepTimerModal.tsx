import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { usePlayer } from "../context/PlayerContext";
import { useSettings } from "../context/SettingsContext";
import { formatCountdown } from "../utils";
import { IconMoon, IconX } from "../Icons";

export default function SleepTimerModal() {
  const { showSleepTimer, setShowSleepTimer } = useSettings();
  const { sleepTimer, setSleepTimer } = usePlayer();
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!showSleepTimer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowSleepTimer(false);
    };
    document.addEventListener("keydown", onKey);
    const id = sleepTimer.mode === "timed" ? window.setInterval(() => setNow(Date.now()), 1000) : undefined;
    return () => {
      document.removeEventListener("keydown", onKey);
      if (id !== undefined) window.clearInterval(id);
    };
  }, [showSleepTimer, sleepTimer.mode, setShowSleepTimer]);

  if (!showSleepTimer) return null;

  const remaining =
    sleepTimer.mode === "timed" && sleepTimer.endsAt ? Math.max(0, sleepTimer.endsAt - now) : 0;

  const pick = (mode: "off" | "timed" | "end_of_track", minutes?: number) => {
    setSleepTimer(mode, minutes);
    setShowSleepTimer(false);
  };

  return createPortal(
    <div className="modal-backdrop" onClick={() => setShowSleepTimer(false)}>
      <div className="modal-box sleep-modal" role="dialog" aria-modal="true" aria-labelledby="sleep-title" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row">
          <h3 id="sleep-title" className="modal-icon-title">
            <IconMoon /> Temporizador de apagado
          </h3>
          <button className="sheet-close" onClick={() => setShowSleepTimer(false)} aria-label="Cerrar">
            <IconX />
          </button>
        </div>

        {sleepTimer.mode === "timed" && remaining > 0 && (
          <p className="sleep-active-info">Se pausará en {formatCountdown(remaining)}</p>
        )}
        {sleepTimer.mode === "end_of_track" && (
          <p className="sleep-active-info">Se pausará al terminar esta canción.</p>
        )}

        <div className="sleep-options">
          <button className={sleepTimer.mode === "timed" && remaining > 0 && remaining <= 16 * 60_000 ? "active" : ""} onClick={() => pick("timed", 15)}>
            15 minutos
          </button>
          <button className={sleepTimer.mode === "timed" && remaining > 16 * 60_000 && remaining <= 31 * 60_000 ? "active" : ""} onClick={() => pick("timed", 30)}>
            30 minutos
          </button>
          <button className={sleepTimer.mode === "timed" && remaining > 31 * 60_000 ? "active" : ""} onClick={() => pick("timed", 60)}>
            60 minutos
          </button>
          <button className={sleepTimer.mode === "end_of_track" ? "active" : ""} onClick={() => pick("end_of_track")}>
            Al terminar esta canción
          </button>
          {sleepTimer.mode !== "off" && (
            <button className="sleep-off" onClick={() => pick("off")}>
              Desactivar temporizador
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
