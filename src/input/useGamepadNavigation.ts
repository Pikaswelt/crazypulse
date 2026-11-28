import { useEffect, useRef } from 'react';
import { getFirstConnectedGamepad } from './gamepad';
import { soundEngine } from '../audio/soundEffects';

interface UseGamepadNavigationOptions {
  enabled: boolean;
  onBack: () => void;
}

function isElementVisible(el: HTMLElement): boolean {
  if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function getFocusableElements(): HTMLElement[] {
  const modalBackdrop = document.querySelector('.modal-backdrop');
  const root: ParentNode = modalBackdrop || document;
  const candidates = Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]):not([type="hidden"]), [role="button"], .anime-song-card, .mp-song-tile'
    )
  );
  return candidates.filter((el) => isElementVisible(el));
}

function moveSpatialFocus(dx: number, dy: number): void {
  const list = getFocusableElements();
  if (list.length === 0) return;

  const active = document.activeElement as HTMLElement | null;
  if (!active || !list.includes(active)) {
    list[0].focus();
    list[0].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    soundEngine.playUiHover();
    return;
  }

  const cur = active.getBoundingClientRect();
  const cx = cur.left + cur.width / 2;
  const cy = cur.top + cur.height / 2;

  let best: HTMLElement | null = null;
  let bestScore = Infinity;

  for (const el of list) {
    if (el === active) continue;
    const r = el.getBoundingClientRect();
    const tx = r.left + r.width / 2;
    const ty = r.top + r.height / 2;
    const vx = tx - cx;
    const vy = ty - cy;

    // Must lie roughly in the requested direction
    if (dx > 0 && vx <= 8) continue;
    if (dx < 0 && vx >= -8) continue;
    if (dy > 0 && vy <= 8) continue;
    if (dy < 0 && vy >= -8) continue;

    const primary = dx !== 0 ? Math.abs(vx) : Math.abs(vy);
    const cross = dx !== 0 ? Math.abs(vy) : Math.abs(vx);
    const score = primary + cross * 2.1;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }

  // Fallback wrap around DOM order for vertical menus
  if (!best) {
    const idx = list.indexOf(active);
    const nextIdx =
      dy > 0 || dx > 0
        ? (idx + 1) % list.length
        : (idx - 1 + list.length) % list.length;
    best = list[nextIdx];
  }

  if (best) {
    best.focus();
    best.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    soundEngine.playUiHover();
  }
}

/**
 * Enables full D-Pad / Stick / A / B navigation across menus, library, servers & modals
 * when gameplay is not active.
 */
export function useGamepadNavigation({ enabled, onBack }: UseGamepadNavigationOptions): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!enabled) return;

    let rafId = 0;
    const prevButtons = new Map<number, boolean>();
    let lastMoveMs = 0;
    let lastStickDir: 'up' | 'down' | 'left' | 'right' | null = null;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const gp = getFirstConnectedGamepad();
      if (!gp) {
        prevButtons.clear();
        lastStickDir = null;
        return;
      }

      const justPressed = (idx: number) => {
        const down = Boolean(gp.buttons[idx]?.pressed);
        const was = prevButtons.get(idx) ?? false;
        prevButtons.set(idx, down);
        return down && !was;
      };

      const aPressed = justPressed(0);
      const bPressed = justPressed(1);
      const lbPressed = justPressed(4);
      const rbPressed = justPressed(5);
      const dUp = justPressed(12);
      const dDown = justPressed(13);
      const dLeft = justPressed(14);
      const dRight = justPressed(15);

      const ax = gp.axes[0] ?? 0;
      const ay = gp.axes[1] ?? 0;
      let stickDir: 'up' | 'down' | 'left' | 'right' | null = null;
      if (Math.abs(ax) > 0.58 || Math.abs(ay) > 0.58) {
        if (Math.abs(ax) > Math.abs(ay)) {
          stickDir = ax > 0 ? 'right' : 'left';
        } else {
          stickDir = ay > 0 ? 'down' : 'up';
        }
      }

      const stickRepeatReady =
        stickDir !== null &&
        (stickDir !== lastStickDir || now - lastMoveMs > 195);
      lastStickDir = stickDir;

      if (dUp || (stickRepeatReady && stickDir === 'up')) {
        lastMoveMs = now;
        moveSpatialFocus(0, -1);
      } else if (dDown || (stickRepeatReady && stickDir === 'down')) {
        lastMoveMs = now;
        moveSpatialFocus(0, 1);
      } else if (dLeft || (stickRepeatReady && stickDir === 'left')) {
        lastMoveMs = now;
        const active = document.activeElement as HTMLInputElement | null;
        if (active && active.tagName === 'INPUT' && active.type === 'range') {
          const step = Number(active.step) || 1;
          const min = Number(active.min) || 0;
          const next = Math.max(min, Number(active.value) - step);
          const nativeSetter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            'value'
          )?.set;
          nativeSetter?.call(active, String(next));
          active.dispatchEvent(new Event('input', { bubbles: true }));
          active.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          moveSpatialFocus(-1, 0);
        }
      } else if (dRight || (stickRepeatReady && stickDir === 'right')) {
        lastMoveMs = now;
        const active = document.activeElement as HTMLInputElement | null;
        if (active && active.tagName === 'INPUT' && active.type === 'range') {
          const step = Number(active.step) || 1;
          const max = Number(active.max) || 100;
          const next = Math.min(max, Number(active.value) + step);
          const nativeSetter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            'value'
          )?.set;
          nativeSetter?.call(active, String(next));
          active.dispatchEvent(new Event('input', { bubbles: true }));
          active.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          moveSpatialFocus(1, 0);
        }
      }

      if (lbPressed || rbPressed) {
        const diffCards = Array.from(document.querySelectorAll<HTMLElement>('.diff-card'));
        if (diffCards.length > 0) {
          const curIdx = diffCards.findIndex((c) => c.classList.contains('active'));
          const baseIdx = curIdx === -1 ? 0 : curIdx;
          const nextIdx = rbPressed
            ? (baseIdx + 1) % diffCards.length
            : (baseIdx - 1 + diffCards.length) % diffCards.length;
          diffCards[nextIdx].click();
          soundEngine.playUiClick();
        }
      }

      if (aPressed) {
        const active = document.activeElement as HTMLElement | null;
        const list = getFocusableElements();
        if (active && list.includes(active)) {
          active.click();
        } else {
          const playBtn = document.querySelector<HTMLElement>('.slanted-play-btn, .btn-play-now');
          if (playBtn && isElementVisible(playBtn)) {
            playBtn.click();
          } else if (list[0]) {
            list[0].focus();
            list[0].click();
          }
        }
      }

      if (bPressed) {
        soundEngine.playUiBack();
        onBackRef.current();
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [enabled]);
}
