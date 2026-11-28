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
  const [selectedDiff, setSelectedDiff] = useState<Difficulty>('easy');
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

  const stepIndex =
    downloadProgress.stage === 'fetching'
      ? 0
      : downloadProgress.stage === 'downloading'
      ? 1
      : downloadProgress.stage === 'analyzing'
      ? 2
      : downloadProgress.stage === 'ready'
      ? 3
      : -1;

  const pct = Math.max(0, Math.min(100, Math.round(downloadProgress.percent)));
  const ringCircumference = 2 * Math.PI * 62;
  const ringOffset = ringCircumference * (1 - pct / 100);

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
              analyzes the rhythm &amp; drops, and builds 4 playable beatmaps automatically.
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
              <span>Offline Cache</span>
              <span>Easy · Normal · Hard · Insane</span>
            </div>
          </div>
        </main>
      )}

      {/* VIEW 2: Fullscreen Dedicated Download & Beat Analysis Screen */}
      {isDownloading && (
        <main className="add-center-stage">
          <div className="download-stage-card">
            <div className="download-ring-wrap">
              <svg className="download-ring-svg" viewBox="0 0 144 144">
                <circle className="ring-track" cx="72" cy="72" r="62" />
                <circle
                  className="ring-progress"
                  cx="72"
                  cy="72"
                  r="62"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                />
              </svg>
              <div className="download-ring-center">
                <span className="download-pct">{pct}%</span>
                <span className="download-stage-tag">
                  {downloadProgress.stage === 'fetching'
                    ? 'FETCHING'
                    : downloadProgress.stage === 'downloading'
                    ? 'DOWNLOADING'
                    : 'ANALYZING'}
                </span>
              </div>
            </div>

            <h2 className="download-headline">Preparing Your Track</h2>
            <p className="download-status-text">{downloadProgress.message}</p>

            {/* Animated pulse bar */}
            <div className="download-bar-track">
              <div
                className="download-bar-fill"
                style={{ width: `${Math.max(6, pct)}%` }}
              />
            </div>

            {/* 3-Step Pipeline Tracker */}
            <div className="pipeline-steps">
              <div className={`pipe-step ${stepIndex >= 0 ? 'active' : ''} ${stepIndex > 0 ? 'done' : ''}`}>
                <span className="pipe-dot" />
                <span>1. Video Info</span>
              </div>
              <div className={`pipe-step ${stepIndex >= 1 ? 'active' : ''} ${stepIndex > 1 ? 'done' : ''}`}>
                <span className="pipe-dot" />
                <span>2. Download Video</span>
              </div>
              <div className={`pipe-step ${stepIndex >= 2 ? 'active' : ''} ${stepIndex > 2 ? 'done' : ''}`}>
                <span className="pipe-dot" />
                <span>3. Generate Charts</span>
              </div>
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
                  const count = importedSong.beatmaps[diff]?.objects.length ?? 0;
                  return (
                    <button
                      key={diff}
                      className={`diff-card ${active ? 'active' : ''}`}
                      style={active ? { borderColor: meta.color } : undefined}
                      onClick={() => setSelectedDiff(diff)}
                    >
                      <div className="diff-card-top">
                        <span className="diff-name" style={{ color: meta.color }}>
                          {meta.label}
                        </span>
                        <span className="diff-keys">1–{meta.maxNumber}</span>
                      </div>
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
