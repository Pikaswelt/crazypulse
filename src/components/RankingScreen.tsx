import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Trophy,
  Play,
  Sparkles,
  Target,
  Flame,
  Crown,
  Users,
  Cloud,
  Film,
  Activity,
  RefreshCw,
  CheckCircle2,
  Search,
  ChevronRight,
  X,
  Loader2,
  Swords,
} from 'lucide-react';
import {
  DEFAULT_OFFICIAL_SERVER_ADDRESS,
  DIFFICULTIES,
  Difficulty,
  FriendLiveState,
  HighScore,
  SongEntry,
} from '../types/game';
import {
  CloudLeaderboardResponse,
  CloudPlayerDetailResponse,
  CloudVideoDetailResponse,
  MATCH_MODES,
  RecentMatchSummary,
  ServerInfo,
  ServerPlayerProfile,
} from '../multiplayer/protocol';
import {
  fetchCloudLeaderboard,
  fetchCloudPlayerDetail,
  fetchCloudVideoDetail,
  isCustomLeaderboardVideoId,
} from '../multiplayer/cloudLeaderboard';
import { computeLocalRank } from '../engine/localRank';
import stageBackdrop from '../assets/stage-backdrop.webp';
import { getAvatarUrl } from '../assets/avatars';

interface RankingScreenProps {
  songs: SongEntry[];
  playerId: string;
  playerName: string;
  avatarId?: string;
  friends?: FriendLiveState[];
  connectedServer?: ServerInfo | null;
  connectedAddress?: string;
  myServerProfile?: ServerPlayerProfile | null;
  serverLeaderboard?: ServerPlayerProfile[];
  recentMatches?: RecentMatchSummary[];
  cloudBackfillDone?: boolean;
  cloudSyncing?: boolean;
  onSyncCloud?: () => Promise<{
    ok: boolean;
    insertedCount: number;
    skippedCount: number;
  }>;
  onBack: () => void;
  onPlayEntry: (song: SongEntry, difficulty: Difficulty) => void;
  onPlayCloudVideo?: (youtubeId: string, difficulty: Difficulty) => void;
}

interface RankedPlay {
  song: SongEntry;
  difficulty: Difficulty;
  highScore: HighScore;
  playCount: number;
}

type CloudSubTab = 'players' | 'videos' | 'recent' | 'matches';
type PlayerSort = 'rp' | 'plays' | 'accuracy' | 'score';
type VideoSort = 'plays' | 'score' | 'recent';

function formatRelativeTime(ts?: number): string {
  if (!ts || ts <= 0) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'gerade eben';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `vor ${diffMin} Min.`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `vor ${diffHr} Std.`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `vor ${diffDays} T.`;
  return new Date(ts).toLocaleDateString('de-DE');
}

function formatGameModeLabel(mode?: string): string {
  if (mode === 'piano') return 'Piano';
  if (mode === 'vibe') return 'Vibe';
  return 'Normal';
}

function formatProgressPercent(progress?: number): number {
  const raw = Number(progress ?? 1);
  if (!Number.isFinite(raw)) return 100;
  return Math.max(0, Math.min(100, Math.round(raw * 100)));
}

export const RankingScreen: React.FC<RankingScreenProps> = ({
  songs,
  playerId,
  playerName,
  avatarId,
  friends = [],
  connectedServer,
  connectedAddress,
  myServerProfile,
  serverLeaderboard = [],
  recentMatches = [],
  cloudBackfillDone = false,
  cloudSyncing = false,
  onSyncCloud,
  onBack,
  onPlayEntry,
  onPlayCloudVideo,
}) => {
  const [tab, setTab] = useState<'cloud' | 'personal'>('cloud');
  const [cloudSubTab, setCloudSubTab] = useState<CloudSubTab>('players');
  const [playerSort, setPlayerSort] = useState<PlayerSort>('rp');
  const [videoSort, setVideoSort] = useState<VideoSort>('plays');
  const [videoSearch, setVideoSearch] = useState('');

  const targetAddress = connectedAddress || DEFAULT_OFFICIAL_SERVER_ADDRESS;
  const serverLabel = connectedServer?.name || 'Cloudflare Global';

  const [cloudData, setCloudData] = useState<CloudLeaderboardResponse | null>(null);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudError, setCloudError] = useState('');

  const [selectedPlayerDetail, setSelectedPlayerDetail] =
    useState<CloudPlayerDetailResponse | null>(null);
  const [selectedVideoDetail, setSelectedVideoDetail] =
    useState<CloudVideoDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string>('');

  const loadCloudData = useCallback(async () => {
    setCloudLoading(true);
    setCloudError('');
    try {
      const data = await fetchCloudLeaderboard(targetAddress, {
        sort: playerSort,
        videoSort,
        search: videoSearch.trim() || undefined,
      });
      setCloudData(data);
    } catch (err) {
      setCloudError(
        err instanceof Error
          ? err.message
          : 'Cloud-Leaderboard konnte nicht geladen werden.'
      );
    } finally {
      setCloudLoading(false);
    }
  }, [targetAddress, playerSort, videoSort, videoSearch]);

  useEffect(() => {
    if (tab !== 'cloud') return;
    const timer = window.setTimeout(() => {
      loadCloudData();
    }, videoSearch ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [tab, loadCloudData, videoSearch]);

  const handleOpenPlayerDetail = async (targetId: string) => {
    setSelectedVideoDetail(null);
    setDetailLoading(true);
    try {
      const detail = await fetchCloudPlayerDetail(targetId, targetAddress);
      setSelectedPlayerDetail(detail);
    } catch {
      // ignore transient error
    } finally {
      setDetailLoading(false);
    }
  };

  const handleOpenVideoDetail = async (youtubeId: string) => {
    setSelectedPlayerDetail(null);
    setDetailLoading(true);
    try {
      const detail = await fetchCloudVideoDetail(youtubeId, targetAddress);
      setSelectedVideoDetail(detail);
    } catch {
      // ignore transient error
    } finally {
      setDetailLoading(false);
    }
  };

  const handleTriggerSync = async () => {
    if (!onSyncCloud) return;
    setSyncFeedback('');
    try {
      const res = await onSyncCloud();
      if (res.ok) {
        setSyncFeedback(
          res.insertedCount > 0
            ? `${res.insertedCount} bestehende Plays synchronisiert!`
            : 'Alle lokalen Plays sind bereits in der Cloud.'
        );
        loadCloudData();
      } else {
        setSyncFeedback('Synchronisation läuft bereits.');
      }
    } catch {
      setSyncFeedback('Cloud gerade nicht erreichbar — wird später erneut versucht.');
    }
  };

  const localRank = useMemo(() => computeLocalRank(songs), [songs]);
  const { level, xpPercent, totalScore, clears: totalClears, avgAccuracy } = localRank;

  const effectivePlayers =
    cloudData?.players && cloudData.players.length > 0
      ? cloudData.players
      : serverLeaderboard;
  const effectiveMatches =
    cloudData?.recentMatches && cloudData.recentMatches.length > 0
      ? cloudData.recentMatches
      : recentMatches;

  const myCloudProfile = useMemo(() => {
    return (
      effectivePlayers.find((p) => p.id === playerId) || myServerProfile || null
    );
  }, [effectivePlayers, playerId, myServerProfile]);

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
          const d = diff as Difficulty;
          list.push({
            song,
            difficulty: d,
            highScore: hs,
            playCount: Math.max(1, song.playCounts?.[d] ?? 1),
          });
        }
      }
    }
    return list.sort((a, b) => b.highScore.score - a.highScore.score);
  }, [songs]);

  const renderVideoThumb = (
    youtubeId: string,
    thumbnailUrl?: string,
    isCustom?: boolean
  ) => {
    const custom = isCustom ?? isCustomLeaderboardVideoId(youtubeId);
    if (!custom && thumbnailUrl) {
      return <img src={thumbnailUrl} alt="" className="cloud-video-thumb" loading="lazy" />;
    }
    return (
      <div className="cloud-video-thumb-placeholder" title="Eigenes Video">
        <Film size={18} />
      </div>
    );
  };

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
          <span>Rankings</span>
        </div>
        <div className="topbar-spacer" />

        <div className="srv-tab-pills">
          <button
            className={`srv-tab-pill ${tab === 'cloud' ? 'active' : ''}`}
            onClick={() => setTab('cloud')}
          >
            <Cloud size={14} /> {serverLabel}
          </button>
          <button
            className={`srv-tab-pill ${tab === 'personal' ? 'active' : ''}`}
            onClick={() => setTab('personal')}
          >
            <Trophy size={14} /> Meine Plays
          </button>
        </div>
      </header>

      <div className="ranking-body">
        {tab === 'cloud' ? (
          <>
            {/* Player Cloud Summary Card */}
            <section className="ranking-profile-card">
              <div className="ranking-profile-left">
                {connectedServer?.resolvedIconUrl ? (
                  <img
                    src={connectedServer.resolvedIconUrl}
                    alt=""
                    className="ranking-avatar-lg srv-icon-sq"
                  />
                ) : (
                  <img
                    src={getAvatarUrl(myCloudProfile?.avatarId || avatarId)}
                    alt=""
                    className="ranking-avatar-lg"
                  />
                )}
                <div>
                  <div className="ranking-name-rank-row">
                    <h2>{myCloudProfile?.name || playerName || 'PulsePlayer'}</h2>
                    <span
                      className="local-rank-pill"
                      style={{
                        backgroundColor: `${myCloudProfile?.tierColor || localRank.tier.color}1f`,
                        color: myCloudProfile?.tierColor || localRank.tier.color,
                        borderColor: `${myCloudProfile?.tierColor || localRank.tier.color}55`,
                      }}
                    >
                      <Crown size={13} />
                      <span>{myCloudProfile?.tierLabel || localRank.tier.label}</span>
                    </span>
                  </div>
                  <p className="srv-rank-motd">
                    {cloudData?.stats
                      ? `${cloudData.stats.totalPlayers} Spieler · ${cloudData.stats.totalVideos} Videos · ${cloudData.stats.totalPlays} Plays in der Cloud`
                      : connectedServer?.motd ||
                        'Globales Cloudflare Leaderboard für alle Spieler & Videos'}
                  </p>
                  {myCloudProfile && myCloudProfile.badges?.length > 0 && (
                    <div className="srv-badges-row">
                      {myCloudProfile.badges.map((b) => (
                        <span key={b} className="srv-badge-chip">
                          {b}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="ranking-kpi-row">
                <div className="kpi-pill">
                  <Crown size={15} />
                  <div>
                    <span>CLOUD RP</span>
                    <strong>
                      {(myCloudProfile?.cloudRp ?? localRank.rp).toLocaleString()} RP
                    </strong>
                  </div>
                </div>
                <div className="kpi-pill">
                  <Activity size={15} />
                  <div>
                    <span>GESPIELT</span>
                    <strong>{myCloudProfile?.totalPlays ?? totalClears}×</strong>
                  </div>
                </div>
                <div className="kpi-pill">
                  <Film size={15} />
                  <div>
                    <span>VIDEOS</span>
                    <strong>{myCloudProfile?.uniqueVideos ?? songs.length}</strong>
                  </div>
                </div>
                <div className="kpi-pill">
                  <Target size={15} />
                  <div>
                    <span>Ø ACCURACY</span>
                    <strong>
                      {(myCloudProfile?.avgAccuracy ?? avgAccuracy) > 0
                        ? `${(myCloudProfile?.avgAccuracy ?? avgAccuracy).toFixed(1)}%`
                        : '—'}
                    </strong>
                  </div>
                </div>
              </div>
            </section>

            {/* Sub-Tabs + Actions */}
            <div className="cloud-toolbar-row">
              <div className="srv-tab-pills">
                <button
                  className={`srv-tab-pill ${cloudSubTab === 'players' ? 'active' : ''}`}
                  onClick={() => setCloudSubTab('players')}
                >
                  <Users size={14} /> Spieler ({effectivePlayers.length})
                </button>
                <button
                  className={`srv-tab-pill ${cloudSubTab === 'videos' ? 'active' : ''}`}
                  onClick={() => setCloudSubTab('videos')}
                >
                  <Film size={14} /> Videos ({cloudData?.videos.length ?? 0})
                </button>
                <button
                  className={`srv-tab-pill ${cloudSubTab === 'recent' ? 'active' : ''}`}
                  onClick={() => setCloudSubTab('recent')}
                >
                  <Activity size={14} /> Letzte Plays ({cloudData?.recentPlays.length ?? 0})
                </button>
                {effectiveMatches.length > 0 && (
                  <button
                    className={`srv-tab-pill ${cloudSubTab === 'matches' ? 'active' : ''}`}
                    onClick={() => setCloudSubTab('matches')}
                  >
                    <Swords size={14} /> MP Matches ({effectiveMatches.length})
                  </button>
                )}
              </div>

              <div className="cloud-toolbar-actions">
                {onSyncCloud && (
                  <button
                    type="button"
                    className="btn btn-light-ghost btn-xs"
                    onClick={handleTriggerSync}
                    disabled={cloudSyncing}
                    title="Bestehende lokale Scores einmalig mit der Cloud abgleichen"
                  >
                    {cloudSyncing ? (
                      <Loader2 size={13} className="spin" />
                    ) : cloudBackfillDone ? (
                      <CheckCircle2 size={13} />
                    ) : (
                      <RefreshCw size={13} />
                    )}
                    <span>{cloudBackfillDone ? 'Sync OK' : 'Jetzt syncen'}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-light-ghost btn-xs"
                  onClick={loadCloudData}
                  disabled={cloudLoading}
                >
                  <RefreshCw size={13} className={cloudLoading ? 'spin' : ''} />
                  <span>Aktualisieren</span>
                </button>
              </div>
            </div>

            {syncFeedback && <div className="cloud-sync-banner">{syncFeedback}</div>}

            {cloudError && (
              <div className="mp-error-banner">
                <span>{cloudError}</span>
              </div>
            )}

            {/* SUB-TAB 1: PLAYERS */}
            {cloudSubTab === 'players' && (
              <section className="ranking-list-card">
                <div className="cloud-section-head">
                  <div className="section-label-light">
                    CLOUD SPIELER-RANKING (KLICKE FÜR VIDEO-DETAILS)
                  </div>
                  <div className="cloud-sort-pills">
                    {(
                      [
                        ['rp', 'RP Ranking'],
                        ['plays', 'Meiste Plays'],
                        ['accuracy', 'Accuracy'],
                        ['score', 'Gesamt-Score'],
                      ] as [PlayerSort, string][]
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        className={`cloud-sort-chip ${playerSort === key ? 'active' : ''}`}
                        onClick={() => setPlayerSort(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {cloudLoading && effectivePlayers.length === 0 ? (
                  <div className="empty-light-state">
                    <Loader2 size={32} className="spin" />
                    <h3>Lade Cloudflare Leaderboard...</h3>
                  </div>
                ) : effectivePlayers.length === 0 ? (
                  <div className="empty-light-state">
                    <Trophy size={36} strokeWidth={1.6} />
                    <h3>Noch keine Cloud-Plays</h3>
                    <p>
                      Spiele einen Song oder synchronisiere deine bestehenden Scores, um Platz #1 zu übernehmen.
                    </p>
                  </div>
                ) : (
                  <div className="ranking-rows">
                    {effectivePlayers.map((p, idx) => {
                      const isSelf = p.id === playerId;
                      const tierColor = p.tierColor || '#7c3aed';
                      const tierLabel = p.tierLabel || 'Unranked';
                      const plays = p.totalPlays ?? p.matchesPlayed ?? 0;
                      const videosCount = p.uniqueVideos ?? 0;
                      const rpValue = p.cloudRp ?? p.rating;
                      return (
                        <div
                          key={p.id}
                          className={`ranking-row ${isSelf ? 'is-self' : ''}`}
                          onClick={() => handleOpenPlayerDetail(p.id)}
                        >
                          <div className={`rank-pos rank-top-${idx < 3 ? idx + 1 : 'n'}`}>
                            #{idx + 1}
                          </div>
                          <img
                            src={getAvatarUrl(p.avatarId)}
                            alt=""
                            className="friend-row-avatar"
                          />
                          <div className="ranking-row-info">
                            <div className="ranking-song-title">
                              {p.name} {isSelf ? '(Du)' : ''}
                              <span
                                className="friend-rank-tag"
                                style={{
                                  backgroundColor: `${tierColor}1f`,
                                  color: tierColor,
                                  borderColor: `${tierColor}55`,
                                }}
                              >
                                {tierLabel}
                              </span>
                              {p.streak >= 2 && (
                                <span className="streak-pill">
                                  <Flame size={11} /> {p.streak}
                                </span>
                              )}
                            </div>
                            <div className="ranking-song-sub">
                              <span>{plays}× gespielt</span>
                              <span>·</span>
                              <span>{videosCount} Videos</span>
                              <span>·</span>
                              <span>Ø {p.avgAccuracy.toFixed(1)}%</span>
                              {p.bestRank && (
                                <>
                                  <span>·</span>
                                  <span>Best: {p.bestRank}</span>
                                </>
                              )}
                              {p.topVideoTitle && (
                                <>
                                  <span>·</span>
                                  <span className="cloud-sub-ellipsis">
                                    Top: {p.topVideoTitle}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                          <div className="ranking-row-score">
                            <div className="cloud-score-stack">
                              <strong>{rpValue.toLocaleString()} RP</strong>
                              {p.matchesPlayed > 0 && (
                                <span className="cloud-sub-meta">
                                  {p.wins}W / {p.losses}L
                                </span>
                              )}
                            </div>
                            <ChevronRight size={16} className="cloud-row-chevron" />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* SUB-TAB 2: VIDEOS */}
            {cloudSubTab === 'videos' && (
              <section className="ranking-list-card">
                <div className="cloud-section-head">
                  <div className="section-label-light">
                    GESPIELTE VIDEOS (KLICKE FÜR USER-RANKING PRO VIDEO)
                  </div>
                  <div className="cloud-video-controls">
                    <div className="cloud-search-box">
                      <Search size={13} />
                      <input
                        type="text"
                        placeholder="Video oder Spieler suchen..."
                        value={videoSearch}
                        onChange={(e) => setVideoSearch(e.target.value)}
                      />
                    </div>
                    <div className="cloud-sort-pills">
                      {(
                        [
                          ['plays', 'Meistgespielt'],
                          ['score', 'Bester Score'],
                          ['recent', 'Zuletzt'],
                        ] as [VideoSort, string][]
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          className={`cloud-sort-chip ${videoSort === key ? 'active' : ''}`}
                          onClick={() => setVideoSort(key)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {!cloudData || cloudData.videos.length === 0 ? (
                  <div className="empty-light-state">
                    <Film size={36} strokeWidth={1.6} />
                    <h3>Keine Videos gefunden</h3>
                    <p>Gespielte YouTube- und eigene Videos erscheinen hier mit Play-Anzahl und Rekorden.</p>
                  </div>
                ) : (
                  <div className="ranking-rows">
                    {cloudData.videos.map((v, idx) => {
                      const diffMeta = DIFFICULTIES[v.bestDifficulty] || DIFFICULTIES.normal;
                      const custom = v.isCustom ?? isCustomLeaderboardVideoId(v.youtubeId);
                      return (
                        <div
                          key={v.youtubeId}
                          className="ranking-row"
                          onClick={() => handleOpenVideoDetail(v.youtubeId)}
                        >
                          <div className={`rank-pos rank-top-${idx < 3 ? idx + 1 : 'n'}`}>
                            #{idx + 1}
                          </div>
                          {renderVideoThumb(v.youtubeId, v.thumbnailUrl, custom)}
                          <div className="ranking-row-info">
                            <div className="ranking-song-title">
                              {v.title}
                              {custom && <span className="cloud-custom-tag">Eigenes Video</span>}
                            </div>
                            <div className="ranking-song-sub">
                              <span>
                                <strong>{v.playCount}×</strong> gespielt
                              </span>
                              <span>·</span>
                              <span>{v.uniquePlayers} Spieler</span>
                              <span>·</span>
                              <span>Ø {v.avgAccuracy.toFixed(1)}%</span>
                              <span>·</span>
                              <span>
                                Rekord: <strong>{v.bestPlayerName}</strong> (
                                <span style={{ color: diffMeta.color }}>{diffMeta.label}</span>)
                              </span>
                            </div>
                          </div>
                          <div className="ranking-row-score">
                            <div className="cloud-score-stack">
                              <strong>{v.bestScore.toLocaleString()}</strong>
                              <span className="cloud-sub-meta">
                                {v.bestAccuracy.toFixed(1)}% · {formatRelativeTime(v.lastPlayedAt)}
                              </span>
                            </div>
                            <span className="rank-chip">{v.bestRank}</span>
                            {!custom && onPlayCloudVideo && (
                              <button
                                type="button"
                                className="icon-btn-light"
                                title="Dieses Video spielen"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onPlayCloudVideo(v.youtubeId, v.bestDifficulty || 'normal');
                                }}
                              >
                                <Play size={14} fill="currentColor" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* SUB-TAB 3: RECENT PLAYS */}
            {cloudSubTab === 'recent' && (
              <section className="ranking-list-card">
                <div className="section-label-light">
                  AKTIVITÄTS-FEED — WER HAT WAS WIE GUT GESPIELT
                </div>
                {!cloudData || cloudData.recentPlays.length === 0 ? (
                  <div className="empty-light-state">
                    <Activity size={36} strokeWidth={1.6} />
                    <h3>Noch keine Plays</h3>
                    <p>Sobald ein Spieler einen Track abschließt, erscheint der Run hier live.</p>
                  </div>
                ) : (
                  <div className="ranking-rows">
                    {cloudData.recentPlays.map((run) => {
                      const diffMeta = DIFFICULTIES[run.difficulty] || DIFFICULTIES.normal;
                      const custom = run.isCustom ?? isCustomLeaderboardVideoId(run.youtubeId);
                      return (
                        <div
                          key={run.id}
                          className="ranking-row"
                          onClick={() => handleOpenVideoDetail(run.youtubeId)}
                        >
                          <img
                            src={getAvatarUrl(run.avatarId)}
                            alt=""
                            className="friend-row-avatar"
                          />
                          <div className="ranking-row-info">
                            <div className="ranking-song-title">
                              <strong>{run.playerName}</strong> · {run.title}
                              {custom && <span className="cloud-custom-tag">Eigenes Video</span>}
                              {run.failed && <span className="cloud-fail-tag">Failed</span>}
                              <span
                                className={`cloud-progress-tag ${
                                  formatProgressPercent(run.progress) >= 99 ? 'is-full' : ''
                                }`}
                              >
                                {formatProgressPercent(run.progress)}% geschafft
                              </span>
                              {run.verified && (
                                <span className="cloud-verified-tag" title="Serverseitig verifizierter Run">
                                  Verifiziert
                                </span>
                              )}
                            </div>
                            <div className="ranking-song-sub">
                              <span style={{ color: diffMeta.color, fontWeight: 700 }}>
                                {diffMeta.label}
                              </span>
                              <span>·</span>
                              <span>{formatGameModeLabel(run.gameMode)}</span>
                              <span>·</span>
                              <span>{run.playSource === 'multiplayer' ? 'MP' : 'Solo'}</span>
                              <span>·</span>
                              <span>{run.accuracy.toFixed(2)}%</span>
                              <span>·</span>
                              <span>{run.maxCombo}× Combo</span>
                              <span>·</span>
                              <span>{formatRelativeTime(run.playedAt)}</span>
                            </div>
                          </div>
                          <div className="ranking-row-score">
                            <strong>{run.score.toLocaleString()}</strong>
                            <span className="rank-chip">{run.rank}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* SUB-TAB 4: RECENT MULTIPLAYER MATCHES */}
            {cloudSubTab === 'matches' && effectiveMatches.length > 0 && (
              <section className="ranking-list-card">
                <div className="section-label-light">LETZTE MULTIPLAYER MATCHES</div>
                <div className="ranking-rows">
                  {effectiveMatches.slice(0, 15).map((m) => {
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
                            <span>{m.playerCount} Spieler</span>
                            <span>·</span>
                            <span>{formatRelativeTime(m.playedAt)}</span>
                          </div>
                        </div>
                        <div className="ranking-row-score">
                          <strong>Sieger: {m.winnerName}</strong>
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

            {/* Cloud Sync Status Strip */}
            {onSyncCloud && (
              <section className="ranking-sync-card">
                <div>
                  <strong>Cloud-Synchronisation</strong>
                  <p>
                    {cloudBackfillDone
                      ? 'Alle bestehenden YouTube- & eigenen Video-Scores wurden mit dem Cloudflare-Server synchronisiert.'
                      : 'Deine bisherigen lokalen Highscores warten auf die einmalige Synchronisation mit dem Cloudflare-Server.'}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-violet btn-xs"
                  onClick={handleTriggerSync}
                  disabled={cloudSyncing}
                >
                  {cloudSyncing ? (
                    <Loader2 size={14} className="spin" />
                  ) : (
                    <RefreshCw size={14} />
                  )}
                  <span>{cloudSyncing ? 'Synchronisiere...' : 'Jetzt nachsynchronisieren'}</span>
                </button>
              </section>
            )}

            {syncFeedback && <div className="cloud-sync-banner">{syncFeedback}</div>}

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
                    const custom = isCustomLeaderboardVideoId(item.song.youtubeId);
                    return (
                      <div
                        key={`${item.song.id}-${item.difficulty}`}
                        className="ranking-row"
                        onClick={() => onPlayEntry(item.song, item.difficulty)}
                      >
                        <div className="rank-pos">#{idx + 1}</div>
                        <div className="ranking-row-info">
                          <div className="ranking-song-title">
                            {item.song.title}
                            {custom && <span className="cloud-custom-tag">Eigenes Video</span>}
                          </div>
                          <div className="ranking-song-sub">
                            <span style={{ color: diffMeta.color, fontWeight: 700 }}>
                              {diffMeta.label}
                            </span>
                            <span>·</span>
                            <span>{item.playCount}× gespielt</span>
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

      {/* Player Detail Modal */}
      {(selectedPlayerDetail || (detailLoading && !selectedVideoDetail)) && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!detailLoading) setSelectedPlayerDetail(null);
          }}
        >
          <div
            className="modal-card light-modal cloud-detail-modal"
            onClick={(e) => e.stopPropagation()}
          >
            {detailLoading && !selectedPlayerDetail ? (
              <div className="empty-light-state">
                <Loader2 size={32} className="spin" />
                <h3>Lade Spieler-Statistiken...</h3>
              </div>
            ) : selectedPlayerDetail ? (
              <>
                <div className="modal-header">
                  <div className="ranking-profile-left">
                    <img
                      src={getAvatarUrl(selectedPlayerDetail.profile.avatarId)}
                      alt=""
                      className="ranking-avatar-lg"
                    />
                    <div>
                      <div className="ranking-name-rank-row">
                        <h2>{selectedPlayerDetail.profile.name}</h2>
                        <span
                          className="local-rank-pill"
                          style={{
                            backgroundColor: `${selectedPlayerDetail.profile.tierColor || '#7c3aed'}1f`,
                            color: selectedPlayerDetail.profile.tierColor || '#7c3aed',
                            borderColor: `${selectedPlayerDetail.profile.tierColor || '#7c3aed'}55`,
                          }}
                        >
                          {selectedPlayerDetail.profile.tierLabel || 'Unranked'}
                        </span>
                      </div>
                      <p className="srv-rank-motd">
                        {(selectedPlayerDetail.profile.cloudRp ?? selectedPlayerDetail.profile.rating).toLocaleString()} RP ·{' '}
                        {selectedPlayerDetail.profile.totalPlays ?? 0}× gespielt ·{' '}
                        {selectedPlayerDetail.profile.uniqueVideos ?? 0} Videos ·{' '}
                        Ø {selectedPlayerDetail.profile.avgAccuracy.toFixed(1)}%
                      </p>
                    </div>
                  </div>
                  <button
                    className="icon-btn-light"
                    onClick={() => setSelectedPlayerDetail(null)}
                    aria-label="Schließen"
                  >
                    <X size={20} />
                  </button>
                </div>

                <div className="cloud-detail-scroll">
                  <div className="section-label-light">
                    GESPIELTE VIDEOS ({selectedPlayerDetail.videos.length})
                  </div>
                  {selectedPlayerDetail.videos.length === 0 ? (
                    <p className="cloud-empty-hint">Keine Video-Daten vorhanden.</p>
                  ) : (
                    <div className="ranking-rows">
                      {selectedPlayerDetail.videos.map((uv) => {
                        const diffMeta = DIFFICULTIES[uv.difficulty] || DIFFICULTIES.normal;
                        const custom = uv.isCustom ?? isCustomLeaderboardVideoId(uv.youtubeId);
                        return (
                          <div
                            key={`${uv.youtubeId}-${uv.difficulty}`}
                            className="ranking-row"
                            onClick={() => handleOpenVideoDetail(uv.youtubeId)}
                          >
                            {renderVideoThumb(uv.youtubeId, uv.thumbnailUrl, custom)}
                            <div className="ranking-row-info">
                              <div className="ranking-song-title">
                                {uv.title}
                                {custom && (
                                  <span className="cloud-custom-tag">Eigenes Video</span>
                                )}
                              </div>
                              <div className="ranking-song-sub">
                                <span style={{ color: diffMeta.color, fontWeight: 700 }}>
                                  {diffMeta.label}
                                </span>
                                <span>·</span>
                                <span>{formatGameModeLabel(uv.gameMode)}</span>
                                <span>·</span>
                                <span>
                                  <strong>{uv.playCount}×</strong> gespielt ({uv.clearCount} Clear)
                                </span>
                                <span>·</span>
                                <span>Best: {uv.bestAccuracy.toFixed(1)}% (Ø {uv.avgAccuracy.toFixed(1)}%)</span>
                                <span>·</span>
                                <span>{formatProgressPercent(uv.bestProgress)}% geschafft</span>
                                <span>·</span>
                                <span>{uv.bestMaxCombo}× Combo</span>
                              </div>
                            </div>
                            <div className="ranking-row-score">
                              <div className="cloud-score-stack">
                                <strong>{uv.bestScore.toLocaleString()}</strong>
                                <span className="cloud-sub-meta">
                                  +{uv.bestRp} RP · {formatRelativeTime(uv.lastPlayedAt)}
                                </span>
                              </div>
                              <span className="rank-chip">{uv.bestRank}</span>
                              {!custom && onPlayCloudVideo && (
                                <button
                                  type="button"
                                  className="icon-btn-light"
                                  title="Dieses Video spielen"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedPlayerDetail(null);
                                    onPlayCloudVideo(uv.youtubeId, uv.difficulty);
                                  }}
                                >
                                  <Play size={14} fill="currentColor" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}

      {/* Video Detail Modal */}
      {selectedVideoDetail && (
        <div
          className="modal-backdrop"
          onClick={() => setSelectedVideoDetail(null)}
        >
          <div
            className="modal-card light-modal cloud-detail-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div className="ranking-profile-left">
                {renderVideoThumb(
                  selectedVideoDetail.video.youtubeId,
                  selectedVideoDetail.video.thumbnailUrl,
                  selectedVideoDetail.video.isCustom
                )}
                <div>
                  <div className="ranking-name-rank-row">
                    <h2>{selectedVideoDetail.video.title}</h2>
                    {selectedVideoDetail.video.isCustom && (
                      <span className="cloud-custom-tag">Eigenes Video</span>
                    )}
                  </div>
                  <p className="srv-rank-motd">
                    {selectedVideoDetail.video.playCount}× gespielt ·{' '}
                    {selectedVideoDetail.video.uniquePlayers} Spieler · Ø{' '}
                    {selectedVideoDetail.video.avgAccuracy.toFixed(1)}% · Rekord:{' '}
                    {selectedVideoDetail.video.bestScore.toLocaleString()} (
                    {selectedVideoDetail.video.bestPlayerName})
                  </p>
                </div>
              </div>
              <div className="cloud-detail-head-actions">
                {!selectedVideoDetail.video.isCustom && onPlayCloudVideo && (
                  <button
                    type="button"
                    className="btn btn-violet btn-xs"
                    onClick={() => {
                      const yt = selectedVideoDetail.video.youtubeId;
                      const diff = selectedVideoDetail.video.bestDifficulty || 'normal';
                      setSelectedVideoDetail(null);
                      onPlayCloudVideo(yt, diff);
                    }}
                  >
                    <Play size={13} fill="currentColor" /> Spielen
                  </button>
                )}
                <button
                  className="icon-btn-light"
                  onClick={() => setSelectedVideoDetail(null)}
                  aria-label="Schließen"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            <div className="cloud-detail-scroll">
              <div className="section-label-light">
                SPIELER-RANKING FÜR DIESES VIDEO ({selectedVideoDetail.entries.length})
              </div>
              <div className="ranking-rows">
                {selectedVideoDetail.entries.map((entry, idx) => {
                  const diffMeta = DIFFICULTIES[entry.difficulty] || DIFFICULTIES.normal;
                  return (
                    <div
                      key={`${entry.playerId}-${entry.difficulty}`}
                      className={`ranking-row ${entry.playerId === playerId ? 'is-self' : ''}`}
                      onClick={() => handleOpenPlayerDetail(entry.playerId)}
                    >
                      <div className={`rank-pos rank-top-${idx < 3 ? idx + 1 : 'n'}`}>
                        #{idx + 1}
                      </div>
                      <img
                        src={getAvatarUrl(entry.avatarId)}
                        alt=""
                        className="friend-row-avatar"
                      />
                      <div className="ranking-row-info">
                        <div className="ranking-song-title">
                          {entry.playerName} {entry.playerId === playerId ? '(Du)' : ''}
                          {entry.failed && <span className="cloud-fail-tag">Failed</span>}
                          <span
                            className={`cloud-progress-tag ${
                              formatProgressPercent(entry.bestProgress) >= 99 ? 'is-full' : ''
                            }`}
                          >
                            {formatProgressPercent(entry.bestProgress)}%
                          </span>
                        </div>
                        <div className="ranking-song-sub">
                          <span style={{ color: diffMeta.color, fontWeight: 700 }}>
                            {diffMeta.label}
                          </span>
                          <span>·</span>
                          <span>{formatGameModeLabel(entry.gameMode)}</span>
                          <span>·</span>
                          <span>
                            <strong>{entry.playCount}×</strong> gespielt ({entry.clearCount} Clear)
                          </span>
                          <span>·</span>
                          <span>{entry.bestAccuracy.toFixed(2)}%</span>
                          <span>·</span>
                          <span>{entry.bestMaxCombo}× Combo</span>
                        </div>
                      </div>
                      <div className="ranking-row-score">
                        <div className="cloud-score-stack">
                          <strong>{entry.bestScore.toLocaleString()}</strong>
                          <span className="cloud-sub-meta">
                            {formatRelativeTime(entry.lastPlayedAt)}
                          </span>
                        </div>
                        <span className="rank-chip">{entry.bestRank}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
