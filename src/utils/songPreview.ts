import { SongEntry } from '../types/game';

/** Fixed 39% audio preview volume for Library background music video */
export const LIBRARY_PREVIEW_VOLUME = 0.39;
export const LIBRARY_PREVIEW_MIN_SEC = 15;
export const LIBRARY_PREVIEW_MAX_SEC = 30;

export interface SongPreviewWindow {
  startSec: number;
  endSec: number;
  durationSec: number;
}

/**
 * Resolves the effective preview volume: 39% by default,
 * while still honoring mute (0%) or lower user music volume.
 */
export function resolvePreviewVolume(musicVolume?: number): number {
  if (typeof musicVolume !== 'number' || !Number.isFinite(musicVolume)) {
    return LIBRARY_PREVIEW_VOLUME;
  }
  if (musicVolume <= 0) return 0;
  return Math.min(LIBRARY_PREVIEW_VOLUME, Math.max(0, musicVolume));
}

/**
 * Automatically chooses an energetic 15–30s preview highlight (typically the chorus / drop)
 * using the song's beatmap density and BPM bar grid, skipping quiet intros and outros.
 */
export function computeSongPreviewWindow(song: SongEntry): SongPreviewWindow {
  const totalDur = Math.max(0, Number(song.durationSec) || 0);
  if (totalDur <= 1) {
    return { startSec: 0, endSec: 24, durationSec: 24 };
  }
  if (totalDur <= LIBRARY_PREVIEW_MIN_SEC) {
    return { startSec: 0, endSec: totalDur, durationSec: totalDur };
  }

  // Pick a musical bar-aligned clip length cleanly inside [15s, 30s] (target ~22–26s)
  const bpm = Math.max(60, Math.min(220, Number(song.bpm) || 120));
  const barSec = (60 / bpm) * 4;
  let clipLen = 24;
  for (const bars of [12, 16, 8, 10, 14]) {
    const candidate = bars * barSec;
    if (candidate >= 18 && candidate <= 28) {
      clipLen = candidate;
      break;
    }
  }
  clipLen = Math.max(
    LIBRARY_PREVIEW_MIN_SEC,
    Math.min(LIBRARY_PREVIEW_MAX_SEC, Math.min(clipLen, totalDur))
  );

  // If the song is barely longer than the clip, center it cleanly
  if (totalDur <= clipLen + 4) {
    const start = Math.max(0, (totalDur - clipLen) * 0.4);
    return {
      startSec: Number(start.toFixed(2)),
      endSec: Number(Math.min(totalDur, start + clipLen).toFixed(2)),
      durationSec: Number(Math.min(totalDur - start, clipLen).toFixed(2)),
    };
  }

  // Search between 18% and 72% of the song so we skip intros & outros
  const minStart = Math.max(6, Math.min(totalDur * 0.18, totalDur - clipLen - 2));
  const maxStart = Math.max(minStart, Math.min(totalDur * 0.72, totalDur - clipLen - 3));

  const bestMap =
    (song.beatmaps?.song?.objects?.length ? song.beatmaps.song : null) ||
    (song.beatmaps?.normal?.objects?.length ? song.beatmaps.normal : null) ||
    (song.beatmaps?.hard?.objects?.length ? song.beatmaps.hard : null) ||
    (song.beatmaps?.easy?.objects?.length ? song.beatmaps.easy : null);

  let bestStart = Math.min(maxStart, Math.max(minStart, totalDur * 0.32));

  if (bestMap && bestMap.objects.length >= 16) {
    // Build 1-second energy buckets weighted by object type (sliders/spinners add energy)
    const bucketCount = Math.max(1, Math.ceil(totalDur) + 1);
    const buckets = new Float32Array(bucketCount);
    for (const obj of bestMap.objects) {
      const sec = Math.floor(obj.timeMs / 1000);
      if (sec >= 0 && sec < bucketCount) {
        buckets[sec] += obj.type === 'slider' ? 1.45 : obj.type === 'spinner' ? 1.8 : 1.0;
      }
    }

    // Prefix sums for O(1) window energy queries
    const prefix = new Float32Array(bucketCount + 1);
    for (let i = 0; i < bucketCount; i++) {
      prefix[i + 1] = prefix[i] + buckets[i];
    }

    const winSecInt = Math.max(15, Math.min(30, Math.round(clipLen)));
    const startMinInt = Math.floor(minStart);
    const startMaxInt = Math.max(startMinInt, Math.floor(maxStart));
    let bestScore = -1;

    for (let s = startMinInt; s <= startMaxInt; s++) {
      const e = Math.min(bucketCount, s + winSecInt);
      const winEnergy = prefix[e] - prefix[s];
      // Bonus for a chorus/drop entrance: energy right after `s` stronger than 4s before `s`
      const leadStart = Math.max(0, s - 4);
      const preEnergy = (prefix[s] - prefix[leadStart]) / Math.max(1, s - leadStart);
      const entryEnd = Math.min(bucketCount, s + 6);
      const entryEnergy = (prefix[entryEnd] - prefix[s]) / Math.max(1, entryEnd - s);
      const dropLift = Math.max(0, entryEnergy - preEnergy) * 3.5;

      // Gentle preference for the first major chorus (~26%–48% of the song)
      const rel = s / totalDur;
      const positionBonus = rel >= 0.24 && rel <= 0.5 ? 1.12 : 1.0;

      const totalScore = (winEnergy + dropLift) * positionBonus;
      if (totalScore > bestScore) {
        bestScore = totalScore;
        bestStart = s;
      }
    }

    // Snap start cleanly to nearest beat bar if exact BPM / beat offset is known
    const exactBpm = bestMap.exactBpm || bestMap.bpm || bpm;
    const offsetSec = (bestMap.beatOffsetMs || 0) / 1000;
    const snapBar = (60 / Math.max(60, Math.min(220, exactBpm))) * 4;
    if (Number.isFinite(snapBar) && snapBar > 0.5 && snapBar < 8) {
      const barIdx = Math.round((bestStart - offsetSec) / snapBar);
      const snapped = offsetSec + barIdx * snapBar;
      if (snapped >= minStart - 2 && snapped <= maxStart + 2) {
        bestStart = Math.max(0, Math.min(totalDur - clipLen, snapped));
      }
    }
  }

  const clampedStart = Math.max(0, Math.min(Math.max(0, totalDur - clipLen), bestStart));
  const clampedEnd = Math.min(totalDur, clampedStart + clipLen);

  return {
    startSec: Number(clampedStart.toFixed(2)),
    endSec: Number(clampedEnd.toFixed(2)),
    durationSec: Number((clampedEnd - clampedStart).toFixed(2)),
  };
}

export function formatPreviewTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, '0')}`;
}
