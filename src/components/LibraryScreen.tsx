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
  Trophy,
  Volume2,
  VolumeX,
  Sun,
  Moon,
} from 'lucide-react';
import {
  BEATMAP_VERSION,
  DEFAULT_OFFICIAL_SERVER_ADDRESS,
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
import {
  computeSongPreviewWindow,
  formatPreviewTime,
  resolvePreviewVolume,
} from '../utils/songPreview';
import {
  fetchCloudVideoDetail,
  resolveCloudVideoId,
} from '../multiplayer/cloudLeaderboard';
import { CloudVideoDetailResponse } from '../multiplayer/protocol';
import { GamepadStatus } from '../input/gamepad';
import {
  ControllerButtonIcon,
  ControllerStatusBadge,
} from './ControllerIcon';
import stageBackdrop from '../assets/stage-backdrop.webp';

interface LibraryScreenProps {
  songs: SongEntry[];
  settings: PlaySettings;
  playerId?: string;
  connectedAddress?: string;
  downloadProgress: DownloadProgress;
  gamepad?: GamepadStatus;
  onBackToMenu: () => void;
  onOpenAddSong: () => void;
  onReanalyzeSong?: (songId: string) => void;
  onPlaySong: (song: SongEntry, difficulty: Difficulty, gameMode: GameMode) => void;
  onToggleFavorite: (songId: string) => void;
  onDeleteSong: (songId: string) => void;
  onToggleNoFail: () => void;
  onToggleTheme?: () => void;
  onChangeGameMode: (mode: GameMode) => void;
  onOpenSettings: () => void;
}

const DIFF_STARS: Record<SongDifficultyTier, number> = {
  easy: 1,
  normal: 2,
  hard: 3,
  insane: 4,
};

const QUICK_DIFFS: Difficulty[] = ['easy', 'normal', 'hard', 'insane'];

// Session-level cache so revisiting tracks shows Cloud records instantly
const cloudVideoCache = new Map<string, CloudVideoDetailResponse | null>();

export const LibraryScreen: React.FC<LibraryScreenProps> = ({
  songs,
  settings,
  playerId,
  connectedAddress,
  downloadProgress,
  gamepad,
  onBackToMenu,
  onOpenAddSong,
  onReanalyzeSong,
  onPlaySong,
  onToggleFavorite,
  onDeleteSong,
  onToggleNoFail,
  onToggleTheme,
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
  const [previewMuted, setPreviewMuted] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [cloudVideoDetail, setCloudVideoDetail] =
    useState<CloudVideoDetailResponse | null>(null);
  const [cloudLoading, setCloudLoading] = useState(false);

  const autoScannedRef = useRef<Set<string>>(new Set());
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const tileRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const fadeRafRef = useRef<number | null>(null);

  const isBusy =
    downloadProgress.stage === 'fetching' ||
    downloadProgress.stage === 'downloading' ||
    downloadProgress.stage === 'analyzing';

  const favoriteCount = useMemo(
    () => songs.filter((s) => s.favorite).length,
    [songs]
  );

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
    filteredSongs.find((s) => s.id === selectedSongId) ||
    songs.find((s) => s.id === selectedSongId) ||
    filteredSongs[0] ||
    null;

  const [palette, setPalette] = useState<SongColorPalette>(() =>
    getInitialSongPalette(selectedSong)
  );

  const previewWindow = useMemo(
    () => (selectedSong ? computeSongPreviewWindow(selectedSong) : null),
    [selectedSong?.id, selectedSong?.durationSec, selectedSong?.bpm, selectedSong?.beatmapVersion]
  );

  const targetPreviewVol = useMemo(
    () => (previewMuted ? 0 : resolvePreviewVolume(settings.musicVolume)),
    [previewMuted, settings.musicVolume]
  );
  const targetPreviewVolRef = useRef(targetPreviewVol);
  targetPreviewVolRef.current = targetPreviewVol;

  // Extract dynamic accent colors from selected song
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

  // Fetch live Cloud Leaderboard record for selected song
  useEffect(() => {
    if (!selectedSong) {
      setCloudVideoDetail(null);
      setCloudLoading(false);
      return;
    }
    const videoId = resolveCloudVideoId(selectedSong);
    if (cloudVideoCache.has(videoId)) {
      setCloudVideoDetail(cloudVideoCache.get(videoId) ?? null);
      setCloudLoading(false);
      return;
    }
    let cancelled = false;
    setCloudLoading(true);
    setCloudVideoDetail(null);
    fetchCloudVideoDetail(
      videoId,
      connectedAddress || DEFAULT_OFFICIAL_SERVER_ADDRESS
    )
      .then((detail) => {
        cloudVideoCache.set(videoId, detail);
        if (!cancelled) setCloudVideoDetail(detail);
      })
      .catch(() => {
        cloudVideoCache.set(videoId, null);
        if (!cancelled) setCloudVideoDetail(null);
      })
      .finally(() => {
        if (!cancelled) setCloudLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedSong?.id, connectedAddress]);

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

  // Full-bleed background music video + 39% audio preview on auto-picked 15–30s highlight
  useEffect(() => {
    const video = previewVideoRef.current;
    setVideoReady(false);
    if (!video || !selectedSong?.videoUrl || !previewWindow) return;

    let cancelled = false;
    let autoplayBlocked = false;
    let loopStartPerf = performance.now();

    const seekAndPlay = () => {
      if (cancelled) return;
      const safeDur =
        Number.isFinite(video.duration) && video.duration > 1
          ? video.duration
          : selectedSong.durationSec || previewWindow.endSec;
      const startSec = Math.max(0, Math.min(Math.max(0, safeDur - 5), previewWindow.startSec));
      try {
        video.currentTime = startSec;
      } catch {
        // ignore seek before ready
      }
      const vol = targetPreviewVolRef.current;
      video.muted = vol <= 0;
      video.volume = 0;
      loopStartPerf = performance.now();

      const p = video.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          if (cancelled) return;
          // Autoplay with audio blocked before user gesture -> play muted visually and unmute on first click/key
          autoplayBlocked = true;
          video.muted = true;
          video.play().catch(() => {});
        });
      }
    };

    const handleFrameReady = () => {
      if (cancelled) return;
      // Avoid flashing frame 0:00 before the seek to previewWindow.startSec completes
      if (previewWindow.startSec <= 1 || video.currentTime >= previewWindow.startSec - 1.5) {
        setVideoReady(true);
      }
    };

    const handleLoadedMetadata = () => {
      seekAndPlay();
    };

    const handleUnlockGesture = () => {
      if (!autoplayBlocked || cancelled || !video) return;
      autoplayBlocked = false;
      if (targetPreviewVolRef.current > 0) {
        video.muted = false;
        loopStartPerf = performance.now();
        video.play().catch(() => {});
      }
    };

    video.src = selectedSong.videoUrl;
    video.load();
    if (video.readyState >= 1) {
      seekAndPlay();
    }

    video.addEventListener('loadedmetadata', handleLoadedMetadata);
    video.addEventListener('seeked', handleFrameReady);
    video.addEventListener('playing', handleFrameReady);
    window.addEventListener('pointerdown', handleUnlockGesture, { passive: true });
    window.addEventListener('keydown', handleUnlockGesture, { passive: true });

    // Smooth fade-in / fade-out and exact 15–30s highlight looping
    const setPreviewVolume = (next: number) => {
      const muted = autoplayBlocked || targetPreviewVolRef.current <= 0;
      if (video.muted !== muted) video.muted = muted;
      if (Math.abs(video.volume - next) > 0.004) video.volume = next;
    };
    const tick = () => {
      if (cancelled) return;
      if (!video.paused && video.readyState >= 2) {
        const cur = video.currentTime;
        const safeDur =
          Number.isFinite(video.duration) && video.duration > 1
            ? video.duration
            : previewWindow.endSec;
        const startSec = Math.max(0, Math.min(Math.max(0, safeDur - 5), previewWindow.startSec));
        const endSec = Math.min(safeDur - 0.15, Math.max(startSec + 8, previewWindow.endSec));

        if (cur >= endSec || cur < startSec - 1.5) {
          try {
            video.currentTime = startSec;
          } catch {
            // ignore
          }
          loopStartPerf = performance.now();
        }

        const vol = targetPreviewVolRef.current;
        if (!autoplayBlocked && vol > 0) {
          const fadeInRatio = Math.min(1, (performance.now() - loopStartPerf) / 550);
          const remainingSec = Math.max(0, endSec - video.currentTime);
          const fadeOutRatio = remainingSec < 1.15 ? Math.max(0, remainingSec / 1.15) : 1;
          const desired = vol * Math.min(fadeInRatio, fadeOutRatio);
          setPreviewVolume(Math.max(0, Math.min(1, desired)));
        } else {
          setPreviewVolume(0);
        }
      }
      fadeRafRef.current = requestAnimationFrame(tick);
    };
    fadeRafRef.current = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      if (fadeRafRef.current !== null) {
        cancelAnimationFrame(fadeRafRef.current);
        fadeRafRef.current = null;
      }
      video.removeEventListener('loadedmetadata', handleLoadedMetadata);
      video.removeEventListener('seeked', handleFrameReady);
      video.removeEventListener('playing', handleFrameReady);
      window.removeEventListener('pointerdown', handleUnlockGesture);
      window.removeEventListener('keydown', handleUnlockGesture);
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [selectedSong?.id, selectedSong?.videoUrl, previewWindow?.startSec, previewWindow?.endSec]);

  // Keep active song tile visible in horizontal carousel
  useEffect(() => {
    if (!selectedSong) return;
    const el = tileRefs.current[selectedSong.id];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    }
  }, [selectedSong?.id]);

  // ArrowLeft / ArrowRight song cycling & Enter to play
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (filteredSongs.length === 0) return;

      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const curIdx = filteredSongs.findIndex((s) => s.id === selectedSong?.id);
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const nextIdx =
          curIdx < 0
            ? 0
            : (curIdx + delta + filteredSongs.length) % filteredSongs.length;
        setSelectedSongId(filteredSongs[nextIdx].id);
      } else if (e.key === 'Enter' && selectedSong) {
        e.preventDefault();
        onPlaySong(selectedSong, selectedDiff, gameMode);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filteredSongs, selectedSong, selectedDiff, gameMode, onPlaySong]);

  const totalStorageBytes = useMemo(
    () => songs.reduce((acc, s) => acc + (s.sizeBytes || 0), 0),
    [songs]
  );

  // Cloud placement for current player on selected song
  const cloudSummary = useMemo(() => {
    if (!cloudVideoDetail || !cloudVideoDetail.video) return null;
    const entries = cloudVideoDetail.entries || [];
    const myIdx = playerId ? entries.findIndex((e) => e.playerId === playerId) : -1;
    return {
      bestScore: cloudVideoDetail.video.bestScore,
      bestPlayerName: cloudVideoDetail.video.bestPlayerName,
      bestRank: cloudVideoDetail.video.bestRank,
      playCount: cloudVideoDetail.video.playCount,
      myPlacement: myIdx >= 0 ? myIdx + 1 : null,
    };
  }, [cloudVideoDetail, playerId]);

  const activePb = selectedSong?.highScores?.[selectedDiff];
  const songMap = selectedSong?.beatmaps?.song;
  const songRating = songMap?.songRating;
  const songAccentColor = songRating?.color || DIFFICULTIES.song.color;
  const songStars = songRating ? DIFF_STARS[songRating.tier] : 2;
  const songControlTag =
    gameMode === 'piano'
      ? '4 Lanes'
      : gameMode === 'vibe'
      ? 'Hover'
      : `1–${songMap?.maxNumber ?? DIFFICULTIES.song.maxNumber}`;
  const songHs = selectedSong?.highScores?.song;

  const handleSelectDifficulty = (diff: Difficulty) => {
    setSelectedDiff(diff);
    if (
      diff === 'song' &&
      selectedSong &&
      onReanalyzeSong &&
      !isBusy &&
      (!selectedSong.beatmaps?.song || (selectedSong.beatmapVersion ?? 0) < BEATMAP_VERSION)
    ) {
      autoScannedRef.current.add(selectedSong.id);
      onReanalyzeSong(selectedSong.id);
    }
  };

  return (
    <div
      className="library-screen cflow-screen"
      style={
        {
          '--song-accent': palette.primary,
          '--song-accent-2': palette.secondary,
        } as React.CSSProperties
      }
    >
      {/* Full-bleed Spotlight Background: Thumbnail fallback + Live 15–30s Music Video at 39% Audio */}
      <div className="cflow-bg-root" aria-hidden="true">
        <img
          src={selectedSong?.thumbnailUrl || stageBackdrop}
          alt=""
          className={`cflow-bg-poster ${videoReady ? 'is-covered' : ''}`}
        />
        {selectedSong?.videoUrl && (
          <video
            ref={previewVideoRef}
            className={`cflow-bg-video ${videoReady ? 'is-ready' : ''}`}
            playsInline
            preload="auto"
          />
        )}
        <div className="cflow-bg-veil" />
        <div className="cflow-bg-accent-glow" />
        <div className="cflow-petal-ring" />
      </div>

      {/* Minimal Floating Topbar */}
      <header className="cflow-topbar">
        <button
          className="cflow-pill-btn"
          onClick={onBackToMenu}
          title="Back to Main Menu"
        >
          <ArrowLeft size={16} />
          <span>Menu</span>
        </button>

        <div className="cflow-brand">
          <span className="brand-crazy">Crazy</span>
          <span className="brand-pulse">Pulse</span>
        </div>

        <div className="topbar-spacer" />

        <div className="cflow-topbar-actions">
          {selectedSong?.videoUrl && previewWindow && (
            <button
              type="button"
              className={`cflow-preview-pill ${previewMuted || targetPreviewVol <= 0 ? 'is-muted' : ''}`}
              onClick={() => setPreviewMuted((m) => !m)}
              title={
                previewMuted
                  ? 'Song-Vorschau aktivieren (39%)'
                  : 'Song-Vorschau stummschalten'
              }
            >
              {previewMuted || targetPreviewVol <= 0 ? (
                <VolumeX size={14} />
              ) : (
                <Volume2 size={14} />
              )}
              <span className="cflow-preview-range">
                {formatPreviewTime(previewWindow.startSec)}–{formatPreviewTime(previewWindow.endSec)}
              </span>
              <span className="cflow-preview-vol">
                {previewMuted || targetPreviewVol <= 0
                  ? 'Mute'
                  : `${Math.round(targetPreviewVol * 100)}%`}
              </span>
            </button>
          )}

          {gamepad && (
            <ControllerStatusBadge
              connected={gamepad.connected}
              name={gamepad.name}
              brand={gamepad.brand}
              onClick={onOpenSettings}
            />
          )}

          <div className="cflow-pill-stat" title="Cached local library size">
            <HardDrive size={14} />
            <span>
              {songs.length} {songs.length === 1 ? 'Track' : 'Tracks'} ·{' '}
              {formatBytes(totalStorageBytes)}
            </span>
          </div>

          <button className="cflow-add-btn" onClick={onOpenAddSong}>
            <Plus size={16} />
            <span>Add Song</span>
          </button>

          {onToggleTheme && (
            <button
              type="button"
              className="cflow-icon-pill"
              onClick={onToggleTheme}
              aria-label={settings.theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              title={settings.theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
            >
              {settings.theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
          )}

          <button
            className="cflow-icon-pill"
            onClick={onOpenSettings}
            aria-label="Open settings"
            title="Settings"
          >
            <Settings size={17} />
          </button>
        </div>
      </header>

      {/* Download / Analysis Progress Banner */}
      {downloadProgress.stage !== 'idle' && (
        <div
          className={`progress-banner cflow-progress-banner ${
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

      {songs.length === 0 ? (
        <div className="cflow-empty-stage">
          <div className="cflow-empty-card">
            <div className="pulse-ring-preview">
              <Music2 size={28} />
            </div>
            <h2>Deine Song-Bibliothek ist leer</h2>
            <p>
              Klicke auf <strong>Add Song</strong>, um ein YouTube-Musikvideo oder eigenes Video
              offline hinzuzufügen. CrazyPulse analysiert Beat &amp; Bass 1:1 automatisch.
            </p>
            <button className="cflow-play-btn" onClick={onOpenAddSong}>
              <Plus size={18} />
              <span>Ersten Song hinzufügen</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="cflow-content">
          {/* Upper Stage: Left Editorial Hero + Right Floating Launch Console */}
          {selectedSong && (
            <section className="cflow-stage">
              <div className="cflow-hero-left">
                <div className="cflow-eyebrow">
                  <Sparkles size={13} />
                  <span>
                    {selectedDiff === 'song'
                      ? 'NOW SELECTED · 1:1 BEAT & BASS'
                      : `NOW SELECTED · ${DIFFICULTIES[selectedDiff].label.toUpperCase()}`}
                  </span>
                </div>

                <h1 className="cflow-hero-title">{selectedSong.title}</h1>

                <div className="cflow-hero-artist-row">
                  <span className="cflow-hero-artist">{selectedSong.artist}</span>
                  <button
                    type="button"
                    className={`cflow-hero-action ${selectedSong.favorite ? 'is-fav' : ''}`}
                    onClick={() => onToggleFavorite(selectedSong.id)}
                    aria-label="Toggle favorite"
                    title={selectedSong.favorite ? 'Aus Favoriten entfernen' : 'Als Favorit markieren'}
                  >
                    <Heart size={16} fill={selectedSong.favorite ? 'currentColor' : 'none'} />
                  </button>
                  <button
                    type="button"
                    className="cflow-hero-action is-danger"
                    onClick={() => onDeleteSong(selectedSong.id)}
                    aria-label="Delete cached song"
                    title="Song vom Gerät löschen"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>

                <div className="cflow-meta-row">
                  <span className="cflow-meta-chip">
                    <Clock size={13} /> {formatDuration(selectedSong.durationSec)}
                  </span>
                  <span className="cflow-meta-chip">
                    <Sparkles size={13} /> {selectedSong.bpm} BPM
                  </span>
                  <span className="cflow-meta-chip">
                    <HardDrive size={13} /> {formatBytes(selectedSong.sizeBytes)}
                  </span>
                </div>

                <div className="cflow-stats-row">
                  <div className="cflow-stat-card">
                    <div
                      className={`cflow-grade-orb ${
                        activePb?.rank === 'SS' ? 'is-ss' : !activePb ? 'is-empty' : ''
                      }`}
                    >
                      {activePb ? activePb.rank : '—'}
                    </div>
                    <div className="cflow-stat-copy">
                      <small>PERSONAL BEST</small>
                      <strong>
                        {activePb ? activePb.score.toLocaleString() : 'Ungespielt'}
                      </strong>
                      <span>
                        {activePb
                          ? `${activePb.accuracy.toFixed(2)}% · ${activePb.maxCombo}× Combo`
                          : 'Spiele ≥50% für Wertung'}
                      </span>
                    </div>
                  </div>

                  <div className="cflow-stat-card">
                    <div className="cflow-stat-copy">
                      <small>CLOUD LEADERBOARD</small>
                      <strong>
                        {cloudLoading
                          ? 'Lade…'
                          : cloudSummary
                          ? cloudSummary.bestScore.toLocaleString()
                          : 'Noch kein Rekord'}
                      </strong>
                      <span className="cflow-cloud-sub">
                        <Trophy size={12} />
                        {cloudLoading
                          ? 'Verbinde…'
                          : cloudSummary
                          ? `#1 ${cloudSummary.bestPlayerName}${
                              cloudSummary.myPlacement
                                ? ` · Du #${cloudSummary.myPlacement}`
                                : ''
                            }`
                          : 'Ab 50% gewertet · Sei #1!'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Floating Launch Console */}
              <aside className="cflow-console-card">
                <div className="cflow-console-top">
                  <div className="cflow-mode-pills">
                    <button
                      type="button"
                      className={`cflow-mode-pill ${gameMode === 'normal' ? 'active' : ''}`}
                      onClick={() => onChangeGameMode('normal')}
                    >
                      <Target size={14} />
                      <span>Normal</span>
                    </button>
                    <button
                      type="button"
                      className={`cflow-mode-pill ${gameMode === 'vibe' ? 'active' : ''}`}
                      onClick={() => onChangeGameMode('vibe')}
                    >
                      <Zap size={14} />
                      <span>Vibe</span>
                    </button>
                    <button
                      type="button"
                      className={`cflow-mode-pill ${gameMode === 'piano' ? 'active' : ''}`}
                      onClick={() => onChangeGameMode('piano')}
                    >
                      <Piano size={14} />
                      <span>Piano</span>
                    </button>
                  </div>

                  {onReanalyzeSong && (
                    <button
                      type="button"
                      className="cflow-resync-btn"
                      onClick={() => onReanalyzeSong(selectedSong.id)}
                      disabled={isBusy}
                      title="Audio neu analysieren (FFT Beat-Tracking)"
                    >
                      <RefreshCw size={12} className={isBusy ? 'spin' : ''} />
                      <span>Re-Sync</span>
                    </button>
                  )}
                </div>

                {/* Featured 1:1 Beat & Bass ("Nach Song") */}
                <button
                  type="button"
                  className={`cflow-sync-card ${selectedDiff === 'song' ? 'active' : ''}`}
                  style={
                    selectedDiff === 'song'
                      ? {
                          borderColor: songAccentColor,
                          boxShadow: `0 10px 26px ${songAccentColor}29`,
                        }
                      : undefined
                  }
                  onClick={() => handleSelectDifficulty('song')}
                >
                  <div className="cflow-sync-left">
                    <div className="cflow-sync-head">
                      <strong style={{ color: songAccentColor }}>
                        {DIFFICULTIES.song.label}
                      </strong>
                      <span className="cflow-sync-tag">1:1 Beat &amp; Bass</span>
                    </div>
                    <div className="cflow-sync-sub">
                      {songRating ? (
                        <>
                          <span>Einschätzung:</span>{' '}
                          <strong style={{ color: songRating.color }}>
                            {songRating.label}
                          </strong>{' '}
                          <span>
                            · {songRating.notesPerSec.toFixed(1)} Noten/s ·{' '}
                            {songMap?.objects.length ?? 0} Noten
                          </span>
                        </>
                      ) : isBusy ? (
                        <span>Analysiere Beat &amp; Bass…</span>
                      ) : (
                        <span>Scannt Beat &amp; Bass 1:1 beim Auswählen</span>
                      )}
                    </div>
                    <div className="cflow-star-bar">
                      {[1, 2, 3, 4].map((n) => (
                        <span
                          key={n}
                          className={n <= songStars ? 'on' : ''}
                          style={n <= songStars ? { backgroundColor: songAccentColor } : undefined}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="cflow-sync-right">
                    <strong>
                      {songHs ? `${songHs.rank} · ${songHs.accuracy.toFixed(1)}%` : 'Neu'}
                    </strong>
                    <span>{songControlTag}</span>
                  </div>
                </button>

                {/* 4-Column Quick Difficulty Strip */}
                <div className="cflow-diff-strip">
                  {QUICK_DIFFS.map((diff) => {
                    const meta = DIFFICULTIES[diff];
                    const map = selectedSong.beatmaps[diff];
                    const hs = selectedSong.highScores[diff];
                    const active = selectedDiff === diff;
                    return (
                      <button
                        key={diff}
                        type="button"
                        className={`cflow-diff-pill ${active ? 'active' : ''}`}
                        style={
                          active
                            ? {
                                borderColor: meta.color,
                                background: `linear-gradient(145deg, #ffffff 40%, ${meta.color}22 100%)`,
                                boxShadow: `0 8px 18px ${meta.color}28`,
                              }
                            : undefined
                        }
                        onClick={() => handleSelectDifficulty(diff)}
                      >
                        <div className="cflow-diff-pill-top">
                          <span style={{ color: meta.color }}>{meta.label}</span>
                          <span className="cflow-diff-pill-rank">
                            {hs ? hs.rank : '—'}
                          </span>
                        </div>
                        <div className="cflow-diff-pill-bot">
                          <span>{map?.objects.length ?? 0} N.</span>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Launch Row */}
                <div className="cflow-launch-row">
                  <button
                    type="button"
                    className={`cflow-nofail-btn ${settings.noFail ? 'active' : ''}`}
                    onClick={onToggleNoFail}
                    title="Kein Fail bei 0 HP"
                  >
                    <Shield size={16} />
                    <span>No-Fail {settings.noFail ? 'ON' : 'OFF'}</span>
                  </button>

                  <button
                    type="button"
                    className="cflow-play-btn"
                    onClick={() => onPlaySong(selectedSong, selectedDiff, gameMode)}
                  >
                    <Play size={19} fill="currentColor" />
                    <span>PLAY</span>
                  </button>
                </div>

                {/* Controls Hint */}
                <div className="cflow-controls-row">
                  {gameMode === 'vibe' ? (
                    <>
                      <span>Vibe · Über Kreise &amp; Slider fahren</span>
                      <span className="cflow-kbds">
                        <kbd>Hover</kbd>
                      </span>
                    </>
                  ) : gameMode === 'piano' ? (
                    <>
                      <span>Piano · 4 Lanes antippen</span>
                      <span className="cflow-kbds">
                        <kbd>D</kbd>
                        <kbd>F</kbd>
                        <kbd>J</kbd>
                        <kbd>K</kbd>
                      </span>
                    </>
                  ) : (
                    <>
                      <span>Normal · Klicken / Ziehen</span>
                      <span className="cflow-kbds">
                        <kbd>Mouse</kbd>
                        <kbd>Z/X</kbd>
                        <kbd>
                          1–
                          {selectedSong.beatmaps[selectedDiff]?.maxNumber ??
                            DIFFICULTIES[selectedDiff].maxNumber}
                        </kbd>
                      </span>
                    </>
                  )}
                </div>

                {gamepad?.connected && (
                  <div className="gp-inline-controls cflow-gp-controls">
                    <span className="gp-inline-chip">
                      <ControllerButtonIcon button="lstick" brand={gamepad.brand} size={17} />
                      <span>Aim</span>
                    </span>
                    <span className="gp-inline-chip">
                      <ControllerButtonIcon button="south" brand={gamepad.brand} size={17} />
                      <ControllerButtonIcon button="east" brand={gamepad.brand} size={17} />
                      <ControllerButtonIcon button="west" brand={gamepad.brand} size={17} />
                      <ControllerButtonIcon button="north" brand={gamepad.brand} size={17} />
                      <span>1–4</span>
                    </span>
                    <span className="gp-inline-chip">
                      <ControllerButtonIcon button="lb" brand={gamepad.brand} size={17} />
                      <ControllerButtonIcon button="rb" brand={gamepad.brand} size={17} />
                      <span>5–6 / Click</span>
                    </span>
                  </div>
                )}
              </aside>
            </section>
          )}

          {/* Lower Horizontal Coverflow Rail */}
          <section className="cflow-rail-wrap">
            <div className="cflow-rail-bar">
              <div className="cflow-rail-controls">
                <div className="cflow-search-box">
                  <Search size={14} />
                  <input
                    type="text"
                    placeholder="Song oder Artist suchen…"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className={`cflow-filter-pill ${!favoritesOnly ? 'active' : ''}`}
                  onClick={() => setFavoritesOnly(false)}
                >
                  Alle ({songs.length})
                </button>
                <button
                  type="button"
                  className={`cflow-filter-pill ${favoritesOnly ? 'active' : ''}`}
                  onClick={() => setFavoritesOnly((v) => !v)}
                >
                  <Heart size={13} fill={favoritesOnly ? 'currentColor' : 'none'} />
                  <span>Favoriten ({favoriteCount})</span>
                </button>
              </div>
              <div className="cflow-rail-hint">
                ← / → Song wechseln · Enter Spielen
              </div>
            </div>

            {filteredSongs.length === 0 ? (
              <div className="cflow-rail-empty">
                <Music2 size={22} />
                <span>Keine passenden Tracks gefunden.</span>
              </div>
            ) : (
              <div className="cflow-carousel">
                {filteredSongs.map((song) => {
                  const isSelected = selectedSong?.id === song.id;
                  const best = getBestRankForSong(song);
                  return (
                    <div
                      key={song.id}
                      ref={(el) => {
                        tileRefs.current[song.id] = el;
                      }}
                      className={`cflow-tile ${isSelected ? 'active' : ''}`}
                      onClick={() => setSelectedSongId(song.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedSongId(song.id);
                        }
                      }}
                    >
                      <div className="cflow-tile-media">
                        {song.thumbnailUrl ? (
                          <img src={song.thumbnailUrl} alt="" loading="lazy" />
                        ) : (
                          <div className="song-thumb-placeholder">
                            <Music2 size={24} />
                          </div>
                        )}
                        {song.favorite && (
                          <span className="cflow-tile-fav" title="Favorit">
                            <Heart size={11} fill="currentColor" />
                          </span>
                        )}
                        {best && (
                          <span
                            className={`cflow-tile-rank ${best.rank === 'SS' ? 'is-ss' : ''}`}
                          >
                            {best.rank}
                          </span>
                        )}
                        <span className="cflow-tile-dur">
                          {formatDuration(song.durationSec)}
                        </span>
                      </div>
                      <div className="cflow-tile-meta">
                        <div className="cflow-tile-title">{song.title}</div>
                        <div className="cflow-tile-sub">
                          <span className="cflow-tile-artist">{song.artist}</span>
                          <span className="cflow-tile-bpm">{song.bpm} BPM</span>
                        </div>
                      </div>
                      {isSelected && <div className="cflow-tile-bar" />}
                    </div>
                  );
                })}

                <button
                  type="button"
                  className="cflow-tile cflow-tile-add"
                  onClick={onOpenAddSong}
                >
                  <div className="cflow-tile-add-icon">
                    <Plus size={22} />
                  </div>
                  <span>Add Song</span>
                </button>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
