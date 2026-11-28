import React, { useEffect, useMemo, useState } from 'react';
import {
  Play,
  Plus,
  Search,
  Heart,
  Trash2,
  Settings,
  Shield,
  HardDrive,
  Music2,
  Clock,
  Sparkles,
  ArrowLeft,
  RefreshCw,
} from 'lucide-react';
import {
  DIFFICULTIES,
  DIFFICULTY_ORDER,
  Difficulty,
  DownloadProgress,
  PlaySettings,
  SongEntry,
} from '../types/game';
import {
  formatBytes,
  formatDuration,
  getBestRankForSong,
} from '../storage/libraryStore';
import {
  DEFAULT_PALETTE,
  SongColorPalette,
  extractSongColorPalette,
} from '../utils/colorPalette';
import { WaveAmbientBackground } from './WaveAmbientBackground';

interface LibraryScreenProps {
  songs: SongEntry[];
  settings: PlaySettings;
  downloadProgress: DownloadProgress;
  onBackToMenu: () => void;
  onOpenAddSong: () => void;
  onReanalyzeSong?: (songId: string) => void;
  onPlaySong: (song: SongEntry, difficulty: Difficulty) => void;
  onToggleFavorite: (songId: string) => void;
  onDeleteSong: (songId: string) => void;
  onToggleNoFail: () => void;
  onOpenSettings: () => void;
}

export const LibraryScreen: React.FC<LibraryScreenProps> = ({
  songs,
  settings,
  downloadProgress,
  onBackToMenu,
  onOpenAddSong,
  onReanalyzeSong,
  onPlaySong,
  onToggleFavorite,
  onDeleteSong,
  onToggleNoFail,
  onOpenSettings,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [selectedSongId, setSelectedSongId] = useState<string | null>(
    songs[0]?.id ?? null
  );
  const [selectedDiff, setSelectedDiff] = useState<Difficulty>('easy');

  const isBusy =
    downloadProgress.stage === 'fetching' ||
    downloadProgress.stage === 'downloading' ||
    downloadProgress.stage === 'analyzing';

  const filteredSongs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return songs
      .filter((s) => (!favoritesOnly ? true : s.favorite))
      .filter(
        (s) =>
          !q ||
          s.title.toLowerCase().includes(q) ||
          s.artist.toLowerCase().includes(q)
      )
      .sort((a, b) => b.addedAt - a.addedAt);
  }, [songs, searchQuery, favoritesOnly]);

  const selectedSong =
    songs.find((s) => s.id === selectedSongId) || filteredSongs[0] || null;

  const [palette, setPalette] = useState<SongColorPalette>(DEFAULT_PALETTE);

  useEffect(() => {
    if (!selectedSong) {
      setPalette(DEFAULT_PALETTE);
      return;
    }
    let cancelled = false;
    extractSongColorPalette({
      id: selectedSong.id,
      title: selectedSong.title,
      thumbnailUrl: selectedSong.thumbnailUrl,
      videoUrl: selectedSong.videoUrl,
    }).then((next) => {
      if (!cancelled) setPalette(next);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedSong?.id, selectedSong?.thumbnailUrl, selectedSong?.videoUrl]);

  const totalStorageBytes = useMemo(
    () => songs.reduce((acc, s) => acc + (s.sizeBytes || 0), 0),
    [songs]
  );

  return (
    <div
      className="library-screen"
      style={
        {
          '--song-accent': palette.primary,
          '--song-accent-2': palette.secondary,
        } as React.CSSProperties
      }
    >
      <WaveAmbientBackground
        palette={palette}
        tone="light"
        thumbnailUrl={selectedSong?.thumbnailUrl}
      />

      {/* Clean Luminous Top Bar with prominent Add Song button */}
      <header className="topbar">
        <button
          className="btn btn-light-ghost back-menu-btn"
          onClick={onBackToMenu}
          title="Back to Main Menu"
        >
          <ArrowLeft size={16} />
          <span>Menu</span>
        </button>

        <div className="brand">
          <span className="brand-crazy">Crazy</span>
          <span className="brand-pulse">Pulse</span>
        </div>

        <div className="topbar-spacer" />

        <div className="topbar-actions">
          <div className="storage-pill" title="Cached local library size">
            <HardDrive size={14} />
            <span>{formatBytes(totalStorageBytes)}</span>
          </div>

          <button className="btn btn-violet add-track-topbar-btn" onClick={onOpenAddSong}>
            <Plus size={17} />
            <span>Add Song</span>
          </button>

          <button
            className="icon-btn-light"
            onClick={onOpenSettings}
            aria-label="Open settings"
            title="Settings"
          >
            <Settings size={18} />
          </button>
        </div>
      </header>

      {/* Optional subtle banner for in-place re-mapping */}
      {downloadProgress.stage !== 'idle' && (
        <div
          className={`progress-banner ${
            downloadProgress.stage === 'error'
              ? 'is-error'
              : downloadProgress.stage === 'ready'
              ? 'is-ready'
              : ''
          }`}
        >
          <div className="progress-banner-row">
            <span>{downloadProgress.message}</span>
            {isBusy && <span>{downloadProgress.percent}%</span>}
          </div>
          {isBusy && (
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{ width: `${Math.max(4, downloadProgress.percent)}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="library-body">
        <section className="library-list-pane">
          <div className="list-toolbar">
            <div className="search-box">
              <Search size={15} />
              <input
                type="text"
                placeholder="Search your songs..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <button
              className={`filter-chip ${favoritesOnly ? 'active' : ''}`}
              onClick={() => setFavoritesOnly((v) => !v)}
            >
              <Heart size={14} fill={favoritesOnly ? 'currentColor' : 'none'} />
              <span>Favorites</span>
            </button>
          </div>

          {filteredSongs.length === 0 ? (
            <div className="empty-light-state">
              <Music2 size={44} strokeWidth={1.5} />
              <h3>
                {songs.length === 0
                  ? 'Your song library is empty'
                  : 'No matching tracks'}
              </h3>
              <p>
                Add any YouTube music video to download it offline and generate 4
                playable beatmaps automatically.
              </p>
              {songs.length === 0 && (
                <button
                  className="btn btn-violet"
                  style={{ marginTop: 8 }}
                  onClick={onOpenAddSong}
                >
                  <Plus size={17} />
                  <span>Add Your First Song</span>
                </button>
              )}
            </div>
          ) : (
            <div className="song-list">
              {filteredSongs.map((song) => {
                const isSelected = selectedSong?.id === song.id;
                const best = getBestRankForSong(song);
                return (
                  <div
                    key={song.id}
                    className={`song-row ${isSelected ? 'selected' : ''}`}
                    onClick={() => setSelectedSongId(song.id)}
                  >
                    <div className="song-thumb">
                      {song.thumbnailUrl ? (
                        <img src={song.thumbnailUrl} alt="" loading="lazy" />
                      ) : (
                        <div className="song-thumb-placeholder">
                          <Music2 size={20} />
                        </div>
                      )}
                    </div>

                    <div className="song-info">
                      <div className="song-title">{song.title}</div>
                      <div className="song-meta">
                        <span>{song.artist}</span>
                        <span>·</span>
                        <span>{formatDuration(song.durationSec)}</span>
                        <span>·</span>
                        <span>{song.bpm} BPM</span>
                      </div>
                    </div>

                    <div className="song-row-right">
                      {best && <span className="mini-rank">{best.rank}</span>}
                      <button
                        className={`icon-btn-sm ${song.favorite ? 'fav-active' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(song.id);
                        }}
                        aria-label="Toggle favorite"
                      >
                        <Heart
                          size={15}
                          fill={song.favorite ? 'currentColor' : 'none'}
                        />
                      </button>
                      <button
                        className="icon-btn-sm danger"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteSong(song.id);
                        }}
                        aria-label="Delete cached song"
                        title="Delete song from device storage"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Selected Song Detail & Launch Panel */}
        <aside className="detail-pane">
          {selectedSong ? (
            <div className="detail-card">
              <div className="detail-banner">
                {selectedSong.thumbnailUrl ? (
                  <img src={selectedSong.thumbnailUrl} alt="" />
                ) : (
                  <div className="detail-banner-fallback" />
                )}
                <div className="detail-banner-overlay">
                  <h2>{selectedSong.title}</h2>
                  <p>{selectedSong.artist}</p>
                  <div className="detail-badges">
                    <span>
                      <Clock size={13} /> {formatDuration(selectedSong.durationSec)}
                    </span>
                    <span>
                      <Sparkles size={13} /> {selectedSong.bpm} BPM
                    </span>
                    <span>{formatBytes(selectedSong.sizeBytes)}</span>
                  </div>
                </div>
              </div>

              <div className="detail-section">
                <div className="section-label-row">
                  <span className="section-label-light">SELECT DIFFICULTY</span>
                  {onReanalyzeSong && (
                    <button
                      className="rechart-btn"
                      onClick={() => onReanalyzeSong(selectedSong.id)}
                      disabled={isBusy}
                      title="Regenerate beatmaps with latest balanced tuning"
                    >
                      <RefreshCw size={12} /> Re-Map
                    </button>
                  )}
                </div>
                <div className="difficulty-grid">
                  {DIFFICULTY_ORDER.map((diff) => {
                    const meta = DIFFICULTIES[diff];
                    const map = selectedSong.beatmaps[diff];
                    const hs = selectedSong.highScores[diff];
                    const active = selectedDiff === diff;
                    return (
                      <button
                        key={diff}
                        className={`diff-card ${active ? 'active' : ''}`}
                        style={
                          active ? { borderColor: meta.color } : undefined
                        }
                        onClick={() => setSelectedDiff(diff)}
                      >
                        <div className="diff-card-top">
                          <span
                            className="diff-name"
                            style={{ color: meta.color }}
                          >
                            {meta.label}
                          </span>
                          <span className="diff-keys">1–{meta.maxNumber}</span>
                        </div>
                        <div className="diff-card-bottom">
                          <span>{map?.objects.length ?? 0} notes</span>
                          {hs && (
                            <span className="diff-hs">
                              {hs.rank} · {hs.accuracy.toFixed(1)}%
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {selectedSong.highScores[selectedDiff] && (
                <div className="best-score-strip">
                  <div>
                    <span className="strip-label">PERSONAL BEST</span>
                    <div className="strip-val">
                      {selectedSong.highScores[selectedDiff]!.score.toLocaleString()}{' '}
                      <small>
                        ({selectedSong.highScores[selectedDiff]!.accuracy.toFixed(2)}% ·{' '}
                        {selectedSong.highScores[selectedDiff]!.maxCombo}x)
                      </small>
                    </div>
                  </div>
                  <span className="strip-rank">
                    {selectedSong.highScores[selectedDiff]!.rank}
                  </span>
                </div>
              )}

              <div className="controls-hint">
                <strong>Controls:</strong> Click/drag circles with <b>Mouse</b> or press{' '}
                <b>Keys 1–{DIFFICULTIES[selectedDiff].maxNumber}</b> directly on beat. On
                mobile, tap &amp; drag directly.
              </div>

              <div className="launch-row">
                <button
                  className={`nofail-toggle ${settings.noFail ? 'active' : ''}`}
                  onClick={onToggleNoFail}
                  title="Disable fail condition when HP reaches 0"
                >
                  <Shield size={16} />
                  <span>No-Fail {settings.noFail ? 'ON' : 'OFF'}</span>
                </button>

                <button
                  className="btn btn-violet btn-play"
                  onClick={() => onPlaySong(selectedSong, selectedDiff)}
                >
                  <Play size={18} fill="currentColor" />
                  <span>PLAY</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="detail-empty">
              <div className="pulse-ring-preview">1</div>
              <h3>Ready to Play</h3>
              <p>
                Click <strong>Add Song</strong> to import a YouTube music video and play
                in beat with the video.
              </p>
              <button className="btn btn-violet" onClick={onOpenAddSong}>
                <Plus size={16} />
                <span>Add Song</span>
              </button>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
