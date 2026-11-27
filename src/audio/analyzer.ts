export interface DetectedOnset {
  timeMs: number;
  strength: number; // 0..1
  bassStrength: number; // 0..1
  sustainMs: number; // how long high energy holds after onset
  sectionEnergy: number; // 0..1 local loudness context
}

export interface DropWindow {
  startMs: number;
  endMs: number;
  intensity: number;
}

export interface AudioAnalysis {
  durationSec: number;
  bpm: number;
  beatOffsetMs: number;
  onsets: DetectedOnset[];
  drops: DropWindow[];
}

/**
 * Decodes an MP4/M4A/MP3/WebM ArrayBuffer via Web Audio API and extracts
 * musically meaningful onsets, BPM, sustain durations, and drop sections.
 */
export async function analyzeAudioBuffer(arrayBuffer: ArrayBuffer): Promise<AudioAnalysis> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  const ctx = new AudioCtx();
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    return extractAudioFeatures(audioBuffer);
  } finally {
    await ctx.close().catch(() => {});
  }
}

export function extractAudioFeatures(buffer: AudioBuffer): AudioAnalysis {
  const sampleRate = buffer.sampleRate;
  const durationSec = buffer.duration;
  const totalSamples = buffer.length;
  const numChannels = buffer.numberOfChannels;

  // Mix down to mono
  const mono = new Float32Array(totalSamples);
  if (numChannels === 1) {
    mono.set(buffer.getChannelData(0));
  } else {
    const ch0 = buffer.getChannelData(0);
    const ch1 = buffer.getChannelData(1);
    for (let i = 0; i < totalSamples; i++) {
      mono[i] = (ch0[i] + ch1[i]) * 0.5;
    }
  }

  // 10ms hop frames -> 100 frames per second
  const hopSec = 0.01;
  const hopSize = Math.max(128, Math.floor(sampleRate * hopSec));
  const frameCount = Math.floor(totalSamples / hopSize);

  const rms = new Float32Array(frameCount);
  const bassEnergy = new Float32Array(frameCount);
  const highEnergy = new Float32Array(frameCount);

  // Simple 1-pole lowpass (~180 Hz) to separate kick/bass from vocals/snares/hats
  const dt = 1 / sampleRate;
  const rc = 1 / (2 * Math.PI * 180);
  const alpha = dt / (rc + dt);
  let lp = 0;

  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSize;
    const end = Math.min(start + hopSize, totalSamples);
    let sumSq = 0;
    let sumBass = 0;
    let sumHigh = 0;

    for (let i = start; i < end; i++) {
      const s = mono[i];
      lp += alpha * (s - lp);
      const hp = s - lp;
      sumSq += s * s;
      sumBass += lp * lp;
      sumHigh += hp * hp;
    }

    const len = Math.max(1, end - start);
    rms[f] = Math.sqrt(sumSq / len);
    bassEnergy[f] = Math.sqrt(sumBass / len);
    highEnergy[f] = Math.sqrt(sumHigh / len);
  }

  // Multi-band positive energy flux (onset detection function)
  const flux = new Float32Array(frameCount);
  let maxFlux = 0.0001;
  let maxBassFlux = 0.0001;
  const bassFlux = new Float32Array(frameCount);

  for (let f = 1; f < frameCount; f++) {
    const dBass = Math.max(0, bassEnergy[f] - bassEnergy[f - 1]);
    const dHigh = Math.max(0, highEnergy[f] - highEnergy[f - 1]);
    const dRms = Math.max(0, rms[f] - rms[f - 1]);
    const combined = dBass * 1.45 + dHigh * 0.95 + dRms * 0.8;
    flux[f] = combined;
    bassFlux[f] = dBass;
    if (combined > maxFlux) maxFlux = combined;
    if (dBass > maxBassFlux) maxBassFlux = dBass;
  }

  // Normalize flux & RMS
  let maxRms = 0.0001;
  for (let f = 0; f < frameCount; f++) {
    flux[f] /= maxFlux;
    bassFlux[f] /= maxBassFlux;
    if (rms[f] > maxRms) maxRms = rms[f];
  }

  // Compute 2-second moving average of section energy
  const sectionEnergy = new Float32Array(frameCount);
  const secWin = 100; // +-1s
  let runningRms = 0;
  for (let f = 0; f < Math.min(secWin, frameCount); f++) {
    runningRms += rms[f];
  }
  for (let f = 0; f < frameCount; f++) {
    if (f + secWin < frameCount) runningRms += rms[f + secWin];
    if (f - secWin - 1 >= 0) runningRms -= rms[f - secWin - 1];
    const count = Math.min(frameCount - 1, f + secWin) - Math.max(0, f - secWin) + 1;
    sectionEnergy[f] = Math.min(1, runningRms / Math.max(1, count) / (maxRms * 0.65));
  }

  // Adaptive local threshold peak picking for onsets
  const localWin = 25; // +-250ms
  const rawOnsets: DetectedOnset[] = [];
  const minPeakGapFrames = 7; // 70ms absolute minimum
  let lastPeakFrame = -minPeakGapFrames;

  for (let f = 2; f < frameCount - 2; f++) {
    const val = flux[f];
    if (val < 0.06) continue;
    if (f - lastPeakFrame < minPeakGapFrames) continue;

    // Local maximum check (+-2 frames)
    if (val < flux[f - 1] || val < flux[f - 2] || val <= flux[f + 1] || val <= flux[f + 2]) {
      continue;
    }

    // Adaptive local mean
    let localSum = 0;
    const wStart = Math.max(0, f - localWin);
    const wEnd = Math.min(frameCount - 1, f + localWin);
    for (let k = wStart; k <= wEnd; k++) {
      localSum += flux[k];
    }
    const localMean = localSum / (wEnd - wStart + 1);
    const threshold = localMean * 1.45 + 0.035;

    if (val >= threshold) {
      const timeMs = f * hopSec * 1000;
      // Ignore very start (< 1.2s) and very end (< 1.2s before finish)
      if (timeMs < 1200 || timeMs > (durationSec - 1.2) * 1000) continue;

      // Measure sustain duration (how long RMS stays above 62% of peak RMS)
      const peakLevel = Math.max(rms[f], rms[Math.min(frameCount - 1, f + 1)]);
      const sustainCutoff = peakLevel * 0.62;
      let sustainFrames = 0;
      for (let k = f + 2; k < Math.min(frameCount, f + 95); k++) {
        if (rms[k] >= sustainCutoff && flux[k] < val * 0.72) {
          sustainFrames++;
        } else {
          break;
        }
      }

      rawOnsets.push({
        timeMs,
        strength: Math.min(1, (val - localMean) / Math.max(0.08, 1 - localMean) * 1.35),
        bassStrength: Math.min(1, bassFlux[f] * 1.3),
        sustainMs: sustainFrames * hopSec * 1000,
        sectionEnergy: sectionEnergy[f],
      });
      lastPeakFrame = f;
    }
  }

  const { bpm, beatOffsetMs } = estimateBpm(rawOnsets);
  const drops = detectDrops(sectionEnergy, hopSec, durationSec);

  return {
    durationSec,
    bpm,
    beatOffsetMs,
    onsets: rawOnsets,
    drops,
  };
}

function estimateBpm(onsets: DetectedOnset[]): { bpm: number; beatOffsetMs: number } {
  if (onsets.length < 8) {
    return { bpm: 120, beatOffsetMs: 0 };
  }

  // Use strong onsets for reliable IOI histogram
  const strong = onsets.filter((o) => o.strength >= 0.25);
  const list = strong.length >= 12 ? strong : onsets;

  // Histogram bins for BPM 75..175
  const minBpm = 75;
  const maxBpm = 175;
  const bins = new Float32Array(maxBpm - minBpm + 1);

  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < Math.min(list.length, i + 8); j++) {
      const dtMs = list[j].timeMs - list[i].timeMs;
      if (dtMs < 180 || dtMs > 1800) continue;

      let candidateBpm = 60000 / dtMs;
      while (candidateBpm < minBpm) candidateBpm *= 2;
      while (candidateBpm > maxBpm) candidateBpm /= 2;

      const idx = Math.round(candidateBpm) - minBpm;
      if (idx >= 0 && idx < bins.length) {
        const weight = list[i].strength * list[j].strength;
        bins[idx] += weight;
        if (idx > 0) bins[idx - 1] += weight * 0.4;
        if (idx < bins.length - 1) bins[idx + 1] += weight * 0.4;
      }
    }
  }

  let bestIdx = 45; // 120 BPM default
  let bestScore = -1;
  for (let i = 0; i < bins.length; i++) {
    // Gentle prior favoring 95..155 BPM (typical music range)
    const bpmVal = minBpm + i;
    const prior = bpmVal >= 95 && bpmVal <= 155 ? 1.12 : 0.92;
    const score = bins[i] * prior;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  const bpm = minBpm + bestIdx;
  const beatMs = 60000 / bpm;

  // Estimate beat phase offset (0..beatMs)
  let bestPhase = 0;
  let bestPhaseScore = -1;
  const steps = 24;
  for (let s = 0; s < steps; s++) {
    const phase = (s / steps) * beatMs;
    let score = 0;
    for (let i = 0; i < list.length; i++) {
      const dist = Math.abs(((list[i].timeMs - phase) % beatMs + beatMs) % beatMs);
      const folded = Math.min(dist, beatMs - dist);
      if (folded < beatMs * 0.12) {
        score += list[i].strength;
      }
    }
    if (score > bestPhaseScore) {
      bestPhaseScore = score;
      bestPhase = phase;
    }
  }

  return { bpm, beatOffsetMs: bestPhase };
}

function detectDrops(
  sectionEnergy: Float32Array,
  hopSec: number,
  durationSec: number
): DropWindow[] {
  const drops: DropWindow[] = [];
  if (durationSec < 25) return drops;

  const frameCount = sectionEnergy.length;
  let lastDropEndMs = 15000; // don't put spinner in first 15 seconds

  // Look for sharp section energy rises into peak chorus/drop zones
  const stepFrames = 50; // check every 0.5s
  for (let f = 1800; f < frameCount - 600; f += stepFrames) {
    const timeMs = f * hopSec * 1000;
    if (timeMs < lastDropEndMs + 34000) continue;

    const prevEnergy = sectionEnergy[Math.max(0, f - 250)];
    const curEnergy = sectionEnergy[f];
    const nextEnergy = sectionEnergy[Math.min(frameCount - 1, f + 150)];

    if (curEnergy > 0.72 && nextEnergy > 0.68 && curEnergy - prevEnergy > 0.14) {
      const durationMs = 2100;
      drops.push({
        startMs: timeMs,
        endMs: timeMs + durationMs,
        intensity: curEnergy,
      });
      lastDropEndMs = timeMs + durationMs;
      if (drops.length >= 3) break; // keep spinners special (max 3 per song)
    }
  }

  return drops;
}
