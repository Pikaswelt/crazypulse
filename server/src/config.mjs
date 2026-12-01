import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(__dirname, '..');

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function sanitizeHexColor(raw, fallback = '#7c3aed') {
  if (typeof raw === 'string' && HEX_COLOR_RE.test(raw.trim())) {
    return raw.trim();
  }
  return fallback;
}

export function sanitizeString(raw, maxLen, fallback = '') {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
  return cleaned || fallback;
}

export function loadServerConfig(customConfigPath) {
  const configPath =
    customConfigPath ||
    process.env.CP_CONFIG_PATH ||
    path.join(SERVER_ROOT, 'config.json');

  let fileCfg = {};
  if (fs.existsSync(configPath)) {
    try {
      fileCfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch (err) {
      console.warn(`[Config] Failed to parse ${configPath}:`, err.message);
    }
  }

  const dataDirRaw =
    process.env.CP_DATA_DIR || fileCfg.dataDir || path.join(SERVER_ROOT, 'data');
  const dataDir = path.isAbsolute(dataDirRaw)
    ? dataDirRaw
    : path.resolve(SERVER_ROOT, dataDirRaw);

  fs.mkdirSync(dataDir, { recursive: true });

  // Persist an auto-generated admin token so restarts keep the same admin key
  const tokenFile = path.join(dataDir, 'admin-token.txt');
  let adminToken = process.env.CP_ADMIN_TOKEN || fileCfg.adminToken || '';
  if (!adminToken) {
    if (fs.existsSync(tokenFile)) {
      adminToken = fs.readFileSync(tokenFile, 'utf8').trim();
    }
    if (!adminToken) {
      adminToken = crypto.randomBytes(20).toString('hex');
      fs.writeFileSync(tokenFile, adminToken + '\n', { mode: 0o600 });
    }
  }

  const port = Math.max(
    1,
    Math.min(65535, Number(process.env.PORT || process.env.CP_PORT || fileCfg.port || 7331))
  );

  const featuredSongs = Array.isArray(fileCfg.featuredSongs)
    ? fileCfg.featuredSongs
        .filter((s) => s && typeof s.youtubeId === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(s.youtubeId))
        .slice(0, 50)
        .map((s) => ({
          youtubeId: s.youtubeId,
          title: sanitizeString(s.title, 120, 'Featured Track'),
          artist: sanitizeString(s.artist, 80, 'YouTube'),
          difficulty: ['song', 'easy', 'normal', 'hard', 'insane'].includes(s.difficulty)
            ? s.difficulty
            : 'normal',
          tag: sanitizeString(s.tag, 24, 'Featured'),
        }))
    : [];

  return {
    configPath,
    dataDir,
    host: process.env.CP_HOST || fileCfg.host || '0.0.0.0',
    port,
    name: sanitizeString(process.env.CP_SERVER_NAME || fileCfg.name, 48, 'CrazyPulse Community Server'),
    motd: sanitizeString(
      process.env.CP_MOTD || fileCfg.motd,
      180,
      'Play YouTube rhythm battles, climb the Pulse Rating leaderboard, and beat the Daily Challenge!'
    ),
    accentColor: sanitizeHexColor(process.env.CP_ACCENT_COLOR || fileCfg.accentColor, '#7c3aed'),
    maxPlayers: Math.max(2, Math.min(500, Number(process.env.CP_MAX_PLAYERS || fileCfg.maxPlayers || 64))),
    maxPlayersPerRoom: Math.max(
      2,
      Math.min(16, Number(process.env.CP_MAX_PLAYERS_PER_ROOM || fileCfg.maxPlayersPerRoom || 8))
    ),
    password: typeof (process.env.CP_PASSWORD ?? fileCfg.password) === 'string'
      ? String(process.env.CP_PASSWORD ?? fileCfg.password)
      : '',
    adminToken,
    iconFile: process.env.CP_ICON_FILE || fileCfg.iconFile || 'server-icon.png',
    allowPublicRooms: fileCfg.allowPublicRooms !== false,
    allowSoloScoreSync: fileCfg.allowSoloScoreSync !== false,
    featuredSongs,
  };
}
