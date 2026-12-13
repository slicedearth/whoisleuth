// Browser-side comparison of two rechecks of one DNS change rehearsal. It reuses the shared single-recheck verifier
// unchanged and is kept out of the module the CLI imports, so the installed command does not carry it.

import { reviewDnsChange, reviewDnsChangeMx, type DnsChangeObservation, type DnsChangeRecheck, type DnsChangeRecheckObservation, type DnsChangeRowState, type readDnsChangePlan } from './dns-change-verification.mts';

/** Delegation comparison alone does not need an earlier MX observation. */
export function earlierRecheckObservation(observation: DnsChangeRecheckObservation): DnsChangeRecheckObservation {
  const { domain, exportedAt, registryNs, registryDs, recursiveNs, authorities } = observation;
  return { domain, exportedAt, registryNs, registryDs, recursiveNs, authorities };
}

/** Compare the two resolver answers without affecting either delegation gate. */
export function compareRecheckMx(plan: ReturnType<typeof readDnsChangePlan>, earlier: DnsChangeObservation, current: ReturnType<typeof reviewDnsChangeMx>) {
  const previous = reviewDnsChangeMx(plan, earlier);
  const state = !previous.observed || !current.observed ? 'not_comparable'
    : !observedInOrder(previous.observedAt, current.observedAt) ? 'unordered'
      : sameRecordSet(previous.observed, current.observed) && previous.observedOutcome === current.observedOutcome ? 'same' : 'changed';
  return { previous, state };
}

/**
 * The identity a row may be paired on across two rechecks. A direct sample is identified by its nameserver and sampled
 * address, never by its position, so different authoritative samples are not interchangeable; a sample whose address
 * was not retained cannot be paired at all.
 */
function rowIdentity(source: string, record: string, address: string | null): string | null {
  const direct = /^(Direct nameserver · .+?)(?: · sample \d+)?$/u.exec(source);
  if (!direct) return `${source}|${record}`;
  return address ? `${direct[1]}|${record}|${address}` : null;
}

type RecheckSide = Readonly<{ state: DnsChangeRowState; observedAt: string | null; reason: DnsChangeRecheck['reason'] | null; observed: readonly string[] | null }>;
export type DnsChangeRecheckChange = RecheckSide & Readonly<{
  source: string; record: string; address: string | null;
  /** The paired row from the other recheck, or null when that recheck has no row with this exact identity. */
  earlier: RecheckSide | null;
}>;

/** Two complete answers are the same record set regardless of order or repetition. */
function sameRecordSet(left: readonly string[], right: readonly string[]): boolean {
  const a = [...new Set(left)].sort(), b = [...new Set(right)].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** Direction exists only when both paired rows carry observation times and the earlier one is strictly older. */
function observedInOrder(earlier: string | null, later: string | null): boolean {
  const before = earlier ? Date.parse(earlier) : Number.NaN, after = later ? Date.parse(later) : Number.NaN;
  return Number.isFinite(before) && Number.isFinite(after) && before < after;
}

/**
 * What changed between two rechecks of the same rehearsal. Both are reviewed independently and keep their own strict
 * result; rows pair only on exact source, record and sampled address. Direction comes from each paired row's own
 * observation time, never from when a file was saved: equal, missing or reversed times are shown as unordered context
 * and never as progress. The current recheck decides every current state, so an earlier match never offsets a blocker.
 */
export function compareDnsChangeRechecks(plan: ReturnType<typeof readDnsChangePlan>, earlierObservation: DnsChangeRecheckObservation, laterObservation: DnsChangeRecheckObservation) {
  const earlier = reviewDnsChange(plan, earlierObservation), later = reviewDnsChange(plan, laterObservation);
  // An observation without a usable direct sample cannot pair one: a portable Lookup evidence export omits them, and
  // repeated rows for one nameserver are withheld by the projection.
  const sampled = (value: DnsChangeRecheckObservation) => value.authorities.some(([, attempts]) => attempts.length > 0);
  const directSamplesCompared = sampled(earlierObservation) && sampled(laterObservation);
  type Entry = { row: typeof later.verification.rows[number]; address: string | null; reason: DnsChangeRecheck['reason'] | null };
  const index = (review: typeof earlier) => {
    const reasons = new Map<string, DnsChangeRecheck['reason']>();
    for (const recheck of review.rechecks) {
      const key = rowIdentity(recheck.source, recheck.record, recheck.address);
      if (key) reasons.set(key, recheck.reason);
    }
    const rows = new Map<string, Entry>(), repeated = new Set<string>();
    review.verification.rows.forEach((row, position) => {
      const address = review.rowAddresses[position] ?? null;
      const key = rowIdentity(row.source, row.record, address);
      if (!directSamplesCompared && row.source.startsWith('Direct nameserver · ')) return;
      if (!key || !row.required) return;
      if (rows.has(key)) repeated.add(key);
      rows.set(key, { row, address, reason: reasons.get(key) ?? null });
    });
    return { rows, repeated };
  };
  const side = (entry: Entry): RecheckSide => ({ state: entry.row.state, observedAt: entry.row.observedAt, reason: entry.reason, observed: entry.row.observed });
  const change = (entry: Entry, prior: Entry | undefined): DnsChangeRecheckChange => ({
    source: entry.row.source, record: entry.row.record, address: entry.address, ...side(entry), earlier: prior ? side(prior) : null,
  });
  const earlierIndex = index(earlier), laterIndex = index(later);
  // A nameserver and address sampled more than once in either recheck has no single identity, so it is never paired.
  const ambiguous = new Set([...earlierIndex.repeated, ...laterIndex.repeated]);
  for (const key of ambiguous) { earlierIndex.rows.delete(key); laterIndex.rows.delete(key); }
  const before = earlierIndex.rows, after = laterIndex.rows;
  const resolvedBlockers: DnsChangeRecheckChange[] = [], changedBlockers: DnsChangeRecheckChange[] = [], newlySampled: DnsChangeRecheckChange[] = [];
  const unordered: DnsChangeRecheckChange[] = [], notRechecked: DnsChangeRecheckChange[] = [];
  // A blocker can stay a blocker while its complete answer changes; that is reported without implying progress.
  const changedEvidence: DnsChangeRecheckChange[] = [];
  for (const [key, entry] of after) {
    const prior = before.get(key);
    // A source the earlier recheck did not sample is new evidence, not a resolved blocker.
    if (!prior) { newlySampled.push(change(entry, undefined)); continue; }
    const stateChanged = prior.row.state !== entry.row.state || prior.reason !== entry.reason;
    const evidenceChanged = !stateChanged && entry.row.state === 'differs' && prior.row.observed !== null && entry.row.observed !== null
      && !sameRecordSet(prior.row.observed, entry.row.observed);
    if (!stateChanged && !evidenceChanged) continue;
    if (!observedInOrder(prior.row.observedAt, entry.row.observedAt)) unordered.push(change(entry, prior));
    else if (!stateChanged) changedEvidence.push(change(entry, prior));
    else if (entry.row.state === 'matches') resolvedBlockers.push(change(entry, prior));
    else changedBlockers.push(change(entry, prior));
  }
  // An earlier blocker absent from the later recheck was not rechecked; its absence is not a resolution.
  for (const [key, entry] of before) if (!after.has(key) && entry.row.state !== 'matches') notRechecked.push(change(entry, undefined));
  return {
    domain: plan.domain,
    // Saved times describe the files, not their evidence; observation times are carried on each row.
    earlier: { exportedAt: earlierObservation.exportedAt, gate: earlier.verification.gate },
    later: { exportedAt: laterObservation.exportedAt, gate: later.verification.gate },
    resolvedBlockers, changedBlockers, changedEvidence, newlySampled, unordered, notRechecked, directSamplesCompared,
    ambiguousSamples: ambiguous.size,
  };
}
