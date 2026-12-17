# Pelican Parsec — Gameplay & Ergonomics Review (baseline-v1)

- **Review tier:** baseline-v1 (first-pass, read-only). Branch `feat/v2-evolution` @ `386d73e`.
- **Method:** full read of `src/game/simulation.ts`, `types.ts`, `palettes.ts`, `rng.ts`, `src/main.ts`,
  `src/ui/Hud.ts`, `src/debugApi.ts`, `src/game/InputManager.ts`, `index.html`, `style.css`,
  `e2e/game.spec.ts`, `src/game/simulation.test.ts`, `README.md`; plus headless playtests of the
  deterministic core (4 bot policies × 5–10 seeds, up to 600 s/run, via esbuild-bundled probes in `/tmp`)
  and a live smoke test of `window.__pelican` against the running dev server. No source was modified.
Note: untracked in-flight files (`src/game/invariants.test.ts`, `src/render/PerformanceGovernor.ts`,
`src/render/V2EntityArt.ts`) appeared in the working tree from a parallel workstream during this review;
they are outside this baseline review's scope (which targets committed code @ `386d73e`) and were left
untouched. Where §5 overlaps with the in-flight invariant fuzz suite, treat the ladder/golden-seed ideas
as complementary, not redundant.
- **Perspective:** dual — a human arcade player and an automated agent (test bot / future autoplay tier).

---

## 0. Top findings (summary)

1. **The loop is genuinely fun and unusually fair for a procedural endless runner.** Odometer-scheduled
   spawns (`spawnNext`/`reactionGap`, `simulation.ts`), fixed 1/60 s deterministic core, generous i-frames
   (1.65 s feather / 1.15 s shield), and a readable combo chase make early play welcoming. The idle bot
   dies in 142–361 m on every seed — passivity is punished, action is rewarded.
2. **Floating mines at y≈3.05 sit inside the normal jump corridor and cause ~100% of naive-bot damage.**
   In 10 seeds × 300 s of the test-suite's own jump+shoot policy (`runWithBot`, `simulation.test.ts:88`),
   all 57 damage events were `mine` hits while airborne at y≈0.4–0.6. A normal jump (apex 2.72, airtime
   0.81 s) spans player-y 0→2.72; a mine at 3.05±0.26 with combined reach 1.2 collides for any player-y
   above ≈0.47. "Safe to ride under" (`README.md`) is only true while *grounded*. `slalom`'s mine at
   X+12.2 is commented "spaced past the landing zone", but a jump travels 12.6 m (15.5 m/s) to 21.9 m
   (27 m/s) — at high speed the landing/flare-down passes straight through the mine band. Fairness
   *inverts with speed*: the same pattern is safe early and clips late. This is the single best fairness
   fix available.
3. **Boost is currently negative-EV and quietly unfair.** `reactionGap()` computes gaps from
   `baseSpeedAt(distance)` (un-boosted), so boosting compresses real reaction time from ~1.14–1.32 s to
   ~0.79–0.91 s without any gap compensation. Probe: an always-boost policy dies at 1.3–3.7 km and scores
   31–108 k over 300 s, vs 175–268 k for jump+shoot — boost buys distance/score only at the cost of
   survival, and the HUD never explains the trade. Boost economy is also opaque: 55 start, 27/s drain
   (~2 s bursts), 2.2/s regen (~45 s to full), +12 per stardust.
4. **Difficulty plateaus at 1500 m and sectors are palette swaps only.** `difficultyAt()` caps at 1500 m;
   `baseSpeedAt()` caps at 27 m/s; all pattern unlocks (`pickPattern`) complete by 320 m — inside sector
   1. Every later sector is cosmetically identical. The README claim "After Event Horizon … faster speeds
   and denser patterns" describes a mechanism that does not exist in the sim. Late-game challenge is pure
   attrition (probe: even the bot accumulates 16 hits by ~9 min; sector 40 reached at 14.5 km).
5. **Caw's rule-set is the main learning curve and nothing teaches it.** Horizontal-only shots
   (`CAW_OFFSET_Y = 1.55`), asteroids clank for zero points, mines/drones/crystals pop. New players will
   spam-caw asteroids. The 8 s `ride-hint` bar (`main.ts RIDE_HINT_MS`) never mentions the
   shoot-vs-jump distinction.
6. **Score economy is healthy but combo is the real game.** 10 pts/m plus 100–250 × multiplier; probe run
   at 14.5 km scored ~415 k of which ~65% was bonus. Shields are abundant (bot collected 3–8 per 300 s;
   `shieldCache` unlocks at 70 m, 230 m cooldown), so shields — not feathers — are the true health bar,
   and mine-vs-shield is the dominant late interaction. Overshield→points conversion is a nice touch.
7. **Agent ergonomics are good but capped.** `window.__pelican` (verified live: boot, seeded restart,
   `place`, `setGodMode`, `forceGameOver`, zero console errors) plus 95 unit tests and 5 e2e specs is a
   strong base. Missing for serious agents: URL seeds, entity/scheduler dumps, frame stepping, input
   recording, and a headless CLI runner. The sim itself is Node-compatible already (vitest proves it).
8. **Human ergonomics are near-complete.** HUD hierarchy (score/combo → gauges → sector/distance →
   feathers/shields), pause that freezes the combo timer, 620 ms game-over delay preventing accidental
   restarts, ARIA live announcements, reduced-motion support, safe-area-aware touch layout, multi-touch
   union input. Gaps: portrait hides the whole center HUD column (sector/distance/speed), no caw-cooldown
   affordance, results screen shows top speed but not run duration (`RunSummary.time` exists, unused),
   results show no diagnosis of *what* killed you.
9. **No return hook.** Endless + one localStorage high score (`pelican-parsec-save-v1`). No daily seed,
   no meta, no modes, no attract/demo mode (the title is static while a competent bot exists in tests).
10. **Doc drift:** README overstates boost fairness ("guarantees reaction gaps") and post-Event-Horizon
    escalation; `slalom`'s inline comment overstates its own safety. Small but credibility-costing.

---

## 1. Core loop: what's fun, what frustrates

**Genuinely fun.** The combo chase (fish arcs, `stardustRibbon`, `starGate`) with a 3.1 s refresh window
creates real "one more arc" pressure; caw-as-offense doubles as combo fuel; sector banners every 360 m
(~15–20 s) are excellent pacing beats; the deterministic seed makes "my run vs your run" conceivable.
Two-solution design (crystal wall: jump *or* caw; mine: duck *or* caw *or* shield) is good design DNA.

**What would frustrate a human.**
- The mine/jump-corridor overlap (finding 2): deaths that feel like "I jumped correctly and still got
  clipped", especially in `slalom` and early-jump `mineField` at low speeds (bot jumps ~6 m before the
  rock at 16 m/s, so the mine at X is still ahead during the climb).
- Boost feels like a trap (finding 3) — players who discover it late will feel cheated; players who
  discover it early will just never use it. Either outcome is bad.
- Readability: mine vs drone vs crystal silhouettes must be distinguishable at 27 m/s at a glance; the
  asteroid "clank" gives no points and no explicit "this one is jumpable" signal.
- No run diagnosis: the results card lists stats but never says "5 mines, 2 drones, 1 asteroid — you died
  at 4.2 km in Violet Tides". Perceived fairness drops sharply without it.

**Dominant / weak strategies (measured).** Dominant: stay grounded, tap-jump ground hazards, caw whatever
aligns (the test bot's policy) — 175–268 k / 300 s, survives to ~6–7.5 km. Weak: idle (dies ≤ 361 m),
constant boost (dies 1.3–3.7 km, lowest scores). Not yet dominant but clearly the skill ceiling: dive
management under high mines, boost *sprints* between dense patterns, and deliberate shield stacking.
The strategy space is real but shallow — there is no reason to ever dive, and boost has no positive use
case. Both are one-parameter fixes away from being interesting (see recommendations).

## 2. Ergonomics — humans and agents

**Controls/feedback.** Keyboard/touch/gamepad parity is excellent (`InputManager.ts`, edge latching,
multi-touch union, blur-safe). Missing: caw cooldown indicator (0.22 s is short but invisible), no
onboarding moment for "asteroids are jump-only", dive is nearly useless as shipped.

**HUD.** Good hierarchy; change-cost-aware (`Hud.ts` only touches DOM on value change). Portrait drops
`.hud__center` entirely (e2e asserts it) — keep at least distance + sector number on phones.

**Pause/results/persistence.** Solid. Pause freezes sim (combo timer preserved — the pause copy even
jokes about it). Results could add: time survived, hits-by-kind, shield absorbed count, boost time,
seed + "copy seed".

**Determinism/debug.** The fixed-step core is genuinely deterministic (verified by `simulation.test.ts`
JSON-equality test and reproducible across my probes). Seeds exist only via `__pelican.setSeed/restart`;
there is **no `?seed=` URL support** — the cheapest high-value ergonomics win in the repo. Snapshot
exposes counts but not entities or scheduler state (`nextSpawnAt`, `lastPattern`); agents debugging a
spawn anomaly are blind. No frame-stepping API; agents are limited to real-time rAF.

**Headless/CLI.** `simulation.ts` imports nothing browser-related — a `npm run sim -- --seed --bot
--seconds --json` runner is a half-day of work and unlocks the whole test-ladder section below.

**Error handling.** `showFatal` retry panel, per-frame try/catch (though any mid-run exception ends the
run permanently — acceptable), storage sanitisation, audio fully optional. Good.

## 3. Forward design — evolve demo → game (prioritized, not fantasy)

**Release v2.1 — "Fairness + Identity" (small, shippable).**
1. Mine-corridor fix (Now #1 below) + second difficulty ramp: extend `difficultyAt` with a slow second
   term (e.g. gap shrink ×0.9 per 6 sectors past 2000 m) or a per-sector "surge" modifier; fix README.
2. Sector mechanical identity: per-sector pattern-weight tables in `pickPattern` (Crystal Reach:
   `crystalWall`×2 weight + floating shards; Aurora Veil: `droneRun` flocks of 3; Event Horizon:
   `mineField` + tighter gaps). One table, huge perceived variety.
3. Daily seeded run: seed = hash(UTC date); one scored attempt/day stored locally; shareable via
   `?seed=` + seed display. Reuses everything that exists.
4. Results diagnosis + run time + seed (small UI work, big fairness perception win).

**Release v2.2 — "Structure + Return hook".**
5. Checkpoint mode ("Expedition"): 3 lives per sector, sector-clear banner becomes a checkpoint; endless
   mode stays as-is. This is the cheapest path to bosses/set-pieces.
6. Set-piece encounters: every 3rd sector scripts one 20–30 s encounter from existing primitives
   (crystal-gate corridor, drone escort gauntlet, mine slalom with a guaranteed caw window). No new
   entity types needed — `spawnPattern` already schedules by odometer; add an `encounter` flag.
7. Give dive and boost positive jobs: dive = fast-fall through a "gravity well" pickup chain or under
   moving mines; boost = score multiplier ×1.5 while boosting *and* gaps scaled to boosted speed (fair),
   making boost a deliberate risk/reward sprint rather than a trap.
8. Attract/demo mode: run the skill-ladder bot on the title screen (deterministic, zero-risk showcase).
9. Meta-lite: sector-clear badges + cosmetic bike/scarf colors (pure CSS/Three material swaps, no
   gameplay coupling). Bosses (e.g. a "void whale" mine-train with weak points) only *after* the
   encounter framework exists — a boss in the current flat difficulty curve would be a speedbump, not
   a climax.

**Content pipeline:** the pattern table is already data-shaped; promote `PatternId` weights + sector
tables into one exported config object so new patterns/sectors are config + one render case, and
golden-seed tests (below) guard them.

## 4. Recommendations

### Now (this branch / next merge window)
1. **Fix the mine/jump corridor.** Raise `slalom` (X+12.2) and `mineField` (X, X+3.6) mines above the
   jump corridor — y ≥ 4.6 puts them in the same "caw-or-flap-only" band as the existing 5.15/5.35
   mines — *or* guarantee ≥ 23 m (one max-speed jump, 21.9 m) between any y≈3 mine and any ground
   hazard. Add the corridor invariant test (§5). Update the `slalom` comment and README claim.
2. **Make boost fair and worth using.** In `reactionGap`, divide `seconds` by the current speed factor
   while `player.boosting` (or schedule from `state.speed`), and/or add ×1.5 score while boosting.
   Target: boosted reaction windows ≥ 0.95 s at all distances.
3. **URL seeds.** Parse `?seed=`/`#seed=` in `main.ts` into `pendingSeed`; show the run seed on the
   results card; "copy seed" button. ~20 lines, unlocks sharing/repro/testing.
4. **Two micro-tutorials.** One-time toast on first asteroid clank ("Asteroids can't be cawed — jump
   them!") and first mine pass-under/destroy ("Mines pop with a caw — or ride under one"). Reuse the
   `ride-hint` styling.
5. **Headless metrics runner** (`npm run sim`) + promote the test bot into a reusable policy module
   (§5). This is the safety net for every future tuning change.

### Next (v2.1)
6. Sector pattern-weight tables + 1 signature hazard per sector; second difficulty ramp; README truth-fix.
7. Results diagnosis (hits-by-kind from `SimEvent.kind`, which already exists), run time, shield absorbs.
8. Daily seeded mode + local leaderboard.
9. Debug API additions (backward-compatible): `dumpEntities()`, `scheduler()` (`nextSpawnAt`,
   `lastPattern`), `step(n)` for frame-accurate agent control.

### Later (v2.2+)
10. Expedition/checkpoint mode; scripted set-piece encounters; dive/boost positive jobs; attract mode.
11. Meta-lite progression; boss framework after encounters land; per-sector SFX/ambience differentiation.

## 5. Testing strategy (highest value first)

1. **Corridor-clearance invariant (would have caught finding 2):** for every spawned pattern at every
   distance bucket, assert no pair (ground hazard, y≈3 mine) sits within 23 m, and no y≈3 mine overlaps
   a ground hazard's jump window at 27 m/s. Run over ≥ 50 seeds × full unlock range.
2. **Bot skill ladder as regression suite** (deterministic, fast, headless):
   - L0 idle → must die < 500 m on all seeds (anti-triviality).
   - L1 jump-only → survives 120 s on all seeds.
   - L2 jump+shoot (today's `runWithBot`) → survives 300 s, hits ≤ N.
   - L3 full corridor bot (adds dive-under, caw-timing, fish collection, boost sprints) → survives
     600 s, score distribution recorded. Ladder doubles as the balance dashboard: report score/hits-per-
     km/shield-intake per release; regressions = tuning alerts.
3. **Zone-based golden seeds:** curate ~8 seeds that deterministically hit each unlock band (55/70/110/
   145/210/320 m) and each sector palette; record expected pattern sequences as golden JSON; diff on
   every sim change. Determinism makes this trivial and it is the strongest guard for pattern edits.
4. **Determinism fuzz:** extend the existing single-sequence JSON-equality test to 200 randomized input
   sequences × 5 seeds (cheap; catches RNG-order regressions when new `rngNext` calls are added — e.g.
   `reactionGap` already consumes RNG, so any new spawn logic must keep call order stable).
5. **Fairness metrics from the ladder:** min reaction seconds at current (boost-inclusive) speed per
   pattern; hits-per-1000 m by kind; combo-tier distribution. Assert floors/ceilings, not exact values.
6. **E2E additions (cheap):** one 90 s ungodded real-time smoke via `__pelican` + keyboard macro loop;
   a `?seed=` load test; portrait HUD minimal-info assertion. Keep the zero-console-error invariant.
7. **Perf guard:** entity-count cap and frame-time budget already implicit in tests; add an explicit
   `entities.length < 90` assertion to the ladder (the 60 s pattern-mix test has one — promote it).

## 6. What not to break

- **Deterministic core:** no `Math.random`/DOM reads in `simulation.ts`; fixed `FIXED_DT`; same seed +
  inputs ⇒ identical state (the JSON-equality test is the contract).
- **Odometer-scheduled spawning** (`nextSpawnAt` in metres, not frames) — the source of speed-independent
  fairness; keep any boost compensation in *seconds*, never by dropping metre scheduling.
- **Event-only coupling:** sim emits `SimEvent`s; audio/HUD/renderer/FX are consumers. Never call into
  them from the sim.
- **`window.__pelican` contract** (`debugApi.ts` `PelicanSnapshot` shape) — 5 e2e specs depend on it;
  extend additively only.
- **Combo/scoring constants** referenced by tests, HUD and README: `COMBO_WINDOW = 3.1`, `COMBO_STEP = 4`,
  `MAX_MULTIPLIER = 9`, `SCORE_PER_METRE = 10`, sector length 360 m.
- **Save schema** `pelican-parsec-save-v1` + per-field sanitisation (`storage.ts`, 15 tests).
- **Input semantics:** edge latching, multi-key/multi-touch held-union, blur/visibility release
  (`InputManager.test.ts`, 33 tests).
- **Flow guards:** 620 ms game-over overlay delay; auto-pause on tab hide; fatal-screen fallback;
  every e2e spec asserts zero page/console errors — keep it that way.
- **The 75 s autopilot survival test** (`simulation.test.ts:776`) is the current fairness baseline; if
  pattern changes make it fail, that is a deliberate rebalance decision, not something to weaken.

---

### Appendix — probe data (headless, `/tmp` probes, this review only)

| policy (300 s) | seeds survived | distance range | score range | notes |
| --- | --- | --- | --- | --- |
| idle | 0/5 | 142–361 m | 2.5–9.7 k | dies to ground hazards; passivity punished |
| jump+shoot (test bot policy) | 2/5 | 5.7–7.5 km | 175–268 k | 5–8 hits; **all 57 damage events = airborne mine hits (y≈0.4–0.6)** |
| always-boost | 0/5 | 1.3–3.7 km | 31–108 k | dies fastest, scores worst; boost = trap as shipped |

600 s single run (seed 20260616, jump+shoot): 14 533 m, sector 40, 415 k score (~65% from bonus),
16 hits, died at 559 s. Boosted reaction windows: scheduled 1.14–1.32 s → effective 0.79–0.91 s.
Jump geometry: apex 2.72, airtime 0.81 s, travel 12.6–21.9 m across the speed curve.

*Review artifact — baseline-v1. Probe scripts live in `/tmp/pp-sim/` and are intentionally not part of
the repo.*
