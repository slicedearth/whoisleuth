// Changes that still need a review, kept apart from the bounded check history.
// History rolls over after a fixed number of checks. This record does not: an
// accepted change stays until it is reviewed or its domain or list is removed.

import { normalizeDomain } from '../evidence/domain-name.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { sha256IdentityHex } from '../evidence/record-identity.mts';
import {
  MAX_WATCHLIST_DOMAINS, MAX_WATCH_CONTEXTS, MAX_WATCHLIST_OUTSTANDING_REFERENCES, MAX_WATCHLIST_OUTSTANDING_SETS, MAX_WATCHLIST_OUTSTANDING_STEPS,
} from '../contracts/workspace-portability.mts';

export type OutstandingSource = 'rdap' | 'whois' | 'dns' | null;
export type OutstandingMode = 'fast' | 'deep' | 'saved';

/** One accepted change. `n` is its order of arrival for this domain, so a review can cover exactly what was present. */
export interface OutstandingStep {
  n: number;
  /** When this domain was observed. Null when its own row had no time. The time of the list's check is not used instead. */
  at: string | null;
  /** Only beside an unknown time: the list check that recorded the change. The domain was observed then or earlier. */
  recordedBy?: string;
  mode: OutstandingMode;
  value: unknown;
  /** Names the value before this change when it is not the previous kept one. */
  prior?: string;
  /** It came from another copy, and this record may already have held it under a name that is no longer listed. */
  mayRepeat?: true;
}

/** How many changes there are, and the names that are left of them. */
export interface OutstandingNames {
  count: number;
  /** The names of the latest of them, oldest first. Absent when none is listed. */
  ids?: string[];
  /** The sum of the names that are no longer listed, when there are any. */
  mark?: string;
}

/** Neighbouring changes that are counted without their values. */
export interface OutstandingRun extends OutstandingNames {
  n: number;
  firstAt: string | null;
  lastAt: string | null;
  /** Whether at least one of them has no time of its own. */
  undated?: true;
  /** How many of them this record may already have held, see `OutstandingStep`. */
  mayRepeat?: number;
}

export interface OutstandingChange {
  field: string;
  /** The publisher of a registration value. Null when the earlier format did not record one, or for other evidence. */
  source: OutstandingSource;
  /** The version of the risk model that gave every score here. Absent when it was not recorded, or for other evidence. */
  riskModelVersion?: number;
  /** The last comparable value before the first change that is still listed. Absent when that value was not kept. */
  before?: unknown;
  /** The kept changes in order of arrival. A reversal is a change. */
  steps: OutstandingStep[];
  /** The changes between them that are counted but not kept. */
  skipped?: OutstandingRun[];
  /** Later checks of this domain that could not confirm the latest value. */
  unconfirmed?: number;
}

/** What remains when full detail does not fit: which fields changed, when and how often. */
export interface OutstandingSummary extends OutstandingRun { fields: string[] }

export interface OutstandingReview {
  brandProfileId: string | null;
  reviewedAt: string;
  /** The last change this review covered, by order of arrival. */
  through: number;
  /** The evidence that was waiting at that review, as `outstandingEvidence` names it. */
  mark?: string;
  /** What is left of the reviewed changes whose detail has since been replaced. */
  settled?: OutstandingNames;
}

export interface OutstandingMember {
  domain: string;
  n: number;
  changes: OutstandingChange[];
  shortened?: OutstandingSummary[];
  reviews: OutstandingReview[];
  /** Complete sets of changes that this record has dealt with, each as its number and sum: at its reviews, and in accepted copies. */
  sets?: string[];
}

export interface WatchlistOutstanding {
  /** The check from which every accepted change is recorded here. Null until such a check has a recorded time. */
  from: string | null;
  /** Whether the list already had checks that this record cannot account for. */
  earlier: 'known' | 'unknown';
  members: OutstandingMember[];
}

export interface ObservedWatchlistChange {
  domain: string;
  field: string;
  source: OutstandingSource;
  riskModelVersion?: number;
  before: unknown;
  after: unknown;
  /** The domain's own observation time, or null when it is not known. */
  at: string | null;
}

/** The review contexts of a domain. A domain without a Brand context has one unassigned context. */
export type ReviewContexts = (domain: string) => readonly (string | null)[];

export interface OutstandingRules {
  /** The canonical stored value, or undefined when it is not valid for the field. */
  value: (field: string, value: unknown) => unknown;
  /** The recorded version of the risk model, or undefined when it is not known or the field is not a score. */
  riskModel: (field: string, version: unknown) => number | undefined;
  knownField: (field: string) => boolean;
}

const MAX_COUNT = 1_000_000;
const MAX_ORDINAL = Number.MAX_SAFE_INTEGER - 1;
const SOURCES = new Set<unknown>(['rdap', 'whois', 'dns']);
const MODES = new Set<unknown>(['fast', 'deep', 'saved']);

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function count(value: unknown): number {
  return Number.isSafeInteger(value) && Number(value) > 0 ? Math.min(Number(value), MAX_COUNT) : 0;
}

function ordinal(value: unknown): number | null {
  return Number.isSafeInteger(value) && Number(value) > 0 && Number(value) <= MAX_ORDINAL ? Number(value) : null;
}

/** What one sequence is about. Two publishers, or two versions of the risk model, never share a sequence. */
type Subject = Pick<OutstandingChange, 'field' | 'source' | 'riskModelVersion'>;
const subjectOf = ({ field, source, riskModelVersion }: Subject): Subject => ({ field, source, ...(riskModelVersion === undefined ? {} : { riskModelVersion }) });
const chainKey = ({ field, source, riskModelVersion }: Subject) => `${field}\0${source ?? ''}\0${riskModelVersion ?? ''}`;
const times = (values: readonly (string | null)[]) => values.filter((time): time is string => time !== null).sort();

const NAME_RE = /^[a-f0-9]{12}$/u, SET_RE = /^[1-9]\d{0,15}:[a-f0-9]{12}$/u;
const shortDigest = (value: unknown) => sha256IdentityHex(new TextEncoder().encode(JSON.stringify(value) ?? '')).slice(0, 12);
/** Most values are one of these, and every change names the value before it. */
const COMMON_DIGESTS = new Map<unknown, string>([undefined, null, true, false].map(value => [value, shortDigest(value)]));
const digest = (value: unknown) => COMMON_DIGESTS.get(value) ?? shortDigest(value);
const NAME_RANGE = 2 ** 48;
/** Order does not matter, so the same changes have the same sum before and after some of them lose their detail. */
const sumNames = (names: readonly string[]) => names.reduce((total, name) => (total + Number.parseInt(name, 16)) % NAME_RANGE, 0).toString(16).padStart(12, '0');
const setKey = (total: number, sum: string) => `${total}:${sum}`;

type StepIdentity = Pick<OutstandingStep, 'at' | 'recordedBy' | 'value'>;
/** A change without a recorded model keeps the name that earlier records already gave it. */
const stepName = ({ field, source, riskModelVersion }: Subject, prior: string, step: StepIdentity) =>
  digest([field, source, prior, step.value, step.at, step.at === null ? step.recordedBy ?? null : null, ...(riskModelVersion === undefined ? [] : [riskModelVersion])]);

/**
 * Names one change by its field, publisher, risk model, both values and time. The name is a short digest. Equal names are
 * read as the same change, which is overwhelmingly likely but not certain.
 */
export function outstandingChangeName(change: Subject & Pick<OutstandingChange, 'before'>, step: StepIdentity): string {
  return stepName(change, digest(change.before), step);
}

export function emptyWatchlistOutstanding(from: string | null = null, earlier: WatchlistOutstanding['earlier'] = 'known'): WatchlistOutstanding {
  return { from, earlier, members: [] };
}

function change(value: OutstandingChange): OutstandingChange {
  const { before, steps, skipped = [], unconfirmed = 0 } = value;
  return { ...subjectOf(value), ...(before === undefined ? {} : { before }), steps, ...(skipped.length ? { skipped } : {}), ...(unconfirmed ? { unconfirmed: count(unconfirmed) } : {}) };
}

/** The name of the value before one kept change. */
const priorOf = (value: OutstandingChange, index: number) => value.steps[index]!.prior ?? digest(index ? value.steps[index - 1]!.value : value.before);

const runsOfSteps = new WeakMap<OutstandingChange, OutstandingRun[]>();

/** Every run lists its parts in one order, so that a saved record compares equal to the one that it was saved from. */
function runOf({ n, count: total, ids, mark, firstAt, lastAt, undated, mayRepeat }: OutstandingRun): OutstandingRun {
  return { n, count: total, ...(ids?.length ? { ids } : {}), ...(mark ? { mark } : {}), firstAt, lastAt,
    ...(undated ? { undated } : {}), ...(mayRepeat ? { mayRepeat } : {}) };
}

/** One kept change as a run of one. A sequence is never altered in place, so each of its names is calculated once, when it is needed. */
function stepRun(value: OutstandingChange, index: number): OutstandingRun {
  let runs = runsOfSteps.get(value);
  if (!runs) { runs = []; runsOfSteps.set(value, runs); }
  const step = value.steps[index]!;
  return runs[index] ??= runOf({ n: step.n, count: 1, ids: [stepName(value, priorOf(value, index), step)], firstAt: step.at, lastAt: step.at,
    ...(step.at === null ? { undated: true } : {}), ...(step.mayRepeat ? { mayRepeat: 1 } : {}) });
}

function joinRuns(left: OutstandingRun, right: OutstandingRun): OutstandingRun {
  const names = [...left.ids ?? [], ...right.ids ?? []], ids = names.slice(-MAX_WATCHLIST_OUTSTANDING_REFERENCES);
  const unlisted = [left.mark, right.mark].filter(mark => mark !== undefined).concat(names.slice(0, names.length - ids.length));
  const dated = times([left.firstAt, left.lastAt, right.firstAt, right.lastAt]);
  const mayRepeat = (left.mayRepeat ?? 0) + (right.mayRepeat ?? 0);
  return runOf({ n: Math.max(left.n, right.n), count: count(left.count + right.count), ids, ...(unlisted.length ? { mark: sumNames(unlisted) } : {}),
    firstAt: dated[0] ?? null, lastAt: dated.at(-1) ?? null, ...(left.undated || right.undated ? { undated: true } : {}), mayRepeat: count(mayRepeat) });
}

const joinSummaries = (left: OutstandingSummary, right: OutstandingSummary): OutstandingSummary =>
  ({ ...joinRuns(left, right), fields: [...new Set([...left.fields, ...right.fields])].sort() });

/** Join neighbouring runs, but never across one of the edges. A review is an edge, so every Brand keeps an exact count. */
function foldRuns<T extends OutstandingRun>(runs: readonly T[], edges: readonly number[], join: (left: T, right: T) => T): T[] {
  const output: T[] = [];
  for (const item of [...runs].sort((left, right) => left.n - right.n)) {
    const last = output.at(-1);
    if (last && !edges.some(edge => last.n <= edge && edge < item.n)) output[output.length - 1] = join(last, item);
    else output.push(item);
  }
  return output;
}

const reviewEdges = (reviews: readonly OutstandingReview[]) => reviews.map(review => review.through);

/** By their own times when every one is known. Otherwise the order of arrival is all that is known. */
function inTimeOrder(steps: readonly OutstandingStep[]): readonly OutstandingStep[] {
  if (steps.some(step => step.at === null)) return steps;
  const follows = (left: OutstandingStep, right: OutstandingStep) => left.at! < right.at! || left.at === right.at && left.n <= right.n;
  return steps.every((step, index) => !index || follows(steps[index - 1]!, step)) ? steps
    : [...steps].sort((left, right) => left.at!.localeCompare(right.at!) || left.n - right.n);
}

export interface OutstandingSequence {
  /** The value before the first change, or undefined when it was not kept. */
  before: unknown;
  /** Each kept change with the value that came before it, when that is known, and whether something is missing in between. */
  steps: readonly { step: OutstandingStep; previous: unknown; gap: boolean }[];
}

const sequences = new WeakMap<OutstandingChange, OutstandingSequence>();

/** The kept values as they can be read in order. A recorded change is never altered in place, so each is read once. */
export function outstandingSequence(value: OutstandingChange): OutstandingSequence {
  let sequence = sequences.get(value);
  if (!sequence) { sequence = readSequence(value); sequences.set(value, sequence); }
  return sequence;
}

/** The name of one kept change of this sequence, as `outstandingChangeName` gives it. */
export const outstandingStepName = (value: OutstandingChange, step: OutstandingStep): string => stepRun(value, value.steps.indexOf(step)).ids![0]!;

/** Two values follow each other only when the later change names the earlier value. */
function readSequence(value: OutstandingChange): OutstandingSequence {
  const ordered = inTimeOrder(value.steps);
  // A change that names no value follows the one that arrived before it. In time order, nothing is then missing or moved.
  if (ordered === value.steps && ordered.every(step => step.prior === undefined)) {
    return { before: value.before, steps: ordered.map((step, index) => ({ step, previous: index ? ordered[index - 1]!.value : value.before, gap: false })) };
  }
  const priors = new Map(value.steps.map((step, index) => [step, priorOf(value, index)]));
  const known = new Map([value.before, ...value.steps.map(step => step.value)].map(item => [digest(item), item]));
  const before = ordered[0] === value.steps[0] ? value.before : known.get(priors.get(ordered[0]!)!);
  return { before, steps: ordered.map((step, index) => {
    const prior = priors.get(step)!;
    // A yes or no answer can only have changed from the other one.
    const previous = known.has(prior) ? known.get(prior) : typeof step.value === 'boolean' ? !step.value : undefined;
    return { step, previous, gap: index || before !== undefined ? prior !== digest(index ? ordered[index - 1]!.value : before) : false };
  }) };
}

/** The change whose value is the latest one that this record holds. */
export const latestOutstandingStep = (value: Pick<OutstandingChange, 'steps'>): OutstandingStep => inTimeOrder(value.steps).at(-1)!;

/**
 * Keep the latest value, then the value that each review ended on, then the first change, then the most recent others,
 * starting with those that no review has covered. What does not fit is counted in its own place.
 */
function boundSteps(value: OutstandingChange, edges: readonly number[], maximum: number = MAX_WATCHLIST_OUTSTANDING_STEPS): OutstandingChange {
  if (value.steps.length <= maximum) return value;
  const ordered = inTimeOrder(value.steps);
  const reviewed = [...new Set(edges)].sort((left, right) => right - left).flatMap(edge => {
    const step = value.steps.filter(item => item.n <= edge).at(-1);
    return step && !value.skipped?.some(run => run.n > step.n && run.n <= edge) ? [step] : [];
  });
  const recent = [...ordered].reverse(), last = Math.max(0, ...edges);
  const kept = new Set([...new Set([recent[0]!, ...reviewed, ordered[0]!, ...recent.filter(step => step.n > last), ...recent])].slice(0, maximum));
  const steps = value.steps.flatMap((step, index) => !kept.has(step) ? []
    : [index && !kept.has(value.steps[index - 1]!) && step.prior === undefined ? { ...step, prior: priorOf(value, index) } : step]);
  const dropped = value.steps.flatMap((step, index) => kept.has(step) ? [] : [stepRun(value, index)]);
  return change({ ...value, steps, skipped: foldRuns([...value.skipped ?? [], ...dropped], [...edges, ...steps.map(step => step.n)], joinRuns) });
}

/**
 * One place in a member's order of arrival: a kept change with its `index`, or a run that is counted without its values.
 * A run stands at its last change, and `from` is the first place that it can have started from.
 */
interface Entry { n: number; from: number; run: OutstandingRun; fields: readonly string[]; change?: OutstandingChange; index?: number }

function entriesOf(member: Pick<OutstandingMember, 'changes' | 'shortened'>): Entry[] {
  /** The place after the nearest earlier one in the same sequence. */
  const start = (run: OutstandingRun, sequence: readonly { n: number }[]) => Math.max(0, ...sequence.map(item => item.n).filter(n => n < run.n)) + 1;
  return [
    ...member.changes.flatMap(value => [
      ...value.steps.map((step, index): Entry => ({ n: step.n, from: step.n, run: stepRun(value, index), fields: [value.field], change: value, index })),
      ...(value.skipped ?? []).map((run): Entry => ({ n: run.n, from: start(run, [...value.steps, ...value.skipped!]), run, fields: [value.field], change: value })),
    ]),
    ...(member.shortened ?? []).map((run): Entry => ({ n: run.n, from: start(run, member.shortened!), run, fields: run.fields })),
  ].sort((left, right) => left.n - right.n);
}

const runNames = (run: OutstandingNames) => [...run.ids ?? [], ...(run.mark ? [run.mark] : [])];
const unlistedCount = (run: OutstandingNames) => run.count - (run.ids?.length ?? 0);

/** Identifies the changes that a member holds. It stays the same when detail is shortened or a review is recorded. */
export function outstandingEvidence(member: Pick<OutstandingMember, 'changes' | 'shortened'>): string {
  return sumNames(entriesOf(member).flatMap(entry => runNames(entry.run)));
}

/** The entries that `keep` selects. A run whose sequence then has no kept value stands on its own, so that it still counts. */
function selected(member: OutstandingMember, keep: (n: number) => boolean, first: (value: OutstandingChange) => unknown): Pick<OutstandingMember, 'changes' | 'shortened'> {
  const shortened = [...member.shortened ?? []].filter(run => keep(run.n));
  const changes = member.changes.flatMap(value => {
    const steps = value.steps.filter(step => keep(step.n)), skipped = (value.skipped ?? []).filter(run => keep(run.n));
    const before = first(value), whole = steps.length === value.steps.length && skipped.length === (value.skipped?.length ?? 0) && before === value.before;
    if (steps.length) return [whole ? value : change({ ...value, before, steps, skipped })];
    shortened.push(...skipped.map(run => ({ ...run, fields: [value.field] })));
    return [];
  });
  return { changes, ...(shortened.length ? { shortened: shortened.sort((left, right) => left.n - right.n) } : {}) };
}

/** The part of a record that arrived after `floor`, starting from the value that the review ended on. */
function after(member: OutstandingMember, floor: number): Pick<OutstandingMember, 'changes' | 'shortened'> {
  return selected(member, n => n > floor, value => {
    const held = value.steps.filter(step => step.n <= floor).at(-1);
    const lost = value.skipped?.some(run => run.n <= floor && run.n > (held?.n ?? 0));
    return lost ? undefined : held ? held.value : value.before;
  });
}

function reviewed(member: OutstandingMember, brandProfileId: string | null): number {
  return member.reviews.find(review => review.brandProfileId === brandProfileId)?.through ?? 0;
}

const contextIds = (domain: string, contexts: ReviewContexts): readonly (string | null)[] => { const ids = contexts(domain); return ids.length ? ids : [null]; };

/** The last change that every review context of the domain has covered. */
function coveredByAll(member: OutstandingMember, contexts: ReviewContexts): number {
  return Math.min(...contextIds(member.domain, contexts).map(id => reviewed(member, id)));
}

/** How much a domain still says about the changes that wait for at least one of its contexts. */
export interface OutstandingDetail {
  /** Whether at least one change still waits. */
  waits: boolean;
  /** The later values that are listed. */
  values: number;
  /** Whether some changes keep only their fields, times and counts. */
  summary: boolean;
  /** Whether a field counts changes without their values although it lists fewer than its usual number of values. */
  reduced: boolean;
  /** Whether a field has more changes than its usual number of values, and lists that many. */
  limited: boolean;
}

export function outstandingDetail(member: OutstandingMember, contexts: ReviewContexts): OutstandingDetail {
  const floor = coveredByAll(member, contexts), waits = (item: { n: number }) => item.n > floor;
  const counted = member.changes.filter(value => value.skipped?.some(waits));
  return {
    waits: waits(member),
    values: member.changes.reduce((total, value) => total + value.steps.filter(waits).length, 0),
    summary: Boolean(member.shortened?.some(waits)),
    reduced: counted.some(value => value.steps.length < MAX_WATCHLIST_OUTSTANDING_STEPS),
    limited: counted.some(value => value.steps.length >= MAX_WATCHLIST_OUTSTANDING_STEPS),
  };
}

/** A change that one context still has to review. `omitted` counts the changes to it that have no value here. */
export interface OutstandingViewChange extends OutstandingChange { omitted?: number }

export interface OutstandingView {
  domain: string;
  brandProfileId: string | null;
  changes: readonly OutstandingViewChange[];
  shortened: OutstandingSummary | null;
  /** Every change still waiting, including those counted without detail. */
  count: number;
  fields: readonly string[];
  /** The known observation times of this domain only. */
  firstAt: string | null;
  lastAt: string | null;
  /** Whether at least one waiting change has no observation time of its own. */
  undated: boolean;
  /** How many of them this record may already have held. It no longer has the detail that would show it. */
  mayRepeat: number;
  through: number;
  /** Identifies the evidence that this record holds for the domain. */
  readonly evidence: string;
  review: OutstandingReview | null;
}

/** What one review context has not yet covered, or null when nothing is waiting. */
export function outstandingForReview(member: OutstandingMember, brandProfileId: string | null): OutstandingView | null {
  const review = member.reviews.find(item => item.brandProfileId === brandProfileId) ?? null;
  // Without a review, everything that has its values is still waiting.
  const waiting = review || member.shortened ? after(member, review?.through ?? 0) : member;
  let total = 0, through = 0, mayRepeat = 0, undated = false, firstAt: string | null = null, lastAt: string | null = null;
  const include = (item: Pick<OutstandingRun, 'n' | 'count' | 'firstAt' | 'lastAt' | 'undated'>, repeats: number) => {
    total += item.count; mayRepeat += repeats; undated ||= Boolean(item.undated);
    if (item.n > through) through = item.n;
    for (const at of [item.firstAt, item.lastAt]) if (at !== null) {
      if (firstAt === null || at < firstAt) firstAt = at;
      if (lastAt === null || at > lastAt) lastAt = at;
    }
  };
  for (const { steps, skipped = [] } of waiting.changes) {
    for (const { n, at, mayRepeat: repeats } of steps) include({ n, count: 1, firstAt: at, lastAt: at, ...(at === null ? { undated: true } : {}) }, repeats ? 1 : 0);
    for (const run of skipped) include(run, run.mayRepeat ?? 0);
  }
  for (const run of waiting.shortened ?? []) include(run, run.mayRepeat ?? 0);
  if (!through) return null;
  return {
    domain: member.domain, brandProfileId, review,
    changes: waiting.changes.map(value => {
      const omitted = (value.skipped ?? []).reduce((sum, run) => sum + run.count, 0);
      return omitted ? { ...value, omitted } : value;
    }),
    shortened: waiting.shortened?.reduce(joinSummaries) ?? null,
    count: total,
    fields: [...new Set([...waiting.changes.map(value => value.field), ...waiting.shortened?.flatMap(run => run.fields) ?? []])],
    firstAt, lastAt, undated, mayRepeat, through,
    // It names every change of the domain, which only a decision or a review needs.
    get evidence() { return outstandingEvidence(member); },
  };
}

/**
 * Identifies one occurrence of the waiting work by the evidence itself. It moves only when the record holds another change,
 * so a repeated read, a later check that found nothing or a shortened record does not look like new work.
 */
export function outstandingOccurrence(view: Pick<OutstandingView, 'domain' | 'brandProfileId' | 'evidence'>): readonly unknown[] {
  return [view.domain, view.brandProfileId, view.evidence];
}

/** Identifies what was shown. A review with this token cannot cover a change that arrived later. */
export function outstandingReviewToken(view: OutstandingView): string {
  const shown = JSON.stringify([view.domain, view.brandProfileId,
    view.changes.map(({ field, source, before, steps, skipped = [], riskModelVersion }) =>
      [field, source, before === undefined ? [] : [before], steps, skipped, ...(riskModelVersion === undefined ? [] : [riskModelVersion])]), view.shortened]);
  return `${view.through}.${sha256IdentityHex(new TextEncoder().encode(shown)).slice(0, 24)}`;
}

function readToken(token: unknown): number {
  const match = typeof token === 'string' ? /^([1-9]\d{0,15})\.[a-f0-9]{24}$/u.exec(token) : null;
  const through = match && ordinal(Number(match[1]));
  if (!through) throw new TypeError('The reviewed changes are not identified. Reopen them before recording a review.');
  return through;
}

export interface OutstandingReviewRequest {
  domain: string;
  brandProfileId: string | null;
  token: string;
  reviewedAt: string;
  /** Resolution, unlike acknowledgement, requires current confirming evidence. */
  requireConfirmation?: boolean;
}

/** Record that one context reviewed the changes it was shown. Later changes and other contexts keep their own work. */
export function reviewOutstandingChanges(outstanding: WatchlistOutstanding, request: OutstandingReviewRequest): WatchlistOutstanding {
  const reviewedAt = normalizeExplicitIsoTimestamp(request.reviewedAt);
  if (!reviewedAt) throw new TypeError('A review needs an explicit time.');
  const through = readToken(request.token);
  const member = outstanding.members.find(item => item.domain === request.domain);
  const shown = member && upTo(member, through), waiting = shown && outstandingForReview(shown, request.brandProfileId);
  if (!member || !waiting || outstandingReviewToken(waiting) !== request.token) {
    throw new Error('These changes were updated or reviewed after they were opened. Reopen them; no review was recorded.');
  }
  const settled = waiting.review?.settled;
  const next: OutstandingReview = { brandProfileId: request.brandProfileId, reviewedAt, through, mark: waiting.evidence, ...(settled ? { settled } : {}) };
  return { ...outstanding, members: outstanding.members.map(item => item === member
    ? { ...member, reviews: [...member.reviews.filter(review => review.brandProfileId !== request.brandProfileId), next] } : item) };
}

/** The record as it was when `through` was the latest change. */
const upTo = ({ changes, shortened = [], ...member }: OutstandingMember, through: number): OutstandingMember =>
  ({ ...member, ...selected({ ...member, changes, shortened }, n => n <= through, value => value.before) });

/** What one review covered. */
export interface OutstandingReviewed {
  reviewedAt: string;
  /** The reviewed changes whose values are still here. */
  changes: readonly OutstandingChange[];
  /** Whether it also covered changes whose values are no longer here. */
  others: boolean;
}

export function reviewedOutstanding(member: OutstandingMember | undefined, brandProfileId: string | null): OutstandingReviewed | null {
  const review = member?.reviews.find(item => item.brandProfileId === brandProfileId);
  if (!member || !review) return null;
  const { changes, shortened } = upTo(member, review.through);
  return { reviewedAt: review.reviewedAt, changes, others: Boolean(review.settled || shortened || changes.some(value => value.skipped)) };
}

export interface RecordedCheck {
  /** The time of the list's check. It never dates a change of one domain. */
  at: string | null;
  mode: OutstandingMode;
  changes: readonly ObservedWatchlistChange[];
  /** Members whose submitted row was accepted as a new check. */
  checked: ReadonlySet<string>;
  /** Whether this check observed the latest value of a waiting change again, from the same publisher. */
  confirms: (domain: string, change: OutstandingChange) => boolean;
  contexts: ReviewContexts;
}

const EARLIEST = new Date(0).toISOString();

/** The reviewed changes that a review only remembers. No time of theirs is kept, but none was observed after the review. */
const settledRuns = ({ settled, reviewedAt }: OutstandingReview): OutstandingRun[] => settled ? [{ n: 1, ...settled, firstAt: EARLIEST, lastAt: reviewedAt, undated: true }] : [];

/** The longest account of the changes that a member no longer lists. The other reviews remember a later part of it. */
const settledSequence = (reviews: readonly OutstandingReview[]) => reviews.flatMap(settledRuns).sort((left, right) => right.count - left.count).slice(0, 1);

/** Remember one more complete set, the latest last. */
function withSet(member: OutstandingMember, key: string): OutstandingMember {
  return member.sets?.includes(key) ? member : { ...member, sets: [...member.sets ?? [], key].slice(-MAX_WATCHLIST_OUTSTANDING_SETS) };
}

/** Drop the detail that every context has reviewed, but remember which changes it was so that an older copy cannot bring them back. */
function withoutReviewed(member: OutstandingMember, contexts: ReviewContexts): OutstandingMember {
  const floor = coveredByAll(member, contexts);
  if (!floor) return member;
  const dropped = entriesOf(member).filter(entry => entry.n <= floor).map(entry => entry.run);
  const { changes, shortened, ...rest } = member, kept = { ...rest, ...after(member, floor) };
  if (!dropped.length) return kept;
  const reviews = member.reviews.map(review => {
    const { count: total, ids, mark } = [...settledRuns(review), ...dropped].reduce(joinRuns);
    return { ...review, settled: { count: total, ...(ids ? { ids } : {}), ...(mark ? { mark } : {}) } };
  });
  return withSet({ ...kept, reviews }, reached(settledSequence(reviews).flatMap(partsOf)).at(-1)!);
}

/** Add every accepted change of a check, before any history limit is applied. */
export function recordOutstandingChanges(previous: WatchlistOutstanding, check: RecordedCheck): WatchlistOutstanding {
  const byDomain = new Map<string, ObservedWatchlistChange[]>();
  for (const item of check.changes) byDomain.set(item.domain, [...byDomain.get(item.domain) ?? [], item]);
  const members = new Map(previous.members.map(member => [member.domain, member]));
  for (const domain of new Set([...check.checked, ...byDomain.keys()])) {
    const observed = byDomain.get(domain) ?? [], stored = members.get(domain);
    if (!stored && !observed.length) continue;
    const kept: OutstandingMember = stored ? observed.length ? withoutReviewed(stored, check.contexts) : stored : { domain, n: 0, changes: [], reviews: [] };
    let n = kept.n;
    const changes = new Map(kept.changes.map(value => [chainKey(value), value]));
    const moved = new Set<string>();
    for (const item of observed) {
      const { before, after: value, at } = item, key = chainKey(item);
      n = Math.min(n + 1, MAX_ORDINAL);
      changes.set(key, boundSteps(addStep(changes.get(key), { ...subjectOf(item), before },
        { n, at, ...(at === null && check.at ? { recordedBy: check.at } : {}), mode: check.mode, value }), reviewEdges(kept.reviews)));
      moved.add(key);
    }
    if (check.checked.has(domain)) for (const [key, value] of changes) {
      if (!moved.has(key)) changes.set(key, change({ ...value, unconfirmed: check.confirms(domain, value) ? 0 : (value.unconfirmed ?? 0) + 1 }));
    }
    members.set(domain, boundModels({ ...kept, n, changes: [...changes.values()] }));
  }
  return { ...previous, from: previous.from ?? check.at, members: [...members.values()] };
}

/** Add one change to its sequence. When its earlier value is not the latest kept one, it names that value instead of joining them. */
function addStep(chain: OutstandingChange | undefined, item: Subject & Pick<OutstandingChange, 'before'>, step: OutstandingStep, prior = digest(item.before)): OutstandingChange {
  if (!chain) return change({ ...item, steps: [item.before === undefined ? { ...step, prior } : step] });
  return change({ ...chain, steps: [...chain.steps, digest(chain.steps.at(-1)!.value) === prior ? step : { ...step, prior }], unconfirmed: 0 });
}

/** Removing a domain or a Brand context removes its waiting work and its review. */
export function retainOutstandingMembers(outstanding: WatchlistOutstanding, domains: ReadonlySet<string>, contexts: ReviewContexts): WatchlistOutstanding {
  return { ...outstanding, members: outstanding.members.flatMap(member => {
    if (!domains.has(member.domain)) return [];
    const ids = contexts(member.domain), allowed = new Set(ids.length ? ids : [null]);
    const reviews = member.reviews.filter(review => allowed.has(review.brandProfileId));
    return [reviews.length === member.reviews.length ? member : { ...member, reviews }];
  }) };
}

/** One listed name, or the sum that stands for the names a run no longer lists. */
interface Part { run: OutstandingRun; count: number; sum: string; listed: boolean }

const partsOf = (run: OutstandingRun): Part[] => [
  ...(run.mark ? [{ run, count: unlistedCount(run), sum: run.mark, listed: false }] : []),
  ...(run.ids ?? []).map(sum => ({ run, count: 1, sum, listed: true })),
];

const partKey = (part: Part) => setKey(part.count, part.sum);

function grouped<K>(parts: readonly Part[], key: (part: Part) => K): Map<K, Part[]> {
  const groups = new Map<K, Part[]>();
  for (const part of parts) { const group = groups.get(key(part)); if (group) group.push(part); else groups.set(key(part), [part]); }
  return groups;
}

const lastPlace = (keys: readonly string[], matches: (key: string) => boolean) => keys.reduce((last, key, index) => matches(key) ? index : last, -1);

/** The number and sum that each place in a sequence has reached. */
function reached(parts: readonly Part[]): string[] {
  let total = 0, sum = sumNames([]);
  return parts.map(part => { total += part.count; sum = sumNames([sum, part.sum]); return setKey(total, sum); });
}

/** Every change a copy has held, oldest first as far as that is known. The names that a run no longer lists are its oldest. */
const inOrder = (entries: readonly Entry[], reviews: readonly OutstandingReview[]): OutstandingRun[] =>
  [...settledSequence(reviews), ...[...entries].sort((left, right) => left.from - right.from).map(entry => entry.run)];

/** Whether two runs can hold the same change. Its time is part of its name, so it must fit both. */
const mayShare = (left: OutstandingRun, right: OutstandingRun) => Boolean(left.undated && right.undated
  || left.firstAt && left.lastAt && right.firstAt && right.lastAt && left.firstAt <= right.lastAt && right.firstAt <= left.lastAt);

/**
 * The part of each of their runs that is not known to be in ours. Equal names are the same change, and each is matched once,
 * so that a repeated undated change is not taken for the first one. Names that are no longer listed can only be compared as
 * a whole: two sequences that reach the same number and sum hold the same changes up to there, and so does a sequence that
 * reaches one of our `sets`. `mayRepeat` counts what is then neither shown to be here nor shown to be missing. The times of
 * a part still span its whole run.
 */
function notHeld(theirs: readonly OutstandingRun[], ours: readonly OutstandingRun[], sets: readonly string[] = []): Map<OutstandingRun, OutstandingRun> {
  const held = ours.flatMap(partsOf), byKey = grouped(held, partKey), used = new Set<Part>();
  const parts = theirs.flatMap(partsOf), dealtWith = new Set(parts.slice(0, lastPlace(reached(parts), key => sets.includes(key)) + 1));
  let open = parts.filter(part => {
    const match = byKey.get(partKey(part))?.shift();
    if (match) used.add(match);
    return !match;
  });
  let left = held.filter(part => !used.has(part));
  const places = new Map(reached(left).map((key, index) => [key, index])), here = reached(open), shared = lastPlace(here, key => places.has(key));
  if (shared >= 0) { left = left.slice(places.get(here[shared]!)! + 1); open = open.slice(shared + 1); }
  open = open.filter(part => !dealtWith.has(part));
  const others = [...grouped(left, part => part.run)].map(([run, rest]) => ({ run, unlisted: rest.some(part => !part.listed) }));
  return new Map([...grouped(open, part => part.run)].map(([run, rest]) => {
    const { ids: _ids, mark: _mark, mayRepeat: before = 0, ...span } = run;
    const ids = rest.filter(part => part.listed).map(part => part.sum), sum = rest.find(part => !part.listed), total = ids.length + (sum?.count ?? 0);
    const possible = others.filter(other => mayShare(other.run, run));
    const unsure = (possible.some(other => other.unlisted) ? ids.length : 0) + (possible.length ? sum?.count ?? 0 : 0), mayRepeat = Math.min(total, Math.max(before, unsure));
    return [run, { ...span, count: total, ...(ids.length ? { ids } : {}), ...(sum ? { mark: sum.sum } : {}), ...(mayRepeat ? { mayRepeat } : {}) }];
  }));
}

/**
 * Combine two copies of one list. A change that both hold is one occurrence, and only its name shows that. A change that
 * only the accepted copy holds is new here, whatever its time. Another copy's review counts for a context only where
 * that context covered exactly the changes that this copy also holds.
 */
export function mergeOutstanding(
  local: WatchlistOutstanding, incoming: WatchlistOutstanding, acceptsEvidence: boolean, contexts: ReviewContexts,
): WatchlistOutstanding {
  const members = new Map(local.members.map(member => [member.domain, member]));
  for (const other of incoming.members) {
    const mine = members.get(other.domain);
    if (!mine) { if (acceptsEvidence) members.set(other.domain, other); continue; }
    const next = acceptsEvidence ? withMissingChanges(mine, other, contexts) : mine;
    const joined = { ...next, reviews: mergeReviews(next, other) };
    // Only now shorten what became too long, so that each review keeps its own boundary. A run stands where its last change
    // stood, which can put more of the reviewed changes in front of it.
    const bounded = next === mine ? joined : boundMember(joined);
    members.set(mine.domain, { ...bounded, reviews: mergeReviews(bounded, other) });
  }
  return { ...(acceptsEvidence ? joinCoverage(local, incoming) : { from: local.from, earlier: local.earlier }), members: [...members.values()] };
}

function boundMember({ shortened = [], ...member }: OutstandingMember): OutstandingMember {
  const edges = reviewEdges(member.reviews), runs = foldRuns(shortened, edges, joinSummaries);
  return boundModels({ ...member, changes: member.changes.map(value => boundSteps(value, edges)), ...(runs.length ? { shortened: runs } : {}) });
}

/** A field has one sequence for each risk model. Only as many of the latest keep their values as one sequence keeps changes. */
function boundModels(member: OutstandingMember): OutstandingMember {
  const byField = new Map<string, OutstandingChange[]>();
  for (const value of member.changes) {
    const key = chainKey({ field: value.field, source: value.source });
    byField.set(key, [...byField.get(key) ?? [], value]);
  }
  const latest = ({ steps, skipped = [] }: OutstandingChange) => Math.max(...[...steps, ...skipped].map(item => item.n));
  const dropped = new Set([...byField.values()].flatMap(values => values.length > MAX_WATCHLIST_OUTSTANDING_STEPS
    ? [...values].sort((left, right) => latest(right) - latest(left)).slice(MAX_WATCHLIST_OUTSTANDING_STEPS) : []));
  if (!dropped.size) return member;
  const { domain, n, changes, shortened = [], ...rest } = member;
  const runs = entriesOf({ changes: [...dropped] }).map(entry => ({ ...entry.run, fields: [...entry.fields] }));
  return { domain, n, changes: changes.filter(value => !dropped.has(value)), shortened: foldRuns([...shortened, ...runs], reviewEdges(member.reviews), joinSummaries), ...rest };
}

/** Everything that both copies hold, at its full length. */
function withMissingChanges(mine: OutstandingMember, other: OutstandingMember, contexts: ReviewContexts): OutstandingMember {
  const theirs = entriesOf(other), sequence = inOrder(theirs, other.reviews), missing = notHeld(sequence, inOrder(entriesOf(mine), mine.reviews), mine.sets);
  // What every context here already reviewed there is not new work. It is listed only while it cannot hide behind other work.
  const settled = coveredByAll(other, contexts), idle = coveredByAll(mine, contexts) >= mine.n;
  const added = theirs.flatMap(entry => {
    const run = missing.get(entry.run);
    return run && (entry.n > settled || idle) ? [{ ...entry, missing: run }] : [];
  });
  const kept = added.length ? withoutReviewed(mine, contexts) : mine;
  let n = mine.n;
  const changes = new Map(kept.changes.map(value => [chainKey(value), value])), shortened = [...kept.shortened ?? []];
  /** Changes without values, held back until the change that follows them in the same sequence is added too. */
  const before = new Map<string, OutstandingSummary[]>();
  for (const { missing, fields, change: chain, index } of added) {
    n = Math.min(n + 1, MAX_ORDINAL);
    const key = chain && chainKey(chain);
    if (!chain || index === undefined) {
      if (key !== undefined && changes.has(key)) before.set(key, [...before.get(key) ?? [], { ...missing, n, fields: [...fields] }]);
      else shortened.push({ ...missing, n, fields: [...fields] });
      continue;
    }
    const { prior: named, mayRepeat: _before, ...step } = chain.steps[index]!;
    const value = named === undefined ? index ? chain.steps[index - 1]!.value : chain.before : undefined;
    const prior = priorOf(chain, index), counted = before.get(key!)?.map(({ fields: _fields, ...run }) => run);
    const longer = addStep(changes.get(key!), { ...subjectOf(chain), before: value }, { ...step, n, ...(counted ? { prior } : {}), ...(missing.mayRepeat ? { mayRepeat: true as const } : {}) }, prior);
    changes.set(key!, counted ? change({ ...longer, skipped: [...longer.skipped ?? [], ...counted] }) : longer);
    before.delete(key!);
  }
  shortened.push(...[...before.values()].flat());
  for (const value of other.changes) {
    const key = chainKey(value), found = changes.get(key);
    // The later checks of the accepted copy speak for a value that both copies end on.
    if (found && same(latestOutstandingStep(found).value, latestOutstandingStep(value).value)) changes.set(key, change({ ...found, unconfirmed: value.unconfirmed ?? 0 }));
  }
  const { shortened: _runs, ...rest } = kept, merged = { ...rest, n, changes: [...changes.values()], ...(shortened.length ? { shortened } : {}) };
  // Neither side may list all of these names later, so remember that this copy as a whole has been dealt with.
  return missing.size ? withSet(merged, reached(sequence.flatMap(partsOf)).at(-1)!) : merged;
}

/** A copy with an unknown earlier period keeps that gap, because the other copy cannot show what it missed. */
function joinCoverage(...copies: readonly WatchlistOutstanding[]): Pick<WatchlistOutstanding, 'from' | 'earlier'> {
  const partial = copies.filter(copy => copy.earlier === 'unknown');
  if (!partial.length) return { from: times(copies.map(copy => copy.from))[0] ?? null, earlier: 'known' };
  return { from: partial.some(copy => copy.from === null) ? null : times(partial.map(copy => copy.from)).at(-1)!, earlier: 'unknown' };
}

function mergeReviews(mine: OutstandingMember, other: OutstandingMember): OutstandingReview[] {
  const reviews = new Map(mine.reviews.map(review => [review.brandProfileId, review]));
  const ours = entriesOf(mine), theirs = entriesOf(other);
  for (const review of other.reviews) {
    const floor = reviewed(mine, review.brandProfileId);
    const missing = notHeld(inOrder(ours, mine.reviews), inOrder(theirs.filter(entry => entry.n <= review.through), [review]));
    let through = floor;
    // Arrival order can differ between copies, so stop at the first change here that the other review did not cover.
    for (const entry of ours) {
      if (entry.n <= floor) continue;
      if (missing.has(entry.run)) break;
      through = entry.n;
    }
    if (through === floor) continue;
    const { settled } = reviews.get(review.brandProfileId) ?? {};
    reviews.set(review.brandProfileId, { brandProfileId: review.brandProfileId, reviewedAt: review.reviewedAt, through,
      mark: outstandingEvidence(upTo(mine, through)), ...(settled ? { settled } : {}) });
  }
  return [...reviews.values()].slice(0, MAX_WATCH_CONTEXTS);
}

function shorten(member: OutstandingMember): OutstandingMember {
  if (!member.changes.length) return member;
  return { ...member, changes: [],
    shortened: foldRuns(entriesOf(member).map(entry => ({ ...entry.run, fields: [...entry.fields] })), reviewEdges(member.reviews), joinSummaries) };
}

/** Keep only the number and sum of the names. Another copy of these changes can then only be recognised as a whole. */
function withoutNames<T extends OutstandingNames>(run: T): T {
  if (!run.ids) return run;
  // The sum takes the place of the names.
  return Object.fromEntries(Object.entries(run).flatMap(([key, value]) => key === 'mark' ? [] : [key === 'ids' ? ['mark', sumNames(runNames(run))] : [key, value]])) as unknown as T;
}

export interface OutstandingBudgetList {
  outstanding: WatchlistOutstanding;
  contexts: ReviewContexts;
  /** Higher values keep their detail longer. */
  weight: (member: OutstandingMember) => number;
}

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;

/** How a stored record is sized. Without this it is stored as plain JSON, where each member adds its own bytes. */
export interface OutstandingSizes {
  /** The exact size of one list's record as it is stored. */
  list: (outstanding: WatchlistOutstanding, list: number) => number;
  /** About how much one member adds to it. It only tells whether shortening a member can help, and how many it may take. */
  member: (member: OutstandingMember) => number;
}

/** How often one step of `fitOutstanding` may size the whole record while it looks for the fewest members to shorten. */
const MAX_FIT_ATTEMPTS = 6;

/**
 * Fit the waiting work of several lists into one shared limit without losing any domain. Reviewed work goes first, then the
 * names of changes without values and what is remembered about reviewed ones, then the values between the first and the
 * latest, then all detail beyond the fields, times and counts. A value is worth more to a review than a name, which only
 * helps to compare copies. Returns null when even that does not fit, so the caller can keep the earlier data.
 */
export function fitOutstanding(lists: readonly OutstandingBudgetList[], maximumBytes: number, sizes?: OutstandingSizes): WatchlistOutstanding[] | null {
  const listSize = sizes?.list ?? bytes, memberSize = sizes?.member ?? ((member: OutstandingMember) => bytes(member) + 1);
  const listSizes = lists.map((list, index) => listSize(list.outstanding, index));
  let total = listSizes.reduce((sum, size) => sum + size, 0);
  const fits = () => total <= maximumBytes;
  if (fits()) return lists.map(list => list.outstanding);
  const rows = lists.flatMap((value, list) => value.outstanding.members.map((member, index) => ({
    list, index, member: member as OutstandingMember | null, size: memberSize(member),
    weight: value.weight(member), done: coveredByAll(member, value.contexts) >= member.n,
    reviewedAt: times(member.reviews.map(review => review.reviewedAt)).at(-1) ?? '',
  })));
  type Row = typeof rows[number];
  const rowsOf = lists.map((_, list) => rows.filter(row => row.list === list));
  const members = (list: number, replaced: ReadonlyMap<Row, OutstandingMember | null>) => rowsOf[list]!.flatMap(row => (replaced.has(row) ? replaced.get(row) : row.member) ?? []);
  /** Shorten as few of the selected members as it takes, in their order. When all of them are not enough, shorten them all. */
  const apply = (selected: readonly Row[], reduce: (member: OutstandingMember) => OutstandingMember | null) => {
    if (fits()) return;
    const changes = selected.flatMap(row => {
      const next = row.member && reduce(row.member), size = next ? memberSize(next) : 0;
      return row.member && size < row.size ? [{ row, next, size }] : [];
    });
    if (!changes.length) return;
    let saved = 0;
    const savings = changes.map(({ row, size }) => { saved += row.size - size; return saved; });
    /** The sizes with only the first `amount` of the changes. */
    const sized = (amount: number): number[] => {
      if (!sizes) { const size = [...listSizes]; for (const { row, size: next } of changes.slice(0, amount)) size[row.list]! -= row.size - next; return size; }
      const replaced = new Map(changes.slice(0, amount).map(({ row, next }) => [row, next])), touched = new Set([...replaced.keys()].map(row => row.list));
      return listSizes.map((size, list) => touched.has(list) ? listSize({ ...lists[list]!.outstanding, members: members(list, replaced) }, list) : size);
    };
    const sum = (values: readonly number[]) => values.reduce((all, size) => all + size, 0);
    let low = 0, high = changes.length, result = sized(high), lowTotal = total;
    if (sum(result) <= maximumBytes) for (let attempt = 0; high - low > 1 && (!sizes || attempt < MAX_FIT_ATTEMPTS); attempt += 1) {
      // The savings predict the place. The range still halves when they are wrong about it.
      const share = (lowTotal - maximumBytes) / (lowTotal - sum(result)), from = low ? savings[low - 1]! : 0;
      const aim = from + share * (savings[high - 1]! - from), guess = savings.findIndex(value => value >= aim) + 1;
      const amount = Math.min(high - 1, Math.max(low + 1, attempt % 2 ? Math.floor((low + high) / 2) : guess)), tried = sized(amount), size = sum(tried);
      if (size <= maximumBytes) { high = amount; result = tried; } else { low = amount; lowTotal = size; }
    }
    for (const { row, next, size } of changes.slice(0, high)) { row.member = next; row.size = size; }
    result.forEach((size, list) => { listSizes[list] = size; });
    total = sum(result);
  };
  const order = (left: Row, right: Row) => left.weight - right.weight || right.size - left.size || left.list - right.list || left.index - right.index;
  const done = rows.filter(row => row.done).sort((left, right) => left.reviewedAt.localeCompare(right.reviewedAt) || order(left, right));
  // In the order that the reader gives, so that the result compares equal to its saved record.
  const sumsOnly = ({ domain, n, changes, shortened, reviews, sets }: OutstandingMember): OutstandingMember => ({ domain, n,
    changes: changes.map(value => value.skipped ? { ...value, skipped: value.skipped.map(withoutNames) } : value),
    ...(shortened ? { shortened: shortened.map(withoutNames) } : {}),
    reviews: reviews.map(review => review.settled ? { ...review, settled: withoutNames(review.settled) } : review), ...(sets ? { sets } : {}) });
  apply(done, member => sumsOnly(shorten(member)));
  apply(done, () => null);
  const open = rows.filter(row => row.member).sort(order);
  apply(open, sumsOnly);
  apply(open, ({ sets: _sets, ...member }) => ({ ...member, reviews: member.reviews.map(({ settled: _settled, ...review }) => review) }));
  for (const maximum of [2, 1]) apply(open, member => sumsOnly({ ...member, changes: member.changes.map(value => boundSteps(value, reviewEdges(member.reviews), maximum)) }));
  // What has already lost its values goes first, so that the others keep a complete account from one check to the next.
  apply([...open].sort((left, right) => left.weight - right.weight || Number(Boolean(right.member!.shortened)) - Number(Boolean(left.member!.shortened))),
    member => sumsOnly(shorten(member)));
  if (!fits()) return null;
  return lists.map((value, list) => ({ ...value.outstanding, members: members(list, new Map()) }));
}

/** Read a stored or imported record. A change whose detail is not valid keeps its field name and count. */
export function normalizeWatchlistOutstanding(value: unknown, rules: OutstandingRules): WatchlistOutstanding {
  const input = record(value);
  if (!input || !Array.isArray(input.members) || input.members.length > MAX_WATCHLIST_DOMAINS || (input.earlier !== 'known' && input.earlier !== 'unknown')) {
    throw new TypeError('The record of changes awaiting review is invalid. Nothing was changed.');
  }
  const members = new Map<string, OutstandingMember>();
  for (const raw of input.members) {
    const row = record(raw), domain = normalizeDomain(row?.domain);
    if (!row || !domain || members.has(domain)) throw new TypeError('The record of changes awaiting review contains an invalid or repeated domain. Nothing was changed.');
    const reviews = readReviews(row.reviews), edges = reviewEdges(reviews);
    const chains = new Map<string, OutstandingChange>();
    let shortened = (Array.isArray(row.shortened) ? row.shortened.slice(0, 200) : [row.shortened]).flatMap(item => readSummary(item, rules) ?? []);
    for (const item of Array.isArray(row.changes) ? row.changes.slice(0, 200) : []) {
      const source = record(item), field = source?.field;
      if (!source || typeof field !== 'string' || !rules.knownField(field)) continue;
      const parsed = readChange(source, field, rules);
      if (parsed && !chains.has(chainKey(parsed))) { chains.set(chainKey(parsed), parsed); continue; }
      const steps = (Array.isArray(source.steps) ? source.steps : []).slice(0, 100).map(record).filter(step => step !== null);
      const runs = (Array.isArray(source.skipped) ? source.skipped : []).slice(0, 200).flatMap(run => readRun(run) ?? []);
      const dated = steps.map(step => normalizeExplicitIsoTimestamp(step.at)), skipped = count(source.omitted) + runs.reduce((total, run) => total + run.count, 0);
      shortened.push({ n: Math.max(1, ...steps.map(step => ordinal(step.n) ?? 1), ...runs.map(run => run.n)), fields: [field], count: count(steps.length + skipped) || 1,
        firstAt: times(dated)[0] ?? null, lastAt: times(dated).at(-1) ?? null, ...(skipped || !steps.length || dated.includes(null) ? { undated: true as const } : {}),
        mark: digest([field, source.source ?? null, dated, skipped]) });
    }
    if (shortened.length > MAX_RUNS) shortened = foldRuns(shortened, edges, joinSummaries);
    shortened.sort((left, right) => left.n - right.n);
    const n = Math.max(ordinal(row.n) ?? 0, ...[...chains.values()].flatMap(value => [...value.steps, ...value.skipped ?? []]).concat(shortened).map(item => item.n));
    if (!n || !chains.size && !shortened.length) continue;
    const sets = [...new Set(Array.isArray(row.sets) ? row.sets.slice(-MAX_WATCHLIST_OUTSTANDING_SETS).filter((key): key is string => typeof key === 'string' && SET_RE.test(key)) : [])];
    members.set(domain, boundModels({ domain, n, changes: [...chains.values()], ...(shortened.length ? { shortened } : {}), reviews: reviews.filter(review => review.through <= n), ...(sets.length ? { sets } : {}) }));
  }
  return { from: normalizeExplicitIsoTimestamp(input.from), earlier: input.earlier, members: [...members.values()] };
}

/** One run on either side of every review, for each list of runs. */
const MAX_RUNS = MAX_WATCH_CONTEXTS + 1;

const readNames = (value: unknown): string[] => Array.isArray(value)
  ? value.slice(-MAX_WATCHLIST_OUTSTANDING_REFERENCES).filter((name): name is string => typeof name === 'string' && NAME_RE.test(name)) : [];

function readChange(value: Record<string, unknown>, field: string, rules: OutstandingRules): OutstandingChange | null {
  const before = rules.value(field, value.before);
  if (before === undefined && value.before !== undefined || value.omitted !== undefined) return null;
  if (!Array.isArray(value.steps) || !value.steps.length || value.steps.length > MAX_WATCHLIST_OUTSTANDING_STEPS) return null;
  if (value.source !== null && !SOURCES.has(value.source)) return null;
  const rawRuns = value.skipped === undefined ? [] : value.skipped;
  if (!Array.isArray(rawRuns) || rawRuns.length > MAX_RUNS * (MAX_WATCHLIST_OUTSTANDING_STEPS + 1)) return null;
  const skipped = rawRuns.flatMap(run => readRun(run) ?? []).sort((left, right) => left.n - right.n);
  if (skipped.length !== rawRuns.length) return null;
  const steps: OutstandingStep[] = [];
  for (const raw of value.steps) {
    const step = record(raw), n = ordinal(step?.n), observed = step && rules.value(field, step.value), last = steps.at(-1)?.n ?? 0;
    if (!step || n === null || n <= last || observed === undefined || !MODES.has(step.mode)) return null;
    const at = normalizeExplicitIsoTimestamp(step.at), recordedBy = at === null ? normalizeExplicitIsoTimestamp(step.recordedBy) : null;
    const prior = typeof step.prior === 'string' && NAME_RE.test(step.prior) ? step.prior : undefined;
    // Without the value before it, a change must at least name that value. The changes left out before it are such a case.
    if (prior === undefined && (!steps.length && before === undefined || skipped.some(run => run.n > last && run.n < n))) return null;
    steps.push({ n, at, ...(recordedBy ? { recordedBy } : {}), mode: step.mode as OutstandingMode, value: observed, ...(prior ? { prior } : {}), ...(step.mayRepeat === true ? { mayRepeat: true as const } : {}) });
  }
  const riskModelVersion = rules.riskModel(field, value.riskModelVersion);
  return change({ field, source: value.source as OutstandingSource, ...(riskModelVersion === undefined ? {} : { riskModelVersion }), before, steps, skipped, unconfirmed: count(value.unconfirmed) });
}

function readNamesLeft(value: unknown): OutstandingNames | null {
  const input = record(value), total = count(input?.count);
  if (!input || !total) return null;
  const ids = readNames(input.ids).slice(-total);
  const mark = total === ids.length ? undefined : typeof input.mark === 'string' && NAME_RE.test(input.mark) ? input.mark : digest([input.fields ?? null, total, input.firstAt ?? null, input.lastAt ?? null]);
  return { count: total, ...(ids.length ? { ids } : {}), ...(mark ? { mark } : {}) };
}

function readRun(value: unknown): OutstandingRun | null {
  const input = record(value), n = ordinal(input?.n), names = readNamesLeft(value);
  if (!input || !n || !names) return null;
  const dated = times([normalizeExplicitIsoTimestamp(input.firstAt), normalizeExplicitIsoTimestamp(input.lastAt)]), mayRepeat = Math.min(count(input.mayRepeat), names.count);
  return runOf({ n, ...names, firstAt: dated[0] ?? null, lastAt: dated.at(-1) ?? null, ...(input.undated === true || !dated.length ? { undated: true } : {}), mayRepeat });
}

function readSummary(value: unknown, rules: OutstandingRules): OutstandingSummary | null {
  const run = readRun(value), input = record(value);
  if (!run || !input || !Array.isArray(input.fields)) return null;
  const fields = [...new Set(input.fields.slice(0, 100).filter((field): field is string => typeof field === 'string' && rules.knownField(field)))].sort();
  return fields.length ? { ...run, fields } : null;
}

/** The reviews of one member as a reader keeps them. */
export function readReviews(value: unknown): OutstandingReview[] {
  const output = new Map<string | null, OutstandingReview>();
  for (const raw of Array.isArray(value) ? value.slice(0, MAX_WATCH_CONTEXTS * 4) : []) {
    const input = record(raw), through = ordinal(input?.through), reviewedAt = normalizeExplicitIsoTimestamp(input?.reviewedAt);
    const id = input?.brandProfileId ?? null;
    if (!input || !through || !reviewedAt || output.size >= MAX_WATCH_CONTEXTS || output.has(id as string | null)
      || id !== null && (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(id))) continue;
    const settled = readNamesLeft(input.settled);
    output.set(id, { brandProfileId: id, reviewedAt, through, ...(typeof input.mark === 'string' && NAME_RE.test(input.mark) ? { mark: input.mark } : {}), ...(settled ? { settled } : {}) });
  }
  return [...output.values()];
}
