// Plain-language projection of changes awaiting review. Every view uses it, so
// the inbox, the watchlist, hosted monitoring and the command line describe one
// change in the same way.

import {
  checkWaitingValue, classifyWatchlistChange, formatWatchlistValue, hasComparableModel, memberObservedAt, watchlistChangeLabel, watchlistFieldLabel, watchlistOutstanding,
  watchlistReviewContexts,
  type WatchlistChange, type WatchlistComparableRecord,
} from './watchlist-history.mts';
import { outstandingForReview, outstandingSequence, type OutstandingMode, type OutstandingView, type OutstandingViewChange } from './watchlist-outstanding.mts';

const MAX_VALUE_LENGTH = 120;
export const REGISTRATION_SOURCE_LABELS = Object.freeze({ rdap: 'RDAP', whois: 'WHOIS', dns: 'DNS' } as const);
export const OUTSTANDING_MODE_LABELS: Readonly<Record<OutstandingMode, string>> = Object.freeze({ fast: 'Fast check', deep: 'Deep check', saved: 'Saved check' });
const TONES: readonly WatchlistChange['tone'][] = ['danger', 'warn', 'good', 'neutral'];

export interface OutstandingChangeSummary {
  field: string;
  /** Names the field and, for a score, its risk model. */
  label: string;
  /** The publisher that reported a registration value, when the record names one. */
  source: string | null;
  /** Only for a score: the version of the risk model that gave it, or null when that was not recorded. */
  riskModelVersion?: number | null;
  /** Every kept value in order, such as "No → Yes → No". An ellipsis marks a place where values are missing. */
  values: string;
  /** The value before the first change, or null when it was not kept. */
  before: string | null;
  /** `at` is this domain's own observation time, or null when that is unknown. `gap` says that values before it are missing. */
  steps: readonly { at: string | null; mode: string; value: string; gap: boolean }[];
  /** The latest kept value equals the value before the first change. Scores whose risk model is not known do not show this. */
  reversed: boolean;
  omitted: number;
  /** Later checks of the domain that could not confirm the latest value. */
  unconfirmed: number;
  tone: WatchlistChange['tone'];
}

function shown(field: string, value: unknown): string {
  const text = formatWatchlistValue(field, value).replace(/[\u0000-\u001f\u007f-\u009f]+/gu, ' ').replace(/\s+/gu, ' ').trim();
  return text.length > MAX_VALUE_LENGTH ? `${text.slice(0, MAX_VALUE_LENGTH - 1)}…` : text;
}

export function describeOutstandingChange(change: OutstandingViewChange): OutstandingChangeSummary {
  const sequence = outstandingSequence(change);
  const before = sequence.before === undefined ? null : shown(change.field, sequence.before);
  const steps = sequence.steps.map(({ step, gap }) => ({ at: step.at, mode: OUTSTANDING_MODE_LABELS[step.mode], value: shown(change.field, step.value), gap }));
  const score = change.field === 'riskScore', model = change.riskModelVersion ?? null;
  return {
    field: change.field, label: watchlistChangeLabel(change), source: change.source ? REGISTRATION_SOURCE_LABELS[change.source] : null, ...(score ? { riskModelVersion: model } : {}), before, steps,
    values: [before ?? '…', ...steps.flatMap(step => step.gap ? ['…', step.value] : [step.value])].join(' → '),
    reversed: (!score || model !== null) && sequence.before !== undefined && JSON.stringify(sequence.steps.at(-1)!.step.value) === JSON.stringify(sequence.before),
    omitted: change.omitted ?? 0, unconfirmed: change.unconfirmed ?? 0, tone: TONES[toneRank(change)]!,
  };
}

/** The place of the most significant tone among the kept values of one change. */
const toneRank = (change: OutstandingViewChange) => Math.min(...outstandingSequence(change).steps
  .map(({ step, previous }) => TONES.indexOf(classifyWatchlistChange(change.field, previous, step.value).tone)));

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-AU')} ${count === 1 ? one : many}`;

/** The most significant changes first, then in order of arrival. */
export function outstandingChangeSummaries(view: Pick<OutstandingView, 'changes'>): OutstandingChangeSummary[] {
  return [...view.changes].sort((left, right) => left.steps[0]!.n - right.steps[0]!.n).map(change => describeOutstandingChange(change))
    .sort((left, right) => TONES.indexOf(left.tone) - TONES.indexOf(right.tone));
}

const missesValue = (change: OutstandingViewChange) =>
  !change.omitted && change.before !== undefined && outstandingSequence(change).steps.some(step => step.gap);

/** Whether `outstandingLimitNote` has something to say. */
export function outstandingIsLimited(view: Pick<OutstandingView, 'changes' | 'shortened' | 'mayRepeat'>): boolean {
  return Boolean(view.shortened || view.mayRepeat) || view.changes.some(change => change.omitted || change.before === undefined || missesValue(change));
}

/** What the record cannot show, or null when every value is here. */
export function outstandingLimitNote(view: Pick<OutstandingView, 'changes' | 'shortened' | 'count' | 'mayRepeat'>): string | null {
  const omitted = view.changes.reduce((total, change) => total + (change.omitted ?? 0), 0);
  const labels = (changes: readonly OutstandingViewChange[]) => [...new Set(changes.map(watchlistChangeLabel))].join(', ');
  const unknown = view.changes.filter(change => change.before === undefined);
  const unrecorded = view.changes.filter(missesValue);
  return [
    view.shortened ? `Detail was shortened to save space: ${plural(view.shortened.count, 'change')} to ${view.shortened.fields.map(watchlistFieldLabel).join(', ')}.` : '',
    omitted ? `${plural(omitted, 'other change')} to ${labels(view.changes.filter(change => change.omitted))} ${omitted === 1 ? 'is' : 'are'} counted without ${omitted === 1 ? 'its value' : 'their values'}.` : '',
    unknown.length ? `The value at the last review of ${labels(unknown)} was not kept.` : '',
    unrecorded.length ? `At least one value of ${labels(unrecorded)} between these changes was not recorded.` : '',
    view.mayRepeat ? `${view.count === 1 ? 'This change' : `Up to ${view.mayRepeat.toLocaleString('en-AU')} of these ${view.count.toLocaleString('en-AU')} changes`} came from another copy and may already have been listed or reviewed here. The detail that would show it was not kept.` : '',
  ].filter(Boolean).join(' ') || null;
}

/** A score is derived from the other evidence, so a different score alone does not ask for a review. */
export function reviewableOutstanding(view: Pick<OutstandingView, 'fields'>): boolean {
  return view.fields.some(field => field !== 'riskScore');
}

/** The domains of a list with changes that at least one of its Brand contexts has not reviewed. */
export function domainsAwaitingReview(entry: Parameters<typeof watchlistOutstanding>[0]): string[] {
  const contexts = watchlistReviewContexts(entry);
  return watchlistOutstanding(entry).members.filter(member => {
    const ids = contexts(member.domain);
    return (ids.length ? ids : [null]).some(id => { const view = outstandingForReview(member, id); return view !== null && reviewableOutstanding(view); });
  }).map(member => member.domain).sort();
}

export function outstandingTone(view: Pick<OutstandingView, 'changes'>): WatchlistChange['tone'] {
  return TONES[Math.min(...view.changes.map(toneRank))] ?? 'neutral';
}

export interface OutstandingStatus {
  /** `latest` was found by the latest check. `confirmed` was seen again by a later one. */
  state: 'latest' | 'confirmed' | 'different' | 'unconfirmed';
  text: string;
}

/** What the domain's latest saved check shows about the latest values. Only an equal value from the same publisher, or risk model, confirms one. */
export function outstandingStatus(view: Pick<OutstandingView, 'changes' | 'shortened'>, row: WatchlistComparableRecord | undefined): OutstandingStatus {
  const found = view.changes.map(change => ({ change, check: checkWaitingValue(change, row) }));
  // A failed check has no observation time, but the record still counted it as a later check that confirmed nothing.
  const having = (state: typeof found[number]['check']) => found.filter(({ check, change }) =>
    (check === 'unordered' && change.unconfirmed ? 'unconfirmed' : check) === state).map(item => item.change);
  const different = having('different'), unconfirmed = having('unconfirmed'), unordered = having('unordered');
  const missed = Math.max(1, ...unconfirmed.map(change => change.unconfirmed ?? 0));
  const otherModel = [...unconfirmed, ...unordered].some(change => typeof row?.riskScore === 'number' && !hasComparableModel(change, row));
  const limits = [
    different.length ? `The latest check shows a different value for ${[...new Set(different.map(watchlistChangeLabel))].join(', ')}.` : '',
    unconfirmed.length ? `${plural(missed, 'later check')} could not confirm ${view.changes.length === 1 ? 'this' : 'every value'}.` : '',
    unordered.length ? row && !memberObservedAt(row) ? 'The latest check of this domain has no recorded observation time, so it cannot confirm this.' : 'No later check of this domain is saved.' : '',
    otherModel ? 'The latest risk score cannot be compared with an earlier one, because their model versions differ or were not recorded.' : '',
    view.shortened ? 'Values that were shortened cannot be compared with the latest check.' : '',
  ].filter(Boolean).join(' ');
  if (limits) return { state: different.length ? 'different' : 'unconfirmed', text: limits };
  if (found.every(item => item.check === 'confirmed')) return { state: 'confirmed', text: 'Still the same at the latest check.' };
  return { state: 'latest', text: found.every(item => item.check === 'found') ? 'Found by the latest check.' : 'The latest check found the newest change. The other values are still the same.' };
}

/** The changed fields by name, most significant first: "MX, Password form and 2 more". */
export function outstandingFieldLabels(view: Pick<OutstandingView, 'changes' | 'shortened'>, maximum = 3, summaries = outstandingChangeSummaries(view)): string {
  const labels = [...new Set([...summaries.map(item => item.field), ...view.shortened?.fields ?? []].map(watchlistFieldLabel))];
  const shownLabels = labels.length > maximum + 1 ? labels.slice(0, maximum) : labels;
  const last = labels.length > shownLabels.length ? `${labels.length - shownLabels.length} more` : shownLabels.pop()!;
  return shownLabels.length ? `${shownLabels.join(', ')} and ${last}` : last;
}

/** One line that names the domain's concrete changes, for example "MX: No → Yes; Page title: Parked → Sign in; 2 more fields". */
export function outstandingHeadline(view: Pick<OutstandingView, 'changes' | 'shortened'>, maximum = 3, summaries = outstandingChangeSummaries(view)): string {
  const named = summaries.slice(0, maximum).map(item => `${item.label}: ${item.values}${item.reversed ? ' (back to the earlier value)' : ''}`);
  const fields = new Set(summaries.map(item => item.field));
  const others = view.shortened?.fields.filter(field => !fields.has(field)).map(watchlistFieldLabel) ?? [];
  const rest = summaries.length - named.length + (named.length ? others.length : 0);
  if (!named.length) return `${others.join(', ')} changed; detail was shortened to save space`;
  return [...named, ...(rest ? [plural(rest, 'more field')] : [])].join('; ');
}
