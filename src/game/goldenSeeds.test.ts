/**
 * Golden-route regression suite for the deterministic autoplay bots.
 *
 * Every case in CASES is replayed through `runAutoplay()` and compared, field
 * by field, against the stored snapshot in `./golden/routes.json`. Any change
 * to the simulation, the bots, or the pattern pools that alters a stored
 * snapshot fails here with a per-field diff.
 *
 * Regenerate the fixtures after an *intentional* simulation change with:
 *
 *     UPDATE_GOLDENS=1 npx vitest run src/game/goldenSeeds.test.ts
 *
 * Normal runs never write to routes.json (an invariant test enforces that).
 * Do not weaken the comparisons to paper over nondeterminism: `runAutoplay`
 * is byte-reproducible, so exact equality is the correct bar.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runAutoplay, type AutoplayResult, type BotSkill } from './autoplay';

/* ------------------------------------------------------------------ */
/*  Fixtures                                                            */
/* ------------------------------------------------------------------ */

const HERE = dirname(fileURLToPath(import.meta.url));
const ROUTES_PATH = join(HERE, 'golden', 'routes.json');
const REGENERATE = process.env.UPDATE_GOLDENS === '1';

/** The stable, high-signal snapshot surface stored per golden route. */
const SNAPSHOT_FIELDS = [
  'finished',
  'seconds',
  'steps',
  'score',
  'distance',
  'sector',
  'sectorName',
  'feathers',
  'shields',
  'hitsTaken',
  'fishCollected',
  'hazardsDestroyed',
  'bestCombo',
  'bestMultiplier',
  'flawlessSectors',
  'platformsLanded',
  'peakSpeedKmh',
  'traceHash',
] as const;

type SnapshotField = (typeof SNAPSHOT_FIELDS)[number];
type GoldenSnapshot = Pick<AutoplayResult, SnapshotField>;

interface GoldenCase {
  key: string;
  seed: number;
  skill: BotSkill;
  maxSeconds: number;
}

interface GoldenRoute extends GoldenCase {
  expected: GoldenSnapshot;
}

/**
 * Representative matrix (11 cases, ~45 ms of simulated play in total):
 * all four skills, three seeds, 30/60/90 s windows. Includes rookie deaths,
 * multi-sector runs, skyway landings (oracle) and boost/fire/flap actions.
 */
const CASES: readonly GoldenCase[] = [
  { key: 'rookie-20260616-30', seed: 20260616, skill: 'rookie', maxSeconds: 30 },
  { key: 'rookie-4242-60', seed: 4242, skill: 'rookie', maxSeconds: 60 },
  { key: 'pilot-20260616-60', seed: 20260616, skill: 'pilot', maxSeconds: 60 },
  { key: 'pilot-314159-30', seed: 314159, skill: 'pilot', maxSeconds: 30 },
  { key: 'pilot-20260616-90', seed: 20260616, skill: 'pilot', maxSeconds: 90 },
  { key: 'ace-20260616-90', seed: 20260616, skill: 'ace', maxSeconds: 90 },
  { key: 'ace-4242-60', seed: 4242, skill: 'ace', maxSeconds: 60 },
  { key: 'ace-314159-30', seed: 314159, skill: 'ace', maxSeconds: 30 },
  { key: 'oracle-20260616-90', seed: 20260616, skill: 'oracle', maxSeconds: 90 },
  { key: 'oracle-314159-60', seed: 314159, skill: 'oracle', maxSeconds: 60 },
  { key: 'oracle-4242-60', seed: 4242, skill: 'oracle', maxSeconds: 60 },
];

/* ------------------------------------------------------------------ */
/*  Helpers                                                             */
/* ------------------------------------------------------------------ */

function snapshotOf(result: AutoplayResult): GoldenSnapshot {
  return {
    finished: result.finished,
    seconds: result.seconds,
    steps: result.steps,
    score: result.score,
    distance: result.distance,
    sector: result.sector,
    sectorName: result.sectorName,
    feathers: result.feathers,
    shields: result.shields,
    hitsTaken: result.hitsTaken,
    fishCollected: result.fishCollected,
    hazardsDestroyed: result.hazardsDestroyed,
    bestCombo: result.bestCombo,
    bestMultiplier: result.bestMultiplier,
    flawlessSectors: result.flawlessSectors,
    platformsLanded: result.platformsLanded,
    peakSpeedKmh: result.peakSpeedKmh,
    traceHash: result.traceHash,
  };
}

function buildRoute(c: GoldenCase): GoldenRoute {
  const result = runAutoplay({ seed: c.seed, skill: c.skill, maxSeconds: c.maxSeconds });
  return { key: c.key, seed: c.seed, skill: c.skill, maxSeconds: c.maxSeconds, expected: snapshotOf(result) };
}

function readRoutesRaw(): string {
  try {
    return readFileSync(ROUTES_PATH, 'utf8');
  } catch {
    throw new Error(
      `golden routes file not found: ${ROUTES_PATH}\n` +
        'Generate it from the current simulation with:\n' +
        '  UPDATE_GOLDENS=1 npx vitest run src/game/goldenSeeds.test.ts',
    );
  }
}

function loadRoutes(): GoldenRoute[] {
  const parsed: unknown = JSON.parse(readRoutesRaw());
  if (!Array.isArray(parsed)) {
    throw new Error(`golden routes file must contain a JSON array: ${ROUTES_PATH}`);
  }
  return parsed as GoldenRoute[];
}

function writeRoutes(routes: GoldenRoute[]): void {
  mkdirSync(dirname(ROUTES_PATH), { recursive: true });
  writeFileSync(ROUTES_PATH, `${JSON.stringify(routes, null, 2)}\n`, 'utf8');
}

/* ------------------------------------------------------------------ */
/*  Golden comparison                                                   */
/* ------------------------------------------------------------------ */

describe('golden seed routes', () => {
  it('ships a golden/routes.json covering the full case matrix', () => {
    if (REGENERATE) return; // the file may be (re)created by the test below
    const routes = loadRoutes();
    expect(routes.map((r) => r.key)).toEqual(CASES.map((c) => c.key));
    for (const route of routes) {
      expect(route.seed, `${route.key}: seed must be a number`).toBeTypeOf('number');
      expect(route.skill, `${route.key}: skill must be a string`).toBeTypeOf('string');
      expect(route.maxSeconds, `${route.key}: maxSeconds must be a number`).toBeTypeOf('number');
      for (const field of SNAPSHOT_FIELDS) {
        expect(route.expected, `${route.key}: missing snapshot field "${field}"`).toHaveProperty(field);
      }
    }
  });

  it('reproduces every stored snapshot (UPDATE_GOLDENS=1 to regenerate)', () => {
    const fresh = CASES.map(buildRoute);
    if (REGENERATE) {
      writeRoutes(fresh);
      console.log(`[goldenSeeds] wrote ${fresh.length} golden routes to ${ROUTES_PATH}`);
      return;
    }

    const stored = new Map(loadRoutes().map((r) => [r.key, r]));
    for (const route of fresh) {
      const saved = stored.get(route.key);
      expect(saved, `no stored golden route for "${route.key}"`).toBeDefined();
      const diffs: string[] = [];
      for (const field of SNAPSHOT_FIELDS) {
        const expected = saved!.expected[field];
        const actual = route.expected[field];
        if (expected !== actual) {
          diffs.push(`  ${field}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        }
      }
      expect(
        diffs,
        `golden mismatch for "${route.key}" (seed ${route.seed}, skill ${route.skill}, ` +
          `${route.maxSeconds}s):\n${diffs.join('\n')}\n` +
          'If this change is intentional, regenerate the fixtures with:\n' +
          '  UPDATE_GOLDENS=1 npx vitest run src/game/goldenSeeds.test.ts',
      ).toEqual([]);
    }
  });
});

/* ------------------------------------------------------------------ */
/*  Adjacent invariants                                                 */
/* ------------------------------------------------------------------ */

describe('golden suite invariants', () => {
  it('runAutoplay is repeatable: back-to-back runs match exactly', () => {
    const options = { seed: 20260616, skill: 'oracle' as const, maxSeconds: 90 };
    const a = runAutoplay(options);
    const b = runAutoplay(options);
    expect(b).toEqual(a);
    expect(b.traceHash).toBe(a.traceHash);
  });

  it('traceHash is sensitive to seed and skill changes', () => {
    const base = runAutoplay({ seed: 20260616, skill: 'pilot', maxSeconds: 30 });
    const otherSeed = runAutoplay({ seed: 314159, skill: 'pilot', maxSeconds: 30 });
    const otherSkill = runAutoplay({ seed: 20260616, skill: 'ace', maxSeconds: 30 });
    expect(otherSeed.traceHash).not.toBe(base.traceHash);
    expect(otherSkill.traceHash).not.toBe(base.traceHash);
  });

  it('never mutates golden/routes.json during a normal run', () => {
    if (REGENERATE) return; // regeneration intentionally rewrites the file
    const before = readRoutesRaw();
    for (const c of CASES) {
      runAutoplay({ seed: c.seed, skill: c.skill, maxSeconds: c.maxSeconds });
    }
    expect(readRoutesRaw()).toBe(before);
  });

  it('keeps skill outcomes and bot actions sane', () => {
    if (REGENERATE) return;
    const byKey = new Map(loadRoutes().map((r) => [r.key, r.expected]));

    // Shared seed + window (4242 / 60 s): the rookie dies young, the oracle
    // survives the full window.
    const rookieFix = byKey.get('rookie-4242-60');
    const oracleFix = byKey.get('oracle-4242-60');
    expect(rookieFix, 'missing rookie-4242-60 fixture').toBeDefined();
    expect(oracleFix, 'missing oracle-4242-60 fixture').toBeDefined();
    expect(rookieFix!.finished).toBe('gameover');
    expect(rookieFix!.feathers).toBe(0);
    expect(oracleFix!.finished).toBe('timeout');
    expect(rookieFix!.seconds).toBeLessThan(oracleFix!.seconds);

    // Same seed + window (20260616 / 90 s): the oracle routes skyway
    // platforms, the grounded pilot never lands on them.
    const oracleSky = byKey.get('oracle-20260616-90');
    const pilotSky = byKey.get('pilot-20260616-90');
    expect(oracleSky, 'missing oracle-20260616-90 fixture').toBeDefined();
    expect(pilotSky, 'missing pilot-20260616-90 fixture').toBeDefined();
    expect(oracleSky!.platformsLanded).toBeGreaterThan(0);
    expect(oracleSky!.platformsLanded).toBeGreaterThanOrEqual(pilotSky!.platformsLanded);

    // Representative actions exercised through the bots (fresh short runs):
    // every bot flaps; pilots/oracles caw hazards; ace/oracle lean on boost.
    const rookie = runAutoplay({ seed: 20260616, skill: 'rookie', maxSeconds: 30 });
    expect(rookie.inputs.flap).toBeGreaterThan(0);
    expect(rookie.inputs.fire).toBe(0); // the novice never caws...
    expect(rookie.inputs.boost).toBe(0); // ...nor boosts

    const pilot = runAutoplay({ seed: 314159, skill: 'pilot', maxSeconds: 30 });
    expect(pilot.inputs.flap).toBeGreaterThan(0);
    expect(pilot.inputs.fire).toBeGreaterThan(0); // caws ground hazards
    expect(pilot.inputs.boost).toBe(0); // pilot ignores the boost economy

    const ace = runAutoplay({ seed: 314159, skill: 'ace', maxSeconds: 30 });
    expect(ace.inputs.fire).toBeGreaterThan(0);
    expect(ace.inputs.boost).toBeGreaterThan(0); // boost economy engaged
  });
});
