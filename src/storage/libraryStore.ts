import {
  DEFAULT_SETTINGS,
  Difficulty,
  HighScore,
  PlayResult,
  PlaySettings,
  SongEntry,
} from '../types/game';
import { loadPersistedState, savePersistedState } from '../platform/bridge';

export interface PersistedAppState {
  songs: SongEntry[];
  settings: PlaySettings;
}

export async function loadAppState(): Promise<PersistedAppState> {
  try {
    const raw = await loadPersistedState();
    if (!raw) {
      return { songs: [], settings: { ...DEFAULT_SETTINGS } };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedAppState>;
    return {
      songs: Array.isArray(parsed.songs) ? parsed.songs : [],
      settings: {
        ...DEFAULT_SETTINGS,
        ...(parsed.settings || {}),
      },
    };
  } catch {
    return { songs: [], settings: { ...DEFAULT_SETTINGS } };
  }
}

const PERSIST_INTERVAL_MS = 600;
let pendingState: PersistedAppState | null = null;
let persistTimer: number | null = null;
let lastPersistMs = -Infinity;
let songsJsonCache: { songs: SongEntry[]; json: string } | null = null;

// Charts make the library several MB, so only re-serialize it when songs actually changed.
function serializeState(state: PersistedAppState): string {
  if (songsJsonCache?.songs !== state.songs) {
    songsJsonCache = { songs: state.songs, json: JSON.stringify(state.songs) };
  }
  return `{"songs":${songsJsonCache.json},"settings":${JSON.stringify(state.settings)}}`;
}

async function flushAppState(): Promise<void> {
  if (persistTimer !== null) {
    window.clearTimeout(persistTimer);
    persistTimer = null;
  }
  const state = pendingState;
  if (!state) return;
  pendingState = null;
  lastPersistMs = performance.now();
  try {
    await savePersistedState(serializeState(state));
  } catch (err) {
    console.error('Failed to persist state:', err);
  }
}

/** Saves right away, then coalesces bursts (e.g. dragging a volume slider) into one write. */
export function persistAppState(state: PersistedAppState): void {
  pendingState = state;
  const waitMs = lastPersistMs + PERSIST_INTERVAL_MS - performance.now();
  if (waitMs <= 0) {
    void flushAppState();
  } else if (persistTimer === null) {
    persistTimer = window.setTimeout(() => void flushAppState(), waitMs);
  }
}

// Android may kill a backgrounded app without warning, so never leave a write pending.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => void flushAppState());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushAppState();
  });
}

export function mergeHighScore(
  songs: SongEntry[],
  result: PlayResult
): { songs: SongEntry[]; isNewBest: boolean } {
  let isNewBest = false;

  const updated = songs.map((song) => {
    if (song.id !== result.songId) return song;
    const prevCount = song.playCounts?.[result.difficulty] ?? 0;
    const nextPlayCounts = {
      ...(song.playCounts || {}),
      [result.difficulty]: prevCount + 1,
    };
    const prev = song.highScores[result.difficulty];
    if (!prev || result.score > prev.score) {
      isNewBest = true;
      const nextScore: HighScore = {
        score: result.score,
        accuracy: result.accuracy,
        maxCombo: result.maxCombo,
        rank: result.rank,
        perfect: result.perfect,
        great: result.great,
        ok: result.ok,
        miss: result.miss,
        noFail: result.noFail,
        playedAt: Date.now(),
      };
      return {
        ...song,
        playCounts: nextPlayCounts,
        highScores: {
          ...song.highScores,
          [result.difficulty]: nextScore,
        },
      };
    }
    return {
      ...song,
      playCounts: nextPlayCounts,
    };
  });

  return { songs: updated, isNewBest };
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

export function getBestRankForSong(song: SongEntry): {
  rank: string;
  difficulty: Difficulty;
} | null {
  const rankOrder = ['SS', 'S', 'A', 'B', 'C', 'D'];
  let best: { rank: string; difficulty: Difficulty; idx: number } | null = null;
  for (const [diff, hs] of Object.entries(song.highScores)) {
    if (!hs) continue;
    const idx = rankOrder.indexOf(hs.rank);
    if (idx !== -1 && (!best || idx < best.idx)) {
      best = { rank: hs.rank, difficulty: diff as Difficulty, idx };
    }
  }
  return best ? { rank: best.rank, difficulty: best.difficulty } : null;
}
