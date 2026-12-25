// Compares the conditions behind a watch reason with saved evidence. Later
// checks and the preview of past checks use the same rule and the same facts.

import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { COMPACT_REGISTRATION_FIELDS, registrationFieldSource, type CompactRegistrationField, type RegistrationSupplier } from '../evidence/registration-nameservers.mts';
import type { WatchDomainContext } from './brand-candidate-workflow.mts';
import {
  assessWatchCondition, describeConditionEvidence, watchConditionDefinition, WATCH_CONDITIONS,
  type ConditionObservation, type ConditionState, type WatchCondition, type WatchConditionId,
} from './watch-conditions.mts';
import {
  comparableWatchlistValue, formatWatchlistValue, watchlistFieldLabel, watchlistOutstanding, type WatchlistComparableRecord, type WatchlistEntry,
} from './watchlist-history.mts';
import type { OutstandingMode, OutstandingReview, OutstandingView } from './watchlist-outstanding.mts';

export interface ConditionEvidence {
  /** The domain's latest saved check, and the last comparable value of each field. */
  latest: WatchlistComparableRecord | undefined;
  baseline: WatchlistComparableRecord | undefined;
}

export interface WatchConditionReview {
  condition: WatchCondition;
  label: string;
  state: ConditionState;
  /** What the newest comparable evidence shows. */
  fact: string;
  /** Whether that evidence is newer than the confirmation. */
  coverage: string;
  /** Changes since the confirmation that broke it and that this Brand context has not reviewed. */
  changes: readonly { at: string; mode: OutstandingMode; text: string }[];
  /** Whether it asks for a review now. A broken condition stays until its change is reviewed or the reason is updated. */
  waiting: boolean;
}

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-AU')} ${count === 1 ? one : many}`;
const isRegistrationField = (field: string): field is CompactRegistrationField => (COMPACT_REGISTRATION_FIELDS as readonly string[]).includes(field);

export function conditionEvidence(entry: Pick<WatchlistEntry, 'results' | 'baseline'>): (domain: string) => ConditionEvidence {
  const latest = new Map(entry.results.map(row => [row.domain, row])), baseline = new Map(entry.baseline.map(row => [row.domain, row]));
  return domain => ({ latest: latest.get(domain), baseline: baseline.get(domain) });
}

function observe(field: string, row: WatchlistComparableRecord | undefined): ConditionObservation {
  return { value: comparableWatchlistValue(field, row), source: row && isRegistrationField(field) ? registrationFieldSource(row, field) : null,
    ...(field === 'hasMx' && row ? { nullMx: comparableWatchlistValue('hasNullMx', row) === true } : {}) };
}

/** The last comparable values that the latest check could not confirm, one for each source that supplied one. */
function earlier(field: string, row: WatchlistComparableRecord | undefined): ConditionObservation[] {
  const alternate = row && isRegistrationField(field) ? row.registrationAlternates?.[field] : undefined;
  return [observe(field, row), ...(alternate ? [{ value: alternate.value, source: alternate.source }] : [])];
}

const checkTime = (row: WatchlistComparableRecord | undefined) => normalizeExplicitIsoTimestamp(row?.observedAt);

function unansweredReason(needs: 'fast' | 'deep', row: WatchlistComparableRecord | undefined): string {
  if (!row) return 'No check of this domain is saved.';
  return needs === 'deep' && row.scanDepth !== 'deep' ? 'The latest check was a Fast check, which covers registration only.' : 'The latest check could not answer this.';
}

export function reviewWatchCondition(condition: WatchCondition, evidence: ConditionEvidence, view: Pick<OutstandingView, 'changes' | 'shortened'> | null, acknowledged = false): WatchConditionReview {
  const { field, label, needs } = watchConditionDefinition(condition.id), format = (value: unknown) => formatWatchlistValue(field, value);
  const now = observe(field, evidence.latest), checkedAt = checkTime(evidence.latest);
  let state = assessWatchCondition(condition, now), shown = now;
  let coverage = !checkedAt ? 'The latest check has no recorded time.' : checkedAt > condition.confirmedAt ? 'Confirmed by the latest check.' : 'Not checked since it was confirmed.';
  if (state === 'broken') coverage = 'Found by the latest check.';
  if (state === 'unchecked') {
    coverage = now.value !== undefined && now.value !== null && condition.source && now.source !== condition.source
      ? `The latest check used ${now.source ? now.source.toUpperCase() : 'an unrecorded source'}, and the confirmed value came from ${condition.source.toUpperCase()}.`
      : unansweredReason(needs, evidence.latest);
    // A value that already broke the condition is not cleared by a check that could not answer.
    const known = earlier(field, evidence.baseline).find(value => assessWatchCondition(condition, value) !== 'unchecked');
    if (known) { shown = known; if (assessWatchCondition(condition, known) === 'broken') state = 'broken'; }
  }
  const changes = (view?.changes ?? []).filter(change => change.field === field).flatMap(change => change.steps.flatMap(step =>
    step.at && step.at > condition.confirmedAt && assessWatchCondition(condition, { value: step.value, source: change.source }) === 'broken'
      ? [{ at: step.at, mode: step.mode, text: describeConditionEvidence(condition.id, { value: step.value, source: change.source }, format) }] : []));
  if (view?.shortened?.fields.includes(field)) coverage += ` A change to ${watchlistFieldLabel(field)} was recorded without its values.`;
  return { condition, label, state, coverage, changes, fact: describeConditionEvidence(condition.id, shown, format),
    waiting: changes.length > 0 || (state === 'broken' && !acknowledged) };
}

/** Every condition of one Brand's watch reason. */
export function reviewWatchConditions(context: Pick<WatchDomainContext, 'conditions'> | null, evidence: ConditionEvidence,
  view: Pick<OutstandingView, 'changes' | 'shortened'> | null, review: Pick<OutstandingReview, 'reviewedAt'> | null): WatchConditionReview[] {
  // Every later break is recorded as a change of its own, so a review after the confirmation covers what is broken without one.
  return (context?.conditions ?? []).map(condition => reviewWatchCondition(condition, evidence, view, Boolean(review && review.reviewedAt > condition.confirmedAt)));
}

/** One sentence for each condition that asks for a review. */
export function brokenConditionText(reviews: readonly WatchConditionReview[]): string {
  return reviews.filter(item => item.waiting).map(item => {
    const change = item.changes.at(-1);
    return `“${item.label}” ${item.state === 'broken' ? 'no longer holds' : 'stopped holding and later held again'}: ${change?.text ?? item.fact}`;
  }).join(' ');
}

export interface ConfirmableCondition { id: WatchConditionId; label: string; condition: WatchCondition | null; reason: string }

/** Which conditions the latest check can confirm now, and why the others cannot be chosen. */
export function confirmableWatchConditions(evidence: ConditionEvidence): ConfirmableCondition[] {
  const confirmedAt = checkTime(evidence.latest);
  return WATCH_CONDITIONS.map(({ id, label, field, needs }) => {
    const seen = observe(field, evidence.latest), stated = id === 'registrar' || id === 'nameservers';
    const recorded = stated ? { source: seen.source as RegistrationSupplier | null, value: seen.value as string | string[] } : {};
    const state = assessWatchCondition({ id, ...recorded }, seen), fact = describeConditionEvidence(id, seen, value => formatWatchlistValue(field, value));
    if (state === 'unchecked') return { id, label, condition: null, reason: seen.value === undefined || seen.value === null ? unansweredReason(needs, evidence.latest) : fact };
    if (!confirmedAt) return { id, label, condition: null, reason: 'The latest check has no recorded time.' };
    return state === 'holds' ? { id, label, condition: { id, confirmedAt, ...recorded }, reason: fact } : { id, label, condition: null, reason: fact };
  });
}

export interface WatchConditionPlan {
  conditions: WatchCondition[];
  /** Conditions that the latest check could not confirm again, which keep their earlier confirmation. */
  kept: readonly { label: string; confirmedAt: string }[];
  unavailable: readonly { label: string; reason: string }[];
  removed: readonly string[];
}

/** What one watch reason would save for the chosen conditions. */
export function planWatchConditions(saved: readonly WatchCondition[], evidence: ConditionEvidence, ids: ReadonlySet<WatchConditionId>): WatchConditionPlan {
  const plan = { conditions: [] as WatchCondition[], kept: [] as { label: string; confirmedAt: string }[], unavailable: [] as { label: string; reason: string }[] };
  for (const { id, label, condition, reason } of confirmableWatchConditions(evidence)) {
    if (!ids.has(id)) continue;
    const earlier = saved.find(item => item.id === id);
    if (condition) plan.conditions.push(condition);
    else if (earlier) { plan.conditions.push(earlier); plan.kept.push({ label, confirmedAt: earlier.confirmedAt }); }
    else plan.unavailable.push({ label, reason });
  }
  return { ...plan, removed: saved.filter(item => !ids.has(item.id)).map(item => watchConditionDefinition(item.id).label) };
}

export interface PastPrompt { id: WatchConditionId; label: string; at: string | null; mode: OutstandingMode; before: string; value: string; returnedAt: string | null; returned: boolean }

export interface WatchConditionPreview {
  /** Saved changes that would have asked for a review, oldest first. */
  prompts: PastPrompt[];
  /** Saved changes that these conditions do not cover. They are still listed for review. */
  others: { label: string; count: number }[];
  /** What the saved history cannot show. */
  limits: string[];
}

interface PastChange { field: string; at: string | null; mode: OutstandingMode; before: unknown; value: unknown }

/** Every saved change of one domain, from its unreviewed record and from the recent checks. `before` is undefined when a change between was not kept. */
function pastChanges(entry: WatchlistEntry, domain: string): PastChange[] {
  const found = new Map<string, PastChange>();
  const add = (change: PastChange) => {
    const key = JSON.stringify([change.field, change.at, change.value]), previous = found.get(key);
    if (!previous || previous.before === undefined) found.set(key, change);
  };
  for (const change of watchlistOutstanding(entry).members.find(member => member.domain === domain)?.changes ?? []) {
    change.steps.forEach((step, index) => add({ field: change.field, at: step.at, mode: step.mode, value: step.value,
      before: index === 0 ? change.before : index === 1 && change.omitted ? undefined : change.steps[index - 1]!.value }));
  }
  for (const event of entry.history) for (const change of event.changes) if (change.domain === domain) {
    add({ field: change.field, at: event.checkedAt, mode: event.mode, before: change.before, value: change.after });
  }
  return [...found.values()].sort((left, right) => (left.at ?? '').localeCompare(right.at ?? ''));
}

/** What the chosen conditions would have brought back, using only changes that are still saved. */
export function previewWatchConditions(entry: WatchlistEntry, domain: string, ids: readonly WatchConditionId[]): WatchConditionPreview {
  const past = pastChanges(entry, domain), used = new Set<PastChange>(), prompts: PastPrompt[] = [];
  let unknown = 0;
  for (const id of ids) {
    const { field, label } = watchConditionDefinition(id), changes = past.filter(change => change.field === field);
    changes.forEach((change, index) => {
      // The value before each change stands in for the one that would have been confirmed.
      const condition = { id, source: null, value: change.before as string | string[] };
      const state = (value: unknown) => assessWatchCondition(condition, { value, source: null });
      if (change.before === undefined) { if (state(change.value) !== 'holds') unknown += 1; return; }
      if (state(change.before) !== 'holds' || state(change.value) !== 'broken') return;
      const returned = changes.slice(index + 1).find(later => state(later.value) === 'holds');
      used.add(change);
      if (returned) used.add(returned);
      prompts.push({ id, label, at: change.at, mode: change.mode, before: formatWatchlistValue(field, change.before), value: formatWatchlistValue(field, change.value),
        returned: Boolean(returned), returnedAt: returned?.at ?? null });
    });
  }
  const others = new Map<string, number>();
  for (const change of past) if (!used.has(change)) { const label = watchlistFieldLabel(change.field); others.set(label, (others.get(label) ?? 0) + 1); }
  const outstanding = watchlistOutstanding(entry), member = outstanding.members.find(item => item.domain === domain);
  const undetailed = entry.history.reduce((sum, event) => sum + event.omittedChanges, 0);
  const dropped = unknown + (member?.shortened?.count ?? 0) + (member?.changes.reduce((sum, change) => sum + (change.omitted ?? 0), 0) ?? 0);
  const fast = entry.history.filter(event => event.mode === 'fast').length, partial = entry.history.filter(event => event.conclusiveCount < event.resultCount).length;
  const limits = [
    entry.history.length ? `This uses the last ${plural(entry.history.length, 'check')} and any older change that still awaits review. Earlier reviewed changes are not kept.` : 'No check of this list is saved.',
    fast && ids.some(id => watchConditionDefinition(id).needs === 'deep') ? `${plural(fast, 'check was a Fast check', 'checks were Fast checks')} and could not test website or mail conditions.` : '',
    partial ? `${plural(partial, 'check')} had at least one domain without a complete answer. The history does not say which.` : '',
    undetailed ? `${plural(undetailed, 'change')} in this list ${undetailed === 1 ? 'was' : 'were'} counted without a domain.` : '',
    dropped ? `${plural(dropped, 'change')} to this domain ${dropped === 1 ? 'was' : 'were'} kept without every value, so ${dropped === 1 ? 'it' : 'they'} cannot be tested.` : '',
  ].filter(Boolean);
  return { prompts: prompts.sort((left, right) => (left.at ?? '').localeCompare(right.at ?? '')), others: [...others].map(([label, count]) => ({ label, count })), limits };
}
