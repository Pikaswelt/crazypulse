import React, { useState } from 'react';
import { Play, Users, BarChart3, Settings, ChevronRight, Sparkles } from 'lucide-react';
import { SongEntry } from '../types/game';
import heroArtwork from '../assets/menu-hero.png';
import avatarArtwork from '../assets/avatar.png';

interface MainMenuScreenProps {
  songs: SongEntry[];
  playerName: string;
  onlineFriendsCount: number;
  pendingRequestsCount: number;
  onOpenPlay: () => void;
  onOpenMultiplayer: () => void;
  onOpenRanking: () => void;
  onOpenFriends: () => void;
  onOpenSettings: () => void;
}

const GIRL_LINES = [
  'Ready to feel the pulse? ♪',
  'Pick a music video and let’s play!',
  'Challenge a friend in Multiplayer ✨',
  'Stay on beat — you’ve got this ♪',
];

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
  onlineFriendsCount,
  pendingRequestsCount,
  onOpenPlay,
  onOpenMultiplayer,
  onOpenRanking,
  onOpenFriends,
  onOpenSettings,
}) => {
  const { level } = computePlayerLevel(songs);
  const [girlHovered, setGirlHovered] = useState(false);
  const [lineIndex, setLineIndex] = useState(0);
  const [parallax, setParallax] = useState({ x: 0, y: 0 });
  const [burstKey, setBurstKey] = useState(0);

  const handleGirlMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    setParallax({ x: nx * -10, y: ny * -8 });
  };

  const handleGirlClick = () => {
    setLineIndex((i) => (i + 1) % GIRL_LINES.length);
    setBurstKey((k) => k + 1);
  };

  return (
    <div className={`menu-screen ${girlHovered ? 'girl-is-hovered' : ''}`}>
      {/* Full-bleed luminous anime hero visual with smooth interactive hover parallax */}
      <img
        src={heroArtwork}
        alt=""
        className="menu-hero-bg"
        style={{
          transform: girlHovered
            ? `translate3d(${parallax.x}px, ${parallax.y}px, 0) scale(1.105)`
            : 'translate3d(0, 0, 0) scale(1.07)',
        }}
      />

      {/* Luminous hover aura glow behind the girl */}
      <div className={`menu-girl-aura ${girlHovered ? 'active' : ''}`} />

      <div className="menu-left-wash" />
      <div className="menu-ribbon menu-ribbon-1" />
      <div className="menu-ribbon menu-ribbon-2" />

      <div className="petal-layer" aria-hidden="true">
        <span className="petal p1" />
        <span className="petal p2" />
        <span className="petal p3" />
        <span className="petal p4" />
        <span className="petal p5" />
        <span className="petal p6" />
      </div>

      {/* Interactive Hover Zone over the Anime Girl on the Right */}
      <div
        className="menu-girl-hotspot"
        onMouseEnter={() => {
          setGirlHovered(true);
          setBurstKey((k) => k + 1);
        }}
        onMouseLeave={() => {
          setGirlHovered(false);
          setParallax({ x: 0, y: 0 });
        }}
        onMouseMove={handleGirlMove}
        onClick={handleGirlClick}
        role="button"
        tabIndex={-1}
        aria-label="Interact with CrazyPulse heroine"
      >
        {girlHovered && (
          <div key={burstKey} className="girl-hover-burst" aria-hidden="true">
            <span className="gb-petal b1" />
            <span className="gb-petal b2" />
            <span className="gb-petal b3" />
            <span className="gb-petal b4" />
            <span className="gb-petal b5" />
          </div>
        )}

        <div className={`girl-speech-bubble ${girlHovered ? 'visible' : ''}`}>
          <Sparkles size={13} />
          <span>{GIRL_LINES[lineIndex]}</span>
        </div>
      </div>

      {/* Top-Right Friends + Profile Pills */}
      <div className="menu-top-right-pills">
        <button
          className="menu-friends-pill"
          onClick={onOpenFriends}
          title="Freundesliste & Einladungen"
        >
          <span className={`menu-friends-dot ${onlineFriendsCount > 0 ? 'online' : ''}`} />
          <Users size={15} />
          <span>Freunde ({onlineFriendsCount})</span>
          {pendingRequestsCount > 0 && (
            <span className="menu-friends-badge">{pendingRequestsCount}</span>
          )}
        </button>

        <div className="menu-profile-pill" onClick={onOpenRanking} role="button" tabIndex={0}>
          <img src={avatarArtwork} alt="Avatar" className="profile-avatar" />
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
          <button className="menu-nav-btn is-primary stagger-1" onClick={onOpenPlay}>
            <span className="menu-btn-accent" />
            <span className="menu-btn-left">
              <Play size={22} />
              <span className="menu-btn-label">Play</span>
            </span>
            <ChevronRight size={20} className="menu-btn-chevron" />
          </button>

          <button className="menu-nav-btn stagger-2" onClick={onOpenMultiplayer}>
            <span className="menu-btn-left">
              <Users size={20} />
              <span className="menu-btn-label">Multiplayer</span>
            </span>
            <ChevronRight size={18} className="menu-btn-chevron" />
          </button>

          <button className="menu-nav-btn stagger-3" onClick={onOpenRanking}>
            <span className="menu-btn-left">
              <BarChart3 size={20} />
              <span className="menu-btn-label">Ranking</span>
            </span>
            <ChevronRight size={18} className="menu-btn-chevron" />
          </button>

          <button className="menu-nav-btn stagger-4" onClick={onOpenSettings}>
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
            : 'Open Play or Multiplayer to add YouTube music videos'}
        </div>
      </div>

      <div className="menu-tagline">RHYTHM • PLAY • ENJOY</div>
    </div>
  );
};
