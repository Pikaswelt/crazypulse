import {
  calculateAccuracy,
  calculateRank,
} from '../../server/src/anticheat.mjs';

const VALID_DIFFS = new Set(['song', 'easy', 'normal', 'hard', 'insane']);
const VALID_GAME_MODES = new Set(['normal', 'vibe', 'piano']);
const VALID_SOURCES = new Set(['solo', 'multiplayer', 'backfill']);
const YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const CUSTOM_VIDEO_ID_RE = /^(?:local|custom)-[a-zA-Z0-9_-]{4,64}$/;
export const MIN_PLAY_PROGRESS = 0.5;
const MIN_PLAY_HITS = 5;
const MIN_LIVE_COOLDOWN_MS = 8000;
const MAX_BACKFILL_CALLS_PER_PLAYER = 3;

export function isValidVideoId(id) {
  return typeof id === 'string' && (YT_ID_RE.test(id) || CUSTOM_VIDEO_ID_RE.test(id));
}

export function isCustomVideoId(id) {
  return typeof id === 'string' && CUSTOM_VIDEO_ID_RE.test(id);
}

export function getVideoThumbnailUrl(videoId) {
  return YT_ID_RE.test(videoId) ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '';
}

const RANK_ORDER = {
  SS: 6,
  S: 5,
  A: 4,
  B: 3,
  C: 2,
  D: 1,
};

const DIFF_WEIGHTS = {
  song: 1.55,
  easy: 1.0,
  normal: 1.35,
  hard: 1.75,
  insane: 2.25,
};

const GRADE_MULTIPLIERS = {
  SS: 1.25,
  S: 1.12,
  A: 1.0,
  B: 0.85,
  C: 0.7,
  D: 0.55,
};

const RANK_TIERS = [
  { id: 'unranked', label: 'Unranked', color: '#64748b', minRp: 0 },
  { id: 'bronze-1', label: 'Bronze I', color: '#b45309', minRp: 1 },
  { id: 'bronze-2', label: 'Bronze II', color: '#c26518', minRp: 140 },
  { id: 'bronze-3', label: 'Bronze III', color: '#d97706', minRp: 270 },
  { id: 'silver-1', label: 'Silver I', color: '#64748b', minRp: 420 },
  { id: 'silver-2', label: 'Silver II', color: '#475569', minRp: 600 },
  { id: 'silver-3', label: 'Silver III', color: '#334155', minRp: 800 },
  { id: 'gold-1', label: 'Gold I', color: '#ca8a04', minRp: 1020 },
  { id: 'gold-2', label: 'Gold II', color: '#eab308', minRp: 1280 },
  { id: 'gold-3', label: 'Gold III', color: '#f59e0b', minRp: 1560 },
  { id: 'platinum-1', label: 'Platinum I', color: '#0891b2', minRp: 1880 },
  { id: 'platinum-2', label: 'Platinum II', color: '#06b6d4', minRp: 2220 },
  { id: 'diamond-1', label: 'Diamond I', color: '#6366f1', minRp: 2580 },
  { id: 'diamond-2', label: 'Diamond II', color: '#7c3aed', minRp: 3000 },
  { id: 'master', label: 'Pulse Master', color: '#a855f7', minRp: 3500 },
  { id: 'legend', label: 'Legend', color: '#ec4899', minRp: 4200 },
];

export function sanitizeText(raw, maxLen, fallback = '') {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
  return cleaned || fallback;
}

export function resolveRankTier(rp) {
  const safeRp = Math.max(0, Math.floor(Number(rp) || 0));
  for (let i = RANK_TIERS.length - 1; i >= 0; i--) {
    if (safeRp >= RANK_TIERS[i].minRp) {
      return RANK_TIERS[i];
    }
  }
  return RANK_TIERS[0];
}

export function computeSinglePlayRp(difficulty, accuracy, rank, noFail, failed) {
  if (failed) return 0;
  const diffMult = DIFF_WEIGHTS[difficulty] ?? 1.0;
  const gradeMult = GRADE_MULTIPLIERS[rank] ?? 0.7;
  const noFailMult = noFail ? 0.65 : 1.0;
  const accFactor = Math.max(0.2, Math.min(1, Number(accuracy || 0) / 100));
  const raw = (45 + accFactor * 105) * diffMult * gradeMult * noFailMult;
  return Math.max(10, Math.round(raw));
}

export function computeBadges(profile) {
  const badges = [];
  if ((profile.wins || 0) >= 1) badges.push('First Win');
  if ((profile.wins || 0) >= 10) badges.push('Veteran');
  if ((profile.bestStreak || 0) >= 3) badges.push('On Fire');
  if ((profile.bestStreak || 0) >= 5) badges.push('Unstoppable');
  if ((profile.cloudRp || 0) >= 3500 || (profile.rating || 1000) >= 1150) {
    badges.push('Pulse Master');
  }
  if ((profile.avgAccuracy || 0) >= 95 && ((profile.matchesPlayed || 0) >= 3 || (profile.totalPlays || 0) >= 5)) {
    badges.push('Precision Ace');
  }
  if ((profile.totalPlays || 0) >= 25) badges.push('Rhythm Grinder');
  return badges;
}

export function validatePlaySubmission(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!isValidVideoId(raw.youtubeId) || !VALID_DIFFS.has(raw.difficulty)) return null;

  const playSource = VALID_SOURCES.has(raw.playSource) ? raw.playSource : 'solo';
  const failed = Boolean(raw.failed);
  const noFail = Boolean(raw.noFail);
  const gameMode = VALID_GAME_MODES.has(raw.gameMode) ? raw.gameMode : 'normal';

  // Progress / completion ratio (0..1). Runs only count from 50% onward!
  let progress;
  if (raw.progress === undefined || raw.progress === null) {
    // Legacy backfill highscores represent completed clears (100%)
    if (playSource === 'backfill' && !failed) {
      progress = 1;
    } else {
      return null;
    }
  } else {
    const rawProg = Number(raw.progress);
    if (!Number.isFinite(rawProg) || rawProg < MIN_PLAY_PROGRESS || rawProg > 1.001) {
      return null;
    }
    progress = Number(Math.max(0, Math.min(1, rawProg)).toFixed(4));
  }

  const nonNegInt = (v) => Math.max(0, Math.min(100000000, Math.floor(Number(v) || 0)));
  const perfect = nonNegInt(raw.perfect);
  const great = nonNegInt(raw.great);
  const ok = nonNegInt(raw.ok);
  const miss = nonNegInt(raw.miss);
  const maxCombo = nonNegInt(raw.maxCombo);
  const score = nonNegInt(raw.score);
  const hitCount = perfect + great + ok;
  const totalHits = hitCount + miss;

  if (totalHits > 15000) return null;
  if (playSource !== 'backfill' && totalHits < MIN_PLAY_HITS) return null;
  if (hitCount === 0 && score > 0) return null;
  if (hitCount === 0 && maxCombo > 0) return null;
  if (maxCombo > Math.max(totalHits * 2, hitCount * 2 + 8)) return null;

  if (raw.expectedNoteCount !== undefined) {
    const expectedNotes = Math.max(1, Math.min(12000, Math.floor(Number(raw.expectedNoteCount) || 1)));
    if (totalHits > expectedNotes + 16) return null;
    // Prevent forged 1-hit full-clear submissions on real beatmaps
    if (!failed && expectedNotes >= 20 && totalHits < Math.floor(expectedNotes * 0.35)) {
      return null;
    }
  }

  if (raw.durationSec !== undefined) {
    const durSec = Number(raw.durationSec);
    if (Number.isFinite(durSec) && durSec >= 10 && durSec <= 3600) {
      const effectiveSec = Math.max(5, durSec * progress);
      if (totalHits / effectiveSec > 32) return null;
    }
  }

  // Tightened mathematical score ceiling matching RhythmEngine circles + slider hold ticks
  const maxMult = 1 + Math.min(maxCombo, 200) / 40;
  const maxScoreCeiling = Math.ceil(
    (perfect * 300 + great * 100 + ok * 50) * maxMult + hitCount * 900 + 8000
  );
  if (score > maxScoreCeiling) return null;

  const accuracy = Number(calculateAccuracy(perfect, great, ok, miss).toFixed(2));
  const rank = calculateRank(accuracy, miss);

  const rawTs = Number(raw.playedAt);
  const now = Date.now();
  const playedAt =
    Number.isFinite(rawTs) && rawTs > 1577836800000 && rawTs <= now + 60000
      ? Math.floor(rawTs)
      : now;

  const defaultTitle = isCustomVideoId(raw.youtubeId)
    ? 'Eigenes Video'
    : `YouTube (${raw.youtubeId})`;
  const defaultArtist = isCustomVideoId(raw.youtubeId) ? 'Eigenes Video' : 'YouTube';

  return {
    syncKey: sanitizeText(raw.syncKey, 120, ''),
    youtubeId: raw.youtubeId,
    title: sanitizeText(raw.title, 120, defaultTitle),
    artist: sanitizeText(raw.artist, 80, defaultArtist),
    difficulty: raw.difficulty,
    gameMode,
    playSource,
    score,
    accuracy,
    maxCombo,
    perfect,
    great,
    ok,
    miss,
    rank,
    noFail,
    failed,
    progress,
    verified: Boolean(raw.verified),
    playedAt,
  };
}

function rowToPlayerProfile(row) {
  if (!row) return null;
  let badges = [];
  try {
    badges = JSON.parse(row.badges_json || '[]');
  } catch {
    badges = [];
  }
  const tier = resolveRankTier(row.cloud_rp);
  return {
    id: row.player_id,
    name: row.name,
    avatarId: row.avatar_id || 'heroine',
    rating: Number(row.rating ?? 1000),
    cloudRp: Number(row.cloud_rp ?? 0),
    tierLabel: row.tier_label || tier.label,
    tierColor: row.tier_color || tier.color,
    wins: Number(row.wins ?? 0),
    losses: Number(row.losses ?? 0),
    draws: Number(row.draws ?? 0),
    streak: Number(row.streak ?? 0),
    bestStreak: Number(row.best_streak ?? 0),
    totalScore: Number(row.total_score ?? 0),
    bestScore: Number(row.best_score ?? 0),
    avgAccuracy: Number(row.avg_accuracy ?? 0),
    accuracySamples: Number(row.accuracy_samples ?? 0),
    bestRank: row.best_rank || '',
    matchesPlayed: Number(row.matches_played ?? 0),
    totalPlays: Number(row.total_plays ?? 0),
    uniqueVideos: Number(row.unique_videos ?? 0),
    lastPlayedAt: Number(row.last_played_at ?? 0),
    topVideoId: row.top_video_id || '',
    topVideoTitle: row.top_video_title || '',
    badges,
  };
}

export class CloudLeaderboardStore {
  constructor(sql) {
    this.sql = sql;
    this.initSchema();
  }

  initSchema() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS player_profiles (
        player_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        avatar_id TEXT NOT NULL DEFAULT 'heroine',
        rating INTEGER NOT NULL DEFAULT 1000,
        cloud_rp INTEGER NOT NULL DEFAULT 0,
        tier_label TEXT NOT NULL DEFAULT 'Unranked',
        tier_color TEXT NOT NULL DEFAULT '#64748b',
        wins INTEGER NOT NULL DEFAULT 0,
        losses INTEGER NOT NULL DEFAULT 0,
        draws INTEGER NOT NULL DEFAULT 0,
        streak INTEGER NOT NULL DEFAULT 0,
        best_streak INTEGER NOT NULL DEFAULT 0,
        total_score INTEGER NOT NULL DEFAULT 0,
        best_score INTEGER NOT NULL DEFAULT 0,
        avg_accuracy REAL NOT NULL DEFAULT 0,
        accuracy_samples INTEGER NOT NULL DEFAULT 0,
        best_rank TEXT NOT NULL DEFAULT '',
        matches_played INTEGER NOT NULL DEFAULT 0,
        total_plays INTEGER NOT NULL DEFAULT 0,
        unique_videos INTEGER NOT NULL DEFAULT 0,
        last_played_at INTEGER NOT NULL DEFAULT 0,
        top_video_id TEXT NOT NULL DEFAULT '',
        top_video_title TEXT NOT NULL DEFAULT '',
        badges_json TEXT NOT NULL DEFAULT '[]',
        secret_hash TEXT NOT NULL DEFAULT '',
        backfill_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS play_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sync_key TEXT UNIQUE,
        player_id TEXT NOT NULL,
        player_name TEXT NOT NULL,
        avatar_id TEXT NOT NULL DEFAULT 'heroine',
        youtube_id TEXT NOT NULL,
        title TEXT NOT NULL,
        artist TEXT NOT NULL DEFAULT 'YouTube',
        difficulty TEXT NOT NULL,
        game_mode TEXT NOT NULL DEFAULT 'normal',
        play_source TEXT NOT NULL DEFAULT 'solo',
        score INTEGER NOT NULL,
        accuracy REAL NOT NULL,
        max_combo INTEGER NOT NULL DEFAULT 0,
        perfect INTEGER NOT NULL DEFAULT 0,
        great INTEGER NOT NULL DEFAULT 0,
        ok INTEGER NOT NULL DEFAULT 0,
        miss INTEGER NOT NULL DEFAULT 0,
        rank TEXT NOT NULL,
        no_fail INTEGER NOT NULL DEFAULT 0,
        failed INTEGER NOT NULL DEFAULT 0,
        progress REAL NOT NULL DEFAULT 1,
        verified INTEGER NOT NULL DEFAULT 0,
        played_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_play_history_player ON play_history(player_id, played_at DESC);
      CREATE INDEX IF NOT EXISTS idx_play_history_video ON play_history(youtube_id, score DESC);
      CREATE INDEX IF NOT EXISTS idx_play_history_time ON play_history(played_at DESC);

      CREATE TABLE IF NOT EXISTS user_video_stats (
        player_id TEXT NOT NULL,
        youtube_id TEXT NOT NULL,
        difficulty TEXT NOT NULL,
        player_name TEXT NOT NULL,
        avatar_id TEXT NOT NULL DEFAULT 'heroine',
        title TEXT NOT NULL,
        artist TEXT NOT NULL DEFAULT 'YouTube',
        game_mode TEXT NOT NULL DEFAULT 'normal',
        play_count INTEGER NOT NULL DEFAULT 0,
        clear_count INTEGER NOT NULL DEFAULT 0,
        best_score INTEGER NOT NULL DEFAULT 0,
        best_accuracy REAL NOT NULL DEFAULT 0,
        best_max_combo INTEGER NOT NULL DEFAULT 0,
        best_rank TEXT NOT NULL DEFAULT 'D',
        best_no_fail INTEGER NOT NULL DEFAULT 0,
        best_failed INTEGER NOT NULL DEFAULT 0,
        best_progress REAL NOT NULL DEFAULT 1,
        best_rp INTEGER NOT NULL DEFAULT 0,
        acc_sum REAL NOT NULL DEFAULT 0,
        last_played_at INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (player_id, youtube_id, difficulty)
      );
      CREATE INDEX IF NOT EXISTS idx_uvs_player ON user_video_stats(player_id, best_rp DESC, best_score DESC);
      CREATE INDEX IF NOT EXISTS idx_uvs_video ON user_video_stats(youtube_id, best_score DESC);

      CREATE TABLE IF NOT EXISTS video_stats (
        youtube_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        artist TEXT NOT NULL DEFAULT 'YouTube',
        play_count INTEGER NOT NULL DEFAULT 0,
        clear_count INTEGER NOT NULL DEFAULT 0,
        best_score INTEGER NOT NULL DEFAULT 0,
        best_accuracy REAL NOT NULL DEFAULT 0,
        best_rank TEXT NOT NULL DEFAULT 'D',
        best_difficulty TEXT NOT NULL DEFAULT 'normal',
        best_player_id TEXT NOT NULL DEFAULT '',
        best_player_name TEXT NOT NULL DEFAULT '',
        acc_sum REAL NOT NULL DEFAULT 0,
        last_played_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_vs_plays ON video_stats(play_count DESC, best_score DESC);

      CREATE TABLE IF NOT EXISTS used_run_tokens (
        token_hash TEXT PRIMARY KEY,
        player_id TEXT NOT NULL,
        used_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_used_tokens_time ON used_run_tokens(used_at);
    `);

    // Safe additive migrations for existing live DO SQLite databases
    const migrations = [
      `ALTER TABLE player_profiles ADD COLUMN secret_hash TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE player_profiles ADD COLUMN backfill_count INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE play_history ADD COLUMN progress REAL NOT NULL DEFAULT 1`,
      `ALTER TABLE play_history ADD COLUMN verified INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE user_video_stats ADD COLUMN best_progress REAL NOT NULL DEFAULT 1`,
    ];
    for (const stmt of migrations) {
      try {
        this.sql.exec(stmt);
      } catch {
        // Column already exists
      }
    }
  }

  verifyOrBindPlayerSecret(playerId, secretHash) {
    const cleanId = sanitizeText(playerId, 48, '');
    const cleanHash = sanitizeText(secretHash, 128, '');
    if (!cleanId) return false;
    const row = this.sql
      .exec('SELECT secret_hash FROM player_profiles WHERE player_id = ?', cleanId)
      .toArray()[0];
    if (!row) {
      // Profile not created yet; will be bound upon creation
      return true;
    }
    if (!row.secret_hash) {
      if (cleanHash) {
        this.sql.exec(
          'UPDATE player_profiles SET secret_hash = ? WHERE player_id = ?',
          cleanHash,
          cleanId
        );
      }
      return true;
    }
    return Boolean(cleanHash) && row.secret_hash === cleanHash;
  }

  bindPlayerSecretIfUnset(playerId, secretHash) {
    const cleanId = sanitizeText(playerId, 48, '');
    const cleanHash = sanitizeText(secretHash, 128, '');
    if (!cleanId || !cleanHash) return;
    this.sql.exec(
      `UPDATE player_profiles SET secret_hash = ? WHERE player_id = ? AND (secret_hash IS NULL OR secret_hash = '')`,
      cleanHash,
      cleanId
    );
  }

  consumeRunToken(tokenHash, playerId) {
    const cleanToken = sanitizeText(tokenHash, 128, '');
    const cleanId = sanitizeText(playerId, 48, '');
    if (!cleanToken || !cleanId) return false;
    const exists = this.sql
      .exec('SELECT token_hash FROM used_run_tokens WHERE token_hash = ? LIMIT 1', cleanToken)
      .toArray();
    if (exists.length > 0) return false;
    const now = Date.now();
    this.sql.exec(
      'INSERT INTO used_run_tokens (token_hash, player_id, used_at) VALUES (?, ?, ?)',
      cleanToken,
      cleanId,
      now
    );
    // Prune tokens older than 24h to keep table compact
    this.sql.exec('DELETE FROM used_run_tokens WHERE used_at < ?', now - 24 * 60 * 60 * 1000);
    return true;
  }

  checkLivePlayCooldown(playerId) {
    const cleanId = sanitizeText(playerId, 48, '');
    if (!cleanId) return false;
    const row = this.sql
      .exec(
        `SELECT played_at FROM play_history
         WHERE player_id = ? AND play_source != 'backfill'
         ORDER BY id DESC LIMIT 1`,
        cleanId
      )
      .toArray()[0];
    if (!row) return true;
    return Date.now() - Number(row.played_at || 0) >= MIN_LIVE_COOLDOWN_MS;
  }

  migrateLegacyKv(playersMap, songScoresMap) {
    const existingCount = this.sql.exec('SELECT COUNT(*) AS cnt FROM player_profiles').one().cnt;
    if (existingCount > 0) return false;

    let migrated = false;
    if (playersMap && typeof playersMap === 'object') {
      for (const p of Object.values(playersMap)) {
        if (!p || !p.id) continue;
        migrated = true;
        const prof = this.getOrCreateProfile(p.id, p.name || 'PulsePlayer', p.avatarId || 'heroine');
        prof.rating = Number(p.rating ?? 1000);
        prof.wins = Number(p.wins ?? 0);
        prof.losses = Number(p.losses ?? 0);
        prof.draws = Number(p.draws ?? 0);
        prof.streak = Number(p.streak ?? 0);
        prof.bestStreak = Number(p.bestStreak ?? 0);
        prof.totalScore = Number(p.totalScore ?? 0);
        prof.avgAccuracy = Number(p.avgAccuracy ?? 0);
        prof.accuracySamples = Number(p.accuracySamples ?? 0);
        prof.matchesPlayed = Number(p.matchesPlayed ?? 0);
        prof.badges = Array.isArray(p.badges) ? p.badges : [];
        this.saveProfile(prof);
      }
    }

    if (songScoresMap && typeof songScoresMap === 'object') {
      for (const entries of Object.values(songScoresMap)) {
        if (!Array.isArray(entries)) continue;
        for (const s of entries) {
          if (!s || !isValidVideoId(s.youtubeId) || !VALID_DIFFS.has(s.difficulty)) continue;
          migrated = true;
          this.insertPlayInternal({
            syncKey: `legacy:${s.playerId}:${s.youtubeId}:${s.difficulty}:${s.playedAt || 0}:${s.score || 0}`,
            playerId: sanitizeText(s.playerId, 48, 'cp-legacy'),
            playerName: sanitizeText(s.playerName, 20, 'PulsePlayer'),
            avatarId: 'heroine',
            youtubeId: s.youtubeId,
            title: sanitizeText(s.title, 120, 'Track'),
            artist: 'YouTube',
            difficulty: s.difficulty,
            gameMode: 'normal',
            playSource: s.mode === 'solo' ? 'solo' : 'multiplayer',
            score: Math.max(0, Math.floor(Number(s.score) || 0)),
            accuracy: Math.max(0, Math.min(100, Number(s.accuracy) || 0)),
            maxCombo: Math.max(0, Math.floor(Number(s.maxCombo) || 0)),
            perfect: 0,
            great: 0,
            ok: 0,
            miss: 0,
            rank: RANK_ORDER[s.rank] ? s.rank : 'D',
            noFail: false,
            failed: false,
            playedAt: Number(s.playedAt) || Date.now(),
          });
        }
      }
      // Recompute aggregates for all migrated players
      const ids = this.sql.exec('SELECT player_id FROM player_profiles').toArray();
      for (const r of ids) {
        this.recomputePlayerAggregate(r.player_id);
      }
    }

    return migrated;
  }

  getOrCreateProfile(playerId, name = null, avatarId = null) {
    const cleanId = sanitizeText(playerId, 48, '');
    if (!cleanId) return null;
    const hasName = typeof name === 'string' && name.trim().length > 0;
    const hasAvatar = typeof avatarId === 'string' && avatarId.trim().length > 0;
    const cleanName = hasName ? sanitizeText(name, 20, 'PulsePlayer') : 'PulsePlayer';
    const cleanAvatar = hasAvatar ? sanitizeText(avatarId, 32, 'heroine') : 'heroine';

    const row = this.sql
      .exec('SELECT * FROM player_profiles WHERE player_id = ?', cleanId)
      .toArray()[0];

    if (!row) {
      this.sql.exec(
        `INSERT INTO player_profiles (player_id, name, avatar_id) VALUES (?, ?, ?)`,
        cleanId,
        cleanName,
        cleanAvatar
      );
      return rowToPlayerProfile(
        this.sql.exec('SELECT * FROM player_profiles WHERE player_id = ?', cleanId).one()
      );
    }

    const shouldUpdateName = hasName && row.name !== cleanName;
    const shouldUpdateAvatar = hasAvatar && row.avatar_id !== cleanAvatar;
    if (shouldUpdateName || shouldUpdateAvatar) {
      const nextName = shouldUpdateName ? cleanName : row.name;
      const nextAvatar = shouldUpdateAvatar ? cleanAvatar : row.avatar_id;
      this.sql.exec(
        `UPDATE player_profiles SET name = ?, avatar_id = ? WHERE player_id = ?`,
        nextName,
        nextAvatar,
        cleanId
      );
      this.sql.exec(
        `UPDATE user_video_stats SET player_name = ?, avatar_id = ? WHERE player_id = ?`,
        nextName,
        nextAvatar,
        cleanId
      );
      return rowToPlayerProfile(
        this.sql.exec('SELECT * FROM player_profiles WHERE player_id = ?', cleanId).one()
      );
    }

    return rowToPlayerProfile(row);
  }

  saveProfile(profile) {
    const tier = resolveRankTier(profile.cloudRp);
    const badges = computeBadges(profile);
    profile.tierLabel = tier.label;
    profile.tierColor = tier.color;
    profile.badges = badges;

    this.sql.exec(
      `UPDATE player_profiles SET
        name = ?, avatar_id = ?, rating = ?, cloud_rp = ?, tier_label = ?, tier_color = ?,
        wins = ?, losses = ?, draws = ?, streak = ?, best_streak = ?,
        total_score = ?, best_score = ?, avg_accuracy = ?, accuracy_samples = ?,
        best_rank = ?, matches_played = ?, total_plays = ?, unique_videos = ?,
        last_played_at = ?, top_video_id = ?, top_video_title = ?, badges_json = ?
       WHERE player_id = ?`,
      profile.name,
      profile.avatarId || 'heroine',
      Math.round(profile.rating ?? 1000),
      Math.round(profile.cloudRp ?? 0),
      tier.label,
      tier.color,
      profile.wins ?? 0,
      profile.losses ?? 0,
      profile.draws ?? 0,
      profile.streak ?? 0,
      profile.bestStreak ?? 0,
      profile.totalScore ?? 0,
      profile.bestScore ?? 0,
      Number((profile.avgAccuracy ?? 0).toFixed(2)),
      profile.accuracySamples ?? 0,
      profile.bestRank || '',
      profile.matchesPlayed ?? 0,
      profile.totalPlays ?? 0,
      profile.uniqueVideos ?? 0,
      profile.lastPlayedAt ?? 0,
      profile.topVideoId || '',
      profile.topVideoTitle || '',
      JSON.stringify(badges),
      profile.id
    );
    return profile;
  }

  insertPlayInternal(entry) {
    if (entry.syncKey) {
      const exists = this.sql
        .exec('SELECT id FROM play_history WHERE sync_key = ? LIMIT 1', entry.syncKey)
        .toArray();
      if (exists.length > 0) {
        return { inserted: false };
      }
    }

    this.getOrCreateProfile(entry.playerId, entry.playerName, entry.avatarId);

    this.sql.exec(
      `INSERT INTO play_history (
        sync_key, player_id, player_name, avatar_id, youtube_id, title, artist,
        difficulty, game_mode, play_source, score, accuracy, max_combo,
        perfect, great, ok, miss, rank, no_fail, failed, progress, verified, played_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      entry.syncKey || null,
      entry.playerId,
      entry.playerName,
      entry.avatarId,
      entry.youtubeId,
      entry.title,
      entry.artist,
      entry.difficulty,
      entry.gameMode,
      entry.playSource,
      entry.score,
      entry.accuracy,
      entry.maxCombo,
      entry.perfect,
      entry.great,
      entry.ok,
      entry.miss,
      entry.rank,
      entry.noFail ? 1 : 0,
      entry.failed ? 1 : 0,
      entry.progress ?? 1,
      entry.verified ? 1 : 0,
      entry.playedAt
    );

    const playRp = computeSinglePlayRp(
      entry.difficulty,
      entry.accuracy,
      entry.rank,
      entry.noFail,
      entry.failed
    );

    const prevUvs = this.sql
      .exec(
        'SELECT * FROM user_video_stats WHERE player_id = ? AND youtube_id = ? AND difficulty = ?',
        entry.playerId,
        entry.youtubeId,
        entry.difficulty
      )
      .toArray()[0];

    if (!prevUvs) {
      this.sql.exec(
        `INSERT INTO user_video_stats (
          player_id, youtube_id, difficulty, player_name, avatar_id, title, artist, game_mode,
          play_count, clear_count, best_score, best_accuracy, best_max_combo, best_rank,
          best_no_fail, best_failed, best_progress, best_rp, acc_sum, last_played_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        entry.playerId,
        entry.youtubeId,
        entry.difficulty,
        entry.playerName,
        entry.avatarId,
        entry.title,
        entry.artist,
        entry.gameMode,
        entry.failed ? 0 : 1,
        entry.score,
        entry.accuracy,
        entry.maxCombo,
        entry.rank,
        entry.noFail ? 1 : 0,
        entry.failed ? 1 : 0,
        entry.progress ?? 1,
        playRp,
        entry.accuracy,
        entry.playedAt
      );
    } else {
      const prevWasFail = Boolean(prevUvs.best_failed);
      const prevProg = Number(prevUvs.best_progress ?? (prevWasFail ? 0.5 : 1));
      const curProg = Number(entry.progress ?? (entry.failed ? 0.5 : 1));
      const isBetterRun =
        (!entry.failed && prevWasFail) ||
        (!entry.failed && !prevWasFail && entry.score > prevUvs.best_score) ||
        (entry.failed &&
          prevWasFail &&
          (curProg > prevProg + 0.005 ||
            (Math.abs(curProg - prevProg) <= 0.005 && entry.score > prevUvs.best_score)));

      const nextBestScore = isBetterRun ? entry.score : prevUvs.best_score;
      const nextBestAcc = isBetterRun ? entry.accuracy : Math.max(prevUvs.best_accuracy, entry.failed ? 0 : entry.accuracy);
      const nextBestCombo = Math.max(prevUvs.best_max_combo, entry.maxCombo);
      const nextBestRank =
        !entry.failed &&
        (prevWasFail || (RANK_ORDER[entry.rank] || 0) > (RANK_ORDER[prevUvs.best_rank] || 0))
          ? entry.rank
          : prevUvs.best_rank;
      const nextBestNoFail = isBetterRun ? (entry.noFail ? 1 : 0) : prevUvs.best_no_fail;
      const nextBestFailed = prevWasFail && entry.failed ? 1 : 0;
      const nextBestProgress = Math.max(prevProg, curProg);
      const nextBestRp = Math.max(prevUvs.best_rp, playRp);

      this.sql.exec(
        `UPDATE user_video_stats SET
          player_name = ?, avatar_id = ?, title = ?, artist = ?, game_mode = ?,
          play_count = play_count + 1,
          clear_count = clear_count + ?,
          best_score = ?, best_accuracy = ?, best_max_combo = ?, best_rank = ?,
          best_no_fail = ?, best_failed = ?, best_progress = ?, best_rp = ?,
          acc_sum = acc_sum + ?,
          last_played_at = ?
         WHERE player_id = ? AND youtube_id = ? AND difficulty = ?`,
        entry.playerName,
        entry.avatarId,
        entry.title,
        entry.artist,
        isBetterRun ? entry.gameMode : prevUvs.game_mode,
        entry.failed ? 0 : 1,
        nextBestScore,
        nextBestAcc,
        nextBestCombo,
        nextBestRank,
        nextBestNoFail,
        nextBestFailed,
        nextBestProgress,
        nextBestRp,
        entry.accuracy,
        Math.max(prevUvs.last_played_at, entry.playedAt),
        entry.playerId,
        entry.youtubeId,
        entry.difficulty
      );
    }

    const prevVs = this.sql
      .exec('SELECT * FROM video_stats WHERE youtube_id = ?', entry.youtubeId)
      .toArray()[0];

    if (!prevVs) {
      this.sql.exec(
        `INSERT INTO video_stats (
          youtube_id, title, artist, play_count, clear_count, best_score, best_accuracy,
          best_rank, best_difficulty, best_player_id, best_player_name, acc_sum, last_played_at
        ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        entry.youtubeId,
        entry.title,
        entry.artist,
        entry.failed ? 0 : 1,
        entry.score,
        entry.accuracy,
        entry.rank,
        entry.difficulty,
        entry.playerId,
        entry.playerName,
        entry.accuracy,
        entry.playedAt
      );
    } else {
      const beatsVideo =
        !entry.failed && (entry.score > prevVs.best_score || prevVs.clear_count === 0);
      this.sql.exec(
        `UPDATE video_stats SET
          title = ?, artist = ?,
          play_count = play_count + 1,
          clear_count = clear_count + ?,
          best_score = ?, best_accuracy = ?, best_rank = ?,
          best_difficulty = ?, best_player_id = ?, best_player_name = ?,
          acc_sum = acc_sum + ?,
          last_played_at = ?
         WHERE youtube_id = ?`,
        entry.title,
        entry.artist,
        entry.failed ? 0 : 1,
        beatsVideo ? entry.score : prevVs.best_score,
        beatsVideo ? entry.accuracy : prevVs.best_accuracy,
        beatsVideo ? entry.rank : prevVs.best_rank,
        beatsVideo ? entry.difficulty : prevVs.best_difficulty,
        beatsVideo ? entry.playerId : prevVs.best_player_id,
        beatsVideo ? entry.playerName : prevVs.best_player_name,
        entry.accuracy,
        Math.max(prevVs.last_played_at, entry.playedAt),
        entry.youtubeId
      );
    }

    return { inserted: true };
  }

  recomputePlayerAggregate(playerId) {
    const profile = this.getOrCreateProfile(playerId);
    if (!profile) return null;

    const uvsRows = this.sql
      .exec(
        `SELECT youtube_id, title, best_score, best_accuracy, best_rank, best_rp, play_count, acc_sum, last_played_at
         FROM user_video_stats
         WHERE player_id = ?
         ORDER BY best_rp DESC, best_score DESC`,
        playerId
      )
      .toArray();

    let totalPlays = 0;
    let totalBestScore = 0;
    let bestScore = 0;
    let accSum = 0;
    let bestRank = '';
    let lastPlayedAt = 0;
    const uniqueYt = new Set();
    const rpList = [];

    for (const r of uvsRows) {
      totalPlays += r.play_count;
      totalBestScore += r.best_score;
      if (r.best_score > bestScore) bestScore = r.best_score;
      accSum += r.acc_sum;
      uniqueYt.add(r.youtube_id);
      if (r.best_rp > 0) rpList.push(r.best_rp);
      if ((RANK_ORDER[r.best_rank] || 0) > (RANK_ORDER[bestRank] || 0)) {
        bestRank = r.best_rank;
      }
      if (r.last_played_at > lastPlayedAt) {
        lastPlayedAt = r.last_played_at;
      }
    }

    rpList.sort((a, b) => b - a);
    let weightedRp = 0;
    for (let i = 0; i < rpList.length; i++) {
      weightedRp += rpList[i] * Math.pow(0.94, i);
    }
    const mpBonus = Math.max(0, (profile.rating || 1000) - 1000);
    const cloudRp = Math.round(weightedRp + mpBonus);

    const avgAccuracy = totalPlays > 0 ? Number((accSum / totalPlays).toFixed(2)) : profile.avgAccuracy;
    const topRow = uvsRows[0];

    profile.cloudRp = cloudRp;
    profile.totalPlays = totalPlays;
    profile.uniqueVideos = uniqueYt.size;
    profile.totalScore = Math.max(profile.totalScore, totalBestScore);
    profile.bestScore = bestScore;
    profile.avgAccuracy = avgAccuracy;
    profile.accuracySamples = totalPlays;
    profile.bestRank = bestRank;
    profile.lastPlayedAt = lastPlayedAt;
    profile.topVideoId = topRow?.youtube_id || '';
    profile.topVideoTitle = topRow?.title || '';

    return this.saveProfile(profile);
  }

  recordPlay(rawEntry, opts = {}) {
    const validated = validatePlaySubmission(rawEntry);
    if (!validated) return { ok: false, inserted: false, reason: 'invalid_play' };
    const playerId = sanitizeText(rawEntry.playerId, 48, '');
    if (!playerId) return { ok: false, inserted: false, reason: 'invalid_player' };
    if (opts.secretHash && !this.verifyOrBindPlayerSecret(playerId, opts.secretHash)) {
      return { ok: false, inserted: false, forbidden: true, reason: 'secret_mismatch' };
    }
    const playerName = sanitizeText(rawEntry.playerName, 20, 'PulsePlayer');
    const avatarId = sanitizeText(rawEntry.avatarId, 32, 'heroine');

    const res = this.insertPlayInternal({
      ...validated,
      verified: Boolean(opts.verified ?? validated.verified),
      playerId,
      playerName,
      avatarId,
    });
    if (opts.secretHash) {
      this.bindPlayerSecretIfUnset(playerId, opts.secretHash);
    }
    const profile = this.recomputePlayerAggregate(playerId);
    return { ok: true, inserted: res.inserted, profile };
  }

  recordPlaysBatch(rawPlayerId, rawPlayerName, rawAvatarId, playsList, isBackfill = false, secretHash = '') {
    const playerId = sanitizeText(rawPlayerId, 48, '');
    if (!playerId || !Array.isArray(playsList)) return null;
    if (secretHash && !this.verifyOrBindPlayerSecret(playerId, secretHash)) {
      return { forbidden: true };
    }
    const playerName = sanitizeText(rawPlayerName, 20, 'PulsePlayer');
    const avatarId = sanitizeText(rawAvatarId, 32, 'heroine');

    this.getOrCreateProfile(playerId, playerName, avatarId);
    if (secretHash) {
      this.bindPlayerSecretIfUnset(playerId, secretHash);
    }

    if (isBackfill) {
      const bfRow = this.sql
        .exec('SELECT backfill_count FROM player_profiles WHERE player_id = ?', playerId)
        .toArray()[0];
      if (bfRow && Number(bfRow.backfill_count || 0) >= MAX_BACKFILL_CALLS_PER_PLAYER) {
        return { insertedCount: 0, skippedCount: playsList.length, profile: this.recomputePlayerAggregate(playerId) };
      }
      this.sql.exec(
        'UPDATE player_profiles SET backfill_count = backfill_count + 1 WHERE player_id = ?',
        playerId
      );
    }

    let insertedCount = 0;
    let skippedCount = 0;

    for (const raw of playsList.slice(0, 200)) {
      const validated = validatePlaySubmission({
        ...raw,
        playSource: isBackfill ? 'backfill' : raw?.playSource || 'solo',
      });
      if (!validated) {
        skippedCount += 1;
        continue;
      }
      const syncKey =
        validated.syncKey ||
        `bf:${playerId}:${validated.youtubeId}:${validated.difficulty}:${validated.playedAt}:${validated.score}`;

      const res = this.insertPlayInternal({
        ...validated,
        syncKey,
        playerId,
        playerName,
        avatarId,
      });
      if (res.inserted) {
        insertedCount += 1;
      } else {
        skippedCount += 1;
      }
    }

    const profile = this.recomputePlayerAggregate(playerId);
    return { insertedCount, skippedCount, profile };
  }

  getGlobalPlayers(limit = 50, sortBy = 'rp') {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 50)));
    let orderSql = 'cloud_rp DESC, rating DESC, total_plays DESC, avg_accuracy DESC';
    if (sortBy === 'plays') {
      orderSql = 'total_plays DESC, cloud_rp DESC, avg_accuracy DESC';
    } else if (sortBy === 'accuracy') {
      orderSql = 'avg_accuracy DESC, cloud_rp DESC, total_plays DESC';
    } else if (sortBy === 'score') {
      orderSql = 'total_score DESC, cloud_rp DESC';
    }

    const rows = this.sql
      .exec(
        `SELECT * FROM player_profiles
         WHERE total_plays > 0 OR matches_played > 0
         ORDER BY ${orderSql}
         LIMIT ?`,
        safeLimit
      )
      .toArray();
    return rows.map(rowToPlayerProfile);
  }

  getVideoLeaderboard(limit = 60, sortBy = 'plays', search = '') {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 60)));
    let orderSql = 'v.play_count DESC, v.best_score DESC';
    if (sortBy === 'score') {
      orderSql = 'v.best_score DESC, v.play_count DESC';
    } else if (sortBy === 'recent') {
      orderSql = 'v.last_played_at DESC, v.play_count DESC';
    }

    const cleanSearch = sanitizeText(search, 60, '').toLowerCase();
    const whereSql = cleanSearch
      ? 'WHERE LOWER(v.title) LIKE ? OR LOWER(v.artist) LIKE ? OR LOWER(v.best_player_name) LIKE ?'
      : '';
    const params = cleanSearch
      ? [`%${cleanSearch}%`, `%${cleanSearch}%`, `%${cleanSearch}%`, safeLimit]
      : [safeLimit];

    const rows = this.sql
      .exec(
        `SELECT v.*,
          (SELECT COUNT(DISTINCT u.player_id) FROM user_video_stats u WHERE u.youtube_id = v.youtube_id) AS unique_players
         FROM video_stats v
         ${whereSql}
         ORDER BY ${orderSql}
         LIMIT ?`,
        ...params
      )
      .toArray();

    return rows.map((r) => ({
      youtubeId: r.youtube_id,
      isCustom: isCustomVideoId(r.youtube_id),
      title: r.title,
      artist: r.artist,
      thumbnailUrl: getVideoThumbnailUrl(r.youtube_id),
      playCount: Number(r.play_count || 0),
      clearCount: Number(r.clear_count || 0),
      uniquePlayers: Number(r.unique_players || 0),
      bestScore: Number(r.best_score || 0),
      bestAccuracy: Number(r.best_accuracy || 0),
      bestRank: r.best_rank || 'D',
      bestDifficulty: r.best_difficulty || 'normal',
      bestPlayerId: r.best_player_id || '',
      bestPlayerName: r.best_player_name || '',
      avgAccuracy: r.play_count > 0 ? Number((r.acc_sum / r.play_count).toFixed(2)) : 0,
      lastPlayedAt: Number(r.last_played_at || 0),
    }));
  }

  getRecentPlays(limit = 40) {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 40)));
    const rows = this.sql
      .exec(
        `SELECT * FROM play_history ORDER BY played_at DESC, id DESC LIMIT ?`,
        safeLimit
      )
      .toArray();
    return rows.map((r) => ({
      id: r.id,
      playerId: r.player_id,
      playerName: r.player_name,
      avatarId: r.avatar_id || 'heroine',
      youtubeId: r.youtube_id,
      isCustom: isCustomVideoId(r.youtube_id),
      title: r.title,
      artist: r.artist,
      thumbnailUrl: getVideoThumbnailUrl(r.youtube_id),
      difficulty: r.difficulty,
      gameMode: r.game_mode || 'normal',
      playSource: r.play_source || 'solo',
      score: Number(r.score || 0),
      accuracy: Number(r.accuracy || 0),
      maxCombo: Number(r.max_combo || 0),
      perfect: Number(r.perfect || 0),
      great: Number(r.great || 0),
      ok: Number(r.ok || 0),
      miss: Number(r.miss || 0),
      rank: r.rank || 'D',
      noFail: Boolean(r.no_fail),
      failed: Boolean(r.failed),
      progress: Number(r.progress ?? 1),
      verified: Boolean(r.verified),
      playedAt: Number(r.played_at || 0),
    }));
  }

  getSongLeaderboard(ytId, diff, limit = 25) {
    const rows = this.sql
      .exec(
        `SELECT * FROM user_video_stats
         WHERE youtube_id = ? AND difficulty = ?
         ORDER BY best_failed ASC, best_score DESC, best_progress DESC, best_accuracy DESC
         LIMIT ?`,
        ytId,
        diff,
        limit
      )
      .toArray();
    return rows.map((r) => ({
      playerId: r.player_id,
      playerName: r.player_name,
      avatarId: r.avatar_id || 'heroine',
      youtubeId: r.youtube_id,
      title: r.title,
      difficulty: r.difficulty,
      gameMode: r.game_mode || 'normal',
      playCount: Number(r.play_count || 0),
      clearCount: Number(r.clear_count || 0),
      score: Number(r.best_score || 0),
      accuracy: Number(r.best_accuracy || 0),
      maxCombo: Number(r.best_max_combo || 0),
      rank: r.best_rank || 'D',
      bestProgress: Number(r.best_progress ?? 1),
      avgAccuracy: r.play_count > 0 ? Number((r.acc_sum / r.play_count).toFixed(2)) : 0,
      playedAt: Number(r.last_played_at || 0),
    }));
  }

  getPlayerDetail(playerId) {
    const cleanId = sanitizeText(playerId, 48, '');
    if (!cleanId) return null;
    const row = this.sql
      .exec('SELECT * FROM player_profiles WHERE player_id = ?', cleanId)
      .toArray()[0];
    if (!row) return null;

    const videos = this.sql
      .exec(
        `SELECT * FROM user_video_stats
         WHERE player_id = ?
         ORDER BY best_rp DESC, best_score DESC, play_count DESC`,
        cleanId
      )
      .toArray()
      .map((r) => ({
        playerId: r.player_id,
        playerName: r.player_name,
        avatarId: r.avatar_id || 'heroine',
        youtubeId: r.youtube_id,
        isCustom: isCustomVideoId(r.youtube_id),
        title: r.title,
        artist: r.artist,
        thumbnailUrl: getVideoThumbnailUrl(r.youtube_id),
        difficulty: r.difficulty,
        gameMode: r.game_mode || 'normal',
        playCount: Number(r.play_count || 0),
        clearCount: Number(r.clear_count || 0),
        bestScore: Number(r.best_score || 0),
        bestAccuracy: Number(r.best_accuracy || 0),
        avgAccuracy: r.play_count > 0 ? Number((r.acc_sum / r.play_count).toFixed(2)) : 0,
        bestMaxCombo: Number(r.best_max_combo || 0),
        bestRank: r.best_rank || 'D',
        bestRp: Number(r.best_rp || 0),
        noFail: Boolean(r.best_no_fail),
        failed: Boolean(r.best_failed),
        bestProgress: Number(r.best_progress ?? 1),
        lastPlayedAt: Number(r.last_played_at || 0),
      }));

    const recentPlays = this.sql
      .exec(
        `SELECT * FROM play_history WHERE player_id = ? ORDER BY played_at DESC, id DESC LIMIT 25`,
        cleanId
      )
      .toArray()
      .map((r) => ({
        id: r.id,
        playerId: r.player_id,
        playerName: r.player_name,
        avatarId: r.avatar_id || 'heroine',
        youtubeId: r.youtube_id,
        isCustom: isCustomVideoId(r.youtube_id),
        title: r.title,
        artist: r.artist,
        thumbnailUrl: getVideoThumbnailUrl(r.youtube_id),
        difficulty: r.difficulty,
        gameMode: r.game_mode || 'normal',
        playSource: r.play_source || 'solo',
        score: Number(r.score || 0),
        accuracy: Number(r.accuracy || 0),
        maxCombo: Number(r.max_combo || 0),
        perfect: Number(r.perfect || 0),
        great: Number(r.great || 0),
        ok: Number(r.ok || 0),
        miss: Number(r.miss || 0),
        rank: r.rank || 'D',
        noFail: Boolean(r.no_fail),
        failed: Boolean(r.failed),
        progress: Number(r.progress ?? 1),
        verified: Boolean(r.verified),
        playedAt: Number(r.played_at || 0),
      }));

    return {
      profile: rowToPlayerProfile(row),
      videos,
      recentPlays,
    };
  }

  getVideoDetail(youtubeId) {
    if (!isValidVideoId(youtubeId)) return null;
    const vRow = this.sql
      .exec(
        `SELECT v.*,
          (SELECT COUNT(DISTINCT u.player_id) FROM user_video_stats u WHERE u.youtube_id = v.youtube_id) AS unique_players
         FROM video_stats v WHERE v.youtube_id = ?`,
        youtubeId
      )
      .toArray()[0];
    if (!vRow) return null;

    const entries = this.sql
      .exec(
        `SELECT * FROM user_video_stats
         WHERE youtube_id = ?
         ORDER BY best_failed ASC, best_score DESC, best_progress DESC, best_accuracy DESC`,
        youtubeId
      )
      .toArray()
      .map((r) => ({
        playerId: r.player_id,
        playerName: r.player_name,
        avatarId: r.avatar_id || 'heroine',
        youtubeId: r.youtube_id,
        title: r.title,
        artist: r.artist,
        difficulty: r.difficulty,
        gameMode: r.game_mode || 'normal',
        playCount: Number(r.play_count || 0),
        clearCount: Number(r.clear_count || 0),
        bestScore: Number(r.best_score || 0),
        bestAccuracy: Number(r.best_accuracy || 0),
        avgAccuracy: r.play_count > 0 ? Number((r.acc_sum / r.play_count).toFixed(2)) : 0,
        bestMaxCombo: Number(r.best_max_combo || 0),
        bestRank: r.best_rank || 'D',
        bestRp: Number(r.best_rp || 0),
        noFail: Boolean(r.best_no_fail),
        failed: Boolean(r.best_failed),
        bestProgress: Number(r.best_progress ?? 1),
        lastPlayedAt: Number(r.last_played_at || 0),
      }));

    const recentPlays = this.sql
      .exec(
        `SELECT * FROM play_history WHERE youtube_id = ? ORDER BY played_at DESC, id DESC LIMIT 25`,
        youtubeId
      )
      .toArray()
      .map((r) => ({
        id: r.id,
        playerId: r.player_id,
        playerName: r.player_name,
        avatarId: r.avatar_id || 'heroine',
        youtubeId: r.youtube_id,
        isCustom: isCustomVideoId(r.youtube_id),
        title: r.title,
        artist: r.artist,
        thumbnailUrl: getVideoThumbnailUrl(r.youtube_id),
        difficulty: r.difficulty,
        gameMode: r.game_mode || 'normal',
        playSource: r.play_source || 'solo',
        score: Number(r.score || 0),
        accuracy: Number(r.accuracy || 0),
        maxCombo: Number(r.max_combo || 0),
        perfect: Number(r.perfect || 0),
        great: Number(r.great || 0),
        ok: Number(r.ok || 0),
        miss: Number(r.miss || 0),
        rank: r.rank || 'D',
        noFail: Boolean(r.no_fail),
        failed: Boolean(r.failed),
        progress: Number(r.progress ?? 1),
        verified: Boolean(r.verified),
        playedAt: Number(r.played_at || 0),
      }));

    return {
      video: {
        youtubeId: vRow.youtube_id,
        isCustom: isCustomVideoId(vRow.youtube_id),
        title: vRow.title,
        artist: vRow.artist,
        thumbnailUrl: getVideoThumbnailUrl(vRow.youtube_id),
        playCount: Number(vRow.play_count || 0),
        clearCount: Number(vRow.clear_count || 0),
        uniquePlayers: Number(vRow.unique_players || 0),
        bestScore: Number(vRow.best_score || 0),
        bestAccuracy: Number(vRow.best_accuracy || 0),
        bestRank: vRow.best_rank || 'D',
        bestDifficulty: vRow.best_difficulty || 'normal',
        bestPlayerId: vRow.best_player_id || '',
        bestPlayerName: vRow.best_player_name || '',
        avgAccuracy: vRow.play_count > 0 ? Number((vRow.acc_sum / vRow.play_count).toFixed(2)) : 0,
        lastPlayedAt: Number(vRow.last_played_at || 0),
      },
      entries,
      recentPlays,
    };
  }

  getSummaryStats() {
    const players = this.sql
      .exec('SELECT COUNT(*) AS cnt FROM player_profiles WHERE total_plays > 0 OR matches_played > 0')
      .one().cnt;
    const videos = this.sql.exec('SELECT COUNT(*) AS cnt FROM video_stats').one().cnt;
    const plays = this.sql.exec('SELECT COALESCE(SUM(play_count), 0) AS cnt FROM video_stats').one().cnt;
    return {
      totalPlayers: Number(players || 0),
      totalVideos: Number(videos || 0),
      totalPlays: Number(plays || 0),
    };
  }
}
