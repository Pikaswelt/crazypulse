import React from 'react';
import {
  Trophy,
  RotateCcw,
  LogOut,
  ShieldCheck,
  ShieldAlert,
  Loader2,
  Crown,
} from 'lucide-react';
import { DIFFICULTIES, PlayResult, SongEntry } from '../types/game';
import { OpponentLiveState } from '../multiplayer/protocol';
import stageBackdrop from '../assets/stage-backdrop.png';

interface VersusResultsScreenProps {
  song: SongEntry;
  playerName: string;
  myResult: PlayResult;
  opponents: OpponentLiveState[];
  onReturnToLobby: () => void;
  onLeaveRoom: () => void;
}

export const VersusResultsScreen: React.FC<VersusResultsScreenProps> = ({
  song,
  playerName,
  myResult,
  opponents,
  onReturnToLobby,
  onLeaveRoom,
}) => {
  const diffMeta = DIFFICULTIES[myResult.difficulty];

  const entries = [
    {
      id: 'self',
      name: playerName,
      isSelf: true,
      score: myResult.score,
      accuracy: myResult.accuracy,
      maxCombo: myResult.maxCombo,
      rank: myResult.rank,
      perfect: myResult.perfect,
      great: myResult.great,
      ok: myResult.ok,
      miss: myResult.miss,
      done: true,
      progress: 1,
      tampered: false,
      disconnected: false,
    },
    ...opponents.map((o) => ({
      id: o.id,
      name: o.name,
      isSelf: false,
      score: o.score,
      accuracy: o.accuracy,
      maxCombo: o.maxCombo,
      rank: o.rank,
      perfect: o.perfect,
      great: o.great,
      ok: o.ok,
      miss: o.miss,
      done: o.finished || o.failed || Boolean(o.disconnected),
      progress: o.progress,
      tampered: o.tampered,
      disconnected: Boolean(o.disconnected),
    })),
  ].sort((a, b) => {
    if (a.tampered !== b.tampered) return a.tampered ? 1 : -1;
    if (b.score !== a.score) return b.score - a.score;
    return b.accuracy - a.accuracy;
  });

  const doneCount = entries.filter((e) => e.done).length;
  const allDone = doneCount === entries.length;
  const myPlace = entries.findIndex((e) => e.isSelf) + 1;
  const topScore = entries[0]?.score ?? 0;
  const tiedForFirst =
    allDone && entries.filter((e) => !e.tampered && e.score === topScore).length > 1;

  const outcomeClass = !allDone
    ? 'waiting'
    : myPlace === 1 && tiedForFirst
    ? 'draw'
    : myPlace === 1
    ? 'victory'
    : 'defeat';

  const ordinal = (n: number) =>
    n === 1 ? '1ST' : n === 2 ? '2ND' : n === 3 ? '3RD' : `${n}TH`;

  return (
    <div className="results-screen">
      <img src={stageBackdrop} alt="" className="stage-bg-image" />
      <div className="stage-bg-wash" />

      <div className="versus-results-card is-multi-lobby">
        <div className={`versus-banner is-${outcomeClass}`}>
          {!allDone ? (
            <>
              <Loader2 size={24} className="spin" />
              <span>
                STANDINGS ({doneCount}/{entries.length} FINISHED)...
              </span>
            </>
          ) : myPlace === 1 && tiedForFirst ? (
            <>
              <Trophy size={26} />
              <span>DRAW · TIED FOR 1ST!</span>
            </>
          ) : myPlace === 1 ? (
            <>
              <Trophy size={26} />
              <span>1ST PLACE · VICTORY!</span>
            </>
          ) : (
            <>
              <Trophy size={24} />
              <span>{ordinal(myPlace)} PLACE</span>
            </>
          )}
        </div>

        <div className="versus-song-line">
          <strong>{song.title}</strong>
          <span style={{ color: diffMeta.color, fontWeight: 800 }}>
            {diffMeta.label}
            {myResult.gameMode === 'vibe' ? ' · VIBE' : ''}
          </span>
        </div>

        <div className="versus-standings-list">
          {entries.map((entry, idx) => (
            <div
              key={entry.id}
              className={`versus-standing-row ${idx === 0 && !entry.tampered ? 'winner' : ''} ${
                entry.isSelf ? 'is-self' : ''
              }`}
            >
              <div className="versus-place-badge">
                {idx === 0 && !entry.tampered ? <Crown size={15} /> : null}
                <span>#{idx + 1}</span>
              </div>

              <div className="versus-standing-main">
                <div className="versus-standing-name">
                  <strong>{entry.name}</strong>
                  {entry.isSelf && <span className="mp-role-tag">YOU</span>}
                  {entry.tampered ? (
                    <span className="versus-verify-bad">
                      <ShieldAlert size={13} /> Tampered — Invalidated
                    </span>
                  ) : entry.disconnected ? (
                    <span className="versus-verify-bad">Disconnected</span>
                  ) : entry.done ? (
                    <span className="versus-verify-ok">
                      <ShieldCheck size={13} /> Verified
                    </span>
                  ) : (
                    <span className="versus-playing-tag">
                      <Loader2 size={12} className="spin" />{' '}
                      {Math.round(entry.progress * 100)}%
                    </span>
                  )}
                </div>
                <div className="versus-standing-stats">
                  <span>{entry.accuracy.toFixed(2)}%</span>
                  <span>·</span>
                  <span>{entry.maxCombo}x</span>
                  <span>·</span>
                  <span>
                    {myResult.gameMode === 'vibe'
                      ? `Hits ${entry.perfect + entry.great + entry.ok} / M ${entry.miss}`
                      : `P ${entry.perfect} / G ${entry.great} / OK ${entry.ok} / M ${entry.miss}`}
                  </span>
                </div>
              </div>

              <div className="versus-standing-right">
                <div className="versus-standing-score">
                  {entry.score.toLocaleString()}
                </div>
                <div className="versus-standing-rank">{entry.rank}</div>
              </div>
            </div>
          ))}
        </div>

        <div className="results-actions">
          <button className="btn btn-light-ghost" onClick={onLeaveRoom}>
            <LogOut size={17} /> Leave Lobby
          </button>
          <button className="btn btn-violet" onClick={onReturnToLobby}>
            <RotateCcw size={17} /> Back to Lobby (Rematch)
          </button>
        </div>
      </div>
    </div>
  );
};
