import { invoke } from "@tauri-apps/api/core";
import type { SleepTimerMode } from "./types";

export interface NativeTrackItem {
  id: number;
  path: string;
  title: string;
  artist: string;
  album: string;
  coverPath: string | null;
}

export interface NativePlayerSnapshot {
  isPlaying: boolean;
  currentId: number | null;
  queueIndex: number;
  positionMs: number;
  durationMs: number;
  repeatMode: "off" | "all" | "one";
  sleepMode: SleepTimerMode;
  sleepEndsAt: number | null;
  error: string | null;
}

export interface NativeStorageStatus {
  granted: boolean;
  sdkInt: number;
}

export interface NativeFolderPickResult {
  path: string | null;
  cancelled: boolean;
}

export interface NativeAppVersion {
  versionName: string;
  versionCode: number;
  repo: string;
}

export interface NativeUpdateInfo {
  available: boolean;
  currentVersion: string;
  latestVersion: string;
  notes: string;
  apkUrl: string | null;
  apkSize: number;
  releaseUrl: string | null;
  noReleasesYet: boolean;
}

export interface NativeUpdateProgress {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
}

export interface NativeInstallResult {
  status: "installing" | "needs_install_permission" | "restarting";
}

export interface NativeSaveImageResult {
  path: string;
}

export const nativeAndroid = {
  setQueue: (payload: {
    tracks: NativeTrackItem[];
    startIndex: number;
    autoPlay: boolean;
    startPositionMs?: number;
  }) => invoke<void>("android_set_queue", { payload }),

  play: () => invoke<void>("android_play"),
  pause: () => invoke<void>("android_pause"),
  next: () => invoke<void>("android_next"),
  prev: () => invoke<void>("android_prev"),
  seek: (positionMs: number) => invoke<void>("android_seek", { positionMs: Math.max(0, Math.round(positionMs)) }),
  setRepeat: (mode: "off" | "all" | "one") => invoke<void>("android_set_repeat", { mode }),
  setSleepTimer: (mode: SleepTimerMode, minutes?: number) =>
    invoke<void>("android_set_sleep_timer", { mode, minutes: minutes ?? 0 }),
  setEqualizer: (enabled: boolean, bands: number[], bassBoost: number) =>
    invoke<void>("android_set_equalizer", {
      enabled,
      bands,
      bassBoost: Math.max(0, Math.min(1000, Math.round(bassBoost))),
    }),
  setPlaybackParams: (speed: number, pitch: number) =>
    invoke<void>("android_set_playback_params", {
      speed: Math.max(0.5, Math.min(2.0, speed)),
      pitch: Math.max(0.5, Math.min(2.0, pitch)),
    }),
  setAudioOptions: (replayGainLinear: number, crossfadeSecs: number, autoResumeBt: boolean) =>
    invoke<void>("android_set_audio_options", {
      replayGainLinear: Math.max(0.2, Math.min(2.0, replayGainLinear)),
      crossfadeSecs: Math.max(0, Math.min(12, Math.round(crossfadeSecs))),
      autoResumeBt,
    }),
  saveOrShareImage: (base64Png: string, filename: string, share: boolean) =>
    invoke<NativeSaveImageResult>("android_save_or_share_image", {
      base64Png,
      filename,
      share,
    }),
  getState: () => invoke<NativePlayerSnapshot>("android_get_state"),
  checkStoragePermission: () => invoke<NativeStorageStatus>("android_check_storage_permission"),
  requestStoragePermission: () => invoke<NativeStorageStatus>("android_request_storage_permission"),
  pickFolderTree: () => invoke<NativeFolderPickResult>("android_pick_folder_tree"),
  getAppVersion: () => invoke<NativeAppVersion>("android_get_app_version"),
  checkUpdate: () => invoke<NativeUpdateInfo>("android_check_update"),
  downloadAndInstallUpdate: (apkUrl: string) =>
    invoke<NativeInstallResult>("android_download_and_install_update", { apkUrl }),

  onState(cb: (snapshot: NativePlayerSnapshot) => void): () => void {
    const handler = (ev: Event) => {
      const custom = ev as CustomEvent<NativePlayerSnapshot>;
      if (custom.detail) cb(custom.detail);
    };
    window.addEventListener("reproductor-native-state", handler);
    return () => window.removeEventListener("reproductor-native-state", handler);
  },

  onUpdateProgress(cb: (progress: NativeUpdateProgress) => void): () => void {
    const handler = (ev: Event) => {
      const custom = ev as CustomEvent<NativeUpdateProgress>;
      if (custom.detail) cb(custom.detail);
    };
    window.addEventListener("reproductor-update-progress", handler);
    return () => window.removeEventListener("reproductor-update-progress", handler);
  },
};
