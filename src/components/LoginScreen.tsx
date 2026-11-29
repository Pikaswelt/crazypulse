import React, { useState } from 'react';
import {
  LogIn,
  Sparkles,
  User,
  Lock,
  Loader2,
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
  const [progress, setProgress] = useState(initialLoading ? 68 : 0);
  const [statusLabel, setStatusLabel] = useState(
    initialLoading ? 'Verbinde mit CrazyPulse Konto...' : ''
  );

  const startLoginFlow = (chosenName: string) => {
    if (isLoading) return;
    soundEngine.playUiClick();
    const cleanName = chosenName.trim() || 'PulsePlayer';
    setIsLoading(true);
    setProgress(22);
    setStatusLabel('Anmeldung wird geprüft...');

    window.setTimeout(() => {
      setProgress(64);
      setStatusLabel('Profil & Cloud-Status werden geladen...');
    }, 420);

    window.setTimeout(() => {
      setProgress(100);
      setStatusLabel('Bereit! Willkommen bei CrazyPulse.');
    }, 980);

    window.setTimeout(() => {
      soundEngine.playCountdownGo();
      onCompleteLogin(cleanName);
    }, 1360);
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

          <svg
            className="login-ecg-svg"
            viewBox="0 0 220 56"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              className="intro-ecg-path"
              d="M0 28 H64 L76 12 L88 44 L102 6 L116 48 L128 20 L138 28 H220"
              stroke="url(#loginPulseGrad)"
              strokeWidth="3.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <defs>
              <linearGradient
                id="loginPulseGrad"
                x1="0"
                y1="28"
                x2="220"
                y2="28"
                gradientUnits="userSpaceOnUse"
              >
                <stop stopColor="#a78bfa" />
                <stop offset="0.5" stopColor="#7c3aed" />
                <stop offset="1" stopColor="#ec4899" />
              </linearGradient>
            </defs>
          </svg>

          <h2>
            <Loader2 size={20} className="spin" />
            <span>Wird angemeldet...</span>
          </h2>
          <p className="login-loading-sub">{statusLabel}</p>

          <div className="login-loading-track">
            <div
              className="login-loading-fill"
              style={{ width: `${Math.max(12, progress)}%` }}
            />
          </div>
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
