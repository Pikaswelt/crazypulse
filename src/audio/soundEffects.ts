import { JudgmentType } from '../types/game';

/**
 * Lightweight zero-dependency Web Audio synthesizer for CrazyPulse UI,
 * Mascot swipe interactions, Countdown/Server cues, and optional Hit SFX.
 */
class CrazyPulseSoundEngine {
  private ctx: AudioContext | null = null;
  private sfxVolume = 0.65;
  private hitSoundsEnabled = false;
  private lastHoverMs = 0;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined' || this.sfxVolume <= 0.001) return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public configure(sfxVolume: number, hitSoundsEnabled: boolean): void {
    this.sfxVolume = Math.max(0, Math.min(1, sfxVolume));
    this.hitSoundsEnabled = Boolean(hitSoundsEnabled);
  }

  private tone(
    freq: number,
    durationSec: number,
    opts: {
      type?: OscillatorType;
      gain?: number;
      endFreq?: number;
      delaySec?: number;
      attackSec?: number;
    } = {}
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + (opts.delaySec ?? 0);
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();

    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(freq, now);
    if (opts.endFreq && opts.endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.endFreq), now + durationSec);
    }

    const peak = Math.max(0.0001, (opts.gain ?? 0.14) * this.sfxVolume);
    const attack = Math.min(opts.attackSec ?? 0.008, durationSec * 0.4);
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(peak, now + attack);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(amp);
    amp.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  public playUiHover(): void {
    const now = performance.now();
    if (now - this.lastHoverMs < 55) return;
    this.lastHoverMs = now;
    this.tone(740, 0.045, { type: 'sine', gain: 0.055, endFreq: 880, attackSec: 0.004 });
  }

  public playUiClick(): void {
    this.tone(540, 0.075, { type: 'triangle', gain: 0.12, endFreq: 760, attackSec: 0.005 });
    this.tone(1080, 0.06, { type: 'sine', gain: 0.06, endFreq: 1320, delaySec: 0.018 });
  }

  public playUiBack(): void {
    this.tone(520, 0.085, { type: 'triangle', gain: 0.1, endFreq: 340, attackSec: 0.005 });
  }

  /**
   * Airy lavender chime when swiping across the main menu mascot.
   * Cycles subtly across a pentatonic chord so repeated swipes feel musical.
   */
  public playGirlSwipe(streakCount: number): void {
    const notes = [587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66];
    const base = notes[streakCount % notes.length];
    this.tone(base, 0.17, { type: 'sine', gain: 0.095, endFreq: base * 1.03, attackSec: 0.01 });
    this.tone(base * 1.5, 0.22, {
      type: 'triangle',
      gain: 0.055,
      endFreq: base * 1.52,
      delaySec: 0.045,
      attackSec: 0.012,
    });
  }

  public playCountdownTick(): void {
    this.tone(660, 0.11, { type: 'triangle', gain: 0.16, endFreq: 640, attackSec: 0.005 });
  }

  public playCountdownGo(): void {
    this.tone(880, 0.18, { type: 'triangle', gain: 0.18, endFreq: 1174.66, attackSec: 0.005 });
    this.tone(1318.5, 0.26, { type: 'sine', gain: 0.12, delaySec: 0.05 });
  }

  public playServerConnect(): void {
    this.tone(523.25, 0.12, { type: 'sine', gain: 0.12 });
    this.tone(659.25, 0.14, { type: 'sine', gain: 0.12, delaySec: 0.07 });
    this.tone(783.99, 0.22, { type: 'triangle', gain: 0.11, delaySec: 0.14 });
  }

  public playChatPing(): void {
    this.tone(920, 0.07, { type: 'sine', gain: 0.075, endFreq: 1120 });
  }

  public playError(): void {
    this.tone(240, 0.14, { type: 'sawtooth', gain: 0.08, endFreq: 175 });
  }

  public playPianoFail(): void {
    this.tone(220, 0.16, { type: 'triangle', gain: 0.16, endFreq: 146.83, attackSec: 0.004 });
    this.tone(155.56, 0.28, { type: 'sawtooth', gain: 0.085, endFreq: 98, delaySec: 0.055 });
  }

  public playMatchFinish(isVictory = false): void {
    const chord = isVictory
      ? [523.25, 659.25, 783.99, 1046.5]
      : [440.0, 554.37, 659.25];
    chord.forEach((f, idx) => {
      this.tone(f, 0.28, { type: 'triangle', gain: 0.11, delaySec: idx * 0.065 });
    });
  }

  /**
   * Subtle, musical osu!-inspired hit cues (can be toggled in Settings).
   */
  public playHit(judgment: JudgmentType): void {
    if (!this.hitSoundsEnabled) return;
    if (judgment === 'perfect') {
      this.tone(880, 0.055, { type: 'sine', gain: 0.13, endFreq: 1240, attackSec: 0.003 });
      this.tone(1760, 0.035, { type: 'triangle', gain: 0.05, attackSec: 0.002 });
    } else if (judgment === 'great') {
      this.tone(700, 0.055, { type: 'sine', gain: 0.11, endFreq: 920, attackSec: 0.003 });
    } else if (judgment === 'ok') {
      this.tone(480, 0.06, { type: 'triangle', gain: 0.095, endFreq: 560, attackSec: 0.004 });
    } else {
      this.tone(175, 0.11, { type: 'triangle', gain: 0.11, endFreq: 110, attackSec: 0.004 });
    }
  }

  public playComboMilestone(): void {
    if (!this.hitSoundsEnabled) return;
    this.tone(1046.5, 0.11, { type: 'sine', gain: 0.085 });
    this.tone(1567.98, 0.16, { type: 'sine', gain: 0.075, delaySec: 0.055 });
  }
}

export const soundEngine = new CrazyPulseSoundEngine();
