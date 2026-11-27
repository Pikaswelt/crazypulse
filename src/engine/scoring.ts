import { JudgmentType, Rank } from '../types/game';

export const HIT_WINDOWS_MS = {
  perfect: 52,
  great: 105,
  ok: 158,
  miss: 185,
} as const;

export const JUDGMENT_POINTS: Record<JudgmentType, number> = {
  perfect: 300,
  great: 100,
  ok: 50,
  miss: 0,
};

export const JUDGMENT_COLORS: Record<JudgmentType, string> = {
  perfect: '#38bdf8',
  great: '#34d399',
  ok: '#fbbf24',
  miss: '#f43f5e',
};

export const JUDGMENT_LABELS: Record<JudgmentType, string> = {
  perfect: 'PERFECT',
  great: 'GREAT',
  ok: 'OK',
  miss: 'MISS',
};

export function evaluateTimingDelta(absDeltaMs: number): JudgmentType | null {
  if (absDeltaMs <= HIT_WINDOWS_MS.perfect) return 'perfect';
  if (absDeltaMs <= HIT_WINDOWS_MS.great) return 'great';
  if (absDeltaMs <= HIT_WINDOWS_MS.ok) return 'ok';
  if (absDeltaMs <= HIT_WINDOWS_MS.miss) return 'miss';
  return null;
}

export function calculateAccuracy(
  perfect: number,
  great: number,
  ok: number,
  miss: number
): number {
  const total = perfect + great + ok + miss;
  if (total === 0) return 100;
  const weighted = perfect * 300 + great * 100 + ok * 50;
  return (weighted / (total * 300)) * 100;
}

export function calculateRank(accuracy: number, miss: number): Rank {
  if (accuracy >= 99.99 && miss === 0) return 'SS';
  if (accuracy >= 95 && miss === 0) return 'S';
  if (accuracy >= 90) return 'A';
  if (accuracy >= 80) return 'B';
  if (accuracy >= 70) return 'C';
  return 'D';
}
