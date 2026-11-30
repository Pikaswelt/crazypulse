import React, { useEffect, useRef, useState } from 'react';
import {
  LogIn,
  Sparkles,
  User,
  Lock,
  ShieldCheck,
  ArrowRight,
} from 'lucide-react';
import { soundEngine } from '../audio/soundEffects';
import loginBackdrop from '../assets/login-hero.webp';

interface LoginScreenProps {
  initialPlayerName: string;
  initialLoading?: boolean;
  onCompleteLogin: (playerName: string) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  initialPlayerName,
  initialLoading = false,
  onCompleteLogin,
}) => {
  const [username, setUsername] = useState(initialPlayerName || 'PulsePlayer');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(initialLoading);
  const [statusLabel, setStatusLabel] = useState(
    initialLoading ? 'Verbinde mit CrazyPulse Konto...' : ''
  );
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      for (const id of timersRef.current) {
        window.clearTimeout(id);
      }
      timersRef.current = [];
    };
  }, []);

  const startLoginFlow = (chosenName: string) => {
    if (isLoading) return;
    soundEngine.playUiClick();
    const cleanName = chosenName.trim() || 'PulsePlayer';
    setIsLoading(true);
    setStatusLabel('Anmeldung wird geprüft...');

    const t1 = window.setTimeout(() => {
      setStatusLabel('Profil & Rank werden geladen...');
    }, 650);

    const t2 = window.setTimeout(() => {
      setStatusLabel('Bereit! Willkommen bei CrazyPulse.');
    }, 1400);

    const t3 = window.setTimeout(() => {
      soundEngine.playCountdownGo();
      onCompleteLogin(cleanName);
    }, 2000);

    timersRef.current = [t1, t2, t3];
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    startLoginFlow(username);
  };

  if (isLoading) {
    return (
      <div className="login-screen is-loading">
        <img src={loginBackdrop} alt="" className="login-bg-img" />
        <div className="login-bg-wash" />

        <div className="login-loading-card">
          <div className="login-pulse-badge">
            <Sparkles size={14} />
            <span>CRAZYPULSE ANMELDUNG</span>
          </div>

          <div className="login-circle-wrap" aria-label="Lädt">
            <svg className="login-circle-svg" viewBox="0 0 88 88" fill="none">
              <defs>
                <linearGradient
                  id="loginCircleGrad"
                  x1="8"
                  y1="8"
                  x2="80"
                  y2="80"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop stopColor="#a78bfa" />
                  <stop offset="0.5" stopColor="#7c3aed" />
                  <stop offset="1" stopColor="#ec4899" />
                </linearGradient>
              </defs>
              <circle
                className="login-circle-track"
                cx="44"
                cy="44"
                r="34"
                strokeWidth="6"
              />
              <circle
                className="login-circle-spin"
                cx="44"
                cy="44"
                r="34"
                stroke="url(#loginCircleGrad)"
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray="128 86"
              />
            </svg>
          </div>

          <h2>Wird angemeldet...</h2>
          <p className="login-loading-sub">{statusLabel}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="login-screen">
      <img src={loginBackdrop} alt="" className="login-bg-img" />
      <div className="login-bg-wash" />

      <div className="petal-layer" aria-hidden="true">
        <span className="petal p1" />
        <span className="petal p2" />
        <span className="petal p3" />
        <span className="petal p4" />
      </div>

      <div className="login-card">
        <div className="login-brand-row">
          <span className="login-pulse-badge">
            <Sparkles size={13} />
            <span>ACCOUNT LOGIN</span>
          </span>
          <span className="login-secure-pill">
            <ShieldCheck size={13} />
            <span>CrazyPulse ID</span>
          </span>
        </div>

        <h1 className="login-title">
          <span className="title-crazy">Crazy</span>
          <span className="title-pulse">Pulse</span>
        </h1>
        <p className="login-subtitle">
          Melde dich an, um mit deinem Profil, Freunden und Servern durchzustarten.
        </p>

        <form className="login-form" onSubmit={handleSubmit}>
          <label className="login-field">
            <span className="login-field-label">
              <User size={14} /> Spielername oder Konto
            </span>
            <input
              type="text"
              className="settings-text-input"
              maxLength={24}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="PulsePlayer"
            />
          </label>

          <label className="login-field">
            <span className="login-field-label">
              <Lock size={14} /> Passwort
            </span>
            <input
              type="password"
              className="settings-text-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="•••••••• (optional in Vorschau)"
            />
          </label>

          <button type="submit" className="btn btn-violet login-submit-btn">
            <LogIn size={18} />
            <span>Login</span>
            <ArrowRight size={16} />
          </button>
        </form>

        <div className="login-footer-row">
          <button
            type="button"
            className="btn btn-light-ghost login-guest-btn"
            onClick={() => startLoginFlow(username || 'PulsePlayer')}
          >
            Schnellstart als {username.trim() || 'PulsePlayer'}
          </button>
        </div>
      </div>
    </div>
  );
};
