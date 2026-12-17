import type { EntityKind, GamePhase, RunStats } from './game/types';
import type { RendererStats } from './render/GameRenderer';

/** Serializable snapshot exposed for end-to-end tests and curious players. */
export interface PelicanSnapshot {
  phase: GamePhase;
  score: number;
  distance: number;
  speed: number;
  sector: number;
  sectorName: string;
  seed: number;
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
  /** Place a test entity `dx` world units ahead and `dy` above the player's centre. */
  place(kind: EntityKind, dx: number, dy: number): number | null;
  rendererStats(): RendererStats;
}

declare global {
  interface Window {
    __pelican?: PelicanDebugApi;
  }
}

export {};
