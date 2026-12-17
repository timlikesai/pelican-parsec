import type { BotSkill } from './game/autoplay';
import type { AutoplaySetting, RunSeedLabel } from './game/runOptions';
import type { EntityKind, GameInput, GamePhase, RunStats } from './game/types';
import type { RendererStats } from './render/GameRenderer';

/** Serializable view of a live entity for agents and diagnostics. */
export interface DebugEntity {
  id: number;
  kind: EntityKind;
  /** World x position. */
  x: number;
  /** Signed distance ahead of the player (x - playerX). */
  dx: number;
  y: number;
  baseY: number;
  radius: number;
  /** Platform width (undefined for non-terrain kinds). */
  w?: number;
  bobAmp: number;
  bobFreq: number;
  alive: boolean;
  age: number;
}

/** Spawn scheduler internals for debugging pattern/difficulty anomalies. */
export interface DebugScheduler {
  nextSpawnAt: number;
  distanceToNextSpawn: number;
  lastPattern: string;
  sectorSignaturePending: boolean;
  lastShieldAt: number;
  lastShieldCooldownRemaining: number;
  rngState: number;
}

export interface DebugAutopilot {
  /** True while the bot is currently issuing inputs. */
  enabled: boolean;
  /** Active skill for this run, or null for a human-only run. */
  skill: BotSkill | null;
  /** What the title selector / query asked for. */
  selected: AutoplaySetting;
}

/** Serializable snapshot exposed for end-to-end tests and curious players. */
export interface PelicanSnapshot {
  phase: GamePhase;
  score: number;
  distance: number;
  speed: number;
  sector: number;
  sectorName: string;
  seed: number;
  seedLabel: RunSeedLabel;
  urlSeed: number | null;
  player: {
    y: number;
    vy: number;
    grounded: boolean;
    feathers: number;
    shields: number;
    wingEnergy: number;
    boostEnergy: number;
    boosting: boolean;
    invulnerable: number;
    coyote: number;
    dropThrough: number;
  };
  combo: {
    count: number;
    multiplier: number;
    timer: number;
    bestCount: number;
    bestMultiplier: number;
  };
  stats: RunStats;
  entities: number;
  hazards: number;
  pickups: number;
  platforms: number;
  projectiles: number;
  godMode: boolean;
  highScore: number;
  bestDistance: number;
  runs: number;
  muted: boolean;
  overlay: 'none' | 'title' | 'pause' | 'gameover-pending' | 'gameover';
  popups: number;
  camera: { aspect: number; fov: number; z: number; camZ: number; x: number; viewW: number; viewH: number };
  renderer: RendererStats;
  autopilot: DebugAutopilot;
  scheduler: DebugScheduler;
  peakSpeedKmh: number;
}

/**
 * Debug / automation bridge attached as window.__pelican.
 * All mutating helpers are no-ops outside the phases where they make sense.
 */
export interface PelicanDebugApi {
  snapshot(): PelicanSnapshot;
  start(): void;
  restart(seed?: number): void;
  pause(): void;
  resume(): void;
  forceGameOver(): boolean;
  setGodMode(on: boolean): void;
  setSeed(seed: number): void;
  setSector(index: number): boolean;
  /** Place a test entity `dx` units ahead / `dy` above the player's centre. For 'platform', `dy` is the deck's absolute top height. */
  place(kind: EntityKind, dx: number, dy: number): number | null;
  rendererStats(): RendererStats;
  /** Deterministic fixed-step advancements while playing (uses autopilot if engaged). */
  stepSim(steps: number, input?: Partial<GameInput>): PelicanSnapshot;
  dumpEntities(): DebugEntity[];
  scheduler(): DebugScheduler;
  /** Change autopilot selection; during a live run this (re)creates the bot immediately. */
  setAutoplay(setting: AutoplaySetting | string): boolean;
  /** Toggle adaptive resolution (false pins full quality for reproducible captures). */
  setAutoQuality(enabled: boolean): void;
}

declare global {
  interface Window {
    __pelican?: PelicanDebugApi;
  }
}

export {};
