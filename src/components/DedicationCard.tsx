import { usePlayer } from "../context/PlayerContext";
import { IconHeart, IconX } from "../Icons";

/** Aparece al empezar una cancion con dedicatoria. En modo vinilo ya se ve bajo el disco. */
export default function DedicationCard() {
  const { currentTrack, showDedication, showVinyl, closeDedication } = usePlayer();
  if (!showDedication || showVinyl || !currentTrack?.dedication) return null;

  return (
    <aside className="dedication-card" key={currentTrack.id} aria-live="polite">
      <button className="ded-close" onClick={closeDedication} aria-label="Cerrar dedicatoria">
        <IconX />
      </button>
      <div className="ded-icon"><IconHeart filled /></div>
      <p className="ded-text">{currentTrack.dedication}</p>
      <p className="ded-source">{currentTrack.title}</p>
    </aside>
  );
}
