# Pelican Parsec — Agent Guide

For automated agents and power users who want to **play, test, replay, profile and extend** the game.
Verified against `feat/v2-evolution` (190 unit tests + 11 e2e specs passing). Gameplay lives in a
deterministic, renderer-agnostic core (`src/game/simulation.ts`); everything else is presentation.

---

## 1. Fast start

```bash
npm install            # once
npm run dev            # Vite dev server → http://127.0.0.1:5173
npm test               # Vitest: 190 tests across 11 files (~0.7 s)
npm run test:e2e       # Playwright: 11 browser specs (~1.7 min, software WebGL)
npm run check          # typecheck + unit tests + production build
npm run build          # tsc --noEmit && vite build → dist/
npm run preview        # serve dist/ → http://127.0.0.1:4173
```

First e2e run only: `npx playwright install chromium`. The e2e config starts (or **reuses**) the
dev server on `127.0.0.1:5173`; point it elsewhere with `PELICAN_BASE_URL=http://127.0.0.1:4173 npm run test:e2e`.

### Headless autoplay CLI (no browser)

`npm run autoplay` runs `tsx scripts/autoplay.ts`. Flags: `--seed <n>` (default `20260616`),
`--skill rookie|pilot|ace|oracle` (default `pilot`), `--seconds <n>` (default `120`), `--json`, `--ladder`
(all four skills, same seed). Bad args exit 1 with a stderr message. With `npm run` you need `--`:

```bash
npm run autoplay -- --seed 777 --skill pilot --seconds 30 --json
npm run autoplay -- --seed 777 --skill rookie --seconds 20     # text summary
npm run autoplay:ladder                                        # = --ladder --seconds 120
```

Real output (`--seed 777 --skill rookie --seconds 20`):

```text
Pelican Parsec autoplay — skill: rookie, seed: 777
finished: gameover after 14.0s (842 steps)
distance 234 m | score 4471 | sector 0 (Nebula Gardens)
feathers 0 | shields 0 | hits 3 | fish 16 | destroyed 0
best combo 7 (x2) | flawless sectors 0 | platforms 0 | peak speed 64.4 km/h
inputs: flap 3 | fire 0 | dive 0 | boost 0
traceHash: 596363c3
death: asteroid at 234 m (sector 0, t=14.0s)
```

`--json` emits the full `AutoplayResult` (see §4). The ladder on the default seed shows the intended
tier separation: rookie dies ~15 s in; pilot/ace/oracle survive 120 s with 0 hits.

---

## 2. Deterministic browser automation

### URL parameters (`src/game/runOptions.ts`, parsed once at boot)

| Param | Values | Effect |
| --- | --- | --- |
| `?seed=` | decimal or `0x` hex, `0..0xffffffff` | Fixed route; shown on title (`#seed-display`). `0` normalises to `0x9e3779b9`. Alone it does **not** auto-start. |
| `?autoplay=` | `off\|rookie\|pilot\|ace\|oracle`; `1/true/yes/on` → `pilot` | Selects the bot; any non-`off` value auto-starts the run. |
| `?daily=1` | truthy | Today's shared seed, auto-start, label `daily`, human flight unless combined with `autoplay=`. |
| `?autostart=1` / `?play=1` | truthy | Start immediately (random or `?seed=` route if no autoplay/daily). |
| `?quality=high` | `high` or `fixed` → high; anything else (incl. `off`/`low`/`max`) → auto | Pins adaptive resolution off (`renderScale = 1`) for reproducible captures. |
| `?muted=0\|1` | truthy/falsy forms | Forces mute for this tab (overrides saved setting). |

Auto-start seed priority: `daily` → `?seed=` → `DEFAULT_AUTOPLAY_SEED` (20260616, label `autoplay`) → random.

### Determinism model

- Fixed step `FIXED_DT = 1/60 s`; the rAF loop runs at most 5 steps per frame (no spiral after stalls).
  `stepGame(state, dt, input)` clamps `dt` to `MAX_STEP = 0.05` and is a no-op outside `phase === 'playing'`.
- All randomness is seeded Mulberry32 on `state.rngState` (`src/game/rng.ts`); the sim never reads
  `Math.random()` or the DOM. Spawns are scheduled by **odometer distance**, not frames.
- **Daily seed** = UTC calendar day as `YYYYMMDD` (`dailySeedFromDate`), e.g. `20261217`. Rolls over at UTC midnight.
- **Ride Again / Enter on gameover**: deterministic labels (`seed`/`daily`/`autoplay`) replay the same
  seed + autopilot exactly; a `random` route rerolls. "Copy seed link" builds `?seed=<n>` share URLs.

---

## 3. `window.__pelican` debug bridge

Attached at boot (`src/debugApi.ts` types, `src/main.ts` `makeDebugApi`). Mutating calls are no-ops
in the wrong phase. `snapshot()` returns a JSON-safe `PelicanSnapshot`.

| Method | Signature → result |
| --- | --- |
| `snapshot()` | → full state (fields below) |
| `start()` | force-start a fresh run from any phase (uses pending/URL seed, current autopilot selection) |
| `restart(seed?)` | restart immediately; optional seed is normalised and bound to the new run (bot re-bound too) |
| `pause()` / `resume()` | phase transitions; no-op in the wrong phase |
| `forceGameOver()` | → `true` only if it ended a `playing` run |
| `setGodMode(on)` | hazards/flow without dying (damage skipped while on) |
| `setSeed(seed)` | stages a seed for the **next** run only (does not restart) |
| `setSector(index)` | → `true` iff `playing`; teleports to `index*360 + 4 m`, clears lane/projectiles, sets `lastPattern = 'debug-reset'` and arms the sector signature set-piece as the very next spawn (never the run opening) |
| `place(kind, dx, dy)` | → new entity id or `null` (not `playing`/unknown kind). `dx` = metres ahead of the player. **`dy` semantics:** for `'platform'` it is the deck's **absolute top height** (clamped ≥ 0.5, width 5.6); for every other kind it is an offset above the player's centre. Sweepers get `bobAmp 0.6 / bobFreq 1.35`, drones drift `vx -1.35`. Kinds: `fish stardust shield asteroid mine drone crystal sweeper platform`. |
| `stepSim(steps, input?)` | advances `clamp(steps, 0, 7200)` fixed steps **inside one call** and returns a fresh snapshot. Uses the engaged bot's `decide()` when autopilot is active; otherwise applies `input` (`{flapHeld, diveHeld, boostHeld, flapPressed, firePressed}`, all default false — note the same input repeats every step, so use `stepSim(1, {flapPressed: true})` for a single tap). Resets the frame accumulator; processes events (SFX/HUD side effects) each step. `flapPressed`/`firePressed` apply like a tap on the **first step only**; held flags (`flapHeld`, `diveHeld`, `boostHeld`) persist across all steps. Batches reaching 30 fixed steps since the last rendered frame flush transient popups/rings/banners so fast-forwarding cannot pile FX into one frame (state, HUD values and overlays are kept). |
| `dumpEntities()` | → `DebugEntity[]`: `{id, kind, x, dx, y, baseY, radius, w?, bobAmp, bobFreq, alive, age}` (`dx` = signed distance ahead of player) |
| `scheduler()` | → `{nextSpawnAt, distanceToNextSpawn, lastPattern, sectorSignaturePending, lastShieldAt, lastShieldCooldownRemaining, rngState}` |
| `setAutoplay(setting)` | → `true` when autopilot is/will be engaged. `'off'` or a skill; mid-run it (re)creates the bot on the live state and resets its memory. |
| `setAutoQuality(enabled)` | `false` pins full resolution (`renderScale = 1`) for reproducible captures |
| `rendererStats()` | → `RendererStats` (below) |

Key snapshot fields: `phase` (`title|playing|paused|gameover`), `overlay` (`none|title|pause|gameover-pending|gameover`),
`seed`/`seedLabel` (`random|seed|daily|autoplay`)/`urlSeed`, `autopilot` (`{enabled, skill, selected}`),
`scheduler` (as above), `stats` (`RunStats` incl. `hitsByKind: Record<'asteroid'|'mine'|'drone'|'crystal'|'sweeper', number>`,
`sectorClears`, `flawlessSectors`, `platformsLanded`), `entities/hazards/pickups/platforms/projectiles` counts,
`player` (`y vy grounded feathers shields wingEnergy boostEnergy boosting invulnerable coyote`),
`combo`, `godMode`, `highScore/bestDistance/runs/muted`, `popups`, `peakSpeedKmh`,
`camera` (`{aspect, fov, z, camZ, x, viewW, viewH}`), and
`renderer`: `{calls, triangles, sceneObjects, sceneTriangles, width, height, pixelRatio, bloomStrength,
renderScale, fpsEstimate, autoQuality, governorReductions, governorUpgrades, liveParticles}`.

### Playwright snippets (base `http://127.0.0.1:5173`)

```ts
import type { PelicanSnapshot, DebugEntity, DebugScheduler } from '../src/debugApi'; // typed, optional

// A) Autoplay a seed to an exact result (setup + stepping in ONE evaluate — rAF can't interleave):
await page.goto('http://127.0.0.1:5173/?seed=20260616&autoplay=oracle&quality=high');
await page.waitForFunction(() => !!window.__pelican);
const snap = await page.evaluate(() => {
  const api = window.__pelican;
  api.restart(20260616);        // oracle stays bound from ?autoplay=oracle
  return api.stepSim(7200);     // 120 s of fixed steps
});
// snap.score / distance / sector / stats match:
//   npx tsx scripts/autoplay.ts --seed 20260616 --skill oracle --seconds 120 --json
// B) Compose a screenshot scene (requires phase 'playing')
await page.evaluate(() => {
  const api = window.__pelican;
  api.setGodMode(true);
  api.setSector(2);                  // Solar Forge
  api.place('platform', 12, 3.2);    // dy = absolute deck top
  api.place('sweeper', 18, 2.4);     // dy = above player centre
  api.place('mine', 8, 4.9);
});
await page.screenshot({ path: 'scene.png' });

// C) Pause / resume
await page.evaluate(() => window.__pelican.pause());
const overlay = await page.evaluate(() => window.__pelican.snapshot().overlay); // 'pause'
await page.evaluate(() => window.__pelican.resume());

// D) Inspect entities + spawn scheduler
const info = await page.evaluate(() => ({
  entities: window.__pelican.dumpEntities() as DebugEntity[],
  scheduler: window.__pelican.scheduler() as DebugScheduler,
}));

// E) Quality pin + perf telemetry
await page.evaluate(() => window.__pelican.setAutoQuality(false));
const stats = await page.evaluate(() => window.__pelican.rendererStats());
// stats.renderScale === 1, stats.autoQuality === false
```

---

## 4. Autoplay policy & `runAutoplay` API

`src/game/autoplay.ts` — bots read only the current `GameState` plus their own counters; no randomness,
no state mutation. Same seed + skill ⇒ byte-identical run, proven by an FNV-1a-style hash.

```ts
import { runAutoplay, runAutoplayMany, createBot, BOT_SKILLS } from './autoplay';

const r = runAutoplay({ seed: 777, skill: 'pilot', maxSeconds: 30 });
// r: { seed, skill, finished: 'gameover'|'timeout', seconds, steps, score, distance, sector,
//      sectorName, feathers, shields, hitsTaken, fishCollected, hazardsDestroyed, bestCombo,
//      bestMultiplier, flawlessSectors, platformsLanded, peakSpeedKmh, traceHash,
//      inputs: {flap, fire, dive, boost}, death?: {time, distance, sector, kind} | null,
//      traceLines?: string[] }   // traceLines only with trace: true; options: seed, skill,
//                               // maxSeconds (clamped 0.1..3600, default 120), godMode, trace
```

- `traceHash` — 8-hex-char hash over seed, skill index and every step's (step #, input bits,
  distance, player y/vy, feathers+shields). The stable fingerprint of a run: same inputs ⇒ same hash.
- **Skill ladder** (`BOT_SKILLS` order): `rookie` reacts at 0.11 s lead, skips every 4th jump window,
  never caws or boosts — dies early on every seed. `pilot` — grounded rider: 0.35 s lead jumps, taps
  caw at aligned breakables. `ace` — pilot + hysteresis boost bursts on clear roads + hold-jumps under
  overhead hazards. `oracle` — ace + deliberate one-way skyway routing (controlled climb onto decks
  2.2–4.5 m high, rides to the far edge).
- **`BotController` contract**: `{ readonly skill, reset(seed?), decide(state, dt) → GameInput }`;
  `decide` is called once per fixed step *before* `stepGame` and must be pure. `createBot` throws
  `TypeError` on unknown skills; `reset()` rewinds bot memory so a reused bot stays deterministic.
- **Assisted runs never affect the human personal best**: `main.ts` treats `bot !== null` as assisted —
  no high-score write, no "new best" badge, results show the "Autopilot demo" kicker.
- **Adding/verifying a skill**: extend `BOT_SKILLS` + `isBotSkill` + `createBot`, then follow
  `src/game/autoplay.test.ts`: ladder tests pin *ordering* invariants (rookie dies on every seed,
  pilot survives cleanly, ace/oracle ≥ pilot, oracle out-scores) across `LADDER_SEEDS = [20260616, 777, 4242]`.
  **Golden seeds (already in the tree)**: `src/game/goldenSeeds.test.ts` replays 11 representative
  cases from `src/game/golden/routes.json` (all 4 skills × seeds 20260616/4242/314159 × 30/60/90 s)
  and compares exact `score/distance/sector/stats/traceHash` fields, with adjacent determinism and
  fixture-immutability invariants. After an **intentional** sim/pattern/bot tuning change, refresh
  fixtures with `UPDATE_GOLDENS=1 npx vitest run src/game/goldenSeeds.test.ts`, then review the JSON
  diff like any other balance change. Never regenerate just to make a red test green.

---

## 5. Content authoring recipes

**Add a spawn pattern**
1. `src/game/patterns.ts`: add the id to `PATTERN_IDS`; add weighted entries to the relevant
   `SECTOR_POOLS` lists (optional `minDistance` gate); optionally to `SECTOR_SIGNATURES`
   (first non-opening set-piece per sector) and `REPEAT_DAMPING`.
2. `src/game/simulation.ts`: add a `case '<id>':` in `spawnPattern()` — place entities at `SPAWN_X`
   (14.5) via `addEntity/addPlatform/addFishLine` and `return reactionGap(state, extra)`.
3. New visual kind ⇒ `types.ts` kind unions, `DEFAULT_RADIUS` (simulation.ts), `KIND_RADIUS` (main.ts,
   enables `place()`), hazard/destroy rules (`isHazard`/`isBreakable`/`cawPointsFor`), pooling in
   `EntityFactory.ts` (+ palette-reactive art in `V2EntityArt.ts`), event FX in `GameRenderer.handleEvents`.
4. Tests: `patterns.test.ts` guards pool/signature validity and reachability; behaviour goes in
   `simulation.v2.test.ts`-style suites; fuzz in `invariants.test.ts`.

**Add a sector palette** — append a `SectorPalette` (16 hex/number fields) to `PALETTES` in
`src/game/palettes.ts` (`SECTOR_LENGTH = 360`; palette/sector-number cycle `% 6`). Pattern pools and
signatures cycle by `sector % SECTOR_COUNT` (6) — extend those too for a genuine 7th sky. Music: add a
`SECTOR_MUSIC` entry (`root`, `prog`, `padWave`, `padCutoff`, `arpWave`, `arpOct`, `subOct`, …) in
`src/audio/AudioEngine.ts`; `setSector(index)` wraps by `% SECTOR_MUSIC.length`. HUD/renderer recolor automatically.

**Tuning knobs** — `simulation.ts` constants block (lines ~31–76): `JUMP_VY`, `GRAVITY`, `FLAP_*`,
`BOOST_*`, `COMBO_WINDOW/STEP`, `MAX_MULTIPLIER`, `SPAWN_START_DISTANCE`, …; difficulty curves in
`difficultyAt()` (caps at 1500 m) and `baseSpeedAt()` (caps ~27 m/s); fairness spacing in
`reactionGapFor()` (boost-compensated, late-sector surge).

**Keep determinism** — no `Math.random()`/DOM in the sim; draw only from `rngNext/rngRange/rngInt(state)`
(uint32 `rngState`); `pickPatternFor` draws exactly once per pick; schedule spawns by distance; keep bots pure.

---

## 6. Testing map (all green: 190 unit + 11 e2e)

| File | Tests | Guards |
| --- | --- | --- |
| `src/game/simulation.test.ts` | 43 | physics, scoring/combo, shields, god mode, sector events, palette cycling, same-seed determinism, 60 s pattern mix, autopilot survival (75 s + boosted stress via internal `runWithBot`) |
| `src/game/simulation.v2.test.ts` | 19 | sweeper class/caw value, platform landing/dive-through/coyote/despawn, sector-clear & flawless bonuses, `reactionGapFor` boost compensation + late surge |
| `src/game/patterns.test.ts` | 9 | director validity, reachability/signature cycling, distance gates + shield cooldown, repeat damping, single-draw determinism, signature-first spawn |
| `src/game/invariants.test.ts` | 18 | byte-identical determinism (incl. divergent dt), god-mode & normal fuzz, phase no-op semantics, rng purity/replay, sector tracking, `summarizeRun` mirroring |
| `src/game/autoplay.test.ts` | 20 | API guards, `decide` purity, `runAutoplay` byte-identical/divergent, ladder ordering across tuning seeds, result shape, trace lines |
| `src/game/goldenSeeds.test.ts` | 6 | 11 exact golden routes across 4 skills × 3 seeds × 30/60/90 s (`golden/routes.json`), determinism/traceHash/fixture-immutability invariants |
| `src/game/runOptions.test.ts` | 8 | URL parsing (seeds, aliases, daily/autostart/quality/mute), malformed queries, daily seed math, share URLs |
| `src/game/InputManager.test.ts` | 33 | edge latching, native-control Enter/Space activation, multi-key/pointer, blur/visibility release, Node no-ops |
| `src/game/storage.test.ts` | 17 | corrupt JSON, sanitisation/clamping, throwing storage |
| `src/audio/AudioEngine.test.ts` | 4 | Node/headless safety, full-API no-throw |
| `src/render/PerformanceGovernor.test.ts` | 13 | governor windows, clamps, cooldowns |
| `e2e/game.spec.ts` | 11 | desktop playthrough; systems & persistence; secondary controls; audio unlock; daily/replay/copy-link (success + denied clipboard); URL-seed + autoplay **parity with headless `runAutoplay`**; V2 debug bridge (self-contained determinism, visual reconciliation, quality pin); mobile 844×390 ↔ 390×844; native dialogs/keyboard/focus/cancel; reduced motion; 320×568 phone layout/targets/scroll |

---

## 7. Known limits & gotchas

- **E2E renders with software WebGL** (`--use-angle=swiftshader`): object/triangle counts are valid
  and deterministic, but fps/frame timings are **not** representative of real GPUs.
- **Audio needs a user gesture**: `AudioContext` unlocks on first pointerdown/keydown; headless runs
  are silent and `AudioEngine` is a safe no-throw in Node. `?muted=1` forces tab mute.
- **Assisted scores are excluded from personal bests** by design (§4) — don't "fix" it in tests.
- **Sector index cycles**: `state.sector` grows unbounded; palettes, pattern pools and music wrap
  `% 6`; displayed sector number is `index % 6 + 1`. Late cycles add a bounded density surge
  (up to −15 % reaction time) instead of new content.
- **`stepSim` caps at 7200 steps (120 s) per call**; the live loop caps at 5 steps/frame. Press
  edges (`flapPressed`/`firePressed`) apply once on the first step, held flags persist. Do restart +
  place + `stepSim` inside one `page.evaluate` or real-time frames will interleave. Large batches
  (≥30 steps since the last rendered frame) flush popups/rings/banners; read `state` from the returned
  snapshot or wait a frame for HUD/DOM feedback.
- **Phase-gated APIs**: `place`, `setSector`, `forceGameOver` only work while `phase === 'playing'`;
  `setSeed` only stages the *next* run.
- **`?quality=high` aliases**: only `high` and `fixed` pin quality; `off`, `low`, `max` and unknown values stay adaptive. `setAutoQuality(false)` pins renderScale to 1.
- **Daily seed is UTC** `YYYYMMDD` and rolls at UTC midnight; **`?seed=0`** normalises to `0x9e3779b9`.
- **B / autopilot chip** only exist for bot-enabled runs; a human-only run hides the chip.

- **Native dialogs**: `#pause-screen` / `#gameover-screen` are `<dialog>` elements opened with `showModal()` (helper `openModal/closeModal`); they keep a `hidden` mirror and `snapshot().overlay` still reports `pause` / `gameover` / `gameover-pending`. Escape on pause resumes via the frame-input path (`dialogCancelRequested`); Escape/back on gameover is prevented so the phase can never desync. Live announcements route through `[data-live-announcer]` regions inside the active dialog because the page `#sr-announcer` is inert while a modal is open.
- **Native-control keys**: `InputManager` never `preventDefault`s or latches Enter/Space when the event target is a focused button, link, summary or `[role=button]` — native activation wins. If you click a HUD control with a pointer, `main.ts` blurs it so Space remains flap. `KeyB`/other gameplay keys still work while a button holds focus.
- **Menu frame cap**: title and gameover render at ≤30 fps (accumulated dt keeps animation real-time correct); `PerformanceGovernor` records only `playing` frames. Paused frames still skip all GPU work.
- **Copy seed link**: the button text stays static; feedback lives in `#copy-seed-status` (`role="status"`, visible bubble + button `data-copied`/`data-failed`). Tests should assert that region, not the button text. Clicking it focuses the button, so Enter activates Copy — click `#restart-btn` (or focus it first) to replay.
- **E2E determinism**: never split `restart → place → stepSim` across `page.evaluate` calls in a test that compares values; real frames interleave. Use one evaluate per run (see V2 debug spec) and `waitForFunction` on `renderer.entityVisuals` instead of sleeps.
- **Dev server reuse**: e2e reuses whatever is on `127.0.0.1:5173`; a stale server on another branch
  will silently test the wrong code — check `git branch --show-current` first.