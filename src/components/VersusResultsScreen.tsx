import React from 'react';
import {
  Trophy,
  RotateCcw,
  LogOut,
  ShieldCheck,
  ShieldAlert,
  Loader2,
} from 'lucide-react';
import { DIFFICULTIES, PlayResult, SongEntry } from '../types/game';
import { OpponentLiveState } from '../multiplayer/protocol';
import stageBackdrop from '../assets/stage-backdrop.png';

interface VersusResultsScreenProps {
  song: SongEntry;
  playerName: string;
  myResult: PlayResult;
  opponent: OpponentLiveState;
  onReturnToLobby: () => void;
  onLeaveRoom: () => void;
}

export const VersusResultsScreen: React.FC<VersusResultsScreenProps> = ({
  song,
  playerName,
  myResult,
  opponent,
  onReturnToLobby,
  onLeaveRoom,
}) => {
  const diffMeta = DIFFICULTIES[myResult.difficulty];
  const opponentDone = opponent.finished || opponent.failed;

  const outcome = !opponentDone
    ? 'WAITING'
    : opponent.tampered
    ? 'VICTORY'
    : myResult.score > opponent.score
    ? 'VICTORY'
    : myResult.score < opponent.score
    ? 'DEFEAT'
    : 'DRAW';

  return (
    <div className="results-screen">
      <img src={stageBackdrop} alt="" className="stage-bg-image" />
      <div className="stage-bg-wash" />

      <div className="versus-results-card">
        <div className={`versus-banner is-${outcome.toLowerCase()}`}>
          {outcome === 'WAITING' ? (
            <>
              <Loader2 size={24} className="spin" />
              <span>WAITING FOR {opponent.name.toUpperCase()} TO FINISH...</span>
            </>
          ) : (
            <>
              <Trophy size={26} />
              <span>{outcome}</span>
            </>
          )}
        </div>

        <div className="versus-song-line">
          <strong>{song.title}</strong>
          <span style={{ color: diffMeta.color, fontWeight: 800 }}>{diffMeta.label}</span>
        </div>

        <div className="versus-compare-grid">
          {/* My Column */}
          <div className={`versus-player-col ${outcome === 'VICTORY' ? 'winner' : ''}`}>
            <div className="versus-col-head">
              <div>
                <span className="versus-tag">YOU</span>
                <h3>{playerName}</h3>
              </div>
              <div className="versus-rank">{myResult.rank}</div>
            </div>
            <div className="versus-big-score">{myResult.score.toLocaleString()}</div>
            <div className="versus-sub-stats">
              <span>Accuracy: <strong>{myResult.accuracy.toFixed(2)}%</strong></span>
              <span>Max Combo: <strong>{myResult.maxCombo}x</strong></span>
              <span>
                P {myResult.perfect} · G {myResult.great} · OK {myResult.ok} · M{' '}
                {myResult.miss}
              </span>
            </div>
            <div className="versus-verify-ok">
              <ShieldCheck size={14} /> Verified
            </div>
          </div>

          {/* Opponent Column */}
          <div className={`versus-player-col ${outcome === 'DEFEAT' ? 'winner' : ''}`}>
            <div className="versus-col-head">
              <div>
                <span className="versus-tag">OPPONENT</span>
                <h3>{opponent.name}</h3>
              </div>
              <div className="versus-rank">{opponent.rank}</div>
            </div>
            <div className="versus-big-score">{opponent.score.toLocaleString()}</div>
            <div className="versus-sub-stats">
              <span>Accuracy: <strong>{opponent.accuracy.toFixed(2)}%</strong></span>
              <span>Max Combo: <strong>{opponent.maxCombo}x</strong></span>
              <span>
                P {opponent.perfect} · G {opponent.great} · OK {opponent.ok} · M{' '}
                {opponent.miss}
              </span>
            </div>
            {opponent.tampered ? (
              <div className="versus-verify-bad">
                <ShieldAlert size={14} /> Score tampered — invalidated
              </div>
            ) : (
              <div className="versus-verify-ok">
                <ShieldCheck size={14} />{' '}
                {opponentDone ? 'Verified P2P Score' : `Playing (${Math.round(opponent.progress * 100)}%)`}
              </div>
            )}
          </div>
        </div>

        <div className="results-actions">
          <button className="btn btn-light-ghost" onClick={onLeaveRoom}>
            <LogOut size={17} /> Leave Room
          </button>
          <button className="btn btn-violet" onClick={onReturnToLobby}>
            <RotateCcw size={17} /> Back to Room (Rematch)
          </button>
        </div>
      </div>
    </div>
  );
};
