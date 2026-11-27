import React from 'react';
import { Play, Users, BarChart3, Settings, ChevronRight } from 'lucide-react';
import { SongEntry } from '../types/game';
import heroArtwork from '../assets/menu-hero.png';
import avatarArtwork from '../assets/avatar.png';

interface MainMenuScreenProps {
  songs: SongEntry[];
  playerName: string;
  onOpenPlay: () => void;
  onOpenMultiplayer: () => void;
  onOpenRanking: () => void;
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
  onOpenPlay,
  onOpenMultiplayer,
  onOpenRanking,
  onOpenSettings,
}) => {
  const { level } = computePlayerLevel(songs);

  return (
    <div className="menu-screen">
      <img src={heroArtwork} alt="" className="menu-hero-bg" />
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

      <div className="menu-profile-pill" onClick={onOpenRanking} role="button" tabIndex={0}>
        <img src={avatarArtwork} alt="Avatar" className="profile-avatar" />
        <div className="profile-meta">
          <span className="profile-name">{playerName || 'PulsePlayer'}</span>
          <span className="profile-level">Lv. {level}</span>
        </div>
      </div>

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
          <button className="menu-nav-btn is-primary" onClick={onOpenPlay}>
            <span className="menu-btn-accent" />
            <span className="menu-btn-left">
              <Play size={22} />
              <span className="menu-btn-label">Play</span>
            </span>
            <ChevronRight size={20} className="menu-btn-chevron" />
          </button>

          <button className="menu-nav-btn" onClick={onOpenMultiplayer}>
            <span className="menu-btn-left">
              <Users size={20} />
              <span className="menu-btn-label">Multiplayer</span>
            </span>
            <ChevronRight size={18} className="menu-btn-chevron" />
          </button>

          <button className="menu-nav-btn" onClick={onOpenRanking}>
            <span className="menu-btn-left">
              <BarChart3 size={20} />
              <span className="menu-btn-label">Ranking</span>
            </span>
            <ChevronRight size={18} className="menu-btn-chevron" />
          </button>

          <button className="menu-nav-btn" onClick={onOpenSettings}>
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
