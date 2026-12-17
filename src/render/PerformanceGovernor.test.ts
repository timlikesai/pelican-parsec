import { describe, expect, it } from 'vitest';
import { PerformanceGovernor } from './PerformanceGovernor';

/** Feed n frames of the given dt. */
function feed(g: PerformanceGovernor, dt: number, n: number): void {
  for (let i = 0; i < n; i++) g.record(dt);
}

// Exact binary fractions keep window math deterministic in tests:
// 48 frames of 1/64 = exactly 0.75 s (one default window) at 64 fps.
const DT_64 = 1 / 64;
const DT_128 = 1 / 128;
const DT_30 = 1 / 30;
const DT_90 = 1 / 90;

describe('PerformanceGovernor', () => {
  it('stays stable at a steady 60 fps (and never fakes upgrades at maxScale)', () => {
    const g = new PerformanceGovernor();
    expect(g.enabled).toBe(true);
    expect(g.scale).toBe(1);
    expect(g.fps).toBe(0); // 0 before the first completed window
    expect(g.reductions).toBe(0);
    expect(g.upgrades).toBe(0);

    feed(g, 1 / 60, 45); // warmup
    feed(g, 1 / 60, 60 * 10); // ~10 s at 60 fps (>= upFps 57 -> fast streaks)

    expect(g.scale).toBe(1);
    expect(g.reductions).toBe(0);
    expect(g.upgrades).toBe(0); // at maxScale, triggered upgrades are not counted
    expect(Math.abs(g.fps - 60)).toBeLessThan(1);
  });

  it('lowers scale stepwise under sustained slow frames, spaced by cooldown', () => {
    const g = new PerformanceGovernor();
    // Defaults: window 0.75 s, downWindows 2, cooldown 3, step 0.1, min 0.6.
    // At dt = 1/30 a window completes every 23 frames (23/30 = 0.7667 s).
    const perWindow = 23;
    const expectedGap = (2 + 3) * perWindow; // downWindows + cooldownWindows

    feed(g, DT_30, 45); // warmup

    const changeFrames: number[] = [];
    let prev = g.scale;
    for (let i = 0; i < 700; i++) {
      g.record(DT_30);
      if (g.scale !== prev) {
        changeFrames.push(i);
        prev = g.scale;
      }
    }

    expect(g.scale).toBe(0.6); // clamped at minScale
    expect(g.reductions).toBe(4); // 1 -> 0.9 -> 0.8 -> 0.7 -> 0.6
    expect(g.upgrades).toBe(0);
    expect(changeFrames.length).toBe(4);
    // Changes are spaced by downWindows + cooldownWindows completed windows.
    for (let i = 1; i < changeFrames.length; i++) {
      expect(changeFrames[i] - changeFrames[i - 1]).toBe(expectedGap);
    }
    expect(Math.abs(g.fps - 30)).toBeLessThan(1);
  });

  it('restores scale toward maxScale after sustained fast frames', () => {
    const g = new PerformanceGovernor({ initialScale: 0.7 });
    expect(g.scale).toBe(0.7);
    // dt = 1/90 -> 68 frames per 0.75 s window; upWindows 4 + cooldown 3
    // = 7 windows per step; 3 steps (0.7 -> 1) => 18 windows => 1224 frames.
    feed(g, DT_90, 45); // warmup
    feed(g, DT_90, 1300);

    expect(g.scale).toBe(1);
    expect(g.upgrades).toBe(3);
    expect(g.reductions).toBe(0);
    expect(Math.abs(g.fps - 90)).toBeLessThan(1);
  });

  it('neutral windows reset streaks; only consecutive slow windows lower scale', () => {
    // windowSeconds 1 with exact binary dts: 32 frames of 1/32 = 1 s @ 32 fps
    // (slow), 52 frames of 5/256 = 1.015625 s @ 51.2 fps (neutral: 48 < 51.2 < 57).
    const g = new PerformanceGovernor({ windowSeconds: 1 });
    feed(g, DT_30, 45); // warmup (any valid dt)

    // Alternate slow / neutral windows: neither streak may ever reach 2.
    for (let i = 0; i < 6; i++) {
      feed(g, 1 / 32, 32); // 32 x 1/32 = exactly 1 s -> fps 32 (slow)
      feed(g, 5 / 256, 52); // 52 x 5/256 = 1.015625 s -> fps 51.2 (neutral)
    }
    expect(g.scale).toBe(1);
    expect(g.reductions).toBe(0);
    expect(g.upgrades).toBe(0);

    // Two consecutive slow windows now trigger exactly one reduction.
    feed(g, 1 / 32, 64);
    expect(g.scale).toBe(0.9);
    expect(g.reductions).toBe(1);
  });

  it('does not count fake upgrades when already at maxScale', () => {
    const g = new PerformanceGovernor({ maxScale: 0.8, initialScale: 0.8 });
    expect(g.scale).toBe(0.8);
    feed(g, DT_128, 45); // warmup
    feed(g, DT_128, 128 * 40); // ~40 fast windows at 128 fps
    expect(g.scale).toBe(0.8);
    expect(g.upgrades).toBe(0);
    expect(g.reductions).toBe(0);
  });

  it('ignores slow frames during warmup', () => {
    const g = new PerformanceGovernor({ warmupFrames: 10 });
    // 10 very slow frames (2.5 fps) would instantly trigger reductions if
    // they were sampled; warmup must swallow them.
    feed(g, 0.4, 10);
    expect(g.fps).toBe(0);
    feed(g, 1 / 60, 10 * 45); // long healthy stretch
    expect(g.reductions).toBe(0);
    expect(g.scale).toBe(1);
    expect(Math.abs(g.fps - 60)).toBeLessThan(1);
  });

  it('absurd dt does not consume warmup frames', () => {
    const g = new PerformanceGovernor({ warmupFrames: 1 });
    g.record(2.0); // absurd (tab throttle): ignored, warmup still pending
    g.record(0.4); // valid: consumes the single warmup frame
    // Two slow windows of 2 frames each (0.8 s >= 0.75 s) at 2.5 fps:
    feed(g, 0.4, 4);
    expect(g.reductions).toBe(1);
    expect(g.scale).toBe(0.9);
  });

  it('ignores non-finite, non-positive and absurd dt values', () => {
    const g = new PerformanceGovernor({ warmupFrames: 0, windowSeconds: 1 });
    g.record(NaN);
    g.record(Infinity);
    g.record(-Infinity);
    g.record(0);
    g.record(-0.5);
    g.record(0.6); // above the 0.5 s absurdity cap
    expect(g.fps).toBe(0);
    expect(g.scale).toBe(1);

    feed(g, DT_64, 64); // exactly one 1 s window at 64 fps
    expect(g.fps).toBe(64);
    expect(g.scale).toBe(1); // 64 > upFps but at maxScale: no fake upgrade
    expect(g.upgrades).toBe(0);
  });

  it('disabling pauses all updates; re-enabling restarts warmup and preserves scale', () => {
    const g = new PerformanceGovernor({ warmupFrames: 3, windowSeconds: 0.5 });

    // Produce one real reduction first: 2 slow windows of 2 frames @ 0.4 s.
    feed(g, 0.4, 8);
    expect(g.scale).toBe(0.9);
    expect(g.reductions).toBe(1);
    const fpsBefore = g.fps;

    g.setEnabled(false);
    expect(g.enabled).toBe(false);
    g.setEnabled(false); // no-op, must not throw or change state
    feed(g, 0.4, 500); // would lower scale repeatedly if it were listening
    expect(g.scale).toBe(0.9);
    expect(g.reductions).toBe(1);
    expect(g.fps).toBe(fpsBefore); // last completed window is preserved

    g.setEnabled(true); // fresh warmup, scale preserved
    expect(g.enabled).toBe(true);
    expect(g.scale).toBe(0.9);
    feed(g, 0.4, 2); // still in warmup (needs 3 frames)
    expect(g.fps).toBe(fpsBefore);
    g.record(0.4); // 3rd frame ends warmup; window now accumulates
    feed(g, 0.4, 3); // window 1 completes (4 frames = 0.8 s >= 0.5)
    feed(g, 0.4, 2); // window 2 completes -> second reduction
    expect(g.scale).toBe(0.8);
    expect(g.reductions).toBe(2);
  });

  it('reset() restores defaults and counters; reset(scale?, enabled?) is explicit', () => {
    const g = new PerformanceGovernor();
    feed(g, DT_30, 45 + 46); // warmup + 2 slow windows -> one reduction
    expect(g.scale).toBe(0.9);
    expect(g.reductions).toBe(1);

    g.reset();
    expect(g.scale).toBe(1); // back to initialScale
    expect(g.fps).toBe(0);
    expect(g.reductions).toBe(0);
    expect(g.upgrades).toBe(0);
    expect(g.enabled).toBe(true);
    // Warmup restarted: a short burst must not complete a window.
    feed(g, DT_30, 40);
    expect(g.fps).toBe(0);

    g.reset(0.75, false);
    expect(g.scale).toBe(0.75);
    expect(g.enabled).toBe(false);
    feed(g, DT_30, 200);
    expect(g.scale).toBe(0.75);
    expect(g.fps).toBe(0);

    g.reset(99); // clamped to maxScale, enabled defaults back to true
    expect(g.scale).toBe(1);
    expect(g.enabled).toBe(true);
    g.reset(-1); // invalid scale -> initialScale
    expect(g.scale).toBe(1);
  });

  it('sanitises inconsistent or invalid options', () => {
    // Inverted min/max are swapped; initialScale is clamped into range.
    const a = new PerformanceGovernor({ minScale: 0.9, maxScale: 0.5, initialScale: 0.7 });
    expect(a.scale).toBe(0.7);
    feed(a, DT_30, 45 + 46);
    expect(a.scale).toBe(0.6); // 0.7 - 0.1 within the swapped [0.5, 0.9]

    const b = new PerformanceGovernor({ minScale: 0.2, maxScale: 0.8, initialScale: 5 });
    expect(b.scale).toBe(0.8);

    const c = new PerformanceGovernor({ minScale: 0.2, maxScale: 0.8, initialScale: -1 });
    expect(c.scale).toBe(0.8); // invalid initialScale -> default 1 -> clamped

    // upFps < downFps is clamped up to downFps: a 40 fps window must be
    // treated as SLOW (40 < 48), not as an upgrade (which it would be if
    // upFps stayed 30).
    const d = new PerformanceGovernor({ upFps: 30, downFps: 48, initialScale: 0.9 });
    feed(d, 1 / 40, 45 + 62); // 31 frames per 0.75 s window at 1/40
    expect(d.scale).toBe(0.8);
    expect(d.reductions).toBe(1);
    expect(d.upgrades).toBe(0);
  });

  it('falls back to defaults for invalid option values', () => {
    const g = new PerformanceGovernor({
      step: NaN,
      windowSeconds: -1,
      warmupFrames: -3,
      downWindows: 0,
      upWindows: Infinity,
      cooldownWindows: -1,
      minScale: -0.5,
      maxScale: 0,
      initialScale: NaN,
      targetFps: 'nope' as unknown as number,
      downFps: null as unknown as number,
      upFps: undefined,
    } as never);
    expect(g.scale).toBe(1);
    // Defaults proven behaviourally: warmup 45, window 0.75 s, downWindows 2,
    // step 0.1. 45 warmup + 46 slow frames (2 windows) => exactly 0.9.
    feed(g, DT_30, 45 + 46);
    expect(g.scale).toBe(0.9);
    expect(g.reductions).toBe(1);
    expect(Math.abs(g.fps - 30)).toBeLessThan(1);
  });

  it('handles 100k synthetic frames quickly without allocations', () => {
    const g = new PerformanceGovernor();
    const start = process.hrtime.bigint();
    for (let i = 0; i < 100_000; i++) g.record(1 / 60);
    const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;

    expect(elapsedMs).toBeLessThan(500); // generous; spec asks for well under this
    expect(g.scale).toBe(1);
    expect(g.reductions).toBe(0);
    expect(g.upgrades).toBe(0);
    expect(Math.abs(g.fps - 60)).toBeLessThan(1);
  });
});