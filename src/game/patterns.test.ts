import { describe, expect, it } from 'vitest';
import {
  PATTERN_IDS,
  SECTOR_COUNT,
  SECTOR_POOLS,
  SECTOR_SIGNATURES,
  patternOptionsFor,
  pickPatternFor,
  signaturePatternForSector,
  type PatternId,
} from './patterns';
import { PALETTES, SECTOR_LENGTH } from './palettes';
import { FIXED_DT, createRunState, setGodMode, stepGame } from './simulation';
import { EMPTY_INPUT } from './types';

describe('sector pattern director', () => {
  it('defines a valid signature and weighted pool for every sector', () => {
    expect(SECTOR_COUNT).toBe(PALETTES.length);
    expect(SECTOR_SIGNATURES).toHaveLength(SECTOR_COUNT);
    expect(SECTOR_POOLS).toHaveLength(SECTOR_COUNT);
    for (let s = 0; s < SECTOR_COUNT; s++) {
      const signature = signaturePatternForSector(s);
      expect(PATTERN_IDS).toContain(signature);
      expect(signature).not.toBe('opening');
      const poolIds = SECTOR_POOLS[s].map((o) => o.id);
      expect(poolIds).toContain(signature);
      expect(new Set(poolIds).size).toBe(poolIds.length);
      for (const opt of SECTOR_POOLS[s]) {
        expect(PATTERN_IDS).toContain(opt.id);
        expect(opt.weight).toBeGreaterThan(0);
        if (opt.minDistance !== undefined) expect(opt.minDistance).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('every non-opening pattern is reachable and signatures cycle with negative/large indices', () => {
    const allPoolIds = new Set<string>();
    for (const pool of SECTOR_POOLS) for (const o of pool) allPoolIds.add(o.id);
    for (const id of PATTERN_IDS) {
      if (id === 'opening') continue;
      expect(allPoolIds.has(id), `pattern ${id} must be in at least one sector pool`).toBe(true);
    }
    expect(signaturePatternForSector(-1)).toBe(SECTOR_SIGNATURES[SECTOR_COUNT - 1]);
    expect(signaturePatternForSector(0)).toBe(SECTOR_SIGNATURES[0]);
    expect(signaturePatternForSector(SECTOR_COUNT)).toBe(SECTOR_SIGNATURES[0]);
    expect(signaturePatternForSector(Number.NaN)).toBe(SECTOR_SIGNATURES[0]);
    expect(signaturePatternForSector(1e9)).toBe(SECTOR_SIGNATURES[1e9 % SECTOR_COUNT]);
  });

  it('distinct sector pools emphasise different mechanics', () => {
    const weight = (sector: number, id: PatternId): number =>
      SECTOR_POOLS[sector].find((o) => o.id === id)?.weight ?? 0;
    // Crystal Reach is crystal-heavy and has no slalom.
    expect(weight(1, 'crystalWall') + weight(1, 'crystalArch')).toBeGreaterThan(weight(1, 'rockGarden'));
    expect(weight(1, 'slalom')).toBe(0);
    // Solar Forge leans into mines/slaloms/sweepers.
    expect(weight(2, 'slalom') + weight(2, 'mineField') + weight(2, 'sweeperAlley')).toBeGreaterThan(35);
    // Aurora Veil features drones & stairways.
    expect(weight(3, 'droneRun') + weight(3, 'stairway')).toBeGreaterThanOrEqual(30);
    // Event Horizon includes every signature-class payoff including gauntlets.
    expect(weight(5, 'gauntlet')).toBeGreaterThanOrEqual(12);
    // Signatures differ between sectors.
    expect(new Set(SECTOR_SIGNATURES).size).toBe(SECTOR_COUNT);
  });

  it('gates early hazards by distance and respects shield cooldown', () => {
    const early = patternOptionsFor({ sectorIndex: 0, distance: 10, lastPattern: '', shieldReady: true });
    const earlyIds = early.map((o) => o.id);
    expect(earlyIds).not.toContain('crystalWall'); // unlocks at 55m
    expect(earlyIds).not.toContain('starGate'); // 110m
    expect(earlyIds).not.toContain('shieldCache'); // 70m
    expect(earlyIds).toEqual(expect.arrayContaining(['fishArc', 'stardustRibbon', 'rockGarden', 'skyBridge']));

    const later = patternOptionsFor({ sectorIndex: 0, distance: 500, lastPattern: '', shieldReady: true });
    expect(later.map((o) => o.id)).toContain('shieldCache');
    const cooling = patternOptionsFor({ sectorIndex: 0, distance: 500, lastPattern: '', shieldReady: false });
    expect(cooling.map((o) => o.id)).not.toContain('shieldCache');
  });

  it('dampens repeated hazard patterns without removing safe repeat options', () => {
    const w = (arr: { id: string; weight: number }[], id: string) => arr.find((o) => o.id === id)?.weight ?? 0;
    const normal = patternOptionsFor({ sectorIndex: 0, distance: 500, lastPattern: '', shieldReady: true });
    const afterFish = patternOptionsFor({ sectorIndex: 0, distance: 500, lastPattern: 'fishArc', shieldReady: true });
    const afterRock = patternOptionsFor({ sectorIndex: 0, distance: 500, lastPattern: 'rockGarden', shieldReady: true });
    expect(w(afterFish, 'fishArc')).toBe(w(normal, 'fishArc')); // safe reward can repeat at full weight
    expect(w(afterRock, 'rockGarden')).toBeLessThan(w(normal, 'rockGarden'));
    expect(w(afterRock, 'rockGarden')).toBeCloseTo(w(normal, 'rockGarden') * 0.35, 6);
    expect(w(afterFish, 'rockGarden')).toBe(w(normal, 'rockGarden'));
  });

  it('picks deterministically from one random draw at the boundaries', () => {
    const ctx = { sectorIndex: 3, distance: 1200, lastPattern: '', shieldReady: true };
    const opts = patternOptionsFor(ctx);
    expect(opts.length).toBeGreaterThan(3);
    let calls = 0;
    const first = pickPatternFor(ctx, () => {
      calls++;
      return 0;
    });
    expect(calls).toBe(1);
    expect(first).toBe(opts[0].id);
    let calls2 = 0;
    const last = pickPatternFor(ctx, () => {
      calls2++;
      return 0.999999999;
    });
    expect(calls2).toBe(1);
    expect(last).toBe(opts[opts.length - 1].id);
    // Non-finite random falls back to the first option without throwing.
    expect(pickPatternFor(ctx, () => Number.NaN)).toBe(opts[0].id);
    // Sector wrap works for negative indexes.
    expect(patternOptionsFor({ ...ctx, sectorIndex: -1 })).toEqual(
      patternOptionsFor({ ...ctx, sectorIndex: SECTOR_COUNT - 1 }),
    );
  });

  it('uses the sector signature as the first spawn after a sector begins', () => {
    for (let sector = 1; sector <= SECTOR_COUNT; sector++) {
      const s = createRunState(1000 + sector);
      s.distance = sector * SECTOR_LENGTH + 0.01;
      s.sector = sector;
      s.lastPattern = 'opening';
      s.nextSpawnAt = s.distance;
      s.sectorSignaturePending = true;
      stepGame(s, FIXED_DT, EMPTY_INPUT);
      expect(s.lastPattern, `sector ${sector}`).toBe(signaturePatternForSector(sector));
      expect(s.sectorSignaturePending).toBe(false);
    }
  });

  it('opens a run with the friendly fish trail, then the Nebula skyway signature', () => {
    const s = createRunState(20260616);
    // First spawn at 34 m.
    for (let i = 0; i < 140; i++) stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.lastPattern).toBe('opening');
    expect(s.entities.every((e) => e.kind !== 'sweeper')).toBe(true);
    expect(s.sectorSignaturePending).toBe(true);
    // Second spawn (first pick) is the sector-0 skyway set-piece.
    let guard = 0;
    while (s.lastPattern === 'opening' && guard < 400) {
      stepGame(s, FIXED_DT, EMPTY_INPUT);
      guard++;
    }
    expect(s.lastPattern).toBe('skyBridge');
    expect(s.entities.some((e) => e.kind === 'platform')).toBe(true);
    expect(s.entities.some((e) => e.kind === 'fish')).toBe(true);
  });

  it('fixed seeds generate repeatable, varied pattern sequences', () => {
    const sequence = (seed: number): string[] => {
      const s = createRunState(seed);
      setGodMode(s, true);
      const seen: string[] = [];
      let last = '';
      for (let i = 0; i < 60 * 35; i++) {
        stepGame(s, FIXED_DT, EMPTY_INPUT);
        if (s.lastPattern !== last) {
          last = s.lastPattern;
          if (last !== 'opening') seen.push(last);
        }
      }
      return seen;
    };
    const a1 = sequence(20260616);
    const a2 = sequence(20260616);
    const b = sequence(4242);
    expect(a1).toEqual(a2);
    expect(a1.length).toBeGreaterThanOrEqual(12);
    expect(new Set(a1).size).toBeGreaterThanOrEqual(5);
    expect(a1).not.toEqual(b);
    expect(a1.some((p) => p === 'skyBridge' || p === 'stairway')).toBe(true);
    // Deterministic seeds should also reach a second sector signature in 35s.
    expect(a1.some((p) => p === 'crystalArch' || p === 'sweeperAlley')).toBe(true);
  });
});
