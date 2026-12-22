import React, { useEffect, useRef, useState } from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  ArrowLeft,
  Settings,
  ShieldAlert,
  Crown,
  Skull,
  Maximize2,
  Star,
  Clapperboard,
} from 'lucide-react';
import { getPlatform, toggleDesktopFullscreen } from '../platform/bridge';
import { soundEngine } from '../audio/soundEffects';
import {
  DIFFICULTIES,
  Difficulty,
  LiveHudState,
  PlayResult,
  PlaySettings,
  SongEntry,
} from '../types/game';
import {
  LivePlayerStanding,
  MATCH_MODES,
  MatchMode,
} from '../multiplayer/protocol';
import { RhythmEngine } from '../engine/RhythmEngine';
import { GamepadStatus, getFirstConnectedGamepad } from '../input/gamepad';
import {
  applyGamepadFocus,
  clearGamepadFocus,
  moveGamepadSpatialFocus,
} from '../input/useGamepadNavigation';
import { ControllerNavHints, NoteControllerIcon } from './ControllerIcon';
import {
  SongColorPalette,
  extractSongColorPalette,
  getInitialSongPalette,
} from '../utils/colorPalette';
import { isTvMode } from '../platform/tvMode';
import { isMobilePerfMode } from '../platform/perfMode';

interface GameplayScreenProps {
  song: SongEntry;
  difficulty: Difficulty;
  settings: PlaySettings;
  songPalette?: SongColorPalette;
  holdStart?: boolean;
  gamepad?: GamepadStatus;
  multiplayer?: {
    myPlayerId: string;
    mode: MatchMode;
    serverName?: string;
    standings: LivePlayerStanding[];
    onLiveHud: (hud: LiveHudState) => void;
    onLocalFail?: (hud: LiveHudState) => void;
  };
  onOpenSettings: () => void;
  onFinish: (result: PlayResult) => void;
  onSoloFail?: (hud: LiveHudState) => void;
  onExit: () => void;
}

const DARK_VIDEO_POSTER =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1' height='1'%3E%3Crect width='1' height='1' fill='%2308070f'/%3E%3C/svg%3E";

const INITIAL_HUD: LiveHudState = {
  score: 0,
  combo: 0,
  maxCombo: 0,
  accuracy: 100,
  hp: 100,
  perfect: 0,
  great: 0,
  ok: 0,
  miss: 0,
  progress: 0,
  failed: false,
  activeKeys: [],
};

/** Bars scale instead of resizing, so HUD updates never trigger a layout during play. */
const barTransform = (percent: number): string =>
  `scaleX(${Math.max(0, Math.min(100, percent)) / 100})`;

export const GameplayScreen: React.FC<GameplayScreenProps> = ({
  song,
  difficulty,
  settings,
  songPalette,
  holdStart = false,
  gamepad,
  multiplayer,
  onOpenSettings,
  onFinish,
  onSoloFail,
  onExit,
}) => {
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<RhythmEngine | null>(null);
  const mpCallbacksRef = useRef(multiplayer);
  mpCallbacksRef.current = multiplayer;
  const onSoloFailRef = useRef(onSoloFail);
  onSoloFailRef.current = onSoloFail;
  const holdStartRef = useRef(holdStart);
  holdStartRef.current = holdStart;
  const startedRunRef = useRef(false);
  const tvMode = isTvMode();
  const canvasDim = isMobilePerfMode();

  const [hud, setHud] = useState<LiveHudState>(INITIAL_HUD);
  const [paused, setPaused] = useState(false);
  const [failed, setFailed] = useState(false);
  const [readyToStart, setReadyToStart] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [runKey, setRunKey] = useState(0);
  const [palette, setPalette] = useState<SongColorPalette>(() =>
    songPalette && songPalette.id === song.id ? songPalette : getInitialSongPalette(song)
  );
  const paletteRef = useRef<SongColorPalette>(palette);
  paletteRef.current = palette;

  useEffect(() => {
    if (songPalette && songPalette.id === song.id) {
      setPalette(songPalette);
      return;
    }
    setPalette(getInitialSongPalette(song));
    let cancelled = false;
    extractSongColorPalette({
      id: song.id,
      title: song.title,
      thumbnailUrl: song.thumbnailUrl,
      videoUrl: song.videoUrl,
      skipVideoFallback: isTvMode(),
    }).then((next) => {
      if (!cancelled) setPalette(next);
    });
    return () => {
      cancelled = true;
    };
  }, [song.id, song.title, song.thumbnailUrl, song.videoUrl, songPalette]);

  useEffect(() => {
    engineRef.current?.updatePalette(palette);
  }, [palette]);

  const beatmap = song.beatmaps[difficulty];
  const diffMeta = DIFFICULTIES[difficulty];
  const isMultiplayer = Boolean(multiplayer);
  const isVibe = settings.gameMode === 'vibe';
  const isPiano = settings.gameMode === 'piano';
  const tvAudioOnly = tvMode && isPiano;
  const modeMeta = multiplayer ? MATCH_MODES[multiplayer.mode] : null;
  const dimColor = isPiano
    ? `rgba(8, 6, 20, ${Math.min(0.68, Math.max(0.18, settings.videoDim * 0.85))})`
    : `rgba(10, 8, 22, ${settings.videoDim})`;

  // Multiplayer mode controls No-Fail and Playback Speed authoritatively from the server
  const effectiveSettings: PlaySettings = isMultiplayer
    ? { ...settings, noFail: modeMeta ? modeMeta.noFail : true }
    : settings;

  useEffect(() => {
    const video = mediaRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !beatmap) return;

    setHud(INITIAL_HUD);
    setPaused(false);
    setFailed(false);
    setReadyToStart(false);
    setVideoReady(video.readyState >= 2);
    startedRunRef.current = false;

    video.currentTime = 0;
    video.playbackRate = modeMeta?.speedRate ?? 1.0;
    video.volume = Math.max(0, Math.min(1, effectiveSettings.musicVolume));

    const engine = new RhythmEngine(
      canvas,
      video,
      song.id,
      beatmap,
      effectiveSettings,
      {
        onHudUpdate: (nextHud) => {
          setHud(nextHud);
          mpCallbacksRef.current?.onLiveHud(nextHud);
        },
        onFinish: (res) => onFinish(res),
        onFail: (failHud) => {
          if (effectiveSettings.gameMode === 'piano') {
            soundEngine.playPianoFail();
          } else {
            soundEngine.playError();
          }
          setHud(failHud);
          setFailed(true);
          if (mpCallbacksRef.current?.onLocalFail) {
            mpCallbacksRef.current.onLocalFail(failHud);
          } else {
            onSoloFailRef.current?.(failHud);
          }
        },
      },
      {
        playbackRate: modeMeta?.speedRate ?? 1.0,
        suddenDeath: Boolean(modeMeta?.suddenDeath),
        palette: paletteRef.current,
        backdropDim: canvasDim ? dimColor : undefined,
      }
    );
    engineRef.current = engine;

    const startPlayback = async () => {
      if (holdStartRef.current || startedRunRef.current) return;
      startedRunRef.current = true;
      try {
        video.playbackRate = modeMeta?.speedRate ?? 1.0;
        await video.play();
        setReadyToStart(false);
        engine.start();
      } catch {
        startedRunRef.current = false;
        setReadyToStart(true);
      }
    };

    const onCanPlay = () => {
      video.removeEventListener('canplay', onCanPlay);
      startPlayback();
    };

    if (video.readyState >= 2) {
      startPlayback();
    } else {
      video.addEventListener('canplay', onCanPlay);
    }

    return () => {
      video.removeEventListener('canplay', onCanPlay);
      startedRunRef.current = false;
      engine.destroy();
      engineRef.current = null;
      video.pause();
      video.playbackRate = 1.0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [song.id, difficulty, runKey]);

  useEffect(() => {
    if (holdStart || startedRunRef.current) return;
    const video = mediaRef.current;
    const engine = engineRef.current;
    if (!video || !engine || video.readyState < 2) return;
    startedRunRef.current = true;
    (async () => {
      try {
        video.playbackRate = modeMeta?.speedRate ?? 1.0;
        await video.play();
        setReadyToStart(false);
        engine.start();
      } catch {
        startedRunRef.current = false;
        setReadyToStart(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holdStart]);

  useEffect(() => {
    if (canvasDim) engineRef.current?.setBackdropDim(dimColor);
  }, [canvasDim, dimColor]);

  useEffect(() => {
    if (engineRef.current) {
      engineRef.current.updateSettings(effectiveSettings);
    }
    if (mediaRef.current) {
      mediaRef.current.volume = Math.max(0, Math.min(1, effectiveSettings.musicVolume));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings, isMultiplayer]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const kc = e.keyCode || e.which || 0;
      const isPauseOrBack =
        e.code === 'Escape' ||
        e.key === 'BrowserBack' ||
        e.key === 'GoBack' ||
        e.key === 'MediaPlayPause' ||
        e.key === 'Pause' ||
        kc === 461 ||
        kc === 10009 ||
        kc === 19 ||
        (tvMode && e.key === 'Backspace');

      if (readyToStart && (e.key === 'Enter' || kc === 13 || e.code === 'Space')) {
        e.preventDefault();
        handleTapStart();
        return;
      }

      if (isPauseOrBack) {
        e.preventDefault();
        if (failed) {
          onExit();
        } else {
          togglePause();
        }
        return;
      }

      // TV Remote D-Pad + OK navigation inside Pause / Failed overlays
      if (tvMode && (paused || failed)) {
        const overlayRoot = document.querySelector('.overlay-card');
        if (!overlayRoot) return;
        if (e.key === 'ArrowUp' || kc === 38) {
          e.preventDefault();
          moveGamepadSpatialFocus(0, -1, overlayRoot);
        } else if (e.key === 'ArrowDown' || kc === 40) {
          e.preventDefault();
          moveGamepadSpatialFocus(0, 1, overlayRoot);
        } else if (e.key === 'Enter' || kc === 13) {
          e.preventDefault();
          const focused =
            overlayRoot.querySelector<HTMLElement>('.gp-focus') ||
            overlayRoot.querySelector<HTMLElement>('.btn-violet');
          focused?.click();
        }
      }
    };
    const onAndroidBack = () => {
      if (failed) {
        onExit();
        return;
      }
      if (paused) {
        onExit();
      } else {
        togglePause();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('crazypulse:android-back', onAndroidBack);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('crazypulse:android-back', onAndroidBack);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, failed, readyToStart, tvMode]);

  useEffect(() => {
    let rafId = 0;
    let prevStart = false;
    let prevB = false;
    let prevA = false;
    let prevUp = false;
    let prevDown = false;
    let prevLeft = false;
    let prevRight = false;
    let lastStickMoveMs = 0;

    const pollPauseControls = (now: number) => {
      rafId = requestAnimationFrame(pollPauseControls);
      const gp = getFirstConnectedGamepad();
      if (!gp) {
        prevStart = false;
        prevB = false;
        prevA = false;
        prevUp = false;
        prevDown = false;
        prevLeft = false;
        prevRight = false;
        return;
      }

      // When settings modal is open above pause overlay, let modal handle navigation
      const modalBackdrop = document.querySelector('.modal-backdrop');
      if (modalBackdrop) {
        const upDown = Boolean(gp.buttons[12]?.pressed);
        const downDown = Boolean(gp.buttons[13]?.pressed);
        const leftDown = Boolean(gp.buttons[14]?.pressed);
        const rightDown = Boolean(gp.buttons[15]?.pressed);
        const aDown = Boolean(gp.buttons[0]?.pressed);
        const bDown = Boolean(gp.buttons[1]?.pressed);

        if (upDown && !prevUp) moveGamepadSpatialFocus(0, -1, modalBackdrop);
        if (downDown && !prevDown) moveGamepadSpatialFocus(0, 1, modalBackdrop);
        if (leftDown && !prevLeft) moveGamepadSpatialFocus(-1, 0, modalBackdrop);
        if (rightDown && !prevRight) moveGamepadSpatialFocus(1, 0, modalBackdrop);
        if (aDown && !prevA) {
          const focused = modalBackdrop.querySelector<HTMLElement>('.gp-focus');
          focused?.click();
        }
        if (bDown && !prevB) {
          modalBackdrop.querySelector<HTMLElement>('.icon-btn-light, .modal-close-btn')?.click();
        }
        prevUp = upDown;
        prevDown = downDown;
        prevLeft = leftDown;
        prevRight = rightDown;
        prevA = aDown;
        prevB = bDown;
        prevStart = Boolean(gp.buttons[9]?.pressed);
        return;
      }

      const startDown = Boolean(gp.buttons[9]?.pressed);
      const bDown = Boolean(gp.buttons[1]?.pressed);
      const aDown = Boolean(gp.buttons[0]?.pressed);
      const upDown = Boolean(gp.buttons[12]?.pressed);
      const downDown = Boolean(gp.buttons[13]?.pressed);
      const ay = gp.axes[1] ?? 0;
      const stickUp = ay < -0.58 && now - lastStickMoveMs > 195;
      const stickDown = ay > 0.58 && now - lastStickMoveMs > 195;

      const overlayRoot = document.querySelector('.overlay-card');
      if ((paused || failed) && overlayRoot) {
        if (!overlayRoot.querySelector('.gp-focus')) {
          applyGamepadFocus(overlayRoot.querySelector<HTMLElement>('.btn-violet'));
        }
        if ((upDown && !prevUp) || stickUp) {
          lastStickMoveMs = now;
          moveGamepadSpatialFocus(0, -1, overlayRoot);
        } else if ((downDown && !prevDown) || stickDown) {
          lastStickMoveMs = now;
          moveGamepadSpatialFocus(0, 1, overlayRoot);
        }
      } else {
        clearGamepadFocus();
      }

      if (startDown && !prevStart && !failed) {
        togglePause();
      } else if (paused && !failed && bDown && !prevB) {
        togglePause();
      } else if ((paused || failed) && aDown && !prevA) {
        const gpEl = overlayRoot?.querySelector<HTMLElement>('.gp-focus');
        if (gpEl) {
          gpEl.click();
        } else {
          const primaryBtn = document.querySelector<HTMLElement>('.overlay-card .btn-violet');
          primaryBtn?.click();
        }
      }

      prevStart = startDown;
      prevB = bDown;
      prevA = aDown;
      prevUp = upDown;
      prevDown = downDown;
      prevLeft = false;
      prevRight = false;
    };

    rafId = requestAnimationFrame(pollPauseControls);
    return () => {
      cancelAnimationFrame(rafId);
      clearGamepadFocus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, failed]);

  const togglePause = () => {
    if (failed) return;
    if (isMultiplayer) {
      // In server multiplayer, do not freeze synced match clock — toggle menu only
      setPaused((p) => !p);
      return;
    }
    if (paused) {
      setPaused(false);
      engineRef.current?.resume();
    } else {
      setPaused(true);
      engineRef.current?.pause();
    }
  };

  const handleTapStart = async () => {
    const video = mediaRef.current;
    if (!video || !engineRef.current) return;
    try {
      video.playbackRate = modeMeta?.speedRate ?? 1.0;
      await video.play();
      setReadyToStart(false);
      engineRef.current.start();
    } catch {
      // ignore
    }
  };

  const handleRestart = () => {
    setRunKey((k) => k + 1);
  };

  const effectiveMaxNumber = beatmap?.maxNumber ?? diffMeta.maxNumber;
  const keyNumbers = Array.from({ length: effectiveMaxNumber }, (_, i) => i + 1);
  const songRating = difficulty === 'song' ? beatmap?.songRating : undefined;

  const standings = multiplayer?.standings || [];
  const myStanding = multiplayer
    ? standings.find((s) => s.playerId === multiplayer.myPlayerId)
    : undefined;
  const topOpponent = multiplayer
    ? standings.find((s) => s.playerId !== multiplayer.myPlayerId)
    : undefined;
  const visibleStandings = standings.slice(0, 6);
  if (myStanding && myStanding.placement > 6) {
    visibleStandings.push(myStanding);
  }
  const scoreDiff = topOpponent ? hud.score - topOpponent.score : 0;

  const pianoStar1 = hud.score > 0 && hud.progress >= 0.33;
  const pianoStar2 = hud.score > 0 && hud.progress >= 0.66 && hud.accuracy >= 50;
  const pianoStar3 = hud.score > 0 && hud.progress >= 0.94 && hud.accuracy >= 70;
  const pianoFever = isPiano && hud.combo >= 20;

  const pianoStageVars = isPiano
    ? ({
        '--piano-c1': palette.primary,
        '--piano-c2': palette.secondary,
        '--piano-c3': palette.accent,
        '--piano-c1-rgb': palette.primaryRgb,
        '--piano-c2-rgb': palette.secondaryRgb,
        '--piano-c3-rgb': palette.accentRgb,
        '--piano-deep-bg': palette.deepBg,
        '--piano-soft-bg': palette.softBg,
      } as React.CSSProperties)
    : undefined;

  return (
    <div
      className={`gameplay-screen${isPiano ? ' is-piano-stage' : ''}${pianoFever ? ' is-piano-fever' : ''}`}
      style={pianoStageVars}
    >
      {isPiano && (
        <div className="piano-stage-bg-wrap" aria-hidden="true">
          <div
            className={`piano-stage-aurora${videoReady && !tvAudioOnly ? ' is-covered' : ''}`}
          />
        </div>
      )}

      {tvAudioOnly ? (
        <audio
          ref={(el) => {
            mediaRef.current = el;
          }}
          src={song.audioUrl || song.videoUrl}
          preload="auto"
          onLoadedData={() => setVideoReady(true)}
          onPlaying={() => setVideoReady(true)}
        />
      ) : (
        <video
          ref={(el) => {
            mediaRef.current = el;
          }}
          className={`gameplay-video${videoReady ? ' is-ready' : ''}${isPiano ? ' is-piano-video' : ''}`}
          src={song.videoUrl}
          poster={DARK_VIDEO_POSTER}
          playsInline
          preload="auto"
          disablePictureInPicture
          onLoadedData={() => setVideoReady(true)}
          onPlaying={() => setVideoReady(true)}
        />
      )}

      {!canvasDim && (
        <div
          className={`gameplay-dim${isPiano ? ' is-piano-dim' : ''}`}
          style={{ backgroundColor: dimColor }}
        />
      )}

      <canvas ref={canvasRef} className="gameplay-canvas" />

      {isPiano ? (
        <>
          {/* 1:1 Mobile Piano Tiles Top HUD: Centered Score + 3-Star Progress Bar */}
          <div className="piano-hud-top">
            <div className="piano-hud-left">
              <div className="piano-hp-pill">
                <div className="piano-hp-track">
                  <div
                    className="piano-hp-fill"
                    style={{
                      transform: barTransform(effectiveSettings.noFail ? 100 : hud.hp),
                      background: effectiveSettings.noFail
                        ? 'linear-gradient(90deg, #94a3b8, #cbd5e1)'
                        : hud.hp < 25
                        ? 'linear-gradient(90deg, #f43f5e, #fb7185)'
                        : `linear-gradient(90deg, ${palette.primary}, ${palette.accent})`,
                    }}
                  />
                </div>
                <span className="piano-hp-text">
                  {effectiveSettings.noFail ? 'NO-FAIL' : `${Math.round(hud.hp)}%`}
                </span>
              </div>
              <span className="piano-song-mini" title={song.title}>
                {song.title}
              </span>
            </div>

            <div className="piano-hud-center">
              <div className="piano-score-pop">
                {hud.score.toLocaleString()}
              </div>
              <div className="piano-star-bar">
                <div className="piano-star-track">
                  <div
                    className="piano-star-fill"
                    style={{ transform: barTransform(hud.progress * 100) }}
                  />
                </div>
                <div className="piano-stars-row">
                  <span className={`piano-star-node s1${pianoStar1 ? ' lit' : ''}`}>
                    <Star size={14} fill={pianoStar1 ? 'currentColor' : 'none'} />
                  </span>
                  <span className={`piano-star-node s2${pianoStar2 ? ' lit' : ''}`}>
                    <Star size={14} fill={pianoStar2 ? 'currentColor' : 'none'} />
                  </span>
                  <span className={`piano-star-node s3${pianoStar3 ? ' lit' : ''}`}>
                    <Star size={15} fill={pianoStar3 ? 'currentColor' : 'none'} />
                  </span>
                </div>
              </div>
            </div>

            <div className="piano-hud-right">
              <span className="piano-acc-pill">{hud.accuracy.toFixed(1)}%</span>
              <button
                className="icon-btn hud-pause-btn piano-pause-btn"
                onClick={togglePause}
                aria-label="Pause"
              >
                <Pause size={18} />
              </button>
            </div>
          </div>

          {multiplayer && (
            <div className="piano-mp-dock">
              <div className="hud-versus-pill hud-server-standings">
                <div className="hud-vs-top">
                  <span className="hud-vs-name">
                    {myStanding ? `#${myStanding.placement} / ${standings.length}` : 'SERVER MATCH'}
                    {modeMeta ? ` · ${modeMeta.shortLabel}` : ''}
                  </span>
                  {topOpponent && (
                    <span className={`hud-vs-delta ${scoreDiff >= 0 ? 'ahead' : 'behind'}`}>
                      {scoreDiff >= 0 ? `+${scoreDiff.toLocaleString()}` : scoreDiff.toLocaleString()}
                    </span>
                  )}
                </div>
                <div className="hud-standings-rows">
                  {visibleStandings.map((p) => {
                    const isMe = p.playerId === multiplayer.myPlayerId;
                    return (
                      <div key={p.playerId} className={`hud-standing-row ${isMe ? 'is-me' : ''}`}>
                        <span className="hud-st-pos">
                          {p.placement === 1 ? <Crown size={10} /> : `#${p.placement}`}
                        </span>
                        <span className="hud-st-name">{p.name}</span>
                        <span className="hud-st-val">
                          {multiplayer.mode === 'accuracy'
                            ? `${p.accuracy.toFixed(1)}%`
                            : p.score.toLocaleString()}
                        </span>
                        {p.failed && <Skull size={10} className="hud-st-fail" />}
                        {p.tampered && <ShieldAlert size={10} className="hud-st-fail" />}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          {/* Minimalist luminous HUD */}
          <div className="hud-top">
            <div className="hud-left">
              <div className="hp-bar-wrap">
                <div className="hp-bar-track">
                  <div
                    className="hp-bar-fill"
                    style={{
                      transform: barTransform(effectiveSettings.noFail ? 100 : hud.hp),
                      background: effectiveSettings.noFail
                        ? 'linear-gradient(90deg, #94a3b8, #cbd5e1)'
                        : hud.hp < 25
                        ? 'linear-gradient(90deg, #f43f5e, #fb7185)'
                        : 'linear-gradient(90deg, #7c3aed, #c084fc)',
                    }}
                  />
                </div>
                <span className="hp-label">
                  {isMultiplayer && modeMeta
                    ? modeMeta.suddenDeath
                      ? `SD HP ${Math.round(hud.hp)}%`
                      : modeMeta.shortLabel
                    : effectiveSettings.noFail
                    ? 'NO-FAIL'
                    : `HP ${Math.round(hud.hp)}%`}
                </span>
              </div>
              <div className="hud-song-meta">
                <span className="hud-title">{song.title}</span>
                <span
                  className="hud-diff"
                  style={{ color: songRating?.color || diffMeta.color }}
                >
                  {diffMeta.label}
                  {songRating ? ` (${songRating.label})` : ''}
                  {isVibe
                    ? ' · VIBE (Hover)'
                    : ` · Keys 1–${effectiveMaxNumber}`}
                  {modeMeta && modeMeta.speedRate > 1 ? ` · ${modeMeta.speedRate}x SPEED` : ''}
                </span>
              </div>
            </div>

            {/* Server-Authoritative Live Standings HUD */}
            {multiplayer && (
              <div className="hud-versus-pill hud-server-standings">
                <div className="hud-vs-top">
                  <span className="hud-vs-name">
                    {myStanding ? `#${myStanding.placement} / ${standings.length}` : 'SERVER MATCH'}
                    {modeMeta ? ` · ${modeMeta.shortLabel}` : ''}
                  </span>
                  {topOpponent && (
                    <span className={`hud-vs-delta ${scoreDiff >= 0 ? 'ahead' : 'behind'}`}>
                      {scoreDiff >= 0 ? `+${scoreDiff.toLocaleString()}` : scoreDiff.toLocaleString()}
                    </span>
                  )}
                </div>
                <div className="hud-standings-rows">
                  {visibleStandings.map((p) => {
                    const isMe = p.playerId === multiplayer.myPlayerId;
                    return (
                      <div key={p.playerId} className={`hud-standing-row ${isMe ? 'is-me' : ''}`}>
                        <span className="hud-st-pos">
                          {p.placement === 1 ? <Crown size={10} /> : `#${p.placement}`}
                        </span>
                        <span className="hud-st-name">{p.name}</span>
                        <span className="hud-st-val">
                          {multiplayer.mode === 'accuracy'
                            ? `${p.accuracy.toFixed(1)}%`
                            : p.score.toLocaleString()}
                        </span>
                        {p.failed && <Skull size={10} className="hud-st-fail" />}
                        {p.tampered && <ShieldAlert size={10} className="hud-st-fail" />}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="hud-right">
              <div className="hud-score-block">
                <div className="hud-score">{hud.score.toLocaleString()}</div>
                <div className="hud-accuracy">{hud.accuracy.toFixed(2)}%</div>
              </div>
              <button
                className="icon-btn hud-pause-btn"
                onClick={togglePause}
                aria-label="Pause"
              >
                <Pause size={18} />
              </button>
            </div>
          </div>

          {/* Bottom Combo & Live Number-Key Feedback Strip */}
          <div className="hud-bottom-bar">
            <div className="hud-combo-wrap">
              {hud.combo > 0 && (
                <div key={hud.combo} className="hud-combo combo-pop">
                  <span className="combo-num">{hud.combo}</span>
                  <span className="combo-x">x</span>
                </div>
              )}
            </div>

            <div className="hud-keys-strip" aria-hidden="true">
              {keyNumbers.map((num) => (
                <span
                  key={num}
                  className={`hud-key-cap ${gamepad?.connected ? 'has-gp' : ''} ${
                    hud.activeKeys.includes(num) ? 'pressed' : ''
                  }`}
                >
                  {gamepad?.connected ? (
                    <>
                      <NoteControllerIcon noteNum={num} brand={gamepad.brand} size={18} />
                      <span className="hud-key-num-sub">{num}</span>
                    </>
                  ) : (
                    num
                  )}
                </span>
              ))}
            </div>
          </div>

          <div className="song-progress-bar">
            <div
              className="song-progress-fill"
              style={{ transform: barTransform(hud.progress * 100) }}
            />
          </div>
        </>
      )}

      {gamepad && (
        <ControllerNavHints
          brand={gamepad.brand}
          connected={gamepad.connected}
          inGame
        />
      )}

      {readyToStart && (
        <div className="overlay-screen" onClick={handleTapStart}>
          <div className="overlay-card light-modal">
            <h2>Ready</h2>
            <p className="overlay-sub">{song.title}</p>
            <div className="overlay-actions">
              <button className="btn btn-violet" onClick={handleTapStart}>
                <Play size={18} /> Tap to Start
              </button>
            </div>
          </div>
        </div>
      )}

      {paused && !failed && (
        <div className="overlay-screen">
          <div className="overlay-card light-modal">
            <h2>{isMultiplayer ? 'Server Match Active' : 'Paused'}</h2>
            <p className="overlay-sub">
              {song.title} · {diffMeta.label}
            </p>
            <div className="overlay-actions">
              <button className="btn btn-violet" onClick={togglePause}>
                <Play size={18} /> Resume
              </button>
              {!isMultiplayer && (
                <button className="btn btn-light-secondary" onClick={handleRestart}>
                  <RotateCcw size={18} /> Restart
                </button>
              )}
              <button className="btn btn-light-ghost" onClick={onOpenSettings}>
                <Settings size={18} /> Settings
              </button>
              {getPlatform() === 'electron' && (
                <button
                  className="btn btn-light-ghost"
                  onClick={() => toggleDesktopFullscreen()}
                >
                  <Maximize2 size={18} /> Toggle Fullscreen (F11)
                </button>
              )}
              <button className="btn btn-light-ghost" onClick={onExit}>
                <ArrowLeft size={18} /> {isMultiplayer ? 'Forfeit & Return to Lobby' : 'Quit to Library'}
              </button>
            </div>
          </div>
        </div>
      )}

      {failed && (
        <div className="overlay-screen">
          <div className="overlay-card light-modal fail-mobile-card">
            <div className="fail-reason-pill">
              {hud.failReason === 'misclick'
                ? 'Daneben geklickt!'
                : hud.failReason === 'missed'
                ? 'Tile nicht angetippt!'
                : isMultiplayer
                ? 'Sudden Death'
                : 'HP auf 0 gefallen'}
            </div>
            <h2 className="fail-title">
              {isMultiplayer ? 'Eliminiert!' : 'Verloren!'}
            </h2>
            {isPiano && (
              <div className="fail-stars-row" aria-label="Erreichte Sterne">
                {[pianoStar1, pianoStar2, pianoStar3].map((lit, idx) => (
                  <span key={idx} className={`fail-star-item ${lit ? 'lit' : ''}`}>
                    <Star size={24} fill={lit ? 'currentColor' : 'none'} />
                  </span>
                ))}
              </div>
            )}
            <p className="overlay-sub">
              Score {hud.score.toLocaleString()} · {hud.accuracy.toFixed(1)}% · Max Combo{' '}
              {hud.maxCombo}x · {Math.round(hud.progress * 100)}% geschafft
            </p>
            {!isMultiplayer && (
              <p
                className="overlay-sub"
                style={{
                  marginTop: -6,
                  fontSize: 12,
                  fontWeight: 700,
                  color: hud.progress >= 0.5 ? '#047857' : '#655e82',
                }}
              >
                {hud.progress >= 0.5
                  ? '✓ ≥50% erreicht — Run im Leaderboard gewertet'
                  : 'Runs zählen erst ab 50% Song-Fortschritt im Leaderboard'}
              </p>
            )}
            <div className="overlay-actions">
              {!isMultiplayer && (
                <button className="btn btn-violet" onClick={handleRestart}>
                  <RotateCcw size={18} /> Von vorne
                </button>
              )}
              {!isMultiplayer && (
                <button
                  type="button"
                  className="btn btn-ad-soon"
                  disabled
                  aria-disabled="true"
                  title="Werbung schauen für Weiterleben kommt in einem kommenden Update"
                >
                  <Clapperboard size={18} />
                  <span>Weiter (Werbung schauen)</span>
                  <span className="soon-pill">BALD</span>
                </button>
              )}
              <button className="btn btn-light-ghost" onClick={onExit}>
                <ArrowLeft size={18} /> {isMultiplayer ? 'Zurück zum Raum' : 'Rausgehen'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
