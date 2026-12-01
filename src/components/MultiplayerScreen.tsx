import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Server,
  Users,
  Copy,
  Check,
  ShieldCheck,
  Play,
  Music2,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Plus,
  LogOut,
  RefreshCw,
  Trash2,
  Lock,
  Crown,
  Eye,
  MessageSquare,
  Send,
  Trophy,
  Flame,
  Sparkles,
  BookOpen,
  X,
  Zap,
  Globe,
  Monitor,
  Share2,
} from 'lucide-react';
import {
  DEFAULT_OFFICIAL_SERVER,
  DEFAULT_OFFICIAL_SERVER_ADDRESS,
  DEFAULT_OFFICIAL_SERVER_ID,
  DIFFICULTIES,
  DIFFICULTY_ORDER,
  Difficulty,
  SavedServerEntry,
  SongEntry,
  isOfficialServerAddress,
} from '../types/game';
import {
  DailyChallenge,
  FeaturedSong,
  MATCH_MODES,
  MATCH_MODE_ORDER,
  MatchMode,
  OnlinePlayerSummary,
  PeerReadyStatus,
  RecentMatchSummary,
  RoomReactionEvent,
  RoomState,
  RoomSummary,
  ServerChatMessage,
  ServerInfo,
  ServerPlayerProfile,
} from '../multiplayer/protocol';
import {
  ServerConnectionStatus,
  ServerPingResult,
  pingCrazyPulseServer,
} from '../multiplayer/serverClient';
import {
  canUseLocalTunnelHost,
  createCloudHostedServer,
  getLocalTunnelHostStatus,
  LocalHostStatus,
  startLocalTunnelHostServer,
  stopLocalTunnelHostServer,
  subscribeLocalTunnelHostProgress,
} from '../platform/bridge';
import { formatDuration } from '../storage/libraryStore';
import {
  DEFAULT_PALETTE,
  SongColorPalette,
  extractSongColorPalette,
} from '../utils/colorPalette';
import { WaveAmbientBackground } from './WaveAmbientBackground';
import serverHeroArtwork from '../assets/server-hero.webp';

interface MultiplayerScreenProps {
  playerName: string;
  myPlayerId: string;
  songs: SongEntry[];
  savedServers: SavedServerEntry[];
  connectionStatus: ServerConnectionStatus;
  connectionInfo: string;
  connectedAddress?: string;
  pingMs: number | null;
  myFriendCode?: string;
  onlineFriendsCount?: number;
  pendingFriendRequests?: number;
  onOpenFriends?: () => void;
  serverInfo: ServerInfo | null;
  myProfile: ServerPlayerProfile | null;
  rooms: RoomSummary[];
  onlinePlayers: OnlinePlayerSummary[];
  featuredSongs: FeaturedSong[];
  dailyChallenge: DailyChallenge | null;
  leaderboard: ServerPlayerProfile[];
  recentMatches: RecentMatchSummary[];
  lobbyChat: ServerChatMessage[];
  activeRoom: RoomState | null;
  roomReactions: RoomReactionEvent[];
  countdownSeconds: number | null;
  onBackToMenu: () => void;
  onAddSavedServer: (address: string, label?: string, password?: string) => void;
  onRemoveSavedServer: (id: string) => void;
  onConnectServer: (address: string, password?: string) => void;
  onDisconnectServer: () => void;
  onQuickJoinRoomCode: (code: string) => void;
  onQuickCreateRoom: () => void;
  onCreateRoom: (opts: {
    name: string;
    mode: MatchMode;
    isPrivate: boolean;
    maxPlayers: number;
    password?: string;
  }) => void;
  onJoinRoom: (roomIdOrCode: string, password?: string) => void;
  onLeaveRoom: () => void;
  onSetRoomMode: (mode: MatchMode) => void;
  onToggleSpectator: () => void;
  onHostSelectSong: (song: SongEntry, difficulty: Difficulty) => void;
  onHostQuickImportUrl: (url: string, difficulty: Difficulty) => void;
  onHostStartMatch: () => void;
  onSendChat: (scope: 'lobby' | 'room', text: string) => void;
  onSendReaction: (emote: string) => void;
  onPlayFeaturedSolo: (song: FeaturedSong) => void;
}

const ROOM_EMOTES = ['GG!', '🔥', '💜', '⚡', 'FC!', '👑'];

export const MultiplayerScreen: React.FC<MultiplayerScreenProps> = ({
  playerName,
  myPlayerId,
  songs,
  savedServers,
  connectionStatus,
  connectionInfo,
  connectedAddress = '',
  pingMs,
  myFriendCode = '',
  onlineFriendsCount = 0,
  pendingFriendRequests = 0,
  onOpenFriends,
  serverInfo,
  myProfile,
  rooms,
  onlinePlayers,
  featuredSongs,
  dailyChallenge,
  leaderboard,
  recentMatches,
  lobbyChat,
  activeRoom,
  roomReactions,
  countdownSeconds,
  onBackToMenu,
  onAddSavedServer,
  onRemoveSavedServer,
  onConnectServer,
  onDisconnectServer,
  onQuickJoinRoomCode,
  onQuickCreateRoom,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onSetRoomMode,
  onToggleSpectator,
  onHostSelectSong,
  onHostQuickImportUrl,
  onHostStartMatch,
  onSendChat,
  onSendReaction,
  onPlayFeaturedSolo,
}) => {
  // Server Browser State
  const [serverAddrInput, setServerAddrInput] = useState('');
  const [serverLabelInput, setServerLabelInput] = useState('');
  const [serverPassInput, setServerPassInput] = useState('');
  const [pings, setPings] = useState<Record<string, ServerPingResult>>({});
  const [refreshingPings, setRefreshingPings] = useState(false);
  const [hostDocsOpen, setHostDocsOpen] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState<string | null>(null);
  const [showConnectExtras, setShowConnectExtras] = useState(false);
  const hasLocalTunnel = canUseLocalTunnelHost();
  const [hostMode, setHostMode] = useState<'cloud' | 'local_tunnel'>('cloud');
  const [hostServerName, setHostServerName] = useState('');
  const [hostServerPass, setHostServerPass] = useState('');
  const [hostMaxPlayers, setHostMaxPlayers] = useState<number>(8);
  const [hostBusy, setHostBusy] = useState(false);
  const [hostError, setHostError] = useState('');
  const [hostedUrl, setHostedUrl] = useState<string | null>(null);
  const [localTunnelState, setLocalTunnelState] = useState<LocalHostStatus | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [browserRoomCode, setBrowserRoomCode] = useState('');

  // Connected Server Hub State
  const [hubTab, setHubTab] = useState<'rooms' | 'featured' | 'leaderboard' | 'chat'>('rooms');
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomMode, setNewRoomMode] = useState<MatchMode>('classic');
  const [newRoomPrivate, setNewRoomPrivate] = useState(false);
  const [newRoomMax, setNewRoomMax] = useState(8);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [lobbyChatInput, setLobbyChatInput] = useState('');

  // Room State
  const [copiedCode, setCopiedCode] = useState(false);
  const [hostDiff, setHostDiff] = useState<Difficulty>('normal');
  const [quickUrl, setQuickUrl] = useState('');
  const [roomChatInput, setRoomChatInput] = useState('');

  const isConnected = connectionStatus === 'connected' && Boolean(serverInfo);
  const isConnecting = connectionStatus === 'connecting';
  const isOfficialConnected = isOfficialServerAddress(connectedAddress);

  const refreshAllPings = async () => {
    if (savedServers.length === 0) return;
    setRefreshingPings(true);
    const results = await Promise.all(
      savedServers.map(async (s) => [s.id, await pingCrazyPulseServer(s.address)] as const)
    );
    const next: Record<string, ServerPingResult> = {};
    for (const [id, res] of results) next[id] = res;
    setPings(next);
    setRefreshingPings(false);
  };

  useEffect(() => {
    if (!isConnected && savedServers.length > 0) {
      refreshAllPings();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedServers.length, isConnected]);

  useEffect(() => {
    if (!hasLocalTunnel) return;
    getLocalTunnelHostStatus()
      .then((st) => {
        if (st) {
          setLocalTunnelState(st);
          if (st.running && st.serverAddress) setHostedUrl(st.serverAddress);
        }
      })
      .catch(() => {});
    return subscribeLocalTunnelHostProgress((st) => {
      setLocalTunnelState(st);
      if (st.running && st.serverAddress) setHostedUrl(st.serverAddress);
    });
  }, [hasLocalTunnel]);

  const handleOneClickHost = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (hostBusy) return;
    setHostBusy(true);
    setHostError('');
    const desiredName = hostServerName.trim() || `${playerName}'s Server`;
    try {
      if (hostMode === 'local_tunnel' && hasLocalTunnel) {
        const res = await startLocalTunnelHostServer({
          name: desiredName,
          password: hostServerPass.trim(),
          maxPlayersPerRoom: hostMaxPlayers,
        });
        if (!res.serverAddress) {
          throw new Error('Tunnel-Adresse konnte nicht erstellt werden.');
        }
        setHostedUrl(res.serverAddress);
        onAddSavedServer(res.serverAddress, desiredName, hostServerPass.trim() || undefined);
        onConnectServer(res.serverAddress, hostServerPass.trim());
      } else {
        const res = await createCloudHostedServer({
          name: desiredName,
          password: hostServerPass.trim(),
          maxPlayersPerRoom: hostMaxPlayers,
        });
        setHostedUrl(res.serverAddress);
        onAddSavedServer(res.serverAddress, desiredName, hostServerPass.trim() || undefined);
        onConnectServer(res.serverAddress, hostServerPass.trim());
      }
    } catch (err) {
      setHostError(err instanceof Error ? err.message : 'Server konnte nicht gestartet werden.');
    } finally {
      setHostBusy(false);
    }
  };

  const handleStopLocalTunnel = async () => {
    setHostBusy(true);
    try {
      await stopLocalTunnelHostServer();
      setHostedUrl(null);
    } finally {
      setHostBusy(false);
    }
  };

  const handleCopyFullInvite = async () => {
    if (!activeRoom) return;
    const addr = isOfficialConnected
      ? 'CrazyPulse Official'
      : connectedAddress || 'CrazyPulse Server';
    const text = `CrazyPulse Multiplayer\nServer: ${addr}\nRaum-Code: ${activeRoom.code}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleCopyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedSnippet(key);
      setTimeout(() => setCopiedSnippet(null), 1800);
    } catch {
      // ignore
    }
  };

  const handleAddAndSaveServer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverAddrInput.trim()) return;
    onAddSavedServer(
      serverAddrInput.trim(),
      serverLabelInput.trim() || undefined,
      serverPassInput.trim() || undefined
    );
    setServerAddrInput('');
    setServerLabelInput('');
    setServerPassInput('');
  };

  const handleDirectConnect = () => {
    if (!serverAddrInput.trim() || isConnecting) return;
    onConnectServer(serverAddrInput.trim(), serverPassInput.trim());
  };

  const handleCreateRoomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateRoom({
      name: newRoomName.trim() || `${playerName}'s Room`,
      mode: newRoomMode,
      isPrivate: newRoomPrivate,
      maxPlayers: newRoomMax,
    });
    setNewRoomName('');
  };

  const handleJoinCodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCodeInput.trim()) return;
    onJoinRoom(joinCodeInput.trim());
    setJoinCodeInput('');
  };

  const handleQuickImport = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickUrl.trim()) return;
    onHostQuickImportUrl(quickUrl.trim(), hostDiff);
    setQuickUrl('');
  };

  const handleCopyRoomCode = async () => {
    if (!activeRoom) return;
    try {
      await navigator.clipboard.writeText(activeRoom.code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // ignore
    }
  };

  const renderStatusPill = (status: PeerReadyStatus, pct: number, msg: string, spectator: boolean) => {
    if (spectator) {
      return (
        <span className="mp-status-pill is-spec">
          <Eye size={13} /> Spectating
        </span>
      );
    }
    if (status === 'ready') {
      return (
        <span className="mp-status-pill is-ready">
          <CheckCircle2 size={14} /> Ready
        </span>
      );
    }
    if (status === 'fetching' || status === 'downloading' || status === 'analyzing') {
      return (
        <span className="mp-status-pill is-busy">
          <Loader2 size={14} className="spin" /> {msg || `${status} ${pct}%`}
        </span>
      );
    }
    if (status === 'error') {
      return (
        <span className="mp-status-pill is-error">
          <AlertCircle size={14} /> {msg || 'Download failed'}
        </span>
      );
    }
    return <span className="mp-status-pill">Waiting for track</span>;
  };

  const isHost = Boolean(activeRoom && activeRoom.hostPlayerId === myPlayerId);
  const myMember = activeRoom?.members.find((m) => m.playerId === myPlayerId);
  const activeMembers = activeRoom?.members.filter((m) => !m.spectator) || [];
  const allActiveReady =
    Boolean(activeRoom?.selectedTrack) &&
    activeMembers.length > 0 &&
    activeMembers.every((m) => m.readyStatus === 'ready');

  const selectedRoomSong = activeRoom?.selectedTrack
    ? songs.find((s) => s.youtubeId === activeRoom.selectedTrack?.youtubeId) || null
    : null;

  const [roomPalette, setRoomPalette] = useState<SongColorPalette>(DEFAULT_PALETTE);

  useEffect(() => {
    const track = activeRoom?.selectedTrack;
    if (!track) {
      setRoomPalette(DEFAULT_PALETTE);
      return;
    }
    let cancelled = false;
    extractSongColorPalette({
      id: selectedRoomSong?.id || track.youtubeId,
      title: track.title,
      thumbnailUrl: selectedRoomSong?.thumbnailUrl,
      videoUrl: selectedRoomSong?.videoUrl,
    }).then((next) => {
      if (!cancelled) setRoomPalette(next);
    });
    return () => {
      cancelled = true;
    };
  }, [
    activeRoom?.selectedTrack?.youtubeId,
    selectedRoomSong?.id,
    selectedRoomSong?.thumbnailUrl,
    selectedRoomSong?.videoUrl,
  ]);

  void countdownSeconds;

  return (
    <div className={`mp-screen ${!isConnected ? 'is-server-browser' : ''}`}>
      {!isConnected ? (
        <div className="srv-screen-backdrop" aria-hidden="true">
          <img src={serverHeroArtwork} alt="" className="srv-screen-bg" />
          <div className="srv-screen-wash" />
        </div>
      ) : (
        <WaveAmbientBackground
          palette={roomPalette}
          tone="light"
          thumbnailUrl={selectedRoomSong?.thumbnailUrl}
        />
      )}

      {/* Header */}
      <header className="light-topbar">
        <button className="btn btn-light-ghost" onClick={onBackToMenu}>
          <ArrowLeft size={16} />
          <span>Menu</span>
        </button>

        <div className="topbar-page-title">
          <Server size={18} />
          <span>
            {activeRoom
              ? `${activeRoom.name} (${activeRoom.code})`
              : isConnected && serverInfo
              ? serverInfo.name
              : 'Multiplayer'}
          </span>
        </div>

        <div className="topbar-spacer" />

        {!isConnected && (
          <button
            className="btn btn-violet"
            onClick={() => setHostDocsOpen(true)}
          >
            <Zap size={15} />
            <span>1-Klick Server hosten</span>
          </button>
        )}

        {isConnected && (
          <div
            className="mp-security-badge"
            title="100% Server-Authoritative WebSocket rooms, anti-cheat & leaderboards"
          >
            <ShieldCheck size={15} />
            <span>{pingMs !== null ? `Online · ${pingMs} ms` : 'Online'}</span>
          </div>
        )}

        {activeRoom && (
          <button className="btn btn-light-secondary" onClick={onLeaveRoom}>
            <LogOut size={15} />
            <span>Leave Room</span>
          </button>
        )}

        {isConnected && !activeRoom && (
          <button className="btn btn-light-secondary" onClick={onDisconnectServer}>
            <LogOut size={15} />
            <span>Disconnect</span>
          </button>
        )}
      </header>

      {/* =========================================================
          STATE 1: SERVER BROWSER (Not connected)
         ========================================================= */}
      {!isConnected && (
        <main className="srv-browser-body is-clean">
          <div className="srv-browser-column">
            <div className="srv-browser-intro">
              <h1>Multiplayer</h1>
              <p>Raumcode eingeben, mit Freunden spielen oder eigenen sicheren Server hosten.</p>
            </div>

            {/* Clean All-in-One Multiplayer Card */}
            <section className="srv-connect-card is-minimal">
              {/* 1. Raumcode & Freunde */}
              <div className="mp-hub-block">
                <div className="mp-hub-block-head">
                  <span className="section-label-light">RAUM &amp; FREUNDE</span>
                  {myFriendCode && (
                    <button
                      type="button"
                      className="mp-friend-code-chip"
                      onClick={() => handleCopyText('my-fc', myFriendCode)}
                      title="Deinen Freundescode kopieren"
                    >
                      <span>Dein Code: {myFriendCode}</span>
                      {copiedSnippet === 'my-fc' ? <Check size={12} /> : <Copy size={12} />}
                    </button>
                  )}
                </div>

                <div className="mp-room-quick-bar">
                  <form
                    className="srv-code-join-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (browserRoomCode.trim().length < 4 || isConnecting) return;
                      onQuickJoinRoomCode(browserRoomCode.trim());
                    }}
                  >
                    <input
                      type="text"
                      placeholder="Raumcode (XXX-XXX)"
                      maxLength={8}
                      value={browserRoomCode}
                      onChange={(e) => setBrowserRoomCode(e.target.value.toUpperCase())}
                      disabled={isConnecting}
                    />
                    <button
                      type="submit"
                      className="btn btn-violet"
                      disabled={isConnecting || browserRoomCode.trim().length < 4}
                    >
                      Raum joinen
                    </button>
                  </form>
                  <button
                    type="button"
                    className="btn btn-light-secondary"
                    onClick={onQuickCreateRoom}
                    disabled={isConnecting}
                  >
                    <Plus size={15} /> Raum hosten
                  </button>
                  {onOpenFriends && (
                    <button
                      type="button"
                      className="btn btn-light-secondary"
                      onClick={onOpenFriends}
                      title="Freunde hosten, einladen oder per Freundescode beitreten"
                    >
                      <Users size={15} />
                      <span>Freunde ({onlineFriendsCount})</span>
                      {pendingFriendRequests > 0 && (
                        <span className="mp-inline-badge">{pendingFriendRequests}</span>
                      )}
                    </button>
                  )}
                </div>
              </div>

              <div className="mp-hub-divider" />

              {/* 2. Server joinen & hosten */}
              <div className="mp-hub-block">
                <div className="mp-hub-block-head">
                  <span className="section-label-light">SERVER JOINEN &amp; HOSTEN</span>
                  <button
                    type="button"
                    className="mp-inline-host-link"
                    onClick={() => setHostDocsOpen(true)}
                  >
                    <Zap size={12} /> 1-Klick Server hosten
                  </button>
                </div>

                <form className="srv-add-form" onSubmit={handleAddAndSaveServer}>
                  <div className="srv-add-row">
                    <input
                      type="text"
                      placeholder="Server-Adresse (z. B. https://... oder localhost:7331)"
                      value={serverAddrInput}
                      onChange={(e) => setServerAddrInput(e.target.value)}
                      disabled={isConnecting}
                    />
                    <button
                      type="button"
                      className="btn btn-violet"
                      onClick={handleDirectConnect}
                      disabled={isConnecting || !serverAddrInput.trim()}
                    >
                      {isConnecting ? (
                        <>
                          <Loader2 size={15} className="spin" /> Verbinden...
                        </>
                      ) : (
                        <>
                          <Play size={15} fill="currentColor" /> Server joinen
                        </>
                      )}
                    </button>
                    <button
                      type="submit"
                      className="btn btn-light-secondary"
                      disabled={isConnecting || !serverAddrInput.trim()}
                      title="Server in Liste speichern"
                    >
                      <Plus size={15} /> Speichern
                    </button>
                  </div>

                  <div className="srv-connect-subbar">
                    <button
                      type="button"
                      className={`srv-extras-toggle ${showConnectExtras ? 'active' : ''}`}
                      onClick={() => setShowConnectExtras((v) => !v)}
                    >
                      <Lock size={12} />
                      <span>{showConnectExtras ? 'Name & Passwort ausblenden' : 'Name & Passwort (optional)'}</span>
                    </button>
                  </div>

                  {showConnectExtras && (
                    <div className="srv-extras-row">
                      <input
                        type="text"
                        className="srv-short-input"
                        placeholder="Server-Name (optional)"
                        maxLength={32}
                        value={serverLabelInput}
                        onChange={(e) => setServerLabelInput(e.target.value)}
                        disabled={isConnecting}
                      />
                      <input
                        type="password"
                        className="srv-short-input"
                        placeholder="Passwort (falls nötig)"
                        value={serverPassInput}
                        onChange={(e) => setServerPassInput(e.target.value)}
                        disabled={isConnecting}
                      />
                    </div>
                  )}
                </form>
              </div>

              {connectionStatus === 'error' && connectionInfo && (
                <div className="mp-error-banner">
                  <AlertCircle size={16} />
                  <span>{connectionInfo}</span>
                </div>
              )}
            </section>

            {/* Saved Servers List */}
            <section className="srv-list-section">
              <div className="srv-list-header">
                <span className="section-label-light">
                  GESPEICHERTE SERVER ({savedServers.length})
                </span>
                <div className="srv-list-actions">
                  {!savedServers.some(
                    (s) =>
                      s.id === DEFAULT_OFFICIAL_SERVER_ID ||
                      s.address.toLowerCase() === DEFAULT_OFFICIAL_SERVER_ADDRESS.toLowerCase()
                  ) && (
                    <button
                      className="btn btn-light-ghost"
                      onClick={() =>
                        onAddSavedServer(
                          DEFAULT_OFFICIAL_SERVER.address,
                          DEFAULT_OFFICIAL_SERVER.label
                        )
                      }
                    >
                      <Plus size={14} /> Official
                    </button>
                  )}
                  <button
                    className="btn btn-light-ghost"
                    onClick={() => onAddSavedServer('localhost:7331', 'Local CrazyPulse Server')}
                  >
                    <Plus size={14} /> Localhost
                  </button>
                  <button
                    className="btn btn-light-ghost"
                    onClick={refreshAllPings}
                    disabled={refreshingPings || savedServers.length === 0}
                  >
                    <RefreshCw size={14} className={refreshingPings ? 'spin' : ''} /> Aktualisieren
                  </button>
                </div>
              </div>

              {savedServers.length === 0 ? (
                <div className="srv-empty-row">
                  <Server size={18} />
                  <div>
                    <strong>Noch keine Server gespeichert</strong>
                    <span>Adresse oben eingeben oder über „+ Localhost“ lokal testen.</span>
                  </div>
                </div>
              ) : (
              <div className="srv-cards-grid">
                {savedServers.map((srv) => {
                  const status = pings[srv.id];
                  const info = status?.info;
                  const online = Boolean(status?.online && info);
                  const isOfficialSrv =
                    srv.id === DEFAULT_OFFICIAL_SERVER_ID ||
                    isOfficialServerAddress(srv.address);
                  return (
                    <div
                      key={srv.id}
                      className="srv-card"
                      style={
                        info?.accentColor
                          ? { borderLeftColor: info.accentColor }
                          : undefined
                      }
                    >
                      <div className="srv-card-icon-wrap">
                        {online && info?.resolvedIconUrl ? (
                          <img
                            src={info.resolvedIconUrl}
                            alt={info.name}
                            className="srv-card-icon"
                          />
                        ) : (
                          <div className="srv-card-icon-fallback">
                            <Server size={24} />
                          </div>
                        )}
                        <span className={`srv-dot ${online ? 'is-online' : 'is-offline'}`} />
                      </div>

                      <div className="srv-card-main">
                        <div className="srv-card-title-row">
                          <h3>
                            {info?.name ||
                              srv.label ||
                              (isOfficialSrv ? 'CrazyPulse Official' : srv.address)}
                          </h3>
                          {info?.passwordRequired && (
                            <span className="srv-lock-tag" title="Password required">
                              <Lock size={12} /> Private
                            </span>
                          )}
                          {online && (
                            <span className="srv-ping-pill">{status.pingMs} ms</span>
                          )}
                        </div>
                        <p className="srv-card-motd">
                          {online
                            ? info?.motd
                            : status?.error || 'Click Refresh or Join to connect'}
                        </p>
                        <div className="srv-card-meta">
                          <span>
                            {isOfficialSrv ? 'Offizieller Cloud-Server' : srv.address}
                          </span>
                          {online && info && (
                            <>
                              <span>·</span>
                              <span>
                                {info.playersOnline}/{info.maxPlayers} players
                              </span>
                              <span>·</span>
                              <span>{info.activeRooms} rooms</span>
                              <span>·</span>
                              <span>v{info.version}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="srv-card-actions">
                        <button
                          className="btn btn-violet"
                          disabled={isConnecting}
                          onClick={() => onConnectServer(srv.address, srv.password || '')}
                        >
                          Join
                        </button>
                        <button
                          className="icon-btn-sm danger"
                          title="Remove server"
                          onClick={() => onRemoveSavedServer(srv.id)}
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
          </div>
        </main>
      )}

      {/* =========================================================
          STATE 2: CONNECTED SERVER HUB (Not inside a room yet)
         ========================================================= */}
      {isConnected && serverInfo && !activeRoom && (
        <main className="srv-hub-body">
          {/* Server Identity Banner with Custom Icon */}
          <section
            className="srv-banner-card"
            style={{ borderColor: `${serverInfo.accentColor}44` }}
          >
            <div className="srv-banner-left">
              {serverInfo.resolvedIconUrl ? (
                <img
                  src={serverInfo.resolvedIconUrl}
                  alt={serverInfo.name}
                  className="srv-banner-icon"
                  style={{ borderColor: serverInfo.accentColor }}
                />
              ) : (
                <div className="srv-banner-icon srv-card-icon-fallback">
                  <Server size={28} />
                </div>
              )}
              <div>
                <div className="srv-banner-title-row">
                  <h2>{serverInfo.name}</h2>
                  <span className="srv-online-chip">
                    <span className="online-dot" /> {serverInfo.playersOnline}/
                    {serverInfo.maxPlayers} online
                  </span>
                  {connectedAddress && !isOfficialConnected && (
                    <button
                      type="button"
                      className="srv-share-pill"
                      onClick={() => handleCopyText('hub-addr', connectedAddress)}
                      title="Sichere Server-Adresse kopieren"
                    >
                      <ShieldCheck size={13} />
                      <span>{connectedAddress.replace(/^https?:\/\//i, '')}</span>
                      {copiedSnippet === 'hub-addr' ? <Check size={12} /> : <Copy size={12} />}
                    </button>
                  )}
                </div>
                <p className="srv-banner-motd">{serverInfo.motd}</p>
              </div>
            </div>

            {myProfile && (
              <div className="srv-my-profile-box">
                <div className="srv-profile-rating">
                  <Crown size={15} />
                  <strong>{myProfile.rating} RP</strong>
                </div>
                <div className="srv-profile-stats">
                  <span>
                    {myProfile.wins}W / {myProfile.losses}L
                  </span>
                  {myProfile.streak >= 2 && (
                    <span className="streak-pill">
                      <Flame size={11} /> {myProfile.streak}
                    </span>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Hub Navigation Tabs */}
          <div className="srv-hub-tabs">
            <button
              className={`srv-hub-tab ${hubTab === 'rooms' ? 'active' : ''}`}
              onClick={() => setHubTab('rooms')}
            >
              <Users size={15} /> Rooms ({rooms.length})
            </button>
            <button
              className={`srv-hub-tab ${hubTab === 'featured' ? 'active' : ''}`}
              onClick={() => setHubTab('featured')}
            >
              <Sparkles size={15} /> Featured &amp; Daily
            </button>
            <button
              className={`srv-hub-tab ${hubTab === 'leaderboard' ? 'active' : ''}`}
              onClick={() => setHubTab('leaderboard')}
            >
              <Trophy size={15} /> Leaderboard
            </button>
            <button
              className={`srv-hub-tab ${hubTab === 'chat' ? 'active' : ''}`}
              onClick={() => setHubTab('chat')}
            >
              <MessageSquare size={15} /> Server Chat ({lobbyChat.length})
            </button>
          </div>

          {connectionInfo && !connectionInfo.startsWith('Connected to ') && (
            <div className="mp-error-banner">
              <AlertCircle size={15} /> <span>{connectionInfo}</span>
            </div>
          )}

          {/* TAB 1: ROOMS */}
          {hubTab === 'rooms' && (
            <div className="srv-rooms-layout">
              {/* Left: Public Room List + Join By Code */}
              <section className="srv-panel">
                <div className="srv-panel-head">
                  <h3>Open Server Rooms</h3>
                  <form className="srv-code-join-form" onSubmit={handleJoinCodeSubmit}>
                    <input
                      type="text"
                      placeholder="Raumcode (XXX-XXX)"
                      maxLength={8}
                      value={joinCodeInput}
                      onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                    />
                    <button
                      type="submit"
                      className="btn btn-light-secondary"
                      disabled={joinCodeInput.trim().length < 4}
                    >
                      Code beitreten
                    </button>
                  </form>
                </div>

                {rooms.length === 0 ? (
                  <div className="srv-panel-empty">
                    <Users size={30} strokeWidth={1.5} />
                    <p>No open rooms yet. Create one on the right to start playing!</p>
                  </div>
                ) : (
                  <div className="srv-room-list">
                    {rooms.map((room) => {
                      const modeMeta = MATCH_MODES[room.mode] || MATCH_MODES.classic;
                      return (
                        <div key={room.id} className="srv-room-row">
                          <div className="srv-room-info">
                            <div className="srv-room-title">
                              <strong>{room.name}</strong>
                              <span
                                className="mode-chip"
                                style={{
                                  background: `${modeMeta.color}18`,
                                  color: modeMeta.color,
                                }}
                              >
                                {modeMeta.shortLabel}
                              </span>
                              {room.status === 'playing' && (
                                <span className="srv-live-tag">IN MATCH</span>
                              )}
                            </div>
                            <div className="srv-room-sub">
                              <span>Host: {room.hostName}</span>
                              <span>·</span>
                              <span>
                                {room.playerCount}/{room.maxPlayers} players
                              </span>
                              {room.trackTitle && (
                                <>
                                  <span>·</span>
                                  <span>{room.trackTitle}</span>
                                </>
                              )}
                            </div>
                          </div>
                          <button
                            className="btn btn-violet"
                            disabled={room.playerCount >= room.maxPlayers}
                            onClick={() => onJoinRoom(room.id)}
                          >
                            {room.status === 'playing' ? 'Spectate' : 'Join'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {onlinePlayers.length > 0 && (
                  <div className="srv-online-strip">
                    <span className="section-label-light">
                      ONLINE ({onlinePlayers.length})
                    </span>
                    <div className="srv-online-chips">
                      {onlinePlayers.slice(0, 16).map((p) => (
                        <span key={p.id} className="srv-player-chip">
                          {p.name} <small>{p.rating}</small>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </section>

              {/* Right: Create Server Room */}
              <section className="srv-panel srv-create-room-panel">
                <h3>Create Server Room</h3>
                <form className="srv-create-form" onSubmit={handleCreateRoomSubmit}>
                  <label className="srv-field">
                    <span>Room Name</span>
                    <input
                      type="text"
                      maxLength={40}
                      placeholder={`${playerName}'s Room`}
                      value={newRoomName}
                      onChange={(e) => setNewRoomName(e.target.value)}
                    />
                  </label>

                  <div className="srv-field">
                    <span>Match Mode</span>
                    <div className="srv-mode-grid">
                      {MATCH_MODE_ORDER.map((m) => {
                        const meta = MATCH_MODES[m];
                        return (
                          <button
                            type="button"
                            key={m}
                            className={`srv-mode-btn ${newRoomMode === m ? 'active' : ''}`}
                            style={
                              newRoomMode === m
                                ? { borderColor: meta.color, color: meta.color }
                                : undefined
                            }
                            onClick={() => setNewRoomMode(m)}
                          >
                            <strong>{meta.label}</strong>
                            <small>{meta.description}</small>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="srv-create-row">
                    <div className="srv-field">
                      <span>Max Players (2–{serverInfo.maxPlayersPerRoom})</span>
                      <div className="host-max-row">
                        <div className="host-max-pills">
                          {[2, 5, 8, 16]
                            .filter((n) => n <= serverInfo.maxPlayersPerRoom)
                            .map((n) => (
                              <button
                                key={n}
                                type="button"
                                className={`host-max-pill ${newRoomMax === n ? 'active' : ''}`}
                                onClick={() => setNewRoomMax(n)}
                              >
                                {n}
                              </button>
                            ))}
                        </div>
                        <input
                          type="number"
                          min={2}
                          max={serverInfo.maxPlayersPerRoom}
                          value={newRoomMax}
                          onChange={(e) =>
                            setNewRoomMax(
                              Math.max(
                                2,
                                Math.min(serverInfo.maxPlayersPerRoom, Number(e.target.value) || 2)
                              )
                            )
                          }
                        />
                      </div>
                    </div>
                    <label className="srv-check-field">
                      <input
                        type="checkbox"
                        checked={newRoomPrivate}
                        onChange={(e) => setNewRoomPrivate(e.target.checked)}
                      />
                      <span>Private (code only)</span>
                    </label>
                  </div>

                  <button type="submit" className="btn btn-violet mp-full-btn">
                    <Plus size={16} /> Create Room
                  </button>
                </form>
              </section>
            </div>
          )}

          {/* TAB 2: FEATURED & DAILY CHALLENGE */}
          {hubTab === 'featured' && (
            <div className="srv-featured-layout">
              {dailyChallenge && (
                <section className="srv-daily-card">
                  <div className="srv-daily-left">
                    <span className="srv-daily-eyebrow">
                      <Zap size={13} /> {dailyChallenge.bonusLabel} · {dailyChallenge.dateKey}
                    </span>
                    <h3>{dailyChallenge.title}</h3>
                    <p>
                      {dailyChallenge.artist} · {DIFFICULTIES[dailyChallenge.difficulty].label}
                    </p>
                  </div>
                  <div className="srv-daily-actions">
                    <button
                      className="btn btn-violet"
                      onClick={() => onPlayFeaturedSolo(dailyChallenge)}
                    >
                      <Play size={16} fill="currentColor" /> Download &amp; Play Solo
                    </button>
                  </div>
                </section>
              )}

              <section className="srv-panel">
                <h3>Server Featured Song Pool</h3>
                {featuredSongs.length === 0 ? (
                  <div className="srv-panel-empty">
                    <Music2 size={28} />
                    <p>
                      This server hasn&apos;t added featured tracks yet. Server admins can add them
                      in <code>config.json</code> or via the Web Admin Panel!
                    </p>
                  </div>
                ) : (
                  <div className="srv-featured-grid">
                    {featuredSongs.map((fs) => (
                      <div key={fs.youtubeId} className="srv-featured-tile">
                        <div>
                          <span
                            className="diff-pill"
                            style={{
                              borderColor: DIFFICULTIES[fs.difficulty].color,
                              color: DIFFICULTIES[fs.difficulty].color,
                            }}
                          >
                            {DIFFICULTIES[fs.difficulty].label}
                          </span>
                          <h4>{fs.title}</h4>
                          <p>{fs.artist}</p>
                        </div>
                        <button
                          className="btn btn-light-secondary"
                          onClick={() => onPlayFeaturedSolo(fs)}
                        >
                          <Play size={14} fill="currentColor" /> Play
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 3: LEADERBOARD */}
          {hubTab === 'leaderboard' && (
            <div className="srv-rooms-layout">
              <section className="srv-panel">
                <h3>Server Pulse Rating Top Players</h3>
                {leaderboard.length === 0 ? (
                  <div className="srv-panel-empty">
                    <Trophy size={28} />
                    <p>No ranked plays recorded on this server yet.</p>
                  </div>
                ) : (
                  <div className="ranking-rows">
                    {leaderboard.map((p, idx) => (
                      <div key={p.id} className="ranking-row">
                        <div className="rank-pos">#{idx + 1}</div>
                        <div className="ranking-row-info">
                          <div className="ranking-song-title">
                            {p.name}
                            {p.streak >= 2 && (
                              <span className="streak-pill">
                                <Flame size={11} /> {p.streak}
                              </span>
                            )}
                          </div>
                          <div className="ranking-song-sub">
                            <span>
                              {p.wins}W / {p.losses}L
                            </span>
                            <span>·</span>
                            <span>Avg {p.avgAccuracy.toFixed(1)}%</span>
                            {p.badges.length > 0 && (
                              <>
                                <span>·</span>
                                <span>{p.badges.slice(0, 2).join(', ')}</span>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="ranking-row-score">
                          <strong>{p.rating} RP</strong>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="srv-panel">
                <h3>Recent Server Matches</h3>
                {recentMatches.length === 0 ? (
                  <div className="srv-panel-empty">
                    <Music2 size={28} />
                    <p>Completed multiplayer matches will appear here.</p>
                  </div>
                ) : (
                  <div className="ranking-rows">
                    {recentMatches.slice(0, 12).map((m) => (
                      <div key={m.id} className="ranking-row">
                        <div className="ranking-row-info">
                          <div className="ranking-song-title">{m.trackTitle}</div>
                          <div className="ranking-song-sub">
                            <span>{MATCH_MODES[m.mode]?.shortLabel || m.mode}</span>
                            <span>·</span>
                            <span>{m.playerCount} players</span>
                          </div>
                        </div>
                        <div className="ranking-row-score">
                          <strong>{m.winnerName}</strong>
                          <span className="rank-chip">{m.winnerScore.toLocaleString()}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 4: SERVER LIVE CHAT */}
          {hubTab === 'chat' && (
            <section className="srv-panel srv-chat-panel">
              <h3>Server-Wide Live Chat</h3>
              <div className="srv-chat-messages">
                {lobbyChat.length === 0 ? (
                  <div className="srv-panel-empty">
                    <MessageSquare size={26} />
                    <p>Say hello to everyone online on {serverInfo.name}!</p>
                  </div>
                ) : (
                  lobbyChat.map((m) => (
                    <div key={m.id} className="srv-chat-line">
                      <strong>{m.playerName}:</strong> <span>{m.text}</span>
                    </div>
                  ))
                )}
              </div>
              <form
                className="srv-chat-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!lobbyChatInput.trim()) return;
                  onSendChat('lobby', lobbyChatInput.trim());
                  setLobbyChatInput('');
                }}
              >
                <input
                  type="text"
                  maxLength={220}
                  placeholder="Write a message to the server lobby..."
                  value={lobbyChatInput}
                  onChange={(e) => setLobbyChatInput(e.target.value)}
                />
                <button type="submit" className="btn btn-violet" disabled={!lobbyChatInput.trim()}>
                  <Send size={15} /> Send
                </button>
              </form>
            </section>
          )}
        </main>
      )}

      {/* =========================================================
          STATE 3: INSIDE A SERVER ROOM (2–8 Players + Spectators)
         ========================================================= */}
      {isConnected && activeRoom && (
        <main className="mp-lobby-body">
          {/* Room Meta Strip */}
          <section className="srv-room-banner">
            <div className="srv-room-banner-left">
              <button
                className="srv-code-pill"
                onClick={handleCopyRoomCode}
                title="Raum-Code kopieren"
              >
                <span>CODE: {activeRoom.code}</span>
                {copiedCode ? <Check size={13} /> : <Copy size={13} />}
              </button>
              {connectedAddress && !isOfficialConnected && (
                <button
                  type="button"
                  className="srv-copy-invite-btn"
                  onClick={handleCopyFullInvite}
                  title="Server-Adresse und Raum-Code zusammen kopieren"
                >
                  {copiedInvite ? <Check size={13} /> : <Share2 size={13} />}
                  <span>{copiedInvite ? 'Einladung kopiert!' : 'Server + Code kopieren'}</span>
                </button>
              )}
              <span
                className="mode-chip"
                style={{
                  background: `${MATCH_MODES[activeRoom.mode].color}1a`,
                  color: MATCH_MODES[activeRoom.mode].color,
                }}
              >
                {MATCH_MODES[activeRoom.mode].label}
              </span>
              <span className="srv-room-count">
                {activeRoom.members.length}/{activeRoom.maxPlayers} in room
              </span>
            </div>

            <div className="srv-room-banner-right">
              {isHost && (
                <div className="srv-mode-switcher">
                  {MATCH_MODE_ORDER.map((m) => (
                    <button
                      key={m}
                      className={`srv-mini-mode ${activeRoom.mode === m ? 'active' : ''}`}
                      onClick={() => onSetRoomMode(m)}
                    >
                      {MATCH_MODES[m].shortLabel}
                    </button>
                  ))}
                </div>
              )}
              <button
                className={`btn btn-light-secondary ${myMember?.spectator ? 'is-spec-btn' : ''}`}
                onClick={onToggleSpectator}
              >
                <Eye size={14} />
                <span>{myMember?.spectator ? 'Join as Player' : 'Spectate'}</span>
              </button>
            </div>
          </section>

          {/* Multi-Player Roster Grid (up to 8 players) */}
          <section className="srv-roster-grid">
            {activeRoom.members.map((m) => (
              <div
                key={m.playerId}
                className={`mp-player-card ${m.playerId === myPlayerId ? 'is-me-card' : ''}`}
              >
                <div className="mp-player-info">
                  <div className="mp-player-name">
                    {m.isHost && <Crown size={14} className="host-crown" />}
                    <span>{m.name}</span>
                    <span className="mp-role-tag">{m.rating} RP</span>
                    {m.playerId === myPlayerId && <span className="mp-role-tag">YOU</span>}
                  </div>
                  {renderStatusPill(m.readyStatus, m.readyPercent, m.readyMessage, m.spectator)}
                  {!m.spectator &&
                    (m.readyStatus === 'fetching' ||
                      m.readyStatus === 'downloading' ||
                      m.readyStatus === 'analyzing') && (
                      <div className="mp-mini-progress">
                        <div style={{ width: `${Math.max(6, m.readyPercent)}%` }} />
                      </div>
                    )}
                </div>
              </div>
            ))}
          </section>

          {/* Selected Track & Server Sync Gate */}
          {connectionInfo && !connectionInfo.startsWith('Connected to ') && (
            <div className="mp-error-banner">
              <AlertCircle size={15} /> <span>{connectionInfo}</span>
            </div>
          )}

          <section className="mp-match-panel">
            {activeRoom.selectedTrack ? (
              <div className="mp-selected-track-card">
                <div className="mp-selected-left">
                  <span
                    className="diff-pill"
                    style={{
                      borderColor: DIFFICULTIES[activeRoom.selectedTrack.difficulty].color,
                      color: DIFFICULTIES[activeRoom.selectedTrack.difficulty].color,
                    }}
                  >
                    {DIFFICULTIES[activeRoom.selectedTrack.difficulty].label}
                    {activeRoom.selectedTrack.difficulty === 'song'
                      ? ' · 1:1 Beat & Bass'
                      : ` · Keys 1–${DIFFICULTIES[activeRoom.selectedTrack.difficulty].maxNumber}`}
                  </span>
                  <h3>{activeRoom.selectedTrack.title}</h3>
                  <p>
                    {activeRoom.selectedTrack.artist} ·{' '}
                    {formatDuration(activeRoom.selectedTrack.durationSec)} ·{' '}
                    {activeRoom.selectedTrack.expectedNoteCount} notes
                  </p>
                </div>

                <div className="mp-selected-right">
                  {isHost ? (
                    <button
                      className="btn btn-violet mp-start-btn"
                      disabled={!allActiveReady}
                      onClick={onHostStartMatch}
                    >
                      <Play size={18} fill="currentColor" />
                      <span>
                        {allActiveReady
                          ? 'START SERVER MATCH'
                          : `Waiting for ${
                              activeMembers.filter((m) => m.readyStatus !== 'ready').length
                            } player(s)...`}
                      </span>
                    </button>
                  ) : (
                    <div className="mp-guest-wait-pill">
                      {allActiveReady
                        ? 'Everyone Ready! Waiting for Host to start...'
                        : myMember?.readyStatus !== 'ready' && !myMember?.spectator
                        ? `Downloading track (${myMember?.readyPercent ?? 0}%)...`
                        : 'Waiting for all players to finish syncing...'}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="mp-selected-empty">
                <Music2 size={24} />
                <span>
                  {isHost
                    ? 'Pick a song below (or paste a YouTube URL) — the server syncs everyone automatically!'
                    : 'Connected! Waiting for the room host to pick a track...'}
                </span>
              </div>
            )}
          </section>

          {/* Room Bottom Split: Host Song Picker + Room Chat */}
          <div className={`srv-room-bottom ${isHost ? '' : 'is-guest-only'}`}>
            {isHost && (
              <section className="mp-host-picker">
                <div className="mp-picker-top">
                  <div className="mp-diff-tabs">
                    {DIFFICULTY_ORDER.map((d) => {
                      const meta = DIFFICULTIES[d];
                      return (
                        <button
                          key={d}
                          className={`mp-diff-tab ${hostDiff === d ? 'active' : ''}`}
                          style={
                            hostDiff === d ? { borderColor: meta.color, color: meta.color } : undefined
                          }
                          onClick={() => setHostDiff(d)}
                        >
                          {d === 'song'
                            ? `${meta.label} (1:1)`
                            : `${meta.label} (1–${meta.maxNumber})`}
                        </button>
                      );
                    })}
                  </div>

                  <form className="mp-quick-yt" onSubmit={handleQuickImport}>
                    <input
                      type="text"
                      placeholder="Paste YouTube URL..."
                      value={quickUrl}
                      onChange={(e) => setQuickUrl(e.target.value)}
                    />
                    <button
                      type="submit"
                      className="btn btn-light-secondary"
                      disabled={!quickUrl.trim() || myMember?.readyStatus === 'downloading'}
                    >
                      <Plus size={15} /> Import &amp; Select
                    </button>
                  </form>
                </div>

                {featuredSongs.length > 0 && (
                  <div className="srv-quick-featured">
                    <span className="section-label-light">SERVER FEATURED</span>
                    <div className="srv-quick-featured-row">
                      {featuredSongs.slice(0, 6).map((fs) => (
                        <button
                          key={fs.youtubeId}
                          className="srv-feat-chip"
                          onClick={() =>
                            onHostQuickImportUrl(
                              `https://www.youtube.com/watch?v=${fs.youtubeId}`,
                              fs.difficulty
                            )
                          }
                        >
                          <Sparkles size={12} /> {fs.title}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="mp-song-grid">
                  {songs.filter((s) => /^[a-zA-Z0-9_-]{11}$/.test(s.youtubeId)).length === 0 ? (
                    <div className="mp-empty-songs">
                      No cached YouTube tracks yet — paste a YouTube URL above or click a Server
                      Featured song!
                    </div>
                  ) : (
                    songs
                      .filter((s) => /^[a-zA-Z0-9_-]{11}$/.test(s.youtubeId))
                      .map((song) => {
                        const isPicked = activeRoom.selectedTrack?.youtubeId === song.youtubeId;
                        return (
                          <button
                            key={song.id}
                            className={`mp-song-tile ${isPicked ? 'active' : ''}`}
                            onClick={() => onHostSelectSong(song, hostDiff)}
                          >
                            <div className="mp-song-tile-thumb">
                              {song.thumbnailUrl ? (
                                <img src={song.thumbnailUrl} alt="" />
                              ) : (
                                <Music2 size={18} />
                              )}
                            </div>
                            <div className="mp-song-tile-info">
                              <strong>{song.title}</strong>
                              <span>
                                {song.artist} · {song.bpm} BPM
                              </span>
                            </div>
                          </button>
                        );
                      })
                  )}
                </div>
              </section>
            )}

            {/* In-Room Live Chat + Reactions */}
            <section className="srv-room-chat-box">
              <div className="srv-room-chat-head">
                <span>
                  <MessageSquare size={14} /> Room Chat
                </span>
                <div className="reaction-buttons">
                  {ROOM_EMOTES.map((e) => (
                    <button key={e} className="reaction-chip" onClick={() => onSendReaction(e)}>
                      {e}
                    </button>
                  ))}
                </div>
              </div>

              {roomReactions.length > 0 && (
                <div className="reaction-feed">
                  {roomReactions.slice(-3).map((r, i) => (
                    <span key={`${r.at}-${i}`} className="reaction-bubble">
                      <b>{r.playerName}</b> {r.emote}
                    </span>
                  ))}
                </div>
              )}

              <div className="srv-room-chat-msgs">
                {activeRoom.chat.length === 0 ? (
                  <div className="srv-chat-empty">Chat with players in this room...</div>
                ) : (
                  activeRoom.chat.map((c) => (
                    <div key={c.id} className="srv-chat-line">
                      <strong>{c.playerName}:</strong> <span>{c.text}</span>
                    </div>
                  ))
                )}
              </div>

              <form
                className="srv-chat-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!roomChatInput.trim()) return;
                  onSendChat('room', roomChatInput.trim());
                  setRoomChatInput('');
                }}
              >
                <input
                  type="text"
                  maxLength={220}
                  placeholder="Type a message..."
                  value={roomChatInput}
                  onChange={(e) => setRoomChatInput(e.target.value)}
                />
                <button type="submit" className="btn btn-violet" disabled={!roomChatInput.trim()}>
                  <Send size={14} />
                </button>
              </form>
            </section>
          </div>
        </main>
      )}

      {/* 1-Click Server Host Modal (Mobile, PC, Web & TV — Zero IP-Leak) */}
      {hostDocsOpen && (
        <div className="modal-backdrop" onClick={() => setHostDocsOpen(false)}>
          <div
            className="modal-card light-modal host-guide-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2>1-Klick Server hosten</h2>
              <button
                className="icon-btn-light"
                onClick={() => setHostDocsOpen(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div className="host-guide-body">
              <div className="host-security-note">
                <ShieldCheck size={16} />
                <span>
                  <strong>IP geschützt &amp; DDoS-sicher:</strong> Läuft über Cloudflare — deine
                  Heim- oder Handy-IP wird nie geleakt. Alle (Mobile, PC, Web, TV) können
                  beitreten.
                </span>
              </div>

              {hasLocalTunnel && (
                <div className="host-mode-segment">
                  <button
                    type="button"
                    className={`host-mode-opt ${hostMode === 'cloud' ? 'active' : ''}`}
                    onClick={() => setHostMode('cloud')}
                  >
                    <Globe size={15} />
                    <span>Cloud-Server (Mobile &amp; PC)</span>
                  </button>
                  <button
                    type="button"
                    className={`host-mode-opt ${hostMode === 'local_tunnel' ? 'active' : ''}`}
                    onClick={() => setHostMode('local_tunnel')}
                  >
                    <Monitor size={15} />
                    <span>PC Lokal + Free Tunnel</span>
                  </button>
                </div>
              )}

              <form className="host-quick-form" onSubmit={handleOneClickHost}>
                <label className="srv-field">
                  <span>Server-Name</span>
                  <input
                    type="text"
                    maxLength={48}
                    placeholder={`${playerName}'s Server`}
                    value={hostServerName}
                    onChange={(e) => setHostServerName(e.target.value)}
                    disabled={hostBusy}
                  />
                </label>

                <div className="host-two-col">
                  <div className="srv-field">
                    <span>Spieler pro Raum</span>
                    <div className="host-max-pills">
                      {[5, 8, 12, 16].map((n) => (
                        <button
                          key={n}
                          type="button"
                          className={`host-max-pill ${hostMaxPlayers === n ? 'active' : ''}`}
                          onClick={() => setHostMaxPlayers(n)}
                          disabled={hostBusy}
                        >
                          Bis {n}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="srv-field">
                    <span>Passwort (optional)</span>
                    <input
                      type="password"
                      maxLength={48}
                      placeholder="Offen für alle"
                      value={hostServerPass}
                      onChange={(e) => setHostServerPass(e.target.value)}
                      disabled={hostBusy}
                    />
                  </label>
                </div>

                {hostMode === 'local_tunnel' && localTunnelState?.message && (
                  <div className="host-progress-line">{localTunnelState.message}</div>
                )}

                {hostError && (
                  <div className="mp-error-banner">
                    <AlertCircle size={15} />
                    <span>{hostError}</span>
                  </div>
                )}

                <div className="host-cta-row">
                  <button
                    type="submit"
                    className="btn btn-violet mp-full-btn"
                    disabled={hostBusy}
                  >
                    {hostBusy ? (
                      <>
                        <Loader2 size={16} className="spin" />
                        <span>
                          {hostMode === 'local_tunnel'
                            ? 'Tunnel wird gestartet...'
                            : 'Cloud-Server wird erstellt...'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Zap size={16} />
                        <span>
                          {hostMode === 'local_tunnel'
                            ? 'PC-Server + Tunnel starten'
                            : 'Sicheren Server erstellen & beitreten'}
                        </span>
                      </>
                    )}
                  </button>
                  {localTunnelState?.running && (
                    <button
                      type="button"
                      className="btn btn-light-secondary"
                      onClick={handleStopLocalTunnel}
                      disabled={hostBusy}
                    >
                      Stoppen
                    </button>
                  )}
                </div>
              </form>

              {hostedUrl && (
                <div className="host-result-strip">
                  <div className="host-result-meta">
                    <span>Sichere Server-Adresse zum Teilen:</span>
                    <code>{hostedUrl}</code>
                  </div>
                  <button
                    type="button"
                    className="btn btn-light-secondary"
                    onClick={() => handleCopyText('hosted-url', hostedUrl)}
                  >
                    {copiedSnippet === 'hosted-url' ? <Check size={14} /> : <Copy size={14} />}
                    <span>{copiedSnippet === 'hosted-url' ? 'Kopiert' : 'Kopieren'}</span>
                  </button>
                </div>
              )}

              <details className="host-dev-details">
                <summary>
                  <BookOpen size={14} />
                  <span>Selbst hosten (Node.js / Docker für Profis)</span>
                </summary>
                <div className="host-dev-body">
                  <div className="guide-block">
                    <strong>1. Quick Start (Node.js 18+)</strong>
                    <div className="guide-code-row">
                      <code>cd server &amp;&amp; npm install &amp;&amp; npm start</code>
                      <button
                        className="btn btn-light-secondary"
                        onClick={() =>
                          handleCopyText('node', 'cd server && npm install && npm start')
                        }
                      >
                        {copiedSnippet === 'node' ? <Check size={14} /> : <Copy size={14} />}
                      </button>
                    </div>
                  </div>
                  <div className="guide-block">
                    <strong>2. Docker Hosting</strong>
                    <div className="guide-code-row">
                      <code>cd server &amp;&amp; docker compose up -d</code>
                      <button
                        className="btn btn-light-secondary"
                        onClick={() =>
                          handleCopyText('docker', 'cd server && docker compose up -d')
                        }
                      >
                        {copiedSnippet === 'docker' ? <Check size={14} /> : <Copy size={14} />}
                      </button>
                    </div>
                  </div>
                  <p className="setting-hint">
                    Vollständige Anleitung in <code>docs/SERVER-HOSTING.md</code>.
                  </p>
                </div>
              </details>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
