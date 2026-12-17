import { normalizeSeed } from './rng';

/** Query-string driven run configuration shared by humans, agents and tests. */
export const AUTOPLAY_SETTINGS = ['off', 'rookie', 'pilot', 'ace', 'oracle'] as const;
export type AutoplaySetting = (typeof AUTOPLAY_SETTINGS)[number];
export type RunSeedLabel = 'random' | 'seed' | 'daily' | 'autoplay';
export type QualityMode = 'auto' | 'high';

export interface RunParams {
  /** Normalised 32-bit seed from ?seed=, or null when absent/invalid. */
  seed: number | null;
  /** ?daily=1 requests today's UTC-shared seed. */
  daily: boolean;
  /** Requested autopilot skill; 'off' by default. */
  autoplay: AutoplaySetting;
  /** 'high' disables adaptive resolution for reproducible captures. */
  quality: QualityMode;
  /** Optional forced mute preference from ?muted=; null means "use saved setting". */
  muted: boolean | null;
  /** True when the URL explicitly asks for an immediate run (autoplay/daily/autostart). */
  autostart: boolean;
}

export const AUTOPLAY_LABELS: Record<AutoplaySetting, string> = {
  off: 'Off',
  rookie: 'Rookie',
  pilot: 'Pilot',
  ace: 'Ace',
  oracle: 'Oracle',
};

export function isAutoplaySetting(value: unknown): value is AutoplaySetting {
  return typeof value === 'string' && (AUTOPLAY_SETTINGS as readonly string[]).includes(value);
}

export function autoplayLabel(setting: AutoplaySetting): string {
  return AUTOPLAY_LABELS[setting] ?? 'Off';
}

function truthy(raw: string | null): boolean {
  if (raw === null) return false;
  const v = raw.trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

function falsy(raw: string | null): boolean {
  if (raw === null) return false;
  const v = raw.trim().toLowerCase();
  return v === '0' || v === 'false' || v === 'no' || v === 'off';
}

/** Parse a seed from decimal or 0x-prefixed hex. Invalid/out-of-range values return null. */
export function parseSeed(raw: string | null): number | null {
  if (raw === null) return null;
  const text = raw.trim();
  if (text === '') return null;
  const isHex = /^0x[0-9a-f]+$/i.test(text);
  const isDec = /^\d+$/.test(text);
  if (!isHex && !isDec) return null;
  const n = Number.parseInt(text, isHex ? 16 : 10);
  if (!Number.isFinite(n) || n < 0 || n > 0xffffffff) return null;
  return normalizeSeed(n);
}

/** Parse location.search (leading '?' optional) into a sanitised RunParams. Never throws. */
export function parseRunParams(search: string): RunParams {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search || '');
  } catch {
    params = new URLSearchParams();
  }

  let autoplay: AutoplaySetting = 'off';
  const rawAutoplay = params.get('autoplay');
  if (rawAutoplay !== null) {
    const v = rawAutoplay.trim().toLowerCase();
    if (isAutoplaySetting(v)) autoplay = v;
    else if (truthy(v)) autoplay = 'pilot';
  }

  let muted: boolean | null = null;
  const rawMuted = params.get('muted');
  if (rawMuted !== null) {
    if (truthy(rawMuted)) muted = true;
    else if (falsy(rawMuted)) muted = false;
  }

  const qualityRaw = (params.get('quality') ?? '').trim().toLowerCase();
  // Only explicit high/fixed tokens pin quality; low/off/max/unknown all stay adaptive.
  const quality: QualityMode = ['high', 'fixed'].includes(qualityRaw) ? 'high' : 'auto';
  const daily = truthy(params.get('daily'));
  const explicitStart = truthy(params.get('autostart')) || truthy(params.get('play'));
  const seed = parseSeed(params.get('seed'));
  const autostart = autoplay !== 'off' || daily || explicitStart;

  return { seed, daily, autoplay, quality, muted, autostart };
}

/** UTC calendar day seed, e.g. 2026-12-17 -> 20261217. */
export function dailySeedFromDate(date: Date = new Date()): number {
  const d = Number.isNaN(date.getTime()) ? new Date() : date;
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return y * 10000 + m * 100 + day;
}

/** UTC calendar key used for display/debug, e.g. '2026-12-17'. */
export function dailyKeyFromDate(date: Date = new Date()): string {
  const d = Number.isNaN(date.getTime()) ? new Date() : date;
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Display the normalised seed that startRun will actually use. */
export function formatSeed(seed: number): string {
  return String(normalizeSeed(seed));
}

export function seedLabelText(label: RunSeedLabel): string {
  switch (label) {
    case 'daily':
      return 'Daily run';
    case 'seed':
      return 'Fixed seed';
    case 'autoplay':
      return 'Autoplay demo';
    default:
      return 'Random route';
  }
}

/** Human-readable meta line for pause/results footers. */
export function formatSeedLine(seed: number, label: RunSeedLabel, autoplay: AutoplaySetting = 'off'): string {
  const base = `Seed ${formatSeed(seed)} · ${seedLabelText(label)}`;
  return autoplay === 'off' ? base : `${base} · Autopilot ${autoplayLabel(autoplay)}`;
}

/** Build a shareable replay URL, stripping any existing query/hash first. */
export function buildShareUrl(baseHref: string, seed: number, autoplay: AutoplaySetting = 'off'): string {
  const base = (baseHref || '').split(/[?#]/)[0] || '';
  const params = new URLSearchParams();
  params.set('seed', formatSeed(seed));
  if (autoplay !== 'off') params.set('autoplay', autoplay);
  return `${base}?${params.toString()}`;
}
