/**
 * The same plain data, with the same fields in the same order. Unlike a comparison of their JSON, a value that JSON cannot hold
 * is not equal to null, and nothing is written out. The data must be bounded and without cycles.
 */
export function sameData(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' || Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left), others = Object.keys(right);
  return keys.length === others.length && keys.every((key, index) => key === others[index]
    && sameData((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key]));
}
