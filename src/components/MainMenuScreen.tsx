import React, { useEffect, useRef, useState } from 'react';
import { Play, Server, Users, BarChart3, Settings, ChevronRight, Sparkles } from 'lucide-react';
import { SongEntry } from '../types/game';
import { ServerInfo } from '../multiplayer/protocol';
import { soundEngine } from '../audio/soundEffects';
import { GamepadStatus } from '../input/gamepad';
import { ControllerStatusBadge } from './ControllerIcon';
import heroArtwork from '../assets/menu-hero.webp';
import { getAvatarUrl } from '../assets/avatars';

interface MainMenuScreenProps {
  songs: SongEntry[];
  playerName: string;
  avatarId?: string;
  onlineFriendsCount: number;
  pendingRequestsCount: number;
  connectedServer?: ServerInfo | null;
  gamepad?: GamepadStatus;
  onOpenPlay: () => void;
  onOpenMultiplayer: () => void;
  onOpenRanking: () => void;
  onOpenFriends: () => void;
  onOpenSettings: () => void;
}

interface GirlLine {
  mood: string;
  text: string;
}

interface SwipeSpark {
  id: number;
  x: number;
  y: number;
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

function buildGirlSwipeLines(ctx: {
  playerName: string;
  level: number;
  songCount: number;
  serverName?: string;
}): GirlLine[] {
  const name = ctx.playerName || 'PulsePlayer';
  const lines: GirlLine[] = [
    {
      mood: '✦ Rhythm Check',
      text: `Smooth swipe, ${name}… now keep that same timing on Insane.`,
    },
    {
      mood: '♪ Warm-up',
      text: 'Careful with the ribbon — I just finished tying it before your next Full Combo.',
    },
    {
      mood: '✧ Focus',
      text: 'If you hit every slider like you swipe across my hair, an SS rank is already yours.',
    },
    {
      mood: '♡ Encouragement',
      text: 'Headphones on, world off. Pick a track and let the beat carry you.',
    },
    {
      mood: '⚡ Challenge',
      text: 'You look warmed up. Ready for a 1.2x Speed Rush battle on a server?',
    },
    {
      mood: '✿ Playful',
      text: 'Hey—that tickles! Tap Play before I drop the BPM on you.',
    },
    {
      mood: '✦ Night Pulse',
      text: 'One more song never hurt anyone… especially when your accuracy is climbing.',
    },
  ];

  if (ctx.songCount === 0) {
    lines.unshift({
      mood: '♪ First Track',
      text: 'Paste any YouTube music video in Play — I will chart all 4 difficulties for you!',
    });
  } else if (ctx.songCount >= 5) {
    lines.push({
      mood: '✦ Library Vibes',
      text: `${ctx.songCount} tracks cached and ready — which banger are we crushing today?`,
    });
  }

  if (ctx.level >= 5) {
    lines.push({
      mood: '★ Veteran',
      text: `Level ${ctx.level} already, ${name}? No wonder the circles look scared of you.`,
    });
  }

  if (ctx.serverName) {
    lines.push({
      mood: '🌐 Online',
      text: `Live on ${ctx.serverName}! Go defend your Pulse Rating in a room.`,
    });
  }

  return lines;
}

const RAPID_SWIPE_LINES: GirlLine[] = [
  {
    mood: '✦ Combo 5x!',
    text: 'Whoa, slow down! Save that 200 BPM hand speed for the actual drop!',
  },
  {
    mood: '✿ Dizzy',
    text: 'Okay, okay, you win the headpat world record — now go set a real highscore!',
  },
  {
    mood: '⚡ Overdrive',
    text: 'Wait… are you warming up for Sudden Death right on my hair?!',
  },
];

export const MainMenuScreen: React.FC<MainMenuScreenProps> = ({
  songs,
  playerName,
  avatarId,
  onlineFriendsCount,
  pendingRequestsCount,
  connectedServer,
  gamepad,
  onOpenPlay,
  onOpenMultiplayer,
  onOpenRanking,
  onOpenFriends,
  onOpenSettings,
}) => {
  const { level } = computePlayerLevel(songs);

  const [girlHovered, setGirlHovered] = useState(false);
  const [girlMessage, setGirlMessage] = useState<GirlLine | null>(null);
  const [messageKey, setMessageKey] = useState(0);
  const [sparks, setSparks] = useState<SwipeSpark[]>([]);

  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const swipeDistRef = useRef(0);
  const lastTriggerMsRef = useRef(0);
  const streakRef = useRef(0);
  const lastLineIndexRef = useRef(-1);
  const hideTimerRef = useRef<number | null>(null);
  const sparkIdRef = useRef(0);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  const triggerGirlSwipe = (clientX: number, clientY: number) => {
    const now = performance.now();
    if (now - lastTriggerMsRef.current < 1350) return;

    if (now - lastTriggerMsRef.current < 4200) {
      streakRef.current += 1;
    } else {
      streakRef.current = 1;
    }
    lastTriggerMsRef.current = now;

    soundEngine.playGirlSwipe(streakRef.current);

    let chosen: GirlLine;
    if (streakRef.current >= 4 && streakRef.current % 2 === 0) {
      chosen = RAPID_SWIPE_LINES[streakRef.current % RAPID_SWIPE_LINES.length];
    } else {
      const pool = buildGirlSwipeLines({
        playerName,
        level,
        songCount: songs.length,
        serverName: connectedServer?.name,
      });
      let nextIdx = Math.floor(Math.random() * pool.length);
      if (pool.length > 1 && nextIdx === lastLineIndexRef.current) {
        nextIdx = (nextIdx + 1) % pool.length;
      }
      lastLineIndexRef.current = nextIdx;
      chosen = pool[nextIdx];
    }

    setGirlMessage(chosen);
    setMessageKey((k) => k + 1);

    const newSpark: SwipeSpark = {
      id: ++sparkIdRef.current,
      x: clientX,
      y: clientY,
    };
    setSparks((prev) => [...prev.slice(-6), newSpark]);
    window.setTimeout(() => {
      setSparks((prev) => prev.filter((s) => s.id !== newSpark.id));
    }, 680);

    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      setGirlMessage(null);
    }, 4600);
  };

  const handleGirlPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pt = { x: e.clientX, y: e.clientY };
    const prev = lastPointerRef.current;
    lastPointerRef.current = pt;
    if (!prev) return;

    const dist = Math.hypot(pt.x - prev.x, pt.y - prev.y);
    if (dist > 140) return; // ignore sudden cursor jump on re-enter
    swipeDistRef.current += dist;

    if (swipeDistRef.current >= 85) {
      swipeDistRef.current = 0;
      triggerGirlSwipe(pt.x, pt.y);
    }
  };

  const handleGirlPointerLeave = () => {
    setGirlHovered(false);
    lastPointerRef.current = null;
    swipeDistRef.current = 0;
  };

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

      {/* Interactive Girl Swipe & Gentle Hover Zone */}
      <div
        className="menu-hero-hotspot"
        onPointerEnter={() => setGirlHovered(true)}
        onPointerLeave={handleGirlPointerLeave}
        onPointerMove={handleGirlPointerMove}
        onClick={(e) => triggerGirlSwipe(e.clientX, e.clientY)}
        aria-hidden="true"
      />

      {/* Swipe Sparkle Bursts */}
      {sparks.map((s) => (
        <span
          key={s.id}
          className="girl-swipe-spark"
          style={{ left: s.x, top: s.y }}
          aria-hidden="true"
        >
          ✦
        </span>
      ))}

      {/* Expressive Speech Bubble on Swipe */}
      {girlMessage && (
        <div key={messageKey} className="girl-speech-bubble" role="status" aria-live="polite">
          <div className="girl-speech-mood">
            <Sparkles size={12} />
            <span>{girlMessage.mood}</span>
          </div>
          <p>{girlMessage.text}</p>
        </div>
      )}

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
    </div>
  );
};
