// The saved form of one watchlist from schema 9. Current evidence, check
// history and waiting changes are three separate packed records, so each has
// its own size. They share one list of domains. A baseline row is written as
// its differences from the latest result, and a waiting change refers to the
// times of its own domain. Reading it gives exactly the entry that was packed.

import type { CompactWatchlistRecord, WatchlistComparableRecord, WatchlistEntry } from './watchlist-history.mts';
import type { OutstandingChange, OutstandingMember, OutstandingNames, OutstandingRun, OutstandingStep, WatchlistOutstanding } from './watchlist-outstanding.mts';
import { packRecords, spendUnpacked, takeCells, unpackRecords, type PackedRecords, type UnpackedBudget } from './packed-records.mts';

export interface PackedWatchlistEntry {
  updatedAt: string | null;
  /** Members in their saved order, then domains that only the history still names. */
  domains: string[];
  current: PackedRecords;
  history: PackedRecords;
  waiting?: PackedRecords;
  membershipRecovery?: 'legacy_overflow';
}

type Row = Record<string, unknown>;

/** Fields of a result that describe its check and not a last-known value. A baseline never has them. */
const CHECK_FIELDS = new Set(['domain', 'observedAt', 'observedAtBasis']);

const invalid = (): never => { throw new TypeError('The packed watchlist is invalid. Nothing was changed.'); };
const row = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : invalid();
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(row) : invalid();
const same = (left: unknown, right: unknown): boolean => left === right || typeof left === 'object' && typeof right === 'object' && JSON.stringify(left) === JSON.stringify(right);

/** Gives each domain its place in the shared list. */
export class WatchlistDomains {
  readonly list: string[];
  readonly #places: Map<string, number>;
  constructor(list: readonly string[] = []) { this.list = [...list]; this.#places = new Map(list.map((domain, place) => [domain, place])); }
  place(domain: string, budget: UnpackedBudget): number {
    spendUnpacked(budget, domain.length);
    let place = this.#places.get(domain);
    if (place === undefined) { place = this.list.push(domain) - 1; this.#places.set(domain, place); }
    return place;
  }
}

/** What a baseline row changes in its result: other values, and the names of fields that it does not have. */
function baselineDifference(result: CompactWatchlistRecord, baseline: WatchlistComparableRecord | undefined): Row {
  if (baseline?.domain !== result.domain) return invalid();
  const difference: Row = {}, without: string[] = [];
  for (const [field, value] of Object.entries(baseline)) if (field !== 'domain' && (CHECK_FIELDS.has(field) || !same(value, result[field]))) difference[field] = value;
  for (const field of Object.keys(result)) if (!CHECK_FIELDS.has(field) && baseline[field] === undefined && result[field] !== undefined) without.push(field);
  return without.length ? { ...difference, without } : difference;
}

/** A baseline is a copy of its result, so it takes as many places again. */
const takeBaseline = (result: Readonly<Row>, budget: UnpackedBudget) =>
  takeCells(budget, Object.values(result).reduce<number>((count, value) => value === undefined ? count : count + 1, 0));

function readBaseline(result: Row, difference: Row, budget: UnpackedBudget): Row {
  takeBaseline(result, budget);
  const { without = [], ...changed } = difference;
  if (!Array.isArray(without) || without.length > Object.keys(result).length) return invalid();
  const baseline = Object.fromEntries(Object.entries(result).filter(([field]) => (field === 'domain' || !CHECK_FIELDS.has(field)) && !without.includes(field)));
  return { ...baseline, ...changed, domain: result.domain };
}

const timed = (step: { at: unknown; recordedBy?: unknown }, time: (value: unknown) => unknown) =>
  ({ ...step, at: time(step.at), ...(step.recordedBy === undefined ? {} : { recordedBy: time(step.recordedBy) }) });
const spanned = <T extends { firstAt: unknown; lastAt: unknown }>(run: T, time: (value: unknown) => unknown) => ({ ...run, firstAt: time(run.firstAt), lastAt: time(run.lastAt) });

/** The waiting changes on their own, which is also how their share of the storage is measured. */
export function packWaitingChanges({ from, earlier, members }: WatchlistOutstanding, domains: WatchlistDomains, budget: UnpackedBudget, write = true): PackedRecords {
  return packRecords({ from, earlier, members: members.map(({ domain, changes, shortened, sets, ...rest }) => {
    const steps = changes.flatMap(change => change.steps), runs = [...changes.flatMap(change => change.skipped ?? []), ...shortened ?? []];
    const times = [...new Set([...steps.flatMap(step => [step.at, step.recordedBy]), ...runs.flatMap(run => [run.firstAt, run.lastAt])])].filter(time => typeof time === 'string').sort();
    const places = new Map<unknown, number>(times.map((time, index) => [time, index])), time = (value: unknown) => places.get(value) ?? value;
    return { domain: domains.place(domain, budget), ...rest, times,
      changes: changes.map((change: OutstandingChange) => ({ ...change, steps: change.steps.map((step: OutstandingStep) => timed(step, time)),
        ...(change.skipped ? { skipped: change.skipped.map((run: OutstandingRun) => spanned(run, time)) } : {}) })),
      ...(shortened ? { shortened: shortened.map(run => spanned(run, time)) } : {}),
      ...(sets ? { sets: sets.map(set => ({ count: Number(set.slice(0, set.indexOf(':'))), sum: set.slice(set.indexOf(':') + 1) })) } : {}) };
  }) }, budget, write);
}

const valueSize = (value: unknown): number => typeof value === 'string' ? value.length + 5 : Array.isArray(value) ? value.reduce<number>((sum, item) => sum + valueSize(item), 2) : 2;
const namesSize = ({ ids = [], mark }: OutstandingNames) => 2 + 8 * ids.length + (mark ? 8 : 0);

/** About what one member adds to the packed waiting changes. A different text is written once, and most numbers need a digit or two. */
export function packedMemberSize({ changes, shortened = [], reviews, sets = [] }: OutstandingMember): number {
  const steps = changes.flatMap(change => change.steps), runs = [...changes.flatMap(change => change.skipped ?? []), ...shortened];
  const times = new Set([...steps.flatMap(step => [step.at, step.recordedBy]), ...runs.flatMap(run => [run.firstAt, run.lastAt])]);
  const sum = <T,>(items: readonly T[], size: (item: T) => number) => items.reduce((total, item) => total + size(item), 0);
  return 6 + 5 * times.size + sum(changes, change => 6 + valueSize(change.before) + (change.riskModelVersion === undefined ? 0 : 2)) + sum(steps, step => 4 + valueSize(step.value) + (step.prior ? 8 : 0))
    + sum(runs, run => 4 + namesSize(run)) + sum(shortened, run => run.fields.length) + sum(reviews, review => 16 + (review.settled ? namesSize(review.settled) : 0)) + 10 * sets.length;
}

function readWaitingChanges(packed: unknown, domain: (place: unknown) => string, budget: UnpackedBudget): Row {
  const { members, ...waiting } = unpackRecords(packed, budget);
  return { ...waiting, members: rows(members).map(({ domain: place, times, changes, shortened, sets, ...rest }) => {
    if (!Array.isArray(times)) return invalid();
    const time = (value: unknown) => typeof value === 'number' ? times[value] ?? invalid() : value;
    const span = (run: Row) => spanned(run as Row & { firstAt: unknown; lastAt: unknown }, time);
    return { domain: domain(place), ...rest,
      changes: rows(changes).map(change => ({ ...change, steps: rows(change.steps).map(step => timed(step as Row & { at: unknown }, time)),
        ...(change.skipped === undefined ? {} : { skipped: rows(change.skipped).map(span) }) })),
      ...(shortened === undefined ? {} : { shortened: rows(shortened).map(span) }),
      ...(sets === undefined ? {} : { sets: rows(sets).map(set => `${set.count}:${set.sum}`) }) };
  }) };
}

/** Pack a normalised entry. The budget counts what a reader will have to open again, which is all that happens without `write`. */
export function packWatchlistEntry(entry: WatchlistEntry, budget: UnpackedBudget, write = true): PackedWatchlistEntry {
  const domains = new WatchlistDomains(), place = (domain: string) => domains.place(domain, budget);
  const domainMetadata = entry.domainMetadata.map(({ domain, candidate, ...rest }) => ({ domain: place(domain), ...rest,
    // A candidate is always the member itself, so its name is not written twice.
    candidate: candidate && { ...candidate, domain: candidate.domain === domain ? undefined : candidate.domain } }));
  if (entry.baseline.length !== entry.results.length) invalid();
  for (const result of entry.results) takeBaseline(result, budget);
  const current = packRecords({
    domainMetadata,
    results: entry.results.map(result => ({ ...result, domain: place(result.domain) })),
    baseline: entry.results.map((result, index) => baselineDifference(result, entry.baseline[index])),
  }, budget, write);
  const history = packRecords({ events: entry.history.map(event => ({ ...event, changes: event.changes.map(change => ({ ...change, domain: place(change.domain) })) })) }, budget, write);
  const waiting = entry.outstanding && packWaitingChanges(entry.outstanding, domains, budget, write);
  return { updatedAt: entry.updatedAt, domains: domains.list, current, history, ...(waiting ? { waiting } : {}),
    ...(entry.membershipRecovery ? { membershipRecovery: entry.membershipRecovery } : {}) };
}

export const isPackedWatchlistEntry = (entry: Readonly<Row>): boolean => ['domains', 'current', 'waiting'].some(key => Object.hasOwn(entry, key));

/** Read a packed entry back as ordinary records. The caller still has to normalise them like any other input. */
export function unpackWatchlistEntry(packed: Readonly<Row>, budget: UnpackedBudget): Row {
  const { updatedAt, domains, current, history, waiting, membershipRecovery, ...rest } = packed;
  if (Object.keys(rest).length || !Array.isArray(domains) || domains.some(domain => typeof domain !== 'string')) return invalid();
  const domain = (place: unknown): string => {
    const name = typeof place === 'number' ? domains[place] as string | undefined : undefined;
    if (name === undefined) return invalid();
    spendUnpacked(budget, name.length);
    return name;
  };
  const evidence = unpackRecords(current, budget), results = rows(evidence.results).map(result => ({ ...result, domain: domain(result.domain) })), differences = rows(evidence.baseline);
  if (differences.length !== results.length) return invalid();
  return { updatedAt, results, baseline: results.map((result, index) => readBaseline(result, differences[index]!, budget)),
    history: rows(unpackRecords(history, budget).events).map(event => ({ ...event, changes: rows(event.changes).map(change => ({ ...change, domain: domain(change.domain) })) })),
    domainMetadata: rows(evidence.domainMetadata).map(member => {
      const name = domain(member.domain);
      return { ...member, domain: name, candidate: member.candidate ? { ...row(member.candidate), domain: row(member.candidate).domain ?? name } : null };
    }),
    ...(waiting === undefined ? {} : { outstanding: readWaitingChanges(waiting, domain, budget) }),
    ...(membershipRecovery === undefined ? {} : { membershipRecovery }) };
}
