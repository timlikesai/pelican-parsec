# Pelican Parsec

**A cosmic cycling odyssey.** A complete, playable Three.js side-scroller about a plucky pelican on a gilded star-bike, riding an endless starlit causeway through six impossible skies.

[![Deploy to GitHub Pages](https://github.com/timlikesai/pelican-parsec/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/timlikesai/pelican-parsec/actions/workflows/deploy-pages.yml)
[![Live game](https://img.shields.io/badge/play-online-ff64cf)](https://timlikesai.github.io/pelican-parsec/)

**▶ Play online: [timlikesai.github.io/pelican-parsec](https://timlikesai.github.io/pelican-parsec/)**

![Pelican Parsec title screen](docs/title.jpg)

<p align="center">
  <img src="docs/gameplay-nebula.jpg" alt="Gameplay in Nebula Gardens" width="49%" />
  <img src="docs/gameplay-event-horizon.jpg" alt="Gameplay in Event Horizon" width="49%" />
</p>

Everything is generated in the browser: geometry, galaxies, planets, nebulae, the bike and pelican, particles, interface, and a full synthwave soundtrack + sound effects. There are no image, model, font, or audio downloads.

---

## Play it now

### Live on GitHub Pages

**<https://timlikesai.github.io/pelican-parsec/>**

Every push to `main` (or a manual run of the **Deploy Pelican Parsec to GitHub Pages** workflow) installs dependencies, type-checks, runs the 95 unit tests, builds the Vite bundle, and publishes `dist/` to GitHub Pages via GitHub Actions. The Vite `base` is `./`, so the same build works at the project-page subpath `/pelican-parsec/` and from any static host.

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

Requirements: a modern browser with WebGL 2 (Chrome, Edge, Firefox, Safari). Best played in landscape with sound on.

### How deployment works

- Workflow: [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml)
- Triggers: push to `main` and `workflow_dispatch` (Actions → Deploy Pelican Parsec to GitHub Pages → Run workflow).
- `build` job: `npm ci` → `npm run typecheck` → `npm test` → `npm run build` → `actions/configure-pages` → `actions/upload-pages-artifact` (`./dist`).
- `deploy` job: `actions/deploy-pages` in the `github-pages` environment. Pages is configured with **Source: GitHub Actions**, so there is no `gh-pages` branch to maintain.
- The workflow uses Node 24, `actions/checkout@v7`, `actions/setup-node@v7`, `actions/configure-pages@v6`, `actions/upload-pages-artifact@v5` and `actions/deploy-pages@v5`, with `contents: read`, `pages: write` and `id-token: write` permissions plus a non-cancelling `github-pages` concurrency group.

---

## How to ride

| Action | Keyboard | Touch | Gamepad |
| --- | --- | --- | --- |
| **Flap / jump** | `Space`, `W`, `↑` — tap to hop, **hold to soar** | big **Flap** button | `A`, D-pad ↑, left stick ↑ |
| **Dive** | `S`, `↓` — hold to fall fast | **Dive** button | `B`, D-pad ↓, left stick ↓ |
| **Caw cannon** | `F`, `X`, or click the open sky with the mouse | **Caw** button | `X`, right trigger |
| **Star boost** | hold `Shift` | hold **Boost** | `RB`, left trigger |
| **Pause / resume** | `P`, `Esc` | pause button in the HUD | `Start` |
| **Start / restart** | `Enter` or `Space` | Start the ride / Ride again | `A` or `Start` |
| **Mute** | `M` | sound buttons (title, HUD, pause, results) | — |

On phones, big translucent touch controls appear automatically when a run starts. On narrow/portrait screens the camera pulls back and shifts so the whole lane stays in frame; landscape gives the widest sky.

### The ride

- You auto-pedal to the right forever. Every **360 m** you punch through into a new sector; every sector has its own sky, planets, track palette, palette-reactive hazards and musical key. Speed and pattern difficulty rise smoothly with distance.
- You have **3 feathers** (health) and can carry up to **3 shields**. A shield absorbs one hit and shatters breakable hazards; if a hit lands on feathers, you lose one, get a brief invulnerability shimmer, and your combo resets.
- **Wing energy** powers flight. Jumping is free; holding flap drains the wing gauge to sustain a climb. It refills quickly on the road and slowly in the air.
- **Boost energy** starts at 55/100 and is refilled by stardust. Hold boost for a 1.45× speed surge; it needs at least 8 energy to ignite and shuts off when drained.
- **Caw cannon** has a short cooldown and fires a crescent bolt straight ahead from your current altitude. Pop void mines, drones and floating crystals for points and combo. Asteroids just clank — jump them or flap over them.
- **Cosmic fish** are your main combo fuel. Five fish in the opening arc, a chain of stardust ribbons, and arcs over hazards all pull you into the multiplier game.

| Thing | What it does | Points |
| --- | --- | --- |
| Distance | Every metre pedalled | 10 / m |
| Cosmic fish | +1 combo, briefly refreshes the 3.1 s combo timer, +3 boost | 100 × multiplier |
| Stardust | Boost energy +12; does not add combo | 25 × multiplier |
| Shield | +1 shield (max 3); when full, converts to bonus points | 250 × multiplier if full |
| Caw destroys mine | +1 combo | 150 × multiplier |
| Caw destroys crystal | +1 combo | 120 × multiplier |
| Caw destroys drone | +1 combo | 200 × multiplier |

The combo multiplier rises by one every **4 combo** steps and caps at **×9**. A hit resets it. The combo timer and multiplier live next to your score in the HUD.

### The six skies

| # | Sector | Mood |
| --- | --- | --- |
| 01 | **Nebula Gardens** | Rose and cyan nebulae, a ringed gas giant, first stardust blooms |
| 02 | **Crystal Reach** | Midnight blue, glacier cyan, singing shards |
| 03 | **Solar Forge** | Sunfire gold, crimson rose, blackforge planet |
| 04 | **Aurora Veil** | Old light in green, mint and deep teal |
| 05 | **Violet Tides** | Amethyst ocean and pink horizon |
| 06 | **Event Horizon** | Obsidian, amber fire, violet glare at the edge of everything |

After Event Horizon the journey cycles through the same six worlds with faster speeds and denser patterns.

### Hazards and pickups

- **Asteroid** — ground rock. Jump it; caw shots clank off for no points.
- **Void mine** — spiked levitating orb. Safe to ride under when low enough; align your shot or flap into it and pop it.
- **Void drone** — drifting saucer. Same deal, slightly more points.
- **Crystal** — shard cluster, on the road or floating. Big ground crystals can be jumped or cawed.
- **Fish**, **Stardust**, **Shield** — the three pickups, each with its own halo, ring burst and floating score.

The spawn director schedules patterns by odometer distance (not by frame), guarantees reaction gaps, and never sends a ground hazard landing on your normal jump arc. Every run uses a fresh seed; the deterministic core makes tests reproducible.

### Pause, results, persistence

Pausing parks the world and the music, then lets you resume, restart the run or toggle sound. When your last feather pops, the crash plays out for a beat before the results card slides in with score, distance, fish caught, hazards popped, best combo, sector reached and top speed. Your personal best, best distance, run count, highest sector and mute setting persist in `localStorage` (`pelican-parsec-save-v1`).

<p align="center">
  <img src="docs/pause.jpg" alt="Pause panel" width="62%" />
</p>

---

## What is inside

### Stack

- **Three.js 0.187** — WebGL 2 renderer, `EffectComposer` + `UnrealBloomPass` + `OutputPass`, custom GLSL for the sky dome, nebulae, planets, moons, galaxy, aurora wisps, comets, starlight ribbon and pickups.
- **Vite 7 + TypeScript 5.9 (strict)** — bundled with `base: './'`, so `dist/` can be served from any sub-path.
- **Web Audio API** — every note and effect is synthesized live in `AudioEngine.ts`.
- **Vitest 4** — deterministic simulation, input, storage and audio-safety unit tests.
- **Playwright 1.58** — real-browser playtests in headless Chromium with software WebGL.

### Runtime architecture

| Area | Files | Notes |
| --- | --- | --- |
| Deterministic game core | `src/game/simulation.ts`, `types.ts`, `rng.ts`, `palettes.ts` | Fixed-step, renderer-agnostic physics, spawn director, collisions, combo/scoring, sectors, events. Seeded Mulberry32 RNG. |
| Input | `src/game/InputManager.ts` | Keyboard, multi-pointer virtual buttons, and standard gamepad. Press edges are latched across frames; releases are safe on blur/visibility change. |
| Save data | `src/game/storage.ts` | Per-field sanitisation; never throws even with blocked or corrupted storage. |
| Audio | `src/audio/AudioEngine.ts` | 100 BPM lookahead-scheduled synthwave: pad, arpeggio + delay, sub/pluck bass, drums, shimmer. Six sector progressions, intensity crossfades, pause ducking, 15 distinct SFX. |
| World rendering | `src/render/GameRenderer.ts` | Composer, bloom, lighting, camera framing/responsive pull-back, screen shake, floating score popups, pooled ring bursts, run-state palette swaps. |
| Backdrop | `src/render/CosmosBackdrop.ts` | Inverted shader sky dome, three parallax star layers, dust, ringed gas giant, rim-lit crystal moon, spiral galaxy, tumbling far asteroids, nebula wisps, recycled comet. Palette cross-fades over ~1.6 s. |
| Track | `src/render/TrackRenderer.ts` | Shader-driven luminous causeway: dashed lane markers, hot rail cores, traveling chevrons, gold metre ticks, abyss halo underneath and streaming side beacons. |
| Hero | `src/render/PelicanRig.ts` | Procedural pelican-on-a-bicycle: animated wheels, cranks and legs, ground/flap/glide wing poses, trailing scarf, goggle eye, beak + pouch, shield bubble/ring, headlight beam, boost aura, crash tilt. |
| Entities & FX | `src/render/EntityFactory.ts`, `FxParticles.ts` | Id-reconciled mesh pools for all pickups, hazards and caw shots; a single additive 720-particle `Points` pool with zero per-frame allocations. |
| Interface | `src/ui/Hud.ts`, `src/style.css`, `index.html` | DOM HUD, title, pause, results, sector banner, sound pill, responsive layouts, reduced-motion rules, ARIA labels/live region, CSS custom-property palette transitions. |
| Wiring | `src/main.ts`, `src/debugApi.ts` | State machine, fixed-timestep loop, event → audio/HUD/FX routing, boot/fatal fallbacks, `window.__pelican` automation bridge. |

### Repository layout

```text
.
├── index.html                  # app shell: HUD, overlays, touch controls
├── public/favicon.svg
├── src/
│   ├── main.ts                 # loop, flow, debug bridge, error handling
│   ├── style.css               # all UI + responsive + reduced-motion CSS
│   ├── debugApi.ts             # typed window.__pelican contract
│   ├── audio/
│   │   ├── AudioEngine.ts      # synthesized music + SFX
│   │   └── AudioEngine.test.ts
│   ├── game/
│   │   ├── simulation.ts       # deterministic core
│   │   ├── simulation.test.ts  # 43 tests
│   │   ├── InputManager.ts     # keyboard/touch/gamepad
│   │   ├── InputManager.test.ts# 33 tests
│   │   ├── storage.ts          # resilient save data
│   │   ├── storage.test.ts     # 15 tests
│   │   ├── palettes.ts / rng.ts / types.ts
│   ├── render/                 # backdrop, track, hero, entities, particles, composer
│   └── ui/Hud.ts               # DOM instrument panel controller
├── .github/workflows/
│   └── deploy-pages.yml        # CI tests + build + GitHub Pages deploy
├── e2e/game.spec.ts            # 5 Playwright playtests
├── docs/                       # README screenshots
├── playwright.config.ts
├── vite.config.ts
└── tsconfig.json
```

---

## Testing

Run everything from the project root:

```bash
npm run typecheck      # tsc --noEmit (strict)
npm test               # Vitest: 95 tests across 4 files
npm run test:e2e       # Playwright: 5 browser playtests (~60 s)
npm run build          # typecheck + production bundle
npm run check          # typecheck + unit tests + build
```

First time only, if Playwright has not downloaded its browser:

```bash
npx playwright install chromium
```

The E2E config starts (or reuses) the Vite server on `127.0.0.1:5173`, runs one worker with software WebGL (`--use-angle=swiftshader`), and captures traces/screenshots on failures. Point it at a deployed build with `PELICAN_BASE_URL=http://127.0.0.1:4173 npm run test:e2e` after `npm run preview`.

### What is covered

**Unit / Vitest (95 tests)**

- `simulation.test.ts` — 43 tests: jump arc, hold-to-soar wing thrust and ceiling, dive, landing, wing recharge, boost ramp/limits/regen, distance score, pickups, combo tiers, timer expiry, shield cap and overshield conversion, caw cooldown, destroy values, clank on asteroids, hit/i-frames, shield absorption, god mode, game-over single-shot semantics, sector boundary events, palette cycling, deterministic identical-seed runs, pattern mix over 60 s, **autopilot survival for 75 s through four sectors and a boosted 35 s stress run**.
- `InputManager.test.ts` — 33 tests: edge latching, multi-key hold union, virtual pointer sets, modifiers/editable targets, blur/visibility release, dispose, Node-safe no-ops.
- `storage.test.ts` — 15 tests: defaults, corrupt JSON, sanitisation/clamping, merge/round-trip, throwing storage, reset.
- `AudioEngine.test.ts` — 4 tests: Node/headless safety and full-API no-throw guarantees.

**Browser / Playwright (5 specs)**

1. **Title → start → movement → combat** — verifies the rendered scene (object/triangle counts, camera aspect), keyboard start, real Space tap jump, hold-to-soar wing drain, Caw shot destroying an aligned mine, gold popup and combo badge, four-fish combo tier crossing ×2.
2. **Systems & persistence** — pause/resume with both `Esc` and `P` plus focus handling, freeze while paused, `Shift` boost drain/recharge + HUD/vignette classes, sector transition (HUD, banner, CSS palette variable), shield pickup and shield absorbing a mine, real asteroid hit costing a feather and resetting combo, forced game over overlay + new-best badge, mute + personal best surviving a full page reload, title restart and overlay **Enter** restart.
3. **Secondary controls** — title sound pill mute/unmute with ARIA state, mouse-click Caw on the open sky, pause via HUD button, “Restart run” from the pause menu.
4. **Audio integration** — wraps `AudioContext` before boot and verifies no context exists before a gesture, then that clicking Start unlocks one running context, schedules music voices (oscillators + gain nodes), and keeps the same context alive across pause/resume.
5. **Mobile & responsive** — touch-emulated 844×390 context: title fits, Start tap enables touch controls, all four virtual buttons fit, held FLAP soars with active styling, simultaneous FLAP+BOOST multi-touch, BOOST release, CAW destroys a mine, pause/resume by tap, rotate to 390×844 portrait (camera pulls back, pelican stays framed, HUD condenses, touch buttons fit, results panel fits), tap “Ride again”, resize back to 1280×720 and re-frame.

Every spec asserts there are **zero page errors and zero console errors**.

### Debug bridge

`window.__pelican` is available for automation and curious players:

```ts
__pelican.snapshot()            // JSON-safe game + renderer + overlay state
__pelican.start()               // force start a fresh run
__pelican.restart(seed?)        // restart, optionally deterministic seed
__pelican.pause() / resume()
__pelican.forceGameOver()
__pelican.setGodMode(true)      // test hazards/flow without dying
__pelican.setSeed(12345)        // seed the next run
__pelican.setSector(5)          // teleport into a sector (clears lane)
__pelican.place('mine', 8.5, 0.43) // place a test entity relative to the player
__pelican.rendererStats()
```

Snapshots include phase, score, distance, speed, sector, player vitals, combo, run stats, entity/hazard/pickup/projectile counts, save data, overlay state, camera framing and scene object/triangle counts.

---

## Design notes

- **Deterministic heart, lively skin.** Gameplay never reads `Math.random()` or DOM state; the fixed 1/60 s simulation takes `GameInput` and emits `SimEvent`s. Rendering, particles, audio and HUD all consume those events independently.
- **Fair procedural patterns.** Spawns are scheduled in metres using a reactive reaction-time gap; every pattern was checked with a jump-clearance bot. Ground hazards have clean jump windows; floating hazards are optional risks or caw targets.
- **Performance.** One renderer, ~10–25 draw calls for the backdrop, one particle `Points` pool (720 max), pooled entity meshes (reconciled by id), ring pool of 14, pooled popups capped at 20, DPR capped at 1.5 in portrait/1.75 landscape, MSAA 4× on the composer target. Measured ~60 fps at 1440×900 on Metal in headless Chrome.
- **Accessibility.** Keyboard-only playable, visible `:focus-visible` rings, ARIA labels/pressed state on toggles, dialog roles for pause/results, live-region announcements for sector/pause/results, `prefers-reduced-motion` support in CSS + backdrop motion + reduced camera shake, mute preference persisted, no audio/asset loads at runtime.
- **Resilience.** `AudioContext` is optional and every audio call is wrapped; storage reads/writes are try/catch with field-level sanitisation; WebGL boot failures show a dedicated retry panel instead of a blank page; tab hiding auto-pauses a live run.

### Built with a little help

The game was designed, integrated and tuned by the lead agent — **DeepSeek V4.1 Flash 1214 UD-Q2_K_XL, from Unsloth** — with three parallel Qwen4 subagents contributing self-contained modules from strict contracts:

- **Procedural audio engine** (`src/audio/AudioEngine.ts`) — music theory, scheduling, synth voices and all SFX.
- **Input + persistence** (`src/game/InputManager.ts`, `src/game/storage.ts`) — keyboard/virtual/gamepad edge handling and resilient saves.
- **Cosmic backdrop** (`src/render/CosmosBackdrop.ts`) — shader sky, starfields, planets, galaxy, aurora wisps and comets.

Gameplay simulation, pelican rig, entity/FX systems, track, composer, HUD, CSS, main loop, tests and visual polish were built around those modules and verified end to end.

---

*Pelican Parsec — no downloads, no cutscenes, just a pelican, a bicycle, and one very long shortcut.*
