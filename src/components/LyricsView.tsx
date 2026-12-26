import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { usePlayer } from "../context/PlayerContext";
import { usePlayerTime } from "../context/PlayerTimeContext";
import { useSettings } from "../context/SettingsContext";
import { IconMaximize, IconShare } from "../Icons";
import { parseLrc } from "../utils";

interface Props {
  trackId: number;
}

export default function LyricsView({ trackId }: Props) {
  const { seek } = usePlayer();
  const { setShowKaraoke, setLyricsCardTrackId } = useSettings();
  const { currentTime } = usePlayerTime();
  const [raw, setRaw] = useState<string | null>(null);
  const [loadedId, setLoadedId] = useState<number | null>(null);
  const activeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let active = true;
    setRaw(null);
    setLoadedId(null);
    void api
      .getLyrics(trackId)
      .then((text) => {
        if (!active) return;
        setRaw(text);
        setLoadedId(trackId);
      })
      .catch(() => {
        if (!active) return;
        setRaw(null);
        setLoadedId(trackId);
      });
    return () => {
      active = false;
    };
  }, [trackId]);

  const parsed = useMemo(() => (raw ? parseLrc(raw) : null), [raw]);

  const activeIndex = useMemo(() => {
    if (!parsed || !parsed.synced) return -1;
    let idx = -1;
    for (let i = 0; i < parsed.lines.length; i++) {
      const t = parsed.lines[i].time;
      if (t !== null && t <= currentTime + 0.15) idx = i;
      else break;
    }
    return idx;
  }, [parsed, currentTime]);

  useEffect(() => {
    if (activeIndex >= 0 && activeRef.current) {
      activeRef.current.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [activeIndex]);

  if (loadedId !== trackId) {
    return <div className="lyrics-empty">Buscando letra…</div>;
  }

  if (!parsed || parsed.lines.length === 0) {
    return (
      <div className="lyrics-empty">
        <p>No se encontró letra para esta canción.</p>
        <p className="lyrics-hint">Coloca un archivo .lrc o .txt con el mismo nombre junto al audio.</p>
      </div>
    );
  }

  return (
    <div className="lyrics-panel-wrap">
      <div className="lyrics-toolbar">
        <button className="lyrics-tool-chip" onClick={() => setShowKaraoke(true)}>
          <IconMaximize width={14} height={14} /> Karaoke
        </button>
        <button className="lyrics-tool-chip" onClick={() => setLyricsCardTrackId(trackId)}>
          <IconShare width={14} height={14} /> Tarjeta
        </button>
      </div>
      <div className={`lyrics-scroll${parsed.synced ? " synced" : ""}`}>
        {parsed.lines.map((line, i) =>
          parsed.synced && line.time !== null ? (
            <button
              key={`${i}-${line.time}`}
              ref={i === activeIndex ? activeRef : null}
              className={`lyrics-line${i === activeIndex ? " active" : ""}`}
              onClick={() => seek(line.time!)}
            >
              {line.text || "♪"}
            </button>
          ) : (
            <p key={i} className={`lyrics-line plain${line.text === "" ? " gap" : ""}`}>
              {line.text}
            </p>
          )
        )}
      </div>
    </div>
  );
}
