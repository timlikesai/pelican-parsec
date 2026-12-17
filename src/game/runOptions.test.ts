import { describe, expect, it } from 'vitest';
import {
  AUTOPLAY_SETTINGS,
  autoplayLabel,
  buildShareUrl,
  dailyKeyFromDate,
  dailySeedFromDate,
  formatSeed,
  formatSeedLine,
  isAutoplaySetting,
  parseRunParams,
  parseSeed,
  seedLabelText,
} from './runOptions';
import { normalizeSeed } from './rng';

describe('run option URL parsing', () => {
  it('defaults to a plain human random run', () => {
    expect(parseRunParams('')).toEqual({
      seed: null,
      daily: false,
      autoplay: 'off',
      quality: 'auto',
      muted: null,
      autostart: false,
    });
    expect(parseRunParams('?foo=bar')).toMatchObject({ seed: null, autoplay: 'off', autostart: false });
  });

  it('parses decimal and hex seeds and normalises them', () => {
    expect(parseSeed('20260616')).toBe(20260616);
    expect(parseSeed(' 42 ')).toBe(42);
    expect(parseSeed('0xDEADBEEF')).toBe(0xdeadbeef);
    expect(parseSeed('0')).toBe(normalizeSeed(0));
    expect(parseSeed(null)).toBeNull();
    expect(parseSeed('')).toBeNull();
    expect(parseSeed('-1')).toBeNull();
    expect(parseSeed('12abc')).toBeNull();
    expect(parseSeed('4294967296')).toBeNull(); // one past uint32
    expect(parseSeed('0x100000000')).toBeNull();
    expect(parseRunParams('?seed=0x10').seed).toBe(16);
  });

  it('parses autoplay values including friendly aliases and rejects unknown skills', () => {
    expect(parseRunParams('?autoplay=acea').autoplay).toBe('off');
    for (const skill of ['rookie', 'pilot', 'ace', 'oracle']) {
      const p = parseRunParams(`?autoplay=${skill.toUpperCase()}`);
      expect(p.autoplay).toBe(skill);
      expect(p.autostart).toBe(true);
    }
    expect(parseRunParams('?autoplay=1').autoplay).toBe('pilot');
    expect(parseRunParams('?autoplay=true').autoplay).toBe('pilot');
    expect(parseRunParams('?autoplay=off').autoplay).toBe('off');
    expect(parseRunParams('?autoplay=off').autostart).toBe(false);
    expect(parseRunParams('?autoplay=wat').autoplay).toBe('off');
  });

  it('parses daily, autostart, quality and mute flags', () => {
    const daily = parseRunParams('?daily=1');
    expect(daily.daily).toBe(true);
    expect(daily.autostart).toBe(true);
    expect(parseRunParams('?daily=no').daily).toBe(false);

    const human = parseRunParams('?seed=777&autostart=true&quality=high&muted=1');
    expect(human).toMatchObject({ seed: 777, autostart: true, quality: 'high', muted: true, autoplay: 'off' });

    expect(parseRunParams('?quality=fixed').quality).toBe('high');
    expect(parseRunParams('?quality=high').quality).toBe('high');
    // Ambiguous/low tokens must stay adaptive, never silently pin full quality.
    for (const q of ['off', 'max', 'low', 'ultra', '']) {
      expect(parseRunParams(`?quality=${q}`).quality).toBe('auto');
    }
    expect(parseRunParams('?muted=0').muted).toBe(false);
    expect(parseRunParams('?muted=maybe').muted).toBeNull();
    expect(parseRunParams('?play=1').autostart).toBe(true);
  });

  it('never throws on malformed query strings', () => {
    expect(() => parseRunParams('?seed=%FF%FE&autoplay=%&daily=1')).not.toThrow();
    const p = parseRunParams('?seed=%FF%FE&autoplay=%&daily=1');
    expect(p.seed).toBeNull();
    expect(p.autoplay).toBe('off');
    expect(p.daily).toBe(true);
  });
});

describe('daily seeds and labels', () => {
  it('derives deterministic UTC day seeds and keys', () => {
    const a = new Date(Date.UTC(2026, 11, 17, 0, 0, 0));
    const b = new Date(Date.UTC(2026, 11, 17, 23, 59, 59));
    const c = new Date(Date.UTC(2027, 0, 1, 12, 0, 0));
    expect(dailySeedFromDate(a)).toBe(20261217);
    expect(dailySeedFromDate(b)).toBe(20261217);
    expect(dailyKeyFromDate(a)).toBe('2026-12-17');
    expect(dailySeedFromDate(c)).toBe(20270101);
    expect(dailyKeyFromDate(c)).toBe('2027-01-01');
    // Same instant expressed in two zones still maps to the same UTC day.
    expect(dailySeedFromDate(new Date('2026-12-17T00:30:00+14:00'))).toBe(20261216);
  });

  it('formats seed lines and skill labels', () => {
    expect(formatSeed(42)).toBe('42');
    expect(formatSeed(0)).toBe(String(normalizeSeed(0)));
    expect(seedLabelText('random')).toBe('Random route');
    expect(seedLabelText('daily')).toBe('Daily run');
    expect(seedLabelText('seed')).toBe('Fixed seed');
    expect(seedLabelText('autoplay')).toBe('Autoplay demo');
    expect(formatSeedLine(123, 'seed')).toBe('Seed 123 · Fixed seed');
    expect(formatSeedLine(20261217, 'daily', 'ace')).toBe('Seed 20261217 · Daily run · Autopilot Ace');
    expect(formatSeedLine(5, 'autoplay', 'oracle')).toContain('Autopilot Oracle');
    for (const s of AUTOPLAY_SETTINGS) {
      expect(autoplayLabel(s).length).toBeGreaterThan(0);
      expect(isAutoplaySetting(s)).toBe(true);
    }
    expect(isAutoplaySetting('OFF')).toBe(false);
    expect(isAutoplaySetting(42)).toBe(false);
  });

  it('builds clean share URLs and optional autoplay params', () => {
    expect(buildShareUrl('https://timlikesai.github.io/pelican-parsec/?autoplay=ace#hud', 123)).toBe(
      'https://timlikesai.github.io/pelican-parsec/?seed=123',
    );
    expect(buildShareUrl('http://localhost:5173/', 0xdeadbeef, 'oracle')).toBe(
      'http://localhost:5173/?seed=3735928559&autoplay=oracle',
    );
    expect(buildShareUrl('', 42)).toBe('?seed=42');
  });
});
