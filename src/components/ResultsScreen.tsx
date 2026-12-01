import React from 'react';
import { RotateCcw, ArrowLeft, Trophy } from 'lucide-react';
import { DIFFICULTIES, PlayResult, SongEntry } from '../types/game';
import stageBackdrop from '../assets/stage-backdrop.webp';

interface ResultsScreenProps {
  song: SongEntry;
  result: PlayResult;
  onRetry: () => void;
  onBack: () => void;
}

const RANK_COLORS: Record<string, string> = {
  SS: '#7c3aed',
  S: '#8b5cf6',
  A: '#0ea5e9',
  B: '#10b981',
  C: '#f59e0b',
  D: '#f43f5e',
};

export const ResultsScreen: React.FC<ResultsScreenProps> = ({
  song,
  result,
  onRetry,
  onBack,
}) => {
  const diffMeta = DIFFICULTIES[result.difficulty];
  const songRating =
    result.difficulty === 'song' ? song.beatmaps?.song?.songRating : undefined;
  const rankColor = RANK_COLORS[result.rank] || '#7c3aed';

  return (
    <div className="results-screen">
      <img src={stageBackdrop} alt="" className="stage-bg-image" />
      <div className="stage-bg-wash" />

      <div className="results-card">
        <div className="results-header">
          <div>
            <div className="results-eyebrow">
              <span
                className="diff-pill"
                style={{
                  borderColor: songRating?.color || diffMeta.color,
                  color: songRating?.color || diffMeta.color,
                }}
              >
                {diffMeta.label}
                {songRating ? ` · ${songRating.label}` : ''}
              </span>
              {result.gameMode === 'vibe' && <span className="tag-pill is-vibe">VIBE</span>}
              {result.gameMode === 'piano' && <span className="tag-pill is-piano">PIANO</span>}
              {result.noFail && <span className="tag-pill">NO-FAIL</span>}
              {result.isNewBest && (
                <span className="new-best-pill">
                  <Trophy size={13} /> NEW BEST
                </span>
              )}
            </div>
            <h1>{song.title}</h1>
            <p className="results-artist">{song.artist}</p>
          </div>

          <div
            className="rank-badge-lg"
            style={{ color: rankColor, borderColor: `${rankColor}44` }}
          >
            {result.rank}
          </div>
        </div>

        <div className="results-stats-grid">
          <div className="stat-box">
            <span className="stat-label">SCORE</span>
            <span className="stat-num">{result.score.toLocaleString()}</span>
          </div>
          <div className="stat-box">
            <span className="stat-label">ACCURACY</span>
            <span className="stat-num">{result.accuracy.toFixed(2)}%</span>
          </div>
          <div className="stat-box">
            <span className="stat-label">MAX COMBO</span>
            <span className="stat-num">{result.maxCombo}x</span>
          </div>
        </div>

        {result.gameMode === 'vibe' ? (
          <div className="judgment-breakdown is-vibe">
            <div className="judge-item judge-perfect">
              <span>HITS</span>
              <strong>{result.perfect + result.great + result.ok}</strong>
            </div>
            <div className="judge-item judge-miss">
              <span>MISS</span>
              <strong>{result.miss}</strong>
            </div>
          </div>
        ) : (
          <div className="judgment-breakdown">
            <div className="judge-item judge-perfect">
              <span>PERFECT</span>
              <strong>{result.perfect}</strong>
            </div>
            <div className="judge-item judge-great">
              <span>GREAT</span>
              <strong>{result.great}</strong>
            </div>
            <div className="judge-item judge-ok">
              <span>OK</span>
              <strong>{result.ok}</strong>
            </div>
            <div className="judge-item judge-miss">
              <span>MISS</span>
              <strong>{result.miss}</strong>
            </div>
          </div>
        )}

        <div className="results-actions">
          <button className="btn btn-light-ghost" onClick={onBack}>
            <ArrowLeft size={18} /> Back to Library
          </button>
          <button className="btn btn-violet" onClick={onRetry}>
            <RotateCcw size={18} /> Play Again
          </button>
        </div>
      </div>
    </div>
  );
};
