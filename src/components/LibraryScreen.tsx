import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  Target,
  Zap,
  Piano,
} from 'lucide-react';
import {
  BEATMAP_VERSION,
  DIFFICULTIES,
  DIFFICULTY_ORDER,
  Difficulty,
  DownloadProgress,
  GameMode,
  PlaySettings,
  SongDifficultyTier,
  SongEntry,
  normalizeGameMode,
} from '../types/game';
import { isTvMode } from '../platform/tvMode';
import {
  formatBytes,
  formatDuration,
  getBestRankForSong,
} from '../storage/libraryStore';
import {
  SongColorPalette,
  extractSongColorPalette,
  getInitialSongPalette,
} from '../utils/colorPalette';
import { WaveAmbientBackground } from './WaveAmbientBackground';
import { GamepadStatus } from '../input/gamepad';
import {
  ControllerButtonIcon,
  ControllerStatusBadge,
} from './ControllerIcon';

interface LibraryScreenProps {
  songs: SongEntry[];
  settings: PlaySettings;
  downloadProgress: DownloadProgress;
  gamepad?: GamepadStatus;
  onBackToMenu: () => void;
  onOpenAddSong: () => void;
  onReanalyzeSong?: (songId: string) => void;
  onPlaySong: (song: SongEntry, difficulty: Difficulty, gameMode: GameMode) => void;
  onToggleFavorite: (songId: string) => void;
  onDeleteSong: (songId: string) => void;
  onToggleNoFail: () => void;
  onChangeGameMode: (mode: GameMode) => void;
  onOpenSettings: () => void;
}

const DIFF_STARS: Record<SongDifficultyTier, number> = {
  easy: 1,
  normal: 2,
  hard: 3,
  insane: 4,
};

export const LibraryScreen: React.FC<LibraryScreenProps> = ({
  songs,
  settings,
  downloadProgress,
  gamepad,
  onBackToMenu,
  onOpenAddSong,
  onReanalyzeSong,
  onPlaySong,
  onToggleFavorite,
  onDeleteSong,
  onToggleNoFail,
  onChangeGameMode,
  onOpenSettings,
}) => {
  const gameMode: GameMode = normalizeGameMode(settings.gameMode);
  const [searchQuery, setSearchQuery] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [selectedSongId, setSelectedSongId] = useState<string | null>(
    songs[0]?.id ?? null
  );
  const [selectedDiff, setSelectedDiff] = useState<Difficulty>('song');
  const autoScannedRef = useRef<Set<string>>(new Set());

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

  const [palette, setPalette] = useState<SongColorPalette>(() =>
    getInitialSongPalette(selectedSong)
  );

  useEffect(() => {
    if (!selectedSong) {
      setPalette(getInitialSongPalette(null));
      return;
    }
    setPalette(getInitialSongPalette(selectedSong));
    let cancelled = false;
    extractSongColorPalette({
      id: selectedSong.id,
      title: selectedSong.title,
      thumbnailUrl: selectedSong.thumbnailUrl,
      videoUrl: selectedSong.videoUrl,
      skipVideoFallback: isTvMode(),
    }).then((next) => {
      if (!cancelled) setPalette(next);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedSong?.id, selectedSong?.thumbnailUrl, selectedSong?.videoUrl]);

  // Auto-scan 1:1 Song-Sync beat & bass map if selected song lacks it yet
  useEffect(() => {
    if (!selectedSong || selectedDiff !== 'song' || !onReanalyzeSong || isBusy) return;
    const hasSongMap =
      Boolean(selectedSong.beatmaps?.song) &&
      (selectedSong.beatmapVersion ?? 0) >= BEATMAP_VERSION;
    if (hasSongMap || autoScannedRef.current.has(selectedSong.id)) return;
    autoScannedRef.current.add(selectedSong.id);
    onReanalyzeSong(selectedSong.id);
  }, [
    selectedSong?.id,
    selectedSong?.beatmapVersion,
    selectedSong?.beatmaps?.song,
    selectedDiff,
    onReanalyzeSong,
    isBusy,
  ]);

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

      {/* Clean Luminous Top Bar */}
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
          <span className="topbar-sub-pill">SONG SELECT</span>
        </div>

        <div className="topbar-spacer" />

        <div className="topbar-actions">
          {gamepad && (
            <ControllerStatusBadge
              connected={gamepad.connected}
              name={gamepad.name}
              brand={gamepad.brand}
              onClick={onOpenSettings}
            />
          )}

          <div className="storage-pill" title="Cached local library size">
            <HardDrive size={14} />
            <span>
              {songs.length} {songs.length === 1 ? 'track' : 'tracks'} ·{' '}
              {formatBytes(totalStorageBytes)}
            </span>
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

      {/* Re-mapping banner if active */}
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
        {/* Left: Cinematic Anime Song Banner List */}
        <section className="library-list-pane">
          <div className="list-toolbar">
            <div className="search-box">
              <Search size={15} />
              <input
                type="text"
                placeholder="Search songs or artists..."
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
              <Music2 size={46} strokeWidth={1.5} />
              <h3>
                {songs.length === 0
                  ? 'Your song library is empty'
                  : 'No matching tracks'}
              </h3>
              <p>
                Click <strong>Add Song</strong> to paste any YouTube music video link.
                CrazyPulse downloads the video offline and auto-maps 4 difficulties.
              </p>
              {songs.length === 0 && (
                <button
                  className="btn btn-violet"
                  style={{ marginTop: 10 }}
                  onClick={onOpenAddSong}
                >
                  <Plus size={17} />
                  <span>Add Your First Song</span>
                </button>
              )}
            </div>
          ) : (
            <div className="song-list anime-banner-list">
              {filteredSongs.map((song) => {
                const isSelected = selectedSong?.id === song.id;
                const best = getBestRankForSong(song);
                return (
                  <div
                    key={song.id}
                    className={`anime-song-card ${isSelected ? 'selected' : ''}`}
                    onClick={() => setSelectedSongId(song.id)}
                  >
                    {/* Softly cropped cover art banner on right side */}
                    {song.thumbnailUrl && (
                      <div
                        className="anime-song-card-bg"
                        style={{ backgroundImage: `url(${song.thumbnailUrl})` }}
                      />
                    )}
                    <div className="anime-song-card-wash" />
                    <div className="anime-song-accent-bar" />

                    <div className="anime-song-thumb">
                      {song.thumbnailUrl ? (
                        <img src={song.thumbnailUrl} alt="" loading="lazy" />
                      ) : (
                        <div className="song-thumb-placeholder">
                          <Music2 size={20} />
                        </div>
                      )}
                    </div>

                    <div className="anime-song-info">
                      <div className="anime-song-title">{song.title}</div>
                      <div className="anime-song-artist">{song.artist}</div>
                      <div className="anime-song-pills">
                        <span>{song.bpm} BPM</span>
                        <span>{formatDuration(song.durationSec)}</span>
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
                          size={16}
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
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Elevated Stage Preview & Difficulty Selector */}
        <aside className="detail-pane">
          {selectedSong ? (
            <div className="detail-card stage-preview-card">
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
                  <span className="section-label-light">GAME MODE</span>
                </div>
                <div className="mode-toggle-group">
                  <button
                    className={`mode-toggle-btn is-normal ${gameMode === 'normal' ? 'active' : ''}`}
                    onClick={() => onChangeGameMode('normal')}
                  >
                    <div className="mode-btn-head">
                      <Target size={14} className="mode-btn-icon" />
                      <strong>Normal</strong>
                    </div>
                    <span>Click / Keys</span>
                  </button>
                  <button
                    className={`mode-toggle-btn is-vibe ${gameMode === 'vibe' ? 'active' : ''}`}
                    onClick={() => onChangeGameMode('vibe')}
                  >
                    <div className="mode-btn-head">
                      <Zap size={14} className="mode-btn-icon" />
                      <strong>Vibe</strong>
                    </div>
                    <span>Hover-only</span>
                  </button>
                  <button
                    className={`mode-toggle-btn is-piano ${gameMode === 'piano' ? 'active' : ''}`}
                    onClick={() => onChangeGameMode('piano')}
                  >
                    <div className="mode-btn-head">
                      <Piano size={14} className="mode-btn-icon" />
                      <strong>Piano</strong>
                    </div>
                    <span>4 Lanes</span>
                  </button>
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
                      title="Re-analyze audio with FFT beat tracking"
                    >
                      <RefreshCw size={12} /> Re-Sync Beats
                    </button>
                  )}
                </div>
                <div className="difficulty-grid">
                  {DIFFICULTY_ORDER.map((diff) => {
                    const meta = DIFFICULTIES[diff];
                    const map = selectedSong.beatmaps[diff];
                    const hs = selectedSong.highScores[diff];
                    const active = selectedDiff === diff;
                    const isSongSync = diff === 'song';
                    const songRating = isSongSync ? map?.songRating : undefined;
                    const accentColor = songRating?.color || meta.color;
                    const stars = isSongSync
                      ? songRating
                        ? DIFF_STARS[songRating.tier]
                        : 2
                      : DIFF_STARS[diff];
                    const effectiveMaxNum = map?.maxNumber ?? meta.maxNumber;
                    const controlTag =
                      gameMode === 'piano'
                        ? '4 Lanes'
                        : gameMode === 'vibe'
                        ? 'Hover'
                        : `1–${effectiveMaxNum}`;
                    return (
                      <button
                        key={diff}
                        className={`diff-card ${isSongSync ? 'is-song-sync' : ''} ${active ? 'active' : ''}`}
                        style={
                          active
                            ? {
                                borderColor: accentColor,
                                background: `linear-gradient(135deg, #ffffff 35%, ${accentColor}1c 100%)`,
                                boxShadow: `0 8px 20px ${accentColor}26`,
                              }
                            : undefined
                        }
                        onClick={() => {
                          setSelectedDiff(diff);
                          if (
                            isSongSync &&
                            onReanalyzeSong &&
                            !isBusy &&
                            (!map || (selectedSong.beatmapVersion ?? 0) < BEATMAP_VERSION)
                          ) {
                            autoScannedRef.current.add(selectedSong.id);
                            onReanalyzeSong(selectedSong.id);
                          }
                        }}
                      >
                        <span
                          className="diff-accent-bar"
                          style={{ backgroundColor: active ? accentColor : 'transparent' }}
                        />
                        <div className="diff-card-top">
                          <span className="diff-name-wrap">
                            <span className="diff-name" style={{ color: accentColor }}>
                              {meta.label}
                            </span>
                            {isSongSync && (
                              <span className="diff-sync-badge">1:1 Beat &amp; Bass</span>
                            )}
                          </span>
                          <span
                            className="diff-keys"
                            style={
                              active
                                ? { backgroundColor: `${accentColor}1f`, color: accentColor }
                                : undefined
                            }
                          >
                            {controlTag}
                          </span>
                        </div>
                        {isSongSync && (
                          <div className="diff-song-rating">
                            {songRating ? (
                              <>
                                <span>Einschätzung:</span>
                                <strong style={{ color: songRating.color }}>
                                  {songRating.label}
                                </strong>
                                <span className="diff-song-nps">
                                  · {songRating.notesPerSec.toFixed(1)} Noten/s
                                </span>
                              </>
                            ) : isBusy ? (
                              <span>Analysiere Beat &amp; Bass…</span>
                            ) : (
                              <span>Scannt Beat &amp; Bass 1:1 beim Auswählen</span>
                            )}
                          </div>
                        )}
                        <div className="diff-stars-row">
                          {[1, 2, 3, 4].map((s) => (
                            <span
                              key={s}
                              className={`diff-star-dot ${s <= stars ? 'on' : ''}`}
                              style={s <= stars ? { backgroundColor: accentColor } : undefined}
                            />
                          ))}
                        </div>
                        <div className="diff-card-bottom">
                          <span>{map?.objects.length ?? 0} notes</span>
                          {hs ? (
                            <span className="diff-hs-pill">
                              {hs.rank} · {hs.accuracy.toFixed(1)}%
                            </span>
                          ) : (
                            <span className="diff-unplayed">Unplayed</span>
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

              <div className={`controls-hint is-${gameMode}`}>
                {gameMode === 'vibe' ? (
                  <div className="controls-hint-row">
                    <strong>Vibe:</strong>
                    <span>Nur über Kreise &amp; Slider fahren</span>
                    <kbd>Hover</kbd>
                  </div>
                ) : gameMode === 'piano' ? (
                  <div className="controls-hint-row">
                    <strong>Piano:</strong>
                    <span>4 Lanes antippen oder</span>
                    <span className="kbd-group">
                      <kbd>D</kbd>
                      <kbd>F</kbd>
                      <kbd>J</kbd>
                      <kbd>K</kbd>
                    </span>
                    <span>/</span>
                    <span className="kbd-group">
                      <kbd>1–4</kbd>
                    </span>
                  </div>
                ) : (
                  <div className="controls-hint-row">
                    <strong>Normal:</strong>
                    <span>Klicken / Ziehen</span>
                    <kbd>Mouse</kbd>
                    <kbd>Z/X</kbd>
                    <span>oder</span>
                    <kbd>
                      1–
                      {selectedSong.beatmaps[selectedDiff]?.maxNumber ??
                        DIFFICULTIES[selectedDiff].maxNumber}
                    </kbd>
                  </div>
                )}
                {gamepad?.connected && (
                  <div className="gp-inline-controls">
                    <span className="gp-inline-chip">
                      <ControllerButtonIcon button="lstick" brand={gamepad.brand} size={18} />
                      <span>Aim</span>
                    </span>
                    <span className="gp-inline-chip">
                      <ControllerButtonIcon button="south" brand={gamepad.brand} size={18} />
                      <ControllerButtonIcon button="east" brand={gamepad.brand} size={18} />
                      <ControllerButtonIcon button="west" brand={gamepad.brand} size={18} />
                      <ControllerButtonIcon button="north" brand={gamepad.brand} size={18} />
                      <span>1–4</span>
                    </span>
                    <span className="gp-inline-chip">
                      <ControllerButtonIcon button="lb" brand={gamepad.brand} size={18} />
                      <ControllerButtonIcon button="rb" brand={gamepad.brand} size={18} />
                      <span>5–6 / Click</span>
                    </span>
                  </div>
                )}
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
                  className="btn btn-violet btn-play slanted-play-btn"
                  onClick={() => onPlaySong(selectedSong, selectedDiff, gameMode)}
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
