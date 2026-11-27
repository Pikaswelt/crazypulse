import {
  Beatmap,
  DIFFICULTIES,
  DIFFICULTY_ORDER,
  Difficulty,
  HitObject,
  Point2D,
} from '../types/game';
import { AudioAnalysis, DetectedOnset } from './analyzer';

// osu!lazer-inspired clean, high-contrast minimalist accent palette
const COMBO_COLORS = [
  '#38bdf8', // sky cyan
  '#a78bfa', // soft violet
  '#34d399', // mint emerald
  '#fbbf24', // warm amber
];

function createSeededRng(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Generates Easy, Normal, Hard, and Insane osu!-style beatmaps from audio analysis.
 */
export function generateAllBeatmaps(
  analysis: AudioAnalysis,
  seedKey: string
): Record<Difficulty, Beatmap> {
  const result = {} as Record<Difficulty, Beatmap>;
  for (const diff of DIFFICULTY_ORDER) {
    result[diff] = generateBeatmap(analysis, diff, `${seedKey}:${diff}`);
  }
  return result;
}

export function generateBeatmap(
  analysis: AudioAnalysis,
  difficulty: Difficulty,
  seedKey: string
): Beatmap {
  const cfg = DIFFICULTIES[difficulty];
  const rng = createSeededRng(seedKey);
  const beatMs = 60000 / Math.max(60, analysis.bpm);

  // 1. Filter onsets cleanly according to difficulty density & musical strength
  const selectedOnsets = selectOnsetsForDifficulty(analysis, difficulty, beatMs);

  // 2. Build spatial flow & objects (circles, sliders, drop spinners)
  const objects: HitObject[] = [];
  let nextId = 1;
  let pos: Point2D = { x: 0.5, y: 0.5 };
  let flowAngle = rng() * Math.PI * 2;
  let comboColorIdx = 0;
  let numberCounter = 1;
  let lastObjectEndMs = -1000;

  // Keep track of recently assigned numbers within the visible approach window
  // so pressing a number key on PC is never ambiguous!
  const recentNumbers: Array<{ number: number; endVisibleMs: number }> = [];

  const pickSafeNumber = (timeMs: number): number => {
    const activeCutoff = timeMs - cfg.approachTimeMs - 180;
    while (recentNumbers.length > 0 && recentNumbers[0].endVisibleMs < activeCutoff) {
      recentNumbers.shift();
    }

    const used = new Set(
      recentNumbers.filter((r) => r.endVisibleMs >= timeMs - 140).map((r) => r.number)
    );

    // Prefer natural sequential counting (1 -> 2 -> 3 -> ... -> maxNumber)
    for (let offset = 0; offset < cfg.maxNumber; offset++) {
      const candidate = ((numberCounter - 1 + offset) % cfg.maxNumber) + 1;
      if (!used.has(candidate)) {
        numberCounter = (candidate % cfg.maxNumber) + 1;
        return candidate;
      }
    }
    const fallback = numberCounter;
    numberCounter = (numberCounter % cfg.maxNumber) + 1;
    return fallback;
  };

  // Reserve drop spinner intervals
  const spinnersToInsert =
    difficulty === 'easy' ? analysis.drops.slice(0, 1) : analysis.drops;
  let spinnerIdx = 0;

  for (let i = 0; i < selectedOnsets.length; i++) {
    const onset = selectedOnsets[i];
    const nextOnset = selectedOnsets[i + 1];

    // Check if a drop spinner belongs right before or at this onset
    while (
      spinnerIdx < spinnersToInsert.length &&
      spinnersToInsert[spinnerIdx].startMs <= onset.timeMs
    ) {
      const drop = spinnersToInsert[spinnerIdx];
      spinnerIdx++;
      if (drop.startMs >= lastObjectEndMs + 320) {
        const spinDur = drop.endMs - drop.startMs;
        objects.push({
          id: nextId++,
          type: 'spinner',
          timeMs: Math.round(drop.startMs),
          endTimeMs: Math.round(drop.endMs),
          x: 0.5,
          y: 0.5,
          number: 0,
          requiredProgress: difficulty === 'easy' ? 4 : difficulty === 'normal' ? 6 : 8,
          comboColor: COMBO_COLORS[comboColorIdx % COMBO_COLORS.length],
        });
        lastObjectEndMs = drop.endMs + 280;
        comboColorIdx = (comboColorIdx + 1) % COMBO_COLORS.length;
        numberCounter = 1;
        pos = { x: 0.5, y: 0.5 };
        void spinDur;
      }
    }

    // Skip onsets colliding with an active slider or spinner
    if (onset.timeMs < lastObjectEndMs + cfg.minSpacingMs * 0.72) {
      continue;
    }

    const dtMs = onset.timeMs - Math.max(0, lastObjectEndMs);

    // New visual combo phrase after a musical pause (> 1.4 beats)
    if (dtMs > beatMs * 1.45) {
      comboColorIdx = (comboColorIdx + 1) % COMBO_COLORS.length;
      numberCounter = 1;
    }

    // Compute smooth flow-based next coordinate in normalized safe playfield
    const speedFactor = clamp(dtMs / 650, 0.22, 1.0);
    const stepDist = 0.08 + speedFactor * (difficulty === 'insane' ? 0.24 : 0.20);

    // Smooth angle turn (bigger turns after pauses, gentle arcs during streams)
    const maxTurn = dtMs < 240 ? 0.42 : 1.15;
    flowAngle += (rng() * 2 - 1) * maxTurn;

    let nextX = pos.x + Math.cos(flowAngle) * stepDist;
    let nextY = pos.y + Math.sin(flowAngle) * stepDist;

    // Soft steer back toward center when approaching safe margins
    const marginX = 0.14;
    const marginY = 0.16;
    if (nextX < marginX || nextX > 1 - marginX) {
      flowAngle = Math.PI - flowAngle;
      nextX = clamp(pos.x + Math.cos(flowAngle) * stepDist, marginX, 1 - marginX);
    }
    if (nextY < marginY || nextY > 1 - marginY) {
      flowAngle = -flowAngle;
      nextY = clamp(pos.y + Math.sin(flowAngle) * stepDist, marginY, 1 - marginY);
    }

    pos = { x: nextX, y: nextY };
    const color = COMBO_COLORS[comboColorIdx % COMBO_COLORS.length];

    // Decide whether to spawn a Slider instead of a HitCircle
    const gapToNextMs = nextOnset ? nextOnset.timeMs - onset.timeMs : 900;
    const canBeSlider =
      onset.sustainMs >= 240 &&
      gapToNextMs >= 420 &&
      rng() < cfg.sliderChance * (onset.sustainMs > 420 ? 1.45 : 1.0);

    const assignedNum = pickSafeNumber(onset.timeMs);

    if (canBeSlider) {
      const sliderDur = Math.round(
        clamp(
          Math.min(onset.sustainMs * 0.9, gapToNextMs - cfg.minSpacingMs * 0.85),
          280,
          Math.min(1100, beatMs * 2)
        )
      );

      if (sliderDur >= 260) {
        const sliderLen = clamp((sliderDur / 900) * 0.28, 0.12, 0.28);
        let dir = flowAngle + (rng() * 0.8 - 0.4);
        let endX = pos.x + Math.cos(dir) * sliderLen;
        let endY = pos.y + Math.sin(dir) * sliderLen;

        // If outside safe bounds, aim back toward playfield center
        if (
          endX < marginX ||
          endX > 1 - marginX ||
          endY < marginY ||
          endY > 1 - marginY
        ) {
          dir = Math.atan2(0.5 - pos.y, 0.5 - pos.x) + (rng() * 0.6 - 0.3);
          endX = clamp(pos.x + Math.cos(dir) * sliderLen, marginX, 1 - marginX);
          endY = clamp(pos.y + Math.sin(dir) * sliderLen, marginY, 1 - marginY);
        }

        // Smooth curved control point perpendicular to the slider chord
        const midX = (pos.x + endX) * 0.5;
        const midY = (pos.y + endY) * 0.5;
        const perpAngle = dir + (rng() > 0.5 ? Math.PI / 2 : -Math.PI / 2);
        const curveOffset = sliderLen * (0.18 + rng() * 0.22);
        const ctrlX = clamp(midX + Math.cos(perpAngle) * curveOffset, 0.1, 0.9);
        const ctrlY = clamp(midY + Math.sin(perpAngle) * curveOffset, 0.12, 0.88);

        const endTimeMs = Math.round(onset.timeMs + sliderDur);
        objects.push({
          id: nextId++,
          type: 'slider',
          timeMs: Math.round(onset.timeMs),
          endTimeMs,
          x: pos.x,
          y: pos.y,
          controlPoint: { x: ctrlX, y: ctrlY },
          endPoint: { x: endX, y: endY },
          number: assignedNum,
          comboColor: color,
        });

        recentNumbers.push({ number: assignedNum, endVisibleMs: endTimeMs + 150 });
        pos = { x: endX, y: endY };
        flowAngle = dir;
        lastObjectEndMs = endTimeMs;
        continue;
      }
    }

    // Default: HitCircle
    objects.push({
      id: nextId++,
      type: 'circle',
      timeMs: Math.round(onset.timeMs),
      x: pos.x,
      y: pos.y,
      number: assignedNum,
      comboColor: color,
    });
    recentNumbers.push({ number: assignedNum, endVisibleMs: onset.timeMs + 150 });
    lastObjectEndMs = onset.timeMs;
  }

  return {
    difficulty,
    maxNumber: cfg.maxNumber,
    approachTimeMs: cfg.approachTimeMs,
    radiusScale: cfg.radiusScale,
    bpm: analysis.bpm,
    objects,
  };
}

function selectOnsetsForDifficulty(
  analysis: AudioAnalysis,
  difficulty: Difficulty,
  beatMs: number
): DetectedOnset[] {
  const cfg = DIFFICULTIES[difficulty];
  const selected: DetectedOnset[] = [];

  // Fallback synthetic beat grid if audio was ultra-quiet / ambient
  if (analysis.onsets.length < 10) {
    const stepMs =
      difficulty === 'easy'
        ? beatMs * 2
        : difficulty === 'normal'
        ? beatMs
        : difficulty === 'hard'
        ? beatMs * 0.75
        : beatMs * 0.5;
    for (
      let t = Math.max(1500, analysis.beatOffsetMs + beatMs * 2);
      t < (analysis.durationSec - 1.5) * 1000;
      t += stepMs
    ) {
      selected.push({
        timeMs: t,
        strength: 0.6,
        bassStrength: 0.5,
        sustainMs: 180,
        sectionEnergy: 0.5,
      });
    }
    return selected;
  }

  let lastTimeMs = -9999;
  for (const onset of analysis.onsets) {
    // Allow denser notes in high-energy chorus/drop sections
    const energyBoost = onset.sectionEnergy * 0.08;
    const effectiveThresh = Math.max(0.08, cfg.onsetThreshold - energyBoost);

    // Prioritize strong beats or bass kicks
    const musicalScore = onset.strength * 0.72 + onset.bassStrength * 0.28;
    if (musicalScore < effectiveThresh) continue;

    // Quantize slightly toward quarter/eighth beat grid if very close (< 28ms)
    const rel = onset.timeMs - analysis.beatOffsetMs;
    const subBeat = beatMs / (difficulty === 'insane' ? 4 : difficulty === 'hard' ? 2 : 1);
    const nearest = Math.round(rel / subBeat) * subBeat + analysis.beatOffsetMs;
    const quantizedTime = Math.abs(nearest - onset.timeMs) < 26 ? nearest : onset.timeMs;

    // Enforce minimum note spacing (tighter during drops/chorus)
    const minGap =
      onset.sectionEnergy > 0.75 ? cfg.minSpacingMs * 0.85 : cfg.minSpacingMs;
    if (quantizedTime - lastTimeMs < minGap) continue;

    selected.push({
      ...onset,
      timeMs: Math.max(1200, quantizedTime),
    });
    lastTimeMs = quantizedTime;
  }

  return selected;
}
