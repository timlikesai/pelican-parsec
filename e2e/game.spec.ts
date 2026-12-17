import { test, expect, type Browser, type Page } from '@playwright/test';
import type { PelicanSnapshot } from '../src/debugApi';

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
    await page.waitForFunction(() => (window as any).__pelican.snapshot().player.grounded, null, { timeout: 6_000 });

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
    await page.waitForFunction(() => (window as any).__pelican.snapshot().player.grounded, null, { timeout: 10_000 });

    // Keep this deterministic while we test the cannon + HUD combo logic.
    await api(page, (api) => api.setGodMode(true));
    await api(page, (api) => {
      api.setSector(0);
      api.place('mine', 8.5, 0.43);
    });
    await page.keyboard.press('KeyF');
    await page.waitForFunction(() => {
      const s = (window as any).__pelican.snapshot() as PelicanSnapshot;
      return s.stats.hazardsDestroyed >= 1 && s.stats.hitsTaken === 0;
    });
    const afterCaw = await snap(page);
    expect(afterCaw.stats.hazardsDestroyed).toBeGreaterThanOrEqual(1);
    expect(afterCaw.combo.count).toBeGreaterThanOrEqual(1);
    await expect(page.locator('.popup--gold').first()).toContainText(/\+150/);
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
    await api(page, (api) => api.place('shield', 0.15, 0));
    await page.waitForFunction(() => (window as any).__pelican.snapshot().player.shields === 1);
    const withShield = await snap(page);
    expect(withShield.player.feathers).toBe(3);
    await expect(page.locator('#hud-shields')).toHaveClass(/is-active/);
    expect(await page.locator('#hud-shields .shield-pip.is-on').count()).toBe(1);
    await api(page, (api) => api.place('mine', 0.15, 0));
    await page.waitForFunction((n) => {
      const s = (window as any).__pelican.snapshot() as PelicanSnapshot;
      return s.player.shields === 0 && s.stats.hitsTaken > n;
    }, hitsBeforeShield);
    const shieldBroke = await snap(page);
    expect(shieldBroke.player.feathers).toBe(3); // shield ate the hit
    await expect(page.locator('#hud-shields')).not.toHaveClass(/is-active/);

    // --- Real hazard hit costs a feather and resets combo ---
    await page.waitForFunction(() => (window as any).__pelican.snapshot().player.invulnerable === 0, null, { timeout: 8_000 });
    const feathersBefore = (await snap(page)).player.feathers;
    await api(page, (api) => api.place('asteroid', 0.25, 0));
    await page.waitForFunction((n) => (window as any).__pelican.snapshot().player.feathers < n, feathersBefore);
    const hurt = await snap(page);
    expect(hurt.player.feathers).toBe(feathersBefore - 1);
    expect(hurt.combo.count).toBe(0);
    expect(hurt.combo.multiplier).toBe(1);
    await expect(page.locator('#hud-feathers .feather-pip.is-lost')).toHaveCount(3 - hurt.player.feathers);

    // --- Game over overlay + persisted best score ---
    await api(page, (api) => api.forceGameOver());
    await expect(page.locator('#gameover-screen')).toBeVisible({ timeout: 5_000 });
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
    expect(over.runs).toBe(1);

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
    await expect(page.locator('#gameover-screen')).toBeVisible({ timeout: 5_000 });
    const over2 = await snap(page);
    expect(over2.overlay).toBe('gameover');
    expect(over2.runs).toBe(2);
    // Restart straight from the overlay with the keyboard (button is auto-focused).
    await page.keyboard.press('Enter');
    await expect(page.locator('#gameover-screen')).toBeHidden();
    await page.waitForFunction(() => (window as any).__pelican.snapshot().phase === 'playing');
    const fresh = await snap(page);
    expect(fresh.distance).toBeLessThan(60);
    expect(fresh.player.feathers).toBe(3);
    expect(fresh.highScore).toBeGreaterThanOrEqual(over.highScore);
    expect(fresh.runs).toBe(3);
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
    await page.waitForFunction(() => (window as any).__audioStats.osc >= 6 && (window as any).__audioStats.gain >= 10, null, { timeout: 12_000 });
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
    await page.waitForFunction(() => (window as any).__pelican.snapshot().player.grounded, null, { timeout: 10_000 });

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
    await expect(page.locator('#gameover-screen')).toBeVisible({ timeout: 5_000 });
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
