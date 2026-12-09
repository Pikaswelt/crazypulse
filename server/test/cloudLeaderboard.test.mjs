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
    score: 64000,
    maxCombo: 60,
    perfect: 45,
    great: 8,
    ok: 2,
    miss: 2,
    noFail: true,
    playedAt: 1700000200000,
  });

  // 3. Anti-cheat rejects impossible score
  const bad = store.recordPlay({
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
  });
  assert.equal(bad.ok, false);

  // 4. Global players ranked properly (Alice > Bob, Cheater absent)
  const players = store.getGlobalPlayers(20, 'rp');
  assert.equal(players.length, 2);
  assert.equal(players[0].id, 'cp-alice');
  assert.equal(players[0].totalPlays, 2);
  assert.equal(players[0].uniqueVideos, 2);
  assert.ok(players[0].cloudRp > players[1].cloudRp);
  assert.equal(players[1].totalPlays, 2);

  // 5. Video leaderboard shows YouTube + custom video play counts & thumbnails
  const videos = store.getVideoLeaderboard(20, 'plays');
  assert.equal(videos.length, 2);
  const ytVid = videos.find((v) => v.youtubeId === 'dQw4w9WgXcQ');
  const customVid = videos.find((v) => v.youtubeId === 'custom-abcd1234ef00');
  assert.equal(ytVid.playCount, 3);
  assert.equal(ytVid.uniquePlayers, 2);
  assert.equal(ytVid.isCustom, false);
  assert.match(ytVid.thumbnailUrl, /i\.ytimg\.com/);
  assert.equal(customVid.playCount, 1);
  assert.equal(customVid.isCustom, true);
  assert.equal(customVid.thumbnailUrl, '');

  // 6. Player & Video detail drilldowns
  const aliceDetail = store.getPlayerDetail('cp-alice');
  assert.equal(aliceDetail.videos.length, 2);
  assert.equal(aliceDetail.recentPlays.length, 2);

  const ytDetail = store.getVideoDetail('dQw4w9WgXcQ');
  assert.equal(ytDetail.entries.length, 2);
  assert.equal(ytDetail.entries[0].playerName, 'Alice');
  assert.equal(ytDetail.entries[1].playCount, 2);
});
