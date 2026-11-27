import { DIFFICULTIES, Difficulty, JudgmentType, Rank } from '../types/game';

export const BASE_HIT_WINDOWS_MS = {
  perfect: 58,
  great: 118,
  ok: 175,
} as const;

export const JUDGMENT_POINTS: Record<JudgmentType, number> = {
  perfect: 300,
  great: 100,
  ok: 50,
  miss: 0,
};

export const JUDGMENT_COLORS: Record<JudgmentType, string> = {
  perfect: '#a78bfa',
  great: '#38bdf8',
  ok: '#34d399',
  miss: '#f43f5e',
};

export const JUDGMENT_LABELS: Record<JudgmentType, string> = {
  perfect: 'PERFECT',
  great: 'GREAT',
  ok: 'OK',
  miss: 'MISS',
};

export function getHitWindows(difficulty: Difficulty) {
  const scale = DIFFICULTIES[difficulty].hitWindowScale;
  return {
    perfect: Math.round(BASE_HIT_WINDOWS_MS.perfect * scale),
    great: Math.round(BASE_HIT_WINDOWS_MS.great * scale),
    ok: Math.round(BASE_HIT_WINDOWS_MS.ok * scale),
  };
}

/**
 * Evaluates timing accuracy inside the active hit window.
 * Returns null if the player tapped way too early (never causes an unfair instant miss!).
 */
export function evaluateTimingDelta(
  absDeltaMs: number,
  difficulty: Difficulty
): JudgmentType | null {
  const w = getHitWindows(difficulty);
  if (absDeltaMs <= w.perfect) return 'perfect';
  if (absDeltaMs <= w.great) return 'great';
  if (absDeltaMs <= w.ok) return 'ok';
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
