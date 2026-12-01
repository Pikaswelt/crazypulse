import { Difficulty, FriendRankInfo, HighScore, SongEntry } from '../types/game';

export interface RankTierInfo {
  id: string;
  label: string;
  color: string;
  minRp: number;
  nextMinRp: number | null;
}

export interface LocalRankSummary {
  rp: number;
  tier: RankTierInfo;
  nextTier: RankTierInfo | null;
  progressPercent: number;
  level: number;
  xpPercent: number;
  totalScore: number;
  clears: number;
  avgAccuracy: number;
}

const RANK_TIERS: RankTierInfo[] = [
  { id: 'unranked', label: 'Unranked', color: '#64748b', minRp: 0, nextMinRp: 1 },
  { id: 'bronze-1', label: 'Bronze I', color: '#b45309', minRp: 1, nextMinRp: 140 },
  { id: 'bronze-2', label: 'Bronze II', color: '#c26518', minRp: 140, nextMinRp: 270 },
  { id: 'bronze-3', label: 'Bronze III', color: '#d97706', minRp: 270, nextMinRp: 420 },
  { id: 'silver-1', label: 'Silver I', color: '#64748b', minRp: 420, nextMinRp: 600 },
  { id: 'silver-2', label: 'Silver II', color: '#475569', minRp: 600, nextMinRp: 800 },
  { id: 'silver-3', label: 'Silver III', color: '#334155', minRp: 800, nextMinRp: 1020 },
  { id: 'gold-1', label: 'Gold I', color: '#ca8a04', minRp: 1020, nextMinRp: 1280 },
  { id: 'gold-2', label: 'Gold II', color: '#eab308', minRp: 1280, nextMinRp: 1560 },
  { id: 'gold-3', label: 'Gold III', color: '#f59e0b', minRp: 1560, nextMinRp: 1880 },
  { id: 'platinum-1', label: 'Platinum I', color: '#0891b2', minRp: 1880, nextMinRp: 2220 },
  { id: 'platinum-2', label: 'Platinum II', color: '#06b6d4', minRp: 2220, nextMinRp: 2580 },
  { id: 'diamond-1', label: 'Diamond I', color: '#6366f1', minRp: 2580, nextMinRp: 3000 },
  { id: 'diamond-2', label: 'Diamond II', color: '#7c3aed', minRp: 3000, nextMinRp: 3500 },
  { id: 'master', label: 'Pulse Master', color: '#a855f7', minRp: 3500, nextMinRp: 4200 },
  { id: 'legend', label: 'Legend', color: '#ec4899', minRp: 4200, nextMinRp: null },
];

const DIFF_WEIGHTS: Record<Difficulty, number> = {
  song: 1.55,
  easy: 1.0,
  normal: 1.35,
  hard: 1.75,
  insane: 2.25,
};

const GRADE_MULTIPLIERS: Record<HighScore['rank'], number> = {
  SS: 1.25,
  S: 1.12,
  A: 1.0,
  B: 0.85,
  C: 0.7,
  D: 0.55,
};

/**
 * Computes weighted performance RP for a single local high score.
 */
export function computePlayRp(difficulty: Difficulty, hs: HighScore): number {
  const diffMult = DIFF_WEIGHTS[difficulty] ?? 1.0;
  const gradeMult = GRADE_MULTIPLIERS[hs.rank] ?? 0.7;
  const noFailMult = hs.noFail ? 0.65 : 1.0;
  const accFactor = Math.max(0.2, Math.min(1, hs.accuracy / 100));
  const raw = (45 + accFactor * 105) * diffMult * gradeMult * noFailMult;
  return Math.max(10, Math.round(raw));
}

/**
 * Resolves the rank tier and progress toward the next tier for a given RP value.
 */
export function resolveRankTier(rp: number): {
  tier: RankTierInfo;
  nextTier: RankTierInfo | null;
  progressPercent: number;
} {
  const safeRp = Math.max(0, Math.floor(rp || 0));
  let idx = 0;
  for (let i = RANK_TIERS.length - 1; i >= 0; i--) {
    if (safeRp >= RANK_TIERS[i].minRp) {
      idx = i;
      break;
    }
  }
  const tier = RANK_TIERS[idx];
  const nextTier = idx + 1 < RANK_TIERS.length ? RANK_TIERS[idx + 1] : null;
  if (!nextTier) {
    return { tier, nextTier: null, progressPercent: 100 };
  }
  const span = Math.max(1, nextTier.minRp - tier.minRp);
  const progressPercent = Math.max(
    0,
    Math.min(100, Math.round(((safeRp - tier.minRp) / span) * 100))
  );
  return { tier, nextTier, progressPercent };
}

/**
 * Computes the player's local rank summary from cached high scores.
 */
export function computeLocalRank(songs: SongEntry[]): LocalRankSummary {
  const playRps: number[] = [];
  let totalScore = 0;
  let accSum = 0;

  for (const song of songs) {
    for (const [diff, hs] of Object.entries(song.highScores)) {
      if (!hs) continue;
      totalScore += hs.score;
      accSum += hs.accuracy;
      playRps.push(computePlayRp(diff as Difficulty, hs));
    }
  }

  playRps.sort((a, b) => b - a);
  let weightedRp = 0;
  for (let i = 0; i < playRps.length; i++) {
    weightedRp += playRps[i] * Math.pow(0.94, i);
  }
  const rp = Math.round(weightedRp);

  const clears = playRps.length;
  const avgAccuracy = clears > 0 ? accSum / clears : 0;
  const xpPerLevel = 45000;
  const level = Math.max(1, Math.floor(totalScore / xpPerLevel) + 1);
  const xpPercent = Math.min(100, Math.round(((totalScore % xpPerLevel) / xpPerLevel) * 100));
  const { tier, nextTier, progressPercent } = resolveRankTier(rp);

  return {
    rp,
    tier,
    nextTier,
    progressPercent,
    level,
    xpPercent,
    totalScore,
    clears,
    avgAccuracy,
  };
}

/**
 * Converts a LocalRankSummary into the compact payload synced to online friends.
 */
export function toFriendRankInfo(summary: LocalRankSummary): FriendRankInfo {
  return {
    rp: summary.rp,
    tierLabel: summary.tier.label,
    tierColor: summary.tier.color,
    level: summary.level,
    clears: summary.clears,
    avgAccuracy: Number(summary.avgAccuracy.toFixed(1)),
    updatedAt: Date.now(),
  };
}
