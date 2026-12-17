import { describe, expect, it } from 'vitest';
import {
  BOOST_DRAIN,
  BOOST_FACTOR,
  CAW_OFFSET_Y,
  COMBO_STEP,
  COMBO_WINDOW,
  FEATHERS_MAX,
  FIXED_DT,
  INVULN_TIME,
  MAX_HEIGHT,
  JUMP_VY,
  MAX_MULTIPLIER,
  PLAYER_CENTER_Y,
  PLAYER_HIT_RADIUS,
  PLAYER_X,
  SPAWN_X,
  SHIELDS_MAX,
  baseSpeedAt,
  comboMultiplier,
  createInitialState,
  createRunState,
  currentPalette,
  distanceToNextSector,
  forceGameOver,
  isBreakable,
  isHazard,
  isPickup,
  setGodMode,
  startRun,
  stepGame,
  summarizeRun,
  togglePause,
} from './simulation';
import { PALETTES, SECTOR_LENGTH, paletteForSector, sectorIndexFor, sectorNumberFor } from './palettes';
import type { Entity, EntityKind, GameInput, GameState } from './types';
import { EMPTY_INPUT } from './types';

/* ------------------------------------------------------------------ */
/*  Test helpers                                                       */
/* ------------------------------------------------------------------ */

function quietRun(seed = 1234): GameState {
  const s = createRunState(seed);
  s.nextSpawnAt = Number.MAX_SAFE_INTEGER;
  return s;
}

let entityCounter = 1;
function makeEntity(kind: EntityKind, x: number, y: number, overrides: Partial<Entity> = {}): Entity {
  return {
    id: 900000 + entityCounter++,
    kind,
    x,
    y,
    baseY: y,
    vx: 0,
    bobAmp: 0,
    bobFreq: 1,
    phase: 0,
    age: 0,
    radius: kind === 'fish' ? 0.38 : kind === 'stardust' ? 0.3 : kind === 'shield' ? 0.52 : kind === 'asteroid' ? 0.82 : kind === 'mine' ? 0.58 : kind === 'drone' ? 0.6 : 0.92,
    alive: true,
    hp: 1,
    rot: 0.5,
    seed: 0.5,
    ...overrides,
  };
}

/** Put a test entity at a world offset from the player (dx ahead, dy relative to player's centre). */
function placeAtPlayer(s: GameState, kind: EntityKind, dx: number, dy: number, overrides: Partial<Entity> = {}): Entity {
  const cy = s.player.y + PLAYER_CENTER_Y;
  const x = PLAYER_X + dx;
  const y = kind === 'asteroid' || kind === 'crystal' ? overrides.baseY ?? (kind === 'asteroid' ? 0.72 : 1.28) : cy + dy;
  const e = makeEntity(kind, x, y, { ...overrides, baseY: (overrides.baseY ?? y) });
  s.entities.push(e);
  return e;
}

function pressFlap(): GameInput {
  return { ...EMPTY_INPUT, flapHeld: true, flapPressed: true };
}

function stepN(s: GameState, n: number, input: GameInput = EMPTY_INPUT): void {
  for (let i = 0; i < n; i++) stepGame(s, FIXED_DT, input);
}

function runWithBot(s: GameState, seconds: number, opts: { fire?: boolean; boost?: boolean } = {}): void {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps && s.phase === 'playing'; i++) {
    const input: GameInput = { ...EMPTY_INPUT };
    const p = s.player;
    const speed = Math.max(1, s.speed);
    if (p.grounded) {
      for (const e of s.entities) {
        if (!e.alive || !isHazard(e.kind)) continue;
        if (e.kind !== 'asteroid' && e.kind !== 'crystal') continue;
        const dx = e.x - PLAYER_X;
        const timeToReach = dx / speed;
        // Jump ~0.36s before a ground-level hazard reaches the bike.
        if (timeToReach > 0.01 && timeToReach < 0.365 && e.baseY < 2.3) {
          input.flapHeld = true;
          input.flapPressed = true;
          break;
        }
      }
    }
    if (opts.fire && p.fireCooldown <= 0) {
      const shotY = p.y + CAW_OFFSET_Y;
      for (const e of s.entities) {
        if (!e.alive || !isBreakable(e.kind)) continue;
        const dx = e.x - PLAYER_X;
        if (dx < 0.8 || dx > 7.5) continue;
        if (Math.abs(e.y - shotY) <= e.radius + 0.27 + 0.05) {
          input.firePressed = true;
          break;
        }
      }
    }
    if (opts.boost && p.boostEnergy > 20) input.boostHeld = true;
    stepGame(s, FIXED_DT, input);
  }
}

/* ------------------------------------------------------------------ */
/*  Pure helpers                                                       */
/* ------------------------------------------------------------------ */

describe('pure tuning helpers', () => {
  it('classifies entity kinds', () => {
    for (const k of ['fish', 'stardust', 'shield'] as const) expect(isPickup(k)).toBe(true);
    for (const k of ['asteroid', 'mine', 'drone', 'crystal'] as const) {
      expect(isHazard(k)).toBe(true);
      expect(isPickup(k)).toBe(false);
    }
    expect(isBreakable('mine')).toBe(true);
    expect(isBreakable('drone')).toBe(true);
    expect(isBreakable('crystal')).toBe(true);
    expect(isBreakable('asteroid')).toBe(false);
    expect(isBreakable('fish')).toBe(false);
  });

  it('combo multiplier steps every 4 and caps at 9x', () => {
    expect(comboMultiplier(0)).toBe(1);
    expect(comboMultiplier(3)).toBe(1);
    expect(comboMultiplier(4)).toBe(2);
    expect(comboMultiplier(8)).toBe(3);
    expect(comboMultiplier(COMBO_STEP * 8)).toBe(9);
    expect(comboMultiplier(9999)).toBe(MAX_MULTIPLIER);
  });

  it('speed ramps up smoothly and stays bounded', () => {
    expect(baseSpeedAt(-10)).toBe(baseSpeedAt(0));
    expect(baseSpeedAt(0)).toBeCloseTo(15.5, 5);
    expect(baseSpeedAt(360)).toBeGreaterThan(18.5);
    expect(baseSpeedAt(2000)).toBeGreaterThan(25);
    expect(baseSpeedAt(1e9)).toBeLessThanOrEqual(27.01);
    for (let d = 0; d < 5000; d += 100) {
      expect(baseSpeedAt(d + 100)).toBeGreaterThanOrEqual(baseSpeedAt(d));
    }
  });

  it('palettes cycle and sector names are stable', () => {
    expect(PALETTES.length).toBeGreaterThanOrEqual(5);
    expect(paletteForSector(0).id).toBe('nebula-gardens');
    expect(paletteForSector(PALETTES.length).id).toBe(PALETTES[0].id);
    expect(paletteForSector(-3).id).toBe(PALETTES[0].id);
    expect(sectorIndexFor(-5)).toBe(0);
    expect(sectorIndexFor(SECTOR_LENGTH * 2 + 1)).toBe(2);
    expect(sectorNumberFor(PALETTES.length)).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/*  Lifecycle                                                          */
/* ------------------------------------------------------------------ */

describe('run lifecycle', () => {
  it('starts on title and does not simulate until a run starts', () => {
    const s = createInitialState(7);
    expect(s.phase).toBe('title');
    const before = JSON.stringify(s);
    stepGame(s, FIXED_DT, pressFlap());
    expect(JSON.stringify(s)).toBe(before);
    expect(s.phase).toBe('title');
  });

  it('startRun resets all mutable state and begins in playing phase', () => {
    const s = createRunState(42);
    s.player.feathers = 1;
    s.player.shields = 2;
    s.distance = 999;
    s.bonusScore = 5000;
    s.entities.push(makeEntity('fish', 0, 0));
    startRun(s, 42);
    expect(s.phase).toBe('playing');
    expect(s.distance).toBe(0);
    expect(s.score).toBe(0);
    expect(s.bonusScore).toBe(0);
    expect(s.player.feathers).toBe(FEATHERS_MAX);
    expect(s.player.shields).toBe(0);
    expect(s.player.y).toBe(0);
    expect(s.player.grounded).toBe(true);
    expect(s.entities).toHaveLength(0);
    expect(s.projectiles).toHaveLength(0);
    expect(s.combo.count).toBe(0);
    expect(s.sector).toBe(0);
    expect(s.seed).toBe(42);
  });

  it('startRun without a seed reuses the previous seed', () => {
    const s = createRunState(987);
    startRun(s);
    expect(s.seed).toBe(987);
  });

  it('pauses and resumes only from valid phases', () => {
    const s = createRunState(1);
    expect(togglePause(s)).toBe('paused');
    const snapshot = JSON.stringify(s);
    stepGame(s, FIXED_DT, { ...EMPTY_INPUT, boostHeld: true, flapPressed: true });
    expect(JSON.stringify(s)).toBe(snapshot);
    expect(togglePause(s)).toBe('playing');
    expect(togglePause(s)).toBe('paused');
    s.phase = 'gameover';
    expect(togglePause(s)).toBe('gameover');
  });
});

/* ------------------------------------------------------------------ */
/*  Physics                                                            */
/* ------------------------------------------------------------------ */

describe('player physics', () => {
  it('jumps with a satisfying arc and lands cleanly', () => {
    const s = quietRun();
    stepGame(s, FIXED_DT, pressFlap());
    expect(s.player.grounded).toBe(false);
    expect(s.player.vy).toBeGreaterThan(0);
    expect(s.events.some((e) => e.type === 'jump')).toBe(true);

    let peak = 0;
    let frames = 1;
    let landed = false;
    for (let i = 0; i < 200; i++) {
      stepGame(s, FIXED_DT, EMPTY_INPUT);
      frames++;
      peak = Math.max(peak, s.player.y);
      if (s.player.grounded) {
        landed = true;
        break;
      }
    }
    expect(landed).toBe(true);
    const expectedPeak = (JUMP_VY * JUMP_VY) / (2 * 33);
    expect(peak).toBeGreaterThan(expectedPeak * 0.9);
    expect(peak).toBeLessThan(expectedPeak * 1.1 + 0.25);
    expect(frames * FIXED_DT).toBeGreaterThan(0.72);
    expect(frames * FIXED_DT).toBeLessThan(0.95);
    expect(s.player.y).toBe(0);
    expect(s.player.vy).toBe(0);
    expect(s.player.grounded).toBe(true);
  });

  it('holding flap thrusts upward, drains wing energy, and can reach the ceiling', () => {
    const s = quietRun();
    stepGame(s, FIXED_DT, pressFlap());
    const energyAfterTap = s.player.wingEnergy;
    stepN(s, 90, { ...EMPTY_INPUT, flapHeld: true });
    expect(s.player.y).toBeGreaterThan(3.5);
    expect(s.player.wingEnergy).toBeLessThan(energyAfterTap - 30);
    stepN(s, 120, { ...EMPTY_INPUT, flapHeld: true });
    expect(s.player.y).toBeLessThanOrEqual(MAX_HEIGHT + 1e-9);
    expect(s.player.wingEnergy).toBe(0);
    // Exhausted wings can no longer hover: gravity pulls the rider back down.
    stepN(s, 240, { ...EMPTY_INPUT, flapHeld: true });
    expect(s.player.grounded).toBe(true);
    expect(s.player.wingEnergy).toBeGreaterThan(30);
  });

  it('wing energy fully recharges while grounded', () => {
    const s = quietRun();
    s.player.wingEnergy = 5;
    stepN(s, 180);
    expect(s.player.wingEnergy).toBe(100);
  });

  it('a second press in the air emits a flap but cannot ground-jump', () => {
    const s = quietRun();
    stepGame(s, FIXED_DT, pressFlap());
    stepN(s, 10);
    stepGame(s, FIXED_DT, pressFlap());
    expect(s.events.some((e) => e.type === 'flap')).toBe(true);
    expect(s.player.vy).toBeGreaterThan(0);
  });

  it('diving makes the rider fall faster and land sooner', () => {
    const normal = quietRun();
    const diver = quietRun();
    stepGame(normal, FIXED_DT, pressFlap());
    stepGame(diver, FIXED_DT, pressFlap());
    let normalFrames = 1;
    let diveFrames = 1;
    for (let i = 0; i < 200; i++) {
      stepGame(normal, FIXED_DT, EMPTY_INPUT);
      normalFrames++;
      if (normal.player.grounded && normalFrames > 2) break;
    }
    for (let i = 0; i < 200; i++) {
      stepGame(diver, FIXED_DT, { ...EMPTY_INPUT, diveHeld: true });
      diveFrames++;
      if (diver.player.grounded && diveFrames > 2) break;
    }
    expect(diveFrames).toBeLessThan(normalFrames);
    expect(diver.player.grounded).toBe(true);
  });

  it('lands with a land event and an impact value', () => {
    const s = quietRun();
    stepGame(s, FIXED_DT, pressFlap());
    let sawLand = null;
    for (let i = 0; i < 200 && !sawLand; i++) {
      stepGame(s, FIXED_DT, EMPTY_INPUT);
      sawLand = s.events.find((e) => e.type === 'land') ?? null;
    }
    expect(sawLand).not.toBeNull();
    expect(sawLand!.value).toBeGreaterThan(0);
  });
});

/* ------------------------------------------------------------------ */
/*  Movement, distance, score                                          */
/* ------------------------------------------------------------------ */

describe('auto-scroll and score', () => {
  it('advances at normal speed and accrues 10 points per metre', () => {
    const s = quietRun();
    stepN(s, 60);
    expect(s.distance).toBeGreaterThan(15.3);
    expect(s.distance).toBeLessThan(16.2);
    expect(s.score).toBe(Math.floor(s.distance * 10));
    expect(s.bonusScore).toBe(0);
    expect(s.time).toBeCloseTo(1, 5);
  });

  it('ignores non-positive and oversized dt safely', () => {
    const s = quietRun();
    stepGame(s, 0);
    stepGame(s, -1);
    expect(s.distance).toBe(0);
    stepGame(s, 10);
    // dt is clamped to MAX_STEP so one call can never tunnel through hazards.
    expect(s.distance).toBeGreaterThan(0.5);
    expect(s.distance).toBeLessThan(2.5);
  });

  it('boost accelerates the ride, drains energy, then recharges after release', () => {
    const s = quietRun();
    const base = baseSpeedAt(0);
    let started = false;
    for (let i = 0; i < 60; i++) {
      stepGame(s, FIXED_DT, { ...EMPTY_INPUT, boostHeld: true });
      if (s.events.some((e) => e.type === 'boostStart')) started = true;
    }
    expect(started).toBe(true);
    expect(s.player.boosting).toBe(true);
    expect(s.speed).toBeGreaterThan(base * BOOST_FACTOR * 0.88);
    expect(s.player.boostEnergy).toBeLessThan(55 - BOOST_DRAIN + 3);
    expect(s.entities.length).toBe(0);

    const energyAtRelease = s.player.boostEnergy;
    stepN(s, 60);
    expect(s.player.boosting).toBe(false);
    expect(s.player.boostEnergy).toBeGreaterThan(energyAtRelease);
    // Speed eases back toward the normal cruise speed for the new distance.
    expect(s.speed).toBeLessThan(baseSpeedAt(s.distance) * BOOST_FACTOR * 0.9);
  });

  it('boost cannot start with less than 8 energy and stops when depleted', () => {
    const low = quietRun();
    low.player.boostEnergy = 4;
    stepN(low, 10, { ...EMPTY_INPUT, boostHeld: true });
    expect(low.player.boosting).toBe(false);

    const s = quietRun();
    s.player.boostEnergy = 10;
    let stopped = false;
    for (let i = 0; i < 60; i++) {
      stepGame(s, FIXED_DT, { ...EMPTY_INPUT, boostHeld: true });
      if (s.events.some((e) => e.type === 'boostStop')) stopped = true;
    }
    expect(stopped).toBe(true);
    expect(s.player.boosting).toBe(false);
    expect(s.player.boostEnergy).toBeLessThan(6);
  });

  it('fires caw shots with a cooldown', () => {
    const s = quietRun();
    stepGame(s, FIXED_DT, { ...EMPTY_INPUT, firePressed: true });
    expect(s.projectiles).toHaveLength(1);
    expect(s.projectiles[0].kind).toBe('caw');
    expect(s.projectiles[0].y).toBeCloseTo(CAW_OFFSET_Y, 5);
    expect(s.events.some((e) => e.type === 'fire')).toBe(true);

    stepGame(s, FIXED_DT, { ...EMPTY_INPUT, firePressed: true });
    expect(s.projectiles).toHaveLength(1); // still cooling down

    stepN(s, 15, EMPTY_INPUT); // cooldown elapsed, first shot still flying or expired
    stepGame(s, FIXED_DT, { ...EMPTY_INPUT, firePressed: true });
    // The first shot may still be alive; either way a second id must exist.
    const ids = new Set(s.projectiles.map((p) => p.id));
    expect(ids.size).toBeGreaterThanOrEqual(1);
    expect(s.player.fireCooldown).toBeGreaterThan(0);
    // After a fresh full cooldown the projectile count clearly reflects two shots if the first lives.
    const fresh = quietRun();
    stepGame(fresh, FIXED_DT, { ...EMPTY_INPUT, firePressed: true });
    stepN(fresh, 13, EMPTY_INPUT);
    stepGame(fresh, FIXED_DT, { ...EMPTY_INPUT, firePressed: true });
    expect(fresh.projectiles.length).toBe(2);
  });
});

/* ------------------------------------------------------------------ */
/*  Pickups & combo                                                    */
/* ------------------------------------------------------------------ */

describe('pickups and combo', () => {
  it('collects fish, growing the combo and applying the multiplier', () => {
    const s = quietRun();
    const baseY = s.player.y + PLAYER_CENTER_Y;
    for (let i = 1; i <= 5; i++) {
      const fish = makeEntity('fish', PLAYER_X, baseY);
      s.entities.push(fish);
      const before = s.bonusScore;
      stepGame(s, FIXED_DT, EMPTY_INPUT);
      expect(fish.alive).toBe(false);
      const expectedPoints = 100 * comboMultiplier(i);
      expect(s.bonusScore - before).toBe(expectedPoints);
      expect(s.combo.count).toBe(i);
      expect(s.combo.multiplier).toBe(comboMultiplier(i));
      const ev = s.events.find((e) => e.type === 'pickup');
      expect(ev).toBeDefined();
      expect(ev!.value).toBe(expectedPoints);
    }
    expect(s.combo.count).toBe(5);
    expect(s.combo.multiplier).toBe(2);
    expect(s.bonusScore).toBe(700);
    expect(s.stats.fishCollected).toBe(5);
    expect(s.combo.bestCount).toBe(5);
    expect(s.combo.bestMultiplier).toBe(2);
    expect(s.score).toBe(Math.floor(s.distance * 10) + 700);
  });

  it('emits a combo event only when a multiplier tier is reached', () => {
    const s = quietRun();
    const y = s.player.y + PLAYER_CENTER_Y;
    for (let i = 1; i <= 8; i++) {
      s.entities.push(makeEntity('fish', PLAYER_X, y));
      stepGame(s, FIXED_DT, EMPTY_INPUT);
      const combos = s.events.filter((e) => e.type === 'combo');
      if (i === 4) {
        expect(combos).toHaveLength(1);
        expect(combos[0].multiplier).toBe(2);
      } else if (i === 8) {
        expect(combos).toHaveLength(1);
        expect(combos[0].multiplier).toBe(3);
      } else {
        expect(combos).toHaveLength(0);
      }
    }
  });

  it('combo drops after the window expires', () => {
    const s = quietRun();
    s.entities.push(makeEntity('fish', PLAYER_X, s.player.y + PLAYER_CENTER_Y));
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.combo.count).toBe(1);
    stepN(s, Math.ceil(COMBO_WINDOW / FIXED_DT) - 5);
    expect(s.combo.count).toBe(1);
    stepN(s, 12);
    expect(s.combo.count).toBe(0);
    expect(s.combo.multiplier).toBe(1);
    expect(s.combo.timer).toBe(0);
  });

  it('does not collect pickups outside the magnet radius', () => {
    const s = quietRun();
    const y = s.player.y + PLAYER_CENTER_Y;
    const reach = 0.38 + PLAYER_HIT_RADIUS + 0.16;
    s.entities.push(makeEntity('fish', PLAYER_X + reach + 0.9, y));
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.stats.fishCollected).toBe(0);
    expect(s.combo.count).toBe(0);
  });

  it('stardust awards points and refills boost energy without touching combo', () => {
    const s = quietRun();
    s.player.boostEnergy = 55;
    s.entities.push(makeEntity('stardust', PLAYER_X, s.player.y + PLAYER_CENTER_Y));
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.stats.stardustCollected).toBe(1);
    expect(s.bonusScore).toBe(25);
    expect(s.combo.count).toBe(0);
    expect(s.player.boostEnergy).toBeGreaterThan(55 + 12 - 0.5);
    expect(s.player.boostEnergy).toBeLessThanOrEqual(100);

    s.player.boostEnergy = 96;
    s.entities.push(makeEntity('stardust', PLAYER_X, s.player.y + PLAYER_CENTER_Y));
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.player.boostEnergy).toBe(100);
  });

  it('shields stack to the cap and convert into bonus points when full', () => {
    const s = quietRun();
    const y = s.player.y + PLAYER_CENTER_Y;
    for (let i = 1; i <= SHIELDS_MAX; i++) {
      s.entities.push(makeEntity('shield', PLAYER_X, y));
      stepGame(s, FIXED_DT, EMPTY_INPUT);
      expect(s.player.shields).toBe(i);
      expect(s.events.some((e) => e.type === 'shield')).toBe(true);
    }
    const bonusBefore = s.bonusScore;
    s.entities.push(makeEntity('shield', PLAYER_X, y));
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.player.shields).toBe(SHIELDS_MAX);
    expect(s.bonusScore).toBe(bonusBefore + 250);
    expect(s.events.some((e) => e.type === 'overshield')).toBe(true);
    expect(s.stats.shieldsCollected).toBe(SHIELDS_MAX);
  });
});

/* ------------------------------------------------------------------ */
/*  Combat & damage                                                    */
/* ------------------------------------------------------------------ */

describe('caw cannon and damage', () => {
  it('a caw shot destroys a breakable mine aligned with the shot line', () => {
    const s = quietRun();
    const shotY = s.player.y + CAW_OFFSET_Y;
    const mine = makeEntity('mine', PLAYER_X + 2.6, shotY);
    s.entities.push(mine);
    stepGame(s, FIXED_DT, { ...EMPTY_INPUT, firePressed: true });
    let destroyed = false;
    for (let i = 0; i < 12 && !destroyed; i++) {
      stepGame(s, FIXED_DT, EMPTY_INPUT);
      destroyed = s.events.some((e) => e.type === 'destroy');
    }
    expect(destroyed).toBe(true);
    expect(mine.alive).toBe(false);
    expect(s.stats.hazardsDestroyed).toBe(1);
    expect(s.bonusScore).toBe(150);
    expect(s.combo.count).toBe(1);
    expect(s.entities.some((e) => e === mine)).toBe(false);
    expect(s.projectiles).toHaveLength(0);
  });

  it('destroying at combo tier 4 applies the new multiplier', () => {
    const s = quietRun();
    s.combo.count = 3;
    s.combo.bestCount = 3;
    s.combo.timer = 2;
    s.entities.push(makeEntity('drone', PLAYER_X + 2.2, s.player.y + CAW_OFFSET_Y, { radius: 0.6 }));
    stepGame(s, FIXED_DT, { ...EMPTY_INPUT, firePressed: true });
    for (let i = 0; i < 10 && s.stats.hazardsDestroyed === 0; i++) stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.stats.hazardsDestroyed).toBe(1);
    // 200 base * 2 (new tier at count 4) = 400
    expect(s.bonusScore).toBe(400);
    expect(s.combo.count).toBe(4);
    expect(s.combo.multiplier).toBe(2);
    expect(s.combo.bestMultiplier).toBe(2);
  });

  it('shots clank off asteroids without destroying them or scoring', () => {
    const s = quietRun();
    const rock = makeEntity('asteroid', PLAYER_X + 2.2, 0.72, { radius: 0.82 });
    s.entities.push(rock);
    stepGame(s, FIXED_DT, { ...EMPTY_INPUT, firePressed: true });
    let clanked = s.events.some((e) => e.type === 'clank');
    for (let i = 0; i < 12 && !clanked; i++) {
      stepGame(s, FIXED_DT, EMPTY_INPUT);
      clanked = s.events.some((e) => e.type === 'clank');
    }
    expect(clanked).toBe(true);
    expect(rock.alive).toBe(true);
    expect(s.bonusScore).toBe(0);
    expect(s.stats.hazardsDestroyed).toBe(0);
    expect(s.projectiles).toHaveLength(0);
  });

  it('a hazard hit costs a feather, resets combo, grants i-frames, and emits hit', () => {
    const s = quietRun();
    s.combo.count = 9;
    s.combo.multiplier = 3;
    s.combo.timer = 2;
    const rock = placeAtPlayer(s, 'asteroid', 0, 0);
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.player.feathers).toBe(FEATHERS_MAX - 1);
    expect(s.player.invulnerable).toBeGreaterThan(1.2);
    expect(s.combo.count).toBe(0);
    expect(s.combo.multiplier).toBe(1);
    expect(s.stats.hitsTaken).toBe(1);
    expect(s.phase).toBe('playing');
    expect(s.events.some((e) => e.type === 'hit' && e.value === FEATHERS_MAX - 1)).toBe(true);

    // Invulnerability protects from the same overlapping hazard on following frames.
    rock.x = PLAYER_X;
    for (let i = 0; i < 20; i++) {
      rock.x = PLAYER_X;
      stepGame(s, FIXED_DT, EMPTY_INPUT);
    }
    expect(s.player.feathers).toBe(FEATHERS_MAX - 1);
    expect(s.stats.hitsTaken).toBe(1);
  });

  it('shields absorb one hit, shatter breakable hazards, and keep feathers intact', () => {
    const s = quietRun();
    s.player.shields = 1;
    const mine = placeAtPlayer(s, 'mine', 0, 0);
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.player.shields).toBe(0);
    expect(s.player.feathers).toBe(FEATHERS_MAX);
    expect(s.player.invulnerable).toBeGreaterThan(0);
    expect(mine.alive).toBe(false);
    expect(s.stats.hitsTaken).toBe(1);
    expect(s.events.some((e) => e.type === 'shieldBreak')).toBe(true);
    expect(s.events.some((e) => e.type === 'hit')).toBe(false);
  });

  it('shields leave asteroids intact but still prevent feather loss', () => {
    const s = quietRun();
    s.player.shields = 1;
    const rock = placeAtPlayer(s, 'asteroid', 0, 0);
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.player.shields).toBe(0);
    expect(s.player.feathers).toBe(FEATHERS_MAX);
    expect(rock.alive).toBe(true);
  });

  it('god mode ignores hazard collisions', () => {
    const s = quietRun();
    setGodMode(s, true);
    placeAtPlayer(s, 'asteroid', 0, 0);
    stepN(s, 30);
    expect(s.player.feathers).toBe(FEATHERS_MAX);
    expect(s.stats.hitsTaken).toBe(0);
    expect(s.phase).toBe('playing');
  });

  it('losing the last feather ends the run exactly once', () => {
    const s = quietRun();
    s.player.feathers = 1;
    s.player.invulnerable = 0;
    s.nextSpawnAt = 34;
    placeAtPlayer(s, 'asteroid', 0, 0);
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.phase).toBe('gameover');
    expect(s.player.feathers).toBe(0);
    expect(s.events.some((e) => e.type === 'gameover')).toBe(true);
    const summary = summarizeRun(s);
    expect(summary.score).toBe(s.score);
    const frozen = JSON.stringify(s);
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(JSON.stringify(s)).toBe(frozen);
    forceGameOver(s);
    expect(s.events.filter((e) => e.type === 'gameover')).toHaveLength(1);
  });

  it('forceGameOver ends an active run but does nothing from title', () => {
    const title = createInitialState(5);
    forceGameOver(title);
    expect(title.phase).toBe('title');
    const s = createRunState(5);
    forceGameOver(s);
    expect(s.phase).toBe('gameover');
    expect(s.player.feathers).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/*  Spawning, sectors, long-run survival                               */
/* ------------------------------------------------------------------ */

describe('procedural world', () => {
  it('opens with a friendly fish arc before the first hazard', () => {
    const s = createRunState(20260616);
    stepN(s, 140); // just past the first spawn at 34m
    expect(s.lastPattern).toBe('opening');
    expect(s.entities.length).toBeGreaterThan(0);
    expect(s.entities.every((e) => isPickup(e.kind))).toBe(true);
    expect(s.entities.some((e) => e.kind === 'fish')).toBe(true);
    expect(s.entities.some((e) => e.kind === 'stardust')).toBe(true);
  });

  it('produces hazards and pickups over time, with minimum spacing', () => {
    const s = createRunState(4242);
    setGodMode(s, true);
    const kinds = new Set<string>();
    const maxSeenX = SPAWN_X + 34; // furthest legitimate entity offset inside a pattern
    for (let i = 0; i < 60 * 60; i++) {
      stepGame(s, FIXED_DT, EMPTY_INPUT);
      for (const e of s.entities) {
        if (e.id >= 0 && !kinds.has(e.kind)) kinds.add(e.kind);
      }
      // Entities are removed once off-screen, so just sanity-check finite bounded coordinates.
      for (const e of s.entities) {
        expect(Number.isFinite(e.x)).toBe(true);
        expect(Number.isFinite(e.y)).toBe(true);
        expect(e.x).toBeLessThanOrEqual(maxSeenX);
        expect(e.y).toBeGreaterThanOrEqual(-0.2);
        expect(e.y).toBeLessThanOrEqual(6.5);
      }
      expect(s.entities.length).toBeLessThan(90);
    }
    for (const kind of ['fish', 'stardust', 'shield', 'asteroid', 'mine', 'drone', 'crystal', 'sweeper', 'platform']) {
      expect(kinds.has(kind), `expected to see ${kind} within 60s`).toBe(true);
    }
  });

  it('is fully deterministic for identical seed + input sequence', () => {
    const a = createRunState(777);
    const b = createRunState(777);
    for (const s of [a, b]) setGodMode(s, true);
    for (let i = 0; i < 1500; i++) {
      const input: GameInput = {
        ...EMPTY_INPUT,
        flapHeld: i % 97 < 8,
        flapPressed: i % 97 === 0,
        boostHeld: i % 400 > 300,
        firePressed: i % 31 === 0,
        diveHeld: i % 211 === 0,
      };
      stepGame(a, FIXED_DT, input);
      stepGame(b, FIXED_DT, input);
    }
    expect(a.phase).toBe('playing');
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('different seeds produce different worlds', () => {
    const a = createRunState(111);
    const b = createRunState(222);
    setGodMode(a, true);
    setGodMode(b, true);
    stepN(a, 900);
    stepN(b, 900);
    expect(JSON.stringify(a.entities)).not.toBe(JSON.stringify(b.entities));
  });

  it('enters the next sector at the boundary and emits one sector event', () => {
    const s = quietRun();
    s.distance = SECTOR_LENGTH - 0.15;
    s.nextSpawnAt = Number.MAX_SAFE_INTEGER;
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.sector).toBe(1);
    const events = s.events.filter((e) => e.type === 'sector');
    expect(events).toHaveLength(1);
    expect(events[0].sector).toBe(1);
    expect(currentPalette(s).id).toBe(paletteForSector(1).id);
    expect(distanceToNextSector(s)).toBeGreaterThan(0);
    expect(distanceToNextSector(s)).toBeLessThanOrEqual(SECTOR_LENGTH);
    // Same sector on the next step: no duplicate event.
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.events.some((e) => e.type === 'sector')).toBe(false);
  });

  it('palette sector cycles after the last palette while sector index keeps counting', () => {
    const s = quietRun();
    s.distance = SECTOR_LENGTH * PALETTES.length - 0.15;
    s.nextSpawnAt = Number.MAX_SAFE_INTEGER;
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.sector).toBe(PALETTES.length);
    expect(currentPalette(s).id).toBe(PALETTES[0].id);
  });

  it('autopilot can ride for 75 seconds through every sector and pattern without dying', () => {
    const s = createRunState(20260616);
    runWithBot(s, 75, { fire: true });
    expect(s.phase).toBe('playing');
    expect(s.player.feathers).toBe(FEATHERS_MAX);
    expect(s.stats.hitsTaken).toBe(0);
    expect(s.distance).toBeGreaterThan(1300);
    expect(s.sector).toBeGreaterThanOrEqual(3);
    expect(s.stats.fishCollected).toBeGreaterThan(0);
    expect(s.stats.hazardsDestroyed).toBeGreaterThan(0);
    expect(s.combo.bestCount).toBeGreaterThanOrEqual(4);
    expect(s.score).toBeGreaterThan(Math.floor(s.distance * 10));
    expect(s.time).toBeCloseTo(75, 1);
  });

  it('autopilot survives a boosted run too (spacing stays fair at higher speed)', () => {
    const s = createRunState(314159);
    runWithBot(s, 35, { fire: true, boost: true });
    expect(s.phase).toBe('playing');
    expect(s.player.feathers).toBe(FEATHERS_MAX);
    expect(s.stats.hitsTaken).toBe(0);
  });

  it('summarizeRun reports consistent totals', () => {
    const s = quietRun();
    s.entities.push(makeEntity('fish', PLAYER_X, s.player.y + PLAYER_CENTER_Y));
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    stepN(s, 120);
    const summary = summarizeRun(s);
    expect(summary.score).toBe(s.score);
    expect(summary.distance).toBe(Math.floor(s.distance));
    expect(summary.fishCollected).toBe(1);
    expect(summary.time).toBeCloseTo(s.time, 6);
    expect(summary.bestCombo).toBe(s.combo.bestCount);
  });
});
