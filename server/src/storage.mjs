import fs from 'fs';
import path from 'path';

const VALID_DIFFS = new Set(['song', 'easy', 'normal', 'hard', 'insane']);

function createDefaultDb(config) {
  return {
    schemaVersion: 2,
    settings: {
      name: config.name,
      motd: config.motd,
      accentColor: config.accentColor,
      featuredSongs: config.featuredSongs || [],
      pinnedDailySongId: null,
      announcement: null,
    },
    players: {},
    songLeaderboards: {},
    recentMatches: [],
    bans: {},
  };
}

export function computeBadges(profile) {
  const badges = [];
  if (profile.bestStreak >= 3) badges.push('Hot Streak');
  if (profile.bestStreak >= 7) badges.push('Unstoppable');
  if (profile.matchesPlayed >= 10) badges.push('Veteran');
  if (profile.matchesPlayed >= 3 && profile.avgAccuracy >= 97) badges.push('Sniper');
  if (profile.rating >= 1300) badges.push('Pulse Master');
  if (profile.rating >= 1600) badges.push('Legend');
  return badges;
}

export class ServerStorage {
  constructor(config) {
    this.config = config;
    this.dbPath = path.join(config.dataDir, 'server-db.json');
    this.db = this.load();
    this.saveTimer = null;
  }

  load() {
    const defaults = createDefaultDb(this.config);
    if (!fs.existsSync(this.dbPath)) {
      return defaults;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.dbPath, 'utf8'));
      return {
        ...defaults,
        ...parsed,
        settings: {
          ...defaults.settings,
          ...(parsed.settings || {}),
        },
        players: parsed.players && typeof parsed.players === 'object' ? parsed.players : {},
        songLeaderboards:
          parsed.songLeaderboards && typeof parsed.songLeaderboards === 'object'
            ? parsed.songLeaderboards
            : {},
        recentMatches: Array.isArray(parsed.recentMatches) ? parsed.recentMatches : [],
        bans: parsed.bans && typeof parsed.bans === 'object' ? parsed.bans : {},
      };
    } catch (err) {
      console.warn('[Storage] Corrupt DB, starting fresh:', err.message);
      return defaults;
    }
  }

  scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushNow();
    }, 350);
  }

  flushNow() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    try {
      const tmp = `${this.dbPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.db, null, 2), 'utf8');
      fs.renameSync(tmp, this.dbPath);
    } catch (err) {
      console.error('[Storage] Failed to save DB:', err.message);
    }
  }

  getSettings() {
    return this.db.settings;
  }

  updateSettings(patch) {
    this.db.settings = {
      ...this.db.settings,
      ...patch,
    };
    this.scheduleSave();
    return this.db.settings;
  }

  getOrCreatePlayer(clientId, playerName) {
    const existing = this.db.players[clientId];
    if (existing) {
      existing.name = playerName || existing.name;
      existing.lastSeenAt = Date.now();
      existing.badges = computeBadges(existing);
      return existing;
    }
    const created = {
      id: clientId,
      name: playerName || 'PulsePlayer',
      rating: 1000,
      wins: 0,
      losses: 0,
      draws: 0,
      streak: 0,
      bestStreak: 0,
      totalScore: 0,
      avgAccuracy: 0,
      accuracySamples: 0,
      matchesPlayed: 0,
      soloClears: 0,
      badges: [],
      createdAt: Date.now(),
      lastSeenAt: Date.now(),
    };
    this.db.players[clientId] = created;
    this.scheduleSave();
    return created;
  }

  isBanned(clientId, ip) {
    const byId = clientId ? this.db.bans[`id:${clientId}`] : null;
    const byIp = ip ? this.db.bans[`ip:${ip}`] : null;
    return byId || byIp || null;
  }

  banPlayer(clientId, ip, reason = 'Banned by server admin') {
    const entry = { reason, at: Date.now() };
    if (clientId) this.db.bans[`id:${clientId}`] = entry;
    if (ip) this.db.bans[`ip:${ip}`] = entry;
    this.scheduleSave();
  }

  unbanKey(key) {
    delete this.db.bans[key];
    this.scheduleSave();
  }

  recordSongScore(entry) {
    if (!entry.youtubeId || !VALID_DIFFS.has(entry.difficulty)) return false;
    const key = `${entry.youtubeId}:${entry.difficulty}`;
    const list = Array.isArray(this.db.songLeaderboards[key])
      ? this.db.songLeaderboards[key]
      : [];

    const existingIdx = list.findIndex((x) => x.playerId === entry.playerId);
    let improved = false;
    if (existingIdx >= 0) {
      if (entry.score > list[existingIdx].score) {
        list[existingIdx] = entry;
        improved = true;
      }
    } else {
      list.push(entry);
      improved = true;
    }

    list.sort((a, b) => b.score - a.score || b.accuracy - a.accuracy);
    this.db.songLeaderboards[key] = list.slice(0, 25);
    this.scheduleSave();
    return improved;
  }

  recordSoloPlay(clientId, playerName, run) {
    const profile = this.getOrCreatePlayer(clientId, playerName);
    profile.totalScore += Math.max(0, Math.floor(run.score || 0));
    profile.soloClears += 1;
    const prevSum = profile.avgAccuracy * profile.accuracySamples;
    profile.accuracySamples += 1;
    profile.avgAccuracy = Number(((prevSum + run.accuracy) / profile.accuracySamples).toFixed(2));
    profile.badges = computeBadges(profile);

    const isSongRecord = this.recordSongScore({
      playerId: clientId,
      playerName: profile.name,
      youtubeId: run.youtubeId,
      title: run.title,
      difficulty: run.difficulty,
      score: run.score,
      accuracy: run.accuracy,
      maxCombo: run.maxCombo,
      rank: run.rank,
      mode: run.mode || 'solo',
      playedAt: Date.now(),
    });

    this.scheduleSave();
    return { profile, isSongRecord };
  }

  recordMatchOutcome(matchSummary) {
    this.db.recentMatches.unshift(matchSummary);
    if (this.db.recentMatches.length > 50) {
      this.db.recentMatches = this.db.recentMatches.slice(0, 50);
    }
    this.scheduleSave();
  }

  getDailyChallenge() {
    const songs = this.db.settings.featuredSongs || [];
    if (songs.length === 0) return null;

    if (this.db.settings.pinnedDailySongId) {
      const pinned = songs.find((s) => s.youtubeId === this.db.settings.pinnedDailySongId);
      if (pinned) {
        return {
          ...pinned,
          dateKey: new Date().toISOString().slice(0, 10),
          mode: 'accuracy',
          bonusLabel: 'Daily Challenge · Accuracy Focus',
        };
      }
    }

    const dayIndex = Math.floor(Date.now() / 86400000);
    const chosen = songs[dayIndex % songs.length];
    const dailyModes = ['classic', 'accuracy', 'speed_rush', 'sudden_death'];
    const mode = dailyModes[dayIndex % dailyModes.length];
    return {
      ...chosen,
      dateKey: new Date().toISOString().slice(0, 10),
      mode,
      bonusLabel: `Daily Challenge · ${mode.replace('_', ' ').toUpperCase()}`,
    };
  }

  getGlobalLeaderboard(limit = 30) {
    return Object.values(this.db.players)
      .sort((a, b) => b.rating - a.rating || b.wins - a.wins || b.totalScore - a.totalScore)
      .slice(0, limit)
      .map((p) => ({
        id: p.id,
        name: p.name,
        rating: p.rating,
        wins: p.wins,
        losses: p.losses,
        draws: p.draws,
        streak: p.streak,
        bestStreak: p.bestStreak,
        totalScore: p.totalScore,
        avgAccuracy: p.avgAccuracy,
        matchesPlayed: p.matchesPlayed,
        badges: p.badges || [],
      }));
  }

  getSongLeaderboard(youtubeId, difficulty) {
    const key = `${youtubeId}:${difficulty}`;
    return (this.db.songLeaderboards[key] || []).slice(0, 25);
  }
}
