/**
 * Adaptive render-quality governor for Pelican Parsec.
 *
 * A pure, deterministic, DOM-free controller the GameRenderer calls once per
 * rendered frame with that frame's delta time. It has no timers, no
 * requestAnimationFrame, no performance.now and no Math.random: tests drive
 * it with synthetic frame times, so all behaviour is reproducible.
 *
 * Semantics summary (documented here so integrators can rely on them):
 *
 * - Frames with dt <= 0, non-finite dt, or absurd dt > 0.5 s (tab throttling,
 *   debugger pauses) are ignored entirely: they neither count toward a
 *   sampling window nor consume a warmup frame.
 * - The first `warmupFrames` valid frames after construction / reset /
 *   re-enable are ignored to absorb load jank.
 * - Sampling windows complete when accumulated elapsed >= windowSeconds;
 *   window fps = frames / elapsed, rounded to 2 decimals.
 * - Hysteresis: `downWindows` consecutive windows with fps < downFps lower
 *   the scale by `step`; `upWindows` consecutive windows with fps > upFps
 *   raise it. A neutral window (downFps <= fps <= upFps) resets both
 *   streaks. Any change starts a cooldown of `cooldownWindows` completed
 *   windows during which fps/counts still update but no change is evaluated
 *   and streaks reset.
 * - At a bound (minScale / maxScale) a triggered change is not counted and
 *   does not start a cooldown; the streak resets to 0 and evaluation
 *   continues, so reductions/upgrades never lie about real changes.
 * - Disabling stops all updates; re-enabling preserves the scale but starts
 *   a fresh warmup. reset() restores counters and defaults.
 *
 * record() performs no per-frame allocations: plain numeric fields only.
 */

export interface PerformanceGovernorOptions {
  /** Reference framerate for documentation purposes (default 60). */
  targetFps?: number;
  /** Sustained fps below this lowers quality (default 48). */
  downFps?: number;
  /** Sustained fps above this raises quality (default 57). */
  upFps?: number;
  /** Lower clamp for render scale (default 0.6). */
  minScale?: number;
  /** Upper clamp for render scale (default 1). */
  maxScale?: number;
  /** Starting scale, clamped into [minScale, maxScale] (default 1). */
  initialScale?: number;
  /** Scale delta per quality change (default 0.1). */
  step?: number;
  /** Minimum sample window duration in seconds (default 0.75). */
  windowSeconds?: number;
  /** Frames ignored after construction/reset/re-enable (default 45). */
  warmupFrames?: number;
  /** Consecutive slow windows required before lowering (default 2). */
  downWindows?: number;
  /** Consecutive fast windows required before raising (default 4). */
  upWindows?: number;
  /** Completed windows of no-evaluation after any change (default 3). */
  cooldownWindows?: number;
}

const DEFAULTS = {
  targetFps: 60,
  downFps: 48,
  upFps: 57,
  minScale: 0.6,
  maxScale: 1,
  initialScale: 1,
  step: 0.1,
  windowSeconds: 0.75,
  warmupFrames: 45,
  downWindows: 2,
  upWindows: 4,
  cooldownWindows: 3,
} as const;

/** dt above this is treated as absurd (tab throttling / debugger pause). */
const MAX_FRAME_DT = 0.5;

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Finite positive option, else default. */
function positiveOr(v: unknown, fallback: number): number {
  return isNum(v) && v > 0 ? v : fallback;
}

/** Finite option >= 0 (integers for counts), else default; negative falls back. */
function nonNegativeIntOr(v: unknown, fallback: number): number {
  return isNum(v) && v >= 0 ? Math.floor(v) : fallback;
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

export class PerformanceGovernor {
  private readonly targetFps: number;
  private readonly downFps: number;
  private readonly upFps: number;
  private readonly minScale: number;
  private readonly maxScale: number;
  private readonly initialScale: number;
  private readonly step: number;
  private readonly windowSeconds: number;
  private readonly warmupFrames: number;
  private readonly downWindows: number;
  private readonly upWindows: number;
  private readonly cooldownWindows: number;

  private _enabled: boolean;
  private _scale: number;
  private _fps = 0;
  private _reductions = 0;
  private _upgrades = 0;

  private warmupRemaining: number;
  private windowFrames = 0;
  private windowElapsed = 0;
  private downStreak = 0;
  private upStreak = 0;
  private cooldownRemaining = 0;

  constructor(options: PerformanceGovernorOptions = {}) {
    const opts = options && typeof options === 'object' ? options : {};

    this.targetFps = positiveOr(opts.targetFps, DEFAULTS.targetFps);
    this.downFps = positiveOr(opts.downFps, DEFAULTS.downFps);
    // Keep the hysteresis band sane: upFps is clamped up to downFps when the
    // options are inconsistent (upFps < downFps), so a "fast" window can
    // never be simultaneously below the down threshold.
    const upFpsRaw = positiveOr(opts.upFps, DEFAULTS.upFps);
    this.upFps = Math.max(upFpsRaw, this.downFps);

    // Scales must be finite and > 0; inverted min/max are swapped so the
    // range stays usable (documented edge semantics).
    let minScale = positiveOr(opts.minScale, DEFAULTS.minScale);
    let maxScale = positiveOr(opts.maxScale, DEFAULTS.maxScale);
    if (minScale > maxScale) {
      const swap = minScale;
      minScale = maxScale;
      maxScale = swap;
    }
    this.minScale = minScale;
    this.maxScale = maxScale;
    const initialRaw = positiveOr(opts.initialScale, DEFAULTS.initialScale);
    this.initialScale = Math.min(maxScale, Math.max(minScale, round2(initialRaw)));

    this.step = positiveOr(opts.step, DEFAULTS.step);
    this.windowSeconds = positiveOr(opts.windowSeconds, DEFAULTS.windowSeconds);
    this.warmupFrames = nonNegativeIntOr(opts.warmupFrames, DEFAULTS.warmupFrames);
    // Window counts below 1 are degenerate; treat them as invalid and fall
    // back to the defaults.
    this.downWindows =
      isNum(opts.downWindows) && opts.downWindows >= 1
        ? Math.floor(opts.downWindows)
        : DEFAULTS.downWindows;
    this.upWindows =
      isNum(opts.upWindows) && opts.upWindows >= 1
        ? Math.floor(opts.upWindows)
        : DEFAULTS.upWindows;
    this.cooldownWindows = nonNegativeIntOr(opts.cooldownWindows, DEFAULTS.cooldownWindows);

    this._enabled = true;
    this._scale = this.initialScale;
    this.warmupRemaining = this.warmupFrames;
  }

  /** Whether the governor is currently evaluating frames. */
  get enabled(): boolean {
    return this._enabled;
  }

  /** Current render scale multiplier, clamped and rounded to 2 decimals. */
  get scale(): number {
    return this._scale;
  }

  /** Fps of the most recently completed window (0 before the first one). */
  get fps(): number {
    return this._fps;
  }

  /** Total downward scale steps actually taken. */
  get reductions(): number {
    return this._reductions;
  }

  /** Total upward scale steps actually taken. */
  get upgrades(): number {
    return this._upgrades;
  }

  /**
   * Enable/disable the governor. Disabling makes record() a no-op and resets
   * streaks/window/cooldown state. Re-enabling preserves the current scale
   * (and last fps) but restarts the warmup. Setting the same value is a
   * no-op.
   */
  setEnabled(enabled: boolean): void {
    if (enabled === this._enabled) return;
    this._enabled = enabled;
    this.downStreak = 0;
    this.upStreak = 0;
    this.windowFrames = 0;
    this.windowElapsed = 0;
    this.cooldownRemaining = 0;
    if (enabled) {
      this.warmupRemaining = this.warmupFrames;
    } else {
      this.warmupRemaining = 0;
    }
  }

  /**
   * Full reset: warmup/window counters, streaks, cooldown, fps = 0,
   * reductions = 0, upgrades = 0.
   * - scale: the given value (sanitised, clamped, rounded to 2 decimals) or
   *   initialScale when omitted/invalid.
   * - enabled: the given boolean, or true when omitted.
   */
  reset(scale?: number, enabled?: boolean): void {
    this._scale =
      isNum(scale) && scale > 0
        ? Math.min(this.maxScale, Math.max(this.minScale, round2(scale)))
        : this.initialScale;
    this._enabled = typeof enabled === 'boolean' ? enabled : true;
    this._fps = 0;
    this._reductions = 0;
    this._upgrades = 0;
    this.warmupRemaining = this._enabled ? this.warmupFrames : 0;
    this.windowFrames = 0;
    this.windowElapsed = 0;
    this.downStreak = 0;
    this.upStreak = 0;
    this.cooldownRemaining = 0;
  }

  /**
   * Feed one rendered frame's delta time. Invalid (non-finite, <= 0) and
   * absurd (> 0.5 s) values are ignored without consuming warmup frames.
   * Allocation-free on the hot path.
   */
  record(dtSeconds: number): void {
    if (!this._enabled) return;
    if (!Number.isFinite(dtSeconds) || dtSeconds <= 0 || dtSeconds > MAX_FRAME_DT) return;

    if (this.warmupRemaining > 0) {
      this.warmupRemaining--;
      return;
    }

    this.windowFrames++;
    this.windowElapsed += dtSeconds;
    if (this.windowElapsed < this.windowSeconds) return;

    // Window complete.
    const fps = round2(this.windowFrames / this.windowElapsed);
    this.windowFrames = 0;
    this.windowElapsed = 0;
    this._fps = fps;

    if (this.cooldownRemaining > 0) {
      this.cooldownRemaining--;
      this.downStreak = 0;
      this.upStreak = 0;
      return;
    }

    if (fps < this.downFps) {
      this.upStreak = 0;
      this.downStreak++;
      if (this.downStreak >= this.downWindows) {
        this.downStreak = 0;
        this.applyStep(-1);
      }
    } else if (fps > this.upFps) {
      this.downStreak = 0;
      this.upStreak++;
      if (this.upStreak >= this.upWindows) {
        this.upStreak = 0;
        this.applyStep(1);
      }
    } else {
      // Neutral window: both streaks reset.
      this.downStreak = 0;
      this.upStreak = 0;
    }
  }

  /**
   * Move the scale by one step in `direction`. At a bound this is a no-op:
   * the change is not counted and no cooldown starts (the caller already
   * reset the streak, per spec).
   */
  private applyStep(direction: number): void {
    const next = round2(this._scale + direction * this.step);
    const clamped = Math.min(this.maxScale, Math.max(this.minScale, next));
    if (clamped === this._scale) return; // already at a bound
    this._scale = clamped;
    if (direction < 0) {
      this._reductions++;
    } else {
      this._upgrades++;
    }
    this.cooldownRemaining = this.cooldownWindows;
    this.downStreak = 0;
    this.upStreak = 0;
  }
}