// Pure browser-local watchlist collection model. Watchlist history owns the
// evidence shape and diff semantics; this module owns collection names, schema
// migration, import merging, and exact serialized-byte accounting.

import { MAX_WATCHLIST_DOMAINS, normalizeWatchlistEntry, outstandingWeight, watchlistOutstanding, watchlistReviewContexts, compactWatchlistResults, appendWatchlistScan, latestWatchlistCheck, losesRegistrationSource, mergeWatchlistBaseline, retainRegistrationSources, watchlistActiveDomains, watchlistMemberOrder, assertWatchlistEditable, type CompactWatchlistRecord, type WatchlistComparableRecord } from './watchlist-history.mts';
import { fitOutstanding, mergeOutstanding, reviewOutstandingChanges, type OutstandingReviewRequest, type WatchlistOutstanding } from './watchlist-outstanding.mts';
import { domainsAwaitingReview } from './watchlist-outstanding-summary.mts';
import { mergeWatchDomainMetadata, normalizeWatchDomainMetadata } from './brand-candidate-workflow.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { assertWorkspaceDeclaredVersion, assertWorkspaceInputGraph, assertWorkspacePortableVersion, countWorkspaceInputNodes, ordinaryWorkspaceRecord } from './hostile-input.mts';
import { boundedJsonLimitsForBytes, parseBoundedJson } from '../analysis/bounded-json.mts';
import {
  MAX_WATCHLIST_INPUTS,
  MAX_WATCHLIST_NAME_LENGTH,
  MAX_WATCHLISTS,
  MAX_WATCHLIST_OUTSTANDING_BYTES,
  MAX_WATCHLIST_STORE_BYTES,
  MAX_WATCHLIST_PORTABLE_BYTES,
  MAX_WORKSPACE_INPUT_GRAPH_NODES,
  WATCHLIST_RECOVERY_METADATA_BYTES,
  serialiseWorkspacePortableJson,
  WATCHLIST_SCHEMA,
  WATCHLIST_SCHEMA_VERSION,
  WATCHLIST_BROWSER_SUPPORTED_VERSIONS,
  WATCHLIST_EXPORT_SUPPORTED_VERSIONS,
} from '../contracts/workspace-portability.mts';

export {
  MAX_WATCHLIST_INPUTS,
  MAX_WATCHLIST_NAME_LENGTH,
  MAX_WATCHLISTS,
  MAX_WATCHLIST_STORE_BYTES,
  WATCHLIST_SCHEMA,
  WATCHLIST_SCHEMA_VERSION,
} from '../contracts/workspace-portability.mts';

const BLOCKED_NAMES = new Set(['__proto__', 'prototype', 'constructor']);
const CONTROL_RE = /[\x00-\x1f\x7f]/;

export type WatchlistEntry = ReturnType<typeof normalizeWatchlistEntry>;
export type WatchlistCollection = Record<string, WatchlistEntry>;
export type WatchlistStore = {
  schema: typeof WATCHLIST_SCHEMA;
  version: typeof WATCHLIST_SCHEMA_VERSION;
  watchlists: WatchlistCollection;
};

export type WatchlistUpdatePreview = Readonly<{
  name: string;
  operation: 'merge' | 'replace';
  mode: 'fast' | 'deep';
  retained: readonly string[];
  added: readonly string[];
  removed: readonly string[];
  previous: WatchlistEntry | null;
  /** A submitted row states whether its own check time is known. */
  input: readonly (CompactWatchlistRecord & { observedAt: string | null })[];
}>;

export type HostedWatchlistRestorePreview = Readonly<{
  name: string;
  previous: WatchlistEntry | null;
  snapshot: WatchlistEntry;
  retained: readonly string[];
  added: readonly string[];
  removed: readonly string[];
  /** Domains that will have changes awaiting review here, and how many of them were already reviewed in hosted monitoring. */
  waiting: Readonly<{ before: number; after: number; reviewedThere: number }>;
  capacity: number;
}>;

/** Rows of an accepted copy. One that lost the receipt marker of the same answer does not turn that receipt into an observation. */
function withKnownReceipts(previous: WatchlistEntry, results: WatchlistEntry['results']): WatchlistEntry['results'] {
  const receipts = new Map(previous.results.filter(row => row.observedAtBasis).map(row => [row.domain, row.observedAt]));
  return results.map(row => row.observedAt && receipts.get(row.domain) === row.observedAt ? { ...row, observedAtBasis: 'receipt' } : row);
}

/**
 * Hosted evidence replaces the local evidence, but not the local reviews. Changes that hosted monitoring recorded are new
 * here even when someone reviewed them there, because that shared review is not this workspace's own.
 */
function restoredHostedEntry(previous: WatchlistEntry | null, snapshot: WatchlistEntry): WatchlistEntry {
  const domainMetadata = normalizeWatchDomainMetadata(previous?.domainMetadata, snapshot.results.map(record => record.domain));
  const hosted = watchlistOutstanding(snapshot);
  const unreviewed: WatchlistOutstanding = { ...hosted, members: hosted.members.map(member => ({ ...member, reviews: [] })) };
  if (!previous) return { ...snapshot, domainMetadata, outstanding: unreviewed };
  return { ...snapshot, results: withKnownReceipts(previous, snapshot.results), domainMetadata,
    outstanding: mergeOutstanding(watchlistOutstanding(previous), unreviewed, true, watchlistReviewContexts(previous)) };
}

/** Restore evidence while retaining every local active member and its context. */
export function planHostedWatchlistRestore(current: WatchlistCollection, name: string, input: unknown): HostedWatchlistRestorePreview {
  const normalizedName = normalizeWatchlistName(name);
  if (!normalizedName) throw new Error('Hosted watchlist name is invalid.');
  const target = resolveWatchlistMutationTarget(normalizeWatchlistStore(current).watchlists, normalizedName);
  const snapshot = normalizeWatchlistEntry(input);
  assertWatchlistEditable(snapshot);
  const before = new Set(target.previous ? watchlistActiveDomains(target.previous) : []);
  const metadata = normalizeWatchDomainMetadata(target.previous?.domainMetadata, snapshot.results.map(record => record.domain));
  const after = new Set(metadata.map(record => record.domain));
  // Check bytes as well as membership before requesting consent.
  const restored = restoredHostedEntry(target.previous, snapshot);
  assertProducedWatchlistBudget({ ...current, [target.name]: restored });
  const waiting = domainsAwaitingReview(restored), hosted = new Set(domainsAwaitingReview(snapshot));
  const reviewedThere = new Set(watchlistOutstanding(snapshot).members.filter(member => member.reviews.length && !hosted.has(member.domain)).map(member => member.domain));
  return freezePreview(structuredClone({ name: target.name, previous: target.previous, snapshot,
    retained: [...before].sort(), added: [...after].filter(domain => !before.has(domain)).sort(),
    removed: [], capacity: MAX_WATCHLIST_DOMAINS,
    waiting: { before: target.previous ? domainsAwaitingReview(target.previous).length : 0, after: waiting.length, reviewedThere: waiting.filter(domain => reviewedThere.has(domain)).length } }));
}

export function applyReviewedHostedWatchlistRestore(current: WatchlistCollection, reviewed: HostedWatchlistRestorePreview): WatchlistCollection {
  const fresh = planHostedWatchlistRestore(current, reviewed.name, reviewed.snapshot);
  if (JSON.stringify(fresh) !== JSON.stringify(reviewed)) throw new Error('The watchlist changed after review. Preview its membership again; nothing was overwritten.');
  return assertProducedWatchlistBudget({ ...current, [fresh.name]: restoredHostedEntry(fresh.previous, fresh.snapshot) }).watchlists;
}

/** Record reviews of changes exactly as they were shown. Any stale request leaves the whole collection as it was. */
export function reviewWatchlistChanges(current: WatchlistCollection, name: string, requests: readonly OutstandingReviewRequest[]): WatchlistCollection {
  if (!requests.length || requests.length > MAX_WATCHLIST_DOMAINS) throw new RangeError('Select at least one reviewed change and at most 2,000.');
  const watchlists = normalizeWatchlistStore(current).watchlists;
  const entry = Object.hasOwn(watchlists, name) ? watchlists[name] : undefined;
  if (!entry) throw new Error('The selected watchlist was removed. No review was recorded.');
  assertWatchlistEditable(entry);
  const contexts = watchlistReviewContexts(entry);
  let outstanding = watchlistOutstanding(entry);
  for (const request of requests) {
    if (!contexts(request.domain).includes(request.brandProfileId)) throw new Error('A selected Brand context was removed from this domain. Reopen the changes; no review was recorded.');
    outstanding = reviewOutstandingChanges(outstanding, request);
  }
  return assertProducedWatchlistBudget({ ...watchlists, [name]: { ...entry, outstanding } }).watchlists;
}

export function matchingWatchlistName(current: WatchlistCollection, name: string): string | undefined {
  const key = name.toLowerCase();
  const matches = Object.keys(current).filter(candidate => candidate.toLowerCase() === key);
  if (matches.length > 1) throw new TypeError('More than one watchlist has this name. Review the lists separately before making changes.');
  return matches[0];
}

export function resolveWatchlistMutationTarget(current: WatchlistCollection, requestedName: string): { name: string; previous: WatchlistEntry | null } {
  const existingName = matchingWatchlistName(current, requestedName);
  const previous = existingName ? current[existingName] ?? null : null;
  assertWatchlistEditable(previous);
  if (!previous && Object.keys(current).length >= MAX_WATCHLISTS) throw new Error('Watchlist storage is full. Export and remove a watchlist before saving more.');
  return { name: existingName || requestedName, previous };
}

function freezePreview<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezePreview(child);
    Object.freeze(value);
  }
  return value;
}

/** Review current membership and the exact compact submitted evidence together. */
export function planWatchlistUpdate(current: WatchlistCollection, name: string, input: readonly WatchlistComparableRecord[], mode: 'fast' | 'deep', operation: 'merge' | 'replace'): WatchlistUpdatePreview {
  const normalizedName = normalizeWatchlistName(name);
  if (!normalizedName) throw new Error('Watchlist names must be 1–100 characters and use a safe name.');
  if (!Array.isArray(input) || input.length > MAX_WATCHLIST_DOMAINS) throw new Error(`Watchlists are limited to ${MAX_WATCHLIST_DOMAINS} domains.`);
  if (!['fast', 'deep'].includes(mode) || !['merge', 'replace'].includes(operation)) throw new Error('Choose a supported Monitor update operation.');
  const target = resolveWatchlistMutationTarget(normalizeWatchlistStore(current).watchlists, normalizedName);
  const submitted = compactWatchlistResults(input);
  if (!submitted.length || submitted.length !== input.length) throw new Error('The selected Monitor results contain invalid or repeated domains. Nothing was saved.');
  const before = new Set(target.previous ? watchlistActiveDomains(target.previous) : []);
  const after = new Set([...(operation === 'merge' ? before : []), ...submitted.map(record => record.domain)]);
  if (after.size > MAX_WATCHLIST_DOMAINS) throw new Error(`The merged watchlist exceeds its ${MAX_WATCHLIST_DOMAINS}-domain limit. Existing members were preserved.`);
  // Compaction preserves order once missing and duplicate rows have been
  // rejected, and keeps each row's own explicit check time.
  const dated = submitted.map(row => ({ ...row, observedAt: row.observedAt ?? null }));
  return freezePreview(structuredClone({ name: target.name, operation, mode, previous: target.previous, input: dated,
    retained: [...before].filter(domain => after.has(domain)).sort(),
    added: [...after].filter(domain => !before.has(domain)).sort(),
    removed: [...before].filter(domain => !after.has(domain)).sort() }));
}

/** History is one list-wide sequence, so a check from before its latest event cannot be added to it. */
export function assertWatchlistCheckOrder(previous: WatchlistEntry | null, earliest: string | null) {
  if (!previous?.history.some(event => event.checkedAt && (!earliest || event.checkedAt > earliest))) return;
  throw new Error(earliest
    ? 'This watchlist already contains a newer check. Run a new Lookup or save this observation to a separate watchlist.'
    : 'The observation time is unavailable. Rescan or save to a separate watchlist instead of replacing dated evidence.');
}

/** Reconcile consent inside the transaction, then retain only bounded history. */
export function applyReviewedWatchlistUpdate(current: WatchlistCollection, reviewed: WatchlistUpdatePreview, checkedAt?: string) {
  const fresh = planWatchlistUpdate(current, reviewed.name, reviewed.input, reviewed.mode, reviewed.operation);
  if (JSON.stringify(fresh) !== JSON.stringify(reviewed)) throw new Error('The watchlist changed after review. Preview its membership again; nothing was overwritten.');
  // An explicit replacement removes active membership, not retained history.
  const selected = new Set(fresh.input.map(record => record.domain));
  // A given check time orders the history event. It is never stored as a row's own observation time.
  const fallback = normalizeExplicitIsoTimestamp(checkedAt);
  const checkTimes = (rows: readonly { observedAt: string | null }[]) => {
    const dated = rows.map(row => row.observedAt ?? fallback).filter(time => time !== null).sort();
    return dated.length === rows.length ? dated : [null];
  };
  const eventTime = checkTimes(fresh.input).at(-1) ?? null;
  // Saving the same check again adds nothing to the sequence, even when another member has since been checked.
  const stored = new Map(fresh.previous?.results.map(record => [record.domain, record]));
  const latest = fresh.previous && latestWatchlistCheck(fresh.previous);
  const pending = fresh.input.filter(row => {
    const before = stored.get(row.domain);
    return !before || watchlistMemberOrder(before, row, eventTime, latest) !== 'repeated';
  });
  if (pending.some(row => stored.has(row.domain))) {
    assertWatchlistCheckOrder(fresh.previous, checkTimes(pending)[0] ?? null);
  }
  const previous = fresh.operation === 'replace' && fresh.previous
    ? { ...fresh.previous, results: fresh.previous.results.filter(record => selected.has(record.domain)),
      domainMetadata: fresh.previous.domainMetadata.filter(record => selected.has(record.domain)) }
    : fresh.previous;
  const appended = appendWatchlistScan(previous, fresh.input, { mode: fresh.mode, checkedAt: eventTime,
    ...(fresh.operation === 'merge' && fresh.previous ? { otherMembers: watchlistActiveDomains(fresh.previous) } : {}) });
  let entry: WatchlistEntry = appended.entry;
  if (fresh.operation === 'merge' && fresh.previous) {
    // Only submitted members take a new row and time. The others keep theirs, or remain undated.
    const records = new Map(fresh.previous.results.map(record => [record.domain, record]));
    for (const record of entry.results) records.set(record.domain, record);
    const results = [...records.values()];
    entry = normalizeWatchlistEntry({ ...entry, results,
      baseline: mergeWatchlistBaseline(fresh.previous.baseline, results, fresh.previous.results),
      domainMetadata: fresh.previous.domainMetadata });
  }
  const all = { ...current };
  Object.defineProperty(all, fresh.name, { value: entry, enumerable: true, writable: true, configurable: true });
  return { watchlists: assertProducedWatchlistBudget(all).watchlists, changes: appended.changes };
}

function plainRecord(value: unknown): Record<string, unknown> | null {
  return ordinaryWorkspaceRecord(value, 'Watchlist input');
}

function isEnvelope(value: Record<string, unknown>): boolean {
  return Boolean(value && value.schema === WATCHLIST_SCHEMA && plainRecord(value.watchlists));
}

export function normalizeWatchlistName(value: unknown): string {
  if (typeof value !== 'string' || CONTROL_RE.test(value)) return '';
  const name = value.trim();
  if (name.length > MAX_WATCHLIST_NAME_LENGTH) return '';
  return name && !BLOCKED_NAMES.has(name.toLowerCase()) ? name : '';
}

function watchlistMap(raw: unknown): Record<string, unknown> | null {
  const value = plainRecord(raw);
  if (!value) return null;
  return isEnvelope(value) ? plainRecord(value.watchlists) : value;
}

export function watchlistStoreVersion(raw: unknown): number | null {
  const value = plainRecord(raw);
  if (!value) return null;
  if (!isEnvelope(value)) return WATCHLIST_SCHEMA_VERSION;
  return typeof value.version === 'number' && Number.isFinite(value.version) && value.version > 0 ? value.version : null;
}

function defineEntry(
  target: WatchlistCollection,
  name: string,
  entry: WatchlistEntry,
): void {
  Object.defineProperty(target, name, { value: entry, writable: true, enumerable: true, configurable: true });
}

function assertHistoricalQuality(entry: Record<string, unknown>, version: number | null): void {
  if (version !== null && version < 7 && [entry.results, entry.baseline].some(rows => Array.isArray(rows) && rows.some(value => {
    const row = plainRecord(value);
    return row && ['observedAt', 'registrationSource', 'registrationFieldSources', 'registrationAlternates'].some(key => Object.hasOwn(row, key));
  }))) throw new TypeError('Member check time or registration source requires Watchlist schema 7; historical evidence was not reinterpreted.');
  if (version !== null && version < 6 && Object.hasOwn(entry, 'membershipRecovery')) throw new TypeError('Watchlist membership recovery requires schema 6.');
  if (version !== null && version < 5 && Object.hasOwn(entry, 'domainMetadata')) {
    throw new TypeError('Domain watch metadata requires Watchlist schema 5; historical evidence was not reinterpreted.');
  }
  if (version !== null && version < 5) {
    const values = [entry.results, entry.baseline, ...((Array.isArray(entry.history) ? entry.history : []).map(event => plainRecord(event)?.changes))];
    if (values.some(rows => Array.isArray(rows) && rows.some(value => {
      const row = plainRecord(value);
      return row && (Object.hasOwn(row, 'hasExternalPasswordForm') || row.field === 'hasExternalPasswordForm');
    }))) throw new TypeError('Password-form attribution requires Watchlist schema 5; historical evidence was not reinterpreted.');
  }
  if (version === 2 && [entry.results, entry.baseline].some(rows => Array.isArray(rows) && rows.some(value => plainRecord(value)?.webCollectionQuality !== undefined))) {
    throw new TypeError('Web collection quality requires Watchlist schema 3 or later; historical evidence was not reinterpreted.');
  }
  if (version !== null && version < 8 && Array.isArray(entry.domainMetadata) && entry.domainMetadata.some(value => {
    const contexts = plainRecord(value)?.contexts;
    return Array.isArray(contexts) && contexts.some(context => { const row = plainRecord(context); return row && Object.hasOwn(row, 'conditions'); });
  })) throw new TypeError('Watch conditions require Watchlist schema 8; historical evidence was not reinterpreted.');
  if (version !== null && version < 8 && Array.isArray(entry.history) && entry.history.some(event => {
    const changes = plainRecord(event)?.changes;
    return Array.isArray(changes) && changes.some(change => { const row = plainRecord(change); return row && (Object.hasOwn(row, 'observedAt') || Object.hasOwn(row, 'source')); });
  })) throw new TypeError('The time and publisher of a recorded change require Watchlist schema 8; historical evidence was not reinterpreted.');
  if (version !== null && version < 8 && [entry.results, entry.baseline].some(rows => Array.isArray(rows) && rows.some(value => {
    const row = plainRecord(value);
    return row && Object.hasOwn(row, 'observedAtBasis');
  }))) throw new TypeError('A receipt time requires Watchlist schema 8; historical evidence was not reinterpreted.');
  if (version !== null && version < 8 && Object.hasOwn(entry, 'outstanding')) throw new TypeError('Changes awaiting review require Watchlist schema 8; historical evidence was not reinterpreted.');
}

export function normalizeWatchlistStore(raw: unknown, membership: 'recover' | 'exact' = 'recover'): WatchlistStore {
  assertWorkspaceInputGraph(raw, 'Watchlist store');
  const root = plainRecord(raw);
  if (root?.schema === WATCHLIST_SCHEMA) assertWorkspaceDeclaredVersion(raw, 'Watchlist store');
  if (root?.schema === WATCHLIST_SCHEMA && !WATCHLIST_BROWSER_SUPPORTED_VERSIONS.includes(Number(watchlistStoreVersion(root)))) {
    throw new Error(`Watchlist schema ${String(root.version)} is unsupported; no data was changed.`);
  }
  const source = watchlistMap(raw);
  const watchlists: WatchlistCollection = {};
  // A recovery read may salvage a subset. A collection plan must account for every selection.
  const names = membership === 'exact' ? new Set<string>() : null;
  if (names && (!source || Object.keys(source).length > MAX_WATCHLISTS)) {
    throw new TypeError(`Select a valid collection of at most ${MAX_WATCHLISTS} watchlists.`);
  }
  if (!source) return { schema: WATCHLIST_SCHEMA, version: WATCHLIST_SCHEMA_VERSION, watchlists };
  for (const [rawName, rawEntry] of Object.entries(source).slice(0, MAX_WATCHLIST_INPUTS)) {
    const name = normalizeWatchlistName(rawName);
    const entry = plainRecord(rawEntry);
    if (!name || !entry || !Array.isArray(entry.results) || entry.results.length > MAX_WATCHLIST_DOMAINS) {
      if (names) throw new TypeError('A selected watchlist is invalid or oversized.');
      continue;
    }
    assertHistoricalQuality(entry, root?.schema === WATCHLIST_SCHEMA ? watchlistStoreVersion(root) : null);
    const normalized = normalizeWatchlistEntry(entry, { recoverLegacyMembership: root?.schema === WATCHLIST_SCHEMA && root.version === 5 });
    if (names) {
      const key = name.toLowerCase();
      if (names.has(key)) throw new TypeError('Selected watchlist names must be distinct.');
      names.add(key);
      // Normalisation preserves metadata order and appends missing observed domains.
      for (const field of ['results', 'domainMetadata'] as const) {
        const rows = entry[field];
        if (rows === undefined && field === 'domainMetadata') continue;
        if (!Array.isArray(rows) || rows.length > normalized[field].length
          || rows.some((row, index) => plainRecord(row)?.domain !== normalized[field][index]?.domain)) {
          throw new TypeError('Selected watchlist domains must be valid, canonical and distinct.');
        }
      }
    }
    defineEntry(watchlists, name, normalized);
    if (Object.keys(watchlists).length >= MAX_WATCHLISTS) break;
  }
  return { schema: WATCHLIST_SCHEMA, version: WATCHLIST_SCHEMA_VERSION, watchlists };
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

const STORE_FULL = 'Watchlist storage is full. Export and remove a watchlist, or review its waiting changes, before saving more. Nothing was changed.';

/**
 * Shorten waiting changes until the store fits its byte limits and the number of objects that every reader accepts. Null
 * when that is not enough.
 */
function fitWaitingChanges(watchlists: WatchlistCollection): WatchlistCollection | null {
  const store: WatchlistStore = { schema: WATCHLIST_SCHEMA, version: WATCHLIST_SCHEMA_VERSION, watchlists };
  const recoveryBytes = Object.values(store.watchlists).filter(entry => entry.membershipRecovery).length * WATCHLIST_RECOVERY_METADATA_BYTES;
  const total = byteLength(JSON.stringify(store)) - recoveryBytes;
  const names = Object.keys(store.watchlists).filter(name => store.watchlists[name]!.outstanding);
  const waiting = names.reduce((sum, name) => sum + byteLength(JSON.stringify(store.watchlists[name]!.outstanding)), 0);
  if (total - waiting > MAX_WATCHLIST_STORE_BYTES) {
    throw new Error('Watchlist storage is full. Export and remove a watchlist before saving more.');
  }
  const allowed = Math.min(MAX_WATCHLIST_OUTSTANDING_BYTES, MAX_WATCHLIST_STORE_BYTES - (total - waiting));
  const nodes = countWorkspaceInputNodes(store), waitingNodes = names.reduce((sum, name) => sum + countWorkspaceInputNodes(watchlists[name]!.outstanding), 0);
  if (waiting <= allowed && nodes <= MAX_WORKSPACE_INPUT_GRAPH_NODES) return watchlists;
  const fitted = fitOutstanding(names.map(name => ({ outstanding: watchlists[name]!.outstanding!,
    contexts: watchlistReviewContexts(watchlists[name]!), weight: outstandingWeight })), allowed, MAX_WORKSPACE_INPUT_GRAPH_NODES - (nodes - waitingNodes));
  if (!fitted) return null;
  const output = { ...watchlists };
  names.forEach((name, index) => { defineEntry(output, name, { ...watchlists[name]!, outstanding: fitted[index]! }); });
  return output;
}

export function assertWatchlistStoreBudget(watchlists: unknown): WatchlistStore {
  const store = normalizeWatchlistStore(watchlists), fitted = fitWaitingChanges(store.watchlists);
  if (!fitted) throw new Error(STORE_FULL);
  return { ...store, watchlists: fitted };
}

/**
 * Lists that were just produced here from input that was already admitted. A new check adds to the waiting changes before
 * they are shortened, so shorten them first. The reader's own limits then still apply to the result.
 */
export function assertProducedWatchlistBudget(watchlists: WatchlistCollection): WatchlistStore {
  const fitted = fitProduced(watchlists);
  if (!fitted) throw new Error(STORE_FULL);
  return assertWatchlistStoreBudget(fitted);
}

function fitProduced(watchlists: WatchlistCollection): WatchlistCollection | null {
  if (countWorkspaceInputNodes(watchlists) < MAX_WORKSPACE_INPUT_GRAPH_NODES) return watchlists;
  const produced: WatchlistCollection = {};
  for (const [name, entry] of Object.entries(watchlists)) defineEntry(produced, name, normalizeWatchlistEntry(entry));
  return fitWaitingChanges(produced);
}

export function serializeWatchlistStore(watchlists: unknown): string {
  return JSON.stringify(assertWatchlistStoreBudget(watchlists));
}

function validateImportShape(raw: unknown): void {
  const value = plainRecord(raw);
  if (!value || value.schema !== WATCHLIST_SCHEMA) {
    throw new Error('This JSON file is not a WHOISleuth watchlist export.');
  }
  if (!plainRecord(value.watchlists)) {
    throw new Error('Expected a current WHOISleuth watchlist export.');
  }
}

/**
 * A later list can still hold an earlier, tied or undated check of one member, or none at all. An import never removes a
 * member, so replacing the list would lose that member's dated check and leave nothing to compare its next one with.
 * The same check without a source that is already recorded would make the next source's value look like a change.
 */
function losesDatedMember(previous: WatchlistEntry, imported: WatchlistEntry): boolean {
  const byDomain = <T extends WatchlistComparableRecord>(rows: readonly T[]) => new Map(rows.map(row => [row.domain, row]));
  const incoming = byDomain(imported.results), baseline = byDomain(previous.baseline), incomingBaseline = byDomain(imported.baseline);
  const latest = latestWatchlistCheck(previous);
  return previous.results.some(before => {
    const row = incoming.get(before.domain);
    if (!row) return Boolean(before.observedAt);
    // A different member can make the incoming list newer than a legacy check.
    if (!before.observedAt && row.observedAt && latest && row.observedAt < latest) return true;
    const order = watchlistMemberOrder(before, row, null, latest);
    if (order !== 'repeated') return order !== 'newer';
    const known = baseline.get(before.domain);
    return losesRegistrationSource(before, row) || known !== undefined && losesRegistrationSource(known, incomingBaseline.get(before.domain));
  });
}

export function mergeWatchlistStores(
  localRaw: unknown,
  importedRaw: unknown,
  conflictingProfileIds: ReadonlySet<string> = new Set(),
) {
  assertWorkspaceInputGraph(localRaw, 'Local watchlist store');
  assertWorkspaceInputGraph(importedRaw, 'Imported watchlist document');
  assertWorkspacePortableVersion(importedRaw, WATCHLIST_SCHEMA_VERSION, 'Imported watchlist document');
  validateImportShape(importedRaw);
  const importedVersion = watchlistStoreVersion(importedRaw);
  if (importedVersion !== null && importedVersion > WATCHLIST_SCHEMA_VERSION) {
    throw new Error(`This watchlist file uses newer schema ${importedVersion}. Update the app before importing it.`);
  }
  if (!WATCHLIST_EXPORT_SUPPORTED_VERSIONS.includes(Number(importedVersion))) {
    throw new Error('Expected a supported WHOISleuth watchlist export.');
  }
  const local = normalizeWatchlistStore(localRaw).watchlists;
  const source = watchlistMap(importedRaw) || {};
  const entries = Object.entries(source);
  let added = 0;
  let updated = 0;
  let skipped = Math.max(0, entries.length - MAX_WATCHLIST_INPUTS);
  const importedNames = new Set<string>();
  for (const [rawName, rawEntry] of entries.slice(0, MAX_WATCHLIST_INPUTS)) {
    const name = normalizeWatchlistName(rawName);
    const entry = plainRecord(rawEntry);
    if (!name || !entry || !Array.isArray(entry.results) || entry.results.length > MAX_WATCHLIST_DOMAINS) {
      skipped++;
      continue;
    }
    const key = name.toLowerCase();
    const existing = matchingWatchlistName(local, name);
    if (importedNames.has(key) || (existing !== undefined && existing !== name)) {
      throw new TypeError('Imported watchlist names must be distinct, including letter case. No lists were changed.');
    }
    importedNames.add(key);
    assertHistoricalQuality(entry, importedVersion);
    const normalized = normalizeWatchlistEntry(entry, { recoverLegacyMembership: importedVersion === 5 });
    if (conflictingProfileIds.size && normalized.domainMetadata.some(item =>
      item.contexts.some(context => context.brandProfileId !== null && conflictingProfileIds.has(context.brandProfileId))
      || item.candidate?.matches.some(match => conflictingProfileIds.has(match.brandProfileId))
    )) {
      throw new TypeError('Resolve the Brand Profile identifier collision before importing these watchlist references.');
    }
    if (Object.prototype.hasOwnProperty.call(local, name)) {
      if (normalized.membershipRecovery || local[name]!.membershipRecovery) {
        if (JSON.stringify(normalized) === JSON.stringify(local[name])) { skipped++; continue; }
        throw new Error('A watchlist awaiting membership recovery cannot be merged or replaced. Import it under a separate name to preserve both records.');
      }
      const localTime = local[name]!.updatedAt;
      const previous = local[name]!;
      const domainMetadata = mergeWatchDomainMetadata(previous.domainMetadata, Object.hasOwn(entry, 'domainMetadata') ? normalized.domainMetadata : []);
      const accepted = Boolean(normalized.updatedAt && localTime && normalized.updatedAt > localTime && !losesDatedMember(previous, normalized));
      // Local work stays. Only an accepted copy adds its changes, and a review carries over only for the same changes.
      const outstanding = accepted || normalized.outstanding
        ? mergeOutstanding(watchlistOutstanding(previous), watchlistOutstanding(normalized), accepted, watchlistReviewContexts(previous)) : null;
      if (!accepted) {
        const reviewed = outstanding && JSON.stringify(outstanding.members) !== JSON.stringify(watchlistOutstanding(previous).members);
        if (reviewed || JSON.stringify(domainMetadata) !== JSON.stringify(previous.domainMetadata)) {
          defineEntry(local, name, { ...previous, domainMetadata, ...(reviewed ? { outstanding } : {}) }); updated++;
        }
        else skipped++;
        continue;
      }
      normalized.domainMetadata = domainMetadata;
      normalized.outstanding = outstanding!;
      normalized.results = withKnownReceipts(previous, normalized.results);
      // A newer check without a source is still accepted, but it does not remove the last value that has one.
      normalized.baseline = retainRegistrationSources(previous.baseline, normalized.baseline, previous.results, normalized.results);
      updated++;
    }
    else if (Object.keys(local).length >= MAX_WATCHLISTS) { skipped++; continue; }
    else added++;
    defineEntry(local, name, normalized);
  }
  return { watchlists: fitProduced(local) ?? local, added, updated, skipped };
}

export function buildWatchlistExport(
  watchlists: unknown,
  nowIso: unknown = new Date().toISOString(),
) {
  const exportedAt = normalizeExplicitIsoTimestamp(nowIso);
  if (!exportedAt) throw new Error('Watchlist export time must use an explicit timezone.');
  return {
    schema: WATCHLIST_SCHEMA,
    version: WATCHLIST_SCHEMA_VERSION,
    exportedAt,
    watchlists: assertWatchlistStoreBudget(watchlists).watchlists,
  };
}

/** Preserve readable formatting when it fits; maximum stores need compact JSON. */
export function serializeWatchlistExport(watchlists: unknown, nowIso?: unknown): string {
  const value = buildWatchlistExport(watchlists, nowIso);
  const formatted = serialiseWorkspacePortableJson(value);
  return byteLength(formatted) <= MAX_WATCHLIST_PORTABLE_BYTES ? formatted : JSON.stringify(value);
}

export function parseWatchlistExport(json: string): unknown {
  return parseBoundedJson(json, { label: 'Watchlist import', maximumBytes: MAX_WATCHLIST_PORTABLE_BYTES,
    limits: boundedJsonLimitsForBytes(MAX_WATCHLIST_PORTABLE_BYTES) });
}
