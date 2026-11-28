import React, { useEffect, useRef, useState } from 'react';
import {
  AppUpdateInfo,
  AppUpdateProgress,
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
  SongEntry,
} from './types/game';
import { analyzeAudioBuffer } from './audio/analyzer';
import { generateAllBeatmaps } from './audio/beatmapGenerator';
import {
  deleteLocalSongMedia,
  downloadYouTubeMedia,
  extractYouTubeVideoId,
  getPlatform,
  subscribeDownloadProgress,
} from './platform/bridge';
import {
  loadAppState,
  mergeHighScore,
  persistAppState,
} from './storage/libraryStore';
import {
  LobbyPlayerInfo,
  MAX_LOBBY_PLAYERS,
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
import {
  FriendsPresenceManager,
  generateFriendCode,
  normalizeFriendCode,
} from './multiplayer/friendsSession';
import { MainMenuScreen } from './components/MainMenuScreen';
import { OpeningIntro } from './components/OpeningIntro';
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

const IDLE_UPDATE_PROGRESS: AppUpdateProgress = {
  status: 'idle',
  percent: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  message: '',
};

function createEmptyOpponent(id: string, name: string, isHost = false): OpponentLiveState {
  return {
    id,
    name,
    isHost,
    disconnected: false,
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
  const [showIntro, setShowIntro] = useState(true);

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

  // Multiplayer P2P State (up to 5 players per lobby)
  const p2pRef = useRef<P2PSession | null>(null);
  const songsRef = useRef<SongEntry[]>(songs);
  songsRef.current = songs;

  const [mpActive, setMpActive] = useState(false);
  const mpActiveRef = useRef(false);
  mpActiveRef.current = mpActive;

  const [mpStatus, setMpStatus] = useState<P2PConnectionStatus>('disconnected');
  const [mpInfo, setMpInfo] = useState('');
  const [mpRole, setMpRole] = useState<P2PRole>('host');
  const mpRoleRef = useRef<P2PRole>('host');
  mpRoleRef.current = mpRole;

  const [mpMyId, setMpMyId] = useState('host');
  const mpMyIdRef = useRef('host');
  mpMyIdRef.current = mpMyId;

  const [mpRoomCode, setMpRoomCode] = useState('');
  const mpRoomCodeRef = useRef('');
  mpRoomCodeRef.current = mpRoomCode;

  const [lobbyPlayers, setLobbyPlayers] = useState<LobbyPlayerInfo[]>([]);
  const lobbyPlayersRef = useRef<LobbyPlayerInfo[]>([]);
  const [mpTrack, setMpTrack] = useState<SelectedMatchTrack | null>(null);
  const mpTrackRef = useRef<SelectedMatchTrack | null>(null);
  mpTrackRef.current = mpTrack;
  const lastHandledTrackNonceRef = useRef<string>('');

  const [myReadyStatus, setMyReadyStatus] = useState<PeerReadyStatus>('idle');
  const myReadyStatusRef = useRef<PeerReadyStatus>('idle');
  myReadyStatusRef.current = myReadyStatus;
  const [myReadyPct, setMyReadyPct] = useState(0);
  const myReadyPctRef = useRef(0);
  myReadyPctRef.current = myReadyPct;
  const [myReadyMsg, setMyReadyMsg] = useState('');
  const myReadyMsgRef = useRef('');
  myReadyMsgRef.current = myReadyMsg;
  const [myReadySizeText, setMyReadySizeText] = useState('');

  // Friends Presence, Requests & Lobby Invites
  const friendsMgrRef = useRef<FriendsPresenceManager | null>(null);
  const [friendsOpen, setFriendsOpen] = useState(false);
  const [friendStatusMap, setFriendStatusMap] = useState<Record<string, FriendStatus>>({});
  const [incomingRequests, setIncomingRequests] = useState<IncomingFriendRequest[]>([]);
  const [activeInvite, setActiveInvite] = useState<IncomingLobbyInvite | null>(null);
  const [queuedInvite, setQueuedInvite] = useState<IncomingLobbyInvite | null>(null);

  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);
  const countdownTimerRef = useRef<number | null>(null);

  const [opponentsLive, setOpponentsLive] = useState<OpponentLiveState[]>([]);
  const liveSeqRef = useRef(0);
  const lastLiveSendMsRef = useRef(0);

  // Route download progress events to either AddSongScreen or Multiplayer Auto-Download
  const mpDownloadSinkRef = useRef<((p: DownloadProgress) => void) | null>(null);

  useEffect(() => {
    loadAppState().then((state) => {
      setSongs(upgradeLegacySongs(state.songs));
      const nextSettings: PlaySettings = {
        ...state.settings,
        friendCode: state.settings.friendCode || generateFriendCode(),
        friends: Array.isArray(state.settings.friends) ? state.settings.friends : [],
      };
      setSettings(nextSettings);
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
  const playerNameRef = useRef(playerName);
  playerNameRef.current = playerName;

  const updateLobbyPlayers = (
    updater: (prev: LobbyPlayerInfo[]) => LobbyPlayerInfo[],
    broadcastAsHost = false
  ) => {
    const next = updater(lobbyPlayersRef.current).slice(0, MAX_LOBBY_PLAYERS);
    lobbyPlayersRef.current = next;
    setLobbyPlayers(next);
    if (broadcastAsHost && mpRoleRef.current === 'host') {
      p2pRef.current?.send({
        type: 'lobby_state',
        players: next,
        selectedTrack: mpTrackRef.current,
        maxPlayers: MAX_LOBBY_PLAYERS,
      });

      // Cross-version compatibility: keep legacy protocolVersion 1 guests synced via download_status
      if (p2pRef.current?.hasLegacyGuest()) {
        const hostPlayer = next.find((p) => p.id === 'host');
        const allOthersReady = next
          .filter((p) => p.id !== 'host')
          .every((p) => p.readyStatus === 'ready');
        const legacyStatus: PeerReadyStatus =
          next.length <= 2
            ? hostPlayer?.readyStatus || 'idle'
            : allOthersReady && hostPlayer?.readyStatus === 'ready'
            ? 'ready'
            : hostPlayer?.readyStatus === 'error'
            ? 'error'
            : 'downloading';
        for (const p of next) {
          if (p.id !== 'host' && (p2pRef.current?.getPeerProtocol(p.id) ?? 2) < 2) {
            p2pRef.current?.sendTo(p.id, {
              type: 'download_status',
              status: legacyStatus,
              percent: hostPlayer?.readyPercent ?? 0,
              message: hostPlayer?.readyMessage ?? '',
            });
          }
        }
      }
    }
  };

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
  const sendMyReady = (
    status: PeerReadyStatus,
    percent: number,
    message: string,
    sizeText = ''
  ) => {
    setMyReadyStatus(status);
    setMyReadyPct(percent);
    setMyReadyMsg(message);
    setMyReadySizeText(sizeText);

    if (mpRoleRef.current === 'host') {
      updateLobbyPlayers(
        (prev) =>
          prev.map((p) =>
            p.id === 'host'
              ? {
                  ...p,
                  name: playerNameRef.current,
                  readyStatus: status,
                  readyPercent: percent,
                  readyMessage: message,
                }
              : p
          ),
        true
      );
    } else {
      p2pRef.current?.send({
        type: 'download_status',
        status,
        percent,
        message,
      });
    }
  };

  const beginSynchronizedCountdown = (startAtUtcMs: number, track: SelectedMatchTrack) => {
    if (countdownTimerRef.current) {
      window.clearInterval(countdownTimerRef.current);
    }

    p2pRef.current?.setInMatch(true);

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

      const myId = mpMyIdRef.current;
      const remoteOpponents = lobbyPlayersRef.current
        .filter((p) => p.id !== myId)
        .map((p) => createEmptyOpponent(p.id, p.name, p.isHost));
      setOpponentsLive(remoteOpponents);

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
    if (lastHandledTrackNonceRef.current === track.matchNonce) return;
    lastHandledTrackNonceRef.current = track.matchNonce;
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
      sendMyReady(mapped, p.percent, p.message, p.sizeText || '');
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

  const handleIncomingP2P = (msg: P2PMessage, fromPeerId: string) => {
    const isHost = mpRoleRef.current === 'host';

    if (msg.type === 'hello') {
      if (isHost) {
        updateLobbyPlayers(
          (prev) => {
            const exists = prev.some((p) => p.id === fromPeerId);
            if (exists) {
              return prev.map((p) =>
                p.id === fromPeerId
                  ? { ...p, name: msg.playerName, appVersion: msg.appVersion }
                  : p
              );
            }
            return [
              ...prev,
              {
                id: fromPeerId,
                name: msg.playerName,
                isHost: false,
                readyStatus: 'idle',
                readyPercent: 0,
                readyMessage: mpTrackRef.current ? 'Checking track...' : '',
                appVersion: msg.appVersion,
              },
            ];
          },
          true
        );
        // Cross-version compatibility for v1 guests joining a v2 lobby
        if (msg.protocolVersion < 2) {
          if (mpTrackRef.current) {
            p2pRef.current?.sendTo(fromPeerId, {
              type: 'select_track',
              track: mpTrackRef.current,
            });
          }
          p2pRef.current?.sendTo(fromPeerId, {
            type: 'download_status',
            status: myReadyStatusRef.current,
            percent: myReadyPctRef.current,
            message: myReadyMsgRef.current,
          });
        }
      } else if (msg.protocolVersion < 2 && lobbyPlayersRef.current.length === 0) {
        // Cross-version compatibility: v2 guest joining an older v1 host (no lobby_state)
        const v1Roster: LobbyPlayerInfo[] = [
          {
            id: 'host',
            name: msg.playerName,
            isHost: true,
            readyStatus: 'idle',
            readyPercent: 0,
            readyMessage: '',
            appVersion: msg.appVersion || '1.x',
          },
          {
            id: mpMyIdRef.current,
            name: playerNameRef.current,
            isHost: false,
            readyStatus: myReadyStatusRef.current,
            readyPercent: myReadyPctRef.current,
            readyMessage: myReadyMsgRef.current,
            appVersion: '1.7.0',
          },
        ];
        lobbyPlayersRef.current = v1Roster;
        setLobbyPlayers(v1Roster);
      }
      return;
    }

    if (msg.type === 'lobby_state') {
      if (!isHost) {
        lobbyPlayersRef.current = msg.players;
        setLobbyPlayers(msg.players);
        if (msg.selectedTrack) {
          handleGuestTrackSelected(msg.selectedTrack);
        }
      }
      return;
    }

    if (msg.type === 'select_track') {
      if (!isHost) {
        handleGuestTrackSelected(msg.track);
      }
      return;
    }

    if (msg.type === 'download_status') {
      if (isHost) {
        updateLobbyPlayers(
          (prev) =>
            prev.map((p) =>
              p.id === fromPeerId
                ? {
                    ...p,
                    readyStatus: msg.status,
                    readyPercent: msg.percent,
                    readyMessage: msg.message,
                  }
                : p
            ),
          true
        );
      } else {
        // Legacy v1 host sends download_status directly instead of lobby_state
        updateLobbyPlayers(
          (prev) => {
            const hasHost = prev.some((p) => p.id === 'host');
            if (!hasHost) {
              return [
                {
                  id: 'host',
                  name: 'Host',
                  isHost: true,
                  readyStatus: msg.status,
                  readyPercent: msg.percent,
                  readyMessage: msg.message,
                },
                ...prev,
              ];
            }
            return prev.map((p) =>
              p.id === 'host'
                ? {
                    ...p,
                    readyStatus: msg.status,
                    readyPercent: msg.percent,
                    readyMessage: msg.message,
                  }
                : p
            );
          },
          false
        );
      }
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

      const senderId = isHost ? fromPeerId : msg.playerId || 'host';
      if (senderId === mpMyIdRef.current) return;

      setOpponentsLive((prev) => {
        const idx = prev.findIndex((o) => o.id === senderId);
        if (idx === -1) {
          const rosterEntry = lobbyPlayersRef.current.find((p) => p.id === senderId);
          const fresh = createEmptyOpponent(
            senderId,
            rosterEntry?.name || 'Player',
            rosterEntry?.isHost ?? senderId === 'host'
          );
          return [...prev, verifyOpponentUpdate(fresh, msg, currentTrack)];
        }
        const next = [...prev];
        next[idx] = verifyOpponentUpdate(prev[idx], msg, currentTrack);
        return next;
      });

      if (isHost) {
        p2pRef.current?.broadcastExcept(fromPeerId, {
          ...msg,
          playerId: fromPeerId,
        });
      }
      return;
    }

    if (msg.type === 'return_lobby') {
      // Optional signal when host returns to lobby; guests stay connected
      return;
    }
  };

  const initHostRoster = () => {
    const initial: LobbyPlayerInfo[] = [
      {
        id: 'host',
        name: playerNameRef.current,
        isHost: true,
        readyStatus: 'idle',
        readyPercent: 0,
        readyMessage: '',
        appVersion: '1.7.0',
      },
    ];
    lobbyPlayersRef.current = initial;
    setLobbyPlayers(initial);
  };

  const createSession = () => {
    p2pRef.current?.destroy();
    lastHandledTrackNonceRef.current = '';
    const session = new P2PSession(playerName, {
      onStatusChange: (status, info) => {
        setMpStatus(status);
        setMpInfo(info || '');
      },
      onRoleResolved: (resolvedRole, myId) => {
        setMpRole(resolvedRole);
        setMpMyId(myId);
        if (resolvedRole === 'host') {
          initHostRoster();
        }
      },
      onMessage: handleIncomingP2P,
      onPeerJoined: (peerId) => {
        if (mpRoleRef.current !== 'host') return;
        updateLobbyPlayers(
          (prev) => {
            if (prev.some((p) => p.id === peerId)) return prev;
            return [
              ...prev,
              {
                id: peerId,
                name: 'Player',
                isHost: false,
                readyStatus: 'idle',
                readyPercent: 0,
                readyMessage: mpTrackRef.current ? 'Checking track...' : '',
              },
            ];
          },
          true
        );
      },
      onPeerLeft: (peerId, remainingCount) => {
        if (mpRoleRef.current !== 'host') return;
        updateLobbyPlayers((prev) => prev.filter((p) => p.id !== peerId), true);
        if (mpActiveRef.current) {
          setOpponentsLive((prev) =>
            prev.map((o) =>
              o.id === peerId ? { ...o, disconnected: true } : o
            )
          );
        } else if (remainingCount === 0) {
          setMpStatus(
            mpRoomCodeRef.current === 'QUICK-MATCH' ? 'searching' : 'waiting'
          );
          setMpInfo(
            `All other players left. Waiting for players (1/${MAX_LOBBY_PLAYERS})...`
          );
        }
      },
      onHostDisconnected: (reason) => {
        setMpStatus('error');
        setMpInfo(reason || 'Host closed the P2P lobby.');
        setLobbyPlayers([]);
        setMpActive(false);
        setView('multiplayer');
      },
    });
    p2pRef.current = session;
    return session;
  };

  const handleFindQuickMatch = async () => {
    setMpTrack(null);
    setMyReadyStatus('idle');
    setLobbyPlayers([]);
    const session = createSession();
    try {
      await session.findQuickMatch();
      setMpRoomCode('QUICK-MATCH');
    } catch {
      // handled by onStatusChange
    }
  };

  const handleHostRoom = async () => {
    setMpRole('host');
    setMpMyId('host');
    setMpTrack(null);
    setMyReadyStatus('idle');
    initHostRoster();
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
    setLobbyPlayers([]);
    const session = createSession();
    try {
      await session.joinRoom(code);
      setMpRoomCode(code.toUpperCase().trim());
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
    lobbyPlayersRef.current = [];
    setLobbyPlayers([]);
    setOpponentsLive([]);
    setMpActive(false);
    setMpStatus('disconnected');
    setMpInfo('');
    setMpRoomCode('');
    setMpTrack(null);
    lastHandledTrackNonceRef.current = '';
    setMyReadyStatus('idle');
  };

  const handleHostSelectSong = (
    song: SongEntry,
    difficulty: Difficulty,
    gameMode: GameMode = 'normal'
  ) => {
    if (!isValidYouTubeId(song.youtubeId)) return;
    const track: SelectedMatchTrack = {
      youtubeId: song.youtubeId,
      title: song.title,
      artist: song.artist,
      durationSec: song.durationSec,
      difficulty,
      gameMode,
      expectedNoteCount: song.beatmaps[difficulty]?.objects.length || 1,
      matchNonce: generateMatchNonce(),
    };
    mpTrackRef.current = track;
    setMpTrack(track);
    setMyReadyStatus('ready');
    setMyReadyPct(100);
    setMyReadyMsg('Ready');

    updateLobbyPlayers(
      (prev) =>
        prev.map((p) =>
          p.id === 'host'
            ? {
                ...p,
                name: playerNameRef.current,
                readyStatus: 'ready',
                readyPercent: 100,
                readyMessage: 'Ready',
              }
            : {
                ...p,
                readyStatus: 'idle',
                readyPercent: 0,
                readyMessage: 'Checking track...',
              }
        ),
      true
    );
    p2pRef.current?.send({ type: 'select_track', track });
  };

  const handleHostChangeDifficulty = (difficulty: Difficulty) => {
    const current = mpTrackRef.current;
    if (!current) return;
    const localSong = songsRef.current.find((s) => s.youtubeId === current.youtubeId);
    if (!localSong) return;
    handleHostSelectSong(localSong, difficulty, current.gameMode);
  };

  const handleHostChangeGameMode = (gameMode: GameMode) => {
    const current = mpTrackRef.current;
    if (!current) return;
    const localSong = songsRef.current.find((s) => s.youtubeId === current.youtubeId);
    if (!localSong) return;
    handleHostSelectSong(localSong, current.difficulty, gameMode);
  };

  const handleHostQuickImport = async (
    url: string,
    difficulty: Difficulty,
    gameMode: GameMode = 'normal'
  ) => {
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
      sendMyReady(mapped, p.percent, p.message, p.sizeText || '');
    };
    try {
      const song = await downloadAndAnalyzeYouTube(url, (p) => {
        mpDownloadSinkRef.current?.(p);
      });
      handleHostSelectSong(song, difficulty, gameMode);
    } catch (err) {
      sendMyReady('error', 0, err instanceof Error ? err.message : 'Download failed');
    } finally {
      mpDownloadSinkRef.current = null;
    }
  };

  const handleHostStartMatch = () => {
    const allReady =
      lobbyPlayersRef.current.length >= 2 &&
      lobbyPlayersRef.current.every((p) => p.readyStatus === 'ready');
    if (!mpTrack || !allReady) return;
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
      playerId: mpMyIdRef.current,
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

  const handlePlaySong = (
    song: SongEntry,
    difficulty: Difficulty,
    gameMode: GameMode = settings.gameMode === 'vibe' ? 'vibe' : 'normal'
  ) => {
    setMpActive(false);
    setDownloadProgress(IDLE_PROGRESS);
    setNewlyImportedSong(null);
    setActiveSongId(song.id);
    setActiveDifficulty(difficulty);
    setActiveGameMode(gameMode);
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
        playerId: mpMyIdRef.current,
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

  const isElectron = getPlatform() === 'electron';
  const isInRound = view === 'play' || countdownSeconds !== null;
  inRoundRef.current = isInRound;

  const myFriendCode = settings.friendCode || '';
  const savedFriends = settings.friends || [];

  const liveFriends: FriendLiveState[] = savedFriends.map((f) => ({
    ...f,
    status: friendStatusMap[f.friendCode] || 'offline',
  }));
  const onlineFriendsCount = liveFriends.filter((f) => f.status !== 'offline').length;

  useEffect(() => {
    if (!loaded || !myFriendCode) return;

    const mgr = new FriendsPresenceManager(myFriendCode, playerNameRef.current, savedFriends, {
      onStatusUpdate: (code, status, remoteName, remoteVer) => {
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
          if ((prev.friends || []).some((f) => f.friendCode === req.friendCode)) {
            return prev;
          }
          setIncomingRequests((cur) =>
            cur.some((r) => r.friendCode === req.friendCode) ? cur : [req, ...cur]
          );
          return prev;
        });
      },
      onFriendAccepted: (code, name, remoteVer) => {
        const now = Date.now();
        setSettings((prev) => {
          const list = prev.friends || [];
          const existing = list.find((f) => f.friendCode === code);
          if (existing) {
            return {
              ...prev,
              friends: list.map((f) =>
                f.friendCode === code
                  ? { ...f, name: name || f.name, appVersion: remoteVer || f.appVersion, lastOnlineAt: now }
                  : f
              ),
            };
          }
          return {
            ...prev,
            friends: [
              { friendCode: code, name, addedAt: now, lastOnlineAt: now, appVersion: remoteVer },
              ...list,
            ],
          };
        });
      },
      onLobbyInvite: (invite) => {
        if (inRoundRef.current) {
          setQueuedInvite(invite);
        } else {
          setActiveInvite(invite);
        }
      },
    });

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
      : mpStatus === 'connected' || mpStatus === 'waiting' || mpStatus === 'creating'
      ? 'in_lobby'
      : 'online';
    friendsMgrRef.current?.updateSelf(playerName, selfStatus);
  }, [playerName, isInRound, mpStatus]);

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
        friends: [{ friendCode: code, name: code, addedAt: Date.now() }, ...list],
      };
    });
    return (await friendsMgrRef.current?.sendFriendRequest(code)) ?? false;
  };

  const handleAcceptFriendRequest = async (req: IncomingFriendRequest) => {
    const now = Date.now();
    setIncomingRequests((prev) => prev.filter((r) => r.friendCode !== req.friendCode));
    setSettings((prev) => {
      const list = prev.friends || [];
      if (list.some((f) => f.friendCode === req.friendCode)) return prev;
      return {
        ...prev,
        friends: [
          {
            friendCode: req.friendCode,
            name: req.name,
            addedAt: now,
            lastOnlineAt: now,
            appVersion: req.appVersion,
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
    let targetRoom = mpRoomCodeRef.current;
    if (!targetRoom || targetRoom === 'QUICK-MATCH' || mpStatus === 'disconnected' || mpStatus === 'error') {
      setMpRole('host');
      setMpMyId('host');
      setMpTrack(null);
      setMyReadyStatus('idle');
      initHostRoster();
      const session = createSession();
      try {
        targetRoom = await session.hostRoom();
        setMpRoomCode(targetRoom);
        setView('multiplayer');
      } catch {
        return false;
      }
    }
    return (
      (await friendsMgrRef.current?.sendLobbyInvite(
        friendCode,
        targetRoom,
        mpTrackRef.current?.title,
        mpTrackRef.current?.gameMode
      )) ?? false
    );
  };

  const handleAcceptLobbyInvite = async (invite: IncomingLobbyInvite) => {
    setActiveInvite(null);
    setFriendsOpen(false);
    handleLeaveRoom();
    setView('multiplayer');
    await handleJoinRoom(invite.roomCode);
  };

  useEffect(() => {
    const isDarkTitlebar =
      view === 'play' ||
      (view === 'multiplayer' && mpStatus === 'searching');
    window.crazyPulseElectron?.setTitlebarDark?.(isDarkTitlebar);
  }, [view, mpStatus]);

  useEffect(() => {
    const bridge = window.crazyPulseElectron;
    if (!bridge) return;

    const unsubAvail = bridge.onUpdateAvailable?.((info) => {
      if (handledUpdateVersionRef.current === info.latestVersion) return;
      if (inRoundRef.current) {
        setQueuedUpdate(info);
      } else {
        setAvailableUpdate(info);
      }
    });

    const unsubProg = bridge.onUpdateProgress?.((prog) => {
      setUpdateProgress(prog);
    });

    return () => {
      unsubAvail?.();
      unsubProg?.();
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
      await window.crazyPulseElectron?.installUpdateNow?.(availableUpdate);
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
    window.crazyPulseElectron?.deferUpdateNextStart?.(target);
  };

  return (
    <div className={`app-root ${isElectron ? 'is-electron' : ''}`}>
      {isElectron && <div className="electron-drag-strip" />}
      {showIntro && <OpeningIntro onComplete={() => setShowIntro(false)} />}

      {view === 'menu' && (
        <MainMenuScreen
          songs={songs}
          playerName={playerName}
          onlineFriendsCount={onlineFriendsCount}
          pendingRequestsCount={incomingRequests.length}
          onOpenPlay={() => {
            setDownloadProgress(IDLE_PROGRESS);
            setView('library');
          }}
          onOpenMultiplayer={() => setView('multiplayer')}
          onOpenRanking={() => setView('ranking')}
          onOpenFriends={() => setFriendsOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}

      {view === 'multiplayer' && (
        <MultiplayerScreen
          playerName={playerName}
          myPlayerId={mpMyId}
          songs={songs}
          connectionStatus={mpStatus}
          connectionInfo={mpInfo}
          role={mpRole}
          roomCode={mpRoomCode}
          players={lobbyPlayers}
          selectedTrack={mpTrack}
          myReadyStatus={myReadyStatus}
          myReadyPercent={myReadyPct}
          myReadyMessage={myReadyMsg}
          myReadySizeText={myReadySizeText}
          countdownSeconds={countdownSeconds}
          onBackToMenu={() => setView('menu')}
          onFindQuickMatch={handleFindQuickMatch}
          onHostRoom={handleHostRoom}
          onJoinRoom={handleJoinRoom}
          onLeaveRoom={handleLeaveRoom}
          onHostSelectSong={handleHostSelectSong}
          onHostChangeDifficulty={handleHostChangeDifficulty}
          onHostChangeGameMode={handleHostChangeGameMode}
          onHostQuickImportUrl={handleHostQuickImport}
          onHostStartMatch={handleHostStartMatch}
          onlineFriendsCount={onlineFriendsCount}
          onOpenFriends={() => setFriendsOpen(true)}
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
        <GameplayScreen
          song={activeSong}
          difficulty={activeDifficulty}
          settings={{
            ...settings,
            gameMode: mpActive ? (mpTrack?.gameMode ?? 'normal') : activeGameMode,
          }}
          multiplayer={
            mpActive
              ? {
                  playerName,
                  opponents: opponentsLive,
                  onLiveHud: handleMultiplayerLiveHud,
                }
              : undefined
          }
          onOpenSettings={() => setSettingsOpen(true)}
          onFinish={handleFinishPlay}
          onExit={() => {
            if (mpActive) {
              setMpActive(false);
              p2pRef.current?.setInMatch(false);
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
          opponents={opponentsLive}
          onReturnToLobby={() => {
            setMpActive(false);
            p2pRef.current?.setInMatch(false);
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

      {availableUpdate && !isInRound && (
        <UpdateModal
          update={availableUpdate}
          progress={updateProgress}
          onInstallNow={handleInstallUpdateNow}
          onDeferNextStart={handleDeferUpdateNextStart}
        />
      )}

      {friendsOpen && (
        <FriendsModal
          myFriendCode={myFriendCode}
          friends={liveFriends}
          incomingRequests={incomingRequests}
          currentRoomCode={mpRoomCode}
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
    </div>
  );
};

export default App;
