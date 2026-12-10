import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { CloudLeaderboardStore } from '../../cloud-host/src/leaderboardStore.mjs';

function createMockDoSql() {
  const db = new DatabaseSync(':memory:');
  return {
    exec(sql, ...params) {
      if (params.length === 0 && sql.includes(';') && !sql.trim().toUpperCase().startsWith('SELECT')) {
        db.exec(sql);
        return {
          toArray: () => [],
          one: () => undefined,
        };
      }
      const stmt = db.prepare(sql);
      const isSelect = /^\s*(SELECT|WITH|PRAGMA)/i.test(sql);
      if (isSelect) {
        const rows = stmt.all(...params);
        return {
          toArray: () => rows,
          one: () => rows[0],
        };
      }
      stmt.run(...params);
      return {
        toArray: () => [],
        one: () => undefined,
      };
    },
  };
}

test('CloudLeaderboardStore tracks players, YouTube + custom videos, play counts, RP & idempotent backfill', () => {
  const store = new CloudLeaderboardStore(createMockDoSql());

  // 1. Batch backfill with both YouTube and custom local video
  const bf1 = store.recordPlaysBatch(
    'cp-alice',
    'Alice',
    'sakura-pulse',
    [
      {
        syncKey: 'bf:cp-alice:dQw4w9WgXcQ:hard:1700000000000:420000',
        youtubeId: 'dQw4w9WgXcQ',
        title: 'Never Gonna Give You Up',
        artist: 'Rick Astley',
        difficulty: 'hard',
        gameMode: 'normal',
        score: 420000,
        maxCombo: 180,
        perfect: 160,
        great: 15,
        ok: 5,
        miss: 0,
        noFail: false,
        playedAt: 1700000000000,
      },
      {
        syncKey: 'bf:cp-alice:custom-abcd1234ef00:insane:1700000005000:510000',
        youtubeId: 'custom-abcd1234ef00',
        title: 'Mein Eigenes AMV',
        artist: 'Eigenes Video',
        difficulty: 'insane',
        gameMode: 'piano',
        score: 510000,
        maxCombo: 210,
        perfect: 195,
        great: 12,
        ok: 3,
        miss: 0,
        noFail: false,
        playedAt: 1700000005000,
      },
    ],
    true
  );
  assert.equal(bf1.insertedCount, 2);
  assert.equal(bf1.skippedCount, 0);

  // Repeat backfill with identical syncKeys -> must be 100% deduplicated
  const bf2 = store.recordPlaysBatch(
    'cp-alice',
    'Alice',
    'sakura-pulse',
    [
      {
        syncKey: 'bf:cp-alice:dQw4w9WgXcQ:hard:1700000000000:420000',
        youtubeId: 'dQw4w9WgXcQ',
        title: 'Never Gonna Give You Up',
        artist: 'Rick Astley',
        difficulty: 'hard',
        gameMode: 'normal',
        score: 420000,
        maxCombo: 180,
        perfect: 160,
        great: 15,
        ok: 5,
        miss: 0,
        noFail: false,
        playedAt: 1700000000000,
      },
    ],
    true
  );
  assert.equal(bf2.insertedCount, 0);
  assert.equal(bf2.skippedCount, 1);

  // 2. Bob plays the same custom video AND YouTube video multiple times
  store.recordPlay({
    playerId: 'cp-bob',
    playerName: 'Bob',
    avatarId: 'cyber-neko',
    youtubeId: 'dQw4w9WgXcQ',
    title: 'Never Gonna Give You Up',
    artist: 'Rick Astley',
    difficulty: 'easy',
    gameMode: 'vibe',
    score: 52000,
    maxCombo: 50,
    perfect: 40,
    great: 8,
    ok: 2,
    miss: 5,
    noFail: true,
    progress: 0.68,
    failed: true,
    playedAt: 1700000100000,
  });
  store.recordPlay({
    playerId: 'cp-bob',
    playerName: 'Bob',
    avatarId: 'cyber-neko',
    youtubeId: 'dQw4w9WgXcQ',
    title: 'Never Gonna Give You Up',
    artist: 'Rick Astley',
    difficulty: 'easy',
    gameMode: 'vibe',
    score: 42000,
    maxCombo: 55,
    perfect: 45,
    great: 8,
    ok: 2,
    miss: 2,
    noFail: true,
    progress: 1,
    playedAt: 1700000200000,
  });

  // 3. Anti-cheat & 50% minimum progress checks
  const badScore = store.recordPlay({
    playerId: 'cp-cheater',
    playerName: 'Cheater',
    youtubeId: 'dQw4w9WgXcQ',
    difficulty: 'insane',
    score: 99999999,
    maxCombo: 10,
    perfect: 5,
    great: 0,
    ok: 0,
    miss: 0,
    progress: 1,
  });
  assert.equal(badScore.ok, false);

  const tooShort = store.recordPlay({
    playerId: 'cp-short',
    playerName: 'ShortRun',
    youtubeId: 'dQw4w9WgXcQ',
    difficulty: 'normal',
    score: 15000,
    maxCombo: 15,
    perfect: 15,
    great: 2,
    ok: 0,
    miss: 3,
    failed: true,
    progress: 0.49,
  });
  assert.equal(tooShort.ok, false);

  const badCombo = store.recordPlay({
    playerId: 'cp-cheater2',
    playerName: 'BadCombo',
    youtubeId: 'dQw4w9WgXcQ',
    difficulty: 'hard',
    score: 10000,
    maxCombo: 500,
    perfect: 5,
    great: 0,
    ok: 0,
    miss: 0,
    progress: 1,
  });
  assert.equal(badCombo.ok, false);

  // 3b. Ownership binding & single-use run-token replay protection
  const boundOk = store.recordPlay(
    {
      playerId: 'cp-bob',
      playerName: 'Bob',
      youtubeId: 'dQw4w9WgXcQ',
      difficulty: 'normal',
      score: 30000,
      maxCombo: 40,
      perfect: 35,
      great: 5,
      ok: 0,
      miss: 0,
      progress: 0.72,
      failed: true,
      playedAt: 1700000300000,
    },
    { secretHash: 'hash-bob-secret-1', verified: true }
  );
  assert.equal(boundOk.ok, true);

  const hijackAttempt = store.recordPlay(
    {
      playerId: 'cp-bob',
      playerName: 'EvilBob',
      youtubeId: 'dQw4w9WgXcQ',
      difficulty: 'normal',
      score: 35000,
      maxCombo: 40,
      perfect: 38,
      great: 2,
      ok: 0,
      miss: 0,
      progress: 1,
      playedAt: 1700000400000,
    },
    { secretHash: 'hash-attacker-999', verified: true }
  );
  assert.equal(hijackAttempt.ok, false);
  assert.equal(hijackAttempt.forbidden, true);

  assert.equal(store.consumeRunToken('tok-abc-1', 'cp-bob'), true);
  assert.equal(store.consumeRunToken('tok-abc-1', 'cp-bob'), false);

  // 4. Global players ranked properly (Alice > Bob, Cheaters absent)
  const players = store.getGlobalPlayers(20, 'rp');
  assert.equal(players.length, 2);
  assert.equal(players[0].id, 'cp-alice');
  assert.equal(players[0].totalPlays, 2);
  assert.equal(players[0].uniqueVideos, 2);
  assert.ok(players[0].cloudRp > players[1].cloudRp);
  assert.equal(players[1].totalPlays, 3);

  // 5. Video leaderboard shows YouTube + custom video play counts & thumbnails
  const videos = store.getVideoLeaderboard(20, 'plays');
  assert.equal(videos.length, 2);
  const ytVid = videos.find((v) => v.youtubeId === 'dQw4w9WgXcQ');
  const customVid = videos.find((v) => v.youtubeId === 'custom-abcd1234ef00');
  assert.equal(ytVid.playCount, 4);
  assert.equal(ytVid.uniquePlayers, 2);
  assert.equal(ytVid.isCustom, false);
  assert.match(ytVid.thumbnailUrl, /i\.ytimg\.com/);
  assert.equal(customVid.playCount, 1);
  assert.equal(customVid.isCustom, true);
  assert.equal(customVid.thumbnailUrl, '');

  // 6. Player & Video detail drilldowns include progress & verified flag
  const aliceDetail = store.getPlayerDetail('cp-alice');
  assert.equal(aliceDetail.videos.length, 2);
  assert.equal(aliceDetail.recentPlays.length, 2);

  const bobDetail = store.getPlayerDetail('cp-bob');
  const bobNormal = bobDetail.videos.find((v) => v.difficulty === 'normal');
  assert.equal(bobNormal.bestProgress, 0.72);
  assert.equal(bobDetail.recentPlays[0].progress, 0.72);
  assert.equal(bobDetail.recentPlays[0].verified, true);

  const ytDetail = store.getVideoDetail('dQw4w9WgXcQ');
  assert.equal(ytDetail.entries.length, 3);
  assert.equal(ytDetail.entries[0].playerName, 'Alice');
  assert.equal(ytDetail.entries[1].playCount, 2);
});
