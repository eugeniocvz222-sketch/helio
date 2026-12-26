import { api } from "../api";
import { usePlayer } from "../context/PlayerContext";
import DefaultCover from "./DefaultCover";
import Snow from "./Snow";
import { Petals } from "./Sunflower";
import { IconX } from "../Icons";

export default function VinylMode() {
  const { currentTrack: track, isPlaying, setShowVinyl, showVinyl } = usePlayer();
  if (!showVinyl || !track) return null;

  return (
    <div className="vinyl-view">
      <Snow />
      <button className="vinyl-close" onClick={() => setShowVinyl(false)} aria-label="Salir del modo vinilo">
        <IconX />
      </button>
      <div className={`vinyl-disc-wrap${isPlaying ? " playing" : ""}`}>
        <div className="vinyl-spin">
          <svg className="vinyl-petals" viewBox="-72 -72 144 144" aria-hidden="true">
            <Petals count={18} inner={42} outer={71} width={6.5} />
          </svg>
          <div className="vinyl-disc">
            <div className="vinyl-label">
              {track.coverPath ? <img src={api.fileUrl(track.coverPath)} alt="" /> : <DefaultCover name={track.album} />}
            </div>
          </div>
        </div>
        <div className="vinyl-arm" />
      </div>
      <div className="vinyl-info">
        <h3>{track.title}</h3>
        <p>{track.artist} — {track.album}</p>
      </div>
      {track.dedication && <div className="vinyl-dedication">{track.dedication}</div>}
    </div>
  );
}
