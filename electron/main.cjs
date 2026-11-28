const { app, BrowserWindow, ipcMain, protocol, powerSaveBlocker } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { Readable } = require('stream');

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

function sendProgress(stage, percent, message) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('crazypulse:download-progress', {
      stage,
      percent,
      message,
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

function downloadVideoWithYtDlp(ytDlpBin, url, outTemplate, ffmpegDir) {
  return new Promise((resolve, reject) => {
    const args = [
      '--no-playlist',
      '--newline',
      '--progress',
      '--no-warnings',
      '-f',
      'bestvideo[height<=720][vcodec^=avc1]+bestaudio[ext=m4a]/best[height<=720][ext=mp4]/bestvideo[height<=720]+bestaudio/best[height<=720]/best',
      '--merge-output-format',
      'mp4',
      '-o',
      outTemplate,
    ];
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
        const match = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
        if (match) {
          const pct = Math.min(99, Math.round(parseFloat(match[1])));
          if (pct !== lastPercent) {
            lastPercent = pct;
            sendProgress('downloading', pct, `Downloading music video... ${pct}%`);
          }
        } else if (line.includes('[Merger]')) {
          sendProgress('downloading', 99, 'Finalizing MP4 audio & video...');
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

  const info = JSON.parse(infoJsonRaw);
  const videoId = String(info.id || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '');
  const songDir = path.join(getLibraryRoot(), videoId);
  fs.mkdirSync(songDir, { recursive: true });

  const videoPath = path.join(songDir, 'video.mp4');
  const thumbPath = path.join(songDir, 'thumb.jpg');

  if (!fs.existsSync(videoPath)) {
    sendProgress('downloading', 10, 'Starting download...');
    await downloadVideoWithYtDlp(ytDlpBin, rawUrl, videoPath, ffmpegDir);
  }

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

app.whenReady().then(() => {
  registerMediaProtocol();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
