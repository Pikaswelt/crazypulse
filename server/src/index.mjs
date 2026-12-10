import fs from 'fs';
import path from 'path';
import http from 'http';
import crypto from 'crypto';
import { URL } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { SERVER_ROOT, loadServerConfig, sanitizeHexColor, sanitizeString } from './config.mjs';
import { ServerStorage, computeBadges } from './storage.mjs';
import { IconManager } from './iconManager.mjs';
import { TvMediaManager, streamMediaFile } from './tvMedia.mjs';
import {
  MATCH_MODES,
  calculateAccuracy,
  calculateRank,
  computeRatingDeltas,
  createEmptyLiveState,
  sortStandings,
  verifyPlayerUpdate,
} from './anticheat.mjs';
import { renderAdminDashboardHtml } from './adminDashboard.mjs';

const SERVER_VERSION = '2.0.0';
const PROTOCOL_VERSION = 2;
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const VALID_DIFFS = new Set(['song', 'easy', 'normal', 'hard', 'insane']);
const VALID_READY = new Set(['idle', 'fetching', 'downloading', 'analyzing', 'ready', 'error']);
const ALLOWED_REACTIONS = new Set(['GG!', '🔥', 'FC!', '💀', '💜', 'Again!', '⚡', '👑']);

function extractYoutubeId(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/embed\/|music\.youtube\.com\/watch\?v=)([a-zA-Z0-9_-]{11})/,
    /^([a-zA-Z0-9_-]{11})$/,
  ];
  for (const p of patterns) {
    const m = trimmed.match(p);
    if (m) return m[1];
  }
  return null;
}

function generateRoomCode() {
  const bytes = crypto.randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    if (i === 2) out += '-';
  }
  return out;
}

function generateMatchNonce() {
  return crypto.randomBytes(12).toString('hex');
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const STATIC_MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.m4a': 'audio/mp4',
};

function serveStaticFile(res, rootDir, relPath) {
  const safeRel = relPath.replace(/^\/+/, '');
  const fullPath = path.resolve(rootDir, safeRel);
  if (!fullPath.startsWith(rootDir + path.sep) && fullPath !== rootDir) {
    return false;
  }
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    return false;
  }
  const ext = path.extname(fullPath).toLowerCase();
  const mime = STATIC_MIME_TYPES[ext] || 'application/octet-stream';
  const isImmutableAsset = safeRel.startsWith('assets/');
  const data = fs.readFileSync(fullPath);
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': String(data.length),
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': isImmutableAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  res.end(data);
  return true;
}

export function createCrazyPulseServer(customConfig = {}) {
  const baseConfig = loadServerConfig(customConfig.configPath);
  const config = { ...baseConfig, ...customConfig };
  const storage = new ServerStorage(config);
  const iconManager = new IconManager(config, () => storage.getSettings());
  const tvMedia = new TvMediaManager(config.dataDir);
  const webDistDir = path.resolve(
    customConfig.webDistDir || process.env.CP_WEB_DIST_DIR || path.join(SERVER_ROOT, '..', 'dist')
  );

  // Live runtime state
  const clients = new Map(); // socketId -> ClientSession
  const rooms = new Map(); // roomId -> Room
  const lobbyChat = []; // last 60 server-wide lobby messages

  function getClientIp(req) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) {
      return fwd.split(',')[0].trim();
    }
    return req.socket?.remoteAddress || 'unknown';
  }

  function safeSend(ws, msg) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  function broadcastAll(msg) {
    const serialized = JSON.stringify(msg);
    for (const c of clients.values()) {
      if (c.authed && c.ws.readyState === WebSocket.OPEN) {
        c.ws.send(serialized);
      }
    }
  }

  function broadcastRoom(room, msg) {
    const serialized = JSON.stringify(msg);
    for (const member of room.members.values()) {
      const client = clients.get(member.socketId);
      if (client && client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(serialized);
      }
    }
  }

  function serializeServerInfo() {
    const settings = storage.getSettings();
    const icon = iconManager.getIcon();
    const publicRooms = [];
    for (const room of rooms.values()) {
      if (!room.isPrivate) {
        publicRooms.push(serializeRoomSummary(room));
      }
    }
    return {
      name: settings.name,
      motd: settings.motd,
      version: SERVER_VERSION,
      protocolVersion: PROTOCOL_VERSION,
      accentColor: settings.accentColor,
      hasCustomIcon: icon.isCustom,
      iconUrl: `/api/icon?v=${icon.hash}`,
      iconHash: icon.hash,
      playersOnline: Array.from(clients.values()).filter((c) => c.authed).length,
      maxPlayers: config.maxPlayers,
      maxPlayersPerRoom: config.maxPlayersPerRoom,
      activeRooms: rooms.size,
      passwordRequired: Boolean(config.password),
      allowSoloScoreSync: config.allowSoloScoreSync,
      features: [
        'server-authoritative',
        'multi-player-rooms',
        'custom-icon',
        'match-modes',
        'daily-challenge',
        'pulse-rating',
        'live-chat',
        'spectator-mode',
      ],
      dailyChallenge: storage.getDailyChallenge(),
      publicRooms,
      announcement: settings.announcement,
      serverTimeMs: Date.now(),
    };
  }

  function serializeRoomSummary(room) {
    const host = room.members.get(room.hostPlayerId);
    return {
      id: room.id,
      code: room.code,
      name: room.name,
      mode: room.mode,
      isPrivate: room.isPrivate,
      hasPassword: Boolean(room.password),
      status: room.status, // 'lobby' | 'countdown' | 'playing' | 'results'
      hostName: host?.name || 'Host',
      playerCount: room.members.size,
      maxPlayers: room.maxPlayers,
      trackTitle: room.selectedTrack?.title || null,
      trackDifficulty: room.selectedTrack?.difficulty || null,
    };
  }

  function serializeRoomState(room) {
    const members = Array.from(room.members.values()).map((m) => ({
      playerId: m.playerId,
      name: m.name,
      rating: storage.getOrCreatePlayer(m.playerId, m.name).rating,
      badges: storage.getOrCreatePlayer(m.playerId, m.name).badges || [],
      isHost: m.playerId === room.hostPlayerId,
      spectator: m.spectator,
      readyStatus: m.readyStatus,
      readyPercent: m.readyPercent,
      readyMessage: m.readyMessage,
    }));

    return {
      id: room.id,
      code: room.code,
      name: room.name,
      mode: room.mode,
      isPrivate: room.isPrivate,
      hasPassword: Boolean(room.password),
      status: room.status,
      hostPlayerId: room.hostPlayerId,
      maxPlayers: room.maxPlayers,
      selectedTrack: room.selectedTrack,
      members,
      chat: room.chat.slice(-40),
    };
  }

  function broadcastLobbyDirectory() {
    const publicRooms = [];
    for (const room of rooms.values()) {
      if (!room.isPrivate) publicRooms.push(serializeRoomSummary(room));
    }
    const onlinePlayers = Array.from(clients.values())
      .filter((c) => c.authed)
      .map((c) => ({
        id: c.playerId,
        name: c.playerName,
        rating: storage.getOrCreatePlayer(c.playerId, c.playerName).rating,
        inRoom: Boolean(c.roomId),
      }));

    broadcastAll({
      type: 'lobby_update',
      rooms: publicRooms,
      onlinePlayers,
      playersOnline: onlinePlayers.length,
    });
  }

  function pushServerInfoUpdate() {
    broadcastAll({
      type: 'server_info_update',
      serverInfo: serializeServerInfo(),
      featuredSongs: storage.getSettings().featuredSongs || [],
      dailyChallenge: storage.getDailyChallenge(),
    });
  }

  function leaveCurrentRoom(client) {
    if (!client.roomId) return;
    const room = rooms.get(client.roomId);
    client.roomId = null;
    if (!room) return;

    room.members.delete(client.playerId);

    // If playing, mark as finished/left so remaining players aren't stuck waiting
    if (room.status === 'playing' && room.liveStates.has(client.playerId)) {
      const st = room.liveStates.get(client.playerId);
      st.finished = true;
      st.failed = true;
      checkMatchCompletion(room);
    }

    if (room.members.size === 0) {
      if (room.countdownTimer) clearTimeout(room.countdownTimer);
      if (room.finishGraceTimer) clearTimeout(room.finishGraceTimer);
      rooms.delete(room.id);
    } else {
      if (room.hostPlayerId === client.playerId) {
        const nextHost = room.members.values().next().value;
        room.hostPlayerId = nextHost.playerId;
      }
      broadcastRoom(room, { type: 'room_state', room: serializeRoomState(room) });
    }

    broadcastLobbyDirectory();
  }

  function broadcastLiveScoreboard(room) {
    const raw = Array.from(room.liveStates.values());
    const ranked = sortStandings(raw, room.mode).map((st, idx) => ({
      placement: idx + 1,
      playerId: st.playerId,
      name: st.name,
      score: st.score,
      accuracy: st.accuracy,
      combo: st.combo,
      maxCombo: st.maxCombo,
      hp: st.hp,
      perfect: st.perfect,
      great: st.great,
      ok: st.ok,
      miss: st.miss,
      progress: st.progress,
      failed: st.failed,
      finished: st.finished,
      rank: st.rank,
      tampered: st.tampered,
    }));

    broadcastRoom(room, {
      type: 'live_scoreboard',
      matchNonce: room.selectedTrack?.matchNonce || '',
      mode: room.mode,
      standings: ranked,
    });
  }

  function finalizeMatch(room) {
    if (room.status !== 'playing') return;
    room.status = 'results';
    if (room.finishGraceTimer) {
      clearTimeout(room.finishGraceTimer);
      room.finishGraceTimer = null;
    }

    const sorted = sortStandings(Array.from(room.liveStates.values()), room.mode);
    const rankedEntries = sorted.map((st, idx) => ({
      ...st,
      placement: idx + 1,
    }));

    const profilesById = {};
    for (const entry of rankedEntries) {
      profilesById[entry.playerId] = storage.getOrCreatePlayer(entry.playerId, entry.name);
    }

    const ratingDeltas = computeRatingDeltas(rankedEntries, profilesById);
    const validCount = rankedEntries.filter((e) => !e.tampered).length;
    const isTieForFirst =
      validCount >= 2 &&
      !rankedEntries[0].tampered &&
      !rankedEntries[1].tampered &&
      rankedEntries[0].score === rankedEntries[1].score &&
      Math.abs(rankedEntries[0].accuracy - rankedEntries[1].accuracy) < 0.01 &&
      rankedEntries[0].failed === rankedEntries[1].failed;

    const resultsPayload = rankedEntries.map((entry) => {
      const profile = profilesById[entry.playerId];
      const delta = ratingDeltas[entry.playerId] || 0;
      profile.rating = Math.max(100, profile.rating + delta);
      profile.matchesPlayed += 1;

      if (!entry.tampered) {
        profile.totalScore += entry.score;
        const prevSum = profile.avgAccuracy * profile.accuracySamples;
        profile.accuracySamples += 1;
        profile.avgAccuracy = Number(
          ((prevSum + entry.accuracy) / profile.accuracySamples).toFixed(2)
        );
      }

      if (validCount >= 2) {
        if (isTieForFirst && entry.placement <= 2) {
          profile.draws += 1;
        } else if (entry.placement === 1 && !entry.tampered) {
          profile.wins += 1;
          profile.streak += 1;
          if (profile.streak > profile.bestStreak) profile.bestStreak = profile.streak;
        } else {
          profile.losses += 1;
          profile.streak = 0;
        }
      }

      profile.badges = computeBadges(profile);

      // Save verified score to per-song leaderboard
      if (!entry.tampered && !entry.failed && room.selectedTrack) {
        storage.recordSongScore({
          playerId: entry.playerId,
          playerName: profile.name,
          youtubeId: room.selectedTrack.youtubeId,
          title: room.selectedTrack.title,
          difficulty: room.selectedTrack.difficulty,
          score: entry.score,
          accuracy: entry.accuracy,
          maxCombo: entry.maxCombo,
          rank: entry.rank,
          mode: room.mode,
          playedAt: Date.now(),
        });
      }

      return {
        placement: entry.placement,
        playerId: entry.playerId,
        name: entry.name,
        score: entry.score,
        accuracy: entry.accuracy,
        maxCombo: entry.maxCombo,
        perfect: entry.perfect,
        great: entry.great,
        ok: entry.ok,
        miss: entry.miss,
        failed: entry.failed,
        rank: entry.rank,
        tampered: entry.tampered,
        ratingBefore: profile.rating - delta,
        ratingAfter: profile.rating,
        ratingDelta: delta,
        streak: profile.streak,
        badges: profile.badges,
      };
    });

    if (room.selectedTrack) {
      storage.recordMatchOutcome({
        id: room.selectedTrack.matchNonce,
        roomName: room.name,
        mode: room.mode,
        trackTitle: room.selectedTrack.title,
        youtubeId: room.selectedTrack.youtubeId,
        difficulty: room.selectedTrack.difficulty,
        winnerName: resultsPayload[0]?.name || '—',
        winnerScore: resultsPayload[0]?.score || 0,
        playerCount: resultsPayload.length,
        playedAt: Date.now(),
      });
    }

    storage.scheduleSave();

    broadcastRoom(room, {
      type: 'match_results',
      matchNonce: room.selectedTrack?.matchNonce || '',
      mode: room.mode,
      track: room.selectedTrack,
      isDraw: isTieForFirst,
      results: resultsPayload,
      leaderboard: storage.getGlobalLeaderboard(25),
    });

    broadcastRoom(room, { type: 'room_state', room: serializeRoomState(room) });
    broadcastLobbyDirectory();
  }

  function checkMatchCompletion(room) {
    if (room.status !== 'playing') return;
    const allStates = Array.from(room.liveStates.values());
    if (allStates.length === 0) return;

    const allDone = allStates.every((st) => st.finished || st.failed);
    if (allDone) {
      finalizeMatch(room);
      return;
    }

    // Sudden Death: if more than 1 player started and <= 1 survivor remains, give 2.5s grace or finish when last finishes
    const anyDone = allStates.some((st) => st.finished || st.failed);
    if (anyDone && !room.finishGraceTimer) {
      // Safety net so a disconnected/stalled client cannot freeze results forever (25s grace after first finish)
      room.finishGraceTimer = setTimeout(() => {
        finalizeMatch(room);
      }, 25000);
    }
  }

  function checkAdminAuth(req) {
    const header = req.headers.authorization || '';
    const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!bearer || bearer.length !== config.adminToken.length) return false;
    return crypto.timingSafeEqual(Buffer.from(bearer), Buffer.from(config.adminToken));
  }

  // HTTP Server (REST API + Icon + Built-in Admin Dashboard)
  const httpServer = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      });
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;

    try {
      if (req.method === 'GET' && pathname === '/') {
        if (process.env.CP_ROOT_PLAY === '1') {
          res.writeHead(302, { Location: '/play/' });
          res.end();
          return;
        }
        const html = renderAdminDashboardHtml();
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(html);
        return;
      }

      if (req.method === 'GET' && (pathname === '/admin' || pathname === '/admin/')) {
        const html = renderAdminDashboardHtml();
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(html);
        return;
      }

      // Built-in CrazyPulse Web / Smart TV Player (/play or /tv)
      if (req.method === 'GET' && (pathname === '/tv' || pathname === '/tv/')) {
        res.writeHead(302, { Location: '/play/?tv=1' });
        res.end();
        return;
      }

      if (req.method === 'GET' && pathname === '/play') {
        const qs = parsedUrl.search || '';
        res.writeHead(302, { Location: `/play/${qs}` });
        res.end();
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/play/')) {
        const sub = pathname.slice('/play/'.length);
        if (sub && serveStaticFile(res, webDistDir, sub)) {
          return;
        }
        if (serveStaticFile(res, webDistDir, 'index.html')) {
          return;
        }
        return sendJson(res, 404, {
          error: 'Web player dist/ not built yet. Run "npm run build" in crazypulse root.',
        });
      }

      if (
        req.method === 'GET' &&
        (pathname.startsWith('/assets/') || pathname === '/favicon.png') &&
        serveStaticFile(res, webDistDir, pathname)
      ) {
        return;
      }

      // Server-side TV / Web Media & Beatmap APIs (offloads download + FFT off 1 GB RAM TVs)
      if (req.method === 'GET' && pathname === '/api/tv/songs') {
        return sendJson(res, 200, {
          songs: tvMedia.listCachedSongs(),
          featuredSongs: storage.getSettings().featuredSongs || [],
        });
      }

      if (req.method === 'POST' && pathname === '/api/tv/import') {
        const body = await readJsonBody(req);
        const rawUrl = typeof body.url === 'string' ? body.url : String(body.youtubeId || '');
        const includeVideo = Boolean(body.includeVideo);
        const forceReanalyze = Boolean(body.forceReanalyze);
        const song = await tvMedia.importYouTubeTrack(rawUrl, { includeVideo, forceReanalyze });
        return sendJson(res, 200, { ok: true, song });
      }

      if (req.method === 'GET' && pathname.startsWith('/api/tv/media/')) {
        const ytId = pathname.slice('/api/tv/media/'.length).replace(/\/+$/, '');
        const preferVideo = parsedUrl.searchParams.get('video') === '1';
        const media = tvMedia.getMediaFile(ytId, preferVideo);
        if (!media) {
          return sendJson(res, 404, { error: 'Cached media not found' });
        }
        return streamMediaFile(req, res, media.filePath, media.contentType);
      }

      if (req.method === 'GET' && pathname.startsWith('/api/tv/thumb/')) {
        const ytId = pathname.slice('/api/tv/thumb/'.length).replace(/\/+$/, '');
        const thumbPath = tvMedia.getThumbFile(ytId);
        if (!thumbPath) {
          return sendJson(res, 404, { error: 'Thumbnail not found' });
        }
        const buf = fs.readFileSync(thumbPath);
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Content-Length': String(buf.length),
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=86400',
        });
        res.end(buf);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, version: SERVER_VERSION, uptimeSec: Math.round(process.uptime()) });
      }

      if (req.method === 'GET' && pathname === '/api/info') {
        return sendJson(res, 200, serializeServerInfo());
      }

      if (req.method === 'GET' && pathname === '/api/icon') {
        const icon = iconManager.getIcon();
        const etag = `"${icon.hash}"`;
        if (req.headers['if-none-match'] === etag) {
          res.writeHead(304, { 'Access-Control-Allow-Origin': '*', ETag: etag });
          res.end();
          return;
        }
        res.writeHead(200, {
          'Content-Type': icon.mime,
          'Content-Length': String(icon.buffer.length),
          'Access-Control-Allow-Origin': '*',
          ETag: etag,
          'Cache-Control': 'public, max-age=300',
        });
        res.end(icon.buffer);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/featured') {
        return sendJson(res, 200, {
          featuredSongs: storage.getSettings().featuredSongs || [],
          dailyChallenge: storage.getDailyChallenge(),
        });
      }

      if (req.method === 'GET' && pathname === '/api/leaderboard') {
        const ytId = parsedUrl.searchParams.get('youtubeId');
        const diff = parsedUrl.searchParams.get('difficulty') || 'normal';
        return sendJson(res, 200, {
          players: storage.getGlobalLeaderboard(30),
          recentMatches: storage.db.recentMatches.slice(0, 20),
          songScores:
            ytId && YT_ID_RE.test(ytId) && VALID_DIFFS.has(diff)
              ? storage.getSongLeaderboard(ytId, diff)
              : [],
        });
      }

      // Admin APIs
      if (pathname.startsWith('/api/admin/')) {
        if (!checkAdminAuth(req)) {
          return sendJson(res, 401, { error: 'Unauthorized: invalid Admin Token' });
        }

        if (req.method === 'GET' && pathname === '/api/admin/state') {
          const onlinePlayers = Array.from(clients.values())
            .filter((c) => c.authed)
            .map((c) => ({
              id: c.playerId,
              name: c.playerName,
              rating: storage.getOrCreatePlayer(c.playerId, c.playerName).rating,
              roomCode: c.roomId ? rooms.get(c.roomId)?.code || null : null,
            }));
          return sendJson(res, 200, {
            settings: storage.getSettings(),
            onlinePlayers,
            rooms: Array.from(rooms.values()).map(serializeRoomSummary),
            bans: storage.db.bans,
          });
        }

        if (req.method === 'POST' && pathname === '/api/admin/settings') {
          const body = await readJsonBody(req);
          const patch = {};
          if (typeof body.name === 'string') patch.name = sanitizeString(body.name, 48, config.name);
          if (typeof body.motd === 'string') patch.motd = sanitizeString(body.motd, 180, config.motd);
          if (typeof body.accentColor === 'string') {
            patch.accentColor = sanitizeHexColor(body.accentColor, '#7c3aed');
          }
          storage.updateSettings(patch);
          if (!iconManager.getIcon().isCustom) {
            iconManager.reload();
          }
          pushServerInfoUpdate();
          return sendJson(res, 200, { ok: true, settings: storage.getSettings() });
        }

        if (req.method === 'POST' && pathname === '/api/admin/icon') {
          const body = await readJsonBody(req, 900 * 1024);
          const updated = body.reset
            ? iconManager.resetCustomIcon()
            : iconManager.saveUploadedBase64(body.imageBase64);
          pushServerInfoUpdate();
          return sendJson(res, 200, {
            ok: true,
            isCustom: updated.isCustom,
            iconHash: updated.hash,
            iconUrl: `/api/icon?v=${updated.hash}`,
          });
        }

        if (req.method === 'POST' && pathname === '/api/admin/broadcast') {
          const body = await readJsonBody(req);
          const message = sanitizeString(body.message, 180, '');
          if (!message) return sendJson(res, 400, { error: 'Announcement message cannot be empty' });
          const announcement = { message, at: Date.now() };
          storage.updateSettings({ announcement });
          broadcastAll({ type: 'server_announcement', announcement });
          return sendJson(res, 200, { ok: true, announcement });
        }

        if (req.method === 'POST' && pathname === '/api/admin/featured') {
          const body = await readJsonBody(req);
          const list = [...(storage.getSettings().featuredSongs || [])];
          if (body.action === 'remove') {
            const next = list.filter((s) => s.youtubeId !== body.youtubeId);
            storage.updateSettings({ featuredSongs: next });
            pushServerInfoUpdate();
            return sendJson(res, 200, { ok: true, featuredSongs: next });
          }
          const ytId = extractYoutubeId(body.youtubeUrlOrId || body.youtubeId || '');
          if (!ytId) return sendJson(res, 400, { error: 'Invalid YouTube URL or 11-character ID' });
          const entry = {
            youtubeId: ytId,
            title: sanitizeString(body.title, 120, 'Featured Track'),
            artist: sanitizeString(body.artist, 80, 'YouTube'),
            difficulty: VALID_DIFFS.has(body.difficulty) ? body.difficulty : 'normal',
            tag: sanitizeString(body.tag, 24, 'Featured'),
          };
          const next = [entry, ...list.filter((s) => s.youtubeId !== ytId)].slice(0, 50);
          storage.updateSettings({ featuredSongs: next });
          pushServerInfoUpdate();
          return sendJson(res, 200, { ok: true, featuredSongs: next });
        }

        if (req.method === 'POST' && pathname === '/api/admin/kick') {
          const body = await readJsonBody(req);
          const targetId = sanitizeString(body.playerId, 64, '');
          const shouldBan = Boolean(body.ban);
          for (const c of clients.values()) {
            if (c.playerId === targetId) {
              if (shouldBan) storage.banPlayer(c.playerId, c.ip, 'Banned by server admin');
              safeSend(c.ws, {
                type: 'error',
                code: shouldBan ? 'BANNED' : 'KICKED',
                message: shouldBan
                  ? 'You have been banned from this server.'
                  : 'You were kicked from this server.',
              });
              c.ws.close(4003, shouldBan ? 'Banned' : 'Kicked');
            }
          }
          return sendJson(res, 200, { ok: true });
        }

        return sendJson(res, 404, { error: 'Unknown admin endpoint' });
      }

      return sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      return sendJson(res, 400, { error: err?.message || 'Request failed' });
    }
  });

  // Authoritative WebSocket Server
  const wss = new WebSocketServer({ server: httpServer, path: '/ws', maxPayload: 64 * 1024 });

  wss.on('connection', (ws, req) => {
    const socketId = crypto.randomBytes(10).toString('hex');
    const ip = getClientIp(req);
    const client = {
      socketId,
      ws,
      ip,
      authed: false,
      playerId: null,
      playerName: 'PulsePlayer',
      roomId: null,
      lastChatMs: 0,
      lastLiveMs: 0,
      isAlive: true,
    };
    clients.set(socketId, client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', (rawBuf) => {
      let msg;
      try {
        msg = JSON.parse(rawBuf.toString('utf8'));
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      // Clock sync ping allowed anytime
      if (msg.type === 'ping') {
        safeSend(ws, {
          type: 'pong',
          clientTs: Number(msg.clientTs) || Date.now(),
          serverTimeMs: Date.now(),
        });
        return;
      }

      if (msg.type === 'auth') {
        const playerName = sanitizeString(msg.playerName, 20, 'PulsePlayer');
        const clientId = sanitizeString(msg.clientId, 48, '') || `p-${crypto.randomBytes(8).toString('hex')}`;

        const ban = storage.isBanned(clientId, ip);
        if (ban) {
          safeSend(ws, { type: 'auth_error', message: ban.reason || 'You are banned from this server.' });
          ws.close(4003, 'Banned');
          return;
        }

        if (config.password && String(msg.password || '') !== config.password) {
          safeSend(ws, { type: 'auth_error', message: 'Incorrect server password.' });
          ws.close(4001, 'Invalid password');
          return;
        }

        const authedCount = Array.from(clients.values()).filter((c) => c.authed).length;
        if (authedCount >= config.maxPlayers) {
          safeSend(ws, { type: 'auth_error', message: 'Server is full. Try again later.' });
          ws.close(4002, 'Server full');
          return;
        }

        // Kick any previous stale socket for the exact same clientId
        for (const other of clients.values()) {
          if (other.socketId !== socketId && other.playerId === clientId) {
            leaveCurrentRoom(other);
            other.ws.close(4000, 'Reconnected elsewhere');
            clients.delete(other.socketId);
          }
        }

        client.authed = true;
        client.playerId = clientId;
        client.playerName = playerName;

        const profile = storage.getOrCreatePlayer(clientId, playerName);

        safeSend(ws, {
          type: 'welcome',
          playerId: clientId,
          profile,
          serverInfo: serializeServerInfo(),
          rooms: Array.from(rooms.values())
            .filter((r) => !r.isPrivate)
            .map(serializeRoomSummary),
          featuredSongs: storage.getSettings().featuredSongs || [],
          dailyChallenge: storage.getDailyChallenge(),
          leaderboard: storage.getGlobalLeaderboard(30),
          recentMatches: storage.db.recentMatches.slice(0, 20),
          chatHistory: lobbyChat.slice(-40),
          serverTimeMs: Date.now(),
        });

        broadcastLobbyDirectory();
        return;
      }

      if (!client.authed) {
        safeSend(ws, { type: 'error', code: 'NOT_AUTHED', message: 'Authenticate first.' });
        return;
      }

      if (msg.type === 'create_room') {
        leaveCurrentRoom(client);
        const mode = MATCH_MODES[msg.mode] ? msg.mode : 'classic';
        const isPrivate = Boolean(msg.isPrivate) || !config.allowPublicRooms;
        const maxPlayers = Math.max(
          2,
          Math.min(config.maxPlayersPerRoom, Number(msg.maxPlayers) || config.maxPlayersPerRoom)
        );
        const roomName = sanitizeString(msg.name, 40, `${client.playerName}'s Room`);
        const password = sanitizeString(msg.password, 32, '');

        let code = generateRoomCode();
        while (Array.from(rooms.values()).some((r) => r.code === code)) {
          code = generateRoomCode();
        }

        const room = {
          id: crypto.randomBytes(8).toString('hex'),
          code,
          name: roomName,
          mode,
          isPrivate,
          password,
          status: 'lobby',
          hostPlayerId: client.playerId,
          maxPlayers,
          selectedTrack: null,
          members: new Map(),
          liveStates: new Map(),
          chat: [],
          countdownTimer: null,
          finishGraceTimer: null,
          lastScoreBroadcastMs: 0,
        };

        room.members.set(client.playerId, {
          socketId: client.socketId,
          playerId: client.playerId,
          name: client.playerName,
          spectator: false,
          readyStatus: 'idle',
          readyPercent: 0,
          readyMessage: '',
        });

        rooms.set(room.id, room);
        client.roomId = room.id;

        safeSend(ws, { type: 'room_joined', room: serializeRoomState(room) });
        broadcastLobbyDirectory();
        return;
      }

      if (msg.type === 'join_room') {
        const lookup = sanitizeString(msg.roomId || msg.roomCode, 40, '');
        const cleanCode = lookup.toUpperCase().replace(/[^A-Z0-9]/g, '');
        let target = rooms.get(lookup);
        if (!target) {
          for (const r of rooms.values()) {
            if (r.code.replace(/-/g, '') === cleanCode) {
              target = r;
              break;
            }
          }
        }

        if (!target) {
          safeSend(ws, { type: 'error', code: 'ROOM_NOT_FOUND', message: 'Room not found. Double-check the room code.' });
          return;
        }
        if (target.members.size >= target.maxPlayers) {
          safeSend(ws, { type: 'error', code: 'ROOM_FULL', message: 'This room is already full.' });
          return;
        }
        if (target.password && String(msg.password || '') !== target.password) {
          safeSend(ws, { type: 'error', code: 'ROOM_PASSWORD', message: 'Incorrect room password.' });
          return;
        }

        leaveCurrentRoom(client);
        client.roomId = target.id;
        target.members.set(client.playerId, {
          socketId: client.socketId,
          playerId: client.playerId,
          name: client.playerName,
          spectator: target.status === 'playing', // auto-spectate if joining mid-match!
          readyStatus: 'idle',
          readyPercent: 0,
          readyMessage: target.status === 'playing' ? 'Spectating match in progress' : '',
        });

        safeSend(ws, { type: 'room_joined', room: serializeRoomState(target) });
        broadcastRoom(target, { type: 'room_state', room: serializeRoomState(target) });
        broadcastLobbyDirectory();
        return;
      }

      if (msg.type === 'leave_room') {
        leaveCurrentRoom(client);
        safeSend(ws, { type: 'room_left' });
        return;
      }

      if (msg.type === 'set_room_mode') {
        const room = client.roomId ? rooms.get(client.roomId) : null;
        if (!room || room.hostPlayerId !== client.playerId || room.status === 'playing') return;
        if (MATCH_MODES[msg.mode]) {
          room.mode = msg.mode;
          broadcastRoom(room, { type: 'room_state', room: serializeRoomState(room) });
          broadcastLobbyDirectory();
        }
        return;
      }

      if (msg.type === 'toggle_spectator') {
        const room = client.roomId ? rooms.get(client.roomId) : null;
        if (!room || room.status === 'playing') return;
        const member = room.members.get(client.playerId);
        if (!member) return;
        member.spectator = !member.spectator;
        if (member.spectator) {
          member.readyStatus = 'ready';
          member.readyPercent = 100;
          member.readyMessage = 'Spectating';
        } else {
          member.readyStatus = 'idle';
          member.readyPercent = 0;
          member.readyMessage = '';
        }
        broadcastRoom(room, { type: 'room_state', room: serializeRoomState(room) });
        return;
      }

      if (msg.type === 'select_track') {
        const room = client.roomId ? rooms.get(client.roomId) : null;
        if (!room || room.hostPlayerId !== client.playerId) return;
        const t = msg.track;
        if (!t || !YT_ID_RE.test(t.youtubeId) || !VALID_DIFFS.has(t.difficulty)) return;

        room.status = 'lobby';
        room.selectedTrack = {
          youtubeId: t.youtubeId,
          title: sanitizeString(t.title, 120, 'Untitled Track'),
          artist: sanitizeString(t.artist, 80, 'YouTube'),
          durationSec: Math.max(0, Math.min(3600, Number(t.durationSec) || 0)),
          difficulty: t.difficulty,
          gameMode: ['normal', 'vibe', 'piano'].includes(t.gameMode) ? t.gameMode : 'normal',
          expectedNoteCount: Math.max(1, Math.min(10000, Math.floor(Number(t.expectedNoteCount) || 1))),
          matchNonce: generateMatchNonce(),
        };

        for (const m of room.members.values()) {
          if (m.spectator) {
            m.readyStatus = 'ready';
            m.readyPercent = 100;
            m.readyMessage = 'Spectating';
          } else if (m.playerId === client.playerId && t.hostAlreadyCached !== false) {
            m.readyStatus = 'ready';
            m.readyPercent = 100;
            m.readyMessage = 'Ready';
          } else {
            m.readyStatus = 'idle';
            m.readyPercent = 0;
            m.readyMessage = 'Checking track...';
          }
        }

        broadcastRoom(room, {
          type: 'track_selected',
          track: room.selectedTrack,
          room: serializeRoomState(room),
        });
        broadcastLobbyDirectory();
        return;
      }

      if (msg.type === 'download_status') {
        const room = client.roomId ? rooms.get(client.roomId) : null;
        if (!room) return;
        const member = room.members.get(client.playerId);
        if (!member || member.spectator) return;
        if (!VALID_READY.has(msg.status)) return;

        member.readyStatus = msg.status;
        member.readyPercent = Math.max(0, Math.min(100, Math.round(Number(msg.percent) || 0)));
        member.readyMessage = sanitizeString(msg.message, 120, '');

        // When the host started a parallel download before analyzing, fill in real title/notes on ready
        if (
          msg.status === 'ready' &&
          msg.trackMeta &&
          typeof msg.trackMeta === 'object' &&
          client.playerId === room.hostPlayerId &&
          room.selectedTrack &&
          msg.trackMeta.youtubeId === room.selectedTrack.youtubeId
        ) {
          room.selectedTrack.title = sanitizeString(
            msg.trackMeta.title,
            120,
            room.selectedTrack.title
          );
          room.selectedTrack.artist = sanitizeString(
            msg.trackMeta.artist,
            80,
            room.selectedTrack.artist
          );
          const dur = Number(msg.trackMeta.durationSec);
          if (Number.isFinite(dur) && dur > 0) {
            room.selectedTrack.durationSec = Math.max(0, Math.min(3600, dur));
          }
          const notes = Math.floor(Number(msg.trackMeta.expectedNoteCount) || 0);
          if (notes > 0) {
            room.selectedTrack.expectedNoteCount = Math.max(1, Math.min(10000, notes));
          }
        }

        broadcastRoom(room, { type: 'room_state', room: serializeRoomState(room) });
        return;
      }

      if (msg.type === 'start_match') {
        const room = client.roomId ? rooms.get(client.roomId) : null;
        if (!room || room.hostPlayerId !== client.playerId) return;
        if (!room.selectedTrack || room.status === 'countdown' || room.status === 'playing') return;

        const activePlayers = Array.from(room.members.values()).filter((m) => !m.spectator);
        if (activePlayers.length === 0) {
          safeSend(ws, { type: 'error', code: 'NO_PLAYERS', message: 'At least one active player is needed to start.' });
          return;
        }
        if (!activePlayers.every((m) => m.readyStatus === 'ready')) {
          safeSend(ws, {
            type: 'error',
            code: 'NOT_READY',
            message: 'All active players must finish downloading before starting.',
          });
          return;
        }

        room.status = 'countdown';
        room.liveStates.clear();
        for (const p of activePlayers) {
          room.liveStates.set(p.playerId, createEmptyLiveState(p.playerId, p.name));
        }

        const startAtUtcMs = Date.now() + 3400;
        broadcastRoom(room, {
          type: 'match_countdown',
          startAtUtcMs,
          matchNonce: room.selectedTrack.matchNonce,
          mode: room.mode,
          track: room.selectedTrack,
        });
        broadcastRoom(room, { type: 'room_state', room: serializeRoomState(room) });

        if (room.countdownTimer) clearTimeout(room.countdownTimer);
        room.countdownTimer = setTimeout(() => {
          room.countdownTimer = null;
          if (!rooms.has(room.id) || room.status !== 'countdown') return;
          room.status = 'playing';
          broadcastLiveScoreboard(room);
          broadcastLobbyDirectory();
        }, 3200);
        return;
      }

      if (msg.type === 'live_update') {
        const room = client.roomId ? rooms.get(client.roomId) : null;
        if (!room || (room.status !== 'playing' && room.status !== 'countdown')) return;
        if (!room.liveStates.has(client.playerId)) return;

        const now = Date.now();
        if (!msg.finished && !msg.failed && now - client.lastLiveMs < 100) return;
        client.lastLiveMs = now;

        const prev = room.liveStates.get(client.playerId);
        const verified = verifyPlayerUpdate(prev, msg, room.selectedTrack, room.mode);
        room.liveStates.set(client.playerId, verified);

        if (verified.finished || verified.failed || now - room.lastScoreBroadcastMs >= 160) {
          room.lastScoreBroadcastMs = now;
          broadcastLiveScoreboard(room);
        }

        checkMatchCompletion(room);
        return;
      }

      if (msg.type === 'return_lobby') {
        const room = client.roomId ? rooms.get(client.roomId) : null;
        if (!room) return;
        if (room.status === 'playing' && room.liveStates.has(client.playerId)) {
          const st = room.liveStates.get(client.playerId);
          st.failed = true;
          st.finished = true;
          broadcastLiveScoreboard(room);
          checkMatchCompletion(room);
        } else if (room.hostPlayerId === client.playerId && room.status === 'results') {
          room.status = 'lobby';
          broadcastRoom(room, { type: 'room_state', room: serializeRoomState(room) });
        }
        return;
      }

      if (msg.type === 'chat_send') {
        const now = Date.now();
        if (now - client.lastChatMs < 650) return; // anti-spam
        client.lastChatMs = now;

        const text = sanitizeString(msg.text, 220, '');
        if (!text) return;

        const chatItem = {
          id: crypto.randomBytes(6).toString('hex'),
          scope: msg.scope === 'room' && client.roomId ? 'room' : 'lobby',
          playerId: client.playerId,
          playerName: client.playerName,
          text,
          at: now,
        };

        if (chatItem.scope === 'room') {
          const room = rooms.get(client.roomId);
          if (!room) return;
          room.chat.push(chatItem);
          if (room.chat.length > 60) room.chat.shift();
          broadcastRoom(room, { type: 'chat_message', message: chatItem });
        } else {
          lobbyChat.push(chatItem);
          if (lobbyChat.length > 60) lobbyChat.shift();
          broadcastAll({ type: 'chat_message', message: chatItem });
        }
        return;
      }

      if (msg.type === 'reaction') {
        const room = client.roomId ? rooms.get(client.roomId) : null;
        if (!room) return;
        const emote = typeof msg.emote === 'string' && ALLOWED_REACTIONS.has(msg.emote)
          ? msg.emote
          : null;
        if (!emote) return;
        broadcastRoom(room, {
          type: 'room_reaction',
          playerId: client.playerId,
          playerName: client.playerName,
          emote,
          at: Date.now(),
        });
        return;
      }

      if (msg.type === 'submit_solo_score') {
        if (!config.allowSoloScoreSync) return;
        if (!YT_ID_RE.test(msg.youtubeId) || !VALID_DIFFS.has(msg.difficulty)) return;

        const perfect = Math.max(0, Math.floor(Number(msg.perfect) || 0));
        const great = Math.max(0, Math.floor(Number(msg.great) || 0));
        const ok = Math.max(0, Math.floor(Number(msg.ok) || 0));
        const miss = Math.max(0, Math.floor(Number(msg.miss) || 0));
        const maxCombo = Math.max(0, Math.floor(Number(msg.maxCombo) || 0));
        const score = Math.max(0, Math.floor(Number(msg.score) || 0));
        const expectedNotes = Math.max(1, Math.min(10000, Math.floor(Number(msg.expectedNoteCount) || 1)));
        const totalHits = perfect + great + ok + miss;

        // Server-side solo anti-cheat ceiling check
        const maxMult = 1 + Math.min(maxCombo, 200) / 40;
        const maxScoreCeiling = Math.ceil(
          (perfect * 300 + great * 100 + ok * 50) * maxMult + totalHits * 480 + 1800
        );
        if (totalHits > expectedNotes + 8 || score > maxScoreCeiling) {
          return;
        }

        const accuracy = Number(calculateAccuracy(perfect, great, ok, miss).toFixed(2));
        const rank = calculateRank(accuracy, miss);

        const { profile, isSongRecord } = storage.recordSoloPlay(client.playerId, client.playerName, {
          youtubeId: msg.youtubeId,
          title: sanitizeString(msg.title, 120, 'Track'),
          difficulty: msg.difficulty,
          score,
          accuracy,
          maxCombo,
          rank,
          mode: 'solo',
        });

        safeSend(ws, {
          type: 'solo_score_recorded',
          profile,
          isSongRecord,
          leaderboard: storage.getGlobalLeaderboard(30),
        });
        return;
      }

      if (msg.type === 'request_leaderboard') {
        const ytId = typeof msg.youtubeId === 'string' && YT_ID_RE.test(msg.youtubeId)
          ? msg.youtubeId
          : null;
        const diff = VALID_DIFFS.has(msg.difficulty) ? msg.difficulty : 'normal';
        safeSend(ws, {
          type: 'leaderboard_data',
          players: storage.getGlobalLeaderboard(30),
          recentMatches: storage.db.recentMatches.slice(0, 20),
          songScores: ytId ? storage.getSongLeaderboard(ytId, diff) : [],
        });
      }
    });

    ws.on('close', () => {
      leaveCurrentRoom(client);
      clients.delete(socketId);
      if (client.authed) {
        broadcastLobbyDirectory();
      }
    });

    ws.on('error', () => {
      leaveCurrentRoom(client);
      clients.delete(socketId);
    });
  });

  // Heartbeat to reap dead connections
  const heartbeat = setInterval(() => {
    for (const [id, c] of clients.entries()) {
      if (!c.isAlive) {
        leaveCurrentRoom(c);
        c.ws.terminate();
        clients.delete(id);
        continue;
      }
      c.isAlive = false;
      try {
        c.ws.ping();
      } catch {
        // ignore
      }
    }
  }, 25000);

  return {
    config,
    storage,
    iconManager,
    httpServer,
    wss,
    start() {
      return new Promise((resolve) => {
        httpServer.listen(config.port, config.host, () => {
          const addr = httpServer.address();
          const actualPort = typeof addr === 'object' && addr ? addr.port : config.port;
          resolve({ port: actualPort, host: config.host });
        });
      });
    },
    async close() {
      clearInterval(heartbeat);
      for (const room of rooms.values()) {
        if (room.countdownTimer) clearTimeout(room.countdownTimer);
        if (room.finishGraceTimer) clearTimeout(room.finishGraceTimer);
      }
      storage.flushNow();
      await new Promise((resolve) => wss.close(() => resolve()));
      await new Promise((resolve) => httpServer.close(() => resolve()));
    },
  };
}

// Run directly when invoked via `node src/index.mjs`
const isDirectRun =
  process.argv[1] && new URL(`file://${process.argv[1]}`).href === import.meta.url;

if (isDirectRun) {
  const srv = createCrazyPulseServer();
  srv.start().then(({ host, port }) => {
    const icon = srv.iconManager.getIcon();
    console.log('');
    console.log('╔══════════════════════════════════════════════════════════════╗');
    console.log('║               CrazyPulse Dedicated Server v2.0               ║');
    console.log('╚══════════════════════════════════════════════════════════════╝');
    console.log(`  Server Name : ${srv.storage.getSettings().name}`);
    console.log(`  Listen Addr : http://${host}:${port}  (WebSocket: ws://${host}:${port}/ws)`);
    console.log(`  Admin Panel : http://localhost:${port}/`);
    console.log(`  Smart TV UI : http://localhost:${port}/tv  (VIDAA / Low-RAM 1GB Mode)`);
    console.log(`  Admin Token : ${srv.config.adminToken}`);
    console.log(`  Server Icon : ${icon.isCustom ? icon.filePath : 'Default SVG (drop server-icon.png in data/)'}`);
    console.log(`  Data Dir    : ${srv.config.dataDir}`);
    console.log('');
  });

  const shutdown = async () => {
    console.log('\n[CrazyPulse Server] Saving data and shutting down...');
    await srv.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
