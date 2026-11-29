import { useEffect } from 'react';
import { soundEngine } from '../audio/soundEffects';

const TOUCH_HOVER_SELECTOR = [
  'button:not([disabled])',
  '[role="button"]',
  '.menu-nav-btn',
  '.anime-song-card',
  '.diff-card',
  '.mode-toggle-btn',
  '.nofail-toggle',
  '.mp-song-tile',
  '.mp-card',
  '.srv-card',
  '.srv-mode-btn',
  '.gp-style-btn',
  '.filter-chip',
  '.icon-btn-light',
  '.icon-btn-sm',
  '.menu-friends-pill',
  '.menu-profile-pill',
  '.menu-server-pill',
  '.gp-status-pill',
  '.settings-tab-btn',
  '.avatar-pick-card',
  '.ranking-row',
  '.paste-chip',
  '.reaction-chip',
  '.rechart-btn',
  '.mp-inline-diff-btn',
  '.menu-hero-hotspot',
].join(', ');

/**
 * Mirrors PC mouse-hover highlighting when dragging/swiping a finger across
 * UI buttons, song cards, and menu items on touchscreens.
 */
export function useTouchHover(enabled: boolean): void {
  useEffect(() => {
    let activePointerId: number | null = null;
    let currentEl: HTMLElement | null = null;
    let clearTimer: number | null = null;

    const clearCurrent = () => {
      if (clearTimer !== null) {
        window.clearTimeout(clearTimer);
        clearTimer = null;
      }
      if (currentEl) {
        currentEl.classList.remove('touch-hover');
        currentEl = null;
      }
    };

    if (!enabled) {
      clearCurrent();
      return;
    }

    const updateTargetAt = (clientX: number, clientY: number, playSound: boolean) => {
      if (clearTimer !== null) {
        window.clearTimeout(clearTimer);
        clearTimer = null;
      }

      const hit = document.elementFromPoint(clientX, clientY);
      const matched = hit?.closest<HTMLElement>(TOUCH_HOVER_SELECTOR) ?? null;
      const next =
        matched &&
        !matched.hasAttribute('disabled') &&
        matched.getAttribute('aria-disabled') !== 'true'
          ? matched
          : null;

      if (next === currentEl) return;

      if (currentEl) {
        currentEl.classList.remove('touch-hover');
      }
      currentEl = next;

      if (currentEl) {
        currentEl.classList.add('touch-hover');
        if (playSound && !currentEl.classList.contains('menu-hero-hotspot')) {
          soundEngine.playUiHover();
        }
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      activePointerId = e.pointerId;
      updateTargetAt(e.clientX, e.clientY, true);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      updateTargetAt(e.clientX, e.clientY, true);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      activePointerId = null;
      if (clearTimer !== null) window.clearTimeout(clearTimer);
      clearTimer = window.setTimeout(clearCurrent, 110);
    };

    const onPointerCancel = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      activePointerId = null;
      clearCurrent();
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    window.addEventListener('blur', clearCurrent);

    return () => {
      clearCurrent();
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      window.removeEventListener('blur', clearCurrent);
    };
  }, [enabled]);
}
