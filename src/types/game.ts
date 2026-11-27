export type Difficulty = 'easy' | 'normal' | 'hard' | 'insane';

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
}

export const DIFFICULTIES: Record<Difficulty, DifficultyConfig> = {
  easy: {
    id: 'easy',
    label: 'Easy',
    maxNumber: 4,
    color: '#38bdf8',
    approachTimeMs: 1220,
    radiusScale: 1.12,
    minSpacingMs: 420,
    onsetThreshold: 0.42,
    sliderChance: 0.22,
    hpDrainRate: 1.6,
  },
  normal: {
    id: 'normal',
    label: 'Normal',
    maxNumber: 6,
    color: '#34d399',
    approachTimeMs: 960,
    radiusScale: 1.0,
    minSpacingMs: 280,
    onsetThreshold: 0.30,
    sliderChance: 0.28,
    hpDrainRate: 2.3,
  },
  hard: {
    id: 'hard',
    label: 'Hard',
    maxNumber: 9,
    color: '#fbbf24',
    approachTimeMs: 760,
    radiusScale: 0.92,
    minSpacingMs: 190,
    onsetThreshold: 0.20,
    sliderChance: 0.30,
    hpDrainRate: 3.1,
  },
  insane: {
    id: 'insane',
    label: 'Insane',
    maxNumber: 9,
    color: '#f43f5e',
    approachTimeMs: 590,
    radiusScale: 0.86,
    minSpacingMs: 130,
    onsetThreshold: 0.13,
    sliderChance: 0.25,
    hpDrainRate: 4.0,
  },
};

export const DIFFICULTY_ORDER: Difficulty[] = ['easy', 'normal', 'hard', 'insane'];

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
  sizeBytes: number;
  addedAt: number;
  favorite: boolean;
  beatmaps: Record<Difficulty, Beatmap>;
  highScores: Partial<Record<Difficulty, HighScore>>;
}

export interface PlaySettings {
  musicVolume: number; // 0..1
  videoDim: number; // 0..0.85
  audioOffsetMs: number; // -250..250
  noFail: boolean;
}

export const DEFAULT_SETTINGS: PlaySettings = {
  musicVolume: 0.85,
  videoDim: 0.45,
  audioOffsetMs: 0,
  noFail: false,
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
}

export interface PlayResult {
  songId: string;
  difficulty: Difficulty;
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
  isNewBest: boolean;
}

export interface DownloadProgress {
  stage: 'idle' | 'fetching' | 'downloading' | 'analyzing' | 'ready' | 'error';
  percent: number;
  message: string;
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
  sizeBytes: number;
}
