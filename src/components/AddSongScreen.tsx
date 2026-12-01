import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Link as LinkIcon,
  ClipboardPaste,
  Download,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Play,
  Library,
  Upload,
  Music2,
  RotateCcw,
} from 'lucide-react';
import {
  DIFFICULTIES,
  DIFFICULTY_ORDER,
  Difficulty,
  DownloadProgress,
  SongEntry,
} from '../types/game';
import { getPlatform } from '../platform/bridge';
import { formatDuration } from '../storage/libraryStore';
import {
  DEFAULT_PALETTE,
  SongColorPalette,
  extractSongColorPalette,
} from '../utils/colorPalette';
import { WaveAmbientBackground } from './WaveAmbientBackground';

interface AddSongScreenProps {
  downloadProgress: DownloadProgress;
  importedSong: SongEntry | null;
  onBack: () => void;
  onStartImport: (url: string) => void;
  onImportLocalFile?: (file: File) => void;
  onResetImport: () => void;
  onPlayNow: (song: SongEntry, difficulty: Difficulty) => void;
  onGoToLibrary: () => void;
}

export const AddSongScreen: React.FC<AddSongScreenProps> = ({
  downloadProgress,
  importedSong,
  onBack,
  onStartImport,
  onImportLocalFile,
  onResetImport,
  onPlayNow,
  onGoToLibrary,
}) => {
  const [urlInput, setUrlInput] = useState('');
  const [selectedDiff, setSelectedDiff] = useState<Difficulty>('song');
  const [palette, setPalette] = useState<SongColorPalette>(DEFAULT_PALETTE);
  const platform = getPlatform();

  useEffect(() => {
    if (!importedSong) {
      setPalette(DEFAULT_PALETTE);
      return;
    }
    let cancelled = false;
    extractSongColorPalette({
      id: importedSong.id,
      title: importedSong.title,
      thumbnailUrl: importedSong.thumbnailUrl,
      videoUrl: importedSong.videoUrl,
    }).then((next) => {
      if (!cancelled) setPalette(next);
    });
    return () => {
      cancelled = true;
    };
  }, [importedSong?.id, importedSong?.thumbnailUrl, importedSong?.videoUrl]);

  const isDownloading =
    downloadProgress.stage === 'fetching' ||
    downloadProgress.stage === 'downloading' ||
    downloadProgress.stage === 'analyzing';

  const isReady = downloadProgress.stage === 'ready' && importedSong !== null;
  const isError = downloadProgress.stage === 'error';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim() || isDownloading) return;
    onStartImport(urlInput.trim());
  };

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setUrlInput(text.trim());
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && onImportLocalFile) {
      onImportLocalFile(file);
    }
    e.target.value = '';
  };

  const pct = Math.max(0, Math.min(100, Math.round(downloadProgress.percent)));

  const stageHeadline =
    downloadProgress.stage === 'fetching'
      ? 'Fetching Song Info...'
      : downloadProgress.stage === 'analyzing'
      ? 'Analyzing Beat & Rhythm...'
      : 'Downloading Song...';

  return (
    <div className="add-song-screen">
      <WaveAmbientBackground
        palette={palette}
        tone="light"
        thumbnailUrl={importedSong?.thumbnailUrl}
      />

      {/* Floating ambient lavender petals */}
      <div className="petal-layer" aria-hidden="true">
        <span className="petal p1" />
        <span className="petal p2" />
        <span className="petal p3" />
        <span className="petal p4" />
        <span className="petal p5" />
      </div>

      {/* Top Navigation */}
      {!isDownloading && (
        <header className="add-topbar">
          <button
            className="btn btn-light-ghost"
            onClick={() => {
              onResetImport();
              onBack();
            }}
          >
            <ArrowLeft size={16} />
            <span>Back to Library</span>
          </button>
          <div className="brand">
            <span className="brand-crazy">Crazy</span>
            <span className="brand-pulse">Pulse</span>
          </div>
          <div className="topbar-spacer" />
        </header>
      )}

      {/* VIEW 1: Custom Fullscreen Paste YouTube Link Screen */}
      {!isDownloading && !isReady && (
        <main className="add-center-stage">
          <div className="add-hero-card">
            <div className="add-icon-badge">
              <Music2 size={28} />
            </div>
            <h1>Add New Track</h1>
            <p className="add-subtitle">
              Paste any YouTube music video link. CrazyPulse downloads the HD music video,
              analyzes the exact beat grid, and builds 4 playable charts automatically.
            </p>

            <form className="add-link-form" onSubmit={handleSubmit}>
              <div className="add-input-box">
                <LinkIcon size={18} className="add-input-icon" />
                <input
                  type="text"
                  autoFocus
                  placeholder="https://www.youtube.com/watch?v=..."
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                />
                <button
                  type="button"
                  className="paste-chip"
                  onClick={handlePasteClipboard}
                  title="Paste from clipboard"
                >
                  <ClipboardPaste size={15} />
                  <span>Paste</span>
                </button>
              </div>

              {isError && (
                <div className="add-error-box">
                  <AlertCircle size={16} />
                  <span>{downloadProgress.message}</span>
                </div>
              )}

              <button
                type="submit"
                className="btn btn-violet add-submit-btn"
                disabled={!urlInput.trim()}
              >
                <Download size={18} />
                <span>Download &amp; Create Beatmaps</span>
              </button>
            </form>

            {platform === 'web' && onImportLocalFile && (
              <div className="add-local-divider">
                <span>or test in browser preview</span>
                <label className="btn btn-light-secondary">
                  <Upload size={15} />
                  <span>Load Local MP4 / Audio</span>
                  <input
                    type="file"
                    accept="video/mp4,video/webm,audio/*"
                    onChange={handleFileChange}
                    hidden
                  />
                </label>
              </div>
            )}

            <div className="add-feature-pills">
              <span>720p Music Video</span>
              <span>FFT Beat &amp; Bass 1:1</span>
              <span>Nach Song · Easy · Normal · Hard · Insane</span>
            </div>
          </div>
        </main>
      )}

      {/* VIEW 2: Cinematic Fullscreen Download Screen (Girl visible above, glowing ECG bar below!) */}
      {isDownloading && (
        <main className="dl-cinematic-stage">
          <div className="dl-lower-bar-block">
            <div className="dl-glow-icon">
              {downloadProgress.stage === 'analyzing' ? (
                <Sparkles size={30} />
              ) : (
                <Download size={30} />
              )}
            </div>

            <h2 className="dl-cinematic-title">{stageHeadline}</h2>

            {/* Full-width ECG Pulse Line + Luminous Progress Bar + % */}
            <div className="dl-pulse-bar-row">
              <svg
                className="dl-side-ecg"
                viewBox="0 0 180 42"
                fill="none"
                preserveAspectRatio="none"
              >
                <path
                  d="M0 22 H55 L68 7 L80 37 L92 4 L104 33 L114 22 H180"
                  stroke="url(#dlEcgL)"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <defs>
                  <linearGradient id="dlEcgL" x1="0" y1="21" x2="180" y2="21" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#e9d5ff" stopOpacity="0.1" />
                    <stop offset="0.6" stopColor="#c084fc" stopOpacity="0.9" />
                    <stop offset="1" stopColor="#ffffff" stopOpacity="0.95" />
                  </linearGradient>
                </defs>
              </svg>

              <div className="dl-bar-capsule">
                <div
                  className="dl-bar-glow-fill"
                  style={{ width: `${Math.max(5, pct)}%` }}
                />
              </div>

              <span className="dl-pct-text">{pct}%</span>

              <svg
                className="dl-side-ecg"
                viewBox="0 0 180 42"
                fill="none"
                preserveAspectRatio="none"
              >
                <path
                  d="M0 22 H66 L76 11 L88 38 L100 5 L112 35 L125 22 H180"
                  stroke="url(#dlEcgR)"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <defs>
                  <linearGradient id="dlEcgR" x1="0" y1="21" x2="180" y2="21" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#ffffff" stopOpacity="0.95" />
                    <stop offset="0.4" stopColor="#c084fc" stopOpacity="0.9" />
                    <stop offset="1" stopColor="#e9d5ff" stopOpacity="0.1" />
                  </linearGradient>
                </defs>
              </svg>
            </div>

            <div className="dl-size-subtext">
              {downloadProgress.sizeText || downloadProgress.message}
            </div>
          </div>
        </main>
      )}

      {/* VIEW 3: Fullscreen Ready-to-Play Screen */}
      {isReady && importedSong && (
        <main className="add-center-stage">
          <div className="ready-stage-card">
            <div className="ready-badge">
              <CheckCircle2 size={16} />
              <span>TRACK READY TO PLAY</span>
            </div>

            <div className="ready-song-preview">
              {importedSong.thumbnailUrl ? (
                <img src={importedSong.thumbnailUrl} alt="" />
              ) : (
                <div className="ready-thumb-fallback">
                  <Music2 size={32} />
                </div>
              )}
              <div className="ready-song-meta">
                <h2>{importedSong.title}</h2>
                <p>
                  {importedSong.artist} · {formatDuration(importedSong.durationSec)} ·{' '}
                  <strong>{importedSong.bpm} BPM</strong>
                </p>
              </div>
            </div>

            <div className="ready-diff-section">
              <div className="section-label-light">CHOOSE DIFFICULTY</div>
              <div className="difficulty-grid">
                {DIFFICULTY_ORDER.map((diff) => {
                  const meta = DIFFICULTIES[diff];
                  const active = selectedDiff === diff;
                  const map = importedSong.beatmaps[diff];
                  const isSongSync = diff === 'song';
                  const songRating = isSongSync ? map?.songRating : undefined;
                  const accentColor = songRating?.color || meta.color;
                  const count = map?.objects.length ?? 0;
                  return (
                    <button
                      key={diff}
                      className={`diff-card ${isSongSync ? 'is-song-sync' : ''} ${active ? 'active' : ''}`}
                      style={active ? { borderColor: accentColor } : undefined}
                      onClick={() => setSelectedDiff(diff)}
                    >
                      <div className="diff-card-top">
                        <span className="diff-name-wrap">
                          <span className="diff-name" style={{ color: accentColor }}>
                            {meta.label}
                          </span>
                          {isSongSync && (
                            <span className="diff-sync-badge">1:1 Beat &amp; Bass</span>
                          )}
                        </span>
                        <span className="diff-keys">1–{map?.maxNumber ?? meta.maxNumber}</span>
                      </div>
                      {isSongSync && songRating && (
                        <div className="diff-song-rating">
                          <span>Einschätzung:</span>
                          <strong style={{ color: songRating.color }}>
                            {songRating.label}
                          </strong>
                          <span className="diff-song-nps">
                            · {songRating.notesPerSec.toFixed(1)} Noten/s
                          </span>
                        </div>
                      )}
                      <div className="diff-card-bottom">
                        <span>{count} notes</span>
                        <span>
                          <Sparkles size={11} /> Ready
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="ready-actions">
              <button
                className="btn btn-violet btn-play-now"
                onClick={() => onPlayNow(importedSong, selectedDiff)}
              >
                <Play size={18} fill="currentColor" />
                <span>PLAY NOW</span>
              </button>
              <div className="ready-secondary-row">
                <button
                  className="btn btn-light-secondary"
                  onClick={() => {
                    setUrlInput('');
                    onResetImport();
                  }}
                >
                  <RotateCcw size={15} />
                  <span>Add Another</span>
                </button>
                <button
                  className="btn btn-light-ghost"
                  onClick={() => {
                    onResetImport();
                    onGoToLibrary();
                  }}
                >
                  <Library size={15} />
                  <span>Song Library</span>
                </button>
              </div>
            </div>
          </div>
        </main>
      )}
    </div>
  );
};
