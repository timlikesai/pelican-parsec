import { describe, expect, it } from 'vitest';
import {
  BOT_SKILLS,
  DEFAULT_AUTOPLAY_SEED,
  createBot,
  formatAutoplayResult,
  isBotSkill,
  runAutoplay,
  runAutoplayMany,
  type BotSkill,
} from './autoplay';
import { FIXED_DT, createRunState, stepGame } from './simulation';

/* ------------------------------------------------------------------ */
/*  Shared fixtures                                                    */
/* ------------------------------------------------------------------ */

const LADDER_SEEDS = [20260616, 777, 4242] as const;
const ALL_SEEDS = [20260616, 777, 4242, 314159, 42] as const;

/* ------------------------------------------------------------------ */
/*  API guards                                                         */
/* ------------------------------------------------------------------ */

describe('autoplay API guards', () => {
  it('exposes the four-skill ladder in order', () => {
    expect(BOT_SKILLS).toEqual(['rookie', 'pilot', 'ace', 'oracle']);
    expect(DEFAULT_AUTOPLAY_SEED).toBe(20260616);
  });

  it('isBotSkill accepts only the four skills', () => {
    for (const skill of BOT_SKILLS) expect(isBotSkill(skill)).toBe(true);
    expect(isBotSkill('coach')).toBe(false);
    expect(isBotSkill('')).toBe(false);
    expect(isBotSkill(null)).toBe(false);
    expect(isBotSkill(undefined)).toBe(false);
    expect(isBotSkill(0)).toBe(false);
    expect(isBotSkill({})).toBe(false);
  });

  it('createBot rejects unknown skills', () => {
    expect(() => createBot('coach' as BotSkill)).toThrow(TypeError);
  });

  it('createBot reports its skill', () => {
    for (const skill of BOT_SKILLS) {
      expect(createBot(skill).skill).toBe(skill);
    }
  });

  it('reset() rewinds internal memory so a reused bot is deterministic', () => {
    const seed = 4242;
    const steps = 900; // 15s — enough for ace/oracle memory (boost/climb) to engage

    // Reference: a pristine bot driven by a pristine run.
    const refBot = createBot('oracle');
    const refState = createRunState(seed);
    const reference: unknown[] = [];
    for (let i = 0; i < steps && refState.phase === 'playing'; i++) {
      const input = refBot.decide(refState, FIXED_DT);
      reference.push({ ...input });
      stepGame(refState, FIXED_DT, input);
    }

    // Dirty a controller (run it far), reset, then replay the same run.
    const dirty = createBot('oracle');
    const warm = createRunState(seed);
    for (let i = 0; i < steps * 2 && warm.phase === 'playing'; i++) {
      stepGame(warm, FIXED_DT, dirty.decide(warm, FIXED_DT));
    }
    dirty.reset(seed);

    const state = createRunState(seed);
    const replayed: unknown[] = [];
    for (let i = 0; i < steps && state.phase === 'playing'; i++) {
      const input = dirty.decide(state, FIXED_DT);
      replayed.push({ ...input });
      stepGame(state, FIXED_DT, input);
    }

    expect(replayed).toEqual(reference);
    // And a second reset stays identical (idempotent memory clear).
    dirty.reset();
    const state2 = createRunState(seed);
    const again: unknown[] = [];
    for (let i = 0; i < steps && state2.phase === 'playing'; i++) {
      const input = dirty.decide(state2, FIXED_DT);
      again.push({ ...input });
      stepGame(state2, FIXED_DT, input);
    }
    expect(again).toEqual(reference);
  });
});

/* ------------------------------------------------------------------ */
/*  decide() purity                                                    */
/* ------------------------------------------------------------------ */

describe('decide() purity', () => {
  it('never mutates the GameState it is handed', () => {
    for (const skill of BOT_SKILLS) {
      const bot = createBot(skill);
      const state = createRunState(314159);
      // Warm the run up so entities/projectiles/events are populated.
      for (let i = 0; i < 1200 && state.phase === 'playing'; i++) {
        stepGame(state, FIXED_DT, bot.decide(state, FIXED_DT));
      }

      for (let i = 0; i < 240 && state.phase === 'playing'; i++) {
        bot.decide(state, FIXED_DT);
        // Step with an empty input so the world keeps moving but the bot is
        // only ever *reading* during the assertions below.
        stepGame(state, FIXED_DT);
      }
      // A single decide on a settled snapshot must not change anything.
      const snapshot = JSON.stringify(state);
      bot.decide(state, FIXED_DT);
      expect(JSON.stringify(state)).toBe(snapshot);
    }
  });
});

/* ------------------------------------------------------------------ */
/*  runAutoplay determinism                                            */
/* ------------------------------------------------------------------ */

describe('runAutoplay determinism', () => {
  it('is byte-identical for the same seed/skill/seconds', () => {
    const a = runAutoplay({ seed: 20260616, skill: 'ace', maxSeconds: 60 });
    const b = runAutoplay({ seed: 20260616, skill: 'ace', maxSeconds: 60 });
    expect(b).toEqual(a);
    expect(b.traceHash).toBe(a.traceHash);
    expect(a.traceHash).toMatch(/^[0-9a-f]{8}$/);
  });

  it('diverges for a different seed', () => {
    const a = runAutoplay({ seed: 20260616, skill: 'pilot', maxSeconds: 60 });
    const b = runAutoplay({ seed: 777, skill: 'pilot', maxSeconds: 60 });
    expect(b.traceHash).not.toBe(a.traceHash);
    expect(b).not.toEqual(a);
  });

  it('diverges for a different skill on the same seed', () => {
    const a = runAutoplay({ seed: 20260616, skill: 'pilot', maxSeconds: 60 });
    const b = runAutoplay({ seed: 20260616, skill: 'oracle', maxSeconds: 60 });
    expect(b.traceHash).not.toBe(a.traceHash);
    expect(b).not.toEqual(a);
  });

  it('runAutoplayMany keeps skills outer / seeds inner and stays deterministic', () => {
    const skills: readonly BotSkill[] = ['rookie', 'ace'];
    const seeds = [11, 22];
    const results = runAutoplayMany(skills, seeds, 30);
    expect(results).toHaveLength(4);
    expect(results.map((r) => `${r.skill}:${r.seed}`)).toEqual([
      'rookie:11',
      'rookie:22',
      'ace:11',
      'ace:22',
    ]);
    const again = runAutoplayMany(skills, seeds, 30);
    expect(again).toEqual(results);
  });
});

/* ------------------------------------------------------------------ */
/*  Skill ladder (deterministic — tuned, not flaky)                    */
/* ------------------------------------------------------------------ */

describe('skill ladder', () => {
  it('rookie is a genuine novice: dies early on every seed', () => {
    for (const seed of LADDER_SEEDS) {
      const r = runAutoplay({ seed, skill: 'rookie', maxSeconds: 60 });
      expect(r.finished, `rookie seed ${seed} should die`).toBe('gameover');
      expect(r.feathers).toBe(0);
      // "Modest distance": the novice never gets near a competent run.
      expect(r.distance).toBeLessThan(800);
      expect(r.seconds).toBeLessThan(45);
      expect(r.hitsTaken).toBeGreaterThan(0);
      // Novice habits: no caw shots, no boost, no skyways.
      expect(r.inputs.fire).toBe(0);
      expect(r.inputs.boost).toBe(0);
      expect(r.platformsLanded).toBe(0);
      expect(r.death).not.toBeNull();
      expect(typeof r.death?.kind).toBe('string');
    }
  });

  it('pilot is a solid grounded rider: survives the window cleanly', () => {
    for (const seed of LADDER_SEEDS) {
      const r = runAutoplay({ seed, skill: 'pilot', maxSeconds: 100 });
      expect(r.finished, `pilot seed ${seed} should survive`).toBe('timeout');
      expect(r.seconds).toBeGreaterThanOrEqual(90);
      expect(r.hitsTaken).toBe(0); // comfortable lead, no collisions
      expect(r.feathers).toBeGreaterThan(0);
      expect(r.inputs.boost).toBe(0); // pilot ignores boost
      expect(r.platformsLanded).toBe(0); // pilot ignores skyways
      expect(r.hazardsDestroyed).toBeGreaterThan(0); // but does caw ground crystals
    }
  });

  it('ace and oracle survive at least as long as the pilot', () => {
    for (const seed of LADDER_SEEDS) {
      const pilot = runAutoplay({ seed, skill: 'pilot', maxSeconds: 100 });
      const ace = runAutoplay({ seed, skill: 'ace', maxSeconds: 100 });
      const oracle = runAutoplay({ seed, skill: 'oracle', maxSeconds: 100 });
      expect(ace.finished).toBe('timeout');
      expect(oracle.finished).toBe('timeout');
      expect(ace.seconds).toBeGreaterThanOrEqual(pilot.seconds);
      expect(oracle.seconds).toBeGreaterThanOrEqual(ace.seconds);
      // The higher tiers still play honestly (no invulnerability): they can
      // take hits, they just don't die on these seeds.
      expect(ace.feathers).toBeGreaterThan(0);
      expect(oracle.feathers).toBeGreaterThan(0);
    }
  });

  it('oracle out-scores the lower tiers on a representative seed', () => {
    // A mid-length window: long enough for the boost/skyway economy to pay
    // off, short enough to stay fast. On this seed the full chain holds.
    const seed = 20260616;
    const w = 180;
    const rookie = runAutoplay({ seed, skill: 'rookie', maxSeconds: w });
    const pilot = runAutoplay({ seed, skill: 'pilot', maxSeconds: w });
    const ace = runAutoplay({ seed, skill: 'ace', maxSeconds: w });
    const oracle = runAutoplay({ seed, skill: 'oracle', maxSeconds: w });

    expect(rookie.finished).toBe('gameover');
    expect(pilot.finished).toBe('timeout');
    expect(ace.finished).toBe('timeout');
    expect(oracle.finished).toBe('timeout');

    // Score ladder on this seed/window.
    expect(oracle.score).toBeGreaterThan(ace.score);
    expect(ace.score).toBeGreaterThan(pilot.score);
    expect(pilot.score).toBeGreaterThan(rookie.score);

    // Oracle routes the skyways and travels the furthest.
    expect(oracle.distance).toBeGreaterThan(pilot.distance);
    expect(oracle.platformsLanded).toBeGreaterThan(0);

    // Higher tiers lean on boost; the rookie never does.
    expect(rookie.inputs.boost).toBe(0);
    expect(ace.inputs.boost).toBeGreaterThan(0);
    expect(oracle.inputs.boost).toBeGreaterThan(0);
  });

  it('keeps the survival + distance ladder ordered across every tuning seed', () => {
    // At a mid-length window the survival ordering (rookie dies, the rest
    // clear the window) and the oracle's distance/score lead are universal;
    // we avoid brittle short-window score flip-flops here.
    for (const seed of ALL_SEEDS) {
      const rookie = runAutoplay({ seed, skill: 'rookie', maxSeconds: 120 });
      const pilot = runAutoplay({ seed, skill: 'pilot', maxSeconds: 120 });
      const ace = runAutoplay({ seed, skill: 'ace', maxSeconds: 120 });
      const oracle = runAutoplay({ seed, skill: 'oracle', maxSeconds: 120 });

      expect(rookie.finished).toBe('gameover');
      expect(pilot.finished).toBe('timeout');
      expect(ace.finished).toBe('timeout');
      expect(oracle.finished).toBe('timeout');

      // Oracle always travels the furthest (boost + skyway routing).
      expect(oracle.distance).toBeGreaterThan(pilot.distance);
      expect(ace.distance).toBeGreaterThan(pilot.distance);
      // Score bookends: novice trails, oracle leads the field.
      expect(pilot.score).toBeGreaterThan(rookie.score);
      expect(oracle.score).toBeGreaterThan(pilot.score);
    }
  });
});

/* ------------------------------------------------------------------ */
/*  godMode, result fields, formatting                                 */
/* ------------------------------------------------------------------ */

describe('runAutoplay options and result shape', () => {
  it('godMode finishes the window without ever dying', () => {
    const r = runAutoplay({ seed: 20260616, skill: 'rookie', maxSeconds: 60, godMode: true });
    expect(r.finished).toBe('timeout');
    expect(r.seconds).toBeGreaterThanOrEqual(59);
    expect(r.feathers).toBeGreaterThan(0);
    expect(r.hitsTaken).toBe(0); // damage is fully disabled
    expect(r.death).toBeNull();
  });

  it('clamps maxSeconds to a sane window', () => {
    const tiny = runAutoplay({ seed: 1, skill: 'pilot', maxSeconds: 0 });
    expect(tiny.steps).toBeGreaterThan(0);
    expect(tiny.seconds).toBeLessThanOrEqual(0.1 + FIXED_DT);
    const huge = runAutoplay({ seed: 1, skill: 'pilot', maxSeconds: 1e9 });
    expect(huge.seconds).toBeLessThanOrEqual(3600 + FIXED_DT);
  });

  it('reports finite, self-consistent fields', () => {
    for (const finished of ['gameover', 'timeout'] as const) {
      const r = runAutoplay(
        finished === 'gameover'
          ? { seed: 20260616, skill: 'rookie', maxSeconds: 60 }
          : { seed: 20260616, skill: 'pilot', maxSeconds: 60 },
      );
      expect(r.finished).toBe(finished);
      for (const value of [
        r.seconds,
        r.steps,
        r.score,
        r.distance,
        r.sector,
        r.feathers,
        r.shields,
        r.hitsTaken,
        r.fishCollected,
        r.hazardsDestroyed,
        r.bestCombo,
        r.bestMultiplier,
        r.flawlessSectors,
        r.platformsLanded,
        r.peakSpeedKmh,
        r.inputs.flap,
        r.inputs.fire,
        r.inputs.dive,
        r.inputs.boost,
      ]) {
        expect(Number.isFinite(value)).toBe(true);
      }
      expect(r.steps).toBe(Math.round(r.seconds / FIXED_DT));
      expect(r.sectorName).toBeTypeOf('string');
      expect(r.sectorName.length).toBeGreaterThan(0);
      expect(r.peakSpeedKmh).toBeGreaterThan(0);
      if (finished === 'gameover') {
        expect(r.feathers).toBe(0);
        expect(r.death).not.toBeNull();
        expect(r.death?.time).toBeCloseTo(r.seconds, 5);
      } else {
        expect(r.feathers).toBeGreaterThan(0);
        expect(r.death).toBeNull();
      }
    }
  });

  it('includes compact trace lines only when trace is requested', () => {
    const off = runAutoplay({ seed: 42, skill: 'ace', maxSeconds: 20 });
    expect(off.traceLines).toBeUndefined();
    const on = runAutoplay({ seed: 42, skill: 'ace', maxSeconds: 20, trace: true });
    expect(Array.isArray(on.traceLines)).toBe(true);
    expect((on.traceLines?.length ?? 0)).toBeGreaterThan(0);
    // Trace must not change the run itself.
    expect(on.traceHash).toBe(off.traceHash);
    expect(on.score).toBe(off.score);
  });

  it('formatAutoplayResult renders a readable multi-line summary', () => {
    const r = runAutoplay({ seed: 20260616, skill: 'oracle', maxSeconds: 30 });
    const text = formatAutoplayResult(r);
    expect(text.split('\n').length).toBeGreaterThanOrEqual(5);
    expect(text).toContain('oracle');
    expect(text).toContain('20260616');
    expect(text).toContain(String(r.score));
    expect(text).toContain(r.traceHash);
  });
});