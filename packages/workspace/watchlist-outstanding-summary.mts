// Plain-language projection of changes awaiting review. Every view uses it, so
// the inbox, the watchlist, hosted monitoring and the command line describe one
// change in the same way.

import {
  classifyWatchlistChange, formatWatchlistValue, watchlistFieldLabel, watchlistOutstanding, watchlistReviewContexts, type WatchlistChange,
} from './watchlist-history.mts';
import { outstandingForReview, type OutstandingChange, type OutstandingMode, type OutstandingView } from './watchlist-outstanding.mts';

const MAX_VALUE_LENGTH = 120;
const SOURCE_LABELS = { rdap: 'RDAP', whois: 'WHOIS', dns: 'DNS' } as const;
export const OUTSTANDING_MODE_LABELS: Readonly<Record<OutstandingMode, string>> = Object.freeze({ fast: 'Fast check', deep: 'Deep check', saved: 'Saved check' });
const TONES: readonly WatchlistChange['tone'][] = ['danger', 'warn', 'good', 'neutral'];

export interface OutstandingChangeSummary {
  field: string;
  label: string;
  /** The publisher that reported a registration value, when the record names one. */
  source: string | null;
  /** Every kept value in order, such as "No → Yes → No". */
  values: string;
  before: string;
  steps: readonly { at: string | null; mode: string; value: string }[];
  /** The latest kept value equals the value before the first change. */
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

export function describeOutstandingChange(change: OutstandingChange): OutstandingChangeSummary {
  const before = shown(change.field, change.before);
  const steps = change.steps.map(step => ({ at: step.at, mode: OUTSTANDING_MODE_LABELS[step.mode], value: shown(change.field, step.value) }));
  const tones = change.steps.map((step, index) => classifyWatchlistChange(change.field, index ? change.steps[index - 1]!.value : change.before, step.value).tone);
  const omitted = change.omitted ?? 0;
  return {
    field: change.field, label: watchlistFieldLabel(change.field), source: change.source ? SOURCE_LABELS[change.source] : null, before, steps,
    // The changes that were counted but not kept lie between the first and the second kept ones.
    values: [before, steps[0]!.value, ...(omitted ? ['…'] : []), ...steps.slice(1).map(step => step.value)].join(' → '),
    reversed: JSON.stringify(change.steps.at(-1)!.value) === JSON.stringify(change.before),
    omitted, unconfirmed: change.unconfirmed ?? 0, tone: TONES.find(tone => tones.includes(tone))!,
  };
}

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-AU')} ${count === 1 ? one : many}`;

/** The most significant changes first, then in order of arrival. */
export function outstandingChangeSummaries(view: Pick<OutstandingView, 'changes'>): OutstandingChangeSummary[] {
  return [...view.changes].sort((left, right) => left.steps[0]!.n - right.steps[0]!.n).map(describeOutstandingChange)
    .sort((left, right) => TONES.indexOf(left.tone) - TONES.indexOf(right.tone));
}

/** What the record can no longer show in detail, or null when nothing was shortened. */
export function outstandingLimitNote(view: Pick<OutstandingView, 'changes' | 'shortened'>): string | null {
  const omitted = view.changes.reduce((total, change) => total + (change.omitted ?? 0), 0);
  return [
    view.shortened ? `Detail was shortened to save space: ${plural(view.shortened.count, 'change')} to ${view.shortened.fields.map(watchlistFieldLabel).join(', ')}.` : '',
    omitted ? `${plural(omitted, 'change')} between the first and the latest ${omitted === 1 ? 'is' : 'are'} counted without detail.` : '',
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
  return outstandingChangeSummaries(view)[0]?.tone ?? 'neutral';
}

/** What later checks of the domain found about the latest values. */
export function outstandingStatus(view: Pick<OutstandingView, 'changes' | 'lastAt'>, checkedAt: string | null): { state: 'latest' | 'confirmed' | 'unconfirmed'; text: string } {
  const missed = Math.max(0, ...view.changes.map(change => change.unconfirmed ?? 0));
  if (missed) return { state: 'unconfirmed', text: `${plural(missed, 'later check')} could not confirm ${view.changes.length === 1 ? 'this' : 'every value'}.` };
  if (checkedAt && view.lastAt && checkedAt > view.lastAt) return { state: 'confirmed', text: 'Still the same at the latest check.' };
  return { state: 'latest', text: 'Found by the latest check.' };
}

/** The changed fields by name, most significant first: "MX, Password form and 2 more". */
export function outstandingFieldLabels(view: Pick<OutstandingView, 'changes' | 'shortened'>, maximum = 3): string {
  const labels = [...new Set([...outstandingChangeSummaries(view).map(item => item.label), ...(view.shortened?.fields ?? []).map(watchlistFieldLabel)])];
  const shownLabels = labels.length > maximum + 1 ? labels.slice(0, maximum) : labels;
  const last = labels.length > shownLabels.length ? `${labels.length - shownLabels.length} more` : shownLabels.pop()!;
  return shownLabels.length ? `${shownLabels.join(', ')} and ${last}` : last;
}

/** One line that names the domain's concrete changes, for example "MX: No → Yes; Page title: Parked → Sign in; 2 more fields". */
export function outstandingHeadline(view: Pick<OutstandingView, 'changes' | 'shortened'>, maximum = 3): string {
  const summaries = outstandingChangeSummaries(view);
  const named = summaries.slice(0, maximum).map(item => `${item.label}: ${item.values}${item.reversed ? ' (back to the earlier value)' : ''}`);
  const labels = new Set(summaries.map(item => item.label));
  const others = view.shortened?.fields.map(watchlistFieldLabel).filter(label => !labels.has(label)) ?? [];
  const rest = summaries.length - named.length + (named.length ? others.length : 0);
  if (!named.length) return `${others.join(', ')} changed; detail was shortened to save space`;
  return [...named, ...(rest ? [plural(rest, 'more field')] : [])].join('; ');
}
