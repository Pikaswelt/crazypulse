import React, { useEffect, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  DIFFICULTIES,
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
import { MainMenuScreen } from './components/MainMenuScreen';
import { RankingScreen } from './components/RankingScreen';
import { LibraryScreen } from './components/LibraryScreen';
import { AddSongScreen } from './components/AddSongScreen';
import { GameplayScreen } from './components/GameplayScreen';
import { ResultsScreen } from './components/ResultsScreen';
import { SettingsModal } from './components/SettingsModal';

type ViewMode = 'menu' | 'library' | 'add' | 'ranking' | 'play' | 'results';

function upgradeLegacySongs(songs: SongEntry[]): SongEntry[] {
  return songs.map((song) => {
    const easy = song.beatmaps?.easy;
    if (!easy || easy.approachTimeMs >= 1400) return song;

    const thinObjects = (objs: typeof easy.objects, minGapMs: number) => {
      const kept: typeof easy.objects = [];
      let lastEnd = -9999;
      for (const o of objs) {
        if (o.timeMs >= lastEnd + minGapMs) {
          kept.push(o);
          lastEnd = 'endTimeMs' in o ? o.endTimeMs : o.timeMs;
        }
      }
      return kept;
    };

    return {
      ...song,
      beatmaps: {
        ...song.beatmaps,
        easy: {
          ...song.beatmaps.easy,
          approachTimeMs: DIFFICULTIES.easy.approachTimeMs,
          radiusScale: DIFFICULTIES.easy.radiusScale,
          objects: thinObjects(song.beatmaps.easy.objects, DIFFICULTIES.easy.minSpacingMs),
        },
        normal: {
          ...song.beatmaps.normal,
          approachTimeMs: DIFFICULTIES.normal.approachTimeMs,
          radiusScale: DIFFICULTIES.normal.radiusScale,
          objects: thinObjects(song.beatmaps.normal.objects, DIFFICULTIES.normal.minSpacingMs),
        },
        hard: {
          ...song.beatmaps.hard,
          approachTimeMs: DIFFICULTIES.hard.approachTimeMs,
          radiusScale: DIFFICULTIES.hard.radiusScale,
        },
        insane: {
          ...song.beatmaps.insane,
          approachTimeMs: DIFFICULTIES.insane.approachTimeMs,
          radiusScale: DIFFICULTIES.insane.radiusScale,
        },
      },
    };
  });
}

const IDLE_PROGRESS: DownloadProgress = {
  stage: 'idle',
  percent: 0,
  message: '',
};

export const App: React.FC = () => {
  const [songs, setSongs] = useState<SongEntry[]>([]);
  const [settings, setSettings] = useState<PlaySettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);

  const [view, setView] = useState<ViewMode>('menu');
  const [activeSongId, setActiveSongId] = useState<string | null>(null);
  const [activeDifficulty, setActiveDifficulty] = useState<Difficulty>('easy');
  const [lastResult, setLastResult] = useState<PlayResult | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [downloadProgress, setDownloadProgress] =
    useState<DownloadProgress>(IDLE_PROGRESS);
  const [newlyImportedSong, setNewlyImportedSong] = useState<SongEntry | null>(null);

  useEffect(() => {
    loadAppState().then((state) => {
      setSongs(upgradeLegacySongs(state.songs));
      setSettings(state.settings);
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (!loaded) return;
    persistAppState({ songs, settings });
  }, [songs, settings, loaded]);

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
        message:
          'Please paste a valid YouTube video URL (youtube.com/watch?v=... or youtu.be/...).',
      });
      return;
    }

    const existing = songs.find((s) => s.youtubeId === ytId);
    if (existing) {
      setNewlyImportedSong(existing);
      setDownloadProgress({
        stage: 'ready',
        percent: 100,
        message: `"${existing.title}" is already cached and ready!`,
      });
      return;
    }

    try {
      setNewlyImportedSong(null);
      setDownloadProgress({
        stage: 'fetching',
        percent: 6,
        message: 'Fetching YouTube track & music video metadata...',
      });

      const media = await downloadYouTubeMedia(rawUrl, setDownloadProgress);

      setDownloadProgress({
        stage: 'analyzing',
        percent: 92,
        message: 'Analyzing audio beats & building 4 rhythmic beatmaps...',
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
      setNewlyImportedSong(entry);
      setDownloadProgress({
        stage: 'ready',
        percent: 100,
        message: `"${entry.title}" ready (${entry.bpm} BPM)!`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setDownloadProgress({
        stage: 'error',
        percent: 0,
        message: msg,
      });
    }
  };

  const handleReanalyzeSong = async (songId: string) => {
    const target = songs.find((s) => s.id === songId);
    if (!target) return;
    try {
      setDownloadProgress({
        stage: 'analyzing',
        percent: 55,
        message: `Re-analyzing beats for "${target.title}"...`,
      });
      const resp = await fetch(target.videoUrl);
      if (!resp.ok) throw new Error('Could not read cached video');
      const buf = await resp.arrayBuffer();
      const analysis = await analyzeAudioBuffer(buf);
      const beatmaps = generateAllBeatmaps(analysis, target.youtubeId);

      setSongs((prev) =>
        prev.map((s) =>
          s.id === songId ? { ...s, bpm: analysis.bpm, beatmaps } : s
        )
      );
      setDownloadProgress({
        stage: 'ready',
        percent: 100,
        message: `Updated all 4 charts for "${target.title}" (${analysis.bpm} BPM)!`,
      });
      setTimeout(() => setDownloadProgress(IDLE_PROGRESS), 3000);
    } catch (err) {
      setDownloadProgress({
        stage: 'error',
        percent: 0,
        message: err instanceof Error ? err.message : 'Re-analysis failed.',
      });
    }
  };

  const handleImportLocalFile = async (file: File) => {
    try {
      setNewlyImportedSong(null);
      setDownloadProgress({
        stage: 'analyzing',
        percent: 55,
        message: `Analyzing "${file.name}" & generating beatmaps...`,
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
      setNewlyImportedSong(entry);
      setDownloadProgress({
        stage: 'ready',
        percent: 100,
        message: `"${entry.title}" ready (${entry.bpm} BPM)!`,
      });
    } catch (err) {
      setDownloadProgress({
        stage: 'error',
        percent: 0,
        message: err instanceof Error ? err.message : 'Failed to analyze local file.',
      });
    }
  };

  const handlePlaySong = (song: SongEntry, difficulty: Difficulty) => {
    setDownloadProgress(IDLE_PROGRESS);
    setNewlyImportedSong(null);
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
  const playerName = settings.playerName || 'PulsePlayer';

  return (
    <div className="app-root">
      {view === 'menu' && (
        <MainMenuScreen
          songs={songs}
          playerName={playerName}
          onOpenPlay={() => {
            setDownloadProgress(IDLE_PROGRESS);
            setView('library');
          }}
          onOpenRanking={() => setView('ranking')}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}

      {view === 'ranking' && (
        <RankingScreen
          songs={songs}
          playerName={playerName}
          onBack={() => setView('menu')}
          onPlayEntry={handlePlaySong}
        />
      )}

      {view === 'library' && (
        <LibraryScreen
          songs={songs}
          settings={settings}
          downloadProgress={downloadProgress}
          onBackToMenu={() => setView('menu')}
          onOpenAddSong={() => {
            setDownloadProgress(IDLE_PROGRESS);
            setNewlyImportedSong(null);
            setView('add');
          }}
          onReanalyzeSong={handleReanalyzeSong}
          onPlaySong={handlePlaySong}
          onToggleFavorite={handleToggleFavorite}
          onDeleteSong={handleDeleteSong}
          onToggleNoFail={() =>
            setSettings((prev) => ({ ...prev, noFail: !prev.noFail }))
          }
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}

      {view === 'add' && (
        <AddSongScreen
          downloadProgress={downloadProgress}
          importedSong={newlyImportedSong}
          onBack={() => setView('library')}
          onStartImport={handleImportYouTube}
          onImportLocalFile={handleImportLocalFile}
          onResetImport={() => {
            setDownloadProgress(IDLE_PROGRESS);
            setNewlyImportedSong(null);
          }}
          onPlayNow={handlePlaySong}
          onGoToLibrary={() => setView('library')}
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
