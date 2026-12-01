import React from 'react';
import { Music2, Piano, Sparkles, Users, Zap } from 'lucide-react';
import { DIFFICULTIES, Difficulty, GameMode, SongDifficultyAssessment } from '../types/game';
import { MATCH_MODES, MatchMode } from '../multiplayer/protocol';
import { SongColorPalette } from '../utils/colorPalette';
import { WaveAmbientBackground } from './WaveAmbientBackground';

export interface CountdownOverlayData {
  title: string;
  artist: string;
  difficulty: Difficulty;
  songRating?: SongDifficultyAssessment;
  gameMode?: GameMode;
  bpm?: number;
  thumbnailUrl?: string;
  isMultiplayer: boolean;
  mode?: MatchMode;
  playerCount?: number;
  seconds: number; // 3, 2, 1, 0 ('GO!')
  totalSeconds: number;
  entering?: boolean;
  wipingOut: boolean;
}

interface CountdownTransitionScreenProps {
  data: CountdownOverlayData;
  palette: SongColorPalette;
}

const RING_R = 96;
const RING_CIRC = 2 * Math.PI * RING_R;

export const CountdownTransitionScreen: React.FC<CountdownTransitionScreenProps> = ({
  data,
  palette,
}) => {
  const diffMeta = DIFFICULTIES[data.difficulty];
  const modeMeta = data.mode ? MATCH_MODES[data.mode] : null;
  const isGo = data.seconds <= 0;
  const isFastTransition = data.totalSeconds <= 0;
  const gameMode: GameMode = data.gameMode ?? 'normal';

  const progress = isGo
    ? 1
    : Math.max(0.08, Math.min(1, (data.totalSeconds - data.seconds + 1) / data.totalSeconds));
  const dashOffset = RING_CIRC * (1 - progress);

  const cssVars = {
    '--cd-c1': palette.primary,
    '--cd-c2': palette.secondary,
    '--cd-c3': palette.accent,
    '--cd-c1-rgb': palette.primaryRgb,
    '--cd-c2-rgb': palette.secondaryRgb,
    '--cd-c3-rgb': palette.accentRgb,
    '--cd-deep-bg': palette.deepBg,
  } as React.CSSProperties;

  return (
    <div
      className={`cd-stage-root ${isFastTransition ? 'is-fast-stage' : ''} ${data.entering ? 'is-entering' : ''} ${data.wipingOut ? 'is-wiping-out' : ''}`}
      style={cssVars}
      role="status"
      aria-live="assertive"
    >
      {/* Main Curtain that cleanly slides off Left -> Right using GPU transform */}
      <div className="cd-curtain">
        {isFastTransition ? (
          <div className="cd-fast-backdrop" aria-hidden="true" />
        ) : (
          <WaveAmbientBackground
            palette={palette}
            tone="dark"
            thumbnailUrl={data.thumbnailUrl}
          />
        )}

        <div className="cd-vignette" />
        <div className="cd-scanlines" aria-hidden="true" />

        <div className="cd-content">
          {/* Eyebrow Status Pill */}
          <div className="cd-eyebrow-pill">
            {data.isMultiplayer ? (
              <>
                <Users size={13} />
                <span>
                  SERVER SYNC · {modeMeta ? modeMeta.label.toUpperCase() : 'MULTIPLAYER'}
                  {data.playerCount && data.playerCount > 1
                    ? ` · ${data.playerCount} PLAYERS`
                    : ''}
                </span>
              </>
            ) : gameMode === 'piano' ? (
              <>
                <Piano size={13} />
                <span>PIANO TILES · BEREIT MACHEN</span>
              </>
            ) : gameMode === 'vibe' ? (
              <>
                <Zap size={13} />
                <span>VIBE HOVER · BEREIT MACHEN</span>
              </>
            ) : (
              <>
                <Sparkles size={13} />
                <span>GET READY · SYNCING STAGE</span>
              </>
            )}
          </div>

          {/* Center Kinetic Countdown Ring + Shockwave Pulses (shown only when counting down) */}
          {data.totalSeconds > 0 && (
            <div className="cd-ring-stage">
              <div key={`pulse-${data.seconds}`} className="cd-shockwave" />
              <div key={`pulse2-${data.seconds}`} className="cd-shockwave is-delayed" />

              <svg className="cd-ring-svg" viewBox="0 0 220 220">
                <defs>
                  <linearGradient id="cdRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor={palette.accent} />
                    <stop offset="50%" stopColor={palette.primary} />
                    <stop offset="100%" stopColor={palette.secondary} />
                  </linearGradient>
                </defs>
                <circle className="cd-ring-track" cx="110" cy="110" r={RING_R} />
                <circle
                  className="cd-ring-fill"
                  cx="110"
                  cy="110"
                  r={RING_R}
                  stroke="url(#cdRingGrad)"
                  strokeDasharray={RING_CIRC}
                  strokeDashoffset={dashOffset}
                />
              </svg>

              <div
                key={`num-${data.seconds}`}
                className={`cd-number ${isGo ? 'is-go' : ''}`}
              >
                {isGo ? 'GO!' : data.seconds}
              </div>
            </div>
          )}

          {/* Glass Track Showcase Card */}
          <div className="cd-track-card">
            <div className="cd-track-thumb">
              {data.thumbnailUrl ? (
                <img src={data.thumbnailUrl} alt="" />
              ) : (
                <Music2 size={24} />
              )}
            </div>
            <div className="cd-track-info">
              <div className="cd-track-badges">
                <span
                  className="cd-diff-chip"
                  style={{
                    borderColor: data.songRating?.color || diffMeta.color,
                    color: data.songRating?.color || diffMeta.color,
                  }}
                >
                  {diffMeta.label}
                  {data.songRating ? ` (${data.songRating.label})` : ''} ·{' '}
                  {gameMode === 'piano'
                    ? '4 Lanes'
                    : gameMode === 'vibe'
                    ? 'Hover'
                    : `Keys 1–${
                        data.songRating
                          ? DIFFICULTIES[data.songRating.tier].maxNumber
                          : diffMeta.maxNumber
                      }`}
                </span>
                {data.bpm ? (
                  <span className="cd-meta-chip">
                    <Zap size={11} /> {data.bpm} BPM
                  </span>
                ) : null}
                {modeMeta && modeMeta.speedRate > 1 && (
                  <span className="cd-meta-chip is-speed">
                    {modeMeta.speedRate}x SPEED
                  </span>
                )}
              </div>
              <h3>{data.title}</h3>
              <p>{data.artist}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Luminous Left-to-Right Wipe Leading Edge Beam */}
      {data.wipingOut && <div className="cd-wipe-beam" aria-hidden="true" />}
    </div>
  );
};
