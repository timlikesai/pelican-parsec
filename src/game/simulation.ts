import {
  SECTOR_LENGTH,
  paletteForSector,
  sectorIndexFor,
} from './palettes';
import { pickPatternFor, signaturePatternForSector, type PatternId } from './patterns';
import { normalizeSeed, rngNext, rngRange } from './rng';
import { EMPTY_INPUT } from './types';
import type {
  ComboState,
  Entity,
  EntityKind,
  GameInput,
  GamePhase,
  GameState,
  HazardKind,
  PlayerState,
  Projectile,
  RunStats,
  RunSummary,
  SimEvent,
  SimEventType,
  PickupKind,
  TerrainKind,
} from './types';

/* ------------------------------------------------------------------ */
/*  Tuning                                                             */
/* ------------------------------------------------------------------ */

export const PLAYER_X = -4.4;
export const PLAYER_CENTER_Y = 1.12;
export const PLAYER_HIT_RADIUS = 0.62;
export const PICKUP_MAGNET = 0.16;
export const SPAWN_X = 14.5;
export const DESPAWN_X = -12.5;
export const FIXED_DT = 1 / 60;
export const MAX_STEP = 0.05;

export const JUMP_VY = 13.4;
export const GRAVITY = 33.0;
export const FLAP_ACCEL = 64.0;
export const FLAP_DRAIN = 36.0;
export const FLAP_MAX_UP = 8.6;
export const WING_REGEN_GROUND = 42.0;
export const WING_REGEN_AIR = 9.0;
export const DIVE_ACCEL = 58.0;
export const MAX_FALL_SPEED = 25.0;
export const MAX_HEIGHT = 5.0;
export const WING_MAX = 100;
export const COYOTE_TIME = 0.1;
/** After a dive-off a skyway, ignore platform landings this long so a quick tap cannot re-snap. */
export const DROP_THROUGH_GRACE = 0.12;
export const DEFAULT_PLATFORM_WIDTH = 5.6;

export const FIRE_COOLDOWN = 0.22;
export const CAW_SPEED = 31;
export const CAW_OFFSET_Y = 1.55;
export const CAW_LIFE = 1.45;
export const CAW_RADIUS = 0.27;

export const FEATHERS_MAX = 3;
export const SHIELDS_MAX = 3;
export const INVULN_TIME = 1.65;
export const SHIELD_INVULN = 1.15;

export const BOOST_DRAIN = 27;
export const BOOST_REGEN = 2.2;
export const BOOST_FACTOR = 1.45;
export const BOOST_START_MIN = 8;

export const COMBO_WINDOW = 3.1;
export const COMBO_STEP = 4;
export const MAX_MULTIPLIER = 9;

export const SPAWN_START_DISTANCE = 34;
export const SCORE_PER_METRE = 10;
export const TITLE_SPEED = 12;

const TAU = Math.PI * 2;

/* ------------------------------------------------------------------ */
/*  Pure helpers                                                       */
/* ------------------------------------------------------------------ */

/** Normal (un-boosted) world speed at a given distance. Approaches ~27 m/s. */
export function baseSpeedAt(distance: number): number {
  const d = Math.max(0, Number.isFinite(distance) ? distance : 0);
  return 15.5 + 11.5 * (1 - Math.exp(-d / 1000));
}

/** Multiplier grows every 4 combo steps and caps at 9x. */
export function comboMultiplier(count: number): number {
  const c = Math.max(0, Math.floor(count));
  return Math.min(MAX_MULTIPLIER, 1 + Math.floor(c / COMBO_STEP));
}

export function isPickup(kind: EntityKind): kind is PickupKind {
  return kind === 'fish' || kind === 'stardust' || kind === 'shield';
}

export function isHazard(kind: EntityKind): kind is HazardKind {
  return kind === 'asteroid' || kind === 'mine' || kind === 'drone' || kind === 'crystal' || kind === 'sweeper';
}

export function isTerrain(kind: EntityKind): kind is TerrainKind {
  return kind === 'platform';
}

export function isBreakable(kind: EntityKind): boolean {
  return kind === 'mine' || kind === 'drone' || kind === 'crystal' || kind === 'sweeper';
}

export function cawPointsFor(kind: EntityKind): number {
  switch (kind) {
    case 'mine': return 150;
    case 'drone': return 200;
    case 'crystal': return 120;
    case 'sweeper': return 180;
    default: return 0;
  }
}

/**
 * Bonus for crossing into sector `sectorIndex` (the count of sectors cleared).
 * Escalates with progress and doubles down on a no-hit sector.
 */
export function sectorClearBonus(sectorIndex: number, flawless: boolean): number {
  const cleared = Math.max(1, Math.floor(Number.isFinite(sectorIndex) ? sectorIndex : 1));
  const base = 500 + 250 * (cleared - 1);
  return base + (flawless ? 1000 : 0);
}

/**
 * Highest skyway platform top overlapping the player's lane at or below maxTop.
 * Returns 0 when only the road is below (platforms always sit above y=0).
 * `nearY` restricts the search to a platform currently supporting that elevation.
 */
export function highestPlatformBelow(state: GameState, maxTop = Infinity, nearY?: number): number {
  let best = 0;
  for (const e of state.entities) {
    if (!e.alive || e.kind !== 'platform') continue;
    const half = (e.w ?? DEFAULT_PLATFORM_WIDTH) * 0.5 + 0.12;
    if (Math.abs(e.x - PLAYER_X) > half) continue;
    if (e.y <= 0 || e.y > maxTop + 1e-6) continue;
    if (nearY !== undefined && Math.abs(e.y - nearY) > 0.14) continue;
    if (e.y > best) best = e.y;
  }
  return best;
}

/** The hazard kind that caused the most damage events (shield breaks count), or null if untouched. */
export function topHazardKind(hitsByKind: Partial<Record<HazardKind, number>>): { kind: HazardKind; count: number } | null {
  const order: HazardKind[] = ['mine', 'sweeper', 'drone', 'crystal', 'asteroid'];
  let best: HazardKind | null = null;
  let bestCount = 0;
  for (const kind of order) {
    const n = Math.max(0, Math.floor(hitsByKind[kind] ?? 0));
    if (n > bestCount) {
      best = kind;
      bestCount = n;
    }
  }
  return best ? { kind: best, count: bestCount } : null;
}

export function difficultyAt(distance: number): number {
  return Math.min(1, Math.max(0, distance) / 1500);
}

/** Fuel/score summary helpers for the UI and tests. */
export function summarizeRun(state: GameState): RunSummary {
  return {
    score: state.score,
    distance: Math.floor(state.distance),
    sector: state.sector,
    fishCollected: state.stats.fishCollected,
    hazardsDestroyed: state.stats.hazardsDestroyed,
    bestCombo: state.combo.bestCount,
    bestMultiplier: state.combo.bestMultiplier,
    time: state.time,
    shieldsCollected: state.stats.shieldsCollected,
    sectorClears: state.stats.sectorClears,
    flawlessSectors: state.stats.flawlessSectors,
    hitsByKind: { ...state.stats.hitsByKind },
  };
}

/* ------------------------------------------------------------------ */
/*  Construction / lifecycle                                           */
/* ------------------------------------------------------------------ */

function makePlayer(): PlayerState {
  return {
    y: 0,
    vy: 0,
    grounded: true,
    wingEnergy: WING_MAX,
    feathers: FEATHERS_MAX,
    maxFeathers: FEATHERS_MAX,
    shields: 0,
    maxShields: SHIELDS_MAX,
    invulnerable: 0,
    boosting: false,
    boostEnergy: 55,
    fireCooldown: 0,
    coyote: 0,
    dropThrough: 0,
  };
}

function makeCombo(): ComboState {
  return { count: 0, timer: 0, multiplier: 1, bestCount: 0, bestMultiplier: 1 };
}

function makeStats(): RunStats {
  return {
    fishCollected: 0,
    stardustCollected: 0,
    hazardsDestroyed: 0,
    shieldsCollected: 0,
    hitsTaken: 0,
    bestAirHeight: 0,
    sectorClears: 0,
    flawlessSectors: 0,
    platformsLanded: 0,
    hitsByKind: { asteroid: 0, mine: 0, drone: 0, crystal: 0, sweeper: 0 },
  };
}

function createState(seedInput: number, phase: GamePhase): GameState {
  const seed = normalizeSeed(seedInput);
  return {
    phase,
    seed,
    rngState: seed,
    time: 0,
    distance: 0,
    score: 0,
    bonusScore: 0,
    speed: phase === 'playing' ? baseSpeedAt(0) : TITLE_SPEED,
    player: makePlayer(),
    combo: makeCombo(),
    sector: 0,
    entities: [],
    projectiles: [],
    events: [],
    stats: makeStats(),
    debug: { godMode: false },
    nextSpawnAt: SPAWN_START_DISTANCE,
    nextEntityId: 1,
    lastPattern: '',
    lastShieldAt: -999,
    sectorHitsBaseline: 0,
    sectorSignaturePending: true,
  };
}

export function createInitialState(seed = 20260616): GameState {
  return createState(seed, 'title');
}

/** Reset into a fresh run. Mutates and returns the same state object (handy for the renderer). */
export function startRun(state: GameState, seed?: number): GameState {
  const fresh = createState(seed ?? state.seed, 'playing');
  Object.assign(state, fresh);
  return state;
}

/** Fresh standalone playing state (useful in tests). */
export function createRunState(seed = 20260616): GameState {
  return createState(seed, 'playing');
}

export function togglePause(state: GameState): GamePhase {
  if (state.phase === 'playing') {
    state.phase = 'paused';
    state.player.boosting = false;
  } else if (state.phase === 'paused') {
    state.phase = 'playing';
  }
  return state.phase;
}

export function setGodMode(state: GameState, on: boolean): void {
  state.debug.godMode = on;
}

/** Immediately ends the active run (used by the debug bridge / tests). */
export function forceGameOver(state: GameState): void {
  if (state.phase !== 'playing' && state.phase !== 'paused') return;
  state.player.feathers = 0;
  state.player.boosting = false;
  state.phase = 'gameover';
  state.events.push({ type: 'gameover', x: PLAYER_X, y: state.player.y + 1, value: 0 });
}

/* ------------------------------------------------------------------ */
/*  Events                                                             */
/* ------------------------------------------------------------------ */

function emit(state: GameState, type: SimEventType, data: Omit<SimEvent, 'type'> = {}): void {
  // Hard cap protects against pathological debug-driven loops; normal steps emit <12 events.
  if (state.events.length > 64) state.events.shift();
  state.events.push({ type, ...data });
}

/* ------------------------------------------------------------------ */
/*  Entity spawning                                                    */
/* ------------------------------------------------------------------ */

const DEFAULT_RADIUS: Record<EntityKind, number> = {
  fish: 0.38,
  stardust: 0.3,
  shield: 0.52,
  asteroid: 0.82,
  mine: 0.58,
  drone: 0.6,
  crystal: 0.92,
  sweeper: 0.62,
  platform: 2.8,
};

interface EntityOverrides {
  radius?: number;
  vx?: number;
  bobAmp?: number;
  bobFreq?: number;
  hp?: number;
  baseY?: number;
  w?: number;
}

function addEntity(
  state: GameState,
  kind: EntityKind,
  x: number,
  y: number,
  overrides: EntityOverrides = {},
): Entity {
  let bobAmp = 0;
  let bobFreq = 1;
  let vx = 0;
  switch (kind) {
    case 'fish': bobAmp = 0.12; bobFreq = 2.6; break;
    case 'stardust': bobAmp = 0.16; bobFreq = 3.1; break;
    case 'shield': bobAmp = 0.14; bobFreq = 1.9; break;
    case 'asteroid': bobAmp = 0; bobFreq = 1; break;
    case 'mine': bobAmp = 0.26; bobFreq = 1.8; break;
    case 'drone': bobAmp = 0.18; bobFreq = 2.2; vx = -1.35; break;
    case 'crystal': bobAmp = 0.05; bobFreq = 1.2; break;
    case 'sweeper': bobAmp = 1.05; bobFreq = 1.35; break;
    case 'platform': bobAmp = 0; bobFreq = 1; break;
    default: break;
  }
  const entity: Entity = {
    id: state.nextEntityId++,
    kind,
    x,
    y,
    baseY: overrides.baseY ?? y,
    vx: overrides.vx ?? vx,
    bobAmp: overrides.bobAmp ?? bobAmp,
    bobFreq: overrides.bobFreq ?? bobFreq,
    phase: rngNext(state) * TAU,
    age: 0,
    radius: overrides.radius ?? DEFAULT_RADIUS[kind],
    alive: true,
    hp: overrides.hp ?? 1,
    rot: rngNext(state),
    seed: rngNext(state),
  };
  if (kind === 'mine' || kind === 'crystal' || kind === 'sweeper') entity.hp = 1;
  if (kind === 'platform') entity.w = overrides.w ?? DEFAULT_PLATFORM_WIDTH;
  state.entities.push(entity);
  return entity;
}

function addPlatform(state: GameState, x: number, topY: number, w = DEFAULT_PLATFORM_WIDTH): Entity {
  return addEntity(state, 'platform', x, topY, { radius: w * 0.5, w, baseY: topY, bobAmp: 0, hp: 1 });
}

function addFishLine(
  state: GameState,
  xs: number[],
  ys: number[],
): void {
  const n = Math.min(xs.length, ys.length);
  for (let i = 0; i < n; i++) addEntity(state, 'fish', SPAWN_X + xs[i], ys[i]);
}

/**
 * Pure spacing helper: metres of gap for a reaction window at the current pace.
 * Missing boost compensation and late-cycle difficulty surge used to be two
 * fairness bugs in v1; this function is the single source of truth (and is
 * directly testable with synthetic rolls).
 */
export function reactionGapFor(
  distance: number,
  sectorIndex: number,
  currentSpeed: number,
  roll: number,
  extra = 0,
): number {
  const t = difficultyAt(distance);
  const safeRoll = Number.isFinite(roll) ? Math.min(1, Math.max(0, roll)) : 0;
  const pace = Math.max(baseSpeedAt(distance), Number.isFinite(currentSpeed) ? currentSpeed : 0);
  const surge = 1 - Math.min(0.15, Math.max(0, sectorIndex - 2) * 0.018);
  const seconds = Math.max(0.9, (1.32 - 0.18 * t + safeRoll * 0.36) * surge);
  return pace * seconds + Math.max(0, extra);
}

function reactionGap(state: GameState, extra: number): number {
  // Schedule in metres from the speed actually being travelled. While boosting
  // this widens the gap so reaction time stays fair; late sectors add a modest
  // density surge every cycle instead of plateauing at 1500 m.
  return reactionGapFor(state.distance, state.sector, state.speed, rngNext(state), extra);
}

function pickNextPattern(state: GameState): PatternId {
  if (state.sectorSignaturePending) {
    state.sectorSignaturePending = false;
    return signaturePatternForSector(state.sector);
  }
  // Pity timer: guarantee a shield cache roughly once per sector if randomness
  // has not offered one, so shields stay a dependable part of the economy.
  if (state.distance >= 130 && state.distance - state.lastShieldAt >= 360) {
    return 'shieldCache';
  }
  return pickPatternFor(
    {
      sectorIndex: state.sector,
      distance: state.distance,
      lastPattern: state.lastPattern,
      shieldReady: state.distance - state.lastShieldAt > 230,
    },
    () => rngNext(state),
  );
}

/**
 * Spawn one set-piece at SPAWN_X (+ offsets) and return the distance to add to
 * nextSpawnAt. Offsets are sized so the trailing entity plus `extra` yields a
 * full reaction gap before the next pattern's base entity arrives.
 */
function spawnPattern(state: GameState, pattern: PatternId): number {
  const X = SPAWN_X;
  switch (pattern) {
    case 'opening': {
      addFishLine(state, [0, 1.4, 2.8, 4.2, 5.6], [1.75, 2.25, 2.7, 2.25, 1.75]);
      addEntity(state, 'stardust', X + 2.8, 3.55);
      return reactionGap(state, 4);
    }
    case 'fishArc': {
      const r = rngRange(state, 0.76, 0.86);
      addEntity(state, 'asteroid', X, r * 0.9, { radius: r });
      addFishLine(state, [-2.8, -1.4, 0, 1.4, 2.8], [1.0, 1.95, 2.6, 1.95, 1.0]);
      addEntity(state, 'stardust', X, 3.5);
      return reactionGap(state, 2.6);
    }
    case 'rockGarden': {
      const t = difficultyAt(state.distance);
      const r = t > 0.45 && rngNext(state) > 0.55 ? 1.02 : 0.82;
      addEntity(state, 'asteroid', X, r * 0.88, { radius: r });
      addFishLine(state, [-2.0, 0, 2.0], [1.8, 2.72, 1.8]);
      if (state.distance > 95) {
        // A high drifting hazard: safe to ignore while low, tempting to caw from a flap.
        addEntity(state, 'mine', X + 5.4, 5.35);
        addEntity(state, 'stardust', X + 3.2, 4.2);
      }
      return reactionGap(state, 6.5);
    }
    case 'slalom': {
      addEntity(state, 'asteroid', X, 0.76, { radius: 0.84 });
      addFishLine(state, [2.6, 4.0], [2.55, 2.05]);
      addFishLine(state, [6.4, 7.6], [1.75, 1.6]);
      addEntity(state, 'stardust', X + 9.2, 1.6);
      // High above the normal jump/landing corridor; caw it from a flap or ignore it.
      addEntity(state, 'mine', X + 12.2, 5.15);
      return reactionGap(state, 12.5);
    }
    case 'mineField': {
      // Both mines hover above the tap-jump corridor: caw from a flap or ignore
      // while focusing on the trailing rock. No low mine hides in the jump arc.
      addEntity(state, 'mine', X, 4.95, { bobAmp: 0.2, bobFreq: 1.8 });
      addEntity(state, 'mine', X + 3.6, 5.15);
      addEntity(state, 'stardust', X + 1.2, 1.5);
      addEntity(state, 'stardust', X + 2.4, 1.82);
      addEntity(state, 'asteroid', X + 8.2, 0.68, { radius: 0.76 });
      addFishLine(state, [6.6, 8.2, 9.8], [1.7, 2.66, 1.7]);
      return reactionGap(state, 8);
    }
    case 'droneRun': {
      addEntity(state, 'drone', X + 0.8, 2.95, { radius: 0.6 });
      addEntity(state, 'drone', X + 4.2, 5.05, { radius: 0.6 });
      addEntity(state, 'stardust', X + 0.2, 1.5);
      addEntity(state, 'stardust', X + 2.4, 1.6);
      addEntity(state, 'stardust', X + 4.6, 1.75);
      addFishLine(state, [7.0, 8.3], [2.1, 1.7]);
      return reactionGap(state, 6.5);
    }
    case 'crystalWall': {
      addEntity(state, 'crystal', X, 1.28, { radius: 0.95 });
      addEntity(state, 'stardust', X + 1.1, 1.6);
      addFishLine(state, [4.4, 5.6], [2.3, 1.9]);
      addEntity(state, 'crystal', X + 6.6, 5.35, { radius: 0.68 });
      return reactionGap(state, 8.5);
    }
    case 'stardustRibbon': {
      for (let i = 0; i < 6; i++) {
        const y = 1.65 + Math.sin((i / 5) * Math.PI) * 2.25;
        addEntity(state, 'stardust', X + i * 1.05, y);
      }
      addFishLine(state, [6.8, 8.0], [2.0, 1.75]);
      return reactionGap(state, 3.5);
    }
    case 'shieldCache': {
      state.lastShieldAt = state.distance;
      addFishLine(state, [-1.6, 0], [1.9, 2.25]);
      addEntity(state, 'shield', X + 1.2, 2.35);
      addFishLine(state, [2.5, 3.7], [2.15, 1.85]);
      return reactionGap(state, 4);
    }
    case 'starGate': {
      const xs: number[] = [];
      const ys: number[] = [];
      for (let i = 0; i < 7; i++) {
        xs.push(i * 1.05);
        ys.push(1.9 + Math.sin((i / 6) * Math.PI) * 2.4);
      }
      addFishLine(state, xs, ys);
      addEntity(state, 'stardust', X + 2.1, 3.15);
      addEntity(state, 'stardust', X + 4.2, 4.15);
      return reactionGap(state, 5.5);
    }

    /* ---------------- V2 terrain & formation set-pieces ---------------- */

    case 'skyBridge': {
      // A one-way starlit skyway: drop onto it for a line of fish, or ride beneath.
      const top = 3.2;
      addPlatform(state, X + 0.6, top, 7.0);
      addFishLine(state, [0.9, 2.0, 3.1, 4.1], [top + 0.74, top + 0.92, top + 0.92, top + 0.74]);
      addEntity(state, 'stardust', X + 2.4, top + 1.5);
      return reactionGap(state, 8.5);
    }
    case 'stairway': {
      // Two staggered skyways. Ground route stays completely clear underneath.
      const topA = 3.0;
      const topB = 3.85;
      addPlatform(state, X + 0.5, topA, 5.6);
      addPlatform(state, X + 10.0, topB, 6.0);
      addFishLine(state, [0.5, 1.5, 2.5], [topA + 0.74, topA + 0.9, topA + 0.74]);
      addEntity(state, 'stardust', X + 3.0, topA + 1.32);
      addFishLine(state, [8.2, 9.3, 10.4, 11.5], [topB + 0.72, topB + 0.9, topB + 0.9, topB + 0.72]);
      addEntity(state, 'stardust', X + 9.8, topB + 1.12);
      return reactionGap(state, 11.5);
    }
    case 'crystalArch': {
      // Ground shard to jump/caw, then a skyway with a fish line and a high shard.
      addEntity(state, 'crystal', X, 1.28, { radius: 0.95 });
      addEntity(state, 'stardust', X + 1.2, 1.7);
      const top = 3.5;
      addPlatform(state, X + 6.2, top, 5.8);
      addFishLine(state, [5.2, 6.4, 7.6], [top + 0.74, top + 0.9, top + 0.74]);
      addEntity(state, 'stardust', X + 7.0, top + 1.42);
      addEntity(state, 'crystal', X + 14.6, 5.35, { radius: 0.68 });
      return reactionGap(state, 15.0);
    }
    case 'sweeperAlley': {
      // Orbital saws guard the air; the road stays safe until a trailing rock.
      addEntity(state, 'sweeper', X + 0.6, 3.65);
      addEntity(state, 'sweeper', X + 5.2, 3.75, { bobAmp: 1.0, bobFreq: 1.55 });
      addEntity(state, 'stardust', X + 1.4, 1.5);
      addFishLine(state, [1.2, 2.4], [2.0, 1.74]);
      addEntity(state, 'stardust', X + 5.6, 1.7);
      addEntity(state, 'asteroid', X + 15.0, 0.68, { radius: 0.78 });
      addFishLine(state, [13.4, 15.0, 16.6], [1.7, 2.66, 1.7]);
      return reactionGap(state, 13.0);
    }
    case 'tideRun': {
      // An ebb-and-flow pickup trail over buoy mines, ending in a breather rock.
      addEntity(state, 'stardust', X + 1.0, 1.65);
      addEntity(state, 'stardust', X + 2.2, 1.62);
      addEntity(state, 'stardust', X + 3.4, 1.72);
      addEntity(state, 'mine', X + 4.6, 3.55, { radius: 0.55, bobAmp: 0.18, bobFreq: 1.9 });
      addEntity(state, 'mine', X + 8.0, 4.9, { radius: 0.55, bobAmp: 0.2, bobFreq: 2.1 });
      addEntity(state, 'asteroid', X + 11.4, 0.63, { radius: 0.72 });
      addFishLine(state, [10.0, 11.4, 12.8], [1.68, 2.62, 1.68]);
      addFishLine(state, [14.0, 15.2], [1.72, 1.68]);
      return reactionGap(state, 12.0);
    }
    case 'gauntlet': {
      // Event Horizon final exam: crystal → saw → low mine → skyway → rock.
      addEntity(state, 'crystal', X, 1.28, { radius: 0.95 });
      addEntity(state, 'stardust', X + 1.2, 1.62);
      addEntity(state, 'sweeper', X + 13.5, 3.75);
      addEntity(state, 'mine', X + 16.8, 3.05, { radius: 0.55 });
      const top = 3.25;
      addPlatform(state, X + 20.5, top, 6.0);
      addFishLine(state, [19.2, 20.5, 21.8], [top + 0.74, top + 0.9, top + 0.74]);
      addEntity(state, 'stardust', X + 18.9, top + 1.32);
      addEntity(state, 'asteroid', X + 29.0, 0.68, { radius: 0.78 });
      addFishLine(state, [27.4, 29.0, 30.6], [1.7, 2.66, 1.7]);
      return reactionGap(state, 31.0);
    }
    default:
      return reactionGap(state, 2);
  }
}

function spawnNext(state: GameState): void {
  const pattern: PatternId = state.lastPattern === '' ? 'opening' : pickNextPattern(state);
  state.lastPattern = pattern;
  const gap = spawnPattern(state, pattern);
  state.nextSpawnAt += Math.max(12, gap);
  // If some external force moved distance far past the schedule, don't burst-spawn a backlog.
  if (state.nextSpawnAt < state.distance + 12) state.nextSpawnAt = state.distance + 12;
}

/* ------------------------------------------------------------------ */
/*  Rewards / damage                                                   */
/* ------------------------------------------------------------------ */

function bumpCombo(state: GameState): number {
  const combo = state.combo;
  combo.count += 1;
  combo.timer = COMBO_WINDOW;
  combo.multiplier = comboMultiplier(combo.count);
  if (combo.count > combo.bestCount) combo.bestCount = combo.count;
  if (combo.multiplier > combo.bestMultiplier) combo.bestMultiplier = combo.multiplier;
  return combo.multiplier;
}

function dropCombo(state: GameState): void {
  state.combo.count = 0;
  state.combo.timer = 0;
  state.combo.multiplier = 1;
}

function awardDestroy(state: GameState, hazard: Entity): void {
  if (!isHazard(hazard.kind) || !isBreakable(hazard.kind)) return;
  const multiplier = bumpCombo(state);
  const base = cawPointsFor(hazard.kind);
  const value = base * multiplier;
  state.bonusScore += value;
  state.stats.hazardsDestroyed += 1;
  emit(state, 'destroy', {
    x: hazard.x,
    y: hazard.y,
    value,
    combo: state.combo.count,
    multiplier,
    kind: hazard.kind,
  });
  if (state.combo.count > 0 && state.combo.count % COMBO_STEP === 0) {
    emit(state, 'combo', { x: hazard.x, y: hazard.y, combo: state.combo.count, multiplier });
  }
}

function collectPickup(state: GameState, entity: Entity): void {
  const p = state.player;
  switch (entity.kind) {
    case 'fish': {
      const multiplier = bumpCombo(state);
      const value = 100 * multiplier;
      state.bonusScore += value;
      state.stats.fishCollected += 1;
      p.boostEnergy = Math.min(100, p.boostEnergy + 3);
      emit(state, 'pickup', {
        x: entity.x,
        y: entity.y,
        value,
        combo: state.combo.count,
        multiplier,
        kind: entity.kind,
      });
      if (state.combo.count % COMBO_STEP === 0) {
        emit(state, 'combo', { x: entity.x, y: entity.y, combo: state.combo.count, multiplier });
      }
      break;
    }
    case 'stardust': {
      const multiplier = state.combo.multiplier;
      const value = 25 * multiplier;
      state.bonusScore += value;
      state.stats.stardustCollected += 1;
      p.boostEnergy = Math.min(100, p.boostEnergy + 12);
      emit(state, 'stardust', {
        x: entity.x,
        y: entity.y,
        value,
        multiplier,
        combo: state.combo.count,
        kind: entity.kind,
      });
      break;
    }
    case 'shield': {
      if (p.shields < p.maxShields) {
        p.shields += 1;
        state.stats.shieldsCollected += 1;
        emit(state, 'shield', { x: entity.x, y: entity.y, value: p.shields, kind: entity.kind });
      } else {
        const multiplier = state.combo.multiplier;
        const value = 250 * multiplier;
        state.bonusScore += value;
        emit(state, 'overshield', {
          x: entity.x,
          y: entity.y,
          value,
          multiplier,
          combo: state.combo.count,
          kind: entity.kind,
        });
      }
      break;
    }
    default:
      break;
  }
}

/** Returns true if the hit ended the run. */
function damagePlayer(state: GameState, hazard: Entity): boolean {
  const p = state.player;
  if (state.debug.godMode || p.invulnerable > 0) return false;

  state.stats.hitsTaken += 1;
  if (isHazard(hazard.kind)) state.stats.hitsByKind[hazard.kind] += 1;
  dropCombo(state);

  if (p.shields > 0) {
    p.shields -= 1;
    p.invulnerable = SHIELD_INVULN;
    if (hazard.kind !== 'asteroid') hazard.alive = false;
    emit(state, 'shieldBreak', {
      x: hazard.x,
      y: hazard.y,
      value: p.shields,
      kind: hazard.kind,
    });
    return false;
  }

  p.feathers = Math.max(0, p.feathers - 1);
  p.invulnerable = INVULN_TIME;
  emit(state, 'hit', {
    x: hazard.x,
    y: hazard.y,
    value: p.feathers,
    kind: hazard.kind,
  });
  if (p.feathers <= 0) {
    p.boosting = false;
    state.phase = 'gameover';
    emit(state, 'gameover', { x: PLAYER_X, y: p.y + 1.2, value: 0 });
    return true;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/*  Per-step systems                                                   */
/* ------------------------------------------------------------------ */

function updateBoost(state: GameState, wantBoost: boolean, dt: number): void {
  const p = state.player;
  if (wantBoost) {
    if (!p.boosting) emit(state, 'boostStart', { value: p.boostEnergy });
    p.boosting = true;
    p.boostEnergy = Math.max(0, p.boostEnergy - BOOST_DRAIN * dt);
    if (p.boostEnergy <= 0) {
      p.boosting = false;
      emit(state, 'boostStop', { value: 0 });
    }
  } else {
    if (p.boosting) emit(state, 'boostStop', { value: p.boostEnergy });
    p.boosting = false;
    p.boostEnergy = Math.min(100, p.boostEnergy + BOOST_REGEN * dt);
  }
}

function stepPlayer(state: GameState, input: GameInput, dt: number): void {
  const p = state.player;
  p.invulnerable = Math.max(0, p.invulnerable - dt);
  p.fireCooldown = Math.max(0, p.fireCooldown - dt);

  const canBoost = p.boosting ? p.boostEnergy > 0 : p.boostEnergy >= BOOST_START_MIN;
  updateBoost(state, input.boostHeld && canBoost, dt);
  p.coyote = Math.max(0, p.coyote - dt);
  p.dropThrough = Math.max(0, p.dropThrough - dt);

  // Skyways are one-way: they only hold us while they are still under the bike.
  // Holding dive lets a rider deliberately drop through a platform.
  if (p.grounded && p.y > 0.001) {
    const under = highestPlatformBelow(state, p.y + 0.08, p.y);
    if (under <= 0) {
      p.grounded = false;
      p.vy = 0;
      p.coyote = COYOTE_TIME;
    } else if (input.diveHeld) {
      p.grounded = false;
      p.vy = 0;
      p.coyote = 0;
      p.dropThrough = DROP_THROUGH_GRACE;
    }
  }

  if (p.grounded) {
    if (input.flapPressed) {
      p.grounded = false;
      p.vy = JUMP_VY;
      p.coyote = 0;
      p.dropThrough = 0;
      p.y += 0.0001;
      emit(state, 'jump', { x: PLAYER_X, y: p.y, value: p.y });
    }
  } else if (input.flapPressed) {
    if (p.coyote > 0) {
      // Coyote jump: a slightly late press still launches off a platform edge.
      p.vy = JUMP_VY;
      p.coyote = 0;
      p.dropThrough = 0;
      emit(state, 'jump', { x: PLAYER_X, y: p.y, value: p.y });
    } else if (p.wingEnergy > 0) {
      emit(state, 'flap', { x: PLAYER_X, y: p.y + 1.2, value: p.wingEnergy });
    }
  }

  if (!p.grounded) {
    let thrusting = false;
    if (input.flapHeld && p.wingEnergy > 0) {
      // Wings sustain a strong climb, but never clip the momentum of a fresh jump.
      if (p.vy < FLAP_MAX_UP) p.vy = Math.min(FLAP_MAX_UP, p.vy + FLAP_ACCEL * dt);
      p.wingEnergy = Math.max(0, p.wingEnergy - FLAP_DRAIN * dt);
      thrusting = true;
    }
    p.vy -= GRAVITY * dt;
    if (input.diveHeld) p.vy -= DIVE_ACCEL * dt;
    if (p.vy < -MAX_FALL_SPEED) p.vy = -MAX_FALL_SPEED;

    const prevY = p.y;
    p.y += p.vy * dt;
    if (p.y >= MAX_HEIGHT) {
      p.y = MAX_HEIGHT;
      if (p.vy > 0) p.vy = 0;
    }

    let landed = false;
    if (p.vy <= 0) {
      let top = 0;
      let support = p.y <= 0; // the road is always underneath
      if (!input.diveHeld && p.dropThrough <= 0) {
        const platform = highestPlatformBelow(state, prevY + 0.08);
        if (platform > 0 && p.y <= platform) {
          top = platform;
          support = true;
        }
      }
      if (support) {
        const impact = -p.vy;
        p.y = top;
        p.vy = 0;
        p.grounded = true;
        p.coyote = COYOTE_TIME;
        p.dropThrough = 0;
        landed = true;
        if (top > 0.05) state.stats.platformsLanded += 1;
        emit(state, 'land', { x: PLAYER_X, y: top, value: impact });
      }
    }

    if (!landed) {
      if (p.y > state.stats.bestAirHeight) state.stats.bestAirHeight = p.y;
      if (!thrusting) p.wingEnergy = Math.min(WING_MAX, p.wingEnergy + WING_REGEN_AIR * dt);
    } else {
      p.wingEnergy = Math.min(WING_MAX, p.wingEnergy + WING_REGEN_GROUND * dt);
    }
  } else {
    p.vy = 0;
    if (p.y < 0) p.y = 0;
    p.coyote = COYOTE_TIME;
    p.wingEnergy = Math.min(WING_MAX, p.wingEnergy + WING_REGEN_GROUND * dt);
  }
}

function fireCaw(state: GameState, input: GameInput): void {
  const p = state.player;
  if (!input.firePressed || p.fireCooldown > 0) return;
  p.fireCooldown = FIRE_COOLDOWN;
  const shot: Projectile = {
    id: state.nextEntityId++,
    kind: 'caw',
    x: PLAYER_X + 0.95,
    y: p.y + CAW_OFFSET_Y,
    vx: CAW_SPEED,
    radius: CAW_RADIUS,
    age: 0,
    life: CAW_LIFE,
    alive: true,
  };
  state.projectiles.push(shot);
  emit(state, 'fire', { x: shot.x, y: shot.y, value: 0 });
}

function updateSpeed(state: GameState, dt: number): void {
  const p = state.player;
  const target = baseSpeedAt(state.distance) * (p.boosting ? BOOST_FACTOR : 1);
  const rate = target > state.speed ? 13 : 9;
  const delta = target - state.speed;
  const step = rate * dt;
  if (Math.abs(delta) <= step) state.speed = target;
  else state.speed += Math.sign(delta) * step;
}

function updateProjectiles(state: GameState, dt: number): void {
  for (const proj of state.projectiles) {
    if (!proj.alive) continue;
    proj.age += dt;
    proj.x += proj.vx * dt;
    if (proj.age >= proj.life || proj.x > SPAWN_X + 9) proj.alive = false;
  }
}

function resolveProjectileHits(state: GameState): void {
  for (const proj of state.projectiles) {
    if (!proj.alive) continue;
    for (const entity of state.entities) {
      if (!entity.alive || !isHazard(entity.kind)) continue;
      const dx = entity.x - proj.x;
      const dy = entity.y - proj.y;
      const reach = entity.radius + proj.radius;
      if (dx * dx + dy * dy > reach * reach) continue;

      proj.alive = false;
      if (isBreakable(entity.kind)) {
        entity.alive = false;
        awardDestroy(state, entity);
      } else {
        emit(state, 'clank', { x: proj.x, y: proj.y, kind: entity.kind });
      }
      break;
    }
  }
}

function updateEntities(state: GameState, dt: number): void {
  for (const entity of state.entities) {
    if (!entity.alive) continue;
    entity.age += dt;
    entity.x -= state.speed * dt;
    if (entity.vx !== 0) entity.x += entity.vx * dt;
    const halfWidth = entity.kind === 'platform' ? (entity.w ?? DEFAULT_PLATFORM_WIDTH) * 0.5 : 0;
    if (entity.x + halfWidth < DESPAWN_X) {
      entity.alive = false;
      continue;
    }
    if (entity.bobAmp > 0) {
      entity.y = entity.baseY + Math.sin(entity.age * entity.bobFreq + entity.phase) * entity.bobAmp;
    } else {
      entity.y = entity.baseY;
    }
  }
}

/** Returns true if the run ended during collision resolution. */
function resolvePlayerCollisions(state: GameState): boolean {
  const p = state.player;
  const centerY = p.y + PLAYER_CENTER_Y;

  // Pickups first (even while invulnerable).
  for (const entity of state.entities) {
    if (!entity.alive || !isPickup(entity.kind)) continue;
    const dx = entity.x - PLAYER_X;
    const dy = entity.y - centerY;
    const reach = entity.radius + PLAYER_HIT_RADIUS + PICKUP_MAGNET;
    if (dx * dx + dy * dy <= reach * reach) {
      entity.alive = false;
      collectPickup(state, entity);
    }
  }

  for (const entity of state.entities) {
    if (!entity.alive || !isHazard(entity.kind)) continue;
    const dx = entity.x - PLAYER_X;
    const dy = entity.y - centerY;
    const reach = entity.radius + PLAYER_HIT_RADIUS;
    if (dx * dx + dy * dy <= reach * reach) {
      if (damagePlayer(state, entity)) return true;
    }
  }
  return false;
}

function compact(state: GameState): void {
  if (state.entities.some((e) => !e.alive)) {
    state.entities = state.entities.filter((e) => e.alive);
  }
  if (state.projectiles.some((p) => !p.alive)) {
    state.projectiles = state.projectiles.filter((p) => p.alive);
  }
}

function updateScore(state: GameState): void {
  state.score = Math.floor(state.distance * SCORE_PER_METRE) + state.bonusScore;
}

/* ------------------------------------------------------------------ */
/*  Main simulation step                                               */
/* ------------------------------------------------------------------ */

/**
 * Advance an active run by dt seconds. Pure deterministic physics: the same seed,
 * inputs and dt sequence always produce the same state. No-ops unless phase === 'playing'.
 */
export function stepGame(state: GameState, dtInput: number, input: GameInput = EMPTY_INPUT): void {
  if (state.phase !== 'playing') return;
  state.events.length = 0;
  const dt = Math.min(Math.max(dtInput, 0), MAX_STEP);
  if (dt <= 0) return;

  state.time += dt;
  updateSpeed(state, dt);
  const travelled = state.speed * dt;
  state.distance += travelled;

  // Spawning is scheduled by odometer distance, which keeps spacing fair at every speed.
  let guard = 0;
  while (state.distance >= state.nextSpawnAt && guard < 3) {
    spawnNext(state);
    guard++;
  }
  if (guard > 0 && state.nextSpawnAt < state.distance + 8) {
    state.nextSpawnAt = state.distance + 8;
  }

  stepPlayer(state, input, dt);
  fireCaw(state, input);
  updateProjectiles(state, dt);
  updateEntities(state, dt);

  // Combo timer ticks down before new pickups can refresh it.
  if (state.combo.count > 0) {
    state.combo.timer -= dt;
    if (state.combo.timer <= 0) dropCombo(state);
  }

  resolveProjectileHits(state);
  const ended = resolvePlayerCollisions(state);

  const newSector = sectorIndexFor(state.distance);
  if (newSector > state.sector) {
    const clean = state.stats.hitsTaken === state.sectorHitsBaseline;
    const bonus = sectorClearBonus(newSector, clean);
    state.bonusScore += bonus;
    state.stats.sectorClears += 1;
    if (clean) state.stats.flawlessSectors += 1;
    state.sectorHitsBaseline = state.stats.hitsTaken;
    state.sector = newSector;
    state.sectorSignaturePending = true;
    emit(state, 'sector', {
      sector: newSector,
      x: PLAYER_X + 0.2,
      y: state.player.y + 1.4,
      value: bonus,
      clean,
    });
  }

  compact(state);
  updateScore(state);

  if (ended) {
    // Leave the final events intact for the UI/audio layer; the next step is a no-op.
    state.player.boosting = false;
  }
}

/** Convenience helper for HUD colouring: the palette of the current sector. */
export function currentPalette(state: GameState) {
  return paletteForSector(state.sector);
}

/** Distance (metres) until the next sector transition. */
export function distanceToNextSector(state: GameState): number {
  const total = (state.sector + 1) * SECTOR_LENGTH;
  return Math.max(0, total - state.distance);
}
