import React, { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  DIFFICULTIES,
  Difficulty,
  DownloadProgress,
  LiveHudState,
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
import {
  OpponentLiveState,
  P2PMessage,
  PeerReadyStatus,
  SelectedMatchTrack,
  generateMatchNonce,
  isValidYouTubeId,
  verifyOpponentUpdate,
} from './multiplayer/protocol';
import {
  P2PConnectionStatus,
  P2PRole,
  P2PSession,
} from './multiplayer/p2pSession';
import { MainMenuScreen } from './components/MainMenuScreen';
import { RankingScreen } from './components/RankingScreen';
import { LibraryScreen } from './components/LibraryScreen';
import { AddSongScreen } from './components/AddSongScreen';
import { MultiplayerScreen } from './components/MultiplayerScreen';
import { GameplayScreen } from './components/GameplayScreen';
import { ResultsScreen } from './components/ResultsScreen';
import { VersusResultsScreen } from './components/VersusResultsScreen';
import { SettingsModal } from './components/SettingsModal';

type ViewMode =
  | 'menu'
  | 'library'
  | 'add'
  | 'multiplayer'
  | 'ranking'
  | 'play'
  | 'results'
  | 'mp-results';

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

function createEmptyOpponent(name: string): OpponentLiveState {
  return {
    name,
    score: 0,
    accuracy: 100,
    combo: 0,
    maxCombo: 0,
    hp: 100,
    perfect: 0,
    great: 0,
    ok: 0,
    miss: 0,
    progress: 0,
    failed: false,
    finished: false,
    rank: 'D',
    tampered: false,
    seq: 0,
    lastUpdateMs: Date.now(),
  };
}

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

  // Multiplayer P2P State
  const p2pRef = useRef<P2PSession | null>(null);
  const songsRef = useRef<SongEntry[]>(songs);
  songsRef.current = songs;

  const [mpActive, setMpActive] = useState(false);
  const [mpStatus, setMpStatus] = useState<P2PConnectionStatus>('disconnected');
  const [mpInfo, setMpInfo] = useState('');
  const [mpRole, setMpRole] = useState<P2PRole>('host');
  const [mpRoomCode, setMpRoomCode] = useState('');
  const [mpPeerName, setMpPeerName] = useState('Friend');
  const [mpTrack, setMpTrack] = useState<SelectedMatchTrack | null>(null);
  const mpTrackRef = useRef<SelectedMatchTrack | null>(null);
  mpTrackRef.current = mpTrack;

  const [myReadyStatus, setMyReadyStatus] = useState<PeerReadyStatus>('idle');
  const [myReadyPct, setMyReadyPct] = useState(0);
  const [myReadyMsg, setMyReadyMsg] = useState('');

  const [peerReadyStatus, setPeerReadyStatus] = useState<PeerReadyStatus>('idle');
  const [peerReadyPct, setPeerReadyPct] = useState(0);
  const [peerReadyMsg, setPeerReadyMsg] = useState('');

  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);
  const countdownTimerRef = useRef<number | null>(null);

  const [opponentLive, setOpponentLive] = useState<OpponentLiveState>(
    createEmptyOpponent('Friend')
  );
  const liveSeqRef = useRef(0);
  const lastLiveSendMsRef = useRef(0);

  // Route download progress events to either AddSongScreen or Multiplayer Auto-Download
  const mpDownloadSinkRef = useRef<((p: DownloadProgress) => void) | null>(null);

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
      if (mpDownloadSinkRef.current) {
        mpDownloadSinkRef.current(progress);
      } else {
        setDownloadProgress(progress);
      }
    });
  }, []);

  // Cleanup P2P & timers on unmount
  useEffect(() => {
    return () => {
      p2pRef.current?.destroy();
      if (countdownTimerRef.current) window.clearInterval(countdownTimerRef.current);
    };
  }, []);

  const playerName = settings.playerName || 'PulsePlayer';

  /**
   * Core YouTube download + audio beat analysis helper shared by Solo Add Song
   * and Multiplayer Auto-Download Sync.
   */
  const downloadAndAnalyzeYouTube = async (
    rawUrl: string,
    onProgress: (p: DownloadProgress) => void
  ): Promise<SongEntry> => {
    const ytId = extractYouTubeVideoId(rawUrl);
    if (!ytId) {
      throw new Error(
        'Please paste a valid YouTube video URL (youtube.com/watch?v=... or youtu.be/...).'
      );
    }

    const existing = songsRef.current.find((s) => s.youtubeId === ytId);
    if (existing) {
      onProgress({ stage: 'ready', percent: 100, message: 'Cached & Ready' });
      return existing;
    }

    onProgress({
      stage: 'fetching',
      percent: 6,
      message: 'Fetching YouTube track info...',
    });

    const media = await downloadYouTubeMedia(rawUrl, onProgress);

    onProgress({
      stage: 'analyzing',
      percent: 92,
      message: 'Analyzing beats & generating 4 charts...',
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
    return entry;
  };

  // --- Solo Add Song ---
  const handleImportYouTube = async (rawUrl: string) => {
    try {
      setNewlyImportedSong(null);
      const entry = await downloadAndAnalyzeYouTube(rawUrl, setDownloadProgress);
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
        message: err instanceof Error ? err.message : String(err),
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

  // --- Multiplayer P2P Handlers ---
  const sendMyReady = (status: PeerReadyStatus, percent: number, message: string) => {
    setMyReadyStatus(status);
    setMyReadyPct(percent);
    setMyReadyMsg(message);
    p2pRef.current?.send({
      type: 'download_status',
      status,
      percent,
      message,
    });
  };

  const beginSynchronizedCountdown = (startAtUtcMs: number, track: SelectedMatchTrack) => {
    if (countdownTimerRef.current) {
      window.clearInterval(countdownTimerRef.current);
    }

    const launchNow = () => {
      if (countdownTimerRef.current) {
        window.clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }
      setCountdownSeconds(null);
      const localSong = songsRef.current.find((s) => s.youtubeId === track.youtubeId);
      if (!localSong) return;

      liveSeqRef.current = 0;
      lastLiveSendMsRef.current = 0;
      setOpponentLive(createEmptyOpponent(mpPeerName));
      setMpActive(true);
      setActiveSongId(localSong.id);
      setActiveDifficulty(track.difficulty);
      setLastResult(null);
      setView('play');
    };

    const tick = () => {
      const remMs = startAtUtcMs - Date.now();
      if (remMs <= 0) {
        setCountdownSeconds(0);
        window.setTimeout(launchNow, 260);
      } else {
        setCountdownSeconds(Math.ceil(remMs / 1000));
      }
    };

    tick();
    countdownTimerRef.current = window.setInterval(tick, 120);
  };

  const handleGuestTrackSelected = async (track: SelectedMatchTrack) => {
    if (!isValidYouTubeId(track.youtubeId)) return;
    setMpTrack(track);

    const existing = songsRef.current.find((s) => s.youtubeId === track.youtubeId);
    if (existing) {
      sendMyReady('ready', 100, 'Cached & Ready');
      return;
    }

    // Auto-download missing YouTube track from strict whitelisted URL
    const safeUrl = `https://www.youtube.com/watch?v=${track.youtubeId}`;
    sendMyReady('fetching', 5, 'Downloading track...');
    mpDownloadSinkRef.current = (p) => {
      const mapped: PeerReadyStatus =
        p.stage === 'fetching' ||
        p.stage === 'downloading' ||
        p.stage === 'analyzing' ||
        p.stage === 'ready' ||
        p.stage === 'error'
          ? p.stage
          : 'downloading';
      sendMyReady(mapped, p.percent, p.message);
    };

    try {
      await downloadAndAnalyzeYouTube(safeUrl, (p) => {
        mpDownloadSinkRef.current?.(p);
      });
      sendMyReady('ready', 100, 'Ready');
    } catch (err) {
      sendMyReady(
        'error',
        0,
        err instanceof Error ? err.message : 'Download failed'
      );
    } finally {
      mpDownloadSinkRef.current = null;
    }
  };

  const handleIncomingP2P = (msg: P2PMessage) => {
    if (msg.type === 'hello') {
      setMpPeerName(msg.playerName);
      setOpponentLive((prev) => ({ ...prev, name: msg.playerName }));
      return;
    }

    if (msg.type === 'select_track') {
      handleGuestTrackSelected(msg.track);
      return;
    }

    if (msg.type === 'download_status') {
      setPeerReadyStatus(msg.status);
      setPeerReadyPct(msg.percent);
      setPeerReadyMsg(msg.message);
      return;
    }

    if (msg.type === 'start_countdown') {
      const currentTrack = mpTrackRef.current;
      if (currentTrack && currentTrack.matchNonce === msg.matchNonce) {
        beginSynchronizedCountdown(msg.startAtUtcMs, currentTrack);
      }
      return;
    }

    if (msg.type === 'live_update') {
      const currentTrack = mpTrackRef.current;
      if (!currentTrack) return;
      setOpponentLive((prev) => verifyOpponentUpdate(prev, msg, currentTrack));
      return;
    }

    if (msg.type === 'return_lobby') {
      setMpActive(false);
      setView('multiplayer');
    }
  };

  const createSession = () => {
    p2pRef.current?.destroy();
    const session = new P2PSession(playerName, {
      onStatusChange: (status, info) => {
        setMpStatus(status);
        setMpInfo(info || '');
      },
      onMessage: handleIncomingP2P,
      onPeerDisconnected: () => {
        setMpStatus('error');
        setMpInfo('Friend disconnected from the P2P room.');
        setPeerReadyStatus('idle');
        setMpActive(false);
        setView('multiplayer');
      },
    });
    p2pRef.current = session;
    return session;
  };

  const handleHostRoom = async () => {
    setMpRole('host');
    setMpTrack(null);
    setMyReadyStatus('idle');
    setPeerReadyStatus('idle');
    const session = createSession();
    try {
      const code = await session.hostRoom();
      setMpRoomCode(code);
    } catch {
      // handled by onStatusChange
    }
  };

  const handleJoinRoom = async (code: string) => {
    setMpRole('guest');
    setMpTrack(null);
    setMyReadyStatus('idle');
    setPeerReadyStatus('idle');
    const session = createSession();
    try {
      await session.joinRoom(code);
      setMpRoomCode(code);
    } catch {
      // handled by onStatusChange
    }
  };

  const handleLeaveRoom = () => {
    if (countdownTimerRef.current) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setCountdownSeconds(null);
    p2pRef.current?.destroy();
    p2pRef.current = null;
    setMpActive(false);
    setMpStatus('disconnected');
    setMpInfo('');
    setMpRoomCode('');
    setMpTrack(null);
    setMyReadyStatus('idle');
    setPeerReadyStatus('idle');
  };

  const handleHostSelectSong = (song: SongEntry, difficulty: Difficulty) => {
    if (!isValidYouTubeId(song.youtubeId)) return;
    const track: SelectedMatchTrack = {
      youtubeId: song.youtubeId,
      title: song.title,
      artist: song.artist,
      durationSec: song.durationSec,
      difficulty,
      expectedNoteCount: song.beatmaps[difficulty]?.objects.length || 1,
      matchNonce: generateMatchNonce(),
    };
    setMpTrack(track);
    setPeerReadyStatus('idle');
    setPeerReadyPct(0);
    setPeerReadyMsg('Checking track...');
    sendMyReady('ready', 100, 'Ready');
    p2pRef.current?.send({ type: 'select_track', track });
  };

  const handleHostQuickImport = async (url: string, difficulty: Difficulty) => {
    sendMyReady('fetching', 5, 'Downloading track...');
    mpDownloadSinkRef.current = (p) => {
      const mapped: PeerReadyStatus =
        p.stage === 'fetching' ||
        p.stage === 'downloading' ||
        p.stage === 'analyzing' ||
        p.stage === 'ready' ||
        p.stage === 'error'
          ? p.stage
          : 'downloading';
      sendMyReady(mapped, p.percent, p.message);
    };
    try {
      const song = await downloadAndAnalyzeYouTube(url, (p) => {
        mpDownloadSinkRef.current?.(p);
      });
      handleHostSelectSong(song, difficulty);
    } catch (err) {
      sendMyReady('error', 0, err instanceof Error ? err.message : 'Download failed');
    } finally {
      mpDownloadSinkRef.current = null;
    }
  };

  const handleHostStartMatch = () => {
    if (!mpTrack || myReadyStatus !== 'ready' || peerReadyStatus !== 'ready') return;
    const startAtUtcMs = Date.now() + 3400;
    p2pRef.current?.send({
      type: 'start_countdown',
      startAtUtcMs,
      matchNonce: mpTrack.matchNonce,
    });
    beginSynchronizedCountdown(startAtUtcMs, mpTrack);
  };

  const handleMultiplayerLiveHud = (hud: LiveHudState) => {
    if (!mpActive || !mpTrackRef.current) return;
    const now = performance.now();
    if (now - lastLiveSendMsRef.current < 180) return;
    lastLiveSendMsRef.current = now;
    liveSeqRef.current += 1;
    p2pRef.current?.send({
      type: 'live_update',
      matchNonce: mpTrackRef.current.matchNonce,
      seq: liveSeqRef.current,
      score: hud.score,
      combo: hud.combo,
      maxCombo: hud.maxCombo,
      hp: hud.hp,
      perfect: hud.perfect,
      great: hud.great,
      ok: hud.ok,
      miss: hud.miss,
      progress: hud.progress,
      failed: hud.failed,
      finished: false,
    });
  };

  const handlePlaySong = (song: SongEntry, difficulty: Difficulty) => {
    setMpActive(false);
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

    if (mpActive && mpTrackRef.current) {
      liveSeqRef.current += 1;
      p2pRef.current?.send({
        type: 'live_update',
        matchNonce: mpTrackRef.current.matchNonce,
        seq: liveSeqRef.current,
        score: result.score,
        combo: 0,
        maxCombo: result.maxCombo,
        hp: 100,
        perfect: result.perfect,
        great: result.great,
        ok: result.ok,
        miss: result.miss,
        progress: 1,
        failed: result.failed,
        finished: true,
      });
      setView('mp-results');
      return;
    }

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
      {view === 'menu' && (
        <MainMenuScreen
          songs={songs}
          playerName={playerName}
          onOpenPlay={() => {
            setDownloadProgress(IDLE_PROGRESS);
            setView('library');
          }}
          onOpenMultiplayer={() => setView('multiplayer')}
          onOpenRanking={() => setView('ranking')}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}

      {view === 'multiplayer' && (
        <MultiplayerScreen
          playerName={playerName}
          songs={songs}
          connectionStatus={mpStatus}
          connectionInfo={mpInfo}
          role={mpRole}
          roomCode={mpRoomCode}
          peerName={mpPeerName}
          selectedTrack={mpTrack}
          myReadyStatus={myReadyStatus}
          myReadyPercent={myReadyPct}
          myReadyMessage={myReadyMsg}
          peerReadyStatus={peerReadyStatus}
          peerReadyPercent={peerReadyPct}
          peerReadyMessage={peerReadyMsg}
          countdownSeconds={countdownSeconds}
          onBackToMenu={() => setView('menu')}
          onHostRoom={handleHostRoom}
          onJoinRoom={handleJoinRoom}
          onLeaveRoom={handleLeaveRoom}
          onHostSelectSong={handleHostSelectSong}
          onHostQuickImportUrl={handleHostQuickImport}
          onHostStartMatch={handleHostStartMatch}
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
          multiplayer={
            mpActive
              ? {
                  opponent: opponentLive,
                  onLiveHud: handleMultiplayerLiveHud,
                }
              : undefined
          }
          onOpenSettings={() => setSettingsOpen(true)}
          onFinish={handleFinishPlay}
          onExit={() => {
            if (mpActive) {
              setMpActive(false);
              p2pRef.current?.send({ type: 'return_lobby' });
              setView('multiplayer');
            } else {
              setView('library');
            }
          }}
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

      {view === 'mp-results' && activeSong && lastResult && (
        <VersusResultsScreen
          song={activeSong}
          playerName={playerName}
          myResult={lastResult}
          opponent={opponentLive}
          onReturnToLobby={() => {
            setMpActive(false);
            p2pRef.current?.send({ type: 'return_lobby' });
            setView('multiplayer');
          }}
          onLeaveRoom={() => {
            handleLeaveRoom();
            setView('menu');
          }}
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
