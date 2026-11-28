import React, { useState } from 'react';
import {
  ArrowLeft,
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
  Wifi,
  Radar,
  Download,
  Sparkles,
  Crown,
} from 'lucide-react';
import {
  DIFFICULTIES,
  DIFFICULTY_ORDER,
  Difficulty,
  GameMode,
  SongEntry,
} from '../types/game';
import {
  LobbyPlayerInfo,
  MAX_LOBBY_PLAYERS,
  PeerReadyStatus,
  SelectedMatchTrack,
} from '../multiplayer/protocol';
import { P2PConnectionStatus, P2PRole } from '../multiplayer/p2pSession';
import { formatDuration } from '../storage/libraryStore';
import stageBackdrop from '../assets/stage-backdrop.png';
import heroArtwork from '../assets/menu-hero.png';
import matchmakingHero from '../assets/matchmaking-hero.png';
import avatarArtwork from '../assets/avatar.png';

interface MultiplayerScreenProps {
  playerName: string;
  myPlayerId: string;
  songs: SongEntry[];
  connectionStatus: P2PConnectionStatus;
  connectionInfo: string;
  role: P2PRole;
  roomCode: string;
  players: LobbyPlayerInfo[];
  selectedTrack: SelectedMatchTrack | null;
  myReadyStatus: PeerReadyStatus;
  myReadyPercent: number;
  myReadyMessage: string;
  myReadySizeText: string;
  countdownSeconds: number | null;
  onBackToMenu: () => void;
  onFindQuickMatch: () => void;
  onHostRoom: () => void;
  onJoinRoom: (code: string) => void;
  onLeaveRoom: () => void;
  onHostSelectSong: (song: SongEntry, difficulty: Difficulty, gameMode: GameMode) => void;
  onHostChangeDifficulty: (difficulty: Difficulty) => void;
  onHostChangeGameMode: (gameMode: GameMode) => void;
  onHostQuickImportUrl: (url: string, difficulty: Difficulty, gameMode: GameMode) => void;
  onHostStartMatch: () => void;
  onlineFriendsCount: number;
  onOpenFriends: () => void;
}

export const MultiplayerScreen: React.FC<MultiplayerScreenProps> = ({
  playerName,
  myPlayerId,
  songs,
  connectionStatus,
  connectionInfo,
  role,
  roomCode,
  players,
  selectedTrack,
  myReadyStatus,
  myReadyPercent,
  myReadyMessage,
  myReadySizeText,
  countdownSeconds,
  onBackToMenu,
  onFindQuickMatch,
  onHostRoom,
  onJoinRoom,
  onLeaveRoom,
  onHostSelectSong,
  onHostChangeDifficulty,
  onHostChangeGameMode,
  onHostQuickImportUrl,
  onHostStartMatch,
  onlineFriendsCount,
  onOpenFriends,
}) => {
  const [joinInput, setJoinInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [hostDiff, setHostDiff] = useState<Difficulty>('easy');
  const [hostMode, setHostMode] = useState<GameMode>('normal');
  const [quickUrl, setQuickUrl] = useState('');

  const isConnected = connectionStatus === 'connected';
  const isWaitingHost = connectionStatus === 'waiting' || connectionStatus === 'creating';
  const isSearching = connectionStatus === 'searching';
  const isConnecting = connectionStatus === 'connecting';

  const effectivePlayers: LobbyPlayerInfo[] =
    players.length > 0
      ? players
      : [
          {
            id: myPlayerId,
            name: playerName,
            isHost: role === 'host',
            readyStatus: myReadyStatus,
            readyPercent: myReadyPercent,
            readyMessage: myReadyMessage,
          },
        ];

  const remotePlayers = effectivePlayers.filter((p) => p.id !== myPlayerId);
  const readyCount = effectivePlayers.filter((p) => p.readyStatus === 'ready').length;
  const openSlots = Math.max(0, MAX_LOBBY_PLAYERS - effectivePlayers.length);

  const isLocalDownloading =
    isConnected &&
    (myReadyStatus === 'fetching' ||
      myReadyStatus === 'downloading' ||
      myReadyStatus === 'analyzing');

  const allReady =
    isConnected &&
    effectivePlayers.length >= 2 &&
    selectedTrack !== null &&
    effectivePlayers.every((p) => p.readyStatus === 'ready');

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinInput.trim() || isConnecting) return;
    onJoinRoom(joinInput.trim());
  };

  const handleQuickImport = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickUrl.trim()) return;
    onHostQuickImportUrl(quickUrl.trim(), hostDiff, selectedTrack?.gameMode ?? hostMode);
    setQuickUrl('');
  };

  const handleSelectDifficulty = (diff: Difficulty) => {
    setHostDiff(diff);
    if (selectedTrack) {
      onHostChangeDifficulty(diff);
    }
  };

  const handleSelectGameMode = (mode: GameMode) => {
    setHostMode(mode);
    if (selectedTrack) {
      onHostChangeGameMode(mode);
    }
  };

  const renderStatusPill = (status: PeerReadyStatus, pct: number, msg: string) => {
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
    return <span className="mp-status-pill">Waiting for song</span>;
  };

  // FULLSCREEN CINEMATIC DOWNLOAD SCREEN WHEN DOWNLOADING A SONG IN MULTIPLAYER
  if (isLocalDownloading) {
    const pct = Math.max(0, Math.min(100, Math.round(myReadyPercent)));
    const stageHeadline =
      myReadyStatus === 'fetching'
        ? 'Fetching Song Info...'
        : myReadyStatus === 'analyzing'
        ? 'Analyzing Beat & Rhythm...'
        : 'Downloading Song...';

    const othersReady = remotePlayers.filter((p) => p.readyStatus === 'ready').length;

    return (
      <div className="add-song-screen is-dl-cinematic">
        <img src={heroArtwork} alt="" className="dl-hero-bg" />
        <div className="dl-bottom-scrim" />
        <div className="dl-corner-glow dl-corner-left" />
        <div className="dl-corner-glow dl-corner-right" />

        <div className="petal-layer" aria-hidden="true">
          <span className="petal p1" />
          <span className="petal p2" />
          <span className="petal p3" />
          <span className="petal p4" />
          <span className="petal p5" />
        </div>

        <main className="dl-cinematic-stage">
          <div className="dl-lower-bar-block">
            <div className="dl-glow-icon">
              {myReadyStatus === 'analyzing' ? (
                <Sparkles size={30} />
              ) : (
                <Download size={30} />
              )}
            </div>

            <h2 className="dl-cinematic-title">{stageHeadline}</h2>

            {selectedTrack && (
              <div className="dl-mp-track-title">
                {selectedTrack.title} · {DIFFICULTIES[selectedTrack.difficulty].label}
              </div>
            )}

            <div className="dl-pulse-bar-row">
              <svg
                className="dl-side-ecg"
                viewBox="0 0 180 42"
                fill="none"
                preserveAspectRatio="none"
              >
                <path
                  d="M0 22 H55 L68 7 L80 37 L92 4 L104 33 L114 22 H180"
                  stroke="url(#mpDlEcgL)"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <defs>
                  <linearGradient id="mpDlEcgL" x1="0" y1="21" x2="180" y2="21" gradientUnits="userSpaceOnUse">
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
                  stroke="url(#mpDlEcgR)"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <defs>
                  <linearGradient id="mpDlEcgR" x1="0" y1="21" x2="180" y2="21" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#ffffff" stopOpacity="0.95" />
                    <stop offset="0.4" stopColor="#c084fc" stopOpacity="0.9" />
                    <stop offset="1" stopColor="#e9d5ff" stopOpacity="0.1" />
                  </linearGradient>
                </defs>
              </svg>
            </div>

            <div className="dl-size-subtext">
              {myReadySizeText || myReadyMessage}
            </div>

            <div className="dl-mp-peer-pill">
              <Users size={14} />
              <span>
                Lobby Sync: {othersReady}/{remotePlayers.length} other{' '}
                {remotePlayers.length === 1 ? 'player' : 'players'} ready
              </span>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className={`mp-screen ${isSearching ? 'is-mm-cinematic' : ''}`}>
      <img
        src={!isConnected ? matchmakingHero : stageBackdrop}
        alt=""
        className={!isConnected ? 'mm-hero-bg' : 'stage-bg-image'}
      />
      <div className={isSearching ? 'dl-bottom-scrim' : 'stage-bg-wash'} />

      {!isConnected && (
        <div className="petal-layer" aria-hidden="true">
          <span className="petal p1" />
          <span className="petal p2" />
          <span className="petal p3" />
          <span className="petal p5" />
        </div>
      )}

      {/* Synchronized 3-2-1 Countdown Overlay */}
      {countdownSeconds !== null && (
        <div className="mp-countdown-overlay">
          <div className="mp-countdown-card">
            <span className="mp-countdown-label">
              ALL {effectivePlayers.length} PLAYERS READY · STARTING
            </span>
            <div key={countdownSeconds} className="mp-countdown-num">
              {countdownSeconds > 0 ? countdownSeconds : 'GO!'}
            </div>
            {selectedTrack && (
              <p className="mp-countdown-song">
                {selectedTrack.title} · {DIFFICULTIES[selectedTrack.difficulty].label}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Header */}
      <header className="light-topbar">
        <button
          className="btn btn-light-ghost"
          onClick={() => {
            onLeaveRoom();
            onBackToMenu();
          }}
        >
          <ArrowLeft size={16} />
          <span>Menu</span>
        </button>

        <div className="topbar-page-title">
          <Users size={18} />
          <span>Multiplayer Lobby · Up to {MAX_LOBBY_PLAYERS} Players</span>
        </div>

        <div className="topbar-spacer" />

        <div
          className="mp-security-badge"
          title="DTLS-encrypted direct WebRTC P2P with room lock & anti-cheat verification"
        >
          <ShieldCheck size={15} />
          <span>Encrypted P2P · Anti-Cheat</span>
        </div>

        <button
          className="btn btn-light-ghost"
          onClick={onOpenFriends}
          title="Freunde ansehen & einladen"
        >
          <Users size={15} />
          <span>Freunde ({onlineFriendsCount})</span>
        </button>

        {(isConnected || isWaitingHost || isSearching) && (
          <button className="btn btn-light-secondary" onClick={onLeaveRoom}>
            <LogOut size={15} />
            <span>{isSearching ? 'Cancel Search' : 'Leave Lobby'}</span>
          </button>
        )}
      </header>

      {/* STATE 1: Entry — Quick Matchmaking, Create Room, or Join Friend */}
      {!isConnected && !isWaitingHost && !isSearching && (
        <main className="mp-entry-stage">
          <div className="mp-entry-grid-3">
            {/* Quick Matchmaking */}
            <div className="mp-card is-featured">
              <div className="mp-card-icon is-match">
                <Radar size={26} />
              </div>
              <h2>Quick Match</h2>
              <p>
                Jump straight into an online CrazyPulse lobby with up to{' '}
                {MAX_LOBBY_PLAYERS} players automatically.
              </p>
              <button
                className="btn btn-violet mp-full-btn"
                onClick={onFindQuickMatch}
                disabled={isConnecting}
              >
                <Radar size={16} />
                <span>Find Lobby</span>
              </button>
            </div>

            {/* Create Private Room */}
            <div className="mp-card">
              <div className="mp-card-icon">
                <Users size={26} />
              </div>
              <h2>Create Lobby</h2>
              <p>
                Generate a private room code for up to {MAX_LOBBY_PLAYERS} players. Pick
                any YouTube song &amp; difficulty together.
              </p>
              <button
                className="btn btn-light-secondary mp-full-btn"
                onClick={onHostRoom}
                disabled={isConnecting}
              >
                Create Private Lobby
              </button>
            </div>

            {/* Join Friend */}
            <div className="mp-card">
              <div className="mp-card-icon is-join">
                <Wifi size={26} />
              </div>
              <h2>Join Lobby</h2>
              <p>
                Enter your friend&apos;s 8-character room code (max {MAX_LOBBY_PLAYERS}{' '}
                players). Missing songs download automatically.
              </p>
              <form className="mp-join-form" onSubmit={handleJoinSubmit}>
                <input
                  type="text"
                  className="mp-code-input"
                  placeholder="XXXX-XXXX"
                  maxLength={9}
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value.toUpperCase())}
                  disabled={isConnecting}
                />
                <button
                  type="submit"
                  className="btn btn-violet mp-full-btn"
                  disabled={isConnecting || joinInput.replace(/[^A-Z0-9]/g, '').length < 6}
                >
                  {isConnecting ? (
                    <>
                      <Loader2 size={16} className="spin" /> Connecting...
                    </>
                  ) : (
                    'Join Lobby'
                  )}
                </button>
              </form>
            </div>
          </div>

          {connectionStatus === 'error' && connectionInfo && (
            <div className="mp-error-banner">
              <AlertCircle size={16} />
              <span>{connectionInfo}</span>
            </div>
          )}
        </main>
      )}

      {/* STATE 1.5: Custom Cinematic Fullscreen Quick Matchmaking Screen */}
      {isSearching && (
        <main className="mm-cinematic-stage">
          <div className="mm-lower-block">
            <div className="mm-radar-ring is-cinematic">
              <Radar size={34} />
            </div>

            <span className="mm-cinematic-eyebrow">
              GLOBAL ENCRYPTED P2P MATCHMAKING · UP TO {MAX_LOBBY_PLAYERS} PLAYERS
            </span>
            <h2 className="dl-cinematic-title">Searching for Lobby...</h2>

            <div className="dl-pulse-bar-row">
              <svg
                className="dl-side-ecg"
                viewBox="0 0 180 42"
                fill="none"
                preserveAspectRatio="none"
              >
                <path
                  d="M0 22 H55 L68 7 L80 37 L92 4 L104 33 L114 22 H180"
                  stroke="url(#mmEcgL)"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <defs>
                  <linearGradient id="mmEcgL" x1="0" y1="21" x2="180" y2="21" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#e9d5ff" stopOpacity="0.1" />
                    <stop offset="0.6" stopColor="#c084fc" stopOpacity="0.9" />
                    <stop offset="1" stopColor="#ffffff" stopOpacity="0.95" />
                  </linearGradient>
                </defs>
              </svg>

              <div className="mm-scan-bar">
                <div className="mm-scan-shimmer" />
              </div>

              <svg
                className="dl-side-ecg"
                viewBox="0 0 180 42"
                fill="none"
                preserveAspectRatio="none"
              >
                <path
                  d="M0 22 H66 L76 11 L88 38 L100 5 L112 35 L125 22 H180"
                  stroke="url(#mmEcgR)"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <defs>
                  <linearGradient id="mmEcgR" x1="0" y1="21" x2="180" y2="21" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#ffffff" stopOpacity="0.95" />
                    <stop offset="0.4" stopColor="#c084fc" stopOpacity="0.9" />
                    <stop offset="1" stopColor="#e9d5ff" stopOpacity="0.1" />
                  </linearGradient>
                </defs>
              </svg>
            </div>

            <p className="dl-size-subtext">
              {connectionInfo || 'Scanning global P2P queue for players...'}
            </p>

            <button className="btn mm-cancel-btn" onClick={onLeaveRoom}>
              Cancel Matchmaking
            </button>
          </div>
        </main>
      )}

      {/* STATE 2: Host Waiting for First Player */}
      {isWaitingHost && (
        <main className="mp-entry-stage">
          <div className="mp-waiting-card">
            <span className="mp-eyebrow">
              PRIVATE P2P LOBBY CREATED · 1/{MAX_LOBBY_PLAYERS} PLAYERS
            </span>
            <h2>Share This Code With Friends</h2>
            <div className="mp-room-code-box">
              <span className="mp-room-code">{roomCode || '...'}</span>
              <button className="btn btn-violet" onClick={handleCopyCode}>
                {copied ? <Check size={16} /> : <Copy size={16} />}
                <span>{copied ? 'Copied!' : 'Copy Code'}</span>
              </button>
            </div>
            <div className="mp-waiting-status">
              <Loader2 size={18} className="spin" />
              <span>
                {connectionInfo || `Waiting for players to join (up to ${MAX_LOBBY_PLAYERS})...`}
              </span>
            </div>
            <p className="mp-security-note">
              <ShieldCheck size={14} /> Up to {MAX_LOBBY_PLAYERS} players can join with
              this code. Direct encrypted WebRTC connection.
            </p>
          </div>
        </main>
      )}

      {/* STATE 3: Connected Multi-Player Lobby (2..5 Players) */}
      {isConnected && (
        <main className="mp-lobby-body">
          {/* Lobby Info + Room Code Strip so more friends (up to 5) can still join */}
          <div className="mp-lobby-meta-strip">
            <div className="mp-lobby-capacity-pill">
              <Users size={15} />
              <span>
                Lobby: <strong>{effectivePlayers.length}</strong> / {MAX_LOBBY_PLAYERS}{' '}
                Players
              </span>
              {openSlots > 0 && (
                <span className="mp-open-slots-hint">
                  · {openSlots} {openSlots === 1 ? 'slot' : 'slots'} open
                </span>
              )}
            </div>

            {roomCode && roomCode !== 'QUICK-MATCH' && (
              <div className="mp-lobby-code-pill">
                <span className="mp-lobby-code-label">Code:</span>
                <strong>{roomCode}</strong>
                <button
                  className="mp-lobby-copy-mini"
                  onClick={handleCopyCode}
                  title="Copy room code to invite more players"
                >
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  className="mp-lobby-copy-mini"
                  onClick={onOpenFriends}
                  title="Online-Freunde direkt einladen"
                >
                  <Users size={13} />
                  <span>Invite ({onlineFriendsCount})</span>
                </button>
              </div>
            )}
          </div>

          {/* Players Roster Grid (up to 5 players + open slot indicators) */}
          <section className="mp-players-grid">
            {effectivePlayers.map((p) => {
              const isMe = p.id === myPlayerId;
              const status = isMe ? myReadyStatus : p.readyStatus;
              const pct = isMe ? myReadyPercent : p.readyPercent;
              const msg = isMe ? myReadyMessage : p.readyMessage;

              return (
                <div
                  key={p.id}
                  className={`mp-player-card ${isMe ? 'is-me' : ''} ${
                    status === 'ready' ? 'is-ready-card' : ''
                  }`}
                >
                  <img
                    src={avatarArtwork}
                    alt=""
                    className={`mp-avatar ${isMe ? '' : 'is-peer'}`}
                  />
                  <div className="mp-player-info">
                    <div className="mp-player-name">
                      <span className="mp-player-name-text">{p.name}</span>
                      {p.isHost && (
                        <span className="mp-role-tag is-host">
                          <Crown size={10} /> HOST
                        </span>
                      )}
                      {isMe && <span className="mp-role-tag">YOU</span>}
                      {p.appVersion && (
                        <span className="mp-ver-tag">v{p.appVersion}</span>
                      )}
                    </div>
                    {renderStatusPill(status, pct, msg)}
                    {(status === 'fetching' ||
                      status === 'downloading' ||
                      status === 'analyzing') && (
                      <div className="mp-mini-progress">
                        <div style={{ width: `${Math.max(6, pct)}%` }} />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {Array.from({ length: openSlots }).map((_, idx) => (
              <div key={`open-${idx}`} className="mp-player-slot-empty">
                <Users size={16} />
                <span>Open Slot ({effectivePlayers.length + idx + 1}/{MAX_LOBBY_PLAYERS})</span>
              </div>
            ))}
          </section>

          {/* Selected Track & Live Difficulty Switcher + Sync Gate */}
          <section className="mp-match-panel">
            {selectedTrack ? (
              <div className="mp-selected-track-card">
                <div className="mp-selected-left">
                  <div className="mp-selected-diff-row">
                    <span
                      className="diff-pill"
                      style={{
                        borderColor: DIFFICULTIES[selectedTrack.difficulty].color,
                        color: DIFFICULTIES[selectedTrack.difficulty].color,
                      }}
                    >
                      {DIFFICULTIES[selectedTrack.difficulty].label} ·{' '}
                      {selectedTrack.gameMode === 'vibe'
                        ? 'VIBE (Hover)'
                        : `Normal · Keys 1–${DIFFICULTIES[selectedTrack.difficulty].maxNumber}`}
                    </span>

                    {/* Live Difficulty & Mode Switcher for Host directly on the selected song */}
                    {role === 'host' && (
                      <div className="mp-inline-diffs">
                        {DIFFICULTY_ORDER.map((d) => {
                          const m = DIFFICULTIES[d];
                          const active = selectedTrack.difficulty === d;
                          return (
                            <button
                              key={d}
                              className={`mp-inline-diff-btn ${active ? 'active' : ''}`}
                              style={
                                active
                                  ? {
                                      backgroundColor: m.color,
                                      borderColor: m.color,
                                      color: '#ffffff',
                                    }
                                  : undefined
                              }
                              onClick={() => handleSelectDifficulty(d)}
                            >
                              {m.label}
                            </button>
                          );
                        })}
                        <button
                          className={`mp-inline-diff-btn is-vibe-pill ${
                            selectedTrack.gameMode === 'vibe' ? 'active' : ''
                          }`}
                          onClick={() =>
                            handleSelectGameMode(
                              selectedTrack.gameMode === 'vibe' ? 'normal' : 'vibe'
                            )
                          }
                        >
                          {selectedTrack.gameMode === 'vibe' ? 'Vibe ON' : 'Normal Mode'}
                        </button>
                      </div>
                    )}
                  </div>
                  <h3>{selectedTrack.title}</h3>
                  <p>
                    {selectedTrack.artist} · {formatDuration(selectedTrack.durationSec)} ·{' '}
                    {selectedTrack.expectedNoteCount} notes
                  </p>
                </div>

                <div className="mp-selected-right">
                  {role === 'host' ? (
                    <button
                      className="btn btn-violet mp-start-btn"
                      disabled={!allReady}
                      onClick={onHostStartMatch}
                    >
                      <Play size={18} fill="currentColor" />
                      <span>
                        {allReady
                          ? `START MATCH (${effectivePlayers.length} Players)`
                          : `Waiting (${readyCount}/${effectivePlayers.length} Ready)...`}
                      </span>
                    </button>
                  ) : (
                    <div className="mp-guest-wait-pill">
                      {allReady
                        ? `All ${effectivePlayers.length} Ready! Waiting for Host to start...`
                        : `Syncing Lobby (${readyCount}/${effectivePlayers.length} Ready)...`}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="mp-selected-empty">
                <Music2 size={24} />
                <span>
                  {role === 'host'
                    ? 'Pick a song & difficulty below (or paste a YouTube link) to send it to all players!'
                    : 'Connected! Waiting for Host to choose a song...'}
                </span>
              </div>
            )}
          </section>

          {/* Host Song & Difficulty Picker */}
          {role === 'host' && (
            <section className="mp-host-picker">
              <div className="mp-picker-top">
                <div className="mp-diff-tabs">
                  {DIFFICULTY_ORDER.map((d) => {
                    const meta = DIFFICULTIES[d];
                    const active = (selectedTrack?.difficulty ?? hostDiff) === d;
                    return (
                      <button
                        key={d}
                        className={`mp-diff-tab ${active ? 'active' : ''}`}
                        style={
                          active
                            ? { borderColor: meta.color, color: meta.color }
                            : undefined
                        }
                        onClick={() => handleSelectDifficulty(d)}
                      >
                        {meta.label} (1–{meta.maxNumber})
                      </button>
                    );
                  })}
                  <button
                    className={`mp-diff-tab is-vibe-tab ${
                      (selectedTrack?.gameMode ?? hostMode) === 'vibe' ? 'active' : ''
                    }`}
                    onClick={() =>
                      handleSelectGameMode(
                        (selectedTrack?.gameMode ?? hostMode) === 'vibe' ? 'normal' : 'vibe'
                      )
                    }
                  >
                    {(selectedTrack?.gameMode ?? hostMode) === 'vibe'
                      ? 'Mode: Vibe'
                      : 'Mode: Normal'}
                  </button>
                </div>

                <form className="mp-quick-yt" onSubmit={handleQuickImport}>
                  <input
                    type="text"
                    placeholder="Or paste new YouTube URL..."
                    value={quickUrl}
                    onChange={(e) => setQuickUrl(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="btn btn-light-secondary"
                    disabled={!quickUrl.trim()}
                  >
                    <Plus size={15} /> Import &amp; Select
                  </button>
                </form>
              </div>

              <div className="mp-song-grid">
                {songs.filter((s) => /^[a-zA-Z0-9_-]{11}$/.test(s.youtubeId)).length === 0 ? (
                  <div className="mp-empty-songs">
                    No YouTube songs in your library yet — paste a YouTube URL above to
                    import &amp; play together!
                  </div>
                ) : (
                  songs
                    .filter((s) => /^[a-zA-Z0-9_-]{11}$/.test(s.youtubeId))
                    .map((song) => {
                      const isPicked = selectedTrack?.youtubeId === song.youtubeId;
                      return (
                          <button
                          key={song.id}
                          className={`mp-song-tile ${isPicked ? 'active' : ''}`}
                          onClick={() =>
                            onHostSelectSong(song, hostDiff, selectedTrack?.gameMode ?? hostMode)
                          }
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
        </main>
      )}
    </div>
  );
};
