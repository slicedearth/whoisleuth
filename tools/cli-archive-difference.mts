import { MAX_CLI_PACKAGE_PACKED_BYTES, MAX_CLI_PACKAGE_PROCESSING_ITEMS } from './cli-package-contract.mts';
import { boundedTarPayload } from './published-cli-check.mts';

// Diagnostic only. Inspect regular package files in memory, never extract,
// follow links, print paths or substitute a comparison for digest checks.
function entries(tar: Buffer) {
  const block = 512;
  const files = new Map<string, { mode: number; data: Buffer; metadata: Buffer }>();
  for (let offset = 0; offset + block <= tar.length;) {
    const header = tar.subarray(offset, offset + block);
    if (header.every(byte => byte === 0)) {
      return files.size && tar.length % block === 0 && offset + 2 * block <= tar.length
        && tar.subarray(offset).every(byte => byte === 0) ? files : null;
    }
    if (files.size >= MAX_CLI_PACKAGE_PROCESSING_ITEMS || header[156] !== 48 && header[156] !== 0) return null;
    const field = (start: number, end: number) => header.toString('latin1', start, end).split('\0', 1)[0]!;
    const name = field(345, 500) + '/' + field(0, 100);
    const octal = (start: number, end: number) => {
      const text = field(start, end).trim();
      return /^[0-7]+$/u.test(text) ? Number.parseInt(text, 8) : NaN;
    };
    const size = octal(124, 136), mode = octal(100, 108);
    const metadata = Buffer.from(header);
    metadata.fill(32, 148, 156);
    if (metadata.reduce((sum, byte) => sum + byte, 0) !== octal(148, 156)
      || !Number.isSafeInteger(size) || !Number.isSafeInteger(mode) || files.has(name)) return null;
    // Size and permissions already have their own comparisons.
    metadata.fill(0, 100, 108).fill(0, 124, 136);
    offset += block;
    const end = offset + size;
    const next = offset + Math.ceil(size / block) * block;
    if (next > tar.length || tar.subarray(end, next).some(byte => byte !== 0)) return null;
    files.set(name, { mode, data: tar.subarray(offset, end), metadata });
    offset = next;
  }
  return null;
}

export function cliArchiveDifference(producer: Buffer, native: Buffer): string {
  const unavailable = 'entry comparison unavailable';
  if (producer.length > MAX_CLI_PACKAGE_PACKED_BYTES || native.length > MAX_CLI_PACKAGE_PACKED_BYTES) return unavailable;
  if (producer.equals(native)) return 'identical archives';
  let left, right;
  try {
    left = boundedTarPayload(producer, 'Producer');
    right = boundedTarPayload(native, 'Native');
  } catch { return unavailable; }
  if (left.equals(right)) return 'identical tar payload; gzip envelope differs';
  const before = entries(left), after = entries(right);
  if (!before || !after) return unavailable;
  let common = 0, content = 0, permissions = 0, metadata = 0, reordered = false;
  const order = [...after.keys()].filter(key => before.has(key));
  for (const [key, file] of before) {
    const other = after.get(key);
    if (!other) continue;
    if (order[common++] !== key) reordered = true;
    if (!file.data.equals(other.data)) content++;
    if (file.mode !== other.mode) permissions++;
    if (!file.metadata.equals(other.metadata)) metadata++;
  }
  return `native only: ${after.size - common}, producer only: ${before.size - common}, content: ${content}, permissions: ${permissions}, other headers: ${metadata}, reordered: ${reordered}, tar bytes: ${left.length} → ${right.length}`;
}
