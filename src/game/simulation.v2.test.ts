import { describe, expect, it } from 'vitest';
import {
  BOOST_FACTOR,
  CAW_OFFSET_Y,
  COYOTE_TIME,
  FIXED_DT,
  PLAYER_CENTER_Y,
  PLAYER_X,
  baseSpeedAt,
  cawPointsFor,
  createRunState,
  highestPlatformBelow,
  isBreakable,
  isHazard,
  isPickup,
  isTerrain,
  reactionGapFor,
  sectorClearBonus,
  stepGame,
  topHazardKind,
} from './simulation';
import { SECTOR_LENGTH } from './palettes';
import type { Entity, GameInput, GameState } from './types';
import { EMPTY_INPUT } from './types';

let nextId = 500000;
function testEntity(kind: Entity['kind'], x: number, y: number, overrides: Partial<Entity> = {}): Entity {
  return {
    id: nextId++,
    kind,
    x,
    y,
    baseY: y,
    vx: 0,
    bobAmp: 0,
    bobFreq: 1,
    phase: 0,
    age: 0,
    radius: 1,
    alive: true,
    hp: 1,
    rot: 0.5,
    seed: 0.5,
    ...overrides,
  };
}

function quiet(seed = 1234): GameState {
  const s = createRunState(seed);
  s.nextSpawnAt = Number.MAX_SAFE_INTEGER;
  return s;
}

function addPlatform(s: GameState, x: number, top: number, w: number): Entity {
  const e = testEntity('platform', x, top, { radius: w * 0.5, w, baseY: top, hp: 1 });
  s.entities.push(e);
  return e;
}

function flapPressed(): GameInput {
  return { ...EMPTY_INPUT, flapHeld: true, flapPressed: true };
}

describe('V2 entity classification', () => {
  it('adds sweeper hazards and neutral skyway terrain', () => {
    expect(isHazard('sweeper')).toBe(true);
    expect(isBreakable('sweeper')).toBe(true);
    expect(cawPointsFor('sweeper')).toBe(180);
    expect(isTerrain('platform')).toBe(true);
    expect(isHazard('platform')).toBe(false);
    expect(isPickup('platform')).toBe(false);
    expect(isBreakable('platform')).toBe(false);
    expect(isPickup('sweeper')).toBe(false);
    expect(cawPointsFor('platform')).toBe(0);
  });

  it('a caw shot destroys an aligned sweeper for 180 × combo', () => {
    const s = quiet();
    const sweeper = testEntity('sweeper', PLAYER_X + 2.6, CAW_OFFSET_Y, { radius: 0.62, bobAmp: 0 });
    s.entities.push(sweeper);
    stepGame(s, FIXED_DT, { ...EMPTY_INPUT, firePressed: true });
    for (let i = 0; i < 12 && s.stats.hazardsDestroyed === 0; i++) stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.stats.hazardsDestroyed).toBe(1);
    expect(sweeper.alive).toBe(false);
    expect(s.bonusScore).toBe(180);
    expect(s.combo.count).toBe(1);
    expect(s.stats.hitsByKind.sweeper).toBe(0);
  });
});

describe('skyway platform physics', () => {
  it('lands on a platform only when descending onto its top surface', () => {
    const s = quiet();
    addPlatform(s, PLAYER_X, 3.2, 60);
    s.player.grounded = false;
    s.player.y = 3.5;
    s.player.vy = -1;
    s.player.coyote = 0;
    let landedAt = -1;
    const landTops: number[] = [];
    for (let i = 0; i < 40; i++) {
      stepGame(s, FIXED_DT, EMPTY_INPUT);
      for (const ev of s.events) if (ev.type === 'land') landTops.push(ev.y ?? -1);
      if (s.player.grounded) {
        landedAt = i;
        break;
      }
    }
    expect(landedAt).toBeGreaterThanOrEqual(0);
    expect(s.player.y).toBeCloseTo(3.2, 5);
    expect(s.player.vy).toBe(0);
    expect(landTops).toContain(3.2);
    expect(s.stats.platformsLanded).toBe(1);
    // Still supported while the wide deck slides underneath.
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.player.grounded).toBe(true);
    expect(s.player.y).toBeCloseTo(3.2, 5);
  });

  it('flying up through a platform does not snap; releasing above it lands on top', () => {
    const s = quiet();
    addPlatform(s, PLAYER_X, 3.2, 80);
    stepGame(s, FIXED_DT, flapPressed());
    let passedTop = false;
    let landedAscending = false;
    for (let i = 0; i < 160; i++) {
      stepGame(s, FIXED_DT, { ...EMPTY_INPUT, flapHeld: true });
      expect(s.player.y).toBeLessThanOrEqual(5.0001);
      if (s.player.y > 3.5) {
        passedTop = true;
        expect(s.player.grounded).toBe(false); // one-way from below
        break;
      }
    }
    expect(passedTop).toBe(true);
    expect(landedAscending).toBe(false);
    let landedTop = -1;
    for (let i = 0; i < 200; i++) {
      stepGame(s, FIXED_DT, EMPTY_INPUT);
      if (s.player.grounded) {
        landedTop = s.player.y;
        break;
      }
    }
    expect(landedTop).toBeCloseTo(3.2, 4);
    expect(s.player.grounded).toBe(true);
    expect(s.stats.platformsLanded).toBe(1);
  });

  it('falls off when the deck slides out from under the player and lands on the road', () => {
    const s = quiet();
    addPlatform(s, PLAYER_X, 3.2, 1.2); // leaves the lane quickly
    s.player.grounded = true;
    s.player.y = 3.2;
    s.player.vy = 0;
    let leftDeck = false;
    for (let i = 0; i < 30; i++) {
      stepGame(s, FIXED_DT, EMPTY_INPUT);
      if (!s.player.grounded) {
        leftDeck = true;
        break;
      }
    }
    expect(leftDeck).toBe(true);
    expect(s.player.y).toBeLessThanOrEqual(3.2);
    let reachedRoad = false;
    for (let i = 0; i < 200; i++) {
      stepGame(s, FIXED_DT, EMPTY_INPUT);
      if (s.player.grounded) {
        reachedRoad = true;
        break;
      }
    }
    expect(reachedRoad).toBe(true);
    expect(s.player.y).toBe(0);
  });

  it('holding dive drops through a platform and skips all platform landings', () => {
    const s = quiet();
    addPlatform(s, PLAYER_X, 3.2, 80);
    s.player.grounded = true;
    s.player.y = 3.2;
    s.player.vy = 0;
    stepGame(s, FIXED_DT, { ...EMPTY_INPUT, diveHeld: true });
    expect(s.player.grounded).toBe(false);
    expect(s.player.y).toBeLessThan(3.2);
    const landTops: number[] = [];
    for (let i = 0; i < 120; i++) {
      stepGame(s, FIXED_DT, { ...EMPTY_INPUT, diveHeld: true });
      for (const ev of s.events) if (ev.type === 'land') landTops.push(ev.y ?? -1);
      if (s.player.grounded) break;
    }
    expect(s.player.grounded).toBe(true);
    expect(s.player.y).toBe(0);
    expect(landTops).not.toContain(3.2);
    expect(s.stats.platformsLanded).toBe(0);
  });

  it('a one-frame dive tap cannot re-land on the same platform', () => {
    const s = quiet();
    addPlatform(s, PLAYER_X, 3.2, 80);
    s.player.grounded = true;
    s.player.y = 3.2;
    s.player.vy = 0;
    stepGame(s, FIXED_DT, { ...EMPTY_INPUT, diveHeld: true });
    expect(s.player.grounded).toBe(false);
    expect(s.player.dropThrough).toBeGreaterThan(0);
    // Release dive immediately; the grace timer must carry us below the deck.
    let reLandedOnDeck = false;
    const landTops: number[] = [];
    for (let i = 0; i < 180; i++) {
      stepGame(s, FIXED_DT, EMPTY_INPUT);
      for (const ev of s.events) if (ev.type === 'land') landTops.push(ev.y ?? -1);
      if (s.player.grounded) {
        reLandedOnDeck = s.player.y > 0.05;
        break;
      }
    }
    expect(reLandedOnDeck).toBe(false);
    expect(s.player.grounded).toBe(true);
    expect(s.player.y).toBe(0);
    expect(landTops).not.toContain(3.2);
    expect(s.stats.platformsLanded).toBe(0);
  });

  it('coyote time allows a jump just after sliding off a platform', () => {
    const s = quiet();
    addPlatform(s, PLAYER_X, 2.8, 1.1);
    s.player.grounded = true;
    s.player.y = 2.8;
    s.player.vy = 0;
    for (let i = 0; i < 30 && s.player.grounded; i++) stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.player.grounded).toBe(false);
    expect(s.player.coyote).toBeGreaterThan(0);
    stepGame(s, FIXED_DT, flapPressed());
    expect(s.events.some((e) => e.type === 'jump')).toBe(true);
    expect(s.player.vy).toBeGreaterThan(5);
    expect(s.player.coyote).toBe(0);
  });

  it('coyote time expires: a late press becomes a wing flap, not a jump', () => {
    const s = quiet();
    addPlatform(s, PLAYER_X, 2.8, 1.1);
    s.player.grounded = true;
    s.player.y = 2.8;
    s.player.vy = 0;
    for (let i = 0; i < 30 && s.player.grounded; i++) stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.player.grounded).toBe(false);
    const frames = Math.ceil(COYOTE_TIME / FIXED_DT) + 2;
    for (let i = 0; i < frames; i++) stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.player.coyote).toBe(0);
    stepGame(s, FIXED_DT, flapPressed());
    expect(s.events.some((e) => e.type === 'jump')).toBe(false);
    expect(s.events.some((e) => e.type === 'flap')).toBe(true);
    expect(s.player.vy).toBeLessThan(0);
  });

  it('highestPlatformBelow honours overlap, maxTop and nearY filters', () => {
    const s = quiet();
    addPlatform(s, PLAYER_X, 2.4, 6);
    addPlatform(s, PLAYER_X + 0.5, 3.6, 6);
    addPlatform(s, PLAYER_X, 4.6, 6); // above the query below
    addPlatform(s, PLAYER_X + 20, 3.9, 6); // out of the lane
    expect(highestPlatformBelow(s)).toBe(4.6);
    expect(highestPlatformBelow(s, 4.0)).toBe(3.6);
    expect(highestPlatformBelow(s, 3.0)).toBe(2.4);
    expect(highestPlatformBelow(s, 5.0, 2.4)).toBe(2.4);
    expect(highestPlatformBelow(s, 5.0, 1.1)).toBe(0);
    expect(highestPlatformBelow(s, 2.0)).toBe(0);
  });

  it('platforms survive until their whole width has scrolled off-screen', () => {
    const s = quiet();
    const deck = addPlatform(s, PLAYER_X + 40, 3.2, 20);
    s.speed = 15.5;
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(deck.alive).toBe(true);
    // Teleport the centre near the despawn edge: with w=20 its right half is still visible.
    deck.x = -12.6 + 3; // centre x + 10 = +0.4 > DESPAWN_X
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(deck.alive).toBe(true);
    deck.x = -25;
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(deck.alive).toBe(false);
    expect(s.entities.includes(deck)).toBe(false);
  });
});

describe('sector-clear & flawless bonuses', () => {
  it('rewards a clean sector crossing and emits a clean sector event', () => {
    const s = quiet(77);
    s.distance = SECTOR_LENGTH - 0.1;
    s.nextSpawnAt = Number.MAX_SAFE_INTEGER;
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    expect(s.sector).toBe(1);
    const ev = s.events.find((e) => e.type === 'sector');
    expect(ev).toBeDefined();
    expect(ev!.clean).toBe(true);
    expect(ev!.value).toBe(sectorClearBonus(1, true));
    expect(ev!.value).toBe(1500);
    expect(s.bonusScore).toBe(1500);
    expect(s.stats.sectorClears).toBe(1);
    expect(s.stats.flawlessSectors).toBe(1);
    expect(s.score).toBe(Math.floor(s.distance * 10) + 1500);
    expect(s.sectorSignaturePending).toBe(true);
    expect(s.sectorHitsBaseline).toBe(0);
  });

  it('pays only the base bonus when a hit happened, then restores flawless next sector', () => {
    const s = quiet(78);
    s.stats.hitsTaken = 2;
    s.stats.hitsByKind.mine = 2;
    s.distance = SECTOR_LENGTH - 0.1;
    s.nextSpawnAt = Number.MAX_SAFE_INTEGER;
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    const first = s.events.find((e) => e.type === 'sector')!;
    expect(first.clean).toBe(false);
    expect(first.value).toBe(500);
    expect(s.stats.flawlessSectors).toBe(0);
    expect(s.stats.sectorClears).toBe(1);
    expect(s.sectorHitsBaseline).toBe(2);
    expect(s.bonusScore).toBe(500);

    // No new damage before the next boundary: clean again, and the base rises.
    s.entities.length = 0;
    s.nextSpawnAt = Number.MAX_SAFE_INTEGER;
    s.distance = SECTOR_LENGTH * 2 - 0.1;
    stepGame(s, FIXED_DT, EMPTY_INPUT);
    const second = s.events.find((e) => e.type === 'sector')!;
    expect(second.clean).toBe(true);
    expect(second.value).toBe(sectorClearBonus(2, true));
    expect(second.value).toBe(1750);
    expect(s.bonusScore).toBe(2250);
    expect(s.stats.flawlessSectors).toBe(1);
    expect(s.stats.sectorClears).toBe(2);
  });

  it('sectorClearBonus escalates per cleared sector and clamps bad input', () => {
    expect(sectorClearBonus(1, false)).toBe(500);
    expect(sectorClearBonus(2, false)).toBe(750);
    expect(sectorClearBonus(3, false)).toBe(1000);
    expect(sectorClearBonus(1, true) - sectorClearBonus(1, false)).toBe(1000);
    expect(sectorClearBonus(0, false)).toBe(500);
    expect(sectorClearBonus(Number.NaN, true)).toBe(1500);
    expect(sectorClearBonus(100, false)).toBeGreaterThan(sectorClearBonus(6, false));
  });

  it('topHazardKind reports the most frequent damage source with deterministic tie-breaks', () => {
    expect(topHazardKind({ mine: 0, asteroid: 0 })).toBeNull();
    expect(topHazardKind({})).toBeNull();
    expect(topHazardKind({ asteroid: 1, crystal: 3, sweeper: 2 })).toEqual({ kind: 'crystal', count: 3 });
    expect(topHazardKind({ mine: 2, sweeper: 2 })).toEqual({ kind: 'mine', count: 2 });
    expect(topHazardKind({ asteroid: 5 })).toEqual({ kind: 'asteroid', count: 5 });
    expect(topHazardKind({ drone: -4, crystal: 1 })).toEqual({ kind: 'crystal', count: 1 });
  });
});

describe('fairness spacing helpers', () => {
  it('boost compensation keeps reaction time at least 0.9s at the boosted pace', () => {
    for (const distance of [0, 360, 1500, 5000, 50000]) {
      const boosted = baseSpeedAt(distance) * BOOST_FACTOR;
      for (const sector of [0, 2, 5, 11]) {
        for (const roll of [0, 0.35, 0.7, 1]) {
          const gap = reactionGapFor(distance, sector, boosted, roll, 0);
          expect(gap).toBeGreaterThan(0);
          expect(gap / boosted).toBeGreaterThanOrEqual(0.9 - 1e-9);
        }
      }
    }
  });

  it('boosting widens the gap proportionally instead of compressing reaction time', () => {
    const base = baseSpeedAt(800);
    const normal = reactionGapFor(800, 1, base, 0.5, 4);
    const boosted = reactionGapFor(800, 1, base * BOOST_FACTOR, 0.5, 4);
    expect(boosted).toBeGreaterThan(normal);
    // extra is not scaled, so compare pure window parts.
    const normalWin = reactionGapFor(800, 1, base, 0.5, 0);
    const boostWin = reactionGapFor(800, 1, base * BOOST_FACTOR, 0.5, 0);
    expect(boostWin / normalWin).toBeCloseTo(BOOST_FACTOR, 5);
  });

  it('late sector cycles add a modest, bounded density surge', () => {
    const early = reactionGapFor(2000, 2, 25, 0.5, 0);
    const late = reactionGapFor(2000, 12, 25, 0.5, 0);
    expect(late).toBeLessThan(early);
    expect(late / early).toBeGreaterThanOrEqual(0.85 - 1e-9);
    expect(late / early).toBeLessThanOrEqual(0.9501);
    const floor = reactionGapFor(50000, 1000, 25, 0, 0) / 25;
    expect(floor).toBeGreaterThanOrEqual(0.9 - 1e-9);
    expect(reactionGapFor(0, 0, 0, 0.5, 7)).toBe(
      baseSpeedAt(0) * (1.32 + 0.18) + 7,
    );
    expect(Number.isFinite(reactionGapFor(0, 0, 0, Number.NaN, 0))).toBe(true);
  });
});

describe('jump-corridor fairness regression', () => {
  it('a jump-only rider (no caw, no boost, no dive) takes zero hits across 32 seeds x 50 s', () => {
    const seeds = [20260616, 4242, 314159, 777];
    for (let i = 0; i < 28; i++) seeds.push((0x9e3779b9 + i * 7919 + 17) >>> 0);
    const leadSeconds = 0.35;
    for (const seed of seeds) {
      const s = createRunState(seed);
      for (let step = 0; step < 50 * 60 && s.phase === 'playing'; step++) {
        let jump = false;
        if (s.player.grounded) {
          const speed = Math.max(1, s.speed);
          for (const e of s.entities) {
            if (!e.alive || !isHazard(e.kind)) continue;
            if (e.kind !== 'asteroid' && e.kind !== 'crystal') continue;
            const t = (e.x - PLAYER_X) / speed;
            if (t > 0.01 && t < leadSeconds && e.baseY < 2.3) {
              jump = true;
              break;
            }
          }
        }
        stepGame(s, FIXED_DT, jump ? { ...EMPTY_INPUT, flapHeld: true, flapPressed: true } : EMPTY_INPUT);
      }
      expect(s.phase, `seed ${seed} died during a no-caw jump-only run`).toBe('playing');
      expect(s.stats.hitsTaken, `seed ${seed} took a jump-corridor hit`).toBe(0);
    }
  });
});
