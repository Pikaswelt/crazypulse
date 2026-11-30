import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Trophy,
  Play,
  Sparkles,
  Target,
  Server,
  Flame,
  Crown,
  Users,
} from 'lucide-react';
import { DIFFICULTIES, Difficulty, FriendLiveState, HighScore, SongEntry } from '../types/game';
import {
  MATCH_MODES,
  RecentMatchSummary,
  ServerInfo,
  ServerPlayerProfile,
} from '../multiplayer/protocol';
import { computeLocalRank } from '../engine/localRank';
import stageBackdrop from '../assets/stage-backdrop.webp';
import { getAvatarUrl } from '../assets/avatars';

interface RankingScreenProps {
  songs: SongEntry[];
  playerName: string;
  avatarId?: string;
  friends?: FriendLiveState[];
  connectedServer?: ServerInfo | null;
  myServerProfile?: ServerPlayerProfile | null;
  serverLeaderboard?: ServerPlayerProfile[];
  recentMatches?: RecentMatchSummary[];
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
  avatarId,
  friends = [],
  connectedServer,
  myServerProfile,
  serverLeaderboard = [],
  recentMatches = [],
  onBack,
  onPlayEntry,
}) => {
  const [tab, setTab] = useState<'personal' | 'server'>(
    connectedServer ? 'server' : 'personal'
  );

  const localRank = useMemo(() => computeLocalRank(songs), [songs]);
  const { level, xpPercent, totalScore, clears: totalClears, avgAccuracy } = localRank;

  const friendRankEntries = useMemo(() => {
    const entries = [
      {
        id: 'self',
        name: playerName || 'PulsePlayer',
        avatarId,
        isSelf: true,
        status: 'online' as FriendLiveState['status'],
        rp: localRank.rp,
        tierLabel: localRank.tier.label,
        tierColor: localRank.tier.color,
        level: localRank.level,
        clears: localRank.clears,
        avgAccuracy: localRank.avgAccuracy,
        synced: true,
      },
      ...friends.map((f) => ({
        id: f.friendCode,
        name: f.name,
        avatarId: f.avatarId,
        isSelf: false,
        status: f.status,
        rp: f.rank?.rp ?? -1,
        tierLabel: f.rank?.tierLabel ?? 'Nicht synchronisiert',
        tierColor: f.rank?.tierColor ?? '#94a3b8',
        level: f.rank?.level ?? 1,
        clears: f.rank?.clears ?? 0,
        avgAccuracy: f.rank?.avgAccuracy ?? 0,
        synced: Boolean(f.rank),
      })),
    ];

    return entries.sort((a, b) => {
      if (a.synced !== b.synced) return a.synced ? -1 : 1;
      if (b.rp !== a.rp) return b.rp - a.rp;
      return b.avgAccuracy - a.avgAccuracy;
    });
  }, [friends, playerName, avatarId, localRank]);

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
          <span>Ranking</span>
        </div>
        <div className="topbar-spacer" />

        {connectedServer && (
          <div className="srv-tab-pills">
            <button
              className={`srv-tab-pill ${tab === 'server' ? 'active' : ''}`}
              onClick={() => setTab('server')}
            >
              <Server size={14} /> {connectedServer.name}
            </button>
            <button
              className={`srv-tab-pill ${tab === 'personal' ? 'active' : ''}`}
              onClick={() => setTab('personal')}
            >
              <Trophy size={14} /> Local Plays
            </button>
          </div>
        )}
      </header>

      <div className="ranking-body">
        {tab === 'server' && connectedServer ? (
          <>
            <section className="ranking-profile-card">
              <div className="ranking-profile-left">
                {connectedServer.resolvedIconUrl ? (
                  <img
                    src={connectedServer.resolvedIconUrl}
                    alt=""
                    className="ranking-avatar-lg srv-icon-sq"
                  />
                ) : (
                  <img src={getAvatarUrl(avatarId)} alt="" className="ranking-avatar-lg" />
                )}
                <div>
                  <h2>{connectedServer.name}</h2>
                  <p className="srv-rank-motd">{connectedServer.motd}</p>
                  {myServerProfile && myServerProfile.badges.length > 0 && (
                    <div className="srv-badges-row">
                      {myServerProfile.badges.map((b) => (
                        <span key={b} className="srv-badge-chip">
                          {b}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {myServerProfile && (
                <div className="ranking-kpi-row">
                  <div className="kpi-pill">
                    <Crown size={15} />
                    <div>
                      <span>PULSE RATING</span>
                      <strong>{myServerProfile.rating} RP</strong>
                    </div>
                  </div>
                  <div className="kpi-pill">
                    <Trophy size={15} />
                    <div>
                      <span>RECORD</span>
                      <strong>
                        {myServerProfile.wins}W / {myServerProfile.losses}L
                      </strong>
                    </div>
                  </div>
                  <div className="kpi-pill">
                    <Flame size={15} />
                    <div>
                      <span>BEST STREAK</span>
                      <strong>{myServerProfile.bestStreak}</strong>
                    </div>
                  </div>
                </div>
              )}
            </section>

            <section className="ranking-list-card">
              <div className="section-label-light">SERVER PULSE RATING LEADERBOARD</div>
              {serverLeaderboard.length === 0 ? (
                <div className="empty-light-state">
                  <Trophy size={36} strokeWidth={1.6} />
                  <h3>No server matches yet</h3>
                  <p>Finish a multiplayer room match or solo run while connected to claim #1.</p>
                </div>
              ) : (
                <div className="ranking-rows">
                  {serverLeaderboard.map((p, idx) => (
                    <div key={p.id} className="ranking-row">
                      <div className="rank-pos">#{idx + 1}</div>
                      <div className="ranking-row-info">
                        <div className="ranking-song-title">
                          {p.name}{' '}
                          {p.streak >= 2 && (
                            <span className="streak-pill">
                              <Flame size={11} /> {p.streak}
                            </span>
                          )}
                        </div>
                        <div className="ranking-song-sub">
                          <span>
                            {p.wins}W · {p.losses}L
                          </span>
                          <span>·</span>
                          <span>Avg {p.avgAccuracy.toFixed(1)}%</span>
                          {p.badges.length > 0 && (
                            <>
                              <span>·</span>
                              <span>{p.badges.slice(0, 2).join(', ')}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="ranking-row-score">
                        <strong>{p.rating} RP</strong>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {recentMatches.length > 0 && (
              <section className="ranking-list-card">
                <div className="section-label-light">RECENT SERVER MATCHES</div>
                <div className="ranking-rows">
                  {recentMatches.slice(0, 8).map((m) => {
                    const modeMeta = MATCH_MODES[m.mode] || MATCH_MODES.classic;
                    return (
                      <div key={m.id} className="ranking-row">
                        <div className="ranking-row-info">
                          <div className="ranking-song-title">{m.trackTitle}</div>
                          <div className="ranking-song-sub">
                            <span style={{ color: modeMeta.color, fontWeight: 700 }}>
                              {modeMeta.shortLabel}
                            </span>
                            <span>·</span>
                            <span>{DIFFICULTIES[m.difficulty]?.label || m.difficulty}</span>
                            <span>·</span>
                            <span>{m.playerCount} players</span>
                          </div>
                        </div>
                        <div className="ranking-row-score">
                          <strong>Winner: {m.winnerName}</strong>
                          <span className="rank-chip">{m.winnerScore.toLocaleString()}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        ) : (
          <>
            {/* Player Summary Card */}
            <section className="ranking-profile-card">
              <div className="ranking-profile-left">
                <img src={getAvatarUrl(avatarId)} alt="" className="ranking-avatar-lg" />
                <div>
                  <div className="ranking-name-rank-row">
                    <h2>{playerName || 'PulsePlayer'}</h2>
                    <span
                      className="local-rank-pill"
                      style={{
                        backgroundColor: `${localRank.tier.color}1f`,
                        color: localRank.tier.color,
                        borderColor: `${localRank.tier.color}55`,
                      }}
                    >
                      <Crown size={13} />
                      <span>{localRank.tier.label}</span>
                    </span>
                  </div>
                  <div className="level-row">
                    <span className="level-badge">Lv. {level}</span>
                    <div className="xp-bar-track">
                      <div className="xp-bar-fill" style={{ width: `${xpPercent}%` }} />
                    </div>
                    <span className="xp-label">{xpPercent}%</span>
                  </div>
                  {localRank.nextTier && (
                    <div className="level-row">
                      <span className="xp-label">
                        Rank: {localRank.rp} / {localRank.nextTier.minRp} RP →{' '}
                        {localRank.nextTier.label}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="ranking-kpi-row">
                <div className="kpi-pill">
                  <Crown size={15} />
                  <div>
                    <span>LOCAL RANK</span>
                    <strong style={{ color: localRank.tier.color }}>
                      {localRank.rp.toLocaleString()} RP
                    </strong>
                  </div>
                </div>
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

            {/* Friends Local Rank Leaderboard */}
            {friends.length > 0 && (
              <section className="ranking-list-card">
                <div className="section-label-light">
                  <Users size={13} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                  FREUNDE RANKING (LOKAL · AUTO-SYNC WENN ONLINE)
                </div>
                <div className="ranking-rows">
                  {friendRankEntries.map((entry, idx) => (
                    <div
                      key={entry.id}
                      className={`ranking-row friend-rank-row ${entry.isSelf ? 'is-self' : ''}`}
                    >
                      <div className="rank-pos">#{idx + 1}</div>
                      <img
                        src={getAvatarUrl(entry.avatarId)}
                        alt=""
                        className="friend-row-avatar"
                      />
                      <div className="ranking-row-info">
                        <div className="ranking-song-title">
                          {entry.name} {entry.isSelf ? '(Du)' : ''}
                          {!entry.isSelf && (
                            <span className={`friend-rank-dot is-${entry.status}`}>
                              {entry.status === 'offline' ? 'Offline' : 'Online'}
                            </span>
                          )}
                        </div>
                        <div className="ranking-song-sub">
                          {entry.synced ? (
                            <>
                              <span>Lv. {entry.level}</span>
                              <span>·</span>
                              <span>{entry.clears} Clears</span>
                              <span>·</span>
                              <span>Avg {entry.avgAccuracy.toFixed(1)}%</span>
                            </>
                          ) : (
                            <span>Rank wird synchronisiert, sobald ihr beide online seid</span>
                          )}
                        </div>
                      </div>
                      <div className="ranking-row-score">
                        <span
                          className="friend-rank-tag"
                          style={{
                            backgroundColor: `${entry.tierColor}1f`,
                            color: entry.tierColor,
                            borderColor: `${entry.tierColor}55`,
                          }}
                        >
                          {entry.tierLabel}
                        </span>
                        {entry.synced && <strong>{entry.rp.toLocaleString()} RP</strong>}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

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
          </>
        )}
      </div>
    </div>
  );
};
