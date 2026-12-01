export interface SongColorPalette {
  id: string;
  primary: string;   // Main vivid hue directly from video (e.g. #7c3aed)
  secondary: string; // 2nd dominant hue from video (e.g. #ec4899)
  accent: string;    // 3rd / highlight hue from video (e.g. #38bdf8)
  softBg: string;    // Rich tinted base for light wave backdrop
  deepBg: string;    // Deep cinematic dark tone for Countdown / Piano stage
  primaryRgb: string;   // "r, g, b"
  secondaryRgb: string; // "r, g, b"
  accentRgb: string;    // "r, g, b"
}

export const DEFAULT_PALETTE: SongColorPalette = {
  id: 'default',
  primary: '#7c3aed',
  secondary: '#c084fc',
  accent: '#38bdf8',
  softBg: '#e4dcff',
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

function hueDist(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
}

/**
 * Preserves the exact hue and character of a real video RGB sample while ensuring it
 * renders strongly and vividly as an ambient wave color (never muddy or washed-out white).
 */
function enhanceVideoRgb(
  r: number,
  g: number,
  b: number,
  minSat: number,
  minLig: number,
  maxLig: number
): [number, number, number] {
  const [h, s, l] = rgbToHsl(r, g, b);
  // Boost saturation only upward toward video vibrancy, keeping true hue 1:1
  const outS = s < 0.08 ? clamp(s * 1.4, 0.05, 0.22) : clamp(Math.max(s * 1.18, minSat), minSat, 0.96);
  const outL = clamp(l, minLig, maxLig);
  return hslToRgb(h, outS, outL);
}

function buildPaletteFromVideoColors(
  id: string,
  primaryRaw: [number, number, number],
  secondaryRaw: [number, number, number],
  accentRaw: [number, number, number]
): SongColorPalette {
  const pRgb = enhanceVideoRgb(primaryRaw[0], primaryRaw[1], primaryRaw[2], 0.62, 0.40, 0.56);
  const sRgb = enhanceVideoRgb(secondaryRaw[0], secondaryRaw[1], secondaryRaw[2], 0.58, 0.42, 0.60);
  const aRgb = enhanceVideoRgb(accentRaw[0], accentRaw[1], accentRaw[2], 0.66, 0.46, 0.64);

  const [ph, ps] = rgbToHsl(pRgb[0], pRgb[1], pRgb[2]);
  // Rich tinted light base (L=0.86) instead of near-white L=0.96 so video color immediately fills the stage
  const softRgb = hslToRgb(ph, clamp(ps * 0.68, 0.24, 0.68), 0.86);
  const deepRgb = hslToRgb(ph, clamp(ps * 0.78, 0.35, 0.76), 0.11);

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
  return buildPaletteFromVideoColors(
    seedKey,
    hslToRgb(h1, 0.76, 0.48),
    hslToRgb(h2, 0.72, 0.54),
    hslToRgb(h3, 0.78, 0.56)
  );
}

interface ColorBucket {
  weight: number;
  rSum: number;
  gSum: number;
  bSum: number;
  count: number;
}

/**
 * 1:1 Video Color Quantizer:
 * Extracts the exact dominant RGB color clusters from one or more sampled video/thumbnail frames
 * using 36 fine 10-degree hue buckets (preserving true pixel RGBs without inventing unrelated hues).
 */
function quantizeRgbaArraysToPalette(
  id: string,
  pixelBuffers: Uint8ClampedArray[]
): SongColorPalette | null {
  const numBins = 36;
  const bins: ColorBucket[] = Array.from({ length: numBins }, () => ({
    weight: 0,
    rSum: 0,
    gSum: 0,
    bSum: 0,
    count: 0,
  }));

  let neutralWeight = 0;
  let neutralR = 0;
  let neutralG = 0;
  let neutralB = 0;
  let totalValid = 0;

  for (const data of pixelBuffers) {
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 120) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const [hue, sat, lig] = rgbToHsl(r, g, b);
      // Ignore pure crushed black letterbox bars and blown-out pure white borders
      if (lig < 0.04 || lig > 0.96) continue;
      totalValid++;

      if (sat < 0.08) {
        const nw = 1 - Math.abs(lig - 0.5) * 1.2;
        if (nw > 0.1) {
          neutralWeight += nw;
          neutralR += r * nw;
          neutralG += g * nw;
          neutralB += b * nw;
        }
        continue;
      }

      const binIdx = Math.floor((((hue % 360) + 360) % 360) / 10) % numBins;
      const midBonus = 1 - Math.abs(lig - 0.48) * 1.15;
      // Strongly prefer real colorful video areas while keeping proportional dominance
      const wgt = (0.25 + sat * sat * 2.8 + sat * 0.9) * Math.max(0.18, midBonus);
      bins[binIdx].weight += wgt;
      bins[binIdx].rSum += r * wgt;
      bins[binIdx].gSum += g * wgt;
      bins[binIdx].bSum += b * wgt;
      bins[binIdx].count += 1;
    }
  }

  if (totalValid === 0) return null;

  // Merge adjacent 10-degree bins slightly so split hues don't lose dominance,
  // then rank true RGB centroids directly from the video pixels
  const ranked = bins
    .map((b, idx) => {
      if (b.weight <= 0.01) return null;
      const r = b.rSum / b.weight;
      const g = b.gSum / b.weight;
      const bl = b.bSum / b.weight;
      const [h, s, l] = rgbToHsl(r, g, bl);
      // Include gentle neighbor support in ranking score only
      const prevW = bins[(idx + numBins - 1) % numBins].weight;
      const nextW = bins[(idx + 1) % numBins].weight;
      return {
        idx,
        rgb: [r, g, bl] as [number, number, number],
        h,
        s,
        l,
        rankWeight: b.weight + (prevW + nextW) * 0.35,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.rankWeight - a.rankWeight);

  // Monochrome / ultra-dark video: use its real neutral tone instead of random hash colors!
  if (ranked.length === 0) {
    if (neutralWeight <= 0) return null;
    const nr = neutralR / neutralWeight;
    const ng = neutralG / neutralWeight;
    const nb = neutralB / neutralWeight;
    const [nh, ns, nl] = rgbToHsl(nr, ng, nb);
    return buildPaletteFromVideoColors(
      id,
      hslToRgb(nh, Math.max(ns, 0.16), clamp(nl, 0.36, 0.52)),
      hslToRgb((nh + 18) % 360, Math.max(ns, 0.14), clamp(nl + 0.1, 0.45, 0.62)),
      hslToRgb((nh + 340) % 360, Math.max(ns, 0.2), clamp(nl + 0.16, 0.52, 0.68))
    );
  }

  const primary = ranked[0];

  // 2nd color: next strongest REAL color present in the video (>= 26 deg away)
  const secondary =
    ranked.find((b) => hueDist(b.h, primary.h) >= 26) ||
    ranked.find((b) => hueDist(b.h, primary.h) >= 14);

  const secondaryRgb: [number, number, number] = secondary
    ? secondary.rgb
    : hslToRgb((primary.h + 24) % 360, clamp(primary.s * 0.95, 0.45, 0.92), clamp(primary.l + 0.08, 0.42, 0.64));
  const secondaryHue = secondary ? secondary.h : (primary.h + 24) % 360;

  // 3rd color (accent): 3rd distinct REAL color from the video (>= 28 deg from primary & >= 22 deg from secondary),
  // otherwise a luminous highlight derived from the actual primary/secondary video hue (NEVER a fake opposite!)
  const accent =
    ranked.find(
      (b) => hueDist(b.h, primary.h) >= 30 && hueDist(b.h, secondaryHue) >= 24
    ) ||
    ranked.find(
      (b) => hueDist(b.h, primary.h) >= 18 && hueDist(b.h, secondaryHue) >= 16
    );

  const accentRgb: [number, number, number] = accent
    ? accent.rgb
    : hslToRgb(
        (primary.h - 20 + 360) % 360,
        clamp(primary.s * 1.08, 0.58, 0.96),
        clamp(primary.l + 0.14, 0.50, 0.68)
      );

  return buildPaletteFromVideoColors(id, primary.rgb, secondaryRgb, accentRgb);
}

function drawImageToRgba(img: HTMLImageElement | ImageBitmap): Uint8ClampedArray | null {
  try {
    const canvas = document.createElement('canvas');
    const w = 40;
    const h = 24;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
  } catch {
    return null;
  }
}

async function sampleFromImage(id: string, url: string): Promise<SongColorPalette | null> {
  const direct = await new Promise<Uint8ClampedArray | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const done = (val: Uint8ClampedArray | null) => {
      img.onload = null;
      img.onerror = null;
      resolve(val);
    };
    const timer = window.setTimeout(() => done(null), 2200);
    img.onload = () => {
      window.clearTimeout(timer);
      done(drawImageToRgba(img));
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      done(null);
    };
    img.src = url;
  });

  if (direct) {
    return quantizeRgbaArraysToPalette(id, [direct]);
  }

  // Fallback via fetch -> Blob -> ImageBitmap (bypasses strict <img crossOrigin> issues on local/custom protocols)
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (typeof createImageBitmap === 'function') {
      const bmp = await createImageBitmap(blob);
      const rgba = drawImageToRgba(bmp);
      bmp.close();
      if (rgba) return quantizeRgbaArraysToPalette(id, [rgba]);
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Samples 3 representative frames across the actual music video (18%, 48%, 74%)
 * so the animated wave background mirrors the video's true colors 1:1.
 */
function sampleFromVideo(id: string, videoUrl: string): Promise<SongColorPalette | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    let finished = false;
    const cleanup = (val: SongColorPalette | null) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timer);
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute('src');
      try {
        video.load();
      } catch {
        // ignore
      }
      resolve(val);
    };

    const timer = window.setTimeout(() => {
      if (frames.length > 0) {
        cleanup(quantizeRgbaArraysToPalette(id, frames));
      } else {
        cleanup(null);
      }
    }, 3600);

    const canvas = document.createElement('canvas');
    const w = 40;
    const h = 24;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const frames: Uint8ClampedArray[] = [];
    let seekTargets: number[] = [];
    let seekIdx = 0;

    const seekNext = () => {
      if (seekIdx >= seekTargets.length) {
        cleanup(frames.length > 0 ? quantizeRgbaArraysToPalette(id, frames) : null);
        return;
      }
      try {
        video.currentTime = seekTargets[seekIdx];
      } catch {
        cleanup(frames.length > 0 ? quantizeRgbaArraysToPalette(id, frames) : null);
      }
    };

    video.onloadeddata = () => {
      const dur = video.duration && Number.isFinite(video.duration) ? video.duration : 12;
      if (dur >= 12) {
        seekTargets = [
          Math.max(1.5, Math.min(dur - 1, dur * 0.18)),
          Math.max(3.0, Math.min(dur - 1, dur * 0.48)),
          Math.max(4.5, Math.min(dur - 1, dur * 0.74)),
        ];
      } else {
        seekTargets = [Math.max(0.5, dur * 0.35)];
      }
      seekIdx = 0;
      seekNext();
    };

    video.onseeked = () => {
      try {
        if (ctx) {
          ctx.drawImage(video, 0, 0, w, h);
          const data = ctx.getImageData(0, 0, w, h).data;
          frames.push(new Uint8ClampedArray(data));
        }
      } catch {
        // Tainted canvas — abort video sampling cleanly so thumbnail fallback can run
        cleanup(null);
        return;
      }
      seekIdx++;
      seekNext();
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
 * Extracts a vivid 1:1 animated-wave palette directly from the song's music video frames
 * (falling back to the cover thumbnail when video sampling is skipped or unavailable).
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

  // Prefer actual music video frames 1:1 when available (matches video colors directly!)
  if (song.videoUrl && !song.skipVideoFallback) {
    extracted = await sampleFromVideo(song.id, song.videoUrl);
  }
  if (!extracted && song.thumbnailUrl) {
    extracted = await sampleFromImage(song.id, song.thumbnailUrl);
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
