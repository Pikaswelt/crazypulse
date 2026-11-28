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
  setGameplayActive: (active) =>
    ipcRenderer.invoke('crazypulse:set-gameplay-active', Boolean(active)),
  onDownloadProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('crazypulse:download-progress', handler);
    return () => ipcRenderer.removeListener('crazypulse:download-progress', handler);
  },
});
