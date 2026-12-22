import { getPlatform } from './bridge';
import { isTvMode } from './tvMode';

/**
 * Phones & tablets are fill-rate bound: full-screen blends and backdrop blurs above a
 * playing video cost far more than game logic. This mode trims those passes.
 * Smart TVs keep their own, stricter lite mode.
 */
let cachedMobilePerf: boolean | null = null;

export function isMobilePerfMode(): boolean {
  if (cachedMobilePerf !== null) return cachedMobilePerf;
  if (typeof window === 'undefined') return false;
  cachedMobilePerf =
    !isTvMode() &&
    (getPlatform() === 'android' ||
      Boolean(window.matchMedia?.('(hover: none) and (pointer: coarse)').matches));
  return cachedMobilePerf;
}

export function applyPerfModeClass(): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('is-mobile-perf', isMobilePerfMode());
}
