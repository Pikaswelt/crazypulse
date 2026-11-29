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
} from 'lucide-react';
import { getPlatform, toggleDesktopFullscreen } from '../platform/bridge';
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

interface GameplayScreenProps {
  song: SongEntry;
  difficulty: Difficulty;
  settings: PlaySettings;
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

export const GameplayScreen: React.FC<GameplayScreenProps> = ({
  song,
  difficulty,
  settings,
  gamepad,
  multiplayer,
  onOpenSettings,
  onFinish,
  onExit,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<RhythmEngine | null>(null);
  const mpCallbacksRef = useRef(multiplayer);
  mpCallbacksRef.current = multiplayer;

  const [hud, setHud] = useState<LiveHudState>(INITIAL_HUD);
  const [paused, setPaused] = useState(false);
  const [failed, setFailed] = useState(false);
  const [readyToStart, setReadyToStart] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [runKey, setRunKey] = useState(0);

  const beatmap = song.beatmaps[difficulty];
  const diffMeta = DIFFICULTIES[difficulty];
  const isMultiplayer = Boolean(multiplayer);
  const isVibe = settings.gameMode === 'vibe';
  const modeMeta = multiplayer ? MATCH_MODES[multiplayer.mode] : null;

  // Multiplayer mode controls No-Fail and Playback Speed authoritatively from the server
  const effectiveSettings: PlaySettings = isMultiplayer
    ? { ...settings, noFail: modeMeta ? modeMeta.noFail : true }
    : settings;

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !beatmap) return;

    setHud(INITIAL_HUD);
    setPaused(false);
    setFailed(false);
    setReadyToStart(false);
    setVideoReady(false);

    video.currentTime = 0;
    video.playbackRate = modeMeta?.speedRate ?? 1.0;
    video.volume = Math.max(0, Math.min(1, effectiveSettings.musicVolume));

    let cancelled = false;
    let frameCbId: number | null = null;
    let fallbackTimer: number | null = null;

    const markFirstFrameReady = () => {
      if (cancelled) return;
      setVideoReady(true);
    };

    const rvfcVideo = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
      cancelVideoFrameCallback?: (id: number) => void;
    };

    if (typeof rvfcVideo.requestVideoFrameCallback === 'function') {
      frameCbId = rvfcVideo.requestVideoFrameCallback(() => {
        markFirstFrameReady();
      });
    }

    const onPlaying = () => {
      if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
      fallbackTimer = window.setTimeout(markFirstFrameReady, 90);
    };
    video.addEventListener('playing', onPlaying);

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
          setHud(failHud);
          setFailed(true);
          mpCallbacksRef.current?.onLocalFail?.(failHud);
        },
      },
      {
        playbackRate: modeMeta?.speedRate ?? 1.0,
        suddenDeath: Boolean(modeMeta?.suddenDeath),
      }
    );
    engineRef.current = engine;

    const startPlayback = async () => {
      try {
        video.playbackRate = modeMeta?.speedRate ?? 1.0;
        await video.play();
        setReadyToStart(false);
        engine.start();
      } catch {
        setReadyToStart(true);
      }
    };

    if (video.readyState >= 2) {
      startPlayback();
    } else {
      const onCanPlay = () => {
        video.removeEventListener('canplay', onCanPlay);
        startPlayback();
      };
      video.addEventListener('canplay', onCanPlay);
    }

    return () => {
      cancelled = true;
      if (frameCbId !== null && typeof rvfcVideo.cancelVideoFrameCallback === 'function') {
        rvfcVideo.cancelVideoFrameCallback(frameCbId);
      }
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
      }
      video.removeEventListener('playing', onPlaying);
      engine.destroy();
      engineRef.current = null;
      video.pause();
      video.playbackRate = 1.0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [song.id, difficulty, runKey]);

  useEffect(() => {
    if (engineRef.current) {
      engineRef.current.updateSettings(effectiveSettings);
    }
    if (videoRef.current) {
      videoRef.current.volume = Math.max(0, Math.min(1, effectiveSettings.musicVolume));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings, isMultiplayer]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape' && !failed) {
        e.preventDefault();
        togglePause();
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
  }, [paused, failed]);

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
    const video = videoRef.current;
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

  const keyNumbers = Array.from({ length: diffMeta.maxNumber }, (_, i) => i + 1);

  const standings = multiplayer?.standings || [];
  const myStanding = multiplayer
    ? standings.find((s) => s.playerId === multiplayer.myPlayerId)
    : undefined;
  const topOpponent = multiplayer
    ? standings.find((s) => s.playerId !== multiplayer.myPlayerId)
    : undefined;
  const scoreDiff = topOpponent ? hud.score - topOpponent.score : 0;

  return (
    <div className="gameplay-screen">
      <video
        ref={videoRef}
        className="gameplay-video"
        src={song.videoUrl}
        poster={DARK_VIDEO_POSTER}
        playsInline
        preload="auto"
        disablePictureInPicture
      />

      <div
        className={`gameplay-video-curtain${videoReady ? ' is-ready' : ''}`}
        aria-hidden="true"
      />

      <div
        className="gameplay-dim"
        style={{ backgroundColor: `rgba(10, 8, 22, ${settings.videoDim})` }}
      />

      <canvas ref={canvasRef} className="gameplay-canvas" />

      {/* Minimalist luminous HUD */}
      <div className="hud-top">
        <div className="hud-left">
          <div className="hp-bar-wrap">
            <div className="hp-bar-track">
              <div
                className="hp-bar-fill"
                style={{
                  width: `${effectiveSettings.noFail ? 100 : hud.hp}%`,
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
            <span className="hud-diff" style={{ color: diffMeta.color }}>
              {diffMeta.label}
              {isVibe
                ? ' · VIBE (Hover)'
                : ` · Keys 1–${diffMeta.maxNumber}`}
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
              {standings.slice(0, 4).map((p) => {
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

      {gamepad && (
        <ControllerNavHints
          brand={gamepad.brand}
          connected={gamepad.connected}
          inGame
        />
      )}

      <div className="song-progress-bar">
        <div
          className="song-progress-fill"
          style={{ width: `${hud.progress * 100}%` }}
        />
      </div>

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
          <div className="overlay-card light-modal">
            <h2 className="fail-title">
              {isMultiplayer ? 'Eliminated (Sudden Death)' : 'Track Failed'}
            </h2>
            <p className="overlay-sub">
              Score {hud.score.toLocaleString()} · Accuracy {hud.accuracy.toFixed(1)}% · Max Combo{' '}
              {hud.maxCombo}x
            </p>
            <div className="overlay-actions">
              {!isMultiplayer && (
                <button className="btn btn-violet" onClick={handleRestart}>
                  <RotateCcw size={18} /> Retry
                </button>
              )}
              <button className="btn btn-light-ghost" onClick={onExit}>
                <ArrowLeft size={18} /> {isMultiplayer ? 'Return to Room' : 'Back to Library'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
