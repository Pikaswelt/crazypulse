const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('crazyPulseElectron', {
  platform: process.platform,
  arch: process.arch,
  downloadYouTube: (url) => ipcRenderer.invoke('crazypulse:download-youtube', url),
  deleteSongMedia: (songId) => ipcRenderer.invoke('crazypulse:delete-song-media', songId),
  readLibraryData: () => ipcRenderer.invoke('crazypulse:read-library'),
  writeLibraryData: (json) => ipcRenderer.invoke('crazypulse:write-library', json),
  getStorageInfo: () => ipcRenderer.invoke('crazypulse:storage-info'),
  toggleFullscreen: () => ipcRenderer.invoke('crazypulse:toggle-fullscreen'),
  setTitlebarDark: (isDark) => ipcRenderer.invoke('crazypulse:set-titlebar-dark', Boolean(isDark)),
  setGameplayActive: (active) =>
    ipcRenderer.invoke('crazypulse:set-gameplay-active', Boolean(active)),
  setDiscordPresence: (payload) =>
    ipcRenderer.invoke('crazypulse:set-discord-presence', payload),
  checkForUpdates: () => ipcRenderer.invoke('crazypulse:check-updates'),
  installUpdateNow: (updateInfo) => ipcRenderer.invoke('crazypulse:install-update-now', updateInfo),
  deferUpdateNextStart: (updateInfo) => ipcRenderer.invoke('crazypulse:defer-update-next-start', updateInfo),
  onUpdateAvailable: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('crazypulse:update-available', handler);
    return () => ipcRenderer.removeListener('crazypulse:update-available', handler);
  },
  onUpdateProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('crazypulse:update-progress', handler);
    return () => ipcRenderer.removeListener('crazypulse:update-progress', handler);
  },
  onDownloadProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('crazypulse:download-progress', handler);
    return () => ipcRenderer.removeListener('crazypulse:download-progress', handler);
  },
  startLocalHostServer: (opts) => ipcRenderer.invoke('crazypulse:host-start', opts),
  stopLocalHostServer: () => ipcRenderer.invoke('crazypulse:host-stop'),
  getLocalHostStatus: () => ipcRenderer.invoke('crazypulse:host-status'),
  onLocalHostProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('crazypulse:host-progress', handler);
    return () => ipcRenderer.removeListener('crazypulse:host-progress', handler);
  },
});
