import React, { useMemo } from 'react';
import { ArrowLeft, Trophy, Play, Sparkles, Target } from 'lucide-react';
import { DIFFICULTIES, Difficulty, HighScore, SongEntry } from '../types/game';
import { computePlayerLevel } from './MainMenuScreen';
import stageBackdrop from '../assets/stage-backdrop.png';
import avatarArtwork from '../assets/avatar.png';

interface RankingScreenProps {
  songs: SongEntry[];
  playerName: string;
  onBack: () => void;
  onPlayEntry: (song: SongEntry, difficulty: Difficulty) => void;
}

interface RankedPlay {
  song: SongEntry;
  difficulty: Difficulty;
  highScore: HighScore;
}

export const RankingScreen: React.FC<RankingScreenProps> = ({
  songs,
  playerName,
  onBack,
  onPlayEntry,
}) => {
  const { level, xpPercent, totalScore, totalClears } = useMemo(
    () => computePlayerLevel(songs),
    [songs]
  );

  const rankedPlays = useMemo<RankedPlay[]>(() => {
    const list: RankedPlay[] = [];
    for (const song of songs) {
      for (const [diff, hs] of Object.entries(song.highScores)) {
        if (hs) {
          list.push({ song, difficulty: diff as Difficulty, highScore: hs });
        }
      }
    }
    return list.sort((a, b) => b.highScore.score - a.highScore.score);
  }, [songs]);

  const avgAccuracy = useMemo(() => {
    if (rankedPlays.length === 0) return 0;
    const sum = rankedPlays.reduce((acc, p) => acc + p.highScore.accuracy, 0);
    return sum / rankedPlays.length;
  }, [rankedPlays]);

  return (
    <div className="ranking-screen">
      <img src={stageBackdrop} alt="" className="stage-bg-image" />
      <div className="stage-bg-wash" />

      <header className="light-topbar">
        <button className="btn btn-light-ghost" onClick={onBack}>
          <ArrowLeft size={16} />
          <span>Menu</span>
        </button>
        <div className="topbar-page-title">
          <Trophy size={18} />
          <span>Personal Ranking</span>
        </div>
        <div className="topbar-spacer" />
      </header>

      <div className="ranking-body">
        {/* Player Summary Card */}
        <section className="ranking-profile-card">
          <div className="ranking-profile-left">
            <img src={avatarArtwork} alt="" className="ranking-avatar-lg" />
            <div>
              <h2>{playerName || 'PulsePlayer'}</h2>
              <div className="level-row">
                <span className="level-badge">Lv. {level}</span>
                <div className="xp-bar-track">
                  <div className="xp-bar-fill" style={{ width: `${xpPercent}%` }} />
                </div>
                <span className="xp-label">{xpPercent}%</span>
              </div>
            </div>
          </div>

          <div className="ranking-kpi-row">
            <div className="kpi-pill">
              <Sparkles size={15} />
              <div>
                <span>TOTAL SCORE</span>
                <strong>{totalScore.toLocaleString()}</strong>
              </div>
            </div>
            <div className="kpi-pill">
              <Target size={15} />
              <div>
                <span>AVG ACCURACY</span>
                <strong>{totalClears > 0 ? `${avgAccuracy.toFixed(1)}%` : '—'}</strong>
              </div>
            </div>
            <div className="kpi-pill">
              <Trophy size={15} />
              <div>
                <span>CLEARS</span>
                <strong>{totalClears}</strong>
              </div>
            </div>
          </div>
        </section>

        {/* Top Scores List */}
        <section className="ranking-list-card">
          <div className="section-label-light">TOP PERSONAL PLAYS</div>
          {rankedPlays.length === 0 ? (
            <div className="empty-light-state">
              <Trophy size={36} strokeWidth={1.6} />
              <h3>No ranked plays yet</h3>
              <p>Finish a track in Play mode to record your score, rank, and level XP.</p>
            </div>
          ) : (
            <div className="ranking-rows">
              {rankedPlays.map((item, idx) => {
                const diffMeta = DIFFICULTIES[item.difficulty];
                return (
                  <div
                    key={`${item.song.id}-${item.difficulty}`}
                    className="ranking-row"
                    onClick={() => onPlayEntry(item.song, item.difficulty)}
                  >
                    <div className="rank-pos">#{idx + 1}</div>
                    <div className="ranking-row-info">
                      <div className="ranking-song-title">{item.song.title}</div>
                      <div className="ranking-song-sub">
                        <span style={{ color: diffMeta.color, fontWeight: 700 }}>
                          {diffMeta.label}
                        </span>
                        <span>·</span>
                        <span>{item.highScore.accuracy.toFixed(2)}%</span>
                        <span>·</span>
                        <span>{item.highScore.maxCombo}x combo</span>
                      </div>
                    </div>
                    <div className="ranking-row-score">
                      <strong>{item.highScore.score.toLocaleString()}</strong>
                      <span className="rank-chip">{item.highScore.rank}</span>
                      <button
                        className="icon-btn-light"
                        title="Play again"
                        onClick={(e) => {
                          e.stopPropagation();
                          onPlayEntry(item.song, item.difficulty);
                        }}
                      >
                        <Play size={14} fill="currentColor" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
