import React, { useState } from 'react';
import {
  Play,
  Server,
  Users,
  BarChart3,
  Settings,
  ChevronRight,
  Code2,
  X,
} from 'lucide-react';
import { SongEntry } from '../types/game';
import { ServerInfo } from '../multiplayer/protocol';
import { soundEngine } from '../audio/soundEffects';
import { GamepadStatus } from '../input/gamepad';
import { ControllerStatusBadge } from './ControllerIcon';
import heroArtwork from '../assets/menu-hero.webp';
import { getAvatarUrl } from '../assets/avatars';

export type DevScreenTarget =
  | 'intro'
  | 'login'
  | 'login-loading'
  | 'maintenance'
  | 'library'
  | 'add'
  | 'multiplayer'
  | 'ranking'
  | 'friends'
  | 'update'
  | 'settings'
  | 'results'
  | 'gameplay';

const DEV_SCREEN_OPTIONS: { id: DevScreenTarget; label: string }[] = [
  { id: 'intro', label: 'Opening Intro' },
  { id: 'login', label: 'Login Screen' },
  { id: 'login-loading', label: 'Login Lade-Screen' },
  { id: 'maintenance', label: 'Wartungsscreen' },
  { id: 'library', label: 'Song Bibliothek' },
  { id: 'add', label: 'Add Song' },
  { id: 'multiplayer', label: 'Server Browser' },
  { id: 'ranking', label: 'Ranking' },
  { id: 'friends', label: 'Freunde Seitentab' },
  { id: 'update', label: 'Update Modal' },
  { id: 'settings', label: 'Settings' },
  { id: 'results', label: 'Results Screen' },
  { id: 'gameplay', label: 'Gameplay' },
];

interface MainMenuScreenProps {
  songs: SongEntry[];
  playerName: string;
  avatarId?: string;
  onlineFriendsCount: number;
  pendingRequestsCount: number;
  connectedServer?: ServerInfo | null;
  gamepad?: GamepadStatus;
  devMode?: boolean;
  onDevJumpScreen?: (target: DevScreenTarget) => void;
  onOpenPlay: () => void;
  onOpenMultiplayer: () => void;
  onOpenRanking: () => void;
  onOpenFriends: () => void;
  onOpenSettings: () => void;
}

export function computePlayerLevel(songs: SongEntry[]): {
  level: number;
  xpPercent: number;
  totalScore: number;
  totalClears: number;
} {
  let totalScore = 0;
  let totalClears = 0;
  for (const s of songs) {
    for (const hs of Object.values(s.highScores)) {
      if (hs) {
        totalScore += hs.score;
        totalClears += 1;
      }
    }
  }
  const xpPerLevel = 45000;
  const level = Math.max(1, Math.floor(totalScore / xpPerLevel) + 1);
  const xpPercent = Math.min(100, Math.round(((totalScore % xpPerLevel) / xpPerLevel) * 100));
  return { level, xpPercent, totalScore, totalClears };
}

export const MainMenuScreen: React.FC<MainMenuScreenProps> = ({
  songs,
  playerName,
  avatarId,
  onlineFriendsCount,
  pendingRequestsCount,
  connectedServer,
  gamepad,
  devMode,
  onDevJumpScreen,
  onOpenPlay,
  onOpenMultiplayer,
  onOpenRanking,
  onOpenFriends,
  onOpenSettings,
}) => {
  const { level } = computePlayerLevel(songs);

  const [girlHovered, setGirlHovered] = useState(false);
  const [devMenuOpen, setDevMenuOpen] = useState(false);

  const handleNavClick = (fn: () => void) => () => {
    soundEngine.playUiClick();
    fn();
  };

  return (
    <div className="menu-screen">
      <img
        src={heroArtwork}
        alt=""
        className={`menu-hero-bg ${girlHovered ? 'is-hovered' : ''}`}
      />
      <div className="menu-left-wash" />
      <div className="menu-ribbon menu-ribbon-1" />
      <div className="menu-ribbon menu-ribbon-2" />

      {/* Gentle Hover Zone (without popup speech message) */}
      <div
        className="menu-hero-hotspot"
        onPointerEnter={() => setGirlHovered(true)}
        onPointerLeave={() => setGirlHovered(false)}
        aria-hidden="true"
      />

      <div className="petal-layer" aria-hidden="true">
        <span className="petal p1" />
        <span className="petal p2" />
        <span className="petal p3" />
        <span className="petal p4" />
        <span className="petal p5" />
        <span className="petal p6" />
      </div>

      <div className="menu-top-right">
        {gamepad && (
          <ControllerStatusBadge
            connected={gamepad.connected}
            name={gamepad.name}
            brand={gamepad.brand}
            onClick={handleNavClick(onOpenSettings)}
          />
        )}

        <button
          className="menu-friends-pill"
          onMouseEnter={() => soundEngine.playUiHover()}
          onClick={handleNavClick(onOpenFriends)}
          title="Freundesliste & Einladungen"
        >
          <span className={`menu-friends-dot ${onlineFriendsCount > 0 ? 'online' : ''}`} />
          <Users size={15} />
          <span>Freunde ({onlineFriendsCount})</span>
          {pendingRequestsCount > 0 && (
            <span className="menu-friends-badge">{pendingRequestsCount}</span>
          )}
        </button>

        {connectedServer && (
          <div
            className="menu-server-pill"
            onMouseEnter={() => soundEngine.playUiHover()}
            onClick={handleNavClick(onOpenMultiplayer)}
            role="button"
            tabIndex={0}
            title="Connected CrazyPulse Server"
          >
            {connectedServer.resolvedIconUrl && (
              <img
                src={connectedServer.resolvedIconUrl}
                alt=""
                className="menu-server-icon"
              />
            )}
            <div className="profile-meta">
              <span className="profile-name">{connectedServer.name}</span>
              <span className="menu-server-sub">
                <span className="online-dot" /> {connectedServer.playersOnline} online
              </span>
            </div>
          </div>
        )}

        <div
          className="menu-profile-pill"
          onMouseEnter={() => soundEngine.playUiHover()}
          onClick={handleNavClick(onOpenRanking)}
          role="button"
          tabIndex={0}
        >
          <img src={getAvatarUrl(avatarId)} alt="Avatar" className="profile-avatar" />
          <div className="profile-meta">
            <span className="profile-name">{playerName || 'PulsePlayer'}</span>
            <span className="profile-level">Lv. {level}</span>
          </div>
        </div>
      </div>

      {/* Left Menu Column */}
      <div className="menu-content">
        <div className="menu-logo-block">
          <svg
            className="menu-pulse-svg"
            viewBox="0 0 110 48"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M0 26H32L41 11L50 38L60 5L69 34L77 26H110"
              stroke="url(#pulseGrad)"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <defs>
              <linearGradient id="pulseGrad" x1="0" y1="24" x2="110" y2="24" gradientUnits="userSpaceOnUse">
                <stop stopColor="#a78bfa" />
                <stop offset="0.55" stopColor="#7c3aed" />
                <stop offset="1" stopColor="#c084fc" />
              </linearGradient>
            </defs>
          </svg>
          <div className="menu-title-wrap">
            <h1 className="menu-title">
              <span className="title-crazy">Crazy</span>
              <span className="title-pulse">Pulse</span>
            </h1>
            <div className="menu-title-underline" />
          </div>
        </div>

        <nav className="menu-nav">
          <button
            className="menu-nav-btn"
            onMouseEnter={() => soundEngine.playUiHover()}
            onClick={handleNavClick(onOpenPlay)}
          >
            <span className="menu-btn-accent" />
            <span className="menu-btn-left">
              <Play size={20} />
              <span className="menu-btn-label">Play</span>
            </span>
            <ChevronRight size={18} className="menu-btn-chevron" />
          </button>

          <button
            className="menu-nav-btn"
            onMouseEnter={() => soundEngine.playUiHover()}
            onClick={handleNavClick(onOpenMultiplayer)}
          >
            <span className="menu-btn-accent" />
            <span className="menu-btn-left">
              <Server size={20} />
              <span className="menu-btn-label">Servers</span>
            </span>
            <ChevronRight size={18} className="menu-btn-chevron" />
          </button>

          <button
            className="menu-nav-btn"
            onMouseEnter={() => soundEngine.playUiHover()}
            onClick={handleNavClick(onOpenRanking)}
          >
            <span className="menu-btn-accent" />
            <span className="menu-btn-left">
              <BarChart3 size={20} />
              <span className="menu-btn-label">Ranking</span>
            </span>
            <ChevronRight size={18} className="menu-btn-chevron" />
          </button>

          <button
            className="menu-nav-btn"
            onMouseEnter={() => soundEngine.playUiHover()}
            onClick={handleNavClick(onOpenSettings)}
          >
            <span className="menu-btn-accent" />
            <span className="menu-btn-left">
              <Settings size={20} />
              <span className="menu-btn-label">Settings</span>
            </span>
            <ChevronRight size={18} className="menu-btn-chevron" />
          </button>
        </nav>

        <div className="menu-track-count">
          {songs.length > 0
            ? `${songs.length} cached ${songs.length === 1 ? 'track' : 'tracks'} ready offline`
            : 'Open Play or Servers to add YouTube music videos'}
        </div>
      </div>

      <div className="menu-tagline">RHYTHM • PLAY • ENJOY</div>

      {devMode && onDevJumpScreen && (
        <div className="menu-dev-wrap">
          {devMenuOpen && (
            <div className="menu-dev-popover" role="dialog" aria-label="Dev Screen Tester">
              <div className="menu-dev-head">
                <span>
                  <Code2 size={13} /> DEV SCREEN TESTER
                </span>
                <button
                  type="button"
                  className="icon-btn-sm"
                  onClick={() => setDevMenuOpen(false)}
                  aria-label="Schließen"
                >
                  <X size={14} />
                </button>
              </div>
              <div className="menu-dev-grid">
                {DEV_SCREEN_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className="menu-dev-item"
                    onClick={() => {
                      soundEngine.playUiClick();
                      setDevMenuOpen(false);
                      onDevJumpScreen(opt.id);
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <button
            type="button"
            className={`menu-dev-fab ${devMenuOpen ? 'active' : ''}`}
            onClick={() => {
              soundEngine.playUiClick();
              setDevMenuOpen((v) => !v);
            }}
            title="Dev Screen-Tester öffnen"
          >
            <Code2 size={13} />
            <span>DEV</span>
          </button>
        </div>
      )}
    </div>
  );
};
