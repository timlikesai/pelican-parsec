/** Tiny deterministic PRNG helpers. No allocations in the hot path. */
export interface RngHolder {
  rngState: number;
}

export function normalizeSeed(seed: number): number {
  if (!Number.isFinite(seed)) return 0x9e3779b9;
  return (Math.floor(seed) >>> 0) || 0x9e3779b9;
}

/** Mulberry32 step: returns a float in [0, 1) and mutates holder.rngState. */
export function rngNext(holder: RngHolder): number {
  const t = (holder.rngState = (holder.rngState + 0x6d2b79f5) >>> 0);
  let x = Math.imul(t ^ (t >>> 15), t | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
}

export function rngRange(holder: RngHolder, min: number, max: number): number {
  return min + (max - min) * rngNext(holder);
}

export function rngInt(holder: RngHolder, min: number, maxInclusive: number): number {
  return Math.floor(rngRange(holder, min, maxInclusive + 1));
}
