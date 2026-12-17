/**
 * Sector-specific spawn director for Pelican Parsec.
 *
 * Pure data + weighted selection so fixed seeds produce reproducible,
 * differentiated routes and tests can inspect the pattern table without
 * stepping the simulation. `opening` is only used once at the start of a run;
 * each sector then opens with its signature set-piece.
 */
export const PATTERN_IDS = [
  'opening',
  'fishArc',
  'rockGarden',
  'slalom',
  'mineField',
  'droneRun',
  'crystalWall',
  'stardustRibbon',
  'shieldCache',
  'starGate',
  'skyBridge',
  'stairway',
  'crystalArch',
  'sweeperAlley',
  'tideRun',
  'gauntlet',
] as const;

export type PatternId = (typeof PATTERN_IDS)[number];

export const SECTOR_COUNT = 6;

export interface PatternOption {
  id: PatternId;
  weight: number;
  /** Optional absolute odometer gate so early sector 0 stays friendly. */
  minDistance?: number;
}

/** The first non-opening set-piece of each sector palette (indexed by sector % 6). */
export const SECTOR_SIGNATURES: readonly PatternId[] = [
  'skyBridge', // Nebula Gardens — first skyway terrace
  'crystalArch', // Crystal Reach — shard gate with a high route
  'sweeperAlley', // Solar Forge — orbital saws over a rock
  'stairway', // Aurora Veil — two-step sky bridge
  'tideRun', // Violet Tides — flowing pickups with a mine and breather rock
  'gauntlet', // Event Horizon — mixed final exam with a skyway reward
];

/**
 * Weighted pools per sector. All pools cycle by palette index, while difficulty
 * still scales with the absolute odometer (speed + reaction gaps).
 */
export const SECTOR_POOLS: readonly (readonly PatternOption[])[] = [
  // 01 — Nebula Gardens: welcoming arcs, rocks, first skyways, gentle unlocks.
  [
    { id: 'fishArc', weight: 20 },
    { id: 'stardustRibbon', weight: 13 },
    { id: 'rockGarden', weight: 15 },
    { id: 'skyBridge', weight: 15 },
    { id: 'crystalWall', weight: 11, minDistance: 55 },
    { id: 'shieldCache', weight: 8, minDistance: 70 },
    { id: 'starGate', weight: 11, minDistance: 110 },
  ],
  // 02 — Crystal Reach: shard walls, arches and sky-lane shards.
  [
    { id: 'fishArc', weight: 11 },
    { id: 'stardustRibbon', weight: 8 },
    { id: 'rockGarden', weight: 8 },
    { id: 'crystalWall', weight: 17, minDistance: 55 },
    { id: 'crystalArch', weight: 15 },
    { id: 'skyBridge', weight: 13 },
    { id: 'starGate', weight: 8 },
    { id: 'shieldCache', weight: 7, minDistance: 70 },
    { id: 'mineField', weight: 7, minDistance: 145 },
    { id: 'droneRun', weight: 6, minDistance: 210 },
    { id: 'sweeperAlley', weight: 6, minDistance: 140 },
  ],
  // 03 — Solar Forge: slaloms, mines and orbital saws reward timing and caw shots.
  [
    { id: 'fishArc', weight: 9 },
    { id: 'stardustRibbon', weight: 7 },
    { id: 'rockGarden', weight: 9 },
    { id: 'slalom', weight: 16 },
    { id: 'mineField', weight: 14 },
    { id: 'sweeperAlley', weight: 16 },
    { id: 'starGate', weight: 8 },
    { id: 'skyBridge', weight: 8 },
    { id: 'shieldCache', weight: 6 },
  ],
  // 04 — Aurora Veil: drones patrol the skies around stairways and bridges.
  [
    { id: 'fishArc', weight: 10 },
    { id: 'stardustRibbon', weight: 11 },
    { id: 'droneRun', weight: 16 },
    { id: 'stairway', weight: 16 },
    { id: 'skyBridge', weight: 12 },
    { id: 'crystalArch', weight: 8 },
    { id: 'sweeperAlley', weight: 7 },
    { id: 'starGate', weight: 8 },
    { id: 'shieldCache', weight: 6 },
  ],
  // 05 — Violet Tides: ebb-and-flow pickup runs, buoys and mixed formations.
  [
    { id: 'fishArc', weight: 9 },
    { id: 'stardustRibbon', weight: 8 },
    { id: 'tideRun', weight: 17 },
    { id: 'mineField', weight: 12 },
    { id: 'slalom', weight: 11 },
    { id: 'crystalArch', weight: 9 },
    { id: 'stairway', weight: 10 },
    { id: 'sweeperAlley', weight: 8 },
    { id: 'shieldCache', weight: 6 },
  ],
  // 06 — Event Horizon: every system at once, anchored by gauntlets.
  [
    { id: 'fishArc', weight: 7 },
    { id: 'stardustRibbon', weight: 6 },
    { id: 'rockGarden', weight: 7 },
    { id: 'slalom', weight: 9 },
    { id: 'mineField', weight: 9 },
    { id: 'droneRun', weight: 9 },
    { id: 'crystalArch', weight: 8 },
    { id: 'sweeperAlley', weight: 10 },
    { id: 'stairway', weight: 8 },
    { id: 'tideRun', weight: 8 },
    { id: 'gauntlet', weight: 14 },
    { id: 'skyBridge', weight: 5 },
    { id: 'starGate', weight: 6 },
    { id: 'shieldCache', weight: 6 },
  ],
];

/** Hazard/formation patterns that feel repetitive when chained back-to-back. */
const REPEAT_DAMPING: Partial<Record<PatternId, number>> = {
  rockGarden: 0.35,
  slalom: 0.35,
  mineField: 0.35,
  sweeperAlley: 0.35,
  crystalWall: 0.4,
  crystalArch: 0.4,
  stairway: 0.35,
  tideRun: 0.35,
  gauntlet: 0.22,
  droneRun: 0.45,
  starGate: 0.5,
  skyBridge: 0.45,
  shieldCache: 0.3,
};

function wrapSector(sectorIndex: number): number {
  if (!Number.isFinite(sectorIndex)) return 0;
  const i = Math.floor(sectorIndex) % SECTOR_COUNT;
  return i < 0 ? i + SECTOR_COUNT : i;
}

/** Signature set-piece for a sector (cycles every six sectors). */
export function signaturePatternForSector(sectorIndex: number): PatternId {
  return SECTOR_SIGNATURES[wrapSector(sectorIndex)];
}

export interface PatternPickContext {
  sectorIndex: number;
  distance: number;
  lastPattern: string;
  /** False while a shield cache is cooling down; skips shieldCache only. */
  shieldReady: boolean;
}

export interface WeightedPattern {
  id: PatternId;
  weight: number;
}

/** Eligible, damped options for the current sector/distance (never empty). */
export function patternOptionsFor(ctx: PatternPickContext): WeightedPattern[] {
  const pool = SECTOR_POOLS[wrapSector(ctx.sectorIndex)];
  const distance = Number.isFinite(ctx.distance) ? Math.max(0, ctx.distance) : 0;
  const out: WeightedPattern[] = [];
  for (const opt of pool) {
    if (!Number.isFinite(opt.weight) || opt.weight <= 0) continue;
    if (opt.minDistance !== undefined && distance < opt.minDistance) continue;
    if (opt.id === 'shieldCache' && !ctx.shieldReady) continue;
    let weight = opt.weight;
    if (opt.id === ctx.lastPattern) weight *= REPEAT_DAMPING[opt.id] ?? 1;
    if (weight > 0) out.push({ id: opt.id, weight });
  }
  return out;
}

/**
 * Deterministically choose the next pattern. `random` must be a pure [0,1)
 * generator supplied by the caller (the simulation passes rngNext(state)).
 */
export function pickPatternFor(ctx: PatternPickContext, random: () => number): PatternId {
  const options = patternOptionsFor(ctx);
  if (options.length === 0) return 'fishArc';
  let total = 0;
  for (const o of options) total += o.weight;
  // Draw exactly once so the simulation RNG stream stays deterministic.
  const raw = random();
  let roll = (Number.isFinite(raw) ? Math.min(0.999999999, Math.max(0, raw)) : 0) * total;
  for (const o of options) {
    roll -= o.weight;
    if (roll < 0) return o.id;
  }
  return options[options.length - 1].id;
}
