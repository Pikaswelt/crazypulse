import { Difficulty, GameMode, Rank } from '../types/game';
import { calculateAccuracy, calculateRank } from '../engine/scoring';

export const MAX_LOBBY_PLAYERS = 5;

export type PeerReadyStatus =
  | 'idle'
  | 'fetching'
  | 'downloading'
  | 'analyzing'
  | 'ready'
  | 'error';

export interface SelectedMatchTrack {
  youtubeId: string;
  title: string;
  artist: string;
  durationSec: number;
  difficulty: Difficulty;
  gameMode: GameMode;
  expectedNoteCount: number;
  matchNonce: string;
}

export interface LobbyPlayerInfo {
  id: string;
  name: string;
  isHost: boolean;
  readyStatus: PeerReadyStatus;
  readyPercent: number;
  readyMessage: string;
  appVersion?: string;
}

export interface OpponentLiveState {
  id: string;
  name: string;
  isHost?: boolean;
  disconnected?: boolean;
  score: number;
  accuracy: number;
  combo: number;
  maxCombo: number;
  hp: number;
  perfect: number;
  great: number;
  ok: number;
  miss: number;
  progress: number;
  failed: boolean;
  finished: boolean;
  rank: Rank;
  tampered: boolean;
  seq: number;
  lastUpdateMs: number;
}

export type P2PMessage =
  | { type: 'hello'; playerName: string; protocolVersion: number; appVersion?: string }
  | {
      type: 'lobby_state';
      players: LobbyPlayerInfo[];
      selectedTrack: SelectedMatchTrack | null;
      maxPlayers: number;
    }
  | { type: 'room_rejected'; reason: 'full' | 'in_match'; message: string }
  | { type: 'select_track'; track: SelectedMatchTrack }
  | { type: 'download_status'; status: PeerReadyStatus; percent: number; message: string }
  | { type: 'start_countdown'; startAtUtcMs: number; matchNonce: string }
  | {
      type: 'live_update';
      playerId?: string;
      matchNonce: string;
      seq: number;
      score: number;
      combo: number;
      maxCombo: number;
      hp: number;
      perfect: number;
      great: number;
      ok: number;
      miss: number;
      progress: number;
      failed: boolean;
      finished: boolean;
    }
  | { type: 'return_lobby' };

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const YT_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const VALID_DIFFS = new Set<Difficulty>(['easy', 'normal', 'hard', 'insane']);
const VALID_STATUSES = new Set<PeerReadyStatus>([
  'idle',
  'fetching',
  'downloading',
  'analyzing',
  'ready',
  'error',
]);

export function generateSecureRoomCode(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    if (i === 3) out += '-';
  }
  return out;
}

export function generateMatchNonce(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function normalizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

/**
 * Derives an unguessable PeerJS peer ID from the room code via SHA-256.
 */
export async function derivePeerIdFromCode(roomCode: string): Promise<string> {
  const clean = normalizeRoomCode(roomCode);
  const enc = new TextEncoder().encode(`crazypulse-p2p-room-v1:${clean}`);
  const hashBuf = await crypto.subtle.digest('SHA-256', enc);
  const hex = Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 28);
  return `cp-${hex}`;
}

export function isValidYouTubeId(id: unknown): id is string {
  return typeof id === 'string' && YT_ID_REGEX.test(id);
}

export function sanitizeText(raw: unknown, maxLen: number, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
  return cleaned || fallback;
}

function parseSelectedTrack(raw: unknown): SelectedMatchTrack | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  if (!isValidYouTubeId(t.youtubeId)) return null;
  if (!VALID_DIFFS.has(t.difficulty as Difficulty)) return null;
  const matchNonce = sanitizeText(t.matchNonce, 40, '');
  if (matchNonce.length < 8) return null;
  const expectedNoteCount = Math.max(
    1,
    Math.min(10000, Math.floor(Number(t.expectedNoteCount) || 1))
  );
  return {
    youtubeId: t.youtubeId,
    title: sanitizeText(t.title, 120, 'Untitled Track'),
    artist: sanitizeText(t.artist, 80, 'YouTube'),
    durationSec: Math.max(0, Math.min(3600, Number(t.durationSec) || 0)),
    difficulty: t.difficulty as Difficulty,
    gameMode: t.gameMode === 'vibe' ? 'vibe' : 'normal',
    expectedNoteCount,
    matchNonce,
  };
}

/**
 * Strictly validates every incoming P2P JSON payload so malformed or malicious
 * packets cannot crash the client or inject URLs/commands.
 */
export function parseIncomingP2PMessage(raw: unknown): P2PMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const type = obj.type;

  if (type === 'hello') {
    const pv =
      typeof obj.protocolVersion === 'number' && Number.isFinite(obj.protocolVersion)
        ? Math.max(1, Math.floor(obj.protocolVersion))
        : 1;
    const appVersion =
      typeof obj.appVersion === 'string'
        ? sanitizeText(obj.appVersion, 20, '')
        : undefined;
    return {
      type: 'hello',
      playerName: sanitizeText(obj.playerName, 20, 'Player'),
      protocolVersion: pv,
      appVersion: appVersion || undefined,
    };
  }

  if (type === 'lobby_state') {
    if (!Array.isArray(obj.players)) return null;
    const players: LobbyPlayerInfo[] = [];
    for (const item of obj.players.slice(0, MAX_LOBBY_PLAYERS)) {
      if (!item || typeof item !== 'object') continue;
      const p = item as Record<string, unknown>;
      const id = sanitizeText(p.id, 64, '');
      if (!id) continue;
      const readyStatus: PeerReadyStatus = VALID_STATUSES.has(
        p.readyStatus as PeerReadyStatus
      )
        ? (p.readyStatus as PeerReadyStatus)
        : 'idle';
      const pVer =
        typeof p.appVersion === 'string' ? sanitizeText(p.appVersion, 20, '') : '';
      players.push({
        id,
        name: sanitizeText(p.name, 20, 'Player'),
        isHost: Boolean(p.isHost),
        readyStatus,
        readyPercent: Math.max(0, Math.min(100, Math.round(Number(p.readyPercent) || 0))),
        readyMessage: sanitizeText(p.readyMessage, 120, ''),
        appVersion: pVer || undefined,
      });
    }
    if (players.length === 0) return null;
    return {
      type: 'lobby_state',
      players,
      selectedTrack: parseSelectedTrack(obj.selectedTrack),
      maxPlayers: MAX_LOBBY_PLAYERS,
    };
  }

  if (type === 'room_rejected') {
    const reason = obj.reason === 'in_match' ? 'in_match' : 'full';
    return {
      type: 'room_rejected',
      reason,
      message: sanitizeText(
        obj.message,
        140,
        reason === 'in_match'
          ? 'A match is already in progress in this lobby.'
          : `Lobby is full (max ${MAX_LOBBY_PLAYERS} players).`
      ),
    };
  }

  if (type === 'select_track') {
    const track = parseSelectedTrack(obj.track);
    if (!track) return null;
    return { type: 'select_track', track };
  }

  if (type === 'download_status') {
    if (!VALID_STATUSES.has(obj.status as PeerReadyStatus)) return null;
    return {
      type: 'download_status',
      status: obj.status as PeerReadyStatus,
      percent: Math.max(0, Math.min(100, Math.round(Number(obj.percent) || 0))),
      message: sanitizeText(obj.message, 120, ''),
    };
  }

  if (type === 'start_countdown') {
    const startAtUtcMs = Number(obj.startAtUtcMs);
    const matchNonce = sanitizeText(obj.matchNonce, 40, '');
    if (!Number.isFinite(startAtUtcMs) || matchNonce.length < 8) return null;
    // Clamp countdown window to prevent malicious far-future freezes (max 10s ahead)
    const now = Date.now();
    const clampedStart = Math.max(now + 1200, Math.min(now + 10000, startAtUtcMs));
    return {
      type: 'start_countdown',
      startAtUtcMs: clampedStart,
      matchNonce,
    };
  }

  if (type === 'live_update') {
    const matchNonce = sanitizeText(obj.matchNonce, 40, '');
    if (matchNonce.length < 8) return null;
    const nonNegInt = (v: unknown) => Math.max(0, Math.floor(Number(v) || 0));
    const playerId =
      typeof obj.playerId === 'string' ? sanitizeText(obj.playerId, 64, '') : undefined;
    return {
      type: 'live_update',
      playerId: playerId || undefined,
      matchNonce,
      seq: nonNegInt(obj.seq),
      score: nonNegInt(obj.score),
      combo: nonNegInt(obj.combo),
      maxCombo: nonNegInt(obj.maxCombo),
      hp: Math.max(0, Math.min(100, Number(obj.hp) || 0)),
      perfect: nonNegInt(obj.perfect),
      great: nonNegInt(obj.great),
      ok: nonNegInt(obj.ok),
      miss: nonNegInt(obj.miss),
      progress: Math.max(0, Math.min(1, Number(obj.progress) || 0)),
      failed: Boolean(obj.failed),
      finished: Boolean(obj.finished),
    };
  }

  if (type === 'return_lobby') {
    return { type: 'return_lobby' };
  }

  return null;
}

/**
 * Anti-cheat verifier for opponent score packets.
 * Independently recalculates accuracy/rank and verifies score bounds against
 * actual beatmap note counts and theoretical max combo multipliers.
 */
export function verifyOpponentUpdate(
  prev: OpponentLiveState,
  msg: Extract<P2PMessage, { type: 'live_update' }>,
  activeTrack: SelectedMatchTrack
): OpponentLiveState {
  if (msg.matchNonce !== activeTrack.matchNonce) {
    return prev;
  }
  if (msg.seq <= prev.seq) {
    return prev;
  }

  let tampered = prev.tampered;

  const totalHits = msg.perfect + msg.great + msg.ok + msg.miss;
  const prevHits = prev.perfect + prev.great + prev.ok + prev.miss;

  // Monotonic hit counts (cannot erase misses!)
  if (
    msg.perfect < prev.perfect ||
    msg.great < prev.great ||
    msg.ok < prev.ok ||
    msg.miss < prev.miss
  ) {
    tampered = true;
  }

  // Cannot exceed beatmap note count (small tolerance for slider head + end rounding)
  const maxAllowedNotes = activeTrack.expectedNoteCount + 6;
  if (totalHits > maxAllowedNotes) {
    tampered = true;
  }

  // Combo sanity (slider heads can add +1 combo per slider)
  if (msg.maxCombo > maxAllowedNotes * 2 || msg.combo > msg.maxCombo) {
    tampered = true;
  }

  // Theoretical max score ceiling:
  // max combo multiplier is 1 + 200/40 = 6.0x; generous slider hold allowance (+420/note)
  const maxMult = 1 + Math.min(msg.maxCombo, 200) / 40;
  const maxScoreCeiling = Math.ceil(
    (msg.perfect * 300 + msg.great * 100 + msg.ok * 50) * maxMult +
      totalHits * 460 +
      1500
  );
  if (msg.score > maxScoreCeiling) {
    tampered = true;
  }

  // Pacing sanity: cannot gain more than 45 notes in under 0.5s
  const dtSec = Math.max(0.05, (Date.now() - prev.lastUpdateMs) / 1000);
  if (prev.seq > 0 && totalHits - prevHits > Math.max(18, dtSec * 36)) {
    tampered = true;
  }

  const verifiedAccuracy = calculateAccuracy(
    msg.perfect,
    msg.great,
    msg.ok,
    msg.miss
  );
  const verifiedRank = calculateRank(verifiedAccuracy, msg.miss);

  return {
    ...prev,
    seq: msg.seq,
    score: tampered ? prev.score : msg.score,
    accuracy: tampered ? prev.accuracy : verifiedAccuracy,
    combo: tampered ? prev.combo : msg.combo,
    maxCombo: tampered ? prev.maxCombo : msg.maxCombo,
    hp: msg.hp,
    perfect: tampered ? prev.perfect : msg.perfect,
    great: tampered ? prev.great : msg.great,
    ok: tampered ? prev.ok : msg.ok,
    miss: tampered ? prev.miss : msg.miss,
    progress: msg.progress,
    failed: msg.failed,
    finished: msg.finished,
    rank: tampered ? prev.rank : verifiedRank,
    tampered,
    lastUpdateMs: Date.now(),
  };
}
