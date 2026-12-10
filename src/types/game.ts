export type Difficulty = 'song' | 'easy' | 'normal' | 'hard' | 'insane';

export type SongDifficultyTier = 'easy' | 'normal' | 'hard' | 'insane';

export interface SongDifficultyAssessment {
  tier: SongDifficultyTier;
  label: string;
  score: number; // 1.0..10.0
  notesPerSec: number;
  peakNotesPerSec: number;
  color: string;
}

export type GameMode = 'normal' | 'vibe' | 'piano';
export type AppTheme = 'light' | 'dark';

export function normalizeGameMode(raw?: unknown): GameMode {
  if (raw === 'vibe') return 'vibe';
  if (raw === 'piano') return 'piano';
  return 'normal';
}

export type ControllerIconStyle = 'auto' | 'xbox' | 'playstation' | 'nintendo';

export type Rank = 'SS' | 'S' | 'A' | 'B' | 'C' | 'D';

export type JudgmentType = 'perfect' | 'great' | 'ok' | 'miss';

export interface DifficultyConfig {
  id: Difficulty;
  label: string;
  maxNumber: number;
  color: string;
  approachTimeMs: number;
  radiusScale: number;
  minSpacingMs: number;
  onsetThreshold: number;
  sliderChance: number;
  hpDrainRate: number;
  missHpPenalty: number;
  hitWindowScale: number;
}

export const BEATMAP_VERSION = 3;

export const DIFFICULTIES: Record<Difficulty, DifficultyConfig> = {
  song: {
    id: 'song',
    label: 'Nach Song',
    maxNumber: 6,
    color: '#14b8a6',
    approachTimeMs: 1050,
    radiusScale: 1.04,
    minSpacingMs: 130,
    onsetThreshold: 0.16,
    sliderChance: 0.24,
    hpDrainRate: 0.65,
    missHpPenalty: 6.5,
    hitWindowScale: 1.12,
  },
  easy: {
    id: 'easy',
    label: 'Easy',
    maxNumber: 4,
    color: '#38bdf8',
    approachTimeMs: 1450,
    radiusScale: 1.24,
    minSpacingMs: 520,
    onsetThreshold: 0.28,
    sliderChance: 0.16,
    hpDrainRate: 0, // Zero passive drain on Easy so anyone can enjoy & clear tracks
    missHpPenalty: 4.5,
    hitWindowScale: 1.35,
  },
  normal: {
    id: 'normal',
    label: 'Normal',
    maxNumber: 6,
    color: '#8b5cf6',
    approachTimeMs: 1120,
    radiusScale: 1.08,
    minSpacingMs: 360,
    onsetThreshold: 0.22,
    sliderChance: 0.24,
    hpDrainRate: 0.45,
    missHpPenalty: 6.5,
    hitWindowScale: 1.15,
  },
  hard: {
    id: 'hard',
    label: 'Hard',
    maxNumber: 9,
    color: '#c084fc',
    approachTimeMs: 860,
    radiusScale: 0.96,
    minSpacingMs: 220,
    onsetThreshold: 0.18,
    sliderChance: 0.28,
    hpDrainRate: 1.15,
    missHpPenalty: 8.5,
    hitWindowScale: 1.0,
  },
  insane: {
    id: 'insane',
    label: 'Insane',
    maxNumber: 9,
    color: '#ec4899',
    approachTimeMs: 660,
    radiusScale: 0.88,
    minSpacingMs: 135,
    onsetThreshold: 0.14,
    sliderChance: 0.24,
    hpDrainRate: 1.9,
    missHpPenalty: 10.5,
    hitWindowScale: 0.9,
  },
};

export const DIFFICULTY_ORDER: Difficulty[] = ['song', 'easy', 'normal', 'hard', 'insane'];

export interface Point2D {
  x: number;
  y: number;
}

export interface HitCircle {
  id: number;
  type: 'circle';
  timeMs: number;
  x: number; // normalized 0..1 inside safe playfield
  y: number;
  number: number; // 1..9
  comboColor: string;
}

export interface HitSlider {
  id: number;
  type: 'slider';
  timeMs: number;
  endTimeMs: number;
  x: number;
  y: number;
  controlPoint: Point2D;
  endPoint: Point2D;
  number: number; // 1..9
  comboColor: string;
}

export interface HitSpinner {
  id: number;
  type: 'spinner';
  timeMs: number;
  endTimeMs: number;
  x: number; // 0.5
  y: number; // 0.5
  number: number; // 0 (any number key / mouse spin / touch spin)
  requiredProgress: number;
  comboColor: string;
}

export type HitObject = HitCircle | HitSlider | HitSpinner;

export interface Beatmap {
  difficulty: Difficulty;
  maxNumber: number;
  approachTimeMs: number;
  radiusScale: number;
  bpm: number;
  exactBpm?: number;
  beatOffsetMs?: number;
  songRating?: SongDifficultyAssessment;
  objects: HitObject[];
}

export interface HighScore {
  score: number;
  accuracy: number;
  maxCombo: number;
  rank: Rank;
  perfect: number;
  great: number;
  ok: number;
  miss: number;
  noFail: boolean;
  playedAt: number;
}

export interface SongEntry {
  id: string;
  youtubeId: string;
  youtubeUrl: string;
  title: string;
  artist: string;
  durationSec: number;
  bpm: number;
  thumbnailUrl: string;
  videoUrl: string;
  audioUrl?: string;
  sizeBytes: number;
  addedAt: number;
  favorite: boolean;
  beatmapVersion?: number;
  beatmaps: Record<Difficulty, Beatmap>;
  highScores: Partial<Record<Difficulty, HighScore>>;
  playCounts?: Partial<Record<Difficulty, number>>;
}

export type FriendStatus = 'online' | 'in_lobby' | 'in_game' | 'offline';

export interface FriendRankInfo {
  rp: number;
  tierLabel: string;
  tierColor: string;
  level: number;
  clears: number;
  avgAccuracy: number;
  updatedAt: number;
}

export interface FriendEntry {
  friendCode: string;
  name: string;
  addedAt: number;
  lastOnlineAt?: number;
  lastOfflineAt?: number;
  appVersion?: string;
  pendingOutbound?: boolean;
  avatarId?: string;
  rank?: FriendRankInfo;
}

export interface FriendLiveState extends FriendEntry {
  status: FriendStatus;
}

export interface IncomingFriendRequest {
  friendCode: string;
  name: string;
  appVersion?: string;
  avatarId?: string;
  rank?: FriendRankInfo;
  receivedAt: number;
}

export interface IncomingLobbyInvite {
  id: string;
  fromFriendCode: string;
  fromName: string;
  roomCode: string;
  serverAddress?: string;
  songTitle?: string;
  gameMode?: GameMode;
  receivedAt: number;
}

export interface SavedServerEntry {
  id: string;
  address: string;
  label?: string;
  password?: string;
  addedAt: number;
}

export interface PlaySettings {
  musicVolume: number; // 0..1
  sfxVolume?: number; // 0..1
  hitSounds?: boolean;
  videoDim: number; // 0..0.85
  audioOffsetMs: number; // -250..250
  noFail: boolean;
  gameMode?: GameMode;
  theme?: AppTheme;
  controllerIcons?: ControllerIconStyle;
  controllerSensitivity?: number;
  playerName?: string;
  avatarId?: string;
  discordRichPresence?: boolean;
  devMode?: boolean;
  friendCode?: string;
  friends?: FriendEntry[];
  clientId?: string;
  playerSecret?: string;
  savedServers?: SavedServerEntry[];
  officialServerHidden?: boolean;
  cloudBackfillVersion?: number;
  cloudBackfillAt?: number;
}

export const DEFAULT_CLOUD_HOST_BASE =
  ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_CLOUD_HOST_URL ||
    'https://crazypulse-host.christina-nave1902.workers.dev').replace(/\/+$/, '');

export const DEFAULT_OFFICIAL_SERVER_ID = 'srv-official-cloud';
export const DEFAULT_OFFICIAL_SERVER_ADDRESS = `${DEFAULT_CLOUD_HOST_BASE}/s/official`;

export const DEFAULT_OFFICIAL_SERVER: SavedServerEntry = {
  id: DEFAULT_OFFICIAL_SERVER_ID,
  address: DEFAULT_OFFICIAL_SERVER_ADDRESS,
  label: 'CrazyPulse Official (Cloud)',
  addedAt: 0,
};

export function isOfficialServerAddress(address?: string | null): boolean {
  if (!address) return false;
  const norm = address.trim().replace(/\/+$/, '').toLowerCase();
  const official = DEFAULT_OFFICIAL_SERVER_ADDRESS.trim().replace(/\/+$/, '').toLowerCase();
  return norm === official || norm === official.replace(/^https?:\/\//, '');
}

export const DEFAULT_SETTINGS: PlaySettings = {
  musicVolume: 0.85,
  sfxVolume: 0.65,
  hitSounds: false,
  videoDim: 0.42,
  audioOffsetMs: 0,
  noFail: false,
  gameMode: 'normal',
  theme: 'light',
  controllerIcons: 'auto',
  controllerSensitivity: 1.15,
  playerName: 'PulsePlayer',
  avatarId: 'heroine',
  discordRichPresence: true,
  savedServers: [DEFAULT_OFFICIAL_SERVER],
};

export interface LiveHudState {
  score: number;
  combo: number;
  maxCombo: number;
  accuracy: number;
  hp: number; // 0..100
  perfect: number;
  great: number;
  ok: number;
  miss: number;
  progress: number; // 0..1
  failed: boolean;
  failReason?: 'misclick' | 'missed' | 'hp';
  activeKeys: number[];
}

export interface PlayResult {
  songId: string;
  difficulty: Difficulty;
  gameMode?: GameMode;
  score: number;
  accuracy: number;
  maxCombo: number;
  rank: Rank;
  perfect: number;
  great: number;
  ok: number;
  miss: number;
  noFail: boolean;
  failed: boolean;
  progress?: number; // 0..1 song completion ratio
  isNewBest: boolean;
}

export interface DownloadProgress {
  stage: 'idle' | 'fetching' | 'downloading' | 'analyzing' | 'ready' | 'error';
  percent: number;
  message: string;
  sizeText?: string;
}

export interface DownloadedMediaPayload {
  id: string;
  youtubeId: string;
  youtubeUrl: string;
  title: string;
  artist: string;
  durationSec: number;
  thumbnailUrl: string;
  videoUrl: string;
  audioUrl?: string;
  sizeBytes: number;
}

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  releaseName: string;
  releaseNotes: string;
  downloadUrl: string;
  assetName: string;
  assetSize: number;
  publishedAt: string;
}

export interface AppUpdateProgress {
  status: 'idle' | 'downloading' | 'staged' | 'installing' | 'error';
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  message: string;
}
