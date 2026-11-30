import React, { useEffect, useState } from 'react';
import introBg from '../assets/intro-bg.webp';

interface OpeningIntroProps {
  onComplete: () => void;
}

export const OpeningIntro: React.FC<OpeningIntroProps> = ({ onComplete }) => {
  const [fadingOut, setFadingOut] = useState(false);

  useEffect(() => {
    const fadeTimer = window.setTimeout(() => setFadingOut(true), 2100);
    const doneTimer = window.setTimeout(() => onComplete(), 2650);

    const handleSkip = () => {
      setFadingOut(true);
      window.setTimeout(() => onComplete(), 240);
    };
    window.addEventListener('keydown', handleSkip, { once: true });

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
      window.removeEventListener('keydown', handleSkip);
    };
  }, [onComplete]);

  return (
    <div
      className={`opening-intro ${fadingOut ? 'is-exiting' : ''}`}
      onClick={() => {
        setFadingOut(true);
        window.setTimeout(() => onComplete(), 220);
      }}
    >
      {/* Custom Sunburst 2.5 luminous anime splash backdrop */}
      <img src={introBg} alt="" className="intro-bg-img" />
      <div className="intro-bg-veil" />
      <div className="intro-sweep" />

      {/* Expanding luminous pulse rings */}
      <div className="intro-pulse-ring r1" aria-hidden="true" />
      <div className="intro-pulse-ring r2" aria-hidden="true" />

      {/* Floating ambient petals */}
      <div className="petal-layer" aria-hidden="true">
        <span className="petal p1" />
        <span className="petal p2" />
        <span className="petal p3" />
        <span className="petal p4" />
      </div>

      <div className="intro-center">
        <svg
          className="intro-ecg-svg"
          viewBox="0 0 460 92"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            className="intro-ecg-path"
            d="M0 48 H148 L168 22 L186 72 L208 10 L230 78 L248 36 L264 48 H460"
            stroke="url(#introPulseGrad)"
            strokeWidth="3.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <defs>
            <linearGradient
              id="introPulseGrad"
              x1="0"
              y1="45"
              x2="460"
              y2="45"
              gradientUnits="userSpaceOnUse"
            >
              <stop stopColor="#c4b5fd" stopOpacity="0.1" />
              <stop offset="0.35" stopColor="#7c3aed" />
              <stop offset="0.65" stopColor="#a855f7" />
              <stop offset="1" stopColor="#c4b5fd" stopOpacity="0.1" />
            </linearGradient>
          </defs>
        </svg>

        <h1 className="intro-logo">
          <span className="title-crazy">Crazy</span>
          <span className="title-pulse">Pulse</span>
        </h1>
        <div className="intro-underline" />
        <p className="intro-tagline">RHYTHM • PLAY • ENJOY</p>
      </div>
    </div>
  );
};
