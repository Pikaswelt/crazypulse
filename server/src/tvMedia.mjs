import fs from 'fs';
import path from 'path';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { sanitizeString } from './config.mjs';

const execFileAsync = promisify(execFile);

export const BEATMAP_VERSION = 3;

const YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const DIFFICULTY_ORDER = ['song', 'easy', 'normal', 'hard', 'insane'];
const COMBO_COLORS = ['#8b5cf6', '#c084fc', '#38bdf8', '#ec4899'];

const DIFFICULTIES = {
  song: {
    id: 'song',
    color: '#14b8a6',
    maxNumber: 6,
    approachTimeMs: 1050,
    radiusScale: 1.04,
    minSpacingMs: 130,
    onsetThreshold: 0.16,
    sliderChance: 0.28,
  },
  easy: {
    id: 'easy',
    color: '#38bdf8',
    maxNumber: 4,
    approachTimeMs: 1450,
    radiusScale: 1.24,
    minSpacingMs: 520,
    onsetThreshold: 0.28,
    sliderChance: 0.16,
  },
  normal: {
    id: 'normal',
    color: '#8b5cf6',
    maxNumber: 6,
    approachTimeMs: 1120,
    radiusScale: 1.08,
    minSpacingMs: 360,
    onsetThreshold: 0.22,
    sliderChance: 0.24,
  },
  hard: {
    id: 'hard',
    color: '#c084fc',
    maxNumber: 9,
    approachTimeMs: 860,
    radiusScale: 0.96,
    minSpacingMs: 220,
    onsetThreshold: 0.18,
    sliderChance: 0.28,
  },
  insane: {
    id: 'insane',
    color: '#ec4899',
    maxNumber: 9,
    approachTimeMs: 660,
    radiusScale: 0.88,
    minSpacingMs: 135,
    onsetThreshold: 0.14,
    sliderChance: 0.24,
  },
};

export function extractYoutubeId(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/embed\/|music\.youtube\.com\/watch\?v=)([a-zA-Z0-9_-]{11})/,
    /^([a-zA-Z0-9_-]{11})$/,
  ];
  for (const p of patterns) {
    const m = trimmed.match(p);
    if (m) return m[1];
  }
  return null;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function createSeededRng(seedStr) {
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

function fftRadix2(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextRe;
      }
    }
  }
}

function computePercentile(arr, p, stride = 4) {
  const sample = [];
  for (let i = 0; i < arr.length; i += stride) {
    const v = arr[i];
    if (v > 0) sample.push(v);
  }
  if (sample.length === 0) return 0.0001;
  sample.sort((a, b) => a - b);
  const idx = Math.min(sample.length - 1, Math.max(0, Math.floor(sample.length * p)));
  return Math.max(0.0001, sample[idx]);
}

function slidingWindowMax(arr, halfWin) {
  const n = arr.length;
  const out = new Float32Array(n);
  if (n === 0) return out;
  const deque = new Int32Array(n);
  let head = 0;
  let tail = 0;
  let right = 0;
  for (let i = 0; i < n; i++) {
    const targetRight = Math.min(n - 1, i + halfWin);
    while (right <= targetRight) {
      const v = arr[right];
      while (tail > head && arr[deque[tail - 1]] <= v) tail--;
      deque[tail++] = right;
      right++;
    }
    const leftBound = i - halfWin;
    while (tail > head && deque[head] < leftBound) head++;
    out[i] = arr[deque[head]];
  }
  return out;
}

function sampleLinear(arr, idx) {
  const i0 = Math.floor(idx);
  if (i0 < 0 || i0 >= arr.length) return 0;
  const i1 = i0 + 1;
  if (i1 >= arr.length) return arr[i0];
  const frac = idx - i0;
  return arr[i0] * (1 - frac) + arr[i1] * frac;
}

function parabolicPeakOffset(y0, y1, y2) {
  const denom = y0 - 2 * y1 + y2;
  if (Math.abs(denom) < 1e-9) return 0;
  return clamp((0.5 * (y0 - y2)) / denom, -0.5, 0.5);
}

function estimateTempoPrecise(oss, beatEnv, hopSec, frameTimeOffsetMs) {
  const n = oss.length;
  if (n < 250) {
    return { exactBpm: 120, beatOffsetMs: frameTimeOffsetMs, phaseFrames: 0 };
  }

  const startIdx = Math.min(Math.floor(n * 0.08), Math.round(8 / hopSec));
  const endIdx = Math.min(n, startIdx + Math.round(120 / hopSec));
  const span = endIdx - startIdx;
  if (span < 200) {
    return { exactBpm: 120, beatOffsetMs: frameTimeOffsetMs, phaseFrames: 0 };
  }

  const minBpm = 72;
  const maxBpm = 184;
  const stepBpm = 0.5;
  const numSteps = Math.floor((maxBpm - minBpm) / stepBpm) + 1;
  const coarseScores = new Float32Array(numSteps);

  for (let idx = 0; idx < numSteps; idx++) {
    const bpm = minBpm + idx * stepBpm;
    const lag1 = 60 / bpm / hopSec;
    const lag2 = lag1 * 2;
    const lag3 = lag1 * 3;
    const lag4 = lag1 * 4;
    if (lag2 >= span) continue;

    let corr = 0;
    let weightSum = 0;
    const maxI = endIdx - Math.ceil(lag2) - 1;
    for (let i = startIdx; i < maxI; i += 2) {
      const a = oss[i];
      if (a <= 0.002) continue;
      let c = sampleLinear(oss, i + lag1) + 0.68 * sampleLinear(oss, i + lag2);
      if (i + lag3 < endIdx - 1) c += 0.36 * sampleLinear(oss, i + lag3);
      if (i + lag4 < endIdx - 1) c += 0.28 * sampleLinear(oss, i + lag4);
      corr += a * c;
      weightSum += a;
    }
    if (weightSum <= 0.001) continue;

    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.58, 2));
    coarseScores[idx] = (corr / Math.max(1, maxI - startIdx)) * prior;
  }

  const indexed = [];
  for (let i = 1; i < numSteps - 1; i++) {
    if (coarseScores[i] >= coarseScores[i - 1] && coarseScores[i] >= coarseScores[i + 1]) {
      indexed.push({ bpm: minBpm + i * stepBpm, score: coarseScores[i] });
    }
  }
  indexed.sort((a, b) => b.score - a.score);

  const candidateSet = [];
  for (const item of indexed) {
    if (candidateSet.length >= 3) break;
    if (candidateSet.every((c) => Math.abs(c - item.bpm) >= 4)) {
      candidateSet.push(item.bpm);
    }
  }
  if (candidateSet.length === 0) candidateSet.push(120);

  const topBpm = candidateSet[0];
  if (topBpm * 2 <= maxBpm && candidateSet.every((c) => Math.abs(c - topBpm * 2) >= 3)) {
    candidateSet.push(topBpm * 2);
  }
  if (topBpm * 0.5 >= minBpm && candidateSet.every((c) => Math.abs(c - topBpm * 0.5) >= 3)) {
    candidateSet.push(topBpm * 0.5);
  }

  const evalComb = (bpm, phaseSteps) => {
    const period = 60 / bpm / hopSec;
    let bestP = 0;
    let bestS = -1;
    for (let p = 0; p < phaseSteps; p++) {
      const phase = (p / phaseSteps) * period;
      let sum = 0;
      let count = 0;
      for (let f = phase; f < n - 2; f += period) {
        const idx = Math.round(f);
        const peak = Math.max(
          beatEnv[Math.max(0, idx - 1)],
          beatEnv[idx],
          beatEnv[Math.min(n - 1, idx + 1)]
        );
        sum += peak + sampleLinear(oss, f) * 0.75;
        count++;
      }
      const avg = count > 0 ? sum / count : 0;
      if (avg > bestS) {
        bestS = avg;
        bestP = phase;
      }
    }
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.65, 2));
    return { score: bestS * prior, phase: bestP };
  };

  let bestExactBpm = topBpm;
  let bestCombScore = -1;
  let bestPhaseFrames = 0;

  for (const center of candidateSet) {
    let localBestBpm = center;
    let localBestScore = -1;
    let localBestPhase = 0;
    for (let d = -1.2; d <= 1.201; d += 0.15) {
      const cand = clamp(center + d, minBpm, maxBpm);
      const res = evalComb(cand, 24);
      if (res.score > localBestScore) {
        localBestScore = res.score;
        localBestBpm = cand;
        localBestPhase = res.phase;
      }
    }
    for (let d = -0.2; d <= 0.201; d += 0.05) {
      const cand = clamp(localBestBpm + d, minBpm, maxBpm);
      const res = evalComb(cand, 48);
      if (res.score > localBestScore) {
        localBestScore = res.score;
        localBestBpm = cand;
        localBestPhase = res.phase;
      }
    }
    if (localBestScore > bestCombScore) {
      bestCombScore = localBestScore;
      bestExactBpm = localBestBpm;
      bestPhaseFrames = localBestPhase;
    }
  }

  bestExactBpm = Math.round(bestExactBpm * 20) / 20;
  return {
    exactBpm: bestExactBpm,
    phaseFrames: bestPhaseFrames,
    beatOffsetMs: bestPhaseFrames * hopSec * 1000 + frameTimeOffsetMs,
  };
}

function trackBeatsDP(oss, beatEnv, exactBpm, initialPhaseFrames, hopSec) {
  const n = oss.length;
  const period = 60 / exactBpm / hopSec;
  if (n < Math.ceil(period * 2)) {
    const out = [];
    for (let f = initialPhaseFrames; f < n - 1; f += period) out.push(f);
    return out;
  }

  const obs = new Float32Array(n);
  for (let f = 1; f < n - 1; f++) {
    obs[f] =
      0.25 * (oss[f - 1] + beatEnv[f - 1] * 0.4) +
      0.5 * (oss[f] + beatEnv[f] * 0.4) +
      0.25 * (oss[f + 1] + beatEnv[f + 1] * 0.4);
  }
  obs[0] = oss[0] + beatEnv[0] * 0.4;
  obs[n - 1] = oss[n - 1] + beatEnv[n - 1] * 0.4;

  const minStep = Math.max(4, Math.round(period * 0.65));
  const maxStep = Math.max(minStep + 2, Math.round(period * 1.48));
  const tightness = 140;

  const penalties = new Float32Array(maxStep + 1);
  for (let s = minStep; s <= maxStep; s++) {
    const ratio = Math.log(s / period);
    penalties[s] = tightness * ratio * ratio;
  }

  const cumScore = new Float32Array(n);
  const backlink = new Int32Array(n);
  backlink.fill(-1);

  for (let f = 0; f < n; f++) {
    if (f < minStep) {
      cumScore[f] = obs[f];
      continue;
    }
    const pStart = Math.max(0, f - maxStep);
    const pEnd = f - minStep;
    let bestVal = -Infinity;
    let bestP = -1;
    for (let p = pStart; p <= pEnd; p++) {
      const val = cumScore[p] - penalties[f - p];
      if (val > bestVal) {
        bestVal = val;
        bestP = p;
      }
    }
    cumScore[f] = obs[f] + bestVal;
    backlink[f] = bestP;
  }

  const tailStart = Math.max(0, n - Math.round(period * 1.4));
  let cur = n - 1;
  let bestEndScore = -Infinity;
  for (let f = tailStart; f < n; f++) {
    if (cumScore[f] > bestEndScore) {
      bestEndScore = cumScore[f];
      cur = f;
    }
  }

  const revFrames = [];
  while (cur >= 0) {
    revFrames.push(cur);
    cur = backlink[cur];
  }
  revFrames.reverse();

  while (revFrames.length > 0 && revFrames[0] - period >= 1) {
    revFrames.unshift(revFrames[0] - period);
  }
  while (revFrames.length > 0 && revFrames[revFrames.length - 1] + period < n - 1) {
    revFrames.push(revFrames[revFrames.length - 1] + period);
  }

  const refined = [];
  for (const rawF of revFrames) {
    const center = Math.round(rawF);
    let bestF = center;
    let bestV = beatEnv[clamp(center, 0, n - 1)];
    for (let d = -2; d <= 2; d++) {
      const j = center + d;
      if (j > 0 && j < n - 1 && beatEnv[j] > bestV) {
        bestV = beatEnv[j];
        bestF = j;
      }
    }
    if (
      bestV > 0.14 &&
      bestF > 0 &&
      bestF < n - 1 &&
      beatEnv[bestF] >= beatEnv[bestF - 1] &&
      beatEnv[bestF] >= beatEnv[bestF + 1]
    ) {
      const sub = parabolicPeakOffset(beatEnv[bestF - 1], beatEnv[bestF], beatEnv[bestF + 1]);
      refined.push(bestF + sub);
    } else {
      refined.push(rawF);
    }
  }

  return refined;
}

/**
 * Analyzes mono 16kHz Float32 PCM samples using Hann-windowed STFT,
 * local adaptive normalization, sub-BPM comb-filter tempo tracking, and
 * Ellis DP beat tracking (0 MB RAM on TV!).
 */
export function analyzePcmMono(mono, sampleRate = 16000) {
  const totalSamples = mono.length;
  const durationSec = totalSamples / Math.max(1, sampleRate);
  const fftSize = sampleRate >= 32000 ? 1024 : 512;
  const halfBins = fftSize >> 1;
  const hopSize = Math.max(128, Math.round(sampleRate * 0.01));
  const hopSec = hopSize / sampleRate;
  const frameCount = Math.max(1, Math.floor((totalSamples - fftSize) / hopSize));

  if (frameCount < 20) {
    return {
      durationSec,
      bpm: 120,
      exactBpm: 120,
      beatOffsetMs: 0,
      beats: [],
      onsets: [],
      drops: [],
    };
  }

  const frameTimeOffsetMs = ((fftSize * 0.56) / sampleRate) * 1000;
  const frameToTimeMs = (frame) => frame * hopSec * 1000 + frameTimeOffsetMs;

  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const binHz = sampleRate / fftSize;
  const bassEndBin = Math.min(halfBins - 1, Math.max(2, Math.round(190 / binHz)));
  const midEndBin = Math.min(halfBins - 1, Math.max(bassEndBin + 2, Math.round(2600 / binHz)));
  const highEndBin = Math.min(halfBins - 1, Math.max(midEndBin + 2, Math.round(7500 / binHz)));

  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  const prevMag = new Float32Array(halfBins);

  const rawFlux = new Float32Array(frameCount);
  const rawBassFlux = new Float32Array(frameCount);
  const rms = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSize;
    let rmsSum = 0;
    for (let i = 0; i < fftSize; i++) {
      const s = mono[start + i] || 0;
      rmsSum += s * s;
      re[i] = s * hann[i];
      im[i] = 0;
    }
    rms[f] = Math.sqrt(rmsSum / fftSize);
    fftRadix2(re, im);

    let bSum = 0;
    let mSum = 0;
    let hSum = 0;
    for (let k = 1; k <= highEndBin; k++) {
      const mag = Math.log1p(12 * Math.hypot(re[k], im[k]));
      const diff = mag - prevMag[k];
      prevMag[k] = mag;
      if (diff > 0) {
        if (k <= bassEndBin) bSum += diff;
        else if (k <= midEndBin) mSum += diff;
        else hSum += diff;
      }
    }

    const bNorm = bSum / Math.max(1, bassEndBin);
    const mNorm = mSum / Math.max(1, midEndBin - bassEndBin);
    const hNorm = hSum / Math.max(1, highEndBin - midEndBin);
    rawBassFlux[f] = bNorm;
    rawFlux[f] = bNorm * 1.65 + mNorm * 1.15 + hNorm * 0.55;
  }

  const p98Flux = computePercentile(rawFlux, 0.98);
  const p98Bass = computePercentile(rawBassFlux, 0.98);
  const p95Rms = computePercentile(rms, 0.95);
  const silenceRms = p95Rms * 0.04;

  const localPeakHalfWin = Math.max(20, Math.round(3.0 / hopSec));
  const localMaxFlux = slidingWindowMax(rawFlux, localPeakHalfWin);
  const localMaxBass = slidingWindowMax(rawBassFlux, localPeakHalfWin);

  const flux = new Float32Array(frameCount);
  const bassFlux = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    if (rms[f] < silenceRms) {
      flux[f] = 0;
      bassFlux[f] = 0;
      continue;
    }
    flux[f] = Math.min(1, rawFlux[f] / Math.max(localMaxFlux[f], p98Flux * 0.18));
    bassFlux[f] = Math.min(1, rawBassFlux[f] / Math.max(localMaxBass[f], p98Bass * 0.18));
  }

  const sectionEnergy = new Float32Array(frameCount);
  const secWin = Math.max(10, Math.round(1.0 / hopSec));
  let runningRms = 0;
  for (let f = 0; f < Math.min(secWin, frameCount); f++) runningRms += rms[f];
  for (let f = 0; f < frameCount; f++) {
    if (f + secWin < frameCount) runningRms += rms[f + secWin];
    if (f - secWin - 1 >= 0) runningRms -= rms[f - secWin - 1];
    const count = Math.min(frameCount - 1, f + secWin) - Math.max(0, f - secWin) + 1;
    sectionEnergy[f] = Math.min(1, runningRms / Math.max(1, count) / Math.max(0.0001, p95Rms * 0.82));
  }

  const beatEnv = new Float32Array(frameCount);
  const oss = new Float32Array(frameCount);
  const meanHalfWin = Math.max(6, Math.round(0.2 / hopSec));
  let runEnv = 0;
  for (let f = 0; f < frameCount; f++) {
    beatEnv[f] = flux[f] * 0.65 + bassFlux[f] * 0.35;
  }
  for (let f = 0; f < Math.min(meanHalfWin, frameCount); f++) runEnv += beatEnv[f];
  for (let f = 0; f < frameCount; f++) {
    if (f + meanHalfWin < frameCount) runEnv += beatEnv[f + meanHalfWin];
    if (f - meanHalfWin - 1 >= 0) runEnv -= beatEnv[f - meanHalfWin - 1];
    const cnt = Math.min(frameCount - 1, f + meanHalfWin) - Math.max(0, f - meanHalfWin) + 1;
    oss[f] = Math.max(0, beatEnv[f] - (runEnv / Math.max(1, cnt)) * 0.78);
  }

  const tempo = estimateTempoPrecise(oss, beatEnv, hopSec, frameTimeOffsetMs);
  const exactBpm = tempo.exactBpm;
  const bpm = Math.round(exactBpm);
  const exactBeatMs = 60000 / exactBpm;

  const trackedBeatFrames = trackBeatsDP(oss, beatEnv, exactBpm, tempo.phaseFrames, hopSec);

  const measureSustainMs = (f, peakVal) => {
    const peakLevel = Math.max(rms[f], rms[Math.min(frameCount - 1, f + 1)]);
    const sustainCutoff = peakLevel * 0.62;
    let sustainFrames = 0;
    const maxSustainFrames = Math.round(0.95 / hopSec);
    for (let k = f + 2; k < Math.min(frameCount, f + maxSustainFrames); k++) {
      if (rms[k] >= sustainCutoff && flux[k] < Math.max(0.42, peakVal * 0.72)) {
        sustainFrames++;
      } else {
        break;
      }
    }
    return Math.round(sustainFrames * hopSec * 1000);
  };

  const beats = trackedBeatFrames.map((bf) => {
    const idx = clamp(Math.round(bf), 0, frameCount - 1);
    let localStr = beatEnv[idx];
    let localBass = bassFlux[idx];
    let localRms = rms[idx];
    let localSec = sectionEnergy[idx];
    for (let d = -2; d <= 2; d++) {
      const j = idx + d;
      if (j < 0 || j >= frameCount) continue;
      if (beatEnv[j] > localStr) localStr = beatEnv[j];
      if (bassFlux[j] > localBass) localBass = bassFlux[j];
      if (rms[j] > localRms) localRms = rms[j];
      if (sectionEnergy[j] > localSec) localSec = sectionEnergy[j];
    }
    const active = localRms >= silenceRms * 1.15 || localSec >= 0.065;
    return {
      timeMs: frameToTimeMs(bf),
      strength: Math.min(1, localStr),
      bassStrength: Math.min(1, localBass),
      sustainMs: active ? measureSustainMs(idx, flux[idx]) : 0,
      sectionEnergy: localSec,
      active,
    };
  });

  let beatOffsetMs = tempo.beatOffsetMs;
  const activeBeats = beats.filter((b) => b.active);
  if (activeBeats.length >= 4) {
    let sinSum = 0;
    let cosSum = 0;
    for (const b of activeBeats) {
      const ang = (2 * Math.PI * (b.timeMs % exactBeatMs)) / exactBeatMs;
      const w = 0.3 + b.strength;
      sinSum += Math.sin(ang) * w;
      cosSum += Math.cos(ang) * w;
    }
    let avgAng = Math.atan2(sinSum, cosSum);
    if (avgAng < 0) avgAng += Math.PI * 2;
    beatOffsetMs = (avgAng / (Math.PI * 2)) * exactBeatMs;
  }

  const localWin = Math.max(8, Math.round(0.24 / hopSec));
  const minPeakGapFrames = Math.max(4, Math.round(0.075 / hopSec));
  const onsets = [];
  let lastAccepted = -minPeakGapFrames;
  let beatSearchIdx = 0;

  for (let f = 2; f < frameCount - 2; f++) {
    const v = flux[f];
    if (v < 0.08) continue;
    if (f - lastAccepted < minPeakGapFrames) continue;
    if (rms[f] < silenceRms) continue;
    if (v < flux[f - 1] || v < flux[f - 2] || v <= flux[f + 1] || v <= flux[f + 2]) continue;

    let sum = 0;
    const lo = Math.max(0, f - localWin);
    const hi = Math.min(frameCount - 1, f + localWin);
    for (let k = lo; k <= hi; k++) sum += flux[k];
    const localMean = sum / (hi - lo + 1);
    if (v < localMean * 1.32 + 0.04) continue;

    const subDelta = parabolicPeakOffset(flux[f - 1], flux[f], flux[f + 1]);
    const timeMs = frameToTimeMs(f + subDelta);
    if (timeMs < 1100 || timeMs > (durationSec - 1.0) * 1000) continue;

    while (beatSearchIdx + 1 < beats.length && beats[beatSearchIdx + 1].timeMs <= timeMs) {
      beatSearchIdx++;
    }
    let nearestBeatDist = Infinity;
    if (beats.length > 0) {
      nearestBeatDist = Math.abs(timeMs - beats[beatSearchIdx].timeMs);
      if (beatSearchIdx + 1 < beats.length) {
        nearestBeatDist = Math.min(nearestBeatDist, Math.abs(beats[beatSearchIdx + 1].timeMs - timeMs));
      }
    }
    const onBeat = nearestBeatDist <= Math.min(62, exactBeatMs * 0.14);
    const contrast = (v - localMean) / Math.max(0.12, 1 - localMean);
    const strength = Math.min(1, v * 0.52 + contrast * 0.48 + (onBeat ? 0.08 : 0));

    onsets.push({
      timeMs,
      strength,
      bassStrength: clamp(bassFlux[f], 0, 1),
      sustainMs: measureSustainMs(f, v),
      sectionEnergy: clamp(sectionEnergy[f], 0, 1),
      onBeat,
    });
    lastAccepted = f;
  }

  return {
    durationSec,
    bpm,
    exactBpm,
    beatOffsetMs,
    beats,
    onsets,
    drops: [],
  };
}

function selectBeatLockedOnsetsServer(analysis, diff, beatMs) {
  const cfg = DIFFICULTIES[diff];
  const minStartMs = 1500;
  const maxEndMs = Math.max(minStartMs + 500, (analysis.durationSec - 1.1) * 1000);

  let beats = analysis.beats;
  if (!Array.isArray(beats) || beats.length < 4) {
    beats = [];
    const start = Math.max(0, (analysis.beatOffsetMs || 0) % beatMs);
    for (let t = start; t < analysis.durationSec * 1000; t += beatMs) {
      beats.push({
        timeMs: t,
        strength: 0.6,
        bassStrength: 0.5,
        sustainMs: 0,
        sectionEnergy: 0.55,
        active: true,
      });
    }
  }
  if (beats.length === 0) return [];

  const onsets = [...(analysis.onsets || [])].sort((a, b) => a.timeMs - b.timeMs);
  let onsetCursor = 0;

  const findBestOnsetNear = (targetMs, radiusMs) => {
    while (onsetCursor < onsets.length && onsets[onsetCursor].timeMs < targetMs - radiusMs) {
      onsetCursor++;
    }
    let best = null;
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

  const slots = [];
  const includeHalf = diff === 'hard' || diff === 'insane';
  const includeQuarter = diff === 'insane';

  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    const nextB = beats[i + 1];
    const localBeatMs =
      nextB && nextB.timeMs - b.timeMs > beatMs * 0.5 && nextB.timeMs - b.timeMs < beatMs * 1.6
        ? nextB.timeMs - b.timeMs
        : beatMs;

    if (b.timeMs >= minStartMs && b.timeMs <= maxEndMs) {
      const match = findBestOnsetNear(b.timeMs, Math.min(68, localBeatMs * 0.22));
      slots.push({
        timeMs: b.timeMs,
        subdiv: 0,
        strength: Math.max(b.strength, match ? match.strength : 0),
        bassStrength: Math.max(b.bassStrength, match ? match.bassStrength : 0),
        sustainMs: match ? Math.max(b.sustainMs, match.sustainMs) : b.sustainMs,
        sectionEnergy: Math.max(b.sectionEnergy, match ? match.sectionEnergy : 0),
        active: b.active || Boolean(match),
        hasRealOnset: Boolean(match),
      });
    }

    if (includeQuarter) {
      const q1 = b.timeMs + localBeatMs * 0.25;
      if (q1 >= minStartMs && q1 <= maxEndMs) {
        const m = findBestOnsetNear(q1, Math.min(44, localBeatMs * 0.14));
        if (m) {
          slots.push({
            timeMs: q1,
            subdiv: 4,
            strength: m.strength,
            bassStrength: m.bassStrength,
            sustainMs: m.sustainMs,
            sectionEnergy: Math.max(b.sectionEnergy, m.sectionEnergy),
            active: true,
            hasRealOnset: true,
          });
        }
      }
    }

    if (includeHalf) {
      const half = b.timeMs + localBeatMs * 0.5;
      if (half >= minStartMs && half <= maxEndMs) {
        const m = findBestOnsetNear(half, Math.min(54, localBeatMs * 0.18));
        if (m) {
          slots.push({
            timeMs: half,
            subdiv: 2,
            strength: m.strength,
            bassStrength: m.bassStrength,
            sustainMs: m.sustainMs,
            sectionEnergy: Math.max(b.sectionEnergy, m.sectionEnergy),
            active: true,
            hasRealOnset: true,
          });
        }
      }
    }

    if (includeQuarter) {
      const q3 = b.timeMs + localBeatMs * 0.75;
      if (q3 >= minStartMs && q3 <= maxEndMs) {
        const m = findBestOnsetNear(q3, Math.min(44, localBeatMs * 0.14));
        if (m) {
          slots.push({
            timeMs: q3,
            subdiv: 4,
            strength: m.strength,
            bassStrength: m.bassStrength,
            sustainMs: m.sustainMs,
            sectionEnergy: Math.max(b.sectionEnergy, m.sectionEnergy),
            active: true,
            hasRealOnset: true,
          });
        }
      }
    }
  }

  slots.sort((a, b) => a.timeMs - b.timeMs);

  const minEffectiveGap =
    diff === 'easy'
      ? Math.max(cfg.minSpacingMs, beatMs * 1.42)
      : diff === 'normal'
      ? Math.max(cfg.minSpacingMs, beatMs * 0.88)
      : diff === 'hard'
      ? Math.max(cfg.minSpacingMs, beatMs * 0.44)
      : Math.max(cfg.minSpacingMs, beatMs * 0.21);

  const maxActiveGapMs =
    diff === 'easy'
      ? Math.min(2050, Math.max(beatMs * 2.15, 1150))
      : diff === 'normal'
      ? Math.min(1500, Math.max(beatMs * 1.85, 850))
      : diff === 'hard'
      ? Math.min(1050, Math.max(beatMs * 1.45, 650))
      : Math.min(820, Math.max(beatMs * 1.1, 480));

  const selected = [];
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
      const thresh = Math.max(0.1, cfg.onsetThreshold - energyBoost);
      if (diff === 'easy') {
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
      } else if (musicalScore >= thresh || gapMs >= maxActiveGapMs) {
        take = true;
      }
    } else if (slot.subdiv === 2) {
      const halfThresh =
        diff === 'hard'
          ? Math.max(0.24, 0.34 - slot.sectionEnergy * 0.1)
          : Math.max(0.16, 0.24 - slot.sectionEnergy * 0.08);
      if (slot.hasRealOnset && musicalScore >= halfThresh) {
        take = true;
      }
    } else {
      const quarterThresh = Math.max(0.28, 0.42 - slot.sectionEnergy * 0.12);
      if (slot.hasRealOnset && slot.sectionEnergy >= 0.35 && musicalScore >= quarterThresh) {
        take = true;
      }
    }

    if (take) {
      selected.push({
        timeMs: Math.round(slot.timeMs),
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

function selectSongSyncOnsetsServer(analysis, beatMs) {
  const minStartMs = 1200;
  const maxEndMs = Math.max(minStartMs + 500, (analysis.durationSec - 0.9) * 1000);
  const candidates = [];

  for (const b of analysis.beats || []) {
    if (!b.active || b.timeMs < minStartMs || b.timeMs > maxEndMs) continue;
    if (b.strength >= 0.24 || b.bassStrength >= 0.24 || b.sectionEnergy >= 0.35) {
      candidates.push({
        timeMs: Math.round(b.timeMs),
        strength: b.strength,
        bassStrength: b.bassStrength,
        sustainMs: b.sustainMs || 0,
        sectionEnergy: b.sectionEnergy || 0.5,
        onBeat: true,
        priority: 1.0 + b.strength * 0.6 + b.bassStrength * 0.35,
      });
    }
  }

  for (const o of analysis.onsets || []) {
    if (o.timeMs < minStartMs || o.timeMs > maxEndMs) continue;
    if (o.bassStrength >= 0.36 || o.strength >= 0.4) {
      candidates.push({
        timeMs: Math.round(o.timeMs),
        strength: o.strength,
        bassStrength: o.bassStrength,
        sustainMs: o.sustainMs || 0,
        sectionEnergy: o.sectionEnergy || 0.5,
        onBeat: Boolean(o.onBeat),
        priority: (o.bassStrength >= 0.36 ? 0.85 : 0.72) + o.strength * 0.5,
      });
    }
  }

  candidates.sort((a, b) => a.timeMs - b.timeMs);
  const minGapMs = Math.max(108, Math.min(165, beatMs * 0.22));
  const merged = [];
  for (const c of candidates) {
    const prev = merged[merged.length - 1];
    if (!prev || c.timeMs - prev.timeMs >= minGapMs) {
      merged.push(c);
    } else if (c.priority > prev.priority) {
      merged[merged.length - 1] = c;
    }
  }
  return merged;
}

function assessSongDifficultyServer(onsets, analysis) {
  const exactBpm = analysis.exactBpm || analysis.bpm || 120;
  if (!onsets.length) {
    return {
      tier: 'easy',
      label: 'Eher Easy',
      score: 1.5,
      notesPerSec: 0,
      peakNotesPerSec: 0,
      color: DIFFICULTIES.easy.color,
    };
  }
  let activeMs = 0;
  for (let i = 1; i < onsets.length; i++) {
    const dt = onsets[i].timeMs - onsets[i - 1].timeMs;
    if (dt > 0) activeMs += Math.min(dt, 3500);
  }
  const activeSec = Math.max(6, activeMs / 1000, Math.min(analysis.durationSec || 0, 12));
  const notesPerSec = onsets.length / activeSec;

  let maxWin = 0;
  let left = 0;
  for (let right = 0; right < onsets.length; right++) {
    while (onsets[right].timeMs - onsets[left].timeMs > 4000) left++;
    if (right - left + 1 > maxWin) maxWin = right - left + 1;
  }
  const peakNotesPerSec = maxWin / 4;
  const offBeatRatio = onsets.filter((o) => !o.onBeat).length / Math.max(1, onsets.length);
  const rawScore =
    notesPerSec * 1.38 +
    peakNotesPerSec * 0.62 +
    Math.max(0, (exactBpm - 92) / 42) * 0.78 +
    offBeatRatio * 1.15;
  const score = Number(clamp(rawScore, 1.0, 10.0).toFixed(1));

  let tier = 'easy';
  let label = 'Eher Easy';
  if (score >= 7.6) {
    tier = 'insane';
    label = 'Sehr Schwer';
  } else if (score >= 5.6) {
    tier = 'hard';
    label = 'Eher Schwer';
  } else if (score >= 3.6) {
    tier = 'normal';
    label = 'Eher Mittel';
  }
  return {
    tier,
    label,
    score,
    notesPerSec: Number(notesPerSec.toFixed(2)),
    peakNotesPerSec: Number(peakNotesPerSec.toFixed(2)),
    color: DIFFICULTIES[tier].color,
  };
}

export function generateBeatmapsFromAnalysis(analysis, seedKey) {
  const beatmaps = {};
  const exactBpm = analysis.exactBpm || analysis.bpm || 120;
  const beatMs = 60000 / Math.max(60, exactBpm);

  for (const diff of DIFFICULTY_ORDER) {
    const isSongSync = diff === 'song';
    const baseCfg = DIFFICULTIES[diff];
    const rng = createSeededRng(`${seedKey}:${diff}`);
    const selected = isSongSync
      ? selectSongSyncOnsetsServer(analysis, beatMs)
      : selectBeatLockedOnsetsServer(analysis, diff, beatMs);
    const songRating = isSongSync ? assessSongDifficultyServer(selected, analysis) : undefined;
    const effectiveTier = songRating ? songRating.tier : diff;
    const tierCfg = DIFFICULTIES[effectiveTier];
    const cfg = isSongSync
      ? {
          ...baseCfg,
          maxNumber: tierCfg.maxNumber,
          approachTimeMs:
            effectiveTier === 'easy'
              ? 1320
              : effectiveTier === 'normal'
              ? 1080
              : effectiveTier === 'hard'
              ? 880
              : 700,
          radiusScale: tierCfg.radiusScale,
        }
      : baseCfg;

    const minAfterObjectMs = isSongSync
      ? Math.max(105, Math.min(155, beatMs * 0.22))
      : diff === 'easy'
      ? Math.min(cfg.minSpacingMs * 0.72, beatMs * 0.85)
      : diff === 'normal'
      ? Math.min(cfg.minSpacingMs * 0.72, beatMs * 0.65)
      : diff === 'hard'
      ? Math.min(cfg.minSpacingMs * 0.72, beatMs * 0.42)
      : Math.min(cfg.minSpacingMs * 0.72, beatMs * 0.21);

    const objects = [];
    let nextId = 1;
    let pos = { x: 0.5, y: 0.5 };
    let flowAngle = rng() * Math.PI * 2;
    let comboColorIdx = 0;
    let numCounter = 1;
    let lastEndMs = -1000;
    let bassSide = 1;

    for (let i = 0; i < selected.length; i++) {
      const onset = selected[i];
      const next = selected[i + 1];
      if (onset.timeMs < lastEndMs + minAfterObjectMs) continue;

      const dtMs = onset.timeMs - Math.max(0, lastEndMs);
      const maxStep =
        effectiveTier === 'easy'
          ? 0.13
          : effectiveTier === 'normal'
          ? 0.165
          : effectiveTier === 'hard'
          ? 0.205
          : 0.235;
      const step = 0.08 + clamp(dtMs / 780, 0.28, 1.0) * maxStep;
      flowAngle += (rng() - 0.5) * (dtMs < 260 ? 0.7 : 1.8);
      let nx = pos.x + Math.cos(flowAngle) * step;
      let ny = pos.y + Math.sin(flowAngle) * step;
      if (isSongSync && onset.bassStrength >= 0.62 && dtMs >= beatMs * 0.45) {
        bassSide = -bassSide;
        const targetX = bassSide > 0 ? 0.66 + rng() * 0.14 : 0.2 + rng() * 0.14;
        nx = pos.x + clamp(targetX - pos.x, -step * 1.15, step * 1.15);
      }
      if (nx < 0.16 || nx > 0.84) {
        flowAngle = Math.PI - flowAngle;
        nx = clamp(nx, 0.16, 0.84);
      }
      if (ny < 0.19 || ny > 0.81) {
        flowAngle = -flowAngle;
        ny = clamp(ny, 0.19, 0.81);
      }
      pos = { x: Number(nx.toFixed(3)), y: Number(ny.toFixed(3)) };

      const number = numCounter;
      numCounter = (numCounter % cfg.maxNumber) + 1;
      const comboColor = COMBO_COLORS[comboColorIdx % COMBO_COLORS.length];
      if (number === 1) comboColorIdx++;

      const gapToNext = next ? next.timeMs - onset.timeMs : beatMs * 2;
      const minSliderGap =
        diff === 'easy' ? Math.max(beatMs * 1.75, 820) : Math.max(beatMs * 1.25, 520);
      const canSlider =
        onset.sustainMs >= 260 &&
        gapToNext >= minSliderGap &&
        rng() < cfg.sliderChance;

      if (canSlider) {
        const maxDur = Math.min(
          onset.sustainMs * 0.9,
          gapToNext - Math.max(minAfterObjectMs + 40, beatMs * 0.5),
          Math.min(1050, beatMs * 1.5)
        );
        const halfBeat = beatMs * 0.5;
        const snappedBeats = Math.max(1, Math.floor(maxDur / halfBeat));
        const dur = Math.round(snappedBeats * halfBeat);

        if (dur >= 280 && dur <= maxDur + 25) {
          const endAngle = flowAngle + (rng() - 0.5) * 0.7;
          const dist = clamp((dur / 950) * 0.22, 0.11, 0.22);
          const ex = Number(clamp(pos.x + Math.cos(endAngle) * dist, 0.16, 0.84).toFixed(3));
          const ey = Number(clamp(pos.y + Math.sin(endAngle) * dist, 0.19, 0.81).toFixed(3));
          const cx = Number(clamp((pos.x + ex) * 0.5 + (rng() - 0.5) * 0.1, 0.14, 0.86).toFixed(3));
          const cy = Number(clamp((pos.y + ey) * 0.5 + (rng() - 0.5) * 0.1, 0.17, 0.83).toFixed(3));
          const endTimeMs = Math.round(onset.timeMs + dur);
          objects.push({
            id: nextId++,
            type: 'slider',
            timeMs: Math.round(onset.timeMs),
            endTimeMs,
            x: pos.x,
            y: pos.y,
            controlPoint: { x: cx, y: cy },
            endPoint: { x: ex, y: ey },
            number,
            comboColor,
          });
          pos = { x: ex, y: ey };
          lastEndMs = endTimeMs;
          continue;
        }
      }

      objects.push({
        id: nextId++,
        type: 'circle',
        timeMs: Math.round(onset.timeMs),
        x: pos.x,
        y: pos.y,
        number,
        comboColor,
      });
      lastEndMs = onset.timeMs;
    }

    objects.sort((a, b) => a.timeMs - b.timeMs);

    beatmaps[diff] = {
      difficulty: diff,
      maxNumber: cfg.maxNumber,
      approachTimeMs: cfg.approachTimeMs,
      radiusScale: cfg.radiusScale,
      bpm: Math.round(exactBpm),
      exactBpm,
      beatOffsetMs: Math.round(analysis.beatOffsetMs || 0),
      ...(songRating ? { songRating } : {}),
      objects,
    };
  }

  return beatmaps;
}

async function decodeToMono16k(ffmpegBin, mediaPath) {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      ffmpegBin,
      ['-v', 'error', '-i', mediaPath, '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1'],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const chunks = [];
    let errText = '';
    proc.stdout.on('data', (chunk) => chunks.push(chunk));
    proc.stderr.on('data', (chunk) => {
      errText += chunk.toString('utf8');
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code !== 0) {
        return reject(new Error(errText.trim() || `ffmpeg exited with code ${code}`));
      }
      const raw = Buffer.concat(chunks);
      const count = Math.floor(raw.length / 2);
      const mono = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        mono[i] = raw.readInt16LE(i * 2) / 32768;
      }
      resolve(mono);
    });
  });
}

function findBinary(candidates) {
  for (const c of candidates) {
    if (c.includes('/')) {
      if (fs.existsSync(c)) return c;
    } else {
      return c;
    }
  }
  return candidates[candidates.length - 1];
}

export class TvMediaManager {
  constructor(dataDir) {
    this.cacheDir = path.join(dataDir, 'tv-cache');
    fs.mkdirSync(this.cacheDir, { recursive: true });
    this.ytDlpBin = findBinary(['/usr/local/bin/yt-dlp', '/usr/bin/yt-dlp', 'yt-dlp']);
    this.ffmpegBin = findBinary(['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', 'ffmpeg']);
    this.pendingImports = new Map();
    this._upgradeQueueStarted = false;
  }

  getTrackDir(ytId) {
    return path.join(this.cacheDir, ytId);
  }

  readCachedSong(ytId) {
    if (!YT_ID_RE.test(ytId)) return null;
    const songFile = path.join(this.getTrackDir(ytId), 'song.json');
    if (!fs.existsSync(songFile)) return null;
    try {
      return JSON.parse(fs.readFileSync(songFile, 'utf8'));
    } catch {
      return null;
    }
  }

  listCachedSongs() {
    if (!fs.existsSync(this.cacheDir)) return [];
    const dirs = fs.readdirSync(this.cacheDir, { withFileTypes: true });
    const songs = [];
    const outdatedIds = [];
    for (const d of dirs) {
      if (!d.isDirectory() || !YT_ID_RE.test(d.name)) continue;
      const song = this.readCachedSong(d.name);
      if (song) {
        songs.push(song);
        if ((song.beatmapVersion || 0) < BEATMAP_VERSION) {
          outdatedIds.push(d.name);
        }
      }
    }
    if (outdatedIds.length > 0 && !this._upgradeQueueStarted) {
      this._upgradeQueueStarted = true;
      void this._upgradeOutdatedTracks(outdatedIds);
    }
    songs.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    return songs;
  }

  async _upgradeOutdatedTracks(ytIds) {
    for (const ytId of ytIds) {
      try {
        await this.reanalyzeCachedTrack(ytId);
      } catch {
        // Keep existing song.json if ffmpeg unavailable
      }
    }
    this._upgradeQueueStarted = false;
  }

  async reanalyzeCachedTrack(ytId) {
    if (!YT_ID_RE.test(ytId)) return null;
    const dir = this.getTrackDir(ytId);
    const existing = this.readCachedSong(ytId);
    const audioPath = path.join(dir, 'audio.m4a');
    if (!existing || !fs.existsSync(audioPath)) return existing;

    const mono = await decodeToMono16k(this.ffmpegBin, audioPath);
    const analysis = analyzePcmMono(mono, 16000);
    const beatmaps = generateBeatmapsFromAnalysis(analysis, ytId);
    const updated = {
      ...existing,
      bpm: analysis.bpm,
      durationSec: Math.round(analysis.durationSec || existing.durationSec),
      beatmapVersion: BEATMAP_VERSION,
      beatmaps,
    };
    fs.writeFileSync(path.join(dir, 'song.json'), JSON.stringify(updated));
    return updated;
  }

  getMediaFile(ytId, preferVideo = false) {
    if (!YT_ID_RE.test(ytId)) return null;
    const dir = this.getTrackDir(ytId);
    const videoPath = path.join(dir, 'video.mp4');
    const audioPath = path.join(dir, 'audio.m4a');
    if (preferVideo && fs.existsSync(videoPath)) {
      return { filePath: videoPath, contentType: 'video/mp4' };
    }
    if (fs.existsSync(audioPath)) {
      return { filePath: audioPath, contentType: 'audio/mp4' };
    }
    if (fs.existsSync(videoPath)) {
      return { filePath: videoPath, contentType: 'video/mp4' };
    }
    return null;
  }

  getThumbFile(ytId) {
    if (!YT_ID_RE.test(ytId)) return null;
    const thumbPath = path.join(this.getTrackDir(ytId), 'thumb.jpg');
    return fs.existsSync(thumbPath) ? thumbPath : null;
  }

  async importYouTubeTrack(rawUrlOrId, options = {}) {
    const ytId = extractYoutubeId(rawUrlOrId);
    if (!ytId) {
      throw new Error('Invalid YouTube URL or 11-character video ID');
    }
    const includeVideo = Boolean(options.includeVideo);
    const forceReanalyze = Boolean(options.forceReanalyze);
    const existing = this.readCachedSong(ytId);
    const hasAudio = fs.existsSync(path.join(this.getTrackDir(ytId), 'audio.m4a'));
    const hasVideo = fs.existsSync(path.join(this.getTrackDir(ytId), 'video.mp4'));

    if (existing && hasAudio && (!includeVideo || hasVideo)) {
      if (!forceReanalyze && (existing.beatmapVersion || 0) >= BEATMAP_VERSION) {
        return existing;
      }
      const lockKey = `${ytId}:reanalyze`;
      if (this.pendingImports.has(lockKey)) {
        return this.pendingImports.get(lockKey);
      }
      const task = this.reanalyzeCachedTrack(ytId).finally(() => {
        this.pendingImports.delete(lockKey);
      });
      this.pendingImports.set(lockKey, task);
      return task;
    }

    const lockKey = `${ytId}:${includeVideo ? 'v' : 'a'}`;
    if (this.pendingImports.has(lockKey)) {
      return this.pendingImports.get(lockKey);
    }

    const task = this._runImport(ytId, includeVideo).finally(() => {
      this.pendingImports.delete(lockKey);
    });
    this.pendingImports.set(lockKey, task);
    return task;
  }

  async _runImport(ytId, includeVideo) {
    const dir = this.getTrackDir(ytId);
    fs.mkdirSync(dir, { recursive: true });
    const ytUrl = `https://www.youtube.com/watch?v=${ytId}`;

    // 1. Fetch metadata
    const { stdout: metaRaw } = await execFileAsync(
      this.ytDlpBin,
      ['--dump-single-json', '--no-playlist', '--no-warnings', ytUrl],
      { maxBuffer: 10 * 1024 * 1024, timeout: 45000 }
    );
    const meta = JSON.parse(metaRaw);
    const title = sanitizeString(meta.title, 120, 'YouTube Track');
    const artist = sanitizeString(meta.artist || meta.uploader || meta.channel, 80, 'YouTube');
    const durationSec = Number(meta.duration) || 0;
    if (durationSec > 900) {
      throw new Error('Track too long for TV streaming (max 15 minutes)');
    }

    // 2. Download lightweight M4A audio (low RAM for 1GB TVs!)
    const audioPath = path.join(dir, 'audio.m4a');
    if (!fs.existsSync(audioPath)) {
      const tmpBase = path.join(dir, 'raw-audio.%(ext)s');
      await execFileAsync(
        this.ytDlpBin,
        [
          '-f',
          'bestaudio[ext=m4a]/bestaudio',
          '--no-playlist',
          '--no-warnings',
          '-x',
          '--audio-format',
          'm4a',
          '--audio-quality',
          '128K',
          '-o',
          tmpBase,
          ytUrl,
        ],
        { timeout: 120000 }
      );
      const created = fs
        .readdirSync(dir)
        .find((f) => f.startsWith('raw-audio.') && !f.endsWith('.part'));
      if (!created) throw new Error('Audio download produced no output file');
      fs.renameSync(path.join(dir, created), audioPath);
    }

    // Optional compact 360p MP4 for non-Piano TV modes
    const videoPath = path.join(dir, 'video.mp4');
    if (includeVideo && !fs.existsSync(videoPath)) {
      const tmpVideo = path.join(dir, 'raw-video.mp4');
      await execFileAsync(
        this.ytDlpBin,
        [
          '-f',
          'bestvideo[height<=360][vcodec^=avc1]+bestaudio[ext=m4a]/best[height<=360][ext=mp4]/best[ext=mp4]',
          '--merge-output-format',
          'mp4',
          '--no-playlist',
          '--no-warnings',
          '-o',
          tmpVideo,
          ytUrl,
        ],
        { timeout: 180000 }
      ).catch(() => {});
      if (fs.existsSync(tmpVideo)) {
        fs.renameSync(tmpVideo, videoPath);
      }
    }

    // 3. Cache thumbnail locally for zero-CORS color extraction
    const thumbPath = path.join(dir, 'thumb.jpg');
    if (!fs.existsSync(thumbPath)) {
      try {
        const thumbRes = await fetch(`https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`);
        if (thumbRes.ok) {
          const buf = Buffer.from(await thumbRes.arrayBuffer());
          fs.writeFileSync(thumbPath, buf);
        }
      } catch {
        // optional
      }
    }

    // 4. Server-side PCM decode + STFT beatmap generation (0 MB RAM on TV!)
    const mono = await decodeToMono16k(this.ffmpegBin, audioPath);
    const analysis = analyzePcmMono(mono, 16000);
    const beatmaps = generateBeatmapsFromAnalysis(analysis, ytId);

    const stat = fs.statSync(audioPath);
    const hasVideoFile = fs.existsSync(videoPath);

    const songEntry = {
      id: `tv-${ytId}`,
      youtubeId: ytId,
      youtubeUrl: ytUrl,
      title,
      artist,
      durationSec: Math.round(analysis.durationSec || durationSec),
      bpm: analysis.bpm,
      thumbnailUrl: fs.existsSync(thumbPath)
        ? `/api/tv/thumb/${ytId}`
        : `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
      videoUrl: hasVideoFile ? `/api/tv/media/${ytId}?video=1` : `/api/tv/media/${ytId}`,
      audioUrl: `/api/tv/media/${ytId}`,
      sizeBytes: stat.size,
      addedAt: Date.now(),
      favorite: false,
      beatmapVersion: BEATMAP_VERSION,
      beatmaps,
      highScores: {},
    };

    fs.writeFileSync(path.join(dir, 'song.json'), JSON.stringify(songEntry));
    return songEntry;
  }
}

export function streamMediaFile(req, res, filePath, contentType) {
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const range = req.headers.range;

  const baseHeaders = {
    'Accept-Ranges': 'bytes',
    'Content-Type': contentType,
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'public, max-age=86400',
  };

  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    if (!match) {
      res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    const start = match[1] ? parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(total - 1, parseInt(match[2], 10)) : total - 1;
    if (start >= total || start > end) {
      res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': String(chunkSize),
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    ...baseHeaders,
    'Content-Length': String(total),
  });
  fs.createReadStream(filePath).pipe(res);
}
