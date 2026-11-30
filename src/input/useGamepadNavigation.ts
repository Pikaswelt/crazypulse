import { useEffect, useRef } from 'react';
import { getFirstConnectedGamepad } from './gamepad';
import { soundEngine } from '../audio/soundEffects';
import { isTvMode } from '../platform/tvMode';

interface UseGamepadNavigationOptions {
  enabled: boolean;
  onBack: () => void;
}

let controllerNavActive = false;

export function clearGamepadFocus(): void {
  document.querySelectorAll<HTMLElement>('.gp-focus').forEach((node) => {
    node.classList.remove('gp-focus');
  });
}

export function applyGamepadFocus(el: HTMLElement | null): void {
  clearGamepadFocus();
  if (!el) return;
  el.classList.add('gp-focus');
  try {
    el.focus({ preventScroll: true });
  } catch {
    el.focus();
  }
  el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function isElementVisible(el: HTMLElement): boolean {
  if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export function getGamepadFocusableElements(customRoot?: ParentNode | null): HTMLElement[] {
  const modalBackdrop = customRoot ? null : document.querySelector('.modal-backdrop');
  const root: ParentNode = customRoot || modalBackdrop || document;
  const candidates = Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [role="button"], .anime-song-card, .mp-song-tile'
    )
  );
  return candidates.filter((el) => isElementVisible(el));
}

export function getPreferredInitialFocus(customRoot?: ParentNode | null): HTMLElement | null {
  const list = getGamepadFocusableElements(customRoot);
  if (list.length === 0) return null;
  if (!customRoot && !document.querySelector('.modal-backdrop')) {
    const preferred =
      list.find((el) => el.classList.contains('menu-nav-btn')) ||
      list.find((el) => el.classList.contains('anime-song-card') && el.classList.contains('selected')) ||
      list.find((el) => el.classList.contains('anime-song-card')) ||
      list.find((el) => el.classList.contains('slanted-play-btn'));
    if (preferred) return preferred;
  }
  return list[0];
}

export function moveGamepadSpatialFocus(
  dx: number,
  dy: number,
  customRoot?: ParentNode | null
): void {
  const list = getGamepadFocusableElements(customRoot);
  if (list.length === 0) return;

  const gpFocused = document.querySelector<HTMLElement>('.gp-focus');
  const activeDoc = document.activeElement as HTMLElement | null;
  const current =
    (gpFocused && list.includes(gpFocused) ? gpFocused : null) ||
    (activeDoc && list.includes(activeDoc) ? activeDoc : null);

  if (!current) {
    const first = getPreferredInitialFocus(customRoot);
    applyGamepadFocus(first);
    soundEngine.playUiHover();
    return;
  }

  const cur = current.getBoundingClientRect();
  const cx = cur.left + cur.width / 2;
  const cy = cur.top + cur.height / 2;

  let best: HTMLElement | null = null;
  let bestScore = Infinity;

  for (const el of list) {
    if (el === current) continue;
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

  // Fallback wrap around list order for linear menus
  if (!best) {
    const idx = list.indexOf(current);
    const nextIdx =
      dy > 0 || dx > 0
        ? (idx + 1) % list.length
        : (idx - 1 + list.length) % list.length;
    best = list[nextIdx];
  }

  if (best) {
    applyGamepadFocus(best);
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
    if (!enabled) {
      clearGamepadFocus();
      return;
    }

    const onPointerOrMouse = (e: Event) => {
      if (e.isTrusted) {
        controllerNavActive = false;
        clearGamepadFocus();
      }
    };
    window.addEventListener('pointerdown', onPointerOrMouse, true);
    window.addEventListener('mousemove', onPointerOrMouse, { passive: true });

    let rafId = 0;
    const prevButtons = new Map<number, boolean>();
    let lastMoveMs = 0;
    let lastStickDir: 'up' | 'down' | 'left' | 'right' | null = null;

    const ensureFocusedIfActive = () => {
      if (!controllerNavActive) return;
      const list = getGamepadFocusableElements();
      if (list.length === 0) return;
      const current = document.querySelector<HTMLElement>('.gp-focus');
      if (!current || !list.includes(current)) {
        applyGamepadFocus(getPreferredInitialFocus());
      }
    };

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const gp = getFirstConnectedGamepad();
      if (!gp) {
        prevButtons.clear();
        lastStickDir = null;
        return;
      }

      ensureFocusedIfActive();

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
        controllerNavActive = true;
        lastMoveMs = now;
        moveGamepadSpatialFocus(0, -1);
      } else if (dDown || (stickRepeatReady && stickDir === 'down')) {
        controllerNavActive = true;
        lastMoveMs = now;
        moveGamepadSpatialFocus(0, 1);
      } else if (dLeft || (stickRepeatReady && stickDir === 'left')) {
        controllerNavActive = true;
        lastMoveMs = now;
        const active = (document.querySelector('.gp-focus') || document.activeElement) as HTMLInputElement | null;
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
          moveGamepadSpatialFocus(-1, 0);
        }
      } else if (dRight || (stickRepeatReady && stickDir === 'right')) {
        controllerNavActive = true;
        lastMoveMs = now;
        const active = (document.querySelector('.gp-focus') || document.activeElement) as HTMLInputElement | null;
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
          moveGamepadSpatialFocus(1, 0);
        }
      }

      if (lbPressed || rbPressed) {
        controllerNavActive = true;
        const tabBtns = Array.from(
          document.querySelectorAll<HTMLElement>('.modal-backdrop .settings-tab-btn')
        ).filter((el) => isElementVisible(el));
        if (tabBtns.length > 0) {
          const curIdx = tabBtns.findIndex((t) => t.classList.contains('active'));
          const baseIdx = curIdx === -1 ? 0 : curIdx;
          const nextIdx = rbPressed
            ? (baseIdx + 1) % tabBtns.length
            : (baseIdx - 1 + tabBtns.length) % tabBtns.length;
          tabBtns[nextIdx].click();
          applyGamepadFocus(tabBtns[nextIdx]);
          soundEngine.playUiClick();
        } else {
          const diffCards = Array.from(document.querySelectorAll<HTMLElement>('.diff-card'));
          if (diffCards.length > 0) {
            const curIdx = diffCards.findIndex((c) => c.classList.contains('active'));
            const baseIdx = curIdx === -1 ? 0 : curIdx;
            const nextIdx = rbPressed
              ? (baseIdx + 1) % diffCards.length
              : (baseIdx - 1 + diffCards.length) % diffCards.length;
            diffCards[nextIdx].click();
            applyGamepadFocus(diffCards[nextIdx]);
            soundEngine.playUiClick();
          }
        }
      }

      if (aPressed) {
        controllerNavActive = true;
        const list = getGamepadFocusableElements();
        const gpEl = document.querySelector<HTMLElement>('.gp-focus');
        const activeDoc = document.activeElement as HTMLElement | null;
        const target =
          (gpEl && list.includes(gpEl) ? gpEl : null) ||
          (activeDoc && list.includes(activeDoc) ? activeDoc : null);
        if (target) {
          const wasSongCard = target.classList.contains('anime-song-card');
          const wasDiffCard = target.classList.contains('diff-card');
          applyGamepadFocus(target);
          target.click();

          if (wasSongCard) {
            requestAnimationFrame(() => {
              const nextDiff =
                document.querySelector<HTMLElement>('.diff-card.active') ||
                document.querySelector<HTMLElement>('.diff-card');
              if (nextDiff && isElementVisible(nextDiff)) {
                applyGamepadFocus(nextDiff);
              }
            });
          } else if (wasDiffCard) {
            requestAnimationFrame(() => {
              const playBtn = document.querySelector<HTMLElement>(
                '.slanted-play-btn, .btn-play-now'
              );
              if (playBtn && isElementVisible(playBtn)) {
                applyGamepadFocus(playBtn);
              }
            });
          }
        } else {
          const fallback = getPreferredInitialFocus();
          if (fallback) {
            applyGamepadFocus(fallback);
            fallback.click();
          }
        }
      }

      if (bPressed) {
        controllerNavActive = true;
        soundEngine.playUiBack();
        onBackRef.current();
      }
    };

    rafId = requestAnimationFrame(tick);

    // Smart TV Remote navigation (VIDAA / Hisense / Tizen / webOS D-Pad + OK + Back)
    const tvActive = isTvMode();
    let tvInitTimer: number | null = null;
    if (tvActive) {
      tvInitTimer = window.setTimeout(() => {
        if (!document.querySelector('.gp-focus')) {
          const initial = getPreferredInitialFocus();
          if (initial) applyGamepadFocus(initial);
        }
      }, 120);
    }

    const onTvRemoteKeyDown = (e: KeyboardEvent) => {
      if (!tvActive) return;
      const activeTag = (document.activeElement?.tagName || '').toLowerCase();
      const isTextInput =
        activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select';
      const kc = e.keyCode || e.which || 0;

      const isBackKey =
        e.key === 'Escape' ||
        e.key === 'BrowserBack' ||
        e.key === 'GoBack' ||
        kc === 461 || // webOS / VIDAA Back
        kc === 10009 || // Tizen Return
        (e.key === 'Backspace' && !isTextInput);

      if (isBackKey) {
        e.preventDefault();
        soundEngine.playUiBack();
        onBackRef.current();
        return;
      }

      if (isTextInput && e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== 'Escape') {
        return;
      }

      if (e.key === 'ArrowUp' || kc === 38) {
        e.preventDefault();
        moveGamepadSpatialFocus(0, -1);
      } else if (e.key === 'ArrowDown' || kc === 40) {
        e.preventDefault();
        moveGamepadSpatialFocus(0, 1);
      } else if (e.key === 'ArrowLeft' || kc === 37) {
        e.preventDefault();
        moveGamepadSpatialFocus(-1, 0);
      } else if (e.key === 'ArrowRight' || kc === 39) {
        e.preventDefault();
        moveGamepadSpatialFocus(1, 0);
      } else if (e.key === 'Enter' || kc === 13) {
        const focused = document.querySelector<HTMLElement>('.gp-focus');
        if (focused && isElementVisible(focused)) {
          e.preventDefault();
          soundEngine.playUiClick();
          const wasSongCard = focused.classList.contains('anime-song-card');
          const wasDiffCard = focused.classList.contains('diff-card');
          focused.click();
          if (wasSongCard) {
            requestAnimationFrame(() => {
              const playBtn = document.querySelector<HTMLElement>('.slanted-play-btn');
              if (playBtn && isElementVisible(playBtn)) applyGamepadFocus(playBtn);
            });
          } else if (wasDiffCard) {
            requestAnimationFrame(() => {
              const playBtn = document.querySelector<HTMLElement>('.slanted-play-btn, .btn-play-now');
              if (playBtn && isElementVisible(playBtn)) applyGamepadFocus(playBtn);
            });
          }
        } else {
          const initial = getPreferredInitialFocus();
          if (initial) {
            e.preventDefault();
            applyGamepadFocus(initial);
          }
        }
      }
    };

    if (tvActive) {
      window.addEventListener('keydown', onTvRemoteKeyDown);
    }

    return () => {
      cancelAnimationFrame(rafId);
      if (tvInitTimer !== null) window.clearTimeout(tvInitTimer);
      if (tvActive) {
        window.removeEventListener('keydown', onTvRemoteKeyDown);
      }
      window.removeEventListener('pointerdown', onPointerOrMouse, true);
      window.removeEventListener('mousemove', onPointerOrMouse);
    };
  }, [enabled]);
}
