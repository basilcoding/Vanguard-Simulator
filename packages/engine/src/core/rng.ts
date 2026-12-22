import type { GameState } from '@vanguard/schema';

/**
 * Deterministic mulberry32 PRNG step.
 * Math.random and Date.now are lint-banned in packages/engine.
 */
export function mulberry32Next(seed: number): { nextState: number; value: number } {
  let t = (seed + 0x6d2b79f5) | 0;
  const nextState = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { nextState, value };
}

export function nextRandomInt(state: GameState, maxExclusive: number): number {
  if (maxExclusive <= 0) return 0;
  const { nextState, value } = mulberry32Next(state.rngState);
  state.rngState = nextState;
  return Math.floor(value * maxExclusive);
}

/**
 * @rule 7.5 @rule 7.12
 * Fisher-Yates shuffle driven exclusively by GameState.rngState.
 */
export function shuffleInPlace<T>(state: GameState, items: T[]): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = nextRandomInt(state, i + 1);
    const tmp = items[i]!;
    items[i] = items[j]!;
    items[j] = tmp;
  }
}
