import {
  DEFAULT_OFFICIAL_SERVER_ADDRESS,
  Difficulty,
  GameMode,
  SongEntry,
  normalizeGameMode,
} from '../types/game';
import {
  CloudLeaderboardResponse,
  CloudPlayerDetailResponse,
  CloudVideoDetailResponse,
  ServerPlayerProfile,
  isValidYouTubeId,
  resolveServerUrls,
} from './protocol';

export const MIN_CLOUD_PROGRESS = 0.5;

export interface CloudPlaySubmitPayload {
  syncKey?: string;
  playerId: string;
  playerName: string;
  playerSecret?: string;
  avatarId?: string;
  youtubeId: string;
  title: string;
  artist?: string;
  difficulty: Difficulty;
  gameMode?: GameMode;
  playSource?: 'solo' | 'multiplayer' | 'backfill';
  score: number;
  maxCombo: number;
  perfect: number;
  great: number;
  ok: number;
  miss: number;
  noFail?: boolean;
  failed?: boolean;
  progress: number;
  durationSec?: number;
  expectedNoteCount?: number;
  runToken?: string;
  playedAt?: number;
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Resolves a stable leaderboard video ID for both YouTube tracks and local/custom videos.
 */
export function resolveCloudVideoId(
  song: Pick<SongEntry, 'youtubeId' | 'title' | 'durationSec' | 'sizeBytes'>
): string {
  const rawId = String(song.youtubeId || '');
  if (rawId.startsWith('custom-')) {
    return rawId;
  }
  if (isValidYouTubeId(rawId)) {
    return rawId;
  }
  const cleanTitle = (song.title || 'custom-video').trim().toLowerCase();
  const dur = Math.round(song.durationSec || 0);
  const size = Math.round(song.sizeBytes || 0);
  const h1 = fnv1aHex(`${cleanTitle}|${dur}|${size}`);
  const h2 = fnv1aHex(`${size}|${cleanTitle}|${dur}`);
  return `custom-${h1}${h2.slice(0, 4)}`;
}

export function isCustomLeaderboardVideoId(videoId?: string | null): boolean {
  if (!videoId) return false;
  return videoId.startsWith('local-') || videoId.startsWith('custom-');
}

function resolveHttpBase(rawAddress = DEFAULT_OFFICIAL_SERVER_ADDRESS): string {
  return resolveServerUrls(rawAddress).httpBase;
}

export async function fetchCloudLeaderboard(
  rawAddress = DEFAULT_OFFICIAL_SERVER_ADDRESS,
  opts?: {
    sort?: 'rp' | 'plays' | 'accuracy' | 'score';
    videoSort?: 'plays' | 'score' | 'recent';
    search?: string;
  }
): Promise<CloudLeaderboardResponse> {
  const httpBase = resolveHttpBase(rawAddress);
  const params = new URLSearchParams();
  if (opts?.sort) params.set('sort', opts.sort);
  if (opts?.videoSort) params.set('videoSort', opts.videoSort);
  if (opts?.search) params.set('search', opts.search);

  const qs = params.toString();
  const res = await fetch(`${httpBase}/api/leaderboard${qs ? `?${qs}` : ''}`, {
    method: 'GET',
  });
  if (!res.ok) {
    throw new Error(`Leaderboard request failed (HTTP ${res.status})`);
  }
  const data = (await res.json()) as Partial<CloudLeaderboardResponse>;
  return {
    players: Array.isArray(data.players) ? data.players : [],
    videos: Array.isArray(data.videos) ? data.videos : [],
    recentPlays: Array.isArray(data.recentPlays) ? data.recentPlays : [],
    recentMatches: Array.isArray(data.recentMatches) ? data.recentMatches : [],
    stats: data.stats || {
      totalPlayers: Array.isArray(data.players) ? data.players.length : 0,
      totalVideos: Array.isArray(data.videos) ? data.videos.length : 0,
      totalPlays: 0,
    },
  };
}

export async function fetchCloudPlayerDetail(
  playerId: string,
  rawAddress = DEFAULT_OFFICIAL_SERVER_ADDRESS
): Promise<CloudPlayerDetailResponse> {
  const httpBase = resolveHttpBase(rawAddress);
  const res = await fetch(
    `${httpBase}/api/leaderboard/player?id=${encodeURIComponent(playerId)}`,
    { method: 'GET' }
  );
  if (!res.ok) {
    throw new Error(`Player detail failed (HTTP ${res.status})`);
  }
  return (await res.json()) as CloudPlayerDetailResponse;
}

export async function fetchCloudVideoDetail(
  youtubeId: string,
  rawAddress = DEFAULT_OFFICIAL_SERVER_ADDRESS
): Promise<CloudVideoDetailResponse> {
  const httpBase = resolveHttpBase(rawAddress);
  const res = await fetch(
    `${httpBase}/api/leaderboard/video?youtubeId=${encodeURIComponent(youtubeId)}`,
    { method: 'GET' }
  );
  if (!res.ok) {
    throw new Error(`Video detail failed (HTTP ${res.status})`);
  }
  return (await res.json()) as CloudVideoDetailResponse;
}

export async function requestCloudRunToken(
  opts: {
    playerId: string;
    playerSecret?: string;
    youtubeId: string;
    difficulty: Difficulty;
    durationSec?: number;
    expectedNoteCount?: number;
  },
  rawAddress = DEFAULT_OFFICIAL_SERVER_ADDRESS
): Promise<{ ok: boolean; runToken?: string; startedAt?: number }> {
  const httpBase = resolveHttpBase(rawAddress);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.playerSecret) {
    headers['X-Player-Secret'] = opts.playerSecret;
  }
  const res = await fetch(`${httpBase}/api/plays/session`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      playerId: opts.playerId,
      youtubeId: opts.youtubeId,
      difficulty: opts.difficulty,
      durationSec: opts.durationSec,
      expectedNoteCount: opts.expectedNoteCount,
    }),
  });
  if (!res.ok) {
    return { ok: false };
  }
  return (await res.json()) as { ok: boolean; runToken?: string; startedAt?: number };
}

export async function submitCloudPlay(
  payload: CloudPlaySubmitPayload,
  rawAddress = DEFAULT_OFFICIAL_SERVER_ADDRESS
): Promise<{ ok: boolean; inserted?: boolean; profile?: ServerPlayerProfile }> {
  if (!Number.isFinite(payload.progress) || payload.progress < MIN_CLOUD_PROGRESS) {
    return { ok: false };
  }
  const httpBase = resolveHttpBase(rawAddress);
  const { playerSecret, ...bodyPayload } = payload;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (playerSecret) {
    headers['X-Player-Secret'] = playerSecret;
  }
  const res = await fetch(`${httpBase}/api/plays`, {
    method: 'POST',
    headers,
    body: JSON.stringify(bodyPayload),
  });
  if (!res.ok) {
    return { ok: false };
  }
  return (await res.json()) as {
    ok: boolean;
    inserted?: boolean;
    profile?: ServerPlayerProfile;
  };
}

export function buildBackfillPlayPayloads(
  playerId: string,
  songs: SongEntry[],
  defaultGameMode: GameMode = 'normal'
): Omit<CloudPlaySubmitPayload, 'playerId' | 'playerName' | 'avatarId'>[] {
  const plays: Omit<CloudPlaySubmitPayload, 'playerId' | 'playerName' | 'avatarId'>[] = [];
  for (const song of songs) {
    const videoId = resolveCloudVideoId(song);
    const isCustom = isCustomLeaderboardVideoId(videoId);
    for (const [diff, hs] of Object.entries(song.highScores || {})) {
      if (!hs) continue;
      const difficulty = diff as Difficulty;
      const playedAt = hs.playedAt || song.addedAt || Date.now();
      const expectedNoteCount = song.beatmaps?.[difficulty]?.objects?.length;
      plays.push({
        syncKey: `bf:${playerId}:${videoId}:${difficulty}:${playedAt}:${hs.score}`,
        youtubeId: videoId,
        title: song.title || (isCustom ? 'Eigenes Video' : `YouTube (${videoId})`),
        artist: isCustom ? 'Eigenes Video' : song.artist || 'YouTube',
        difficulty,
        gameMode: normalizeGameMode(defaultGameMode),
        playSource: 'backfill',
        score: hs.score,
        maxCombo: hs.maxCombo,
        perfect: hs.perfect,
        great: hs.great,
        ok: hs.ok,
        miss: hs.miss,
        noFail: Boolean(hs.noFail),
        failed: false,
        progress: 1,
        durationSec: song.durationSec,
        expectedNoteCount:
          expectedNoteCount && expectedNoteCount > 0 ? expectedNoteCount : undefined,
        playedAt,
      });
    }
  }
  return plays;
}

export async function syncExistingPlaysToCloud(
  opts: {
    playerId: string;
    playerName: string;
    playerSecret?: string;
    avatarId?: string;
    songs: SongEntry[];
    defaultGameMode?: GameMode;
  },
  rawAddress = DEFAULT_OFFICIAL_SERVER_ADDRESS
): Promise<{
  ok: boolean;
  insertedCount: number;
  skippedCount: number;
  profile?: ServerPlayerProfile;
}> {
  const plays = buildBackfillPlayPayloads(
    opts.playerId,
    opts.songs,
    opts.defaultGameMode
  );
  if (plays.length === 0) {
    return { ok: true, insertedCount: 0, skippedCount: 0 };
  }

  const httpBase = resolveHttpBase(rawAddress);
  let insertedCount = 0;
  let skippedCount = 0;
  let latestProfile: ServerPlayerProfile | undefined;

  for (let i = 0; i < plays.length; i += 200) {
    const chunk = plays.slice(i, i + 200);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (opts.playerSecret) {
      headers['X-Player-Secret'] = opts.playerSecret;
    }
    const res = await fetch(`${httpBase}/api/sync-plays`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        playerId: opts.playerId,
        playerName: opts.playerName,
        avatarId: opts.avatarId || 'heroine',
        isBackfill: true,
        plays: chunk,
      }),
    });
    if (!res.ok) {
      throw new Error(`Sync failed (HTTP ${res.status})`);
    }
    const data = (await res.json()) as {
      ok?: boolean;
      insertedCount?: number;
      skippedCount?: number;
      profile?: ServerPlayerProfile;
    };
    insertedCount += data.insertedCount || 0;
    skippedCount += data.skippedCount || 0;
    if (data.profile) latestProfile = data.profile;
  }

  return {
    ok: true,
    insertedCount,
    skippedCount,
    profile: latestProfile,
  };
}
