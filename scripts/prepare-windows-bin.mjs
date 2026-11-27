import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const binDir = path.resolve('build-resources', 'bin');
const targetPath = path.join(binDir, 'yt-dlp.exe');

fs.mkdirSync(binDir, { recursive: true });

if (fs.existsSync(targetPath) && fs.statSync(targetPath).size > 1_000_000) {
  console.log('[prepare-windows-bin] yt-dlp.exe already bundled:', targetPath);
  process.exit(0);
}

// 1. Try copying from local system yt-dlp.exe first (fast offline path)
try {
  const found = execSync('where.exe yt-dlp.exe', { encoding: 'utf8' })
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((p) => p && fs.existsSync(p));
  if (found) {
    fs.copyFileSync(found, targetPath);
    console.log('[prepare-windows-bin] Copied local yt-dlp.exe from:', found);
    process.exit(0);
  }
} catch {
  // fall through to download
}

// 2. Download official yt-dlp.exe release from GitHub
console.log('[prepare-windows-bin] Downloading yt-dlp.exe from GitHub...');
const res = await fetch(
  'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'
);
if (!res.ok) {
  throw new Error(`Failed to download yt-dlp.exe: HTTP ${res.status}`);
}
const buf = Buffer.from(await res.arrayBuffer());
fs.writeFileSync(targetPath, buf);
console.log(
  `[prepare-windows-bin] Downloaded yt-dlp.exe (${(buf.length / 1024 / 1024).toFixed(1)} MB)`
);
