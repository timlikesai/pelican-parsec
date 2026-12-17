# Pelican Parsec

**A cosmic cycling odyssey.** A complete, playable Three.js side-scroller about a plucky pelican on a gilded star-bike, riding an endless starlit causeway through six impossible skies.

[![Deploy to GitHub Pages](https://github.com/timlikesai/pelican-parsec/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/timlikesai/pelican-parsec/actions/workflows/deploy-pages.yml)
[![Live game](https://img.shields.io/badge/play-online-ff64cf)](https://timlikesai.github.io/pelican-parsec/)

> **Branch note:** `main` is the initial single-shot release and is what the live Pages site serves today. This README documents **`feat/v2-evolution`**, the next release branch. Pushing the branch does not redeploy Pages; merging it to `main` publishes it automatically.

![Pelican Parsec title screen](docs/title.jpg)

<p align="center">
  <img src="docs/gameplay-nebula.jpg" alt="Gameplay in Nebula Gardens" width="49%" />
  <img src="docs/gameplay-event-horizon.jpg" alt="Gameplay in Event Horizon" width="49%" />
</p>
<p align="center">
  <img src="docs/autopilot.jpg" alt="Deterministic autopilot flying a seeded route" width="62%" />
</p>

Everything is generated in the browser: geometry, galaxies, planets, nebulae, skyway decks, orbital saws, the bike and pelican, particles, interface, and a full synthwave soundtrack + sound effects. There are no image, model, font, or audio downloads.

---

## What's new on `feat/v2-evolution`

This branch is a top-to-bottom review and evolution of the release: fairer, richer, faster, easier to automate, and better instrumented for future content.

- **Skyway terrain.** One-way floating platforms you can drop onto, ride for fish, jump from, or deliberately fall through with Dive. New set-pieces: `skyBridge`, `stairway`, `crystalArch`, `gauntlet`. Coyote time (0.1 s) forgives late jumps off a sliding deck.
- **Orbital void-saws.** A new vertically oscillating, breakable hazard (`sweeper`, 180 base points) with its own pooled Three.js art kit; ground lane stays safe underneath.
- **Sector identity, not palette swaps.** Every sector has a weighted pattern pool and a signature opening set-piece (Crystal Reach leads with a crystal arch, Solar Forge with saws, Aurora Veil with a stairway, Violet Tides with a tide run, Event Horizon with a gauntlet). Repeated hazard patterns are damped; a pity timer guarantees a shield cache roughly once per sector.
- **Real level beats.** Crossing 360 m pays a **Sector Clear** bonus (+250 per cleared sector) and an extra **Flawless +1000** if you took no hit in that sector. The HUD, popup, toast and results card all report it.
- **Fairness fixes found in review.** All low mines that sat inside the normal jump corridor were moved above it or out of the lane; reaction gaps now scale to your actual (boosted) pace so boost is no longer a trap; late sector cycles add a bounded density surge instead of plateauing at 1.5 km. Details in [docs/reviews/gameplay-ergonomics-review.md](docs/reviews/gameplay-ergonomics-review.md).
- **Deterministic autoplay that can actually die.** Four pure, state-only bots (`rookie`, `pilot`, `ace`, `oracle`) — no ML, no randomness, no wall-clock reads. Rookie dies in ~15 seconds; Pilot survives 120 s+; Ace/Oracle boost, caw and (Oracle) land on skyways. Run them headlessly with `npm run autoplay`, watch them in-game from the title selector or `?autoplay=oracle`, and take over any time with **B** or the HUD badge. Assisted runs never overwrite your human personal best.
- **Fixed seeds, daily runs, shareable routes.** `?seed=12345` or hex, `?daily=1` / the Daily Run button (UTC `YYYYMMDD`), deterministic replay on Ride Again for fixed/daily runs, a seed + copy-link footer on results, and seed labels on the pause panel.
- **Performance work.** Adaptive resolution governor with hysteresis (new pure `PerformanceGovernor`), paused frames skip the GPU, title/results draw at ≤30 fps with accumulated dt while only gameplay frames feed the governor, renderer stats accumulate across composer passes, track beacons moved from 104 meshes to five `InstancedMesh` draw calls, particle uploads/draw skip when idle, backdrop star budget scales with quality, all `backdrop-filter` layers removed, default-framebuffer MSAA dropped (composer target keeps 4× MSAA; CPU rasterizers like SwiftShader/llvmpipe automatically drop composer MSAA and cap DPR at 1), popup DOM pooled for reuse, ResizeObserver deduplicates resize, `PelicanRig` lost per-frame allocations, and popup lanes/cooldowns stop clusters from piling up. Measured **~60 fps at 1440×900 on Metal** with ~150 draw calls and 130 scene objects in play. Baseline audit in [docs/reviews/performance-audit.md](docs/reviews/performance-audit.md).
- **Modern web platform pass.** Native modal `<dialog>` pause/results with real focus containment and an inert background, native-control-safe keyboard shortcuts (Enter/Space always activate the focused button), `safe center` 320 px layouts, 44 px coarse touch targets, pinch-zoom restored, safe-area padding on notched edges, targeted reduced-motion CSS, WCAG-AA small-text contrast, forced-colors fallbacks, live-region announcements routed into the active dialog, and a status-bubble copy button with failure path. Details in [docs/reviews/web-standards-review.md](docs/reviews/web-standards-review.md).
- **Ergonomics for humans and agents.** HUD mini route readout on portrait phones, autopilot badge + toast, first-clank teaching toast, results diagnosis (“Trouble: void mines ×3 · Flawless sectors ×2 · Ride time 1:24”), run seed/copy link, and a much richer `window.__pelican` bridge: fixed-step `stepSim`, `dumpEntities`, `scheduler`, `setAutoplay`, `setAutoQuality`. Full playbook in [docs/AGENT_GUIDE.md](docs/AGENT_GUIDE.md).
- **A foundation to expand.** Pattern pools are data (`src/game/patterns.ts`), bot policies live in one module, golden-route fixtures lock deterministic outcomes, and [docs/ROADMAP.md](docs/ROADMAP.md) lays out the path to proper levels, bosses, progression and modes.

---

## Play it now

### Live on GitHub Pages

**<https://timlikesai.github.io/pelican-parsec/>** — currently the `main` initial release. Merge `feat/v2-evolution` to publish this branch.

Every push to `main` (or a manual run of **Deploy Pelican Parsec to GitHub Pages**) installs dependencies, type-checks, runs the unit tests, builds the Vite bundle and publishes `dist/` via GitHub Actions. Vite `base` is `./`, so the same build works at `/pelican-parsec/` or any sub-path.

### Run locally

```bash
npm install                 # once
npm run dev                 # http://127.0.0.1:5173
```

Production build and preview:

```bash
npm run build               # type-check + bundle to dist/
npm run preview             # http://127.0.0.1:4173
```

Requirements: the latest two versions of Chrome, Edge, Firefox and Safari (desktop and mobile) with WebGL 2. Best played in landscape with sound on. First time E2E only: `npx playwright install chromium`.

### URL options (humans and agents)

| Query | Effect |
| --- | --- |
| `?seed=20260616` (or `0xDEADBEEF`) | Title stays up; Start rides that exact normalised seed. On results, Ride Again replays it. |
| `?autoplay=rookie\|pilot\|ace\|oracle` (or `1`) | Auto-starts immediately with that deterministic bot. If no seed is given it uses `DEFAULT_AUTOPLAY_SEED = 20260616`. |
| `?seed=…&autoplay=…` | Auto-starts that bot on that seed. Ride Again replays the identical route. |
| `?daily=1` | Auto-starts the current UTC day seed (`YYYYMMDD`). |
| `?autostart=1` or `?play=1` | Auto-starts a normal run (uses `?seed=` if present, otherwise random). |
| `?quality=high` | Pins full resolution (disables adaptive quality) for reproducible captures. |
| `?muted=0` / `?muted=1` | Overrides the saved mute setting for this tab only. |

Invalid seeds/options are ignored safely; `parseRunParams` is unit tested against malformed strings. The same helpers live in `src/game/runOptions.ts`.

---

## How to ride

| Action | Keyboard | Touch | Gamepad |
| --- | --- | --- | --- |
| **Flap / jump** | `Space`, `W`, `↑` — tap to hop, **hold to soar** | big **Flap** button | `A`, D-pad ↑, left stick ↑ |
| **Dive** | `S`, `↓` — hold to fall fast; **drops through skyways** | **Dive** button | `B`, D-pad ↓, left stick ↓ |
| **Caw cannon** | `F`, `X`, or click the open sky with the mouse | **Caw** button | `X`, right trigger |
| **Star boost** | hold `Shift` | hold **Boost** | `RB`, left trigger |
| **Autopilot toggle** | `B` or click the HUD autopilot badge | tap the HUD badge | — |
| **Pause / resume** | `P`, `Esc` | pause button in the HUD | `Start` |
| **Start / restart** | `Enter` or `Space` | Start the ride / Ride again | `A` or `Start` |
| **Mute** | `M` | sound buttons (title, HUD, pause, results) | — |

### The ride

- You auto-pedal to the right forever. Every **360 m** you cross into a new sector; every sector has its own sky, planets, track palette, palette-reactive hazards, musical key/progression and pattern pool.
- You have **3 feathers** (health) and can carry up to **3 shields**. A shield absorbs one hit (counting as a damage event and breaking a combo) and shatters breakable hazards; a hit on feathers costs one, grants brief i-frames and resets combo.
- **Wing energy** powers flight. Jumping is free; holding flap drains the wing gauge to sustain a climb. It refills on the road (fast), in the air (slow), and by landing on a skyway.
- **Boost energy** starts at 55/100, refills on stardust, needs at least 8 to ignite and drains at 27/s for a 1.45× pace. Spawn gaps are scheduled against your actual boosted pace, so reaction time stays fair; stardust still pays to collect.
- **Caw cannon** fires a crescent bolt straight ahead at your current altitude with a 0.22 s cooldown. Pop mines, drones, crystals and orbital saws; asteroids only clank (a first-time toast explains this).
- **Skyways** are one-way floating decks. Fly *up through* one without snapping; release or dive while above it, and if you are descending over its deck you land on it. Hold Dive while riding to fall through. When a deck slides away, you fall — and 0.1 s of coyote time lets a slightly late jump still work.

| Thing | What it does | Points |
| --- | --- | --- |
| Distance | Every metre pedalled | 10 / m |
| Cosmic fish | +1 combo, refreshes the 3.1 s combo timer, +3 boost | 100 × multiplier |
| Stardust | Boost energy +12; does not add combo | 25 × multiplier |
| Shield | +1 shield (max 3); when full, converts to bonus points | 250 × multiplier if full |
| Caw destroys mine | +1 combo | 150 × multiplier |
| Caw destroys crystal | +1 combo | 120 × multiplier |
| Caw destroys orbital saw (`sweeper`) | +1 combo | 180 × multiplier |
| Caw destroys drone | +1 combo | 200 × multiplier |
| Sector Clear | Crossing into a new sector | 500 + 250 × (cleared sectors − 1) |
| Flawless Sector | Sector Clear with zero damage events during that sector | +1000 |

The combo multiplier rises by one every **4 combo** steps and caps at **×9**. A hit resets it. Sector bonuses are added flat (not multiplied), count as bonus score, and are reported in the results line. **Assisted runs (started with autopilot) never update your high score, best distance or top sector.**

### Hazards, pickups & terrain

- **Asteroid** — ground rock; jump it; caw shots clank.
- **Void mine** — floating orb; ground-safe in every shipped pattern (all low mine corridors were fixed in v2). Caw it while aligned or fly around it.
- **Void drone** — drifting saucer, breakable.
- **Crystal** — breakable shard cluster, on the road (jump or caw) or floating high.
- **Orbital void-saw (`sweeper`)** — vertically oscillating saw; breakable for 180 base points, ground-safe when low.
- **Skyway (`platform`)** — neutral one-way terrain; width 5.6–7.0; fish and stardust sit on top; the ground lane continues underneath.
- **Fish / Stardust / Shield** — the three pickups, each with its own halo, ring burst and floating score.

The spawn director schedules by odometer distance (not frames), uses sector pools + signature openings, damps repeated hazard patterns, respects the shield pity timer, and scales gaps to boosted speed. Same seed + same inputs + same fixed-step order ⇒ byte-identical state, proven by tests and golden routes.

### The six skies

| # | Sector | Signature set-piece | What it emphasises |
| --- | --- | --- | --- |
| 01 | **Nebula Gardens** | `skyBridge` | Welcoming arcs, rocks, first skyway terrace |
| 02 | **Crystal Reach** | `crystalArch` | Crystal walls/arches, skyways with shards |
| 03 | **Solar Forge** | `sweeperAlley` | Slaloms, mine corridors, orbital saws |
| 04 | **Aurora Veil** | `stairway` | Two-step skyways, drone patrols |
| 05 | **Violet Tides** | `tideRun` | Flowing pickup trails over buoy mines |
| 06 | **Event Horizon** | `gauntlet` | Mixed final exam with a skyway reward |

After Event Horizon the six sectors cycle; absolute distance keeps the late-cycle density surge (up to 15% tighter) and bonus escalation growing.

### Pause, results, persistence

Pausing freezes the world and music (and skips rendering), and shows a seed/mode meta line. Results include score, distance, fish, hazards, best combo, sector, top speed, a trouble diagnosis (most frequent damage source by kind), flawless-sector count, ride time, seed label and a **Copy seed link** button. Personal best, best distance, run count, highest sector and mute persist in `localStorage` (`pelican-parsec-save-v1`).

<p align="center">
  <img src="docs/pause.jpg" alt="Pause panel" width="62%" />
</p>

---

## Deterministic autoplay

The bots are pure policies: `decide(state, dt) -> GameInput`, no `Math.random`, no wall clock, no state mutation, allocation-light. Each has its own internal deterministic memory reset by `reset()`.

| Skill | Style | Typical 120 s ladder on seed 20260616 |
| --- | --- | --- |
| `rookie` | Reacts ~0.11 s before hazards, sometimes skips; never caws, boosts or routes skyways | **Dies ~15 s / ~256 m** (4 hits, score ~5.8k) |
| `pilot` | Jumps ground hazards with a 0.35 s lead; grounded caws for aligned breakables; ignores boost/skyways | Survives, ~2.7 km, 0 hits, ~95k |
| `ace` | Adds boost hysteresis on open road, needle-holds for overhead hazards, fires before jumping | Survives, ~3.25 km, 0 hits, ~109k |
| `oracle` | Adds projected-apex skyway routing: flaps up, settles, lands, collects fish line, rides off | Survives, ~3.3 km, lands skyways, 0 hits |

The built-in unit tests check the ladder's guardrails (rookie dies, higher tiers survive/scores/land), and **golden-route fixtures** (`src/game/golden/routes.json`, 11 cases across 4 skills × 3 seeds × 30/60/90 s) lock exact score/distance/stats/traceHash results.

```bash
npm run autoplay -- --seed 20260616 --skill oracle --seconds 120
npm run autoplay -- --seed 20260616 --skill pilot --seconds 60 --json
npm run autoplay:ladder        # all four skills on seed 20260616 for 120 s
```

`runAutoplay({ seed, skill, maxSeconds, godMode, trace })` returns a complete summary including a deterministic FNV-1a `traceHash` over the input/state stream. In the browser, select **Autopilot** on the title, use `?autoplay=…`, or call `__pelican.setAutoplay('ace')`; press **B** or click the HUD badge to take over manually and again to re-engage. Assisted runs are excluded from human personal bests.

---

## Built for agents, too

The full playbook — URL flags, CLI, `runAutoplay`, every `window.__pelican` method, snapshot fields, Playwright snippets, content-authoring recipes and testing map — is in **[docs/AGENT_GUIDE.md](docs/AGENT_GUIDE.md)**. Quick taste:

```ts
// Playwright page.evaluate: restart a fixed route, fly Oracle for exactly 120 s of fixed steps
const snapshot = await page.evaluate(() => {
  const api = window.__pelican;
  api.restart(20260616);
  api.setAutoplay('oracle');
  return api.stepSim(7200);
});
// snapshot.score / snapshot.distance / snapshot.stats.platformsLanded / snapshot.renderer.fpsEstimate ...
```

| Bridge method | Purpose |
| --- | --- |
| `snapshot()` | Full JSON-safe state: phase, score, seed + label, URL seed, player (incl. coyote), combo, stats + `hitsByKind`, entity/hazard/pickup/platform counts, autopilot, scheduler, camera, renderer/perf stats, overlay. |
| `start()`, `restart(seed?)`, `pause()`, `resume()`, `forceGameOver()` | Run lifecycle. |
| `stepSim(steps, input?)` | Advance exact fixed steps synchronously (uses the active bot if engaged). Large batches flush transient popups/FX while preserving state, HUD, overlays. |
| `dumpEntities()` | Per-entity `{ id, kind, x, dx, y, baseY, radius, w?, bobAmp, bobFreq, alive, age }` where `dx` is distance ahead of the bird. |
| `scheduler()` | `nextSpawnAt`, `distanceToNextSpawn`, `lastPattern`, `sectorSignaturePending`, shield cooldown, `rngState`. |
| `place(kind, dx, dy)` | Place a test entity relative to the player centre; for `platform`, `dy` is the deck's absolute top height. |
| `setAutoplay(skill)`, `setAutoQuality(bool)`, `setGodMode(bool)`, `setSector(i)`, `setSeed(seed)`, `rendererStats()` | Live automation controls. |

---

## What is inside

### Stack

- **Three.js 0.187** — WebGL 2 renderer, `EffectComposer` + `UnrealBloomPass` + `OutputPass`, custom GLSL for the sky dome, nebulae, planets, moons, galaxy, aurora wisps, comets, starlight ribbon and pickups. MSAA composer target.
- **Vite 7 + TypeScript 5.9 (strict)**, `base: './'`.
- **Web Audio API** — every note and effect synthesized live in `AudioEngine.ts` (100 BPM, six sector progressions, intensity crossfades, pause ducking, 15 SFX).
- **Vitest 4** — deterministic simulation, patterns, invariants, input, storage, audio safety, run options, performance governor, skill ladder, golden routes.
- **Playwright 1.58** — real-browser playtests, desktop + touch-emulated mobile, software WebGL.
- **tsx** — runs the `scripts/autoplay.ts` CLI.

### Runtime architecture

| Area | Files | Notes |
| --- | --- | --- |
| Deterministic core | `src/game/simulation.ts`, `types.ts`, `rng.ts`, `palettes.ts` | Fixed-step physics incl. skyway support/coyote/dive-through, spawn scheduler, collisions, bonus/combo/scoring, sector transitions, events. No DOM/random/wall-clock reads. |
| Pattern director | `src/game/patterns.ts` | Typed pattern ids, six weighted sector pools with unlock gates, signature set-pieces, damping table, pure weighted picker. |
| Input | `src/game/InputManager.ts` | Keyboard, multi-pointer virtual controls, standard gamepad; edge latching, blur/visibility release. |
| Autoplay | `src/game/autoplay.ts`, `scripts/autoplay.ts` | Pure skill-tiered bot controllers, deterministic `runAutoplay`, CLI output/JSON/ladder. |
| Run options | `src/game/runOptions.ts` | URL param parsing/normalisation, UTC daily seed, labels, share links. |
| Save data | `src/game/storage.ts` | Per-field sanitisation, never throws with blocked/corrupt storage. |
| Audio | `src/audio/AudioEngine.ts` | Lookahead-scheduled procedural synthwave + SFX; fully guarded and Node-safe. |
| World rendering | `src/render/GameRenderer.ts` | Composer/bloom, camera framing & responsive pull-back, shake, popups (5-lane stagger + small-pickup cooldown), pooled rings, palette swaps, performance governor integration, paused-frame GPU skip, real draw-call telemetry. |
| Backdrop | `src/render/CosmosBackdrop.ts` | Shader sky dome, 3 parallax star layers, dust, ringed gas giant, crystal moon, galaxy, asteroids, wisps, comet; palette cross-fades; quality-scaled star budgets. |
| Track | `src/render/TrackRenderer.ts` | Shader causeway with lane dashes, rails, chevrons, gold ticks, abyss halo; instanced beacons (5 draws instead of 104 meshes). |
| Hero | `src/render/PelicanRig.ts` | Procedural pelican-on-a-bicycle: wheels/cranks/legs, wing poses, scarf, aviator eye, beak+pouch, shield bubble, gradient headlight beam, boost aura, crash tilt. |
| V2 entity art | `src/render/V2EntityArt.ts` | Shared-geometry art kit for skyway decks and orbital void-saws; palette-reactive, pooled by EntityFactory. |
| Entities & FX | `src/render/EntityFactory.ts`, `FxParticles.ts` | Id-reconciled mesh pools for every pickup/hazard/platform/projectile; pooled additive particle system that skips work/draw when idle. |
| Performance | `src/render/PerformanceGovernor.ts` | Pure hysteresis controller for adaptive pixel ratio; DOM/timer/random free; 13 unit tests. |
| Interface | `src/ui/Hud.ts`, `src/style.css`, `index.html` | HUD, mini route, autopilot badge, title run-options, pause/results meta, sector banner, toast, responsive layouts, reduced motion, ARIA labels/live region, CSS custom-property palette transitions. |
| Wiring | `src/main.ts`, `src/debugApi.ts` | Flow state machine, fixed-timestep loop with bot/human input paths, event routing, URL/daily/autoplay setup, fatal fallback, `window.__pelican`. |

### Repository layout

```text
.
├── .github/workflows/deploy-pages.yml   # GitHub Pages deploy (main) + ci.yml for branch/PR checks
├── .github/workflows/ci.yml            # Typecheck + unit/build on branches/PRs, Playwright E2E job
├── index.html                           # app shell: HUD, title/pause/results, touch controls
├── src/
│   ├── main.ts                          # loop, flow, URL options, debug bridge, errors
│   ├── style.css                        # UI, responsive, reduced-motion, V2 components
│   ├── debugApi.ts                      # typed window.__pelican contract
│   ├── audio/AudioEngine.ts (+test)
│   ├── game/
│   │   ├── simulation.ts (+ simulation.test.ts, simulation.v2.test.ts)
│   │   ├── patterns.ts (+ patterns.test.ts)
│   │   ├── autoplay.ts (+ autoplay.test.ts)
│   │   ├── goldenSeeds.test.ts + golden/routes.json
│   │   ├── invariants.test.ts
│   │   ├── runOptions.ts (+ runOptions.test.ts)
│   │   ├── InputManager.ts (+test), storage.ts (+test), palettes.ts, rng.ts, types.ts
│   ├── render/                          # backdrop, track, hero, art, factory, particles, governor (+test), composer
│   └── ui/Hud.ts
├── scripts/autoplay.ts                  # deterministic headless CLI
├── e2e/game.spec.ts                     # 11 Playwright playtests
├── docs/
│   ├── ROADMAP.md                       # forward product/engineering roadmap
│   ├── AGENT_GUIDE.md                   # agents/power-user playbook
│   ├── reviews/                         # baseline-v1 performance, gameplay, V2 QA & modern web-standards reviews
│   ├── title.jpg, gameplay-*.jpg, autopilot.jpg, pause.jpg
├── playwright.config.ts, vite.config.ts, tsconfig.json
└── package.json
```

---

## Testing

```bash
npm run typecheck      # tsc --noEmit (strict)
npm test               # Vitest: 190 tests across 11 files
npm run test:e2e       # Playwright: 11 browser playtests (~1 min local, ~4 min CI software GL)
npm run autoplay:ladder
npm run check          # typecheck + unit tests + production build
```

`npm run test:e2e` starts/reuses Vite on `127.0.0.1:5173`, one worker, software WebGL. Point it at a deployed build with `PELICAN_BASE_URL=http://127.0.0.1:4173 npm run test:e2e` after `npm run preview`. Playwright artifacts (`test-results/`, `playwright-report/`) are ignored.

### Unit / Vitest (190 tests)

- **`simulation.test.ts`** (43) — original physics, energy, scoring, combo, shields, caw, damage, sectors, determinism and the 75 s bot survival baseline.
- **`simulation.v2.test.ts`** (19) — skyway landing/one-way/ascent, slide-off fall, dive-through, coyote time success/expiry, support helper filters, width-aware despawn, sector-clear & Flawless bonuses, damage attribution, sweeper classification/caw, boost-compensated reaction gaps and late-cycle surge.
- **`patterns.test.ts`** (9) — pool/signature validity, reachability, sector emphasis, unlock gates, shield cooldown, repeat damping, deterministic boundary picks, signature-first spawning, seed-repeatable varied sequences.
- **`invariants.test.ts`** (18) — deterministic/fuzz invariants across seeds, no-op states, bounded entities, normal-mode consistency, pure helper properties.
- **`autoplay.test.ts`** (20) — API guards, reset/decide purity, byte-determinism, skill ladder guardrails, god mode, trace fields.
- **`goldenSeeds.test.ts`** (6) — 11 exact golden routes (`golden/routes.json`) across 4 skills × 3 seeds × 30/60/90 s, plus determinism/trace-hash/fixture-immutability invariants. Regenerate intentionally with `UPDATE_GOLDENS=1 npx vitest run src/game/goldenSeeds.test.ts`.
- **`runOptions.test.ts`** (8) — URL parsing/normalisation, daily seeds/keys, labels, share links, malformed input safety.
- **`PerformanceGovernor.test.ts`** (13) — warmup, hysteresis, cooldowns, bounds, enable/disable, reset, option sanitisation, fast hot loop.
- **`InputManager.test.ts`** (33), **`storage.test.ts`** (17), **`AudioEngine.test.ts`** (4) — edge latching/multi-touch/native-control activation, save resilience, headless audio safety.

### Browser / Playwright (11 specs)

1. **Title → start → movement → combat** — scene object/draw-call/triangle telemetry, keyboard start, real Space tap jump, hold-to-soar, Caw destroying an aligned mine, popup + combo badge, four-fish ×2 combo tier.
2. **Systems & persistence** — pause/resume (`Esc`, `P`), focus handling, paused-frame governor freeze, boost drain/recharge, sector palette/banner, shield pickup + absorb, real asteroid hit, game-over overlay + new-best, mute/best surviving reload, title + Enter restart.
3. **Secondary controls** — title sound pill, mouse-click Caw, HUD pause, Restart run from pause.
4. **Audio integration** — no context before gesture, click unlocks one running context, oscillators/gains scheduled, pause/resume keeps it alive.
5. **Run options & diagnostics** — Daily Run seed/label, title autopilot selector, pause meta, results diagnosis/seedline, real clipboard copy, deterministic Daily replay.
6. **URL seeds & deterministic autoplay** — `?seed=777` title flow, `?seed=20260616&autoplay=oracle&quality=high` auto-start, browser `stepSim(7200)` **matches headless `runAutoplay` exactly** (score/distance/sector/hits/flawless/platform landings), assisted-run best protection, Ride Again seed replay, B/chip takeover toggle, pause meta.
7. **V2 debug bridge & perf guards** — `restart`, quality pin, `place('platform'/'sweeper')`, `dumpEntities`, `scheduler`, deterministic `stepSim` comparison, live `setAutoplay`, re-enabled governor telemetry (`sceneObjects`, draw calls, render scale).
8. **Mobile & responsive** — touch-emulated 844×390 landscape title extras fit, Start tap enables touch controls, multi-touch FLAP+BOOST, CAW destroys mine, pause/resume tap, rotate to 390×844 portrait (camera pulls back, center HUD condenses, **mini route updates**, touch buttons fit, results panel fits), tap Ride Again, resize back to 1280×720.
9. **Native dialogs & keyboard** — Tab+Enter on Daily Run, native pause focus containment, Escape resumes exactly once, gameover heading focus, Tab+Enter toggles Sound without restarting, Escape never abandons gameover, Space on Ride Again restarts.
10. **Reduced motion** — emulated `prefers-reduced-motion: reduce`: title/panel/logo animations compute to none; start, pause and resume still work with zero errors.
11. **320 px phone** — 320×568 touch context: safe-center title with eyebrow/logo at y≥0 and scrollable overflow, 44 px coarse targets, all four touch buttons inside the viewport, scoped touch-action, scrollable results with reachable Copy seed link.

Every spec asserts zero page errors and zero console errors.

---

## Deployment (GitHub Actions → GitHub Pages)

- Workflow: [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml)
- Branch/PR CI: [`.github/workflows/ci.yml`](.github/workflows/ci.yml) — Node 24; `check` job (typecheck, 190 unit tests, production build); `e2e` job (Chromium via Playwright, report uploaded on failure). Runs on pushes to `main` and `feat/**`, pull requests and manual dispatch.
- Triggers: push to `main` and `workflow_dispatch`.
- `build`: `npm ci` → `npm run typecheck` → `npm test` → `npm run build` → `actions/configure-pages@v6` → `actions/upload-pages-artifact@v5` (`./dist`).
- `deploy`: `actions/deploy-pages@v5` in the `github-pages` environment.
- Pages is configured with **Source: GitHub Actions** (no `gh-pages` branch), Node 24, `contents: read`, `pages: write`, `id-token: write`, and a non-cancelling `github-pages` concurrency group.
- `main` remains the published initial release while this work lives on `feat/v2-evolution`; merging to `main` ships v2 automatically. Playwright E2E runs in the separate CI workflow on branch pushes/PRs (and locally via `npm run test:e2e`), keeping the Pages deploy fast and independent of browser installs.

---

## Design notes

- **Deterministic heart, lively skin.** Gameplay never reads `Math.random` or the DOM; the fixed 1/60 s simulation consumes `GameInput` and emits `SimEvent`s. Rendering, particles, audio, HUD, bots and replays are consumers. New RNG draws must stay ordered — golden routes catch accidental stream changes.
- **Fairness by construction.** Reaction gaps scale to actual pace (including boost), late cycles surge only up to 15%, hazard unlocks/pools are data, jump-corridor mines were removed, and shield caches have a sector-scale pity timer. The bots and invariant tests act as balance alarms.
- **Performance budgets.** Composer MSAA target (default-framebuffer antialias off; CPU rasterizers drop composer MSAA and cap DPR at 1), adaptive pixel ratio (0.6–1.0 of capped DPR, 1.75 landscape/1.5 portrait), paused GPU skip, menu phases capped at 30 fps with accumulated dt, governor sampling only gameplay frames, 5 instanced beacon draws, pooled meshes/particles/DOM popups, change-detected HUD, zero backdrop-filter layers, one ResizeObserver resize path. E2E guards title scene objects (<150), real draw calls (>40) and governor telemetry.
- **Accessibility.** Native modal `<dialog>` pause/results (focus trap, inert background, Escape/back handling, focus restored on close), keyboard-only playable with Enter/Space owned by focused native controls, focus-visible outlines, labelled controls and pressed states, dialog-scoped live-region announcements, WCAG-AA small text, 44 px coarse targets, safe-area padding, 320 px reflow, targeted reduced-motion CSS, forced-colors fallbacks, pinch-zoom enabled, persisted mute, optional audio runtime, no runtime asset downloads.
- **Resilience.** Audio optional; storage sanitised & try/caught; WebGL boot/runtime failures show a dedicated retry panel; tab hiding auto-pauses; URL parsing never throws; `debug.stepSim` flushes transient FX so fast-forwarding doesn't melt the DOM.
- **Forward plan.** See [docs/ROADMAP.md](docs/ROADMAP.md) for themes from “Identity & Fairness” through structured levels/encounters, daily/weekly seeds, ghosts and progression; [docs/reviews/](docs/reviews/) contains the baseline performance audit, gameplay/ergonomics review, V2 QA review and modern web-standards review.

### Built with a little help

The game was designed, integrated and tuned by the lead agent — **DeepSeek V4.1 Flash 1214 UD-Q2_K_XL, from Unsloth** — with a swarm of Qwen4 (`qwen/qwen4-35b-a3b`, basalt-1) subagents contributing self-contained modules and reviews from strict contracts:

- Procedural audio engine (`src/audio/AudioEngine.ts`), input + persistence (`InputManager.ts`, `storage.ts`), cosmic backdrop (`CosmosBackdrop.ts`).
- Performance governor + tests, V2 entity art (skyways, saws), invariant/fuzz tests, deterministic autoplay engine + CLI + ladder tests, golden-route fixtures, baseline performance & gameplay reviews, accessibility/overlay + runtime-performance + responsive + QA reviews with Modern Web Guidance, this branch’s forward roadmap and agent guide.
- Gameplay simulation v2, pattern director, pelican rig, track, entities/FX, HUD/CSS, main loop, URL/daily/autoplay integration, tests and final polish were built and verified by the lead.

---

*Pelican Parsec — no downloads, no cutscenes, just a pelican, a bicycle, a few very questionable shortcuts, and one very long parsec.*
