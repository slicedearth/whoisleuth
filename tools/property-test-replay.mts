export const MIN_FAST_CHECK_SEED = -0x8000_0000;
export const MAX_FAST_CHECK_SEED = 0x7fff_ffff;

export function isFastCheckSeed(seed: unknown): seed is number {
  return typeof seed === 'number' && Number.isInteger(seed)
    && seed >= MIN_FAST_CHECK_SEED && seed <= MAX_FAST_CHECK_SEED;
}

export function isFastCheckPath(path: unknown): path is string {
  // Bound the individual offsets too: replay advances the generator to them.
  return typeof path === 'string' && path.length <= 200 && /^\d{1,7}(?::\d{1,7}){0,63}$/u.test(path);
}
