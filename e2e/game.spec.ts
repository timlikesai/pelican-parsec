import { test, expect, type Browser, type Page } from '@playwright/test';
import type { PelicanSnapshot } from '../src/debugApi';
import { runAutoplay } from '../src/game/autoplay';
import { dailySeedFromDate } from '../src/game/runOptions';

/**
 * Pelican Parsec — end-to-end playtests.
 * These specs drive the real game in Chromium with WebGL (software rendered):
 * keyboard/touch input, the deterministic debug bridge, HUD, overlays,
 * responsive framing, persistence and console hygiene.
 */

function captureErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push('[pageerror] ' + error.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push('[console.error] ' + msg.text());
  });
  return errors;
}

async function waitForReady(page: Page): Promise<void> {
  await page.waitForFunction(() => !!(window as any).__pelican, null, { timeout: 25_000 });
  await expect(page.locator('#title-screen')).toBeVisible();
  await page.waitForFunction(() => {
    const s = (window as any).__pelican.snapshot() as PelicanSnapshot;
    return s.phase === 'title' && s.renderer.sceneObjects > 60 && s.renderer.sceneTriangles > 3000;
  });
  await expect(page.locator('#loading')).toBeHidden();
}

async function gotoGame(page: Page): Promise<void> {
  await page.goto('/');
  await waitForReady(page);
}

async function snap(page: Page): Promise<PelicanSnapshot> {
  return page.evaluate(() => (window as any).__pelican.snapshot() as PelicanSnapshot);
}

async function api<T = unknown>(page: Page, fn: (debugApi: any) => T, arg?: unknown): Promise<T> {
  return page.evaluate(
    ([source, value]) => {
      // eslint-disable-next-line no-new-func
      const fn = new Function('api', 'arg', `return (${source})(api, arg);`) as (a: any, v: unknown) => T;
      return fn((window as any).__pelican, value);
    },
    [fn.toString(), arg] as const,
  ) as Promise<T>;
}

test.describe('Pelican Parsec — desktop playthrough', () => {
  test('title → start → jump/soar → caw a hazard → floating score feedback', async ({ page }) => {
    const errors = captureErrors(page);
    await gotoGame(page);

    const title = await snap(page);
    expect(title.phase).toBe('title');
    expect(title.overlay).toBe('title');
    expect(title.renderer.sceneObjects).toBeGreaterThan(60);
    expect(title.renderer.sceneTriangles).toBeGreaterThan(3000);
    // V2 perf guards: instanced beacons keep the title scene under 150 objects,
    // and the composer-accumulated draw-call telemetry is real (>40, not 1).
    expect(title.renderer.sceneObjects).toBeLessThan(150);
    expect(title.renderer.calls).toBeGreaterThan(40);
    expect(title.renderer.triangles).toBeGreaterThan(10000);
    expect(title.camera.aspect).toBeCloseTo(1440 / 900, 2);

    await expect(page.getByRole('heading', { name: /pelican parsec/i })).toBeVisible();
    await expect(page.locator('#best-title')).toHaveText('0');
    await expect(page.locator('#hud')).toBeHidden();
    await expect(page.locator('#touch-controls')).toBeHidden();

    // Keyboard start.
    await page.keyboard.press('Enter');
    await expect(page.locator('#title-screen')).toBeHidden();
    await expect(page.locator('#hud')).toBeVisible();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    const started = await snap(page);
    expect(started.overlay).toBe('none');
    expect(started.runs).toBe(1);
    await expect(page.locator('#sector-banner')).toContainText('Nebula Gardens');

    // Tap jump with a real key event.
    await page.keyboard.press('Space');
    await page.waitForFunction(() => {
      const s = (window as any).__pelican.snapshot() as PelicanSnapshot;
      return !s.player.grounded && s.player.y > 0.35;
    });
    const airborne = await snap(page);
    expect(airborne.player.y).toBeGreaterThan(0.2);
    expect(airborne.player.wingEnergy).toBeLessThanOrEqual(100);
    // Fixed steps make landing deterministic even on slow software-GL CI runners.
    await api(page, (api) => api.setGodMode(true));
    await page.evaluate(() => (window as any).__pelican.stepSim(150));
    const landed = await snap(page);
    expect(landed.player.grounded).toBe(true);
    expect(landed.player.y).toBe(0);

    // Hold to soar: wing thrust climbs higher than a tap, drains the wing gauge, and respects the ceiling.
    await page.keyboard.down('Space');
    await page.waitForFunction(() => {
      const s = (window as any).__pelican.snapshot() as PelicanSnapshot;
      return s.player.y > 2.4 && !s.player.grounded;
    });
    const soaring = await snap(page);
    expect(soaring.player.y).toBeGreaterThan(2.0);
    expect(soaring.player.wingEnergy).toBeLessThan(94);
    await page.keyboard.up('Space');
    await page.evaluate(() => (window as any).__pelican.stepSim(300));
    expect((await snap(page)).player.grounded).toBe(true);

    // Restart clean so fish collected during the flight drill cannot pre-load the combo.
    await api(page, (api) => {
      api.restart(20260616);
      api.setGodMode(true);
      api.setSector(0);
      api.place('mine', 8.5, 0.43);
    });
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    await page.keyboard.press('KeyF');
    await page.waitForFunction(() => {
      const s = (window as any).__pelican.snapshot() as PelicanSnapshot;
      return s.stats.hazardsDestroyed >= 1 && s.stats.hitsTaken === 0;
    });
    const afterCaw = await snap(page);
    expect(afterCaw.stats.hazardsDestroyed).toBeGreaterThanOrEqual(1);
    expect(afterCaw.combo.count).toBeGreaterThanOrEqual(1);
    await expect(page.locator('.popup--gold').first()).toContainText(/^\+\d/); // base 150 × any live combo
    await expect(page.locator('#combo-badge')).toHaveClass(/is-active/);

    // Collect four fish quickly to cross the ×2 combo tier and exercise the HUD punch.
    await api(page, (api) => {
      api.place('fish', 0.35, 0);
      api.place('fish', 0.7, 0);
      api.place('fish', 1.05, 0);
      api.place('fish', 1.4, 0);
    });
    await page.waitForFunction(() => {
      const s = (window as any).__pelican.snapshot() as PelicanSnapshot;
      return s.combo.multiplier >= 2 && s.combo.count >= 4;
    });
    await expect(page.locator('#combo-mult')).toHaveText('×2');
    await expect(page.locator('#combo-count')).toContainText(/combo/i);
    await expect(page.locator('#combo-badge')).toHaveClass(/is-hot/);
    const comboSnap = await snap(page);
    expect(comboSnap.score).toBeGreaterThan(afterCaw.score);

    expect(errors).toEqual([]);
  });

  test('pause, resume, boost, sector palette, shields, damage, game over, persistence', async ({ page }) => {
    const errors = captureErrors(page);
    await gotoGame(page);

    await page.getByRole('button', { name: /start the ride/i }).click();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    await api(page, (api) => api.setGodMode(true));

    // --- Pause / resume with keyboard + button ---
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-screen')).toBeVisible();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().overlay === 'pause');
    const pausedA = await snap(page);
    await expect(page.locator('#resume-btn')).toBeFocused();
    await page.waitForTimeout(350);
    const pausedB = await snap(page);
    expect(pausedB.phase).toBe('paused');
    expect(pausedB.distance).toBe(pausedA.distance);
    // Paused frames skip governor sampling (and the GPU draw) entirely.
    expect(pausedB.renderer.fpsEstimate).toBe(pausedA.renderer.fpsEstimate);

    await page.getByRole('button', { name: /resume ride/i }).click();
    await expect(page.locator('#pause-screen')).toBeHidden();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    await page.waitForFunction((d) => (window as any).__pelican.snapshot().distance > d + 3, pausedB.distance);
    const resumed = await snap(page);
    expect(resumed.overlay).toBe('none');

    // Pause with P and resume with P.
    await page.keyboard.press('KeyP');
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'paused');
    await page.keyboard.press('KeyP');
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');

    // --- Star boost ---
    const beforeBoost = await snap(page);
    await page.keyboard.down('Shift');
    await page.waitForFunction(() => {
      const s = (window as any).__pelican.snapshot() as PelicanSnapshot;
      return s.player.boosting && s.player.boostEnergy < 48;
    });
    const boosting = await snap(page);
    expect(boosting.player.boosting).toBe(true);
    expect(boosting.player.boostEnergy).toBeLessThan(beforeBoost.player.boostEnergy);
    await expect(page.locator('#boost-gauge')).toHaveClass(/is-boosting/);
    expect(boosting.speed).toBeGreaterThan(beforeBoost.speed + 1);
    await page.keyboard.up('Shift');
    await page.waitForFunction(() => {
      const s = (window as any).__pelican.snapshot() as PelicanSnapshot;
      return !s.player.boosting;
    });
    await page.waitForFunction((e) => (window as any).__pelican.snapshot().player.boostEnergy > e + 1, boosting.player.boostEnergy);

    // --- Sector transition drives HUD, banner and CSS palette ---
    await api(page, (api) => api.setSector(1));
    await page.waitForFunction(() => {
      const s = (window as any).__pelican.snapshot() as PelicanSnapshot;
      return s.sector === 1 && s.sectorName === 'Crystal Reach';
    });
    await expect(page.locator('#hud-sector-name')).toHaveText('Crystal Reach');
    await expect(page.locator('#hud-sector-num')).toHaveText('02');
    await expect(page.locator('#sector-banner')).toContainText('Crystal Reach');
    const accentVar = await page.evaluate(() => document.getElementById('app')!.style.getPropertyValue('--accent').trim().toLowerCase());
    expect(accentVar).toBe('#63fff0');

    // --- Shield pickup + shield absorbing a mine ---
    // Clear the lane, then drop god mode so collisions are live for this check.
    await api(page, (api) => {
      api.setSector(1);
      api.setGodMode(false);
    });
    const hitsBeforeShield = (await snap(page)).stats.hitsTaken;
    const withShield = await page.evaluate(() => {
      const api = (window as any).__pelican;
      api.place('shield', 0.15, 0);
      return api.stepSim(2);
    });
    expect(withShield.player.feathers).toBe(3);
    await expect(page.locator('#hud-shields')).toHaveClass(/is-active/);
    expect(await page.locator('#hud-shields .shield-pip.is-on').count()).toBe(1);
    const shieldBroke = await page.evaluate(() => {
      const api = (window as any).__pelican;
      api.place('mine', 0.15, 0);
      return api.stepSim(2);
    });
    expect(shieldBroke.stats.hitsTaken).toBeGreaterThan(hitsBeforeShield);
    expect(shieldBroke.player.feathers).toBe(3); // shield ate the hit
    await expect(page.locator('#hud-shields')).not.toHaveClass(/is-active/);

    // --- Real hazard hit costs a feather and resets combo ---
    // Restart into a clean lane so the earlier shield/boost drill cannot leave
    // a fresh shield or pre-loaded combo that masks the feather hit.
    const hurt = await page.evaluate(() => {
      const api = (window as any).__pelican;
      api.restart(20260616);
      api.setSector(1);
      api.place('asteroid', 0.25, 0);
      return api.stepSim(2);
    });
    expect(hurt.player.invulnerable).toBeGreaterThan(0);
    expect(hurt.player.feathers).toBe(2);
    expect(hurt.combo.count).toBe(0);
    expect(hurt.combo.multiplier).toBe(1);
    expect(hurt.stats.hitsByKind.asteroid).toBe(1);
    await expect(page.locator('#hud-feathers .feather-pip.is-lost')).toHaveCount(1);
    // Bank a fish so the human run has a positive score for the new-best badge.
    await page.evaluate(() => {
      const api = (window as any).__pelican;
      api.place('fish', 0.15, 0);
      api.stepSim(2);
    });

    // --- Game over overlay + persisted best score ---
    await api(page, (api) => api.forceGameOver());
    await expect(page.locator('#gameover-screen')).toBeVisible({ timeout: 30_000 });
    await page.waitForFunction(() => (window as any).__pelican.snapshot().overlay === 'gameover');
    const over = await snap(page);
    expect(over.phase).toBe('gameover');
    const finalScore = over.score.toLocaleString('en-US');
    await expect(page.locator('#gameover-score')).toHaveText(finalScore);
    await expect(page.locator('#gameover-new-best')).toBeVisible();
    await expect(page.locator('#gameover-distance')).toContainText('m');
    await expect(page.locator('#gameover-sector')).toHaveText('02');
    await expect(page.getByRole('button', { name: /ride again/i })).toBeVisible();
    expect(over.highScore).toBe(over.score);
    expect(over.runs).toBe(2);

    // Mute, reload, and confirm personal best + mute survive in localStorage.
    await page.keyboard.press('KeyM');
    await expect(page.locator('#app')).toHaveClass(/is-muted/);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('pelican-parsec-save-v1') || '{}'));
    expect(saved.highScore).toBe(over.highScore);
    expect(saved.muted).toBe(true);
    await page.reload();
    await waitForReady(page);
    await expect(page.locator('#best-title')).toHaveText(finalScore);
    await expect(page.locator('#app')).toHaveClass(/is-muted/);
    await expect(page.locator('#title-mute-btn')).toHaveAttribute('aria-pressed', 'true');
    const reloaded = await snap(page);
    expect(reloaded.highScore).toBe(over.highScore);
    expect(reloaded.muted).toBe(true);
    // Unmute so ambient audio resumes for the next ride.
    await page.keyboard.press('KeyM');
    await expect(page.locator('#app')).not.toHaveClass(/is-muted/);

    // Start again from the title, then finish and restart straight from the overlay.
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    await api(page, (api) => api.forceGameOver());
    await expect(page.locator('#gameover-screen')).toBeVisible({ timeout: 30_000 });
    const over2 = await snap(page);
    expect(over2.overlay).toBe('gameover');
    expect(over2.runs).toBe(3);
    // Restart straight from the overlay with the keyboard (heading is focused).
    await page.keyboard.press('Enter');
    await expect(page.locator('#gameover-screen')).toBeHidden();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    const fresh = await snap(page);
    expect(fresh.distance).toBeLessThan(60);
    expect(fresh.player.feathers).toBe(3);
    expect(fresh.highScore).toBeGreaterThanOrEqual(over.highScore);
    expect(fresh.runs).toBe(4);
    await expect(page.locator('#hud')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('secondary controls: title sound toggle, pause → restart, mouse caw', async ({ page }) => {
    const errors = captureErrors(page);
    await gotoGame(page);

    // Title pill toggles mute state and ARIA state.
    const titleMute = page.locator('#title-mute-btn');
    await expect(titleMute).toHaveAttribute('aria-pressed', 'false');
    await titleMute.click();
    await expect(page.locator('#app')).toHaveClass(/is-muted/);
    await expect(titleMute).toHaveAttribute('aria-pressed', 'true');
    await titleMute.click();
    await expect(page.locator('#app')).not.toHaveClass(/is-muted/);
    await expect(titleMute).toHaveAttribute('aria-pressed', 'false');

    await page.getByRole('button', { name: /start the ride/i }).click();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    await api(page, (api) => api.setGodMode(true));

    // Mouse click on open sky fires a caw projectile.
    await page.locator('#scene').click({ position: { x: 900, y: 470 } });
    await page.waitForFunction(() => (window as any).__pelican.snapshot().projectiles >= 1);
    const clicked = await snap(page);
    expect(clicked.phase).toBe('playing');

    // Pause with the HUD button, then use "Restart run" without a game-over.
    const before = await snap(page);
    await page.getByRole('button', { name: /pause game/i }).click();
    await expect(page.locator('#pause-screen')).toBeVisible();
    await page.getByRole('button', { name: /restart run/i }).click();
    await expect(page.locator('#pause-screen')).toBeHidden();
    await expect(page.locator('#title-screen')).toBeHidden();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    const restarted = await snap(page);
    expect(restarted.phase).toBe('playing');
    expect(restarted.overlay).toBe('none');
    expect(restarted.distance).toBeLessThan(60);
    expect(restarted.runs).toBe(before.runs + 1);
    expect(restarted.score).toBeLessThan(before.score);
    expect(restarted.player.feathers).toBe(3);
    await expect(page.locator('#hud')).toBeVisible();
    await expect(page.locator('#touch-controls')).toBeHidden(); // still a desktop/mouse session

    expect(errors).toEqual([]);
  });

  test('audio unlocks on the first gesture and synthesizes music + SFX', async ({ page }) => {
    const errors = captureErrors(page);
    await page.addInitScript(() => {
      const w = window as any;
      w.__audioStats = { contexts: [] as AudioContext[], osc: 0, gain: 0 };
      const Real = window.AudioContext;
      const Wrapped = function (this: unknown, ...args: unknown[]) {
        const ctx = new (Real as any)(...args);
        w.__audioStats.contexts.push(ctx);
        return ctx;
      } as unknown as typeof AudioContext;
      Wrapped.prototype = Real.prototype;
      window.AudioContext = Wrapped;
      const realOsc = Real.prototype.createOscillator;
      Real.prototype.createOscillator = function (this: AudioContext) {
        w.__audioStats.osc += 1;
        return realOsc.call(this);
      };
      const realGain = Real.prototype.createGain;
      Real.prototype.createGain = function (this: AudioContext) {
        w.__audioStats.gain += 1;
        return realGain.call(this);
      };
    });
    await gotoGame(page);

    // No context is created just by loading: audio waits for a real gesture.
    expect(await page.evaluate(() => (window as any).__audioStats.contexts.length)).toBe(0);

    await page.getByRole('button', { name: /start the ride/i }).click();
    await page.waitForFunction(() => {
      const stats = (window as any).__audioStats;
      return stats.contexts.length === 1 && stats.contexts[0].state === 'running';
    });
    await page.waitForFunction(() => (window as any).__audioStats.osc >= 6 && (window as any).__audioStats.gain >= 10, null, { timeout: 20_000 });
    const audioStats = await page.evaluate(() => {
      const stats = (window as any).__audioStats;
      return { contexts: stats.contexts.length, state: stats.contexts[0].state as string, osc: stats.osc as number, gain: stats.gain as number };
    });
    expect(audioStats.contexts).toBe(1);
    expect(audioStats.state).toBe('running');
    expect(audioStats.osc).toBeGreaterThanOrEqual(6);
    expect(audioStats.gain).toBeGreaterThanOrEqual(10);
    expect((await snap(page)).phase).toBe('playing');

    // Pause ducks (not closes) the audio graph; resume keeps the same live context.
    await page.keyboard.press('KeyP');
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'paused');
    await page.keyboard.press('KeyP');
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    expect(await page.evaluate(() => (window as any).__audioStats.contexts[0].state)).toBe('running');

    expect(errors).toEqual([]);
  });

  test('run options: daily seed, autopilot selection, pause meta, diagnostics, copy link & deterministic replay', async ({ page }) => {
    const errors = captureErrors(page);
    await gotoGame(page);

    // New title controls are present and accessible.
    await expect(page.locator('#seed-display')).toHaveText('random');
    const select = page.locator('#autoplay-select');
    await expect(select.locator('option')).toHaveText([
      "Off — I'll fly",
      'Rookie',
      'Pilot',
      'Ace',
      'Oracle',
    ]);
    await select.selectOption('ace');
    await expect(select).toHaveValue('ace');
    await select.selectOption('off');

    // Daily run starts immediately on the UTC day seed, as a human flight.
    await page.getByRole('button', { name: /daily run/i }).click();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    const daily = await snap(page);
    const expectedDaily = dailySeedFromDate(new Date());
    expect(daily.seed).toBe(expectedDaily);
    expect(daily.seedLabel).toBe('daily');
    expect(daily.autopilot.enabled).toBe(false);
    expect(daily.autopilot.selected).toBe('off');
    await expect(page.locator('#title-screen')).toBeHidden();
    await expect(page.locator('#autopilot-chip')).toBeHidden();

    // Pause meta line carries seed + label + flight mode.
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-screen')).toBeVisible();
    await expect(page.locator('#pause-meta')).toContainText(`Seed ${expectedDaily} · Daily run · Human flight`);
    await page.getByRole('button', { name: /resume ride/i }).click();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');

    // Finish, inspect diagnosis + seed footer, then copy a replay link.
    await api(page, (api) => api.forceGameOver());
    await expect(page.locator('#gameover-screen')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#gameover-extra')).toContainText('Ride time');
    await expect(page.locator('#gameover-extra')).toContainText(/Trouble:|Untouched by the void/);
    await expect(page.locator('#gameover-seedline')).toHaveText(`Seed ${expectedDaily} · Daily run`);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.locator('#copy-seed-btn').click();
    await expect(page.locator('#copy-seed-btn')).toHaveText('Copy seed link');
    await expect(page.locator('#copy-seed-status')).toHaveText(/Link copied|Copy failed/);
    const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
    if (clip) {
      expect(clip).toContain(`?seed=${expectedDaily}`);
      expect(clip.endsWith(`?seed=${expectedDaily}`)).toBeTruthy();
    }

    // Clipboard denial falls back to execCommand; when both fail the status
    // region reports it without closing the dialog or restarting the run.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: () => Promise.reject(new Error('denied')) },
      });
      document.execCommand = () => false;
    });
    await page.locator('#copy-seed-btn').click();
    await expect(page.locator('#copy-seed-status')).toHaveText('Copy failed');
    expect((await snap(page)).phase).toBe('gameover');

    // Ride Again replays the deterministic daily route instead of rerolling.
    // Ride Again replays the deterministic daily route instead of rerolling. Clicking
    // matters here: focus is on Copy seed link, so Enter would copy again (native behavior).
    await page.getByRole('button', { name: /ride again/i }).click();
    await expect(page.locator('#gameover-screen')).toBeHidden();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    const replayed = await snap(page);
    expect(replayed.seed).toBe(expectedDaily);
    expect(replayed.seedLabel).toBe('daily');

    // Mute/toggle title interactions still work while a deterministic route is next.
    expect(errors).toEqual([]);
  });

  test('URL seed title + URL autoplay matches headless bot exactly; B toggles takeover', async ({ page }) => {
    const errors = captureErrors(page);

    // ?seed=777 prepares a fixed route without auto-starting.
    await page.goto('/?seed=777');
    await waitForReady(page);
    await expect(page.locator('#seed-display')).toHaveText('777');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    const seeded = await snap(page);
    expect(seeded.seed).toBe(777);
    expect(seeded.seedLabel).toBe('seed');
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-meta')).toContainText('Seed 777 · Fixed seed · Human flight');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');

    // Deterministic URL autoplay: Oracle for 120 s, advanced in fixed steps for a fast E2E.
    await page.goto('/?seed=20260616&autoplay=oracle&quality=high');
    await page.waitForFunction(() => !!(window as any).__pelican, null, { timeout: 25_000 });
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    await expect(page.locator('#title-screen')).toBeHidden();
    await expect(page.locator('#autopilot-chip')).toHaveClass(/is-on/);
    await expect(page.locator('#autopilot-skill')).toHaveText('Oracle');
    const liveStart = await snap(page);
    expect(liveStart.seed).toBe(20260616);
    expect(liveStart.seedLabel).toBe('seed');
    expect(liveStart.autopilot).toMatchObject({ enabled: true, skill: 'oracle', selected: 'oracle' });
    expect(liveStart.renderer.autoQuality).toBe(false); // ?quality=high pins DPR for captures

    // Restart and advance exactly 7,200 fixed steps inside one evaluate call so
    // real-time frames cannot add extra steps between setup and measurement.
    const stepped = await page.evaluate(() => {
      const api = (window as any).__pelican;
      api.restart(20260616);
      return api.stepSim(7200);
    });
    const expected = runAutoplay({ seed: 20260616, skill: 'oracle', maxSeconds: 120 });
    expect(stepped.phase).toBe('playing');
    expect(stepped.score).toBe(expected.score);
    expect(Math.floor(stepped.distance)).toBe(expected.distance);
    expect(stepped.sector).toBe(expected.sector);
    expect(stepped.stats.hitsTaken).toBe(expected.hitsTaken);
    expect(stepped.stats.flawlessSectors).toBe(expected.flawlessSectors);
    expect(stepped.stats.platformsLanded).toBe(expected.platformsLanded);
    expect(stepped.stats.platformsLanded).toBeGreaterThanOrEqual(1);
    expect(expected.finished).toBe('timeout');
    expect(stepped.autopilot.enabled).toBe(true);

    // Finish this run: overlay shows autopilot + seed metadata consistently.
    await api(page, (api) => api.forceGameOver());
    await expect(page.locator('#gameover-screen')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#gameover-extra')).toContainText('Autopilot Oracle');
    await expect(page.locator('#gameover-extra')).toContainText('Flawless sectors');
    await expect(page.locator('#gameover-seedline')).toHaveText('Seed 20260616 · Fixed seed');
    // Assisted runs never overwrite the human personal best.
    await expect(page.locator('#gameover-new-best')).toBeHidden();
    await expect(page.locator('#gameover-kicker')).toContainText('Autopilot demo');
    expect((await snap(page)).highScore).toBe(0);

    // Enter replays the same seed + autopilot; B takes over deterministically.
    await page.keyboard.press('Enter');
    await expect(page.locator('#gameover-screen')).toBeHidden();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    const replay = await snap(page);
    expect(replay.seed).toBe(20260616);
    expect(replay.autopilot).toMatchObject({ enabled: true, skill: 'oracle', selected: 'oracle' });
    await page.keyboard.press('KeyB');
    await page.waitForFunction(() => (window as any).__pelican.snapshot().autopilot.enabled === false);
    await expect(page.locator('#autopilot-chip')).not.toHaveClass(/is-on/);
    await expect(page.locator('#autopilot-state')).toHaveText('Manual');
    await expect(page.locator('#autopilot-action')).toHaveText('engage');
    await page.locator('#autopilot-chip').click();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().autopilot.enabled === true);
    await expect(page.locator('#autopilot-chip')).toHaveClass(/is-on/);
    await page.keyboard.press('KeyP');
    await expect(page.locator('#pause-meta')).toContainText('Autopilot Oracle');

    expect(errors).toEqual([]);
  });

  test('V2 debug bridge: platforms, sweepers, scheduler, fixed-step API and quality pin', async ({ page }) => {
    const errors = captureErrors(page);
    await gotoGame(page);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    await api(page, (api) => {
      api.restart(424242);
      api.setGodMode(true);
      api.setSector(0);
      api.setAutoQuality(false);
    });
    const started = await snap(page);
    expect(started.seed).toBe(424242);
    expect(started.renderer.autoQuality).toBe(false);
    expect(started.renderer.renderScale).toBe(1);

    // Place and dump in one evaluate so slow CI frames cannot move the entities first.
    const placed = await page.evaluate(() => {
      const dbg = (window as any).__pelican;
      const platformId = dbg.place('platform', 12, 3.2);
      const sweeperId = dbg.place('sweeper', 18, 2.4);
      return { platformId, sweeperId, entities: dbg.dumpEntities() };
    });
    expect(typeof placed.platformId).toBe('number');
    expect(typeof placed.sweeperId).toBe('number');
    const entities = placed.entities as any[];
    const platform = entities.find((e: any) => e.kind === 'platform');
    const sweeper = entities.find((e: any) => e.kind === 'sweeper');
    expect(platform).toMatchObject({ kind: 'platform', y: 3.2, baseY: 3.2, w: 5.6, alive: true });
    expect(platform.dx).toBeGreaterThan(11.5);
    expect(sweeper).toMatchObject({ kind: 'sweeper', alive: true });
    expect(sweeper.dx).toBeGreaterThan(17.5);

    const sched = await api(page, (api) => api.scheduler());
    expect(sched).toHaveProperty('nextSpawnAt');
    expect(sched).toHaveProperty('distanceToNextSpawn');
    expect(sched).toHaveProperty('lastPattern', 'debug-reset');
    expect(sched).toHaveProperty('sectorSignaturePending', true);
    expect(typeof sched.rngState).toBe('number');

    const beforeStep = await snap(page);
    expect(beforeStep.platforms).toBe(1);
    expect(beforeStep.hazards).toBe(1);
    const afterStep = await page.evaluate(() => (window as any).__pelican.stepSim(30));
    expect(afterStep.phase).toBe('playing');
    expect(afterStep.platforms + afterStep.hazards + afterStep.entities).toBeGreaterThanOrEqual(2);
    expect(afterStep.distance).toBeGreaterThan(beforeStep.distance);
    // Visual reconciliation regression: after restart + place + stepSim, the
    // rendered groups must match the new kinds (no stale fish/drone meshes from
    // the previous run re-used through colliding entity ids).
    await page.waitForFunction(() => {
      const visuals = (window as any).__pelican.snapshot().renderer.entityVisuals;
      return (visuals['platform'] ?? 0) >= 1 && (visuals['sweeper'] ?? 0) >= 1;
    }, null, { timeout: 20_000 });
    // Deterministic from the same seed: restart + same placements + same steps = identical snapshot values.
    const runDeterministic = () =>
      page.evaluate(() => {
        const api = (window as any).__pelican;
        api.restart(424242);
        api.setGodMode(true);
        api.setSector(0);
        api.setAutoQuality(false);
        api.place('platform', 12, 3.2);
        api.place('sweeper', 18, 2.4);
        return api.stepSim(30);
      });
    const detA = await runDeterministic();
    const detB = await runDeterministic();
    expect(detB.distance).toBe(detA.distance);
    expect(detB.score).toBe(detA.score);
    expect(detB.entities).toBe(detA.entities);
    expect(detB.scheduler.rngState).toBe(detA.scheduler.rngState);
    expect(detB.stats).toEqual(detA.stats);
    const repeat = detB;

    // Autopilot can be selected through the bridge mid-run (creates a fresh bot on the live state).
    const on = await api(page, (api) => api.setAutoplay('pilot'));
    expect(on).toBe(true);
    const live = await snap(page);
    expect(live.autopilot).toMatchObject({ enabled: true, skill: 'pilot', selected: 'pilot' });
    const botStepped = await page.evaluate(() => (window as any).__pelican.stepSim(60));
    expect(botStepped.distance).toBeGreaterThan(repeat.distance + 10);
    expect(botStepped.autopilot.enabled).toBe(true);

    // Quality governor can be re-enabled and reports live telemetry.
    const stats = await api(page, (api) => api.setAutoQuality(true));
    void stats;
    await page.waitForTimeout(900);
    const perf = await snap(page);
    expect(perf.renderer.autoQuality).toBe(true);
    expect(perf.renderer.renderScale).toBeGreaterThanOrEqual(0.6);
    expect(perf.renderer.renderScale).toBeLessThanOrEqual(1);
    expect(perf.renderer.calls).toBeGreaterThan(20);

    expect(errors).toEqual([]);
  });
});

test.describe('Pelican Parsec — mobile & responsive', () => {
  test('landscape touch controls, multi-button input, portrait framing and overlay fit', async ({ browser }: { browser: Browser }) => {
    const context = await browser.newContext({
      viewport: { width: 844, height: 390 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    const errors = captureErrors(page);
    await gotoGame(page);

    // Short-landscape title: logo, start button and mute pill fit inside the viewport.
    const logoBox = await page.locator('.logo').boundingBox();
    const startBox = await page.getByRole('button', { name: /start the ride/i }).boundingBox();
    expect(logoBox).not.toBeNull();
    expect(startBox).not.toBeNull();
    expect(logoBox!.x).toBeGreaterThanOrEqual(0);
    expect(startBox!.x + startBox!.width).toBeLessThanOrEqual(844);
    expect(startBox!.y + startBox!.height).toBeLessThanOrEqual(390);
    await expect(page.locator('.title-extras')).toBeVisible();
    await expect(page.locator('#daily-btn')).toBeVisible();
    await expect(page.locator('#autoplay-select')).toBeVisible();
    await expect(page.locator('#seed-display')).toBeHidden(); // compact landscape hides the seed chip only
    const extrasBox = await page.locator('.title-extras').boundingBox();
    expect(extrasBox).not.toBeNull();
    expect(extrasBox!.x + extrasBox!.width).toBeLessThanOrEqual(844 + 0.5);
    expect(extrasBox!.y + extrasBox!.height).toBeLessThanOrEqual(390);
    await expect(page.locator('#touch-controls')).toBeHidden();

    // Tap Start (touch pointer) — flags the app as touch and shows virtual controls.
    await page.getByRole('button', { name: /start the ride/i }).tap();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    await expect(page.locator('#title-screen')).toBeHidden();
    await expect(page.locator('#app')).toHaveClass(/is-touch/);
    await expect(page.locator('#touch-controls')).toBeVisible();
    await api(page, (api) => api.setGodMode(true));

    const boxes = await page.locator('.touch-btn').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { action: el.getAttribute('data-action'), x: r.x, y: r.y, w: r.width, h: r.height, bottom: r.bottom, right: r.right };
      }),
    );
    expect(boxes).toHaveLength(4);
    for (const b of boxes) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.right).toBeLessThanOrEqual(844 + 0.5);
      expect(b.bottom).toBeLessThanOrEqual(390 + 0.5);
      expect(b.w).toBeGreaterThanOrEqual(50);
      expect(b.h).toBeGreaterThanOrEqual(50);
    }

    // Hold FLAP with one finger: button gets active styling and the pelican soars.
    const flap = page.locator('[data-action="flap"]');
    await flap.dispatchEvent('pointerdown', { pointerId: 41, pointerType: 'touch', isPrimary: true, buttons: 1, bubbles: true });
    await expect(flap).toHaveClass(/is-active/);
    await page.waitForFunction(() => {
      const s = (window as any).__pelican.snapshot() as PelicanSnapshot;
      return s.player.y > 0.25 || s.player.wingEnergy < 99;
    });
    // While still held, add a second finger on BOOST to verify multi-touch union.
    const boost = page.locator('[data-action="boost"]');
    await boost.dispatchEvent('pointerdown', { pointerId: 42, pointerType: 'touch', isPrimary: false, buttons: 1, bubbles: true });
    await expect(boost).toHaveClass(/is-active/);
    await page.waitForFunction(() => (window as any).__pelican.snapshot().player.boosting === true);
    await boost.dispatchEvent('pointerup', { pointerId: 42, pointerType: 'touch', isPrimary: false, bubbles: true });
    await expect(boost).not.toHaveClass(/is-active/);
    await page.waitForFunction(() => (window as any).__pelican.snapshot().player.boosting === false);
    await expect(flap).toHaveClass(/is-active/);
    await flap.dispatchEvent('pointerup', { pointerId: 41, pointerType: 'touch', isPrimary: true, bubbles: true });
    await expect(flap).not.toHaveClass(/is-active/);
    await page.waitForFunction(() => (window as any).__pelican.snapshot().player.grounded, null, { timeout: 20_000 });

    // CAW button destroys an aligned mine.
    await api(page, (api) => {
      api.setSector(0);
      api.place('mine', 8.5, 0.43);
    });
    const fire = page.locator('[data-action="fire"]');
    await fire.dispatchEvent('pointerdown', { pointerId: 43, pointerType: 'touch', isPrimary: true, buttons: 1, bubbles: true });
    await fire.dispatchEvent('pointerup', { pointerId: 43, pointerType: 'touch', isPrimary: true, bubbles: true });
    await page.waitForFunction(() => (window as any).__pelican.snapshot().stats.hazardsDestroyed >= 1);

    // Pause button works by tap; resume button brings us back.
    await page.locator('#pause-btn').tap();
    await expect(page.locator('#pause-screen')).toBeVisible();
    await expect(page.locator('#touch-controls')).toBeHidden();
    const resumeBox = await page.getByRole('button', { name: /resume ride/i }).boundingBox();
    expect(resumeBox).not.toBeNull();
    expect(resumeBox!.x).toBeGreaterThanOrEqual(0);
    expect(resumeBox!.x + resumeBox!.width).toBeLessThanOrEqual(844);
    await page.getByRole('button', { name: /resume ride/i }).tap();
    await expect(page.locator('#pause-screen')).toBeHidden();
    await expect(page.locator('#touch-controls')).toBeVisible();

    // --- Rotate to portrait ---
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => {
      const s = (window as any).__pelican.snapshot() as PelicanSnapshot;
      return s.camera.viewW === 390 && s.camera.viewH === 844 && s.camera.camZ > 45;
    });
    const portrait = await snap(page);
    expect(portrait.camera.aspect).toBeLessThan(0.5);
    expect(portrait.camera.x).toBeLessThan(0.5);
    // Hero remains framed inside the left edge with room to spare.
    const heroLeftEdge = portrait.camera.x - (portrait.camera.camZ * Math.tan((portrait.camera.fov * Math.PI) / 360) * portrait.camera.aspect);
    const heroRightEdge = portrait.camera.x + portrait.camera.camZ * Math.tan((portrait.camera.fov * Math.PI) / 360) * portrait.camera.aspect;
    expect(heroLeftEdge).toBeLessThan(-6.2); // pelican + scarf + beak live around x -5.8…-2.9
    expect(heroRightEdge).toBeGreaterThan(8.0);
    await expect(page.locator('#hud .hud__center')).toBeHidden();
    await expect(page.locator('.mini-route')).toBeVisible();
    await expect(page.locator('#mini-sector')).toHaveText('01');
    // Fixed-step advancement keeps the compact mobile route readout live.
    await page.evaluate(() => (window as any).__pelican.stepSim(240));
    await page.waitForFunction(() => {
      const el = document.getElementById('mini-distance');
      return !!el && parseInt(el.textContent || '0', 10) > 20;
    });
    await expect(page.locator('.mini-route')).toContainText('m');
    await expect(page.locator('#touch-controls')).toBeVisible();
    const portraitBoxes = await page.locator('.touch-btn').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, right: r.right, bottom: r.bottom };
      }),
    );
    for (const b of portraitBoxes) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.right).toBeLessThanOrEqual(390 + 0.5);
      expect(b.bottom).toBeLessThanOrEqual(844 + 0.5);
    }

    // Overlay fits narrow portrait and Ride Again works via tap.
    await api(page, (api) => api.forceGameOver());
    await expect(page.locator('#gameover-screen')).toBeVisible({ timeout: 30_000 });
    const panelBox = await page.locator('.panel--gameover').boundingBox();
    expect(panelBox).not.toBeNull();
    expect(panelBox!.x).toBeGreaterThanOrEqual(0);
    expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(390 + 0.5);
    await page.getByRole('button', { name: /ride again/i }).tap();
    await expect(page.locator('#gameover-screen')).toBeHidden();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    await expect(page.locator('#touch-controls')).toBeVisible();

    // Desktop-ish 16:9 after resize still reframes correctly.
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForFunction(() => {
      const s = (window as any).__pelican.snapshot() as PelicanSnapshot;
      return s.camera.viewW === 1280 && s.camera.viewH === 720 && Math.abs(s.camera.camZ - 15.1) < 0.01;
    });

    expect(errors).toEqual([]);
    await context.close();
  });
});


test.describe('Pelican Parsec — modern web standards', () => {
  test('native dialogs: keyboard activation, focus containment and cancel semantics', async ({ page }) => {
    const errors = captureErrors(page);
    await gotoGame(page);

    // Keyboard activation of a title control must trigger that control, not a
    // random global game start.
    await page.locator('#daily-btn').focus();
    await expect(page.locator('#daily-btn')).toBeFocused();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    const daily = await snap(page);
    expect(daily.seedLabel).toBe('daily');

    // Pause opens a native modal dialog, focuses Resume, and traps Tab.
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-screen')).toBeVisible();
    await expect(page.locator('#pause-screen')).toHaveAttribute('open', '');
    await expect(page.locator('#resume-btn')).toBeFocused();
    for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.getElementById('pause-screen')!.contains(document.activeElement))).toBe(true);

    // Escape resumes exactly once (native cancel + InputManager edge must not double-toggle).
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-screen')).toBeHidden();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    await page.waitForTimeout(120);
    expect((await snap(page)).phase).toBe('playing');

    // Game over focuses its heading (keeps the tall panel scrolled to the top);
    // Tab to Sound and activate it with Enter without restarting the run.
    await api(page, (api) => api.forceGameOver());
    await expect(page.locator('#gameover-screen')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#gameover-title')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('#restart-btn')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('#gameover-mute-btn')).toBeFocused();
    const beforePressed = await page.locator('#gameover-mute-btn').getAttribute('aria-pressed');
    await page.keyboard.press('Enter');
    await expect(page.locator('#gameover-mute-btn')).toHaveAttribute(
      'aria-pressed',
      beforePressed === 'true' ? 'false' : 'true',
    );
    expect((await snap(page)).phase).toBe('gameover');
    await expect(page.locator('#gameover-screen')).toBeVisible();

    // Escape can never abandon the results dialog out from under the gameover phase.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    expect((await snap(page)).phase).toBe('gameover');
    await expect(page.locator('#gameover-screen')).toBeVisible();

    // Space on the focused primary button restarts via native activation.
    await page.locator('#restart-btn').focus();
    await page.keyboard.press('Space');
    await expect(page.locator('#gameover-screen')).toBeHidden();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');

    expect(errors).toEqual([]);
  });

  test('reduced motion removes decorative motion while play stays fully functional', async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    const errors = captureErrors(page);
    await gotoGame(page);
    const motion = await page.evaluate(() => ({
      matches: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      title: getComputedStyle(document.querySelector('.title-content')!).animationName,
      logo: getComputedStyle(document.querySelector('.logo__parsec')!).animationName,
      panel: getComputedStyle(document.querySelector('.panel')!).animationName,
    }));
    expect(motion.matches).toBe(true);
    expect(motion.title).toBe('none');
    expect(motion.logo).toBe('none');
    expect(motion.panel).toBe('none');

    await page.getByRole('button', { name: /start the ride/i }).click();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    await page.keyboard.press('KeyP');
    await expect(page.locator('#pause-screen')).toBeVisible();
    await page.keyboard.press('KeyP');
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    expect((await snap(page)).overlay).toBe('none');
    expect(errors).toEqual([]);
    await context.close();
  });

  test('320px phone: readable title, contained controls, 44px targets and scrollable results', async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 320, height: 568 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    const errors = captureErrors(page);
    await gotoGame(page);

    // safe center keeps the eyebrow/logo reachable instead of clipping above y=0.
    const title = await page.evaluate(() => {
      const el = document.getElementById('title-screen')!;
      const logo = document.querySelector('.logo')!.getBoundingClientRect();
      const eyebrow = document.querySelector('.title-content .eyebrow')!.getBoundingClientRect();
      return { scrollable: el.scrollHeight > el.clientHeight, logoTop: logo.top, eyebrowTop: eyebrow.top, overflowX: el.scrollWidth > el.clientWidth };
    });
    expect(title.eyebrowTop).toBeGreaterThanOrEqual(0);
    expect(title.logoTop).toBeGreaterThanOrEqual(0);
    expect(title.overflowX).toBe(false);
    expect(title.scrollable).toBe(true);

    const targets = await page.locator('#title-mute-btn, #daily-btn, #autoplay-select, #start-btn').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { id: el.id, w: r.width, h: r.height };
      }),
    );
    for (const t of targets) {
      expect(t.w, t.id + ' width').toBeGreaterThanOrEqual(43.9);
      expect(t.h, t.id + ' height').toBeGreaterThanOrEqual(43.9);
    }

    await page.getByRole('button', { name: /start the ride/i }).tap();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    await api(page, (api) => api.setGodMode(true));
    const play = await page.evaluate(() => {
      const rect = (el: Element) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, right: r.right, w: r.width, h: r.height };
      };
      return {
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
        touch: [...document.querySelectorAll('.touch-btn')].map(rect),
        pause: rect(document.getElementById('pause-btn')!),
        mute: rect(document.getElementById('mute-btn')!),
        stageTouch: getComputedStyle(document.getElementById('stage')!).touchAction,
      };
    });
    expect(play.overflowX).toBe(false);
    expect(play.touch).toHaveLength(4);
    for (const b of play.touch) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.right).toBeLessThanOrEqual(320.5);
      expect(b.w).toBeGreaterThanOrEqual(43.9);
      expect(b.h).toBeGreaterThanOrEqual(43.9);
    }
    expect(play.pause.w).toBeGreaterThanOrEqual(43.9);
    expect(play.pause.h).toBeGreaterThanOrEqual(43.9);
    expect(play.mute.w).toBeGreaterThanOrEqual(43.9);
    expect(play.mute.h).toBeGreaterThanOrEqual(43.9);
    expect(play.stageTouch).toBe('none');

    // Paused overlay gets native scroll gestures back and keeps touch targets >=44.
    await page.locator('#pause-btn').tap();
    await expect(page.locator('#pause-screen')).toBeVisible();
    const pause = await page.evaluate(() => {
      const d = document.getElementById('pause-screen')!;
      return {
        touch: getComputedStyle(d).touchAction,
        stageTouch: getComputedStyle(document.getElementById('stage')!).touchAction,
        resumeMinH: parseFloat(getComputedStyle(document.getElementById('resume-btn')!).minHeight),
        muteMinH: parseFloat(getComputedStyle(document.getElementById('pause-mute-btn')!).minHeight),
      };
    });
    expect(pause.touch).toContain('pan-y');
    expect(pause.stageTouch).not.toBe('none');
    expect(pause.resumeMinH).toBeGreaterThanOrEqual(44);
    expect(pause.muteMinH).toBeGreaterThanOrEqual(44);
    await page.getByRole('button', { name: /resume ride/i }).tap();
    await expect(page.locator('#pause-screen')).toBeHidden();

    // Tall results panel starts at a reachable top and can scroll to Copy seed link.
    await api(page, (api) => api.forceGameOver());
    await expect(page.locator('#gameover-screen')).toBeVisible({ timeout: 15_000 });
    const over = await page.evaluate(() => {
      const d = document.getElementById('gameover-screen') as HTMLDialogElement;
      const panel = document.querySelector('.panel--gameover')!.getBoundingClientRect();
      return {
        open: d.open,
        touch: getComputedStyle(d).touchAction,
        scrollable: d.scrollHeight > d.clientHeight,
        panelTop: panel.top,
      };
    });
    expect(over.open).toBe(true);
    expect(over.touch).toContain('pan-y');
    expect(over.scrollable).toBe(true);
    expect(over.panelTop).toBeGreaterThanOrEqual(0);
    await page.locator('#gameover-screen').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(page.locator('#copy-seed-btn')).toBeInViewport();
    const copyBox = await page.locator('#copy-seed-btn').boundingBox();
    expect(copyBox).not.toBeNull();
    expect(copyBox!.width).toBeGreaterThanOrEqual(43.9);
    const copyMinH = await page.locator('#copy-seed-btn').evaluate((el) => parseFloat(getComputedStyle(el).minHeight));
    expect(copyMinH).toBeGreaterThanOrEqual(44);

    expect(errors).toEqual([]);
    await context.close();
  });
});
