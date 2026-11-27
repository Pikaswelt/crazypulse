import React, { useMemo, useState } from 'react';
import {
  Play,
  Plus,
  Search,
  Heart,
  Trash2,
  Settings,
  Shield,
  HardDrive,
  Link as LinkIcon,
  Music2,
  Clock,
  Sparkles,
  Upload,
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
import { getPlatform } from '../platform/bridge';
import stageBackdrop from '../assets/stage-backdrop.png';

interface LibraryScreenProps {
  songs: SongEntry[];
  settings: PlaySettings;
  downloadProgress: DownloadProgress;
  onBackToMenu: () => void;
  onImportYouTube: (url: string) => void;
  onImportLocalFile?: (file: File) => void;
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
  onImportYouTube,
  onImportLocalFile,
  onReanalyzeSong,
  onPlaySong,
  onToggleFavorite,
  onDeleteSong,
  onToggleNoFail,
  onOpenSettings,
}) => {
  const [urlInput, setUrlInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [selectedSongId, setSelectedSongId] = useState<string | null>(
    songs[0]?.id ?? null
  );
  const [selectedDiff, setSelectedDiff] = useState<Difficulty>('easy');

  const platform = getPlatform();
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

  const totalStorageBytes = useMemo(
    () => songs.reduce((acc, s) => acc + (s.sizeBytes || 0), 0),
    [songs]
  );

  const handleSubmitUrl = (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim() || isBusy) return;
    onImportYouTube(urlInput.trim());
    setUrlInput('');
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && onImportLocalFile) {
      onImportLocalFile(file);
    }
    e.target.value = '';
  };

  return (
    <div className="library-screen">
      <img src={stageBackdrop} alt="" className="stage-bg-image" />
      <div className="stage-bg-wash" />

      {/* Luminous Top Bar */}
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

        <form className="yt-import-form" onSubmit={handleSubmitUrl}>
          <div className="yt-input-wrap">
            <LinkIcon size={16} className="input-icon" />
            <input
              type="text"
              placeholder="Paste YouTube music video URL to download & auto-map..."
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              disabled={isBusy}
            />
          </div>
          <button
            type="submit"
            className="btn btn-violet"
            disabled={isBusy || !urlInput.trim()}
          >
            <Plus size={16} />
            <span>{isBusy ? 'Preparing...' : 'Add Track'}</span>
          </button>
          {platform === 'web' && onImportLocalFile && (
            <label
              className="btn btn-light-secondary file-upload-btn"
              title="Load local MP4 for browser preview"
            >
              <Upload size={16} />
              <span>Local MP4</span>
              <input
                type="file"
                accept="video/mp4,video/webm,audio/*"
                onChange={handleFileChange}
                hidden
              />
            </label>
          )}
        </form>

        <div className="topbar-actions">
          <div className="storage-pill" title="Cached local library size">
            <HardDrive size={14} />
            <span>{formatBytes(totalStorageBytes)}</span>
          </div>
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

      {/* Download / Analysis Progress Banner */}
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
        {/* Left: Song Library List */}
        <section className="library-list-pane">
          <div className="list-toolbar">
            <div className="search-box">
              <Search size={15} />
              <input
                type="text"
                placeholder="Search library..."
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
              <Music2 size={42} strokeWidth={1.5} />
              <h3>
                {songs.length === 0
                  ? 'No tracks in your library yet'
                  : 'No matching tracks'}
              </h3>
              <p>
                Paste any YouTube music video link above. CrazyPulse will fetch the
                video, analyze the beats, and build 4 rhythmic charts automatically.
              </p>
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
                Add a YouTube link above and select a track to launch straight into the
                music video.
              </p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
