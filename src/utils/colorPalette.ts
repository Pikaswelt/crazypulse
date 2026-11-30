export interface SongColorPalette {
  id: string;
  primary: string;   // Main vivid hue (e.g. #7c3aed)
  secondary: string; // Complementary/analogous hue (e.g. #ec4899)
  accent: string;    // Highlight / bright wave crest (e.g. #38bdf8)
  softBg: string;    // Soft pastel base tint for light glass UI
  deepBg: string;    // Deep cinematic dark tone for Countdown stage
  primaryRgb: string;   // "r, g, b"
  secondaryRgb: string; // "r, g, b"
  accentRgb: string;    // "r, g, b"
}

export const DEFAULT_PALETTE: SongColorPalette = {
  id: 'default',
  primary: '#7c3aed',
  secondary: '#c084fc',
  accent: '#38bdf8',
  softBg: '#f6f4ff',
  deepBg: '#160d2e',
  primaryRgb: '124, 58, 237',
  secondaryRgb: '192, 132, 252',
  accentRgb: '56, 189, 248',
};

const paletteCache = new Map<string, SongColorPalette>();
const paletteIsFallback = new Set<string>();

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h *= 60;
  }
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hh = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = l - c / 2;
  let r1 = 0, g1 = 0, b1 = 0;
  if (hh < 60) [r1, g1, b1] = [c, x, 0];
  else if (hh < 120) [r1, g1, b1] = [x, c, 0];
  else if (hh < 180) [r1, g1, b1] = [0, c, x];
  else if (hh < 240) [r1, g1, b1] = [0, x, c];
  else if (hh < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  return [
    Math.round((r1 + m) * 255),
    Math.round((g1 + m) * 255),
    Math.round((b1 + m) * 255),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0'))
      .join('')
  );
}

function buildPaletteFromHues(
  id: string,
  h1: number,
  s1: number,
  h2: number,
  s2: number,
  h3: number
): SongColorPalette {
  const pS = clamp(Math.max(s1, 0.58), 0.55, 0.88);
  const sS = clamp(Math.max(s2, 0.52), 0.50, 0.85);
  const aS = clamp(Math.max((s1 + s2) * 0.5, 0.62), 0.58, 0.92);

  const pRgb = hslToRgb(h1, pS, 0.52);
  const sRgb = hslToRgb(h2, sS, 0.58);
  const aRgb = hslToRgb(h3, aS, 0.56);
  const softRgb = hslToRgb(h1, clamp(pS * 0.45, 0.25, 0.45), 0.96);
  const deepRgb = hslToRgb(h1, clamp(pS * 0.72, 0.38, 0.65), 0.11);

  return {
    id,
    primary: rgbToHex(...pRgb),
    secondary: rgbToHex(...sRgb),
    accent: rgbToHex(...aRgb),
    softBg: rgbToHex(...softRgb),
    deepBg: rgbToHex(...deepRgb),
    primaryRgb: `${pRgb[0]}, ${pRgb[1]}, ${pRgb[2]}`,
    secondaryRgb: `${sRgb[0]}, ${sRgb[1]}, ${sRgb[2]}`,
    accentRgb: `${aRgb[0]}, ${aRgb[1]}, ${aRgb[2]}`,
  };
}

export function buildDeterministicPalette(seedKey: string): SongColorPalette {
  let hash = 2166136261;
  for (let i = 0; i < seedKey.length; i++) {
    hash ^= seedKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const h1 = Math.abs(hash) % 360;
  const h2 = (h1 + 38 + (Math.abs(hash >> 8) % 34)) % 360;
  const h3 = (h1 + 195 + (Math.abs(hash >> 16) % 40)) % 360;
  return buildPaletteFromHues(seedKey, h1, 0.72, h2, 0.68, h3);
}

function quantizeCanvasToPalette(
  id: string,
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number
): SongColorPalette | null {
  const data = ctx.getImageData(0, 0, w, h).data;
  // 18 hue bins (20 degrees each), weighted by vibrancy & mid-lightness
  const bins = Array.from({ length: 18 }, () => ({
    weight: 0,
    hSum: 0,
    sSum: 0,
    count: 0,
  }));

  let avgSat = 0;
  let validPx = 0;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 120) continue;
    const [hue, sat, lig] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    if (lig < 0.06 || lig > 0.95) continue;
    validPx += 1;
    avgSat += sat;
    if (sat < 0.14) continue;

    const binIdx = Math.floor(((hue % 360) + 360) % 360 / 20) % 18;
    const midBonus = 1 - Math.abs(lig - 0.48) * 1.3;
    const wgt = (0.35 + sat * 2.2) * Math.max(0.2, midBonus);
    bins[binIdx].weight += wgt;
    bins[binIdx].hSum += hue * wgt;
    bins[binIdx].sSum += sat * wgt;
    bins[binIdx].count += 1;
  }

  const ranked = bins
    .map((b, idx) => ({ ...b, idx }))
    .filter((b) => b.weight > 0.01)
    .sort((a, b) => b.weight - a.weight);

  if (ranked.length === 0 || (validPx > 0 && avgSat / validPx < 0.09)) {
    return null;
  }

  const primaryBin = ranked[0];
  const h1 = primaryBin.hSum / primaryBin.weight;
  const s1 = primaryBin.sSum / primaryBin.weight;

  // Pick a distinct secondary hue (>= 36deg away) if present in the video
  const secondaryBin =
    ranked.find((b) => {
      const h = b.hSum / b.weight;
      const diff = Math.min(Math.abs(h - h1), 360 - Math.abs(h - h1));
      return diff >= 36;
    }) || ranked[1];

  const h2 = secondaryBin ? secondaryBin.hSum / secondaryBin.weight : (h1 + 42) % 360;
  const s2 = secondaryBin ? secondaryBin.sSum / secondaryBin.weight : s1 * 0.92;

  const accentBin = ranked.find((b) => {
    const h = b.hSum / b.weight;
    const d1 = Math.min(Math.abs(h - h1), 360 - Math.abs(h - h1));
    const d2 = Math.min(Math.abs(h - h2), 360 - Math.abs(h - h2));
    return d1 >= 50 && d2 >= 40;
  });

  const h3 = accentBin ? accentBin.hSum / accentBin.weight : (h1 + 185) % 360;
  return buildPaletteFromHues(id, h1, s1, h2, s2, h3);
}

function sampleFromImage(id: string, url: string): Promise<SongColorPalette | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const done = (val: SongColorPalette | null) => {
      img.onload = null;
      img.onerror = null;
      resolve(val);
    };
    const timer = window.setTimeout(() => done(null), 2200);
    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        const w = 28;
        const h = 28;
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return done(null);
        ctx.drawImage(img, 0, 0, w, h);
        done(quantizeCanvasToPalette(id, ctx, w, h));
      } catch {
        done(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      done(null);
    };
    img.src = url;
  });
}

function sampleFromVideo(id: string, videoUrl: string): Promise<SongColorPalette | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';

    const cleanup = (val: SongColorPalette | null) => {
      window.clearTimeout(timer);
      video.removeAttribute('src');
      try {
        video.load();
      } catch {
        // ignore
      }
      resolve(val);
    };

    const timer = window.setTimeout(() => cleanup(null), 2600);

    video.onloadeddata = () => {
      try {
        const seekTo = video.duration && Number.isFinite(video.duration)
          ? Math.min(18, Math.max(1.5, video.duration * 0.22))
          : 2;
        video.currentTime = seekTo;
      } catch {
        cleanup(null);
      }
    };

    video.onseeked = () => {
      try {
        const canvas = document.createElement('canvas');
        const w = 28;
        const h = 28;
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return cleanup(null);
        ctx.drawImage(video, 0, 0, w, h);
        cleanup(quantizeCanvasToPalette(id, ctx, w, h));
      } catch {
        cleanup(null);
      }
    };

    video.onerror = () => cleanup(null);
    video.src = videoUrl;
  });
}

export function getInitialSongPalette(
  song?: { id: string; title?: string } | null
): SongColorPalette {
  if (!song) return DEFAULT_PALETTE;
  return (
    paletteCache.get(song.id) ||
    buildDeterministicPalette(`${song.id}:${song.title || ''}`)
  );
}

/**
 * Extracts a vivid animated-wave palette inspired by the song's thumbnail or video frame.
 * Results are cached per song ID for instant wave transitions on revisit.
 */
export async function extractSongColorPalette(song: {
  id: string;
  title?: string;
  thumbnailUrl?: string;
  videoUrl?: string;
  skipVideoFallback?: boolean;
}): Promise<SongColorPalette> {
  const cached = paletteCache.get(song.id);
  if (cached && (song.skipVideoFallback || !paletteIsFallback.has(song.id))) {
    return cached;
  }

  let extracted: SongColorPalette | null = null;

  if (song.thumbnailUrl) {
    extracted = await sampleFromImage(song.id, song.thumbnailUrl);
  }
  if (!extracted && song.videoUrl && !song.skipVideoFallback) {
    extracted = await sampleFromVideo(song.id, song.videoUrl);
  }

  const finalPalette =
    extracted || buildDeterministicPalette(`${song.id}:${song.title || ''}`);
  paletteCache.set(song.id, finalPalette);
  if (extracted) {
    paletteIsFallback.delete(song.id);
  } else {
    paletteIsFallback.add(song.id);
  }
  return finalPalette;
}
