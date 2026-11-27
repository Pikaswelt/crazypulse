import React from 'react';
import { RotateCcw, ArrowLeft, Trophy } from 'lucide-react';
import { DIFFICULTIES, PlayResult, SongEntry } from '../types/game';

interface ResultsScreenProps {
  song: SongEntry;
  result: PlayResult;
  onRetry: () => void;
  onBack: () => void;
}

const RANK_COLORS: Record<string, string> = {
  SS: '#38bdf8',
  S: '#38bdf8',
  A: '#34d399',
  B: '#a78bfa',
  C: '#fbbf24',
  D: '#f43f5e',
};

export const ResultsScreen: React.FC<ResultsScreenProps> = ({
  song,
  result,
  onRetry,
  onBack,
}) => {
  const diffMeta = DIFFICULTIES[result.difficulty];
  const rankColor = RANK_COLORS[result.rank] || '#ffffff';

  return (
    <div className="results-screen">
      {song.thumbnailUrl && (
        <div
          className="results-backdrop"
          style={{ backgroundImage: `url(${song.thumbnailUrl})` }}
        />
      )}
      <div className="results-card">
        <div className="results-header">
          <div>
            <div className="results-eyebrow">
              <span
                className="diff-pill"
                style={{ borderColor: diffMeta.color, color: diffMeta.color }}
              >
                {diffMeta.label}
              </span>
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
            style={{ color: rankColor, borderColor: `${rankColor}55` }}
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

        <div className="results-actions">
          <button className="btn btn-ghost" onClick={onBack}>
            <ArrowLeft size={18} /> Back to Library
          </button>
          <button className="btn btn-primary" onClick={onRetry}>
            <RotateCcw size={18} /> Play Again
          </button>
        </div>
      </div>
    </div>
  );
};
