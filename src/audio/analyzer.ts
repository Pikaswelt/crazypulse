export interface DetectedOnset {
  timeMs: number;
  strength: number; // 0..1
  bassStrength: number; // 0..1
  sustainMs: number;
  sectionEnergy: number; // 0..1
  onBeat: boolean;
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
 * In-place iterative Radix-2 Cooley-Tukey FFT (size must be power of 2).
 */
function fftRadix2(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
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

/**
 * Decodes an MP4/M4A/MP3/WebM ArrayBuffer via Web Audio API and performs
 * 1024-pt Hann-windowed STFT multi-band log-spectral flux + autocorrelation
 * beat-grid tracking for accurate rhythm alignment.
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

  // 1024-sample STFT window, ~10ms hop (100 fps onset envelope)
  const fftSize = 1024;
  const halfBins = fftSize >> 1;
  const hopSize = Math.max(256, Math.round(sampleRate * 0.01));
  const hopSec = hopSize / sampleRate;
  const frameCount = Math.max(1, Math.floor((totalSamples - fftSize) / hopSize));

  // Precompute Hann window
  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const binHz = sampleRate / fftSize;
  const bassMaxBin = Math.min(halfBins - 1, Math.max(2, Math.round(180 / binHz)));
  const midMaxBin = Math.min(halfBins - 1, Math.max(bassMaxBin + 1, Math.round(2800 / binHz)));
  const highMaxBin = Math.min(halfBins - 1, Math.max(midMaxBin + 1, Math.round(9500 / binHz)));

  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  const prevLogMag = new Float32Array(halfBins);

  const rms = new Float32Array(frameCount);
  const flux = new Float32Array(frameCount);
  const bassFlux = new Float32Array(frameCount);

  let maxFlux = 0.0001;
  let maxBassFlux = 0.0001;
  let maxRms = 0.0001;

  for (let f = 0; f < frameCount; f++) {
    const offset = f * hopSize;
    let sumSq = 0;
    for (let i = 0; i < fftSize; i++) {
      const s = mono[offset + i];
      sumSq += s * s;
      re[i] = s * hann[i];
      im[i] = 0;
    }
    const frameRms = Math.sqrt(sumSq / fftSize);
    rms[f] = frameRms;
    if (frameRms > maxRms) maxRms = frameRms;

    fftRadix2(re, im);

    let bFlux = 0;
    let mFlux = 0;
    let hFlux = 0;
    for (let b = 1; b <= highMaxBin; b++) {
      const mag = Math.hypot(re[b], im[b]);
      // Log compression emphasizes perceptual musical attacks across loud & quiet parts
      const logMag = Math.log1p(mag * 12);
      const diff = logMag - prevLogMag[b];
      prevLogMag[b] = logMag;
      if (diff > 0) {
        if (b <= bassMaxBin) bFlux += diff;
        else if (b <= midMaxBin) mFlux += diff;
        else hFlux += diff;
      }
    }

    // Weight kick/bass & snare/vocal transients most heavily so hits feel truly musical
    const bNorm = bFlux / Math.max(1, bassMaxBin);
    const mNorm = mFlux / Math.max(1, midMaxBin - bassMaxBin);
    const hNorm = hFlux / Math.max(1, highMaxBin - midMaxBin);
    const combined = bNorm * 1.65 + mNorm * 1.15 + hNorm * 0.55;

    flux[f] = combined;
    bassFlux[f] = bNorm;
    if (combined > maxFlux) maxFlux = combined;
    if (bNorm > maxBassFlux) maxBassFlux = bNorm;
  }

  for (let f = 0; f < frameCount; f++) {
    flux[f] /= maxFlux;
    bassFlux[f] /= maxBassFlux;
  }

  // Smooth 2s moving section energy envelope
  const sectionEnergy = new Float32Array(frameCount);
  const secWin = Math.round(1.0 / hopSec);
  let runningRms = 0;
  for (let f = 0; f < Math.min(secWin, frameCount); f++) runningRms += rms[f];
  for (let f = 0; f < frameCount; f++) {
    if (f + secWin < frameCount) runningRms += rms[f + secWin];
    if (f - secWin - 1 >= 0) runningRms -= rms[f - secWin - 1];
    const count = Math.min(frameCount - 1, f + secWin) - Math.max(0, f - secWin) + 1;
    sectionEnergy[f] = Math.min(1, runningRms / Math.max(1, count) / (maxRms * 0.6));
  }

  // Autocorrelation tempo + beat-phase estimation directly on the onset flux envelope
  const { bpm, beatOffsetMs } = estimateTempoFromEnvelope(flux, hopSec);
  const beatMs = 60000 / bpm;

  // Adaptive peak-picking on spectral flux
  const localWin = Math.round(0.24 / hopSec);
  const minPeakGapFrames = Math.max(4, Math.round(0.08 / hopSec));
  const rawOnsets: DetectedOnset[] = [];
  let lastPeakFrame = -minPeakGapFrames;

  for (let f = 2; f < frameCount - 2; f++) {
    const val = flux[f];
    if (val < 0.055) continue;
    if (f - lastPeakFrame < minPeakGapFrames) continue;

    // Ignore near-silent intro/outro noise
    if (rms[f] < maxRms * 0.045) continue;

    if (val < flux[f - 1] || val < flux[f - 2] || val <= flux[f + 1] || val <= flux[f + 2]) {
      continue;
    }

    let localSum = 0;
    const wStart = Math.max(0, f - localWin);
    const wEnd = Math.min(frameCount - 1, f + localWin);
    for (let k = wStart; k <= wEnd; k++) localSum += flux[k];
    const localMean = localSum / (wEnd - wStart + 1);
    const threshold = localMean * 1.42 + 0.032;

    if (val >= threshold) {
      // Frame center time matches exact acoustic transient center
      const timeMs = (f * hopSize + fftSize * 0.25) / sampleRate * 1000;
      if (timeMs < 1400 || timeMs > (durationSec - 1.2) * 1000) continue;

      const peakLevel = Math.max(rms[f], rms[Math.min(frameCount - 1, f + 1)]);
      const sustainCutoff = peakLevel * 0.64;
      let sustainFrames = 0;
      const maxSustainFrames = Math.round(0.95 / hopSec);
      for (let k = f + 2; k < Math.min(frameCount, f + maxSustainFrames); k++) {
        if (rms[k] >= sustainCutoff && flux[k] < val * 0.72) {
          sustainFrames++;
        } else {
          break;
        }
      }

      // Check how closely this onset aligns with the detected beat grid
      const beatDist = Math.abs((((timeMs - beatOffsetMs) % beatMs) + beatMs) % beatMs);
      const foldedBeatDist = Math.min(beatDist, beatMs - beatDist);
      const onBeat = foldedBeatDist <= beatMs * 0.14;

      const strength = Math.min(
        1,
        ((val - localMean) / Math.max(0.08, 1 - localMean)) * 1.35 + (onBeat ? 0.12 : 0)
      );

      rawOnsets.push({
        timeMs,
        strength,
        bassStrength: Math.min(1, bassFlux[f] * 1.3),
        sustainMs: sustainFrames * hopSec * 1000,
        sectionEnergy: sectionEnergy[f],
        onBeat,
      });
      lastPeakFrame = f;
    }
  }

  const drops = detectDrops(sectionEnergy, hopSec, durationSec);

  return {
    durationSec,
    bpm,
    beatOffsetMs,
    onsets: rawOnsets,
    drops,
  };
}

/**
 * Autocorrelation tempo estimator on the spectral-flux envelope (75..175 BPM)
 * plus high-resolution beat-grid phase alignment.
 */
function estimateTempoFromEnvelope(
  flux: Float32Array,
  hopSec: number
): { bpm: number; beatOffsetMs: number } {
  const n = flux.length;
  if (n < 300) return { bpm: 120, beatOffsetMs: 0 };

  // Remove DC mean from flux
  let mean = 0;
  for (let i = 0; i < n; i++) mean += flux[i];
  mean /= n;

  const centered = new Float32Array(n);
  for (let i = 0; i < n; i++) centered[i] = Math.max(0, flux[i] - mean * 0.85);

  const minBpm = 76;
  const maxBpm = 176;
  let bestBpm = 120;
  let bestScore = -1;

  // Analyze up to middle 90 seconds (richest rhythmic section) for speed & accuracy
  const startIdx = Math.min(Math.floor(n * 0.1), Math.round(10 / hopSec));
  const endIdx = Math.min(n, startIdx + Math.round(90 / hopSec));

  for (let bpm = minBpm; bpm <= maxBpm; bpm++) {
    const lag1 = Math.round(60 / bpm / hopSec);
    const lag2 = lag1 * 2;
    if (lag2 >= endIdx - startIdx) continue;

    let corr1 = 0;
    let corr2 = 0;
    let count = 0;
    for (let i = startIdx; i < endIdx - lag2; i += 2) {
      const a = centered[i];
      if (a <= 0.001) continue;
      corr1 += a * centered[i + lag1];
      corr2 += a * centered[i + lag2];
      count++;
    }

    if (count === 0) continue;
    // Perceptual Gaussian tempo prior centered around 122 BPM to prevent half/double-time errors
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 122) / 0.45, 2));
    const score = (corr1 + corr2 * 0.65) * prior;
    if (score > bestScore) {
      bestScore = score;
      bestBpm = bpm;
    }
  }

  // Phase-lock the beat grid onto the strongest flux frames
  const beatFrames = 60 / bestBpm / hopSec;
  let bestPhaseFrames = 0;
  let bestPhaseScore = -1;
  const phaseSteps = 40;

  for (let p = 0; p < phaseSteps; p++) {
    const phase = (p / phaseSteps) * beatFrames;
    let score = 0;
    for (let f = phase; f < n - 1; f += beatFrames) {
      const idx = Math.round(f);
      // Local 3-frame max around grid point
      const peak = Math.max(
        flux[Math.max(0, idx - 1)],
        flux[idx],
        flux[Math.min(n - 1, idx + 1)]
      );
      score += peak;
    }
    if (score > bestPhaseScore) {
      bestPhaseScore = score;
      bestPhaseFrames = phase;
    }
  }

  return {
    bpm: bestBpm,
    beatOffsetMs: bestPhaseFrames * hopSec * 1000,
  };
}

function detectDrops(
  sectionEnergy: Float32Array,
  hopSec: number,
  durationSec: number
): DropWindow[] {
  const drops: DropWindow[] = [];
  if (durationSec < 28) return drops;

  const frameCount = sectionEnergy.length;
  let lastDropEndMs = 18000;
  const stepFrames = Math.max(10, Math.round(0.5 / hopSec));
  const lookbackFrames = Math.round(2.5 / hopSec);
  const lookaheadFrames = Math.round(1.5 / hopSec);

  for (
    let f = Math.round(18 / hopSec);
    f < frameCount - Math.round(6 / hopSec);
    f += stepFrames
  ) {
    const timeMs = f * hopSec * 1000;
    if (timeMs < lastDropEndMs + 38000) continue;

    const prevEnergy = sectionEnergy[Math.max(0, f - lookbackFrames)];
    const curEnergy = sectionEnergy[f];
    const nextEnergy = sectionEnergy[Math.min(frameCount - 1, f + lookaheadFrames)];

    if (curEnergy > 0.72 && nextEnergy > 0.68 && curEnergy - prevEnergy > 0.14) {
      const durationMs = 2000;
      drops.push({
        startMs: timeMs,
        endMs: timeMs + durationMs,
        intensity: curEnergy,
      });
      lastDropEndMs = timeMs + durationMs;
      if (drops.length >= 2) break;
    }
  }

  return drops;
}
