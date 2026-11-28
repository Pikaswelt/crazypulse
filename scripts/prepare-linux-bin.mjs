import fs from 'fs';
import path from 'path';

const binDir = path.resolve('build-resources', 'bin');
const targetPath = path.join(binDir, 'yt-dlp');

fs.mkdirSync(binDir, { recursive: true });

if (fs.existsSync(targetPath) && fs.statSync(targetPath).size > 5_000_000) {
  fs.chmodSync(targetPath, 0o755);
  console.log('[prepare-linux-bin] Standalone yt-dlp already bundled:', targetPath);
  process.exit(0);
}

console.log('[prepare-linux-bin] Downloading standalone yt-dlp_linux from GitHub...');
const res = await fetch(
  'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux'
);
if (!res.ok) {
  throw new Error(`Failed to download yt-dlp_linux: HTTP ${res.status}`);
}
const buf = Buffer.from(await res.arrayBuffer());
fs.writeFileSync(targetPath, buf);
fs.chmodSync(targetPath, 0o755);
console.log(
  `[prepare-linux-bin] Downloaded yt-dlp (${(buf.length / 1024 / 1024).toFixed(1)} MB)`
);
