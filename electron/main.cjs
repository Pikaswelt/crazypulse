const { app, BrowserWindow, ipcMain, protocol, powerSaveBlocker, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { Readable } = require('stream');
const { pathToFileURL } = require('url');
const { DiscordRichPresence } = require('./discordRpc.cjs');

const discordRpc = new DiscordRichPresence();

app.setName('CrazyPulse');

if (process.platform === 'win32') {
  app.setAppUserModelId('com.crazypulse.app');
}

if (process.platform === 'linux') {
  if (typeof app.setDesktopName === 'function') {
    app.setDesktopName('crazypulse.desktop');
  }
  if (!process.env.ELECTRON_OZONE_PLATFORM_HINT && !process.env.GDK_BACKEND) {
    app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
  }
  app.commandLine.appendSwitch(
    'enable-features',
    'WaylandWindowDecorations,VaapiVideoDecodeLinuxGL,VaapiVideoDecoder'
  );
  app.commandLine.appendSwitch('ignore-gpu-blocklist');
}

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

let ffmpegStaticPath = null;
try {
  const rawFfmpeg = require('ffmpeg-static');
  if (rawFfmpeg) {
    ffmpegStaticPath = rawFfmpeg.replace('app.asar', 'app.asar.unpacked');
  }
} catch {
  ffmpegStaticPath = null;
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'crazypulse-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

let mainWindow = null;
let gameplayWakeLockId = null;

function getLibraryRoot() {
  const dir = path.join(app.getPath('userData'), 'library');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getLibraryJsonPath() {
  return path.join(app.getPath('userData'), 'library-state.json');
}

function resolveYtDlpBinary() {
  const isWin = process.platform === 'win32';
  const candidates = isWin
    ? [
        path.join(process.resourcesPath || '', 'bin', 'yt-dlp.exe'),
        path.join(__dirname, '..', 'build-resources', 'bin', 'yt-dlp.exe'),
      ]
    : [
        path.join(process.resourcesPath || '', 'bin', 'yt-dlp'),
        path.join(__dirname, '..', 'build-resources', 'bin', 'yt-dlp'),
        '/usr/bin/yt-dlp',
        '/usr/local/bin/yt-dlp',
      ];

  for (const c of candidates) {
    if (!c || !fs.existsSync(c)) continue;
    if (!isWin) {
      try {
        fs.accessSync(c, fs.constants.X_OK);
      } catch {
        try {
          fs.chmodSync(c, 0o755);
        } catch {
          continue;
        }
      }
    }
    return c;
  }
  return isWin ? 'yt-dlp.exe' : 'yt-dlp';
}

function resolveFfmpegDir() {
  if (ffmpegStaticPath && fs.existsSync(ffmpegStaticPath)) {
    return path.dirname(ffmpegStaticPath);
  }
  const isWin = process.platform === 'win32';
  const binName = isWin ? 'ffmpeg.exe' : 'ffmpeg';
  const candidates = [
    path.join(process.resourcesPath || '', 'bin', binName),
    path.join(__dirname, '..', 'build-resources', 'bin', binName),
    ...(isWin ? [] : ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg']),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) {
      return path.dirname(c);
    }
  }
  return null;
}

function sendProgress(stage, percent, message, sizeText = '') {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('crazypulse:download-progress', {
      stage,
      percent,
      message,
      sizeText,
    });
  }
}

function runCommandCollect(bin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr.trim() || `Process exited with code ${code}`));
    });
  });
}

function extractYouTubeVideoId(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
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
    // ignore
  }
  const fallback = trimmed.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([a-zA-Z0-9_-]{11})/);
  return fallback ? fallback[1] : null;
}

function downloadVideoWithYtDlp(ytDlpBin, url, outTemplate, ffmpegDir, options = {}) {
  return new Promise((resolve, reject) => {
    const args = [
      '--no-playlist',
      '--newline',
      '--progress',
      '--no-warnings',
      '--concurrent-fragments',
      '8',
      '--http-chunk-size',
      '10M',
      '--buffer-size',
      '64K',
      '-f',
      'bestvideo[height<=720][vcodec^=avc1]+bestaudio[ext=m4a]/best[height<=720][ext=mp4]/bestvideo[height<=720]+bestaudio/best[height<=720]/best',
      '--merge-output-format',
      'mp4',
      '-o',
      outTemplate,
    ];
    if (options.writeInfoJson) {
      args.push('--write-info-json', '--no-write-playlist-metafiles');
    }
    if (ffmpegDir) {
      args.push('--ffmpeg-location', ffmpegDir);
    }
    args.push(url);

    const child = spawn(ytDlpBin, args, { windowsHide: true });
    let stderr = '';
    let lastPercent = 0;

    child.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      const lines = text.split(/\r?\n/);
      for (const line of lines) {
        const match = line.match(
          /\[download\]\s+(\d+(?:\.\d+)?)%\s+of\s+~?\s*([\d.]+[KMGT]?i?B)/i
        );
        if (match) {
          const pct = Math.min(99, Math.round(parseFloat(match[1])));
          const totalLabel = match[2].replace('iB', 'B');
          const totalVal = parseFloat(match[2]);
          const unit = totalLabel.replace(/[\d.]/g, '') || 'MB';
          const curVal = ((totalVal * pct) / 100).toFixed(1);
          const sizeText = `${curVal} ${unit} / ${totalVal.toFixed(1)} ${unit}`;
          if (pct !== lastPercent) {
            lastPercent = pct;
            sendProgress('downloading', pct, 'Downloading Song...', sizeText);
          }
        } else {
          const simpleMatch = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
          if (simpleMatch) {
            const pct = Math.min(99, Math.round(parseFloat(simpleMatch[1])));
            if (pct !== lastPercent) {
              lastPercent = pct;
              sendProgress('downloading', pct, 'Downloading Song...', `${pct}%`);
            }
          } else if (line.includes('[Merger]')) {
            sendProgress('downloading', 99, 'Finalizing Music Video...', 'Merging MP4');
          }
        }
      }
    });

    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });

    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `yt-dlp failed with exit code ${code}`));
    });
  });
}

async function downloadThumbnail(url, destPath) {
  if (!url) return false;
  try {
    const res = await fetch(url);
    if (!res.ok) return false;
    const arr = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(destPath, arr);
    return true;
  } catch {
    return false;
  }
}

function registerMediaProtocol() {
  protocol.handle('crazypulse-media', (request) => {
    try {
      const parsed = new URL(request.url);
      // crazypulse-media://song/<songId>/<fileName>
      const segments = parsed.pathname.split('/').filter(Boolean);
      const songId = decodeURIComponent(segments[0] || '');
      const fileName = decodeURIComponent(segments[1] || '');

      if (!songId || !fileName || songId.includes('..') || fileName.includes('..')) {
        return new Response('Forbidden', { status: 403 });
      }

      const filePath = path.join(getLibraryRoot(), songId, fileName);
      if (!fs.existsSync(filePath)) {
        return new Response('Not Found', { status: 404 });
      }

      const stat = fs.statSync(filePath);
      const fileSize = stat.size;
      const ext = path.extname(fileName).toLowerCase();
      const contentType =
        ext === '.mp4'
          ? 'video/mp4'
          : ext === '.webm'
          ? 'video/webm'
          : ext === '.mkv'
          ? 'video/x-matroska'
          : ext === '.m4a'
          ? 'audio/mp4'
          : ext === '.jpg' || ext === '.jpeg'
          ? 'image/jpeg'
          : ext === '.png'
          ? 'image/png'
          : ext === '.webp'
          ? 'image/webp'
          : 'application/octet-stream';

      const rangeHeader = request.headers.get('range');
      if (rangeHeader) {
        const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
        const rawStart = match && match[1] ? parseInt(match[1], 10) : 0;
        const rawEnd =
          match && match[2] ? parseInt(match[2], 10) : fileSize - 1;
        const start = Number.isFinite(rawStart) ? Math.max(0, rawStart) : 0;
        const end = Number.isFinite(rawEnd)
          ? Math.min(fileSize - 1, rawEnd)
          : fileSize - 1;

        if (start >= fileSize || end < start) {
          return new Response(null, {
            status: 416,
            headers: {
              'Content-Range': `bytes */${fileSize}`,
            },
          });
        }

        const chunkSize = end - start + 1;
        const nodeStream = fs.createReadStream(filePath, { start, end });
        nodeStream.on('error', () => nodeStream.destroy());
        const webStream = Readable.toWeb(nodeStream);

        return new Response(webStream, {
          status: 206,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Content-Range': `bytes ${start}-${end}/${fileSize}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(chunkSize),
            'Content-Type': contentType,
            'Cache-Control': 'private, max-age=3600',
          },
        });
      }

      const nodeStream = fs.createReadStream(filePath);
      nodeStream.on('error', () => nodeStream.destroy());
      const webStream = Readable.toWeb(nodeStream);
      return new Response(webStream, {
        status: 200,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Accept-Ranges': 'bytes',
          'Content-Length': String(fileSize),
          'Content-Type': contentType,
          'Cache-Control': 'private, max-age=3600',
        },
      });
    } catch (err) {
      return new Response(String(err), { status: 500 });
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 760,
    minWidth: 860,
    minHeight: 560,
    backgroundColor: '#f6f4ff',
    icon: path.join(__dirname, '..', 'build-resources', 'icon.png'),
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000000',
      symbolColor: '#221d38',
      height: 36,
    },
    title: 'CrazyPulse',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11' || (input.alt && input.key === 'Enter')) {
      event.preventDefault();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setFullScreen(!mainWindow.isFullScreen());
      }
    }
  });

  const isDev = !app.isPackaged && process.env.VITE_DEV_SERVER_URL;
  if (isDev) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    const devUrl = !app.isPackaged ? 'http://localhost:5173' : null;
    const distIndex = path.join(__dirname, '..', 'dist', 'index.html');
    if (!app.isPackaged && !fs.existsSync(distIndex)) {
      mainWindow.loadURL(devUrl);
    } else {
      mainWindow.loadFile(distIndex);
    }
  }
}

ipcMain.handle('crazypulse:download-youtube', async (_event, rawUrl) => {
  const ytDlpBin = resolveYtDlpBinary();
  const ffmpegDir = resolveFfmpegDir();

  const knownId = extractYouTubeVideoId(rawUrl);
  let info = null;
  let videoId = knownId || '';

  if (knownId) {
    const songDir = path.join(getLibraryRoot(), knownId);
    fs.mkdirSync(songDir, { recursive: true });
    const videoPath = path.join(songDir, 'video.mp4');
    const infoJsonPath = path.join(songDir, 'video.info.json');
    const thumbPath = path.join(songDir, 'thumb.jpg');

    if (fs.existsSync(videoPath) && fs.existsSync(infoJsonPath)) {
      try {
        info = JSON.parse(fs.readFileSync(infoJsonPath, 'utf8'));
      } catch {
        info = null;
      }
    }

    if (!fs.existsSync(videoPath) || !info) {
      sendProgress('downloading', 8, 'Downloading Song...');
      const thumbPromise = fs.existsSync(thumbPath)
        ? Promise.resolve(true)
        : downloadThumbnail(`https://i.ytimg.com/vi/${knownId}/hqdefault.jpg`, thumbPath);

      try {
        await downloadVideoWithYtDlp(ytDlpBin, rawUrl, videoPath, ffmpegDir, {
          writeInfoJson: true,
        });
      } catch (err) {
        const msg = String(err.message || err);
        const missingHint =
          process.platform === 'linux'
            ? 'yt-dlp binary not found. Install it (e.g. `sudo pacman -S yt-dlp ffmpeg` on Arch Linux or `sudo apt install yt-dlp ffmpeg`) or use the packaged CrazyPulse build.'
            : 'yt-dlp binary not found. Please install yt-dlp or use the packaged CrazyPulse installer.';
        throw new Error(
          msg.includes('ENOENT') ? missingHint : `Failed to download YouTube track: ${msg}`
        );
      }

      if (fs.existsSync(infoJsonPath)) {
        try {
          info = JSON.parse(fs.readFileSync(infoJsonPath, 'utf8'));
        } catch {
          info = null;
        }
      }
      await thumbPromise;
    }
  }

  if (!info) {
    sendProgress('fetching', 5, 'Fetching YouTube video info...');
    let infoJsonRaw;
    try {
      infoJsonRaw = await runCommandCollect(ytDlpBin, [
        '--dump-single-json',
        '--no-playlist',
        '--no-warnings',
        rawUrl,
      ]);
    } catch (err) {
      const msg = String(err.message || err);
      const missingHint =
        process.platform === 'linux'
          ? 'yt-dlp binary not found. Install it (e.g. `sudo pacman -S yt-dlp ffmpeg` on Arch Linux or `sudo apt install yt-dlp ffmpeg`) or use the packaged CrazyPulse build.'
          : 'yt-dlp binary not found. Please install yt-dlp or use the packaged CrazyPulse installer.';
      throw new Error(
        msg.includes('ENOENT') ? missingHint : `Failed to fetch YouTube info: ${msg}`
      );
    }

    info = JSON.parse(infoJsonRaw);
    videoId = String(info.id || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '');
    const songDir = path.join(getLibraryRoot(), videoId);
    fs.mkdirSync(songDir, { recursive: true });
    try {
      fs.writeFileSync(path.join(songDir, 'video.info.json'), infoJsonRaw, 'utf8');
    } catch {
      // ignore
    }

    const videoPath = path.join(songDir, 'video.mp4');
    if (!fs.existsSync(videoPath)) {
      sendProgress('downloading', 10, 'Starting download...');
      await downloadVideoWithYtDlp(ytDlpBin, rawUrl, videoPath, ffmpegDir);
    }
  }

  videoId = String(info.id || videoId || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '');
  const songDir = path.join(getLibraryRoot(), videoId);
  fs.mkdirSync(songDir, { recursive: true });
  const videoPath = path.join(songDir, 'video.mp4');
  const thumbPath = path.join(songDir, 'thumb.jpg');

  // Fallback if yt-dlp wrote a slightly different extension
  let actualVideoFile = 'video.mp4';
  if (!fs.existsSync(videoPath)) {
    const files = fs.readdirSync(songDir);
    const mediaFile = files.find((f) => /\.(mp4|webm|mkv)$/i.test(f));
    if (!mediaFile) {
      throw new Error('Video file was not created after download.');
    }
    actualVideoFile = mediaFile;
  }

  const thumbSaved = fs.existsSync(thumbPath)
    ? true
    : await downloadThumbnail(info.thumbnail, thumbPath);

  const stat = fs.statSync(path.join(songDir, actualVideoFile));

  return {
    id: videoId,
    youtubeId: videoId,
    youtubeUrl: rawUrl,
    title: info.title || 'Untitled Track',
    artist: info.artist || info.uploader || info.channel || 'YouTube',
    durationSec: Number(info.duration || 0),
    thumbnailUrl: thumbSaved
      ? `crazypulse-media://song/${encodeURIComponent(videoId)}/thumb.jpg`
      : info.thumbnail || '',
    videoUrl: `crazypulse-media://song/${encodeURIComponent(videoId)}/${encodeURIComponent(actualVideoFile)}`,
    sizeBytes: stat.size,
  };
});

ipcMain.handle('crazypulse:delete-song-media', async (_event, songId) => {
  const safeId = String(songId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return;
  const songDir = path.join(getLibraryRoot(), safeId);
  if (fs.existsSync(songDir)) {
    fs.rmSync(songDir, { recursive: true, force: true });
  }
});

ipcMain.handle('crazypulse:read-library', async () => {
  const p = getLibraryJsonPath();
  if (!fs.existsSync(p)) return null;
  return fs.readFileSync(p, 'utf8');
});

ipcMain.handle('crazypulse:write-library', async (_event, json) => {
  const p = getLibraryJsonPath();
  fs.writeFileSync(p, json, 'utf8');
});

ipcMain.handle('crazypulse:storage-info', async () => {
  const root = getLibraryRoot();
  let totalBytes = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else totalBytes += fs.statSync(full).size;
    }
  };
  if (fs.existsSync(root)) walk(root);
  return { totalBytes };
});

ipcMain.handle('crazypulse:toggle-fullscreen', async () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setFullScreen(!mainWindow.isFullScreen());
  }
});

ipcMain.handle('crazypulse:set-titlebar-dark', async (_event, isDark) => {
  if (mainWindow && !mainWindow.isDestroyed() && typeof mainWindow.setTitleBarOverlay === 'function') {
    mainWindow.setTitleBarOverlay({
      color: '#00000000',
      symbolColor: isDark ? '#f5f3ff' : '#221d38',
      height: 36,
    });
  }
});

ipcMain.handle('crazypulse:set-gameplay-active', async (_event, active) => {
  if (active) {
    if (gameplayWakeLockId === null || !powerSaveBlocker.isStarted(gameplayWakeLockId)) {
      gameplayWakeLockId = powerSaveBlocker.start('prevent-display-sleep');
    }
  } else if (gameplayWakeLockId !== null && powerSaveBlocker.isStarted(gameplayWakeLockId)) {
    powerSaveBlocker.stop(gameplayWakeLockId);
    gameplayWakeLockId = null;
  }
});

// =========================================================
// GITHUB AUTO-UPDATER (Checks every 30s, stages next-start)
// =========================================================
const GITHUB_LATEST_API = 'https://api.github.com/repos/Pikaswelt/crazypulse/releases/latest';
const UPDATE_POLL_INTERVAL_MS = 30_000;

let updatePollTimer = null;
let updateCheckInFlight = false;
let activeDownloadPromise = null;

function getPendingUpdateDir() {
  const dir = path.join(app.getPath('userData'), 'pending-update');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getPendingUpdateMetaPath() {
  return path.join(app.getPath('userData'), 'pending-update.json');
}

function normalizeSemver(raw) {
  const m = String(raw || '').match(/(\d+)\.(\d+)\.(\d+)/);
  if (!m) return [0, 0, 0];
  return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)];
}

function isNewerVersion(remoteVer, currentVer) {
  const r = normalizeSemver(remoteVer);
  const c = normalizeSemver(currentVer);
  for (let i = 0; i < 3; i++) {
    if (r[i] > c[i]) return true;
    if (r[i] < c[i]) return false;
  }
  return false;
}

function isAllowedGitHubAssetUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    return (
      u.hostname === 'github.com' ||
      u.hostname.endsWith('.githubusercontent.com')
    );
  } catch {
    return false;
  }
}

function sendUpdateProgress(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('crazypulse:update-progress', payload);
  }
}

function resolveUpdateInstallDir() {
  if (app.isPackaged && !process.env.PORTABLE_EXECUTABLE_FILE) {
    return path.dirname(process.execPath);
  }
  return path.join(app.getPath('localAppData') || path.join(app.getPath('home'), 'AppData', 'Local'), 'Programs', 'CrazyPulse');
}

function cleanupStagedUpdate() {
  try {
    const metaPath = getPendingUpdateMetaPath();
    if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
  } catch {
    // ignore
  }
  try {
    const dir = path.join(app.getPath('userData'), 'pending-update');
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

function selectUpdateAsset(assets) {
  if (!Array.isArray(assets)) return null;
  const valid = assets.filter(
    (a) => a && typeof a.name === 'string' && isAllowedGitHubAssetUrl(a.browser_download_url)
  );

  if (process.platform === 'win32') {
    return (
      valid.find((a) => /setup\.exe$/i.test(a.name)) ||
      valid.find((a) => /\.exe$/i.test(a.name) && !/portable/i.test(a.name)) ||
      null
    );
  }

  if (process.platform === 'linux') {
    const isArm = process.arch === 'arm64';
    const archMatch = (name) =>
      isArm ? /(arm64|aarch64)/i.test(name) : !/(arm64|aarch64)/i.test(name);
    const pickExt = (re) =>
      valid.find((a) => re.test(a.name) && archMatch(a.name)) ||
      valid.find((a) => re.test(a.name));

    if (process.env.APPIMAGE) {
      return pickExt(/\.AppImage$/i) || pickExt(/\.deb$/i) || pickExt(/\.tar\.gz$/i) || null;
    }
    if (fs.existsSync('/etc/arch-release')) {
      return pickExt(/\.pacman$/i) || pickExt(/\.AppImage$/i) || pickExt(/\.tar\.gz$/i) || null;
    }
    return pickExt(/\.deb$/i) || pickExt(/\.AppImage$/i) || pickExt(/\.tar\.gz$/i) || null;
  }

  return null;
}

function installLinuxAppImageAndRelaunch(downloadedPath) {
  const targetAppImage = process.env.APPIMAGE;
  if (!targetAppImage) return false;
  fs.chmodSync(downloadedPath, 0o755);
  const stagedTarget = `${targetAppImage}.update`;
  fs.copyFileSync(downloadedPath, stagedTarget);
  fs.chmodSync(stagedTarget, 0o755);
  fs.renameSync(stagedTarget, targetAppImage);
  const child = spawn(targetAppImage, [], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, APPIMAGE_SILENT_INSTALL: '1' },
  });
  child.on('error', (err) => {
    console.error('[updater] Failed to relaunch AppImage:', err);
  });
  child.unref();
  return true;
}

function applyPendingUpdateOnStartup() {
  const metaPath = getPendingUpdateMetaPath();
  if (!fs.existsSync(metaPath)) return false;

  if (process.platform !== 'win32' && process.platform !== 'linux') {
    cleanupStagedUpdate();
    return false;
  }

  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    if (!meta || !meta.installerPath || !fs.existsSync(meta.installerPath)) {
      cleanupStagedUpdate();
      return false;
    }

    if (!isNewerVersion(meta.version, app.getVersion())) {
      cleanupStagedUpdate();
      return false;
    }

    if (process.platform === 'linux') {
      // Bereinige fehlerhafte .exe-Altlasten oder nicht direkt ausführbare Pakete
      if (!process.env.APPIMAGE || !/\.AppImage$/i.test(meta.installerPath)) {
        cleanupStagedUpdate();
        return false;
      }
      fs.unlinkSync(metaPath);
      const ok = installLinuxAppImageAndRelaunch(meta.installerPath);
      cleanupStagedUpdate();
      return ok;
    }

    fs.unlinkSync(metaPath);
    const installDir = resolveUpdateInstallDir();
    const child = spawn(
      meta.installerPath,
      ['--auto-update', '--install-dir', installDir],
      {
        detached: true,
        stdio: 'ignore',
      }
    );
    child.on('error', (err) => {
      console.error('[updater] Failed to spawn Windows installer on startup:', err);
    });
    child.unref();
    return true;
  } catch {
    cleanupStagedUpdate();
    return false;
  }
}

async function checkGitHubForUpdates() {
  if (updateCheckInFlight) return null;
  updateCheckInFlight = true;
  try {
    const res = await fetch(GITHUB_LATEST_API, {
      headers: {
        'User-Agent': `CrazyPulse/${app.getVersion()}`,
        Accept: 'application/vnd.github+json',
      },
    });
    if (!res.ok) return null;

    const release = await res.json();
    const tagStr = String(release.tag_name || release.name || '');
    const parsedNums = normalizeSemver(tagStr);
    const latestVersion = `${parsedNums[0]}.${parsedNums[1]}.${parsedNums[2]}`;
    const currentVersion = app.getVersion();

    if (!isNewerVersion(latestVersion, currentVersion)) {
      return null;
    }

    const assets = Array.isArray(release.assets) ? release.assets : [];
    const setupAsset = selectUpdateAsset(assets);

    if (!setupAsset) return null;

    const info = {
      currentVersion,
      latestVersion,
      releaseName: String(release.name || `CrazyPulse v${latestVersion}`),
      releaseNotes: String(release.body || '').slice(0, 1200),
      downloadUrl: setupAsset.browser_download_url,
      assetName: String(setupAsset.name).replace(/[^a-zA-Z0-9._-]/g, '_'),
      assetSize: Number(setupAsset.size || 0),
      publishedAt: String(release.published_at || ''),
    };

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('crazypulse:update-available', info);
    }
    return info;
  } catch {
    return null;
  } finally {
    updateCheckInFlight = false;
  }
}

async function downloadUpdateInstaller(updateInfo) {
  if (activeDownloadPromise) return activeDownloadPromise;

  activeDownloadPromise = (async () => {
    if (!updateInfo || !isAllowedGitHubAssetUrl(updateInfo.downloadUrl)) {
      throw new Error('Invalid GitHub release download URL.');
    }

    const dir = getPendingUpdateDir();
    const fallbackName = path.basename(new URL(updateInfo.downloadUrl).pathname) || `CrazyPulse-${updateInfo.latestVersion}`;
    const safeName = String(updateInfo.assetName || fallbackName).replace(
      /[^a-zA-Z0-9._-]/g,
      '_'
    );
    if (process.platform !== 'win32' && /\.exe$/i.test(safeName)) {
      throw new Error('Windows .exe installer cannot be executed on this platform.');
    }
    const destPath = path.join(dir, safeName);

    if (
      fs.existsSync(destPath) &&
      updateInfo.assetSize > 0 &&
      fs.statSync(destPath).size === updateInfo.assetSize
    ) {
      sendUpdateProgress({
        status: 'staged',
        percent: 100,
        downloadedBytes: updateInfo.assetSize,
        totalBytes: updateInfo.assetSize,
        message: 'Update downloaded & ready',
      });
      return destPath;
    }

    const tmpPath = destPath + '.part';
    sendUpdateProgress({
      status: 'downloading',
      percent: 1,
      downloadedBytes: 0,
      totalBytes: updateInfo.assetSize || 0,
      message: `Downloading CrazyPulse v${updateInfo.latestVersion}...`,
    });

    const res = await fetch(updateInfo.downloadUrl, {
      headers: { 'User-Agent': `CrazyPulse/${app.getVersion()}` },
    });
    if (!res.ok || !res.body) {
      throw new Error(`Update download failed (HTTP ${res.status})`);
    }

    const totalBytes = Number(res.headers.get('content-length') || updateInfo.assetSize || 0);
    let downloadedBytes = 0;
    let lastPct = -1;

    const writer = fs.createWriteStream(tmpPath);
    const reader = res.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          writer.write(Buffer.from(value));
          downloadedBytes += value.length;
          const pct =
            totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 50;
          if (pct !== lastPct) {
            lastPct = pct;
            sendUpdateProgress({
              status: 'downloading',
              percent: pct,
              downloadedBytes,
              totalBytes,
              message: `Downloading CrazyPulse v${updateInfo.latestVersion}...`,
            });
          }
        }
      }
      await new Promise((resolve, reject) => {
        writer.on('finish', resolve);
        writer.on('error', reject);
        writer.end();
      });
    } catch (err) {
      writer.destroy();
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
      throw err;
    }

    fs.renameSync(tmpPath, destPath);
    if (process.platform === 'linux' && /\.AppImage$/i.test(destPath)) {
      fs.chmodSync(destPath, 0o755);
    }
    sendUpdateProgress({
      status: 'staged',
      percent: 100,
      downloadedBytes,
      totalBytes: totalBytes || downloadedBytes,
      message: 'Update downloaded & ready',
    });
    return destPath;
  })();

  try {
    return await activeDownloadPromise;
  } finally {
    activeDownloadPromise = null;
  }
}

ipcMain.handle('crazypulse:check-updates', async () => {
  return checkGitHubForUpdates();
});

ipcMain.handle('crazypulse:defer-update-next-start', async (_event, updateInfo) => {
  try {
    const assetName = String(updateInfo?.assetName || updateInfo?.downloadUrl || '');
    if (process.platform !== 'win32' && (!process.env.APPIMAGE || !/\.AppImage$/i.test(assetName))) {
      sendUpdateProgress({
        status: 'idle',
        percent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        message: '',
      });
      return;
    }

    const installerPath = await downloadUpdateInstaller(updateInfo);
    fs.writeFileSync(
      getPendingUpdateMetaPath(),
      JSON.stringify({
        version: updateInfo.latestVersion,
        installerPath,
        stagedAt: Date.now(),
      }),
      'utf8'
    );
    sendUpdateProgress({
      status: 'staged',
      percent: 100,
      downloadedBytes: updateInfo.assetSize || 0,
      totalBytes: updateInfo.assetSize || 0,
      message: `v${updateInfo.latestVersion} staged for next start`,
    });
  } catch (err) {
    sendUpdateProgress({
      status: 'error',
      percent: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      message: err instanceof Error ? err.message : String(err),
    });
  }
});

ipcMain.handle('crazypulse:install-update-now', async (_event, updateInfo) => {
  try {
    const installerPath = await downloadUpdateInstaller(updateInfo);
    const metaPath = getPendingUpdateMetaPath();
    if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);

    if (process.platform === 'linux') {
      if (process.env.APPIMAGE && /\.AppImage$/i.test(installerPath)) {
        sendUpdateProgress({
          status: 'installing',
          percent: 100,
          downloadedBytes: updateInfo.assetSize || 0,
          totalBytes: updateInfo.assetSize || 0,
          message: 'Updating AppImage & restarting...',
        });
        installLinuxAppImageAndRelaunch(installerPath);
        cleanupStagedUpdate();
        setTimeout(() => app.quit(), 350);
        return;
      }

      let finalPath = installerPath;
      try {
        const downloadsDir = app.getPath('downloads');
        if (downloadsDir) {
          fs.mkdirSync(downloadsDir, { recursive: true });
          const target = path.join(downloadsDir, path.basename(installerPath));
          fs.copyFileSync(installerPath, target);
          finalPath = target;
        }
      } catch {
        // fallback: keep in pending-update
      }

      shell.showItemInFolder(finalPath);
      sendUpdateProgress({
        status: 'staged',
        percent: 100,
        downloadedBytes: updateInfo.assetSize || 0,
        totalBytes: updateInfo.assetSize || 0,
        message: `Paket heruntergeladen: ${path.basename(finalPath)}`,
      });
      return;
    }

    if (process.platform !== 'win32') {
      throw new Error('Auto-install is only supported on Windows and Linux AppImage.');
    }

    sendUpdateProgress({
      status: 'installing',
      percent: 100,
      downloadedBytes: updateInfo.assetSize || 0,
      totalBytes: updateInfo.assetSize || 0,
      message: 'Launching installer...',
    });

    const installDir = resolveUpdateInstallDir();
    const child = spawn(
      installerPath,
      ['--auto-update', '--install-dir', installDir],
      {
        detached: true,
        stdio: 'ignore',
      }
    );
    child.on('error', (err) => {
      console.error('[updater] Failed to launch installer:', err);
      sendUpdateProgress({
        status: 'error',
        percent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        message: err instanceof Error ? err.message : String(err),
      });
    });
    child.unref();

    setTimeout(() => {
      app.quit();
    }, 350);
  } catch (err) {
    sendUpdateProgress({
      status: 'error',
      percent: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      message: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
});

ipcMain.handle('crazypulse:set-discord-presence', async (_event, payload) => {
  discordRpc.updatePresence(payload);
});

// =========================================================
// ONE-CLICK PC SERVER HOST + FREE CLOUDFLARE QUICK TUNNEL
// =========================================================
let hostedServerInstance = null;
let hostedTunnelProc = null;
let hostedStatus = {
  running: false,
  starting: false,
  serverAddress: null,
  adminToken: null,
  port: null,
  name: '',
  maxPlayersPerRoom: 8,
  message: '',
};

function sendHostProgress(patch) {
  hostedStatus = { ...hostedStatus, ...patch };
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('crazypulse:host-progress', hostedStatus);
  }
}

function getLocalBinDir() {
  const dir = path.join(app.getPath('userData'), 'bin');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function resolveExistingCloudflared() {
  const isWin = process.platform === 'win32';
  const binName = isWin ? 'cloudflared.exe' : 'cloudflared';
  const candidates = [
    path.join(process.resourcesPath || '', 'bin', binName),
    path.join(__dirname, '..', 'build-resources', 'bin', binName),
    path.join(getLocalBinDir(), binName),
    ...(isWin ? [] : ['/usr/local/bin/cloudflared', '/usr/bin/cloudflared']),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return binName;
}

async function ensureCloudflaredBinary() {
  const candidate = resolveExistingCloudflared();
  const isAbsolute = path.isAbsolute(candidate);
  if (isAbsolute && fs.existsSync(candidate)) return candidate;

  // Test if system PATH has cloudflared
  const pathOk = await new Promise((resolve) => {
    const p = spawn(candidate, ['--version'], { windowsHide: true });
    p.on('error', () => resolve(false));
    p.on('close', (code) => resolve(code === 0));
  });
  if (pathOk) return candidate;

  // Auto-download official cloudflared binary into userData/bin (0 € & no account)
  const isWin = process.platform === 'win32';
  const isMac = process.platform === 'darwin';
  let assetName = null;
  if (isWin) {
    assetName = process.arch === 'ia32' ? 'cloudflared-windows-386.exe' : 'cloudflared-windows-amd64.exe';
  } else if (process.platform === 'linux') {
    assetName = process.arch === 'arm64' ? 'cloudflared-linux-arm64' : 'cloudflared-linux-amd64';
  } else if (isMac) {
    assetName = process.arch === 'arm64' ? 'cloudflared-darwin-arm64.tgz' : 'cloudflared-darwin-amd64.tgz';
  }
  if (!assetName || isMac) {
    throw new Error('Bitte installiere cloudflared (z. B. brew install cloudflared).');
  }

  const downloadUrl = `https://github.com/cloudflare/cloudflared/releases/latest/download/${assetName}`;
  const destPath = path.join(getLocalBinDir(), isWin ? 'cloudflared.exe' : 'cloudflared');
  const tmpPath = destPath + '.part';

  sendHostProgress({ message: 'Lade kostenlosen Cloudflare-Tunnel (cloudflared) herunter...' });
  const res = await fetch(downloadUrl, { headers: { 'User-Agent': `CrazyPulse/${app.getVersion()}` } });
  if (!res.ok || !res.body) {
    throw new Error(`cloudflared Download fehlgeschlagen (HTTP ${res.status})`);
  }

  const writer = fs.createWriteStream(tmpPath);
  const reader = res.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) writer.write(Buffer.from(value));
    }
    await new Promise((resolve, reject) => {
      writer.on('finish', resolve);
      writer.on('error', reject);
      writer.end();
    });
  } catch (err) {
    writer.destroy();
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    throw err;
  }

  fs.renameSync(tmpPath, destPath);
  if (!isWin) fs.chmodSync(destPath, 0o755);
  return destPath;
}

function resolveServerModulePath() {
  const candidates = [
    path.join(__dirname, '..', 'server', 'src', 'index.mjs').replace('app.asar', 'app.asar.unpacked'),
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'server', 'src', 'index.mjs'),
    path.join(__dirname, '..', 'server', 'src', 'index.mjs'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('CrazyPulse Server-Modul nicht gefunden.');
}

async function stopLocalTunnelHost() {
  if (hostedTunnelProc) {
    try { hostedTunnelProc.kill('SIGTERM'); } catch { /* ignore */ }
    hostedTunnelProc = null;
  }
  if (hostedServerInstance) {
    try { await hostedServerInstance.close(); } catch { /* ignore */ }
    hostedServerInstance = null;
  }
  sendHostProgress({
    running: false,
    starting: false,
    serverAddress: null,
    adminToken: null,
    port: null,
    message: '',
  });
}

async function startLocalTunnelHost(opts = {}) {
  if (hostedStatus.running && hostedStatus.serverAddress) {
    return { ok: true, ...hostedStatus };
  }
  await stopLocalTunnelHost();
  sendHostProgress({ starting: true, running: false, message: 'Starte lokalen Server...' });

  try {
    const cloudflaredBin = await ensureCloudflaredBinary();
    const serverEntry = resolveServerModulePath();
    const dataDir = path.join(app.getPath('userData'), 'hosted-server');
    fs.mkdirSync(dataDir, { recursive: true });
    process.env.CP_DATA_DIR = dataDir;

    const mod = await import(pathToFileURL(serverEntry).href);
    const maxPlayersPerRoom = Math.max(2, Math.min(16, Math.floor(Number(opts.maxPlayersPerRoom) || 8)));
    const serverName = String(opts.name || 'CrazyPulse PC Server').trim().slice(0, 48) || 'CrazyPulse PC Server';
    const password = typeof opts.password === 'string' ? opts.password.slice(0, 64) : '';

    const srv = mod.createCrazyPulseServer({
      configPath: path.join(dataDir, 'config.json'),
      dataDir,
      host: '127.0.0.1',
      port: 0,
      name: serverName,
      password,
      maxPlayersPerRoom,
    });
    hostedServerInstance = srv;
    const { port } = await srv.start();

    sendHostProgress({ port, message: 'Erstelle geschützte Tunnel-Adresse (trycloudflare.com)...' });

    const tunnelUrl = await new Promise((resolve, reject) => {
      const child = spawn(
        cloudflaredBin,
        ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`],
        { windowsHide: true }
      );
      hostedTunnelProc = child;
      let resolved = false;
      let errBuf = '';

      const timeout = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          reject(new Error('Tunnel-Timeout: Cloudflare-Adresse konnte nicht rechtzeitig bezogen werden.'));
        }
      }, 28000);

      const handleChunk = (buf) => {
        const txt = buf.toString('utf8');
        errBuf = (errBuf + txt).slice(-4000);
        const m = txt.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
        if (m && !resolved) {
          resolved = true;
          clearTimeout(timeout);
          resolve(m[0]);
        }
      };

      child.stdout.on('data', handleChunk);
      child.stderr.on('data', handleChunk);
      child.on('error', (err) => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timeout);
          reject(err);
        }
      });
      child.on('close', (code) => {
        if (hostedTunnelProc === child) hostedTunnelProc = null;
        if (!resolved) {
          resolved = true;
          clearTimeout(timeout);
          reject(new Error(`cloudflared beendet (Code ${code}): ${errBuf.slice(-240)}`));
        } else if (hostedStatus.running) {
          sendHostProgress({ running: false, serverAddress: null, message: 'Tunnel wurde beendet.' });
        }
      });
    });

    const result = {
      running: true,
      starting: false,
      serverAddress: tunnelUrl,
      adminToken: srv.config.adminToken,
      port,
      name: serverName,
      maxPlayersPerRoom,
      message: 'Sicherer Tunnel aktiv (IP geschützt)',
    };
    sendHostProgress(result);
    return { ok: true, ...result };
  } catch (err) {
    await stopLocalTunnelHost();
    throw err;
  }
}

ipcMain.handle('crazypulse:host-start', async (_event, opts) => {
  return startLocalTunnelHost(opts || {});
});

ipcMain.handle('crazypulse:host-stop', async () => {
  await stopLocalTunnelHost();
  return { ok: true };
});

ipcMain.handle('crazypulse:host-status', async () => {
  return hostedStatus;
});

function startAutoUpdatePoller() {
  if (updatePollTimer) clearInterval(updatePollTimer);
  setTimeout(() => {
    checkGitHubForUpdates();
  }, 3000);
  updatePollTimer = setInterval(() => {
    checkGitHubForUpdates();
  }, UPDATE_POLL_INTERVAL_MS);
}
app.whenReady().then(() => {
  if (applyPendingUpdateOnStartup()) {
    app.quit();
    return;
  }

  registerMediaProtocol();
  createWindow();
  discordRpc.start();
  startAutoUpdatePoller();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  stopLocalTunnelHost().catch(() => {});
  discordRpc.destroy();
});

app.on('window-all-closed', () => {
  if (updatePollTimer) clearInterval(updatePollTimer);
  stopLocalTunnelHost().catch(() => {});
  discordRpc.destroy();
  if (process.platform !== 'darwin') app.quit();
});
