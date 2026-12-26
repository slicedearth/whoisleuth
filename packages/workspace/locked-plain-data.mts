const locked = new WeakSet<object>();

function freeze(value: unknown, earlier: unknown): boolean {
  if (value === null || typeof value !== 'object') return typeof value !== 'function' && typeof value !== 'symbol';
  if (value === earlier) return true;
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return false;
  const parts = value as Record<string, unknown>, before = (earlier !== null && typeof earlier === 'object' ? earlier : {}) as Record<string, unknown>;
  for (const key of Object.keys(parts)) if (!freeze(parts[key], Object.hasOwn(before, key) ? before[key] : undefined)) return false;
  Object.freeze(value);
  return true;
}

/**
 * Freeze a document of plain data with everything inside it, and remember that nothing in it can change. Parts that `earlier`, a
 * document locked before, holds at the same place are left out, so a new version that shares most of them takes very little
 * work. False when something in it is not plain data.
 */
export function lockPlainData(document: object, earlier?: unknown): boolean {
  if (!freeze(document, isLockedData(earlier) ? earlier : undefined)) return false;
  locked.add(document);
  return true;
}

/** Whether this whole document was locked. What was calculated from any part of it then stays right for that part. */
export const isLockedData = (document: unknown): boolean => document !== null && typeof document === 'object' && locked.has(document);
