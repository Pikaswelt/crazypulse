import { Difficulty, GameMode, Rank, normalizeGameMode } from '../types/game';

export const MAX_LOBBY_PLAYERS = 8;

export type PeerReadyStatus =
  | 'idle'
  | 'fetching'
  | 'downloading'
  | 'analyzing'
  | 'ready'
  | 'error';

export type MatchMode = 'classic' | 'sudden_death' | 'accuracy' | 'speed_rush';

export interface MatchModeMeta {
  id: MatchMode;
  label: string;
  shortLabel: string;
  description: string;
  speedRate: number;
  noFail: boolean;
  suddenDeath: boolean;
  color: string;
}

export const MATCH_MODES: Record<MatchMode, MatchModeMeta> = {
  classic: {
    id: 'classic',
    label: 'Classic Versus',
    shortLabel: 'CLASSIC',
    description: 'Full-song battle with No-Fail enabled. Highest score wins.',
    speedRate: 1.0,
    noFail: true,
    suddenDeath: false,
    color: '#7c3aed',
  },
  sudden_death: {
    id: 'sudden_death',
    label: 'Sudden Death',
    shortLabel: 'SUDDEN DEATH',
    description: 'HP drain enabled with heavy miss penalty. Survive to win!',
    speedRate: 1.0,
    noFail: false,
    suddenDeath: true,
    color: '#e11d48',
  },
  accuracy: {
    id: 'accuracy',
    label: 'Accuracy Duel',
    shortLabel: 'ACCURACY',
    description: 'Pure precision showdown. Highest accuracy % wins (tie-break: Perfects).',
    speedRate: 1.0,
    noFail: true,
    suddenDeath: false,
    color: '#0284c7',
  },
  speed_rush: {
    id: 'speed_rush',
    label: 'Speed Rush 1.2x',
    shortLabel: 'SPEED 1.2x',
    description: '1.2x Nightcore playback speed battle for fast hands.',
    speedRate: 1.2,
    noFail: true,
    suddenDeath: false,
    color: '#d97706',
  },
};

export const MATCH_MODE_ORDER: MatchMode[] = [
  'classic',
  'sudden_death',
  'accuracy',
  'speed_rush',
];

export interface SavedServer {
  id: string;
  address: string;
  label?: string;
  password?: string;
  addedAt: number;
}

export interface FeaturedSong {
  youtubeId: string;
  title: string;
  artist: string;
  difficulty: Difficulty;
  tag?: string;
}

export interface DailyChallenge extends FeaturedSong {
  dateKey: string;
  mode: MatchMode;
  bonusLabel: string;
}

export interface ServerAnnouncement {
  message: string;
  at: number;
}

export interface RoomSummary {
  id: string;
  code: string;
  name: string;
  mode: MatchMode;
  isPrivate: boolean;
  hasPassword: boolean;
  status: 'lobby' | 'countdown' | 'playing' | 'results';
  hostName: string;
  playerCount: number;
  maxPlayers: number;
  trackTitle: string | null;
  trackDifficulty: Difficulty | null;
}

export interface ServerInfo {
  name: string;
  motd: string;
  version: string;
  protocolVersion: number;
  accentColor: string;
  hasCustomIcon: boolean;
  iconUrl: string;
  iconHash: string;
  playersOnline: number;
  maxPlayers: number;
  maxPlayersPerRoom: number;
  activeRooms: number;
  passwordRequired: boolean;
  allowSoloScoreSync: boolean;
  features: string[];
  dailyChallenge: DailyChallenge | null;
  publicRooms: RoomSummary[];
  announcement: ServerAnnouncement | null;
  serverTimeMs: number;
  /** Client-measured values attached after pinging */
  resolvedHttpBase?: string;
  resolvedIconUrl?: string;
  pingMs?: number;
}

export interface ServerPlayerProfile {
  id: string;
  name: string;
  avatarId?: string;
  rating: number;
  cloudRp?: number;
  tierLabel?: string;
  tierColor?: string;
  wins: number;
  losses: number;
  draws: number;
  streak: number;
  bestStreak: number;
  totalScore: number;
  bestScore?: number;
  avgAccuracy: number;
  bestRank?: string;
  matchesPlayed: number;
  totalPlays?: number;
  uniqueVideos?: number;
  lastPlayedAt?: number;
  topVideoId?: string;
  topVideoTitle?: string;
  badges: string[];
}

export interface CloudVideoSummary {
  youtubeId: string;
  isCustom?: boolean;
  title: string;
  artist: string;
  thumbnailUrl: string;
  playCount: number;
  clearCount: number;
  uniquePlayers: number;
  bestScore: number;
  bestAccuracy: number;
  bestRank: Rank;
  bestDifficulty: Difficulty;
  bestPlayerId: string;
  bestPlayerName: string;
  avgAccuracy: number;
  lastPlayedAt: number;
}

export interface CloudPlayRecord {
  id: number;
  playerId: string;
  playerName: string;
  avatarId: string;
  youtubeId: string;
  isCustom?: boolean;
  title: string;
  artist: string;
  thumbnailUrl: string;
  difficulty: Difficulty;
  gameMode: GameMode;
  playSource: 'solo' | 'multiplayer' | 'backfill';
  score: number;
  accuracy: number;
  maxCombo: number;
  perfect: number;
  great: number;
  ok: number;
  miss: number;
  rank: Rank;
  noFail: boolean;
  failed: boolean;
  progress?: number;
  verified?: boolean;
  playedAt: number;
}

export interface CloudUserVideoStat {
  playerId: string;
  playerName: string;
  avatarId: string;
  youtubeId: string;
  isCustom?: boolean;
  title: string;
  artist: string;
  thumbnailUrl?: string;
  difficulty: Difficulty;
  gameMode: GameMode;
  playCount: number;
  clearCount: number;
  bestScore: number;
  bestAccuracy: number;
  avgAccuracy: number;
  bestMaxCombo: number;
  bestRank: Rank;
  bestRp: number;
  noFail: boolean;
  failed: boolean;
  bestProgress?: number;
  lastPlayedAt: number;
}

export interface CloudLeaderboardStats {
  totalPlayers: number;
  totalVideos: number;
  totalPlays: number;
}

export interface CloudLeaderboardResponse {
  players: ServerPlayerProfile[];
  videos: CloudVideoSummary[];
  recentPlays: CloudPlayRecord[];
  recentMatches: RecentMatchSummary[];
  stats: CloudLeaderboardStats;
}

export interface CloudPlayerDetailResponse {
  profile: ServerPlayerProfile;
  videos: CloudUserVideoStat[];
  recentPlays: CloudPlayRecord[];
}

export interface CloudVideoDetailResponse {
  video: CloudVideoSummary;
  entries: CloudUserVideoStat[];
  recentPlays: CloudPlayRecord[];
}

export interface OnlinePlayerSummary {
  id: string;
  name: string;
  rating: number;
  inRoom: boolean;
}

export interface SelectedMatchTrack {
  youtubeId: string;
  title: string;
  artist: string;
  durationSec: number;
  difficulty: Difficulty;
  gameMode?: GameMode;
  expectedNoteCount: number;
  matchNonce: string;
}

export interface RoomMember {
  playerId: string;
  name: string;
  rating: number;
  badges: string[];
  isHost: boolean;
  spectator: boolean;
  readyStatus: PeerReadyStatus;
  readyPercent: number;
  readyMessage: string;
}

export interface ServerChatMessage {
  id: string;
  scope: 'lobby' | 'room';
  playerId: string;
  playerName: string;
  text: string;
  at: number;
}

export interface RoomState {
  id: string;
  code: string;
  name: string;
  mode: MatchMode;
  isPrivate: boolean;
  hasPassword: boolean;
  status: 'lobby' | 'countdown' | 'playing' | 'results';
  hostPlayerId: string;
  maxPlayers: number;
  selectedTrack: SelectedMatchTrack | null;
  members: RoomMember[];
  chat: ServerChatMessage[];
}

export interface LivePlayerStanding {
  placement: number;
  playerId: string;
  name: string;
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
}

export interface MatchResultEntry {
  placement: number;
  playerId: string;
  name: string;
  score: number;
  accuracy: number;
  maxCombo: number;
  perfect: number;
  great: number;
  ok: number;
  miss: number;
  failed: boolean;
  rank: Rank;
  tampered: boolean;
  ratingBefore: number;
  ratingAfter: number;
  ratingDelta: number;
  streak: number;
  badges: string[];
}

export interface MatchResultsPayload {
  matchNonce: string;
  mode: MatchMode;
  track: SelectedMatchTrack | null;
  isDraw: boolean;
  results: MatchResultEntry[];
}

export interface RecentMatchSummary {
  id: string;
  roomName: string;
  mode: MatchMode;
  trackTitle: string;
  youtubeId: string;
  difficulty: Difficulty;
  winnerName: string;
  winnerScore: number;
  playerCount: number;
  playedAt: number;
}

export interface RoomReactionEvent {
  playerId: string;
  playerName: string;
  emote: string;
  at: number;
}

const VALID_DIFFS = new Set<Difficulty>(['song', 'easy', 'normal', 'hard', 'insane']);

export function sanitizeText(raw: unknown, maxLen: number, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
  return cleaned || fallback;
}

const YT_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

export function isValidYouTubeId(id: unknown): id is string {
  return typeof id === 'string' && YT_ID_REGEX.test(id);
}

export function generateClientId(): string {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return (
    'cp-' +
    Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  );
}

export function generatePlayerSecret(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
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
    gameMode: normalizeGameMode(t.gameMode),
    expectedNoteCount,
    matchNonce,
  };
}

/**
 * Normalizes any user-entered server address into clean HTTP and WebSocket URLs.
 * Supports:
 *   - "localhost:7331" -> http://localhost:7331 & ws://localhost:7331/ws
 *   - "192.168.1.20:7331" -> http://192.168.1.20:7331 & ws://192.168.1.20:7331/ws
 *   - "pulse.example.com" -> https://pulse.example.com & wss://pulse.example.com/ws
 *   - "http://..." / "https://..." / "ws://..." / "wss://..."
 */
export function resolveServerUrls(rawAddress: string): {
  httpBase: string;
  wsUrl: string;
  displayAddress: string;
} {
  let trimmed = rawAddress.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('Please enter a server address (e.g. play.example.com or 192.168.1.10:7331).');
  }

  let scheme: 'http' | 'https' = 'https';
  if (/^wss:\/\//i.test(trimmed)) {
    scheme = 'https';
    trimmed = trimmed.replace(/^wss:\/\//i, '');
  } else if (/^ws:\/\//i.test(trimmed)) {
    scheme = 'http';
    trimmed = trimmed.replace(/^ws:\/\//i, '');
  } else if (/^https:\/\//i.test(trimmed)) {
    scheme = 'https';
    trimmed = trimmed.replace(/^https:\/\//i, '');
  } else if (/^http:\/\//i.test(trimmed)) {
    scheme = 'http';
    trimmed = trimmed.replace(/^http:\/\//i, '');
  } else {
    // Auto-detect local/LAN/IP hosts as HTTP unless explicit domain without port
    const hostOnly = trimmed.split('/')[0];
    const isLocalOrIp =
      /^localhost(?::\d+)?$/i.test(hostOnly) ||
      /^127\.\d+\.\d+\.\d+(?::\d+)?$/.test(hostOnly) ||
      /^192\.168\.\d+\.\d+(?::\d+)?$/.test(hostOnly) ||
      /^10\.\d+\.\d+\.\d+(?::\d+)?$/.test(hostOnly) ||
      /^172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+(?::\d+)?$/.test(hostOnly) ||
      /^\d+\.\d+\.\d+\.\d+(?::\d+)?$/.test(hostOnly) ||
      /:\d+$/.test(hostOnly);
    scheme = isLocalOrIp ? 'http' : 'https';
    if (isLocalOrIp && !/:\d+$/.test(hostOnly)) {
      trimmed = `${hostOnly}:7331`;
    }
  }

  trimmed = trimmed.replace(/\/ws$/i, '');
  const httpBase = `${scheme}://${trimmed}`;
  const wsScheme = scheme === 'https' ? 'wss' : 'ws';
  const wsUrl = `${wsScheme}://${trimmed}/ws`;

  return {
    httpBase,
    wsUrl,
    displayAddress: trimmed,
  };
}
