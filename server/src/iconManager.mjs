import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { SERVER_ROOT } from './config.mjs';

const MAX_ICON_BYTES = 512 * 1024; // 512 KB

const MIME_MAP = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

function detectImageMime(buf) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { mime: 'image/png', ext: '.png' };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: '.webp' };
  }
  return null;
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildDefaultSvg(serverName, accentColor) {
  const letters = String(serverName || 'CP')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('')
    .slice(0, 2) || 'CP';

  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${escapeXml(accentColor)}"/>
      <stop offset="100%" stop-color="#4c1d95"/>
    </linearGradient>
  </defs>
  <rect width="128" height="128" rx="28" fill="url(#bg)"/>
  <path d="M12 86 H38 L48 64 L58 98 L70 46 L81 90 L90 86 H116" stroke="rgba(255,255,255,0.28)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  <text x="64" y="68" text-anchor="middle" font-family="Inter,Segoe UI,Arial,sans-serif" font-weight="900" font-style="italic" font-size="42" fill="#ffffff">${escapeXml(letters)}</text>
</svg>`,
    'utf8'
  );
}

export class IconManager {
  constructor(config, getSettings) {
    this.config = config;
    this.getSettings = getSettings;
    this.cached = null;
    this.reload();
  }

  findCustomIconPath() {
    const candidates = [
      path.join(this.config.dataDir, 'server-icon.png'),
      path.join(this.config.dataDir, 'server-icon.webp'),
      path.join(this.config.dataDir, 'server-icon.jpg'),
      path.join(this.config.dataDir, 'server-icon.jpeg'),
      path.isAbsolute(this.config.iconFile)
        ? this.config.iconFile
        : path.resolve(SERVER_ROOT, this.config.iconFile),
      path.join(SERVER_ROOT, 'server-icon.png'),
      path.join(SERVER_ROOT, 'server-icon.webp'),
      path.join(SERVER_ROOT, 'server-icon.jpg'),
    ];
    for (const candidate of candidates) {
      if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
    return null;
  }

  reload() {
    const customPath = this.findCustomIconPath();
    if (customPath) {
      try {
        const buf = fs.readFileSync(customPath);
        if (buf.length > 0 && buf.length <= MAX_ICON_BYTES) {
          const ext = path.extname(customPath).toLowerCase();
          const detected = detectImageMime(buf);
          const mime = detected?.mime || MIME_MAP[ext] || 'image/png';
          const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12);
          this.cached = { buffer: buf, mime, hash, isCustom: true, filePath: customPath };
          return this.cached;
        }
      } catch (err) {
        console.warn('[Icon] Could not load custom icon:', err.message);
      }
    }

    const settings = this.getSettings();
    const svg = buildDefaultSvg(settings.name, settings.accentColor);
    const hash = crypto.createHash('sha1').update(svg).digest('hex').slice(0, 12);
    this.cached = {
      buffer: svg,
      mime: 'image/svg+xml',
      hash,
      isCustom: false,
      filePath: null,
    };
    return this.cached;
  }

  getIcon() {
    if (!this.cached) return this.reload();
    return this.cached;
  }

  saveUploadedBase64(dataUrlOrBase64) {
    if (typeof dataUrlOrBase64 !== 'string' || !dataUrlOrBase64.trim()) {
      throw new Error('Missing image data');
    }
    const stripped = dataUrlOrBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
    const buf = Buffer.from(stripped, 'base64');
    if (buf.length === 0) throw new Error('Empty image payload');
    if (buf.length > MAX_ICON_BYTES) {
      throw new Error(`Icon exceeds max size of ${Math.round(MAX_ICON_BYTES / 1024)} KB`);
    }

    const detected = detectImageMime(buf);
    if (!detected) {
      throw new Error('Unsupported image format. Please upload a PNG, JPG, or WEBP icon.');
    }

    // Remove old custom icons in dataDir so the new one always wins
    for (const ext of ['.png', '.jpg', '.jpeg', '.webp']) {
      const p = path.join(this.config.dataDir, `server-icon${ext}`);
      if (fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {
          // ignore
        }
      }
    }

    const target = path.join(this.config.dataDir, `server-icon${detected.ext}`);
    fs.writeFileSync(target, buf);
    return this.reload();
  }

  resetCustomIcon() {
    for (const ext of ['.png', '.jpg', '.jpeg', '.webp']) {
      const p = path.join(this.config.dataDir, `server-icon${ext}`);
      if (fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {
          // ignore
        }
      }
    }
    return this.reload();
  }
}
