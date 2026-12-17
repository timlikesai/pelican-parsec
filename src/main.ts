import './style.css';
import { AudioEngine, type SfxName } from './audio/AudioEngine';
import { InputManager, type InputFrame } from './game/InputManager';
import { loadSave, saveProgress, type SaveData } from './game/storage';
import { SECTOR_LENGTH, paletteForSector, sectorNumberFor } from './game/palettes';
import {
  CAW_OFFSET_Y,
  FIXED_DT,
  PLAYER_CENTER_Y,
  PLAYER_X,
  createInitialState,
  forceGameOver as forceGameOverSim,
  setGodMode,
  startRun,
  stepGame,
  summarizeRun,
  togglePause,
} from './game/simulation';
import type { Entity, EntityKind, GameInput, GameState, RunSummary, SimEvent } from './game/types';
import { GameRenderer } from './render/GameRenderer';
import { Hud } from './ui/Hud';
import type { PelicanDebugApi, PelicanSnapshot } from './debugApi';

const INITIAL_SEED = 20260616;
const GAMEOVER_OVERLAY_DELAY = 620;
const RIDE_HINT_MS = 8000;

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
}

/* ---------------- DOM handles (parsed before this deferred module runs) ---------------- */
const app = byId<HTMLElement>('app');
const stage = byId<HTMLElement>('stage');
const canvas = byId<HTMLCanvasElement>('scene');
const popupLayer = byId<HTMLElement>('popup-layer');
const titleScreen = byId<HTMLElement>('title-screen');
const pauseScreen = byId<HTMLElement>('pause-screen');
const gameoverScreen = byId<HTMLElement>('gameover-screen');
const loadingScreen = byId<HTMLElement>('loading');
const fatalScreen = byId<HTMLElement>('fatal');
const fatalMessage = byId<HTMLElement>('fatal-message');
const fatalRetry = byId<HTMLButtonElement>('fatal-retry');
const startBtn = byId<HTMLButtonElement>('start-btn');
const restartBtn = byId<HTMLButtonElement>('restart-btn');
const restartPauseBtn = byId<HTMLButtonElement>('restart-pause-btn');
const resumeBtn = byId<HTMLButtonElement>('resume-btn');
const pauseBtn = byId<HTMLButtonElement>('pause-btn');
const touchControls = byId<HTMLElement>('touch-controls');
const bestTitle = byId<HTMLElement>('best-title');
const bestHud = byId<HTMLElement>('hud-best');
const gameoverKicker = byId<HTMLElement>('gameover-kicker');
const gameoverTitle = byId<HTMLElement>('gameover-title');
const gameoverSub = byId<HTMLElement>('gameover-sub');
const gameoverScore = byId<HTMLElement>('gameover-score');
const gameoverNewBest = byId<HTMLElement>('gameover-new-best');
const gameoverDistance = byId<HTMLElement>('gameover-distance');
const gameoverFish = byId<HTMLElement>('gameover-fish');
const gameoverDrones = byId<HTMLElement>('gameover-drones');
const gameoverCombo = byId<HTMLElement>('gameover-combo');
const gameoverSector = byId<HTMLElement>('gameover-sector');
const gameoverTime = byId<HTMLElement>('gameover-time');
const muteButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.mute-toggle'));

/* ---------------- Runtime state ---------------- */
let state: GameState;
let hud: Hud;
let renderer: GameRenderer;
let input: InputManager;
let audio: AudioEngine;
let save: SaveData;
let muted = false;
let reducedMotion = false;
let accumulator = 0;
let pendingFlap = false;
let pendingFire = false;
let lastFrame = 0;
let rafId = 0;
let peakSpeed = 0;
let pendingSeed: number | null = null;
let gameoverOverlayVisible = false;
let gameoverTimer: ReturnType<typeof setTimeout> | null = null;
let rideHintTimer: ReturnType<typeof setTimeout> | null = null;
let fatalShown = false;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function randomSeed(): number {
  try {
    if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      globalThis.crypto.getRandomValues(buf);
      if (buf[0] !== 0) return buf[0];
    }
  } catch {
    /* fall through */
  }
  return ((Math.random() * 0xffffffff) >>> 0) || 1;
}

function blurActive(): void {
  const el = document.activeElement;
  if (el instanceof HTMLElement) el.blur();
}

function updateBestLabels(): void {
  const formatted = save.highScore.toLocaleString('en-US');
  bestTitle.textContent = formatted;
  bestHud.textContent = formatted;
}

function showFatal(error: unknown, context = 'start'): void {
  if (fatalShown) return;
  fatalShown = true;
  console.error(`[Pelican Parsec] Fatal error while trying to ${context}:`, error);
  cancelAnimationFrame(rafId);
  loadingScreen.style.display = 'none';
  titleScreen.hidden = true;
  pauseScreen.hidden = true;
  gameoverScreen.hidden = true;
  fatalMessage.textContent =
    context === 'start'
      ? 'Your browser could not start the 3D engine. Enable hardware acceleration or try a current version of Chrome, Edge, Firefox or Safari, then hit Try again.'
      : 'Something interrupted the ride. Hit Try again to restart the engine — your personal best is safe.';
  fatalScreen.hidden = false;
  app.dataset.phase = 'fatal';
  app.classList.remove('is-boosting');
}

function createAudio(): AudioEngine {
  const engine = new AudioEngine({ musicVolume: 0.72, sfxVolume: 0.9, muted });
  engine.setSector(0);
  engine.setIntensity(0);
  engine.startMusic();
  return engine;
}

function setupTitleMuteState(): void {
  bestTitle.textContent = save.highScore.toLocaleString('en-US');
  bestHud.textContent = save.highScore.toLocaleString('en-US');
  hud.setMuted(muted);
}

function fillGameOver(summary: RunSummary, newBest: boolean, topKmh: number): void {
  const reachedSectorNumber = sectorNumberFor(summary.sector);
  const sectorNo = String(reachedSectorNumber).padStart(2, '0');
  const kicker =
    reachedSectorNumber <= 1
      ? 'A bold start // Ride complete'
      : reachedSectorNumber >= 3
        ? 'Deep-space legend // Ride complete'
        : 'Signal lost // Ride complete';
  gameoverKicker.textContent = kicker;
  gameoverTitle.textContent = 'Star-crossed.';
  gameoverSub.textContent = newBest
    ? 'A new personal best across the cosmos. The pelican is already stretching for the next ride.'
    : summary.sector === 0
      ? 'The nebula is vast and the night is young. The pelican will fly again.'
      : 'A bold ride through the cosmos. The pelican will fly again.';
  gameoverScore.textContent = summary.score.toLocaleString('en-US');
  gameoverNewBest.hidden = !newBest;
  gameoverDistance.textContent = summary.distance.toLocaleString('en-US') + ' m';
  gameoverFish.textContent = summary.fishCollected.toLocaleString('en-US');
  gameoverDrones.textContent = summary.hazardsDestroyed.toLocaleString('en-US');
  gameoverCombo.textContent = summary.bestMultiplier > 1 ? `×${summary.bestMultiplier} (${summary.bestCombo})` : '×1';
  gameoverSector.textContent = sectorNo;
  gameoverTime.textContent = topKmh.toLocaleString('en-US') + ' km/h';
}

/* ---------------- Audio helpers ---------------- */
function playSfx(name: SfxName, opts?: { pitch?: number; volume?: number }): void {
  audio.play(name, opts);
}

function unlockAudio(): void {
  void audio.unlock();
}

function toggleMute(): void {
  muted = !muted;
  hud.setMuted(muted);
  audio.setMuted(muted);
  save = saveProgress({ muted });
  if (!muted) {
    audio.startMusic();
    void audio.unlock().then((ok) => {
      if (ok && !muted) audio.play('ui');
    });
  }
  hud.announce(muted ? 'Sound muted' : 'Sound on');
}

/* ---------------- Ride flow ---------------- */
function beginRide(force = false): void {
  const canStart =
    state.phase === 'title' || state.phase === 'paused' || state.phase === 'gameover' || force;
  if (!canStart) return;
  if (state.phase === 'playing' && !force) return;

  const seed = pendingSeed ?? randomSeed();
  pendingSeed = null;
  if (gameoverTimer) {
    clearTimeout(gameoverTimer);
    gameoverTimer = null;
  }
  if (rideHintTimer) {
    clearTimeout(rideHintTimer);
    rideHintTimer = null;
  }
  blurActive();

  startRun(state, seed);
  renderer.resetEffects();
  accumulator = 0;
  pendingFlap = false;
  pendingFire = false;
  peakSpeed = state.speed;
  gameoverOverlayVisible = false;

  save = saveProgress({ runs: save.runs + 1 });
  hud.applyPalette(paletteForSector(0));
  hud.setPhase('playing');
  hud.hideSectorBanner();
  titleScreen.hidden = true;
  pauseScreen.hidden = true;
  gameoverScreen.hidden = true;

  hud.showSectorBanner(0, paletteForSector(0));
  hud.showRideHint(true);
  rideHintTimer = setTimeout(() => {
    hud.showRideHint(false);
    rideHintTimer = null;
  }, RIDE_HINT_MS);

  hud.update(state, save.highScore);

  void audio.unlock().then((ok) => {
    if (ok && state.phase === 'playing') audio.play('start', { volume: 0.85 });
  });
  audio.startMusic();
  audio.setPaused(false);
  audio.setIntensity(1);
  audio.setSector(0);
  hud.announce('Ride started. Press Space or hold to flap, F to caw, Shift to boost.');
}

function pauseGame(): void {
  if (state.phase !== 'playing') return;
  togglePause(state);
  accumulator = 0;
  pendingFlap = false;
  pendingFire = false;
  if (rideHintTimer) {
    clearTimeout(rideHintTimer);
    rideHintTimer = null;
  }
  hud.showRideHint(false);
  hud.hideSectorBanner();
  hud.setPhase('paused');
  titleScreen.hidden = true;
  gameoverScreen.hidden = true;
  pauseScreen.hidden = false;
  audio.setPaused(true);
  playSfx('ui');
  hud.announce('Ride paused.');
  requestAnimationFrame(() => {
    if (state.phase === 'paused') resumeBtn.focus({ preventScroll: true });
  });
}

function resumeGame(): void {
  if (state.phase !== 'paused') return;
  togglePause(state);
  accumulator = 0;
  pendingFlap = false;
  pendingFire = false;
  pauseScreen.hidden = true;
  blurActive();
  hud.setPhase('playing');
  audio.setPaused(false);
  playSfx('ui');
  hud.announce('Ride resumed.');
}

function handleGameOver(): void {
  if (state.phase !== 'gameover') return;
  if (rideHintTimer) {
    clearTimeout(rideHintTimer);
    rideHintTimer = null;
  }
  hud.showRideHint(false);
  hud.hideSectorBanner();
  accumulator = 0;
  pendingFlap = false;
  pendingFire = false;

  const summary = summarizeRun(state);
  const previousHigh = save.highScore;
  const newBest = summary.score > previousHigh && summary.score > 0;
  const topKmh = Math.round(Math.max(peakSpeed, state.speed) * 3.6);
  save = saveProgress({
    highScore: Math.max(previousHigh, summary.score),
    bestDistance: Math.max(save.bestDistance, summary.distance),
    lastSector: Math.max(save.lastSector, summary.sector),
  });
  updateBestLabels();
  fillGameOver(summary, newBest, topKmh);

  hud.setPhase('gameover');
  gameoverOverlayVisible = false;
  gameoverScreen.hidden = true;
  titleScreen.hidden = true;
  pauseScreen.hidden = true;
  audio.setPaused(false);
  audio.setIntensity(0.16);
  if (gameoverTimer) clearTimeout(gameoverTimer);
  gameoverTimer = setTimeout(() => {
    gameoverTimer = null;
    if (state.phase !== 'gameover') return;
    gameoverScreen.hidden = false;
    gameoverOverlayVisible = true;
    hud.announce(`Ride complete. Final score ${summary.score}. ${newBest ? 'New personal best!' : ''}`);
    requestAnimationFrame(() => {
      if (state.phase === 'gameover' && gameoverOverlayVisible) {
        restartBtn.focus({ preventScroll: true });
      }
    });
  }, GAMEOVER_OVERLAY_DELAY);
}

/* ---------------- Simulation events → feedback, audio, announcements ---------------- */
function processEvents(events: readonly SimEvent[]): void {
  if (events.length === 0) return;
  renderer.handleEvents(events, state);
  let sawGameOver = false;

  for (const ev of events) {
    switch (ev.type) {
      case 'jump':
        playSfx('jump', { volume: 0.85 });
        break;
      case 'flap':
        playSfx('flap', { volume: 0.72 });
        break;
      case 'land':
        playSfx('land', { volume: clamp(0.38 + (ev.value ?? 0) / 42, 0.38, 0.9) });
        break;
      case 'fire':
        playSfx('fire', { volume: 0.62 });
        break;
      case 'pickup':
        playSfx('pickup', {
          volume: 0.82,
          pitch: Math.min(12, Math.floor(((ev.combo ?? 1) - 1) / 4) * 2),
        });
        break;
      case 'stardust':
        playSfx('stardust', { volume: 0.6 });
        break;
      case 'shield':
        playSfx('shield', { volume: 0.9 });
        break;
      case 'overshield':
        playSfx('overshield', { volume: 0.85, pitch: 4 });
        break;
      case 'shieldBreak':
        playSfx('hit', { volume: 0.62, pitch: 5 });
        hud.flashHit();
        break;
      case 'hit':
        playSfx('hit', { volume: 0.9 });
        hud.flashHit();
        break;
      case 'destroy':
        playSfx('destroy', {
          volume: 0.86,
          pitch: ev.kind === 'drone' ? 2 : ev.kind === 'crystal' ? -2 : 0,
        });
        break;
      case 'clank':
        playSfx('land', { volume: 0.3, pitch: 7 });
        break;
      case 'sector': {
        const idx = ev.sector ?? state.sector;
        const pal = paletteForSector(idx);
        hud.applyPalette(pal);
        hud.showSectorBanner(idx, pal);
        audio.setSector(idx);
        playSfx('sector', { volume: 0.8 });
        break;
      }
      case 'boostStart':
        playSfx('boost', { volume: 0.8 });
        break;
      case 'gameover':
        playSfx('gameover', { volume: 1 });
        sawGameOver = true;
        break;
      default:
        break;
    }
  }

  if (sawGameOver) handleGameOver();
}

/* ---------------- Frame input (global shortcuts + run controls) ---------------- */
type InputResult = 'none' | 'started' | 'resumed' | 'paused';

function handleFrameInput(inp: InputFrame): InputResult {
  if (inp.mutePressed) toggleMute();

  switch (state.phase) {
    case 'title':
      if (inp.confirmPressed || inp.flapPressed) {
        unlockAudio();
        beginRide();
        return 'started';
      }
      break;
    case 'playing':
      if (inp.pausePressed) {
        pauseGame();
        return 'paused';
      }
      break;
    case 'paused':
      if (inp.pausePressed || inp.confirmPressed) {
        resumeGame();
        return 'resumed';
      }
      break;
    case 'gameover':
      if (gameoverOverlayVisible && (inp.confirmPressed || inp.flapPressed)) {
        beginRide();
        return 'started';
      }
      break;
    default:
      break;
  }
  return 'none';
}

/* ---------------- Debug / automation bridge ---------------- */
const KIND_RADIUS: Record<EntityKind, number> = {
  fish: 0.38,
  stardust: 0.3,
  shield: 0.52,
  asteroid: 0.82,
  mine: 0.58,
  drone: 0.6,
  crystal: 0.92,
};

function debugSetSector(index: number): boolean {
  if (state.phase !== 'playing') return false;
  const idx = Math.max(0, Math.floor(Number.isFinite(index) ? index : 0));
  state.entities.length = 0;
  state.projectiles.length = 0;
  state.distance = idx * SECTOR_LENGTH + 4;
  state.sector = idx;
  state.nextSpawnAt = state.distance + 18;
  state.lastPattern = '';
  peakSpeed = Math.max(peakSpeed, state.speed);
  const pal = paletteForSector(idx);
  hud.applyPalette(pal);
  hud.showSectorBanner(idx, pal);
  audio.setSector(idx);
  return true;
}

function debugPlace(kind: EntityKind, dx: number, dy: number): number | null {
  if (state.phase !== 'playing') return null;
  if (!(kind in KIND_RADIUS)) return null;
  const ddx = Number.isFinite(dx) ? dx : 2;
  const ddy = Number.isFinite(dy) ? dy : 0;
  const centerY = state.player.y + PLAYER_CENTER_Y;
  const x = PLAYER_X + ddx;
  const y = centerY + ddy;
  const entity: Entity = {
    id: state.nextEntityId++,
    kind,
    x,
    y,
    baseY: y,
    vx: kind === 'drone' ? -1.35 : 0,
    bobAmp: 0,
    bobFreq: 1,
    phase: 0,
    age: 0,
    radius: KIND_RADIUS[kind],
    alive: true,
    hp: 1,
    rot: 0.45,
    seed: 0.5,
  };
  state.entities.push(entity);
  return entity.id;
}

function makeSnapshot(): PelicanSnapshot {
  let hazards = 0;
  let pickups = 0;
  for (const e of state.entities) {
    if (!e.alive) continue;
    if (e.kind === 'fish' || e.kind === 'stardust' || e.kind === 'shield') pickups++;
    else hazards++;
  }
  const overlay: PelicanSnapshot['overlay'] =
    state.phase === 'title'
      ? 'title'
      : state.phase === 'paused'
        ? pauseScreen.hidden
          ? 'none'
          : 'pause'
        : state.phase === 'gameover'
          ? gameoverOverlayVisible
            ? 'gameover'
            : 'gameover-pending'
          : 'none';
  return {
    phase: state.phase,
    score: state.score,
    distance: Math.round(state.distance * 100) / 100,
    speed: Math.round(state.speed * 100) / 100,
    sector: state.sector,
    sectorName: paletteForSector(state.sector).name,
    seed: state.seed,
    player: {
      y: Math.round(state.player.y * 1000) / 1000,
      vy: Math.round(state.player.vy * 1000) / 1000,
      grounded: state.player.grounded,
      feathers: state.player.feathers,
      shields: state.player.shields,
      wingEnergy: Math.round(state.player.wingEnergy * 10) / 10,
      boostEnergy: Math.round(state.player.boostEnergy * 10) / 10,
      boosting: state.player.boosting,
      invulnerable: Math.round(state.player.invulnerable * 100) / 100,
    },
    combo: {
      count: state.combo.count,
      multiplier: state.combo.multiplier,
      timer: Math.round(state.combo.timer * 100) / 100,
      bestCount: state.combo.bestCount,
      bestMultiplier: state.combo.bestMultiplier,
    },
    stats: { ...state.stats },
    entities: state.entities.length,
    hazards,
    pickups,
    projectiles: state.projectiles.length,
    godMode: state.debug.godMode,
    highScore: save.highScore,
    bestDistance: save.bestDistance,
    runs: save.runs,
    muted,
    overlay,
    popups: renderer.getPopupCount(),
    camera: renderer.getCameraInfo(),
    renderer: renderer.getStats(),
    peakSpeedKmh: state.phase === 'title' ? 0 : Math.round(Math.max(peakSpeed, state.speed) * 3.6),
  };
}

function makeDebugApi(): PelicanDebugApi {
  return {
    snapshot: () => makeSnapshot(),
    start: () => beginRide(true),
    restart: (seed?: number) => {
      if (seed !== undefined && Number.isFinite(seed)) pendingSeed = Math.floor(seed) >>> 0;
      beginRide(true);
    },
    pause: () => pauseGame(),
    resume: () => resumeGame(),
    forceGameOver: () => {
      if (state.phase !== 'playing') return false;
      forceGameOverSim(state);
      processEvents(state.events.slice());
      return true;
    },
    setGodMode: (on: boolean) => setGodMode(state, !!on),
    setSeed: (seed: number) => {
      if (Number.isFinite(seed)) pendingSeed = Math.floor(seed) >>> 0;
    },
    setSector: (index: number) => debugSetSector(index),
    place: (kind: EntityKind, dx: number, dy: number) => debugPlace(kind, dx, dy),
    rendererStats: () => renderer.getStats(),
  };
}

/* ---------------- Main loop ---------------- */
function frame(now: number): void {
  rafId = requestAnimationFrame(frame);
  const dtReal = clamp((now - lastFrame) / 1000, 0, 0.1);
  lastFrame = now;

  try {
    const inp = input.poll();
    const inputResult = handleFrameInput(inp);

    if (state.phase === 'playing' && inputResult === 'none') {
      // Latch press edges across frames where rAF outruns the fixed simulation.
      pendingFlap = pendingFlap || inp.flapPressed;
      pendingFire = pendingFire || inp.firePressed;
      accumulator += dtReal;
      let steps = 0;
      while (accumulator >= FIXED_DT && steps < 5) {
        const stepInput: GameInput = {
          flapHeld: inp.flapHeld,
          diveHeld: inp.diveHeld,
          boostHeld: inp.boostHeld,
          flapPressed: pendingFlap,
          firePressed: pendingFire,
        };
        pendingFlap = false;
        pendingFire = false;
        stepGame(state, FIXED_DT, stepInput);
        if (state.phase === 'playing') peakSpeed = Math.max(peakSpeed, state.speed);
        processEvents(state.events);
        accumulator -= FIXED_DT;
        steps++;
        if (state.phase !== 'playing') break;
      }
      if (steps >= 5) accumulator = 0; // never spiral after a slow frame
    } else if (state.phase !== 'playing') {
      accumulator = 0;
      pendingFlap = false;
      pendingFire = false;
    }

    renderer.update(state, dtReal);
    if (state.phase === 'playing' || state.phase === 'paused') {
      hud.update(state, save.highScore);
    }
  } catch (err) {
    showFatal(err, 'run');
  }
}

/* ---------------- Boot ---------------- */
function boot(): void {
  save = loadSave();
  muted = save.muted;
  try {
    reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (window.matchMedia('(pointer: coarse)').matches) app.classList.add('is-touch');
  } catch {
    reducedMotion = false;
  }

  hud = new Hud();
  hud.applyPalette(paletteForSector(0));
  hud.setMuted(muted);

  state = createInitialState(INITIAL_SEED);

  try {
    audio = createAudio();
    renderer = new GameRenderer({
      canvas,
      popupLayer,
      reducedMotion,
      seed: INITIAL_SEED,
    });
    input = new InputManager({ virtualRoot: touchControls, gamepad: true });
  } catch (err) {
    showFatal(err, 'start');
    return;
  }

  // Title / overlay button wiring
  startBtn.addEventListener('click', () => {
    unlockAudio();
    beginRide();
  });
  restartBtn.addEventListener('click', () => beginRide());
  restartPauseBtn.addEventListener('click', () => beginRide());
  resumeBtn.addEventListener('click', () => resumeGame());
  pauseBtn.addEventListener('click', () => pauseGame());
  for (const btn of muteButtons) {
    btn.addEventListener('click', () => {
      unlockAudio();
      toggleMute();
    });
  }
  fatalRetry.addEventListener('click', () => window.location.reload());

  // First gesture unlocks Web Audio (title ambience starts immediately after).
  const armAudio = (): void => {
    void audio.unlock();
    window.removeEventListener('pointerdown', armAudio, true);
    window.removeEventListener('keydown', armAudio, true);
  };
  window.addEventListener('pointerdown', armAudio, true);
  window.addEventListener('keydown', armAudio, true);

  // Touch detection enables the big on-screen controls on hybrids too.
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType === 'touch') app.classList.add('is-touch');
    },
    true,
  );

  // Mouse click on the open sky fires the caw cannon.
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button === 0 && state.phase === 'playing') {
      pendingFire = true;
    }
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.phase === 'playing') pauseGame();
  });

  const doResize = (): void => {
    const w = stage.clientWidth || window.innerWidth;
    const h = stage.clientHeight || window.innerHeight;
    if (w > 1 && h > 1) renderer.resize(w, h);
  };
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(doResize);
    observer.observe(stage);
  }
  window.addEventListener('resize', doResize);
  window.addEventListener('orientationchange', () => setTimeout(doResize, 60));

  // Initial title-screen composition + curtain lift.
  window.__pelican = makeDebugApi();
  updateBestLabels();
  hud.setPhase('title'); // CSS fades the loading curtain away over the first rendered frame
  doResize();
  renderer.update(state, 0);

  lastFrame = performance.now();
  rafId = requestAnimationFrame(frame);
}

try {
  boot();
} catch (err) {
  showFatal(err, 'start');
}
