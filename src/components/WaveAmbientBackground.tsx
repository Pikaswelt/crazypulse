import React, { useEffect, useRef, useState } from 'react';
import { DEFAULT_PALETTE, SongColorPalette } from '../utils/colorPalette';
import { isTvMode } from '../platform/tvMode';

interface WaveAmbientBackgroundProps {
  palette: SongColorPalette;
  /** 'light' for Library/Room glass UI, 'dark' for Countdown cinematic stage */
  tone?: 'light' | 'dark';
  thumbnailUrl?: string;
}

function paletteToStyle(p: SongColorPalette): React.CSSProperties {
  return {
    '--wave-c1': p.primary,
    '--wave-c2': p.secondary,
    '--wave-c3': p.accent,
    '--wave-c1-rgb': p.primaryRgb,
    '--wave-c2-rgb': p.secondaryRgb,
    '--wave-c3-rgb': p.accentRgb,
    '--wave-soft-bg': p.softBg,
    '--wave-deep-bg': p.deepBg,
  } as React.CSSProperties;
}

/**
 * Animated wave-like gradient background inspired by the selected song/video colors.
 * Whenever the palette changes, a smooth fluid wave curtain ripples across the screen
 * from the previous colors into the new song's animated gradient waves.
 */
export const WaveAmbientBackground: React.FC<WaveAmbientBackgroundProps> = ({
  palette,
  tone = 'light',
  thumbnailUrl,
}) => {
  const [basePalette, setBasePalette] = useState<SongColorPalette>(palette || DEFAULT_PALETTE);
  const [incomingPalette, setIncomingPalette] = useState<SongColorPalette | null>(null);
  const [rippleKey, setRippleKey] = useState(0);
  const [loadedThumbUrl, setLoadedThumbUrl] = useState<string>('');
  const getPaletteSig = (p: SongColorPalette) =>
    `${p.id}|${p.primary}|${p.secondary}|${p.accent}`;
  const currentSigRef = useRef(getPaletteSig(palette || DEFAULT_PALETTE));

  useEffect(() => {
    if (!palette) return;
    const nextSig = getPaletteSig(palette);
    if (nextSig === currentSigRef.current) {
      setBasePalette(palette);
      return;
    }
    currentSigRef.current = nextSig;
    setIncomingPalette(palette);
    setRippleKey((k) => k + 1);

    const timer = window.setTimeout(() => {
      setBasePalette(palette);
      setIncomingPalette(null);
    }, 480);

    return () => window.clearTimeout(timer);
  }, [palette]);

  const thumbVisible = Boolean(thumbnailUrl && loadedThumbUrl === thumbnailUrl);

  // Ultra-low-RAM single-layer gradient for VIDAA / 1 GB Smart TV browsers
  if (isTvMode()) {
    const active = palette || DEFAULT_PALETTE;
    return (
      <div className="wave-ambient-root is-tv-lite" aria-hidden="true">
        <div
          className={`wave-ambient-layer is-${tone} is-tv-lite-layer`}
          style={paletteToStyle(active)}
        >
          <div className="wave-mesh-base" />
        </div>
      </div>
    );
  }

  const renderWaveLayer = (p: SongColorPalette, extraClass = '') => (
    <div
      className={`wave-ambient-layer is-${tone} ${extraClass}`}
      style={paletteToStyle(p)}
    >
      {thumbnailUrl && (
        <img
          src={thumbnailUrl}
          alt=""
          className={`wave-thumb-echo ${thumbVisible ? 'is-loaded' : ''}`}
          onLoad={() => setLoadedThumbUrl(thumbnailUrl)}
        />
      )}
      <div className="wave-mesh-base" />
      <div className="wave-orb wave-orb-a" />
      <div className="wave-orb wave-orb-b" />
      <div className="wave-orb wave-orb-c" />

      {/* Animated layered SVG gradient waves */}
      <svg
        className="wave-svg wave-svg-back"
        viewBox="0 0 1440 320"
        preserveAspectRatio="none"
      >
        <path d="M0,192 C240,112 480,272 720,192 C960,112 1200,256 1440,176 L1440,320 L0,320 Z" />
      </svg>
      <svg
        className="wave-svg wave-svg-mid"
        viewBox="0 0 1440 320"
        preserveAspectRatio="none"
      >
        <path d="M0,224 C320,296 640,128 960,208 C1180,264 1320,176 1440,216 L1440,320 L0,320 Z" />
      </svg>
      <svg
        className="wave-svg wave-svg-front"
        viewBox="0 0 1440 320"
        preserveAspectRatio="none"
      >
        <path d="M0,256 C280,196 560,308 880,236 C1140,180 1300,260 1440,228 L1440,320 L0,320 Z" />
      </svg>
      <div className="wave-glass-veil" />
    </div>
  );

  return (
    <div className="wave-ambient-root" aria-hidden="true">
      {renderWaveLayer(basePalette, 'is-base')}
      {incomingPalette && (
        <React.Fragment key={rippleKey}>
          {renderWaveLayer(incomingPalette, 'is-incoming-wave')}
        </React.Fragment>
      )}
    </div>
  );
};
