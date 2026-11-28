import React from 'react';
import {
  Trophy,
  RotateCcw,
  LogOut,
  ShieldCheck,
  ShieldAlert,
  Loader2,
  Flame,
  Crown,
} from 'lucide-react';
import { DIFFICULTIES, PlayResult, SongEntry } from '../types/game';
import {
  LivePlayerStanding,
  MATCH_MODES,
  MatchMode,
  MatchResultsPayload,
  RoomReactionEvent,
} from '../multiplayer/protocol';
import stageBackdrop from '../assets/stage-backdrop.webp';

interface VersusResultsScreenProps {
  song: SongEntry;
  myPlayerId: string;
  playerName: string;
  mode: MatchMode;
  myResult: PlayResult;
  liveStandings: LivePlayerStanding[];
  officialResults: MatchResultsPayload | null;
  reactions: RoomReactionEvent[];
  onSendReaction: (emote: string) => void;
  onReturnToLobby: () => void;
  onLeaveRoom: () => void;
}

const QUICK_EMOTES = ['GG!', '🔥', 'FC!', '💜', 'Again!', '👑'];

export const VersusResultsScreen: React.FC<VersusResultsScreenProps> = ({
  song,
  myPlayerId,
  mode,
  myResult,
  liveStandings,
  officialResults,
  reactions,
  onSendReaction,
  onReturnToLobby,
  onLeaveRoom,
}) => {
  const diffMeta = DIFFICULTIES[myResult.difficulty];
  const modeMeta = MATCH_MODES[mode];

  const myOfficial = officialResults?.results.find((r) => r.playerId === myPlayerId);
  const outcome = !officialResults
    ? 'WAITING'
    : officialResults.isDraw && myOfficial && myOfficial.placement <= 2
    ? 'DRAW'
    : myOfficial?.placement === 1 && !myOfficial.tampered
    ? 'VICTORY'
    : 'DEFEAT';

  const entries = officialResults
    ? officialResults.results
    : liveStandings.map((s) => ({
        ...s,
        ratingBefore: 0,
        ratingAfter: 0,
        ratingDelta: 0,
        streak: 0,
        badges: [],
      }));

  return (
    <div className="results-screen">
      <img src={stageBackdrop} alt="" className="stage-bg-image" />
      <div className="stage-bg-wash" />

      <div className="versus-results-card server-results-card">
        <div className={`versus-banner is-${outcome.toLowerCase()}`}>
          {outcome === 'WAITING' ? (
            <>
              <Loader2 size={24} className="spin" />
              <span>WAITING FOR OTHER PLAYERS TO FINISH...</span>
            </>
          ) : (
            <>
              <Trophy size={26} />
              <span>
                {outcome === 'VICTORY'
                  ? 'VICTORY · #1'
                  : outcome === 'DRAW'
                  ? 'DRAW'
                  : myOfficial
                  ? `PLACED #${myOfficial.placement}`
                  : 'MATCH COMPLETE'}
              </span>
            </>
          )}
        </div>

        <div className="versus-song-line">
          <div>
            <strong>{song.title}</strong>
            <span className="mode-chip" style={{ background: `${modeMeta.color}18`, color: modeMeta.color }}>
              {modeMeta.label}
            </span>
          </div>
          <span style={{ color: diffMeta.color, fontWeight: 800 }}>{diffMeta.label}</span>
        </div>

        {/* Server-Verified Podium / Standings List (2 to 8 players) */}
        <div className="server-podium-list">
          {entries.map((p) => {
            const isMe = p.playerId === myPlayerId;
            const isWinner = Boolean(officialResults) && p.placement === 1 && !p.tampered;
            return (
              <div
                key={p.playerId}
                className={`podium-row ${isWinner ? 'is-winner' : ''} ${isMe ? 'is-me' : ''}`}
              >
                <div className={`podium-place place-${p.placement}`}>
                  {p.placement === 1 ? <Crown size={16} /> : `#${p.placement}`}
                </div>

                <div className="podium-player">
                  <div className="podium-name-line">
                    <strong>{p.name}</strong>
                    {isMe && <span className="mp-role-tag">YOU</span>}
                    {officialResults && p.streak >= 2 && (
                      <span className="streak-pill">
                        <Flame size={11} /> {p.streak} streak
                      </span>
                    )}
                  </div>
                  <div className="podium-sub">
                    <span>Acc {p.accuracy.toFixed(2)}%</span>
                    <span>·</span>
                    <span>{p.maxCombo}x</span>
                    <span>·</span>
                    <span>
                      P {p.perfect} / G {p.great} / OK {p.ok} / M {p.miss}
                    </span>
                  </div>
                </div>

                <div className="podium-score-col">
                  <div className="podium-score">{p.score.toLocaleString()}</div>
                  <div className="podium-badges-line">
                    <span className="rank-chip">{p.rank}</span>
                    {officialResults && (
                      <span
                        className={`rating-delta ${
                          p.ratingDelta > 0 ? 'pos' : p.ratingDelta < 0 ? 'neg' : ''
                        }`}
                      >
                        {p.ratingAfter} RP ({p.ratingDelta >= 0 ? `+${p.ratingDelta}` : p.ratingDelta})
                      </span>
                    )}
                    {p.tampered ? (
                      <span className="versus-verify-bad">
                        <ShieldAlert size={13} /> Invalidated
                      </span>
                    ) : (
                      <span className="versus-verify-ok">
                        <ShieldCheck size={13} />{' '}
                        {officialResults ? 'Server Verified' : 'Live'}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Quick Reactions Bar */}
        <div className="results-reactions-bar">
          <div className="reaction-buttons">
            {QUICK_EMOTES.map((emote) => (
              <button
                key={emote}
                className="reaction-chip"
                onClick={() => onSendReaction(emote)}
              >
                {emote}
              </button>
            ))}
          </div>
          {reactions.length > 0 && (
            <div className="reaction-feed">
              {reactions.slice(-4).map((r, i) => (
                <span key={`${r.at}-${i}`} className="reaction-bubble">
                  <b>{r.playerName}:</b> {r.emote}
                </span>
              ))}
            </div>
          )}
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
