import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Users } from 'lucide-react';
import {
  AppUpdateInfo,
  AppUpdateProgress,
  BEATMAP_VERSION,
  DEFAULT_OFFICIAL_SERVER,
  DEFAULT_OFFICIAL_SERVER_ADDRESS,
  DEFAULT_OFFICIAL_SERVER_ID,
  DEFAULT_SETTINGS,
  DIFFICULTIES,
  Difficulty,
  DownloadProgress,
  FriendEntry,
  FriendLiveState,
  FriendStatus,
  GameMode,
  IncomingFriendRequest,
  IncomingLobbyInvite,
  LiveHudState,
  PlayResult,
  PlaySettings,
  SavedServerEntry,
  SongEntry,
  normalizeGameMode,
} from './types/game';
import { analyzeAudioBuffer } from './audio/analyzer';
import { generateAllBeatmaps } from './audio/beatmapGenerator';
import { soundEngine } from './audio/soundEffects';
import { computeLocalRank, toFriendRankInfo } from './engine/localRank';
import {
  deferAppUpdateNextStart,
  deleteLocalSongMedia,
  downloadYouTubeMedia,
  exitAndroidApp,
  extractYouTubeVideoId,
  fetchServerTvSongs,
  getPlatform,
  importYouTubeViaServer,
  installAppUpdateNow,
  setGameplayKeepAwake,
  subscribeAppUpdateAvailable,
  subscribeAppUpdateProgress,
  subscribeDownloadProgress,
} from './platform/bridge';
import { isTvMode } from './platform/tvMode';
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
  generatePlayerSecret,
  isValidYouTubeId,
} from './multiplayer/protocol';
import {
  FriendsPresenceManager,
  generateFriendCode,
  normalizeFriendCode,
} from './multiplayer/friendsSession';
import {
  CrazyPulseServerClient,
  ServerConnectionStatus,
} from './multiplayer/serverClient';
import {
  MIN_CLOUD_PROGRESS,
  isCustomLeaderboardVideoId,
  requestCloudRunToken,
  resolveCloudVideoId,
  submitCloudPlay,
  syncExistingPlaysToCloud,
} from './multiplayer/cloudLeaderboard';
import { DevScreenTarget, MainMenuScreen } from './components/MainMenuScreen';
import { OpeningIntro } from './components/OpeningIntro';
import { LoginScreen } from './components/LoginScreen';
import { MaintenanceScreen } from './components/MaintenanceScreen';
import { RankingScreen } from './components/RankingScreen';
import { LibraryScreen } from './components/LibraryScreen';
import { AddSongScreen } from './components/AddSongScreen';
import { MultiplayerScreen } from './components/MultiplayerScreen';
import { GameplayScreen } from './components/GameplayScreen';
import { ResultsScreen } from './components/ResultsScreen';
import { VersusResultsScreen } from './components/VersusResultsScreen';
import { SettingsModal } from './components/SettingsModal';
import { UpdateModal } from './components/UpdateModal';
import { FriendsModal } from './components/FriendsModal';
import { ControllerNavHints } from './components/ControllerIcon';
import { useGamepadStatus } from './input/gamepad';
import { useGamepadNavigation } from './input/useGamepadNavigation';
import { useTouchHover } from './input/useTouchHover';
import {
  CountdownOverlayData,
  CountdownTransitionScreen,
} from './components/CountdownTransitionScreen';
import {
  DEFAULT_PALETTE,
  SongColorPalette,
  extractSongColorPalette,
  getInitialSongPalette,
} from './utils/colorPalette';

type ViewMode =
  | 'menu'
  | 'library'
  | 'add'
  | 'multiplayer'
  | 'ranking'
  | 'play'
  | 'results'
  | 'mp-results'
  | 'login'
  | 'login-loading'
  | 'maintenance';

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

const IDLE_UPDATE_PROGRESS: AppUpdateProgress = {
  status: 'idle',
  percent: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  message: '',
};

export const App: React.FC = () => {
  const [songs, setSongs] = useState<SongEntry[]>([]);
  const [settings, setSettings] = useState<PlaySettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [showIntro, setShowIntro] = useState(() => !isTvMode());
  const [isLoggedIn, setIsLoggedIn] = useState(false);

  const [view, setView] = useState<ViewMode>('menu');
  const [activeSongId, setActiveSongId] = useState<string | null>(null);
  const [activeDifficulty, setActiveDifficulty] = useState<Difficulty>('easy');
  const [activeGameMode, setActiveGameMode] = useState<GameMode>('normal');
  const [lastResult, setLastResult] = useState<PlayResult | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [downloadProgress, setDownloadProgress] =
    useState<DownloadProgress>(IDLE_PROGRESS);
  const [newlyImportedSong, setNewlyImportedSong] = useState<SongEntry | null>(null);

  // GitHub Auto-Updater state (defers popup if currently in a round)
  const [availableUpdate, setAvailableUpdate] = useState<AppUpdateInfo | null>(null);
  const [queuedUpdate, setQueuedUpdate] = useState<AppUpdateInfo | null>(null);
  const [updateProgress, setUpdateProgress] =
    useState<AppUpdateProgress>(IDLE_UPDATE_PROGRESS);
  const handledUpdateVersionRef = useRef<string>('');
  const inRoundRef = useRef(false);

  // Authoritative Dedicated Server State (Zero P2P)
  const serverClientRef = useRef<CrazyPulseServerClient | null>(null);
  const connectedServerAddressRef = useRef('');
  const pendingInviteJoinRef = useRef<IncomingLobbyInvite | null>(null);
  const pendingAutoInviteFriendRef = useRef<string | null>(null);
  const pendingQuickRoomRef = useRef<boolean>(false);
  const backfillInFlightRef = useRef<boolean>(false);
  const activeRunTokenRef = useRef<{
    songId: string;
    difficulty: Difficulty;
    token: string;
  } | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const songsRef = useRef<SongEntry[]>(songs);
  songsRef.current = songs;

  const [mpActive, setMpActive] = useState(false);
  const [mpMode, setMpMode] = useState<MatchMode>('classic');
  const mpModeRef = useRef<MatchMode>(mpMode);
  mpModeRef.current = mpMode;
  const [serverStatus, setServerStatus] = useState<ServerConnectionStatus>('disconnected');
  const [serverStatusInfo, setServerStatusInfo] = useState('');
  const [serverPingMs, setServerPingMs] = useState<number | null>(null);
  const [connectedServerAddress, setConnectedServerAddress] = useState<string>('');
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
  const lastHandledTrackNonceRef = useRef<string>('');

  // Friends Presence, Requests & Lobby Invites
  const friendsMgrRef = useRef<FriendsPresenceManager | null>(null);
  const [friendsOpen, setFriendsOpen] = useState(false);
  const [friendStatusMap, setFriendStatusMap] = useState<Record<string, FriendStatus>>({});
  const [incomingRequests, setIncomingRequests] = useState<IncomingFriendRequest[]>([]);
  const [activeInvite, setActiveInvite] = useState<IncomingLobbyInvite | null>(null);
  const [queuedInvite, setQueuedInvite] = useState<IncomingLobbyInvite | null>(null);

  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);
  const [countdownOverlay, setCountdownOverlay] = useState<CountdownOverlayData | null>(null);
  const [countdownPalette, setCountdownPalette] = useState<SongColorPalette>(DEFAULT_PALETTE);
  const [playHoldStart, setPlayHoldStart] = useState(false);
  const countdownTimerRef = useRef<number | null>(null);
  const countdownWipeTimerRef = useRef<number | null>(null);
  const soloTransitionTimerRef = useRef<number | null>(null);

  const [liveStandings, setLiveStandings] = useState<LivePlayerStanding[]>([]);
  const [officialResults, setOfficialResults] = useState<MatchResultsPayload | null>(null);
  const liveSeqRef = useRef(0);
  const lastLiveSendMsRef = useRef(0);

  // Route download progress events to either AddSongScreen or Server Room Auto-Download
  const mpDownloadSinkRef = useRef<((p: DownloadProgress) => void) | null>(null);

  useEffect(() => {
    loadAppState().then(async (state) => {
      const tvMode = isTvMode();
      const rawSavedServers = Array.isArray(state.settings.savedServers)
        ? state.settings.savedServers
        : [];
      const hasOfficialServer = rawSavedServers.some(
        (s) =>
          s.id === DEFAULT_OFFICIAL_SERVER_ID ||
          s.address.toLowerCase() === DEFAULT_OFFICIAL_SERVER_ADDRESS.toLowerCase()
      );
      const ensuredSavedServers =
        !state.settings.officialServerHidden && !hasOfficialServer
          ? [DEFAULT_OFFICIAL_SERVER, ...rawSavedServers]
          : rawSavedServers;

      const ensuredSettings: PlaySettings = {
        ...state.settings,
        gameMode:
          tvMode && state.songs.length === 0 && !state.settings.gameMode
            ? 'piano'
            : tvMode && state.songs.length === 0 && state.settings.gameMode === 'normal'
            ? 'piano'
            : state.settings.gameMode,
        clientId: state.settings.clientId || generateClientId(),
        playerSecret: state.settings.playerSecret || generatePlayerSecret(),
        savedServers: ensuredSavedServers,
        friendCode: state.settings.friendCode || generateFriendCode(),
        friends: Array.isArray(state.settings.friends) ? state.settings.friends : [],
      };
      let initialSongs = upgradeLegacySongs(state.songs);

      if (getPlatform() === 'web') {
        const serverSongs = await fetchServerTvSongs();
        if (serverSongs && serverSongs.length > 0) {
          const byYt = new Map(initialSongs.map((s) => [s.youtubeId, s]));
          const merged = serverSongs.map((srvSong) => {
            const local = byYt.get(srvSong.youtubeId);
            return local
              ? {
                  ...srvSong,
                  favorite: local.favorite,
                  highScores: local.highScores,
                }
              : srvSong;
          });
          const serverIds = new Set(serverSongs.map((s) => s.youtubeId));
          const remainingLocal = initialSongs.filter((s) => !serverIds.has(s.youtubeId));
          initialSongs = [...merged, ...remainingLocal];
        }
      }

      setSongs(initialSongs);
      setSettings(ensuredSettings);
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (!loaded || !isLoggedIn || !settings.clientId) return;
    if ((settings.cloudBackfillVersion ?? 0) >= 1) return;
    if (backfillInFlightRef.current) return;

    backfillInFlightRef.current = true;
    setCloudSyncing(true);
    syncExistingPlaysToCloud({
      playerId: settings.clientId,
      playerName: settings.playerName || 'PulsePlayer',
      playerSecret: settings.playerSecret,
      avatarId: settings.avatarId || 'heroine',
      songs,
      defaultGameMode: normalizeGameMode(settings.gameMode),
    })
      .then((res) => {
        if (res.ok) {
          setSettings((prev) => ({
            ...prev,
            cloudBackfillVersion: 1,
            cloudBackfillAt: Date.now(),
          }));
          if (res.profile && !myServerProfile) {
            setMyServerProfile(res.profile);
          }
        }
      })
      .catch(() => {
        // Retry automatically on next app start or manual sync when online
      })
      .finally(() => {
        backfillInFlightRef.current = false;
        setCloudSyncing(false);
      });
  }, [
    loaded,
    isLoggedIn,
    settings.clientId,
    settings.cloudBackfillVersion,
    settings.playerName,
    settings.avatarId,
    settings.gameMode,
    songs,
    myServerProfile,
  ]);

  const handleManualCloudSync = async (): Promise<{
    ok: boolean;
    insertedCount: number;
    skippedCount: number;
  }> => {
    if (backfillInFlightRef.current || !settings.clientId) {
      return { ok: false, insertedCount: 0, skippedCount: 0 };
    }
    backfillInFlightRef.current = true;
    setCloudSyncing(true);
    try {
      const res = await syncExistingPlaysToCloud({
        playerId: settings.clientId,
        playerName: playerNameRef.current,
        playerSecret: settings.playerSecret,
        avatarId: settings.avatarId || 'heroine',
        songs: songsRef.current,
        defaultGameMode: normalizeGameMode(settings.gameMode),
      });
      if (res.ok) {
        setSettings((prev) => ({
          ...prev,
          cloudBackfillVersion: 1,
          cloudBackfillAt: Date.now(),
        }));
        if (res.profile) setMyServerProfile(res.profile);
      }
      return res;
    } finally {
      backfillInFlightRef.current = false;
      setCloudSyncing(false);
    }
  };

  useEffect(() => {
    const isDark = settings.theme === 'dark';
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', isDark ? '#0e0b1d' : '#f6f4ff');
    }
  }, [settings.theme]);

  const handleToggleTheme = () => {
    setSettings((prev) => ({
      ...prev,
      theme: prev.theme === 'dark' ? 'light' : 'dark',
    }));
  };

  useEffect(() => {
    soundEngine.configure(settings.sfxVolume ?? 0.65, false);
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
      if (soloTransitionTimerRef.current) window.clearTimeout(soloTransitionTimerRef.current);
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
  const playerNameRef = useRef(playerName);
  playerNameRef.current = playerName;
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

    // On Web / VIDAA Smart TV, offload YouTube download + FFT beatmap generation to the server (0 MB TV RAM)
    if (getPlatform() === 'web') {
      const serverEntry = await importYouTubeViaServer(rawUrl, onProgress, !isTvMode());
      setSongs((prev) => [serverEntry, ...prev.filter((s) => s.youtubeId !== serverEntry.youtubeId)]);
      return serverEntry;
    }

    const media = await downloadYouTubeMedia(rawUrl, onProgress);

    onProgress({
      stage: 'analyzing',
      percent: 92,
      message: 'Analysiere Beat, Bass & 1:1 Song-Sync...',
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
      beatmapVersion: BEATMAP_VERSION,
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

  const handleReanalyzeSong = async (songId: string): Promise<SongEntry | null> => {
    const target = songsRef.current.find((s) => s.id === songId);
    if (!target) return null;
    try {
      setDownloadProgress({
        stage: 'analyzing',
        percent: 55,
        message: `Scanne Beat & Bass 1:1 für "${target.title}"...`,
      });
      if (getPlatform() === 'web' && target.youtubeId && !target.youtubeId.startsWith('local-')) {
        const updated = await importYouTubeViaServer(
          target.youtubeId,
          setDownloadProgress,
          !isTvMode(),
          true
        );
        const mergedTarget: SongEntry = {
          ...target,
          bpm: updated.bpm,
          beatmapVersion: updated.beatmapVersion ?? BEATMAP_VERSION,
          beatmaps: updated.beatmaps,
        };
        setSongs((prev) =>
          prev.map((s) => (s.id === songId ? mergedTarget : s))
        );
        const ratingText = updated.beatmaps?.song?.songRating
          ? ` · ${updated.beatmaps.song.songRating.label}`
          : '';
        setDownloadProgress({
          stage: 'ready',
          percent: 100,
          message: `1:1 Song-Analyse fertig für "${target.title}" (${updated.bpm} BPM${ratingText})!`,
        });
        setTimeout(() => setDownloadProgress(IDLE_PROGRESS), 3000);
        return mergedTarget;
      }

      const resp = await fetch(target.videoUrl);
      if (!resp.ok) throw new Error('Could not read cached video');
      const buf = await resp.arrayBuffer();
      const analysis = await analyzeAudioBuffer(buf);
      const beatmaps = generateAllBeatmaps(analysis, target.youtubeId);

      const mergedTarget: SongEntry = {
        ...target,
        bpm: analysis.bpm,
        beatmapVersion: BEATMAP_VERSION,
        beatmaps,
      };
      setSongs((prev) =>
        prev.map((s) => (s.id === songId ? mergedTarget : s))
      );
      const ratingText = beatmaps.song?.songRating
        ? ` · ${beatmaps.song.songRating.label}`
        : '';
      setDownloadProgress({
        stage: 'ready',
        percent: 100,
        message: `1:1 Song-Analyse fertig für "${target.title}" (${analysis.bpm} BPM${ratingText})!`,
      });
      setTimeout(() => setDownloadProgress(IDLE_PROGRESS), 3000);
      return mergedTarget;
    } catch (err) {
      setDownloadProgress({
        stage: 'error',
        percent: 0,
        message: err instanceof Error ? err.message : 'Re-analysis failed.',
      });
      return null;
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
        beatmapVersion: BEATMAP_VERSION,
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
    message: string,
    trackMeta?: {
      youtubeId: string;
      title: string;
      artist: string;
      durationSec: number;
      expectedNoteCount: number;
    }
  ) => {
    serverClientRef.current?.sendDownloadStatus(status, percent, message, trackMeta);
  };

  const syncTrackLocallyForRoom = async (track: SelectedMatchTrack) => {
    if (!isValidYouTubeId(track.youtubeId)) return;
    if (lastHandledTrackNonceRef.current === track.matchNonce) return;
    lastHandledTrackNonceRef.current = track.matchNonce;
    setMpTrack(track);

    const me = activeRoomRef.current?.members.find(
      (m) => m.playerId === myPlayerIdRef.current
    );
    if (me?.spectator) return;

    const isHost = activeRoomRef.current?.hostPlayerId === myPlayerIdRef.current;
    const existing = songsRef.current.find((s) => s.youtubeId === track.youtubeId);
    if (existing) {
      let readySong = existing;
      if (track.difficulty === 'song' && !existing.beatmaps?.song) {
        sendMyDownloadStatus('analyzing', 65, 'Scanne Beat & Bass (Nach Song)...');
        const scanned = await handleReanalyzeSong(existing.id);
        if (scanned) readySong = scanned;
      }
      sendMyDownloadStatus(
        'ready',
        100,
        'Cached & Ready',
        isHost
          ? {
              youtubeId: readySong.youtubeId,
              title: readySong.title,
              artist: readySong.artist,
              durationSec: readySong.durationSec,
              expectedNoteCount: readySong.beatmaps[track.difficulty]?.objects.length || 1,
            }
          : undefined
      );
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
      const entry = await downloadAndAnalyzeYouTube(safeUrl, (p) => {
        mpDownloadSinkRef.current?.(p);
      });
      sendMyDownloadStatus(
        'ready',
        100,
        'Ready',
        isHost
          ? {
              youtubeId: entry.youtubeId,
              title: entry.title,
              artist: entry.artist,
              durationSec: entry.durationSec,
              expectedNoteCount: entry.beatmaps[track.difficulty]?.objects.length || 1,
            }
          : undefined
      );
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
    if (soloTransitionTimerRef.current) {
      window.clearTimeout(soloTransitionTimerRef.current);
      soloTransitionTimerRef.current = null;
    }
    setPlayHoldStart(false);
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

    setCountdownPalette(
      getInitialSongPalette({
        id: localSong?.id || track.youtubeId,
        title: track.title,
      })
    );
    extractSongColorPalette({
      id: localSong?.id || track.youtubeId,
      title: track.title,
      thumbnailUrl: localSong?.thumbnailUrl,
      videoUrl: localSong?.videoUrl,
      skipVideoFallback: isTvMode(),
    }).then((pal) => setCountdownPalette(pal));

    const baseOverlay: Omit<CountdownOverlayData, 'seconds' | 'wipingOut'> = {
      title: track.title,
      artist: track.artist,
      difficulty: track.difficulty,
      gameMode: track.gameMode,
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

        const pendingJoin = pendingInviteJoinRef.current;
        if (pendingJoin) {
          pendingInviteJoinRef.current = null;
          client.joinRoom(pendingJoin.roomCode);
        } else if (pendingQuickRoomRef.current) {
          pendingQuickRoomRef.current = false;
          client.createRoom({
            name: `${playerNameRef.current}'s Raum`,
            mode: mpModeRef.current,
            isPrivate: false,
            maxPlayers: Math.max(5, Math.min(16, payload.serverInfo.maxPlayersPerRoom || 8)),
          });
        } else if (pendingAutoInviteFriendRef.current) {
          client.createRoom({
            name: `${playerNameRef.current}'s Lobby`,
            mode: mpModeRef.current,
            isPrivate: true,
            maxPlayers: Math.max(5, Math.min(16, payload.serverInfo.maxPlayersPerRoom || 8)),
          });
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
        const inviteTarget = pendingAutoInviteFriendRef.current;
        if (inviteTarget) {
          pendingAutoInviteFriendRef.current = null;
          friendsMgrRef.current?.sendLobbyInvite(
            inviteTarget,
            room.code,
            room.selectedTrack?.title,
            mpTrackRef.current?.gameMode,
            connectedServerAddressRef.current || undefined
          );
          setFriendsOpen(false);
          setView('multiplayer');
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
        pendingInviteJoinRef.current = null;
        pendingAutoInviteFriendRef.current = null;
      },
      onDisconnected: () => {
        pendingInviteJoinRef.current = null;
        pendingAutoInviteFriendRef.current = null;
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
    const isOfficial = clean.toLowerCase() === DEFAULT_OFFICIAL_SERVER_ADDRESS.toLowerCase();
    const entry: SavedServerEntry = {
      id: isOfficial
        ? DEFAULT_OFFICIAL_SERVER_ID
        : `srv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      address: clean,
      label: label || (isOfficial ? DEFAULT_OFFICIAL_SERVER.label : undefined),
      password,
      addedAt: Date.now(),
    };
    setSettings((prev) => ({
      ...prev,
      officialServerHidden: isOfficial ? false : prev.officialServerHidden,
      savedServers: [
        entry,
        ...(prev.savedServers || []).filter(
          (s) => s.address.toLowerCase() !== clean.toLowerCase() && s.id !== entry.id
        ),
      ],
    }));
  };

  const handleRemoveSavedServer = (id: string) => {
    setSettings((prev) => {
      const removed = (prev.savedServers || []).find((s) => s.id === id);
      const hidOfficial =
        id === DEFAULT_OFFICIAL_SERVER_ID ||
        removed?.address.toLowerCase() === DEFAULT_OFFICIAL_SERVER_ADDRESS.toLowerCase();
      return {
        ...prev,
        officialServerHidden: hidOfficial ? true : prev.officialServerHidden,
        savedServers: (prev.savedServers || []).filter((s) => s.id !== id),
      };
    });
  };

  const handleConnectServer = (address: string, password = '') => {
    connectedServerAddressRef.current = address;
    setConnectedServerAddress(address);
    const client = ensureServerClient();
    client.connect(address, playerName, clientId, password, settings.avatarId || 'heroine');
  };

  const handleDisconnectServer = () => {
    connectedServerAddressRef.current = '';
    setConnectedServerAddress('');
    pendingInviteJoinRef.current = null;
    pendingAutoInviteFriendRef.current = null;
    pendingQuickRoomRef.current = false;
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

  const handleHostSelectSong = async (
    song: SongEntry,
    difficulty: Difficulty
  ) => {
    if (!isValidYouTubeId(song.youtubeId)) return;
    let chosen = song;
    if (difficulty === 'song' && !song.beatmaps?.song) {
      const scanned = await handleReanalyzeSong(song.id);
      if (scanned) chosen = scanned;
    }
    serverClientRef.current?.selectTrack({
      youtubeId: chosen.youtubeId,
      title: chosen.title,
      artist: chosen.artist,
      durationSec: chosen.durationSec,
      difficulty,
      expectedNoteCount: chosen.beatmaps[difficulty]?.objects.length || 1,
      hostAlreadyCached: true,
    });
  };

  const handleHostQuickImport = async (url: string, difficulty: Difficulty) => {
    const ytId = extractYouTubeVideoId(url);
    if (ytId && isValidYouTubeId(ytId)) {
      const existing = songsRef.current.find((s) => s.youtubeId === ytId);
      if (existing) {
        handleHostSelectSong(existing, difficulty);
        return;
      }
      if (serverClientRef.current?.isConnected()) {
        const featured = featuredSongs.find((f) => f.youtubeId === ytId);
        // Broadcast track selection immediately so Host and all guests download in parallel
        serverClientRef.current.selectTrack({
          youtubeId: ytId,
          title: featured?.title || `YouTube (${ytId})`,
          artist: featured?.artist || 'YouTube',
          durationSec: 0,
          difficulty,
          expectedNoteCount: 10000,
          hostAlreadyCached: false,
        });
        return;
      }
    }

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

  const handlePlaySong = async (
    song: SongEntry,
    difficulty: Difficulty,
    gameMode: GameMode = normalizeGameMode(settings.gameMode)
  ) => {
    let playableSong = song;
    if (
      difficulty === 'song' &&
      (!song.beatmaps?.song || (song.beatmapVersion ?? 0) < BEATMAP_VERSION)
    ) {
      const updated = await handleReanalyzeSong(song.id);
      if (updated && updated.beatmaps?.song) {
        playableSong = updated;
      } else if (!song.beatmaps?.song) {
        return;
      }
    }

    clearCountdownTimers();
    setMpActive(false);
    setDownloadProgress(IDLE_PROGRESS);
    setNewlyImportedSong(null);
    setActiveSongId(playableSong.id);
    setActiveDifficulty(difficulty);
    setActiveGameMode(gameMode);
    setLastResult(null);
    setCountdownSeconds(null);

    // Request a signed, single-use server run session token for anti-cheat verification
    activeRunTokenRef.current = null;
    const sessionSongId = playableSong.id;
    const sessionVideoId = resolveCloudVideoId(playableSong);
    const sessionExpectedNotes = playableSong.beatmaps[difficulty]?.objects.length || 1;
    const fetchSession = () =>
      requestCloudRunToken({
        playerId: clientId,
        playerSecret: settings.playerSecret,
        youtubeId: sessionVideoId,
        difficulty,
        durationSec: playableSong.durationSec,
        expectedNoteCount: sessionExpectedNotes,
      })
        .then((res) => {
          if (res.ok && res.runToken) {
            activeRunTokenRef.current = {
              songId: sessionSongId,
              difficulty,
              token: res.runToken,
            };
            return true;
          }
          return false;
        })
        .catch(() => false);
    fetchSession().then((ok) => {
      if (!ok) {
        window.setTimeout(() => {
          if (!activeRunTokenRef.current) {
            fetchSession().catch(() => {});
          }
        }, 4000);
      }
    });

    setCountdownPalette(getInitialSongPalette(playableSong));
    extractSongColorPalette({
      id: playableSong.id,
      title: playableSong.title,
      thumbnailUrl: playableSong.thumbnailUrl,
      videoUrl: playableSong.videoUrl,
      skipVideoFallback: isTvMode(),
    }).then((pal) => setCountdownPalette(pal));

    // Phase 1: Smooth GPU curtain fade-in over current screen (avoids live video/canvas clip-path flicker)
    setPlayHoldStart(true);
    setCountdownOverlay({
      title: playableSong.title,
      artist: playableSong.artist,
      difficulty,
      songRating:
        difficulty === 'song' ? playableSong.beatmaps?.song?.songRating : undefined,
      gameMode,
      bpm: playableSong.bpm,
      thumbnailUrl: playableSong.thumbnailUrl,
      isMultiplayer: false,
      seconds: 0,
      totalSeconds: 0,
      entering: true,
      wipingOut: false,
    });

    // Phase 2: Once curtain covers screen, swap to GameplayScreen cleanly behind it
    soloTransitionTimerRef.current = window.setTimeout(() => {
      soloTransitionTimerRef.current = null;
      setView('play');

      // Phase 3: Release gameplay start and slide curtain out with GPU transform
      countdownWipeTimerRef.current = window.setTimeout(() => {
        setPlayHoldStart(false);
        soundEngine.playCountdownGo();
        setCountdownOverlay((prev) =>
          prev ? { ...prev, entering: false, wipingOut: true } : null
        );
        countdownWipeTimerRef.current = window.setTimeout(() => {
          setCountdownOverlay(null);
          countdownWipeTimerRef.current = null;
        }, 480);
      }, 90);
    }, 160);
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

    const playedAt = Date.now();
    const runProgress = Math.max(0, Math.min(1, result.progress ?? 1));
    if (playedSong && runProgress >= MIN_CLOUD_PROGRESS) {
      const cloudVideoId = resolveCloudVideoId(playedSong);
      const isCustom = isCustomLeaderboardVideoId(cloudVideoId);
      const expectedNoteCount = playedSong.beatmaps[result.difficulty]?.objects.length || 1;
      const syncKey = `solo:${clientId}:${cloudVideoId}:${result.difficulty}:${playedAt}:${result.score}`;
      const matchedToken =
        activeRunTokenRef.current &&
        activeRunTokenRef.current.songId === playedSong.id &&
        activeRunTokenRef.current.difficulty === result.difficulty
          ? activeRunTokenRef.current.token
          : undefined;
      activeRunTokenRef.current = null;
      const playPayload = {
        syncKey,
        playerId: clientId,
        playerName,
        playerSecret: settings.playerSecret,
        avatarId: settings.avatarId || 'heroine',
        youtubeId: cloudVideoId,
        title: playedSong.title,
        artist: isCustom ? 'Eigenes Video' : playedSong.artist || 'YouTube',
        difficulty: result.difficulty,
        gameMode: normalizeGameMode(result.gameMode ?? activeGameMode),
        playSource: 'solo' as const,
        score: result.score,
        maxCombo: result.maxCombo,
        perfect: result.perfect,
        great: result.great,
        ok: result.ok,
        miss: result.miss,
        noFail: result.noFail,
        failed: result.failed,
        progress: runProgress,
        durationSec: playedSong.durationSec,
        expectedNoteCount,
        runToken: matchedToken,
        playedAt,
      };

      submitCloudPlay(playPayload).catch(() => {});

      // If connected to a custom self-hosted CrazyPulse Server, also sync there via WS
      if (
        serverClientRef.current?.isConnected() &&
        !isCustom &&
        !result.failed &&
        connectedServerAddressRef.current &&
        connectedServerAddressRef.current.toLowerCase() !==
          DEFAULT_OFFICIAL_SERVER_ADDRESS.toLowerCase()
      ) {
        serverClientRef.current.submitSoloScore(playPayload);
      }
    } else {
      activeRunTokenRef.current = null;
    }

    soundEngine.playMatchFinish(!result.failed && merged.isNewBest);
    setView('results');
  };

  const handleSoloFail = (hud: LiveHudState) => {
    if (mpActive || !activeSongId) return;
    const playedSong = songsRef.current.find((s) => s.id === activeSongId);
    if (!playedSong) return;
    const totalHits = hud.perfect + hud.great + hud.ok + hud.miss;
    const failProgress = Math.max(0, Math.min(1, Number(hud.progress) || 0));
    const matchedToken =
      activeRunTokenRef.current &&
      activeRunTokenRef.current.songId === playedSong.id &&
      activeRunTokenRef.current.difficulty === activeDifficulty
        ? activeRunTokenRef.current.token
        : undefined;
    activeRunTokenRef.current = null;

    // Runs only count once the player reached at least 50% of the song
    if (totalHits < 5 || failProgress < MIN_CLOUD_PROGRESS) return;

    setSongs((prev) =>
      prev.map((s) =>
        s.id === playedSong.id
          ? {
              ...s,
              playCounts: {
                ...(s.playCounts || {}),
                [activeDifficulty]: (s.playCounts?.[activeDifficulty] ?? 0) + 1,
              },
            }
          : s
      )
    );

    const cloudVideoId = resolveCloudVideoId(playedSong);
    const isCustom = isCustomLeaderboardVideoId(cloudVideoId);
    const playedAt = Date.now();
    submitCloudPlay({
      syncKey: `fail:${clientId}:${cloudVideoId}:${activeDifficulty}:${playedAt}:${hud.score}`,
      playerId: clientId,
      playerName,
      playerSecret: settings.playerSecret,
      avatarId: settings.avatarId || 'heroine',
      youtubeId: cloudVideoId,
      title: playedSong.title,
      artist: isCustom ? 'Eigenes Video' : playedSong.artist || 'YouTube',
      difficulty: activeDifficulty,
      gameMode: activeGameMode,
      playSource: 'solo',
      score: hud.score,
      maxCombo: hud.maxCombo,
      perfect: hud.perfect,
      great: hud.great,
      ok: hud.ok,
      miss: hud.miss,
      noFail: settings.noFail,
      failed: true,
      progress: failProgress,
      durationSec: playedSong.durationSec,
      expectedNoteCount: playedSong.beatmaps[activeDifficulty]?.objects.length || 1,
      runToken: matchedToken,
      playedAt,
    }).catch(() => {});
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

  const isElectron = getPlatform() === 'electron';
  const isInRound = view === 'play' || Boolean(countdownOverlay) || countdownSeconds !== null;
  inRoundRef.current = isInRound;
  const isAuthOrMaintenance =
    showIntro ||
    !isLoggedIn ||
    view === 'login' ||
    view === 'login-loading' ||
    view === 'maintenance';

  const gamepad = useGamepadStatus(settings.controllerIcons ?? 'auto');

  useTouchHover(view !== 'play' && !countdownOverlay);

  useEffect(() => {
    if (isInRound || isAuthOrMaintenance || friendsOpen) return;
    let edgeStart: { x: number; y: number; pointerId: number } | null = null;

    const onPointerDown = (e: PointerEvent) => {
      if (e.clientX >= window.innerWidth - 36) {
        edgeStart = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!edgeStart || e.pointerId !== edgeStart.pointerId) return;
      const dx = e.clientX - edgeStart.x;
      const dy = e.clientY - edgeStart.y;
      if (dx <= -42 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        edgeStart = null;
        soundEngine.playUiClick();
        setFriendsOpen(true);
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      if (edgeStart && e.pointerId === edgeStart.pointerId) {
        edgeStart = null;
      }
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerUp, true);
    };
  }, [isInRound, isAuthOrMaintenance, friendsOpen]);

  const handleDevJumpScreen = (target: DevScreenTarget) => {
    switch (target) {
      case 'intro':
        setShowIntro(true);
        break;
      case 'login':
        setView('login');
        break;
      case 'login-loading':
        setView('login-loading');
        break;
      case 'maintenance':
        setView('maintenance');
        break;
      case 'library':
        setView('library');
        break;
      case 'add':
        setDownloadProgress(IDLE_PROGRESS);
        setNewlyImportedSong(null);
        setView('add');
        break;
      case 'multiplayer':
        setView('multiplayer');
        break;
      case 'ranking':
        setView('ranking');
        break;
      case 'friends':
        setFriendsOpen(true);
        break;
      case 'update':
        setAvailableUpdate({
          currentVersion: '2.0.16',
          latestVersion: '2.1.0',
          releaseName: 'CrazyPulse v2.1.0 (Dev Preview)',
          releaseNotes:
            'Dev-Vorschau des Auto-Updater Dialogs (Login, Wartungsscreen, Freunde-Seitentab & Speed-Boost).',
          downloadUrl: 'https://github.com/Pikaswelt/crazypulse/releases',
          assetName: 'CrazyPulse-2.1.0-android.apk',
          assetSize: 42 * 1024 * 1024,
          publishedAt: new Date().toISOString(),
        });
        break;
      case 'settings':
        setSettingsOpen(true);
        break;
      case 'results': {
        const sampleSong = songs[0];
        if (sampleSong) {
          setActiveSongId(sampleSong.id);
          setActiveDifficulty('normal');
          setLastResult({
            songId: sampleSong.id,
            difficulty: 'normal',
            score: 482500,
            accuracy: 97.42,
            maxCombo: 184,
            rank: 'S',
            perfect: 168,
            great: 14,
            ok: 2,
            miss: 0,
            noFail: false,
            failed: false,
            isNewBest: true,
          });
          setView('results');
        } else {
          setView('library');
        }
        break;
      }
      case 'gameplay': {
        const firstSong = songs[0];
        if (firstSong) {
          handlePlaySong(firstSong, 'easy');
        } else {
          setView('add');
        }
        break;
      }
    }
  };

  useGamepadNavigation({
    enabled: view !== 'play' && !countdownOverlay,
    onBack: () => {
      if (settingsOpen) {
        setSettingsOpen(false);
        return;
      }
      if (friendsOpen) {
        setFriendsOpen(false);
        return;
      }
      if (activeInvite) {
        setActiveInvite(null);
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
      }
    },
  });

  const myFriendCode = settings.friendCode || '';
  const savedFriends = settings.friends || [];

  const liveFriends: FriendLiveState[] = savedFriends.map((f) => ({
    ...f,
    status: friendStatusMap[f.friendCode] || 'offline',
  }));
  const onlineFriendsCount = liveFriends.filter((f) => f.status !== 'offline').length;
  const myLocalRank = useMemo(() => toFriendRankInfo(computeLocalRank(songs)), [songs]);

  useEffect(() => {
    if (!loaded || !myFriendCode) return;

    const mgr = new FriendsPresenceManager(
      myFriendCode,
      playerNameRef.current,
      savedFriends,
      {
        onStatusUpdate: (code, status, remoteName, remoteVer, remoteAvatar, remoteRank) => {
          setFriendStatusMap((prev) => ({ ...prev, [code]: status }));
          const now = Date.now();
          setSettings((prev) => {
            const list = prev.friends || [];
            const idx = list.findIndex((f) => f.friendCode === code);
            if (idx === -1) return prev;
            const cur = list[idx];
            const updated: FriendEntry = {
              ...cur,
              name: remoteName || cur.name,
              appVersion: remoteVer || cur.appVersion,
              avatarId: remoteAvatar || cur.avatarId,
              rank: remoteRank ?? cur.rank,
              lastOnlineAt: status !== 'offline' ? now : cur.lastOnlineAt,
              lastOfflineAt: status === 'offline' ? now : cur.lastOfflineAt,
            };
            const next = [...list];
            next[idx] = updated;
            return { ...prev, friends: next };
          });
        },
        onFriendRequest: (req) => {
          setSettings((prev) => {
            const list = prev.friends || [];
            const existing = list.find((f) => f.friendCode === req.friendCode);
            if (existing) {
              // If both sides added each other, or if the peer missed our earlier accept while offline,
              // reply with accept so their pendingOutbound state clears.
              mgr.acceptFriendRequest(req.friendCode);
              return {
                ...prev,
                friends: list.map((f) =>
                  f.friendCode === req.friendCode
                    ? {
                        ...f,
                        name: req.name || f.name,
                        appVersion: req.appVersion || f.appVersion,
                        avatarId: req.avatarId || f.avatarId,
                        rank: req.rank ?? f.rank,
                        pendingOutbound: false,
                        lastOnlineAt: Date.now(),
                      }
                    : f
                ),
              };
            }
            setIncomingRequests((cur) =>
              cur.some((r) => r.friendCode === req.friendCode) ? cur : [req, ...cur]
            );
            return prev;
          });
        },
        onFriendAccepted: (code, name, remoteVer, remoteAvatar, remoteRank) => {
          const now = Date.now();
          setSettings((prev) => {
            const list = prev.friends || [];
            const existing = list.find((f) => f.friendCode === code);
            if (existing) {
              return {
                ...prev,
                friends: list.map((f) =>
                  f.friendCode === code
                    ? {
                        ...f,
                        name: name || f.name,
                        appVersion: remoteVer || f.appVersion,
                        avatarId: remoteAvatar || f.avatarId,
                        rank: remoteRank ?? f.rank,
                        pendingOutbound: false,
                        lastOnlineAt: now,
                      }
                    : f
                ),
              };
            }
            return {
              ...prev,
              friends: [
                {
                  friendCode: code,
                  name,
                  addedAt: now,
                  lastOnlineAt: now,
                  appVersion: remoteVer,
                  avatarId: remoteAvatar,
                  rank: remoteRank,
                },
                ...list,
              ],
            };
          });
        },
        onLobbyInvite: (invite) => {
          soundEngine.playUiClick();
          if (inRoundRef.current) {
            setQueuedInvite(invite);
          } else {
            setActiveInvite(invite);
          }
        },
      },
      settings.avatarId || 'heroine',
      myLocalRank
    );

    friendsMgrRef.current = mgr;
    mgr.start();

    return () => {
      mgr.destroy();
      if (friendsMgrRef.current === mgr) friendsMgrRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, myFriendCode]);

  useEffect(() => {
    friendsMgrRef.current?.updateFriendsList(savedFriends);
  }, [savedFriends]);

  useEffect(() => {
    const selfStatus: FriendStatus = isInRound
      ? 'in_game'
      : activeRoom
      ? 'in_lobby'
      : 'online';
    friendsMgrRef.current?.updateSelf(
      playerName,
      selfStatus,
      settings.avatarId || 'heroine',
      myLocalRank
    );
  }, [playerName, isInRound, activeRoom, settings.avatarId, myLocalRank]);

  useEffect(() => {
    if (!isInRound && queuedInvite) {
      setActiveInvite(queuedInvite);
      setQueuedInvite(null);
    }
  }, [isInRound, queuedInvite]);

  const handleSendFriendRequest = async (rawCode: string): Promise<boolean> => {
    const code = normalizeFriendCode(rawCode);
    if (!code) return false;
    setSettings((prev) => {
      const list = prev.friends || [];
      if (list.some((f) => f.friendCode === code)) return prev;
      return {
        ...prev,
        friends: [
          { friendCode: code, name: code, addedAt: Date.now(), pendingOutbound: true },
          ...list,
        ],
      };
    });
    return (await friendsMgrRef.current?.sendFriendRequest(code)) ?? false;
  };

  const handleAcceptFriendRequest = async (req: IncomingFriendRequest) => {
    const now = Date.now();
    setIncomingRequests((prev) => prev.filter((r) => r.friendCode !== req.friendCode));
    setSettings((prev) => {
      const list = prev.friends || [];
      if (list.some((f) => f.friendCode === req.friendCode)) {
        return {
          ...prev,
          friends: list.map((f) =>
            f.friendCode === req.friendCode
              ? {
                  ...f,
                  name: req.name || f.name,
                  pendingOutbound: false,
                  avatarId: req.avatarId || f.avatarId,
                  rank: req.rank ?? f.rank,
                }
              : f
          ),
        };
      }
      return {
        ...prev,
        friends: [
          {
            friendCode: req.friendCode,
            name: req.name,
            addedAt: now,
            lastOnlineAt: now,
            appVersion: req.appVersion,
            avatarId: req.avatarId,
            rank: req.rank,
          },
          ...list,
        ],
      };
    });
    await friendsMgrRef.current?.acceptFriendRequest(req.friendCode);
  };

  const handleDeclineFriendRequest = (friendCode: string) => {
    setIncomingRequests((prev) => prev.filter((r) => r.friendCode !== friendCode));
  };

  const handleRemoveFriend = (friendCode: string) => {
    setSettings((prev) => ({
      ...prev,
      friends: (prev.friends || []).filter((f) => f.friendCode !== friendCode),
    }));
  };

  const handleInviteFriend = async (friendCode: string): Promise<boolean> => {
    const targetRoom = activeRoomRef.current?.code;
    if (targetRoom) {
      return (
        (await friendsMgrRef.current?.sendLobbyInvite(
          friendCode,
          targetRoom,
          mpTrackRef.current?.title,
          mpTrackRef.current?.gameMode,
          connectedServerAddressRef.current || undefined
        )) ?? false
      );
    }

    // Not currently in a room: create private room automatically on current or first saved server
    if (serverClientRef.current?.isConnected()) {
      pendingAutoInviteFriendRef.current = friendCode;
      serverClientRef.current.createRoom({
        name: `${playerName}'s Lobby`,
        mode: mpMode,
        isPrivate: true,
        maxPlayers: Math.max(5, Math.min(16, serverInfo?.maxPlayersPerRoom || 8)),
      });
      return true;
    }

    const saved = settings.savedServers?.[0];
    if (saved) {
      pendingAutoInviteFriendRef.current = friendCode;
      handleConnectServer(saved.address, saved.password || '');
      return true;
    }

    return false;
  };

  const handleAcceptLobbyInvite = async (invite: IncomingLobbyInvite) => {
    setActiveInvite(null);
    setFriendsOpen(false);
    setView('multiplayer');
    if (
      serverClientRef.current?.isConnected() &&
      (!invite.serverAddress || invite.serverAddress === connectedServerAddressRef.current)
    ) {
      serverClientRef.current.joinRoom(invite.roomCode);
      return;
    }

    const targetAddr = invite.serverAddress || settings.savedServers?.[0]?.address;
    if (targetAddr) {
      pendingInviteJoinRef.current = invite;
      const savedMatch = settings.savedServers?.find(
        (s) => s.address.toLowerCase() === targetAddr.toLowerCase()
      );
      handleConnectServer(targetAddr, savedMatch?.password || '');
    }
  };

  useEffect(() => {
    const isDarkTitlebar = view === 'play' || Boolean(countdownOverlay);
    window.crazyPulseElectron?.setTitlebarDark?.(isDarkTitlebar);
  }, [view, countdownOverlay]);

  useEffect(() => {
    if (!loaded) return;
    const bridge = window.crazyPulseElectron;
    if (!bridge?.setDiscordPresence) return;

    const enabled = settings.discordRichPresence ?? true;
    if (!enabled) {
      bridge.setDiscordPresence({
        enabled: false,
        details: 'CrazyPulse',
        state: 'Idle',
      });
      return;
    }

    if (view === 'play' && activeSong) {
      const diffLabel = DIFFICULTIES[activeDifficulty]?.label || activeDifficulty;
      const modeUsed = mpActive ? mpTrack?.gameMode ?? 'normal' : activeGameMode;
      const modeLabel =
        modeUsed === 'vibe' ? ' · Vibe' : modeUsed === 'piano' ? ' · Piano' : '';
      const roomLabel = mpActive && activeRoom ? ` · Room ${activeRoom.code}` : '';
      const nowSec = Math.floor(Date.now() / 1000);
      const dur = Math.round(activeSong.durationSec || 0);
      bridge.setDiscordPresence({
        enabled: true,
        details: `${mpActive ? 'Multiplayer' : 'Playing'}: ${activeSong.title}`,
        state: `${diffLabel}${modeLabel}${roomLabel}`,
        startTimestamp: nowSec,
        endTimestamp: dur > 0 ? nowSec + dur : undefined,
      });
      return;
    }

    if ((view === 'results' || view === 'mp-results') && activeSong) {
      bridge.setDiscordPresence({
        enabled: true,
        details: `Finished: ${activeSong.title}`,
        state: lastResult
          ? `Rank ${lastResult.rank} · ${lastResult.accuracy.toFixed(1)}%`
          : 'Viewing Results',
      });
      return;
    }

    if (view === 'multiplayer') {
      if (activeRoom) {
        bridge.setDiscordPresence({
          enabled: true,
          details: `Lobby (${activeRoom.members.length}/${activeRoom.maxPlayers}): ${activeRoom.name}`,
          state: activeRoom.selectedTrack?.title
            ? `Track: ${activeRoom.selectedTrack.title}`
            : serverInfo?.name || 'Waiting in Lobby',
        });
      } else if (serverInfo) {
        bridge.setDiscordPresence({
          enabled: true,
          details: `Server: ${serverInfo.name}`,
          state: `${serverInfo.playersOnline} players online`,
        });
      } else {
        bridge.setDiscordPresence({
          enabled: true,
          details: 'Multiplayer Browser',
          state: 'Looking for a room',
        });
      }
      return;
    }

    if (view === 'library' || view === 'add') {
      bridge.setDiscordPresence({
        enabled: true,
        details: view === 'add' ? 'Importing a Song' : 'Selecting a Song',
        state: `${songs.length} ${songs.length === 1 ? 'track' : 'tracks'} in library`,
      });
      return;
    }

    if (view === 'ranking') {
      bridge.setDiscordPresence({
        enabled: true,
        details: 'Viewing Rankings',
        state: `Player: ${playerName}`,
      });
      return;
    }

    bridge.setDiscordPresence({
      enabled: true,
      details: 'In Main Menu',
      state: `${songs.length} ${songs.length === 1 ? 'track' : 'tracks'} ready`,
    });
  }, [
    loaded,
    settings.discordRichPresence,
    view,
    activeSong,
    activeDifficulty,
    activeGameMode,
    mpActive,
    mpTrack,
    activeRoom,
    serverInfo,
    songs.length,
    lastResult,
    playerName,
  ]);

  useEffect(() => {
    const unsubAvail = subscribeAppUpdateAvailable((info) => {
      if (handledUpdateVersionRef.current === info.latestVersion) return;
      if (inRoundRef.current) {
        setQueuedUpdate(info);
      } else {
        setAvailableUpdate(info);
      }
    });

    const unsubProg = subscribeAppUpdateProgress((prog) => {
      setUpdateProgress(prog);
    });

    return () => {
      unsubAvail();
      unsubProg();
    };
  }, []);

  useEffect(() => {
    if (!isInRound && queuedUpdate) {
      if (handledUpdateVersionRef.current !== queuedUpdate.latestVersion) {
        setAvailableUpdate(queuedUpdate);
      }
      setQueuedUpdate(null);
    }
  }, [isInRound, queuedUpdate]);

  const handleInstallUpdateNow = async () => {
    if (!availableUpdate) return;
    try {
      await installAppUpdateNow(availableUpdate);
    } catch {
      // Error surfaced via updateProgress
    }
  };

  const handleDeferUpdateNextStart = () => {
    if (!availableUpdate) return;
    const target = availableUpdate;
    handledUpdateVersionRef.current = target.latestVersion;
    setAvailableUpdate(null);
    setUpdateProgress(IDLE_UPDATE_PROGRESS);
    deferAppUpdateNextStart(target).catch(() => {});
  };

  return (
    <div className={`app-root ${isElectron ? 'is-electron' : ''}`}>
      {isElectron && <div className="electron-drag-strip" />}
      {showIntro && <OpeningIntro onComplete={() => setShowIntro(false)} />}

      {/* Live Server Announcement Toast */}
      {announcement && view !== 'play' && !isAuthOrMaintenance && (
        <div className="srv-announcement-toast">
          <span>
            <strong>Server Notice:</strong> {announcement.message}
          </span>
          <button onClick={() => setAnnouncement(null)} aria-label="Dismiss notice">
            ×
          </button>
        </div>
      )}

      {!showIntro && (!isLoggedIn || view === 'login' || view === 'login-loading') && (
        <LoginScreen
          key={view === 'login-loading' ? 'dev-loading' : view === 'login' ? 'dev-login' : 'startup-login'}
          initialPlayerName={playerName}
          initialLoading={view === 'login-loading'}
          onCompleteLogin={(chosenName) => {
            setSettings((prev) => ({ ...prev, playerName: chosenName }));
            setIsLoggedIn(true);
            setView('menu');
          }}
        />
      )}

      {!showIntro && isLoggedIn && view === 'maintenance' && (
        <MaintenanceScreen
          isDevPreview={Boolean(settings.devMode)}
          onExitDevPreview={() => setView('menu')}
        />
      )}

      {!isAuthOrMaintenance && view === 'menu' && (
        <MainMenuScreen
          songs={songs}
          playerName={playerName}
          avatarId={settings.avatarId}
          connectedServer={serverInfo}
          gamepad={gamepad}
          devMode={Boolean(settings.devMode)}
          theme={settings.theme === 'dark' ? 'dark' : 'light'}
          onToggleTheme={handleToggleTheme}
          onDevJumpScreen={handleDevJumpScreen}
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

      {!isAuthOrMaintenance && view === 'multiplayer' && (
        <MultiplayerScreen
          playerName={playerName}
          myPlayerId={myPlayerId}
          songs={songs}
          savedServers={settings.savedServers || []}
          connectionStatus={serverStatus}
          connectionInfo={serverStatusInfo}
          connectedAddress={connectedServerAddress}
          pingMs={serverPingMs}
          myFriendCode={myFriendCode}
          onlineFriendsCount={onlineFriendsCount}
          pendingFriendRequests={incomingRequests.length}
          onOpenFriends={() => {
            soundEngine.playUiClick();
            setFriendsOpen(true);
          }}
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
          onQuickJoinRoomCode={(code) => {
            const clean = code.trim().toUpperCase();
            if (!clean) return;
            if (serverClientRef.current?.isConnected()) {
              serverClientRef.current.joinRoom(clean);
              return;
            }
            pendingInviteJoinRef.current = {
              id: `quick-${Date.now()}`,
              fromFriendCode: '',
              fromName: '',
              roomCode: clean,
              serverAddress: DEFAULT_OFFICIAL_SERVER_ADDRESS,
              receivedAt: Date.now(),
            };
            handleConnectServer(DEFAULT_OFFICIAL_SERVER_ADDRESS, '');
          }}
          onQuickCreateRoom={() => {
            if (serverClientRef.current?.isConnected()) {
              serverClientRef.current.createRoom({
                name: `${playerName}'s Raum`,
                mode: mpMode,
                isPrivate: false,
                maxPlayers: Math.max(5, Math.min(16, serverInfo?.maxPlayersPerRoom || 8)),
              });
              return;
            }
            pendingQuickRoomRef.current = true;
            handleConnectServer(DEFAULT_OFFICIAL_SERVER_ADDRESS, '');
          }}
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
          playerId={clientId}
          playerName={playerName}
          avatarId={settings.avatarId}
          friends={liveFriends}
          connectedServer={serverInfo}
          connectedAddress={connectedServerAddress}
          myServerProfile={myServerProfile}
          serverLeaderboard={serverLeaderboard}
          recentMatches={recentMatches}
          cloudBackfillDone={(settings.cloudBackfillVersion ?? 0) >= 1}
          cloudSyncing={cloudSyncing}
          onSyncCloud={handleManualCloudSync}
          onBack={() => setView('menu')}
          onPlayEntry={handlePlaySong}
          onPlayCloudVideo={(youtubeId, difficulty) => {
            const existing = songsRef.current.find((s) => s.youtubeId === youtubeId);
            if (existing) {
              handlePlaySong(existing, difficulty);
              return;
            }
            if (isValidYouTubeId(youtubeId)) {
              setView('add');
              setNewlyImportedSong(null);
              handleImportYouTube(`https://www.youtube.com/watch?v=${youtubeId}`);
            }
          }}
        />
      )}

      {view === 'library' && (
        <LibraryScreen
          songs={songs}
          settings={settings}
          playerId={clientId}
          connectedAddress={connectedServerAddress}
          downloadProgress={downloadProgress}
          gamepad={gamepad}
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
          onToggleTheme={handleToggleTheme}
          onChangeGameMode={(mode) =>
            setSettings((prev) => ({ ...prev, gameMode: mode }))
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
        <div
          className="play-stage-shell"
          style={
            {
              '--cd-c1': countdownPalette.primary,
              '--cd-c2': countdownPalette.secondary,
              '--cd-c3': countdownPalette.accent,
              '--cd-c1-rgb': countdownPalette.primaryRgb,
              '--cd-c3-rgb': countdownPalette.accentRgb,
            } as React.CSSProperties
          }
        >
          <GameplayScreen
            song={activeSong}
            difficulty={activeDifficulty}
            gamepad={gamepad}
            songPalette={countdownPalette}
            holdStart={playHoldStart}
            settings={{
              ...settings,
              gameMode: mpActive ? (mpTrack?.gameMode ?? 'normal') : activeGameMode,
            }}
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
            onSoloFail={handleSoloFail}
            onExit={() => {
              clearCountdownTimers();
              setCountdownOverlay(null);
              if (mpActive) {
                setMpActive(false);
                serverClientRef.current?.returnToLobby();
                setView('multiplayer');
              } else {
                setView('library');
              }
            }}
          />
        </div>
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
          gamepad={gamepad}
          onChange={setSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {availableUpdate && !isInRound && (
        <UpdateModal
          update={availableUpdate}
          progress={updateProgress}
          onInstallNow={handleInstallUpdateNow}
          onDeferNextStart={handleDeferUpdateNextStart}
        />
      )}

      {!isAuthOrMaintenance && !isInRound && !friendsOpen && (
        <button
          type="button"
          className="friends-mini-tab"
          onClick={() => {
            soundEngine.playUiClick();
            setFriendsOpen(true);
          }}
          title="Freunde öffnen (oder vom rechten Rand wischen)"
          aria-label="Freunde Seitentab öffnen"
        >
          <span className={`menu-friends-dot ${onlineFriendsCount > 0 ? 'online' : ''}`} />
          <Users size={15} />
          <span>{onlineFriendsCount}</span>
          {incomingRequests.length > 0 && (
            <span className="menu-friends-badge">{incomingRequests.length}</span>
          )}
        </button>
      )}

      {friendsOpen && (
        <FriendsModal
          myFriendCode={myFriendCode}
          friends={liveFriends}
          incomingRequests={incomingRequests}
          currentRoomCode={activeRoom?.code || ''}
          onClose={() => setFriendsOpen(false)}
          onSendFriendRequest={handleSendFriendRequest}
          onAcceptRequest={handleAcceptFriendRequest}
          onDeclineRequest={handleDeclineFriendRequest}
          onRemoveFriend={handleRemoveFriend}
          onInviteFriend={handleInviteFriend}
        />
      )}

      {activeInvite && !isInRound && (
        <div className="invite-toast-wrap">
          <div className="invite-toast-card">
            <div className="invite-toast-head">
              <strong>Lobby-Einladung</strong>
              <span>Code: {activeInvite.roomCode}</span>
            </div>
            <p className="invite-toast-body">
              <strong>{activeInvite.fromName}</strong> lädt dich in seine Lobby ein
              {activeInvite.songTitle ? ` (${activeInvite.songTitle})` : ''}!
            </p>
            <div className="invite-toast-actions">
              <button
                className="btn btn-light-ghost btn-xs"
                onClick={() => setActiveInvite(null)}
              >
                Ablehnen
              </button>
              <button
                className="btn btn-violet btn-xs"
                onClick={() => handleAcceptLobbyInvite(activeInvite)}
              >
                Beitreten
              </button>
            </div>
          </div>
        </div>
      )}

      {countdownOverlay && (
        <CountdownTransitionScreen
          data={countdownOverlay}
          palette={countdownPalette}
        />
      )}

      {view !== 'play' && !countdownOverlay && (
        <ControllerNavHints brand={gamepad.brand} connected={gamepad.connected} />
      )}
    </div>
  );
};

export default App;
