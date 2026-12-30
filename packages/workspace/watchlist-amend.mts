// Changes the reviews or the watch contexts of a few domains without opening the rest of their list again. The change itself, and
// the check of what it returns, are those of every other save. They receive only the affected domains. The other domains, the
// check history and every other column stay as they are stored, and the result is what saving the whole collection would
// write. Whatever cannot be shown here to come out the same is left to that save.

import { normalizeWatchDomainMetadata } from './brand-candidate-workflow.mts';
import { measureWorkspaceInput } from './hostile-input.mts';
import { isLockedData } from './locked-plain-data.mts';
import { OpenedPackedRecords, type UnpackedBudget } from './packed-records.mts';
import { readReviews } from './watchlist-outstanding.mts';
import type { PackedWatchlistEntry } from './watchlist-packed.mts';
import { normalizeWatchlistCollection, savesUnshortened, type WatchlistCollection, type WatchlistEntry, type WatchlistOpenSize, type WatchlistStorageUse } from './watchlist-store.mts';

/** A page of changes is much smaller. Beyond this, the ordinary save does the work away from the page. */
export const MAX_AMENDED_DOMAINS = 200;

export interface WatchlistAmendment {
  name: string;
  /** Every domain that the change may touch. */
  domains: readonly string[];
  /** Whether the change also asks for the saved evidence of these domains. */
  evidence: boolean;
  apply: (lists: WatchlistCollection) => WatchlistCollection;
}
export interface AmendedWatchlists {
  watchlists: WatchlistCollection;
  /** The list's record. It is the very record that came in when nothing changed. */
  entry: PackedWatchlistEntry;
  /** What the lists take now. */
  use: WatchlistStorageUse;
}

const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
const placesOf = (rows: readonly { domain: string }[], domains: ReadonlySet<string>) => rows.flatMap(({ domain }, place) => domains.has(domain) ? [place] : []);
/** Everything except the two parts that may change. */
const kept = ({ domainMetadata, outstanding, ...entry }: WatchlistEntry) => JSON.stringify([entry, domainMetadata.map(row => ({ ...row, contexts: null })),
  outstanding && { ...outstanding, members: outstanding.members.map(member => ({ ...member, reviews: null })) }]);

/** One column with new values at some places. `read` gives every stored value the form in which it is saved. */
function replaceCells<T>(records: OpenedPackedRecords, path: string, read: (cells: unknown[]) => T[], places: readonly number[], before: readonly T[], after: readonly T[]) {
  const stored = read(records.read(path)), next = [...stored];
  if (places.length !== after.length || places.some((place, index) => JSON.stringify(stored[place]) !== JSON.stringify(before[index]))) return null;
  places.forEach((place, index) => { next[place] = after[index]!; });
  return records.replace(path, stored, next);
}

const difference = (before: unknown, after: unknown, spent: UnpackedBudget): WatchlistOpenSize => {
  const from = measureWorkspaceInput(before), to = measureWorkspaceInput(after);
  return { values: to.values - from.values, keys: to.keys - from.keys, stringCodeUnits: to.stringCodeUnits - from.stringCodeUnits, estimate: spent.remaining, places: spent.cells };
};
const grown = (size: WatchlistOpenSize, by: readonly WatchlistOpenSize[]): WatchlistOpenSize => by.reduce((sum, part) => ({ values: sum.values + part.values, keys: sum.keys + part.keys,
  stringCodeUnits: sum.stringCodeUnits + part.stringCodeUnits, estimate: sum.estimate + part.estimate, places: sum.places + part.places }), size);

/**
 * `watchlists` were opened from stored records of which `stored` is the one for the named list, and `use` is what they take. They
 * have to be locked since then, because only the changed parts are compared with the record again.
 * Null leaves the change to the ordinary save, which also gives the reason when it refuses one.
 */
export function amendWatchlist(watchlists: WatchlistCollection, use: WatchlistStorageUse, stored: PackedWatchlistEntry, { name, domains, evidence, apply }: WatchlistAmendment): AmendedWatchlists | null {
  const entry = Object.hasOwn(watchlists, name) ? watchlists[name] : undefined, size = use.lists.find(list => list.name === name), wanted = new Set(domains);
  if (!isLockedData(watchlists) || !entry || !size || entry.membershipRecovery || Boolean(entry.outstanding) !== Boolean(stored.waiting) || wanted.size > MAX_AMENDED_DOMAINS || jsonBytes(stored) !== size.bytes) return null;
  const places = { domainMetadata: placesOf(entry.domainMetadata, wanted), members: placesOf(entry.outstanding?.members ?? [], wanted) };
  if (places.domainMetadata.length !== wanted.size) return null;

  const seen = <T extends { domain: string }>(rows: readonly T[]) => evidence ? rows.filter(({ domain }) => wanted.has(domain)) : [];
  const before = normalizeWatchlistCollection({ [name]: { ...entry, history: [], results: seen(entry.results), baseline: seen(entry.baseline), domainMetadata: places.domainMetadata.map(place => entry.domainMetadata[place]!),
    ...(entry.outstanding ? { outstanding: { ...entry.outstanding, members: places.members.map(place => entry.outstanding!.members[place]!) } } : {}) } })[name];
  const changed = before && apply({ [name]: before }), after = changed && Object.keys(changed).length === 1 ? normalizeWatchlistCollection(changed)[name] : undefined;
  // The rows keep their places, and nothing but contexts and reviews may differ.
  if (!before || !after || kept(before) !== kept(after) || before.domainMetadata.length !== places.domainMetadata.length || (before.outstanding?.members.length ?? 0) !== places.members.length
    || before.domainMetadata.some((row, index) => row.domain !== entry.domainMetadata[places.domainMetadata[index]!]!.domain)
    || before.outstanding?.members.some((member, index) => member.domain !== entry.outstanding!.members[places.members[index]!]!.domain)) return null;

  const contexts = [before, after].map(value => value.domainMetadata.map(row => row.contexts)), reviews = [before, after].map(value => value.outstanding?.members.map(member => member.reviews) ?? []);
  const same = ([left, right]: readonly unknown[]) => JSON.stringify(left) === JSON.stringify(right);
  const current = new OpenedPackedRecords(stored.current), waiting = stored.waiting ? new OpenedPackedRecords(stored.waiting) : null;
  let packed = stored, next = entry;
  const sizes: WatchlistOpenSize[] = [];
  if (!same(contexts)) {
    const replaced = replaceCells(current, 'domainMetadata[].contexts', cells => normalizeWatchDomainMetadata(cells.map((value, place) => ({ domain: entry.domainMetadata[place]!.domain, contexts: value }))).map(row => row.contexts),
      places.domainMetadata, contexts[0]!, contexts[1]!);
    if (!replaced) return null;
    packed = { ...packed, current: replaced.packed };
    sizes.push(difference(contexts[0], contexts[1], replaced.spent));
    const domainMetadata = [...entry.domainMetadata];
    places.domainMetadata.forEach((place, index) => { domainMetadata[place] = after.domainMetadata[index]!; });
    next = { ...next, domainMetadata };
  }
  if (!same(reviews)) {
    const replaced = waiting && replaceCells(waiting, 'members[].reviews', cells => cells.map(readReviews), places.members, reviews[0]!, reviews[1]!);
    if (!replaced) return null;
    packed = { ...packed, waiting: replaced.packed };
    sizes.push(difference(reviews[0], reviews[1], replaced.spent));
    const members = [...entry.outstanding!.members];
    places.members.forEach((place, index) => { members[place] = after.outstanding!.members[index]!; });
    next = { ...next, outstanding: { ...entry.outstanding!, members } };
  }
  if (packed === stored) return { watchlists, entry: stored, use };

  const list = { ...size, bytes: jsonBytes(packed), waitingBytes: packed.waiting ? jsonBytes(packed.waiting) : 0, open: grown(size.open, sizes) };
  const total: WatchlistStorageUse = { bytes: use.bytes + list.bytes - size.bytes, waitingBytes: use.waitingBytes + list.waitingBytes - size.waitingBytes, open: grown(use.open, sizes),
    lists: use.lists.map(item => item === size ? list : item) };
  return savesUnshortened(total) ? { watchlists: { ...watchlists, [name]: next }, entry: packed, use: total } : null;
}
