import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  AppUpdateInfo,
  AppUpdateProgress,
  DEFAULT_CLOUD_HOST_BASE,
  DownloadProgress,
  DownloadedMediaPayload,
  SongEntry,
} from '../types/game';
import { getServerMediaBaseUrl, resolveServerAssetUrl } from './tvMode';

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
  startLocalHostServer?: (opts: {
    name?: string;
    password?: string;
    maxPlayersPerRoom?: number;
  }) => Promise<LocalHostStatus & { ok: boolean }>;
  stopLocalHostServer?: () => Promise<{ ok: boolean }>;
  getLocalHostStatus?: () => Promise<LocalHostStatus>;
  onLocalHostProgress?: (cb: (status: LocalHostStatus) => void) => () => void;
}

export interface LocalHostStatus {
  running: boolean;
  starting: boolean;
  serverAddress: string | null;
  adminToken: string | null;
  port: number | null;
  name: string;
  maxPlayersPerRoom: number;
  message: string;
}

export const DEFAULT_CLOUD_HOST_URL = DEFAULT_CLOUD_HOST_BASE;

export async function createCloudHostedServer(opts: {
  name?: string;
  motd?: string;
  password?: string;
  maxPlayersPerRoom?: number;
  accentColor?: string;
}): Promise<{
  ok: boolean;
  slug: string;
  serverAddress: string;
  adminToken: string;
  maxPlayersPerRoom: number;
}> {
  const base = DEFAULT_CLOUD_HOST_URL.replace(/\/+$/, '');
  const res = await fetch(`${base}/api/create-server`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.serverAddress) {
    throw new Error(data?.error || `Cloud-Server konnte nicht erstellt werden (HTTP ${res.status}).`);
  }
  return data;
}

export function canUseLocalTunnelHost(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.crazyPulseElectron?.startLocalHostServer)
  );
}

export async function startLocalTunnelHostServer(opts: {
  name?: string;
  password?: string;
  maxPlayersPerRoom?: number;
}): Promise<LocalHostStatus> {
  if (!window.crazyPulseElectron?.startLocalHostServer) {
    throw new Error('Lokaler Tunnel-Host ist nur in der PC-Desktop-App verfügbar.');
  }
  return window.crazyPulseElectron.startLocalHostServer(opts);
}

export async function stopLocalTunnelHostServer(): Promise<void> {
  if (window.crazyPulseElectron?.stopLocalHostServer) {
    await window.crazyPulseElectron.stopLocalHostServer();
  }
}

export async function getLocalTunnelHostStatus(): Promise<LocalHostStatus | null> {
  if (!window.crazyPulseElectron?.getLocalHostStatus) return null;
  return window.crazyPulseElectron.getLocalHostStatus();
}

export function subscribeLocalTunnelHostProgress(
  cb: (status: LocalHostStatus) => void
): () => void {
  if (window.crazyPulseElectron?.onLocalHostProgress) {
    return window.crazyPulseElectron.onLocalHostProgress(cb);
  }
  return () => {};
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

interface CapacitorAppUpdaterPlugin {
  getAppVersion(): Promise<{ version: string }>;
  applyPendingUpdateOnStartup(): Promise<{ launched: boolean }>;
  checkForUpdates(): Promise<Partial<AppUpdateInfo>>;
  installUpdateNow(options: AppUpdateInfo): Promise<void>;
  deferUpdateNextStart(options: AppUpdateInfo): Promise<void>;
  addListener(
    eventName: 'updateAvailable',
    listenerFunc: (info: AppUpdateInfo) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'updateProgress',
    listenerFunc: (progress: AppUpdateProgress) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const YouTubeDownloaderNative = registerPlugin<CapacitorYouTubePlugin>('YouTubeDownloader');
const AppUpdaterNative = registerPlugin<CapacitorAppUpdaterPlugin>('AppUpdater');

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

function hydrateServerSongUrls(baseUrl: string, song: SongEntry): SongEntry {
  return {
    ...song,
    thumbnailUrl: resolveServerAssetUrl(baseUrl, song.thumbnailUrl),
    videoUrl: resolveServerAssetUrl(baseUrl, song.videoUrl),
    audioUrl: song.audioUrl ? resolveServerAssetUrl(baseUrl, song.audioUrl) : undefined,
  };
}

/**
 * Fetches songs pre-cached and pre-analyzed on the CrazyPulse TV/Web server.
 * Returns null if no CrazyPulse media server is reachable at the current origin.
 */
export async function fetchServerTvSongs(): Promise<SongEntry[] | null> {
  const baseUrl = getServerMediaBaseUrl();
  if (!baseUrl) return null;
  try {
    const resp = await fetch(`${baseUrl}/api/tv/songs`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { songs?: SongEntry[] };
    if (!Array.isArray(data.songs)) return null;
    return data.songs.map((s) => hydrateServerSongUrls(baseUrl, s));
  } catch {
    return null;
  }
}

/**
 * Offloads YouTube download + FFT beatmap generation to the CrazyPulse server.
 * Essential for 1 GB RAM Smart TVs (VIDAA) so the TV browser never OOMs.
 */
export async function importYouTubeViaServer(
  rawUrl: string,
  onProgress?: (progress: DownloadProgress) => void,
  includeVideo = false,
  forceReanalyze = false
): Promise<SongEntry> {
  const baseUrl = getServerMediaBaseUrl();
  if (!baseUrl) {
    throw new Error('No CrazyPulse TV/Web server available for server-side song import.');
  }
  onProgress?.({
    stage: 'downloading',
    percent: 25,
    message: forceReanalyze
      ? 'Server re-analyzes beat grid...'
      : 'Server downloads & analyzes track (0 MB TV RAM)...',
  });
  const resp = await fetch(`${baseUrl}/api/tv/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: rawUrl, includeVideo, forceReanalyze }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    song?: SongEntry;
    error?: string;
  };
  if (!resp.ok || !data.song) {
    throw new Error(data.error || `Server import failed (HTTP ${resp.status})`);
  }
  onProgress?.({
    stage: 'ready',
    percent: 100,
    message: `"${data.song.title}" ready from server!`,
  });
  return hydrateServerSongUrls(baseUrl, data.song);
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

export function subscribeAppUpdateAvailable(
  onUpdateAvailable: (info: AppUpdateInfo) => void
): () => void {
  const platform = getPlatform();
  if (platform === 'electron' && window.crazyPulseElectron?.onUpdateAvailable) {
    return window.crazyPulseElectron.onUpdateAvailable(onUpdateAvailable);
  }
  if (platform === 'android') {
    let removeFn: (() => Promise<void>) | null = null;
    let initialTimer: number | null = null;
    let pollTimer: number | null = null;

    AppUpdaterNative.addListener('updateAvailable', (info) => {
      if (info && info.latestVersion) {
        onUpdateAvailable(info);
      }
    })
      .then((handle) => {
        removeFn = handle.remove;
      })
      .catch(() => {});

    AppUpdaterNative.applyPendingUpdateOnStartup()
      .then((res) => {
        if (res?.launched) return;
        initialTimer = window.setTimeout(() => {
          AppUpdaterNative.checkForUpdates().catch(() => {});
        }, 3000);
        pollTimer = window.setInterval(() => {
          AppUpdaterNative.checkForUpdates().catch(() => {});
        }, 60_000);
      })
      .catch(() => {});

    return () => {
      if (initialTimer !== null) window.clearTimeout(initialTimer);
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (removeFn) removeFn().catch(() => {});
    };
  }
  return () => {};
}

export function subscribeAppUpdateProgress(
  onUpdateProgress: (progress: AppUpdateProgress) => void
): () => void {
  const platform = getPlatform();
  if (platform === 'electron' && window.crazyPulseElectron?.onUpdateProgress) {
    return window.crazyPulseElectron.onUpdateProgress(onUpdateProgress);
  }
  if (platform === 'android') {
    let removeFn: (() => Promise<void>) | null = null;
    AppUpdaterNative.addListener('updateProgress', onUpdateProgress)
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

export async function checkForAppUpdates(): Promise<AppUpdateInfo | null> {
  const platform = getPlatform();
  if (platform === 'electron' && window.crazyPulseElectron?.checkForUpdates) {
    return window.crazyPulseElectron.checkForUpdates();
  }
  if (platform === 'android') {
    const res = await AppUpdaterNative.checkForUpdates();
    if (res && res.latestVersion && res.downloadUrl) {
      return res as AppUpdateInfo;
    }
    return null;
  }
  return null;
}

export async function installAppUpdateNow(updateInfo: AppUpdateInfo): Promise<void> {
  const platform = getPlatform();
  if (platform === 'electron' && window.crazyPulseElectron?.installUpdateNow) {
    await window.crazyPulseElectron.installUpdateNow(updateInfo);
    return;
  }
  if (platform === 'android') {
    await AppUpdaterNative.installUpdateNow(updateInfo);
  }
}

export async function deferAppUpdateNextStart(updateInfo: AppUpdateInfo): Promise<void> {
  const platform = getPlatform();
  if (platform === 'electron' && window.crazyPulseElectron?.deferUpdateNextStart) {
    await window.crazyPulseElectron.deferUpdateNextStart(updateInfo);
    return;
  }
  if (platform === 'android') {
    await AppUpdaterNative.deferUpdateNextStart(updateInfo);
  }
}
