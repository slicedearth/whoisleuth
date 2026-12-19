import { assertLocalStoragePath, isPrivateStorage } from './private-storage.mts';
import { randomUUID } from 'node:crypto';
import { closeSync, constants, lstatSync, openSync, readSync, realpathSync, type Stats } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { HOSTED_SOURCE_IDS, MAX_RETAINED_SOURCE_EDITION_BYTES, REVIEW_SOURCE_IDS } from '../../packages/contracts/retained-source-edition.mts';
import { decodeBoundedUtf8 } from '../bounded-file.mts';
import { MAX_EDITION_STATE_BYTES, SOURCE_CONTROL_BYTES } from '../retained-source-channel.mts';
import { MAX_ENVELOPE_BYTES } from '../scheduled-monitor-crypto.mts';
import { isScheduledMonitorNamespace } from '../scheduled-monitor-repository.mts';
import { InvalidVersionedTextEntry, type ConditionalVersionedTextReader, type VersionedTextStore } from '../versioned-text-store.mts';

export const PORTABLE_OPERATION_DIRECTORY_ENV = 'WHOISLEUTH_OPERATION_STATE_DIRECTORY';
export const PORTABLE_OPERATION_STATE_FILE = 'operation-state.sqlite3';
const APPLICATION_ID = 0x574f5053; // WOPS
const FORMAT_VERSION = 1;
const PAGE_BYTES = 4096;
const MAX_DATABASE_BYTES = 128 * 1024 * 1024;
const SQLITE_BUSY = 5;
const SQLITE_READONLY_ROLLBACK = 776;
const SQLITE_LOCK_WAIT_MS = 50;
const LOCK_RETRY_INTERVAL_MS = 10;
const MAX_MONITOR_NAMESPACES = 4;
const VERSION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const SOURCE_KEYS = new Map<string, number>(HOSTED_SOURCE_IDS.flatMap(source => [
  [`control/${source}`, SOURCE_CONTROL_BYTES], [`attempt/${source}`, 64],
  [`state/${source}`, MAX_EDITION_STATE_BYTES], [`candidate/${source}`, MAX_RETAINED_SOURCE_EDITION_BYTES],
] as const));
for (const source of REVIEW_SOURCE_IDS) SOURCE_KEYS.set(`staged/${source}`, MAX_RETAINED_SOURCE_EDITION_BYTES);
const TABLE = 'CREATE TABLE entries (family TEXT NOT NULL, key TEXT NOT NULL, version TEXT NOT NULL, value BLOB NOT NULL, PRIMARY KEY (family, key)) STRICT, WITHOUT ROWID';
type Family = 'monitor' | 'sources';
type DatabaseMode = 'read' | 'write' | 'read-without-recovery';

/**
 * A strictly read-only reader found an interrupted write. Only a normal
 * runtime read or write may recover it; nothing was changed.
 */
export class PortableOperationRecoveryRequired extends Error {
  constructor() {
    super('The operation state has an interrupted write that needs normal runtime recovery. No data was changed.');
    this.name = 'PortableOperationRecoveryRequired';
  }
}

export type PortableOperationSnapshotReader = Readonly<{
  /**
   * Reads up to the family's admitted slots in one read transaction, without
   * the writable recovery fallback. An interrupted write throws
   * PortableOperationRecoveryRequired rather than being recovered.
   */
  readSnapshotWithoutRecovery(keys: readonly string[], options?: Readonly<{ signal?: AbortSignal }>):
    Promise<ReadonlyMap<string, Readonly<{ value: string | null; version: string | null }>>>;
}>;

export function portableOperationDirectory(env: Record<string, unknown> = process.env): string | null {
  const value = env[PORTABLE_OPERATION_DIRECTORY_ENV];
  return typeof value === 'string' && value.length <= 1024 && path.isAbsolute(value)
    && !/[\u0000-\u001f\u007f]/u.test(value) ? value : null;
}

async function requirePrivate(filename: string, stat: Stats) {
  if (!await isPrivateStorage(filename, stat)) {
    throw new Error('The operation state directory and files must be private to the runtime user.');
  }
}

async function databasePath(directory: string) {
  if (!portableOperationDirectory({ [PORTABLE_OPERATION_DIRECTORY_ENV]: directory })) throw new Error('Select an absolute operation state directory.');
  // Resolve ancestor links such as the platform temporary directory, but not a
  // symlink in place of the operator-selected directory or database file.
  assertLocalStoragePath(directory);
  const selected = path.resolve(directory);
  const canonical = path.join(realpathSync(path.dirname(selected)), path.basename(selected));
  const checkout = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
  const relative = path.relative(checkout, canonical);
  if (relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`))) {
    throw new Error('Keep operation state outside the application checkout and served files.');
  }
  const stat = lstatSync(canonical);
  if (!stat.isDirectory()) throw new Error('Select a private operation state directory, not a symbolic link.');
  await requirePrivate(selected, stat);
  return path.join(canonical, PORTABLE_OPERATION_STATE_FILE);
}

async function checkFile(filename: string, maximumBytes: number) {
  const stat = lstatSync(filename);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > maximumBytes) throw new InvalidVersionedTextEntry();
  await requirePrivate(filename, stat);
}

async function checkFormat(filename: string) {
  await checkFile(filename, MAX_DATABASE_BYTES);
  // Check before opening SQLite in write mode, so an unknown file is not
  // opened for recovery or silently adopted as the operations database.
  const handle = openSync(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const header = Buffer.alloc(100);
    if (readSync(handle, header) !== header.length || header.subarray(0, 16).toString('latin1') !== 'SQLite format 3\0'
      || header.readUInt16BE(16) !== PAGE_BYTES || header[18] !== 1 || header[19] !== 1
      || header.readUInt32BE(68) !== APPLICATION_ID || header.readUInt32BE(60) !== FORMAT_VERSION) {
      throw new InvalidVersionedTextEntry('The operation state format is not supported. No data was changed.');
    }
  } finally { closeSync(handle); }
  try { await checkFile(`${filename}-journal`, 2 * MAX_DATABASE_BYTES); }
  catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error; }
}

export async function initialisePortableOperationState(directory: string): Promise<void> {
  const { DatabaseSync } = await import('node:sqlite');
  const filename = await databasePath(directory);
  // An interrupted initialisation leaves a file for deliberate recovery, not
  // an invitation to overwrite an existing database on the next start.
  closeSync(openSync(filename, constants.O_CREAT | constants.O_EXCL | constants.O_RDWR | constants.O_NOFOLLOW, 0o600));
  await checkFile(filename, MAX_DATABASE_BYTES);
  const database = new DatabaseSync(filename, { allowExtension: false, defensive: true });
  try {
    database.exec(`PRAGMA page_size=${PAGE_BYTES}; PRAGMA journal_mode=DELETE; BEGIN IMMEDIATE;
      PRAGMA application_id=${APPLICATION_ID}; PRAGMA user_version=${FORMAT_VERSION}; ${TABLE}; COMMIT;`);
  } finally { database.close(); }
}

export async function portableOperationStatePresent(directory: string): Promise<boolean> {
  try { await checkFormat(await databasePath(directory)); return true; } catch { return false; }
}

function entryLimit(family: Family, key: string) {
  const maximum = family === 'monitor'
    ? (isScheduledMonitorNamespace(key) ? MAX_ENVELOPE_BYTES : undefined)
    : SOURCE_KEYS.get(key);
  if (!maximum) throw new TypeError('The operation state key is not admitted.');
  return maximum;
}

function sqliteErrorCode(error: unknown): number | undefined {
  return error instanceof Error && 'code' in error && error.code === 'ERR_SQLITE_ERROR'
    && 'errcode' in error && typeof error.errcode === 'number' ? error.errcode : undefined;
}

export function createPortableOperationStore(directory: string, family: Family): VersionedTextStore & ConditionalVersionedTextReader & PortableOperationSnapshotReader {
  async function withDatabase<Result>(mode: DatabaseMode, signal: AbortSignal | undefined, operation: (database: DatabaseSync) => Result): Promise<Result> {
    const write = mode === 'write';
    signal?.throwIfAborted();
    const { DatabaseSync } = await import('node:sqlite');
    let writeAcquired = false;
    async function access(readOnly: boolean): Promise<Result> {
      signal?.throwIfAborted();
      const filename = await databasePath(directory);
      await checkFormat(filename);
      signal?.throwIfAborted();
      const database = new DatabaseSync(filename, {
        readOnly, allowExtension: false, defensive: true, timeout: 0,
      });
      try {
        database.exec('PRAGMA trusted_schema=OFF; PRAGMA cache_size=-4096;');
        const schema = database.prepare('SELECT sql FROM sqlite_schema LIMIT 2').all();
        if (schema.length !== 1 || schema[0]?.sql !== TABLE) throw new InvalidVersionedTextEntry();
        if (write) database.exec(`PRAGMA synchronous=FULL; PRAGMA max_page_count=${MAX_DATABASE_BYTES / PAGE_BYTES};`);
        else if (!readOnly) database.exec('PRAGMA query_only=ON;');
        signal?.throwIfAborted();
        if (!write) return operation(database);
        // In rollback-journal mode even a reader can block a commit. Acquire
        // the exclusive lock before the CAS so neither the mutation nor its
        // commit needs to wait for a competing connection.
        database.exec('BEGIN EXCLUSIVE');
        writeAcquired = true;
        const result = operation(database);
        database.exec('COMMIT');
        return result;
      } finally { database.close(); }
    }

    async function accessRead(): Promise<Result> {
      try { return await access(true); }
      catch (error) {
        if (sqliteErrorCode(error) !== SQLITE_READONLY_ROLLBACK) throw error;
        // A strictly read-only caller reports the hot journal instead of recovering it.
        if (mode === 'read-without-recovery') throw new PortableOperationRecoveryRequired();
        // Recheck admission and allow only SQLite's recovery. The fallback
        // connection is query-only before it is used to read an entry.
        return access(false);
      }
    }
    // Wait without holding the request event loop or a SQLite handle. Once a
    // write transaction begins, no error can cause the mutation to be retried.
    const deadline = performance.now() + SQLITE_LOCK_WAIT_MS;
    for (;;) {
      try { return await (write ? access(false) : accessRead()); }
      catch (error) {
        const remaining = deadline - performance.now();
        if (writeAcquired || sqliteErrorCode(error) !== SQLITE_BUSY || remaining <= 0) throw error;
        try { await delay(Math.min(LOCK_RETRY_INTERVAL_MS, remaining), undefined, { signal }); }
        catch (aborted) { signal?.throwIfAborted(); throw aborted; }
        signal?.throwIfAborted();
        if (performance.now() >= deadline) throw error;
      }
    }
  }

  function readEntry(database: DatabaseSync, key: string, maximum: number, unchangedVersion: string | null) {
    // Keep oversized values and unchanged bytes inside SQLite; return only
    // their bounded metadata until the same statement admits the payload.
    const row = database.prepare(`SELECT version, length(value) AS bytes,
      CASE WHEN length(value) BETWEEN 1 AND ? AND version IS NOT ? THEN value END AS value
      FROM entries WHERE family = ? AND key = ?`).get(maximum, unchangedVersion, family, key);
    if (!row) return { value: null, version: null };
    if (typeof row.version !== 'string' || !VERSION.test(row.version) || typeof row.bytes !== 'number'
      || row.bytes < 1 || row.bytes > maximum) throw new InvalidVersionedTextEntry();
    if (row.version === unchangedVersion) return 'unchanged' as const;
    if (!(row.value instanceof Uint8Array)) throw new InvalidVersionedTextEntry();
    try { return { value: decodeBoundedUtf8(row.value, 'Operation state'), version: row.version }; }
    catch { throw new InvalidVersionedTextEntry(); }
  }

  async function read(key: string, signal?: AbortSignal, unchangedVersion: string | null = null) {
    const maximum = entryLimit(family, key);
    return withDatabase('read', signal, database => readEntry(database, key, maximum, unchangedVersion));
  }

  return {
    async read(key, { signal } = {}) {
      const snapshot = await read(key, signal);
      if (snapshot === 'unchanged') throw new InvalidVersionedTextEntry();
      return snapshot;
    },
    readIfChanged(key, version, { signal } = {}) { return read(key, signal, version); },
    async compareAndSet(key, expected, value, { signal } = {}) {
      const maximum = entryLimit(family, key);
      if (typeof value !== 'string' || !value.length || Buffer.byteLength(value, 'utf8') > maximum
        || (expected !== null && !VERSION.test(expected))) throw new InvalidVersionedTextEntry();
      return withDatabase('write', signal, database => {
        const bytes = Buffer.from(value, 'utf8');
        const version = randomUUID();
        // Each write is one SQLite statement, including the slot quota and
        // version check. Concurrent processes cannot both win with one token.
        const result = expected === null ? database.prepare(`INSERT OR IGNORE INTO entries (family, key, version, value)
          SELECT ?, ?, ?, ? WHERE (SELECT count(*) FROM entries WHERE family = ?) < ?`)
          .run(family, key, version, bytes, family, family === 'monitor' ? MAX_MONITOR_NAMESPACES : SOURCE_KEYS.size)
          : database.prepare('UPDATE entries SET version = ?, value = ? WHERE family = ? AND key = ? AND version = ?')
            .run(version, bytes, family, key, expected);
        return result.changes === 1;
      });
    },
    async readSnapshotWithoutRecovery(keys, { signal } = {}) {
      const maximumKeys = family === 'monitor' ? MAX_MONITOR_NAMESPACES : SOURCE_KEYS.size;
      if (!Array.isArray(keys) || !keys.length || keys.length > maximumKeys || new Set(keys).size !== keys.length) {
        throw new TypeError('The operation state keys are not admitted.');
      }
      const limits = keys.map(key => [key, entryLimit(family, key)] as const);
      return withDatabase('read-without-recovery', signal, database => {
        // One read transaction keeps a shared lock across every slot, so the
        // explanation never combines slots from before and after a write.
        database.exec('BEGIN');
        const entries = new Map(limits.map(([key, maximum]) => {
          const entry = readEntry(database, key, maximum, null);
          if (entry === 'unchanged') throw new InvalidVersionedTextEntry();
          return [key, entry] as const;
        }));
        database.exec('COMMIT');
        return entries;
      });
    },
  };
}
