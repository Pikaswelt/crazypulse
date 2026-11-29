import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  AppUpdateInfo,
  AppUpdateProgress,
  DownloadProgress,
  DownloadedMediaPayload,
} from '../types/game';

export interface DiscordPresencePayload {
  enabled: boolean;
  details: string;
  state: string;
  startTimestamp?: number;
  endTimestamp?: number;
}

interface ElectronBridge {
  platform?: string;
  arch?: string;
  downloadYouTube: (url: string) => Promise<DownloadedMediaPayload>;
  deleteSongMedia: (songId: string) => Promise<void>;
  readLibraryData: () => Promise<string | null>;
  writeLibraryData: (json: string) => Promise<void>;
  onDownloadProgress: (cb: (progress: DownloadProgress) => void) => () => void;
  getStorageInfo: () => Promise<{ totalBytes: number }>;
  toggleFullscreen: () => Promise<void>;
  setTitlebarDark?: (isDark: boolean) => Promise<void>;
  setGameplayActive?: (active: boolean) => Promise<void>;
  setDiscordPresence?: (payload: DiscordPresencePayload) => Promise<void>;
  checkForUpdates?: () => Promise<AppUpdateInfo | null>;
  installUpdateNow?: (updateInfo: AppUpdateInfo) => Promise<void>;
  deferUpdateNextStart?: (updateInfo: AppUpdateInfo) => Promise<void>;
  onUpdateAvailable?: (cb: (info: AppUpdateInfo) => void) => () => void;
  onUpdateProgress?: (cb: (progress: AppUpdateProgress) => void) => () => void;
}

interface CapacitorYouTubePlugin {
  downloadYouTube(options: { url: string }): Promise<DownloadedMediaPayload>;
  deleteSongMedia(options: { songId: string }): Promise<void>;
  getStorageInfo?: () => Promise<{ totalBytes: number }>;
  setKeepScreenOn?: (options: { enabled: boolean }) => Promise<void>;
  exitApp?: () => Promise<void>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (progress: DownloadProgress) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const YouTubeDownloaderNative = registerPlugin<CapacitorYouTubePlugin>('YouTubeDownloader');

declare global {
  interface Window {
    crazyPulseElectron?: ElectronBridge;
  }
}

export type PlatformKind = 'electron' | 'android' | 'web';

export function getPlatform(): PlatformKind {
  if (typeof window !== 'undefined' && window.crazyPulseElectron) {
    return 'electron';
  }
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    return 'android';
  }
  return 'web';
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;

  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const u = new URL(withProto);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtu.be') {
      const id = u.pathname.split('/').filter(Boolean)[0];
      if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) return id;
    }
    if (host.endsWith('youtube.com') || host === 'youtube-nocookie.com') {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = u.pathname.split('/').filter(Boolean);
      if (
        (parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') &&
        parts[1] &&
        /^[a-zA-Z0-9_-]{11}$/.test(parts[1])
      ) {
        return parts[1];
      }
    }
  } catch {
    // Fallback regex below
  }

  const fallback = trimmed.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([a-zA-Z0-9_-]{11})/);
  return fallback ? fallback[1] : null;
}

export function subscribeDownloadProgress(
  onProgress: (progress: DownloadProgress) => void
): () => void {
  const platform = getPlatform();
  if (platform === 'electron' && window.crazyPulseElectron) {
    return window.crazyPulseElectron.onDownloadProgress(onProgress);
  }
  if (platform === 'android') {
    let removeFn: (() => Promise<void>) | null = null;
    YouTubeDownloaderNative.addListener('downloadProgress', onProgress)
      .then((handle) => {
        removeFn = handle.remove;
      })
      .catch(() => {});
    return () => {
      if (removeFn) removeFn().catch(() => {});
    };
  }
  return () => {};
}

export async function downloadYouTubeMedia(
  url: string,
  onProgress?: (progress: DownloadProgress) => void
): Promise<DownloadedMediaPayload> {
  const platform = getPlatform();

  if (platform === 'electron' && window.crazyPulseElectron) {
    return window.crazyPulseElectron.downloadYouTube(url);
  }

  if (platform === 'android') {
    const result = await YouTubeDownloaderNative.downloadYouTube({ url });
    return {
      ...result,
      videoUrl: result.videoUrl.startsWith('http')
        ? result.videoUrl
        : Capacitor.convertFileSrc(result.videoUrl),
      thumbnailUrl:
        result.thumbnailUrl && !result.thumbnailUrl.startsWith('http')
          ? Capacitor.convertFileSrc(result.thumbnailUrl)
          : result.thumbnailUrl,
    };
  }

  if (onProgress) {
    onProgress({
      stage: 'error',
      percent: 0,
      message:
        'Direct YouTube download requires the Windows, Linux, Arch Linux, or Android app.',
    });
  }
  throw new Error(
    'Direct YouTube download works inside the CrazyPulse Desktop (Windows / Linux / Arch) or Android (.apk) app. In browser preview mode, you can drop a local MP4 file to test gameplay.'
  );
}

export async function toggleDesktopFullscreen(): Promise<void> {
  if (typeof window !== 'undefined' && window.crazyPulseElectron) {
    await window.crazyPulseElectron.toggleFullscreen().catch(() => {});
  }
}

let webWakeLock: { release: () => Promise<void> } | null = null;

export async function setGameplayKeepAwake(active: boolean): Promise<void> {
  const platform = getPlatform();
  if (platform === 'electron' && window.crazyPulseElectron?.setGameplayActive) {
    await window.crazyPulseElectron.setGameplayActive(active).catch(() => {});
    return;
  }
  if (platform === 'android') {
    await YouTubeDownloaderNative.setKeepScreenOn?.({ enabled: active }).catch(() => {});
    return;
  }
  if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
    try {
      if (active && !webWakeLock) {
        const wl = await (
          navigator as unknown as {
            wakeLock: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
          }
        ).wakeLock.request('screen');
        webWakeLock = wl;
      } else if (!active && webWakeLock) {
        await webWakeLock.release();
        webWakeLock = null;
      }
    } catch {
      webWakeLock = null;
    }
  }
}

export function exitAndroidApp(): void {
  if (getPlatform() === 'android') {
    YouTubeDownloaderNative.exitApp?.().catch(() => {});
  }
}

export async function deleteLocalSongMedia(songId: string): Promise<void> {
  const platform = getPlatform();
  if (platform === 'electron' && window.crazyPulseElectron) {
    await window.crazyPulseElectron.deleteSongMedia(songId);
    return;
  }
  if (platform === 'android') {
    await YouTubeDownloaderNative.deleteSongMedia({ songId }).catch(() => {});
  }
}

export async function loadPersistedState(): Promise<string | null> {
  const platform = getPlatform();
  if (platform === 'electron' && window.crazyPulseElectron) {
    return window.crazyPulseElectron.readLibraryData();
  }
  return localStorage.getItem('crazypulse_state_v1');
}

export async function savePersistedState(json: string): Promise<void> {
  const platform = getPlatform();
  if (platform === 'electron' && window.crazyPulseElectron) {
    await window.crazyPulseElectron.writeLibraryData(json);
    return;
  }
  localStorage.setItem('crazypulse_state_v1', json);
}
