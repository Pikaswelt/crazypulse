import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const ffmpegBin = require('ffmpeg-static');

const webpAvatar = path.resolve('src', 'assets', 'avatar.webp');
const pngAvatar = path.resolve('src', 'assets', 'avatar.png');
const srcAvatar = fs.existsSync(webpAvatar) ? webpAvatar : pngAvatar;
const buildRes = path.resolve('build-resources');
fs.mkdirSync(buildRes, { recursive: true });

if (!fs.existsSync(srcAvatar)) {
  throw new Error('Missing src/assets/avatar.webp or src/assets/avatar.png');
}

function resizePng(input, output, size) {
  // Crop slightly (90% center) to remove any corner edge and scale cleanly with Lanczos
  execFileSync(
    ffmpegBin,
    [
      '-y',
      '-i',
      input,
      '-vf',
      `crop=iw*0.88:ih*0.88:iw*0.06:ih*0.06,scale=${size}:${size}:flags=lanczos`,
      '-frames:v',
      '1',
      output,
    ],
    { stdio: 'pipe' }
  );
}

function wrapPngInIco(pngBuf) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);

  const entry = Buffer.alloc(16);
  entry[0] = 0; // 256px
  entry[1] = 0;
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(pngBuf.length, 8);
  entry.writeUInt32LE(22, 12);

  return Buffer.concat([header, entry, pngBuf]);
}

// 1. Linux (512x512 PNG) & Windows ICO (256x256 PNG embedded)
const iconPngPath = path.join(buildRes, 'icon.png');
const icon256Path = path.join(buildRes, '.icon-256.tmp.png');
resizePng(srcAvatar, iconPngPath, 512);
resizePng(srcAvatar, icon256Path, 256);
const png256 = fs.readFileSync(icon256Path);
fs.writeFileSync(path.join(buildRes, 'icon.ico'), wrapPngInIco(png256));
fs.rmSync(icon256Path, { force: true });

// Also copy a crisp favicon into public/
const publicDir = path.resolve('public');
fs.mkdirSync(publicDir, { recursive: true });
resizePng(srcAvatar, path.join(publicDir, 'favicon.png'), 128);

// 2. Android mipmap launcher icons across all densities
const androidRes = path.resolve('android', 'app', 'src', 'main', 'res');
const densities = [
  { dir: 'mipmap-mdpi', size: 48, fgSize: 108 },
  { dir: 'mipmap-hdpi', size: 72, fgSize: 162 },
  { dir: 'mipmap-xhdpi', size: 96, fgSize: 216 },
  { dir: 'mipmap-xxhdpi', size: 144, fgSize: 324 },
  { dir: 'mipmap-xxxhdpi', size: 192, fgSize: 432 },
];

for (const d of densities) {
  const targetDir = path.join(androidRes, d.dir);
  if (fs.existsSync(targetDir)) {
    resizePng(srcAvatar, path.join(targetDir, 'ic_launcher.png'), d.size);
    resizePng(srcAvatar, path.join(targetDir, 'ic_launcher_round.png'), d.size);
    resizePng(srcAvatar, path.join(targetDir, 'ic_launcher_foreground.png'), d.fgSize);
  }
}

console.log('[build-icons-from-avatar] Updated Windows ICO/PNG, favicon, and Android mipmaps!');
