import { DurableObject } from 'cloudflare:workers';
import {
  MATCH_MODES,
  computeRatingDeltas,
  createEmptyLiveState,
  sortStandings,
  verifyPlayerUpdate,
} from '../../server/src/anticheat.mjs';
import {
  CloudLeaderboardStore,
  MIN_PLAY_PROGRESS,
  isValidVideoId,
} from './leaderboardStore.mjs';

const SERVER_VERSION = '2.0.17-cloud';
const PROTOCOL_VERSION = 2;
const VALID_DIFFS = new Set(['song', 'easy', 'normal', 'hard', 'insane']);
const VALID_GAME_MODES = new Set(['normal', 'vibe', 'piano']);
const VALID_READY = new Set(['idle', 'fetching', 'downloading', 'analyzing', 'ready', 'error']);
const ALLOWED_REACTIONS = new Set(['GG!', '🔥', '💜', '⚡', 'FC!', '👑']);
const YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const SLUG_RE = /^cp-[a-f0-9]{8,20}$/;
const IDLE_EXPIRE_MS = 24 * 60 * 60 * 1000;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Player-Secret',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
};

async function sha256Hex(input) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(input)));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64) {
  const norm = String(b64).replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function signHmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function json(status, data, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function sanitizeString(raw, maxLen, fallback = '') {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
  return cleaned || fallback;
}

function sanitizeColor(raw, fallback = '#7c3aed') {
  if (typeof raw === 'string' && HEX_COLOR_RE.test(raw.trim())) {
    return raw.trim();
  }
  return fallback;
}

function randomHex(byteCount) {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[bytes[i] % chars.length];
    if (i === 2) out += '-';
  }
  return out;
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildDefaultSvg(serverName, accentColor) {
  const letters =
    String(serverName || 'CP')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('')
      .slice(0, 2) || 'CP';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${escapeXml(accentColor)}"/>
      <stop offset="100%" stop-color="#4c1d95"/>
    </linearGradient>
  </defs>
  <rect width="128" height="128" rx="28" fill="url(#bg)"/>
  <path d="M12 86 H38 L48 64 L58 98 L70 46 L81 90 L90 86 H116" stroke="rgba(255,255,255,0.28)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  <text x="64" y="68" text-anchor="middle" font-family="Inter,Segoe UI,Arial,sans-serif" font-weight="900" font-style="italic" font-size="42" fill="#ffffff">${escapeXml(letters)}</text>
</svg>`;
}

function safeSend(ws, obj) {
  try {
    ws.send(JSON.stringify(obj));
  } catch {
    // ignore closed socket
  }
}

async function readJsonLimited(request, maxBytes = 16384) {
  const len = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(len) && len > maxBytes) return null;
  const text = await request.text();
  if (text.length > maxBytes) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Lightweight per-isolate rate limiter (prevents spam without storing raw IPs)
const rateBuckets = new Map();
async function checkRateLimit(request, scope = 'create', maxPerMin = 8) {
  const rawIp = request.headers.get('CF-Connecting-IP') || 'anon';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${scope}:${rawIp}`));
  const key = `${scope}:${Array.from(new Uint8Array(digest).slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('')}`;
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || now - entry.windowStart > 60000) {
    rateBuckets.set(key, { windowStart: now, count: 1 });
    if (rateBuckets.size > 1000) {
      for (const [k, v] of rateBuckets) {
        if (now - v.windowStart > 60000) rateBuckets.delete(k);
      }
    }
    return true;
  }
  if (entry.count >= maxPerMin) return false;
  entry.count += 1;
  return true;
}

export class PulseServer extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    this.clients = new Map(); // socketId -> client state
    this.rooms = new Map(); // roomId -> room state
    this.lobbyChat = [];
    this.settings = {
      initialized: false,
      permanent: false,
      name: 'CrazyPulse Cloud Server',
      motd: '1-Klick Cloud Server · IP-geschützt · Bis zu 16 Spieler pro Raum',
      accentColor: '#7c3aed',
      password: '',
      maxPlayers: 64,
      maxPlayersPerRoom: 8,
      adminToken: '',
      hmacSecret: '',
      announcement: null,
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
    };
    this.recentMatches = [];
    this.leaderboardStore = new CloudLeaderboardStore(this.ctx.storage.sql);

    this.ctx.blockConcurrencyWhile(async () => {
      const saved = await this.ctx.storage.get([
        'settings',
        'players',
        'recentMatches',
        'songScores',
      ]);
      if (saved.get('settings')) this.settings = { ...this.settings, ...saved.get('settings') };
      if (saved.get('recentMatches')) this.recentMatches = saved.get('recentMatches');

      const migrated = this.leaderboardStore.migrateLegacyKv(
        saved.get('players'),
        saved.get('songScores')
      );
      if (migrated) {
        await this.ctx.storage.delete(['players', 'songScores']);
      }

      // Restore hibernated sockets' minimal attachment state if wake-up happened
      for (const ws of this.ctx.getWebSockets()) {
        const att = ws.deserializeAttachment();
        if (att && att.socketId) {
          this.clients.set(att.socketId, {
            ws,
            socketId: att.socketId,
            authed: Boolean(att.authed),
            playerId: att.playerId || '',
            playerName: att.playerName || 'PulsePlayer',
            roomId: null,
            lastChatMs: 0,
            lastLiveMs: 0,
          });
        }
      }
    });
  }

  getSocketClient(ws) {
    const att = ws.deserializeAttachment();
    if (!att?.socketId) return null;
    let client = this.clients.get(att.socketId);
    if (!client) {
      client = {
        ws,
        socketId: att.socketId,
        authed: Boolean(att.authed),
        playerId: att.playerId || '',
        playerName: att.playerName || 'PulsePlayer',
        roomId: null,
        lastChatMs: 0,
        lastLiveMs: 0,
      };
      this.clients.set(att.socketId, client);
    }
    return client;
  }

  saveAttachment(client) {
    try {
      client.ws.serializeAttachment({
        socketId: client.socketId,
        authed: client.authed,
        playerId: client.playerId,
        playerName: client.playerName,
      });
    } catch {
      // ignore
    }
  }

  async persistState() {
    this.settings.lastActiveAt = Date.now();
    await this.ctx.storage.put({
      settings: this.settings,
      recentMatches: this.recentMatches.slice(0, 40),
    });
  }

  getOrCreateProfile(playerId, name, avatarId) {
    return this.leaderboardStore.getOrCreateProfile(playerId, name, avatarId);
  }

  getGlobalLeaderboard(limit = 50, sortBy = 'rp') {
    return this.leaderboardStore.getGlobalPlayers(limit, sortBy);
  }

  getSongLeaderboard(ytId, diff, limit = 25) {
    return this.leaderboardStore.getSongLeaderboard(ytId, diff, limit);
  }

  recordSongScore(entry) {
    return this.leaderboardStore.recordPlay(entry);
  }

  serializeRoomSummary(room) {
    const host = room.members.get(room.hostPlayerId);
    return {
      id: room.id,
      code: room.code,
      name: room.name,
      mode: room.mode,
      isPrivate: room.isPrivate,
      hasPassword: Boolean(room.password),
      status: room.status,
      hostName: host?.name || 'Host',
      playerCount: room.members.size,
      maxPlayers: room.maxPlayers,
      trackTitle: room.selectedTrack?.title || null,
      trackDifficulty: room.selectedTrack?.difficulty || null,
    };
  }

  serializeRoomState(room) {
    const members = Array.from(room.members.values()).map((m) => {
      const p = this.getOrCreateProfile(m.playerId, m.name);
      return {
        playerId: m.playerId,
        name: m.name,
        rating: p.rating,
        badges: p.badges || [],
        isHost: m.playerId === room.hostPlayerId,
        spectator: m.spectator,
        readyStatus: m.readyStatus,
        readyPercent: m.readyPercent,
        readyMessage: m.readyMessage,
      };
    });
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

  serializeServerInfo() {
    const publicRooms = [];
    for (const room of this.rooms.values()) {
      if (!room.isPrivate) publicRooms.push(this.serializeRoomSummary(room));
    }
    return {
      name: this.settings.name,
      motd: this.settings.motd,
      version: SERVER_VERSION,
      protocolVersion: PROTOCOL_VERSION,
      accentColor: this.settings.accentColor,
      hasCustomIcon: false,
      iconUrl: '/api/icon',
      iconHash: this.settings.name.slice(0, 8),
      playersOnline: Array.from(this.clients.values()).filter((c) => c.authed).length,
      maxPlayers: this.settings.maxPlayers,
      maxPlayersPerRoom: this.settings.maxPlayersPerRoom,
      activeRooms: this.rooms.size,
      passwordRequired: Boolean(this.settings.password),
      allowSoloScoreSync: true,
      features: [
        'server-authoritative',
        'multi-player-rooms',
        'cloud-ddos-protected',
        'zero-ip-leak',
        'match-modes',
        'pulse-rating',
        'live-chat',
        'spectator-mode',
      ],
      dailyChallenge: null,
      publicRooms,
      announcement: this.settings.announcement,
      serverTimeMs: Date.now(),
    };
  }

  broadcastAll(payload) {
    const raw = JSON.stringify(payload);
    for (const c of this.clients.values()) {
      if (c.authed) {
        try {
          c.ws.send(raw);
        } catch {
          // ignore
        }
      }
    }
  }

  broadcastRoom(room, payload) {
    const raw = JSON.stringify(payload);
    for (const m of room.members.values()) {
      const c = this.clients.get(m.socketId);
      if (c) {
        try {
          c.ws.send(raw);
        } catch {
          // ignore
        }
      }
    }
  }

  broadcastLobbyDirectory() {
    const publicRooms = [];
    for (const room of this.rooms.values()) {
      if (!room.isPrivate) publicRooms.push(this.serializeRoomSummary(room));
    }
    const onlinePlayers = Array.from(this.clients.values())
      .filter((c) => c.authed)
      .map((c) => ({
        id: c.playerId,
        name: c.playerName,
        rating: this.getOrCreateProfile(c.playerId, c.playerName).rating,
        inRoom: Boolean(c.roomId),
      }));

    this.broadcastAll({
      type: 'lobby_update',
      rooms: publicRooms,
      onlinePlayers,
      playersOnline: onlinePlayers.length,
    });
  }

  async scheduleNextAlarm() {
    let soonest = Date.now() + IDLE_EXPIRE_MS;
    for (const room of this.rooms.values()) {
      if (room.status === 'countdown' && room.countdownEndAt) {
        soonest = Math.min(soonest, room.countdownEndAt);
      }
      if (room.status === 'playing' && room.finishGraceAt) {
        soonest = Math.min(soonest, room.finishGraceAt);
      }
    }
    await this.ctx.storage.setAlarm(soonest);
  }

  async alarm() {
    const now = Date.now();
    for (const room of this.rooms.values()) {
      if (room.status === 'countdown' && room.countdownEndAt && now >= room.countdownEndAt) {
        room.countdownEndAt = null;
        room.status = 'playing';
        this.broadcastLiveScoreboard(room);
        this.broadcastLobbyDirectory();
      } else if (room.status === 'playing' && room.finishGraceAt && now >= room.finishGraceAt) {
        room.finishGraceAt = null;
        await this.finalizeMatch(room);
      }
    }

    // Expire abandoned servers after 24h with 0 active clients (never expire permanent official server)
    const activeCount = this.ctx.getWebSockets().length;
    if (
      !this.settings.permanent &&
      activeCount === 0 &&
      now - (this.settings.lastActiveAt || 0) >= IDLE_EXPIRE_MS
    ) {
      await this.ctx.storage.deleteAll();
      return;
    }
    await this.scheduleNextAlarm();
  }

  broadcastLiveScoreboard(room) {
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

    this.broadcastRoom(room, {
      type: 'live_scoreboard',
      matchNonce: room.selectedTrack?.matchNonce || '',
      mode: room.mode,
      standings: ranked,
    });
  }

  async finalizeMatch(room) {
    if (room.status !== 'playing') return;
    room.status = 'results';
    room.finishGraceAt = null;

    const sorted = sortStandings(Array.from(room.liveStates.values()), room.mode);
    const rankedEntries = sorted.map((st, idx) => ({ ...st, placement: idx + 1 }));

    const profilesById = {};
    for (const entry of rankedEntries) {
      profilesById[entry.playerId] = this.getOrCreateProfile(entry.playerId, entry.name);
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
        const prevSum = profile.avgAccuracy * (profile.accuracySamples || 0);
        profile.accuracySamples = (profile.accuracySamples || 0) + 1;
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

      this.leaderboardStore.saveProfile(profile);

      if (!entry.tampered && room.selectedTrack) {
        const entryProgress = Math.max(0, Math.min(1, Number(entry.progress ?? (entry.failed ? 0 : 1))));
        if (entryProgress >= MIN_PLAY_PROGRESS) {
          const res = this.leaderboardStore.recordPlay(
            {
              syncKey: `mp:${room.selectedTrack.matchNonce}:${entry.playerId}`,
              playerId: entry.playerId,
              playerName: profile.name,
              avatarId: profile.avatarId,
              youtubeId: room.selectedTrack.youtubeId,
              title: room.selectedTrack.title,
              artist: room.selectedTrack.artist,
              difficulty: room.selectedTrack.difficulty,
              gameMode: room.selectedTrack.gameMode || 'normal',
              playSource: 'multiplayer',
              score: entry.score,
              accuracy: entry.accuracy,
              maxCombo: entry.maxCombo,
              perfect: entry.perfect,
              great: entry.great,
              ok: entry.ok,
              miss: entry.miss,
              rank: entry.rank,
              noFail: room.mode !== 'sudden_death',
              failed: entry.failed,
              progress: entryProgress,
              durationSec: room.selectedTrack.durationSec,
              expectedNoteCount: room.selectedTrack.expectedNoteCount,
              playedAt: Date.now(),
            },
            { verified: true }
          );
          if (res.profile) {
            profile.cloudRp = res.profile.cloudRp;
            profile.badges = res.profile.badges;
          }
        }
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
      this.recentMatches.unshift({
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
      this.recentMatches = this.recentMatches.slice(0, 40);
    }

    await this.persistState();

    this.broadcastRoom(room, {
      type: 'match_results',
      matchNonce: room.selectedTrack?.matchNonce || '',
      mode: room.mode,
      track: room.selectedTrack,
      isDraw: isTieForFirst,
      results: resultsPayload,
      leaderboard: this.getGlobalLeaderboard(25),
    });
    this.broadcastRoom(room, { type: 'room_state', room: this.serializeRoomState(room) });
    this.broadcastLobbyDirectory();
  }

  async checkMatchCompletion(room) {
    if (room.status !== 'playing') return;
    const allStates = Array.from(room.liveStates.values());
    if (!allStates.length) return;
    if (allStates.every((st) => st.finished || st.failed)) {
      await this.finalizeMatch(room);
      return;
    }
    if (allStates.some((st) => st.finished || st.failed) && !room.finishGraceAt) {
      room.finishGraceAt = Date.now() + 25000;
      await this.scheduleNextAlarm();
    }
  }

  async leaveCurrentRoom(client) {
    if (!client.roomId) return;
    const room = this.rooms.get(client.roomId);
    client.roomId = null;
    if (!room) return;

    room.members.delete(client.playerId);

    if (room.status === 'playing' && room.liveStates.has(client.playerId)) {
      const st = room.liveStates.get(client.playerId);
      st.finished = true;
      st.failed = true;
      await this.checkMatchCompletion(room);
    }

    if (room.members.size === 0) {
      this.rooms.delete(room.id);
    } else {
      if (room.hostPlayerId === client.playerId) {
        const nextHost = room.members.values().next().value;
        room.hostPlayerId = nextHost.playerId;
      }
      this.broadcastRoom(room, { type: 'room_state', room: this.serializeRoomState(room) });
    }
    this.broadcastLobbyDirectory();
  }

  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const isOfficialSlug = /^\/s\/official(?=\/|$)/.test(url.pathname || '');
    const pathname =
      (url.pathname || '/').replace(/^\/s\/[a-zA-Z0-9_-]{4,32}(?=\/|$)/, '') || '/';

    if (isOfficialSlug && !this.settings.initialized) {
      this.settings.initialized = true;
      this.settings.permanent = true;
      this.settings.name = 'CrazyPulse Official (Cloud)';
      this.settings.motd =
        'Offizieller Cloudflare-Server · DDoS-geschützt · Bis zu 16 Spieler pro Raum · Mobile & PC';
      this.settings.accentColor = '#7c3aed';
      this.settings.maxPlayers = 128;
      this.settings.maxPlayersPerRoom = 16;
      this.settings.adminToken = this.settings.adminToken || randomHex(20);
      this.settings.createdAt = Date.now();
      await this.persistState();
      await this.scheduleNextAlarm();
    }

    if (request.method === 'PUT' && pathname === '/_init') {
      const body = await readJsonLimited(request, 8192);
      this.settings.initialized = true;
      this.settings.name = sanitizeString(body?.name, 48, 'CrazyPulse Cloud Server');
      this.settings.motd = sanitizeString(
        body?.motd,
        180,
        '1-Klick Cloud Server · IP-geschützt · Bis zu 16 Spieler pro Raum'
      );
      this.settings.accentColor = sanitizeColor(body?.accentColor, '#7c3aed');
      this.settings.password = typeof body?.password === 'string' ? body.password.slice(0, 64) : '';
      this.settings.maxPlayersPerRoom = Math.max(
        2,
        Math.min(16, Math.floor(Number(body?.maxPlayersPerRoom) || 8))
      );
      this.settings.adminToken = this.settings.adminToken || randomHex(20);
      this.settings.createdAt = Date.now();
      await this.persistState();
      await this.scheduleNextAlarm();
      return json(200, {
        ok: true,
        adminToken: this.settings.adminToken,
        maxPlayersPerRoom: this.settings.maxPlayersPerRoom,
      });
    }

    if (!this.settings.initialized) {
      return json(404, { error: 'Server nicht gefunden oder abgelaufen.' });
    }

    if (pathname === '/ws') {
      if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
        return json(426, { error: 'WebSocket upgrade required.' });
      }
      const pair = new WebSocketPair();
      const [clientWs, serverWs] = Object.values(pair);
      const socketId = randomHex(8);
      this.ctx.acceptWebSocket(serverWs);
      const client = {
        ws: serverWs,
        socketId,
        authed: false,
        playerId: '',
        playerName: 'Guest',
        roomId: null,
        lastChatMs: 0,
        lastLiveMs: 0,
      };
      this.clients.set(socketId, client);
      this.saveAttachment(client);
      this.settings.lastActiveAt = Date.now();
      await this.scheduleNextAlarm();
      return new Response(null, { status: 101, webSocket: clientWs });
    }

    if (request.method === 'GET' && pathname === '/api/health') {
      return json(200, { ok: true, version: SERVER_VERSION, cloudProtected: true });
    }

    if (request.method === 'GET' && pathname === '/api/info') {
      this.settings.lastActiveAt = Date.now();
      return json(200, this.serializeServerInfo());
    }

    if (request.method === 'GET' && pathname === '/api/icon') {
      return new Response(buildDefaultSvg(this.settings.name, this.settings.accentColor), {
        status: 200,
        headers: {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'public, max-age=120',
          ...CORS_HEADERS,
        },
      });
    }

    if (request.method === 'GET' && pathname === '/api/featured') {
      return json(200, { featuredSongs: [], dailyChallenge: null });
    }

    if (request.method === 'GET' && pathname === '/api/leaderboard') {
      const ytId = url.searchParams.get('youtubeId');
      const diff = url.searchParams.get('difficulty') || 'normal';
      const sort = url.searchParams.get('sort') || 'rp';
      const videoSort = url.searchParams.get('videoSort') || 'plays';
      const search = url.searchParams.get('search') || '';
      return json(200, {
        players: this.leaderboardStore.getGlobalPlayers(50, sort),
        videos: this.leaderboardStore.getVideoLeaderboard(60, videoSort, search),
        recentPlays: this.leaderboardStore.getRecentPlays(40),
        recentMatches: this.recentMatches.slice(0, 20),
        songScores:
          ytId && isValidVideoId(ytId) && VALID_DIFFS.has(diff)
            ? this.getSongLeaderboard(ytId, diff)
            : [],
        stats: this.leaderboardStore.getSummaryStats(),
      });
    }

    if (request.method === 'GET' && pathname === '/api/leaderboard/player') {
      const playerId = url.searchParams.get('id') || '';
      const detail = this.leaderboardStore.getPlayerDetail(playerId);
      if (!detail) {
        return json(404, { error: 'Spieler nicht gefunden.' });
      }
      return json(200, detail);
    }

    if (request.method === 'GET' && pathname === '/api/leaderboard/video') {
      const ytId = url.searchParams.get('youtubeId') || '';
      const detail = this.leaderboardStore.getVideoDetail(ytId);
      if (!detail) {
        return json(404, { error: 'Video nicht gefunden.' });
      }
      return json(200, detail);
    }

    if (request.method === 'POST' && pathname === '/api/plays/session') {
      if (!(await checkRateLimit(request, 'play_session', 45))) {
        return json(429, { error: 'Zu viele Anfragen. Bitte warte kurz.' });
      }
      const body = await readJsonLimited(request, 8192);
      if (!body || typeof body !== 'object') {
        return json(400, { error: 'Ungültige Session-Daten.' });
      }
      const playerId = sanitizeString(body.playerId, 48, '');
      const youtubeId = String(body.youtubeId || '');
      const difficulty = String(body.difficulty || '');
      if (!playerId || !isValidVideoId(youtubeId) || !VALID_DIFFS.has(difficulty)) {
        return json(400, { error: 'Ungültige Spieler- oder Track-Daten.' });
      }
      const rawSecret =
        request.headers.get('X-Player-Secret') ||
        (typeof body.playerSecret === 'string' ? body.playerSecret : '');
      const secretHash = rawSecret && rawSecret.length >= 16 ? await sha256Hex(rawSecret) : '';
      if (secretHash && !this.leaderboardStore.verifyOrBindPlayerSecret(playerId, secretHash)) {
        return json(403, { error: 'Spieler-Identität konnte nicht verifiziert werden.' });
      }

      if (!this.settings.hmacSecret) {
        this.settings.hmacSecret = randomHex(32);
        await this.persistState();
      }

      const payloadObj = {
        n: randomHex(12),
        p: playerId,
        y: youtubeId,
        d: difficulty,
        dur: Math.max(0, Math.min(3600, Math.round(Number(body.durationSec) || 0))),
        exp: Math.max(0, Math.min(12000, Math.floor(Number(body.expectedNoteCount) || 0))),
        iat: Date.now(),
      };
      const encoded = toBase64Url(JSON.stringify(payloadObj));
      const sig = await signHmacHex(this.settings.hmacSecret, encoded);
      return json(200, {
        ok: true,
        runToken: `${encoded}.${sig}`,
        startedAt: payloadObj.iat,
      });
    }

    if (request.method === 'POST' && pathname === '/api/plays') {
      if (!(await checkRateLimit(request, 'plays', 30))) {
        return json(429, { error: 'Zu viele Anfragen. Bitte warte kurz.' });
      }
      const body = await readJsonLimited(request, 32768);
      if (!body || typeof body !== 'object') {
        return json(400, { error: 'Ungültige Nutzdaten.' });
      }

      const rawProg = Number(body.progress);
      if (!Number.isFinite(rawProg) || rawProg < MIN_PLAY_PROGRESS) {
        return json(400, {
          error: 'Runs zählen erst ab 50% Song-Fortschritt.',
          code: 'PROGRESS_TOO_LOW',
        });
      }

      const playerId = sanitizeString(body.playerId, 48, '');
      if (!playerId) {
        return json(400, { error: 'Ungültige Spieler-ID.' });
      }

      const rawSecret =
        request.headers.get('X-Player-Secret') ||
        (typeof body.playerSecret === 'string' ? body.playerSecret : '');
      const secretHash = rawSecret && rawSecret.length >= 16 ? await sha256Hex(rawSecret) : '';
      if (!secretHash) {
        return json(403, { error: 'Fehlende Client-Signatur.', code: 'MISSING_SECRET' });
      }
      if (!this.leaderboardStore.verifyOrBindPlayerSecret(playerId, secretHash)) {
        return json(403, { error: 'Spieler-Identität stimmt nicht überein.', code: 'FORBIDDEN' });
      }

      // Verify signed single-use run token & wall-clock elapsed duration for live solo plays
      const runToken = typeof body.runToken === 'string' ? body.runToken.trim() : '';
      if (!runToken || !this.settings.hmacSecret) {
        return json(403, { error: 'Ungültige oder fehlende Run-Session.', code: 'INVALID_SESSION' });
      }
      const parts = runToken.split('.');
      if (parts.length !== 2) {
        return json(403, { error: 'Run-Token beschädigt.', code: 'INVALID_SESSION' });
      }
      const [encodedPayload, providedSig] = parts;
      const expectedSig = await signHmacHex(this.settings.hmacSecret, encodedPayload);
      if (!timingSafeEqualStr(providedSig, expectedSig)) {
        return json(403, { error: 'Run-Signatur ungültig.', code: 'INVALID_SIGNATURE' });
      }

      let tokenData;
      try {
        tokenData = JSON.parse(fromBase64Url(encodedPayload));
      } catch {
        return json(403, { error: 'Run-Token ungültig.', code: 'INVALID_SESSION' });
      }

      if (
        !tokenData ||
        tokenData.p !== playerId ||
        tokenData.y !== body.youtubeId ||
        tokenData.d !== body.difficulty
      ) {
        return json(403, { error: 'Run-Token passt nicht zu Spieler/Track.', code: 'SESSION_MISMATCH' });
      }

      const elapsedMs = Date.now() - Number(tokenData.iat || 0);
      if (elapsedMs < 0 || elapsedMs > 4 * 60 * 60 * 1000) {
        return json(403, { error: 'Run-Session abgelaufen.', code: 'SESSION_EXPIRED' });
      }

      const tokenDurSec = Number(tokenData.dur || body.durationSec || 0);
      if (tokenDurSec >= 15) {
        // Must have actually played in real time (allowing up to 1.25x speed + slight margin)
        const minRealMs = tokenDurSec * Math.min(1, rawProg) * 0.68 * 1000;
        if (elapsedMs < minRealMs) {
          return json(400, {
            error: 'Run-Zeit zu kurz für den angegebenen Fortschritt.',
            code: 'SPEED_ANOMALY',
          });
        }
      }

      if (!this.leaderboardStore.checkLivePlayCooldown(playerId)) {
        return json(429, { error: 'Bitte warte kurz zwischen zwei Runs.', code: 'COOLDOWN' });
      }

      const tokenHash = await sha256Hex(runToken);
      if (!this.leaderboardStore.consumeRunToken(tokenHash, playerId)) {
        return json(409, { error: 'Dieser Run wurde bereits eingereicht.', code: 'REPLAY' });
      }

      const res = this.leaderboardStore.recordPlay(
        {
          ...body,
          expectedNoteCount: tokenData.exp > 0 ? tokenData.exp : body.expectedNoteCount,
          durationSec: tokenDurSec > 0 ? tokenDurSec : body.durationSec,
        },
        { secretHash, verified: true }
      );
      if (res.forbidden) {
        return json(403, { error: 'Spieler-Identität stimmt nicht überein.' });
      }
      if (!res.ok) {
        return json(400, { error: 'Play-Daten ungültig oder abgelehnt.' });
      }
      this.settings.lastActiveAt = Date.now();
      return json(200, {
        ok: true,
        inserted: res.inserted,
        verified: true,
        profile: res.profile,
        stats: this.leaderboardStore.getSummaryStats(),
      });
    }

    if (request.method === 'POST' && pathname === '/api/sync-plays') {
      if (!(await checkRateLimit(request, 'sync', 12))) {
        return json(429, { error: 'Zu viele Sync-Anfragen. Bitte warte kurz.' });
      }
      const body = await readJsonLimited(request, 262144);
      if (!body || typeof body !== 'object' || !Array.isArray(body.plays)) {
        return json(400, { error: 'Ungültiges Sync-Format.' });
      }
      const rawSecret =
        request.headers.get('X-Player-Secret') ||
        (typeof body.playerSecret === 'string' ? body.playerSecret : '');
      const secretHash = rawSecret && rawSecret.length >= 16 ? await sha256Hex(rawSecret) : '';
      if (!secretHash) {
        return json(403, { error: 'Fehlende Client-Signatur.' });
      }
      const res = this.leaderboardStore.recordPlaysBatch(
        body.playerId,
        body.playerName,
        body.avatarId,
        body.plays,
        Boolean(body.isBackfill),
        secretHash
      );
      if (!res) {
        return json(400, { error: 'Ungültige Spieler-ID.' });
      }
      if (res.forbidden) {
        return json(403, { error: 'Spieler-Identität stimmt nicht überein.' });
      }
      this.settings.lastActiveAt = Date.now();
      return json(200, {
        ok: true,
        insertedCount: res.insertedCount,
        skippedCount: res.skippedCount,
        profile: res.profile,
        stats: this.leaderboardStore.getSummaryStats(),
      });
    }

    if (request.method === 'POST' && pathname === '/api/admin/settings') {
      const auth = request.headers.get('Authorization') || '';
      const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      if (!this.settings.adminToken || bearer !== this.settings.adminToken) {
        return json(401, { error: 'Unauthorized' });
      }
      const body = await readJsonLimited(request, 8192);
      if (body?.name !== undefined) {
        this.settings.name = sanitizeString(body.name, 48, this.settings.name);
      }
      if (body?.motd !== undefined) {
        this.settings.motd = sanitizeString(body.motd, 180, this.settings.motd);
      }
      if (body?.accentColor !== undefined) {
        this.settings.accentColor = sanitizeColor(body.accentColor, this.settings.accentColor);
      }
      if (body?.password !== undefined) {
        this.settings.password = typeof body.password === 'string' ? body.password.slice(0, 64) : '';
      }
      if (body?.maxPlayersPerRoom !== undefined) {
        this.settings.maxPlayersPerRoom = Math.max(
          2,
          Math.min(16, Math.floor(Number(body.maxPlayersPerRoom) || 8))
        );
      }
      await this.persistState();
      this.broadcastAll({
        type: 'server_info_update',
        serverInfo: this.serializeServerInfo(),
        featuredSongs: [],
        dailyChallenge: null,
      });
      return json(200, { ok: true, serverInfo: this.serializeServerInfo() });
    }

    return json(404, { error: 'Not found' });
  }

  async webSocketMessage(ws, raw) {
    const client = this.getSocketClient(ws);
    if (!client) return;
    if (typeof raw === 'string' && raw.length > 16384) return;

    let msg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    this.settings.lastActiveAt = Date.now();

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
      const clientId = sanitizeString(msg.clientId, 48, '') || `p-${randomHex(8)}`;

      if (this.settings.password && String(msg.password || '') !== this.settings.password) {
        safeSend(ws, { type: 'auth_error', message: 'Incorrect server password.' });
        ws.close(4001, 'Invalid password');
        return;
      }

      const authedCount = Array.from(this.clients.values()).filter((c) => c.authed).length;
      if (authedCount >= this.settings.maxPlayers) {
        safeSend(ws, { type: 'auth_error', message: 'Server is full. Try again later.' });
        ws.close(4002, 'Server full');
        return;
      }

      for (const other of this.clients.values()) {
        if (other.socketId !== client.socketId && other.playerId === clientId) {
          await this.leaveCurrentRoom(other);
          try {
            other.ws.close(4000, 'Reconnected elsewhere');
          } catch {
            // ignore
          }
          this.clients.delete(other.socketId);
        }
      }

      const avatarId = sanitizeString(msg.avatarId, 32, 'heroine');
      client.authed = true;
      client.playerId = clientId;
      client.playerName = playerName;
      client.avatarId = avatarId;
      this.saveAttachment(client);

      const profile = this.getOrCreateProfile(clientId, playerName, avatarId);
      safeSend(ws, {
        type: 'welcome',
        playerId: clientId,
        profile,
        serverInfo: this.serializeServerInfo(),
        rooms: Array.from(this.rooms.values())
          .filter((r) => !r.isPrivate)
          .map((r) => this.serializeRoomSummary(r)),
        featuredSongs: [],
        dailyChallenge: null,
        leaderboard: this.getGlobalLeaderboard(30),
        recentMatches: this.recentMatches.slice(0, 20),
        chatHistory: this.lobbyChat.slice(-40),
        serverTimeMs: Date.now(),
      });
      this.broadcastLobbyDirectory();
      return;
    }

    if (!client.authed) {
      safeSend(ws, { type: 'error', code: 'NOT_AUTHED', message: 'Authenticate first.' });
      return;
    }

    if (msg.type === 'create_room') {
      await this.leaveCurrentRoom(client);
      const mode = MATCH_MODES[msg.mode] ? msg.mode : 'classic';
      const isPrivate = Boolean(msg.isPrivate);
      const maxPlayers = Math.max(
        2,
        Math.min(
          this.settings.maxPlayersPerRoom,
          Number(msg.maxPlayers) || this.settings.maxPlayersPerRoom
        )
      );
      const roomName = sanitizeString(msg.name, 40, `${client.playerName}'s Room`);
      const password = sanitizeString(msg.password, 32, '');

      let code = generateRoomCode();
      while (Array.from(this.rooms.values()).some((r) => r.code === code)) {
        code = generateRoomCode();
      }

      const room = {
        id: randomHex(8),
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
        countdownEndAt: null,
        finishGraceAt: null,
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

      this.rooms.set(room.id, room);
      client.roomId = room.id;

      safeSend(ws, { type: 'room_joined', room: this.serializeRoomState(room) });
      this.broadcastLobbyDirectory();
      return;
    }

    if (msg.type === 'join_room') {
      const lookup = sanitizeString(msg.roomId || msg.roomCode, 40, '');
      const cleanCode = lookup.toUpperCase().replace(/[^A-Z0-9]/g, '');
      let target = this.rooms.get(lookup);
      if (!target) {
        for (const r of this.rooms.values()) {
          if (r.code.replace(/-/g, '') === cleanCode) {
            target = r;
            break;
          }
        }
      }
      if (!target) {
        safeSend(ws, {
          type: 'error',
          code: 'ROOM_NOT_FOUND',
          message: 'Room not found. Double-check the room code.',
        });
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

      await this.leaveCurrentRoom(client);
      client.roomId = target.id;
      target.members.set(client.playerId, {
        socketId: client.socketId,
        playerId: client.playerId,
        name: client.playerName,
        spectator: target.status === 'playing',
        readyStatus: 'idle',
        readyPercent: 0,
        readyMessage: target.status === 'playing' ? 'Spectating match in progress' : '',
      });

      safeSend(ws, { type: 'room_joined', room: this.serializeRoomState(target) });
      this.broadcastRoom(target, { type: 'room_state', room: this.serializeRoomState(target) });
      this.broadcastLobbyDirectory();
      return;
    }

    if (msg.type === 'leave_room') {
      await this.leaveCurrentRoom(client);
      safeSend(ws, { type: 'room_left' });
      return;
    }

    if (msg.type === 'set_room_mode') {
      const room = client.roomId ? this.rooms.get(client.roomId) : null;
      if (!room || room.hostPlayerId !== client.playerId || room.status === 'playing') return;
      if (MATCH_MODES[msg.mode]) {
        room.mode = msg.mode;
        this.broadcastRoom(room, { type: 'room_state', room: this.serializeRoomState(room) });
        this.broadcastLobbyDirectory();
      }
      return;
    }

    if (msg.type === 'toggle_spectator') {
      const room = client.roomId ? this.rooms.get(client.roomId) : null;
      if (!room || room.status === 'playing') return;
      const member = room.members.get(client.playerId);
      if (!member) return;
      member.spectator = !member.spectator;
      member.readyStatus = member.spectator ? 'ready' : 'idle';
      member.readyPercent = member.spectator ? 100 : 0;
      member.readyMessage = member.spectator ? 'Spectating' : '';
      this.broadcastRoom(room, { type: 'room_state', room: this.serializeRoomState(room) });
      return;
    }

    if (msg.type === 'select_track') {
      const room = client.roomId ? this.rooms.get(client.roomId) : null;
      if (!room || room.hostPlayerId !== client.playerId) return;
      const t = msg.track;
      if (!t || !YT_ID_RE.test(t.youtubeId) || !VALID_DIFFS.has(t.difficulty)) return;

      room.status = 'lobby';
      room.countdownEndAt = null;
      room.finishGraceAt = null;
      room.selectedTrack = {
        youtubeId: t.youtubeId,
        title: sanitizeString(t.title, 120, 'Untitled Track'),
        artist: sanitizeString(t.artist, 80, 'YouTube'),
        durationSec: Math.max(0, Math.min(3600, Number(t.durationSec) || 0)),
        difficulty: t.difficulty,
        gameMode: VALID_GAME_MODES.has(t.gameMode) ? t.gameMode : 'normal',
        expectedNoteCount: Math.max(
          1,
          Math.min(10000, Math.floor(Number(t.expectedNoteCount) || 1))
        ),
        matchNonce: randomHex(12),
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

      this.broadcastRoom(room, {
        type: 'track_selected',
        track: room.selectedTrack,
        room: this.serializeRoomState(room),
      });
      this.broadcastLobbyDirectory();
      return;
    }

    if (msg.type === 'download_status') {
      const room = client.roomId ? this.rooms.get(client.roomId) : null;
      if (!room) return;
      const member = room.members.get(client.playerId);
      if (!member || member.spectator || !VALID_READY.has(msg.status)) return;

      member.readyStatus = msg.status;
      member.readyPercent = Math.max(0, Math.min(100, Math.round(Number(msg.percent) || 0)));
      member.readyMessage = sanitizeString(msg.message, 120, '');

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

      this.broadcastRoom(room, { type: 'room_state', room: this.serializeRoomState(room) });
      return;
    }

    if (msg.type === 'start_match') {
      const room = client.roomId ? this.rooms.get(client.roomId) : null;
      if (!room || room.hostPlayerId !== client.playerId) return;
      if (!room.selectedTrack || room.status === 'countdown' || room.status === 'playing') return;

      const activePlayers = Array.from(room.members.values()).filter((m) => !m.spectator);
      if (activePlayers.length === 0) {
        safeSend(ws, {
          type: 'error',
          code: 'NO_PLAYERS',
          message: 'At least one active player is needed to start.',
        });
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
      room.countdownEndAt = Date.now() + 3200;
      await this.scheduleNextAlarm();

      this.broadcastRoom(room, {
        type: 'match_countdown',
        startAtUtcMs,
        matchNonce: room.selectedTrack.matchNonce,
        mode: room.mode,
        track: room.selectedTrack,
      });
      this.broadcastRoom(room, { type: 'room_state', room: this.serializeRoomState(room) });
      return;
    }

    if (msg.type === 'live_update') {
      const room = client.roomId ? this.rooms.get(client.roomId) : null;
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
        this.broadcastLiveScoreboard(room);
      }
      await this.checkMatchCompletion(room);
      return;
    }

    if (msg.type === 'return_lobby') {
      const room = client.roomId ? this.rooms.get(client.roomId) : null;
      if (!room) return;
      if (room.status === 'playing' && room.liveStates.has(client.playerId)) {
        const st = room.liveStates.get(client.playerId);
        st.failed = true;
        st.finished = true;
        this.broadcastLiveScoreboard(room);
        await this.checkMatchCompletion(room);
      } else if (room.hostPlayerId === client.playerId && room.status === 'results') {
        room.status = 'lobby';
        this.broadcastRoom(room, { type: 'room_state', room: this.serializeRoomState(room) });
      }
      return;
    }

    if (msg.type === 'chat_send') {
      const now = Date.now();
      if (now - client.lastChatMs < 650) return;
      client.lastChatMs = now;

      const text = sanitizeString(msg.text, 220, '');
      if (!text) return;

      const chatItem = {
        id: randomHex(6),
        scope: msg.scope === 'room' && client.roomId ? 'room' : 'lobby',
        playerId: client.playerId,
        playerName: client.playerName,
        text,
        at: now,
      };

      if (chatItem.scope === 'room') {
        const room = this.rooms.get(client.roomId);
        if (!room) return;
        room.chat.push(chatItem);
        if (room.chat.length > 60) room.chat.shift();
        this.broadcastRoom(room, { type: 'chat_message', message: chatItem });
      } else {
        this.lobbyChat.push(chatItem);
        if (this.lobbyChat.length > 60) this.lobbyChat.shift();
        this.broadcastAll({ type: 'chat_message', message: chatItem });
      }
      return;
    }

    if (msg.type === 'reaction') {
      const room = client.roomId ? this.rooms.get(client.roomId) : null;
      if (!room) return;
      const emote =
        typeof msg.emote === 'string' && ALLOWED_REACTIONS.has(msg.emote) ? msg.emote : null;
      if (!emote) return;
      this.broadcastRoom(room, {
        type: 'room_reaction',
        playerId: client.playerId,
        playerName: client.playerName,
        emote,
        at: Date.now(),
      });
      return;
    }

    if (msg.type === 'submit_solo_score') {
      if (!isValidVideoId(msg.youtubeId) || !VALID_DIFFS.has(msg.difficulty)) return;
      const prevBest = this.getSongLeaderboard(msg.youtubeId, msg.difficulty, 50).find(
        (s) => s.playerId === client.playerId
      );
      const res = this.leaderboardStore.recordPlay({
        syncKey: msg.syncKey,
        playerId: client.playerId,
        playerName: client.playerName,
        avatarId: msg.avatarId || client.avatarId || 'heroine',
        youtubeId: msg.youtubeId,
        title: msg.title,
        artist: msg.artist,
        difficulty: msg.difficulty,
        gameMode: msg.gameMode,
        playSource: 'solo',
        score: msg.score,
        maxCombo: msg.maxCombo,
        perfect: msg.perfect,
        great: msg.great,
        ok: msg.ok,
        miss: msg.miss,
        noFail: msg.noFail,
        failed: msg.failed,
        expectedNoteCount: msg.expectedNoteCount,
        playedAt: msg.playedAt,
      });
      if (!res.ok) return;
      const isSongRecord = !prevBest || Number(msg.score || 0) > prevBest.score;
      await this.persistState();
      safeSend(ws, {
        type: 'solo_score_recorded',
        profile: res.profile,
        isSongRecord,
        leaderboard: this.getGlobalLeaderboard(30),
      });
      return;
    }

    if (msg.type === 'request_leaderboard') {
      const ytId = typeof msg.youtubeId === 'string' && isValidVideoId(msg.youtubeId) ? msg.youtubeId : null;
      const diff = VALID_DIFFS.has(msg.difficulty) ? msg.difficulty : 'normal';
      safeSend(ws, {
        type: 'leaderboard_data',
        players: this.leaderboardStore.getGlobalPlayers(50),
        videos: this.leaderboardStore.getVideoLeaderboard(60),
        recentPlays: this.leaderboardStore.getRecentPlays(40),
        recentMatches: this.recentMatches.slice(0, 20),
        songScores: ytId ? this.getSongLeaderboard(ytId, diff) : [],
        stats: this.leaderboardStore.getSummaryStats(),
      });
    }
  }

  async webSocketClose(ws) {
    const client = this.getSocketClient(ws);
    if (!client) return;
    await this.leaveCurrentRoom(client);
    this.clients.delete(client.socketId);
    if (client.authed) this.broadcastLobbyDirectory();
  }

  async webSocketError(ws) {
    const client = this.getSocketClient(ws);
    if (!client) return;
    await this.leaveCurrentRoom(client);
    this.clients.delete(client.socketId);
  }
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const pathname = url.pathname;

    if (request.method === 'GET' && (pathname === '/' || pathname === '/api/health')) {
      return json(200, {
        ok: true,
        service: 'crazypulse-host',
        version: SERVER_VERSION,
        ddosProtected: true,
        zeroIpLeak: true,
      });
    }

    if (request.method === 'POST' && pathname === '/api/create-server') {
      if (!(await checkRateLimit(request, 'create', 8))) {
        return json(429, { error: 'Zu viele Server erstellt. Bitte warte kurz.' });
      }
      const body = await readJsonLimited(request, 8192);
      const slug = `cp-${randomHex(5)}`;
      const id = env.PULSE_SERVER.idFromName(slug);
      const stub = env.PULSE_SERVER.get(id);

      const initRes = await stub.fetch('https://internal/_init', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: body?.name,
          motd: body?.motd,
          password: body?.password,
          accentColor: body?.accentColor,
          maxPlayersPerRoom: body?.maxPlayersPerRoom ?? 8,
        }),
      });
      const initData = await initRes.json();
      const serverAddress = `${url.origin}/s/${slug}`;
      return json(201, {
        ok: true,
        slug,
        serverAddress,
        adminToken: initData.adminToken,
        maxPlayersPerRoom: initData.maxPlayersPerRoom,
      });
    }

    // Route /s/<slug>/* -> isolated PulseServer Durable Object (forward original request to preserve WebSocket Upgrade)
    const match = pathname.match(/^\/s\/([a-zA-Z0-9_-]{4,32})(\/.*)?$/);
    if (match) {
      const slug = match[1];
      if (!SLUG_RE.test(slug) && !/^[a-zA-Z0-9_-]{6,32}$/.test(slug)) {
        return json(404, { error: 'Ungültige Server-Adresse.' });
      }
      const id = env.PULSE_SERVER.idFromName(slug);
      const stub = env.PULSE_SERVER.get(id);
      return stub.fetch(request);
    }

    return json(404, { error: 'Not found' });
  },
};
