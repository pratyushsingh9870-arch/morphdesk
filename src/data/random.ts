/**
 * Seeded Mulberry32 pseudo-random number generator.
 * Ensures identical seeds produce identical sequences across runs and environments.
 */

export interface SeededRng {
  /** Returns a float in [0, 1). */
  next(): number
  /** Returns a float in [min, max). */
  float(min: number, max: number): number
  /** Returns an integer in [min, max] inclusive. */
  int(min: number, max: number): number
  /** Returns a deterministic element from a non-empty array. */
  pick<T>(items: readonly T[]): T
  /** Returns true with the given probability in [0, 1]. */
  chance(probability: number): boolean
}

/**
 * Low-level Mulberry32 generator returning a 32-bit uniform float in [0, 1).
 * Uses unsigned 32-bit arithmetic so behavior is identical across JS engines.
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Creates a convenience RNG wrapper backed by Mulberry32.
 */
export function createRng(seed: number): SeededRng {
  const next = mulberry32(seed)

  return {
    next,
    float(min: number, max: number): number {
      return min + next() * (max - min)
    },
    int(min: number, max: number): number {
      return Math.floor(min + next() * (max - min + 1))
    },
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) {
        throw new Error('Cannot pick from an empty array')
      }
      return items[Math.floor(next() * items.length)]
    },
    chance(probability: number): boolean {
      return next() < probability
    },
  }
}
