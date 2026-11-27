import { Capacitor, registerPlugin } from '@capacitor/core';
import { DownloadProgress, DownloadedMediaPayload } from '../types/game';

interface ElectronBridge {
  downloadYouTube: (url: string) => Promise<DownloadedMediaPayload>;
  deleteSongMedia: (songId: string) => Promise<void>;
  readLibraryData: () => Promise<string | null>;
  writeLibraryData: (json: string) => Promise<void>;
  onDownloadProgress: (cb: (progress: DownloadProgress) => void) => () => void;
  getStorageInfo: () => Promise<{ totalBytes: number }>;
  toggleFullscreen: () => Promise<void>;
}

interface CapacitorYouTubePlugin {
  downloadYouTube(options: { url: string }): Promise<DownloadedMediaPayload>;
  deleteSongMedia(options: { songId: string }): Promise<void>;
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
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/embed\/|music\.youtube\.com\/watch\?v=)([a-zA-Z0-9_-]{11})/,
    /^([a-zA-Z0-9_-]{11})$/,
  ];
  for (const p of patterns) {
    const match = trimmed.match(p);
    if (match) return match[1];
  }
  return null;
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
        'Direct YouTube download requires the Windows (.exe) or Android (.apk) app.',
    });
  }
  throw new Error(
    'Direct YouTube download works inside the CrazyPulse Windows (.exe) or Android (.apk) app. In browser preview mode, you can drop a local MP4 file to test gameplay.'
  );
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
