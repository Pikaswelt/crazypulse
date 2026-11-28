import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, ArrowLeft, Settings, ShieldAlert } from 'lucide-react';
import {
  DIFFICULTIES,
  Difficulty,
  LiveHudState,
  PlayResult,
  PlaySettings,
  SongEntry,
} from '../types/game';
import { OpponentLiveState } from '../multiplayer/protocol';
import { RhythmEngine } from '../engine/RhythmEngine';

interface GameplayScreenProps {
  song: SongEntry;
  difficulty: Difficulty;
  settings: PlaySettings;
  multiplayer?: {
    playerName: string;
    opponents: OpponentLiveState[];
    onLiveHud: (hud: LiveHudState) => void;
    onLocalFail?: (hud: LiveHudState) => void;
  };
  onOpenSettings: () => void;
  onFinish: (result: PlayResult) => void;
  onExit: () => void;
}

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
  const [runKey, setRunKey] = useState(0);

  const beatmap = song.beatmaps[difficulty];
  const diffMeta = DIFFICULTIES[difficulty];
  const isMultiplayer = Boolean(multiplayer);
  const isVibe = settings.gameMode === 'vibe';

  // In Versus Multiplayer, always enable No-Fail so all players finish the full song
  const effectiveSettings: PlaySettings = isMultiplayer
    ? { ...settings, noFail: true }
    : settings;

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !beatmap) return;

    setHud(INITIAL_HUD);
    setPaused(false);
    setFailed(false);
    setReadyToStart(false);

    video.currentTime = 0;
    video.volume = Math.max(0, Math.min(1, effectiveSettings.musicVolume));

    const engine = new RhythmEngine(canvas, video, song.id, beatmap, effectiveSettings, {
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
    });
    engineRef.current = engine;

    const startPlayback = async () => {
      try {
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
      engine.destroy();
      engineRef.current = null;
      video.pause();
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
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, failed]);

  const togglePause = () => {
    if (failed) return;
    if (isMultiplayer) {
      // In multiplayer, do not freeze synced match clock — toggle quit menu only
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

  const liveStandings = multiplayer
    ? [
        {
          id: 'self',
          name: multiplayer.playerName,
          isSelf: true,
          score: hud.score,
          accuracy: hud.accuracy,
          combo: hud.combo,
          tampered: false,
          disconnected: false,
        },
        ...multiplayer.opponents.map((o) => ({
          id: o.id,
          name: o.name,
          isSelf: false,
          score: o.score,
          accuracy: o.accuracy,
          combo: o.combo,
          tampered: o.tampered,
          disconnected: Boolean(o.disconnected),
        })),
      ].sort((a, b) => {
        if (a.tampered !== b.tampered) return a.tampered ? 1 : -1;
        if (b.score !== a.score) return b.score - a.score;
        return b.accuracy - a.accuracy;
      })
    : [];

  return (
    <div className="gameplay-screen">
      <video
        ref={videoRef}
        className="gameplay-video"
        src={song.videoUrl}
        playsInline
        preload="auto"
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
              {isMultiplayer
                ? 'LOBBY'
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
                : ` · Keys 1–${diffMeta.maxNumber} / Mouse / Touch`}
            </span>
          </div>
        </div>

        {/* Live Multiplayer Leaderboard Pill (supports 2..5 players) */}
        {multiplayer && liveStandings.length > 0 && (
          <div className="hud-versus-leaderboard">
            {liveStandings.map((entry, index) => (
              <div
                key={entry.id}
                className={`hud-lb-row ${entry.isSelf ? 'is-self' : ''} ${
                  index === 0 ? 'is-first' : ''
                }`}
              >
                <span className="hud-lb-rank">#{index + 1}</span>
                <span className="hud-lb-name">
                  {entry.name}
                  {entry.isSelf && <span className="hud-lb-you">YOU</span>}
                </span>
                {entry.tampered ? (
                  <span className="hud-tamper-tag">
                    <ShieldAlert size={10} /> INVALID
                  </span>
                ) : entry.disconnected ? (
                  <span className="hud-lb-dc">LEFT</span>
                ) : (
                  <span className="hud-lb-score">
                    {entry.score.toLocaleString()}
                  </span>
                )}
              </div>
            ))}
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
              className={`hud-key-cap ${hud.activeKeys.includes(num) ? 'pressed' : ''}`}
            >
              {num}
            </span>
          ))}
        </div>
      </div>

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
            <h2>{isMultiplayer ? 'Lobby Match Active' : 'Paused'}</h2>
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
            <h2 className="fail-title">Track Failed</h2>
            <p className="overlay-sub">
              Score {hud.score.toLocaleString()} · Accuracy {hud.accuracy.toFixed(1)}% · Max Combo{' '}
              {hud.maxCombo}x
            </p>
            <div className="overlay-actions">
              <button className="btn btn-violet" onClick={handleRestart}>
                <RotateCcw size={18} /> Retry
              </button>
              <button className="btn btn-light-ghost" onClick={onExit}>
                <ArrowLeft size={18} /> Back to Library
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
