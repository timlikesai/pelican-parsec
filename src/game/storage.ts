/**
 * Persistent save data for Pelican Parsec.
 *
 * Every read/write goes through try/catch and never throws: storage can be
 * absent (SSR), blocked (privacy mode), or full (quota exceeded). Invalid or
 * missing fields fall back to per-field defaults, so a corrupted save can
 * never crash the game.
 */

export interface SaveData {
  /** Highest score achieved in a single run. */
  highScore: number;
  /** Farthest distance reached (same units as the in-game distance meter). */
  bestDistance: number;
  /** Total number of runs started. */
  runs: number;
  /** Whether audio is muted. */
  muted: boolean;
  /** Highest sector index reached. */
  lastSector: number;
}

export const SAVE_KEY = 'pelican-parsec-save-v1';

const DEFAULT_SAVE: SaveData = {
  highScore: 0,
  bestDistance: 0,
  runs: 0,
  muted: false,
  lastSector: 0,
};

function freshDefaults(): SaveData {
  return { ...DEFAULT_SAVE };
}

/** Safe access to globalThis.localStorage (absent under Node/SSR, and can
 *  throw a SecurityError in Safari private mode). Never throws. */
function getDefaultStorage(): Storage | null {
  // Avoid touching Node's experimental localStorage (and any SSR globals).
  if (typeof window === 'undefined') return null;
  try {
    const candidate = window.localStorage;
    if (
      candidate &&
      typeof candidate.getItem === 'function' &&
      typeof candidate.setItem === 'function' &&
      typeof candidate.removeItem === 'function'
    ) {
      return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Resolve the storage to use. `undefined` means "use the platform default";
 * an explicit `null` (or an object missing the required methods) means "no
 * storage" so callers fall back to defaults.
 */
function resolveStorage(storage?: Storage | null): Storage | null {
  if (storage === undefined) return getDefaultStorage();
  if (storage === null) return null;
  if (
    typeof storage.getItem !== 'function' ||
    typeof storage.setItem !== 'function' ||
    typeof storage.removeItem !== 'function'
  ) {
    return null;
  }
  return storage;
}

/**
 * Sanitize a raw value that must be a finite non-negative integer.
 * Returns null when the value is invalid (not a number, NaN/Infinity),
 * letting the caller apply its own fallback.
 */
function coerceInteger(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const floored = Math.floor(value);
  if (floored < 0) return 0;
  return Math.min(floored, Number.MAX_SAFE_INTEGER);
}

function coerceBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

/** Sanitize an unknown parsed-JSON value into a SaveData, per field. */
function sanitizeSave(parsed: unknown): SaveData {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return freshDefaults();
  }
  const record = parsed as Record<string, unknown>;
  const result = freshDefaults();

  const highScore = coerceInteger(record.highScore);
  if (highScore !== null) result.highScore = highScore;
  const bestDistance = coerceInteger(record.bestDistance);
  if (bestDistance !== null) result.bestDistance = bestDistance;
  const runs = coerceInteger(record.runs);
  if (runs !== null) result.runs = runs;
  const lastSector = coerceInteger(record.lastSector);
  if (lastSector !== null) result.lastSector = lastSector;
  const muted = coerceBoolean(record.muted);
  if (muted !== null) result.muted = muted;

  return result;
}

/**
 * Load the save from storage (platform default when none is given).
 * Returns defaults when storage is missing, the JSON is invalid, or the
 * payload is not an object. Individual invalid fields fall back to defaults.
 */
export function loadSave(storage?: Storage | null): SaveData {
  const store = resolveStorage(storage);
  if (!store) return freshDefaults();

  let raw: string | null;
  try {
    raw = store.getItem(SAVE_KEY);
  } catch {
    return freshDefaults();
  }
  if (raw === null || raw === undefined) return freshDefaults();

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return freshDefaults();
  }
  return sanitizeSave(parsed);
}

/**
 * Merge a patch into the current sanitized save and persist the result.
 * Only known SaveData fields are considered; unknown keys are ignored and
 * invalid patch values are skipped (the current value is kept). Returns the
 * merged save even when persistence fails.
 */
export function saveProgress(
  patch: Partial<SaveData>,
  storage?: Storage | null,
): SaveData {
  const merged = loadSave(storage);

  if (patch && typeof patch === 'object') {
    const highScore = coerceInteger(patch.highScore);
    if (highScore !== null) merged.highScore = highScore;
    const bestDistance = coerceInteger(patch.bestDistance);
    if (bestDistance !== null) merged.bestDistance = bestDistance;
    const runs = coerceInteger(patch.runs);
    if (runs !== null) merged.runs = runs;
    const lastSector = coerceInteger(patch.lastSector);
    if (lastSector !== null) merged.lastSector = lastSector;
    const muted = coerceBoolean(patch.muted);
    if (muted !== null) merged.muted = muted;
  }

  const store = resolveStorage(storage);
  if (store) {
    try {
      store.setItem(SAVE_KEY, JSON.stringify(merged));
    } catch {
      // Quota exceeded or storage revoked — still return the merged save.
    }
  }
  return merged;
}

/**
 * Reset the save: writes the default values back to storage (best effort)
 * and returns them.
 */
export function resetSave(storage?: Storage | null): SaveData {
  const defaults = freshDefaults();
  const store = resolveStorage(storage);
  if (store) {
    try {
      store.setItem(SAVE_KEY, JSON.stringify(defaults));
    } catch {
      // Best effort — defaults are returned regardless.
    }
  }
  return defaults;
}