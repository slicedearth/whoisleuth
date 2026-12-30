// An approved change window and one chosen rehearsal beside what the saved lists recorded for that domain. It is a way to
// read them together: a value or a date that agrees approves nothing, and every waiting change keeps its own review.

import { registrationFieldSource, type RegistrationSupplier } from '../evidence/registration-nameservers.mts';
import type { readDnsChangePlan } from '../investigation/dns-change-verification.mts';
import {
  comparableWatchlistValue, formatWatchlistValue, memberObservedAt, sharedWatchlistValueKey, watchlistFieldLabel, watchlistOutstanding,
  type WatchlistEntry, type WatchlistScanMode,
} from '../workspace/watchlist-history.mts';
import { omittedCheckDetails } from '../workspace/watchlist-check-coverage.mts';
import { outstandingSequence } from '../workspace/watchlist-outstanding.mts';
import { domainsAwaitingReview, REGISTRATION_SOURCE_LABELS } from '../workspace/watchlist-outstanding-summary.mts';

type Plan = ReturnType<typeof readDnsChangePlan>;
export const MAX_PLANNED_CHANGE_ROWS = 200;

export interface PlannedChangeWindow { id: string; startsAt: string; endsAt: string; summary: string }

/**
 * `matches`: the observed value equals the intended one, measured after the rehearsal. `differs`: a planned field shows
 * another value. `other`: a field that the rehearsal does not decide. `not_comparable`: the saved lists cannot answer.
 */
export type PlannedChangeState = 'matches' | 'differs' | 'other' | 'not_comparable';
/** Where an observation falls. A row without its own observation time has no place, whenever it was received. */
export type PlannedChangeTiming = 'before' | 'during' | 'after' | 'unknown';

export interface PlannedChangeRow {
  state: PlannedChangeState;
  field: string;
  label: string;
  source: string | null;
  list: string | null;
  mode: WatchlistScanMode | null;
  before: string | null;
  after: string | null;
  intended: string | null;
  observedAt: string | null;
  /** When the list was updated, for a row without an observation time. */
  receivedAt: string | null;
  timing: PlannedChangeTiming;
  reason: string;
  /** This change still waits in its list. */
  waiting: boolean;
}

export interface PlannedChangeReview {
  domain: string;
  window: PlannedChangeWindow & { state: 'upcoming' | 'active' | 'ended' };
  planGeneratedAt: string;
  rows: readonly PlannedChangeRow[];
  omittedRows: number;
  /** The saved lists that hold this domain. */
  lists: readonly Readonly<{ name: string; checks: number; omittedChanges: number; waiting: boolean }>[];
}

const TIMING_ORDER: readonly PlannedChangeTiming[] = ['during', 'after', 'unknown', 'before'];
const STATE_ORDER: readonly PlannedChangeState[] = ['differs', 'other', 'matches', 'not_comparable'];
const text = (field: string, value: unknown) => value === undefined ? null : formatWatchlistValue(field, value).slice(0, 300);
const nsKey = (names: readonly string[]) => names.length ? sharedWatchlistValueKey('nameservers', [...names]) : null;

/** One recorded change of the domain, from the history of a list or from what still waits in it. */
interface Recorded { list: string; field: string; source: RegistrationSupplier | null; mode: WatchlistScanMode; before: unknown; after: unknown; observedAt: string | null; receivedAt: string | null; waiting: boolean }

function recordedChanges(name: string, entry: WatchlistEntry, domain: string, waits: boolean): Recorded[] {
  const found = new Map<string, Recorded>();
  const add = (row: Recorded) => {
    const key = JSON.stringify([row.field, row.source, row.observedAt, row.observedAt ? null : row.receivedAt, row.after]), known = found.get(key);
    if (known) known.waiting ||= row.waiting; else found.set(key, row);
  };
  for (const event of entry.history) for (const change of event.changes) if (change.domain === domain) {
    add({ list: name, field: change.field, source: change.source ?? null, mode: event.mode, before: change.before, after: change.after,
      observedAt: change.observedAt ?? null, receivedAt: event.checkedAt, waiting: false });
  }
  // A waiting change can be older than the retained checks.
  const member = waits ? watchlistOutstanding(entry).members.find(item => item.domain === domain) : undefined;
  for (const change of member?.changes ?? []) for (const { step, previous } of outstandingSequence(change).steps) {
    add({ list: name, field: change.field, source: change.source ?? null, mode: step.mode, before: previous, after: step.value,
      observedAt: step.at, receivedAt: step.recordedBy ?? null, waiting: true });
  }
  // The score is derived from the other fields.
  return [...found.values()].filter(row => row.field !== 'riskScore');
}

export function reviewPlannedChange(input: Readonly<{
  window: PlannedChangeWindow; plan: Plan; watchlists: Readonly<Record<string, WatchlistEntry>>; now: string;
}>): PlannedChangeReview {
  const { window, plan } = input, { domain } = plan;
  const start = Date.parse(window.startsAt), end = Date.parse(window.endsAt), now = Date.parse(input.now), planned = Date.parse(plan.generatedAt);
  if (![start, end, now].every(Number.isFinite) || end < start) throw new TypeError('Choose a change window with a valid start and end.');
  const timingOf = (at: string | null): PlannedChangeTiming => {
    const time = at ? Date.parse(at) : NaN;
    return !Number.isFinite(time) ? 'unknown' : time < start ? 'before' : time > end ? 'after' : 'during';
  };
  const intended = plan.plannedNs.join(', '), intendedKey = nsKey(plan.plannedNs);
  const previousKeys = new Set([nsKey(plan.registryNs), nsKey(plan.recursiveNs)].filter(key => key !== null));
  const nameservers = (value: unknown, observedAt: string | null, source: RegistrationSupplier | null): Pick<PlannedChangeRow, 'state' | 'reason'> => {
    const key = sharedWatchlistValueKey('nameservers', value), time = observedAt ? Date.parse(observedAt) : NaN;
    if (!source) return { state: 'not_comparable', reason: 'The saved nameservers have no recorded publication.' };
    if (time > now) return { state: 'not_comparable', reason: 'The observation is later than this review.' };
    if (key === null || intendedKey === null) return { state: 'not_comparable', reason: 'The saved list of nameservers is empty or may be shortened, so it cannot be compared with the plan.' };
    if (!Number.isFinite(time)) return { state: 'not_comparable', reason: `The value ${key === intendedKey ? 'equals' : 'differs from'} the plan, but this check has no observation time. It does not show what was published after the rehearsal.` };
    if (time <= planned) return { state: 'not_comparable', reason: 'This was observed at or before the rehearsal, so it says nothing about the planned change.' };
    if (key === intendedKey) return { state: 'matches', reason: 'The observed nameservers equal the intended set.' };
    return { state: 'differs', reason: previousKeys.has(key) ? 'These are the nameservers that the rehearsal recorded before the change.' : 'These nameservers are neither the intended set nor the earlier one.' };
  };

  const rows: PlannedChangeRow[] = [], lists: { name: string; checks: number; omittedChanges: number; waiting: boolean }[] = [];
  for (const [name, entry] of Object.entries(input.watchlists)) {
    const latest = entry.results.find(row => row.domain === domain), recorded = recordedChanges(name, entry, domain, true);
    if (!latest && !recorded.length && !entry.domainMetadata.some(row => row.domain === domain)) continue;
    const waits = domainsAwaitingReview(entry).includes(domain);
    lists.push({ name, checks: entry.history.length, waiting: waits,
      omittedChanges: entry.history.reduce((total, event) => total + omittedCheckDetails(event), 0) });
    // A conflicting answer from the same publication and clock cannot be resolved by list order.
    const conflicts = new Set<string>(), answers = new Map<string, string | null>();
    const observation = (row: Recorded) => JSON.stringify([row.source, row.observedAt]);
    for (const change of recorded) {
      if (change.field !== 'nameservers' || !change.observedAt) continue;
      const key = observation(change), value = sharedWatchlistValueKey('nameservers', change.after);
      if (answers.has(key) && answers.get(key) !== value) conflicts.add(key);
      answers.set(key, value);
    }
    for (const change of recorded) {
      const place = change.field !== 'nameservers' ? { state: 'other' as const,
        reason: change.field === 'hasMx' || change.field === 'hasNullMx'
          ? plan.intendedMx?.length ? 'The rehearsal names mail servers, but a saved list only records whether MX exists. Compare the exact records with a saved Lookup.' : 'The rehearsal does not plan a mail change.'
          : 'The rehearsal does not cover this field.' }
        : conflicts.has(observation(change))
          ? { state: 'not_comparable' as const, reason: 'This publication has conflicting nameservers at the same observation time.' }
          : nameservers(change.after, change.observedAt, change.source);
      rows.push({ ...place, field: change.field, label: watchlistFieldLabel(change.field), source: change.source && REGISTRATION_SOURCE_LABELS[change.source], list: name, mode: change.mode,
        before: text(change.field, change.before), after: text(change.field, change.after), intended: change.field === 'nameservers' ? intended : null,
        observedAt: change.observedAt, receivedAt: change.receivedAt, timing: timingOf(change.observedAt), waiting: change.waiting && waits });
    }
    // Without a recorded nameserver change, the latest saved row still says whether the plan is visible.
    if (!recorded.some(row => row.field === 'nameservers')) {
      const value = comparableWatchlistValue('nameservers', latest), observedAt = memberObservedAt(latest);
      const source = latest ? registrationFieldSource(latest, 'nameservers') : null;
      const place = value === undefined ? { state: 'not_comparable' as const, reason: latest ? 'The latest saved check has no comparable nameservers.' : 'No check of this domain is saved in this list.' } : nameservers(value, observedAt, source);
      rows.push({ ...place, reason: value === undefined ? place.reason : `No nameserver change is recorded. ${place.reason}`, field: 'nameservers', label: watchlistFieldLabel('nameservers'), source: source && REGISTRATION_SOURCE_LABELS[source], list: name, mode: null,
        before: null, after: text('nameservers', value), intended, observedAt, receivedAt: null, timing: timingOf(observedAt), waiting: false });
    }
  }
  const outside = (label: string, field: string, value: string | null, reason: string): PlannedChangeRow => ({ state: 'not_comparable', field, label, source: null, list: null, mode: null,
    before: null, after: null, intended: value, observedAt: null, receivedAt: null, timing: 'unknown', reason, waiting: false });
  if (!lists.length) rows.push(outside('Nameservers', 'nameservers', intended, 'No saved list holds this domain, so there is no monitored change to compare.'));
  if (plan.dsRequested) rows.push(outside('DNSSEC (DS)', 'ds', plan.plannedDs?.join(', ') || (plan.plannedDs ? 'No DS records' : null), 'Saved lists do not record DS records. Check them with a saved Deep Lookup in DNS migration assurance.'));
  if (plan.intendedMx?.length) rows.push(outside('Exact MX records', 'mx', plan.intendedMx.join(', '), 'Saved lists only record whether MX exists. Check the exact records with a saved Deep Lookup in DNS migration assurance.'));
  if (plan.intendedMx === null) rows.push(outside('Exact MX records', 'mx', null, 'The intended MX values of this rehearsal could not be read.'));

  const time = (row: PlannedChangeRow) => row.observedAt ?? row.receivedAt ?? '';
  rows.sort((left, right) => STATE_ORDER.indexOf(left.state) - STATE_ORDER.indexOf(right.state) || TIMING_ORDER.indexOf(left.timing) - TIMING_ORDER.indexOf(right.timing)
    || time(right).localeCompare(time(left)) || left.label.localeCompare(right.label) || String(left.list).localeCompare(String(right.list)));
  return {
    domain, window: { ...window, state: now < start ? 'upcoming' : now > end ? 'ended' : 'active' }, planGeneratedAt: plan.generatedAt,
    rows: rows.slice(0, MAX_PLANNED_CHANGE_ROWS), omittedRows: Math.max(0, rows.length - MAX_PLANNED_CHANGE_ROWS), lists,
  };
}
