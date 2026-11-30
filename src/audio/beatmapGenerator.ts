import {
  Beatmap,
  DIFFICULTIES,
  DIFFICULTY_ORDER,
  Difficulty,
  HitObject,
  Point2D,
} from '../types/game';
import { AudioAnalysis, DetectedOnset, TrackedBeat } from './analyzer';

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
  const exactBpm = analysis.exactBpm || analysis.bpm || 120;
  const beatMs = 60000 / Math.max(60, exactBpm);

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

  // Small safety guard so sliders never crowd the next beat
  const minAfterObjectMs =
    difficulty === 'easy'
      ? Math.min(cfg.minSpacingMs * 0.72, beatMs * 0.85)
      : difficulty === 'normal'
      ? Math.min(cfg.minSpacingMs * 0.72, beatMs * 0.65)
      : difficulty === 'hard'
      ? Math.min(cfg.minSpacingMs * 0.72, beatMs * 0.42)
      : Math.min(cfg.minSpacingMs * 0.72, beatMs * 0.21);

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

    if (onset.timeMs < lastObjectEndMs + minAfterObjectMs) {
      continue;
    }

    const dtMs = onset.timeMs - Math.max(0, lastObjectEndMs);

    if (dtMs > beatMs * 1.85) {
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

    const gapToNextMs = nextOnset ? nextOnset.timeMs - onset.timeMs : beatMs * 2;
    const minSliderGap = difficulty === 'easy' ? Math.max(beatMs * 1.75, 820) : Math.max(beatMs * 1.25, 520);
    const canBeSlider =
      onset.sustainMs >= 260 &&
      gapToNextMs >= minSliderGap &&
      rng() < cfg.sliderChance * (onset.sustainMs > 440 ? 1.25 : 1.0);

    const assignedNum = pickSafeNumber(onset.timeMs);

    if (canBeSlider) {
      // Snap slider duration strictly to musical beat fractions (0.5 / 1.0 / 1.5 beats)
      // leaving at least one clean beat/sub-beat margin before the next note
      const maxDur = Math.min(
        onset.sustainMs * 0.9,
        gapToNextMs - Math.max(minAfterObjectMs + 40, beatMs * 0.5),
        Math.min(1050, beatMs * 1.5)
      );
      const halfBeat = beatMs * 0.5;
      const snappedBeats = Math.max(1, Math.floor(maxDur / halfBeat));
      const sliderDur = Math.round(snappedBeats * halfBeat);

      if (sliderDur >= 280 && sliderDur <= maxDur + 25) {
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
    bpm: Math.round(exactBpm),
    exactBpm,
    beatOffsetMs: Math.round(analysis.beatOffsetMs),
    objects,
  };
}

interface GridSlot {
  timeMs: number;
  subdiv: 0 | 2 | 4; // 0 = full beat, 2 = 1/2 beat, 4 = 1/4 beat
  strength: number;
  bassStrength: number;
  sustainMs: number;
  sectionEnergy: number;
  active: boolean;
  hasRealOnset: boolean;
  onsetStrength: number;
}

/**
 * Beat-Grid-First musical note selection:
 * - Every note lands STRICTLY on a tracked beat (Easy/Normal) or 1/2 & 1/4 sub-beat (Hard/Insane).
 * - Guarantees zero multi-second dead gaps during active music (especially on Easy!).
 * - Respects genuine musical silences (quiet intros, outros, silent drops).
 */
function selectBeatLockedOnsets(
  analysis: AudioAnalysis,
  difficulty: Difficulty,
  beatMs: number
): DetectedOnset[] {
  const cfg = DIFFICULTIES[difficulty];
  const minStartMs = 1500;
  const maxEndMs = Math.max(minStartMs + 500, (analysis.durationSec - 1.1) * 1000);

  // Build tracked beat timeline (or fall back to phase-locked regular beat grid if beats[] absent)
  const beats: TrackedBeat[] =
    analysis.beats && analysis.beats.length >= 4
      ? analysis.beats
      : buildSyntheticBeats(analysis, beatMs);

  if (beats.length === 0) return [];

  // Pre-sort onsets chronologically for O(N) nearest-onset matching onto grid slots
  const onsets = [...analysis.onsets].sort((a, b) => a.timeMs - b.timeMs);
  let onsetCursor = 0;

  const findBestOnsetNear = (targetMs: number, radiusMs: number): DetectedOnset | null => {
    while (onsetCursor < onsets.length && onsets[onsetCursor].timeMs < targetMs - radiusMs) {
      onsetCursor++;
    }
    let best: DetectedOnset | null = null;
    let bestScore = -1;
    for (let k = onsetCursor; k < onsets.length; k++) {
      const o = onsets[k];
      if (o.timeMs > targetMs + radiusMs) break;
      const dist = Math.abs(o.timeMs - targetMs);
      const proximity = 1 - dist / Math.max(1, radiusMs);
      const score = o.strength * 0.72 + o.bassStrength * 0.28 + proximity * 0.18;
      if (score > bestScore) {
        bestScore = score;
        best = o;
      }
    }
    return best;
  };

  // Build beat + sub-beat candidate slots strictly aligned to the tracked beat sequence
  const slots: GridSlot[] = [];
  const includeHalf = difficulty === 'hard' || difficulty === 'insane';
  const includeQuarter = difficulty === 'insane';

  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    const nextB = beats[i + 1];
    const localBeatMs =
      nextB && nextB.timeMs - b.timeMs > beatMs * 0.5 && nextB.timeMs - b.timeMs < beatMs * 1.6
        ? nextB.timeMs - b.timeMs
        : beatMs;

    if (b.timeMs >= minStartMs && b.timeMs <= maxEndMs) {
      const match = findBestOnsetNear(b.timeMs, Math.min(68, localBeatMs * 0.22));
      const str = Math.max(b.strength, match ? match.strength : 0);
      const bass = Math.max(b.bassStrength, match ? match.bassStrength : 0);
      const sec = Math.max(b.sectionEnergy, match ? match.sectionEnergy : 0);
      slots.push({
        timeMs: b.timeMs,
        subdiv: 0,
        strength: str,
        bassStrength: bass,
        sustainMs: match ? Math.max(b.sustainMs, match.sustainMs) : b.sustainMs,
        sectionEnergy: sec,
        active: b.active || Boolean(match),
        hasRealOnset: Boolean(match),
        onsetStrength: match ? match.strength : 0,
      });
    }

    if (includeQuarter) {
      const q1Time = b.timeMs + localBeatMs * 0.25;
      if (q1Time >= minStartMs && q1Time <= maxEndMs) {
        const m = findBestOnsetNear(q1Time, Math.min(44, localBeatMs * 0.14));
        if (m) {
          slots.push({
            timeMs: q1Time,
            subdiv: 4,
            strength: m.strength,
            bassStrength: m.bassStrength,
            sustainMs: m.sustainMs,
            sectionEnergy: Math.max(b.sectionEnergy, m.sectionEnergy),
            active: true,
            hasRealOnset: true,
            onsetStrength: m.strength,
          });
        }
      }
    }

    if (includeHalf) {
      const halfTime = b.timeMs + localBeatMs * 0.5;
      if (halfTime >= minStartMs && halfTime <= maxEndMs) {
        const m = findBestOnsetNear(halfTime, Math.min(54, localBeatMs * 0.18));
        if (m) {
          slots.push({
            timeMs: halfTime,
            subdiv: 2,
            strength: m.strength,
            bassStrength: m.bassStrength,
            sustainMs: m.sustainMs,
            sectionEnergy: Math.max(b.sectionEnergy, m.sectionEnergy),
            active: true,
            hasRealOnset: true,
            onsetStrength: m.strength,
          });
        }
      }
    }

    if (includeQuarter) {
      const q3Time = b.timeMs + localBeatMs * 0.75;
      if (q3Time >= minStartMs && q3Time <= maxEndMs) {
        const m = findBestOnsetNear(q3Time, Math.min(44, localBeatMs * 0.14));
        if (m) {
          slots.push({
            timeMs: q3Time,
            subdiv: 4,
            strength: m.strength,
            bassStrength: m.bassStrength,
            sustainMs: m.sustainMs,
            sectionEnergy: Math.max(b.sectionEnergy, m.sectionEnergy),
            active: true,
            hasRealOnset: true,
            onsetStrength: m.strength,
          });
        }
      }
    }
  }

  slots.sort((a, b) => a.timeMs - b.timeMs);

  // Per-difficulty beat spacing & maximum gap caps (prevents any 10s dead zones during active music!)
  const minEffectiveGap =
    difficulty === 'easy'
      ? Math.max(cfg.minSpacingMs, beatMs * 1.42)
      : difficulty === 'normal'
      ? Math.max(cfg.minSpacingMs, beatMs * 0.88)
      : difficulty === 'hard'
      ? Math.max(cfg.minSpacingMs, beatMs * 0.44)
      : Math.max(cfg.minSpacingMs, beatMs * 0.21);

  const maxActiveGapMs =
    difficulty === 'easy'
      ? Math.min(2050, Math.max(beatMs * 2.15, 1150))
      : difficulty === 'normal'
      ? Math.min(1500, Math.max(beatMs * 1.85, 850))
      : difficulty === 'hard'
      ? Math.min(1050, Math.max(beatMs * 1.45, 650))
      : Math.min(820, Math.max(beatMs * 1.1, 480));

  const selected: DetectedOnset[] = [];
  let lastTimeMs = -9999;

  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    if (!slot.active) continue;

    const gapMs = slot.timeMs - lastTimeMs;
    if (gapMs < minEffectiveGap) continue;

    const musicalScore = slot.strength * 0.68 + slot.bassStrength * 0.32;
    const energyBoost = slot.sectionEnergy * 0.06;

    let take = false;
    if (slot.subdiv === 0) {
      // Full beat: primary musical pulse
      const thresh = Math.max(0.1, cfg.onsetThreshold - energyBoost);

      if (difficulty === 'easy') {
        // On Easy, look ahead 1 beat so we naturally lock to the stronger downbeat/backbeat in each 2-beat pair
        const nextBeat = slots[i + 1];
        const nextIsStronger =
          nextBeat &&
          nextBeat.subdiv === 0 &&
          nextBeat.active &&
          gapMs < maxActiveGapMs * 0.9 &&
          nextBeat.strength * 0.68 + nextBeat.bassStrength * 0.32 > musicalScore + 0.12;

        if (!nextIsStronger && (musicalScore >= thresh || gapMs >= maxActiveGapMs)) {
          take = true;
        } else if (gapMs >= maxActiveGapMs) {
          take = true;
        }
      } else {
        if (musicalScore >= thresh || gapMs >= maxActiveGapMs) {
          take = true;
        }
      }
    } else if (slot.subdiv === 2) {
      // 1/2-beat syncopation (Hard / Insane)
      const halfThresh =
        difficulty === 'hard'
          ? Math.max(0.24, 0.34 - slot.sectionEnergy * 0.1)
          : Math.max(0.16, 0.24 - slot.sectionEnergy * 0.08);
      if (slot.hasRealOnset && musicalScore >= halfThresh) {
        take = true;
      }
    } else {
      // 1/4-beat stream accent (Insane only, energetic sections with strong onset)
      const quarterThresh = Math.max(0.28, 0.42 - slot.sectionEnergy * 0.12);
      if (slot.hasRealOnset && slot.sectionEnergy >= 0.35 && musicalScore >= quarterThresh) {
        take = true;
      }
    }

    if (take) {
      selected.push({
        timeMs: slot.timeMs,
        strength: slot.strength,
        bassStrength: slot.bassStrength,
        sustainMs: slot.sustainMs,
        sectionEnergy: slot.sectionEnergy,
        onBeat: slot.subdiv === 0,
      });
      lastTimeMs = slot.timeMs;
    }
  }

  return selected;
}

function buildSyntheticBeats(analysis: AudioAnalysis, beatMs: number): TrackedBeat[] {
  const beats: TrackedBeat[] = [];
  const start = Math.max(0, analysis.beatOffsetMs % beatMs);
  const endMs = analysis.durationSec * 1000;
  for (let t = start; t < endMs; t += beatMs) {
    beats.push({
      timeMs: t,
      strength: 0.6,
      bassStrength: 0.5,
      sustainMs: 0,
      sectionEnergy: 0.55,
      active: true,
    });
  }
  return beats;
}
