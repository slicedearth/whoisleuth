// An opt-in Watchlist file that states what a reader has to know about it. The default export stays the plain Watchlist
// file. This one has its own schema, so a reader that does not know it, such as an earlier release or the CLI, refuses the
// whole file before it changes anything. Inside is an unchanged Watchlist export, and beside it a short list of capabilities.
//
// A required capability changes what the lists mean, so an unknown one refuses the file. An optional one can be left out
// without misreading the lists, but only after a person agreed to it by name, because the store cannot keep it. A capability
// holds counts and nothing else: no text, no nested data and no target.

import { MAX_WATCHLIST_PORTABLE_BYTES, serialiseWorkspacePortableJson } from '../contracts/workspace-portability.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { assertWorkspaceInputGraph, ordinaryWorkspaceRecord } from './hostile-input.mts';
import { watchlistActiveDomains, watchlistOutstanding } from './watchlist-history.mts';
import { domainsAwaitingReview } from './watchlist-outstanding-summary.mts';
import { buildWatchlistExport, matchingWatchlistName, mergeWatchlistStores, normalizeWatchlistCollection, type WatchlistCollection, type WatchlistEntry } from './watchlist-store.mts';

export const WATCHLIST_CAPABILITY_FILE_SCHEMA = 'whoisleuth.watchlists-with-capabilities';
export const WATCHLIST_CAPABILITY_FILE_VERSION = 1;
export const MAX_WATCHLIST_FILE_CAPABILITIES = 8;
/** The counts that one capability can state. */
export const MAX_WATCHLIST_CAPABILITY_COUNTS = 8;

export type WatchlistFileCapability = Readonly<{ id: string; version: number; required: boolean; counts: Readonly<Record<string, number>> }>;
export type WatchlistCapabilityFile = Readonly<{
  schema: typeof WATCHLIST_CAPABILITY_FILE_SCHEMA;
  version: typeof WATCHLIST_CAPABILITY_FILE_VERSION;
  capabilities: readonly WatchlistFileCapability[];
  /** A Watchlist export exactly as `buildWatchlistExport` writes it. */
  file: unknown;
}>;

/** What this version understands. A capability that says more gets a new version, which this version then does not know. */
const KNOWN: Readonly<Record<string, Readonly<{ version: number; required: boolean; counts: readonly string[] }>>> = Object.freeze({
  /** Earlier checks and waiting changes were left out, so the lists do not show that nothing changed before. */
  'history-omitted': { version: 1, required: true, counts: ['checks', 'waiting-domains'] },
  /** How many lists and active domains the file was written with. A shortened or edited file no longer matches. */
  'record-totals': { version: 1, required: false, counts: ['lists', 'domains'] },
});
const TOKEN = /^[a-z][a-z0-9-]{0,39}$/u;

const malformed = (detail: string) => new Error(`This Watchlist file is not valid: ${detail}. No lists were changed.`);
const partName = ({ id, version }: WatchlistFileCapability) => `${id} (version ${version})`;
const isKnown = ({ id, version }: WatchlistFileCapability) => Object.hasOwn(KNOWN, id) && KNOWN[id]!.version === version;
const byteLength = (text: string) => new TextEncoder().encode(text).byteLength;

function exactRecord(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  const item = ordinaryWorkspaceRecord(value, 'Imported watchlist document');
  if (!item || Object.keys(item).length !== keys.length || keys.some(key => !Object.hasOwn(item, key))) throw malformed(`${label} has missing or unknown fields`);
  return item;
}

function readCapability(value: unknown): WatchlistFileCapability {
  const { id, version, required, counts } = exactRecord(value, ['id', 'version', 'required', 'counts'], 'a capability');
  const stated = ordinaryWorkspaceRecord(counts, 'Imported watchlist document');
  if (typeof id !== 'string' || !TOKEN.test(id) || !Number.isSafeInteger(version) || Number(version) < 1 || typeof required !== 'boolean'
    || !stated || Object.keys(stated).length > MAX_WATCHLIST_CAPABILITY_COUNTS) throw malformed('a capability has an unsupported form');
  if (Object.entries(stated).some(([name, count]) => !TOKEN.test(name) || !Number.isSafeInteger(count) || Number(count) < 0 || Object.is(count, -0))) {
    throw malformed('a capability can hold only whole counts');
  }
  const capability = { id, version: Number(version), required, counts: stated as Record<string, number> };
  // A future revision of a required part must never be imported as a discardable extra.
  if (!required && Object.hasOwn(KNOWN, id) && KNOWN[id]!.required) throw malformed(`${id} is required`);
  if (isKnown(capability)) {
    const { required: expected, counts: names } = KNOWN[id]!;
    if (required !== expected || Object.keys(stated).length !== names.length || names.some(name => !Object.hasOwn(stated, name))) {
      throw malformed(`${id} does not state what it has to state`);
    }
  }
  return capability;
}

/** Whether this is such a file at all, whatever its version is. */
export const isWatchlistCapabilityFile = (raw: unknown): boolean =>
  raw !== null && typeof raw === 'object' && Object.getOwnPropertyDescriptor(raw, 'schema')?.value === WATCHLIST_CAPABILITY_FILE_SCHEMA;

/**
 * Read the file as it is, with every capability that it states, so that writing the result again loses nothing. A required
 * capability that is not known here refuses it. The lists are checked against the known capabilities, but nothing is merged.
 */
export const readWatchlistCapabilityFile = (raw: unknown): WatchlistCapabilityFile => openCapabilityFile(raw).document;

/** The checked file, with its lists as an empty workspace would import them. */
function openCapabilityFile(raw: unknown): Readonly<{ document: WatchlistCapabilityFile; watchlists: WatchlistCollection }> {
  assertWorkspaceInputGraph(raw, 'Imported watchlist document');
  if (!isWatchlistCapabilityFile(raw)) throw malformed('it has another schema');
  const { version } = raw as { version?: unknown };
  if (Number.isSafeInteger(version) && Number(version) > WATCHLIST_CAPABILITY_FILE_VERSION) {
    throw new Error(`This Watchlist file uses newer format ${String(version)}. Update the app before importing it. No lists were changed.`);
  }
  if (version !== WATCHLIST_CAPABILITY_FILE_VERSION) throw malformed('its version is not supported');
  const { capabilities: stated, file } = exactRecord(raw, ['schema', 'version', 'capabilities', 'file'], 'the file');
  if (!Array.isArray(stated) || !stated.length || stated.length > MAX_WATCHLIST_FILE_CAPABILITIES) throw malformed(`it needs 1 to ${MAX_WATCHLIST_FILE_CAPABILITIES} capabilities`);
  const capabilities = stated.map(readCapability);
  if (new Set(capabilities.map(({ id }) => id)).size !== capabilities.length) throw malformed('a capability is stated twice');
  const unknown = capabilities.filter(capability => capability.required && !isKnown(capability));
  if (unknown.length) {
    throw new Error(`This Watchlist file needs ${unknown.map(partName).join(', ')}, which this version does not know. Update the app, or ask for a full export. No lists were changed.`);
  }
  const nested = exactRecord(file, ['schema', 'version', 'exportedAt', 'watchlists'], 'the enclosed export');
  if (!normalizeExplicitIsoTimestamp(nested.exportedAt)) throw malformed('the enclosed export has no valid time');
  // Read on their own, so that a list that an import would skip cannot go unnoticed.
  const { watchlists, skipped } = mergeWatchlistStores({}, file), entries = Object.values(watchlists);
  if (skipped) throw malformed('some of its lists cannot be read');
  const counts = (id: string) => capabilities.find(item => item.id === id && isKnown(item))?.counts;
  const totals = counts('record-totals'), omitted = counts('history-omitted');
  if (totals && (totals.lists !== entries.length || totals.domains !== activeDomains(entries))) {
    throw malformed('it does not hold the lists and domains that it states, so it may have been shortened or edited');
  }
  if (omitted && (entries.some(holdsHistory) || (omitted.checks || omitted['waiting-domains']) && entries.every(entry => watchlistOutstanding(entry).earlier === 'known'))) {
    throw malformed('it states that check history was left out, but its lists say otherwise');
  }
  return { document: { schema: WATCHLIST_CAPABILITY_FILE_SCHEMA, version: WATCHLIST_CAPABILITY_FILE_VERSION, capabilities, file }, watchlists };
}

const activeDomains = (entries: readonly WatchlistEntry[]) => entries.reduce((total, entry) => total + watchlistActiveDomains(entry).length, 0);
/** The first save of a list is an event without a check. A list without history gets one when it is read. */
const checksOf = (entry: WatchlistEntry) => entry.history.filter(event => event.mode !== 'saved' || event.changeCount > 0 || event.changes.length > 0);
const holdsHistory = (entry: WatchlistEntry) => checksOf(entry).length > 0 || watchlistOutstanding(entry).members.length > 0;

/** Preserve readable formatting when it fits, as the default export does. A file that would be too large is not written. */
export function serializeWatchlistCapabilityFile({ schema, version, capabilities, file }: WatchlistCapabilityFile): string {
  const value = { schema, version, capabilities, file }, formatted = serialiseWorkspacePortableJson(value);
  if (byteLength(formatted) <= MAX_WATCHLIST_PORTABLE_BYTES) return formatted;
  const compact = JSON.stringify(value);
  if (byteLength(compact) > MAX_WATCHLIST_PORTABLE_BYTES) throw new Error('These lists do not fit in a file of this kind. Use the full export. No file was written.');
  return compact;
}

/**
 * The lists with their domains, latest values, comparison values and Brand context, without earlier checks and the changes that
 * wait for review. What changed before is then recorded as unknown, never as nothing.
 */
export function buildWatchlistsWithoutHistory(watchlists: unknown, nowIso?: unknown): WatchlistCapabilityFile {
  const lists = normalizeWatchlistCollection(watchlists), entries = Object.values(lists);
  const paused = Object.entries(lists).find(([, entry]) => entry.membershipRecovery);
  if (paused) throw new Error(`"${paused[0]}" is paused for membership recovery, so its history has to stay with it. Use the full export. No file was written.`);
  const kept = Object.fromEntries(Object.entries(lists).map(([name, entry]): [string, WatchlistEntry] => {
    const waiting = watchlistOutstanding(entry);
    return [name, { ...entry, history: [], outstanding: holdsHistory(entry) || waiting.earlier === 'unknown' ? { from: null, earlier: 'unknown', members: [] } : waiting }];
  }));
  return {
    schema: WATCHLIST_CAPABILITY_FILE_SCHEMA, version: WATCHLIST_CAPABILITY_FILE_VERSION,
    capabilities: [
      { id: 'history-omitted', version: 1, required: true, counts: {
        checks: entries.reduce((total, entry) => total + checksOf(entry).length, 0),
        'waiting-domains': entries.reduce((total, entry) => total + domainsAwaitingReview(entry).length, 0),
      } },
      { id: 'record-totals', version: 1, required: false, counts: { lists: entries.length, domains: activeDomains(entries) } },
    ],
    file: buildWatchlistExport(kept, nowIso),
  };
}

/** The optional parts that an import cannot keep, each with its name and version. A person agrees to leave out exactly these. */
export const unknownWatchlistParts = (raw: unknown): string[] => isWatchlistCapabilityFile(raw) ? unknownParts(readWatchlistCapabilityFile(raw)) : [];

const unknownParts = ({ capabilities }: WatchlistCapabilityFile) => capabilities.filter(capability => !isKnown(capability)).map(partName).sort();

/**
 * Add the lists of such a file to the saved ones. Every refusal comes before anything is returned, and either all of its lists
 * are read or none is. `leaveOut` names the optional parts that a person agreed to leave out.
 */
export function mergeWatchlistCapabilityFile(local: unknown, raw: unknown, leaveOut: readonly string[] = []) {
  const { document, watchlists } = openCapabilityFile(raw), lost = unknownParts(document);
  if (JSON.stringify(lost) !== JSON.stringify([...leaveOut].sort())) {
    throw new Error(lost.length ? `This Watchlist file also holds ${lost.join(', ')}, which this version cannot keep. No lists were changed.`
      : 'This Watchlist file no longer holds the parts that were to be left out. No lists were changed.');
  }
  const omitted = document.capabilities.find(({ id }) => id === 'history-omitted')?.counts ?? null;
  if (omitted) {
    // A merge replaces the history of an older saved list. That history would be lost, because this file has none.
    const saved = normalizeWatchlistCollection(local), existing = Object.keys(watchlists).map(name => matchingWatchlistName(saved, name)).find(name => name !== undefined);
    if (existing !== undefined) throw new Error(`"${existing}" is already saved here, and this file leaves out check history. It can only add new lists. Import a full export instead. No lists were changed.`);
  }
  const result = mergeWatchlistStores(local, document.file);
  if (omitted && result.skipped) throw new Error('Some lists of this file could not be added, because too many lists are saved here. No lists were changed.');
  return { ...result, omitted: omitted && { checks: omitted.checks!, waitingDomains: omitted['waiting-domains']! } };
}
