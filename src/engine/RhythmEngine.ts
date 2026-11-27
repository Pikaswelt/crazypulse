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
  HIT_WINDOWS_MS,
  JUDGMENT_COLORS,
  JUDGMENT_LABELS,
  JUDGMENT_POINTS,
  calculateAccuracy,
  calculateRank,
  evaluateTimingDelta,
} from './scoring';

type ObjectState = 'pending' | 'tracking' | 'hit' | 'missed';

interface RuntimeObject {
  obj: HitObject;
  state: ObjectState;
  judgment?: JudgmentType;
  hitAtMs?: number;
  // Slider tracking
  trackingPointerId: number | null;
  trackingKeyNum: number | null;
  sliderHeldMs: number;
  sliderLastTickMs: number;
  sliderLostTracking: boolean;
  // Spinner tracking
  spinnerProgress: number;
  spinnerLastAngle: number | null;
}

interface HitEffect {
  x: number;
  y: number;
  color: string;
  label: string;
  createdAt: number;
  durationMs: number;
  isMiss: boolean;
  particles: Array<{ angle: number; speed: number; size: number }>;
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

export class RhythmEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private video: HTMLVideoElement;
  private songId: string;
  private beatmap: Beatmap;
  private settings: PlaySettings;
  private callbacks: RhythmEngineCallbacks;

  private runtimeObjects: RuntimeObject[] = [];
  private effects: HitEffect[] = [];
  private activePointers = new Map<number, { x: number; y: number; type: string }>();
  private pressedKeys = new Set<number>();

  private rafId: number | null = null;
  private running = false;
  private paused = false;
  private finished = false;
  private failed = false;

  // High-precision smoothed audio clock for 120fps rendering
  private smoothedTimeMs = 0;
  private lastFramePerfMs = 0;
  private lastHudEmitMs = 0;

  // Score & stats
  private score = 0;
  private combo = 0;
  private maxCombo = 0;
  private hp = 100;
  private perfect = 0;
  private great = 0;
  private ok = 0;
  private miss = 0;
  private missFlashAlpha = 0;

  // Layout
  private cssWidth = 1280;
  private cssHeight = 720;
  private dpr = 1;
  private playfield: PlayfieldRect = { x: 0, y: 0, w: 1280, h: 720, radius: 44 };

  constructor(
    canvas: HTMLCanvasElement,
    video: HTMLVideoElement,
    songId: string,
    beatmap: Beatmap,
    settings: PlaySettings,
    callbacks: RhythmEngineCallbacks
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

    this.runtimeObjects = beatmap.objects.map((obj) => ({
      obj,
      state: 'pending',
      trackingPointerId: null,
      trackingKeyNum: null,
      sliderHeldMs: 0,
      sliderLastTickMs: obj.timeMs,
      sliderLostTracking: false,
      spinnerProgress: 0,
      spinnerLastAngle: null,
    }));

    this.resize();
    this.bindEvents();
  }

  public updateSettings(next: PlaySettings): void {
    this.settings = { ...next };
    this.video.volume = Math.max(0, Math.min(1, next.musicVolume));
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

    const isPortrait = this.cssHeight > this.cssWidth;
    if (isPortrait) {
      // Portrait mobile safe playfield (thumb-friendly central zone)
      const pfW = this.cssWidth * 0.90;
      const pfH = this.cssHeight * 0.68;
      const pfX = (this.cssWidth - pfW) * 0.5;
      const pfY = (this.cssHeight - pfH) * 0.52;
      const baseR = Math.min(pfW, pfH) * 0.095 * this.beatmap.radiusScale;
      this.playfield = {
        x: pfX,
        y: pfY,
        w: pfW,
        h: pfH,
        radius: Math.max(30, Math.min(54, baseR)),
      };
    } else {
      // Landscape (PC & Mobile Landscape): centered 16:10-ish playfield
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
      const baseR = Math.min(pfW, pfH) * 0.082 * this.beatmap.radiusScale;
      this.playfield = {
        x: pfX,
        y: pfY,
        w: pfW,
        h: pfH,
        radius: Math.max(30, Math.min(56, baseR)),
      };
    }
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
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
    this.video.addEventListener('ended', this.handleVideoEnded);
  }

  private unbindEvents(): void {
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    this.video.removeEventListener('ended', this.handleVideoEnded);
  }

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

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (!this.running || this.paused || this.finished || this.failed) return;
    if (e.repeat) return;

    const songTime = this.getSongTimeMs();

    // Spacebar or any number key can charge an active drop spinner
    const activeSpinner = this.findActiveSpinner(songTime);
    const numKey = this.parseNumberKey(e);

    if (activeSpinner && (numKey !== null || e.code === 'Space')) {
      e.preventDefault();
      activeSpinner.spinnerProgress += 0.9;
      if (activeSpinner.spinnerProgress >= (activeSpinner.obj as HitSpinner).requiredProgress) {
        this.completeSpinner(activeSpinner);
      }
      return;
    }

    if (numKey === null) return;
    e.preventDefault();
    this.pressedKeys.add(numKey);

    // Direct number-key hit (NO mouse aiming required!)
    const candidate = this.findEarliestMatchingNumberObject(numKey, songTime);
    if (!candidate) return;

    const absDelta = Math.abs(songTime - candidate.obj.timeMs);
    const judgment = evaluateTimingDelta(absDelta);
    if (!judgment) return;

    if (candidate.obj.type === 'circle') {
      this.resolveCircle(candidate, judgment, songTime);
    } else if (candidate.obj.type === 'slider') {
      this.startSliderByKey(candidate, judgment, numKey, songTime);
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    const numKey = this.parseNumberKey(e);
    if (numKey === null) return;
    this.pressedKeys.delete(numKey);

    // Check if player released a slider key early
    const songTime = this.getSongTimeMs();
    for (const rt of this.runtimeObjects) {
      if (rt.state === 'tracking' && rt.obj.type === 'slider' && rt.trackingKeyNum === numKey) {
        const remainingMs = rt.obj.endTimeMs - songTime;
        if (remainingMs <= 165) {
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

  private handlePointerDown = (e: PointerEvent): void => {
    if (!this.running || this.paused || this.finished || this.failed) return;
    e.preventDefault();

    const pt = this.getCanvasCoords(e);
    this.activePointers.set(e.pointerId, { x: pt.x, y: pt.y, type: e.pointerType });
    const songTime = this.getSongTimeMs();

    // Check active spinner first
    const activeSpinner = this.findActiveSpinner(songTime);
    if (activeSpinner) {
      const center = this.normToScreen({ x: 0.5, y: 0.5 });
      activeSpinner.spinnerLastAngle = Math.atan2(pt.y - center.y, pt.x - center.x);
      // Mobile/mouse tap also contributes slightly to spinner progress
      activeSpinner.spinnerProgress += 0.45;
      if (activeSpinner.spinnerProgress >= (activeSpinner.obj as HitSpinner).requiredProgress) {
        this.completeSpinner(activeSpinner);
      }
      return;
    }

    // Touch gets a slightly more generous hit radius for comfortable mobile play
    const hitRadius =
      this.playfield.radius * (e.pointerType === 'touch' ? 1.32 : 1.08);

    // Find earliest pending object under pointer within hit window
    let best: RuntimeObject | null = null;
    for (const rt of this.runtimeObjects) {
      if (rt.state !== 'pending' || rt.obj.type === 'spinner') continue;
      const delta = songTime - rt.obj.timeMs;
      if (delta < -HIT_WINDOWS_MS.miss) break; // sorted by timeMs
      if (delta > HIT_WINDOWS_MS.miss) continue;

      const screenPos = this.normToScreen({ x: rt.obj.x, y: rt.obj.y });
      const dist = Math.hypot(pt.x - screenPos.x, pt.y - screenPos.y);
      if (dist <= hitRadius) {
        best = rt;
        break;
      }
    }

    if (!best) return;

    const judgment = evaluateTimingDelta(Math.abs(songTime - best.obj.timeMs));
    if (!judgment) return;

    if (best.obj.type === 'circle') {
      this.resolveCircle(best, judgment, songTime);
    } else if (best.obj.type === 'slider') {
      this.startSliderByPointer(best, judgment, e.pointerId, songTime);
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.running || this.paused || this.finished || this.failed) return;
    const existing = this.activePointers.get(e.pointerId);
    if (!existing) return;

    const pt = this.getCanvasCoords(e);
    existing.x = pt.x;
    existing.y = pt.y;

    const songTime = this.getSongTimeMs();
    const activeSpinner = this.findActiveSpinner(songTime);
    if (activeSpinner) {
      const center = this.normToScreen({ x: 0.5, y: 0.5 });
      const angle = Math.atan2(pt.y - center.y, pt.x - center.x);
      if (activeSpinner.spinnerLastAngle !== null) {
        let diff = angle - activeSpinner.spinnerLastAngle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        activeSpinner.spinnerProgress += Math.abs(diff) / (Math.PI * 1.45);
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

    for (const rt of this.runtimeObjects) {
      if (rt.state === 'tracking' && rt.obj.type === 'slider' && rt.trackingPointerId === e.pointerId) {
        const remainingMs = rt.obj.endTimeMs - songTime;
        if (remainingMs <= 165) {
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
      if (songTime >= rt.obj.timeMs - 100 && songTime <= rt.obj.endTimeMs) {
        return rt;
      }
    }
    return null;
  }

  private findEarliestMatchingNumberObject(
    num: number,
    songTime: number
  ): RuntimeObject | null {
    for (const rt of this.runtimeObjects) {
      if (rt.state !== 'pending' || rt.obj.type === 'spinner') continue;
      const delta = songTime - rt.obj.timeMs;
      if (delta < -HIT_WINDOWS_MS.miss) break;
      if (delta > HIT_WINDOWS_MS.miss) continue;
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
    this.applyJudgment(judgment, pos.x, pos.y);
  }

  private startSliderByKey(
    rt: RuntimeObject,
    judgment: JudgmentType,
    keyNum: number,
    songTime: number
  ): void {
    if (judgment === 'miss') {
      rt.state = 'missed';
      rt.judgment = 'miss';
      const pos = this.normToScreen({ x: rt.obj.x, y: rt.obj.y });
      this.applyJudgment('miss', pos.x, pos.y);
      return;
    }
    rt.state = 'tracking';
    rt.judgment = judgment;
    rt.trackingKeyNum = keyNum;
    rt.sliderLastTickMs = songTime;
    // Award combo pulse on slider head
    this.combo += 1;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    this.score += Math.round(50 * (1 + Math.min(this.combo, 100) / 50));
  }

  private startSliderByPointer(
    rt: RuntimeObject,
    judgment: JudgmentType,
    pointerId: number,
    songTime: number
  ): void {
    if (judgment === 'miss') {
      rt.state = 'missed';
      rt.judgment = 'miss';
      const pos = this.normToScreen({ x: rt.obj.x, y: rt.obj.y });
      this.applyJudgment('miss', pos.x, pos.y);
      return;
    }
    rt.state = 'tracking';
    rt.judgment = judgment;
    rt.trackingPointerId = pointerId;
    rt.sliderLastTickMs = songTime;
    this.combo += 1;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    this.score += Math.round(50 * (1 + Math.min(this.combo, 100) / 50));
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
    if (heldToEnd && holdRatio >= 0.65 && !rt.sliderLostTracking) {
      finalJudgment = rt.judgment || 'perfect';
    } else if (holdRatio >= 0.45) {
      finalJudgment = 'great';
    } else if (holdRatio >= 0.2) {
      finalJudgment = 'ok';
    } else {
      finalJudgment = 'miss';
    }

    rt.state = finalJudgment === 'miss' ? 'missed' : 'hit';
    rt.judgment = finalJudgment;
    rt.hitAtMs = songTime;
    rt.trackingKeyNum = null;
    rt.trackingPointerId = null;

    this.applyJudgment(finalJudgment, endPos.x, endPos.y);
  }

  private completeSpinner(rt: RuntimeObject): void {
    if (rt.state === 'hit' || rt.state === 'missed') return;
    rt.state = 'hit';
    rt.judgment = 'perfect';
    const center = this.normToScreen({ x: 0.5, y: 0.5 });
    this.applyJudgment('perfect', center.x, center.y);
  }

  private applyJudgment(judgment: JudgmentType, x: number, y: number): void {
    if (judgment === 'miss') {
      this.miss += 1;
      this.combo = 0;
      this.missFlashAlpha = 0.28;
      if (!this.settings.noFail) {
        const drain = DIFFICULTIES[this.beatmap.difficulty].hpDrainRate * 3.4;
        this.hp = Math.max(0, this.hp - drain);
      }
    } else {
      if (judgment === 'perfect') this.perfect += 1;
      else if (judgment === 'great') this.great += 1;
      else this.ok += 1;

      this.combo += 1;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;

      const base = JUDGMENT_POINTS[judgment];
      const multiplier = 1 + Math.min(this.combo, 200) / 40;
      this.score += Math.round(base * multiplier);

      const heal = judgment === 'perfect' ? 5.5 : judgment === 'great' ? 3.0 : 1.2;
      this.hp = Math.min(100, this.hp + heal);
    }

    this.spawnEffect(x, y, judgment);

    if (!this.settings.noFail && this.hp <= 0 && !this.failed) {
      this.triggerFail();
    }
  }

  private spawnEffect(x: number, y: number, judgment: JudgmentType): void {
    const isMiss = judgment === 'miss';
    const particleCount = isMiss ? 0 : judgment === 'perfect' ? 8 : 5;
    const particles: Array<{ angle: number; speed: number; size: number }> = [];
    for (let i = 0; i < particleCount; i++) {
      particles.push({
        angle: (i / particleCount) * Math.PI * 2 + Math.random() * 0.35,
        speed: 55 + Math.random() * 65,
        size: 2.2 + Math.random() * 2,
      });
    }

    this.effects.push({
      x,
      y,
      color: JUDGMENT_COLORS[judgment],
      label: JUDGMENT_LABELS[judgment],
      createdAt: performance.now(),
      durationMs: isMiss ? 420 : 380,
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
    };
  }

  private emitHud(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastHudEmitMs < 50) return;
    this.lastHudEmitMs = now;
    this.callbacks.onHudUpdate(this.buildHudState());
  }

  private loop = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.loop);

    const dtMs = Math.min(50, Math.max(0, now - this.lastFramePerfMs));
    this.lastFramePerfMs = now;

    if (!this.paused && !this.finished && !this.failed) {
      // Smooth clock interpolation anchored to HTML5 video time
      const videoTimeMs = this.video.currentTime * 1000;
      if (!this.video.paused) {
        this.smoothedTimeMs += dtMs;
        const drift = videoTimeMs - this.smoothedTimeMs;
        if (Math.abs(drift) > 45) {
          this.smoothedTimeMs = videoTimeMs;
        } else if (Math.abs(drift) > 4) {
          this.smoothedTimeMs += drift * 0.25;
        }
      } else {
        this.smoothedTimeMs = videoTimeMs;
      }

      this.updateSimulation(dtMs);
    }

    if (this.missFlashAlpha > 0) {
      this.missFlashAlpha = Math.max(0, this.missFlashAlpha - dtMs * 0.0012);
    }

    this.render(now);
    this.emitHud(false);
  };

  private updateSimulation(dtMs: number): void {
    const songTime = this.getSongTimeMs();
    const cfg = DIFFICULTIES[this.beatmap.difficulty];

    // Passive HP drain during active gameplay (only when objects exist nearby)
    if (!this.settings.noFail && this.runtimeObjects.length > 0) {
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

      if (rt.obj.type === 'circle') {
        if (songTime > rt.obj.timeMs + HIT_WINDOWS_MS.ok) {
          rt.state = 'missed';
          rt.judgment = 'miss';
          const pos = this.normToScreen({ x: rt.obj.x, y: rt.obj.y });
          this.applyJudgment('miss', pos.x, pos.y);
        }
      } else if (rt.obj.type === 'slider') {
        if (rt.state === 'pending' && songTime > rt.obj.timeMs + HIT_WINDOWS_MS.ok) {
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
          if (rt.trackingKeyNum !== null && this.pressedKeys.has(rt.trackingKeyNum)) {
            // Holding the number key automatically tracks the slider!
            currentlyHeld = true;
          } else if (rt.trackingPointerId !== null) {
            const p = this.activePointers.get(rt.trackingPointerId);
            if (p) {
              const followRadius =
                this.playfield.radius * (p.type === 'touch' ? 2.5 : 2.15);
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
          if (ratio >= 0.75) {
            rt.state = 'hit';
            this.applyJudgment('great', center.x, center.y);
          } else if (ratio >= 0.4) {
            rt.state = 'hit';
            this.applyJudgment('ok', center.x, center.y);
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

    // Subtle red edge flash on Miss
    if (this.missFlashAlpha > 0.005) {
      const grad = ctx.createRadialGradient(
        this.cssWidth * 0.5,
        this.cssHeight * 0.5,
        Math.min(this.cssWidth, this.cssHeight) * 0.32,
        this.cssWidth * 0.5,
        this.cssHeight * 0.5,
        Math.max(this.cssWidth, this.cssHeight) * 0.72
      );
      grad.addColorStop(0, 'rgba(244, 63, 94, 0)');
      grad.addColorStop(1, `rgba(244, 63, 94, ${this.missFlashAlpha.toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);
    }

    const songTime = this.getSongTimeMs();
    const approachMs = this.beatmap.approachTimeMs;

    // Collect visible objects and draw in reverse chronological order
    // so earlier notes always stay cleanly on top!
    const visible: RuntimeObject[] = [];
    for (const rt of this.runtimeObjects) {
      if (rt.state === 'hit' || rt.state === 'missed') continue;
      const startVis = rt.obj.timeMs - approachMs;
      const endVis =
        'endTimeMs' in rt.obj ? rt.obj.endTimeMs + 120 : rt.obj.timeMs + HIT_WINDOWS_MS.ok;
      if (songTime >= startVis && songTime <= endVis) {
        visible.push(rt);
      }
    }

    for (let i = visible.length - 1; i >= 0; i--) {
      const rt = visible[i];
      if (rt.obj.type === 'circle') {
        this.drawCircle(ctx, rt, songTime, approachMs);
      } else if (rt.obj.type === 'slider') {
        this.drawSlider(ctx, rt, songTime, approachMs);
      } else if (rt.obj.type === 'spinner') {
        this.drawSpinner(ctx, rt, songTime);
      }
    }

    this.drawEffects(ctx, now);
  }

  private drawCircle(
    ctx: CanvasRenderingContext2D,
    rt: RuntimeObject,
    songTime: number,
    approachMs: number
  ): void {
    const obj = rt.obj;
    const pos = this.normToScreen({ x: obj.x, y: obj.y });
    const r = this.playfield.radius;
    const timeToHit = obj.timeMs - songTime;
    const progress = 1 - timeToHit / approachMs; // 0 -> 1 at hit time
    const alpha = Math.max(0, Math.min(1, progress * 2.8));

    ctx.save();
    ctx.globalAlpha = alpha;

    // Clean high-contrast dark body (readable over bright & dark music videos)
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(10, 14, 22, 0.78)';
    ctx.fill();

    // Subtle colored accent inner ring
    ctx.lineWidth = Math.max(3, r * 0.11);
    ctx.strokeStyle = obj.comboColor;
    ctx.stroke();

    // Crisp osu!lazer white outer rim
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r + 1.5, 0, Math.PI * 2);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.stroke();

    // Bold clean number in center
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${Math.round(r * 0.86)}px "Inter", system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(obj.number), pos.x, pos.y + 1);

    // Smooth shrinking Approach Circle
    if (timeToHit > -40) {
      const clampedT = Math.max(0, timeToHit / approachMs);
      const approachRadius = r * (1 + clampedT * 1.65);
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, approachRadius, 0, Math.PI * 2);
      ctx.lineWidth = 3;
      ctx.strokeStyle = obj.comboColor;
      ctx.globalAlpha = Math.min(0.92, alpha * 0.92);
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
    const fadeIn = Math.max(0, Math.min(1, (1 - timeToHit / approachMs) * 2.8));

    ctx.save();
    ctx.globalAlpha = fadeIn;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Outer white track border
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.quadraticCurveTo(ctrl.x, ctrl.y, end.x, end.y);
    ctx.lineWidth = r * 2 + 5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.stroke();

    // Inner dark translucent track body
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.quadraticCurveTo(ctrl.x, ctrl.y, end.x, end.y);
    ctx.lineWidth = r * 2 - 2;
    ctx.strokeStyle = 'rgba(10, 14, 22, 0.72)';
    ctx.stroke();

    // Subtle colored center guide rail
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.quadraticCurveTo(ctrl.x, ctrl.y, end.x, end.y);
    ctx.lineWidth = 4;
    ctx.strokeStyle = `${slider.comboColor}88`;
    ctx.stroke();

    // End cap indicator dot
    ctx.beginPath();
    ctx.arc(end.x, end.y, r * 0.28, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.fill();

    // Draw head circle if not yet past head time
    if (rt.state === 'pending') {
      ctx.beginPath();
      ctx.arc(start.x, start.y, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(10, 14, 22, 0.85)';
      ctx.fill();
      ctx.lineWidth = Math.max(3, r * 0.11);
      ctx.strokeStyle = slider.comboColor;
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = `700 ${Math.round(r * 0.86)}px "Inter", system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(slider.number), start.x, start.y + 1);

      if (timeToHit > -40) {
        const clampedT = Math.max(0, timeToHit / approachMs);
        const approachRadius = r * (1 + clampedT * 1.65);
        ctx.beginPath();
        ctx.arc(start.x, start.y, approachRadius, 0, Math.PI * 2);
        ctx.lineWidth = 3;
        ctx.strokeStyle = slider.comboColor;
        ctx.stroke();
      }
    } else if (rt.state === 'tracking') {
      // Draw moving slider follow-ball
      const totalDur = Math.max(1, slider.endTimeMs - slider.timeMs);
      const t = Math.max(0, Math.min(1, (songTime - slider.timeMs) / totalDur));
      const ball = this.sampleSliderScreen(slider, t);
      const isHeld =
        (rt.trackingKeyNum !== null && this.pressedKeys.has(rt.trackingKeyNum)) ||
        rt.trackingPointerId !== null;

      // Outer follow halo
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, r * (isHeld ? 1.38 : 1.08), 0, Math.PI * 2);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = isHeld ? slider.comboColor : 'rgba(255,255,255,0.45)';
      ctx.stroke();

      // Solid minimalist follow ball
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, r * 0.82, 0, Math.PI * 2);
      ctx.fillStyle = isHeld ? slider.comboColor : 'rgba(255,255,255,0.3)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      // Keep number subtle inside ball when held by key
      ctx.fillStyle = '#090b10';
      ctx.font = `700 ${Math.round(r * 0.62)}px "Inter", system-ui, sans-serif`;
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

    // Subtle dark backing ring
    ctx.beginPath();
    ctx.arc(center.x, center.y, maxR * 0.58, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(10, 14, 22, 0.55)';
    ctx.fill();

    // Shrinking timer ring
    ctx.beginPath();
    ctx.arc(center.x, center.y, maxR * (0.28 + timeRemainRatio * 0.72), 0, Math.PI * 2);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.stroke();

    // Completion progress arc
    ctx.beginPath();
    ctx.arc(
      center.x,
      center.y,
      maxR * 0.58,
      -Math.PI / 2,
      -Math.PI / 2 + fillRatio * Math.PI * 2
    );
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.strokeStyle = spinner.comboColor;
    ctx.stroke();

    // Clean label
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${Math.round(Math.max(15, maxR * 0.14))}px "Inter", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SPIN / TAP', center.x, center.y - 6);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
    ctx.font = `600 ${Math.round(Math.max(12, maxR * 0.1))}px "Inter", system-ui, sans-serif`;
    ctx.fillText(`${Math.round(fillRatio * 100)}%`, center.x, center.y + 14);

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
      const easeOut = 1 - (1 - t) * (1 - t);
      const alpha = 1 - t;

      ctx.save();

      if (!fx.isMiss) {
        // Subtle osu!lazer expanding hit ring
        ctx.beginPath();
        ctx.arc(fx.x, fx.y, r * (1 + easeOut * 0.72), 0, Math.PI * 2);
        ctx.lineWidth = 3 * (1 - t);
        ctx.strokeStyle = fx.color;
        ctx.globalAlpha = alpha * 0.85;
        ctx.stroke();

        // Crisp minimalist micro-particles
        ctx.fillStyle = fx.color;
        for (const p of fx.particles) {
          const dist = r * 0.55 + p.speed * easeOut;
          const px = fx.x + Math.cos(p.angle) * dist;
          const py = fx.y + Math.sin(p.angle) * dist;
          ctx.globalAlpha = alpha * 0.9;
          ctx.beginPath();
          ctx.arc(px, py, p.size * (1 - t * 0.5), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Clean floating judgment label
      ctx.globalAlpha = alpha;
      ctx.font = '700 14px "Inter", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = fx.color;
      ctx.fillText(fx.label, fx.x, fx.y - 12 - easeOut * 22);

      ctx.restore();
    }
  }
}
