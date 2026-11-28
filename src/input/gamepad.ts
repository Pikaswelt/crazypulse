import { useEffect, useState } from 'react';
import { ControllerIconStyle } from '../types/game';

export type ControllerBrand = 'xbox' | 'playstation' | 'nintendo';

export type GamepadButtonId =
  | 'south'
  | 'east'
  | 'west'
  | 'north'
  | 'lb'
  | 'rb'
  | 'lt'
  | 'rt'
  | 'dpad-up'
  | 'dpad-down'
  | 'dpad-left'
  | 'dpad-right'
  | 'start'
  | 'lstick'
  | 'rstick';

export interface GamepadStatus {
  connected: boolean;
  id: string;
  name: string;
  brand: ControllerBrand;
}

export interface NoteGamepadBinding {
  noteNum: number;
  buttonIndex: number;
  buttonId: GamepadButtonId;
}

/**
 * Standard W3C Gamepad mapping for CrazyPulse note numbers 1..9:
 * - 1..4: Face buttons (A/B/X/Y or Cross/Circle/Square/Triangle)
 * - 5..6: Bumpers (LB/RB or L1/R1)
 * - 7..9: D-Pad Left / Right / Up
 */
export const NOTE_GAMEPAD_BINDINGS: NoteGamepadBinding[] = [
  { noteNum: 1, buttonIndex: 0, buttonId: 'south' },
  { noteNum: 2, buttonIndex: 1, buttonId: 'east' },
  { noteNum: 3, buttonIndex: 2, buttonId: 'west' },
  { noteNum: 4, buttonIndex: 3, buttonId: 'north' },
  { noteNum: 5, buttonIndex: 4, buttonId: 'lb' },
  { noteNum: 6, buttonIndex: 5, buttonId: 'rb' },
  { noteNum: 7, buttonIndex: 14, buttonId: 'dpad-left' },
  { noteNum: 8, buttonIndex: 15, buttonId: 'dpad-right' },
  { noteNum: 9, buttonIndex: 12, buttonId: 'dpad-up' },
];

export const TRIGGER_CLICK_BUTTONS = [6, 7]; // LT / RT (L2 / R2)

export function detectControllerBrand(rawId: string): ControllerBrand {
  const id = (rawId || '').toLowerCase();
  if (
    id.includes('playstation') ||
    id.includes('dualsense') ||
    id.includes('dualshock') ||
    id.includes('sony') ||
    id.includes('054c') ||
    id.includes('wireless controller')
  ) {
    return 'playstation';
  }
  if (
    id.includes('nintendo') ||
    id.includes('switch') ||
    id.includes('joy-con') ||
    id.includes('pro controller') ||
    id.includes('057e')
  ) {
    return 'nintendo';
  }
  return 'xbox';
}

export function resolveControllerBrand(
  rawId: string,
  preferred?: ControllerIconStyle
): ControllerBrand {
  if (preferred && preferred !== 'auto') return preferred;
  return detectControllerBrand(rawId);
}

export function formatControllerName(rawId: string, brand: ControllerBrand): string {
  if (!rawId) {
    return brand === 'playstation'
      ? 'PlayStation Controller'
      : brand === 'nintendo'
      ? 'Switch Controller'
      : 'Xbox Controller';
  }
  const clean = rawId
    .replace(/\s*\(STANDARD GAMEPAD.*?\)/i, '')
    .replace(/\s*\(Vendor:.*?\)/i, '')
    .trim();
  if (clean.length > 0 && clean.length <= 30) return clean;
  if (brand === 'playstation') return 'DualSense / PlayStation';
  if (brand === 'nintendo') return 'Nintendo Pro / Joy-Con';
  return 'Xbox / XInput Controller';
}

export function getFirstConnectedGamepad(): Gamepad | null {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
    return null;
  }
  const pads = navigator.getGamepads();
  if (!pads) return null;
  for (let i = 0; i < pads.length; i++) {
    const gp = pads[i];
    if (gp && gp.connected) return gp;
  }
  return null;
}

export function getBindingForNote(noteNum: number): NoteGamepadBinding | undefined {
  return NOTE_GAMEPAD_BINDINGS.find((b) => b.noteNum === noteNum);
}

export function useGamepadStatus(preferredStyle: ControllerIconStyle = 'auto'): GamepadStatus {
  const readStatus = (): GamepadStatus => {
    const gp = getFirstConnectedGamepad();
    if (!gp) {
      return {
        connected: false,
        id: '',
        name: '',
        brand: preferredStyle === 'auto' ? 'xbox' : preferredStyle,
      };
    }
    const brand = resolveControllerBrand(gp.id, preferredStyle);
    return {
      connected: true,
      id: gp.id,
      name: formatControllerName(gp.id, brand),
      brand,
    };
  };

  const [status, setStatus] = useState<GamepadStatus>(readStatus);

  useEffect(() => {
    const sync = () => {
      const next = readStatus();
      setStatus((prev) =>
        prev.connected === next.connected &&
        prev.id === next.id &&
        prev.brand === next.brand
          ? prev
          : next
      );
    };

    sync();
    window.addEventListener('gamepadconnected', sync);
    window.addEventListener('gamepaddisconnected', sync);
    // Fallback poll for Electron/Chromium when gamepad was already plugged in before focus
    const timer = window.setInterval(sync, 1200);

    return () => {
      window.removeEventListener('gamepadconnected', sync);
      window.removeEventListener('gamepaddisconnected', sync);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredStyle]);

  return status;
}
