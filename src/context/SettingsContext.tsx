import { createContext, useContext, useEffect, useState } from "react";

const STORAGE_KEY = "reproductor-settings";

interface PersistedSettings {
  snowEnabled: boolean;
  giftMode: boolean;
}

interface SettingsCtx extends PersistedSettings {
  isMobile: boolean;
  showSettings: boolean;
  setShowSettings: (v: boolean) => void;
  showSleepTimer: boolean;
  setShowSleepTimer: (v: boolean) => void;
  setSnowEnabled: (v: boolean) => void;
  setGiftMode: (v: boolean) => void;
}

const Ctx = createContext<SettingsCtx | null>(null);

function loadSettings(): PersistedSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedSettings>;
      return {
        snowEnabled: typeof parsed.snowEnabled === "boolean" ? parsed.snowEnabled : true,
        giftMode: typeof parsed.giftMode === "boolean" ? parsed.giftMode : false,
      };
    }
  } catch {
    // ignore corrupt localStorage
  }
  return { snowEnabled: true, giftMode: false };
}

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<PersistedSettings>(loadSettings);
  const [showSettings, setShowSettings] = useState(false);
  const [showSleepTimer, setShowSleepTimer] = useState(false);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 720px)").matches : false
  );

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 720px)");
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore storage quota errors
    }
  }, [settings]);

  const setSnowEnabled = (snowEnabled: boolean) => setSettings((s) => ({ ...s, snowEnabled }));
  const setGiftMode = (giftMode: boolean) => setSettings((s) => ({ ...s, giftMode }));

  return (
    <Ctx.Provider
      value={{
        ...settings,
        isMobile,
        showSettings,
        setShowSettings,
        showSleepTimer,
        setShowSleepTimer,
        setSnowEnabled,
        setGiftMode,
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
