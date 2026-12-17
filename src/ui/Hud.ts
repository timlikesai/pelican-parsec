import {
  SECTOR_LENGTH,
  paletteForSector,
  sectorNumberFor,
  type SectorPalette,
} from '../game/palettes';
import { COMBO_WINDOW, distanceToNextSector } from '../game/simulation';
import { autoplayLabel, isAutoplaySetting } from '../game/runOptions';
import type { GamePhase, GameState } from '../game/types';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/**
 * DOM HUD controller. Only touches the DOM when a displayed value changes,
 * so it is cheap to call every animation frame.
 */
export class Hud {
  private readonly app = byId<HTMLElement>('app');
  private readonly score = byId('score');
  private readonly best = byId('hud-best');
  private readonly miniSector = byId('mini-sector');
  private readonly miniDistance = byId('mini-distance');
  private readonly autopilotChip = byId<HTMLButtonElement>('autopilot-chip');
  private readonly autopilotState = byId('autopilot-state');
  private readonly autopilotSkillEl = byId('autopilot-skill');
  private readonly autopilotAction = byId('autopilot-action');
  private readonly toastEl = byId('toast');
  private readonly comboBadge = byId('combo-badge');
  private readonly comboMult = byId('combo-mult');
  private readonly comboCount = byId('combo-count');
  private readonly comboTimer = byId('combo-timer');
  private readonly wingGauge = byId('wing-gauge');
  private readonly wingFill = byId('wing-fill');
  private readonly wingValue = byId('wing-value');
  private readonly boostGauge = byId('boost-gauge');
  private readonly boostFill = byId('boost-fill');
  private readonly boostValue = byId('boost-value');
  private readonly sectorNum = byId('hud-sector-num');
  private readonly sectorName = byId('hud-sector-name');
  private readonly distance = byId('hud-distance');
  private readonly speed = byId('hud-speed');
  private readonly progressFill = byId('sector-progress-fill');
  private readonly feathers = byId('hud-feathers');
  private readonly featherPips = Array.from(document.querySelectorAll<HTMLElement>('.feather-pip'));
  private readonly shields = byId('hud-shields');
  private readonly shieldPips = Array.from(document.querySelectorAll<HTMLElement>('.shield-pip'));
  private readonly banner = byId('sector-banner');
  private readonly bannerEyebrow = byId('sector-banner-eyebrow');
  private readonly bannerName = byId('sector-banner-name');
  private readonly bannerTagline = byId('sector-banner-tagline');
  private readonly rideHint = byId('ride-hint');
  private readonly hitVignette = byId('hit-vignette');
  private readonly announcers = Array.from(document.querySelectorAll<HTMLElement>('[data-live-announcer]'));
  private readonly metaTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  private readonly muteToggles = Array.from(document.querySelectorAll<HTMLButtonElement>('.mute-toggle'));

  private lastScore = -1;
  private lastBest = -1;
  private lastComboCount = -1;
  private lastMult = -1;
  private lastWing = -1;
  private lastBoost = -1;
  private lastDistance = -1;
  private lastSpeed = -1;
  private lastSector = -1;
  private lastFeathers = -1;
  private lastShields = -1;
  private lastBoostState: '' | 'ready' | 'boosting' | 'idle' = '';
  private lastLowWing = false;
  private boostClass = false;
  private bannerTimer: ReturnType<typeof setTimeout> | null = null;
  private hitTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private lastComboWidth = '';
  private lastProgress = '';
  private readonly featherTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private muted = false;
  private announceTimer: ReturnType<typeof setTimeout> | null = null;

  setPhase(phase: GamePhase): void {
    this.app.dataset.phase = phase;
    if (phase !== 'playing') {
      this.app.classList.remove('is-boosting');
      this.boostClass = false;
      this.hideToast();
    }
  }

  /** Reflect the selected autopilot skill and whether the bot currently has control. */
  updateAutopilot(selected: string, active: boolean): void {
    const enabled = isAutoplaySetting(selected) && selected !== 'off';
    this.autopilotChip.hidden = !enabled;
    if (!enabled || !isAutoplaySetting(selected)) {
      this.autopilotChip.classList.remove('is-on');
      this.autopilotChip.setAttribute('aria-pressed', 'false');
      return;
    }
    this.autopilotChip.classList.toggle('is-on', active);
    this.autopilotChip.setAttribute('aria-pressed', String(active));
    this.autopilotChip.title = active
      ? 'Autopilot flying — press B or tap to take over'
      : 'Manual flight — press B or tap to re-engage autopilot';
    this.autopilotState.textContent = active ? 'Autopilot' : 'Manual';
    this.autopilotSkillEl.textContent = autoplayLabel(selected);
    this.autopilotAction.textContent = active ? 'take over' : 'engage';
  }

  /** Short contextual tip above the ride hint (first clank, autopilot takeover, etc.). */
  showToast(text: string, durationMs = 3000): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('is-visible');
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastEl.classList.remove('is-visible');
      this.toastTimer = null;
    }, durationMs);
  }

  hideToast(): void {
    this.toastEl.classList.remove('is-visible');
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
  }

  applyPalette(p: SectorPalette): void {
    const style = this.app.style;
    style.setProperty('--sky-top', p.skyTop);
    style.setProperty('--sky-bottom', p.skyBottom);
    style.setProperty('--nebula-a', p.nebulaA);
    style.setProperty('--nebula-b', p.nebulaB);
    style.setProperty('--star', p.star);
    style.setProperty('--accent', p.accent);
    style.setProperty('--accent-2', p.accent2);
    style.setProperty('--gold', p.gold);
    style.setProperty('--track', p.track);
    style.setProperty('--track-glow', p.trackGlow);
    if (this.metaTheme) this.metaTheme.content = p.skyTop;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.app.classList.toggle('is-muted', muted);
    for (const btn of this.muteToggles) {
      btn.setAttribute('aria-pressed', String(muted));
      btn.title = muted ? 'Unmute (M)' : 'Mute (M)';
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  update(state: GameState, highScore: number, assisted = false): void {
    const p = state.player;

    /* score + personal best */
    const score = state.score;
    if (score !== this.lastScore) {
      this.lastScore = score;
      this.score.textContent = score.toLocaleString('en-US');
    }
    const bestLive = assisted ? highScore : Math.max(highScore, score);
    if (bestLive !== this.lastBest) {
      this.lastBest = bestLive;
      this.best.textContent = bestLive.toLocaleString('en-US');
    }

    /* combo badge */
    const combo = state.combo;
    this.comboBadge.classList.toggle('is-active', combo.count > 0);
    this.comboBadge.classList.toggle('is-hot', combo.multiplier > 1);
    if (combo.count !== this.lastComboCount || combo.multiplier !== this.lastMult) {
      const gained = combo.count > this.lastComboCount && combo.count > 0;
      this.lastComboCount = combo.count;
      this.lastMult = combo.multiplier;
      this.comboMult.textContent = '×' + combo.multiplier;
      this.comboCount.textContent = 'COMBO ' + combo.count;
      if (gained) {
        this.comboBadge.classList.remove('is-punch');
        // Restart the CSS animation without accumulating timers.
        void this.comboBadge.offsetWidth;
        this.comboBadge.classList.add('is-punch');
      } else {
        this.comboBadge.classList.remove('is-punch');
      }
    }
    const timerRatio = combo.count > 0 ? clamp01(combo.timer / COMBO_WINDOW) : 0;
    const comboWidth = timerRatio.toFixed(2);
    if (comboWidth !== this.lastComboWidth) {
      this.lastComboWidth = comboWidth;
      this.comboTimer.style.transform = `scaleX(${comboWidth})`;
    }

    /* gauges */
    const wing = Math.round(p.wingEnergy);
    if (wing !== this.lastWing) {
      this.lastWing = wing;
      this.wingFill.style.transform = `scaleX(${clamp01(p.wingEnergy / 100).toFixed(3)})`;
      this.wingValue.textContent = String(wing);
    }
    const lowWing = p.wingEnergy < 18;
    if (lowWing !== this.lastLowWing) {
      this.lastLowWing = lowWing;
      this.wingGauge.classList.toggle('is-low', lowWing);
    }
    const boost = Math.round(p.boostEnergy);
    if (boost !== this.lastBoost) {
      this.lastBoost = boost;
      this.boostFill.style.transform = `scaleX(${clamp01(p.boostEnergy / 100).toFixed(3)})`;
      this.boostValue.textContent = String(boost);
    }
    const boostState = p.boosting ? 'boosting' : p.boostEnergy >= 8 ? 'ready' : 'idle';
    if (boostState !== this.lastBoostState) {
      this.lastBoostState = boostState;
      this.boostGauge.classList.toggle('is-boosting', boostState === 'boosting');
      this.boostGauge.classList.toggle('is-ready', boostState === 'ready');
    }
    const boostingNow = state.phase === 'playing' && p.boosting;
    if (boostingNow !== this.boostClass) {
      this.boostClass = boostingNow;
      this.app.classList.toggle('is-boosting', boostingNow);
    }

    /* sector instrument */
    if (state.sector !== this.lastSector) {
      this.lastSector = state.sector;
      const no = String(sectorNumberFor(state.sector)).padStart(2, '0');
      this.sectorNum.textContent = no;
      this.miniSector.textContent = no;
      this.sectorName.textContent = paletteForSector(state.sector).name;
    }
    const dist = Math.floor(state.distance);
    if (dist !== this.lastDistance) {
      this.lastDistance = dist;
      const formatted = dist.toLocaleString('en-US');
      this.distance.textContent = formatted;
      this.miniDistance.textContent = formatted;
    }
    const kmh = Math.round(state.speed * 3.6);
    if (kmh !== this.lastSpeed) {
      this.lastSpeed = kmh;
      this.speed.textContent = kmh + ' km/h';
    }
    const remaining = distanceToNextSector(state);
    const progress = clamp01(1 - remaining / SECTOR_LENGTH);
    const progressWidth = progress.toFixed(2);
    if (progressWidth !== this.lastProgress) {
      this.lastProgress = progressWidth;
      this.progressFill.style.transform = `scaleX(${progressWidth})`;
    }

    /* feathers */
    if (p.feathers !== this.lastFeathers) {
      const prev = this.lastFeathers;
      this.lastFeathers = p.feathers;
      for (let i = 0; i < this.featherPips.length; i++) {
        this.featherPips[i].classList.toggle('is-lost', i >= p.feathers);
      }
      this.feathers.setAttribute('aria-label', `${p.feathers} of ${p.maxFeathers} feathers remaining`);
      if (prev > p.feathers && p.feathers >= 0 && p.feathers < this.featherPips.length) {
        this.pulseFeather(p.feathers);
      }
    }
    if (p.shields !== this.lastShields) {
      this.lastShields = p.shields;
      this.shields.classList.toggle('is-active', p.shields > 0);
      this.shields.setAttribute('aria-label', `${p.shields} of ${p.maxShields} shields`);
      for (let i = 0; i < this.shieldPips.length; i++) {
        this.shieldPips[i].classList.toggle('is-on', i < p.shields);
      }
    }
  }

  private pulseFeather(index: number): void {
    const pip = this.featherPips[index];
    if (!pip) return;
    const existing = this.featherTimers.get(index);
    if (existing) clearTimeout(existing);
    pip.classList.remove('is-pulse');
    void pip.offsetWidth;
    pip.classList.add('is-pulse');
    const timer = setTimeout(() => {
      pip.classList.remove('is-pulse');
      this.featherTimers.delete(index);
    }, 460);
    this.featherTimers.set(index, timer);
  }

  showSectorBanner(sectorIndex: number, palette?: SectorPalette): void {
    const p = palette ?? paletteForSector(sectorIndex);
    this.bannerEyebrow.textContent = 'Sector ' + String(sectorNumberFor(sectorIndex)).padStart(2, '0');
    this.bannerName.textContent = p.name;
    this.bannerTagline.textContent = p.tagline;
    this.banner.classList.remove('is-visible');
    void this.banner.offsetWidth;
    this.banner.classList.add('is-visible');
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => {
      this.banner.classList.remove('is-visible');
      this.bannerTimer = null;
    }, 2900);
  }

  hideSectorBanner(): void {
    this.banner.classList.remove('is-visible');
    if (this.bannerTimer) {
      clearTimeout(this.bannerTimer);
      this.bannerTimer = null;
    }
  }

  showRideHint(show: boolean): void {
    this.rideHint.classList.toggle('is-visible', show);
  }

  flashHit(): void {
    this.hitVignette.classList.remove('is-hit');
    void this.hitVignette.offsetWidth;
    this.hitVignette.classList.add('is-hit');
    if (this.hitTimer) clearTimeout(this.hitTimer);
    this.hitTimer = setTimeout(() => {
      this.hitVignette.classList.remove('is-hit');
      this.hitTimer = null;
    }, 520);
  }

  announce(text: string): void {
    // Clear first (after debouncing) so repeated phrases are re-announced. All
    // live regions share the update; only the non-inert one speaks (dialogs).
    if (this.announceTimer) {
      clearTimeout(this.announceTimer);
      this.announceTimer = null;
    }
    for (const el of this.announcers) el.textContent = '';
    this.announceTimer = setTimeout(() => {
      this.announceTimer = null;
      for (const el of this.announcers) el.textContent = text;
    }, 40);
  }

  dispose(): void {
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    if (this.hitTimer) clearTimeout(this.hitTimer);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    if (this.announceTimer) clearTimeout(this.announceTimer);
    for (const t of this.featherTimers.values()) clearTimeout(t);
    this.featherTimers.clear();
  }
}
