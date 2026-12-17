import { describe, expect, it } from 'vitest';
import {
  loadSave,
  resetSave,
  saveProgress,
  SAVE_KEY,
  type SaveData,
} from './storage';

/** Simple in-memory Storage stub (no jsdom). */
class MemoryStorage implements Storage {
  private map = new Map<string, string>();

  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) ?? null) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
}

/** Storage whose every method throws (privacy-mode / revoked simulation). */
class ThrowingStorage implements Storage {
  get length(): number {
    throw new Error('nope');
  }
  key(): string | null {
    throw new Error('nope');
  }
  getItem(): string | null {
    throw new Error('nope');
  }
  setItem(): void {
    throw new Error('nope');
  }
  removeItem(): void {
    throw new Error('nope');
  }
  clear(): void {
    throw new Error('nope');
  }
}

const DEFAULTS: SaveData = {
  highScore: 0,
  bestDistance: 0,
  runs: 0,
  muted: false,
  lastSector: 0,
};

describe('SAVE_KEY', () => {
  it('is the versioned key', () => {
    expect(SAVE_KEY).toBe('pelican-parsec-save-v1');
  });
});

describe('loadSave', () => {
  it('returns defaults on empty storage', () => {
    expect(loadSave(new MemoryStorage())).toEqual(DEFAULTS);
  });

  it('returns defaults for null / undefined-ish storage params', () => {
    expect(loadSave(null)).toEqual(DEFAULTS);
    // An object missing the Storage methods is treated as no storage.
    expect(loadSave({} as unknown as Storage)).toEqual(DEFAULTS);
  });

  it('returns defaults when the platform default storage is unavailable', () => {
    // Under Node (vitest node environment) there is no localStorage; the
    // call must not throw and must yield defaults.
    expect(loadSave()).toEqual(DEFAULTS);
  });

  it('falls back to defaults on invalid JSON', () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_KEY, '{{{not json');
    expect(loadSave(storage)).toEqual(DEFAULTS);
  });

  it('falls back to defaults when the payload is not an object', () => {
    for (const raw of ['42', '"text"', 'null', '[]', 'true']) {
      const storage = new MemoryStorage();
      storage.setItem(SAVE_KEY, raw);
      expect(loadSave(storage)).toEqual(DEFAULTS);
    }
  });

  it('falls back per field for invalid field values', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      SAVE_KEY,
      JSON.stringify({
        highScore: '12',
        bestDistance: null,
        runs: true,
        muted: 'yes',
        lastSector: {},
      }),
    );
    expect(loadSave(storage)).toEqual(DEFAULTS);
  });

  it('survives a throwing storage', () => {
    expect(loadSave(new ThrowingStorage())).toEqual(DEFAULTS);
  });

  it('sanitizes and clamps valid-but-wild numbers', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      SAVE_KEY,
      JSON.stringify({
        highScore: 10.9,
        bestDistance: -5,
        runs: 1e400, // parses to Infinity
        muted: true,
        lastSector: 1e30,
      }),
    );
    expect(loadSave(storage)).toEqual({
      highScore: 10,
      bestDistance: 0,
      runs: 0, // Infinity is not finite -> default
      muted: true,
      lastSector: Number.MAX_SAFE_INTEGER,
    });
  });
});

describe('saveProgress', () => {
  it('roundtrips through storage', () => {
    const storage = new MemoryStorage();
    const saved = saveProgress({ highScore: 42, muted: true, runs: 3 }, storage);
    expect(saved).toEqual({ ...DEFAULTS, highScore: 42, muted: true, runs: 3 });

    const raw = storage.getItem(SAVE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw as string)).toEqual(saved);
    expect(loadSave(storage)).toEqual(saved);
  });

  it('merges over the existing save, keeping untouched fields', () => {
    const storage = new MemoryStorage();
    saveProgress({ highScore: 5, muted: true }, storage);
    const merged = saveProgress({ runs: 1 }, storage);
    expect(merged).toEqual({ ...DEFAULTS, highScore: 5, muted: true, runs: 1 });
  });

  it('ignores unknown patch keys', () => {
    const storage = new MemoryStorage();
    const patch = { runs: 2, bogus: 'nope' } as unknown as Partial<SaveData>;
    const merged = saveProgress(patch, storage);
    expect(merged).toEqual({ ...DEFAULTS, runs: 2 });
    const raw = storage.getItem(SAVE_KEY) as string;
    expect(Object.keys(JSON.parse(raw))).not.toContain('bogus');
  });

  it('sanitizes patch values and skips invalid ones', () => {
    const storage = new MemoryStorage();
    saveProgress({ highScore: 7, muted: true }, storage);
    const merged = saveProgress(
      {
        highScore: 9.9, // floored -> 9
        lastSector: -3, // clamped -> 0
        muted: 'loud' as unknown as boolean, // invalid -> keeps current
      },
      storage,
    );
    expect(merged).toEqual({ ...DEFAULTS, highScore: 9, muted: true });
  });

  it('returns the merged save even when persistence throws', () => {
    const merged = saveProgress({ highScore: 11 }, new ThrowingStorage());
    expect(merged).toEqual({ ...DEFAULTS, highScore: 11 });
  });

  it('works without any storage (returns merged defaults)', () => {
    expect(saveProgress({ runs: 1 }, null)).toEqual({ ...DEFAULTS, runs: 1 });
  });
});

describe('resetSave', () => {
  it('writes defaults back and returns them', () => {
    const storage = new MemoryStorage();
    saveProgress({ highScore: 99, runs: 4 }, storage);

    const reset = resetSave(storage);
    expect(reset).toEqual(DEFAULTS);
    expect(loadSave(storage)).toEqual(DEFAULTS);
    expect(JSON.parse(storage.getItem(SAVE_KEY) as string)).toEqual(DEFAULTS);
  });

  it('does not throw with null or throwing storage', () => {
    expect(resetSave(null)).toEqual(DEFAULTS);
    expect(resetSave(new ThrowingStorage())).toEqual(DEFAULTS);
  });
});