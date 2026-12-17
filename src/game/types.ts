/** Shared game-state contracts. The simulation is renderer-agnostic and deterministic. */
import type { RngHolder } from './rng';

export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';

export type PickupKind = 'fish' | 'stardust' | 'shield';
export type HazardKind = 'asteroid' | 'mine' | 'drone' | 'crystal';
export type EntityKind = PickupKind | HazardKind;

export interface Entity {
  id: number;
  kind: EntityKind;
  x: number;
  y: number;
  baseY: number;
  /** Extra horizontal drift relative to the scrolling world (negative = slower leftward drift). */
  vx: number;
  bobAmp: number;
  bobFreq: number;
  /** Phase offset for bobbing, radians. */
  phase: number;
  age: number;
  radius: number;
  alive: boolean;
  hp: number;
  /** Deterministic 0..1 art variation (rock shape, fish hue, etc.). */
  rot: number;
  seed: number;
}

export interface Projectile {
  id: number;
  kind: 'caw';
  x: number;
  y: number;
  vx: number;
  radius: number;
  age: number;
  life: number;
  alive: boolean;
}

export interface PlayerState {
  y: number;
  vy: number;
  grounded: boolean;
  wingEnergy: number;
  feathers: number;
  maxFeathers: number;
  shields: number;
  maxShields: number;
  /** Hit invulnerability timer in seconds. */
  invulnerable: number;
  boosting: boolean;
  boostEnergy: number;
  fireCooldown: number;
}

export interface ComboState {
  count: number;
  timer: number;
  multiplier: number;
  bestCount: number;
  bestMultiplier: number;
}

export interface RunStats {
  fishCollected: number;
  stardustCollected: number;
  hazardsDestroyed: number;
  shieldsCollected: number;
  hitsTaken: number;
  bestAirHeight: number;
}

export interface DebugState {
  godMode: boolean;
}

export interface GameState extends RngHolder {
  phase: GamePhase;
  seed: number;
  /** Seconds simulated in the current run. */
  time: number;
  /** Metres travelled in the current run. */
  distance: number;
  /** Floor(distance * 10 + bonusScore). */
  score: number;
  /** Bonus points earned from pickups, destroys and bonuses (already multiplied). */
  bonusScore: number;
  /** Current horizontal scroll speed in world units per second. */
  speed: number;
  player: PlayerState;
  combo: ComboState;
  /** Zero-based sector index (palette cycles every PALETTES.length sectors). */
  sector: number;
  entities: Entity[];
  projectiles: Projectile[];
  events: SimEvent[];
  stats: RunStats;
  debug: DebugState;
  /** Internal spawn scheduler state. */
  nextSpawnAt: number;
  nextEntityId: number;
  lastPattern: string;
  lastShieldAt: number;
}

export interface GameInput {
  flapHeld: boolean;
  diveHeld: boolean;
  boostHeld: boolean;
  flapPressed: boolean;
  firePressed: boolean;
}

export const EMPTY_INPUT: Readonly<GameInput> = Object.freeze({
  flapHeld: false,
  diveHeld: false,
  boostHeld: false,
  flapPressed: false,
  firePressed: false,
});

export type SimEventType =
  | 'jump'
  | 'flap'
  | 'land'
  | 'fire'
  | 'pickup'
  | 'stardust'
  | 'shield'
  | 'overshield'
  | 'hit'
  | 'shieldBreak'
  | 'destroy'
  | 'clank'
  | 'sector'
  | 'gameover'
  | 'boostStart'
  | 'boostStop'
  | 'combo';

export interface SimEvent {
  type: SimEventType;
  x?: number;
  y?: number;
  /** Points awarded (pickup/destroy) or helper value. */
  value?: number;
  combo?: number;
  multiplier?: number;
  sector?: number;
  kind?: EntityKind;
}

export interface RunSummary {
  score: number;
  distance: number;
  sector: number;
  fishCollected: number;
  hazardsDestroyed: number;
  bestCombo: number;
  bestMultiplier: number;
  time: number;
  shieldsCollected: number;
}
