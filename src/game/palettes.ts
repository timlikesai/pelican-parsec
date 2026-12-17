/**
 * Shared art-direction contract for the whole game.
 * Every colour is a CSS hex string so the same palette can drive Three.js,
 * shaders, HUD variables and the DOM.
 */
export interface SectorPalette {
  /** Stable id, useful for debugging and tests. */
  id: string;
  /** Display name shown in the sector banner and HUD. */
  name: string;
  /** Short poetic line shown under the title / on sector arrival. */
  tagline: string;
  skyTop: string;
  skyBottom: string;
  nebulaA: string;
  nebulaB: string;
  star: string;
  accent: string;
  accent2: string;
  gold: string;
  track: string;
  trackGlow: string;
  planetA: string;
  planetB: string;
  ring: string;
  /** Suggested bloom strength for this biome (0.5 – 1.0). */
  bloom: number;
}

export const SECTOR_LENGTH = 360;

export const PALETTES: readonly SectorPalette[] = [
  {
    id: 'nebula-gardens',
    name: 'Nebula Gardens',
    tagline: 'Where stardust blooms and the road begins.',
    skyTop: '#050217',
    skyBottom: '#1a0b3f',
    nebulaA: '#ff43b8',
    nebulaB: '#35d9ff',
    star: '#fff2ff',
    accent: '#61f5ff',
    accent2: '#ff64cf',
    gold: '#ffd166',
    track: '#100d35',
    trackGlow: '#61f5ff',
    planetA: '#ff74c4',
    planetB: '#3b259c',
    ring: '#ffd166',
    bloom: 0.82,
  },
  {
    id: 'crystal-reach',
    name: 'Crystal Reach',
    tagline: 'A million singing shards, one silver road.',
    skyTop: '#020a1f',
    skyBottom: '#092447',
    nebulaA: '#4f7dff',
    nebulaB: '#3bffd2',
    star: '#f0f8ff',
    accent: '#63fff0',
    accent2: '#a284ff',
    gold: '#ffe29a',
    track: '#0a1a40',
    trackGlow: '#63fff0',
    planetA: '#75e4ff',
    planetB: '#2335b8',
    ring: '#c4fbff',
    bloom: 0.86,
  },
  {
    id: 'solar-forge',
    name: 'Solar Forge',
    tagline: 'Sunfire on the horizon. Keep pedalling.',
    skyTop: '#17040d',
    skyBottom: '#431024',
    nebulaA: '#ff7438',
    nebulaB: '#ff2d88',
    star: '#fff4e6',
    accent: '#ffd166',
    accent2: '#ff6b4a',
    gold: '#ffe8ad',
    track: '#26101f',
    trackGlow: '#ffb44d',
    planetA: '#ffb05c',
    planetB: '#9c2452',
    ring: '#ffe1a1',
    bloom: 0.8,
  },
  {
    id: 'aurora-veil',
    name: 'Aurora Veil',
    tagline: 'Old light dancing over quieter stars.',
    skyTop: '#01120e',
    skyBottom: '#062c2e',
    nebulaA: '#43ffae',
    nebulaB: '#557cff',
    star: '#f1fff8',
    accent: '#7dffbd',
    accent2: '#62d8ff',
    gold: '#ffe680',
    track: '#08262e',
    trackGlow: '#7dffbd',
    planetA: '#69ffd0',
    planetB: '#1c538b',
    ring: '#e2ffd0',
    bloom: 0.86,
  },
  {
    id: 'violet-tides',
    name: 'Violet Tides',
    tagline: 'An ocean of amethyst, parting for one bicycle.',
    skyTop: '#080320',
    skyBottom: '#20104c',
    nebulaA: '#a66bff',
    nebulaB: '#ff58b0',
    star: '#faf1ff',
    accent: '#c8a2ff',
    accent2: '#ff70c8',
    gold: '#ffe08a',
    track: '#150e3a',
    trackGlow: '#c8a2ff',
    planetA: '#b58bff',
    planetB: '#44219b',
    ring: '#ffd0f0',
    bloom: 0.9,
  },
  {
    id: 'event-horizon',
    name: 'Event Horizon',
    tagline: 'The edge of everything. Mind the gap.',
    skyTop: '#020207',
    skyBottom: '#0d0b1a',
    nebulaA: '#ff8a3d',
    nebulaB: '#6d4bff',
    star: '#ffffff',
    accent: '#ffbb5c',
    accent2: '#8f72ff',
    gold: '#ffd27a',
    track: '#10101e',
    trackGlow: '#ffbb5c',
    planetA: '#ff9e5c',
    planetB: '#1b1328',
    ring: '#ffd58a',
    bloom: 0.95,
  },
];

/** Zero-based sector index for an odometer reading in world metres. */
export function sectorIndexFor(distance: number): number {
  if (!Number.isFinite(distance) || distance <= 0) return 0;
  return Math.floor(distance / SECTOR_LENGTH);
}

/** Sector palettes cycle forever, so sector 6 looks like sector 0 again. */
export function paletteForSector(index: number): SectorPalette {
  const safe = Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0;
  return PALETTES[safe % PALETTES.length];
}

/** Human-friendly sector number (1-based, cycles). */
export function sectorNumberFor(index: number): number {
  const safe = Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0;
  return (safe % PALETTES.length) + 1;
}

/** Convert '#rrggbb' to an [r,g,b] triple in 0..1 linear-ish sRGB values. */
export function hexToRgb01(hex: string): [number, number, number] {
  const cleaned = hex.replace('#', '').trim();
  const full = cleaned.length === 3 ? cleaned.split('').map((c) => c + c).join('') : cleaned;
  const n = Number.parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(n)) return [1, 1, 1];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Convert '#rrggbb' to a numeric three.js colour value. */
export function hexToNumber(hex: string): number {
  const cleaned = hex.replace('#', '').trim();
  const full = cleaned.length === 3 ? cleaned.split('').map((c) => c + c).join('') : cleaned;
  const n = Number.parseInt(full.slice(0, 6), 16);
  return Number.isNaN(n) ? 0xffffff : n;
}

export interface Rgb01 { r: number; g: number; b: number }

export function hexToRgb(hex: string): Rgb01 {
  const [r, g, b] = hexToRgb01(hex);
  return { r, g, b };
}

/** Mix two hex colours and return a hex string. Handy for smooth palette transitions. */
export function mixHex(a: string, b: string, t: number): string {
  const k = Math.min(1, Math.max(0, t));
  const ca = hexToRgb01(a);
  const cb = hexToRgb01(b);
  const to = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');
  return `#${to(ca[0] + (cb[0] - ca[0]) * k)}${to(ca[1] + (cb[1] - ca[1]) * k)}${to(ca[2] + (cb[2] - ca[2]) * k)}`;
}
