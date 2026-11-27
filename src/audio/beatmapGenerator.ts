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

  const selectedOnsets = selectOnsetsForDifficulty(analysis, difficulty, beatMs);

  const objects: HitObject[] = [];
  let nextId = 1;
  let pos: Point2D = { x: 0.5, y: 0.5 };
  let flowAngle = rng() * Math.PI * 2;
  let comboColorIdx = 0;
  let numberCounter = 1;
  let lastObjectEndMs = -1000;

  // Ensure no two simultaneously approaching notes share the same number key
  const recentNumbers: Array<{ number: number; endVisibleMs: number }> = [];

  const pickSafeNumber = (timeMs: number): number => {
    const activeCutoff = timeMs - cfg.approachTimeMs - 220;
    while (recentNumbers.length > 0 && recentNumbers[0].endVisibleMs < activeCutoff) {
      recentNumbers.shift();
    }

    const used = new Set(
      recentNumbers.filter((r) => r.endVisibleMs >= timeMs - 180).map((r) => r.number)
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

  // Easy has at most 1 gentle drop spinner; higher difficulties up to 3
  const spinnersToInsert =
    difficulty === 'easy' ? analysis.drops.slice(0, 1) : analysis.drops;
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
      if (drop.startMs >= lastObjectEndMs + 450) {
        objects.push({
          id: nextId++,
          type: 'spinner',
          timeMs: Math.round(drop.startMs),
          endTimeMs: Math.round(drop.endMs),
          x: 0.5,
          y: 0.5,
          number: 0,
          requiredProgress: difficulty === 'easy' ? 3 : difficulty === 'normal' ? 5 : 7,
          comboColor: COMBO_COLORS[comboColorIdx % COMBO_COLORS.length],
        });
        lastObjectEndMs = drop.endMs + 420;
        comboColorIdx = (comboColorIdx + 1) % COMBO_COLORS.length;
        numberCounter = 1;
        pos = { x: 0.5, y: 0.5 };
      }
    }

    if (onset.timeMs < lastObjectEndMs + cfg.minSpacingMs * 0.8) {
      continue;
    }

    const dtMs = onset.timeMs - Math.max(0, lastObjectEndMs);

    if (dtMs > beatMs * 1.5) {
      comboColorIdx = (comboColorIdx + 1) % COMBO_COLORS.length;
      numberCounter = 1;
    }

    // Keep travel distance super comfortable on Easy & Normal
    const maxStep =
      difficulty === 'easy'
        ? 0.14
        : difficulty === 'normal'
        ? 0.17
        : difficulty === 'hard'
        ? 0.21
        : 0.24;
    const speedFactor = clamp(dtMs / 750, 0.25, 1.0);
    const stepDist = 0.07 + speedFactor * maxStep;

    const maxTurn = dtMs < 260 ? 0.38 : 0.95;
    flowAngle += (rng() * 2 - 1) * maxTurn;

    let nextX = pos.x + Math.cos(flowAngle) * stepDist;
    let nextY = pos.y + Math.sin(flowAngle) * stepDist;

    const marginX = 0.16;
    const marginY = 0.18;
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
    const minSliderGap = difficulty === 'easy' ? 760 : 480;
    const canBeSlider =
      onset.sustainMs >= 260 &&
      gapToNextMs >= minSliderGap &&
      rng() < cfg.sliderChance * (onset.sustainMs > 440 ? 1.35 : 1.0);

    const assignedNum = pickSafeNumber(onset.timeMs);

    if (canBeSlider) {
      const sliderDur = Math.round(
        clamp(
          Math.min(onset.sustainMs * 0.85, gapToNextMs - cfg.minSpacingMs * 0.9),
          320,
          Math.min(1050, beatMs * 2)
        )
      );

      if (sliderDur >= 300) {
        const sliderLen = clamp((sliderDur / 950) * 0.24, 0.11, 0.24);
        let dir = flowAngle + (rng() * 0.7 - 0.35);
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
        const curveOffset = sliderLen * (0.15 + rng() * 0.18);
        const ctrlX = clamp(midX + Math.cos(perpAngle) * curveOffset, 0.12, 0.88);
        const ctrlY = clamp(midY + Math.sin(perpAngle) * curveOffset, 0.14, 0.86);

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

        recentNumbers.push({ number: assignedNum, endVisibleMs: endTimeMs + 220 });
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
    recentNumbers.push({ number: assignedNum, endVisibleMs: onset.timeMs + 220 });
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

  // Make sure Easy & Normal stay rhythmic and never spammy, even on loud EDM songs
  const minEffectiveGap =
    difficulty === 'easy'
      ? Math.max(cfg.minSpacingMs, beatMs * 1.45)
      : difficulty === 'normal'
      ? Math.max(cfg.minSpacingMs, beatMs * 0.92)
      : cfg.minSpacingMs;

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
      });
    }
    return selected;
  }

  let lastTimeMs = -9999;
  for (const onset of analysis.onsets) {
    // Give player a clean 1.8s warm-up at track start
    if (onset.timeMs < 1800) continue;

    const energyBoost = onset.sectionEnergy * 0.06;
    const effectiveThresh = Math.max(0.1, cfg.onsetThreshold - energyBoost);

    const musicalScore = onset.strength * 0.72 + onset.bassStrength * 0.28;
    if (musicalScore < effectiveThresh) continue;

    // Gentle beat quantization so notes snap cleanly to the song's rhythm
    const rel = onset.timeMs - analysis.beatOffsetMs;
    const subBeat =
      difficulty === 'insane'
        ? beatMs / 4
        : difficulty === 'hard'
        ? beatMs / 2
        : beatMs;
    const nearest = Math.round(rel / subBeat) * subBeat + analysis.beatOffsetMs;
    const quantizedTime = Math.abs(nearest - onset.timeMs) < 34 ? nearest : onset.timeMs;

    const gap =
      difficulty === 'hard' || difficulty === 'insane'
        ? onset.sectionEnergy > 0.75
          ? minEffectiveGap * 0.88
          : minEffectiveGap
        : minEffectiveGap;

    if (quantizedTime - lastTimeMs < gap) continue;

    selected.push({
      ...onset,
      timeMs: Math.max(1800, quantizedTime),
    });
    lastTimeMs = quantizedTime;
  }

  return selected;
}
