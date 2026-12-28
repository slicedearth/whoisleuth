// Compares the conditions behind a watch reason with saved evidence. Later
// checks and the preview of past checks use the same rule and the same facts.

import { COMPACT_REGISTRATION_FIELDS, registrationFieldSource, type CompactRegistrationField, type RegistrationSupplier } from '../evidence/registration-nameservers.mts';
import type { WatchDomainContext } from './brand-candidate-workflow.mts';
import {
  assessWatchCondition, describeConditionEvidence, watchConditionDefinition, WATCH_CONDITIONS,
  type ConditionObservation, type ConditionState, type WatchCondition, type WatchConditionId,
} from './watch-conditions.mts';
import {
  comparableWatchlistValue, formatWatchlistValue, memberObservedAt, watchlistFieldLabel, watchlistOutstanding, type WatchlistComparableRecord, type WatchlistEntry,
} from './watchlist-history.mts';
import {
  outstandingChangeName, outstandingSequence, outstandingStepName, type OutstandingChange, type OutstandingMode, type OutstandingReviewed, type OutstandingSource, type OutstandingView,
} from './watchlist-outstanding.mts';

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
  /** The latest saved check matches, but it can be older than a change that was already reviewed. It confirms no return. */
  matchOnly: boolean;
  /**
   * Changes that broke it, that this Brand context has not reviewed and that were not observed before the confirmation. A
   * null time is unknown.
   */
  changes: readonly { at: string | null; mode: OutstandingMode; text: string }[];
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

function unansweredReason(needs: 'fast' | 'deep', row: WatchlistComparableRecord | undefined): string {
  if (!row) return 'No check of this domain is saved.';
  return needs === 'deep' && row.scanDepth !== 'deep' ? 'The latest check was a Fast check, which covers registration only.' : 'The latest check could not answer this.';
}

export function reviewWatchCondition(condition: WatchCondition, evidence: ConditionEvidence, view: Pick<OutstandingView, 'changes' | 'shortened'> | null, reviewed: OutstandingReviewed | null = null): WatchConditionReview {
  const { field, label, needs } = watchConditionDefinition(condition.id), format = (value: unknown) => formatWatchlistValue(field, value);
  const now = observe(field, evidence.latest), checkedAt = memberObservedAt(evidence.latest);
  let state = assessWatchCondition(condition, now), shown = now;
  let coverage = checkedAt && checkedAt > condition.confirmedAt ? 'Confirmed by the latest check.' : 'Not checked since it was confirmed.';
  if (state === 'broken') coverage = 'Found by the latest check.';
  if (state === 'broken' && checkedAt && checkedAt <= condition.confirmedAt) {
    state = 'unchecked';
    coverage = 'The saved answer is not later than the confirmation, so it cannot show a change.';
  } else if (state !== 'unchecked' && !checkedAt) {
    state = 'unchecked';
    coverage = 'The latest check has no recorded observation time, so it cannot confirm this.';
  } else if (state === 'unchecked') {
    if (isRegistrationField(field) && !condition.source) {
      coverage = 'The confirmed value has no recorded source. Confirm it again from a named publication.';
    } else if (now.value != null && condition.source && now.source !== condition.source) {
      coverage = `The latest check used ${now.source ? now.source.toUpperCase() : 'an unrecorded source'}, and the confirmed value came from ${condition.source.toUpperCase()}.`;
    } else coverage = unansweredReason(needs, evidence.latest);
    // A value that already broke the condition is not cleared by a check that could not answer.
    const known = earlier(field, evidence.baseline).find(value => assessWatchCondition(condition, value) !== 'unchecked');
    if (known) shown = known;
  }
  const stepsOf = (recorded: readonly OutstandingChange[]) => recorded.filter(change => change.field === field).flatMap(change => outstandingSequence(change).steps.map(({ step }) => {
    const seen = { value: step.value, source: change.source };
    return { step, seen, latestTime: step.at ?? step.recordedBy ?? null, state: assessWatchCondition(condition, seen) };
  }));
  const breaksIn = (items: ReturnType<typeof stepsOf>) => items.filter(item => item.state === 'broken' && (item.latestTime === null || item.latestTime > condition.confirmedAt));
  const steps = stepsOf(view?.changes ?? []), breaks = breaksIn(steps);
  // The baseline combines answers from different checks. Only dated changes can establish a previous break.
  if (state === 'unchecked' && now.value == null && breaks.some(item => item.step.at && item.step.at > condition.confirmedAt)) {
    state = 'broken';
    shown = breaks.at(-1)!.seen;
  }
  const changes = breaks.map(({ step, seen }) => ({ at: step.at, mode: step.mode, text: describeConditionEvidence(condition.id, seen, format) }));
  // A matching value shows a return only when it was observed after every break. A restored row can be older than one.
  const follows = (time: string | null, earlierBreaks: typeof breaks) => time !== null && earlierBreaks.every(item => item.latestTime !== null && item.latestTime < time);
  const followsBreaks = (time: string | null) => follows(time, breaks);
  // Every later break is recorded as a change of its own, so a review after the confirmation covers what is broken without one.
  const acknowledged = reviewed !== null && reviewed.reviewedAt > condition.confirmedAt, reviewedBreaks = reviewed ? breaksIn(stepsOf(reviewed.changes)) : [];
  let matchOnly = false;
  if (state === 'holds' && !followsBreaks(checkedAt)) {
    if (steps.some(item => item.state === 'holds' && followsBreaks(item.step.at))) coverage = 'A later change back was recorded, but the latest saved check is older than that.';
    else {
      state = 'unchecked';
      shown = breaks.at(-1)!.seen;
      coverage = checkedAt && breaks.every(item => item.latestTime !== null)
        ? 'The latest saved check was not made later than this change, so it cannot show a return.'
        : 'The time of this change was not recorded, so the latest check cannot show a return.';
    }
  } else if (state === 'holds' && reviewedBreaks.length) {
    matchOnly = !follows(checkedAt, reviewedBreaks);
    coverage = matchOnly ? 'The latest saved check was not made later than a change that you reviewed, so it does not show a return.' : 'Confirmed by the latest check, which was made after the change that you reviewed.';
  } else if (state === 'holds' && acknowledged && reviewed.others && checkedAt! > condition.confirmedAt && checkedAt! <= reviewed.reviewedAt) {
    matchOnly = true;
    coverage = 'The latest saved check was made before your last review. It can be older than a change that you reviewed, so it does not show a return.';
  }
  if (view?.shortened?.fields.includes(field)) coverage += ` A change to ${watchlistFieldLabel(field)} was recorded without its values.`;
  return { condition, label, state, coverage, matchOnly, changes, fact: describeConditionEvidence(condition.id, shown, format),
    waiting: changes.length > 0 || (state === 'broken' && !acknowledged) };
}

/** Every condition of one Brand's watch reason. */
export function reviewWatchConditions(context: Pick<WatchDomainContext, 'conditions'> | null, evidence: ConditionEvidence,
  view: Pick<OutstandingView, 'changes' | 'shortened'> | null, reviewed: OutstandingReviewed | null): WatchConditionReview[] {
  return (context?.conditions ?? []).map(condition => reviewWatchCondition(condition, evidence, view, reviewed));
}

/** One sentence for each condition that asks for a review. */
export function brokenConditionText(reviews: readonly WatchConditionReview[]): string {
  return reviews.filter(item => item.waiting).map(item => {
    const change = item.changes.at(-1);
    const state = item.state === 'broken' ? 'no longer holds' : item.state === 'holds' && !item.matchOnly ? 'stopped holding and later held again' : 'stopped holding, and the latest check could not confirm it';
    return `“${item.label}” ${state}: ${change?.text ?? item.fact}`;
  }).join(' ');
}

export interface ConfirmableCondition { id: WatchConditionId; label: string; condition: WatchCondition | null; reason: string }

/** Which conditions the latest check can confirm now, and why the others cannot be chosen. */
export function confirmableWatchConditions(evidence: ConditionEvidence): ConfirmableCondition[] {
  const confirmedAt = memberObservedAt(evidence.latest);
  return WATCH_CONDITIONS.map(({ id, label, field, needs }) => {
    const seen = observe(field, evidence.latest), stated = id === 'registrar' || id === 'nameservers';
    if (stated && seen.value != null && !seen.source) return { id, label, condition: null, reason: 'The source of this value was not recorded.' };
    const recorded = stated ? { source: seen.source as RegistrationSupplier | null, value: seen.value as string | string[] } : {};
    const state = assessWatchCondition({ id, ...recorded }, seen), fact = describeConditionEvidence(id, seen, value => formatWatchlistValue(field, value));
    if (state === 'unchecked') return { id, label, condition: null, reason: seen.value === undefined || seen.value === null ? unansweredReason(needs, evidence.latest) : fact };
    if (!confirmedAt) return { id, label, condition: null, reason: 'The latest check has no recorded observation time.' };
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

export interface PastPrompt {
  id: WatchConditionId;
  label: string;
  /** This domain's own observation time, or null when it was not recorded. */
  at: string | null;
  mode: OutstandingMode;
  /** The publisher that reported a registration value, when it was recorded. */
  source: OutstandingSource;
  /** Names that publisher, or says that it was not recorded. Null for other evidence. */
  publisher: string | null;
  before: string;
  value: string;
  returnedAt: string | null;
  returned: boolean;
}

export interface WatchConditionPreview {
  /** Saved changes that would have asked for a review, oldest first. */
  prompts: PastPrompt[];
  /** Saved changes that these conditions do not cover. They are still listed for review. */
  others: { label: string; count: number }[];
  /** What the saved history cannot show. */
  limits: string[];
}

/** One saved change. `before` is undefined when that value was not kept, and `at` is null when its own time is unknown. */
interface PastChange { field: string; source: OutstandingSource; at: string | null; mode: OutstandingMode; before: unknown; value: unknown }

/** Every saved change of one domain, from its unreviewed record and from the recent checks. The exact same change counts once. */
function pastChanges(entry: WatchlistEntry, domain: string): PastChange[] {
  const found = new Map<string, PastChange>();
  for (const change of watchlistOutstanding(entry).members.find(member => member.domain === domain)?.changes ?? []) {
    for (const { step, previous } of outstandingSequence(change).steps) {
      found.set(outstandingStepName(change, step), { field: change.field, source: change.source, at: step.at, mode: step.mode, value: step.value, before: previous });
    }
  }
  for (const event of entry.history) for (const { domain: changed, field, before, after, source = null, observedAt = null, riskModelVersion } of event.changes) if (changed === domain) {
    const name = outstandingChangeName({ field, source, ...(riskModelVersion === undefined ? {} : { riskModelVersion }), before }, { at: observedAt, ...(observedAt === null && event.checkedAt ? { recordedBy: event.checkedAt } : {}), value: after });
    found.set(name, { field, source, at: observedAt, mode: event.mode, before, value: after });
  }
  return [...found.values()].sort((left, right) => (left.at ?? '').localeCompare(right.at ?? ''));
}

/** What the chosen conditions would have brought back, using only changes that are still saved. */
export function previewWatchConditions(entry: WatchlistEntry, domain: string, ids: readonly WatchConditionId[]): WatchConditionPreview {
  const past = pastChanges(entry, domain), used = new Set<PastChange>(), prompts: PastPrompt[] = [];
  let unknown = 0, unordered = 0, unsourced = 0;
  for (const id of ids) {
    const { field, label } = watchConditionDefinition(id), changes = past.filter(change => change.field === field), registration = isRegistrationField(field);
    for (const change of changes) {
      if (registration && !change.source) { unsourced += 1; continue; }
      // The value before each change stands in for the one that would have been confirmed, with the publisher of that value.
      const condition = { id, source: change.source, value: change.before as string | string[] };
      const state = (value: unknown, source: OutstandingSource) => assessWatchCondition(condition, { value, source });
      if (change.before === undefined) { if (state(change.value, change.source) !== 'holds') unknown += 1; continue; }
      if (state(change.before, change.source) !== 'holds' || state(change.value, change.source) !== 'broken') continue;
      // Only a later change that the same known publisher reported can show that the earlier value came back.
      const returned = change.at !== null
        ? changes.find(later => later.source === change.source && later.at !== null && later.at > change.at! && state(later.value, later.source) === 'holds') : undefined;
      if (change.at === null) unordered += 1;
      used.add(change);
      if (returned) used.add(returned);
      prompts.push({ id, label, at: change.at, mode: change.mode, source: registration ? change.source : null,
        publisher: registration ? change.source?.toUpperCase() ?? 'publisher not recorded' : null,
        before: formatWatchlistValue(field, change.before), value: formatWatchlistValue(field, change.value), returned: Boolean(returned), returnedAt: returned?.at ?? null });
    }
  }
  const others = new Map<string, number>();
  for (const change of past) if (!used.has(change)) { const label = watchlistFieldLabel(change.field); others.set(label, (others.get(label) ?? 0) + 1); }
  const outstanding = watchlistOutstanding(entry), member = outstanding.members.find(item => item.domain === domain);
  const undetailed = entry.history.reduce((sum, event) => sum + event.omittedChanges, 0);
  const counted = [...member?.shortened ?? [], ...member?.changes.flatMap(change => change.skipped ?? []) ?? []];
  const dropped = unknown + counted.reduce((sum, run) => sum + run.count, 0);
  const fast = entry.history.filter(event => event.mode === 'fast').length, partial = entry.history.filter(event => event.conclusiveCount < event.resultCount).length;
  const limits = [
    entry.history.length ? `This uses the last ${plural(entry.history.length, 'check')} and any older change that still awaits review. Earlier reviewed changes are not kept.` : 'No check of this list is saved.',
    fast && ids.some(id => watchConditionDefinition(id).needs === 'deep') ? `${plural(fast, 'check was a Fast check', 'checks were Fast checks')} and could not test website or mail conditions.` : '',
    partial ? `${plural(partial, 'check')} had at least one domain without a conclusive registration answer. The history does not say which.` : '',
    undetailed ? `${plural(undetailed, 'change')} in this list ${undetailed === 1 ? 'was' : 'were'} counted without a domain.` : '',
    unsourced ? `${plural(unsourced, 'change was', 'changes were')} saved without a publisher and cannot be tested against this condition.` : '',
    unordered ? `${plural(unordered, 'change was', 'changes were')} saved without a check time for this domain, so this cannot show whether the earlier value came back.` : '',
    dropped ? `${plural(dropped, 'change')} to this domain ${dropped === 1 ? 'was' : 'were'} kept without every value, so ${dropped === 1 ? 'it' : 'they'} cannot be tested.` : '',
  ].filter(Boolean);
  return { prompts: prompts.sort((left, right) => (left.at ?? '').localeCompare(right.at ?? '')), others: [...others].map(([label, count]) => ({ label, count })), limits };
}
