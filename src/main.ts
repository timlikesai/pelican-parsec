import './style.css';
import { AudioEngine, type SfxName } from './audio/AudioEngine';
import { InputManager, type InputFrame } from './game/InputManager';
import { loadSave, saveProgress, type SaveData } from './game/storage';
import { SECTOR_LENGTH, paletteForSector, sectorNumberFor } from './game/palettes';
import {
  DEFAULT_AUTOPLAY_SEED,
  createBot,
  isBotSkill,
  type BotController,
  type BotSkill,
} from './game/autoplay';
import {
  autoplayLabel,
  buildShareUrl,
  dailySeedFromDate,
  formatSeed,
  formatSeedLine,
  parseRunParams,
  type AutoplaySetting,
  type RunParams,
  type RunSeedLabel,
} from './game/runOptions';
import { normalizeSeed } from './game/rng';
import {
  CAW_OFFSET_Y,
  DEFAULT_PLATFORM_WIDTH,
  FIXED_DT,
  PLAYER_CENTER_Y,
  PLAYER_X,
  createInitialState,
  isHazard,
  isPickup,
  forceGameOver as forceGameOverSim,
  setGodMode,
  startRun,
  stepGame,
  summarizeRun,
  togglePause,
  topHazardKind,
} from './game/simulation';
import type { Entity, EntityKind, GameInput, GameState, HazardKind, RunSummary, SimEvent } from './game/types';
import { GameRenderer } from './render/GameRenderer';
import { Hud } from './ui/Hud';
import type { DebugEntity, DebugScheduler, PelicanDebugApi, PelicanSnapshot } from './debugApi';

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
const pauseScreen = byId<HTMLDialogElement>('pause-screen');
const gameoverScreen = byId<HTMLDialogElement>('gameover-screen');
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
const gameoverExtra = byId<HTMLElement>('gameover-extra');
const gameoverSeedline = byId<HTMLElement>('gameover-seedline');
const copySeedBtn = byId<HTMLButtonElement>('copy-seed-btn');
const copySeedStatus = byId<HTMLElement>('copy-seed-status');
const pauseMeta = byId<HTMLElement>('pause-meta');
const dailyBtn = byId<HTMLButtonElement>('daily-btn');
const autoplaySelect = byId<HTMLSelectElement>('autoplay-select');
const seedDisplay = byId<HTMLElement>('seed-display');
const autopilotChip = byId<HTMLButtonElement>('autopilot-chip');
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
let urlParams: RunParams = parseRunParams('');
let urlSeed: number | null = null;
let selectedAutoplay: AutoplaySetting = 'off';
let autoplayActive = false;
let bot: BotController | null = null;
let lastRunSeed = INITIAL_SEED;
let lastRunLabel: RunSeedLabel = 'random';
let activeRunAutoplay: AutoplaySetting = 'off';
let clankHintShown = false;
let copyFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
let debugStepsSinceFrame = 0;
let dialogCancelRequested = false;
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


/** Open a native modal dialog (top layer + inert background + native focus). */
function openModal(dialog: HTMLDialogElement): void {
  dialog.hidden = false;
  if (dialog.open) return;
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

/** Close a native modal dialog and keep its hidden mirror in sync. */
function closeModal(dialog: HTMLDialogElement): void {
  if (dialog.open) {
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }
  dialog.hidden = true;
}

/** Pointer clicks on HUD controls must not leave focus on the button (Space is flap). */
function blurAfterPointerActivation(event: Event, el: HTMLElement): void {
  if ((event as MouseEvent).detail > 0 && !el.closest('dialog')) el.blur();
}

function updateBestLabels(): void {
  const formatted = save.highScore.toLocaleString('en-US');
  bestTitle.textContent = formatted;
  bestHud.textContent = formatted;
}

const HAZARD_PLURALS: Record<HazardKind, string> = {
  asteroid: 'asteroids',
  mine: 'void mines',
  drone: 'void drones',
  crystal: 'crystals',
  sweeper: 'orbital saws',
};

function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function clearCopyFeedback(): void {
  if (copyFeedbackTimer) {
    clearTimeout(copyFeedbackTimer);
    copyFeedbackTimer = null;
  }
  copySeedBtn.removeAttribute('data-copied');
  copySeedBtn.removeAttribute('data-failed');
  copySeedStatus.textContent = '';
}

function updateGameOverMeta(summary: RunSummary): void {
  const parts: string[] = [];
  const threat = topHazardKind(summary.hitsByKind);
  parts.push(threat ? `Trouble: ${HAZARD_PLURALS[threat.kind]} ×${threat.count}` : 'Untouched by the void');
  parts.push(summary.flawlessSectors > 0 ? `Flawless sectors ×${summary.flawlessSectors}` : `Sectors cleared ${summary.sectorClears}`);
  parts.push(`Ride time ${formatDuration(summary.time)}`);
  if (bot) parts.push(autoplayActive ? `Autopilot ${autoplayLabel(activeRunAutoplay)}` : 'Manual takeover');
  gameoverExtra.textContent = parts.join(' · ');
  gameoverSeedline.textContent = formatSeedLine(lastRunSeed, lastRunLabel);
  clearCopyFeedback();
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function showFatal(error: unknown, context = 'start'): void {
  if (fatalShown) return;
  fatalShown = true;
  console.error(`[Pelican Parsec] Fatal error while trying to ${context}:`, error);
  cancelAnimationFrame(rafId);
  loadingScreen.style.display = 'none';
  titleScreen.hidden = true;
  closeModal(pauseScreen);
  closeModal(gameoverScreen);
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

function fillGameOver(summary: RunSummary, newBest: boolean, topKmh: number, assisted: boolean): void {
  const reachedSectorNumber = sectorNumberFor(summary.sector);
  const sectorNo = String(reachedSectorNumber).padStart(2, '0');
  const assistedLabel = autoplayActive ? 'Autopilot demo' : 'Manual takeover';
  const kicker = assisted
    ? `${assistedLabel} // Ride complete`
    : reachedSectorNumber <= 1
      ? 'A bold start // Ride complete'
      : reachedSectorNumber >= 3
        ? 'Deep-space legend // Ride complete'
        : 'Signal lost // Ride complete';
  gameoverKicker.textContent = kicker;
  gameoverTitle.textContent = 'Star-crossed.';
  gameoverSub.textContent = assisted
    ? autoplayActive
      ? 'Autopilot demo complete. Personal bests stay reserved for human flights — take over with B any time.'
      : 'You took over from autopilot mid-flight. Assisted runs stay out of personal bests — nice flying!'
    : newBest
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
  updateGameOverMeta(summary);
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

/* ---------------- Autopilot / run options ---------------- */
function updatePauseMeta(): void {
  const flight = bot ? (autoplayActive ? `Autopilot ${autoplayLabel(activeRunAutoplay)}` : 'Manual takeover') : 'Human flight';
  pauseMeta.textContent = `${formatSeedLine(lastRunSeed, lastRunLabel)} · ${flight}`;
}

function setupBotForRun(seed: number): void {
  const skill: BotSkill | null = isBotSkill(selectedAutoplay) ? selectedAutoplay : null;
  activeRunAutoplay = skill ?? 'off';
  if (skill) {
    bot = createBot(skill);
    bot.reset(seed);
    autoplayActive = true;
  } else {
    bot = null;
    autoplayActive = false;
  }
  hud.updateAutopilot(selectedAutoplay, autoplayActive);
}

function toggleAutopilot(): void {
  if (!bot || state.phase !== 'playing') return;
  autoplayActive = !autoplayActive;
  // Reset the policy's local counters; decisions remain pure functions of state.
  bot.reset(state.seed);
  pendingFlap = false;
  pendingFire = false;
  hud.updateAutopilot(selectedAutoplay, autoplayActive);
  if (autoplayActive) {
    hud.showToast(`Autopilot ${autoplayLabel(activeRunAutoplay)} engaged — press B or tap the badge to take over`, 3600);
  } else {
    hud.showToast('Manual control — you have the handlebars', 2600);
  }
}

/* ---------------- Ride flow ---------------- */
function beginRide(force = false, request?: { seed?: number; label?: RunSeedLabel; autoplay?: AutoplaySetting }): void {
  const canStart =
    state.phase === 'title' || state.phase === 'paused' || state.phase === 'gameover' || force;
  if (!canStart) return;
  if (state.phase === 'playing' && !force) return;

  let seed: number;
  let label: RunSeedLabel;
  if (request?.seed !== undefined) {
    seed = request.seed;
    label = request.label ?? 'seed';
  } else if (pendingSeed !== null) {
    seed = pendingSeed;
    label = 'seed';
  } else if (state.phase === 'gameover' && lastRunLabel !== 'random') {
    // Deterministic routes (fixed seed, daily, autoplay demo) replay on Ride again.
    seed = lastRunSeed;
    label = lastRunLabel;
  } else if (urlSeed !== null) {
    seed = urlSeed;
    label = 'seed';
  } else {
    seed = randomSeed();
    label = 'random';
  }
  pendingSeed = null;
  if (request?.autoplay !== undefined) {
    selectedAutoplay = request.autoplay;
    autoplaySelect.value = selectedAutoplay;
  }

  if (gameoverTimer) {
    clearTimeout(gameoverTimer);
    gameoverTimer = null;
  }
  if (rideHintTimer) {
    clearTimeout(rideHintTimer);
    rideHintTimer = null;
  }
  closeModal(pauseScreen);
  closeModal(gameoverScreen);
  clearCopyFeedback();
  blurActive();

  startRun(state, seed);
  lastRunSeed = state.seed;
  lastRunLabel = label;
  setupBotForRun(state.seed);
  renderer.resetEffects();
  accumulator = 0;
  pendingFlap = false;
  pendingFire = false;
  debugStepsSinceFrame = 0;
  peakSpeed = state.speed;

  save = saveProgress({ runs: save.runs + 1 });
  hud.applyPalette(paletteForSector(0));
  hud.setPhase('playing');
  hud.hideSectorBanner();
  titleScreen.hidden = true;

  hud.showSectorBanner(0, paletteForSector(0));
  if (bot) {
    hud.showRideHint(false);
    hud.showToast(
      `Autopilot ${autoplayLabel(activeRunAutoplay)} is flying — press B or tap the badge to take over`,
      4200,
    );
  } else {
    hud.showRideHint(true);
    rideHintTimer = setTimeout(() => {
      hud.showRideHint(false);
      rideHintTimer = null;
    }, RIDE_HINT_MS);
  }

  hud.update(state, save.highScore, bot !== null);

  void audio.unlock().then((ok) => {
    if (ok && state.phase === 'playing') audio.play('start', { volume: 0.85 });
  });
  audio.startMusic();
  audio.setPaused(false);
  audio.setIntensity(1);
  audio.setSector(0);
  if (!bot) {
    hud.announce('Ride started. Press Space or hold to flap, F to caw, Shift to boost.');
  }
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
  closeModal(gameoverScreen);
  openModal(pauseScreen);
  updatePauseMeta();
  audio.setPaused(true);
  playSfx('ui');
  hud.announce('Ride paused.');
}

function resumeGame(): void {
  if (state.phase !== 'paused') return;
  togglePause(state);
  accumulator = 0;
  pendingFlap = false;
  pendingFire = false;
  closeModal(pauseScreen);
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
  const assisted = bot !== null;
  const newBest = !assisted && summary.score > previousHigh && summary.score > 0;
  const topKmh = Math.round(Math.max(peakSpeed, state.speed) * 3.6);
  if (!assisted) {
    save = saveProgress({
      highScore: Math.max(previousHigh, summary.score),
      bestDistance: Math.max(save.bestDistance, summary.distance),
      lastSector: Math.max(save.lastSector, summary.sector),
    });
  }
  updateBestLabels();
  fillGameOver(summary, newBest, topKmh, assisted);

  hud.setPhase('gameover');
  closeModal(gameoverScreen);
  titleScreen.hidden = true;
  closeModal(pauseScreen);
  audio.setPaused(false);
  audio.setIntensity(0.16);
  if (gameoverTimer) clearTimeout(gameoverTimer);
  gameoverTimer = setTimeout(() => {
    gameoverTimer = null;
    if (state.phase !== 'gameover') return;
    openModal(gameoverScreen);
    hud.announce(`Ride complete. Final score ${summary.score}. ${newBest ? 'New personal best!' : ''}`);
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
        playSfx('land', {
          volume: clamp(0.38 + (ev.value ?? 0) / 42, 0.38, 0.9),
          pitch: (ev.y ?? 0) > 0.05 ? 4 : 0,
        });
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
          pitch: ev.kind === 'drone' ? 2 : ev.kind === 'crystal' ? -2 : ev.kind === 'sweeper' ? 4 : 0,
        });
        break;
      case 'clank':
        playSfx('land', { volume: 0.3, pitch: 7 });
        if (!clankHintShown) {
          clankHintShown = true;
          hud.showToast("Asteroids can't be cawed — jump them! Caw pops mines, drones, crystals & saws.", 3800);
        }
        break;
      case 'sector': {
        const idx = ev.sector ?? state.sector;
        const pal = paletteForSector(idx);
        hud.applyPalette(pal);
        hud.showSectorBanner(idx, pal);
        audio.setSector(idx);
        playSfx('sector', { volume: 0.8 });
        if (ev.value && ev.value > 0) {
          playSfx('overshield', { volume: 0.4, pitch: ev.clean ? -3 : 0 });
          if (ev.clean) hud.showToast(`Flawless sector — +${ev.value.toLocaleString('en-US')} bonus`, 3200);
        }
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
  if (state.phase !== 'paused') dialogCancelRequested = false;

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
      if (inp.pausePressed || inp.confirmPressed || dialogCancelRequested) {
        dialogCancelRequested = false;
        resumeGame();
        return 'resumed';
      }
      break;
    case 'gameover':
      if (gameoverScreen.open && (inp.confirmPressed || inp.flapPressed)) {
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
  sweeper: 0.62,
  platform: 2.8,
};

function debugSetSector(index: number): boolean {
  if (state.phase !== 'playing') return false;
  const idx = Math.max(0, Math.floor(Number.isFinite(index) ? index : 0));
  state.entities.length = 0;
  state.projectiles.length = 0;
  state.distance = idx * SECTOR_LENGTH + 4;
  state.sector = idx;
  state.nextSpawnAt = state.distance + 18;
  // Non-empty so the next spawn goes through signature selection (never the run opening).
  state.lastPattern = 'debug-reset';
  state.sectorHitsBaseline = state.stats.hitsTaken;
  state.sectorSignaturePending = true;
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
  const isPlatform = kind === 'platform';
  const x = PLAYER_X + ddx;
  // Terrain decks place their absolute top surface at dy; everything else is
  // offset from the player's centre as before.
  const y = isPlatform ? Math.max(0.5, ddy) : state.player.y + PLAYER_CENTER_Y + ddy;
  const entity: Entity = {
    id: state.nextEntityId++,
    kind,
    x,
    y,
    baseY: y,
    vx: kind === 'drone' ? -1.35 : 0,
    bobAmp: kind === 'sweeper' ? 0.6 : 0,
    bobFreq: kind === 'sweeper' ? 1.35 : 1,
    phase: 0,
    age: 0,
    radius: KIND_RADIUS[kind],
    alive: true,
    hp: 1,
    rot: 0.45,
    seed: 0.5,
  };
  if (isPlatform) entity.w = DEFAULT_PLATFORM_WIDTH;
  state.entities.push(entity);
  return entity.id;
}

function debugScheduler(): DebugScheduler {
  return {
    nextSpawnAt: Math.round(state.nextSpawnAt * 100) / 100,
    distanceToNextSpawn: Math.round((state.nextSpawnAt - state.distance) * 100) / 100,
    lastPattern: state.lastPattern,
    sectorSignaturePending: state.sectorSignaturePending,
    lastShieldAt: Math.round(state.lastShieldAt * 100) / 100,
    lastShieldCooldownRemaining: Math.round(Math.max(0, 360 - (state.distance - state.lastShieldAt)) * 100) / 100,
    rngState: state.rngState >>> 0,
  };
}

function debugDumpEntities(): DebugEntity[] {
  return state.entities.map((e) => ({
    id: e.id,
    kind: e.kind,
    x: Math.round(e.x * 1000) / 1000,
    dx: Math.round((e.x - PLAYER_X) * 1000) / 1000,
    y: Math.round(e.y * 1000) / 1000,
    baseY: Math.round(e.baseY * 1000) / 1000,
    radius: e.radius,
    ...(e.w !== undefined ? { w: e.w } : {}),
    bobAmp: e.bobAmp,
    bobFreq: e.bobFreq,
    alive: e.alive,
    age: Math.round(e.age * 1000) / 1000,
  }));
}

function debugSetAutoplay(setting: string): boolean {
  if (setting !== 'off' && !isBotSkill(setting)) return false;
  selectedAutoplay = setting as AutoplaySetting;
  autoplaySelect.value = selectedAutoplay;
  if (state.phase === 'title') {
    hud.updateAutopilot(selectedAutoplay, false);
    return selectedAutoplay !== 'off';
  }
  if (state.phase === 'playing' || state.phase === 'paused') {
    setupBotForRun(state.seed);
    accumulator = 0;
    pendingFlap = false;
    pendingFire = false;
    if (bot && state.phase === 'playing') {
      hud.showToast(`Autopilot ${autoplayLabel(activeRunAutoplay)} engaged — press B or tap the badge to take over`, 3000);
    }
    return autoplayActive;
  }
  hud.updateAutopilot(selectedAutoplay, false);
  return selectedAutoplay !== 'off';
}

function debugStepSim(steps: number, input?: Partial<GameInput>): PelicanSnapshot {
  const n = clamp(Math.floor(Number.isFinite(steps) ? steps : 0), 0, 7200);
  const override = input ?? {};
  const playerInput: GameInput = {
    flapHeld: !!override.flapHeld,
    diveHeld: !!override.diveHeld,
    boostHeld: !!override.boostHeld,
    flapPressed: !!override.flapPressed,
    firePressed: !!override.firePressed,
  };
  // Press edges apply once (first step) like a real tap; held flags apply throughout.
  const heldOnly: GameInput = { ...playerInput, flapPressed: false, firePressed: false };
  for (let i = 0; i < n && state.phase === 'playing'; i++) {
    const stepInput: GameInput =
      autoplayActive && bot ? bot.decide(state, FIXED_DT) : i === 0 ? playerInput : heldOnly;
    stepGame(state, FIXED_DT, stepInput);
    if (state.phase === 'playing') peakSpeed = Math.max(peakSpeed, state.speed);
    processEvents(state.events);
  }
  accumulator = 0;
  pendingFlap = false;
  pendingFire = false;
  debugStepsSinceFrame += n;
  if (debugStepsSinceFrame >= 30) {
    // Fast-forwarding many fixed steps in one JS turn would pile every event's
    // popups, rings and banners into one rendered frame. Flush transient visuals;
    // the deterministic game state, HUD values and overlays remain intact.
    debugStepsSinceFrame = 0;
    renderer.resetEffects();
    hud.hideSectorBanner();
    hud.hideToast();
    hud.applyPalette(paletteForSector(state.sector));
    audio.setSector(state.sector);
  }
  if (state.phase === 'playing') hud.update(state, save.highScore, bot !== null);
  return makeSnapshot();
}

function makeSnapshot(): PelicanSnapshot {
  let hazards = 0;
  let pickups = 0;
  let platforms = 0;
  for (const e of state.entities) {
    if (!e.alive) continue;
    if (isPickup(e.kind)) pickups++;
    else if (isHazard(e.kind)) hazards++;
    else platforms++;
  }
  const overlay: PelicanSnapshot['overlay'] =
    state.phase === 'title'
      ? 'title'
      : state.phase === 'paused'
        ? pauseScreen.open
          ? 'pause'
          : 'none'
        : state.phase === 'gameover'
          ? gameoverScreen.open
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
    seedLabel: lastRunLabel,
    urlSeed,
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
      coyote: Math.round(state.player.coyote * 1000) / 1000,
      dropThrough: Math.round(state.player.dropThrough * 1000) / 1000,
    },
    combo: {
      count: state.combo.count,
      multiplier: state.combo.multiplier,
      timer: Math.round(state.combo.timer * 100) / 100,
      bestCount: state.combo.bestCount,
      bestMultiplier: state.combo.bestMultiplier,
    },
    stats: {
      ...state.stats,
      hitsByKind: { ...state.stats.hitsByKind },
    },
    entities: state.entities.length,
    hazards,
    pickups,
    platforms,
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
    autopilot: {
      enabled: autoplayActive && bot !== null,
      skill: bot ? (activeRunAutoplay as BotSkill) : null,
      selected: selectedAutoplay,
    },
    scheduler: debugScheduler(),
    peakSpeedKmh: state.phase === 'title' ? 0 : Math.round(Math.max(peakSpeed, state.speed) * 3.6),
  };
}

function makeDebugApi(): PelicanDebugApi {
  return {
    snapshot: () => makeSnapshot(),
    start: () => beginRide(true),
    restart: (seed?: number) => {
      if (seed !== undefined && Number.isFinite(seed)) pendingSeed = normalizeSeed(seed);
      beginRide(true);
    },
    pause: () => pauseGame(),
    resume: () => resumeGame(),
    forceGameOver: () => {
      if (state.phase !== 'playing') return false;
      // Drop any already-consumed events from the previous step before adding gameover.
      state.events.length = 0;
      forceGameOverSim(state);
      processEvents(state.events.slice());
      return true;
    },
    setGodMode: (on: boolean) => setGodMode(state, !!on),
    setSeed: (seed: number) => {
      if (Number.isFinite(seed)) pendingSeed = normalizeSeed(seed);
    },
    setSector: (index: number) => debugSetSector(index),
    place: (kind: EntityKind, dx: number, dy: number) => debugPlace(kind, dx, dy),
    rendererStats: () => renderer.getStats(),
    stepSim: (steps: number, input?: Partial<GameInput>) => debugStepSim(steps, input),
    dumpEntities: () => debugDumpEntities(),
    scheduler: () => debugScheduler(),
    setAutoplay: (setting: string) => debugSetAutoplay(setting),
    setAutoQuality: (enabled: boolean) => renderer.setAutoQuality(!!enabled),
  };
}

/* ---------------- Main loop ---------------- */
function frame(now: number): void {
  rafId = requestAnimationFrame(frame);
  const dtReal = clamp((now - lastFrame) / 1000, 0, 0.1);
  lastFrame = now;
  debugStepsSinceFrame = 0;

  try {
    const inp = input.poll();
    const inputResult = handleFrameInput(inp);

    if (state.phase === 'playing' && inputResult === 'none') {
      const botFlying = autoplayActive && bot !== null;
      if (!botFlying) {
        // Latch human press edges even on high-refresh frames with no fixed step.
        pendingFlap = pendingFlap || inp.flapPressed;
        pendingFire = pendingFire || inp.firePressed;
      }
      accumulator += dtReal;
      let steps = 0;
      while (accumulator >= FIXED_DT && steps < 5) {
        let stepInput: GameInput;
        if (autoplayActive && bot) {
          // Pure state -> input policy: fixed-step and wall-clock independent.
          stepInput = bot.decide(state, FIXED_DT);
        } else {
          stepInput = {
            flapHeld: inp.flapHeld,
            diveHeld: inp.diveHeld,
            boostHeld: inp.boostHeld,
            flapPressed: pendingFlap,
            firePressed: pendingFire,
          };
          pendingFlap = false;
          pendingFire = false;
        }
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
    if (state.phase === 'playing') {
      hud.update(state, save.highScore, bot !== null);
    }
  } catch (err) {
    showFatal(err, 'run');
  }
}

/* ---------------- Boot ---------------- */
function boot(): void {
  save = loadSave();
  urlParams = parseRunParams(window.location.search);
  urlSeed = urlParams.seed;
  selectedAutoplay = urlParams.autoplay;
  // A query-string mute overrides the saved setting for this tab only.
  muted = urlParams.muted !== null ? urlParams.muted : save.muted;
  try {
    reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (window.matchMedia('(pointer: coarse)').matches) app.classList.add('is-touch');
  } catch {
    reducedMotion = false;
  }

  seedDisplay.textContent = urlSeed !== null ? formatSeed(urlSeed) : 'random';
  autoplaySelect.value = selectedAutoplay;

  hud = new Hud();
  hud.applyPalette(paletteForSector(0));
  hud.setMuted(muted);
  hud.updateAutopilot(selectedAutoplay, false);

  state = createInitialState(INITIAL_SEED);

  try {
    audio = createAudio();
    renderer = new GameRenderer({
      canvas,
      popupLayer,
      reducedMotion,
      seed: INITIAL_SEED,
      autoQuality: urlParams.quality !== 'high',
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
  pauseBtn.addEventListener('click', (event) => {
    pauseGame();
    blurAfterPointerActivation(event, pauseBtn);
  });
  autoplaySelect.addEventListener('change', () => {
    const value = autoplaySelect.value;
    selectedAutoplay = isBotSkill(value) ? value : 'off';
  });
  dailyBtn.addEventListener('click', () => {
    unlockAudio();
    if (state.phase !== 'title') return;
    beginRide(false, { seed: dailySeedFromDate(new Date()), label: 'daily' });
  });
  autopilotChip.addEventListener('click', (event) => {
    toggleAutopilot();
    blurAfterPointerActivation(event, autopilotChip);
  });
  for (const btn of muteButtons) {
    btn.addEventListener('click', (event) => {
      unlockAudio();
      toggleMute();
      blurAfterPointerActivation(event, btn);
    });
  }
  copySeedBtn.addEventListener('click', () => {
    const shareUrl = buildShareUrl(window.location.href, lastRunSeed, 'off');
    // Async Clipboard API; legacy execCommand is only the last-resort fallback.
    const fallbackCopy = (): boolean => {
      const previousFocus = document.activeElement;
      const area = document.createElement('textarea');
      try {
        area.value = shareUrl;
        area.setAttribute('readonly', '');
        area.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
        document.body.append(area);
        area.select();
        const ok = document.execCommand('copy');
        area.remove();
        return ok;
      } catch {
        area.remove();
        return false;
      } finally {
        if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
      }
    };
    const finish = (ok: boolean): void => {
      if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer);
      copySeedBtn.removeAttribute('data-copied');
      copySeedBtn.removeAttribute('data-failed');
      copySeedStatus.textContent = '';
      copySeedBtn.setAttribute(ok ? 'data-copied' : 'data-failed', '');
      requestAnimationFrame(() => {
        copySeedStatus.textContent = ok ? 'Link copied' : 'Copy failed';
      });
      copyFeedbackTimer = setTimeout(() => {
        copySeedBtn.removeAttribute('data-copied');
        copySeedBtn.removeAttribute('data-failed');
        copySeedStatus.textContent = '';
        copyFeedbackTimer = null;
      }, 2400);
    };
    const copyText = async (): Promise<void> => {
      try {
        if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
          finish(fallbackCopy());
          return;
        }
        await navigator.clipboard.writeText(shareUrl);
        finish(true);
      } catch {
        finish(fallbackCopy());
      }
    };
    void copyText();
  });
  fatalRetry.addEventListener('click', () => window.location.reload());

  // Native dialog cancel (Esc / back gesture) never closes out from under the
  // run state: pause resumes via the frame-input path; game over stays put.
  pauseScreen.addEventListener('cancel', (event) => {
    event.preventDefault();
    dialogCancelRequested = true;
  });
  gameoverScreen.addEventListener('cancel', (event) => {
    event.preventDefault();
  });

  // Three.js auto-recovers a lost WebGL context; tell the player what happened.
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    hud.showToast('Graphics context lost — recovering…', 4000);
  });
  canvas.addEventListener('webglcontextrestored', () => {
    hud.showToast('Graphics restored', 2000);
  });

  // B toggles autopilot during a bot-enabled run; ignored while typing in controls.
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyB' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (isEditableTarget(e.target)) return;
    if (state.phase === 'playing' && bot) {
      e.preventDefault();
      toggleAutopilot();
    }
  });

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

  // Mouse click on the open sky fires the caw cannon (manual flight only).
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button === 0 && state.phase === 'playing' && !(autoplayActive && bot)) {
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
  } else {
    // Only fall back to events when ResizeObserver is unavailable.
    window.addEventListener('resize', doResize);
    window.addEventListener('orientationchange', () => setTimeout(doResize, 60));
  }

  // Initial title-screen composition + curtain lift.
  window.__pelican = makeDebugApi();
  updateBestLabels();
  hud.setPhase('title'); // CSS fades the loading curtain away over the first rendered frame
  doResize();
  renderer.update(state, 0);

  // URL-driven runs: ?autoplay=ace, ?autostart=1, or ?daily=1 begin immediately.
  if (urlParams.autostart) {
    let seed: number;
    let label: RunSeedLabel;
    if (urlParams.daily) {
      seed = dailySeedFromDate(new Date());
      label = 'daily';
    } else if (urlSeed !== null) {
      seed = urlSeed;
      label = 'seed';
    } else if (urlParams.autoplay !== 'off') {
      seed = DEFAULT_AUTOPLAY_SEED;
      label = 'autoplay';
    } else {
      seed = randomSeed();
      label = 'random';
    }
    beginRide(true, { seed, label, autoplay: selectedAutoplay });
    renderer.update(state, 0);
  }

  lastFrame = performance.now();
  rafId = requestAnimationFrame(frame);
}

try {
  boot();
} catch (err) {
  showFatal(err, 'start');
}
