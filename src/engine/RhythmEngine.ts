import {
  Beatmap,
  DIFFICULTIES,
  Difficulty,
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
import { DEFAULT_PALETTE, SongColorPalette } from '../utils/colorPalette';
import { isTvMode } from '../platform/tvMode';
import { isMobilePerfMode } from '../platform/perfMode';

type ObjectState = 'pending' | 'tracking' | 'hit' | 'missed';

interface RuntimeObject {
  obj: HitObject;
  pianoLane: number;
  isFirstPianoTile?: boolean;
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
  isFullBleed: boolean;
}

interface PianoHitTileAnim {
  lane: number;
  topY: number;
  bottomY: number;
  tapY: number;
  createdAt: number;
  durationMs: number;
  isHold: boolean;
  color: string;
}

interface PianoMissTileAnim {
  lane: number;
  topY: number;
  bottomY: number;
  createdAt: number;
  durationMs: number;
}

interface PianoJudgmentBanner {
  label: string;
  color: string;
  combo: number;
  createdAt: number;
  durationMs: number;
  isMiss: boolean;
}

interface PianoBgParticle {
  nx: number;
  ny: number;
  radius: number;
  speed: number;
  drift: number;
  phase: number;
  alpha: number;
  tint: 'white' | 'accent' | 'secondary';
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

interface Sprite {
  canvas: HTMLCanvasElement;
  /** Drawn size and margin around the artwork, in CSS pixels */
  size: { w: number; h: number };
  pad: number;
}

// Phones are fill-rate bound, so the canvas resolution is what decides the frame rate.
const MOBILE_DPR_STEPS = [1.5, 1.25, 1];
const QUALITY_WARMUP_FRAMES = 60;
const QUALITY_WINDOW_FRAMES = 90;
const SLOW_FRAME_MS = 20;
const MAX_NOTE_SPRITES = 64;
const IDLE_RENDER_MS = 1500;

// Kept across runs so a slow phone does not have to re-learn its level on every retry.
const mobileQuality = { level: 0, locked: false, trialMs: null as number | null };

export interface RhythmEngineCallbacks {
  onHudUpdate: (hud: LiveHudState) => void;
  onFinish: (result: PlayResult) => void;
  onFail: (hud: LiveHudState) => void;
}

export interface RhythmEngineOptions {
  playbackRate?: number;
  suddenDeath?: boolean;
  palette?: SongColorPalette;
  /** Video dim color painted by the canvas itself, saving one full-screen layer on phones */
  backdropDim?: string;
}

export class RhythmEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private video: HTMLMediaElement;
  private songId: string;
  private beatmap: Beatmap;
  private settings: PlaySettings;
  private callbacks: RhythmEngineCallbacks;
  private playbackRate = 1.0;
  private suddenDeath = false;
  private palette: SongColorPalette = DEFAULT_PALETTE;
  private isCoarsePointer = false;
  private tvMode = isTvMode();
  private mobilePerf = isMobilePerfMode();
  private backdropDim: string | null = null;
  private canvasRect = { left: 0, top: 0 };
  private headIndex = 0;
  private idleSinceMs = 0;
  private qualityFrames = 0;
  private qualitySumMs = 0;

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
  private failReason?: 'misclick' | 'missed' | 'hp';

  private smoothedTimeMs = 0;
  private lastFramePerfMs = 0;
  private lastVideoTimeMs = -1;
  private lastVideoMovePerfMs = 0;
  private videoStalled = false;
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
    y: 0,
    w: 440,
    h: 720,
    laneW: 110,
    hitY: 560,
    tileH: 156,
    travelPx: 560,
    isFullBleed: false,
  };
  private pianoLaneFlash = [0, 0, 0, 0];
  private pianoKeyLanes = new Set<number>();
  private pianoPointerLanes = new Map<number, number>();
  private pianoHitAnims: PianoHitTileAnim[] = [];
  private pianoMissAnims: PianoMissTileAnim[] = [];
  private pianoJudgmentBanner: PianoJudgmentBanner | null = null;
  private pianoBgParticles: PianoBgParticle[] = [];
  private cachedAuraGrad: CanvasGradient | null = null;
  private cachedMissGrad: CanvasGradient | null = null;
  private cachedPianoSkyGrad: CanvasGradient | null = null;
  private cachedPianoLaneGlowGrad: CanvasGradient | null = null;
  private pianoTileSprite: Sprite | null = null;
  private pianoBaseLayer: HTMLCanvasElement | null = null;
  private auraSprite: HTMLCanvasElement | null = null;
  private missSprite: HTMLCanvasElement | null = null;
  private noteSprites = new Map<string, Sprite>();
  private cachedPianoHoldGrad: CanvasGradient | null = null;
  private cachedPianoHoldFillGrad: CanvasGradient | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    video: HTMLMediaElement,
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
    this.palette = options?.palette ?? DEFAULT_PALETTE;
    this.backdropDim = options?.backdropDim ?? null;
    this.isCoarsePointer =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(hover: none) and (pointer: coarse)').matches);
    this.video.playbackRate = this.playbackRate;

    // Seed ambient floating bokeh/stars for the Mobile Piano stage (fewer on 1GB TVs)
    const particleCount = this.tvMode ? 10 : this.mobilePerf ? 18 : 28;
    this.pianoBgParticles = Array.from({ length: particleCount }, (_, i) => {
      const s = Math.sin(i * 12.9898 + 4.1414) * 43758.5453;
      const frac1 = s - Math.floor(s);
      const s2 = Math.sin(i * 78.233 + 1.7) * 19341.23;
      const frac2 = s2 - Math.floor(s2);
      const s3 = Math.sin(i * 39.425 + 9.2) * 12731.11;
      const frac3 = s3 - Math.floor(s3);
      return {
        nx: frac1,
        ny: frac2,
        radius: 2 + frac3 * 7.5,
        speed: 0.014 + frac3 * 0.028,
        drift: (frac1 - 0.5) * 0.018,
        phase: frac2 * Math.PI * 2,
        alpha: 0.14 + frac3 * 0.34,
        tint: i % 3 === 0 ? 'white' : i % 3 === 1 ? 'accent' : 'secondary',
      };
    });

    // Ensure strict chronological sorting so early/late lookup NEVER skips valid circles
    const sorted = [...beatmap.objects].sort((a, b) => a.timeMs - b.timeMs);
    const laneBusyUntil = [-Infinity, -Infinity, -Infinity, -Infinity];
    let lastLane = -1;
    let lastTimeMs = -Infinity;
    let markedFirstTile = false;

    this.runtimeObjects = sorted.map((obj) => {
      let lane = Math.max(0, Math.min(3, Math.floor(obj.x * 4)));
      // Avoid immediate same-lane doubles or colliding with an active hold tile
      for (let attempt = 0; attempt < 4; attempt++) {
        const candidate = (lane + attempt) % 4;
        const collidesHold = obj.timeMs < laneBusyUntil[candidate] + 120;
        const tooCloseSameLane = candidate === lastLane && obj.timeMs - lastTimeMs < 210;
        if (!collidesHold && !tooCloseSameLane) {
          lane = candidate;
          break;
        }
      }
      laneBusyUntil[lane] = 'endTimeMs' in obj ? obj.endTimeMs : obj.timeMs;
      lastLane = lane;
      lastTimeMs = obj.timeMs;

      const isFirstPianoTile = !markedFirstTile && obj.type !== 'spinner';
      if (isFirstPianoTile) markedFirstTile = true;

      return {
        obj,
        pianoLane: lane,
        isFirstPianoTile,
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
    this.render(performance.now());
  }

  public updateSettings(next: PlaySettings): void {
    const modeChanged = this.settings.gameMode !== next.gameMode;
    this.settings = { ...next };
    this.video.volume = Math.max(0, Math.min(1, next.musicVolume));
    if (modeChanged) {
      this.rebuildPianoGradients();
    }
    this.requestRender();
  }

  public setBackdropDim(color: string | null): void {
    if (this.backdropDim === color) return;
    this.backdropDim = color;
    this.pianoBaseLayer = null;
    this.requestRender();
  }

  public updatePalette(next: SongColorPalette): void {
    this.palette = next || DEFAULT_PALETTE;
    this.rebuildPianoGradients();
    this.requestRender();
  }

  /** Wakes the idle loop, or paints once if the song has not started yet. */
  private requestRender(): void {
    this.idleSinceMs = performance.now();
    if (!this.running) this.render(this.idleSinceMs);
  }

  private handleResize = (): void => {
    this.resize();
    this.requestRender();
  };

  private isVibeMode(): boolean {
    return this.settings.gameMode === 'vibe';
  }

  private isPianoMode(): boolean {
    return this.settings.gameMode === 'piano';
  }

  private getEffectiveDifficulty(): Difficulty {
    if (this.beatmap.difficulty === 'song' && this.beatmap.songRating) {
      return this.beatmap.songRating.tier;
    }
    return this.beatmap.difficulty;
  }

  private getEffectiveApproachMs(): number {
    if (this.isPianoMode()) {
      return Math.max(760, Math.round(this.beatmap.approachTimeMs * 1.12));
    }
    return this.isVibeMode()
      ? Math.max(340, Math.round(this.beatmap.approachTimeMs * 0.65))
      : this.beatmap.approachTimeMs;
  }

  private getVibeBounds() {
    const windows = getHitWindows(this.getEffectiveDifficulty());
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
    this.failReason = undefined;
    this.video.volume = Math.max(0, Math.min(1, this.settings.musicVolume));
    this.smoothedTimeMs = this.video.currentTime * 1000;
    this.lastVideoTimeMs = this.smoothedTimeMs;
    this.lastFramePerfMs = performance.now();
    this.lastVideoMovePerfMs = this.lastFramePerfMs;
    this.videoStalled = false;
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
    this.lastVideoTimeMs = this.smoothedTimeMs;
    this.lastFramePerfMs = performance.now();
    this.lastVideoMovePerfMs = this.lastFramePerfMs;
    this.videoStalled = false;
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

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.cssWidth = Math.max(1, rect.width);
    this.cssHeight = Math.max(1, rect.height);
    this.canvasRect = { left: rect.left, top: rect.top };
    const maxDpr = this.tvMode
      ? 1
      : this.mobilePerf
      ? MOBILE_DPR_STEPS[mobileQuality.level]
      : 2;
    this.dpr = this.tvMode ? 1 : Math.min(window.devicePixelRatio || 1, maxDpr);
    this.noteSprites.clear();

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
    this.missSprite = this.createGlowSprite(miss);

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

    const isFullBleed = isPortrait || this.cssWidth <= 560;
    const pbW = isFullBleed
      ? this.cssWidth
      : Math.min(500, Math.max(360, this.cssWidth * 0.44));
    const pbX = isFullBleed ? 0 : (this.cssWidth - pbW) * 0.5;
    const pbY = 0;
    const pbH = this.cssHeight;
    const laneW = pbW / 4;
    const hitY = Math.round(pbH * 0.78);
    this.pianoBoard = {
      x: pbX,
      y: pbY,
      w: pbW,
      h: pbH,
      laneW,
      hitY,
      tileH: Math.max(114, Math.min(184, laneW * 1.56)),
      travelPx: Math.max(220, hitY),
      isFullBleed,
    };

    this.rebuildPianoGradients();
  }

  private rebuildPianoGradients(): void {
    const p = this.palette || DEFAULT_PALETTE;
    const b = this.pianoBoard;

    if (this.isPianoMode()) {
      const cx = this.cssWidth * 0.5;
      const cy = this.cssHeight * 0.5;
      const minDim = Math.min(this.cssWidth, this.cssHeight);
      const maxDim = Math.max(this.cssWidth, this.cssHeight);
      const aura = this.ctx.createRadialGradient(cx, cy, minDim * 0.36, cx, cy, maxDim * 0.78);
      aura.addColorStop(0, `rgba(${p.primaryRgb}, 0)`);
      aura.addColorStop(1, `rgba(${p.primaryRgb}, 1)`);
      this.cachedAuraGrad = aura;
    }
    this.auraSprite = this.cachedAuraGrad && this.createGlowSprite(this.cachedAuraGrad);
    this.pianoBaseLayer = null;
    this.pianoTileSprite = null;

    const sky = this.ctx.createLinearGradient(0, 0, 0, this.cssHeight);
    sky.addColorStop(0, `rgba(${p.primaryRgb}, 0.24)`);
    sky.addColorStop(0.45, `rgba(${p.secondaryRgb}, 0.14)`);
    sky.addColorStop(0.82, `rgba(${p.accentRgb}, 0.22)`);
    sky.addColorStop(1, `rgba(${p.primaryRgb}, 0.36)`);
    this.cachedPianoSkyGrad = sky;

    const laneGlow = this.ctx.createLinearGradient(0, b.y, 0, b.y + b.h);
    laneGlow.addColorStop(0, `rgba(${p.primaryRgb}, 0.02)`);
    laneGlow.addColorStop(0.48, `rgba(${p.secondaryRgb}, 0.28)`);
    laneGlow.addColorStop(0.78, `rgba(${p.accentRgb}, 0.85)`);
    laneGlow.addColorStop(1, `rgba(255, 255, 255, 0.42)`);
    this.cachedPianoLaneGlowGrad = laneGlow;

    const holdGrad = this.ctx.createLinearGradient(0, 0, 0, 240);
    holdGrad.addColorStop(0, `rgba(${p.primaryRgb}, 0.78)`);
    holdGrad.addColorStop(0.45, '#13162b');
    holdGrad.addColorStop(1, '#090b16');
    this.cachedPianoHoldGrad = holdGrad;

    const holdFill = this.ctx.createLinearGradient(0, 0, 0, 240);
    holdFill.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
    holdFill.addColorStop(0.35, `rgba(${p.accentRgb}, 0.92)`);
    holdFill.addColorStop(1, `rgba(${p.primaryRgb}, 0.88)`);
    this.cachedPianoHoldFillGrad = holdFill;
  }

  private createSpriteCanvas(
    cssW: number,
    cssH: number,
    scale: number
  ): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(cssW * scale));
    canvas.height = Math.max(1, Math.ceil(cssH * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.scale(canvas.width / cssW, canvas.height / cssH);
    return { canvas, ctx };
  }

  /** Soft full-screen glows hold no detail: phones stretch a small bitmap instead of shading every pixel. */
  private createGlowSprite(gradient: CanvasGradient): HTMLCanvasElement | null {
    if (!this.mobilePerf) return null;
    const sprite = this.createSpriteCanvas(this.cssWidth, this.cssHeight, 1 / 8);
    if (!sprite) return null;
    sprite.ctx.fillStyle = gradient;
    sprite.ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);
    return sprite.canvas;
  }

  /** Dim, sky tint, glass backing and lanes never change during a run, so phones blit them in one pass. */
  private getPianoBaseLayer(): HTMLCanvasElement | null {
    if (this.pianoBaseLayer) return this.pianoBaseLayer;
    const layer = this.createSpriteCanvas(this.cssWidth, this.cssHeight, this.dpr);
    if (!layer) return null;
    const { ctx } = layer;
    if (this.backdropDim) {
      ctx.fillStyle = this.backdropDim;
      ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);
    }
    if (this.cachedPianoSkyGrad) {
      ctx.globalAlpha = 0.2;
      ctx.fillStyle = this.cachedPianoSkyGrad;
      ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);
      ctx.globalAlpha = 1;
    }
    this.drawPianoLanes(ctx);
    this.pianoBaseLayer = layer.canvas;
    return layer.canvas;
  }

  private drawPianoLanes(ctx: CanvasRenderingContext2D): void {
    const b = this.pianoBoard;
    // Translucent glass backing so obsidian tiles pop cleanly while the music video shines through
    ctx.fillStyle = 'rgba(7, 6, 18, 0.36)';
    ctx.fillRect(b.x, b.y, b.w, b.h);
    for (let lane = 0; lane < 4; lane++) {
      const lx = b.x + lane * b.laneW;
      ctx.fillStyle =
        lane % 2 === 0 ? 'rgba(255, 255, 255, 0.028)' : 'rgba(255, 255, 255, 0.068)';
      ctx.fillRect(lx, b.y, b.laneW, b.h);
      if (lane > 0) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
        ctx.fillRect(lx, b.y, 1, b.h);
      }
    }
  }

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
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('orientationchange', this.handleResize);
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
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('orientationchange', this.handleResize);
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
    const kc = e.keyCode || e.which || 0;
    // Smart TV Remote Color buttons (Red, Green, Yellow, Blue)
    if (e.key === 'ColorF0Red' || kc === 403) return 0;
    if (e.key === 'ColorF1Green' || kc === 404) return 1;
    if (e.key === 'ColorF2Yellow' || kc === 405) return 2;
    if (e.key === 'ColorF3Blue' || kc === 406) return 3;

    switch (e.code) {
      case 'KeyD':
      case 'Digit1':
      case 'Numpad1':
      case 'ArrowLeft':
        return 0;
      case 'KeyF':
      case 'Digit2':
      case 'Numpad2':
      case 'ArrowUp':
        return 1;
      case 'KeyJ':
      case 'Digit3':
      case 'Numpad3':
      case 'ArrowDown':
        return 2;
      case 'KeyK':
      case 'Digit4':
      case 'Numpad4':
      case 'ArrowRight':
        return 3;
      default:
        // Fallback for older Smart TV browsers where e.code is empty
        if (e.key === '1' || e.key === 'd' || e.key === 'D' || kc === 49 || kc === 37) return 0;
        if (e.key === '2' || e.key === 'f' || e.key === 'F' || kc === 50 || kc === 38) return 1;
        if (e.key === '3' || e.key === 'j' || e.key === 'J' || kc === 51 || kc === 40) return 2;
        if (e.key === '4' || e.key === 'k' || e.key === 'K' || kc === 52 || kc === 39) return 3;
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
    const windows = getHitWindows(this.getEffectiveDifficulty());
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
          : evaluateTimingDelta(absDelta, this.getEffectiveDifficulty()) || 'ok';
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
    const rawJudgment = evaluateTimingDelta(absDelta, this.getEffectiveDifficulty());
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
    return {
      x: e.clientX - this.canvasRect.left,
      y: e.clientY - this.canvasRect.top,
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

    // Measured per tap only; pointermove reuses it to avoid a forced layout per event
    const rect = this.canvas.getBoundingClientRect();
    this.canvasRect = { left: rect.left, top: rect.top };
    const pt = this.getCanvasCoords(e);
    this.controllerActive = false;
    this.hoverPos = pt;
    this.pushTrail(pt.x, pt.y);
    this.activePointers.set(e.pointerId, { x: pt.x, y: pt.y, type: e.pointerType });
    const songTime = this.getSongTimeMs();

    if (this.isPianoMode()) {
      if (e.pointerType === 'touch') {
        this.isCoarsePointer = true;
      }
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
    const windows = getHitWindows(this.getEffectiveDifficulty());
    // If clicked slightly early (within ok + 70ms grace), treat cleanly as OK instead of dropping the click!
    const rawJudgment =
      evaluateTimingDelta(absDelta, this.getEffectiveDifficulty()) ??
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
    const windows = getHitWindows(this.getEffectiveDifficulty());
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
    const cfg = DIFFICULTIES[this.getEffectiveDifficulty()];
    if (judgment === 'miss') {
      this.miss += 1;
      this.combo = 0;
      this.missFlashAlpha = this.isPianoMode() ? 0.36 : 0.24;
      if (!this.settings.noFail) {
        if (this.isPianoMode()) {
          // Mobile Piano Tiles rule: missing even a single tile fails immediately
          this.hp = 0;
          this.failReason = 'missed';
        } else {
          const penalty = this.suddenDeath ? cfg.missHpPenalty * 2.2 : cfg.missHpPenalty;
          this.hp = Math.max(0, this.hp - penalty);
          if (this.hp <= 0) this.failReason = 'hp';
        }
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

    if (this.isPianoMode()) {
      this.setPianoJudgmentBanner(judgment);
    } else {
      this.spawnEffect(x, y, judgment, accentColor, true);
    }

    if (!this.settings.noFail && this.hp <= 0 && !this.failed) {
      this.triggerFail(this.failReason ?? 'hp');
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

  private getSongTimeMs(nowPerfMs?: number): number {
    let subFrameMs = 0;
    if (
      this.running &&
      !this.paused &&
      !this.finished &&
      !this.failed &&
      !this.video.paused &&
      !this.videoStalled &&
      this.lastFramePerfMs > 0
    ) {
      const refNow = nowPerfMs ?? performance.now();
      subFrameMs = Math.min(35, Math.max(0, refNow - this.lastFramePerfMs)) * this.playbackRate;
    }
    return this.smoothedTimeMs + subFrameMs - this.settings.audioOffsetMs;
  }

  private triggerFail(reason?: 'misclick' | 'missed' | 'hp'): void {
    this.failed = true;
    this.failReason = reason ?? this.failReason ?? 'hp';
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
      progress: 1,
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
      failReason: this.failed ? this.failReason : undefined,
      activeKeys: Array.from(new Set([...this.pressedKeys, ...this.controllerPressedNums])),
    };
  }

  private emitHud(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastHudEmitMs < (this.mobilePerf ? 66 : 45)) return;
    this.lastHudEmitMs = now;
    this.callbacks.onHudUpdate(this.buildHudState());
  }

  private loop = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.loop);

    const rawDtMs = now - this.lastFramePerfMs;
    const dtMs = Math.min(50, Math.max(0, rawDtMs));
    this.lastFramePerfMs = now;

    const active = !this.paused && !this.finished && !this.failed;
    if (active) {
      this.idleSinceMs = now;
      this.trackQuality(rawDtMs);
      const videoTimeMs = this.video.currentTime * 1000;
      const isPlaying = !this.video.paused && this.video.readyState >= 2;
      if (isPlaying) {
        if (Math.abs(videoTimeMs - this.lastVideoTimeMs) > 0.5) {
          this.lastVideoTimeMs = videoTimeMs;
          this.lastVideoMovePerfMs = now;
          this.videoStalled = false;
        } else if (now - this.lastVideoMovePerfMs > 220) {
          this.videoStalled = true;
        }

        if (this.videoStalled) {
          this.smoothedTimeMs = videoTimeMs;
        } else {
          this.smoothedTimeMs += dtMs * this.playbackRate;
          const drift = videoTimeMs - this.smoothedTimeMs;
          if (Math.abs(drift) > 35) {
            this.smoothedTimeMs = videoTimeMs;
          } else if (Math.abs(drift) > 2) {
            this.smoothedTimeMs += drift * 0.35;
          }
        }
      } else {
        this.smoothedTimeMs = videoTimeMs;
        this.lastVideoTimeMs = videoTimeMs;
        this.lastVideoMovePerfMs = now;
        this.videoStalled = true;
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

    // Nothing moves behind the pause/result overlay once the last effects have faded out
    if (active || now - this.idleSinceMs < IDLE_RENDER_MS) {
      this.render(now);
    }
    this.emitHud(false);
  };

  /** Lowers the canvas resolution on phones that cannot keep up, and undoes it if it did not help. */
  private trackQuality(rawDtMs: number): void {
    if (!this.mobilePerf || mobileQuality.locked) return;
    if (rawDtMs <= 0 || rawDtMs > 250 || this.video.paused) return;
    this.qualityFrames += 1;
    if (this.qualityFrames <= QUALITY_WARMUP_FRAMES) return;
    this.qualitySumMs += rawDtMs;
    if (this.qualityFrames < QUALITY_WARMUP_FRAMES + QUALITY_WINDOW_FRAMES) return;

    const avgMs = this.qualitySumMs / QUALITY_WINDOW_FRAMES;
    this.qualityFrames = 0;
    this.qualitySumMs = 0;

    if (mobileQuality.trialMs !== null && avgMs > mobileQuality.trialMs * 0.93) {
      // Not limited by resolution (e.g. battery saver caps at 30 fps): restore sharpness and stop
      mobileQuality.level -= 1;
      mobileQuality.locked = true;
      mobileQuality.trialMs = null;
      this.resize();
      return;
    }
    mobileQuality.trialMs = null;
    if (avgMs > SLOW_FRAME_MS && mobileQuality.level < MOBILE_DPR_STEPS.length - 1) {
      mobileQuality.level += 1;
      mobileQuality.trialMs = avgMs;
      this.resize();
    }
  }

  /** Objects are sorted by time, so everything before the first open one is done for good. */
  private advanceHead(): number {
    const objects = this.runtimeObjects;
    while (this.headIndex < objects.length) {
      const state = objects[this.headIndex].state;
      if (state !== 'hit' && state !== 'missed') break;
      this.headIndex += 1;
    }
    return this.headIndex;
  }

  private updateSimulation(dtMs: number): void {
    if (this.isPianoMode()) {
      this.updatePianoSimulation(dtMs);
      return;
    }
    const songTime = this.getSongTimeMs();
    const cfg = DIFFICULTIES[this.getEffectiveDifficulty()];
    const windows = getHitWindows(this.getEffectiveDifficulty());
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

    for (let i = this.advanceHead(); i < this.runtimeObjects.length; i++) {
      const rt = this.runtimeObjects[i];
      if (rt.obj.timeMs > songTime + 1000) break;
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
    const isPiano = this.isPianoMode();
    const pianoBase = isPiano && this.mobilePerf ? this.getPianoBaseLayer() : null;
    if (pianoBase) {
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(pianoBase, 0, 0, this.cssWidth, this.cssHeight);
      ctx.globalCompositeOperation = 'source-over';
    } else if (this.backdropDim) {
      ctx.globalCompositeOperation = 'copy';
      ctx.fillStyle = this.backdropDim;
      ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);
      ctx.globalCompositeOperation = 'source-over';
    } else {
      ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);
    }
    // The base layer already contains the glass backing these glows used to sit behind
    const glowScale = pianoBase ? 0.64 : 1;

    const songTime = this.getSongTimeMs(now);
    const exactBpm = this.beatmap.exactBpm || this.beatmap.bpm || 120;
    const beatMs = 60000 / Math.max(60, exactBpm);
    const beatOffset = this.beatmap.beatOffsetMs ?? 0;
    const beatPhase = ((((songTime - beatOffset) % beatMs) + beatMs) % beatMs) / beatMs;
    const beatPulse = Math.pow(1 - beatPhase, 3);

    // Subtle luminous violet beat-reactive edge aura (cached gradient avoids per-frame alloc)
    const auraAlpha = 0.04 + beatPulse * 0.08 + this.hitGlowAlpha * 0.55;
    this.drawGlow(ctx, this.auraSprite, this.cachedAuraGrad, auraAlpha * glowScale);

    // Subtle red edge flash on Miss
    if (this.missFlashAlpha > 0.005) {
      this.drawGlow(ctx, this.missSprite, this.cachedMissGrad, this.missFlashAlpha * glowScale);
    }

    this.drawComboWaves(ctx, now);

    if (isPiano) {
      this.renderPianoBoard(ctx, now, songTime, beatPulse, pianoBase !== null);
      return;
    }

    const approachMs = this.getEffectiveApproachMs();
    const windows = getHitWindows(this.getEffectiveDifficulty());
    const lateWindow = this.isVibeMode() ? this.getVibeBounds().lateMs : windows.ok;

    const visible: RuntimeObject[] = [];
    for (let i = this.advanceHead(); i < this.runtimeObjects.length; i++) {
      const rt = this.runtimeObjects[i];
      const startVis = rt.obj.timeMs - approachMs;
      if (startVis > songTime) break;
      if (rt.state === 'hit' || rt.state === 'missed') continue;
      const endVis =
        'endTimeMs' in rt.obj ? rt.obj.endTimeMs + 140 : rt.obj.timeMs + lateWindow;
      if (songTime <= endVis) {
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

  private drawGlow(
    ctx: CanvasRenderingContext2D,
    sprite: HTMLCanvasElement | null,
    gradient: CanvasGradient | null,
    alpha: number
  ): void {
    ctx.globalAlpha = alpha;
    if (sprite) {
      ctx.drawImage(sprite, 0, 0, this.cssWidth, this.cssHeight);
    } else if (gradient) {
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);
    }
    ctx.globalAlpha = 1;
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
    const rawJudgment = evaluateTimingDelta(absDelta, this.getEffectiveDifficulty());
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
    const windows = getHitWindows(this.getEffectiveDifficulty());
    const rawJudgment =
      evaluateTimingDelta(absDelta, this.getEffectiveDifficulty()) ??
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
      ctx.beginPath();
      for (let s = 1; s < steps; s++) {
        const frac = s / steps;
        const x = p1.x + (p2.x - p1.x) * frac;
        const y = p1.y + (p2.y - p1.y) * frac;
        ctx.moveTo(x + 2.2, y);
        ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      }
      ctx.fill();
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

  /** Notes only differ in color, number and hover, so each look is drawn once and then reused. */
  private getNoteSprite(color: string, num: number, isHovered: boolean): Sprite | null {
    const key = `${color}|${num}|${isHovered ? 1 : 0}`;
    const cached = this.noteSprites.get(key);
    if (cached) return cached;

    const r = this.playfield.radius;
    const pad = 10;
    const side = (r + pad) * 2;
    // Headroom for the beat pulse and hover growth
    const built = this.createSpriteCanvas(side, side, this.dpr * 1.08);
    if (!built) return null;
    const { ctx } = built;
    const c = side * 0.5;

    ctx.globalAlpha = 0.28;
    ctx.beginPath();
    ctx.arc(c, c, r + 4, 0, Math.PI * 2);
    ctx.lineWidth = 8;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.fillStyle = isHovered ? 'rgba(34, 24, 66, 0.86)' : 'rgba(15, 13, 28, 0.80)';
    ctx.fill();
    ctx.lineWidth = Math.max(3.5, r * 0.115);
    ctx.strokeStyle = color;
    ctx.stroke();

    // Crisp pure-white outer rim
    ctx.beginPath();
    ctx.arc(c, c, r + 1.8, 0, Math.PI * 2);
    ctx.lineWidth = isHovered ? 3.2 : 2.4;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${Math.round(r * 0.88)}px "Inter", system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(num), c, c + 1);

    if (this.noteSprites.size >= MAX_NOTE_SPRITES) this.noteSprites.clear();
    const sprite: Sprite = { canvas: built.canvas, size: { w: side, h: side }, pad };
    this.noteSprites.set(key, sprite);
    return sprite;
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
    ctx.globalAlpha = alpha;
    const sprite = this.getNoteSprite(obj.comboColor, obj.number, isHovered);
    if (sprite) {
      const half = sprite.size.w * 0.5 * (r / this.playfield.radius);
      ctx.drawImage(sprite.canvas, pos.x - half, pos.y - half, half * 2, half * 2);
    }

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

  private setPianoJudgmentBanner(judgment: JudgmentType, customLabel?: string): void {
    const label =
      customLabel ||
      (judgment === 'perfect'
        ? 'PERFECT'
        : judgment === 'great'
        ? 'GREAT'
        : judgment === 'ok'
        ? 'COOL'
        : 'MISS');
    const color =
      judgment === 'perfect'
        ? '#fde047'
        : judgment === 'great'
        ? this.palette.accent
        : judgment === 'ok'
        ? '#67e8f9'
        : '#fb7185';
    this.pianoJudgmentBanner = {
      label,
      color,
      combo: this.combo,
      createdAt: performance.now(),
      durationMs: judgment === 'miss' ? 460 : 540,
      isMiss: judgment === 'miss',
    };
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
      const topY = Math.min(tailY, clampedBottom - b.tileH * 1.15);
      return { topY, bottomY: clampedBottom };
    }
    if (rt.obj.type === 'spinner') {
      const topY = headY - b.tileH * 0.72;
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
    const now = performance.now();
    this.pianoLaneFlash[lane] = now;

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
          this.palette.accent
        );
      }
      return;
    }

    const b = this.pianoBoard;
    const windows = getHitWindows(this.getEffectiveDifficulty());
    const pianoLateWindow = windows.ok + 35;
    const approachMs = this.getEffectiveApproachMs();
    let best: RuntimeObject | null = null;
    let bestRect: { topY: number; bottomY: number } | null = null;
    let tappedDirectly = false;

    for (const rt of this.runtimeObjects) {
      if (rt.state !== 'pending' || rt.obj.type === 'spinner' || rt.pianoLane !== lane) continue;
      const delta = songTime - rt.obj.timeMs;
      if (delta > pianoLateWindow) continue;

      const rect = this.getPianoTileRect(rt, songTime, approachMs);
      const inTimingWindow = delta >= -(windows.ok + 120);
      let directBodyTap = false;
      let inBottomHitZone = false;
      if (tapY !== undefined) {
        if (rect.bottomY >= -16 && rect.topY <= b.h + 24 && tapY >= rect.topY - 28 && tapY <= rect.bottomY + 32) {
          directBodyTap = true;
        }
        if (tapY >= b.hitY - b.tileH * 0.85 && tapY <= b.h + 28 && inTimingWindow) {
          inBottomHitZone = true;
        }
      }

      const matched = tapY !== undefined ? directBodyTap || inBottomHitZone : inTimingWindow;
      if (matched) {
        best = rt;
        bestRect = rect;
        tappedDirectly = directBodyTap;
        break;
      }
    }

    if (!best || !bestRect) {
      // Mobile Piano Tiles rule: tapping an empty lane / missing a tile shows crimson error tile & fails immediately
      const errH = b.tileH;
      const errTopY =
        tapY !== undefined
          ? Math.max(0, Math.min(b.h - errH, tapY - errH * 0.5))
          : b.hitY - errH;
      this.pianoMissAnims.push({
        lane,
        topY: errTopY,
        bottomY: errTopY + errH,
        createdAt: now,
        durationMs: 700,
      });
      this.missFlashAlpha = 0.38;

      if (!this.settings.noFail) {
        this.miss += 1;
        this.combo = 0;
        this.hp = 0;
        this.setPianoJudgmentBanner('miss', 'DANEBEN!');
        this.triggerFail('misclick');
      } else {
        this.applyJudgment('miss', this.getPianoLaneCenterX(lane), tapY ?? b.hitY);
      }
      return;
    }

    const absDelta = Math.abs(songTime - best.obj.timeMs);
    let judgment: JudgmentType | null = null;

    if (tappedDirectly) {
      // 1:1 Mobile Piano Tiles feel: tapping directly on the tile near the hit zone is crisp & rewarding
      if (
        absDelta <= windows.perfect + 36 ||
        Math.abs(bestRect.bottomY - b.hitY) <= b.tileH * 0.65
      ) {
        judgment = 'perfect';
      } else if (bestRect.bottomY >= b.hitY * 0.42) {
        judgment = 'great';
      } else {
        judgment = 'ok';
      }
    } else {
      judgment =
        evaluateTimingDelta(absDelta, this.getEffectiveDifficulty()) ??
        (absDelta <= windows.ok + 120 ? 'ok' : null);
    }
    if (!judgment) return;

    const hitX = this.getPianoLaneCenterX(lane);
    const hitY =
      tapY !== undefined
        ? Math.max(bestRect.topY, Math.min(bestRect.bottomY, tapY))
        : b.hitY;

    if (best.obj.type === 'circle') {
      best.state = 'hit';
      best.judgment = judgment;
      best.hitAtMs = songTime;
      this.pianoHitAnims.push({
        lane,
        topY: bestRect.topY,
        bottomY: bestRect.bottomY,
        tapY: hitY,
        createdAt: now,
        durationMs: 260,
        isHold: false,
        color: this.palette.accent,
      });
      this.applyJudgment(judgment, hitX, hitY, this.palette.accent);
    } else if (best.obj.type === 'slider') {
      best.state = 'tracking';
      best.judgment = judgment;
      best.hitAtMs = songTime;
      best.trackingPointerId = pointerId;
      best.trackingKeyNum = keyLane;
      best.sliderLastTickMs = songTime;
      this.combo += 1;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      this.score += Math.round(60 * (1 + Math.min(this.combo, 100) / 50));
      this.setPianoJudgmentBanner(judgment);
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
      if (remainingMs <= 240) {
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

    if (heldToEnd && holdRatio >= 0.42 && !rt.sliderLostTracking) {
      finalJudgment = rt.judgment || 'perfect';
    } else if (holdRatio >= 0.22) {
      finalJudgment = 'great';
    } else if (holdRatio >= 0.08) {
      finalJudgment = 'ok';
    } else {
      finalJudgment = 'miss';
    }

    const rect = this.getPianoTileRect(rt, songTime, this.getEffectiveApproachMs());
    rt.state = finalJudgment === 'miss' ? 'missed' : 'hit';
    rt.judgment = finalJudgment;
    rt.hitAtMs = songTime;
    rt.trackingKeyNum = null;
    rt.trackingPointerId = null;

    if (finalJudgment === 'miss') {
      this.pianoMissAnims.push({
        lane: rt.pianoLane,
        topY: rect.topY,
        bottomY: rect.bottomY,
        createdAt: performance.now(),
        durationMs: 420,
      });
    } else {
      this.pianoHitAnims.push({
        lane: rt.pianoLane,
        topY: rect.topY,
        bottomY: rect.bottomY,
        tapY: this.pianoBoard.hitY,
        createdAt: performance.now(),
        durationMs: 280,
        isHold: true,
        color: this.palette.accent,
      });
    }

    this.applyJudgment(
      finalJudgment,
      this.getPianoLaneCenterX(rt.pianoLane),
      this.pianoBoard.hitY,
      this.palette.accent
    );
  }

  private updatePianoSimulation(dtMs: number): void {
    const songTime = this.getSongTimeMs();
    const windows = getHitWindows(this.getEffectiveDifficulty());
    const lateWindow = windows.ok + 35;
    const approachMs = this.getEffectiveApproachMs();

    // Advance floating bokeh / starlight background particles
    const dtSec = dtMs / 1000;
    const feverSpeed = this.combo >= 20 ? 1.55 : 1.0;
    for (const p of this.pianoBgParticles) {
      p.ny -= p.speed * feverSpeed * dtSec;
      p.nx += p.drift * dtSec;
      if (p.ny < -0.05) {
        p.ny = 1.05;
      }
      if (p.nx < -0.05) p.nx = 1.05;
      if (p.nx > 1.05) p.nx = -0.05;
    }

    for (let i = this.advanceHead(); i < this.runtimeObjects.length; i++) {
      const rt = this.runtimeObjects[i];
      if (rt.obj.timeMs > songTime + 1000) break;
      if (rt.state === 'hit' || rt.state === 'missed') continue;
      const laneX = this.getPianoLaneCenterX(rt.pianoLane);

      if (rt.obj.type === 'circle') {
        if (songTime > rt.obj.timeMs + lateWindow) {
          const rect = this.getPianoTileRect(rt, songTime, approachMs);
          this.pianoMissAnims.push({
            lane: rt.pianoLane,
            topY: rect.topY,
            bottomY: rect.bottomY,
            createdAt: performance.now(),
            durationMs: 700,
          });
          rt.state = 'missed';
          rt.judgment = 'miss';
          this.applyJudgment('miss', laneX, this.pianoBoard.hitY);
          if (this.failed) return;
        }
      } else if (rt.obj.type === 'slider') {
        if (rt.state === 'pending' && songTime > rt.obj.timeMs + lateWindow) {
          const rect = this.getPianoTileRect(rt, songTime, approachMs);
          this.pianoMissAnims.push({
            lane: rt.pianoLane,
            topY: rect.topY,
            bottomY: rect.bottomY,
            createdAt: performance.now(),
            durationMs: 700,
          });
          rt.state = 'missed';
          rt.judgment = 'miss';
          this.applyJudgment('miss', laneX, this.pianoBoard.hitY);
          if (this.failed) return;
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
            this.score += Math.round(dtMs * 0.28);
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
            this.applyJudgment('great', cx, this.pianoBoard.hitY, this.palette.accent);
          } else if (ratio >= 0.35) {
            rt.state = 'hit';
            this.applyJudgment('ok', cx, this.pianoBoard.hitY, this.palette.accent);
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
    beatPulse: number,
    hasBaseLayer: boolean
  ): void {
    const b = this.pianoBoard;
    const p = this.palette || DEFAULT_PALETTE;
    const approachMs = this.getEffectiveApproachMs();
    const windows = getHitWindows(this.getEffectiveDifficulty());
    const fever = this.combo >= 20;
    const feverBoost = fever ? Math.min(1, (this.combo - 15) / 25) : 0;

    // 1. Subtle song-matched atmospheric tint & beat-reactive bokeh so the music video stays clearly visible
    if (!hasBaseLayer && this.cachedPianoSkyGrad) {
      ctx.save();
      ctx.globalAlpha = 0.16 + beatPulse * 0.08 + feverBoost * 0.08;
      ctx.fillStyle = this.cachedPianoSkyGrad;
      ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);
      ctx.restore();
    }

    ctx.save();
    const particleAlpha = (0.45 + feverBoost * 0.25) * (hasBaseLayer ? 0.64 : 1);
    for (const pt of this.pianoBgParticles) {
      const px = pt.nx * this.cssWidth;
      const py = pt.ny * this.cssHeight;
      const twinkle = 0.65 + 0.35 * Math.sin(now * 0.0024 + pt.phase);
      const rad = pt.radius * (1 + beatPulse * 0.18 + feverBoost * 0.22);
      ctx.globalAlpha = pt.alpha * twinkle * particleAlpha;
      ctx.fillStyle =
        pt.tint === 'white'
          ? '#ffffff'
          : pt.tint === 'accent'
          ? p.accent
          : p.secondary;
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 2. Full-height 4-column crystal piano runway
    ctx.save();
    ctx.beginPath();
    ctx.rect(b.x, b.y, b.w, b.h);
    ctx.clip();

    if (!hasBaseLayer) this.drawPianoLanes(ctx);

    for (let lane = 0; lane < 4; lane++) {
      const lx = b.x + lane * b.laneW;
      const held = this.isPianoLaneHeld(lane);
      const flashAge = now - this.pianoLaneFlash[lane];
      const flashAlpha = flashAge >= 0 && flashAge < 210 ? (1 - flashAge / 210) * 0.42 : 0;
      const glow = held ? 0.38 : flashAlpha;
      if (glow > 0.01 && this.cachedPianoLaneGlowGrad) {
        ctx.save();
        ctx.globalAlpha = glow;
        ctx.fillStyle = this.cachedPianoLaneGlowGrad;
        ctx.fillRect(lx, b.y, b.laneW, b.h);
        ctx.restore();
      }
    }

    // 3. Iconic Mobile Piano horizontal hit-zone line + lane pulse nodes
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(b.x, b.hitY);
    ctx.lineTo(b.x + b.w, b.hitY);
    ctx.lineWidth = 7 + beatPulse * 3;
    ctx.strokeStyle = `rgba(${p.accentRgb}, ${0.22 + beatPulse * 0.18 + feverBoost * 0.14})`;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(b.x, b.hitY);
    ctx.lineTo(b.x + b.w, b.hitY);
    ctx.lineWidth = 2;
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.72 + beatPulse * 0.22})`;
    ctx.stroke();

    for (let lane = 0; lane < 4; lane++) {
      const held = this.isPianoLaneHeld(lane);
      const cx = this.getPianoLaneCenterX(lane);
      const pillW = Math.min(30, b.laneW * 0.28);
      const pillH = held ? 5 : 3.5;
      this.drawRoundedRectPath(ctx, cx - pillW * 0.5, b.hitY - pillH * 0.5, pillW, pillH, 3);
      ctx.fillStyle = held ? '#ffffff' : `rgba(255, 255, 255, ${0.58 + beatPulse * 0.22})`;
      ctx.fill();
    }
    ctx.restore();

    // 4. Missed tile crimson flashes (classic Piano Tiles feedback)
    for (let i = this.pianoMissAnims.length - 1; i >= 0; i--) {
      const m = this.pianoMissAnims[i];
      const elapsed = now - m.createdAt;
      if (elapsed >= m.durationMs) {
        this.pianoMissAnims.splice(i, 1);
        continue;
      }
      const t = elapsed / m.durationMs;
      const pulse = Math.abs(Math.sin(t * Math.PI * 3));
      const padX = Math.max(2, Math.round(b.laneW * 0.028));
      const shake = Math.sin(t * Math.PI * 8) * (1 - t) * 4;
      const mx = b.x + m.lane * b.laneW + padX + shake;
      const mw = b.laneW - padX * 2;
      const mh = Math.max(36, m.bottomY - m.topY);
      const slideY = m.topY + t * 24;

      ctx.save();
      ctx.globalAlpha = (1 - t) * (0.45 + pulse * 0.45);
      this.drawRoundedRectPath(ctx, mx, slideY, mw, mh, 7);
      ctx.fillStyle = '#f43f5e';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fecdd3';
      ctx.stroke();
      ctx.restore();
    }

    // 5. Falling Piano Tiles
    for (let i = this.advanceHead(); i < this.runtimeObjects.length; i++) {
      const rt = this.runtimeObjects[i];
      if (rt.obj.timeMs - approachMs - 140 > songTime) break;
      if (rt.state === 'hit' || rt.state === 'missed') continue;
      const endVis =
        'endTimeMs' in rt.obj ? rt.obj.endTimeMs + 160 : rt.obj.timeMs + windows.ok + 40;
      if (songTime > endVis) continue;
      this.drawPianoTile(ctx, rt, songTime, approachMs, now);
    }

    // 6. Tapped / Hit tile luminous dissolve + Magic Tiles tap ring
    for (let i = this.pianoHitAnims.length - 1; i >= 0; i--) {
      const a = this.pianoHitAnims[i];
      const elapsed = now - a.createdAt;
      if (elapsed >= a.durationMs) {
        this.pianoHitAnims.splice(i, 1);
        continue;
      }
      const t = elapsed / a.durationMs;
      const easeOut = 1 - Math.pow(1 - t, 3);
      const alpha = 1 - t;
      const padX = Math.max(2, Math.round(b.laneW * 0.028));
      const ax = b.x + a.lane * b.laneW + padX;
      const aw = b.laneW - padX * 2;
      const ah = Math.max(40, a.bottomY - a.topY);
      const cx = ax + aw * 0.5;

      // Frosted translucent lit tile fade-out (signature Magic Tiles 3 hit dissolve)
      ctx.save();
      ctx.globalAlpha = alpha * 0.62;
      this.drawRoundedRectPath(ctx, ax, a.topY, aw, ah, 7);
      ctx.fillStyle = `rgba(${p.accentRgb}, 0.55)`;
      ctx.fill();

      ctx.globalAlpha = alpha * 0.85;
      ctx.fillStyle = '#ffffff';
      this.drawRoundedRectPath(ctx, ax + 3, a.topY + 3, aw - 6, Math.min(26, ah * 0.35), 5);
      ctx.fill();

      // Expanding crisp luminous tap ripple at hit point
      const ringR = b.laneW * (0.18 + easeOut * 0.44);
      ctx.beginPath();
      ctx.arc(cx, a.tapY, ringR, 0, Math.PI * 2);
      ctx.lineWidth = 2.6 * alpha;
      ctx.strokeStyle = '#ffffff';
      ctx.globalAlpha = alpha * 0.9;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, a.tapY, ringR * 0.72, 0, Math.PI * 2);
      ctx.lineWidth = 2 * alpha;
      ctx.strokeStyle = a.color;
      ctx.globalAlpha = alpha * 0.75;
      ctx.stroke();
      ctx.restore();
    }

    // 7. Ultra-subtle desktop / TV-remote keycap hints (hidden on touch devices for 1:1 mobile cleanliness)
    if (!this.isCoarsePointer) {
      const keyLabels = this.tvMode ? ['1', '2', '3', '4'] : ['D', 'F', 'J', 'K'];
      const tvColors = ['#ef4444', '#22c55e', '#eab308', '#3b82f6'];
      const hintY = b.h - 24;
      ctx.save();
      ctx.font = '800 12px "Inter", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let lane = 0; lane < 4; lane++) {
        const held = this.isPianoLaneHeld(lane);
        const cx = this.getPianoLaneCenterX(lane);
        const chipW = this.tvMode ? 44 : 32;
        this.drawRoundedRectPath(ctx, cx - chipW * 0.5, hintY - 12, chipW, 24, 7);
        ctx.fillStyle = held
          ? `rgba(${p.accentRgb}, 0.48)`
          : 'rgba(255, 255, 255, 0.1)';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = held ? '#ffffff' : 'rgba(255, 255, 255, 0.24)';
        ctx.stroke();
        if (this.tvMode) {
          ctx.beginPath();
          ctx.arc(cx - 10, hintY, 4, 0, Math.PI * 2);
          ctx.fillStyle = tvColors[lane];
          ctx.fill();
          ctx.fillStyle = held ? '#ffffff' : 'rgba(255, 255, 255, 0.85)';
          ctx.fillText(keyLabels[lane], cx + 7, hintY + 0.5);
        } else {
          ctx.fillStyle = held ? '#ffffff' : 'rgba(255, 255, 255, 0.68)';
          ctx.fillText(keyLabels[lane], cx, hintY + 0.5);
        }
      }
      ctx.restore();
    }

    ctx.restore();

    // 8. Sleek luminous outer side rails on desktop/landscape
    if (!b.isFullBleed) {
      ctx.save();
      ctx.lineWidth = 2;
      ctx.strokeStyle = `rgba(${p.accentRgb}, ${0.42 + beatPulse * 0.22})`;
      ctx.beginPath();
      ctx.moveTo(b.x, 0);
      ctx.lineTo(b.x, b.h);
      ctx.moveTo(b.x + b.w, 0);
      ctx.lineTo(b.x + b.w, b.h);
      ctx.stroke();

      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.beginPath();
      ctx.moveTo(b.x + 1, 0);
      ctx.lineTo(b.x + 1, b.h);
      ctx.moveTo(b.x + b.w - 1, 0);
      ctx.lineTo(b.x + b.w - 1, b.h);
      ctx.stroke();
      ctx.restore();
    }

    // 9. Centered Magic Tiles 3 Floating Judgment + Combo Pop
    if (this.pianoJudgmentBanner) {
      const jb = this.pianoJudgmentBanner;
      const elapsed = now - jb.createdAt;
      if (elapsed >= jb.durationMs) {
        this.pianoJudgmentBanner = null;
      } else {
        const t = elapsed / jb.durationMs;
        const popScale =
          t < 0.16 ? 0.68 + (t / 0.16) * 0.46 : 1.14 - Math.min(0.16, (t - 0.16) * 0.35);
        const alpha = t < 0.68 ? 1 : 1 - (t - 0.68) / 0.32;
        const cx = b.x + b.w * 0.5;
        const cy = Math.max(138, this.cssHeight * 0.25) - t * 14;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(popScale, popScale);
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        ctx.font = '900 28px "Inter", system-ui, sans-serif';
        ctx.lineWidth = 5;
        ctx.strokeStyle = 'rgba(8, 6, 20, 0.62)';
        ctx.strokeText(jb.label, 0, 0);
        ctx.fillStyle = jb.color;
        ctx.fillText(jb.label, 0, 0);

        if (!jb.isMiss && jb.combo >= 2) {
          ctx.font = '900 18px "Inter", system-ui, sans-serif';
          ctx.lineWidth = 4;
          ctx.strokeStyle = 'rgba(8, 6, 20, 0.62)';
          ctx.strokeText(`×${jb.combo}`, 0, 26);
          ctx.fillStyle = '#ffffff';
          ctx.fillText(`×${jb.combo}`, 0, 26);
        }
        ctx.restore();
      }
    }
  }

  /** All tap tiles look the same, so the clipped artwork is drawn once per size and palette. */
  private getPianoTileSprite(w: number, h: number): Sprite | null {
    if (this.pianoTileSprite) return this.pianoTileSprite;
    const p = this.palette || DEFAULT_PALETTE;
    const pad = 2;
    const size = { w: w + pad * 2, h: h + pad * 2 };
    const built = this.createSpriteCanvas(size.w, size.h, this.dpr);
    if (!built) return null;
    const { ctx } = built;
    ctx.translate(pad, pad);

    ctx.save();
    this.drawRoundedRectPath(ctx, 0, 0, w, h, 7);
    ctx.clip();
    const body = ctx.createLinearGradient(0, 0, 0, h);
    body.addColorStop(0, '#1e2238');
    body.addColorStop(0.18, '#101322');
    body.addColorStop(0.84, '#080a14');
    body.addColorStop(1, '#14182c');
    ctx.fillStyle = body;
    ctx.fillRect(0, 0, w, h);

    // Subtle vertical piano-key sheen along left-center
    ctx.fillStyle = 'rgba(255, 255, 255, 0.055)';
    ctx.fillRect(4, 4, w * 0.34, h - 8);

    // Crisp top specular lacquer bevel
    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.fillRect(3, 2, w - 6, 4);

    // Subtle song-colored ambient bottom glow inside the piano key
    const glowH = Math.min(26, h * 0.2);
    ctx.fillStyle = `rgba(${p.primaryRgb}, 0.24)`;
    ctx.fillRect(0, h - glowH, w, glowH);

    // Sleek bright song-accent bottom contact strip
    ctx.fillStyle = `rgba(${p.accentRgb}, 0.88)`;
    ctx.fillRect(6, h - 6, w - 12, 3);
    ctx.restore();

    // Subtle crisp outer rim
    this.drawRoundedRectPath(ctx, 0, 0, w, h, 7);
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.stroke();

    this.pianoTileSprite = { canvas: built.canvas, size, pad };
    return this.pianoTileSprite;
  }

  private drawPianoTile(
    ctx: CanvasRenderingContext2D,
    rt: RuntimeObject,
    songTime: number,
    approachMs: number,
    now: number
  ): void {
    const b = this.pianoBoard;
    const p = this.palette || DEFAULT_PALETTE;
    const { topY, bottomY } = this.getPianoTileRect(rt, songTime, approachMs);
    const height = Math.max(32, bottomY - topY);

    if (rt.obj.type === 'spinner') {
      const x = b.x + 6;
      const w = b.w - 12;
      const ratio = Math.min(1, rt.spinnerProgress / rt.obj.requiredProgress);
      ctx.save();
      this.drawRoundedRectPath(ctx, x, topY, w, height, 10);
      ctx.fillStyle = `rgba(${p.primaryRgb}, 0.55)`;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fde047';
      ctx.stroke();

      if (ratio > 0) {
        this.drawRoundedRectPath(ctx, x + 3, topY + 3, (w - 6) * ratio, height - 6, 8);
        ctx.fillStyle = 'rgba(253, 224, 71, 0.72)';
        ctx.fill();
      }

      ctx.fillStyle = '#ffffff';
      ctx.font = '900 14px "Inter", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('FEVER · TAP FAST!', x + w * 0.5, topY + height * 0.5);
      ctx.restore();
      return;
    }

    const padX = Math.max(2, Math.round(b.laneW * 0.028));
    const x = b.x + rt.pianoLane * b.laneW + padX;
    const w = b.laneW - padX * 2;
    const isTracking = rt.state === 'tracking';
    const isHold = rt.obj.type === 'slider';

    ctx.save();

    if (isHold) {
      this.drawRoundedRectPath(ctx, x, topY, w, height, 7);
      // Classic Magic Tiles 3 Long Hold Tile
      ctx.save();
      ctx.clip();
      ctx.translate(x, topY);
      ctx.fillStyle = this.cachedPianoHoldGrad || '#111428';
      ctx.fillRect(0, 0, w, height);

      // Vertical inner center rail running from tap circle to top cap
      const railX = w * 0.5;
      const circleR = Math.min(20, w * 0.23);
      const circleY = height - circleR - 14;
      const topDotY = Math.min(circleY - 12, 18);

      ctx.beginPath();
      ctx.moveTo(railX, circleY);
      ctx.lineTo(railX, topDotY);
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.strokeStyle = `rgba(${p.accentRgb}, 0.42)`;
      ctx.stroke();

      // Top rail cap dot
      ctx.beginPath();
      ctx.arc(railX, topDotY, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 255, 255, 0.65)`;
      ctx.fill();

      // Live ascending liquid glow fill while holding
      const slider = rt.obj as HitSlider;
      const totalDur = Math.max(1, slider.endTimeMs - slider.timeMs);
      const fillRatio = isTracking
        ? Math.max(0.08, Math.min(1, rt.sliderHeldMs / totalDur))
        : 0;

      if (fillRatio > 0) {
        const fillH = Math.max(circleR * 2, height * fillRatio);
        const fillTop = height - fillH;
        ctx.save();
        ctx.translate(0, fillTop);
        ctx.fillStyle = this.cachedPianoHoldFillGrad || p.accent;
        ctx.globalAlpha = 0.88;
        ctx.fillRect(0, 0, w, fillH);
        ctx.restore();

        // Bright glowing energy wave at the rising fill frontier
        ctx.fillStyle = '#ffffff';
        ctx.globalAlpha = 0.92;
        ctx.fillRect(4, fillTop, w - 8, 4);

        // Shimmering rising spark along the rail
        const sparkY = fillTop - ((now * 0.14) % 28);
        if (sparkY > topDotY) {
          ctx.beginPath();
          ctx.arc(railX, sparkY, 3.5, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
        }
      }

      // Iconic bottom glowing circular tap head
      ctx.beginPath();
      ctx.arc(railX, circleY, circleR, 0, Math.PI * 2);
      ctx.fillStyle = isTracking
        ? 'rgba(255, 255, 255, 0.36)'
        : `rgba(${p.accentRgb}, 0.25)`;
      ctx.fill();
      ctx.lineWidth = isTracking ? 3 : 2.2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(railX, circleY, circleR * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();

      // Top glossy edge highlight
      ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.fillRect(4, 3, w - 8, 5);
      ctx.restore();

      // Clean outer luminous border
      this.drawRoundedRectPath(ctx, x, topY, w, height, 7);
      ctx.lineWidth = isTracking ? 2.4 : 1.5;
      ctx.strokeStyle = isTracking ? '#ffffff' : `rgba(${p.accentRgb}, 0.82)`;
      ctx.stroke();
    } else {
      // Iconic Glossy Obsidian Mobile Piano Tile
      const sprite = this.getPianoTileSprite(w, b.tileH);
      if (sprite) {
        ctx.drawImage(
          sprite.canvas,
          x - sprite.pad,
          topY - sprite.pad,
          sprite.size.w,
          sprite.size.h
        );
      }

      // Iconic "START" label on the very first tile of the song
      if (rt.isFirstPianoTile) {
        ctx.globalAlpha = 0.78 + 0.22 * Math.sin(now * 0.008);
        ctx.fillStyle = '#ffffff';
        ctx.font = '900 15px "Inter", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('START', x + w * 0.5, topY + height * 0.52);
      }
    }

    ctx.restore();
  }
}
