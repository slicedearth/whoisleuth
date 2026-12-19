import { assertLocalStoragePath, isPrivateStorage } from './private-storage.mts';
import { DatabaseSync } from 'node:sqlite';
import { lstat, mkdir, open, opendir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { scanDomainFeed, buildDomainFeedReview, normalizeDomainFeedSelection, domainFeedDefinition,
  type DomainFeedSnapshotMetadata, type DomainFeedSelection } from '../../packages/monitoring/domain-feed.mts';
import { safeFetchDetailed } from '../safe-fetch.mts';
import { DOMAIN_FEED_STALE_MS, DOMAIN_FEED_MAX_RESULTS } from './domain-feed-config.mts';
import { normalizeExplicitIsoTimestamp } from '../../packages/evidence/observation.mts';
import { readFeedHistory, retainFeedHistory } from './domain-feed-history.mts';
import { domainFeedSelectionDigest, normalizeDomainFeedCursor, type DomainFeedCursor, type DomainFeedHistoryPage } from '../../packages/monitoring/domain-feed-history.mts';

const DOMAIN_FEED_DATABASE_BYTES = 512 * 1024 * 1024;
const DOMAIN_FEED_CACHE_BYTES = 5 * 1024 * 1024 * 1024;
const DOMAIN_FEED_REFRESH_TIMEOUT_MS = 600_000;
type FeedFetch = (url: string, init: RequestInit) => Promise<Response>;
type FeedCacheStatus = Readonly<{ feedId: string; cached: boolean; metadata: DomainFeedSnapshotMetadata | null; checkedAt: string | null;
  stale: boolean; error: string | null }>;
type CacheMetadata = { snapshot: DomainFeedSnapshotMetadata; checkedAt: string; etag: string | null; modified: string | null };
type FeedFileIdentity = Readonly<{ dev: bigint; ino: bigint }>;

async function createOwnedFeedFile(filename: string): Promise<FeedFileIdentity> {
  const file = await open(filename, 'wx', 0o600);
  try { const identity = await file.stat({ bigint: true }); return { dev: identity.dev, ino: identity.ino }; }
  finally { await file.close(); }
}

async function removeOwnedFeedFile(filename: string, identity: FeedFileIdentity) {
  let current;
  try { current = await lstat(filename, { bigint: true }); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  if (current.isFile() && !current.isSymbolicLink() && current.dev === identity.dev && current.ino === identity.ino) await rm(filename);
}

function cacheFilename(directory: string, feedId: string): string {
  if (!domainFeedDefinition(feedId)) throw new Error('Unknown feed ID.');
  return path.join(directory, `${feedId}.sqlite`);
}

export async function checkDomainFeedDirectory(directory: string) {
  assertLocalStoragePath(directory);
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink() || !await isPrivateStorage(directory, info)) throw new Error('Cache requires an owned private real directory.');
}

async function prepareDomainFeedCache(directory: string) {
  if (process.platform !== 'win32') await mkdir(directory, { recursive: true, mode: 0o700 });
  await checkDomainFeedDirectory(directory);
  let bytes = 0;
  let entries = 0;
  for await (const entry of await opendir(directory)) {
    if (++entries > 32 || !/^(?:service\.lock|[a-z0-9-]+\.sqlite(?:-journal)?|[a-z0-9-]+\.[a-f0-9-]+\.pending\.sqlite)$/u.test(entry.name)) throw new Error('Unexpected cache entry.');
    const file = await lstat(path.join(directory, entry.name));
    if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1 || !await isPrivateStorage(path.join(directory, entry.name), file)) throw new Error('Unexpected cache entry.');
    bytes += file.size;
    if (bytes > DOMAIN_FEED_CACHE_BYTES) throw new Error('Cache disk budget exceeded.');
  }
  return bytes;
}

async function openSnapshot(directory: string, feedId: string, readOnly = true): Promise<DatabaseSync | null> {
  const filename = cacheFilename(directory, feedId);
  await checkDomainFeedDirectory(directory);
  let info;
  try { info = await lstat(filename); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > DOMAIN_FEED_DATABASE_BYTES
    || !await isPrivateStorage(filename, info)) throw new Error('Invalid cache snapshot.');
  const database = new DatabaseSync(filename, { readOnly, allowExtension: false, defensive: true, timeout: 0 });
  try {
    if (![1, 2].includes(Number(database.prepare('PRAGMA user_version').get()?.user_version))) throw new Error('Unsupported cache version.');
    database.exec('PRAGMA trusted_schema=OFF; PRAGMA cache_size=-8192; PRAGMA hard_heap_limit=67108864;');
    if (readOnly) database.exec('PRAGMA query_only=ON;');
    return database;
  } catch (error) { database.close(); throw error; }
}

function readCacheMetadata(database: DatabaseSync, feedId: string): CacheMetadata {
  const row = database.prepare('SELECT value FROM metadata WHERE id = 1 AND length(CAST(value AS BLOB)) <= ?').get(16 * 1024);
  if (typeof row?.value !== 'string' || Buffer.byteLength(row.value) > 16 * 1024) throw new Error('Invalid cache metadata.');
  const result = JSON.parse(row.value) as CacheMetadata;
  if (!result || Object.keys(result).sort().join(',') !== 'checkedAt,etag,modified,snapshot') throw new Error('Invalid cache metadata.');
  if (!result.snapshot || !/^sha256:[a-f0-9]{64}$/u.test(result.snapshot.revision)
    || normalizeExplicitIsoTimestamp(result.checkedAt) !== result.checkedAt || !Number.isFinite(Date.parse(result.snapshot.importedAt))) throw new Error('Invalid cache metadata.');
  if (Object.keys(result.snapshot).sort().join(',') !== 'acquiredAt,bytes,declaredPublishedAt,declaredVersion,feedId,importedAt,revision,rows') throw new Error('Invalid cache snapshot fields.');
  if (result.snapshot.feedId !== feedId) throw new Error('Cache source identity mismatch.');
  buildDomainFeedReview(result.snapshot, normalizeDomainFeedSelection({ hosts: ['validation.invalid'] }), [], { matched: null, omitted: null, truncated: false });
  if (result.etag !== conditionalHeader(result.etag) || result.modified !== conditionalHeader(result.modified)) throw new Error('Invalid cache validators.');
  return result;
}

function isStale(saved: CacheMetadata, now: number): boolean {
  const checked = Date.parse(saved.checkedAt);
  const published = saved.snapshot.declaredPublishedAt === null ? null : Date.parse(saved.snapshot.declaredPublishedAt);
  return now - checked > DOMAIN_FEED_STALE_MS || checked > now
    || (published !== null && (!Number.isFinite(published) || now - published > DOMAIN_FEED_STALE_MS || published > now));
}

async function domainFeedCacheStatus(directory: string, feedId: string, now = Date.now()): Promise<FeedCacheStatus> {
  const database = await openSnapshot(directory, feedId);
  if (!database) return { feedId, cached: false, metadata: null, checkedAt: null, stale: true, error: null };
  try {
    const saved = readCacheMetadata(database, feedId);
    return { feedId, cached: true, metadata: saved.snapshot, checkedAt: saved.checkedAt,
      stale: isStale(saved, now), error: null };
  } finally { database.close(); }
}

async function queryDomainFeedCache(directory: string, feedId: string, selection: DomainFeedSelection, now = Date.now(), limit = DOMAIN_FEED_MAX_RESULTS) {
  const database = await openSnapshot(directory, feedId);
  if (!database) return { stale: true, review: null, error: 'No retained snapshot is available.' };
  try {
    const saved = readCacheMetadata(database, feedId);
    const normalized = normalizeDomainFeedSelection(selection);
    // Query work runs in a deadline-owned worker, including literal substring scans.
    if (!Number.isInteger(limit) || limit < 1 || limit > DOMAIN_FEED_MAX_RESULTS) throw new Error('Invalid result bound.');
    const { where, parameters } = feedSelectionSql(normalized);
    const rows = database.prepare(`SELECT domain FROM domains WHERE ${where} ORDER BY domain LIMIT ${limit + 1}`).all(...parameters);
    const domains = rows.slice(0, limit).map(row => String(row.domain));
    const truncated = rows.length > limit;
    const review = buildDomainFeedReview(saved.snapshot, normalized, domains, { matched: null, omitted: null, truncated });
    const stale = isStale(saved, now);
    return { stale, review, error: null };
  } finally { database.close(); }
}

function feedSelectionSql(selection: DomainFeedSelection) {
  const clauses: string[] = [], parameters: string[] = [];
  for (const host of selection.hosts) { clauses.push('domain = ?'); parameters.push(host); }
  for (const term of selection.terms) { clauses.push('instr(domain, ?) > 0'); parameters.push(term); }
  if (!clauses.length) throw new Error('A literal selection is required.');
  let where = `(${clauses.join(' OR ')})`;
  for (const term of selection.negativeTerms ?? []) {
    where += ' AND instr(domain, ?) = 0'; parameters.push(term);
  }
  return { where, parameters };
}

async function queryDomainFeedHistory(directory: string, feedId: string, input: DomainFeedSelection, cursor: DomainFeedCursor | null): Promise<DomainFeedHistoryPage> {
  const selection = normalizeDomainFeedSelection(input), database = await openSnapshot(directory, feedId);
  if (!database) throw new Error('No retained snapshot is available.');
  try {
    const current = readCacheMetadata(database, feedId).snapshot;
    const history = readFeedHistory(database, current);
    if (!history.epoch) throw new Error('This cache predates edition history. A successful refresh is required.');
    const latest = history.editions.at(-1)!.sequence;
    const previous = cursor ? normalizeDomainFeedCursor(cursor, feedId, selection) : null;
    if (previous && (previous.epoch !== history.epoch || previous.through > latest)) throw new Error('Feed history was replaced. Review the retained range explicitly.');
    const through = previous && previous.sequence <= previous.through ? previous.through : latest;
    const sequence = previous?.sequence ?? history.editions[0]!.sequence;
    const next: DomainFeedCursor = { schemaVersion: 1, feedId, epoch: history.epoch, through, sequence, after: previous?.after ?? '', selectionDigest: domainFeedSelectionDigest(selection) };
    const base = { feedId, epoch: history.epoch, through, sequence, editions: history.editions, attempts: [],
      earlierEditionsUnavailable: history.editions[0]!.sequence > 1 };
    if (sequence > through) return { ...base, state: 'complete', review: null, nextCursor: next };
    const edition = history.editions.find(item => item.sequence === sequence);
    if (!edition?.membershipRetained) return { ...base, state: 'gap', review: null,
      nextCursor: { ...next, sequence: edition ? sequence + 1 : Math.min(history.editions[0]!.sequence, through + 1), after: '' } };
    const { where, parameters } = feedSelectionSql(selection);
    const isCurrent = sequence === latest;
    const rows = database.prepare(`SELECT domain FROM ${isCurrent ? 'domains' : 'past_domains'} WHERE ${isCurrent ? '' : 'sequence = ? AND '}${where} AND domain > ? ORDER BY domain LIMIT ${DOMAIN_FEED_MAX_RESULTS + 1}`)
      .all(...(isCurrent ? [] : [sequence]), ...parameters, next.after);
    const domains = rows.slice(0, DOMAIN_FEED_MAX_RESULTS).map(row => String(row.domain));
    const truncated = rows.length > DOMAIN_FEED_MAX_RESULTS;
    return { ...base, state: 'review', review: buildDomainFeedReview(edition.metadata, selection, domains, { matched: null, omitted: null, truncated }),
      nextCursor: { ...next, sequence: truncated ? sequence : sequence + 1, after: truncated ? domains.at(-1)! : '' } };
  } finally { database.close(); }
}

async function* responseChunks(response: Response, signal: AbortSignal) {
  if (!response.body) throw new Error('Missing feed response body.');
  const reader = response.body.getReader();
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      yield value;
    }
  } finally { signal.removeEventListener('abort', abort); await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

function conditionalHeader(value: string | null): string | null {
  return value && value.length <= 1024 && /^[\x20-\x7e]+$/u.test(value) ? value : null;
}

async function refreshDomainFeedCache(options: { directory: string; feedId: string; stagingFilename: string;
  stagingIdentity?: FeedFileIdentity; signal?: AbortSignal; now?: () => number; fetch?: FeedFetch }) {
  const now = options.now ?? Date.now;
  const signal = AbortSignal.any([AbortSignal.timeout(DOMAIN_FEED_REFRESH_TIMEOUT_MS), ...(options.signal ? [options.signal] : [])]);
  const filename = cacheFilename(options.directory, options.feedId);
  if (path.dirname(options.stagingFilename) !== options.directory || !/^[a-z0-9-]+\.[a-f0-9-]+\.pending\.sqlite$/u.test(path.basename(options.stagingFilename))) throw new Error('Invalid staging path.');
  const existingBytes = await prepareDomainFeedCache(options.directory);
  const previous = await openSnapshot(options.directory, options.feedId);
  let retained: CacheMetadata | null = null, historyReady = false;
  try {
    if (previous) {
      retained = readCacheMetadata(previous, options.feedId);
      historyReady = previous.prepare('PRAGMA user_version').get()?.user_version === 2;
    }
  } finally { previous?.close(); }
  const headers = new Headers({ accept: 'text/plain', 'accept-encoding': 'identity' });
  // A legacy snapshot needs one complete, staged refresh to gain edition history.
  // Do not allow repeated conditional responses to prevent that migration.
  if (historyReady && retained?.etag) headers.set('if-none-match', retained.etag);
  if (historyReady && retained?.modified) headers.set('if-modified-since', retained.modified);
  const definition = domainFeedDefinition(options.feedId)!;
  const fetchFeed = options.fetch ?? (async (url, init) => (await safeFetchDetailed(url, init, { maxRedirects: 0 })).response);
  const response = await fetchFeed(definition.url, { headers, signal, redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (response.status === 304 && retained && (headers.has('if-none-match') || headers.has('if-modified-since'))) {
    await response.body?.cancel().catch(() => {});
    signal.throwIfAborted();
    const database = await openSnapshot(options.directory, options.feedId, false);
    if (!database) throw new Error('Cache snapshot removed during refresh.');
    try {
      signal.throwIfAborted();
      const updated = { ...retained, checkedAt: new Date(now()).toISOString() };
      const result = database.prepare('UPDATE metadata SET value = ? WHERE id = 1 AND value = ?')
        .run(JSON.stringify(updated), JSON.stringify(retained));
      if (result.changes !== 1) throw new Error('Cache snapshot changed during refresh.');
    } finally { database.close(); }
    return { changed: false };
  }
  if (response.status !== 200 || (response.headers.get('content-encoding') && response.headers.get('content-encoding') !== 'identity')) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Feed refresh was unavailable or unsupported.');
  }
  let database: DatabaseSync | null = null;
  let owned: FeedFileIdentity | null = null;
  try {
    await checkDomainFeedDirectory(options.directory);
    const pageLimit = Math.floor(Math.min(DOMAIN_FEED_DATABASE_BYTES, DOMAIN_FEED_CACHE_BYTES - existingBytes) / 4096);
    if (pageLimit < 4) throw new Error('Cache disk budget exhausted.');
    if (options.stagingIdentity) {
      const info = await lstat(options.stagingFilename, { bigint: true });
      if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1n || info.size !== 0n
        || info.dev !== options.stagingIdentity.dev || info.ino !== options.stagingIdentity.ino) throw new Error('Staging ownership changed.');
      owned = options.stagingIdentity;
    } else owned = await createOwnedFeedFile(options.stagingFilename);
    const staged = await lstat(options.stagingFilename);
    if (!staged.isFile() || staged.nlink !== 1 || !await isPrivateStorage(options.stagingFilename, staged)) {
      throw new Error('Invalid cache staging file.');
    }
    signal.throwIfAborted();
    database = new DatabaseSync(options.stagingFilename, { allowExtension: false, defensive: true, timeout: 0 });
    database.exec(`PRAGMA page_size=4096; PRAGMA max_page_count=${pageLimit}; PRAGMA user_version=1; PRAGMA journal_mode=OFF; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-8192; PRAGMA hard_heap_limit=67108864; CREATE TABLE domains(domain TEXT PRIMARY KEY) WITHOUT ROWID; CREATE TABLE metadata(id INTEGER PRIMARY KEY CHECK(id=1),value TEXT NOT NULL);`);
    const insert = database.prepare('INSERT OR IGNORE INTO domains(domain) VALUES (?)');
    database.exec('BEGIN');
    const review = await scanDomainFeed(responseChunks(response, signal), { feedId: options.feedId, selection: normalizeDomainFeedSelection({}),
      importedAt: new Date(now()).toISOString(), signal, onDomains: async domains => { for (const domain of domains) insert.run(domain); } });
    const acquiredAt = new Date(now()).toISOString();
    let snapshot: DomainFeedSnapshotMetadata = { feedId: review.feedId, revision: review.revision, importedAt: review.importedAt,
      acquiredAt, declaredPublishedAt: review.declaredPublishedAt, declaredVersion: review.declaredVersion,
      bytes: review.bytes, rows: review.rows };
    if (retained?.snapshot.declaredPublishedAt && snapshot.declaredPublishedAt
      && Date.parse(snapshot.declaredPublishedAt) < Date.parse(retained.snapshot.declaredPublishedAt)) throw new Error('Feed publication clock moved backwards; last-good snapshot is retained.');
    const previousHistory = await openSnapshot(options.directory, options.feedId);
    try { snapshot = retainFeedHistory(database, snapshot, previousHistory, retained?.snapshot ?? null, pageLimit, signal); }
    finally { previousHistory?.close(); }
    database.prepare('INSERT INTO metadata(id,value) VALUES(1,?)').run(JSON.stringify({ snapshot, checkedAt: new Date(now()).toISOString(),
      etag: conditionalHeader(response.headers.get('etag')), modified: conditionalHeader(response.headers.get('last-modified')) }));
    database.exec('COMMIT');
    database.close(); database = null;
    signal.throwIfAborted();
    await prepareDomainFeedCache(options.directory);
    const published = await lstat(options.stagingFilename, { bigint: true });
    if (published.dev !== owned.dev || published.ino !== owned.ino) throw new Error('Staging ownership changed.');
    signal.throwIfAborted();
    await rename(options.stagingFilename, filename);
    return { changed: retained?.snapshot.revision !== snapshot.revision };
  } finally {
    database?.close();
    await response.body?.cancel().catch(() => {});
    if (owned) await removeOwnedFeedFile(options.stagingFilename, owned);
  }
}

export { DOMAIN_FEED_DATABASE_BYTES, DOMAIN_FEED_CACHE_BYTES, DOMAIN_FEED_REFRESH_TIMEOUT_MS, prepareDomainFeedCache,
  domainFeedCacheStatus, queryDomainFeedCache, queryDomainFeedHistory, refreshDomainFeedCache };
export { createOwnedFeedFile, removeOwnedFeedFile };
export type { FeedFetch, FeedCacheStatus, FeedFileIdentity };
