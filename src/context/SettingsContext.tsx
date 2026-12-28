import { createContext, useContext, useEffect, useState } from "react";
import type { EqSettings, HelioTheme } from "../types";

const STORAGE_KEY = "reproductor-settings";

export const DEFAULT_EQ: EqSettings = {
  enabled: false,
  bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bassBoost: 0,
  speed: 1.0,
  pitchPreserve: true,
  slowedReverb: false,
  crossfadeSecs: 0,
  replayGainEnabled: true,
};

interface PersistedSettings {
  snowEnabled: boolean;
  giftMode: boolean;
  visualizerEnabled: boolean;
  localRadioEnabled: boolean;
  dynamicColorEnabled: boolean;
  theme: HelioTheme;
  eq: EqSettings;
  autoResumeBt: boolean;
}

interface SettingsCtx extends PersistedSettings {
  isMobile: boolean;
  showSettings: boolean;
  setShowSettings: (v: boolean) => void;
  showSleepTimer: boolean;
  setShowSleepTimer: (v: boolean) => void;
  showDriveMode: boolean;
  setShowDriveMode: (v: boolean) => void;
  showKaraoke: boolean;
  setShowKaraoke: (v: boolean) => void;
  showEq: boolean;
  setShowEq: (v: boolean) => void;
  showHealth: boolean;
  setShowHealth: (v: boolean) => void;
  showWifiSync: boolean;
  setShowWifiSync: (v: boolean) => void;
  editMetadataTrackId: number | null;
  setEditMetadataTrackId: (id: number | null) => void;
  infoTrackId: number | null;
  setInfoTrackId: (id: number | null) => void;
  bookletTrackId: number | null;
  setBookletTrackId: (id: number | null) => void;
  moodTrackId: number | null;
  setMoodTrackId: (id: number | null) => void;
  lyricsCardTrackId: number | null;
  setLyricsCardTrackId: (id: number | null) => void;
  setSnowEnabled: (v: boolean) => void;
  setGiftMode: (v: boolean) => void;
  setVisualizerEnabled: (v: boolean) => void;
  setLocalRadioEnabled: (v: boolean) => void;
  setDynamicColorEnabled: (v: boolean) => void;
  setTheme: (theme: HelioTheme) => void;
  updateEq: (patch: Partial<EqSettings>) => void;
  setAutoResumeBt: (v: boolean) => void;
}

const Ctx = createContext<SettingsCtx | null>(null);

function detectMobile(): boolean {
  return typeof window !== "undefined" ? window.matchMedia("(max-width: 720px)").matches : false;
}

const VALID_THEMES = new Set<HelioTheme>(["girasoles", "amoled", "ocre", "cristal"]);

function loadSettings(): PersistedSettings {
  const mobile = detectMobile();
  const defaults: PersistedSettings = {
    snowEnabled: true,
    giftMode: false,
    visualizerEnabled: !mobile,
    localRadioEnabled: true,
    dynamicColorEnabled: true,
    theme: "girasoles",
    eq: DEFAULT_EQ,
    autoResumeBt: false,
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedSettings>;
      const theme = parsed.theme && VALID_THEMES.has(parsed.theme) ? parsed.theme : defaults.theme;
      const eq: EqSettings = {
        ...DEFAULT_EQ,
        ...(parsed.eq ?? {}),
        bands:
          Array.isArray(parsed.eq?.bands) && parsed.eq.bands.length === 10
            ? parsed.eq.bands
            : [...DEFAULT_EQ.bands],
      };
      return {
        snowEnabled: typeof parsed.snowEnabled === "boolean" ? parsed.snowEnabled : defaults.snowEnabled,
        giftMode: typeof parsed.giftMode === "boolean" ? parsed.giftMode : defaults.giftMode,
        visualizerEnabled:
          typeof parsed.visualizerEnabled === "boolean"
            ? parsed.visualizerEnabled
            : defaults.visualizerEnabled,
        localRadioEnabled:
          typeof parsed.localRadioEnabled === "boolean"
            ? parsed.localRadioEnabled
            : defaults.localRadioEnabled,
        dynamicColorEnabled:
          typeof parsed.dynamicColorEnabled === "boolean"
            ? parsed.dynamicColorEnabled
            : defaults.dynamicColorEnabled,
        theme,
        eq,
        autoResumeBt:
          typeof parsed.autoResumeBt === "boolean" ? parsed.autoResumeBt : defaults.autoResumeBt,
      };
    }
  } catch {
    // ignore corrupt localStorage
  }
  return defaults;
}

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<PersistedSettings>(loadSettings);
  const [showSettings, setShowSettings] = useState(false);
  const [showSleepTimer, setShowSleepTimer] = useState(false);
  const [showDriveMode, setShowDriveMode] = useState(false);
  const [showKaraoke, setShowKaraoke] = useState(false);
  const [showEq, setShowEq] = useState(false);
  const [showHealth, setShowHealth] = useState(false);
  const [showWifiSync, setShowWifiSync] = useState(false);
  const [editMetadataTrackId, setEditMetadataTrackId] = useState<number | null>(null);
  const [infoTrackId, setInfoTrackId] = useState<number | null>(null);
  const [bookletTrackId, setBookletTrackId] = useState<number | null>(null);
  const [moodTrackId, setMoodTrackId] = useState<number | null>(null);
  const [lyricsCardTrackId, setLyricsCardTrackId] = useState<number | null>(null);
  const [isMobile, setIsMobile] = useState(detectMobile);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 720px)");
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", settings.theme);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore storage quota errors
    }
  }, [settings]);

  const setSnowEnabled = (snowEnabled: boolean) => setSettings((s) => ({ ...s, snowEnabled }));
  const setGiftMode = (giftMode: boolean) => setSettings((s) => ({ ...s, giftMode }));
  const setVisualizerEnabled = (visualizerEnabled: boolean) =>
    setSettings((s) => ({ ...s, visualizerEnabled }));
  const setLocalRadioEnabled = (localRadioEnabled: boolean) =>
    setSettings((s) => ({ ...s, localRadioEnabled }));
  const setDynamicColorEnabled = (dynamicColorEnabled: boolean) =>
    setSettings((s) => ({ ...s, dynamicColorEnabled }));
  const setTheme = (theme: HelioTheme) => setSettings((s) => ({ ...s, theme }));
  const updateEq = (patch: Partial<EqSettings>) =>
    setSettings((s) => ({ ...s, eq: { ...s.eq, ...patch } }));
  const setAutoResumeBt = (autoResumeBt: boolean) =>
    setSettings((s) => ({ ...s, autoResumeBt }));

  return (
    <Ctx.Provider
      value={{
        ...settings,
        isMobile,
        showSettings,
        setShowSettings,
        showSleepTimer,
        setShowSleepTimer,
        showDriveMode,
        setShowDriveMode,
        showKaraoke,
        setShowKaraoke,
        showEq,
        setShowEq,
        showHealth,
        setShowHealth,
        showWifiSync,
        setShowWifiSync,
        editMetadataTrackId,
        setEditMetadataTrackId,
        infoTrackId,
        setInfoTrackId,
        bookletTrackId,
        setBookletTrackId,
        moodTrackId,
        setMoodTrackId,
        lyricsCardTrackId,
        setLyricsCardTrackId,
        setSnowEnabled,
        setGiftMode,
        setVisualizerEnabled,
        setLocalRadioEnabled,
        setDynamicColorEnabled,
        setTheme,
        updateEq,
        setAutoResumeBt,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useSettings(): SettingsCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useSettings must be used inside SettingsProvider");
  return ctx;
}
