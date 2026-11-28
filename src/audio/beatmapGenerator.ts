import {
  Beatmap,
  DIFFICULTIES,
  DIFFICULTY_ORDER,
  Difficulty,
  HitObject,
  Point2D,
} from '../types/game';
import { AudioAnalysis, DetectedOnset } from './analyzer';

// Luminous violet / lavender / sky palette matching CrazyPulse anime UI
const COMBO_COLORS = [
  '#8b5cf6', // royal violet
  '#c084fc', // luminous lavender
  '#38bdf8', // crisp sky cyan
  '#ec4899', // vibrant sakura pink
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

  const selectedOnsets = selectBeatLockedOnsets(analysis, difficulty, beatMs);

  const objects: HitObject[] = [];
  let nextId = 1;
  let pos: Point2D = { x: 0.5, y: 0.5 };
  let flowAngle = rng() * Math.PI * 2;
  let comboColorIdx = 0;
  let numberCounter = 1;
  let lastObjectEndMs = -1000;

  const recentNumbers: Array<{ number: number; endVisibleMs: number }> = [];

  const pickSafeNumber = (timeMs: number): number => {
    const activeCutoff = timeMs - cfg.approachTimeMs - 240;
    while (recentNumbers.length > 0 && recentNumbers[0].endVisibleMs < activeCutoff) {
      recentNumbers.shift();
    }

    const used = new Set(
      recentNumbers.filter((r) => r.endVisibleMs >= timeMs - 200).map((r) => r.number)
    );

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

  // No sudden spinners on Easy so beginners stay in pure flow; drops on Normal/Hard/Insane
  const spinnersToInsert = difficulty === 'easy' ? [] : analysis.drops;
  let spinnerIdx = 0;

  for (let i = 0; i < selectedOnsets.length; i++) {
    const onset = selectedOnsets[i];
    const nextOnset = selectedOnsets[i + 1];

    while (
      spinnerIdx < spinnersToInsert.length &&
      spinnersToInsert[spinnerIdx].startMs <= onset.timeMs
    ) {
      const drop = spinnersToInsert[spinnerIdx];
      spinnerIdx++;
      if (drop.startMs >= lastObjectEndMs + 500) {
        objects.push({
          id: nextId++,
          type: 'spinner',
          timeMs: Math.round(drop.startMs),
          endTimeMs: Math.round(drop.endMs),
          x: 0.5,
          y: 0.5,
          number: 0,
          requiredProgress: difficulty === 'normal' ? 4 : difficulty === 'hard' ? 6 : 7,
          comboColor: COMBO_COLORS[comboColorIdx % COMBO_COLORS.length],
        });
        lastObjectEndMs = drop.endMs + 480;
        comboColorIdx = (comboColorIdx + 1) % COMBO_COLORS.length;
        numberCounter = 1;
        pos = { x: 0.5, y: 0.5 };
      }
    }

    if (onset.timeMs < lastObjectEndMs + cfg.minSpacingMs * 0.85) {
      continue;
    }

    const dtMs = onset.timeMs - Math.max(0, lastObjectEndMs);

    if (dtMs > beatMs * 1.8) {
      comboColorIdx = (comboColorIdx + 1) % COMBO_COLORS.length;
      numberCounter = 1;
    }

    // Smooth, ergonomic jump distances scaled per difficulty
    const maxStep =
      difficulty === 'easy'
        ? 0.13
        : difficulty === 'normal'
        ? 0.165
        : difficulty === 'hard'
        ? 0.205
        : 0.235;
    const speedFactor = clamp(dtMs / 780, 0.28, 1.0);
    const stepDist = 0.08 + speedFactor * maxStep;

    const maxTurn = dtMs < 260 ? 0.35 : 0.9;
    flowAngle += (rng() * 2 - 1) * maxTurn;

    let nextX = pos.x + Math.cos(flowAngle) * stepDist;
    let nextY = pos.y + Math.sin(flowAngle) * stepDist;

    // Keep well clear of top/bottom HUD bars so circles never overlap UI
    const marginX = 0.16;
    const marginY = 0.19;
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

    const gapToNextMs = nextOnset ? nextOnset.timeMs - onset.timeMs : 950;
    const minSliderGap = difficulty === 'easy' ? 900 : 520;
    const canBeSlider =
      onset.sustainMs >= 260 &&
      gapToNextMs >= minSliderGap &&
      rng() < cfg.sliderChance * (onset.sustainMs > 440 ? 1.3 : 1.0);

    const assignedNum = pickSafeNumber(onset.timeMs);

    if (canBeSlider) {
      // Snap slider duration to musical beat fractions (0.5 beat, 1 beat, 1.5 beat)
      const rawDur = Math.min(onset.sustainMs * 0.85, gapToNextMs - cfg.minSpacingMs * 0.95);
      const halfBeat = beatMs * 0.5;
      const snappedDur = Math.round(rawDur / halfBeat) * halfBeat;
      const sliderDur = Math.round(clamp(snappedDur || rawDur, 320, Math.min(1000, beatMs * 2)));

      if (sliderDur >= 300) {
        const sliderLen = clamp((sliderDur / 950) * 0.22, 0.11, 0.22);
        let dir = flowAngle + (rng() * 0.6 - 0.3);
        let endX = pos.x + Math.cos(dir) * sliderLen;
        let endY = pos.y + Math.sin(dir) * sliderLen;

        if (
          endX < marginX ||
          endX > 1 - marginX ||
          endY < marginY ||
          endY > 1 - marginY
        ) {
          dir = Math.atan2(0.5 - pos.y, 0.5 - pos.x) + (rng() * 0.5 - 0.25);
          endX = clamp(pos.x + Math.cos(dir) * sliderLen, marginX, 1 - marginX);
          endY = clamp(pos.y + Math.sin(dir) * sliderLen, marginY, 1 - marginY);
        }

        const midX = (pos.x + endX) * 0.5;
        const midY = (pos.y + endY) * 0.5;
        const perpAngle = dir + (rng() > 0.5 ? Math.PI / 2 : -Math.PI / 2);
        const curveOffset = sliderLen * (0.14 + rng() * 0.16);
        const ctrlX = clamp(midX + Math.cos(perpAngle) * curveOffset, 0.14, 0.86);
        const ctrlY = clamp(midY + Math.sin(perpAngle) * curveOffset, 0.17, 0.83);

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

        recentNumbers.push({ number: assignedNum, endVisibleMs: endTimeMs + 240 });
        pos = { x: endX, y: endY };
        flowAngle = dir;
        lastObjectEndMs = endTimeMs;
        continue;
      }
    }

    objects.push({
      id: nextId++,
      type: 'circle',
      timeMs: Math.round(onset.timeMs),
      x: pos.x,
      y: pos.y,
      number: assignedNum,
      comboColor: color,
    });
    recentNumbers.push({ number: assignedNum, endVisibleMs: onset.timeMs + 240 });
    lastObjectEndMs = onset.timeMs;
  }

  // Guarantee strict chronological sorting so hit lookup is always 100% consistent
  objects.sort((a, b) => a.timeMs - b.timeMs);

  return {
    difficulty,
    maxNumber: cfg.maxNumber,
    approachTimeMs: cfg.approachTimeMs,
    radiusScale: cfg.radiusScale,
    bpm: analysis.bpm,
    objects,
  };
}

/**
 * Selects musical onsets strongly locked to the song's detected BPM beat grid.
 * Easy: mainly strong downbeats/beats (1 note per 1.5-2 beats).
 * Normal: crisp 1-beat musical rhythm.
 * Hard: beats + energetic 1/2-beat syncopations.
 * Insane: full 1/2-beat & 1/4-beat streams during choruses/drops.
 */
function selectBeatLockedOnsets(
  analysis: AudioAnalysis,
  difficulty: Difficulty,
  beatMs: number
): DetectedOnset[] {
  const cfg = DIFFICULTIES[difficulty];
  const selected: DetectedOnset[] = [];

  const gridDiv =
    difficulty === 'easy'
      ? 1
      : difficulty === 'normal'
      ? 1
      : difficulty === 'hard'
      ? 2
      : 4;
  const subBeatMs = beatMs / gridDiv;

  const minEffectiveGap =
    difficulty === 'easy'
      ? Math.max(cfg.minSpacingMs, beatMs * 1.48)
      : difficulty === 'normal'
      ? Math.max(cfg.minSpacingMs, beatMs * 0.94)
      : difficulty === 'hard'
      ? Math.max(cfg.minSpacingMs, beatMs * 0.48)
      : Math.max(cfg.minSpacingMs, beatMs * 0.24);

  if (analysis.onsets.length < 10) {
    const stepMs =
      difficulty === 'easy'
        ? beatMs * 2
        : difficulty === 'normal'
        ? beatMs
        : difficulty === 'hard'
        ? beatMs * 0.5
        : beatMs * 0.5;
    for (
      let t = Math.max(1800, analysis.beatOffsetMs + beatMs * 2);
      t < (analysis.durationSec - 1.5) * 1000;
      t += stepMs
    ) {
      selected.push({
        timeMs: t,
        strength: 0.6,
        bassStrength: 0.5,
        sustainMs: 180,
        sectionEnergy: 0.5,
        onBeat: true,
      });
    }
    return selected;
  }

  let lastTimeMs = -9999;
  for (const onset of analysis.onsets) {
    if (onset.timeMs < 1800) continue;

    // On Easy/Normal, strongly prefer true on-beat attacks so clicking feels locked to the pulse
    const beatBonus = onset.onBeat ? 0.14 : difficulty === 'easy' ? -0.10 : 0;
    const energyBoost = onset.sectionEnergy * 0.05;
    const effectiveThresh = Math.max(0.1, cfg.onsetThreshold - energyBoost);

    const musicalScore = onset.strength * 0.68 + onset.bassStrength * 0.32 + beatBonus;
    if (musicalScore < effectiveThresh) continue;

    // Snap cleanly onto the beat/sub-beat grid if within 42ms so timing feels rock-solid
    const rel = onset.timeMs - analysis.beatOffsetMs;
    const nearestGrid = Math.round(rel / subBeatMs) * subBeatMs + analysis.beatOffsetMs;
    const quantizedTime =
      Math.abs(nearestGrid - onset.timeMs) <= Math.min(44, subBeatMs * 0.22)
        ? nearestGrid
        : onset.timeMs;

    if (quantizedTime - lastTimeMs < minEffectiveGap) continue;

    selected.push({
      ...onset,
      timeMs: Math.max(1800, quantizedTime),
    });
    lastTimeMs = quantizedTime;
  }

  return selected;
}
