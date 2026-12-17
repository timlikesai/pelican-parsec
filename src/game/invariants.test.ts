/**
 * Property/invariant fuzz suite for the Pelican Parsec simulation.
 *
 * These tests are written against the STABLE exported API and generic
 * properties so they survive legitimate design changes (terrain platforms,
 * new entity kinds, sector bonuses, new patterns, coyote/jump buffers).
 * They deliberately avoid hard-coded pattern lists, exact entity counts,
 * exact-score expectations and grounded-y == 0 assumptions.
 */
import { describe, expect, it } from 'vitest';
import {
  baseSpeedAt,
  comboMultiplier,
  createInitialState,
  createRunState,
  forceGameOver,
  isBreakable,
  isHazard,
  isPickup,
  isTerrain,
  setGodMode,
  startRun,
  stepGame,
  summarizeRun,
  togglePause,
  FIXED_DT,
  MAX_MULTIPLIER,
} from './simulation';
import { PALETTES, SECTOR_LENGTH, paletteForSector, sectorIndexFor } from './palettes';
import { EMPTY_INPUT } from './types';
import type { EntityKind, GameInput, GameState } from './types';

/* ------------------------------------------------------------------ */
/*  Local helpers (prefixed to avoid clashes with other test files)   */
/* ------------------------------------------------------------------ */

/** Tiny deterministic local PRNG (mulberry32). Never use Math.random here. */
function invPrng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const INV_PHASES: ReadonlySet<string> = new Set(['title', 'playing', 'paused', 'gameover']);

/** Known simulation event types. Extend only when the game contract adds one. */
const INV_EVENT_TYPES: ReadonlySet<string> = new Set([
  'jump', 'flap', 'land', 'fire', 'pickup', 'stardust', 'shield', 'overshield',
  'hit', 'shieldBreak', 'destroy', 'clank', 'sector', 'gameover',
  'boostStart', 'boostStop', 'combo',
]);

const KNOWN_KINDS: readonly EntityKind[] = ['fish', 'stardust', 'shield', 'asteroid', 'mine', 'drone', 'crystal', 'sweeper', 'platform'];

function invSnapshot(s: GameState): string {
  return JSON.stringify(s);
}

function invInput(partial: Partial<GameInput> = {}): GameInput {
  return { ...EMPTY_INPUT, ...partial };
}

/**
 * Deterministic pseudo-input schedule for step i: periodic fire/jump,
 * occasional dive/boost holds, plus sticky bursts. Pure function of (i, r).
 */
function invScheduledInput(i: number, r: () => number): GameInput {
  const input: GameInput = { ...EMPTY_INPUT };
  input.firePressed = i % 13 === 0;
  input.flapPressed = i % 37 === 0;
  input.flapHeld = i % 91 < 25; // sticky flap bursts
  input.diveHeld = r() < 0.08;
  input.boostHeld = i % 47 < 18 || r() < 0.05;
  return input;
}

/** Fuzz input driven by the local PRNG (normal-mode runs). */
function invFuzzInput(r: () => number): GameInput {
  const input: GameInput = { ...EMPTY_INPUT };
  input.firePressed = r() < 0.08;
  input.flapPressed = r() < 0.06;
  input.flapHeld = r() < 0.3;
  input.diveHeld = r() < 0.1;
  input.boostHeld = r() < 0.15;
  return input;
}

/** Per-step state sanity checks used by the fuzz loops. */
/**
 * Per-step state sanity checks used by the fuzz loops. Violations are
 * collected into `out` (capped) so the hot loop avoids expect() overhead;
 * callers assert the array is empty once per run.
 */
function invCheckStateSanity(s: GameState, ctx: string, out: string[]): void {
  const chk = (cond: boolean, msg: string) => {
    if (!cond && out.length < 24) out.push(`${ctx}: ${msg}`);
  };

  // Phase validity.
  chk(INV_PHASES.has(s.phase), `invalid phase ${s.phase}`);

  // Core numerics finite and non-negative.
  for (const [name, v] of Object.entries({
    time: s.time, distance: s.distance, score: s.score, bonusScore: s.bonusScore,
    speed: s.speed, rngState: s.rngState, nextSpawnAt: s.nextSpawnAt,
  })) {
    chk(Number.isFinite(v), `${name} not finite (${v})`);
  }
  chk(s.time >= 0, 'time negative');
  chk(s.distance >= 0, 'distance negative');
  chk(s.score >= 0, 'score negative');
  chk(s.bonusScore >= 0, 'bonusScore negative');

  // Speed: positive, never negative, generous sane cap.
  chk(s.speed > 0, 'speed <= 0');
  chk(s.speed <= 60, 'speed above sane cap');

  // Score identity: floor(distance * 10) + bonusScore (bonus may come from
  // pickups, destroys OR future sector bonuses — formula must still hold).
  chk(s.score === Math.floor(s.distance * 10) + s.bonusScore,
    `score != floor(dist*10) + bonusScore (${s.score} vs ${Math.floor(s.distance * 10) + s.bonusScore})`);

  // RNG state must stay a finite uint32.
  chk(Number.isInteger(s.rngState), 'rngState not integer');
  chk(s.rngState >= 0 && s.rngState <= 0xffffffff, 'rngState out of uint32 range');

  // Player bounds. NOTE: y lower bound only (terrain platforms may change
  // the grounded height later); no ceiling assertion beyond a generous cap.
  const p = s.player;
  chk(Number.isFinite(p.y), 'player y not finite');
  chk(p.y >= -1e-6, 'player y below floor');
  chk(p.y <= 12, 'player y above generous cap');
  if (p.grounded) {
    chk(Number.isFinite(p.y) && p.y >= -1e-6, 'grounded y invalid');
  }
  chk(Number.isFinite(p.wingEnergy) && p.wingEnergy >= 0 && p.wingEnergy <= 100,
    'wingEnergy out of [0,100]');
  chk(Number.isFinite(p.boostEnergy) && p.boostEnergy >= 0 && p.boostEnergy <= 100,
    'boostEnergy out of [0,100]');
  chk(p.feathers >= 0, 'feathers negative');
  chk(p.feathers <= p.maxFeathers, 'feathers above max');
  chk(p.shields >= 0, 'shields negative');
  chk(p.shields <= p.maxShields, 'shields above max');

  // Combo invariants.
  chk(s.combo.count >= 0, 'combo count negative');
  chk(s.combo.multiplier >= 1, 'multiplier below 1');
  chk(s.combo.multiplier <= MAX_MULTIPLIER, 'multiplier above cap');
  if (s.combo.count === 0) {
    chk(s.combo.multiplier === 1, 'multiplier != 1 at count 0');
  } else {
    chk(s.combo.multiplier === comboMultiplier(s.combo.count),
      `multiplier != comboMultiplier(count) (${s.combo.multiplier})`);
  }

  // Entity/projectile counts bounded (no runaway spawn).
  chk(s.entities.length < 200, `entity count runaway (${s.entities.length})`);
  chk(s.projectiles.length < 200, `projectile count runaway (${s.projectiles.length})`);

  // Entity sanity: finite coords, positive radius, unique ids, alive after compact.
  const seenIds = new Set<number>();
  for (const e of s.entities) {
    chk(Number.isFinite(e.x) && Number.isFinite(e.y), 'entity coords not finite');
    chk(Number.isFinite(e.radius) && e.radius > 0, 'entity radius not positive/finite');
    chk(Number.isFinite(e.hp) && e.hp >= 0, 'entity hp invalid');
    chk(!seenIds.has(e.id), `duplicate entity id ${e.id}`);
    seenIds.add(e.id);
    chk(e.alive, `dead entity survived compact (id ${e.id})`);
  }

  // Projectile sanity.
  const seenProjIds = new Set<number>();
  for (const pr of s.projectiles) {
    chk(Number.isFinite(pr.x) && Number.isFinite(pr.y), 'projectile coords not finite');
    chk(Number.isFinite(pr.radius) && pr.radius > 0, 'projectile radius invalid');
    chk(pr.age >= 0, 'projectile age negative');
    chk(pr.age <= pr.life + 1e-6, 'projectile age above life');
    chk(!seenProjIds.has(pr.id), `duplicate projectile id ${pr.id}`);
    seenProjIds.add(pr.id);
    chk(pr.alive, 'dead projectile survived compact');
  }

  // Events: only known types; events only exist while the run is (or was just) playing.
  for (const ev of s.events) {
    chk(INV_EVENT_TYPES.has(ev.type), `unknown event type ${ev.type}`);
  }
}
/* ------------------------------------------------------------------ */
/*  1. Determinism                                                      */
/* ------------------------------------------------------------------ */

describe('determinism', () => {
  const SEEDS = [1, 42, 12345, 0x9e3779b9, -7, 20260616];

  it('same seed + same inputs yields byte-identical state after fixed steps', () => {
    for (const seed of SEEDS) {
      const runOnce = (): GameState => {
        const s = createRunState(seed);
        const r = invPrng(seed ^ 0xbeef);
        for (let i = 0; i < 900; i++) {
          stepGame(s, FIXED_DT, invScheduledInput(i, r));
          if (s.phase !== 'playing') break;
        }
        return s;
      };
      const a = runOnce();
      const b = runOnce();
      expect(invSnapshot(a), `seed ${seed} diverged`).toBe(invSnapshot(b));
    }
  });

  it('determinism holds across divergent dt (clamped/negative) and sticky inputs', () => {
    const seed = 777;
    const runOnce = (): GameState => {
      const s = createRunState(seed);
      const r = invPrng(0xc0ffee);
      for (let i = 0; i < 600; i++) {
        // Odd dt sequence: zeros, negatives and over-MAX steps all clamp
        // deterministically inside stepGame.
        const dt = i % 7 === 0 ? 0 : i % 11 === 0 ? -0.5 : i % 13 === 0 ? 0.5 : FIXED_DT;
        stepGame(s, dt, invScheduledInput(i, r));
        if (s.phase !== 'playing') break;
      }
      return s;
    };
    expect(invSnapshot(runOnce())).toBe(invSnapshot(runOnce()));
  });

  it('different seeds produce different worlds', () => {
    const worlds = SEEDS.map((seed) => {
      const s = createRunState(seed);
      const r = invPrng(seed ^ 0xbeef);
      for (let i = 0; i < 300; i++) {
        stepGame(s, FIXED_DT, invScheduledInput(i, r));
        if (s.phase !== 'playing') break;
      }
      return invSnapshot(s);
    });
    const unique = new Set(worlds);
    expect(unique.size, 'all seeds produced identical worlds').toBe(worlds.length);
  });
});

/* ------------------------------------------------------------------ */
/*  2/3. Long god-mode fuzz: state sanity + no runaway spawn           */
/* ------------------------------------------------------------------ */

describe('god-mode long fuzz invariants', () => {
  it('every step keeps state sane over 8 seeds x 20s of input bursts', () => {
    const seeds = [11, 22, 33, 44, 55, 66, 77, 88];
    for (const seed of seeds) {
      const s = createRunState(seed);
      setGodMode(s, true);
      const r = invPrng(seed * 7 + 1);
      const bad: string[] = [];
      const steps = Math.round(20 / FIXED_DT);
      for (let i = 0; i < steps; i++) {
        stepGame(s, FIXED_DT, invScheduledInput(i, r));
        if (s.phase !== 'playing') {
          bad.push(`seed ${seed}: run ended unexpectedly in god mode at step ${i}`);
          break;
        }
        invCheckStateSanity(s, `god-fuzz seed ${seed} step ${i}`, bad);
      }
      expect(bad, `god-fuzz seed ${seed}`).toEqual([]);
    }
  });

  it('god-mode fuzz keeps entities bounded and projectiles within lifetime', () => {
    // Same drive as above but aggregated: max counts observed stay bounded.
    let maxEntities = 0;
    let maxProjectiles = 0;
    const bad: string[] = [];
    for (const seed of [7, 8, 9]) {
      const s = createRunState(seed);
      setGodMode(s, true);
      const r = invPrng(seed);
      for (let i = 0; i < 1200; i++) {
        stepGame(s, FIXED_DT, invScheduledInput(i, r));
        maxEntities = Math.max(maxEntities, s.entities.length);
        maxProjectiles = Math.max(maxProjectiles, s.projectiles.length);
        for (const e of s.entities) {
          if (!(Number.isFinite(e.radius) && e.radius > 0) && bad.length < 24) {
            bad.push(`seed ${seed} step ${i}: bad entity radius`);
          }
        }
        for (const pr of s.projectiles) {
          if (pr.age > pr.life + 1e-6 && bad.length < 24) {
            bad.push(`seed ${seed} step ${i}: projectile outlived life`);
          }
        }
      }
    }
    expect(maxEntities, `runaway entity spawn (${maxEntities})`).toBeLessThan(200);
    expect(maxProjectiles, `runaway projectile spawn (${maxProjectiles})`).toBeLessThan(200);
    expect(bad).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/*  4. Pause / title / gameover no-op semantics                        */
/* ------------------------------------------------------------------ */

describe('phase no-op semantics', () => {
  it('paused state does not advance and does not clear events; resume works', () => {
    const s = createRunState(5);
    setGodMode(s, true); // keep the run alive regardless of collision luck
    for (let i = 0; i < 120; i++) stepGame(s, FIXED_DT, invScheduledInput(i, invPrng(5)));
    expect(s.phase).toBe('playing');

    expect(togglePause(s)).toBe('paused');
    const before = invSnapshot(s);
    const eventsBefore = s.events.length;
    for (let i = 0; i < 30; i++) stepGame(s, FIXED_DT, invInput({ flapPressed: true, firePressed: true }));
    expect(invSnapshot(s), 'paused state advanced').toBe(before);
    expect(s.events.length, 'paused step cleared events').toBe(eventsBefore);

    expect(togglePause(s)).toBe('playing');
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.phase).toBe('playing');
    expect(s.time, 'resume did not advance time').toBeGreaterThan(0);
  });

  it('title phase is inert: steps, pause toggle and forceGameOver are no-ops', () => {
    const s = createInitialState(3);
    expect(s.phase).toBe('title');
    const before = invSnapshot(s);
    for (let i = 0; i < 30; i++) stepGame(s, FIXED_DT, invInput({ flapPressed: true, boostHeld: true }));
    expect(invSnapshot(s), 'title state advanced').toBe(before);
    expect(togglePause(s)).toBe('title');
    forceGameOver(s);
    expect(invSnapshot(s), 'title forceGameOver was not a no-op').toBe(before);
  });

  it('gameover state is inert and preserves final events; stepGame after gameover no-ops', () => {
    const s = createRunState(6);
    setGodMode(s, true);
    for (let i = 0; i < 60; i++) stepGame(s, FIXED_DT, EMPTY_INPUT);
    forceGameOver(s);
    expect(s.phase).toBe('gameover');
    expect(s.player.feathers).toBe(0);
    const eventsAfterEnd = s.events.length;
    expect(eventsAfterEnd, 'final events were dropped').toBeGreaterThan(0);

    const before = invSnapshot(s);
    for (let i = 0; i < 30; i++) stepGame(s, FIXED_DT, invInput({ flapPressed: true, firePressed: true }));
    expect(invSnapshot(s), 'gameover state advanced').toBe(before);
    expect(s.events.length).toBe(eventsAfterEnd);
    expect(togglePause(s)).toBe('gameover');
  });
});

/* ------------------------------------------------------------------ */
/*  5. Randomized normal-mode fuzz                                     */
/* ------------------------------------------------------------------ */

describe('normal-mode fuzz', () => {
  it('runs may end but stats stay consistent across 20 seeds', () => {
    for (let seed = 200; seed < 220; seed++) {
      const s = createRunState(seed);
      const r = invPrng(seed);
      const bad: string[] = [];
      let prevHits = 0;
      let prevDistance = 0;
      let prevTime = 0;
      const cap = Math.round(30 / FIXED_DT);
      for (let i = 0; i < cap; i++) {
        const wasPlaying = s.phase === 'playing';
        stepGame(s, FIXED_DT, invFuzzInput(r));

        // Monotonic counters.
        if (s.stats.hitsTaken < prevHits) bad.push(`seed ${seed}: hitsTaken decreased`);
        if (s.distance < prevDistance) bad.push(`seed ${seed}: distance decreased`);
        if (s.time < prevTime) bad.push(`seed ${seed}: time decreased`);
        prevHits = s.stats.hitsTaken;
        prevDistance = s.distance;
        prevTime = s.time;

        // Feathers never below 0; hitting 0 must end the run.
        if (s.player.feathers < 0) bad.push(`seed ${seed}: feathers negative`);
        if (s.player.feathers <= 0 && s.phase !== 'gameover') {
          bad.push(`seed ${seed}: feathers 0 but phase ${s.phase}`);
        }

        // Events during a playing step only carry known types.
        if (wasPlaying) {
          for (const ev of s.events) {
            if (!INV_EVENT_TYPES.has(ev.type) && bad.length < 24) {
              bad.push(`seed ${seed}: unknown event ${ev.type}`);
            }
          }
        }

        if (s.phase === 'gameover') break;
      }

      // Summary mirrors state; post-gameover stepping is a no-op.
      const summary = summarizeRun(s);
      if (summary.score !== s.score) bad.push(`seed ${seed}: summary score mismatch`);
      if (summary.distance !== Math.floor(s.distance)) bad.push(`seed ${seed}: summary distance mismatch`);
      if (summary.fishCollected !== s.stats.fishCollected) bad.push(`seed ${seed}: summary fish mismatch`);
      if (summary.shieldsCollected !== s.stats.shieldsCollected) bad.push(`seed ${seed}: summary shields mismatch`);
      if (summary.time !== s.time) bad.push(`seed ${seed}: summary time mismatch`);

      if (s.phase === 'gameover') {
        const dead = invSnapshot(s);
        stepGame(s, FIXED_DT, invFuzzInput(r));
        stepGame(s, FIXED_DT, invFuzzInput(r));
        if (invSnapshot(s) !== dead) bad.push(`seed ${seed}: step after gameover mutated state`);
      }

      expect(bad, `normal-fuzz seed ${seed}`).toEqual([]);
    }
  });
});

/* ------------------------------------------------------------------ */
/*  6. Pure helper properties                                          */
/* ------------------------------------------------------------------ */

describe('pure helpers', () => {
  it('comboMultiplier is >= 1, non-decreasing and capped', () => {
    let prev = -Infinity;
    for (let c = 0; c <= 200; c++) {
      const m = comboMultiplier(c);
      expect(m, `multiplier(${c}) < 1`).toBeGreaterThanOrEqual(1);
      expect(m, `multiplier(${c}) not non-decreasing`).toBeGreaterThanOrEqual(prev);
      expect(m, `multiplier(${c}) above cap`).toBeLessThanOrEqual(MAX_MULTIPLIER);
      prev = m;
    }
    expect(comboMultiplier(0)).toBe(1);
    expect(comboMultiplier(-5)).toBe(1);
    expect(comboMultiplier(1e9)).toBe(MAX_MULTIPLIER);
  });

  it('baseSpeedAt is monotonic and bounded in a sane band', () => {
    let prev = -Infinity;
    for (let d = 0; d <= 20000; d += 250) {
      const v = baseSpeedAt(d);
      expect(Number.isFinite(v), `baseSpeedAt(${d}) not finite`).toBe(true);
      expect(v, `baseSpeedAt(${d}) not non-decreasing`).toBeGreaterThanOrEqual(prev);
      expect(v, `baseSpeedAt(${d}) below sane floor`).toBeGreaterThan(10);
      expect(v, `baseSpeedAt(${d}) above sane cap`).toBeLessThan(40);
      prev = v;
    }
    expect(baseSpeedAt(-100)).toBe(baseSpeedAt(0));
    expect(baseSpeedAt(Number.NaN)).toBe(baseSpeedAt(0));
  });

  it('sectorIndexFor honours SECTOR_LENGTH boundaries', () => {
    expect(sectorIndexFor(0)).toBe(0);
    expect(sectorIndexFor(-100)).toBe(0);
    expect(sectorIndexFor(Number.NaN)).toBe(0);
    expect(sectorIndexFor(SECTOR_LENGTH - 0.001)).toBe(0);
    expect(sectorIndexFor(SECTOR_LENGTH)).toBe(1);
    expect(sectorIndexFor(SECTOR_LENGTH * 3 + 1)).toBe(3);
    expect(sectorIndexFor(SECTOR_LENGTH * 1000)).toBe(1000);
  });

  it('paletteForSector cycles safely for negative and huge indices', () => {
    expect(PALETTES.length).toBeGreaterThan(0);
    for (const idx of [-1000, -1, 0, 1, PALETTES.length - 1, PALETTES.length,
      PALETTES.length * 7 + 3, 1e9, Number.NaN]) {
      const pal = paletteForSector(idx);
      expect(PALETTES, `paletteForSector(${idx}) not in PALETTES`).toContain(pal);
      expect(pal.id, `paletteForSector(${idx}) missing id`).toBeTruthy();
    }
    // Cycling: index n and n + k*len look identical.
    expect(paletteForSector(2)).toBe(paletteForSector(2 + PALETTES.length));
  });

  it('entity kind predicates return booleans and classify current kinds sanely', () => {
    for (const k of KNOWN_KINDS) {
      expect(typeof isPickup(k), `isPickup(${k}) not boolean`).toBe('boolean');
      expect(typeof isHazard(k), `isHazard(${k}) not boolean`).toBe('boolean');
      expect(typeof isTerrain(k), `isTerrain(${k}) not boolean`).toBe('boolean');
      expect(typeof isBreakable(k), `isBreakable(${k}) not boolean`).toBe('boolean');
      // Current taxonomy: every kind is exactly one of pickup/hazard/terrain.
      const classes = [isPickup(k), isHazard(k), isTerrain(k)].filter(Boolean).length;
      expect(classes, `kind ${k} must belong to exactly one taxonomy bucket`).toBe(1);
    }
    expect(isTerrain('platform')).toBe(true);
    expect(isHazard('platform')).toBe(false);
    expect(isPickup('platform')).toBe(false);
    expect(isHazard('sweeper')).toBe(true);
    expect(isBreakable('sweeper')).toBe(true);
    expect(isBreakable('fish')).toBe(false);
    expect(isBreakable('mine')).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/*  7. RNG purity / re-seeding                                         */
/* ------------------------------------------------------------------ */

describe('rng purity', () => {
  it('startRun(seed) after divergent inputs reproduces a fresh run exactly', () => {
    const seed = 4242;
    const prefixSteps = 200;

    // Reference: fresh run driven by prefix A.
    const ref = createRunState(seed);
    const rA = invPrng(1);
    for (let i = 0; i < prefixSteps; i++) stepGame(ref, FIXED_DT, invScheduledInput(i, rA));

    // Contaminated run: same seed, different inputs, then re-seed.
    const contaminated = createRunState(seed);
    const rB = invPrng(2);
    for (let i = 0; i < prefixSteps; i++) stepGame(contaminated, FIXED_DT, invFuzzInput(rB));
    startRun(contaminated, seed);
    expect(invSnapshot(contaminated), 'startRun did not reset to a fresh run').toBe(
      invSnapshot(createRunState(seed)),
    );

    // Replay the same prefix on the re-seeded state: must match the reference.
    const rC = invPrng(1);
    for (let i = 0; i < prefixSteps; i++) stepGame(contaminated, FIXED_DT, invScheduledInput(i, rC));
    expect(invSnapshot(contaminated), 're-seeded replay diverged from fresh run').toBe(invSnapshot(ref));
  });

  it('rngState stays a finite uint32 across steps and re-seeds', () => {
    const s = createRunState(31337);
    const check = (where: string) => {
      expect(Number.isInteger(s.rngState), `${where}: rngState not integer`).toBe(true);
      expect(s.rngState >= 0 && s.rngState <= 0xffffffff, `${where}: rngState out of uint32`).toBe(true);
    };
    check('initial');
    for (let i = 0; i < 300; i++) {
      stepGame(s, FIXED_DT, invScheduledInput(i, invPrng(i)));
      check(`step ${i}`);
    }
    startRun(s, -999); // negative seeds must normalize safely
    check('after startRun(-999)');
    expect(s.rngState).toBe(s.seed);
  });
});

/* ------------------------------------------------------------------ */
/*  Cross-cutting: summary and sector progression under fuzz           */
/* ------------------------------------------------------------------ */

describe('cross-cutting invariants', () => {
  it('sector tracking matches distance over a long god-mode run', () => {
    const s = createRunState(909);
    setGodMode(s, true);
    const r = invPrng(909);
    const bad: string[] = [];
    let prevSector = 0;
    for (let i = 0; i < 2400; i++) {
      stepGame(s, FIXED_DT, invScheduledInput(i, r));
      // Sector never regresses and always matches the odometer.
      if (s.sector < prevSector && bad.length < 24) bad.push(`step ${i}: sector regressed`);
      if (sectorIndexFor(s.distance) !== s.sector && bad.length < 24) {
        bad.push(`step ${i}: sector != sectorIndexFor(distance)`);
      }
      prevSector = s.sector;
    }
    expect(bad).toEqual([]);
    expect(s.sector, 'long run never reached sector 1').toBeGreaterThanOrEqual(1);
  });

  it('summarizeRun always mirrors current state, mid-run and post-gameover', () => {
    const s = createRunState(555);
    setGodMode(s, true);
    for (let i = 0; i < 600; i++) stepGame(s, FIXED_DT, invScheduledInput(i, invPrng(555)));
    let sum = summarizeRun(s);
    expect(sum.score).toBe(s.score);
    expect(sum.sector).toBe(s.sector);
    expect(sum.bestCombo).toBe(s.combo.bestCount);
    expect(sum.bestMultiplier).toBe(s.combo.bestMultiplier);

    forceGameOver(s);
    sum = summarizeRun(s);
    expect(sum.score).toBe(s.score);
    expect(sum.distance).toBe(Math.floor(s.distance));
  });
});