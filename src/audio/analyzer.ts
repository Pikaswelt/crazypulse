export interface DetectedOnset {
  timeMs: number;
  strength: number; // 0..1 (locally normalized)
  bassStrength: number; // 0..1
  midStrength?: number; // 0..1 (vocals / piano / snare / synth)
  sustainMs: number;
  sectionEnergy: number; // 0..1
  onBeat: boolean;
}

export interface TrackedBeat {
  timeMs: number;
  strength: number; // 0..1 locally normalized onset strength at beat
  bassStrength: number; // 0..1
  midStrength?: number; // 0..1
  sustainMs: number;
  sectionEnergy: number; // 0..1 global section loudness
  active: boolean; // true when audible music is playing (not silent intro/outro/break)
}

export interface DropWindow {
  startMs: number;
  endMs: number;
  intensity: number;
}

export interface AudioAnalysis {
  durationSec: number;
  bpm: number;
  exactBpm: number;
  beatOffsetMs: number;
  beats: TrackedBeat[];
  onsets: DetectedOnset[];
  songSyncOnsets?: DetectedOnset[];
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
 * 1024-pt Hann-windowed STFT multi-band log-spectral flux + sub-BPM comb-filter
 * tempo detection + Ellis DP beat tracking for exact rhythm alignment.
 */
export async function analyzeAudioBuffer(arrayBuffer: ArrayBuffer): Promise<AudioAnalysis> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  const ctx = new AudioCtx();
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    return extractAudioFeatures(audioBuffer);
  } finally {
    await ctx.close().catch(() => {});
  }
}

export function extractAudioFeatures(buffer: AudioBuffer): AudioAnalysis {
  const sampleRate = buffer.sampleRate;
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

  return extractAudioFeaturesFromMono(mono, sampleRate);
}

function computePercentile(arr: Float32Array, p: number, stride = 4): number {
  const sample: number[] = [];
  for (let i = 0; i < arr.length; i += stride) {
    const v = arr[i];
    if (v > 0) sample.push(v);
  }
  if (sample.length === 0) return 0.0001;
  sample.sort((a, b) => a - b);
  const idx = Math.min(sample.length - 1, Math.max(0, Math.floor(sample.length * p)));
  return Math.max(0.0001, sample[idx]);
}

/**
 * O(N) centered sliding-window maximum using a monotonic deque.
 * Used for local adaptive peak normalization so quiet verses are never crushed by a loud drop.
 */
function slidingWindowMax(arr: Float32Array, halfWin: number): Float32Array {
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
      while (tail > head && arr[deque[tail - 1]] <= v) {
        tail--;
      }
      deque[tail++] = right;
      right++;
    }
    const leftBound = i - halfWin;
    while (tail > head && deque[head] < leftBound) {
      head++;
    }
    out[i] = arr[deque[head]];
  }
  return out;
}

function sampleLinear(arr: Float32Array, idx: number): number {
  const i0 = Math.floor(idx);
  if (i0 < 0 || i0 >= arr.length) return 0;
  const i1 = i0 + 1;
  if (i1 >= arr.length) return arr[i0];
  const frac = idx - i0;
  return arr[i0] * (1 - frac) + arr[i1] * frac;
}

function parabolicPeakOffset(y0: number, y1: number, y2: number): number {
  const denom = y0 - 2 * y1 + y2;
  if (Math.abs(denom) < 1e-9) return 0;
  const delta = (0.5 * (y0 - y2)) / denom;
  return Math.max(-0.5, Math.min(0.5, delta));
}

export function extractAudioFeaturesFromMono(
  mono: Float32Array,
  sampleRate: number
): AudioAnalysis {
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

  // Empirical Hann-window STFT spectral-flux attack alignment (~56% of fftSize across 16k/44.1k/48kHz)
  const frameTimeOffsetMs = ((fftSize * 0.56) / sampleRate) * 1000;
  const frameToTimeMs = (frame: number): number => frame * hopSec * 1000 + frameTimeOffsetMs;

  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const binHz = sampleRate / fftSize;
  const bassMaxBin = Math.min(halfBins - 1, Math.max(2, Math.round(190 / binHz)));
  const midMaxBin = Math.min(halfBins - 1, Math.max(bassMaxBin + 1, Math.round(2600 / binHz)));
  const highMaxBin = Math.min(halfBins - 1, Math.max(midMaxBin + 1, Math.round(8000 / binHz)));

  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  const prevLogMag = new Float32Array(halfBins);

  const rms = new Float32Array(frameCount);
  const rawFlux = new Float32Array(frameCount);
  const rawBassFlux = new Float32Array(frameCount);
  const rawMidFlux = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const offset = f * hopSize;
    let sumSq = 0;
    for (let i = 0; i < fftSize; i++) {
      const s = mono[offset + i] || 0;
      sumSq += s * s;
      re[i] = s * hann[i];
      im[i] = 0;
    }
    rms[f] = Math.sqrt(sumSq / fftSize);

    fftRadix2(re, im);

    let bFlux = 0;
    let mFlux = 0;
    let hFlux = 0;
    for (let b = 1; b <= highMaxBin; b++) {
      const mag = Math.hypot(re[b], im[b]);
      const logMag = Math.log1p(mag * 12);
      const diff = logMag - prevLogMag[b];
      prevLogMag[b] = logMag;
      if (diff > 0) {
        if (b <= bassMaxBin) bFlux += diff;
        else if (b <= midMaxBin) mFlux += diff;
        else hFlux += diff;
      }
    }

    const bNorm = bFlux / Math.max(1, bassMaxBin);
    const mNorm = mFlux / Math.max(1, midMaxBin - bassMaxBin);
    const hNorm = hFlux / Math.max(1, highMaxBin - midMaxBin);
    rawFlux[f] = bNorm * 1.65 + mNorm * 1.15 + hNorm * 0.55;
    rawBassFlux[f] = bNorm;
    rawMidFlux[f] = mNorm;
  }

  // Robust global reference scales (insensitive to single clipping spikes)
  const p98Flux = computePercentile(rawFlux, 0.98);
  const p98Bass = computePercentile(rawBassFlux, 0.98);
  const p98Mid = computePercentile(rawMidFlux, 0.98);
  const p95Rms = computePercentile(rms, 0.95);
  const silenceRms = p95Rms * 0.04;

  // Local 6-second adaptive peak normalization so quiet verses & intros stay musical
  const localPeakHalfWin = Math.max(20, Math.round(3.0 / hopSec));
  const localMaxFlux = slidingWindowMax(rawFlux, localPeakHalfWin);
  const localMaxBass = slidingWindowMax(rawBassFlux, localPeakHalfWin);
  const localMaxMid = slidingWindowMax(rawMidFlux, localPeakHalfWin);

  const flux = new Float32Array(frameCount);
  const bassFlux = new Float32Array(frameCount);
  const midFlux = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    if (rms[f] < silenceRms) {
      flux[f] = 0;
      bassFlux[f] = 0;
      midFlux[f] = 0;
      continue;
    }
    const fluxScale = Math.max(localMaxFlux[f], p98Flux * 0.18);
    const bassScale = Math.max(localMaxBass[f], p98Bass * 0.18);
    const midScale = Math.max(localMaxMid[f], p98Mid * 0.18);
    flux[f] = Math.min(1, rawFlux[f] / fluxScale);
    bassFlux[f] = Math.min(1, rawBassFlux[f] / bassScale);
    midFlux[f] = Math.min(1, rawMidFlux[f] / midScale);
  }

  // Smooth 2s moving section energy envelope (global loudness reference)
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

  // Build clean onset strength signal (local contrast above 0.4s moving mean)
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
    const localMean = runEnv / Math.max(1, cnt);
    oss[f] = Math.max(0, beatEnv[f] - localMean * 0.78);
  }

  // 1. Sub-BPM autocorrelation + comb-filter tempo estimation
  const tempo = estimateTempoPrecise(oss, beatEnv, hopSec, frameTimeOffsetMs);
  const exactBpm = tempo.exactBpm;
  const bpm = Math.round(exactBpm);
  const exactBeatMs = 60000 / exactBpm;

  // 2. Ellis (2007) Dynamic Programming beat tracker (locks to live groove + prevents drift!)
  const trackedBeatFrames = trackBeatsDP(oss, beatEnv, exactBpm, tempo.phaseFrames, hopSec);

  const measureSustainMs = (f: number, peakVal: number): number => {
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

  const beats: TrackedBeat[] = trackedBeatFrames.map((bf) => {
    const idx = Math.max(0, Math.min(frameCount - 1, Math.round(bf)));
    // Look in +-2 frames for peak attack strength at this tracked beat
    let localStr = beatEnv[idx];
    let localBass = bassFlux[idx];
    let localMid = midFlux[idx];
    let localRms = rms[idx];
    let localSec = sectionEnergy[idx];
    for (let d = -2; d <= 2; d++) {
      const j = idx + d;
      if (j < 0 || j >= frameCount) continue;
      if (beatEnv[j] > localStr) localStr = beatEnv[j];
      if (bassFlux[j] > localBass) localBass = bassFlux[j];
      if (midFlux[j] > localMid) localMid = midFlux[j];
      if (rms[j] > localRms) localRms = rms[j];
      if (sectionEnergy[j] > localSec) localSec = sectionEnergy[j];
    }
    const active = localRms >= silenceRms * 1.15 || localSec >= 0.065;
    return {
      timeMs: frameToTimeMs(bf),
      strength: Math.min(1, localStr),
      bassStrength: Math.min(1, localBass),
      midStrength: Math.min(1, localMid),
      sustainMs: active ? measureSustainMs(idx, flux[idx]) : 0,
      sectionEnergy: localSec,
      active,
    };
  });

  // Compute circular-mean global beatOffsetMs from active tracked beats (for visual beatPulse sync)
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

  // 3. Adaptive peak-picking on locally-normalized spectral flux (for sub-beats & syncopations)
  const localWin = Math.max(8, Math.round(0.24 / hopSec));
  const minPeakGapFrames = Math.max(4, Math.round(0.075 / hopSec));
  const rawOnsets: DetectedOnset[] = [];
  let lastPeakFrame = -minPeakGapFrames;

  let beatSearchIdx = 0;
  for (let f = 2; f < frameCount - 2; f++) {
    const val = flux[f];
    if (val < 0.08) continue;
    if (f - lastPeakFrame < minPeakGapFrames) continue;
    if (rms[f] < silenceRms) continue;

    if (val < flux[f - 1] || val < flux[f - 2] || val <= flux[f + 1] || val <= flux[f + 2]) {
      continue;
    }

    let localSum = 0;
    const wStart = Math.max(0, f - localWin);
    const wEnd = Math.min(frameCount - 1, f + localWin);
    for (let k = wStart; k <= wEnd; k++) localSum += flux[k];
    const localMean = localSum / (wEnd - wStart + 1);
    const threshold = localMean * 1.32 + 0.04;

    if (val >= threshold) {
      const subDelta = parabolicPeakOffset(flux[f - 1], flux[f], flux[f + 1]);
      const timeMs = frameToTimeMs(f + subDelta);
      if (timeMs < 1100 || timeMs > (durationSec - 1.0) * 1000) continue;

      // Measure distance to nearest tracked beat
      while (
        beatSearchIdx + 1 < beats.length &&
        beats[beatSearchIdx + 1].timeMs <= timeMs
      ) {
        beatSearchIdx++;
      }
      let nearestBeatDist = Infinity;
      if (beats.length > 0) {
        nearestBeatDist = Math.abs(timeMs - beats[beatSearchIdx].timeMs);
        if (beatSearchIdx + 1 < beats.length) {
          nearestBeatDist = Math.min(
            nearestBeatDist,
            Math.abs(beats[beatSearchIdx + 1].timeMs - timeMs)
          );
        }
      }
      const onBeat = nearestBeatDist <= Math.min(62, exactBeatMs * 0.14);

      const contrast = (val - localMean) / Math.max(0.12, 1 - localMean);
      const strength = Math.min(1, val * 0.52 + contrast * 0.48 + (onBeat ? 0.08 : 0));

      rawOnsets.push({
        timeMs,
        strength,
        bassStrength: Math.min(1, bassFlux[f]),
        midStrength: Math.min(1, midFlux[f]),
        sustainMs: measureSustainMs(f, val),
        sectionEnergy: sectionEnergy[f],
        onBeat,
      });
      lastPeakFrame = f;
    }
  }

  // 4. Dedicated 2nd-pass 1:1 Song-Sync scan (beat + bass + melody transients without fixed difficulty caps)
  const songSyncOnsets = extractSongSyncOnsets({
    flux,
    bassFlux,
    midFlux,
    beatEnv,
    rms,
    sectionEnergy,
    beats,
    exactBeatMs,
    hopSec,
    durationSec,
    silenceRms,
    frameTimeOffsetMs,
    frameToTimeMs,
    measureSustainMs,
  });

  const drops = detectDrops(sectionEnergy, hopSec, durationSec);

  return {
    durationSec,
    bpm,
    exactBpm,
    beatOffsetMs,
    beats,
    onsets: rawOnsets,
    songSyncOnsets,
    drops,
  };
}

/**
 * Dedicated 2nd-pass musical transient scan for the "Nach Song" (1:1 Song-Sync) mode.
 * Re-scans bass, mid-melody/vocals/snare, and tracked beat pulses directly against the song's
 * acoustic energy so chill ballads stay calm and fast bass-heavy tracks fire 1:1 with every hit.
 */
function extractSongSyncOnsets(params: {
  flux: Float32Array;
  bassFlux: Float32Array;
  midFlux: Float32Array;
  beatEnv: Float32Array;
  rms: Float32Array;
  sectionEnergy: Float32Array;
  beats: TrackedBeat[];
  exactBeatMs: number;
  hopSec: number;
  durationSec: number;
  silenceRms: number;
  frameTimeOffsetMs: number;
  frameToTimeMs: (frame: number) => number;
  measureSustainMs: (f: number, peakVal: number) => number;
}): DetectedOnset[] {
  const {
    flux,
    bassFlux,
    midFlux,
    beatEnv,
    rms,
    sectionEnergy,
    beats,
    exactBeatMs,
    hopSec,
    durationSec,
    silenceRms,
    frameTimeOffsetMs,
    frameToTimeMs,
    measureSustainMs,
  } = params;

  const frameCount = flux.length;
  const minStartMs = 1200;
  const maxEndMs = Math.max(minStartMs + 500, (durationSec - 0.9) * 1000);
  const timeToFrame = (ms: number): number =>
    Math.max(0, Math.min(frameCount - 1, Math.round((ms - frameTimeOffsetMs) / (hopSec * 1000))));

  interface SyncCandidate extends DetectedOnset {
    priority: number;
  }

  const candidates: SyncCandidate[] = [];

  // Pass A: Inspect every tracked beat for genuine kick / bass / snare / melody hits
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    if (!b.active || b.timeMs < minStartMs || b.timeMs > maxEndMs) continue;

    const centerF = timeToFrame(b.timeMs);
    let bestF = centerF;
    let bestScore = -1;
    let peakBass = 0;
    let peakMid = 0;
    let peakFlux = 0;
    for (let d = -3; d <= 3; d++) {
      const j = centerF + d;
      if (j < 1 || j >= frameCount - 1) continue;
      if (bassFlux[j] > peakBass) peakBass = bassFlux[j];
      if (midFlux[j] > peakMid) peakMid = midFlux[j];
      if (flux[j] > peakFlux) peakFlux = flux[j];
      const sc = beatEnv[j] * 0.55 + bassFlux[j] * 0.3 + midFlux[j] * 0.25;
      if (sc > bestScore) {
        bestScore = sc;
        bestF = j;
      }
    }

    const sec = Math.max(b.sectionEnergy, sectionEnergy[bestF]);
    const hasRealHit =
      peakBass >= 0.24 ||
      peakMid >= 0.27 ||
      peakFlux >= 0.26 ||
      (sec >= 0.38 && peakFlux >= 0.17);

    if (!hasRealHit) continue;

    // Refine exact transient timestamp; lock tightly to tracked beat if within +-22ms
    const sub =
      bestF > 0 &&
      bestF < frameCount - 1 &&
      beatEnv[bestF] >= beatEnv[bestF - 1] &&
      beatEnv[bestF] >= beatEnv[bestF + 1]
        ? parabolicPeakOffset(beatEnv[bestF - 1], beatEnv[bestF], beatEnv[bestF + 1])
        : 0;
    const peakTimeMs = frameToTimeMs(bestF + sub);
    const alignedTimeMs =
      Math.abs(peakTimeMs - b.timeMs) <= 22 ? b.timeMs * 0.45 + peakTimeMs * 0.55 : peakTimeMs;

    const strength = Math.min(1, peakFlux * 0.5 + peakBass * 0.3 + peakMid * 0.2 + 0.1);
    candidates.push({
      timeMs: alignedTimeMs,
      strength,
      bassStrength: Math.min(1, peakBass),
      midStrength: Math.min(1, peakMid),
      sustainMs: Math.max(b.sustainMs, measureSustainMs(bestF, peakFlux)),
      sectionEnergy: sec,
      onBeat: true,
      priority: 1.0 + strength * 0.6 + peakBass * 0.35,
    });
  }

  // Pass B: Dedicated multi-band bass (kicks/808) & mid-melody (vocals/piano/snare) off-beat scan
  const win = Math.max(6, Math.round(0.18 / hopSec));
  const minBandPeakGap = Math.max(4, Math.round(0.085 / hopSec));
  let lastBandFrame = -minBandPeakGap;
  let beatIdx = 0;

  // Prefix sums for O(1) local mean computation
  const bassPrefix = new Float64Array(frameCount + 1);
  const midPrefix = new Float64Array(frameCount + 1);
  const fluxPrefix = new Float64Array(frameCount + 1);
  for (let f = 0; f < frameCount; f++) {
    bassPrefix[f + 1] = bassPrefix[f] + bassFlux[f];
    midPrefix[f + 1] = midPrefix[f] + midFlux[f];
    fluxPrefix[f + 1] = fluxPrefix[f] + flux[f];
  }

  for (let f = 2; f < frameCount - 2; f++) {
    if (f - lastBandFrame < minBandPeakGap) continue;
    if (rms[f] < silenceRms * 1.25) continue;

    const w0 = Math.max(0, f - win);
    const w1 = Math.min(frameCount - 1, f + win);
    const cnt = w1 - w0 + 1;
    const localBassMean = (bassPrefix[w1 + 1] - bassPrefix[w0]) / cnt;
    const localMidMean = (midPrefix[w1 + 1] - midPrefix[w0]) / cnt;
    const localFluxMean = (fluxPrefix[w1 + 1] - fluxPrefix[w0]) / cnt;

    const bv = bassFlux[f];
    const mv = midFlux[f];
    const fv = flux[f];
    const sec = sectionEnergy[f];

    const isBassPeak =
      bv >= 0.36 &&
      bv >= localBassMean * 1.44 + 0.08 &&
      bv >= bassFlux[f - 1] &&
      bv >= bassFlux[f - 2] &&
      bv > bassFlux[f + 1] &&
      bv >= bassFlux[f + 2];

    const isMidPeak =
      sec >= 0.14 &&
      mv >= 0.38 &&
      mv >= localMidMean * 1.42 + 0.08 &&
      mv >= midFlux[f - 1] &&
      mv >= midFlux[f - 2] &&
      mv > midFlux[f + 1] &&
      mv >= midFlux[f + 2];

    const isCombinedPeak =
      sec >= 0.24 &&
      fv >= 0.44 &&
      fv >= localFluxMean * 1.46 + 0.09 &&
      fv >= flux[f - 1] &&
      fv >= flux[f - 2] &&
      fv > flux[f + 1] &&
      fv >= flux[f + 2];

    if (!isBassPeak && !isMidPeak && !isCombinedPeak) continue;

    const refArr = isBassPeak ? bassFlux : isMidPeak ? midFlux : flux;
    const sub = parabolicPeakOffset(refArr[f - 1], refArr[f], refArr[f + 1]);
    let timeMs = frameToTimeMs(f + sub);
    if (timeMs < minStartMs || timeMs > maxEndMs) continue;

    // Soft-snap onto nearest musical subdivision (1/1, 1/2, 1/3, 1/4 beat) only when already close
    while (beatIdx + 1 < beats.length && beats[beatIdx + 1].timeMs <= timeMs) {
      beatIdx++;
    }
    let onBeat = false;
    if (beats.length > 0) {
      const b0 = beats[beatIdx];
      const b1 = beats[beatIdx + 1];
      const localBeat =
        b1 && b1.timeMs - b0.timeMs > exactBeatMs * 0.5 && b1.timeMs - b0.timeMs < exactBeatMs * 1.6
          ? b1.timeMs - b0.timeMs
          : exactBeatMs;
      const frac = (timeMs - b0.timeMs) / Math.max(1, localBeat);
      const gridFracs = [0, 0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1];
      let nearestGridMs = timeMs;
      let nearestDist = Infinity;
      let nearestFrac = 0.5;
      for (const gf of gridFracs) {
        const gm = b0.timeMs + gf * localBeat;
        const dist = Math.abs(gm - timeMs);
        if (dist < nearestDist) {
          nearestDist = dist;
          nearestGridMs = gm;
          nearestFrac = gf;
        }
      }
      if (nearestDist <= 24) {
        timeMs = timeMs * 0.35 + nearestGridMs * 0.65;
        onBeat = nearestFrac === 0 || nearestFrac === 1;
      }
    }

    const strength = Math.min(1, Math.max(fv, bv * 0.92, mv * 0.9));
    candidates.push({
      timeMs,
      strength,
      bassStrength: Math.min(1, bv),
      midStrength: Math.min(1, mv),
      sustainMs: measureSustainMs(f, Math.max(fv, mv)),
      sectionEnergy: sec,
      onBeat,
      priority: (isBassPeak ? 0.85 : 0.72) + strength * 0.5 + (onBeat ? 0.25 : 0),
    });
    lastBandFrame = f;
  }

  candidates.sort((a, b) => a.timeMs - b.timeMs);

  // Pass C: Deduplicate near-simultaneous transients (keep strongest / beat-aligned peak)
  const minGapMs = Math.max(108, Math.min(165, exactBeatMs * 0.22));
  const merged: SyncCandidate[] = [];
  for (const cand of candidates) {
    if (merged.length === 0) {
      merged.push(cand);
      continue;
    }
    const prev = merged[merged.length - 1];
    if (cand.timeMs - prev.timeMs < minGapMs) {
      if (cand.priority > prev.priority) {
        merged[merged.length - 1] = cand;
      }
    } else {
      merged.push(cand);
    }
  }

  return merged.map(({ priority: _p, ...onset }) => onset);
}

/**
 * Multi-harmonic interpolated autocorrelation (0.5 BPM coarse) + direct beat-grid
 * comb-filter refinement (0.05 BPM precision) to eliminate cumulative tempo drift.
 */
function estimateTempoPrecise(
  oss: Float32Array,
  beatEnv: Float32Array,
  hopSec: number,
  frameTimeOffsetMs: number
): { exactBpm: number; beatOffsetMs: number; phaseFrames: number } {
  const n = oss.length;
  if (n < 250) {
    return { exactBpm: 120, beatOffsetMs: frameTimeOffsetMs, phaseFrames: 0 };
  }

  // Analyze up to middle 120s of the song for robust tempo estimation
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

    // Gentle perceptual tempo prior centered at 120 BPM (wide sigma = 0.58 octaves)
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.58, 2));
    coarseScores[idx] = (corr / Math.max(1, maxI - startIdx)) * prior;
  }

  // Pick top 3 local peaks (separated by >= 4 BPM) + half/double octave companions
  const candidateSet: number[] = [];
  const indexed: Array<{ bpm: number; score: number }> = [];
  for (let i = 1; i < numSteps - 1; i++) {
    if (coarseScores[i] >= coarseScores[i - 1] && coarseScores[i] >= coarseScores[i + 1]) {
      indexed.push({ bpm: minBpm + i * stepBpm, score: coarseScores[i] });
    }
  }
  indexed.sort((a, b) => b.score - a.score);

  for (const item of indexed) {
    if (candidateSet.length >= 3) break;
    if (candidateSet.every((c) => Math.abs(c - item.bpm) >= 4)) {
      candidateSet.push(item.bpm);
    }
  }
  if (candidateSet.length === 0) candidateSet.push(120);

  // Add half/double-time checks for the top peak
  const topBpm = candidateSet[0];
  if (topBpm * 2 <= maxBpm && candidateSet.every((c) => Math.abs(c - topBpm * 2) >= 3)) {
    candidateSet.push(topBpm * 2);
  }
  if (topBpm * 0.5 >= minBpm && candidateSet.every((c) => Math.abs(c - topBpm * 0.5) >= 3)) {
    candidateSet.push(topBpm * 0.5);
  }

  // Comb-filter refinement across the ENTIRE song at 0.05 BPM resolution
  const evalComb = (bpm: number, phaseSteps: number): { score: number; phase: number } => {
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
    // Slight prior keeps octave ambiguity clean without distorting true BPM
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.65, 2));
    return { score: bestS * prior, phase: bestP };
  };

  let bestExactBpm = topBpm;
  let bestCombScore = -1;
  let bestPhaseFrames = 0;

  for (const center of candidateSet) {
    // Stage 1: ±1.2 BPM at 0.15 BPM step
    let localBestBpm = center;
    let localBestScore = -1;
    let localBestPhase = 0;
    for (let d = -1.2; d <= 1.201; d += 0.15) {
      const cand = Math.max(minBpm, Math.min(maxBpm, center + d));
      const res = evalComb(cand, 24);
      if (res.score > localBestScore) {
        localBestScore = res.score;
        localBestBpm = cand;
        localBestPhase = res.phase;
      }
    }
    // Stage 2: ±0.20 BPM at 0.05 BPM step with high-resolution phase (48 steps)
    for (let d = -0.2; d <= 0.201; d += 0.05) {
      const cand = Math.max(minBpm, Math.min(maxBpm, localBestBpm + d));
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

  // Round to 0.05 BPM precision
  bestExactBpm = Math.round(bestExactBpm * 20) / 20;

  return {
    exactBpm: bestExactBpm,
    phaseFrames: bestPhaseFrames,
    beatOffsetMs: bestPhaseFrames * hopSec * 1000 + frameTimeOffsetMs,
  };
}

/**
 * Ellis (2007) Dynamic Programming Beat Tracker.
 * Finds a globally optimal beat sequence that stays locked to real drum transients
 * while maintaining tight tempo stability across quiet verses & breakdowns.
 */
function trackBeatsDP(
  oss: Float32Array,
  beatEnv: Float32Array,
  exactBpm: number,
  initialPhaseFrames: number,
  hopSec: number
): number[] {
  const n = oss.length;
  const period = 60 / exactBpm / hopSec;
  if (n < Math.ceil(period * 2)) {
    const out: number[] = [];
    for (let f = initialPhaseFrames; f < n - 1; f += period) out.push(f);
    return out;
  }

  // Smooth onset envelope lightly (3-tap) for robust DP transitions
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

  // Precompute transition penalties for every allowed step length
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

  // Start backtracking from highest-scoring beat in the last 1.4 periods
  const tailStart = Math.max(0, n - Math.round(period * 1.4));
  let cur = n - 1;
  let bestEndScore = -Infinity;
  for (let f = tailStart; f < n; f++) {
    if (cumScore[f] > bestEndScore) {
      bestEndScore = cumScore[f];
      cur = f;
    }
  }

  const revFrames: number[] = [];
  while (cur >= 0) {
    revFrames.push(cur);
    cur = backlink[cur];
  }
  revFrames.reverse();

  // Fill leading/trailing beats evenly if DP started late or ended early
  while (revFrames.length > 0 && revFrames[0] - period >= 1) {
    revFrames.unshift(revFrames[0] - period);
  }
  while (revFrames.length > 0 && revFrames[revFrames.length - 1] + period < n - 1) {
    revFrames.push(revFrames[revFrames.length - 1] + period);
  }

  // Sub-frame parabolic refinement onto local transient peaks (+-2 frames)
  const refined: number[] = [];
  for (const rawF of revFrames) {
    const center = Math.round(rawF);
    let bestF = center;
    let bestV = beatEnv[Math.max(0, Math.min(n - 1, center))];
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
