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
} from 'lucide-react';
import {
  DIFFICULTIES,
  DIFFICULTY_ORDER,
  Difficulty,
  SongEntry,
} from '../types/game';
import {
  PeerReadyStatus,
  SelectedMatchTrack,
} from '../multiplayer/protocol';
import { P2PConnectionStatus, P2PRole } from '../multiplayer/p2pSession';
import { formatDuration } from '../storage/libraryStore';
import stageBackdrop from '../assets/stage-backdrop.png';
import avatarArtwork from '../assets/avatar.png';

interface MultiplayerScreenProps {
  playerName: string;
  songs: SongEntry[];
  connectionStatus: P2PConnectionStatus;
  connectionInfo: string;
  role: P2PRole;
  roomCode: string;
  peerName: string;
  selectedTrack: SelectedMatchTrack | null;
  myReadyStatus: PeerReadyStatus;
  myReadyPercent: number;
  myReadyMessage: string;
  peerReadyStatus: PeerReadyStatus;
  peerReadyPercent: number;
  peerReadyMessage: string;
  countdownSeconds: number | null;
  onBackToMenu: () => void;
  onHostRoom: () => void;
  onJoinRoom: (code: string) => void;
  onLeaveRoom: () => void;
  onHostSelectSong: (song: SongEntry, difficulty: Difficulty) => void;
  onHostQuickImportUrl: (url: string, difficulty: Difficulty) => void;
  onHostStartMatch: () => void;
}

export const MultiplayerScreen: React.FC<MultiplayerScreenProps> = ({
  playerName,
  songs,
  connectionStatus,
  connectionInfo,
  role,
  roomCode,
  peerName,
  selectedTrack,
  myReadyStatus,
  myReadyPercent,
  myReadyMessage,
  peerReadyStatus,
  peerReadyPercent,
  peerReadyMessage,
  countdownSeconds,
  onBackToMenu,
  onHostRoom,
  onJoinRoom,
  onLeaveRoom,
  onHostSelectSong,
  onHostQuickImportUrl,
  onHostStartMatch,
}) => {
  const [joinInput, setJoinInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [hostDiff, setHostDiff] = useState<Difficulty>('easy');
  const [quickUrl, setQuickUrl] = useState('');

  const isConnected = connectionStatus === 'connected';
  const isWaitingHost = connectionStatus === 'waiting' || connectionStatus === 'creating';
  const isConnecting = connectionStatus === 'connecting';

  const bothReady =
    isConnected &&
    selectedTrack !== null &&
    myReadyStatus === 'ready' &&
    peerReadyStatus === 'ready';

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
    onHostQuickImportUrl(quickUrl.trim(), hostDiff);
    setQuickUrl('');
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

  return (
    <div className="mp-screen">
      <img src={stageBackdrop} alt="" className="stage-bg-image" />
      <div className="stage-bg-wash" />

      {/* Synchronized 3-2-1 Countdown Overlay */}
      {countdownSeconds !== null && (
        <div className="mp-countdown-overlay">
          <div className="mp-countdown-card">
            <span className="mp-countdown-label">BOTH PLAYERS READY · STARTING</span>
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
          <span>Multiplayer Versus</span>
        </div>

        <div className="topbar-spacer" />

        <div className="mp-security-badge" title="DTLS-encrypted direct WebRTC P2P with room lock & anti-cheat verification">
          <ShieldCheck size={15} />
          <span>Encrypted P2P · Anti-Cheat</span>
        </div>

        {(isConnected || isWaitingHost) && (
          <button className="btn btn-light-secondary" onClick={onLeaveRoom}>
            <LogOut size={15} />
            <span>Leave Room</span>
          </button>
        )}
      </header>

      {/* STATE 1: Entry — Host or Join */}
      {!isConnected && !isWaitingHost && (
        <main className="mp-entry-stage">
          <div className="mp-entry-grid">
            {/* Create Room */}
            <div className="mp-card">
              <div className="mp-card-icon">
                <Users size={26} />
              </div>
              <h2>Create Room</h2>
              <p>
                Generate a private room code and share it with a friend. You pick the
                YouTube track and both play head-to-head!
              </p>
              <button
                className="btn btn-violet mp-full-btn"
                onClick={onHostRoom}
                disabled={isConnecting}
              >
                Create Private Room
              </button>
            </div>

            {/* Join Room */}
            <div className="mp-card">
              <div className="mp-card-icon is-join">
                <Wifi size={26} />
              </div>
              <h2>Join Friend</h2>
              <p>
                Enter your friend&apos;s 8-character room code. Missing tracks download
                automatically before the match starts.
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
                    'Join Room'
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

      {/* STATE 2: Host Waiting for Friend */}
      {isWaitingHost && (
        <main className="mp-entry-stage">
          <div className="mp-waiting-card">
            <span className="mp-eyebrow">PRIVATE P2P ROOM CREATED</span>
            <h2>Share This Code With Your Friend</h2>
            <div className="mp-room-code-box">
              <span className="mp-room-code">{roomCode || '...'}</span>
              <button className="btn btn-violet" onClick={handleCopyCode}>
                {copied ? <Check size={16} /> : <Copy size={16} />}
                <span>{copied ? 'Copied!' : 'Copy Code'}</span>
              </button>
            </div>
            <div className="mp-waiting-status">
              <Loader2 size={18} className="spin" />
              <span>{connectionInfo || 'Waiting for friend to join...'}</span>
            </div>
            <p className="mp-security-note">
              <ShieldCheck size={14} /> Room locks automatically as soon as your friend
              joins. Direct encrypted WebRTC connection.
            </p>
          </div>
        </main>
      )}

      {/* STATE 3: Connected 1v1 Lobby */}
      {isConnected && (
        <main className="mp-lobby-body">
          {/* Top Players VS Bar */}
          <section className="mp-players-bar">
            <div className="mp-player-card">
              <img src={avatarArtwork} alt="" className="mp-avatar" />
              <div className="mp-player-info">
                <div className="mp-player-name">
                  {playerName} <span className="mp-role-tag">{role === 'host' ? 'HOST' : 'YOU'}</span>
                </div>
                {renderStatusPill(myReadyStatus, myReadyPercent, myReadyMessage)}
                {(myReadyStatus === 'fetching' ||
                  myReadyStatus === 'downloading' ||
                  myReadyStatus === 'analyzing') && (
                  <div className="mp-mini-progress">
                    <div style={{ width: `${Math.max(6, myReadyPercent)}%` }} />
                  </div>
                )}
              </div>
            </div>

            <div className="mp-vs-badge">VS</div>

            <div className="mp-player-card">
              <img src={avatarArtwork} alt="" className="mp-avatar is-peer" />
              <div className="mp-player-info">
                <div className="mp-player-name">
                  {peerName || 'Friend'}{' '}
                  <span className="mp-role-tag">{role === 'host' ? 'FRIEND' : 'HOST'}</span>
                </div>
                {renderStatusPill(peerReadyStatus, peerReadyPercent, peerReadyMessage)}
                {(peerReadyStatus === 'fetching' ||
                  peerReadyStatus === 'downloading' ||
                  peerReadyStatus === 'analyzing') && (
                  <div className="mp-mini-progress">
                    <div style={{ width: `${Math.max(6, peerReadyPercent)}%` }} />
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Selected Track & Sync Gate */}
          <section className="mp-match-panel">
            {selectedTrack ? (
              <div className="mp-selected-track-card">
                <div className="mp-selected-left">
                  <span
                    className="diff-pill"
                    style={{
                      borderColor: DIFFICULTIES[selectedTrack.difficulty].color,
                      color: DIFFICULTIES[selectedTrack.difficulty].color,
                    }}
                  >
                    {DIFFICULTIES[selectedTrack.difficulty].label} · Keys 1–
                    {DIFFICULTIES[selectedTrack.difficulty].maxNumber}
                  </span>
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
                      disabled={!bothReady}
                      onClick={onHostStartMatch}
                    >
                      <Play size={18} fill="currentColor" />
                      <span>
                        {bothReady
                          ? 'START MATCH'
                          : peerReadyStatus === 'downloading' ||
                            peerReadyStatus === 'fetching' ||
                            peerReadyStatus === 'analyzing'
                          ? `Waiting for ${peerName} (${peerReadyPercent}%)...`
                          : 'Waiting for both ready...'}
                      </span>
                    </button>
                  ) : (
                    <div className="mp-guest-wait-pill">
                      {bothReady
                        ? `Both Ready! Waiting for ${peerName} to start...`
                        : myReadyStatus !== 'ready'
                        ? `Downloading track (${myReadyPercent}%)... Both players wait automatically`
                        : `Waiting for ${peerName}...`}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="mp-selected-empty">
                <Music2 size={24} />
                <span>
                  {role === 'host'
                    ? 'Pick a song below (or paste a YouTube link) to send it to your friend!'
                    : `Connected! Waiting for ${peerName || 'Host'} to choose a song...`}
                </span>
              </div>
            )}
          </section>

          {/* Host Song Picker */}
          {role === 'host' && (
            <section className="mp-host-picker">
              <div className="mp-picker-top">
                <div className="mp-diff-tabs">
                  {DIFFICULTY_ORDER.map((d) => {
                    const meta = DIFFICULTIES[d];
                    return (
                      <button
                        key={d}
                        className={`mp-diff-tab ${hostDiff === d ? 'active' : ''}`}
                        style={hostDiff === d ? { borderColor: meta.color, color: meta.color } : undefined}
                        onClick={() => setHostDiff(d)}
                      >
                        {meta.label} (1–{meta.maxNumber})
                      </button>
                    );
                  })}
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
                    disabled={!quickUrl.trim() || myReadyStatus === 'downloading'}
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
        </main>
      )}
    </div>
  );
};
