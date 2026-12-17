# Pelican Parsec — Performance Audit (baseline v1)

> **Scope note:** This is a **baseline-v1 audit** performed on `feat/v2-evolution`
> (commit `386d73e`, read-only). v2 entity/render work is happening concurrently;
> findings here describe the v1 code as it stands and flag where v2 will amplify
> each issue. No source files, tests, or package files were modified.

## Methodology

- Full read of `src/main.ts`, `src/game/*`, `src/render/*`, `src/ui/Hud.ts`,
  `src/audio/AudioEngine.ts`, `src/style.css`, `index.html`, build config.
- **Bundle measurement:** `vite build --outDir /tmp/pp-dist` (repo untouched).
- **Runtime measurement:** built bundle served from `/tmp` on `127.0.0.1:8899`,
  driven in headless Chromium (Playwright, SwiftShader) at **1440×900** via the
  existing `window.__pelican` debug bridge: `rendererStats()` + `snapshot()` at
  title, after 4 s of play, and after placing 36 extra entities.
  ⚠️ SwiftShader renders GL on CPU: **object/triangle counts are valid and
  deterministic; frame timings from this run are NOT representative of real
  GPUs** and are intentionally not reported as fps numbers.

### Measured baseline (1440×900, dpr 1 headless)

| Metric | Title | Playing (4 s) | +36 placed entities |
| --- | --- | --- | --- |
| Visible renderable objects (`sceneObjects`) | 214 | 251 | 451 |
| Submitted triangles (`sceneTriangles`) | 30 205 | 36 211 | 54 937 |
| JS bundle | 710.34 kB (gzip 181.90 kB), single chunk | | |
| CSS | 40.69 kB (gzip 8.85 kB) | | |

Draw calls ≈ visible-object count (Three.js issues one draw per visible mesh /
points / sprite; no batching) **+ ~13–16 fullscreen post passes**. So ~265
calls playing, ~465 in the stress case. Note `renderer.info.render.calls`
reports `1` here — see **F6** before trusting it.

Estimated scene composition (from source + measured counts): track pylons
**104 objects**, pelican rig **~85**, backdrop **18**, track surface 4,
entity visuals ~5–10 meshes each.

## Verified strengths — do not regress these

- **Simulation is allocation-quiet and deterministic.** Fixed 1/60 step,
  mutation-only state, event queue reused via `length = 0`
  (`simulation.ts:815`), guarded spawn backlog (`simulation.ts:841-848`),
  allocation-free mulberry32 RNG (`rng.ts`).
- **Entity visuals are pooled and shared.** Per-kind mesh pools (cap 24,
  `EntityFactory.ts:221`), geometry cache + shared materials, generation-based
  reconcile (`EntityFactory.ts:169-198`) — no per-spawn geometry churn.
- **FxParticles is a single `THREE.Points` draw** over preallocated typed
  arrays; `update()` itself allocates nothing (`FxParticles.ts:151-214`).
- **Hud is change-detected.** Text/class writes are gated on value changes
  (`Hud.ts:60-160`); forced reflows (`void offsetWidth`) only on discrete events.
- **Audio is asset-free and scheduler-safe.** 25 ms lookahead with missed-step
  skipping for throttled tabs (`AudioEngine.ts:568-575`), shared 2 s noise
  buffer, music polyphony cap 96 (`AudioEngine.ts:224`).
- **Lifecycle hygiene.** `visibilitychange` → pause (`main.ts:719`), input
  released on blur/hidden (`InputManager.ts:139-149`), key-repeat guard,
  `dispose()` on every subsystem, dpr capped at 1.75/1.5 (`GameRenderer.ts:208-213`).
- **Backdrop star scroll is GPU-side** (modulo wrap in vertex shader); zero
  per-star CPU work (`CosmosBackdrop.ts:170-186`).

## Prioritized findings

| # | Pri | Area | Finding | Impact | Effort |
| --- | --- | --- | --- | --- | --- |
| F1 | P0 | GPU / post | MSAA×4 half-float RT + UnrealBloom + full-screen 9×`noise3` dome shader at dpr≤1.75 | High (fill-rate bound on iGPUs) | M |
| F2 | P0 | Draw calls | ~250 objects playing, ~465 stressed; pylons 104 + rig ~85 dominate | High (CPU+GPU, v2 headroom) | M |
| F3 | P1 | Loop | Full composer render every frame while **paused**, though scene is fully static | Medium (battery/GPU) | S |
| F4 | P1 | Resolution | No adaptive resolution / frame-time governor; dpr is static | High for 60 fps target + v2 | M |
| F5 | P1 | DOM/CSS | `backdrop-filter: blur(12px)` on always-visible in-game HUD panels over the live canvas | Medium (compositor) | S |
| F6 | P1 | Telemetry | `renderer.info` under-reports draw calls (autoReset + composer) — blocks perf gates | Enabler | S |
| F7 | P2 | Particles | 720-point buffer uploaded + drawn every frame even when idle; dead points clamped to ≥1 px | Low-Med | S |
| F8 | P2 | Allocs | Small per-frame allocations: input poll, `placeLeg` Vector3 ×2, burst option literals | Low | S |
| F9 | P2 | DOM | Popups create/remove elements + 2 style writes each per frame (capped 20) | Low | S |
| F10 | P2 | Audio | SFX voices unbounded (no per-name cap/coalescing); music is capped, SFX is not | Low-Med | S |
| F11 | P2 | Sim | `compact()` re-filters arrays per step; `pickPattern` rebuilds weight table per spawn | Very low | S |
| F12 | P2 | Bundle | Single 710 kB chunk (three core + post); no lazy tier for bloom | Low | M |
| F13 | P2 | Matrices | Forced `rig.group.updateMatrixWorld(true)` each exhaust frame, then renderer updates again | Very low | S |

## Details

### F1 — Post stack + dome shader are the main fill-rate cost (P0)
`GameRenderer.ts:119` (`antialias: true`), `:189-190` (composer RT:
`HalfFloatType`, `samples: 4`), `:194` (`UnrealBloomPass` ≈ 13 fullscreen
passes), then the dome draws over the **whole screen** with
`CosmosBackdrop.ts:127-129`: `warp` + two `fbm()` calls = **9 `noise3`
evaluations ≈ 72 `hash31` per fragment**, plus grain (`:137`) and vignette —
at 1440×900 with dpr up to 1.75 that's ~4 M fragments × MSAA×4 resolve.
This is the classic integrated-GPU failure mode.
**Recommendation:** add a quality tier: `samples: 0` (or FXAA) when
`devicePixelRatio > 1`, drop dome fbm to 3 octaves or bake the nebula to a
static texture and animate via UV scroll (keep warp), and scale bloom
resolution with the render scale. API-level only — no structural change.

### F2 — Draw-call volume; pylons and rig dominate (P0)
Measured 251 visible objects playing, 451 with 36 extra entities (each entity
is a 5–10-mesh group, `EntityFactory.ts:312-540`). Biggest contributors:
pylons **13×2 sides×4 meshes = 104** (`TrackRenderer.ts:7,208-243`), rig
**~85** static-ish primitive meshes (`PelicanRig.ts`), backdrop 18.
**Recommendation:** `THREE.InstancedMesh` for the four pylon part types
(104 → 4 draws, wrap logic already per-group); merge static rig sub-parts per
material (`beam()` frame tubes, wheel spokes); for v2 entity richness consider
per-kind `InstancedMesh` (positions already come from the sim each frame).
Keep the existing pooling — it's correct; this is purely draw-call reduction.

### F3 — Renderer draws a fully frozen scene every frame while paused (P1)
`main.ts:636` calls `renderer.update()` unconditionally; inside, `frozen`
zeroes every step (`GameRenderer.ts:689-722`) but `composer.render()` still
runs at `:719`. While paused the scene is provably static (all updates use
`step = 0`, shake/fov frozen). **Recommendation:** on pause transition render
once, then skip `composer.render()` until resumed (keep the rAF loop alive for
input); also skip `hud.update` while paused (`main.ts:638` includes `paused`).
Trivial, zero visual risk (the pause overlay covers the canvas anyway).

### F4 — No adaptive resolution / frame governor (P1)
dpr is fixed at construction/resize (`GameRenderer.ts:208-213`). The 60 fps
target at 1440×900 with richer v2 entities needs headroom. **Recommendation:**
track an EMA of frame time in `frame()` (`main.ts:597`); when EMA > ~17 ms,
step render scale down (0.85 → 0.7) via `renderer.setPixelRatio`/`composer`
and bloom resolution; recover when EMA < ~14 ms. Pair with F1 tiers. This is
the single best v2-headroom lever.

### F5 — `backdrop-filter` on always-on in-game HUD (P1)
`style.css:333` (combo badge), `:510` (`.hud__center`), `:685` (icon buttons)
blur **over the live WebGL canvas every frame** — browsers composite the
canvas into the blur each frame; cost is browser-dependent but real on Safari
and some Android GPUs. Overlay screens (pause/title/gameover, `:904+`) are
fine (game is paused/static there). **Recommendation:** drop blur on the
in-game panels (solid translucent bg already exists) or replace with a
pre-blurred static background; keep it on overlays.

### F6 — Debug/E2E draw-call stats are wrong (P1, enabler)
`EffectComposer` runs multiple `renderer.render` calls per frame and
`info.autoReset` defaults true, so `getStats()` (`GameRenderer.ts:241-261`)
returns the **last pass only** — verified `calls: 1, triangles: 1` during play
with 251 objects. **Recommendation:** `renderer.info.autoReset = false` +
`renderer.info.reset()` once per frame before `composer.render()`; then add
Playwright assertions (sceneObjects/draw calls/triangles ceilings) so F2
regressions are caught in CI. Headless SwiftShader is fine for *counts*; real
GPU timing needs a headed run.

### F7 — Particle pool: idle uploads + full-range draw (P2)
`FxParticles.ts:65` draws all 720 points always; `update()` (`:216-219`)
flags all four buffers `needsUpdate` every frame even at zero live particles;
the vertex shader clamps `gl_PointSize` to ≥1 px (`:38`) so dead particles
still rasterize 1 px additive points (alpha 0 → invisible, but not free).
**Recommendation:** maintain a live count (swap-remove on death), early-out
`update()` when 0, `setDrawRange(0, liveCount)`. ~15 lines.

### F8 — Small per-frame allocations (P2)
`InputManager.poll()` allocates the frame object (`InputManager.ts:212`),
`emptyHeld()`, a `Set` per poll (`:531`) and spreads `padPrev` (`:548`);
`PelicanRig.placeLeg` allocates a `Vector3` twice per frame (`:628`);
`FxParticles.burst` call sites allocate options literals (`GameRenderer.ts:592-660`).
All tiny, but they run at 60 Hz forever. **Recommendation:** hoist reusable
instances (input frame, pad sets, leg vector). None of these touch the sim,
so determinism is unaffected.

### F9 — Popup DOM churn (P2)
Each popup creates/removes a div (`GameRenderer.ts:318-321`) and writes
`opacity` + `transform` every frame (`:396-397`); capped at 20 and rate-limited
for small pickups (`:407-413`), so impact is bounded. **Recommendation:** pool
20 elements instead of create/remove; optionally drive fade/rise with a CSS
animation and write position once.

### F10 — SFX voice churn is unbounded (P2)
Every `play()` spawns 4–10 fresh nodes and SFX bypass the music cap
(`AudioEngine.ts:224` caps music only). Combo chains can fire `pickup`/
`stardust` several times per second, each ~8 nodes. **Recommendation:** per-name
concurrency cap (~4) + small retrigger gap; reuse one gain for `toSpace`
instead of per-voice sends (`:594-601`).

### F11 — Simulation micro-allocs (P2)
`compact()` re-filters both arrays every step something dies
(`simulation.ts:792-799`) and `pickPattern` rebuilds its weight table per
spawn (`:339`). Negligible at v1 entity counts; if v2 raises entity density,
switch to swap-remove compaction and a static weight table. Otherwise **leave
the sim alone** — it's the cleanest code in the repo.

### F12 — Bundle (P2)
710 kB raw / 182 kB gzip, single chunk, three.js is the only dependency and
dominates it. Acceptable for a WebGL game, but bloom/post is only needed after
quality-tier setup: a dynamic `import()` of the post passes behind the F1 tier
check would shave the critical path on low-end devices. `manualChunks` won't
help (single page, everything needed at boot).

### F13 — Redundant matrix update (P2)
`GameRenderer.ts:604` forces `rig.group.updateMatrixWorld(true)` every frame
exhaust is emitted; the renderer updates the same subtree again during render.
Read the anchor from the previous frame's matrices or drop the forced update.

## Suggested measurement / test hooks (future work)

1. Fix `info.autoReset` (F6) and extend `RendererStats` with: frame-time EMA,
   live particle count, post-pass count, render scale.
2. Playwright perf spec at 1440×900: assert `sceneObjects`/draw-call/triangle
   ceilings (counts work under SwiftShader); gate on regressions.
3. Optional `?perf=1` overlay (frame-time graph + info panel) for manual
   profiling on real GPUs; keep it out of the default bundle path or lazy-load.
4. Node-side bench (sim is node-safe): `stepGame` 10 k steps under vitest with
   a placement stress — assert no unbounded growth in `entities`/`events`.
5. Re-run this probe (kept out of repo; `/tmp/pp-probe/probe.mjs`) after v2
   entity work lands to track the object-count curve.

## Verdict

v1 is well-engineered for its size: pooling, change-detected HUD, deterministic
sim, and asset-free audio are all correct choices. The realistic 60 fps risk at
1440×900 is **GPU fill-rate (F1) and draw-call volume (F2)**, with F3–F5 cheap
wins on top. Fix F6 first so the others can be gated in CI.
