import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, ArrowLeft, Settings } from 'lucide-react';
import {
  DIFFICULTIES,
  Difficulty,
  LiveHudState,
  PlayResult,
  PlaySettings,
  SongEntry,
} from '../types/game';
import { RhythmEngine } from '../engine/RhythmEngine';

interface GameplayScreenProps {
  song: SongEntry;
  difficulty: Difficulty;
  settings: PlaySettings;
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
  onOpenSettings,
  onFinish,
  onExit,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<RhythmEngine | null>(null);

  const [hud, setHud] = useState<LiveHudState>(INITIAL_HUD);
  const [paused, setPaused] = useState(false);
  const [failed, setFailed] = useState(false);
  const [readyToStart, setReadyToStart] = useState(false);
  const [runKey, setRunKey] = useState(0);

  const beatmap = song.beatmaps[difficulty];
  const diffMeta = DIFFICULTIES[difficulty];

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !beatmap) return;

    setHud(INITIAL_HUD);
    setPaused(false);
    setFailed(false);
    setReadyToStart(false);

    video.currentTime = 0;
    video.volume = Math.max(0, Math.min(1, settings.musicVolume));

    const engine = new RhythmEngine(canvas, video, song.id, beatmap, settings, {
      onHudUpdate: (nextHud) => setHud(nextHud),
      onFinish: (res) => onFinish(res),
      onFail: (failHud) => {
        setHud(failHud);
        setFailed(true);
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
      engineRef.current.updateSettings(settings);
    }
    if (videoRef.current) {
      videoRef.current.volume = Math.max(0, Math.min(1, settings.musicVolume));
    }
  }, [settings]);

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
                  width: `${settings.noFail ? 100 : hud.hp}%`,
                  background: settings.noFail
                    ? 'linear-gradient(90deg, #94a3b8, #cbd5e1)'
                    : hud.hp < 25
                    ? 'linear-gradient(90deg, #f43f5e, #fb7185)'
                    : 'linear-gradient(90deg, #7c3aed, #c084fc)',
                }}
              />
            </div>
            <span className="hp-label">
              {settings.noFail ? 'NO-FAIL' : `HP ${Math.round(hud.hp)}%`}
            </span>
          </div>
          <div className="hud-song-meta">
            <span className="hud-title">{song.title}</span>
            <span className="hud-diff" style={{ color: diffMeta.color }}>
              {diffMeta.label} · Keys 1–{diffMeta.maxNumber} / Mouse / Touch
            </span>
          </div>
        </div>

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
            <h2>Paused</h2>
            <p className="overlay-sub">
              {song.title} · {diffMeta.label}
            </p>
            <div className="overlay-actions">
              <button className="btn btn-violet" onClick={togglePause}>
                <Play size={18} /> Resume
              </button>
              <button className="btn btn-light-secondary" onClick={handleRestart}>
                <RotateCcw size={18} /> Restart
              </button>
              <button className="btn btn-light-ghost" onClick={onOpenSettings}>
                <Settings size={18} /> Settings
              </button>
              <button className="btn btn-light-ghost" onClick={onExit}>
                <ArrowLeft size={18} /> Quit to Library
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
