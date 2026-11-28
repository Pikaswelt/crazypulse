import React, { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  DIFFICULTIES,
  Difficulty,
  DownloadProgress,
  LiveHudState,
  PlayResult,
  PlaySettings,
  SavedServerEntry,
  SongEntry,
} from './types/game';
import { analyzeAudioBuffer } from './audio/analyzer';
import { generateAllBeatmaps } from './audio/beatmapGenerator';
import { soundEngine } from './audio/soundEffects';
import {
  deleteLocalSongMedia,
  downloadYouTubeMedia,
  exitAndroidApp,
  extractYouTubeVideoId,
  setGameplayKeepAwake,
  subscribeDownloadProgress,
} from './platform/bridge';
import {
  loadAppState,
  mergeHighScore,
  persistAppState,
} from './storage/libraryStore';
import {
  DailyChallenge,
  FeaturedSong,
  LivePlayerStanding,
  MatchMode,
  MatchResultsPayload,
  OnlinePlayerSummary,
  PeerReadyStatus,
  RecentMatchSummary,
  RoomReactionEvent,
  RoomState,
  RoomSummary,
  SelectedMatchTrack,
  ServerAnnouncement,
  ServerChatMessage,
  ServerInfo,
  ServerPlayerProfile,
  generateClientId,
  isValidYouTubeId,
} from './multiplayer/protocol';
import {
  CrazyPulseServerClient,
  ServerConnectionStatus,
} from './multiplayer/serverClient';
import { MainMenuScreen } from './components/MainMenuScreen';
import { RankingScreen } from './components/RankingScreen';
import { LibraryScreen } from './components/LibraryScreen';
import { AddSongScreen } from './components/AddSongScreen';
import { MultiplayerScreen } from './components/MultiplayerScreen';
import { GameplayScreen } from './components/GameplayScreen';
import { ResultsScreen } from './components/ResultsScreen';
import { VersusResultsScreen } from './components/VersusResultsScreen';
import { SettingsModal } from './components/SettingsModal';
import {
  CountdownOverlayData,
  CountdownTransitionScreen,
} from './components/CountdownTransitionScreen';
import {
  DEFAULT_PALETTE,
  SongColorPalette,
  extractSongColorPalette,
} from './utils/colorPalette';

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

  // Authoritative Dedicated Server State (Zero P2P)
  const serverClientRef = useRef<CrazyPulseServerClient | null>(null);
  const songsRef = useRef<SongEntry[]>(songs);
  songsRef.current = songs;

  const [mpActive, setMpActive] = useState(false);
  const [mpMode, setMpMode] = useState<MatchMode>('classic');
  const [serverStatus, setServerStatus] = useState<ServerConnectionStatus>('disconnected');
  const [serverStatusInfo, setServerStatusInfo] = useState('');
  const [serverPingMs, setServerPingMs] = useState<number | null>(null);
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);
  const [myPlayerId, setMyPlayerId] = useState('');
  const myPlayerIdRef = useRef('');
  myPlayerIdRef.current = myPlayerId;

  const [myServerProfile, setMyServerProfile] = useState<ServerPlayerProfile | null>(null);
  const [serverRooms, setServerRooms] = useState<RoomSummary[]>([]);
  const [onlinePlayers, setOnlinePlayers] = useState<OnlinePlayerSummary[]>([]);
  const [featuredSongs, setFeaturedSongs] = useState<FeaturedSong[]>([]);
  const [dailyChallenge, setDailyChallenge] = useState<DailyChallenge | null>(null);
  const [serverLeaderboard, setServerLeaderboard] = useState<ServerPlayerProfile[]>([]);
  const [recentMatches, setRecentMatches] = useState<RecentMatchSummary[]>([]);
  const [lobbyChat, setLobbyChat] = useState<ServerChatMessage[]>([]);
  const [activeRoom, setActiveRoom] = useState<RoomState | null>(null);
  const activeRoomRef = useRef<RoomState | null>(null);
  activeRoomRef.current = activeRoom;

  const [roomReactions, setRoomReactions] = useState<RoomReactionEvent[]>([]);
  const [announcement, setAnnouncement] = useState<ServerAnnouncement | null>(null);

  const [mpTrack, setMpTrack] = useState<SelectedMatchTrack | null>(null);
  const mpTrackRef = useRef<SelectedMatchTrack | null>(null);
  mpTrackRef.current = mpTrack;

  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);
  const [countdownOverlay, setCountdownOverlay] = useState<CountdownOverlayData | null>(null);
  const [countdownPalette, setCountdownPalette] = useState<SongColorPalette>(DEFAULT_PALETTE);
  const countdownTimerRef = useRef<number | null>(null);
  const countdownWipeTimerRef = useRef<number | null>(null);

  const [liveStandings, setLiveStandings] = useState<LivePlayerStanding[]>([]);
  const [officialResults, setOfficialResults] = useState<MatchResultsPayload | null>(null);
  const liveSeqRef = useRef(0);
  const lastLiveSendMsRef = useRef(0);

  // Route download progress events to either AddSongScreen or Server Room Auto-Download
  const mpDownloadSinkRef = useRef<((p: DownloadProgress) => void) | null>(null);

  useEffect(() => {
    loadAppState().then((state) => {
      const ensuredSettings: PlaySettings = {
        ...state.settings,
        clientId: state.settings.clientId || generateClientId(),
        savedServers: Array.isArray(state.settings.savedServers)
          ? state.settings.savedServers
          : [],
      };
      setSongs(upgradeLegacySongs(state.songs));
      setSettings(ensuredSettings);
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    soundEngine.configure(settings.sfxVolume ?? 0.65, settings.hitSounds ?? true);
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

  useEffect(() => {
    return () => {
      serverClientRef.current?.disconnect();
      if (countdownTimerRef.current) window.clearInterval(countdownTimerRef.current);
      if (countdownWipeTimerRef.current) window.clearTimeout(countdownWipeTimerRef.current);
      setGameplayKeepAwake(false);
    };
  }, []);

  useEffect(() => {
    setGameplayKeepAwake(view === 'play');
  }, [view]);

  useEffect(() => {
    const onAndroidBack = () => {
      if (settingsOpen) {
        setSettingsOpen(false);
        return;
      }
      if (view === 'play') {
        // GameplayScreen handles crazypulse:android-back to pause/resume/exit
        return;
      }
      if (view === 'add') {
        const busy =
          downloadProgress.stage === 'fetching' ||
          downloadProgress.stage === 'downloading' ||
          downloadProgress.stage === 'analyzing';
        if (!busy) {
          setDownloadProgress(IDLE_PROGRESS);
          setNewlyImportedSong(null);
          setView('library');
        }
        return;
      }
      if (view === 'results') {
        setView('library');
        return;
      }
      if (view === 'mp-results') {
        setMpActive(false);
        serverClientRef.current?.returnToLobby();
        setView('multiplayer');
        return;
      }
      if (view === 'library' || view === 'multiplayer' || view === 'ranking') {
        setView('menu');
        return;
      }
      if (view === 'menu') {
        exitAndroidApp();
      }
    };
    window.addEventListener('crazypulse:android-back', onAndroidBack);
    return () => window.removeEventListener('crazypulse:android-back', onAndroidBack);
  }, [view, settingsOpen, downloadProgress.stage]);

  const playerName = settings.playerName || 'PulsePlayer';
  const clientId = settings.clientId || 'cp-guest';

  /**
   * Core YouTube download + audio beat analysis helper shared by Solo Add Song,
   * Featured Server Tracks, and Server Room Auto-Download Sync.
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

  // --- Dedicated Server Multiplayer Handlers ---
  const sendMyDownloadStatus = (
    status: PeerReadyStatus,
    percent: number,
    message: string
  ) => {
    serverClientRef.current?.sendDownloadStatus(status, percent, message);
  };

  const syncTrackLocallyForRoom = async (track: SelectedMatchTrack) => {
    if (!isValidYouTubeId(track.youtubeId)) return;
    setMpTrack(track);

    const me = activeRoomRef.current?.members.find(
      (m) => m.playerId === myPlayerIdRef.current
    );
    if (me?.spectator) return;

    const existing = songsRef.current.find((s) => s.youtubeId === track.youtubeId);
    if (existing) {
      sendMyDownloadStatus('ready', 100, 'Cached & Ready');
      return;
    }

    const safeUrl = `https://www.youtube.com/watch?v=${track.youtubeId}`;
    sendMyDownloadStatus('fetching', 5, 'Downloading track...');
    mpDownloadSinkRef.current = (p) => {
      const mapped: PeerReadyStatus =
        p.stage === 'fetching' ||
        p.stage === 'downloading' ||
        p.stage === 'analyzing' ||
        p.stage === 'ready' ||
        p.stage === 'error'
          ? p.stage
          : 'downloading';
      sendMyDownloadStatus(mapped, p.percent, p.message);
    };

    try {
      await downloadAndAnalyzeYouTube(safeUrl, (p) => {
        mpDownloadSinkRef.current?.(p);
      });
      sendMyDownloadStatus('ready', 100, 'Ready');
    } catch (err) {
      sendMyDownloadStatus(
        'error',
        0,
        err instanceof Error ? err.message : 'Download failed'
      );
    } finally {
      mpDownloadSinkRef.current = null;
    }
  };

  const clearCountdownTimers = () => {
    if (countdownTimerRef.current) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    if (countdownWipeTimerRef.current) {
      window.clearTimeout(countdownWipeTimerRef.current);
      countdownWipeTimerRef.current = null;
    }
  };

  const triggerWipeReveal = () => {
    setCountdownSeconds(null);
    setCountdownOverlay((prev) => (prev ? { ...prev, seconds: 0, wipingOut: true } : null));
    if (countdownWipeTimerRef.current) window.clearTimeout(countdownWipeTimerRef.current);
    countdownWipeTimerRef.current = window.setTimeout(() => {
      setCountdownOverlay(null);
      countdownWipeTimerRef.current = null;
    }, 620);
  };

  const beginServerSynchronizedCountdown = (
    startAtUtcMs: number,
    track: SelectedMatchTrack,
    mode: MatchMode
  ) => {
    clearCountdownTimers();

    setMpTrack(track);
    setMpMode(mode);
    setOfficialResults(null);
    setLiveStandings([]);
    setRoomReactions([]);

    const me = activeRoomRef.current?.members.find(
      (m) => m.playerId === myPlayerIdRef.current
    );
    const isSpectator = Boolean(me?.spectator);
    const localSong = songsRef.current.find((s) => s.youtubeId === track.youtubeId);
    const playerCount = activeRoomRef.current?.members.filter((m) => !m.spectator).length || 2;

    extractSongColorPalette({
      id: localSong?.id || track.youtubeId,
      title: track.title,
      thumbnailUrl: localSong?.thumbnailUrl,
      videoUrl: localSong?.videoUrl,
    }).then((pal) => setCountdownPalette(pal));

    const baseOverlay: Omit<CountdownOverlayData, 'seconds' | 'wipingOut'> = {
      title: track.title,
      artist: track.artist,
      difficulty: track.difficulty,
      bpm: localSong?.bpm,
      thumbnailUrl: localSong?.thumbnailUrl,
      isMultiplayer: true,
      mode,
      playerCount,
      totalSeconds: 3,
    };

    let launched = false;
    const launchNow = () => {
      if (launched) return;
      launched = true;
      if (countdownTimerRef.current) {
        window.clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }

      if (isSpectator) {
        triggerWipeReveal();
        return;
      }

      const songNow = songsRef.current.find((s) => s.youtubeId === track.youtubeId);
      if (!songNow) {
        setCountdownOverlay(null);
        setCountdownSeconds(null);
        return;
      }

      liveSeqRef.current = 0;
      lastLiveSendMsRef.current = 0;
      setMpActive(true);
      setActiveSongId(songNow.id);
      setActiveDifficulty(track.difficulty);
      setLastResult(null);
      setView('play');
      triggerWipeReveal();
    };

    let lastSpokenSec = -1;
    const tick = () => {
      const serverNow = serverClientRef.current?.getServerNowMs() ?? Date.now();
      const remMs = startAtUtcMs - serverNow;
      if (remMs <= 0) {
        if (lastSpokenSec !== 0) {
          lastSpokenSec = 0;
          soundEngine.playCountdownGo();
          setCountdownSeconds(0);
          setCountdownOverlay({ ...baseOverlay, seconds: 0, wipingOut: false });
          window.setTimeout(launchNow, 260);
        }
      } else {
        const sec = Math.min(3, Math.ceil(remMs / 1000));
        if (sec !== lastSpokenSec) {
          lastSpokenSec = sec;
          soundEngine.playCountdownTick();
          setCountdownSeconds(sec);
          setCountdownOverlay({ ...baseOverlay, seconds: sec, wipingOut: false });
        }
      }
    };

    tick();
    countdownTimerRef.current = window.setInterval(tick, 90);
  };

  const ensureServerClient = () => {
    if (serverClientRef.current) return serverClientRef.current;

    const client = new CrazyPulseServerClient({
      onStatusChange: (status, info) => {
        setServerStatus(status);
        setServerStatusInfo(info || '');
      },
      onWelcome: (payload) => {
        soundEngine.playServerConnect();
        setMyPlayerId(payload.playerId);
        setMyServerProfile(payload.profile);
        setServerInfo(payload.serverInfo);
        setServerRooms(payload.rooms);
        setFeaturedSongs(payload.featuredSongs);
        setDailyChallenge(payload.dailyChallenge);
        setServerLeaderboard(payload.leaderboard);
        setRecentMatches(payload.recentMatches);
        setLobbyChat(payload.chatHistory);
        if (payload.serverInfo.announcement) {
          setAnnouncement(payload.serverInfo.announcement);
        }
      },
      onServerInfoUpdate: (payload) => {
        setServerInfo(payload.serverInfo);
        setFeaturedSongs(payload.featuredSongs);
        setDailyChallenge(payload.dailyChallenge);
      },
      onLobbyUpdate: (payload) => {
        setServerRooms(payload.rooms);
        setOnlinePlayers(payload.onlinePlayers);
        setServerInfo((prev) =>
          prev ? { ...prev, playersOnline: payload.playersOnline } : prev
        );
      },
      onRoomJoined: (room) => {
        setActiveRoom(room);
        setMpMode(room.mode);
        setRoomReactions([]);
        setOfficialResults(null);
        if (room.selectedTrack) {
          syncTrackLocallyForRoom(room.selectedTrack);
        } else {
          setMpTrack(null);
        }
      },
      onRoomState: (room) => {
        setActiveRoom(room);
        setMpMode(room.mode);
      },
      onRoomLeft: () => {
        clearCountdownTimers();
        setCountdownOverlay(null);
        setCountdownSeconds(null);
        setActiveRoom(null);
        setMpTrack(null);
        setMpActive(false);
        setLiveStandings([]);
        setOfficialResults(null);
      },
      onTrackSelected: (track, room) => {
        setActiveRoom(room);
        syncTrackLocallyForRoom(track);
      },
      onMatchCountdown: ({ startAtUtcMs, mode, track }) => {
        beginServerSynchronizedCountdown(startAtUtcMs, track, mode);
      },
      onLiveScoreboard: ({ standings }) => {
        setLiveStandings(standings);
      },
      onMatchResults: (resultsPayload, updatedLeaderboard) => {
        const myEntry = resultsPayload.results.find((r) => r.playerId === myPlayerIdRef.current);
        soundEngine.playMatchFinish(Boolean(myEntry && myEntry.placement === 1 && !myEntry.tampered));
        setOfficialResults(resultsPayload);
        if (updatedLeaderboard.length > 0) {
          setServerLeaderboard(updatedLeaderboard);
          const mine = updatedLeaderboard.find((p) => p.id === myPlayerIdRef.current);
          if (mine) setMyServerProfile(mine);
        }
      },
      onChatMessage: (message) => {
        if (message.playerId !== myPlayerIdRef.current) {
          soundEngine.playChatPing();
        }
        if (message.scope === 'room') {
          setActiveRoom((prev) =>
            prev ? { ...prev, chat: [...prev.chat.slice(-49), message] } : prev
          );
        } else {
          setLobbyChat((prev) => [...prev.slice(-49), message]);
        }
      },
      onRoomReaction: (reaction) => {
        setRoomReactions((prev) => [...prev.slice(-9), reaction]);
      },
      onAnnouncement: (ann) => {
        setAnnouncement(ann);
      },
      onLeaderboardUpdate: ({ players, recentMatches: matches }) => {
        if (players.length > 0) setServerLeaderboard(players);
        if (matches.length > 0) setRecentMatches(matches);
      },
      onProfileUpdate: (profile) => {
        setMyServerProfile(profile);
      },
      onPingMs: (ms) => {
        setServerPingMs(ms);
      },
      onError: (msg) => {
        soundEngine.playError();
        setServerStatusInfo(msg);
      },
      onDisconnected: () => {
        if (countdownTimerRef.current) {
          window.clearInterval(countdownTimerRef.current);
          countdownTimerRef.current = null;
        }
        setCountdownSeconds(null);
        setActiveRoom(null);
        setServerInfo(null);
        setMpActive(false);
        setServerPingMs(null);
        setView((prev) => (prev === 'play' || prev === 'mp-results' ? 'multiplayer' : prev));
      },
    });

    serverClientRef.current = client;
    return client;
  };

  const handleAddSavedServer = (address: string, label?: string, password?: string) => {
    const clean = address.trim();
    if (!clean) return;
    const entry: SavedServerEntry = {
      id: `srv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      address: clean,
      label,
      password,
      addedAt: Date.now(),
    };
    setSettings((prev) => ({
      ...prev,
      savedServers: [
        entry,
        ...(prev.savedServers || []).filter(
          (s) => s.address.toLowerCase() !== clean.toLowerCase()
        ),
      ],
    }));
  };

  const handleRemoveSavedServer = (id: string) => {
    setSettings((prev) => ({
      ...prev,
      savedServers: (prev.savedServers || []).filter((s) => s.id !== id),
    }));
  };

  const handleConnectServer = (address: string, password = '') => {
    const client = ensureServerClient();
    client.connect(address, playerName, clientId, password);
  };

  const handleDisconnectServer = () => {
    if (countdownTimerRef.current) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setCountdownSeconds(null);
    serverClientRef.current?.disconnect();
    setServerInfo(null);
    setActiveRoom(null);
    setMpTrack(null);
    setMpActive(false);
    setServerPingMs(null);
  };

  const handleHostSelectSong = (song: SongEntry, difficulty: Difficulty) => {
    if (!isValidYouTubeId(song.youtubeId)) return;
    serverClientRef.current?.selectTrack({
      youtubeId: song.youtubeId,
      title: song.title,
      artist: song.artist,
      durationSec: song.durationSec,
      difficulty,
      expectedNoteCount: song.beatmaps[difficulty]?.objects.length || 1,
      hostAlreadyCached: true,
    });
  };

  const handleHostQuickImport = async (url: string, difficulty: Difficulty) => {
    sendMyDownloadStatus('fetching', 5, 'Downloading track...');
    mpDownloadSinkRef.current = (p) => {
      const mapped: PeerReadyStatus =
        p.stage === 'fetching' ||
        p.stage === 'downloading' ||
        p.stage === 'analyzing' ||
        p.stage === 'ready' ||
        p.stage === 'error'
          ? p.stage
          : 'downloading';
      sendMyDownloadStatus(mapped, p.percent, p.message);
    };
    try {
      const song = await downloadAndAnalyzeYouTube(url, (p) => {
        mpDownloadSinkRef.current?.(p);
      });
      handleHostSelectSong(song, difficulty);
    } catch (err) {
      sendMyDownloadStatus(
        'error',
        0,
        err instanceof Error ? err.message : 'Download failed'
      );
    } finally {
      mpDownloadSinkRef.current = null;
    }
  };

  const handlePlayFeaturedSolo = async (featured: FeaturedSong) => {
    const existing = songsRef.current.find((s) => s.youtubeId === featured.youtubeId);
    if (existing) {
      handlePlaySong(existing, featured.difficulty);
      return;
    }
    setView('add');
    setNewlyImportedSong(null);
    await handleImportYouTube(`https://www.youtube.com/watch?v=${featured.youtubeId}`);
  };

  const handleMultiplayerLiveHud = (hud: LiveHudState) => {
    if (!mpActive || !mpTrackRef.current) return;
    const now = performance.now();
    if (now - lastLiveSendMsRef.current < 160) return;
    lastLiveSendMsRef.current = now;
    liveSeqRef.current += 1;
    serverClientRef.current?.sendLiveUpdate({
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

  const handleMultiplayerLocalFail = (hud: LiveHudState) => {
    if (!mpActive || !mpTrackRef.current) return;
    liveSeqRef.current += 1;
    serverClientRef.current?.sendLiveUpdate({
      matchNonce: mpTrackRef.current.matchNonce,
      seq: liveSeqRef.current,
      score: hud.score,
      combo: 0,
      maxCombo: hud.maxCombo,
      hp: 0,
      perfect: hud.perfect,
      great: hud.great,
      ok: hud.ok,
      miss: hud.miss,
      progress: hud.progress,
      failed: true,
      finished: true,
    });
  };

  const handlePlaySong = (song: SongEntry, difficulty: Difficulty) => {
    clearCountdownTimers();
    setMpActive(false);
    setDownloadProgress(IDLE_PROGRESS);
    setNewlyImportedSong(null);
    setActiveSongId(song.id);
    setActiveDifficulty(difficulty);
    setLastResult(null);

    extractSongColorPalette({
      id: song.id,
      title: song.title,
      thumbnailUrl: song.thumbnailUrl,
      videoUrl: song.videoUrl,
    }).then((pal) => setCountdownPalette(pal));

    const baseOverlay: Omit<CountdownOverlayData, 'seconds' | 'wipingOut'> = {
      title: song.title,
      artist: song.artist,
      difficulty,
      bpm: song.bpm,
      thumbnailUrl: song.thumbnailUrl,
      isMultiplayer: false,
      totalSeconds: 3,
    };

    const stepMs = 680;
    const startAt = Date.now() + stepMs * 3;
    let lastSec = -1;
    let launched = false;

    const launchSolo = () => {
      if (launched) return;
      launched = true;
      if (countdownTimerRef.current) {
        window.clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }
      setView('play');
      triggerWipeReveal();
    };

    const tick = () => {
      const rem = startAt - Date.now();
      if (rem <= 0) {
        if (lastSec !== 0) {
          lastSec = 0;
          soundEngine.playCountdownGo();
          setCountdownOverlay({ ...baseOverlay, seconds: 0, wipingOut: false });
          window.setTimeout(launchSolo, 240);
        }
      } else {
        const sec = Math.min(3, Math.ceil(rem / stepMs));
        if (sec !== lastSec) {
          lastSec = sec;
          soundEngine.playCountdownTick();
          setCountdownOverlay({ ...baseOverlay, seconds: sec, wipingOut: false });
        }
      }
    };

    tick();
    countdownTimerRef.current = window.setInterval(tick, 75);
  };

  const handleFinishPlay = (result: PlayResult) => {
    const merged = mergeHighScore(songs, result);
    setSongs(merged.songs);
    setLastResult({ ...result, isNewBest: merged.isNewBest });

    const playedSong = songsRef.current.find((s) => s.id === result.songId);

    if (mpActive && mpTrackRef.current) {
      liveSeqRef.current += 1;
      serverClientRef.current?.sendLiveUpdate({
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

    // If connected to a CrazyPulse Server, sync verified solo clears to server leaderboard!
    if (
      serverClientRef.current?.isConnected() &&
      playedSong &&
      isValidYouTubeId(playedSong.youtubeId) &&
      !result.failed
    ) {
      serverClientRef.current.submitSoloScore({
        youtubeId: playedSong.youtubeId,
        title: playedSong.title,
        difficulty: result.difficulty,
        score: result.score,
        maxCombo: result.maxCombo,
        perfect: result.perfect,
        great: result.great,
        ok: result.ok,
        miss: result.miss,
        expectedNoteCount: playedSong.beatmaps[result.difficulty]?.objects.length || 1,
      });
    }

    soundEngine.playMatchFinish(!result.failed && merged.isNewBest);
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
      {/* Live Server Announcement Toast */}
      {announcement && view !== 'play' && (
        <div className="srv-announcement-toast">
          <span>
            <strong>Server Notice:</strong> {announcement.message}
          </span>
          <button onClick={() => setAnnouncement(null)} aria-label="Dismiss notice">
            ×
          </button>
        </div>
      )}

      {view === 'menu' && (
        <MainMenuScreen
          songs={songs}
          playerName={playerName}
          connectedServer={serverInfo}
          onOpenPlay={() => {
            setDownloadProgress(IDLE_PROGRESS);
            setView('library');
          }}
          onOpenMultiplayer={() => setView('multiplayer')}
          onOpenRanking={() => {
            if (serverClientRef.current?.isConnected()) {
              serverClientRef.current.requestLeaderboard();
            }
            setView('ranking');
          }}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}

      {view === 'multiplayer' && (
        <MultiplayerScreen
          playerName={playerName}
          myPlayerId={myPlayerId}
          songs={songs}
          savedServers={settings.savedServers || []}
          connectionStatus={serverStatus}
          connectionInfo={serverStatusInfo}
          pingMs={serverPingMs}
          serverInfo={serverInfo}
          myProfile={myServerProfile}
          rooms={serverRooms}
          onlinePlayers={onlinePlayers}
          featuredSongs={featuredSongs}
          dailyChallenge={dailyChallenge}
          leaderboard={serverLeaderboard}
          recentMatches={recentMatches}
          lobbyChat={lobbyChat}
          activeRoom={activeRoom}
          roomReactions={roomReactions}
          countdownSeconds={countdownSeconds}
          onBackToMenu={() => setView('menu')}
          onAddSavedServer={handleAddSavedServer}
          onRemoveSavedServer={handleRemoveSavedServer}
          onConnectServer={handleConnectServer}
          onDisconnectServer={handleDisconnectServer}
          onCreateRoom={(opts) => serverClientRef.current?.createRoom(opts)}
          onJoinRoom={(code, pass) => serverClientRef.current?.joinRoom(code, pass)}
          onLeaveRoom={() => serverClientRef.current?.leaveRoom()}
          onSetRoomMode={(mode) => serverClientRef.current?.setRoomMode(mode)}
          onToggleSpectator={() => serverClientRef.current?.toggleSpectator()}
          onHostSelectSong={handleHostSelectSong}
          onHostQuickImportUrl={handleHostQuickImport}
          onHostStartMatch={() => serverClientRef.current?.startMatch()}
          onSendChat={(scope, text) => serverClientRef.current?.sendChat(scope, text)}
          onSendReaction={(emote) => serverClientRef.current?.sendReaction(emote)}
          onPlayFeaturedSolo={handlePlayFeaturedSolo}
        />
      )}

      {view === 'ranking' && (
        <RankingScreen
          songs={songs}
          playerName={playerName}
          connectedServer={serverInfo}
          myServerProfile={myServerProfile}
          serverLeaderboard={serverLeaderboard}
          recentMatches={recentMatches}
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
                  myPlayerId,
                  mode: mpMode,
                  serverName: serverInfo?.name,
                  standings: liveStandings,
                  onLiveHud: handleMultiplayerLiveHud,
                  onLocalFail: handleMultiplayerLocalFail,
                }
              : undefined
          }
          onOpenSettings={() => setSettingsOpen(true)}
          onFinish={handleFinishPlay}
          onExit={() => {
            if (mpActive) {
              setMpActive(false);
              serverClientRef.current?.returnToLobby();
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
          onRetry={() => handlePlaySong(activeSong, activeDifficulty)}
          onBack={() => setView('library')}
        />
      )}

      {view === 'mp-results' && activeSong && lastResult && (
        <VersusResultsScreen
          song={activeSong}
          myPlayerId={myPlayerId}
          playerName={playerName}
          mode={mpMode}
          myResult={lastResult}
          liveStandings={liveStandings}
          officialResults={officialResults}
          reactions={roomReactions}
          onSendReaction={(emote) => serverClientRef.current?.sendReaction(emote)}
          onReturnToLobby={() => {
            setMpActive(false);
            serverClientRef.current?.returnToLobby();
            setView('multiplayer');
          }}
          onLeaveRoom={() => {
            setMpActive(false);
            serverClientRef.current?.leaveRoom();
            setView('multiplayer');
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

      {countdownOverlay && (
        <CountdownTransitionScreen
          data={countdownOverlay}
          palette={countdownPalette}
        />
      )}
    </div>
  );
};

export default App;
