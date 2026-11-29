import { parseBoundedJsonObject } from '../packages/analysis/bounded-json.mts';
import {
  isAutomaticSourceId, CLI_SOURCE_CACHE_SCHEMA, CLI_SOURCE_CACHE_VERSION, MAX_CLI_SOURCE_CACHE_BYTES,
  type AutomaticSourceId, type RetainedSourceId,
} from '../packages/contracts/retained-source-edition.mts';
import { admitRetainedSourceData, type EditionFile } from '../lib/retained-source-data.mts';

export type SourceCache = Readonly<{ source: AutomaticSourceId; lastAttemptAt: string; current: EditionFile | null }>;

export function writeSourceCache(cache: SourceCache): string {
  return `${JSON.stringify({ schema: CLI_SOURCE_CACHE_SCHEMA, version: CLI_SOURCE_CACHE_VERSION, ...cache })}\n`;
}

export async function readSourceCache(text: string, now: Date, expected?: RetainedSourceId) {
  const value = parseBoundedJsonObject(text, { maximumBytes: MAX_CLI_SOURCE_CACHE_BYTES, label: 'Source edition cache' });
  const { source, lastAttemptAt } = value;
  if (typeof lastAttemptAt !== 'string' || lastAttemptAt.length !== 24 || !Number.isFinite(now.getTime())) {
    throw new TypeError('Unrecognised source edition cache.');
  }
  const attempt = Date.parse(lastAttemptAt);
  if (Object.keys(value).length !== 5 || value.schema !== CLI_SOURCE_CACHE_SCHEMA || value.version !== CLI_SOURCE_CACHE_VERSION
    || !isAutomaticSourceId(source) || (expected !== undefined && source !== expected)
    || !Number.isFinite(attempt) || new Date(attempt).toISOString() !== lastAttemptAt || attempt > now.getTime()
    || !Object.hasOwn(value, 'current')) throw new TypeError('Unrecognised source edition cache.');
  let current: EditionFile | null = null;
  let admitted = null;
  if (value.current !== null) {
    const file = value.current as Partial<EditionFile>;
    if (!file || typeof file !== 'object' || Array.isArray(file) || Object.keys(file).length !== 2
      || typeof file.text !== 'string' || typeof file.digest !== 'string') throw new TypeError('Invalid cached source edition.');
    current = { text: file.text, digest: file.digest };
    const decoded = await admitRetainedSourceData(current, source, now);
    if (decoded.source !== source) throw new TypeError('Cached publisher does not match its edition.');
    admitted = decoded;
  }
  return { cache: { source, lastAttemptAt, current } satisfies SourceCache, admitted, attempt };
}
