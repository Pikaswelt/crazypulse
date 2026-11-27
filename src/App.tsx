import React, { useEffect, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  Difficulty,
  DownloadProgress,
  PlayResult,
  PlaySettings,
  SongEntry,
} from './types/game';
import { analyzeAudioBuffer } from './audio/analyzer';
import { generateAllBeatmaps } from './audio/beatmapGenerator';
import {
  deleteLocalSongMedia,
  downloadYouTubeMedia,
  extractYouTubeVideoId,
  subscribeDownloadProgress,
} from './platform/bridge';
import {
  loadAppState,
  mergeHighScore,
  persistAppState,
} from './storage/libraryStore';
import { LibraryScreen } from './components/LibraryScreen';
import { GameplayScreen } from './components/GameplayScreen';
import { ResultsScreen } from './components/ResultsScreen';
import { SettingsModal } from './components/SettingsModal';

type ViewMode = 'library' | 'play' | 'results';

export const App: React.FC = () => {
  const [songs, setSongs] = useState<SongEntry[]>([]);
  const [settings, setSettings] = useState<PlaySettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);

  const [view, setView] = useState<ViewMode>('library');
  const [activeSongId, setActiveSongId] = useState<string | null>(null);
  const [activeDifficulty, setActiveDifficulty] = useState<Difficulty>('normal');
  const [lastResult, setLastResult] = useState<PlayResult | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [downloadProgress, setDownloadProgress] = useState<DownloadProgress>({
    stage: 'idle',
    percent: 0,
    message: '',
  });

  // Load persisted songs & settings on boot
  useEffect(() => {
    loadAppState().then((state) => {
      setSongs(state.songs);
      setSettings(state.settings);
      setLoaded(true);
    });
  }, []);

  // Save whenever songs or settings change
  useEffect(() => {
    if (!loaded) return;
    persistAppState({ songs, settings });
  }, [songs, settings, loaded]);

  // Listen to native download progress events (Electron / Android)
  useEffect(() => {
    return subscribeDownloadProgress((progress) => {
      setDownloadProgress(progress);
    });
  }, []);

  const handleImportYouTube = async (rawUrl: string) => {
    const ytId = extractYouTubeVideoId(rawUrl);
    if (!ytId) {
      setDownloadProgress({
        stage: 'error',
        percent: 0,
        message: 'Please paste a valid YouTube video URL (youtube.com/watch?v=... or youtu.be/...).',
      });
      return;
    }

    // If already cached, notify and reuse immediately
    const existing = songs.find((s) => s.youtubeId === ytId);
    if (existing) {
      setDownloadProgress({
        stage: 'ready',
        percent: 100,
        message: `"${existing.title}" is already in your library!`,
      });
      setTimeout(
        () => setDownloadProgress({ stage: 'idle', percent: 0, message: '' }),
        3500
      );
      return;
    }

    try {
      setDownloadProgress({
        stage: 'fetching',
        percent: 5,
        message: 'Fetching YouTube track & music video...',
      });

      const media = await downloadYouTubeMedia(rawUrl, setDownloadProgress);

      setDownloadProgress({
        stage: 'analyzing',
        percent: 92,
        message: 'Analyzing audio beats & generating 4 beatmaps...',
      });

      const resp = await fetch(media.videoUrl);
      if (!resp.ok) {
        throw new Error(`Could not read downloaded media (${resp.status})`);
      }
      const buffer = await resp.arrayBuffer();
      const analysis = await analyzeAudioBuffer(buffer);
      const beatmaps = generateAllBeatmaps(analysis, media.youtubeId);

      const entry: SongEntry = {
        id: media.id,
        youtubeId: media.youtubeId,
        youtubeUrl: media.youtubeUrl,
        title: media.title,
        artist: media.artist,
        durationSec: media.durationSec || analysis.durationSec,
        bpm: analysis.bpm,
        thumbnailUrl: media.thumbnailUrl,
        videoUrl: media.videoUrl,
        sizeBytes: media.sizeBytes,
        addedAt: Date.now(),
        favorite: false,
        beatmaps,
        highScores: {},
      };

      setSongs((prev) => [entry, ...prev.filter((s) => s.id !== entry.id)]);
      setDownloadProgress({
        stage: 'ready',
        percent: 100,
        message: `"${entry.title}" ready (${entry.bpm} BPM) — 4 difficulties generated!`,
      });
      setTimeout(
        () => setDownloadProgress({ stage: 'idle', percent: 0, message: '' }),
        4000
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setDownloadProgress({
        stage: 'error',
        percent: 0,
        message: msg,
      });
    }
  };

  // Optional local MP4/audio fallback for pure web browser testing
  const handleImportLocalFile = async (file: File) => {
    try {
      setDownloadProgress({
        stage: 'analyzing',
        percent: 50,
        message: `Analyzing "${file.name}"...`,
      });
      const arrayBuf = await file.arrayBuffer();
      const analysis = await analyzeAudioBuffer(arrayBuf);
      const id = `local-${Date.now()}`;
      const beatmaps = generateAllBeatmaps(analysis, file.name);
      const videoUrl = URL.createObjectURL(file);

      const entry: SongEntry = {
        id,
        youtubeId: id,
        youtubeUrl: '',
        title: file.name.replace(/\.[^.]+$/, ''),
        artist: 'Local File',
        durationSec: analysis.durationSec,
        bpm: analysis.bpm,
        thumbnailUrl: '',
        videoUrl,
        sizeBytes: file.size,
        addedAt: Date.now(),
        favorite: false,
        beatmaps,
        highScores: {},
      };

      setSongs((prev) => [entry, ...prev]);
      setDownloadProgress({
        stage: 'ready',
        percent: 100,
        message: `"${entry.title}" ready (${entry.bpm} BPM)!`,
      });
      setTimeout(
        () => setDownloadProgress({ stage: 'idle', percent: 0, message: '' }),
        3500
      );
    } catch (err) {
      setDownloadProgress({
        stage: 'error',
        percent: 0,
        message: err instanceof Error ? err.message : 'Failed to analyze local file.',
      });
    }
  };

  const handlePlaySong = (song: SongEntry, difficulty: Difficulty) => {
    setActiveSongId(song.id);
    setActiveDifficulty(difficulty);
    setLastResult(null);
    setView('play');
  };

  const handleFinishPlay = (result: PlayResult) => {
    const merged = mergeHighScore(songs, result);
    setSongs(merged.songs);
    setLastResult({ ...result, isNewBest: merged.isNewBest });
    setView('results');
  };

  const handleToggleFavorite = (songId: string) => {
    setSongs((prev) =>
      prev.map((s) => (s.id === songId ? { ...s, favorite: !s.favorite } : s))
    );
  };

  const handleDeleteSong = async (songId: string) => {
    await deleteLocalSongMedia(songId);
    setSongs((prev) => prev.filter((s) => s.id !== songId));
  };

  const activeSong = songs.find((s) => s.id === activeSongId) || null;

  return (
    <div className="app-root">
      {view === 'library' && (
        <LibraryScreen
          songs={songs}
          settings={settings}
          downloadProgress={downloadProgress}
          onImportYouTube={handleImportYouTube}
          onImportLocalFile={handleImportLocalFile}
          onPlaySong={handlePlaySong}
          onToggleFavorite={handleToggleFavorite}
          onDeleteSong={handleDeleteSong}
          onToggleNoFail={() =>
            setSettings((prev) => ({ ...prev, noFail: !prev.noFail }))
          }
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}

      {view === 'play' && activeSong && (
        <GameplayScreen
          song={activeSong}
          difficulty={activeDifficulty}
          settings={settings}
          onOpenSettings={() => setSettingsOpen(true)}
          onFinish={handleFinishPlay}
          onExit={() => setView('library')}
        />
      )}

      {view === 'results' && activeSong && lastResult && (
        <ResultsScreen
          song={activeSong}
          result={lastResult}
          onRetry={() => setView('play')}
          onBack={() => setView('library')}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onChange={setSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
};

export default App;
