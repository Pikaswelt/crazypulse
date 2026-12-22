import { extractAudioFeaturesFromMono } from './analyzer';
import { generateAllBeatmaps } from './beatmapGenerator';

export interface AnalysisRequest {
  mono: Float32Array;
  sampleRate: number;
  seedKey: string;
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<AnalysisRequest>) => void) | null;
  postMessage: (msg: unknown) => void;
};

scope.onmessage = (e) => {
  const { mono, sampleRate, seedKey } = e.data;
  const analysis = extractAudioFeaturesFromMono(mono, sampleRate);
  scope.postMessage({ analysis, beatmaps: generateAllBeatmaps(analysis, seedKey) });
};
