// Pure browser-local watchlist collection model. Watchlist history owns the
// evidence shape and diff semantics; this module owns collection names, schema
// migration, import merging, and exact serialized-byte accounting.

import { MAX_WATCHLIST_DOMAINS, normalizeWatchlistEntry, outstandingWeight, watchlistOutstanding, watchlistReviewContexts, compactWatchlistResults, appendWatchlistScan, latestWatchlistCheck, losesRegistrationSource, mergeWatchlistBaseline, retainRegistrationSources, watchlistActiveDomains, watchlistMemberOrder, assertWatchlistEditable, type CompactWatchlistRecord, type WatchlistComparableRecord } from './watchlist-history.mts';
import { outstandingForReview, outstandingReviewToken, fitOutstanding, mergeOutstanding, outstandingDetail, reviewOutstandingChanges, type OutstandingMember, type OutstandingReviewRequest, type WatchlistOutstanding } from './watchlist-outstanding.mts';
import { domainsAwaitingReview, outstandingIsLimited, outstandingStatus } from './watchlist-outstanding-summary.mts';
import { mergeWatchDomainMetadata, normalizeWatchDomainMetadata } from './brand-candidate-workflow.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { assertWorkspaceDeclaredVersion, assertWorkspaceInputGraph, assertWorkspacePortableVersion, measureWorkspaceInput, ordinaryWorkspaceRecord, type WorkspaceInputSize } from './hostile-input.mts';
import { isPackedWatchlistEntry, packedMemberSize, packWaitingChanges, packWatchlistEntry, unpackWatchlistEntry, WatchlistDomains, type PackedWatchlistEntry } from './watchlist-packed.mts';
import { assertWatchlistExchange } from './watchlist-exchange.mts';
import { UnpackedSizeError, type UnpackedBudget } from './packed-records.mts';
import { boundedJsonLimitsForBytes, parseBoundedJson } from '../analysis/bounded-json.mts';
import {
  MAX_WATCHLIST_INPUTS,
  MAX_WATCHLIST_NAME_LENGTH,
  MAX_WATCHLISTS,
  MAX_WATCHLIST_OPEN_BYTES,
  MAX_WATCHLIST_OPEN_VALUES,
  MAX_WATCHLIST_OUTSTANDING_BYTES,
  MAX_WATCHLIST_STORE_BYTES,
  MAX_WATCHLIST_PORTABLE_BYTES,
  WATCHLIST_RECOVERY_METADATA_BYTES,
  serialiseWorkspacePortableJson,
  WATCHLIST_SCHEMA,
  WATCHLIST_SCHEMA_VERSION,
  WATCHLIST_EXCHANGE_VERSION,
  WATCHLIST_BROWSER_SUPPORTED_VERSIONS,
  WATCHLIST_EXPORT_SUPPORTED_VERSIONS,
} from '../contracts/workspace-portability.mts';

export {
  MAX_WATCHLIST_INPUTS,
  MAX_WATCHLIST_NAME_LENGTH,
  MAX_WATCHLISTS,
  MAX_WATCHLIST_STORE_BYTES,
  WATCHLIST_EXCHANGE_VERSION,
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
/** The same lists as they are stored. */
export type PackedWatchlistStore = Omit<WatchlistStore, 'watchlists'> & { watchlists: Record<string, PackedWatchlistEntry> };
/** The same lists as files, backups, monitoring plans and the CLI hold them. */
export type WatchlistExchange = { schema: typeof WATCHLIST_SCHEMA; version: typeof WATCHLIST_EXCHANGE_VERSION; watchlists: Record<string, PackedWatchlistEntry> };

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
  /** Domains that will have changes awaiting review here, how many of them were already reviewed in hosted monitoring, and what is shortened so that the lists fit. */
  waiting: Readonly<{ before: number; after: number; reviewedThere: number; shortened: WatchlistShortening }>;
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
export const planHostedWatchlistRestore = (current: WatchlistCollection, name: string, input: unknown): HostedWatchlistRestorePreview => hostedRestore(current, name, input).preview;

/** The preview, and the lists that it describes. */
function hostedRestore(current: WatchlistCollection, name: string, input: unknown): { preview: HostedWatchlistRestorePreview; watchlists: WatchlistCollection } {
  const normalizedName = normalizeWatchlistName(name);
  if (!normalizedName) throw new Error('Hosted watchlist name is invalid.');
  const target = resolveWatchlistMutationTarget(normalizeWatchlistCollection(current), normalizedName);
  const snapshot = normalizeWatchlistEntry(input);
  assertWatchlistEditable(snapshot);
  const before = new Set(target.previous ? watchlistActiveDomains(target.previous) : []);
  const metadata = normalizeWatchDomainMetadata(target.previous?.domainMetadata, snapshot.results.map(record => record.domain));
  const after = new Set(metadata.map(record => record.domain));
  // Check bytes as well as membership before requesting consent.
  const { watchlists, shortened } = fitProducedWatchlists({ ...current, [target.name]: restoredHostedEntry(target.previous, snapshot) }), restored = watchlists[target.name]!;
  const waiting = domainsAwaitingReview(restored), hosted = new Set(domainsAwaitingReview(snapshot));
  const reviewedThere = new Set(watchlistOutstanding(snapshot).members.filter(member => member.reviews.length && !hosted.has(member.domain)).map(member => member.domain));
  const preview = freezePreview(structuredClone({ name: target.name, previous: target.previous, snapshot,
    retained: [...before].sort(), added: [...after].filter(domain => !before.has(domain)).sort(),
    removed: [], capacity: MAX_WATCHLIST_DOMAINS,
    waiting: { before: target.previous ? domainsAwaitingReview(target.previous).length : 0, after: waiting.length, reviewedThere: waiting.filter(domain => reviewedThere.has(domain)).length, shortened } }));
  return { preview, watchlists };
}

/** Another list can change what fits after a review, although the reviewed list is the same. */
export const STORAGE_EFFECT_CHANGED = 'Other saved lists changed what this save does to waiting changes. Preview the save again; nothing was saved.';

export function applyReviewedHostedWatchlistRestore(current: WatchlistCollection, reviewed: HostedWatchlistRestorePreview): WatchlistCollection {
  const { preview: fresh, watchlists } = hostedRestore(current, reviewed.name, reviewed.snapshot);
  if (JSON.stringify(fresh) !== JSON.stringify(reviewed)) throw new Error(JSON.stringify(fresh.previous) === JSON.stringify(reviewed.previous)
    ? STORAGE_EFFECT_CHANGED : 'The watchlist changed after review. Preview its membership again; nothing was overwritten.');
  return watchlists;
}

/** Record reviews of changes exactly as they were shown. Any stale request leaves the whole collection as it was. */
export function reviewWatchlistChanges(current: WatchlistCollection, name: string, requests: readonly OutstandingReviewRequest[]): WatchlistCollection {
  return fitProducedWatchlists(applyWatchlistReviews(normalizeWatchlistCollection(current), name, requests)).watchlists;
}

/** The same review for lists that storage just opened, and that it normalises and fits again when it saves them. */
export function applyWatchlistReviews(watchlists: WatchlistCollection, name: string, requests: readonly OutstandingReviewRequest[]): WatchlistCollection {
  if (!requests.length || requests.length > MAX_WATCHLIST_DOMAINS) throw new RangeError('Select at least one reviewed change and at most 2,000.');
  const entry = Object.hasOwn(watchlists, name) ? watchlists[name] : undefined;
  if (!entry) throw new Error('The selected watchlist was removed. No review was recorded.');
  assertWatchlistEditable(entry);
  const contexts = watchlistReviewContexts(entry);
  let outstanding = watchlistOutstanding(entry);
  for (const request of requests) {
    if (!contexts(request.domain).includes(request.brandProfileId)) throw new Error('A selected Brand context was removed from this domain. Reopen the changes; no review was recorded.');
    if (request.requireConfirmation) {
      const member = outstanding.members.find(item => item.domain === request.domain);
      const view = member && outstandingForReview(member, request.brandProfileId);
      const row = entry.results.find(item => item.domain === request.domain);
      const status = view && outstandingStatus(view, row).state;
      if (!view || view.undated || outstandingIsLimited(view) || outstandingReviewToken(view) !== request.token
        || (status !== 'latest' && status !== 'confirmed')) {
        throw new Error('The evidence changed or is no longer confirmed. Reopen the changes; no review was recorded.');
      }
    }
    outstanding = reviewOutstandingChanges(outstanding, request);
  }
  return { ...watchlists, [name]: { ...entry, outstanding } };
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
  const target = resolveWatchlistMutationTarget(normalizeWatchlistCollection(current), normalizedName);
  const submitted = compactWatchlistResults(input, true);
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
  return { ...fitProducedWatchlists(all), changes: appended.changes };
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

function defineEntry<T>(target: Record<string, T>, name: string, entry: T): void {
  Object.defineProperty(target, name, { value: entry, writable: true, enumerable: true, configurable: true });
}

/** One stored or imported entry as ordinary records. A packed one that cannot be read refuses the document instead of being left out. */
function openEntry(raw: Record<string, unknown>, version: number | null, budget: UnpackedBudget): Record<string, unknown> {
  if (!isPackedWatchlistEntry(raw)) { assertHistoricalQuality(raw, version); return raw; }
  if (version !== null && version < 9) throw new TypeError('Packed watchlist records require Watchlist schema 9; historical evidence was not reinterpreted.');
  const entry = unpackWatchlistEntry(raw, budget);
  if (!Array.isArray(entry.results) || entry.results.length > MAX_WATCHLIST_DOMAINS) throw new TypeError('A packed watchlist holds too many results. Nothing was changed.');
  return entry;
}

const acceptsEntry = (entry: Record<string, unknown>) => isPackedWatchlistEntry(entry) || Array.isArray(entry.results) && entry.results.length <= MAX_WATCHLIST_DOMAINS;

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
    return Array.isArray(changes) && changes.some(change => { const row = plainRecord(change); return row && ['observedAt', 'source', 'riskModelVersion'].some(key => Object.hasOwn(row, key)); });
  })) throw new TypeError('The time, publisher and risk model of a recorded change require Watchlist schema 8; historical evidence was not reinterpreted.');
  if (version !== null && version < 8 && [entry.results, entry.baseline].some(rows => Array.isArray(rows) && rows.some(value => {
    const row = plainRecord(value);
    return row && Object.hasOwn(row, 'observedAtBasis');
  }))) throw new TypeError('A receipt time requires Watchlist schema 8; historical evidence was not reinterpreted.');
  if (version !== null && version < 8 && Object.hasOwn(entry, 'outstanding')) throw new TypeError('Changes awaiting review require Watchlist schema 8; historical evidence was not reinterpreted.');
}

/**
 * Read a stored or supplied document. Every reader applies the same limit to the number of its objects and lists, and then
 * the limits for opened lists that a save applies, so that what opens here can also be saved again.
 */
export function normalizeWatchlistStore(raw: unknown, membership: 'recover' | 'exact' = 'recover'): WatchlistStore {
  assertWorkspaceInputGraph(raw, 'Watchlist store');
  const store = readWatchlists(raw, membership);
  if (!canOpen(measureOpenWatchlists(store.watchlists))) throw new UnpackedSizeError();
  return store;
}

/**
 * Lists that this application already opened. Opened records are many more objects than their packed form, so these are
 * bounded by the size that a document may open to. A document with its own schema is still read as one.
 */
export function normalizeWatchlistCollection(current: unknown): WatchlistCollection {
  const root = plainRecord(current);
  if (root && isEnvelope(root)) return normalizeWatchlistStore(current).watchlists;
  assertWatchlistInput(current);
  return readWatchlists(current, 'recover').watchlists;
}

/** The bounds and plain data that `normalizeWatchlistCollection` asks for before it reads anything. */
export function assertWatchlistInput(current: unknown): void {
  const root = plainRecord(current);
  if (root && isEnvelope(root)) assertWorkspaceInputGraph(current, 'Watchlist store');
  else assertWorkspaceInputGraph(current, 'Watchlists', { maximumBytes: MAX_WATCHLIST_OPEN_BYTES });
}

function readWatchlists(raw: unknown, membership: 'recover' | 'exact'): WatchlistStore {
  const root = plainRecord(raw), budget = { remaining: MAX_WATCHLIST_OPEN_BYTES, cells: MAX_WATCHLIST_OPEN_VALUES };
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
    const stored = plainRecord(rawEntry);
    if (!name || !stored || !acceptsEntry(stored)) {
      if (names) throw new TypeError('A selected watchlist is invalid or oversized.');
      continue;
    }
    const entry = openEntry(stored, watchlistStoreVersion(root), budget);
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

/** A save that does not fit. The earlier data stays as it was. */
export class WatchlistStorageError extends Error {
  override name = 'WatchlistStorageError';
}

/** What the lists take in storage, as every writer and reader measures it. */
export interface WatchlistStorageUse {
  /** The whole store. Marks for lists that await membership recovery do not count. */
  bytes: number;
  /** The records of changes awaiting review, over all lists. What is left of reviewed changes is part of them. */
  waitingBytes: number;
  open: WatchlistOpenSize;
  lists: readonly { name: string; bytes: number; historyBytes: number; waitingBytes: number; open: WatchlistOpenSize }[];
}

/**
 * What opened lists take. The counts of values, keys and text are exact for the records that a reader ends up with, whole
 * baselines and repeated keys included. The other two are what it counts before it builds them.
 */
export interface WatchlistOpenSize extends WorkspaceInputSize {
  /** Roughly the size of the packed parts as JSON. */
  estimate: number;
  /** Places for values, also for absent ones. */
  places: number;
}

const OPEN_GRAPH_LIMITS = boundedJsonLimitsForBytes(MAX_WATCHLIST_OPEN_BYTES);
const OPEN_LIMITS: Readonly<WatchlistOpenSize> = {
  values: OPEN_GRAPH_LIMITS.maximumValues, keys: OPEN_GRAPH_LIMITS.maximumKeys, stringCodeUnits: OPEN_GRAPH_LIMITS.maximumStringCodeUnits,
  estimate: MAX_WATCHLIST_OPEN_BYTES, places: MAX_WATCHLIST_OPEN_VALUES,
};
const OPEN_COUNTS = Object.keys(OPEN_LIMITS) as (keyof WatchlistOpenSize)[];
const canOpen = (size: WatchlistOpenSize) => OPEN_COUNTS.every(count => size[count] <= OPEN_LIMITS[count]);

/** The room for waiting changes. It is smaller than its own limit once the other data needs that space. */
const waitingRoom = ({ bytes, waitingBytes }: WatchlistStorageUse) => Math.min(MAX_WATCHLIST_OUTSTANDING_BYTES, MAX_WATCHLIST_STORE_BYTES - (bytes - waitingBytes));
/** Whether a save keeps lists of this size as they are. Otherwise it shortens the waiting changes of any list, or it is refused. */
export const savesUnshortened = (use: WatchlistStorageUse): boolean => use.waitingBytes <= waitingRoom(use) && canOpen(use.open);

/** The part of the nearest limit for opened lists that these lists take, all together and each. */
export function openLimitShare({ open, lists }: WatchlistStorageUse): { share: number; lists: ReadonlyMap<string, number> } {
  const share = (size: WatchlistOpenSize, count: keyof WatchlistOpenSize) => size[count] / OPEN_LIMITS[count];
  const nearest = OPEN_COUNTS.reduce((left, right) => share(open, right) > share(open, left) ? right : left);
  return { share: share(open, nearest), lists: new Map(lists.map(list => [list.name, share(list.open, nearest)])) };
}

/** The counts for one entry. `spend` packs it, or measures what packing it would spend. */
function measureOpenEntry<T>(entry: WatchlistEntry, spend: (budget: UnpackedBudget) => T): [T, WatchlistOpenSize] {
  const budget = unlimited(), result = spend(budget);
  return [result, { ...measureWorkspaceInput(entry), estimate: Number.MAX_SAFE_INTEGER - budget.remaining, places: Number.MAX_SAFE_INTEGER - budget.cells }];
}

/** The lists with their names, as one collection. */
function joinOpenSizes(lists: readonly { name: string; open: WatchlistOpenSize }[]): WatchlistOpenSize {
  const names = measureWorkspaceInput(Object.fromEntries(lists.map(({ name }) => [name, null])));
  const total = { values: names.values - lists.length, keys: names.keys, stringCodeUnits: names.stringCodeUnits, estimate: 0, places: 0 };
  for (const { open } of lists) for (const count of OPEN_COUNTS) total[count] += open[count];
  return total;
}

const measureOpenWatchlists = (watchlists: WatchlistCollection) =>
  joinOpenSizes(Object.entries(watchlists).map(([name, entry]) => ({ name, open: measureOpenEntry(entry, budget => packWatchlistEntry(entry, budget, false))[1] })));

/** Counts what a document opens to. The caller compares the counts with their limits. */
const unlimited = (): UnpackedBudget => ({ remaining: Number.MAX_SAFE_INTEGER, cells: Number.MAX_SAFE_INTEGER });
const jsonBytes = (value: unknown) => byteLength(JSON.stringify(value));

interface PackedWatchlists {
  document: PackedWatchlistStore;
  /** The size of `document` as JSON. */
  documentBytes: number;
  use: WatchlistStorageUse;
}

function packWatchlists(watchlists: WatchlistCollection): PackedWatchlists {
  const document: PackedWatchlistStore = { schema: WATCHLIST_SCHEMA, version: WATCHLIST_SCHEMA_VERSION, watchlists: {} };
  // The sizes are compared with their limits once waiting changes are fitted.
  const lists = Object.entries(watchlists).map(([name, entry]) => {
    const [packed, open] = measureOpenEntry(entry, budget => packWatchlistEntry(entry, budget));
    defineEntry(document.watchlists, name, packed);
    return { name, bytes: jsonBytes(packed), historyBytes: jsonBytes(packed.history), waitingBytes: packed.waiting ? jsonBytes(packed.waiting) : 0, open };
  });
  const recovering = Object.values(watchlists).filter(entry => entry.membershipRecovery).length;
  // The lists are most of the document and were just measured, so they are not written out again: "name":list, with commas between.
  const documentBytes = jsonBytes({ ...document, watchlists: {} }) + lists.reduce((sum, list) => sum + jsonBytes(list.name) + 1 + list.bytes, 0) + Math.max(0, lists.length - 1);
  return { document, documentBytes, use: { bytes: documentBytes - recovering * WATCHLIST_RECOVERY_METADATA_BYTES, waitingBytes: lists.reduce((sum, list) => sum + list.waitingBytes, 0), open: joinOpenSizes(lists), lists } };
}

/**
 * A domain whose waiting changes lose values so that the lists fit. The usual number of values for one field applies before
 * this and is not part of it.
 */
export interface ShortenedDomain {
  list: string;
  domain: string;
  /** The later values that it still lists. With none, it keeps only the changed fields, their times and counts. */
  values: number;
}
export type WatchlistShortening = readonly ShortenedDomain[];

interface FittedWatchlists extends PackedWatchlists {
  watchlists: WatchlistCollection;
  shortened: WatchlistShortening;
}

/** Shorten waiting changes until the packed store fits its limits. Null when that is not enough. `packed` is the packed form of exactly these lists. */
function fitWaitingChanges(watchlists: WatchlistCollection, packed = packWatchlists(watchlists)): FittedWatchlists | null {
  const { bytes, waitingBytes } = packed.use, rest = bytes - waitingBytes;
  if (rest > MAX_WATCHLIST_STORE_BYTES) throw new WatchlistStorageError('Watchlist storage is full. Export and remove a watchlist before saving more. Nothing was changed.');
  const allowed = waitingRoom(packed.use);
  if (waitingBytes <= allowed) return assertOpens({ ...packed, watchlists, shortened: [] });
  const names = Object.keys(watchlists).filter(name => watchlists[name]!.outstanding);
  const domains = names.map(name => new WatchlistDomains(packed.document.watchlists[name]!.domains));
  const fitted = fitOutstanding(names.map(name => ({ outstanding: watchlists[name]!.outstanding!, contexts: watchlistReviewContexts(watchlists[name]!), weight: outstandingWeight })), allowed,
    { list: (outstanding, index) => jsonBytes(packWaitingChanges(outstanding, domains[index]!, unlimited())), member: packedMemberSize });
  if (!fitted) return null;
  const output = { ...watchlists };
  const shortened: ShortenedDomain[] = [];
  names.forEach((name, index) => {
    const contexts = watchlistReviewContexts(watchlists[name]!), values = (member: OutstandingMember) => outstandingDetail(member, contexts).values;
    const before = new Map(watchlists[name]!.outstanding!.members.map(member => [member.domain, values(member)]));
    for (const member of fitted[index]!.members) {
      const kept = values(member);
      if (kept < before.get(member.domain)!) shortened.push({ list: name, domain: member.domain, values: kept });
    }
    defineEntry(output, name, { ...watchlists[name]!, outstanding: fitted[index]! });
  });
  return assertOpens({ ...packWatchlists(output), watchlists: output, shortened });
}

function assertOpens(fitted: FittedWatchlists): FittedWatchlists {
  if (!canOpen(fitted.use.open)) throw new WatchlistStorageError('These watchlists would be too large to open again. Export and remove a watchlist before saving more. Nothing was changed.');
  return fitted;
}

function fittedWatchlists(watchlists: WatchlistCollection, packed?: PackedWatchlists): FittedWatchlists {
  const fitted = fitWaitingChanges(watchlists, packed);
  if (!fitted) throw new WatchlistStorageError('Watchlist storage is full. Export and remove a watchlist, or review its waiting changes, before saving more. Nothing was changed.');
  return fitted;
}

export function assertWatchlistStoreBudget(watchlists: unknown): WatchlistStore {
  return { schema: WATCHLIST_SCHEMA, version: WATCHLIST_SCHEMA_VERSION, watchlists: fittedWatchlists(normalizeWatchlistCollection(watchlists)).watchlists };
}

/**
 * Lists that were just produced here from input that was already admitted. A new check adds to the waiting changes before
 * they are shortened, so the result is bounded here and not while it is read.
 */
export function fitProducedWatchlists(watchlists: WatchlistCollection): Pick<FittedWatchlists, 'watchlists' | 'shortened'> {
  const { watchlists: fitted, shortened } = fittedWatchlists(readWatchlists(watchlists, 'recover').watchlists);
  return { watchlists: fitted, shortened };
}

/** The lists as one packed document, as they are stored. Files hold `packWatchlistExchange` instead. */
export function packWatchlistStore(watchlists: unknown): PackedWatchlistStore {
  return fittedWatchlists(normalizeWatchlistCollection(watchlists)).document;
}

/**
 * The lists as every file holds them, whatever version the store has. The store still packs an entry in the layout of
 * version 9. If its layout changes, keep that packer for this function.
 */
export function packWatchlistExchange(watchlists: unknown): WatchlistExchange {
  const fitted = fittedWatchlists(normalizeWatchlistCollection(watchlists));
  assertWatchlistExchange(fitted.watchlists);
  return { schema: WATCHLIST_SCHEMA, version: WATCHLIST_EXCHANGE_VERSION, watchlists: fitted.document.watchlists };
}

type ReviewedStorageUse = WatchlistStorageUse & { reviewedBytes: ReadonlyMap<string, number> };

/**
 * Open a stored document as `normalizeWatchlistStore` does. `savedBytes` gives the size that `serializeWatchlistStore` would
 * write. One packed form answers this, the limits for opened lists and `storageUse`, so the lists are neither read nor packed
 * again. Both answers are about the lists as they were opened, so ask before the lists are handed on.
 */
export function openWatchlistStore(raw: unknown): { watchlists: WatchlistCollection; savedBytes: () => number; storageUse: () => ReviewedStorageUse } {
  assertWorkspaceInputGraph(raw, 'Watchlist store');
  const { watchlists } = readWatchlists(raw, 'recover'), packed = packWatchlists(watchlists);
  if (!canOpen(packed.use.open)) throw new UnpackedSizeError();
  return { watchlists, savedBytes: () => fittedWatchlists(watchlists, packed).documentBytes, storageUse: () => reviewedStorageUse(watchlists, packed) };
}

/**
 * Pack lists that `normalizeWatchlistCollection` just returned, with the size as JSON and the lists that the document holds.
 * Everything else is saved with `packWatchlistStore`. Ask for `storageUse` before the lists are handed on.
 */
export function packNormalizedWatchlists(watchlists: WatchlistCollection): { document: PackedWatchlistStore; bytes: number; watchlists: WatchlistCollection; storageUse: () => ReviewedStorageUse } {
  const fitted = fittedWatchlists(watchlists);
  return { document: fitted.document, bytes: fitted.documentBytes, watchlists: fitted.watchlists, storageUse: () => reviewedStorageUse(fitted.watchlists, fitted) };
}

/** The use of the lists as they are now. */
export const watchlistStorageUse = (watchlists: WatchlistCollection): ReviewedStorageUse => reviewedStorageUse(watchlists, packWatchlists(watchlists));

/** The use of the lists, with the part of each list's waiting changes for domains where every change is reviewed. That part goes first. */
function reviewedStorageUse(watchlists: WatchlistCollection, { document, use }: PackedWatchlists): ReviewedStorageUse {
  const reviewedBytes = new Map(use.lists.map(({ name, waitingBytes }): [string, number] => {
    const entry = watchlists[name]!, contexts = watchlistReviewContexts(entry), members = entry.outstanding?.members ?? [];
    const open = members.filter(member => outstandingDetail(member, contexts).waits);
    if (open.length === members.length) return [name, 0];
    const kept = open.length ? jsonBytes(packWaitingChanges({ ...entry.outstanding!, members: open }, new WatchlistDomains(document.watchlists[name]!.domains), unlimited())) : 0;
    return [name, Math.max(0, waitingBytes - kept)];
  }));
  return { ...use, reviewedBytes };
}

export function serializeWatchlistStore(watchlists: unknown): string {
  return JSON.stringify(packWatchlistStore(watchlists));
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
  assertWorkspaceInputGraph(importedRaw, 'Imported watchlist document');
  assertWorkspacePortableVersion(importedRaw, WATCHLIST_EXCHANGE_VERSION, 'Imported watchlist document');
  validateImportShape(importedRaw);
  const importedVersion = watchlistStoreVersion(importedRaw);
  if (importedVersion !== null && importedVersion > WATCHLIST_EXCHANGE_VERSION) {
    throw new Error(`This watchlist file uses newer schema ${importedVersion}. Update the app before importing it.`);
  }
  if (!WATCHLIST_EXPORT_SUPPORTED_VERSIONS.includes(Number(importedVersion))) {
    throw new Error('Expected a supported WHOISleuth watchlist export.');
  }
  const local = normalizeWatchlistCollection(localRaw);
  const source = watchlistMap(importedRaw) || {};
  const entries = Object.entries(source);
  let added = 0;
  let updated = 0;
  let skipped = Math.max(0, entries.length - MAX_WATCHLIST_INPUTS);
  const importedNames = new Set<string>(), budget = { remaining: MAX_WATCHLIST_OPEN_BYTES, cells: MAX_WATCHLIST_OPEN_VALUES };
  for (const [rawName, rawEntry] of entries.slice(0, MAX_WATCHLIST_INPUTS)) {
    const name = normalizeWatchlistName(rawName);
    const stored = plainRecord(rawEntry);
    if (!name || !stored || !acceptsEntry(stored)) {
      skipped++;
      continue;
    }
    const key = name.toLowerCase();
    const existing = matchingWatchlistName(local, name);
    if (importedNames.has(key) || (existing !== undefined && existing !== name)) {
      throw new TypeError('Imported watchlist names must be distinct, including letter case. No lists were changed.');
    }
    importedNames.add(key);
    const entry = openEntry(stored, importedVersion, budget);
    const normalized = normalizeWatchlistEntry(entry, { recoverLegacyMembership: importedVersion === 5 });
    if (conflictingProfileIds.size && normalized.domainMetadata.some(item =>
      item.contexts.some(context => context.brandProfileId !== null && conflictingProfileIds.has(context.brandProfileId))
      || item.candidate?.matches.some(match => conflictingProfileIds.has(match.brandProfileId))
    )) {
      throw new TypeError('These Watchlists refer to a saved Brand Profile identifier that may name a different Brand in this backup. Resolve the Brand Profile identifier collision, or update the app if it cannot read the Brand Profiles in this backup, before importing them.');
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
  const fitted = fitWaitingChanges(readWatchlists(local, 'recover').watchlists);
  return { watchlists: fitted?.watchlists ?? local, added, updated, skipped, shortened: fitted?.shortened ?? [] };
}

export function buildWatchlistExport(
  watchlists: unknown,
  nowIso: unknown = new Date().toISOString(),
) {
  const exportedAt = normalizeExplicitIsoTimestamp(nowIso);
  if (!exportedAt) throw new Error('Watchlist export time must use an explicit timezone.');
  const { watchlists: packed, ...identity } = packWatchlistExchange(watchlists);
  return { ...identity, exportedAt, watchlists: packed };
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
