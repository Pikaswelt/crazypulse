import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createCrazyPulseServer } from '../src/index.mjs';
import { analyzePcmMono, generateBeatmapsFromAnalysis } from '../src/tvMedia.mjs';

function waitForMessage(ws, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for WS message'));
    }, timeoutMs);

    const onMsg = (buf) => {
      const msg = JSON.parse(buf.toString('utf8'));
      if (predicate(msg)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(msg);
      }
    };
    ws.on('message', onMsg);
  });
}

function connectClient(port, playerName, clientId) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.once('open', () => {
      ws.send(JSON.stringify({ type: 'auth', playerName, clientId }));
    });
    waitForMessage(ws, (m) => m.type === 'welcome')
      .then((welcome) => resolve({ ws, welcome }))
      .catch(reject);
  });
}

// Minimal valid 1x1 PNG icon
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('CrazyPulse dedicated server end-to-end flow (icon, rooms, anti-cheat, ratings, chat)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-srv-test-'));
  const srv = createCrazyPulseServer({
    host: '127.0.0.1',
    port: 0,
    dataDir: tmpDir,
    name: 'Test Pulse Arena',
    motd: 'Integration test server',
    adminToken: 'test-secret-admin-token',
  });

  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Server Info & Default SVG Icon
    const infoRes = await fetch(`${baseUrl}/api/info`);
    assert.equal(infoRes.status, 200);
    const info = await infoRes.json();
    assert.equal(info.name, 'Test Pulse Arena');
    assert.equal(info.hasCustomIcon, false);

    const defaultIconRes = await fetch(`${baseUrl}/api/icon`);
    assert.equal(defaultIconRes.status, 200);
    assert.match(defaultIconRes.headers.get('content-type') || '', /image\/svg\+xml/);

    // 2. Upload custom PNG Server Icon via Admin API
    const uploadRes = await fetch(`${baseUrl}/api/admin/icon`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-secret-admin-token',
      },
      body: JSON.stringify({ imageBase64: `data:image/png;base64,${TINY_PNG_BASE64}` }),
    });
    assert.equal(uploadRes.status, 200);
    const uploadJson = await uploadRes.json();
    assert.equal(uploadJson.isCustom, true);

    const customIconRes = await fetch(`${baseUrl}/api/icon`);
    assert.equal(customIconRes.status, 200);
    assert.equal(customIconRes.headers.get('content-type'), 'image/png');

    // 3. Connect two WebSocket players (zero P2P, 100% server-authoritative)
    const alice = await connectClient(port, 'Alice', 'client-alice');
    const bob = await connectClient(port, 'Bob', 'client-bob');

    assert.equal(alice.welcome.serverInfo.hasCustomIcon, true);

    // 4. Alice creates a Speed Rush room & Bob joins by code
    const createdPromise = waitForMessage(alice.ws, (m) => m.type === 'room_joined');
    alice.ws.send(
      JSON.stringify({
        type: 'create_room',
        name: 'Nightcore Clash',
        mode: 'speed_rush',
        isPrivate: false,
        maxPlayers: 4,
      })
    );
    const created = await createdPromise;
    assert.equal(created.room.mode, 'speed_rush');
    const roomCode = created.room.code;

    const bobJoinedPromise = waitForMessage(bob.ws, (m) => m.type === 'room_joined');
    bob.ws.send(JSON.stringify({ type: 'join_room', roomCode }));
    const bobJoined = await bobJoinedPromise;
    assert.equal(bobJoined.room.members.length, 2);

    // 5. Alice selects a track; server broadcasts track_selected with authoritative matchNonce
    const trackSelectedPromise = waitForMessage(bob.ws, (m) => m.type === 'track_selected');
    alice.ws.send(
      JSON.stringify({
        type: 'select_track',
        track: {
          youtubeId: 'dQw4w9WgXcQ',
          title: 'Pulse Anthem',
          artist: 'Synth',
          durationSec: 180,
          difficulty: 'hard',
          expectedNoteCount: 50,
          hostAlreadyCached: true,
        },
      })
    );
    const trackSelected = await trackSelectedPromise;
    const nonce = trackSelected.track.matchNonce;
    assert.ok(nonce.length >= 16);

    // Bob reports ready
    const readyUpdatePromise = waitForMessage(
      alice.ws,
      (m) => m.type === 'room_state' && m.room.members.every((x) => x.readyStatus === 'ready')
    );
    bob.ws.send(
      JSON.stringify({
        type: 'download_status',
        status: 'ready',
        percent: 100,
        message: 'Ready',
      })
    );
    await readyUpdatePromise;

    // 6. Start match -> countdown -> live scoring with anti-cheat check
    const countdownPromise = waitForMessage(bob.ws, (m) => m.type === 'match_countdown');
    alice.ws.send(JSON.stringify({ type: 'start_match' }));
    const countdown = await countdownPromise;
    assert.equal(countdown.mode, 'speed_rush');

    // Wait for server countdown to transition to playing
    await waitForMessage(alice.ws, (m) => m.type === 'live_scoreboard', 4500);

    const resultsPromise = waitForMessage(alice.ws, (m) => m.type === 'match_results', 5000);

    // Alice submits a legitimate finished score
    alice.ws.send(
      JSON.stringify({
        type: 'live_update',
        matchNonce: nonce,
        seq: 1,
        score: 14500,
        combo: 45,
        maxCombo: 45,
        hp: 100,
        perfect: 40,
        great: 5,
        ok: 0,
        miss: 0,
        progress: 1,
        failed: false,
        finished: true,
      })
    );

    // Bob tries to cheat with an impossible 9,999,999 score on 45 hits
    bob.ws.send(
      JSON.stringify({
        type: 'live_update',
        matchNonce: nonce,
        seq: 1,
        score: 9999999,
        combo: 45,
        maxCombo: 45,
        hp: 100,
        perfect: 40,
        great: 5,
        ok: 0,
        miss: 0,
        progress: 1,
        failed: false,
        finished: true,
      })
    );

    const results = await resultsPromise;
    assert.equal(results.results.length, 2);
    assert.equal(results.results[0].name, 'Alice');
    assert.equal(results.results[0].tampered, false);
    assert.equal(results.results[1].name, 'Bob');
    assert.equal(results.results[1].tampered, true);
    assert.ok(results.results[1].ratingDelta < 0);

    // 7. Chat test
    const chatPromise = waitForMessage(bob.ws, (m) => m.type === 'chat_message' && m.message.text === 'GG!');
    alice.ws.send(JSON.stringify({ type: 'chat_send', scope: 'room', text: 'GG!' }));
    const chatMsg = await chatPromise;
    assert.equal(chatMsg.message.playerName, 'Alice');

    alice.ws.close();
    bob.ws.close();
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CrazyPulse TV endpoints & server-side beatmap analyzer', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crazypulse-tv-test-'));
  const srv = createCrazyPulseServer({
    host: '127.0.0.1',
    port: 0,
    dataDir: tmpDir,
    adminToken: 'tv-test-token',
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const tvRedir = await fetch(`${baseUrl}/tv`, { redirect: 'manual' });
    assert.equal(tvRedir.status, 302);
    assert.equal(tvRedir.headers.get('location'), '/play/?tv=1');

    const songsRes = await fetch(`${baseUrl}/api/tv/songs`);
    assert.equal(songsRes.status, 200);
    const songsJson = await songsRes.json();
    assert.ok(Array.isArray(songsJson.songs));

    // Synthesize 8s of 120 BPM kick pulses at 16kHz mono PCM
    const sr = 16000;
    const pcm = new Float32Array(sr * 8);
    for (let beat = 1; beat < 15; beat++) {
      const start = Math.floor(beat * 0.5 * sr);
      for (let k = 0; k < 1200 && start + k < pcm.length; k++) {
        const env = Math.exp(-k / 240);
        pcm[start + k] = Math.sin((2 * Math.PI * 110 * k) / sr) * env * 0.9;
      }
    }
    const analysis = analyzePcmMono(pcm, sr);
    assert.ok(analysis.bpm >= 70 && analysis.bpm <= 195);
    assert.ok(analysis.onsets.length >= 4);

    const beatmaps = generateBeatmapsFromAnalysis(analysis, 'dQw4w9WgXcQ');
    for (const diff of ['easy', 'normal', 'hard', 'insane']) {
      assert.ok(beatmaps[diff]);
      assert.ok(beatmaps[diff].objects.length > 0);
    }
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Beat analyzer & Easy/Normal/Hard beatmaps stay locked to beat with zero 10s dead gaps', () => {
  const sr = 16000;
  const durationSec = 40;
  const trueBpm = 128;
  const beatSec = 60 / trueBpm; // 0.46875s
  const phaseOffsetSec = 0.237; // non-zero offset!
  const pcm = new Float32Array(sr * durationSec);

  // Quiet verse (0..20s, amplitude 0.18) + Loud chorus drop (20..38s, amplitude 0.95)
  // Tests BOTH exact beat alignment across 40s AND no 10s dead gap on Easy in quiet verses!
  const trueBeatTimesMs = [];
  for (let b = 0; ; b++) {
    const tSec = phaseOffsetSec + b * beatSec;
    if (tSec > durationSec - 1.5) break;
    trueBeatTimesMs.push(tSec * 1000);

    const amp = tSec < 20 ? 0.18 : 0.95;
    const s0 = Math.round(tSec * sr);
    for (let k = 0; k < Math.round(0.18 * sr) && s0 + k < pcm.length; k++) {
      const t = k / sr;
      const freq = 55 + 115 * Math.exp(-t / 0.015);
      pcm[s0 + k] += Math.sin(2 * Math.PI * freq * t) * Math.exp(-t / 0.045) * amp;
    }
    // Add offbeat snare/hat in chorus
    if (tSec >= 20) {
      const halfStart = Math.round((tSec + beatSec * 0.5) * sr);
      for (let k = 0; k < Math.round(0.06 * sr) && halfStart + k < pcm.length; k++) {
        const t = k / sr;
        pcm[halfStart + k] += Math.sin(2 * Math.PI * 1900 * t) * Math.exp(-t / 0.015) * 0.35;
      }
    }
  }

  const analysis = analyzePcmMono(pcm, sr);
  assert.ok(
    Math.abs(analysis.exactBpm - trueBpm) <= 0.35,
    `Expected BPM ~${trueBpm}, got ${analysis.exactBpm}`
  );

  const beatmaps = generateBeatmapsFromAnalysis(analysis, 'beat-sync-test');

  // Verify Easy has steady notes even in the 5x quieter verse (no 10s dead gaps!)
  const easyObjs = beatmaps.easy.objects;
  assert.ok(easyObjs.length >= 25, `Expected >=25 Easy notes, got ${easyObjs.length}`);
  const quietVerseEasy = easyObjs.filter((o) => o.timeMs >= 2000 && o.timeMs <= 20000);
  assert.ok(
    quietVerseEasy.length >= 12,
    `Expected >=12 Easy notes in quiet verse, got ${quietVerseEasy.length}`
  );

  let maxEasyGapMs = 0;
  for (let i = 1; i < easyObjs.length; i++) {
    const gap = easyObjs[i].timeMs - easyObjs[i - 1].timeMs;
    if (gap > maxEasyGapMs) maxEasyGapMs = gap;
  }
  assert.ok(
    maxEasyGapMs <= 2200,
    `Expected max Easy gap <= 2200ms during active music, got ${maxEasyGapMs}ms`
  );

  // Verify beat accuracy across the entire 40s song (median error <= 15ms, p90 <= 25ms!)
  for (const diff of ['easy', 'normal']) {
    const errors = beatmaps[diff].objects.map((o) => {
      let best = Infinity;
      for (const bt of trueBeatTimesMs) {
        const d = Math.abs(o.timeMs - bt);
        if (d < best) best = d;
      }
      return best;
    });
    errors.sort((a, b) => a - b);
    const medianErr = errors[Math.floor(errors.length * 0.5)];
    const p90Err = errors[Math.floor(errors.length * 0.9)];
    assert.ok(
      medianErr <= 15,
      `${diff} median beat error too high: ${medianErr.toFixed(1)}ms`
    );
    assert.ok(
      p90Err <= 25,
      `${diff} p90 beat error too high: ${p90Err.toFixed(1)}ms`
    );
  }
});
