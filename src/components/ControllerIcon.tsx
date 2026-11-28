import React from 'react';
import { Gamepad2 } from 'lucide-react';
import {
  ControllerBrand,
  GamepadButtonId,
  getBindingForNote,
} from '../input/gamepad';

interface ControllerButtonIconProps {
  button: GamepadButtonId;
  brand?: ControllerBrand;
  size?: number;
  className?: string;
}

const XBOX_FACE: Record<'south' | 'east' | 'west' | 'north', { label: string; bg: string }> = {
  south: { label: 'A', bg: '#16a34a' },
  east: { label: 'B', bg: '#dc2626' },
  west: { label: 'X', bg: '#2563eb' },
  north: { label: 'Y', bg: '#ca8a04' },
};

const NINTENDO_FACE: Record<'south' | 'east' | 'west' | 'north', { label: string; bg: string }> = {
  south: { label: 'B', bg: '#dc2626' },
  east: { label: 'A', bg: '#16a34a' },
  west: { label: 'Y', bg: '#ca8a04' },
  north: { label: 'X', bg: '#2563eb' },
};

export const ControllerButtonIcon: React.FC<ControllerButtonIconProps> = ({
  button,
  brand = 'xbox',
  size = 22,
  className = '',
}) => {
  // PlayStation geometric symbols
  if (
    brand === 'playstation' &&
    (button === 'south' || button === 'east' || button === 'west' || button === 'north')
  ) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        className={`gp-btn-svg ${className}`}
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="10.5" fill="#1e1b2e" stroke="rgba(255,255,255,0.4)" strokeWidth="1.4" />
        {button === 'south' && (
          <path
            d="M8 8L16 16M16 8L8 16"
            stroke="#60a5fa"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        )}
        {button === 'east' && (
          <circle cx="12" cy="12" r="5" fill="none" stroke="#f87171" strokeWidth="2.3" />
        )}
        {button === 'west' && (
          <rect
            x="7.5"
            y="7.5"
            width="9"
            height="9"
            rx="1"
            fill="none"
            stroke="#f472b6"
            strokeWidth="2.2"
          />
        )}
        {button === 'north' && (
          <polygon
            points="12,6.5 17.2,16 6.8,16"
            fill="none"
            stroke="#4ade80"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
        )}
      </svg>
    );
  }

  // Xbox / Nintendo round face buttons
  if (button === 'south' || button === 'east' || button === 'west' || button === 'north') {
    const spec = brand === 'nintendo' ? NINTENDO_FACE[button] : XBOX_FACE[button];
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        className={`gp-btn-svg ${className}`}
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="10.5" fill={spec.bg} stroke="rgba(255,255,255,0.75)" strokeWidth="1.4" />
        <text
          x="12"
          y="12.8"
          textAnchor="middle"
          dominantBaseline="central"
          fill="#ffffff"
          fontSize="12"
          fontWeight="900"
          fontFamily="Inter, system-ui, sans-serif"
        >
          {spec.label}
        </text>
      </svg>
    );
  }

  // Bumpers & Triggers
  if (button === 'lb' || button === 'rb' || button === 'lt' || button === 'rt') {
    const labels: Record<'lb' | 'rb' | 'lt' | 'rt', string> =
      brand === 'playstation'
        ? { lb: 'L1', rb: 'R1', lt: 'L2', rt: 'R2' }
        : brand === 'nintendo'
        ? { lb: 'L', rb: 'R', lt: 'ZL', rt: 'ZR' }
        : { lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT' };
    const isTrigger = button === 'lt' || button === 'rt';
    return (
      <svg
        width={Math.round(size * 1.35)}
        height={size}
        viewBox="0 0 32 24"
        className={`gp-btn-svg ${className}`}
        aria-hidden="true"
      >
        <rect
          x="1.5"
          y="3"
          width="29"
          height="18"
          rx={isTrigger ? 7 : 5}
          fill="#2e2648"
          stroke="rgba(255,255,255,0.6)"
          strokeWidth="1.4"
        />
        <text
          x="16"
          y="12.5"
          textAnchor="middle"
          dominantBaseline="central"
          fill="#f5f3ff"
          fontSize="10.5"
          fontWeight="800"
          fontFamily="Inter, system-ui, sans-serif"
        >
          {labels[button]}
        </text>
      </svg>
    );
  }

  // D-Pad directions
  if (
    button === 'dpad-up' ||
    button === 'dpad-down' ||
    button === 'dpad-left' ||
    button === 'dpad-right'
  ) {
    const rot =
      button === 'dpad-up'
        ? 0
        : button === 'dpad-right'
        ? 90
        : button === 'dpad-down'
        ? 180
        : 270;
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        className={`gp-btn-svg ${className}`}
        aria-hidden="true"
      >
        <rect
          x="2"
          y="2"
          width="20"
          height="20"
          rx="5.5"
          fill="#241f3a"
          stroke="rgba(255,255,255,0.5)"
          strokeWidth="1.4"
        />
        <g transform={`rotate(${rot} 12 12)`}>
          <polygon points="12,5.5 16.8,12 13.8,12 13.8,17.5 10.2,17.5 10.2,12 7.2,12" fill="#e9d5ff" />
        </g>
      </svg>
    );
  }

  // Analog sticks
  if (button === 'lstick' || button === 'rstick') {
    const text = button === 'lstick' ? 'LS' : 'RS';
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        className={`gp-btn-svg ${className}`}
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="10.5" fill="#2e2648" stroke="rgba(192,132,252,0.85)" strokeWidth="1.5" />
        <circle cx="12" cy="12" r="7" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="1" />
        <text
          x="12"
          y="12.5"
          textAnchor="middle"
          dominantBaseline="central"
          fill="#ffffff"
          fontSize="9"
          fontWeight="800"
          fontFamily="Inter, system-ui, sans-serif"
        >
          {text}
        </text>
      </svg>
    );
  }

  // Start / Options / +
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={`gp-btn-svg ${className}`}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" fill="#2e2648" stroke="rgba(255,255,255,0.5)" strokeWidth="1.4" />
      <path d="M8 9H16M8 12H16M8 15H16" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
};

interface NoteControllerIconProps {
  noteNum: number;
  brand: ControllerBrand;
  size?: number;
}

export const NoteControllerIcon: React.FC<NoteControllerIconProps> = ({
  noteNum,
  brand,
  size = 20,
}) => {
  const binding = getBindingForNote(noteNum);
  if (!binding) return null;
  return <ControllerButtonIcon button={binding.buttonId} brand={brand} size={size} />;
};

interface ControllerStatusBadgeProps {
  connected: boolean;
  name: string;
  brand: ControllerBrand;
  onClick?: () => void;
}

export const ControllerStatusBadge: React.FC<ControllerStatusBadgeProps> = ({
  connected,
  name,
  brand,
  onClick,
}) => {
  if (!connected) return null;
  const brandLabel =
    brand === 'playstation' ? 'PS' : brand === 'nintendo' ? 'NS' : 'XB';
  return (
    <button
      type="button"
      className="gp-status-pill"
      onClick={onClick}
      title={`${name} verbunden — Navigation & Gameplay aktiv`}
    >
      <Gamepad2 size={15} />
      <span className="gp-brand-chip">{brandLabel}</span>
      <span className="gp-status-text">{name}</span>
      <ControllerButtonIcon button="south" brand={brand} size={16} />
    </button>
  );
};

interface ControllerNavHintsProps {
  brand: ControllerBrand;
  connected: boolean;
  inGame?: boolean;
}

export const ControllerNavHints: React.FC<ControllerNavHintsProps> = ({
  brand,
  connected,
  inGame = false,
}) => {
  if (!connected) return null;
  if (inGame) {
    return (
      <div className="gp-hint-bar is-ingame" aria-hidden="true">
        <span className="gp-hint-item">
          <ControllerButtonIcon button="lstick" brand={brand} size={17} />
          <span>Aim / Spin</span>
        </span>
        <span className="gp-hint-item">
          <ControllerButtonIcon button="south" brand={brand} size={17} />
          <ControllerButtonIcon button="rb" brand={brand} size={17} />
          <span>Hit</span>
        </span>
        <span className="gp-hint-item">
          <ControllerButtonIcon button="start" brand={brand} size={17} />
          <span>Pause</span>
        </span>
      </div>
    );
  }
  return (
    <div className="gp-hint-bar" aria-hidden="true">
      <span className="gp-hint-item">
        <ControllerButtonIcon button="lstick" brand={brand} size={16} />
        <span>Navigate</span>
      </span>
      <span className="gp-hint-item">
        <ControllerButtonIcon button="south" brand={brand} size={16} />
        <span>Select</span>
      </span>
      <span className="gp-hint-item">
        <ControllerButtonIcon button="east" brand={brand} size={16} />
        <span>Back</span>
      </span>
    </div>
  );
};
