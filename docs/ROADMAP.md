# Pelican Parsec — Forward Roadmap (v2 → Living Game)

Written on `feat/v2-evolution`: the plan for evolving the v2 arcade foundation into a real game —
mechanics, levels, differentiation, modes, progression, content pipelines. Scoped for a **solo dev +
agents**, a **static GitHub Pages deploy**, a **backend-free** game. No accounts, no fantasy scope.

Operating principles:

1. **The deterministic core is sacred.** Same seed + same inputs ⇒ byte-identical state. Every
   feature must survive `simulation.ts`'s contract (no `Math.random`, no DOM reads, fixed 1/60 s
   step, event-only coupling).
2. **Static-first distribution.** Anything needing a server (global leaderboards, accounts, live
   events) is out or deferred; local persistence, shareable seeds, and committed challenge files
   are in.
3. **Ship in slices.** Each item is sized as one PR that lands green CI (typecheck + 190 unit
   tests + 11 e2e specs + build) and is playable on Pages the same day.

---

## 0. What is already true in v2 (baseline — do not re-propose)

**Deterministic core, seeds, agent surface**

- `src/game/simulation.ts`: fixed `FIXED_DT = 1/60`, seeded Mulberry32 (`src/game/rng.ts`); the sim
  emits `SimEvent`s, audio/HUD/renderer are pure consumers.
- `src/game/runOptions.ts`: URL runs — `?seed=`, `?daily=1` (UTC `dailySeedFromDate`),
  `?autoplay=rookie|pilot|ace|oracle`, `?quality=high`, `?muted`, `?autostart`; `buildShareUrl` /
  `formatSeedLine` helpers; title has a Daily button (`src/main.ts`).
- `src/debugApi.ts` / `window.__pelican`: `snapshot`, `restart(seed)`, `setSeed`, `setSector`,
  `place`, `setGodMode`, `forceGameOver`, plus v2's `stepSim`, `dumpEntities()`, `scheduler()`
  (nextSpawnAt/lastPattern), `setAutoplay`, `setAutoQuality`, `rendererStats`.

**Spawn director, sectors, content**

- `src/game/patterns.ts`: 16 `PATTERN_IDS`; per-sector weighted pools (`SECTOR_POOLS`,
  `minDistance` gates); `SECTOR_SIGNATURES` set-piece per sector (skyBridge, crystalArch,
  sweeperAlley, stairway, tideRun, gauntlet); `REPEAT_DAMPING`; pure pick functions.
- Odometer-scheduled spawning (`nextSpawnAt` in metres, not frames); `reactionGapFor` schedules
  from the **current** speed (boost compensation landed) with a late-cycle sector surge term
  instead of the old 1500 m plateau.
- V2 mechanics: one-way skyway `platform` terrain (dive-through, landing stat), breakable orbital
  `sweeper` hazards (180 pts), coyote time (`COYOTE_TIME = 0.1`).

**Economy and progression surfaces**

- Score = distance × `SCORE_PER_METRE` (10) + `bonusScore`; combo window 3.1 s, +1 tier per 4, cap
  ×9; `sectorClearBonus` = 500 + 250 ×(cleared−1), +1000 on flawless; pickup values in README.
- `RunStats`/`RunSummary` record `sectorClears`, `flawlessSectors`, `hitsByKind` (per hazard kind),
  `platformsLanded`, shields collected and run `time`; the results card already surfaces the
  trouble diagnosis, flawless-sector count, ride time, seed label and copy-seed-link button.
- **Shipped on this branch:** results diagnosis, golden-seed harness, first-clank micro-tutorial,
  sector pools + signatures + late-cycle surge, fixed/daily seed UI, autoplay ladder + HUD autopilot
  badge/takeover, dive-through skyways, portrait mini route, copy-seed share link.
- Save `pelican-parsec-save-v1` (`src/game/storage.ts`): highScore, bestDistance, runs, muted,
  lastSector; per-field sanitisation, never throws on corrupt/blocked storage.

**Autoplay, CLI, tests**

- `src/game/autoplay.ts`: four-skill ladder (rookie → pilot → ace → oracle), bots read only
  `GameState`; `runAutoplay`/`runAutoplayMany`; FNV-1a `traceHash` + per-second `traceLines` —
  the replay contract. CLI: `scripts/autoplay.ts` (`npm run autoplay`, `npm run autoplay:ladder`).
- 190 Vitest tests across 11 files — incl. `invariants.test.ts` (corridor/fairness fuzz),
  `simulation.v2.test.ts`, `patterns.test.ts`, `autoplay.test.ts`, `goldenSeeds.test.ts` (11 exact
  routes in `golden/routes.json`), `runOptions.test.ts`, `PerformanceGovernor.test.ts` — plus 11
  Playwright specs (URL-autoplay ≡ headless-bot equality, V2 debug bridge, native dialog/keyboard/focus/cancel, reduced motion, 320 px phone layout/targets/scroll, mobile landscape↔portrait).

**Performance, rendering, audio, CI**

- `src/render/PerformanceGovernor.ts`: deterministic, DOM-free frame governor (warmup, hysteresis
  windows, cooldown, min/max render scale), unit-tested; `?quality=high`/`setAutoQuality(false)`
  pin quality for reproducible captures.
- Instanced pylons/beacons (`TrackRenderer.ts`), paused-scene GPU render skip, menu phases capped at ≤30 fps with accumulated dt, governor sampling only gameplay frames, all backdrop-filters removed, default-framebuffer antialias off + CPU rasterizer (SwiftShader/llvmpipe) MSAA/DPR fallback, popup DOM pooling, single ResizeObserver resize path, improved `FxParticles` pooling, `V2EntityArt.ts` for sweepers/platforms.
- Modern web platform pass documented in [reviews/web-standards-review.md](reviews/web-standards-review.md): native `<dialog>` pause/results, native-control-safe Enter/Space, dialog-scoped live announcers, status-bubble copy button, safe-center 320 px layouts, 44 px coarse targets, safe-area padding, targeted reduced-motion CSS, forced-colors fallbacks, contrast fixes.
- `src/audio/AudioEngine.ts`: fully synthesized (no asset downloads), six sector progressions,
  intensity crossfades, pause ducking, SFX suite.
- CI: `deploy-pages.yml` on `main` — `npm ci` → typecheck → test → build → Pages (Node 24, static). `.github/workflows/ci.yml` runs typecheck + 190 unit tests + build on `main`/`feat/**` pushes and PRs, plus a Chromium Playwright E2E job with report artifact on failure.

---

## 1. Release themes

### v2.1 — "Identity & Fairness" (make v2's systems felt, not just present)

Theme: every v2 system exists in code; this release makes players *notice* it and removes the last
fairness gaps. Small, surgical, mostly UI + tuning + data.

1. **Results diagnosis (shipped; next polish)** — per-kind trouble diagnosis, flawless count, ride
   time, seed label and copy-seed-link are live. Next: show shields absorbed / platforms landed in a
   compact "flight log" expandable or tooltip, and surface `RunSummary.time` in the main grid.
2. **Sector identity pass (pools shipped; next layer)** — pools, signatures and damping are live.
   Next: per-sector *behaviour* tweaks inside patterns: sweeper orbit phase/speed variants, crystal
   cluster density, drone flock sizes; a second slow difficulty ramp term beyond the existing surge.
3. **Per-sector audio identity** — `AudioEngine` has six progressions; add per-sector SFX colour
   (metallic clank vs. glass chime vs. saw whine) + a subtle ambience layer. Synthesis only.
4. **Micro-tutorials** — first-clank toast shipped. Next one-time toasts: first skyway landing
   ("hold Dive to drop through"), first saw pass-under, first shield break.
5. **Dive & boost get positive jobs** — dive-through skyways shipped; next: gravity-well pickup
   chains under platforms and moving-mine gaps that demand fast falls; boost: ×1.5 bonus-score rate
   while boosting (gaps are already speed-compensated, so this is a pure risk/reward lever).
6. **Attract mode** — title screen runs the `ace` bot on a curated seed via the existing autoplay
   module; any input returns to the menu. Deterministic, zero-risk showcase.
7. **Accessibility pass** — colour-blind-safe palette variant (`palettes.ts` + HUD CSS vars),
   caw-cooldown pip in the HUD, keep at least distance+sector visible in portrait HUD.

### v2.2 — "Structure & Modes" (from endless ride to a game with shape)

Theme: modes, checkpoints, set-piece bosses, a light meta, and the first persistence expansion.

1. **Expedition mode** — 3 lives per sector; each sector clear is a checkpoint (resume from sector
   start with carried score/shields). Endless stays default. Cheapest path to structured play and
   to bosses, reusing `sectorClearBonus` as the checkpoint award.
2. **Set-piece encounter framework** — an `encounter` flag on scheduled patterns: every 3rd sector
   in Expedition runs a 20–30 s scripted sequence from existing primitives (crystal-gate corridor
   with a guaranteed caw window, drone-escort gauntlet, mine slalom). No new entity kinds needed.
3. **Mini-bosses** — *only after* encounters land: e.g. the "Void Whale" — a slow mine-train with
   three caw-able weak points and a skyway escape; a scripted HP-entity encounter, not new physics.
4. **Mode select UI** — title gains Endless / Daily / Expedition (+ Practice: no scoring,
   god-mode via `setGodMode`). Driven by `runOptions.ts` params so every mode is URL-shareable.
5. **Daily discipline** — one scored daily attempt per day stored locally (keyed by
   `dailyKeyFromDate`), streak counter, local daily best board; the seed stays shareable.
6. **Weekly seed + modifier rotator** — `?weekly=1` (ISO-week seed) plus a committed table of
   weekly modifiers ("sweepers orbit faster", "fish are double points", "no shields"). Modifiers
   are pure config consumed by the sim — a data row + invariant tests, not new code.
7. **Meta-lite progression** — save schema **v2** with migration (see §2): pilot rank from
   cumulative runs/score, sector-clear badges, cosmetic bike/scarf colours as pure material swaps
   (no gameplay coupling). Unlocks are cosmetic + bragging, never power.
8. **Ghosts & replays (local first)** — record the `GameInput` stream per run (already the complete
   deterministic input); store the best runs per seed locally, replay via `stepGame`, verify with
   `traceHash`. Leaderboards stay **local**; a global board is out of scope (see §5).

### v3 — "Living Game" (pipelines, depth, and a game that keeps moving)

Theme: content pipelines so new sectors/patterns are cheap, deeper progression, honest
telemetry-free analytics.

1. **Content pipeline** — promote `SECTOR_POOLS`/`SECTOR_SIGNATURES`/palettes into one versioned
   config object (`src/game/content.ts`, `contentVersion`, validator CLI
   `npm run validate:content`, golden fixtures). New sector = config rows + palette + render case.
2. **Act structure** — group the six skies into acts with an act-ending boss; act completion gates
   nothing but unlocks cosmetic routes (e.g. a "reverse palette" sky) and badges.
3. **Progression depth** — pilot ranks with titles on the results card; per-sector mastery stars
   (clear / flawless / no-hit-with-boost thresholds) persisted in save v2.
4. **Audio depth** — per-act musical variation (existing progressions transposed/extended),
   boss-encounter music sting, sector ambience layers; still 100 % synthesized.
5. **Telemetry-free analytics** — opt-in local run journal: a capped `localStorage` ring buffer of
   run summaries (seed, skill, score, hitsByKind, death cause) exportable as JSON for players to
   paste/share. No network calls, ever. Optionally an on-device "deaths by kind" chart on results.
6. **PWA shell** — manifest + service-worker caching of the static bundle so the game installs and
   plays offline from Pages. Pure static-host win; no runtime asset loads.

---

## 2. Engineering enablers & test strategy per theme

**Content/schema versioning (v2.2, v3)** — add `schemaVersion` to `pelican-parsec-save-v2`;
`storage.ts` gains a migration chain (v1 → v2: copy the five existing fields, add defaults) with
migration unit tests, keeping the per-field sanitiser and never-throw contract. Content gets a
`contentVersion`; golden fixtures record `(seed, expected pattern sequence, expected traceHash)` —
a shift in a golden traceHash is a deliberate, reviewed rebalance, never a silent drift.

**Golden seeds (v2.1 enabler, grows forever)** — curate ~8 seeds that deterministically hit each
unlock band (55/70/110/145/210/320 m) and each sector palette; record expected pattern sequences +
`traceHash` as JSON under `test/fixtures/golden/`. CI diffs on every sim/patterns change. The
strongest guard for pattern edits, nearly free because the core is deterministic.

**Autoplay regression ladder + fuzz (v2.1, runs in CI)** — extend `scripts/autoplay.ts --ladder`
with pass/fail thresholds: rookie dies < 500 m (anti-triviality), pilot survives 120 s, ace ≤ N
hits/300 s, oracle score floor; record score/hits-per-km/shield-intake as a JSON report (tuning
alerts). CI: non-blocking report job first, blocking after two releases. Extend the determinism
fuzz to 200 input sequences × 5 seeds — new `rngNext` call sites must keep call order stable.

**Replay verification (v2.2)** — the `traceHash` contract already proves determinism headless;
e2e already asserts URL-autoplay ≡ headless bot. Extend: replay a recorded input stream via
`stepSim`, assert final `snapshot()` matches the summary; ghosts = replay + translucent pelican.

**CI / Pages constraints (all themes)** — keep `deploy-pages.yml` as the single deploy pipeline
(typecheck → unit → build → Pages) and `.github/workflows/ci.yml` as the branch/PR gate
(typecheck → unit → build plus Chromium Playwright). Add the ladder job and `validate:content` to CI; add optional WebKit/Firefox smoke projects there. Budgets enforced in CI: bundle ≤ ~200 kB gzip (three.js dominates; lazy-load post-processing if it grows), entity cap asserted in the ladder (`entities.length < 90`), Playwright draw-call/triangle ceilings (counts are valid under SwiftShader; real-GPU timings are not).

---

## 3. Major feature specs (value · rules · surface · risks · tests)

**Results diagnosis (v2.1)** — Value: perceived fairness, players learn *what* killed them.
Rules: pure read of existing `RunSummary`. Surface: `src/ui/Hud.ts` results card (fields
already exist). Risks: mobile overflow — reuse portrait CSS. Tests: e2e asserts hits-by-kind rows.

**Dive/boost positive jobs (v2.1)** — Value: converts two dead inputs into decisions. Rules: dive
chains spawn only under platforms or between sweeper gaps (never inside a ground-hazard jump
corridor); boost bonus applies to `bonusScore` only. Surface: `simulation.ts` spawn cases +
`patterns.ts` weights, gravity-well glow via `V2EntityArt`. Risks: could trap players — pair with
an escape arc. Tests: invariants fuzz (50 seeds); ladder distribution must not regress.

**Attract mode (v2.1)** — Value: the title sells the game. Rules: run the `ace` bot on a curated
looping seed, any input dismisses, must not consume the player's save. Surface: `main.ts` title
phase + `autoplay.ts`. Risks: bot death on title looks broken — restart the seed silently. Tests:
e2e — title bot motion, keypress returns to menu, no save writes.

**Expedition mode (v2.2)** — Value: structure, comeback arcs, a place for bosses. Rules: lives are
per-sector; checkpoint = sector-clear award reusing `sectorClearBonus`; endless scoring untouched.
Surface: new `mode` field in `GameState` + `runOptions.ts` (`?mode=expedition`), sector-boundary
logic in `simulation.ts`, mode select in `Hud.ts`. Risks: mode sprawl in the HUD — one selector,
two modes to ship. Tests: sim tests for life/checkpoint semantics; e2e URL-mode load.

**Set-piece encounters & mini-bosses (v2.2)** — Value: climax beats instead of flat attrition.
Rules: encounters are *scheduled*, not random — flag on `PatternOption`, clearability verified by
the oracle bot on golden seeds; bosses use existing entities + one HP counter, no new physics.
Surface: `patterns.ts` flags, `simulation.ts` scripted spawns, `V2EntityArt` weak points. Risks:
a boss on the current curve is a speedbump — gate behind encounters. Tests: oracle clears every
encounter on all golden seeds; ladder hit counts.

**Daily/weekly discipline + local boards (v2.2)** — Value: return hook without a backend. Rules:
one scored daily per `dailyKeyFromDate`; board is local-only; seed stays shareable. Surface:
`storage.ts` (save v2 daily block), `runOptions.ts`, title screen. Risks: clock-gaming — accept
it. Tests: storage migration tests; e2e daily button + second-attempt lockout.

**Ghosts/replays (v2.2)** — Value: "beat your own run" and seed rivalry with zero infrastructure.
Rules: record inputs only (never state); cap stored replays per seed (e.g. 3); verify with
`traceHash` before display. Surface: `autoplay.ts` trace types, `stepSim` playback, save-v2 block.
Risks: storage quota — cap + evict oldest. Tests: round-trip replay (record → replay → match).

**Content pipeline (v3)** — Value: every future feature gets cheaper. Rules: config is data + pure
functions; validator rejects unreachable patterns, empty pools, and impossible sectors. Surface:
new `src/game/content.ts`, `scripts/validateContent.ts`, golden fixtures. Risks: over-engineering
— ship the minimal schema first, extend on demand. Tests: validator unit tests + CI.

---

## 4. Do next on this branch / next PRs (ordered, small slices)

**Already landed on `feat/v2-evolution`:** results diagnosis + seed/copy-link, golden-seed harness
(`goldenSeeds.test.ts`, 11 routes, `UPDATE_GOLDENS=1` protocol), first-clank micro-tutorial, sector
pools/signatures/surge, fixed/daily seeds, autoplay ladder + HUD takeover, portrait mini route.

**Next PRs (ordered):**
1. **PR-1 — Remaining micro-tutorials.** First skyway landing/dive hint + first saw pass-under,
   reusing the existing toast once-per-session flags.
2. **PR-2 — Attract mode.** Ace bot on title behind a curated seed, any input takes over; reuses
   `createBot` + `stepSim` semantics; no personal-best writes.
3. **PR-3 — Dive/boost positive jobs.** Gravity-well pickup chains + boost bonus-score rate;
   invariants + ladder thresholds and golden fixtures refreshed deliberately.
4. **PR-4 — Behavioural sector layer + audio colour.** Sweeper phase/speed variants, crystal
   density, drone flock sizes, per-sector SFX timbre; golden routes refreshed deliberately.
5. **PR-5 — Expedition skeleton.** Mode param, 3 lives per sector, checkpoint banner; no bosses.
6. **PR-6 — Save schema v2 + migration.** Versioned storage, daily block, migration tests.
7. **PR-7 — Encounter framework + first set-piece** (crystal-gate corridor), oracle-verified.
8. **PR-8 — Daily discipline + local board**, then weekly seed + first modifier row.
9. **PR-9 — Ghost recording/playback** with traceHash verification.
10. **PR-10 — Content pipeline v1** (`content.ts` + validator CLI), then bosses and act structure.

Each PR ships green CI and is playable on Pages; nothing waits on a backend.

---

## 5. Non-goals (explicit)

- **No backend, accounts, or global leaderboards.** Local boards + shareable seeds only; a global
  board would require a server this project deliberately does not have.
- **No MMO/gacha/season-battle scope.** Meta is cosmetic and local.
- **No asset pipeline.** Everything stays synthesized/procedural; art direction happens in
  `palettes.ts`, shaders, and `V2EntityArt.ts`, not in downloads.
- **No replacement of the deterministic core** (no physics engine, no variable-timestep play).
- **No re-proposal of shipped v2 work**: sector pools/signatures/damping, sweepers, skyways,
  coyote/dive-through, boost gap compensation, surge, URL options, autoplay ladder, CLI, debug
  bridge, performance governor, instancing, paused-GPU skip.
