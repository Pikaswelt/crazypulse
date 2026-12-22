/// <reference types="vite/client" />
import AnalysisWorker from './analysisWorker?worker&inline';
import type { AnalysisRequest } from './analysisWorker';
import { Beatmap, Difficulty } from '../types/game';
import {
  AudioAnalysis,
  decodeAudio,
  extractAudioFeaturesFromMono,
  mixToMono,
} from './analyzer';
import { generateAllBeatmaps } from './beatmapGenerator';

export interface SongAnalysisResult {
  analysis: AudioAnalysis;
  beatmaps: Record<Difficulty, Beatmap>;
}

function runInWorker(req: AnalysisRequest): Promise<SongAnalysisResult> {
  return new Promise((resolve, reject) => {
    const worker = new AnalysisWorker();
    worker.onmessage = (e: MessageEvent<SongAnalysisResult>) => {
      worker.terminate();
      resolve(e.data);
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || 'Analysis worker failed'));
    };
    worker.postMessage(req, [req.mono.buffer]);
  });
}

/**
 * Decodes a track and builds all charts off the main thread, so the UI stays responsive
 * during the multi-second FFT pass. Falls back to the main thread without worker support.
 */
export async function analyzeSong(
  arrayBuffer: ArrayBuffer,
  seedKey: string
): Promise<SongAnalysisResult> {
  const audioBuffer = await decodeAudio(arrayBuffer);
  const { sampleRate } = audioBuffer;
  try {
    return await runInWorker({ mono: mixToMono(audioBuffer), sampleRate, seedKey });
  } catch (err) {
    console.warn('Analysis worker unavailable, using main thread:', err);
    const analysis = extractAudioFeaturesFromMono(mixToMono(audioBuffer), sampleRate);
    return { analysis, beatmaps: generateAllBeatmaps(analysis, seedKey) };
  }
}
