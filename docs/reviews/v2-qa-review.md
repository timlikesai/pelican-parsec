# Pelican Parsec — V2 QA Review & Resolution

- **Branch reviewed:** `feat/v2-evolution` (independent read-only review by a Qwen4 QA agent, followed by lead fixes on the branch)
- **Scope:** simulation v2, pattern director, autoplay engine/CLI, run options, main flow, debug bridge, HUD, renderer/FX/track/backdrop, tests, e2e, docs
- **Method:** full source read, `npm test`, `tsc --noEmit`, autoplay ladder, plus temporary headless probes (boost fairness, 95 km bot soaks, platform edges, spawn flow, gauntlet corridor). No repo files were modified by the reviewer.
- **Baseline-v1 audits:** [performance-audit.md](performance-audit.md), [gameplay-ergonomics-review.md](gameplay-ergonomics-review.md). Follow-up browser-standards audit: [web-standards-review.md](web-standards-review.md).

## Summary

No P0 issues were found. Determinism, boost-compensated spacing, platform physics and the autoplay ladder held up under probing. One P1 rendering-state bug and several P2 ergonomics/test/documentation items were found; all P1/P2 code issues were fixed on this branch, with tests added for each regression. The follow-up modern web-standards review later added native dialogs, keyboard, responsive/touch and performance fixes, bringing the suite to 190 unit tests and 11 E2E specs.

| ID | Severity | Finding | Resolution on branch |
| --- | --- | --- | --- |
| QA-1 | **P1** | `EntityFactory` was not reset between runs. Human restarts happened to work (first sync saw an empty lane), but `restart(seed)` + `place()` + `stepSim()` reused colliding entity ids against the previous run's active map, drawing wrong-kind meshes. | `GameRenderer.resetEffects()` now calls `entities.reset()`; new `RendererStats.entityVisuals` reports live visual counts by kind; E2E V2 debug spec asserts platform=1/sweeper=1 with no stale fish/drone after restart+place+stepSim. |
| QA-2 | P2 | `stepSim` held `flapPressed`/`firePressed` true for every step in a batch, turning a tap into N taps. | Press edges now apply on the first step only; held flags persist. Documented in `AGENT_GUIDE.md`. |
| QA-3 | P2 | `setSector` cleared `lastPattern` to `''`, which the scheduler interprets as run start, replaying the opening fish trail before the sector signature. | `setSector` sets `lastPattern = 'debug-reset'`; the very next spawn is the sector signature. E2E scheduler expectation updated. |
| QA-4 | P2 | `forceGameOver()` reprocessed stale events left from the previous step (duplicate SFX/particles/banners). | The debug bridge clears consumed events before injecting `gameover`; the public `forceGameOver(state)` simulation helper is unchanged. |
| QA-5 | P2 | Docs were stale/contradictory (v1 README counts, agent guide/roadmap counts, missing golden harness, v2 headline features absent). | README rewritten for v2; `AGENT_GUIDE.md` and `ROADMAP.md` reconciled with current counts (now 190 unit tests / 11 e2e specs), the golden-seed harness and shipped work marked as done. This review added under `docs/reviews/`. |
| QA-6 | P2 | `?quality=off` / `?quality=max` mapped to pinned `high`, the opposite of the obvious reading for `off`. | Only `high` and `fixed` pin quality; every other token (including `off`, `low`, `max`, unknown) stays adaptive. Unit tests cover the allowlist; guide updated. |
| QA-7a | P2 | Invariant fuzz `KNOWN_KINDS` omitted `sweeper` and excluded `platform`, so the taxonomy predicate never exercised terrain. | List extended; predicate is now exactly-one-of pickup/hazard/terrain and asserts `platform` and `sweeper` classifications. |
| QA-7b | P2 | No jump-corridor fairness guard against re-introducing low mines inside the normal jump arc. | Added a 32-seed × 50 s jump-only, no-caw, no-boost bot regression in `simulation.v2.test.ts`: zero hits required. |
| QA-7c | P2 | No coverage for entity-visual reconciliation across restarts. | Covered indirectly by QA-1's `entityVisuals` E2E assertion. |
| QA-7d | P2 | `boostStop` is emitted but has no UI/audio consumer. | Kept as intentional simulation telemetry (useful for future audio/analytics); documented in known limits. |
| QA-8a | P2 | A one-frame dive tap on a skyway re-landed on the same deck next frame due to the landing tolerance. | Added `DROP_THROUGH_GRACE = 0.12 s` (`dropThrough` on `PlayerState`); one-frame tap now falls cleanly through to the road. Dedicated unit test added. |
| QA-8b | P2 | Wing thrust gate (`> 0`) and flap event gate (`> 0.5`) disagreed, so a tiny energy band climbed without flap feedback. | Both use `wingEnergy > 0`. |
| QA-8c | P2 | The simulated support lane is 0.12 m wider per side than the rendered deck. | Intentional forgiving-landing grace; documented here rather than changed. |
| QA-8d | P2 | Pausing while boosting sets `boosting=false` without emitting `boostStop`. | Harmless while `boostStop` is telemetry-only; left as-is, noted for the future audio consumer. |
| QA-9 | P2 | Pre-existing v1 P2s remain: SFX voices uncapped, `InputManager.poll()` allocations, popup DOM create/remove, `compact()` refiltering. | Popup DOM nodes are now pooled for reuse (modern web pass). SFX voice cap, input-poll reuse and `compact()` refiltering remain deferred in `ROADMAP.md`; not v2 regressions. |

## Re-verified strengths

- **Determinism:** fixed 1/60 s step, no `Math.random`/DOM in the simulation, exactly one RNG draw per weighted pattern pick, golden routes with FNV-1a `traceHash`, browser `stepSim(7200)` parity with headless `runAutoplay` (Oracle, seed 20260616), and byte-identical invariant fuzzing.
- **Boost fairness:** `reactionGapFor` scales from the current (boosted) pace with a ≥ 0.9 s reaction floor and ≤ 15% late-cycle surge; the old always-boost trap is gone. Low-mine jump-corridor conflicts were removed.
- **Platform physics:** one-way ascend, descending landing, slide-off fall, sustained and single-tap dive-through, coyote jump and expiry, width-aware despawn; all unit tested.
- **Performance:** instanced beacons (104 meshes → 5 draws), paused GPU skip, real composer-accumulated draw-call telemetry, particle idle skip, quality-scaled star draw ranges, adaptive governor with 13 tests, HUD blur removal; measured ~60 fps at 1440×900 on Metal.
- **Safety/UX:** no `innerHTML`/`eval` in app code, strict seed parsing, clipboard fallback, assisted runs excluded from human personal bests, portrait mini-route, results diagnosis/seed/copy-link, accessible toggles/live regions.

## Suggested follow-ups (already reflected in ROADMAP backlog)

1. Consume `boostStop` in audio/telemetry when sound polish resumes.
2. Optional per-name SFX concurrency cap and input-poll allocation cleanup (v1 P2s).
3. In-game surface for `shields absorbed` / `platformsLanded` in the results flight log.
