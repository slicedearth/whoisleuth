import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
} from 'node:fs';
import { createConnection } from 'node:net';
import path from 'node:path';
import { isWindowsPipePath } from '../lib/bounded-file.mts';
import { normalizeExplicitIsoTimestamp } from '../packages/evidence/observation.mts';

export type MaintainerJsonRecord = Record<string, unknown>;

/** Root editor preferences do not define runtime schemas or application inputs. */
export function isOptionalEditorConfiguration(relative: string): boolean {
  return /^(?:\.editorconfig|\.prettierignore|\.prettierrc(?:\.(?:json|json5|ya?ml|toml|[cm]?js|ts))?|prettier\.config\.[cm]?[jt]s)$/u.test(relative);
}

const UNSAFE_TEXT_RE = /[\u0000-\u001f\u007f-\u009f]|\p{Default_Ignorable_Code_Point}/u;
const UNSAFE_TEXT_GLOBAL_RE = /[\u0000-\u001f\u007f-\u009f]|\p{Default_Ignorable_Code_Point}/gu;

export function hasMaintainerUnsafeCharacters(value: unknown): boolean {
  return typeof value === 'string' && UNSAFE_TEXT_RE.test(value);
}

export function optionalJsonRecord(value: unknown): MaintainerJsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as MaintainerJsonRecord
    : null;
}

export function jsonRecordOrEmpty(value: unknown): MaintainerJsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as MaintainerJsonRecord
    : {};
}

export function requireJsonRecord(value: unknown, label: string): MaintainerJsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} must be a JSON object.`);
  }
  return value as MaintainerJsonRecord;
}

export function exactObjectKeys(value: MaintainerJsonRecord, allowed: ReadonlySet<string>, label: string): void {
  const unknown = Object.keys(value).filter((key) => !allowed.has(key));
  if (unknown.length) throw new TypeError(`${label} contains unsupported fields: ${unknown.sort().join(', ')}.`);
}

export function boundedControlFreeText(value: unknown, label: string, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum || hasMaintainerUnsafeCharacters(value)) {
    throw new TypeError(`${label} must be control-free text no longer than ${maximum} characters.`);
  }
  return value.trim();
}

export function boundedUnpaddedText(value: unknown, label: string, maximum = 240): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maximum || value.trim() !== value) {
    throw new TypeError(`${label} must be a non-empty bounded string.`);
  }
  return value;
}

export function canonicalControlFreeTimestamp(value: unknown, label: string): string {
  const normalized = normalizeExplicitIsoTimestamp(boundedControlFreeText(value, label, 64));
  if (!normalized) throw new TypeError(`${label} must be a valid timestamp with an explicit timezone.`);
  return normalized;
}

export function canonicalObservationReviewTimestamps(
  observedValue: unknown,
  reviewedValue: unknown,
): Readonly<{ observedAt: string; reviewedAt: string }> {
  const observedAt = canonicalControlFreeTimestamp(observedValue, 'Observation time');
  const reviewedAt = canonicalControlFreeTimestamp(reviewedValue, 'Review time');
  if (Date.parse(observedAt) > Date.parse(reviewedAt)) {
    throw new TypeError('Observation time must not follow review time.');
  }
  return Object.freeze({ observedAt, reviewedAt });
}

export function sanitizedMaintainerText(value: unknown, fallback: string, maximum: number): string {
  const text = typeof value === 'string'
    ? value.replace(UNSAFE_TEXT_GLOBAL_RE, ' ').replace(/\s+/gu, ' ').trim()
    : '';
  return (text || fallback).slice(0, maximum);
}

export function boundedNonNegativeInteger(value: unknown, label: string, maximum: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > maximum) {
    throw new TypeError(`${label} must be an integer from 0 to ${maximum}.`);
  }
  return value as number;
}

export function boundedPositiveInteger(value: unknown, label: string, maximum: number): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > maximum) {
    throw new TypeError(`${label} must be between 1 and ${maximum}.`);
  }
  return Number(value);
}

export function boundedPositiveTimeout(value: unknown, fallback: number, maximum: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback;
}

export function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function boundedSafeRelativePath(value: unknown, label: string, maximum = 512): string {
  if (typeof value !== 'string'
    || value.length < 1
    || value.length > maximum
    || value.trim() !== value
    || value.includes('\\')
    || hasMaintainerUnsafeCharacters(value)
    || path.posix.isAbsolute(value)
    || path.win32.isAbsolute(value)
    || path.posix.normalize(value) !== value
    || value.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new TypeError(`${label} must be a bounded safe relative path.`);
  }
  return value;
}

export function pathIsWithin(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative.length > 0
    && relative !== '..'
    && !relative.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relative);
}

/** Windows batch launchers need a shell. Run the bundled npm CLI with the same Node instead. */
export function npmInvocation(
  args: readonly string[], platform = process.platform, node = process.execPath,
): [executable: string, args: string[]] {
  if (platform !== 'win32') return ['npm', [...args]];
  const cli = path.win32.join(path.win32.dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  return [node, [cli, ...args]];
}

/** Resolve the published command, not the dependency's internal file layout. */
export function dependencyCruiserExecutable(repositoryRoot: string): string {
  const packageRoot = path.join(repositoryRoot, 'node_modules', 'dependency-cruiser');
  const manifest = requireJsonRecord(JSON.parse(readBoundedStableRegularFileSync(
    path.join(packageRoot, 'package.json'), 256 * 1024, 'Dependency analyser manifest',
  ).toString('utf8')), 'Dependency analyser manifest');
  const commands = requireJsonRecord(manifest.bin, 'Dependency analyser commands');
  return path.join(packageRoot, boundedSafeRelativePath(commands.depcruise, 'Dependency analyser command'));
}

export async function localPortIsFree(port: number, timeoutMs = 1_000): Promise<boolean> {
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new TypeError('Local port must be an integer from 1 through 65535.');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
    throw new TypeError('Local port status timeout must be an integer from 1 through 30000 milliseconds.');
  }
  return await new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`Port ${port} status check timed out.`));
    }, timeoutMs);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(false);
    });
    socket.once('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      socket.destroy();
      if (error.code === 'ECONNREFUSED') resolve(true);
      else reject(error);
    });
  });
}

export function readBoundedStableRegularFileSync(
  filename: string,
  maximumBytes: number,
  label: string,
  minimumBytes = 1,
): Buffer {
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 0
    || !Number.isSafeInteger(minimumBytes) || minimumBytes < 0 || minimumBytes > maximumBytes) {
    throw new TypeError(`${label} byte limits are invalid.`);
  }
  if (isWindowsPipePath(filename)) throw new TypeError(`${label} must be a regular file.`);
  const noFollow = typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0;
  // Where no-follow open is unavailable, admit a regular final component
  // and bind it to the opened descriptor before reading any bytes.
  const admitted = noFollow ? null : lstatSync(filename, { bigint: true });
  if (admitted?.isSymbolicLink()) throw new TypeError(`${label} must not be a symbolic link.`);
  if (admitted && !admitted.isFile()) throw new TypeError(`${label} must be a regular file.`);
  const descriptor = openSync(filename, constants.O_RDONLY | constants.O_NONBLOCK | noFollow);
  try {
    const before = fstatSync(descriptor, { bigint: true });
    if (admitted && (admitted.dev !== before.dev || admitted.ino !== before.ino)) {
      throw new TypeError(`${label} changed before it could be read.`);
    }
    if (!before.isFile() || before.size < minimumBytes || before.size > maximumBytes) {
      throw new TypeError(`${label} must be a regular file within its byte limits.`);
    }
    const bytes = Buffer.allocUnsafe(Number(before.size) + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(descriptor, bytes, offset, bytes.length - offset, null);
      if (count === 0) break;
      offset += count;
    }
    const after = fstatSync(descriptor, { bigint: true });
    if (offset > maximumBytes
      || BigInt(offset) !== before.size
      || after.size !== before.size
      || after.dev !== before.dev
      || after.ino !== before.ino
      || after.mtimeNs !== before.mtimeNs
      || after.ctimeNs !== before.ctimeNs) {
      throw new TypeError(`${label} changed while it was being read.`);
    }
    return Buffer.from(bytes.subarray(0, offset));
  } finally {
    closeSync(descriptor);
  }
}

export function medianOneDecimal(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Number((((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2).toFixed(1))
    : sorted[middle] as number;
}

export function requiredOptionValue(args: readonly string[], name: string): string {
  const index = args.indexOf(name);
  if (index < 0 || !args[index + 1]) throw new TypeError(`${name} requires a value.`);
  if (args.indexOf(name, index + 1) >= 0) throw new TypeError(`${name} may be supplied only once.`);
  return args[index + 1] as string;
}

export function fixedRatio(numerator: number, denominator: number): number | null {
  return denominator > 0 ? Number((numerator / denominator).toFixed(4)) : null;
}

export function sha256Bytes(value: Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

export function sha256Text(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}
