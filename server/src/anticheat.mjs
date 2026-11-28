export const MATCH_MODES = {
  classic: {
    id: 'classic',
    label: 'Classic Versus',
    description: 'Full-song head-to-head battle with No-Fail. Highest score wins.',
    speedRate: 1.0,
    noFail: true,
    suddenDeath: false,
  },
  sudden_death: {
    id: 'sudden_death',
    label: 'Sudden Death',
    description: 'HP drain enabled with heavy miss penalty. Survive to win!',
    speedRate: 1.0,
    noFail: false,
    suddenDeath: true,
  },
  accuracy: {
    id: 'accuracy',
    label: 'Accuracy Duel',
    description: 'Pure precision showdown. Highest accuracy % wins (tie-break: Perfects).',
    speedRate: 1.0,
    noFail: true,
    suddenDeath: false,
  },
  speed_rush: {
    id: 'speed_rush',
    label: 'Speed Rush 1.2x',
    description: 'High-octane 1.2x playback speed battle for rhythm veterans.',
    speedRate: 1.2,
    noFail: true,
    suddenDeath: false,
  },
};

export function calculateAccuracy(perfect, great, ok, miss) {
  const total = perfect + great + ok + miss;
  if (total === 0) return 100;
  const weighted = perfect * 300 + great * 100 + ok * 50;
  return (weighted / (total * 300)) * 100;
}

export function calculateRank(accuracy, miss) {
  if (accuracy >= 99.99 && miss === 0) return 'SS';
  if (accuracy >= 95 && miss === 0) return 'S';
  if (accuracy >= 90) return 'A';
  if (accuracy >= 80) return 'B';
  if (accuracy >= 70) return 'C';
  return 'D';
}

export function createEmptyLiveState(playerId, name) {
  return {
    playerId,
    name,
    score: 0,
    accuracy: 100,
    combo: 0,
    maxCombo: 0,
    hp: 100,
    perfect: 0,
    great: 0,
    ok: 0,
    miss: 0,
    progress: 0,
    failed: false,
    finished: false,
    rank: 'D',
    tampered: false,
    seq: 0,
    lastUpdateMs: Date.now(),
  };
}

/**
 * Authoritative server-side anti-cheat verifier for every incoming score packet.
 * Recalculates accuracy & rank independently and rejects impossible scores/hit pacing.
 */
export function verifyPlayerUpdate(prev, payload, activeTrack, mode = 'classic') {
  if (!activeTrack || payload.matchNonce !== activeTrack.matchNonce) {
    return prev;
  }

  const nonNegInt = (v) => Math.max(0, Math.floor(Number(v) || 0));
  const seq = nonNegInt(payload.seq);
  if (seq <= prev.seq) {
    return prev;
  }

  const score = nonNegInt(payload.score);
  const combo = nonNegInt(payload.combo);
  const maxCombo = nonNegInt(payload.maxCombo);
  const hp = Math.max(0, Math.min(100, Number(payload.hp) || 0));
  const perfect = nonNegInt(payload.perfect);
  const great = nonNegInt(payload.great);
  const ok = nonNegInt(payload.ok);
  const miss = nonNegInt(payload.miss);
  const progress = Math.max(0, Math.min(1, Number(payload.progress) || 0));
  const failed = Boolean(payload.failed);
  const finished = Boolean(payload.finished);

  let tampered = prev.tampered;

  const totalHits = perfect + great + ok + miss;
  const prevHits = prev.perfect + prev.great + prev.ok + prev.miss;

  // Monotonic hit counters: misses cannot disappear
  if (
    perfect < prev.perfect ||
    great < prev.great ||
    ok < prev.ok ||
    miss < prev.miss
  ) {
    tampered = true;
  }

  // Beatmap note count cap (small tolerance for slider head + end rounding)
  const expectedNotes = Math.max(1, Math.min(10000, Number(activeTrack.expectedNoteCount) || 1));
  const maxAllowedNotes = expectedNotes + 8;
  if (totalHits > maxAllowedNotes) {
    tampered = true;
  }

  // Combo bounds
  if (maxCombo > maxAllowedNotes * 2 || combo > maxCombo) {
    tampered = true;
  }

  // Mathematical score ceiling
  const maxMult = 1 + Math.min(maxCombo, 200) / 40;
  const maxScoreCeiling = Math.ceil(
    (perfect * 300 + great * 100 + ok * 50) * maxMult + totalHits * 480 + 1800
  );
  if (score > maxScoreCeiling) {
    tampered = true;
  }

  // Pacing sanity adjusted for Speed Rush 1.2x
  const speedBoost = mode === 'speed_rush' ? 1.3 : 1.0;
  const dtSec = Math.max(0.05, (Date.now() - prev.lastUpdateMs) / 1000);
  if (prev.seq > 0 && totalHits - prevHits > Math.max(20, dtSec * 38 * speedBoost)) {
    tampered = true;
  }

  const verifiedAccuracy = Number(calculateAccuracy(perfect, great, ok, miss).toFixed(2));
  const verifiedRank = calculateRank(verifiedAccuracy, miss);

  return {
    ...prev,
    seq,
    score: tampered ? prev.score : score,
    accuracy: tampered ? prev.accuracy : verifiedAccuracy,
    combo: tampered ? prev.combo : combo,
    maxCombo: tampered ? prev.maxCombo : maxCombo,
    hp,
    perfect: tampered ? prev.perfect : perfect,
    great: tampered ? prev.great : great,
    ok: tampered ? prev.ok : ok,
    miss: tampered ? prev.miss : miss,
    progress,
    failed,
    finished: finished || failed,
    rank: tampered ? prev.rank : verifiedRank,
    tampered,
    lastUpdateMs: Date.now(),
  };
}

/**
 * Ranks players authoritatively according to the room's Match Mode.
 * Tampered players are always placed last.
 */
export function sortStandings(entries, mode = 'classic') {
  return [...entries].sort((a, b) => {
    if (a.tampered !== b.tampered) return a.tampered ? 1 : -1;

    if (mode === 'sudden_death') {
      if (a.failed !== b.failed) return a.failed ? 1 : -1;
      if (a.failed && b.failed && a.progress !== b.progress) {
        return b.progress - a.progress;
      }
      return b.score - a.score || b.accuracy - a.accuracy;
    }

    if (mode === 'accuracy') {
      if (Math.abs(a.accuracy - b.accuracy) > 0.005) {
        return b.accuracy - a.accuracy;
      }
      if (a.perfect !== b.perfect) return b.perfect - a.perfect;
      return b.score - a.score;
    }

    // classic & speed_rush: score first, accuracy tiebreaker
    if (a.score !== b.score) return b.score - a.score;
    return b.accuracy - a.accuracy;
  });
}

/**
 * Multi-player pairwise Elo delta calculator (Pulse Rating).
 */
export function computeRatingDeltas(rankedEntries, profilesById) {
  const valid = rankedEntries.filter((e) => !e.tampered);
  const deltas = {};
  for (const e of rankedEntries) {
    deltas[e.playerId] = e.tampered ? -25 : 0;
  }
  if (valid.length < 2) return deltas;

  const K = valid.length === 2 ? 28 : Math.max(14, Math.round(32 / (valid.length - 1)));
  for (let i = 0; i < valid.length; i++) {
    const pA = valid[i];
    const rA = profilesById[pA.playerId]?.rating ?? 1000;
    let delta = 0;

    for (let j = 0; j < valid.length; j++) {
      if (i === j) continue;
      const pB = valid[j];
      const rB = profilesById[pB.playerId]?.rating ?? 1000;
      const expected = 1 / (1 + Math.pow(10, (rB - rA) / 400));
      const actual = pA.placement < pB.placement ? 1 : pA.placement > pB.placement ? 0 : 0.5;
      delta += K * (actual - expected);
    }

    deltas[pA.playerId] = Math.round(delta);
  }
  return deltas;
}
