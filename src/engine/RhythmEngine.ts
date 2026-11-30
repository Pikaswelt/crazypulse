import {
  Beatmap,
  DIFFICULTIES,
  HitObject,
  HitSlider,
  HitSpinner,
  JudgmentType,
  LiveHudState,
  PlayResult,
  PlaySettings,
  Point2D,
} from '../types/game';
import {
  JUDGMENT_COLORS,
  JUDGMENT_LABELS,
  JUDGMENT_POINTS,
  calculateAccuracy,
  calculateRank,
  evaluateTimingDelta,
  getHitWindows,
} from './scoring';
import {
  NOTE_GAMEPAD_BINDINGS,
  TRIGGER_CLICK_BUTTONS,
  getFirstConnectedGamepad,
} from '../input/gamepad';

type ObjectState = 'pending' | 'tracking' | 'hit' | 'missed';

interface RuntimeObject {
  obj: HitObject;
  pianoLane: number;
  state: ObjectState;
  judgment?: JudgmentType;
  hitAtMs?: number;
  trackingPointerId: number | null;
  trackingKeyNum: number | null;
  sliderHeldMs: number;
  sliderLastTickMs: number;
  sliderLostTracking: boolean;
  spinnerProgress: number;
  spinnerLastAngle: number | null;
}

interface PianoBoardRect {
  x: number;
  y: number;
  w: number;
  h: number;
  laneW: number;
  hitY: number;
  tileH: number;
  travelPx: number;
}

interface SparkParticle {
  angle: number;
  speed: number;
  size: number;
  kind: 'petal' | 'diamond' | 'dot';
  rot: number;
  rotSpeed: number;
}

interface HitEffect {
  x: number;
  y: number;
  color: string;
  label: string;
  createdAt: number;
  durationMs: number;
  isMiss: boolean;
  particles: SparkParticle[];
}

interface TrailNode {
  x: number;
  y: number;
  time: number;
}

interface ComboPulseWave {
  createdAt: number;
  durationMs: number;
  combo: number;
}

interface PlayfieldRect {
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
}

export interface RhythmEngineCallbacks {
  onHudUpdate: (hud: LiveHudState) => void;
  onFinish: (result: PlayResult) => void;
  onFail: (hud: LiveHudState) => void;
}

export interface RhythmEngineOptions {
  playbackRate?: number;
  suddenDeath?: boolean;
}

export class RhythmEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private video: HTMLVideoElement;
  private songId: string;
  private beatmap: Beatmap;
  private settings: PlaySettings;
  private callbacks: RhythmEngineCallbacks;
  private playbackRate = 1.0;
  private suddenDeath = false;

  private runtimeObjects: RuntimeObject[] = [];
  private effects: HitEffect[] = [];
  private trail: TrailNode[] = [];
  private comboWaves: ComboPulseWave[] = [];
  private activePointers = new Map<number, { x: number; y: number; type: string }>();
  private hoverPos: Point2D | null = null;
  private pressedKeys = new Set<number>();
  private controllerPressedNums = new Set<number>();
  private prevGamepadButtons = new Map<number, boolean>();
  private controllerCursor: Point2D = { x: 640, y: 360 };
  private controllerActive = false;
  private controllerSliderButtonIdx: number | null = null;
  private controllerSpinnerAngle: number | null = null;

  private rafId: number | null = null;
  private running = false;
  private paused = false;
  private finished = false;
  private failed = false;

  private smoothedTimeMs = 0;
  private lastFramePerfMs = 0;
  private lastHudEmitMs = 0;

  private score = 0;
  private combo = 0;
  private maxCombo = 0;
  private hp = 100;
  private perfect = 0;
  private great = 0;
  private ok = 0;
  private miss = 0;
  private missFlashAlpha = 0;
  private hitGlowAlpha = 0;

  private cssWidth = 1280;
  private cssHeight = 720;
  private dpr = 1;
  private playfield: PlayfieldRect = { x: 0, y: 0, w: 1280, h: 720, radius: 46 };
  private pianoBoard: PianoBoardRect = {
    x: 400,
    y: 80,
    w: 440,
    h: 580,
    laneW: 110,
    hitY: 550,
    tileH: 92,
    travelPx: 470,
  };
  private pianoLaneFlash = [0, 0, 0, 0];
  private pianoKeyLanes = new Set<number>();
  private pianoPointerLanes = new Map<number, number>();
  private cachedAuraGrad: CanvasGradient | null = null;
  private cachedMissGrad: CanvasGradient | null = null;
  private cachedPianoLaneGlowGrad: CanvasGradient | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    video: HTMLVideoElement,
    songId: string,
    beatmap: Beatmap,
    settings: PlaySettings,
    callbacks: RhythmEngineCallbacks,
    options?: RhythmEngineOptions
  ) {
    this.canvas = canvas;
    const context = canvas.getContext('2d', { alpha: true });
    if (!context) {
      throw new Error('Could not initialize 2D canvas context');
    }
    this.ctx = context;
    this.video = video;
    this.songId = songId;
    this.beatmap = beatmap;
    this.settings = { ...settings };
    this.callbacks = callbacks;
    this.playbackRate = Math.max(0.75, Math.min(1.5, options?.playbackRate ?? 1.0));
    this.suddenDeath = Boolean(options?.suddenDeath);
    this.video.playbackRate = this.playbackRate;

    // Ensure strict chronological sorting so early/late lookup NEVER skips valid circles
    const sorted = [...beatmap.objects].sort((a, b) => a.timeMs - b.timeMs);
    const laneBusyUntil = [-Infinity, -Infinity, -Infinity, -Infinity];
    let lastLane = -1;
    let lastTimeMs = -Infinity;

    this.runtimeObjects = sorted.map((obj) => {
      let lane = Math.max(0, Math.min(3, Math.floor(obj.x * 4)));
      // Avoid immediate same-lane doubles or colliding with an active hold tile
      for (let attempt = 0; attempt < 4; attempt++) {
        const candidate = (lane + attempt) % 4;
        const collidesHold = obj.timeMs < laneBusyUntil[candidate] + 90;
        const tooCloseSameLane = candidate === lastLane && obj.timeMs - lastTimeMs < 135;
        if (!collidesHold && !tooCloseSameLane) {
          lane = candidate;
          break;
        }
      }
      laneBusyUntil[lane] = 'endTimeMs' in obj ? obj.endTimeMs : obj.timeMs;
      lastLane = lane;
      lastTimeMs = obj.timeMs;

      return {
        obj,
        pianoLane: lane,
        state: 'pending',
        trackingPointerId: null,
        trackingKeyNum: null,
        sliderHeldMs: 0,
        sliderLastTickMs: obj.timeMs,
        sliderLostTracking: false,
        spinnerProgress: 0,
        spinnerLastAngle: null,
      };
    });

    this.resize();
    this.controllerCursor = {
      x: this.cssWidth * 0.5,
      y: this.cssHeight * 0.5,
    };
    this.bindEvents();
  }

  public updateSettings(next: PlaySettings): void {
    this.settings = { ...next };
    this.video.volume = Math.max(0, Math.min(1, next.musicVolume));
  }

  private isVibeMode(): boolean {
    return this.settings.gameMode === 'vibe';
  }

  private isPianoMode(): boolean {
    return this.settings.gameMode === 'piano';
  }

  private getEffectiveApproachMs(): number {
    if (this.isPianoMode()) {
      return Math.max(850, Math.round(this.beatmap.approachTimeMs * 1.18));
    }
    return this.isVibeMode()
      ? Math.max(340, Math.round(this.beatmap.approachTimeMs * 0.65))
      : this.beatmap.approachTimeMs;
  }

  private getVibeBounds() {
    const windows = getHitWindows(this.beatmap.difficulty);
    return {
      earlyMs: Math.max(95, Math.round(windows.great * 0.95)),
      lateMs: Math.max(120, Math.round(windows.ok * 0.85)),
    };
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.paused = false;
    this.finished = false;
    this.failed = false;
    this.video.volume = Math.max(0, Math.min(1, this.settings.musicVolume));
    this.smoothedTimeMs = this.video.currentTime * 1000;
    this.lastFramePerfMs = performance.now();
    this.emitHud(true);
    this.loop(this.lastFramePerfMs);
  }

  public pause(): void {
    this.paused = true;
    this.video.pause();
  }

  public resume(): void {
    if (this.finished || this.failed) return;
    this.paused = false;
    this.smoothedTimeMs = this.video.currentTime * 1000;
    this.lastFramePerfMs = performance.now();
    this.video.play().catch(() => {});
  }

  public destroy(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.unbindEvents();
  }

  public resize = (): void => {
    const rect = this.canvas.getBoundingClientRect();
    this.cssWidth = Math.max(1, rect.width);
    this.cssHeight = Math.max(1, rect.height);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.canvas.width = Math.round(this.cssWidth * this.dpr);
    this.canvas.height = Math.round(this.cssHeight * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const cx = this.cssWidth * 0.5;
    const cy = this.cssHeight * 0.5;
    const minDim = Math.min(this.cssWidth, this.cssHeight);
    const maxDim = Math.max(this.cssWidth, this.cssHeight);

    const aura = this.ctx.createRadialGradient(cx, cy, minDim * 0.38, cx, cy, maxDim * 0.76);
    aura.addColorStop(0, 'rgba(139, 92, 246, 0)');
    aura.addColorStop(1, 'rgba(139, 92, 246, 1)');
    this.cachedAuraGrad = aura;

    const miss = this.ctx.createRadialGradient(cx, cy, minDim * 0.34, cx, cy, maxDim * 0.72);
    miss.addColorStop(0, 'rgba(244, 63, 94, 0)');
    miss.addColorStop(1, 'rgba(244, 63, 94, 1)');
    this.cachedMissGrad = miss;

    const isPortrait = this.cssHeight > this.cssWidth;
    if (isPortrait) {
      const pfW = this.cssWidth * 0.9;
      const pfH = this.cssHeight * 0.68;
      const pfX = (this.cssWidth - pfW) * 0.5;
      const pfY = (this.cssHeight - pfH) * 0.52;
      const baseR = Math.min(pfW, pfH) * 0.098 * this.beatmap.radiusScale;
      this.playfield = {
        x: pfX,
        y: pfY,
        w: pfW,
        h: pfH,
        radius: Math.max(32, Math.min(60, baseR)),
      };
    } else {
      const maxW = this.cssWidth * 0.86;
      const maxH = this.cssHeight * 0.78;
      const targetAspect = 16 / 10;
      let pfW = maxW;
      let pfH = pfW / targetAspect;
      if (pfH > maxH) {
        pfH = maxH;
        pfW = pfH * targetAspect;
      }
      const pfX = (this.cssWidth - pfW) * 0.5;
      const pfY = (this.cssHeight - pfH) * 0.52;
      const baseR = Math.min(pfW, pfH) * 0.084 * this.beatmap.radiusScale;
      this.playfield = {
        x: pfX,
        y: pfY,
        w: pfW,
        h: pfH,
        radius: Math.max(32, Math.min(62, baseR)),
      };
    }

    const pbW = isPortrait
      ? Math.min(this.cssWidth * 0.94, 460)
      : Math.min(480, Math.max(310, this.cssWidth * 0.44));
    const pbX = (this.cssWidth - pbW) * 0.5;
    const pbY = Math.max(76, this.cssHeight * 0.115);
    const pbH = Math.max(260, this.cssHeight - pbY - (isPortrait ? 16 : 20));
    const laneW = pbW / 4;
    const hitY = pbY + pbH * 0.82;
    this.pianoBoard = {
      x: pbX,
      y: pbY,
      w: pbW,
      h: pbH,
      laneW,
      hitY,
      tileH: Math.max(66, Math.min(110, laneW * 0.86)),
      travelPx: Math.max(160, hitY - pbY),
    };

    const laneGlow = this.ctx.createLinearGradient(0, pbY, 0, pbY + pbH);
    laneGlow.addColorStop(0, 'rgba(6, 182, 212, 0.04)');
    laneGlow.addColorStop(0.8, 'rgba(139, 92, 246, 0.85)');
    laneGlow.addColorStop(1, 'rgba(6, 182, 212, 1)');
    this.cachedPianoLaneGlowGrad = laneGlow;
  };

  private normToScreen(p: Point2D): Point2D {
    return {
      x: this.playfield.x + p.x * this.playfield.w,
      y: this.playfield.y + p.y * this.playfield.h,
    };
  }

  private sampleSliderScreen(slider: HitSlider, t: number): Point2D {
    const u = Math.max(0, Math.min(1, t));
    const inv = 1 - u;
    const nx =
      inv * inv * slider.x +
      2 * inv * u * slider.controlPoint.x +
      u * u * slider.endPoint.x;
    const ny =
      inv * inv * slider.y +
      2 * inv * u * slider.controlPoint.y +
      u * u * slider.endPoint.y;
    return this.normToScreen({ x: nx, y: ny });
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.resize);
    window.addEventListener('orientationchange', this.resize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('contextmenu', this.preventContextMenu);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
    this.video.addEventListener('ended', this.handleVideoEnded);
  }

  private unbindEvents(): void {
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('orientationchange', this.resize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('contextmenu', this.preventContextMenu);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    this.video.removeEventListener('ended', this.handleVideoEnded);
  }

  private preventContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private handleVideoEnded = (): void => {
    if (!this.finished && !this.failed) {
      this.completeSong();
    }
  };

  private parseNumberKey(e: KeyboardEvent): number | null {
    if (e.code.startsWith('Digit')) {
      const n = Number(e.code.slice(5));
      if (n >= 1 && n <= 9) return n;
    }
    if (e.code.startsWith('Numpad')) {
      const n = Number(e.code.slice(6));
      if (n >= 1 && n <= 9) return n;
    }
    return null;
  }

  private parsePianoLaneKey(e: KeyboardEvent): number | null {
    switch (e.code) {
      case 'KeyD':
      case 'Digit1':
      case 'Numpad1':
        return 0;
      case 'KeyF':
      case 'Digit2':
      case 'Numpad2':
        return 1;
      case 'KeyJ':
      case 'Digit3':
      case 'Numpad3':
        return 2;
      case 'KeyK':
      case 'Digit4':
      case 'Numpad4':
        return 3;
      default:
        return null;
    }
  }

  /**
   * Finds the best hittable circle/slider under a given screen point without ever
   * prematurely breaking or locking out early hovers/clicks.
   */
  private findHitObjectAtPoint(
    pt: Point2D,
    songTime: number,
    hitRadius: number
  ): RuntimeObject | null {
    const windows = getHitWindows(this.beatmap.difficulty);
    let best: RuntimeObject | null = null;
    let bestTimeDiff = Infinity;

    for (const rt of this.runtimeObjects) {
      if (rt.state !== 'pending' || rt.obj.type === 'spinner') continue;
      const delta = songTime - rt.obj.timeMs;
      // Ignore objects still way in the future (more than ok + 80ms early)
      if (delta < -(windows.ok + 80)) continue;
      if (delta > windows.ok) continue;

      const screenPos = this.normToScreen({ x: rt.obj.x, y: rt.obj.y });
      const dist = Math.hypot(pt.x - screenPos.x, pt.y - screenPos.y);
      if (dist <= hitRadius) {
        // Prefer the earliest hittable circle under cursor
        const absDelta = Math.abs(delta);
        if (!best || rt.obj.timeMs < best.obj.timeMs || absDelta < bestTimeDiff) {
          best = rt;
          bestTimeDiff = absDelta;
        }
      }
    }
    return best;
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (!this.running || this.paused || this.finished || this.failed) return;
    if (e.repeat) return;

    const songTime = this.getSongTimeMs();
    if (this.isPianoMode()) {
      const lane = this.parsePianoLaneKey(e);
      if (lane !== null) {
        e.preventDefault();
        this.pianoKeyLanes.add(lane);
        this.pressedKeys.add(lane + 1);
        this.emitHud(true);
        this.triggerPianoLanePress(lane, songTime, null, lane);
      }
      return;
    }

    const activeSpinner = this.findActiveSpinner(songTime);
    const numKey = this.parseNumberKey(e);

    if (activeSpinner && (numKey !== null || e.code === 'Space' || e.code === 'KeyZ' || e.code === 'KeyX')) {
      e.preventDefault();
      activeSpinner.spinnerProgress += 0.95;
      if (activeSpinner.spinnerProgress >= (activeSpinner.obj as HitSpinner).requiredProgress) {
        this.completeSpinner(activeSpinner);
      }
      return;
    }

    // Bonus classic osu! support: Z / X clicks whichever circle the mouse is currently hovering!
    if ((e.code === 'KeyZ' || e.code === 'KeyX') && this.hoverPos) {
      e.preventDefault();
      const target = this.findHitObjectAtPoint(
        this.hoverPos,
        songTime,
        this.playfield.radius * 1.24
      );
      if (target) {
        const absDelta = Math.abs(songTime - target.obj.timeMs);
        const judgment = this.isVibeMode()
          ? 'perfect'
          : evaluateTimingDelta(absDelta, this.beatmap.difficulty) || 'ok';
        if (target.obj.type === 'circle') {
          this.resolveCircle(target, judgment, songTime);
        } else if (target.obj.type === 'slider') {
          this.startSliderByKey(target, judgment, -1, songTime);
        }
      }
      return;
    }

    if (numKey === null) return;
    e.preventDefault();
    this.pressedKeys.add(numKey);
    this.emitHud(true);

    const candidate = this.findEarliestMatchingNumberObject(numKey, songTime);
    if (!candidate) return;

    const absDelta = Math.abs(songTime - candidate.obj.timeMs);
    const rawJudgment = evaluateTimingDelta(absDelta, this.beatmap.difficulty);
    if (!rawJudgment) return;
    const judgment = this.isVibeMode() ? 'perfect' : rawJudgment;

    if (candidate.obj.type === 'circle') {
      this.resolveCircle(candidate, judgment, songTime);
    } else if (candidate.obj.type === 'slider') {
      this.startSliderByKey(candidate, judgment, numKey, songTime);
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    if (this.isPianoMode()) {
      const lane = this.parsePianoLaneKey(e);
      if (lane !== null) {
        this.pianoKeyLanes.delete(lane);
        this.pressedKeys.delete(lane + 1);
        this.emitHud(true);
        this.releasePianoLaneHold(this.getSongTimeMs(), null, lane);
      }
      return;
    }

    if (e.code === 'KeyZ' || e.code === 'KeyX') {
      const songTime = this.getSongTimeMs();
      for (const rt of this.runtimeObjects) {
        if (rt.state === 'tracking' && rt.obj.type === 'slider' && rt.trackingKeyNum === -1) {
          const remainingMs = rt.obj.endTimeMs - songTime;
          if (remainingMs <= 220) this.completeSlider(rt, true, songTime);
          else {
            rt.trackingKeyNum = null;
            rt.sliderLostTracking = true;
          }
        }
      }
      return;
    }

    const numKey = this.parseNumberKey(e);
    if (numKey === null) return;
    this.pressedKeys.delete(numKey);
    this.emitHud(true);

    const songTime = this.getSongTimeMs();
    for (const rt of this.runtimeObjects) {
      if (rt.state === 'tracking' && rt.obj.type === 'slider' && rt.trackingKeyNum === numKey) {
        const remainingMs = rt.obj.endTimeMs - songTime;
        if (remainingMs <= 220) {
          this.completeSlider(rt, true, songTime);
        } else {
          rt.trackingKeyNum = null;
          rt.sliderLostTracking = true;
        }
      }
    }
  };

  private getCanvasCoords(e: PointerEvent): Point2D {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  private pushTrail(x: number, y: number): void {
    const now = performance.now();
    const last = this.trail[this.trail.length - 1];
    if (!last || Math.hypot(x - last.x, y - last.y) >= 4) {
      this.trail.push({ x, y, time: now });
      if (this.trail.length > 26) {
        this.trail.shift();
      }
    }
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (!this.running || this.paused || this.finished || this.failed) return;
    e.preventDefault();

    const pt = this.getCanvasCoords(e);
    this.controllerActive = false;
    this.hoverPos = pt;
    this.pushTrail(pt.x, pt.y);
    this.activePointers.set(e.pointerId, { x: pt.x, y: pt.y, type: e.pointerType });
    const songTime = this.getSongTimeMs();

    if (this.isPianoMode()) {
      const lane = this.resolvePianoLaneFromPoint(pt.x, pt.y);
      if (lane !== null) {
        this.pianoPointerLanes.set(e.pointerId, lane);
        this.triggerPianoLanePress(lane, songTime, e.pointerId, null, pt.y);
      }
      return;
    }

    const activeSpinner = this.findActiveSpinner(songTime);
    if (activeSpinner) {
      const center = this.normToScreen({ x: 0.5, y: 0.5 });
      activeSpinner.spinnerLastAngle = Math.atan2(pt.y - center.y, pt.x - center.x);
      activeSpinner.spinnerProgress += 0.55;
      if (activeSpinner.spinnerProgress >= (activeSpinner.obj as HitSpinner).requiredProgress) {
        this.completeSpinner(activeSpinner);
      }
      return;
    }

    const hitRadius =
      this.playfield.radius * (e.pointerType === 'touch' ? 1.42 : 1.24);

    const best = this.findHitObjectAtPoint(pt, songTime, hitRadius);
    if (!best) return;

    const absDelta = Math.abs(songTime - best.obj.timeMs);
    const windows = getHitWindows(this.beatmap.difficulty);
    // If clicked slightly early (within ok + 70ms grace), treat cleanly as OK instead of dropping the click!
    const rawJudgment =
      evaluateTimingDelta(absDelta, this.beatmap.difficulty) ??
      (absDelta <= windows.ok + 70 ? 'ok' : null);
    if (!rawJudgment) return;
    const judgment = this.isVibeMode() ? 'perfect' : rawJudgment;

    if (best.obj.type === 'circle') {
      this.resolveCircle(best, judgment, songTime);
    } else if (best.obj.type === 'slider') {
      this.startSliderByPointer(best, judgment, e.pointerId, songTime);
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.running || this.paused || this.finished || this.failed) return;
    const pt = this.getCanvasCoords(e);
    if (e.pointerType === 'mouse' || this.isVibeMode()) {
      this.controllerActive = false;
      this.hoverPos = pt;
      this.pushTrail(pt.x, pt.y);
    } else if (this.activePointers.has(e.pointerId)) {
      this.pushTrail(pt.x, pt.y);
    }

    const existing = this.activePointers.get(e.pointerId);
    if (existing) {
      existing.x = pt.x;
      existing.y = pt.y;
    }

    if (!existing && !this.isVibeMode()) return;

    const songTime = this.getSongTimeMs();
    const activeSpinner = this.findActiveSpinner(songTime);
    if (activeSpinner) {
      const center = this.normToScreen({ x: 0.5, y: 0.5 });
      const angle = Math.atan2(pt.y - center.y, pt.x - center.x);
      if (activeSpinner.spinnerLastAngle !== null) {
        let diff = angle - activeSpinner.spinnerLastAngle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        activeSpinner.spinnerProgress += Math.abs(diff) / (Math.PI * 1.35);
        if (activeSpinner.spinnerProgress >= (activeSpinner.obj as HitSpinner).requiredProgress) {
          this.completeSpinner(activeSpinner);
        }
      }
      activeSpinner.spinnerLastAngle = angle;
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    this.activePointers.delete(e.pointerId);
    const songTime = this.getSongTimeMs();

    if (this.isPianoMode()) {
      this.pianoPointerLanes.delete(e.pointerId);
      this.releasePianoLaneHold(songTime, e.pointerId, null);
      return;
    }

    for (const rt of this.runtimeObjects) {
      if (rt.state === 'tracking' && rt.obj.type === 'slider' && rt.trackingPointerId === e.pointerId) {
        const remainingMs = rt.obj.endTimeMs - songTime;
        if (remainingMs <= 220) {
          this.completeSlider(rt, true, songTime);
        } else {
          rt.trackingPointerId = null;
          rt.sliderLostTracking = true;
        }
      }
    }
  };

  private findActiveSpinner(songTime: number): RuntimeObject | null {
    for (const rt of this.runtimeObjects) {
      if (rt.obj.type !== 'spinner') continue;
      if (rt.state === 'hit' || rt.state === 'missed') continue;
      if (songTime >= rt.obj.timeMs - 140 && songTime <= rt.obj.endTimeMs) {
        return rt;
      }
    }
    return null;
  }

  private findEarliestMatchingNumberObject(
    num: number,
    songTime: number
  ): RuntimeObject | null {
    const windows = getHitWindows(this.beatmap.difficulty);
    for (const rt of this.runtimeObjects) {
      if (rt.state !== 'pending' || rt.obj.type === 'spinner') continue;
      const delta = songTime - rt.obj.timeMs;
      if (delta < -windows.ok) continue;
      if (delta > windows.ok) continue;
      if (rt.obj.number === num) {
        return rt;
      }
    }
    return null;
  }

  private resolveCircle(
    rt: RuntimeObject,
    judgment: JudgmentType,
    songTime: number
  ): void {
    rt.state = judgment === 'miss' ? 'missed' : 'hit';
    rt.judgment = judgment;
    rt.hitAtMs = songTime;
    const pos = this.normToScreen({ x: rt.obj.x, y: rt.obj.y });
    this.applyJudgment(judgment, pos.x, pos.y, rt.obj.comboColor);
  }

  private startSliderByKey(
    rt: RuntimeObject,
    judgment: JudgmentType,
    keyNum: number,
    songTime: number
  ): void {
    rt.state = 'tracking';
    rt.judgment = judgment;
    rt.trackingKeyNum = keyNum;
    rt.sliderLastTickMs = songTime;
    this.combo += 1;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    this.score += Math.round(60 * (1 + Math.min(this.combo, 100) / 50));
    const startPos = this.normToScreen({ x: rt.obj.x, y: rt.obj.y });
    this.spawnEffect(startPos.x, startPos.y, judgment, rt.obj.comboColor, false);
  }

  private startSliderByPointer(
    rt: RuntimeObject,
    judgment: JudgmentType,
    pointerId: number,
    songTime: number
  ): void {
    rt.state = 'tracking';
    rt.judgment = judgment;
    rt.trackingPointerId = pointerId;
    rt.sliderLastTickMs = songTime;
    this.combo += 1;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    this.score += Math.round(60 * (1 + Math.min(this.combo, 100) / 50));
    const startPos = this.normToScreen({ x: rt.obj.x, y: rt.obj.y });
    this.spawnEffect(startPos.x, startPos.y, judgment, rt.obj.comboColor, false);
  }

  private completeSlider(
    rt: RuntimeObject,
    heldToEnd: boolean,
    songTime: number
  ): void {
    const slider = rt.obj as HitSlider;
    const totalDur = Math.max(1, slider.endTimeMs - slider.timeMs);
    const holdRatio = Math.min(1, rt.sliderHeldMs / totalDur);
    const endPos = this.normToScreen(slider.endPoint);

    let finalJudgment: JudgmentType;
    if (this.isVibeMode()) {
      finalJudgment = holdRatio >= 0.16 ? 'perfect' : 'miss';
    } else if (heldToEnd && holdRatio >= 0.5 && !rt.sliderLostTracking) {
      finalJudgment = rt.judgment || 'perfect';
    } else if (holdRatio >= 0.3) {
      finalJudgment = 'great';
    } else if (holdRatio >= 0.12) {
      finalJudgment = 'ok';
    } else {
      finalJudgment = 'miss';
    }

    rt.state = finalJudgment === 'miss' ? 'missed' : 'hit';
    rt.judgment = finalJudgment;
    rt.hitAtMs = songTime;
    rt.trackingKeyNum = null;
    rt.trackingPointerId = null;

    this.applyJudgment(finalJudgment, endPos.x, endPos.y, slider.comboColor);
  }

  private completeSpinner(rt: RuntimeObject): void {
    if (rt.state === 'hit' || rt.state === 'missed') return;
    rt.state = 'hit';
    rt.judgment = 'perfect';
    const center = this.normToScreen({ x: 0.5, y: 0.5 });
    this.applyJudgment('perfect', center.x, center.y, rt.obj.comboColor);
  }

  private applyJudgment(
    judgment: JudgmentType,
    x: number,
    y: number,
    accentColor?: string
  ): void {
    const cfg = DIFFICULTIES[this.beatmap.difficulty];
    if (judgment === 'miss') {
      this.miss += 1;
      this.combo = 0;
      this.missFlashAlpha = 0.24;
      if (!this.settings.noFail) {
        const penalty = this.suddenDeath ? cfg.missHpPenalty * 2.2 : cfg.missHpPenalty;
        this.hp = Math.max(0, this.hp - penalty);
      }
    } else {
      if (judgment === 'perfect') this.perfect += 1;
      else if (judgment === 'great') this.great += 1;
      else this.ok += 1;

      this.combo += 1;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;

      // Subtle milestone ripple every 10x / 25x / 50x combo
      if (this.combo > 0 && (this.combo === 10 || this.combo % 25 === 0)) {
        this.comboWaves.push({
          createdAt: performance.now(),
          durationMs: 650,
          combo: this.combo,
        });
      }

      const base = JUDGMENT_POINTS[judgment];
      const multiplier = 1 + Math.min(this.combo, 200) / 40;
      this.score += Math.round(base * multiplier);

      const heal = judgment === 'perfect' ? 8.5 : judgment === 'great' ? 5.5 : 2.5;
      this.hp = Math.min(100, this.hp + heal);
      this.hitGlowAlpha = Math.min(0.2, this.hitGlowAlpha + 0.11);
    }

    this.spawnEffect(x, y, judgment, accentColor, true);

    if (!this.settings.noFail && this.hp <= 0 && !this.failed) {
      this.triggerFail();
    }
  }

  private spawnEffect(
    x: number,
    y: number,
    judgment: JudgmentType,
    accentColor?: string,
    showLabel = true
  ): void {
    const isMiss = judgment === 'miss';
    const particleCount = isMiss ? 0 : judgment === 'perfect' ? 14 : judgment === 'great' ? 9 : 5;
    const particles: SparkParticle[] = [];
    for (let i = 0; i < particleCount; i++) {
      const kind: SparkParticle['kind'] =
        i % 3 === 0 ? 'petal' : i % 3 === 1 ? 'diamond' : 'dot';
      particles.push({
        angle: (i / particleCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.45,
        speed: 62 + Math.random() * 88,
        size: kind === 'petal' ? 4.5 + Math.random() * 3.5 : 2.4 + Math.random() * 2.6,
        kind,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 6,
      });
    }

    this.effects.push({
      x,
      y,
      color: isMiss ? JUDGMENT_COLORS.miss : accentColor || JUDGMENT_COLORS[judgment],
      label: showLabel ? (this.isVibeMode() && !isMiss ? '' : JUDGMENT_LABELS[judgment]) : '',
      createdAt: performance.now(),
      durationMs: isMiss ? 450 : 520,
      isMiss,
      particles,
    });
  }

  private getSongTimeMs(): number {
    return this.smoothedTimeMs - this.settings.audioOffsetMs;
  }

  private triggerFail(): void {
    this.failed = true;
    this.video.pause();
    this.callbacks.onFail(this.buildHudState());
  }

  private completeSong(): void {
    this.finished = true;
    const accuracy = calculateAccuracy(this.perfect, this.great, this.ok, this.miss);
    const rank = calculateRank(accuracy, this.miss);
    this.emitHud(true);

    this.callbacks.onFinish({
      songId: this.songId,
      difficulty: this.beatmap.difficulty,
      gameMode: this.isPianoMode() ? 'piano' : this.isVibeMode() ? 'vibe' : 'normal',
      score: this.score,
      accuracy,
      maxCombo: this.maxCombo,
      rank,
      perfect: this.perfect,
      great: this.great,
      ok: this.ok,
      miss: this.miss,
      noFail: this.settings.noFail,
      failed: false,
      isNewBest: false,
    });
  }

  private buildHudState(): LiveHudState {
    const durationMs = Math.max(1, (this.video.duration || 1) * 1000);
    return {
      score: this.score,
      combo: this.combo,
      maxCombo: this.maxCombo,
      accuracy: calculateAccuracy(this.perfect, this.great, this.ok, this.miss),
      hp: this.hp,
      perfect: this.perfect,
      great: this.great,
      ok: this.ok,
      miss: this.miss,
      progress: Math.max(0, Math.min(1, this.smoothedTimeMs / durationMs)),
      failed: this.failed,
      activeKeys: Array.from(new Set([...this.pressedKeys, ...this.controllerPressedNums])),
    };
  }

  private emitHud(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastHudEmitMs < 45) return;
    this.lastHudEmitMs = now;
    this.callbacks.onHudUpdate(this.buildHudState());
  }

  private loop = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.loop);

    const dtMs = Math.min(50, Math.max(0, now - this.lastFramePerfMs));
    this.lastFramePerfMs = now;

    if (!this.paused && !this.finished && !this.failed) {
      const videoTimeMs = this.video.currentTime * 1000;
      if (!this.video.paused) {
        this.smoothedTimeMs += dtMs * this.playbackRate;
        const drift = videoTimeMs - this.smoothedTimeMs;
        if (Math.abs(drift) > 45) {
          this.smoothedTimeMs = videoTimeMs;
        } else if (Math.abs(drift) > 4) {
          this.smoothedTimeMs += drift * 0.25;
        }
      } else {
        this.smoothedTimeMs = videoTimeMs;
      }

      this.pollGamepad(dtMs);
      this.updateSimulation(dtMs);
    }

    if (this.missFlashAlpha > 0) {
      this.missFlashAlpha = Math.max(0, this.missFlashAlpha - dtMs * 0.0011);
    }
    if (this.hitGlowAlpha > 0) {
      this.hitGlowAlpha = Math.max(0, this.hitGlowAlpha - dtMs * 0.0007);
    }

    this.render(now);
    this.emitHud(false);
  };

  private updateSimulation(dtMs: number): void {
    if (this.isPianoMode()) {
      this.updatePianoSimulation(dtMs);
      return;
    }
    const songTime = this.getSongTimeMs();
    const cfg = DIFFICULTIES[this.beatmap.difficulty];
    const windows = getHitWindows(this.beatmap.difficulty);
    const isVibe = this.isVibeMode();
    const vibeBounds = isVibe ? this.getVibeBounds() : null;
    const lateWindow = vibeBounds ? vibeBounds.lateMs : windows.ok;

    if (!this.settings.noFail && cfg.hpDrainRate > 0 && this.runtimeObjects.length > 0) {
      const firstMs = this.runtimeObjects[0].obj.timeMs;
      const lastObj = this.runtimeObjects[this.runtimeObjects.length - 1].obj;
      const lastMs = 'endTimeMs' in lastObj ? lastObj.endTimeMs : lastObj.timeMs;
      if (songTime > firstMs && songTime < lastMs) {
        this.hp = Math.max(0, this.hp - (cfg.hpDrainRate * dtMs) / 1000);
        if (this.hp <= 0) {
          this.triggerFail();
          return;
        }
      }
    }

    const vibeHoverPts: Point2D[] = [];
    if (isVibe) {
      if (this.hoverPos) vibeHoverPts.push(this.hoverPos);
      for (const p of this.activePointers.values()) {
        vibeHoverPts.push({ x: p.x, y: p.y });
      }
    }
    const vibeHitRadius = this.playfield.radius * 1.28;

    for (const rt of this.runtimeObjects) {
      if (rt.state === 'hit' || rt.state === 'missed') continue;

      if (rt.obj.type === 'circle') {
        if (
          isVibe &&
          vibeBounds &&
          vibeHoverPts.length > 0 &&
          songTime >= rt.obj.timeMs - vibeBounds.earlyMs &&
          songTime <= rt.obj.timeMs + vibeBounds.lateMs
        ) {
          const pos = this.normToScreen({ x: rt.obj.x, y: rt.obj.y });
          if (vibeHoverPts.some((pt) => Math.hypot(pt.x - pos.x, pt.y - pos.y) <= vibeHitRadius)) {
            this.resolveCircle(rt, 'perfect', songTime);
            continue;
          }
        }
        if (songTime > rt.obj.timeMs + lateWindow) {
          rt.state = 'missed';
          rt.judgment = 'miss';
          const pos = this.normToScreen({ x: rt.obj.x, y: rt.obj.y });
          this.applyJudgment('miss', pos.x, pos.y);
        }
      } else if (rt.obj.type === 'slider') {
        if (
          isVibe &&
          rt.state === 'pending' &&
          vibeBounds &&
          vibeHoverPts.length > 0 &&
          songTime >= rt.obj.timeMs - vibeBounds.earlyMs &&
          songTime <= rt.obj.timeMs + vibeBounds.lateMs
        ) {
          const pos = this.normToScreen({ x: rt.obj.x, y: rt.obj.y });
          if (vibeHoverPts.some((pt) => Math.hypot(pt.x - pos.x, pt.y - pos.y) <= vibeHitRadius)) {
            this.startSliderByKey(rt, 'perfect', -2, songTime);
          }
        }
        if (rt.state === 'pending' && songTime > rt.obj.timeMs + lateWindow) {
          rt.state = 'missed';
          rt.judgment = 'miss';
          const pos = this.normToScreen({ x: rt.obj.x, y: rt.obj.y });
          this.applyJudgment('miss', pos.x, pos.y);
        } else if (rt.state === 'tracking') {
          const slider = rt.obj;
          const totalDur = Math.max(1, slider.endTimeMs - slider.timeMs);
          const progress = Math.max(0, Math.min(1, (songTime - slider.timeMs) / totalDur));
          const ballScreen = this.sampleSliderScreen(slider, progress);

          let currentlyHeld = false;
          if (rt.trackingKeyNum === -2 && isVibe) {
            const followRadius = this.playfield.radius * 2.55;
            if (
              vibeHoverPts.some(
                (pt) => Math.hypot(pt.x - ballScreen.x, pt.y - ballScreen.y) <= followRadius
              )
            ) {
              currentlyHeld = true;
            }
          } else if (
            rt.trackingKeyNum === -3 &&
            this.controllerSliderButtonIdx !== null &&
            (this.prevGamepadButtons.get(this.controllerSliderButtonIdx) ?? false)
          ) {
            const followRadius = this.playfield.radius * 2.9;
            if (
              !this.controllerActive ||
              !this.hoverPos ||
              Math.hypot(this.hoverPos.x - ballScreen.x, this.hoverPos.y - ballScreen.y) <= followRadius
            ) {
              currentlyHeld = true;
            }
          } else if (
            rt.trackingKeyNum !== null &&
            (rt.trackingKeyNum === -1 ||
              this.pressedKeys.has(rt.trackingKeyNum) ||
              this.controllerPressedNums.has(rt.trackingKeyNum))
          ) {
            currentlyHeld = true;
          } else if (rt.trackingPointerId !== null) {
            const p = this.activePointers.get(rt.trackingPointerId);
            if (p) {
              const followRadius =
                this.playfield.radius * (p.type === 'touch' ? 2.7 : 2.4);
              if (Math.hypot(p.x - ballScreen.x, p.y - ballScreen.y) <= followRadius) {
                currentlyHeld = true;
              }
            }
          }

          if (currentlyHeld) {
            rt.sliderHeldMs += dtMs;
            this.score += Math.round(dtMs * 0.25);
          }

          if (songTime >= slider.endTimeMs) {
            this.completeSlider(rt, currentlyHeld, songTime);
          }
        }
      } else if (rt.obj.type === 'spinner') {
        if (songTime >= rt.obj.endTimeMs) {
          const ratio = rt.spinnerProgress / rt.obj.requiredProgress;
          const center = this.normToScreen({ x: 0.5, y: 0.5 });
          if (ratio >= 0.7) {
            rt.state = 'hit';
            this.applyJudgment('great', center.x, center.y, rt.obj.comboColor);
          } else if (ratio >= 0.35) {
            rt.state = 'hit';
            this.applyJudgment('ok', center.x, center.y, rt.obj.comboColor);
          } else {
            rt.state = 'missed';
            this.applyJudgment('miss', center.x, center.y);
          }
        }
      }
    }
  }

  private render(now: number): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);

    const songTime = this.getSongTimeMs();
    const beatMs = 60000 / Math.max(60, this.beatmap.bpm || 120);
    const beatPhase = (((songTime % beatMs) + beatMs) % beatMs) / beatMs;
    const beatPulse = Math.pow(1 - beatPhase, 3);

    // Subtle luminous violet beat-reactive edge aura (cached gradient avoids per-frame alloc)
    const auraAlpha = 0.04 + beatPulse * 0.08 + this.hitGlowAlpha * 0.55;
    if (this.cachedAuraGrad) {
      ctx.save();
      ctx.globalAlpha = auraAlpha;
      ctx.fillStyle = this.cachedAuraGrad;
      ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);
      ctx.restore();
    }

    // Subtle red edge flash on Miss
    if (this.missFlashAlpha > 0.005 && this.cachedMissGrad) {
      ctx.save();
      ctx.globalAlpha = this.missFlashAlpha;
      ctx.fillStyle = this.cachedMissGrad;
      ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);
      ctx.restore();
    }

    this.drawComboWaves(ctx, now);

    if (this.isPianoMode()) {
      this.renderPianoBoard(ctx, now, songTime, beatPulse);
      this.drawEffects(ctx, now);
      return;
    }

    const approachMs = this.getEffectiveApproachMs();
    const windows = getHitWindows(this.beatmap.difficulty);
    const lateWindow = this.isVibeMode() ? this.getVibeBounds().lateMs : windows.ok;

    const visible: RuntimeObject[] = [];
    for (const rt of this.runtimeObjects) {
      if (rt.state === 'hit' || rt.state === 'missed') continue;
      const startVis = rt.obj.timeMs - approachMs;
      const endVis =
        'endTimeMs' in rt.obj ? rt.obj.endTimeMs + 140 : rt.obj.timeMs + lateWindow;
      if (songTime >= startVis && songTime <= endVis) {
        visible.push(rt);
      }
    }

    this.drawFollowPoints(ctx, visible, songTime, approachMs);

    for (let i = visible.length - 1; i >= 0; i--) {
      const rt = visible[i];
      if (rt.obj.type === 'circle') {
        this.drawCircle(ctx, rt, songTime, approachMs, beatPulse);
      } else if (rt.obj.type === 'slider') {
        this.drawSlider(ctx, rt, songTime, approachMs);
      } else if (rt.obj.type === 'spinner') {
        this.drawSpinner(ctx, rt, songTime);
      }
    }

    this.drawTrail(ctx, now);
    this.drawControllerCursor(ctx);
    this.drawEffects(ctx, now);
  }

  private pollGamepad(dtMs: number): void {
    const gp = getFirstConnectedGamepad();
    if (!gp) {
      if (this.controllerPressedNums.size > 0) {
        this.controllerPressedNums.clear();
      }
      this.prevGamepadButtons.clear();
      this.controllerSliderButtonIdx = null;
      return;
    }

    const songTime = this.getSongTimeMs();
    const deadzone = 0.14;
    const rawLx = gp.axes[0] ?? 0;
    const rawLy = gp.axes[1] ?? 0;
    const rawRx = gp.axes[2] ?? 0;
    const rawRy = gp.axes[3] ?? 0;

    const lx = Math.abs(rawLx) > deadzone ? rawLx : 0;
    const ly = Math.abs(rawLy) > deadzone ? rawLy : 0;
    const rx = Math.abs(rawRx) > deadzone ? rawRx : 0;
    const ry = Math.abs(rawRy) > deadzone ? rawRy : 0;

    const moveX = lx !== 0 ? lx : rx;
    const moveY = ly !== 0 ? ly : ry;

    if (moveX !== 0 || moveY !== 0) {
      this.controllerActive = true;
      const sens = Math.max(0.5, Math.min(2.5, this.settings.controllerSensitivity ?? 1.15));
      const speedPxPerSec = this.playfield.w * 1.18 * sens;
      const dtSec = dtMs / 1000;
      const pad = this.playfield.radius * 0.65;
      const minX = Math.max(pad, this.playfield.x - pad);
      const maxX = Math.min(this.cssWidth - pad, this.playfield.x + this.playfield.w + pad);
      const minY = Math.max(pad, this.playfield.y - pad);
      const maxY = Math.min(this.cssHeight - pad, this.playfield.y + this.playfield.h + pad);

      this.controllerCursor.x = Math.max(
        minX,
        Math.min(maxX, this.controllerCursor.x + moveX * speedPxPerSec * dtSec)
      );
      this.controllerCursor.y = Math.max(
        minY,
        Math.min(maxY, this.controllerCursor.y + moveY * speedPxPerSec * dtSec)
      );
      this.hoverPos = { ...this.controllerCursor };
      this.pushTrail(this.controllerCursor.x, this.controllerCursor.y);
    }

    const activeSpinner = this.findActiveSpinner(songTime);
    if (activeSpinner && (Math.hypot(moveX, moveY) > 0.3)) {
      const ang = Math.atan2(moveY, moveX);
      if (this.controllerSpinnerAngle !== null) {
        let diff = ang - this.controllerSpinnerAngle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        activeSpinner.spinnerProgress += Math.abs(diff) / (Math.PI * 1.15);
        if (activeSpinner.spinnerProgress >= (activeSpinner.obj as HitSpinner).requiredProgress) {
          this.completeSpinner(activeSpinner);
        }
      }
      this.controllerSpinnerAngle = ang;
    } else if (!activeSpinner) {
      this.controllerSpinnerAngle = null;
    }

    const prevPressedSize = this.controllerPressedNums.size;
    const newlyPressedNums: number[] = [];

    for (const binding of NOTE_GAMEPAD_BINDINGS) {
      const down = Boolean(gp.buttons[binding.buttonIndex]?.pressed);
      const was = this.prevGamepadButtons.get(binding.buttonIndex) ?? false;
      this.prevGamepadButtons.set(binding.buttonIndex, down);

      if (this.isPianoMode() && binding.noteNum >= 1 && binding.noteNum <= 4) {
        const lane = binding.noteNum - 1;
        if (down) {
          this.controllerPressedNums.add(binding.noteNum);
        } else {
          this.controllerPressedNums.delete(binding.noteNum);
          if (was) {
            this.releasePianoLaneHold(songTime, null, lane);
          }
        }
        if (down && !was) {
          newlyPressedNums.push(binding.noteNum);
          this.triggerPianoLanePress(lane, songTime, null, lane);
        }
        continue;
      }

      if (down) {
        this.controllerPressedNums.add(binding.noteNum);
      } else {
        this.controllerPressedNums.delete(binding.noteNum);
        if (this.controllerSliderButtonIdx === binding.buttonIndex) {
          this.releaseControllerSlider(songTime, binding.noteNum);
        }
      }

      if (down && !was) {
        newlyPressedNums.push(binding.noteNum);
        this.handleControllerNoteOrHoverHit(binding.noteNum, binding.buttonIndex, songTime, activeSpinner);
      }
    }

    for (const trigIdx of TRIGGER_CLICK_BUTTONS) {
      const btn = gp.buttons[trigIdx];
      const down = Boolean(btn && (btn.pressed || btn.value > 0.35));
      const was = this.prevGamepadButtons.get(trigIdx) ?? false;
      this.prevGamepadButtons.set(trigIdx, down);

      if (!down && this.controllerSliderButtonIdx === trigIdx) {
        this.releaseControllerSlider(songTime, -3);
      }

      if (down && !was) {
        if (activeSpinner) {
          activeSpinner.spinnerProgress += 0.95;
          if (activeSpinner.spinnerProgress >= (activeSpinner.obj as HitSpinner).requiredProgress) {
            this.completeSpinner(activeSpinner);
          }
        } else if (this.hoverPos) {
          this.tryControllerHoverHit(this.hoverPos, trigIdx, songTime);
        }
      }
    }

    if (newlyPressedNums.length > 0 || prevPressedSize !== this.controllerPressedNums.size) {
      this.emitHud(true);
    }
  }

  private handleControllerNoteOrHoverHit(
    noteNum: number,
    buttonIdx: number,
    songTime: number,
    activeSpinner: RuntimeObject | null
  ): void {
    if (activeSpinner) {
      activeSpinner.spinnerProgress += 0.95;
      if (activeSpinner.spinnerProgress >= (activeSpinner.obj as HitSpinner).requiredProgress) {
        this.completeSpinner(activeSpinner);
      }
      return;
    }

    // 1. If controller cursor is aiming directly over a hittable object, hit it
    if (this.controllerActive && this.hoverPos) {
      if (this.tryControllerHoverHit(this.hoverPos, buttonIdx, songTime)) {
        return;
      }
    }

    // 2. Otherwise use direct button -> note number mapping (1..9)
    const candidate = this.findEarliestMatchingNumberObject(noteNum, songTime);
    if (!candidate) return;
    const absDelta = Math.abs(songTime - candidate.obj.timeMs);
    const rawJudgment = evaluateTimingDelta(absDelta, this.beatmap.difficulty);
    if (!rawJudgment) return;
    const judgment = this.isVibeMode() ? 'perfect' : rawJudgment;

    if (candidate.obj.type === 'circle') {
      this.resolveCircle(candidate, judgment, songTime);
    } else if (candidate.obj.type === 'slider') {
      this.controllerSliderButtonIdx = buttonIdx;
      this.startSliderByKey(candidate, judgment, noteNum, songTime);
    }
  }

  private tryControllerHoverHit(pt: Point2D, buttonIdx: number, songTime: number): boolean {
    const target = this.findHitObjectAtPoint(pt, songTime, this.playfield.radius * 1.32);
    if (!target) return false;
    const absDelta = Math.abs(songTime - target.obj.timeMs);
    const windows = getHitWindows(this.beatmap.difficulty);
    const rawJudgment =
      evaluateTimingDelta(absDelta, this.beatmap.difficulty) ??
      (absDelta <= windows.ok + 70 ? 'ok' : null);
    if (!rawJudgment) return false;
    const judgment = this.isVibeMode() ? 'perfect' : rawJudgment;

    if (target.obj.type === 'circle') {
      this.resolveCircle(target, judgment, songTime);
    } else if (target.obj.type === 'slider') {
      this.controllerSliderButtonIdx = buttonIdx;
      this.startSliderByKey(target, judgment, -3, songTime);
    }
    return true;
  }

  private releaseControllerSlider(songTime: number, trackingKey: number): void {
    this.controllerSliderButtonIdx = null;
    for (const rt of this.runtimeObjects) {
      if (
        rt.state === 'tracking' &&
        rt.obj.type === 'slider' &&
        (rt.trackingKeyNum === -3 || rt.trackingKeyNum === trackingKey)
      ) {
        const remainingMs = rt.obj.endTimeMs - songTime;
        if (remainingMs <= 240) {
          this.completeSlider(rt, true, songTime);
        } else {
          rt.trackingKeyNum = null;
          rt.sliderLostTracking = true;
        }
      }
    }
  }

  private drawControllerCursor(ctx: CanvasRenderingContext2D): void {
    if (!this.controllerActive) return;
    const { x, y } = this.controllerCursor;
    const isPressed = this.controllerPressedNums.size > 0;
    const r = isPressed ? 13 : 11;

    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r + 5, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(192, 132, 252, 0.52)';
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = isPressed ? 'rgba(139, 92, 246, 0.42)' : 'rgba(255, 255, 255, 0.22)';
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
  }

  private drawFollowPoints(
    ctx: CanvasRenderingContext2D,
    visible: RuntimeObject[],
    songTime: number,
    approachMs: number
  ): void {
    if (visible.length < 2) return;
    ctx.save();
    for (let i = 0; i < visible.length - 1; i++) {
      const a = visible[i].obj;
      const b = visible[i + 1].obj;
      if (a.type === 'spinner' || b.type === 'spinner') continue;
      const aEnd = a.type === 'slider' ? a.endTimeMs : a.timeMs;
      const gap = b.timeMs - aEnd;
      if (gap > 1400 || gap < 60) continue;

      const p1 = this.normToScreen(
        a.type === 'slider' ? a.endPoint : { x: a.x, y: a.y }
      );
      const p2 = this.normToScreen({ x: b.x, y: b.y });
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (dist < this.playfield.radius * 2.1) continue;

      const fade = Math.max(0, Math.min(0.45, (1 - (b.timeMs - songTime) / approachMs) * 0.65));
      ctx.globalAlpha = fade;
      ctx.fillStyle = '#e9d5ff';

      const steps = Math.max(3, Math.floor(dist / 28));
      for (let s = 1; s < steps; s++) {
        const frac = s / steps;
        const x = p1.x + (p2.x - p1.x) * frac;
        const y = p1.y + (p2.y - p1.y) * frac;
        ctx.beginPath();
        ctx.arc(x, y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawComboWaves(ctx: CanvasRenderingContext2D, now: number): void {
    for (let i = this.comboWaves.length - 1; i >= 0; i--) {
      const w = this.comboWaves[i];
      const elapsed = now - w.createdAt;
      if (elapsed >= w.durationMs) {
        this.comboWaves.splice(i, 1);
        continue;
      }
      const t = elapsed / w.durationMs;
      const ease = 1 - Math.pow(1 - t, 3);
      const maxR = Math.max(this.cssWidth, this.cssHeight) * 0.45;
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.25;
      ctx.beginPath();
      ctx.arc(this.cssWidth * 0.5, this.cssHeight * 0.5, 40 + ease * maxR, 0, Math.PI * 2);
      ctx.lineWidth = 3 * (1 - t);
      ctx.strokeStyle = '#c084fc';
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawTrail(ctx: CanvasRenderingContext2D, now: number): void {
    const maxAgeMs = 155;
    while (this.trail.length > 0 && now - this.trail[0].time > maxAgeMs) {
      this.trail.shift();
    }
    if (this.trail.length < 2) return;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 1; i < this.trail.length; i++) {
      const prev = this.trail[i - 1];
      const cur = this.trail[i];
      const life = 1 - (now - cur.time) / maxAgeMs;
      const ratio = i / this.trail.length;
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(cur.x, cur.y);
      ctx.lineWidth = Math.max(1.5, ratio * 7.5 * life);
      ctx.strokeStyle = `rgba(192, 132, 252, ${(life * 0.52).toFixed(3)})`;
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawCircle(
    ctx: CanvasRenderingContext2D,
    rt: RuntimeObject,
    songTime: number,
    approachMs: number,
    beatPulse: number
  ): void {
    const obj = rt.obj;
    const pos = this.normToScreen({ x: obj.x, y: obj.y });
    const isHovered =
      this.hoverPos !== null &&
      Math.hypot(this.hoverPos.x - pos.x, this.hoverPos.y - pos.y) <= this.playfield.radius * 1.24;

    const r = this.playfield.radius * (1 + beatPulse * 0.03 + (isHovered ? 0.05 : 0));
    const timeToHit = obj.timeMs - songTime;
    const progress = 1 - timeToHit / approachMs;
    const alpha = Math.max(0, Math.min(1, progress * 3.0));

    ctx.save();
    ctx.globalAlpha = alpha * 0.28;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r + 4, 0, Math.PI * 2);
    ctx.lineWidth = 8;
    ctx.strokeStyle = obj.comboColor;
    ctx.stroke();

    ctx.globalAlpha = alpha;

    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
    ctx.fillStyle = isHovered ? 'rgba(34, 24, 66, 0.86)' : 'rgba(15, 13, 28, 0.80)';
    ctx.fill();

    ctx.lineWidth = Math.max(3.5, r * 0.115);
    ctx.strokeStyle = obj.comboColor;
    ctx.stroke();

    // Crisp pure-white outer rim
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r + 1.8, 0, Math.PI * 2);
    ctx.lineWidth = isHovered ? 3.2 : 2.4;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${Math.round(r * 0.88)}px "Inter", system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(obj.number), pos.x, pos.y + 1);

    if (timeToHit > -45) {
      const clampedT = Math.max(0, timeToHit / approachMs);
      const approachRadius = r * (1 + clampedT * 1.65);
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, approachRadius, 0, Math.PI * 2);
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = obj.comboColor;
      ctx.globalAlpha = Math.min(0.95, alpha * 0.95);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawSlider(
    ctx: CanvasRenderingContext2D,
    rt: RuntimeObject,
    songTime: number,
    approachMs: number
  ): void {
    const slider = rt.obj as HitSlider;
    const start = this.normToScreen({ x: slider.x, y: slider.y });
    const ctrl = this.normToScreen(slider.controlPoint);
    const end = this.normToScreen(slider.endPoint);
    const r = this.playfield.radius;

    const timeToHit = slider.timeMs - songTime;
    const fadeIn = Math.max(0, Math.min(1, (1 - timeToHit / approachMs) * 3.0));

    ctx.save();
    ctx.globalAlpha = fadeIn;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.quadraticCurveTo(ctrl.x, ctrl.y, end.x, end.y);
    ctx.lineWidth = r * 2 + 5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.quadraticCurveTo(ctrl.x, ctrl.y, end.x, end.y);
    ctx.lineWidth = r * 2 - 2;
    ctx.strokeStyle = 'rgba(15, 13, 28, 0.74)';
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.quadraticCurveTo(ctrl.x, ctrl.y, end.x, end.y);
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = `${slider.comboColor}aa`;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(end.x, end.y, r * 0.28, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.fill();

    if (rt.state === 'pending') {
      const isHovered =
        this.hoverPos !== null &&
        Math.hypot(this.hoverPos.x - start.x, this.hoverPos.y - start.y) <= r * 1.24;

      ctx.beginPath();
      ctx.arc(start.x, start.y, r * (isHovered ? 1.05 : 1), 0, Math.PI * 2);
      ctx.fillStyle = isHovered ? 'rgba(34, 24, 66, 0.9)' : 'rgba(15, 13, 28, 0.88)';
      ctx.fill();
      ctx.lineWidth = Math.max(3.5, r * 0.115);
      ctx.strokeStyle = slider.comboColor;
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${Math.round(r * 0.88)}px "Inter", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(slider.number), start.x, start.y + 1);

      if (timeToHit > -45) {
        const clampedT = Math.max(0, timeToHit / approachMs);
        const approachRadius = r * (1 + clampedT * 1.65);
        ctx.beginPath();
        ctx.arc(start.x, start.y, approachRadius, 0, Math.PI * 2);
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = slider.comboColor;
        ctx.stroke();
      }
    } else if (rt.state === 'tracking') {
      const totalDur = Math.max(1, slider.endTimeMs - slider.timeMs);
      const t = Math.max(0, Math.min(1, (songTime - slider.timeMs) / totalDur));
      const ball = this.sampleSliderScreen(slider, t);
      const isHeld =
        (rt.trackingKeyNum !== null &&
          (rt.trackingKeyNum === -1 ||
            rt.trackingKeyNum === -3 ||
            this.pressedKeys.has(rt.trackingKeyNum) ||
            this.controllerPressedNums.has(rt.trackingKeyNum))) ||
        rt.trackingPointerId !== null;

      if (isHeld) {
        ctx.save();
        ctx.globalAlpha = 0.28;
        ctx.beginPath();
        ctx.arc(ball.x, ball.y, r * 1.48, 0, Math.PI * 2);
        ctx.lineWidth = 8;
        ctx.strokeStyle = slider.comboColor;
        ctx.stroke();
        ctx.restore();
      }

      ctx.beginPath();
      ctx.arc(ball.x, ball.y, r * (isHeld ? 1.44 : 1.08), 0, Math.PI * 2);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = isHeld ? slider.comboColor : 'rgba(255,255,255,0.45)';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(ball.x, ball.y, r * 0.84, 0, Math.PI * 2);
      ctx.fillStyle = isHeld ? slider.comboColor : 'rgba(255,255,255,0.3)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      ctx.fillStyle = '#090b10';
      ctx.font = `800 ${Math.round(r * 0.64)}px "Inter", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(slider.number), ball.x, ball.y + 1);
    }

    ctx.restore();
  }

  private drawSpinner(
    ctx: CanvasRenderingContext2D,
    rt: RuntimeObject,
    songTime: number
  ): void {
    const spinner = rt.obj as HitSpinner;
    if (songTime < spinner.timeMs - 300) return;

    const center = this.normToScreen({ x: 0.5, y: 0.5 });
    const maxR = Math.min(this.playfield.w, this.playfield.h) * 0.34;
    const totalDur = Math.max(1, spinner.endTimeMs - spinner.timeMs);
    const timeRemainRatio = Math.max(0, Math.min(1, (spinner.endTimeMs - songTime) / totalDur));
    const fillRatio = Math.min(1, rt.spinnerProgress / spinner.requiredProgress);

    ctx.save();

    ctx.beginPath();
    ctx.arc(center.x, center.y, maxR * 0.58, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 13, 28, 0.6)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(center.x, center.y, maxR * (0.28 + timeRemainRatio * 0.72), 0, Math.PI * 2);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(
      center.x,
      center.y,
      maxR * 0.58,
      -Math.PI / 2,
      -Math.PI / 2 + fillRatio * Math.PI * 2
    );
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.strokeStyle = spinner.comboColor;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${Math.round(Math.max(15, maxR * 0.14))}px "Inter", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SPIN / TAP', center.x, center.y - 6);

    ctx.fillStyle = '#e9d5ff';
    ctx.font = `700 ${Math.round(Math.max(12, maxR * 0.1))}px "Inter", system-ui, sans-serif`;
    ctx.fillText(`${Math.round(fillRatio * 100)}%`, center.x, center.y + 15);

    ctx.restore();
  }

  private drawEffects(ctx: CanvasRenderingContext2D, now: number): void {
    const r = this.playfield.radius;

    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      const elapsed = now - fx.createdAt;
      if (elapsed >= fx.durationMs) {
        this.effects.splice(i, 1);
        continue;
      }

      const t = elapsed / fx.durationMs;
      const easeOut = 1 - Math.pow(1 - t, 3);
      const alpha = 1 - t;

      ctx.save();

      if (!fx.isMiss) {
        if (t < 0.25) {
          ctx.beginPath();
          ctx.arc(fx.x, fx.y, r * (1 - t * 1.2), 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.globalAlpha = (1 - t / 0.25) * 0.35;
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(fx.x, fx.y, r * (1 + easeOut * 0.95), 0, Math.PI * 2);
        ctx.lineWidth = 3.5 * (1 - t);
        ctx.strokeStyle = fx.color;
        ctx.globalAlpha = alpha * 0.92;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(fx.x, fx.y, r * (0.9 + easeOut * 0.55), 0, Math.PI * 2);
        ctx.lineWidth = 2 * (1 - t);
        ctx.strokeStyle = '#ffffff';
        ctx.globalAlpha = alpha * 0.7;
        ctx.stroke();

        for (const p of fx.particles) {
          const dist = r * 0.5 + p.speed * easeOut;
          const px = fx.x + Math.cos(p.angle) * dist;
          const py = fx.y + Math.sin(p.angle) * dist + t * t * 18;
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(p.rot + p.rotSpeed * t);
          ctx.globalAlpha = alpha * 0.92;
          ctx.fillStyle = p.kind === 'diamond' ? '#ffffff' : fx.color;

          const s = p.size * (1 - t * 0.35);
          if (p.kind === 'petal') {
            ctx.beginPath();
            ctx.ellipse(0, 0, s * 1.35, s * 0.65, 0, 0, Math.PI * 2);
            ctx.fill();
          } else if (p.kind === 'diamond') {
            ctx.beginPath();
            ctx.moveTo(0, -s * 1.2);
            ctx.lineTo(s, 0);
            ctx.lineTo(0, s * 1.2);
            ctx.lineTo(-s, 0);
            ctx.closePath();
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.arc(0, 0, s, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }
      }

      if (fx.label) {
        const popScale = t < 0.15 ? 0.7 + (t / 0.15) * 0.45 : 1.15 - (t - 0.15) * 0.18;
        ctx.save();
        ctx.translate(fx.x, fx.y - 14 - easeOut * 26);
        ctx.scale(popScale, popScale);
        ctx.globalAlpha = alpha;
        ctx.font = '800 15px "Inter", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = 'rgba(10, 8, 22, 0.78)';
        ctx.strokeText(fx.label, 0, 0);
        ctx.fillStyle = fx.color;
        ctx.fillText(fx.label, 0, 0);
        ctx.restore();
      }

      ctx.restore();
    }
  }

  private resolvePianoLaneFromPoint(x: number, y: number): number | null {
    const b = this.pianoBoard;
    if (y < b.y - 24 || y > b.y + b.h + 28) return null;
    if (x < b.x - 24 || x > b.x + b.w + 24) return null;
    const raw = Math.floor((x - b.x) / b.laneW);
    return Math.max(0, Math.min(3, raw));
  }

  private getPianoLaneCenterX(lane: number): number {
    return this.pianoBoard.x + (lane + 0.5) * this.pianoBoard.laneW;
  }

  private getPianoTileRect(
    rt: RuntimeObject,
    songTime: number,
    approachMs: number
  ): { topY: number; bottomY: number } {
    const b = this.pianoBoard;
    const headY = b.hitY - ((rt.obj.timeMs - songTime) / approachMs) * b.travelPx;
    if (rt.obj.type === 'slider') {
      const tailY = b.hitY - ((rt.obj.endTimeMs - songTime) / approachMs) * b.travelPx;
      const clampedBottom = rt.state === 'tracking' ? Math.min(headY, b.hitY) : headY;
      const topY = Math.min(tailY, clampedBottom - b.tileH);
      return { topY, bottomY: clampedBottom };
    }
    if (rt.obj.type === 'spinner') {
      const topY = headY - b.tileH * 0.9;
      return { topY, bottomY: headY };
    }
    return { topY: headY - b.tileH, bottomY: headY };
  }

  private isPianoLaneHeld(lane: number): boolean {
    if (this.pianoKeyLanes.has(lane)) return true;
    if (this.controllerPressedNums.has(lane + 1)) return true;
    for (const activeLane of this.pianoPointerLanes.values()) {
      if (activeLane === lane) return true;
    }
    return false;
  }

  private triggerPianoLanePress(
    lane: number,
    songTime: number,
    pointerId: number | null,
    keyLane: number | null,
    tapY?: number
  ): void {
    this.pianoLaneFlash[lane] = performance.now();

    const activeSpinner = this.findActiveSpinner(songTime);
    if (activeSpinner) {
      activeSpinner.spinnerProgress += 0.95;
      if (activeSpinner.spinnerProgress >= (activeSpinner.obj as HitSpinner).requiredProgress) {
        activeSpinner.state = 'hit';
        activeSpinner.judgment = 'perfect';
        this.applyJudgment(
          'perfect',
          this.pianoBoard.x + this.pianoBoard.w * 0.5,
          this.pianoBoard.hitY,
          activeSpinner.obj.comboColor
        );
      }
      return;
    }

    const windows = getHitWindows(this.beatmap.difficulty);
    const approachMs = this.getEffectiveApproachMs();
    let best: RuntimeObject | null = null;
    let tappedDirectly = false;

    for (const rt of this.runtimeObjects) {
      if (rt.state !== 'pending' || rt.obj.type === 'spinner' || rt.pianoLane !== lane) continue;
      const delta = songTime - rt.obj.timeMs;
      if (delta > windows.ok) continue;

      const inTimingWindow = delta >= -(windows.ok + 115);
      let directBodyTap = false;
      if (!inTimingWindow && tapY !== undefined && songTime >= rt.obj.timeMs - approachMs * 0.85) {
        const rect = this.getPianoTileRect(rt, songTime, approachMs);
        if (tapY >= rect.topY - 22 && tapY <= rect.bottomY + 26) {
          directBodyTap = true;
        }
      }

      if (inTimingWindow || directBodyTap) {
        best = rt;
        tappedDirectly = directBodyTap;
        break;
      }
    }

    if (!best) return;

    const absDelta = Math.abs(songTime - best.obj.timeMs);
    let judgment =
      evaluateTimingDelta(absDelta, this.beatmap.difficulty) ??
      (absDelta <= windows.ok + 115 ? 'ok' : null);

    if (!judgment && tappedDirectly) {
      judgment = absDelta <= windows.great + 90 ? 'great' : 'ok';
    }
    if (!judgment) return;

    const hitX = this.getPianoLaneCenterX(lane);
    const hitY = this.pianoBoard.hitY;

    if (best.obj.type === 'circle') {
      best.state = 'hit';
      best.judgment = judgment;
      best.hitAtMs = songTime;
      this.applyJudgment(judgment, hitX, hitY, best.obj.comboColor);
    } else if (best.obj.type === 'slider') {
      best.state = 'tracking';
      best.judgment = judgment;
      best.trackingPointerId = pointerId;
      best.trackingKeyNum = keyLane;
      best.sliderLastTickMs = songTime;
      this.combo += 1;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      this.score += Math.round(60 * (1 + Math.min(this.combo, 100) / 50));
      this.spawnEffect(hitX, hitY, judgment, best.obj.comboColor, false);
    }
  }

  private releasePianoLaneHold(
    songTime: number,
    pointerId: number | null,
    keyLane: number | null
  ): void {
    for (const rt of this.runtimeObjects) {
      if (rt.state !== 'tracking' || rt.obj.type !== 'slider') continue;
      const matchesPointer = pointerId !== null && rt.trackingPointerId === pointerId;
      const matchesKey = keyLane !== null && rt.trackingKeyNum === keyLane;
      if (!matchesPointer && !matchesKey) continue;

      const remainingMs = rt.obj.endTimeMs - songTime;
      if (remainingMs <= 220) {
        this.completePianoSlider(rt, true, songTime);
      } else {
        rt.trackingPointerId = null;
        rt.trackingKeyNum = null;
        rt.sliderLostTracking = true;
      }
    }
  }

  private completePianoSlider(
    rt: RuntimeObject,
    heldToEnd: boolean,
    songTime: number
  ): void {
    const slider = rt.obj as HitSlider;
    const totalDur = Math.max(1, slider.endTimeMs - slider.timeMs);
    const holdRatio = Math.min(1, rt.sliderHeldMs / totalDur);
    let finalJudgment: JudgmentType;

    if (heldToEnd && holdRatio >= 0.45 && !rt.sliderLostTracking) {
      finalJudgment = rt.judgment || 'perfect';
    } else if (holdRatio >= 0.25) {
      finalJudgment = 'great';
    } else if (holdRatio >= 0.1) {
      finalJudgment = 'ok';
    } else {
      finalJudgment = 'miss';
    }

    rt.state = finalJudgment === 'miss' ? 'missed' : 'hit';
    rt.judgment = finalJudgment;
    rt.hitAtMs = songTime;
    rt.trackingKeyNum = null;
    rt.trackingPointerId = null;

    this.applyJudgment(
      finalJudgment,
      this.getPianoLaneCenterX(rt.pianoLane),
      this.pianoBoard.hitY,
      slider.comboColor
    );
  }

  private updatePianoSimulation(dtMs: number): void {
    const songTime = this.getSongTimeMs();
    const cfg = DIFFICULTIES[this.beatmap.difficulty];
    const windows = getHitWindows(this.beatmap.difficulty);
    const lateWindow = windows.ok;

    if (!this.settings.noFail && cfg.hpDrainRate > 0 && this.runtimeObjects.length > 0) {
      const firstMs = this.runtimeObjects[0].obj.timeMs;
      const lastObj = this.runtimeObjects[this.runtimeObjects.length - 1].obj;
      const lastMs = 'endTimeMs' in lastObj ? lastObj.endTimeMs : lastObj.timeMs;
      if (songTime > firstMs && songTime < lastMs) {
        this.hp = Math.max(0, this.hp - (cfg.hpDrainRate * dtMs) / 1000);
        if (this.hp <= 0) {
          this.triggerFail();
          return;
        }
      }
    }

    for (const rt of this.runtimeObjects) {
      if (rt.state === 'hit' || rt.state === 'missed') continue;
      const laneX = this.getPianoLaneCenterX(rt.pianoLane);

      if (rt.obj.type === 'circle') {
        if (songTime > rt.obj.timeMs + lateWindow) {
          rt.state = 'missed';
          rt.judgment = 'miss';
          this.applyJudgment('miss', laneX, this.pianoBoard.hitY);
        }
      } else if (rt.obj.type === 'slider') {
        if (rt.state === 'pending' && songTime > rt.obj.timeMs + lateWindow) {
          rt.state = 'missed';
          rt.judgment = 'miss';
          this.applyJudgment('miss', laneX, this.pianoBoard.hitY);
        } else if (rt.state === 'tracking') {
          const slider = rt.obj;
          const heldByKey =
            rt.trackingKeyNum !== null &&
            (this.pianoKeyLanes.has(rt.trackingKeyNum) ||
              this.controllerPressedNums.has(rt.trackingKeyNum + 1));
          const heldByPointer =
            rt.trackingPointerId !== null && this.activePointers.has(rt.trackingPointerId);
          const currentlyHeld = heldByKey || heldByPointer;

          if (currentlyHeld) {
            rt.sliderHeldMs += dtMs;
            this.score += Math.round(dtMs * 0.25);
          }

          if (songTime >= slider.endTimeMs) {
            this.completePianoSlider(rt, currentlyHeld, songTime);
          }
        }
      } else if (rt.obj.type === 'spinner') {
        if (songTime >= rt.obj.endTimeMs) {
          const ratio = rt.spinnerProgress / rt.obj.requiredProgress;
          const cx = this.pianoBoard.x + this.pianoBoard.w * 0.5;
          if (ratio >= 0.7) {
            rt.state = 'hit';
            this.applyJudgment('great', cx, this.pianoBoard.hitY, rt.obj.comboColor);
          } else if (ratio >= 0.35) {
            rt.state = 'hit';
            this.applyJudgment('ok', cx, this.pianoBoard.hitY, rt.obj.comboColor);
          } else {
            rt.state = 'missed';
            this.applyJudgment('miss', cx, this.pianoBoard.hitY);
          }
        }
      }
    }
  }

  private drawRoundedRectPath(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
    const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  private renderPianoBoard(
    ctx: CanvasRenderingContext2D,
    now: number,
    songTime: number,
    beatPulse: number
  ): void {
    const b = this.pianoBoard;
    const approachMs = this.getEffectiveApproachMs();
    const windows = getHitWindows(this.beatmap.difficulty);
    const keyLabels = ['D / 1', 'F / 2', 'J / 3', 'K / 4'];

    ctx.save();
    this.drawRoundedRectPath(ctx, b.x, b.y, b.w, b.h, 18);
    ctx.fillStyle = 'rgba(13, 10, 28, 0.74)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(167, 139, 250, 0.36)';
    ctx.stroke();
    ctx.clip();

    // Alternating subtle lane shading + active press highlight
    for (let lane = 0; lane < 4; lane++) {
      const lx = b.x + lane * b.laneW;
      ctx.fillStyle =
        lane % 2 === 0 ? 'rgba(255, 255, 255, 0.025)' : 'rgba(124, 58, 237, 0.04)';
      ctx.fillRect(lx, b.y, b.laneW, b.h);

      const held = this.isPianoLaneHeld(lane);
      const flashAge = now - this.pianoLaneFlash[lane];
      const flashAlpha = flashAge >= 0 && flashAge < 180 ? (1 - flashAge / 180) * 0.34 : 0;
      const glow = held ? 0.32 : flashAlpha;
      if (glow > 0.01 && this.cachedPianoLaneGlowGrad) {
        ctx.save();
        ctx.globalAlpha = glow;
        ctx.fillStyle = this.cachedPianoLaneGlowGrad;
        ctx.fillRect(lx, b.y, b.laneW, b.h);
        ctx.restore();
      }

      if (lane > 0) {
        ctx.beginPath();
        ctx.moveTo(lx, b.y);
        ctx.lineTo(lx, b.y + b.h);
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
        ctx.stroke();
      }
    }

    // Glowing strike line
    ctx.beginPath();
    ctx.moveTo(b.x, b.hitY);
    ctx.lineTo(b.x + b.w, b.hitY);
    ctx.lineWidth = 3 + beatPulse * 1.5;
    ctx.strokeStyle = `rgba(34, 211, 238, ${0.72 + beatPulse * 0.25})`;
    ctx.stroke();

    // Falling piano tiles
    for (const rt of this.runtimeObjects) {
      if (rt.state === 'hit' || rt.state === 'missed') continue;
      const startVis = rt.obj.timeMs - approachMs;
      const endVis =
        'endTimeMs' in rt.obj ? rt.obj.endTimeMs + 140 : rt.obj.timeMs + windows.ok;
      if (songTime < startVis || songTime > endVis) continue;
      this.drawPianoTile(ctx, rt, songTime, approachMs);
    }

    // Bottom piano key receptor strip
    const keyTop = b.hitY + 4;
    const keyH = Math.max(36, b.y + b.h - keyTop - 6);
    for (let lane = 0; lane < 4; lane++) {
      const held = this.isPianoLaneHeld(lane);
      const kx = b.x + lane * b.laneW + 5;
      const kw = b.laneW - 10;
      this.drawRoundedRectPath(ctx, kx, keyTop, kw, keyH, 10);
      ctx.fillStyle = held ? 'rgba(6, 182, 212, 0.34)' : 'rgba(255, 255, 255, 0.08)';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = held ? 'rgba(103, 232, 249, 0.9)' : 'rgba(255, 255, 255, 0.16)';
      ctx.stroke();

      ctx.fillStyle = held ? '#ffffff' : 'rgba(226, 232, 240, 0.72)';
      ctx.font = '800 11.5px "Inter", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(keyLabels[lane], kx + kw * 0.5, keyTop + keyH * 0.5);
    }

    ctx.restore();
  }

  private drawPianoTile(
    ctx: CanvasRenderingContext2D,
    rt: RuntimeObject,
    songTime: number,
    approachMs: number
  ): void {
    const b = this.pianoBoard;
    const { topY, bottomY } = this.getPianoTileRect(rt, songTime, approachMs);
    const height = Math.max(24, bottomY - topY);

    if (rt.obj.type === 'spinner') {
      const x = b.x + 8;
      const w = b.w - 16;
      const ratio = Math.min(1, rt.spinnerProgress / rt.obj.requiredProgress);
      this.drawRoundedRectPath(ctx, x, topY, w, height, 12);
      ctx.fillStyle = 'rgba(236, 72, 153, 0.32)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#f472b6';
      ctx.stroke();

      if (ratio > 0) {
        this.drawRoundedRectPath(ctx, x + 4, topY + 4, (w - 8) * ratio, height - 8, 9);
        ctx.fillStyle = 'rgba(244, 114, 182, 0.65)';
        ctx.fill();
      }

      ctx.fillStyle = '#ffffff';
      ctx.font = '800 13px "Inter", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('TAP ANY LANE!', x + w * 0.5, topY + height * 0.5);
      return;
    }

    const padX = 6;
    const x = b.x + rt.pianoLane * b.laneW + padX;
    const w = b.laneW - padX * 2;
    const isTracking = rt.state === 'tracking';
    const isHold = rt.obj.type === 'slider';

    ctx.save();
    this.drawRoundedRectPath(ctx, x, topY, w, height, 11);

    if (isHold) {
      ctx.fillStyle = isTracking ? 'rgba(14, 165, 233, 0.82)' : 'rgba(59, 29, 122, 0.84)';
    } else {
      ctx.fillStyle = '#121028';
    }
    ctx.fill();

    // Subtle upper depth band for crisp glossy contrast without per-frame gradient alloc
    ctx.fillStyle = isHold
      ? isTracking
        ? 'rgba(103, 232, 249, 0.24)'
        : 'rgba(139, 92, 246, 0.26)'
      : 'rgba(124, 58, 237, 0.18)';
    ctx.fillRect(x + 2, topY + 2, w - 4, Math.min(28, height * 0.42));

    ctx.lineWidth = isTracking ? 2.5 : 1.75;
    ctx.strokeStyle = isTracking ? '#67e8f9' : rt.obj.comboColor || '#a78bfa';
    ctx.stroke();

    // Top specular piano key sheen + bottom neon tap bar
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(x + 6, topY + 5, w - 12, Math.min(10, height * 0.22));

    const barH = Math.min(10, height * 0.24);
    this.drawRoundedRectPath(ctx, x + 5, bottomY - barH - 4, w - 10, barH, 5);
    ctx.fillStyle = isTracking ? '#67e8f9' : rt.obj.comboColor || '#22d3ee';
    ctx.fill();

    if (isHold) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.font = '800 10.5px "Inter", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(isTracking ? 'HOLD...' : 'HOLD', x + w * 0.5, bottomY - barH - 15);
    }

    ctx.restore();
  }
}
