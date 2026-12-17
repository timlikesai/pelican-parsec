/**
 * Deterministic autoplay bots for Pelican Parsec.
 *
 * Every bot reads only the current `GameState` snapshot plus its own internal
 * counters: no randomness, no mutation of state, no external calls. The same
 * seed + skill therefore always produces byte-identical runs, which `runAutoplay`
 * proves with an FNV-1a style hash over the fixed-step state/input stream.
 */
import { normalizeSeed } from './rng';
import { paletteForSector } from './palettes';
import {
  CAW_OFFSET_Y,
  CAW_RADIUS,
  DEFAULT_PLATFORM_WIDTH,
  FIXED_DT,
  GRAVITY,
  PLAYER_X,
  baseSpeedAt,
  cawPointsFor,
  createRunState,
  isBreakable,
  isHazard,
  isTerrain,
  setGodMode,
  stepGame,
} from './simulation';
import type { Entity, GameInput, GameState } from './types';

/* ------------------------------------------------------------------ */
/*  Public ladder API                                                  */
/* ------------------------------------------------------------------ */

export const BOT_SKILLS = ['rookie', 'pilot', 'ace', 'oracle'] as const;
export type BotSkill = (typeof BOT_SKILLS)[number];

export const DEFAULT_AUTOPLAY_SEED = 20260616;

export interface BotController {
  readonly skill: BotSkill;
  /** Clear memory/cooldowns so the controller can start a fresh run. */
  reset(seed?: number): void;
  /** Called once per fixed step BEFORE stepGame. Pure: never mutates state. */
  decide(state: GameState, dt: number): GameInput;
}

export function isBotSkill(value: unknown): value is BotSkill {
  return value === 'rookie' || value === 'pilot' || value === 'ace' || value === 'oracle';
}

/* ------------------------------------------------------------------ */
/*  Tuning knobs                                                       */
/* ------------------------------------------------------------------ */

/** Hazards with baseY at/above this pass over a grounded rider. */
const GROUND_THREAT_TOP = 2.6;
/** Seconds before contact at which a competent rider leaves the ground. */
const PILOT_LEAD = 0.35;
/** The novice reacts far too late (and sometimes not at all). */
const ROOKIE_LEAD = 0.11;
const JUMP_LOCK = 0.55;
const SHOT_MIN_DX = 0.9;
const SHOT_MAX_DX = 14;
const CLIMB_TOP_MIN = 2.2;
const CLIMB_TOP_MAX = 4.5;

/* ------------------------------------------------------------------ */
/*  Internal bot memory / field scan                                   */
/* ------------------------------------------------------------------ */

interface BotMemory {
  frame: number;
  jumpLock: number;
  /** 0 = none, 1 = climbing to the skyway, 2 = riding it. */
  climbPhase: 0 | 1 | 2;
  climbId: number;
  /** Boost hysteresis flag (ace/oracle). */
  boostWanted: boolean;
}

interface FieldScan {
  /** Time until the nearest ground-lane hazard reaches the player (s). */
  threatT: number;
  threat: Entity | null;
  /** Nearest high hazard still over our lane (blocks a fresh jump). */
  highThreat: Entity | null;
  /** Best breakable aligned with a grounded caw shot. */
  shot: Entity | null;
  /** Time until the nearest high (above-lane) hazard reaches the player. */
  highThreatT: number;
  /** True when a high hazard makes skyway routing unsafe right now. */
  airBlocked: boolean;
}

function resetMemory(mem: BotMemory): void {
  mem.frame = 0;
  mem.jumpLock = 0;
  mem.climbPhase = 0;
  mem.climbId = 0;
  mem.boostWanted = false;
}

/**
 * One pass over the entity list: nearest ground-lane threat, best breakable
 * aligned with a grounded caw shot, and whether the air lane is blocked for
 * skyway routing. Fills a reusable record so decide() stays allocation-light.
 */
function analyze(state: GameState, out: FieldScan): void {
  out.threatT = Infinity;
  out.highThreatT = Infinity;
  out.threat = null;
  out.highThreat = null;
  out.shot = null;
  out.airBlocked = false;

  const p = state.player;
  const speed = Math.max(1, state.speed);
  const shotY = p.y + CAW_OFFSET_Y;
  let bestShotScore = -Infinity;

  for (const e of state.entities) {
    if (!e.alive) continue;
    const dx = e.x - PLAYER_X;
    if (isHazard(e.kind)) {
      if (dx > -2.5) {
        const t = dx / Math.max(0.5, speed - e.vx);
        if (e.baseY <= GROUND_THREAT_TOP && dx >= 0) {
          if (t < out.threatT) {
            out.threatT = t;
            out.threat = e;
          }
        } else {
          if (dx >= 0 && t < out.highThreatT) out.highThreatT = t;
          // Overhead hazards inside the fresh-jump arc band block a takeoff.
          if (dx > -1.2 && e.baseY + e.bobAmp >= 2.4 && e.baseY - e.bobAmp <= 4.4) {
            if (out.highThreat === null || dx < out.highThreat.x - PLAYER_X) out.highThreat = e;
          }
          if (dx > -2 && t < 3.2) {
            out.airBlocked = true;
          }
        }
      }
    }
    // Breakables are always hazards too, so this scan is independent.
    if (
      isBreakable(e.kind) &&
      dx >= SHOT_MIN_DX &&
      dx <= SHOT_MAX_DX &&
      Math.abs(e.y - shotY) <= e.radius + CAW_RADIUS + 0.1
    ) {
      // Prefer the highest-value aligned target, tie-broken by proximity.
      // Ground-level breakables are the reliable caw kills; bobbing overhead
      // targets drift out of the shot lane mid-flight, so they rank lower.
      const score =
        cawPointsFor(e.kind) - dx + (e.baseY <= GROUND_THREAT_TOP ? 100 : 0);
      if (score > bestShotScore) {
        bestShotScore = score;
        out.shot = e;
      }
    }
  }
}

function findEntity(state: GameState, id: number): Entity | null {
  for (const e of state.entities) {
    if (e.alive && e.id === id) return e;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/*  Bot factory                                                        */
/* ------------------------------------------------------------------ */

export function createBot(skill: BotSkill): BotController {
  if (!isBotSkill(skill)) throw new TypeError(`unknown bot skill: ${String(skill)}`);

  const mem: BotMemory = { frame: 0, jumpLock: 0, climbPhase: 0, climbId: 0, boostWanted: false };
  const field: FieldScan = {
    threatT: Infinity,
    highThreatT: Infinity,
    threat: null,
    highThreat: null,
    shot: null,
    airBlocked: false,
  };
  const lead = skill === 'rookie' ? ROOKIE_LEAD : PILOT_LEAD;

  function decide(state: GameState, dt: number): GameInput {
    mem.frame += 1;
    mem.jumpLock = Math.max(0, mem.jumpLock - dt);

    const p = state.player;
    analyze(state, field);

    const input: GameInput = {
      flapHeld: false,
      diveHeld: false,
      boostHeld: false,
      flapPressed: false,
      firePressed: false,
    };

    /* ---- caw shots: pilot and above tap aligned breakables ---- */
    // Only tap the caw from a steady footing: mid-air shots at bobbing
    // overhead hazards mostly drift wide, and a wasted tap burns the cooldown
    // that a ground-level crystal would otherwise use.
    if (skill !== 'rookie' && p.grounded && p.fireCooldown <= 0 && field.shot !== null) {
      input.firePressed = true;
    }

    const canAct = p.grounded || p.coyote > 0;

    /* ---- oracle: deliberate skyway routing ---- */
    if (skill === 'oracle') {
      if (mem.climbPhase === 1) {
        const target = findEntity(state, mem.climbId);
        if (target === null || (p.grounded && p.y < 0.8)) {
          mem.climbPhase = 0;
          mem.climbId = 0;
        } else if (p.grounded && p.y >= 0.8) {
          mem.climbPhase = 2; // landed on the skyway
        } else if (!p.grounded && p.vy <= 0 && p.y <= 0.35) {
          mem.climbPhase = 0; // fell back to the road
          mem.climbId = 0;
        } else {
          // Controlled climb: keep flapping only while the projected apex
          // stays under the deck, so we settle onto it instead of overshooting.
          const rise = p.vy > 0 ? (p.vy * p.vy) / (2 * GRAVITY) : 0;
          if (p.y < target.y - 0.3 && p.y + rise < target.y + 0.12 && p.wingEnergy > 6) {
            input.flapHeld = true;
          }
        }
        return input;
      }
      if (mem.climbPhase === 2) {
        const target = findEntity(state, mem.climbId);
        if (target === null || (p.grounded && p.y < 0.8)) {
          mem.climbPhase = 0;
          mem.climbId = 0;
        }
        // Ride to the far edge; ground hazards cannot reach us up here.
        return input;
      }
      // Only route while travelling at (near) base speed: a boost that lapses
      // mid-climb decays speed and turns the landing into an undershoot.
      const stableSpeed = state.speed <= baseSpeedAt(state.distance) * 1.05 + 0.5;
      if (canAct && mem.jumpLock <= 0 && field.threatT > 2.6 && !field.airBlocked && !p.boosting && stableSpeed) {
        for (const e of state.entities) {
          if (!e.alive || !isTerrain(e.kind)) continue;
          const w = e.w ?? DEFAULT_PLATFORM_WIDTH;
          const top = e.y;
          if (top < CLIMB_TOP_MIN || top > CLIMB_TOP_MAX || top <= p.y + 0.8) continue;
          const dLeft = e.x - w * 0.5 - PLAYER_X;
          const dRight = e.x + w * 0.5 - PLAYER_X;
          if (dLeft < 0.6) continue; // already underneath: one-way deck, no landing
          // Measured settle time of the flap-assisted climb; require the near
          // edge to clear our lane well before we cross the deck height and
          // the far edge to still be ahead when we come down.
          const tLand = 0.62 + Math.max(0, top - 3.2) * 0.12;
          const travel = state.speed * tLand;
          if (dLeft > travel - 1.2) continue; // near edge would still be ahead
          if (dRight < travel + 1.0) continue; // would overshoot the far edge
          input.flapPressed = true;
          mem.jumpLock = JUMP_LOCK;
          mem.climbPhase = 1;
          mem.climbId = e.id;
          break;
        }
      }
    }

    /* ---- threat jumping ---- */
    if (
      canAct &&
      mem.jumpLock <= 0 &&
      field.threatT >= 0.01 &&
      field.threatT <= lead &&
      !(skill === 'rookie' && (mem.frame % 4) === 0)
    ) {
      // Needle-hold (ace/oracle): when a boosted approach would carry a fresh
      // jump's arc into an overhead mine/sweeper that crosses just before the
      // ground threat lands, wait for it to pass, then jump on the short lead
      // that remains. Only hold when a safe jump still fits afterwards.
      let hold = false;
      if (skill !== 'rookie' && field.highThreat !== null) {
        const hDx = field.highThreat.x - PLAYER_X;
        const speed = Math.max(1, state.speed);
        const passIn = hDx / speed;
        const holdTime = (hDx + 1.2) / speed;
        hold = hDx > -1.2 && passIn < field.threatT && field.threatT - holdTime >= 0.16;
      }
      if (!hold) {
        input.flapPressed = true;
        mem.jumpLock = JUMP_LOCK;
      }
    }

    /* ---- boost management: ace/oracle spend energy on clear roads ---- */
    if ((skill === 'ace' || skill === 'oracle') && mem.climbPhase === 0) {
      // Hysteresis: commit to a burst only on a clearly open road, and keep
      // it until the road actually gets busy or the tank runs dry.
      const startAt = skill === 'ace' ? 55 : 70;
      const clearFor = skill === 'ace' ? 2.0 : 2.4;
      // Boosting compresses the time geometry under floating mines/drones and
      // decays only slowly, so commit to a burst only on a genuinely open road
      // and drop it well before a high hazard closes in.
      const highClear = skill === 'ace' ? 3.0 : 3.2;
      const highHold = skill === 'ace' ? 2.2 : 2.4;
      if (mem.boostWanted) {
        if (p.boostEnergy > 5 && field.threatT > 1.0 && field.highThreatT > highHold) {
          input.boostHeld = true;
        } else {
          mem.boostWanted = false;
        }
      } else if (
        p.boostEnergy >= startAt &&
        field.threatT > clearFor &&
        field.highThreatT > highClear
      ) {
        mem.boostWanted = true;
        input.boostHeld = true;
      }
    }

    return input;
  }

  return {
    skill,
    reset(_seed?: number): void {
      resetMemory(mem);
    },
    decide,
  };
}

/* ------------------------------------------------------------------ */
/*  Autoplay runner                                                    */
/* ------------------------------------------------------------------ */

export interface AutoplayOptions {
  seed?: number;
  skill?: BotSkill;
  /** Simulated seconds; clamped to 0.1..3600. Default 120. */
  maxSeconds?: number;
  godMode?: boolean;
  /** When true, collect compact per-second trace lines into the result. */
  trace?: boolean;
}

export interface AutoplayResult {
  seed: number;
  skill: BotSkill;
  finished: 'gameover' | 'timeout';
  seconds: number;
  steps: number;
  score: number;
  distance: number;
  sector: number;
  sectorName: string;
  feathers: number;
  shields: number;
  hitsTaken: number;
  fishCollected: number;
  hazardsDestroyed: number;
  bestCombo: number;
  bestMultiplier: number;
  flawlessSectors: number;
  platformsLanded: number;
  peakSpeedKmh: number;
  /** FNV-1a style hex hash of the fixed-step state/input stream. */
  traceHash: string;
  inputs: { flap: number; fire: number; dive: number; boost: number };
  /** Present when the run ended in gameover (feathers hit 0). */
  death?: { time: number; distance: number; sector: number; kind: string } | null;
  /** Compact per-second snapshots, only when options.trace was set. */
  traceLines?: string[];
}

function fnvMix(h: number, x: number): number {
  let v = x | 0;
  for (let i = 0; i < 4; i++) {
    h ^= v & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
    v = Math.trunc(v / 256);
  }
  return h;
}

export function runAutoplay(options: AutoplayOptions = {}): AutoplayResult {
  const seed = options.seed === undefined ? DEFAULT_AUTOPLAY_SEED : normalizeSeed(options.seed);
  const skill = options.skill ?? 'pilot';
  if (!isBotSkill(skill)) throw new TypeError(`unknown bot skill: ${String(skill)}`);
  const rawSeconds = options.maxSeconds ?? 120;
  const maxSeconds = Math.min(3600, Math.max(0.1, Number.isFinite(rawSeconds) ? rawSeconds : 120));
  const godMode = options.godMode ?? false;
  const trace = options.trace ?? false;

  const stepCap = Math.round(maxSeconds / FIXED_DT);
  const state = createRunState(seed);
  if (godMode) setGodMode(state, true);

  const bot = createBot(skill);
  bot.reset(seed);

  const skillIndex = BOT_SKILLS.indexOf(skill);
  let h = 0x811c9dc5;
  h = fnvMix(h, seed);
  h = fnvMix(h, skillIndex);

  let steps = 0;
  let flap = 0;
  let fire = 0;
  let dive = 0;
  let boost = 0;
  let peakSpeedKmh = 0;
  let lastHitKind: string | null = null;
  const traceLines: string[] | undefined = trace ? [] : undefined;

  for (let i = 0; i < stepCap && state.phase === 'playing'; i++) {
    const input = bot.decide(state, FIXED_DT);
    if (input.flapPressed || input.flapHeld) flap += 1;
    if (input.firePressed) fire += 1;
    if (input.diveHeld) dive += 1;
    if (input.boostHeld) boost += 1;

    stepGame(state, FIXED_DT, input);
    steps += 1;

    let bits = 0;
    if (input.flapHeld) bits |= 1;
    if (input.diveHeld) bits |= 2;
    if (input.boostHeld) bits |= 4;
    if (input.flapPressed) bits |= 8;
    if (input.firePressed) bits |= 16;
    h = fnvMix(h, steps);
    h = fnvMix(h, bits);
    h = fnvMix(h, Math.round(state.distance * 32));
    h = fnvMix(h, Math.round(state.player.y * 256));
    h = fnvMix(h, Math.round(state.player.vy * 64));
    h = fnvMix(h, state.player.feathers * 8 + state.player.shields);

    if (state.speed > peakSpeedKmh) peakSpeedKmh = state.speed;

    for (const ev of state.events) {
      if (ev.type === 'hit' || ev.type === 'shieldBreak') {
        lastHitKind = typeof ev.kind === 'string' ? ev.kind : 'unknown';
      }
    }

    if (traceLines !== undefined && i % 600 === 0) {
      traceLines.push(
        `t=${state.time.toFixed(1)}s d=${state.distance.toFixed(0)}m score=${state.score} ` +
          `y=${state.player.y.toFixed(2)} feathers=${state.player.feathers} ` +
          `sector=${state.sector} hits=${state.stats.hitsTaken}`,
      );
    }
  }

  const finished: AutoplayResult['finished'] = state.phase === 'playing' ? 'timeout' : 'gameover';
  const result: AutoplayResult = {
    seed,
    skill,
    finished,
    seconds: state.time,
    steps,
    score: state.score,
    distance: Math.floor(state.distance),
    sector: state.sector,
    sectorName: paletteForSector(state.sector).name,
    feathers: state.player.feathers,
    shields: state.player.shields,
    hitsTaken: state.stats.hitsTaken,
    fishCollected: state.stats.fishCollected,
    hazardsDestroyed: state.stats.hazardsDestroyed,
    bestCombo: state.combo.bestCount,
    bestMultiplier: state.combo.bestMultiplier,
    flawlessSectors: state.stats.flawlessSectors,
    platformsLanded: state.stats.platformsLanded,
    peakSpeedKmh: Math.round(peakSpeedKmh * 3.6 * 10) / 10,
    traceHash: h.toString(16).padStart(8, '0'),
    inputs: { flap, fire, dive, boost },
    death:
      finished === 'gameover'
        ? {
            time: state.time,
            distance: Math.floor(state.distance),
            sector: state.sector,
            kind: lastHitKind ?? 'unknown',
          }
        : null,
  };
  if (traceLines !== undefined) result.traceLines = traceLines;
  return result;
}

/** Convenience for ladders/tests: skills outer, seeds inner, deterministic order. */
export function runAutoplayMany(
  skills: readonly BotSkill[],
  seeds: readonly number[],
  seconds = 60,
): AutoplayResult[] {
  const out: AutoplayResult[] = [];
  for (const skill of skills) {
    for (const seed of seeds) {
      out.push(runAutoplay({ skill, seed, maxSeconds: seconds }));
    }
  }
  return out;
}

/** Compact human-readable multi-line summary for the CLI. */
export function formatAutoplayResult(result: AutoplayResult): string {
  const lines: string[] = [];
  lines.push(
    `Pelican Parsec autoplay — skill: ${result.skill}, seed: ${result.seed}`,
  );
  lines.push(
    `finished: ${result.finished} after ${result.seconds.toFixed(1)}s (${result.steps} steps)`,
  );
  lines.push(
    `distance ${result.distance} m | score ${result.score} | sector ${result.sector} (${result.sectorName})`,
  );
  lines.push(
    `feathers ${result.feathers} | shields ${result.shields} | hits ${result.hitsTaken} | ` +
      `fish ${result.fishCollected} | destroyed ${result.hazardsDestroyed}`,
  );
  lines.push(
    `best combo ${result.bestCombo} (x${result.bestMultiplier}) | flawless sectors ${result.flawlessSectors} | ` +
      `platforms ${result.platformsLanded} | peak speed ${result.peakSpeedKmh} km/h`,
  );
  lines.push(
    `inputs: flap ${result.inputs.flap} | fire ${result.inputs.fire} | dive ${result.inputs.dive} | ` +
      `boost ${result.inputs.boost}`,
  );
  lines.push(`traceHash: ${result.traceHash}`);
  if (result.death) {
    lines.push(
      `death: ${result.death.kind} at ${result.death.distance} m (sector ${result.death.sector}, ` +
        `t=${result.death.time.toFixed(1)}s)`,
    );
  }
  return lines.join('\n');
}