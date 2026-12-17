import { describe, expect, it } from 'vitest';
import { AudioEngine } from './AudioEngine';
import type { SfxName } from './AudioEngine';

/**
 * Node-environment safety net: there is no AudioContext here, so the engine
 * must degrade gracefully — `supported === false`, every method a silent
 * no-op, and nothing ever throws.
 */
describe('AudioEngine (headless / no Web Audio)', () => {
  it('imports and constructs without touching window', () => {
    const engine = new AudioEngine();
    expect(engine.supported).toBe(false);
    expect(engine.isMuted()).toBe(false);
    engine.dispose();
  });

  it('honours the muted option', () => {
    const engine = new AudioEngine({ muted: true, musicVolume: 0.5, sfxVolume: 0.8 });
    expect(engine.isMuted()).toBe(true);
    engine.dispose();
  });

  it('never throws across the full public API', async () => {
    const engine = new AudioEngine();
    const names: SfxName[] = [
      'jump', 'flap', 'land', 'fire', 'pickup', 'stardust', 'shield', 'hit',
      'destroy', 'sector', 'gameover', 'ui', 'start', 'boost', 'overshield',
    ];

    expect(await engine.unlock()).toBe(false); // no AudioContext in node
    engine.startMusic();
    engine.setIntensity(0.7);
    engine.setIntensity(Number.NaN); // bad input must not throw
    engine.setSector(3);
    engine.setSector(-5);
    engine.setPaused(true);
    engine.setPaused(false);
    for (const n of names) engine.play(n);
    engine.play('pickup', { pitch: 5, volume: 0.5 });
    engine.play('jump', { pitch: Number.POSITIVE_INFINITY });
    engine.setMuted(true);
    engine.play('hit');
    engine.setMuted(false);
    engine.stopMusic();
    engine.startMusic();
    engine.dispose();
    // Everything below must also be safe after dispose.
    engine.play('jump');
    engine.startMusic();
    engine.stopMusic();
    engine.setIntensity(1);
    engine.setSector(1);
    engine.setPaused(true);
    engine.setMuted(true);
    expect(await engine.unlock()).toBe(false);
    engine.dispose(); // double dispose is fine
  });

  it('works when constructed with no arguments', () => {
    const engine = new AudioEngine();
    expect(() => engine.play('ui')).not.toThrow();
    expect(() => engine.startMusic()).not.toThrow();
    expect(() => engine.stopMusic()).not.toThrow();
    engine.dispose();
  });
});