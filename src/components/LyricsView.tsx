import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { useLibrary } from "../context/LibraryContext";
import { usePlayer } from "../context/PlayerContext";
import { usePlayerTime } from "../context/PlayerTimeContext";
import { useSettings } from "../context/SettingsContext";
import { IconDownload, IconMaximize, IconShare } from "../Icons";
import { parseLrc } from "../utils";

interface Props {
  trackId: number;
}

export default function LyricsView({ trackId }: Props) {
  const { seek } = usePlayer();
  const { getTrack } = useLibrary();
  const { setShowKaraoke, setLyricsCardTrackId } = useSettings();
  const { currentTime } = usePlayerTime();
  const [raw, setRaw] = useState<string | null>(null);
  const [loadedId, setLoadedId] = useState<number | null>(null);
  const [fetchingLrc, setFetchingLrc] = useState(false);
  const [fetchMsg, setFetchMsg] = useState<string | null>(null);
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const track = getTrack(trackId);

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

  const downloadFromLrclib = async () => {
    if (!track || fetchingLrc) return;
    setFetchingLrc(true);
    setFetchMsg(null);
    try {
      const params = new URLSearchParams({
        track_name: track.title,
        artist_name: track.artist,
      });
      if (track.album) params.set("album_name", track.album);
      if (track.durationSecs > 0) params.set("duration", String(Math.round(track.durationSecs)));
      const res = await fetch(`https://lrclib.net/api/get?${params.toString()}`);
      if (!res.ok) {
        setFetchMsg("No se encontró en LRCLIB.");
        return;
      }
      const data = (await res.json()) as { syncedLyrics?: string | null; plainLyrics?: string | null };
      const text = data.syncedLyrics || data.plainLyrics;
      if (!text) {
        setFetchMsg("No se encontró en LRCLIB.");
        return;
      }
      await api.saveLyrics(track.id, text);
      setRaw(text);
      setFetchMsg("Letra guardada en tu carpeta (.lrc).");
    } catch {
      setFetchMsg("Sin conexión o error consultando LRCLIB.");
    } finally {
      setFetchingLrc(false);
    }
  };

  if (loadedId !== trackId) {
    return <div className="lyrics-empty">Buscando letra…</div>;
  }

  if (!parsed || parsed.lines.length === 0) {
    return (
      <div className="lyrics-empty">
        <p>No se encontró letra para esta canción.</p>
        <p className="lyrics-hint">Coloca un archivo .lrc o .txt junto al audio o descárgala en 1 clic:</p>
        <button
          className="btn-primary"
          disabled={fetchingLrc || !track}
          onClick={() => void downloadFromLrclib()}
          style={{ marginTop: 12 }}
        >
          <IconDownload width={15} height={15} />{" "}
          {fetchingLrc ? "Buscando en LRCLIB…" : "Descargar letra (.lrc)"}
        </button>
        {fetchMsg && <p className="lyrics-hint" style={{ marginTop: 8 }}>{fetchMsg}</p>}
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
