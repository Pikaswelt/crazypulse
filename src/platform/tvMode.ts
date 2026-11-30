/**
 * Smart TV / VIDAA / 1 GB Low-RAM browser detection and server media resolution.
 *
 * Activates automatically on VIDAA (Hisense), Tizen, webOS, HbbTV, Opera TV, Vewd,
 * or low-memory browsers (<= 2 GB reported RAM), or manually via `?tv=1` / `?lite=1`.
 * Override off with `?tv=0`.
 */

const TV_UA_RE =
  /VIDAA|Hisense|SmartTV|SMART-TV|Tizen|Web0S|webOS|NetCast|HbbTV|Vewd|Opera TV|Odin|BRAVIA|AFTT|AFTM|AFTB|Android TV|GoogleTV|CrKey/i;

let cachedTvMode: boolean | null = null;

function readQueryParam(name: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}

export function isTvMode(): boolean {
  if (cachedTvMode !== null) return cachedTvMode;
  if (typeof window === 'undefined') return false;

  const tvParam = readQueryParam('tv') ?? readQueryParam('lite');
  if (tvParam === '1' || tvParam === 'true') {
    try {
      sessionStorage.setItem('crazypulse_tv_mode', '1');
    } catch {
      // ignore storage errors on restricted TV browsers
    }
    cachedTvMode = true;
    return true;
  }
  if (tvParam === '0' || tvParam === 'false') {
    try {
      sessionStorage.setItem('crazypulse_tv_mode', '0');
    } catch {
      // ignore
    }
    cachedTvMode = false;
    return false;
  }

  try {
    const saved = sessionStorage.getItem('crazypulse_tv_mode');
    if (saved === '1') {
      cachedTvMode = true;
      return true;
    }
    if (saved === '0') {
      cachedTvMode = false;
      return false;
    }
  } catch {
    // ignore
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const deviceMemory =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      : undefined;

  const detected =
    TV_UA_RE.test(ua) || (typeof deviceMemory === 'number' && deviceMemory > 0 && deviceMemory <= 2);

  cachedTvMode = detected;
  return detected;
}

export function isSmartTvUserAgent(): boolean {
  if (typeof navigator === 'undefined') return false;
  return TV_UA_RE.test(navigator.userAgent || '');
}

export function applyTvModeClass(): boolean {
  const active = isTvMode();
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('is-tv-mode', active);
  }
  return active;
}

/**
 * Returns the base HTTP origin for the CrazyPulse TV/Web server-side media streamer.
 * Priority: `?server=https://...` query param -> current http(s) origin (when served via web).
 */
export function getServerMediaBaseUrl(): string | null {
  if (typeof window === 'undefined') return null;

  const param = readQueryParam('server');
  if (param && param.trim()) {
    const cleaned = param.trim().replace(/\/+$/, '');
    const withProto = /^https?:\/\//i.test(cleaned) ? cleaned : `http://${cleaned}`;
    try {
      sessionStorage.setItem('crazypulse_tv_server', withProto);
    } catch {
      // ignore
    }
    return withProto;
  }

  try {
    const saved = sessionStorage.getItem('crazypulse_tv_server');
    if (saved) return saved;
  } catch {
    // ignore
  }

  const proto = window.location.protocol;
  if (proto === 'http:' || proto === 'https:') {
    return window.location.origin.replace(/\/+$/, '');
  }
  return null;
}

export function resolveServerAssetUrl(baseUrl: string, maybeRelative: string): string {
  if (!maybeRelative) return '';
  if (/^https?:\/\//i.test(maybeRelative) || maybeRelative.startsWith('data:')) {
    return maybeRelative;
  }
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const normalizedPath = maybeRelative.startsWith('/') ? maybeRelative : `/${maybeRelative}`;
  return `${normalizedBase}${normalizedPath}`;
}
