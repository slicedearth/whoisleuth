// Changes that still need a review, kept apart from the bounded check history.
// History rolls over after a fixed number of checks. This record does not: an
// accepted change stays until it is reviewed or its domain or list is removed.

import { normalizeDomain } from '../evidence/domain-name.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { sha256IdentityHex } from '../evidence/record-identity.mts';
import { MAX_WATCHLIST_DOMAINS, MAX_WATCH_CONTEXTS, MAX_WATCHLIST_OUTSTANDING_STEPS } from '../contracts/workspace-portability.mts';

export type OutstandingSource = 'rdap' | 'whois' | 'dns' | null;
export type OutstandingMode = 'fast' | 'deep' | 'saved';

/** One accepted change. `n` is its order of arrival for this domain, so a review can cover exactly what was present. */
export interface OutstandingStep { n: number; at: string | null; mode: OutstandingMode; value: unknown }

export interface OutstandingChange {
  field: string;
  /** The publisher of a registration value. Null when the earlier format did not record one, or for other evidence. */
  source: OutstandingSource;
  /** The last comparable value before the first change that is still listed. */
  before: unknown;
  /** The first change and the latest ones, in order of arrival. A reversal is a change. */
  steps: OutstandingStep[];
  /** Changes between the first and the latest that are counted but not kept. */
  omitted?: number;
  /** Later checks of this domain that could not confirm the latest value. */
  unconfirmed?: number;
}

/** What remains when full detail does not fit: which fields changed, when and how often. */
export interface OutstandingSummary { n: number; fields: string[]; firstAt: string | null; lastAt: string | null; count: number }

export interface OutstandingReview {
  brandProfileId: string | null;
  reviewedAt: string;
  /** The last change this review covered, by order of arrival and by its own check time. */
  through: number;
  changedAt: string | null;
}

export interface OutstandingMember {
  domain: string;
  n: number;
  changes: OutstandingChange[];
  shortened?: OutstandingSummary;
  reviews: OutstandingReview[];
}

export interface WatchlistOutstanding {
  /** The check from which every accepted change is recorded here. Null until such a check has a recorded time. */
  from: string | null;
  /** Whether the list already had checks that this record cannot account for. */
  earlier: 'known' | 'unknown';
  members: OutstandingMember[];
}

export interface ObservedWatchlistChange { domain: string; field: string; source: OutstandingSource; before: unknown; after: unknown }

/** The review contexts of a domain. A domain without a Brand context has one unassigned context. */
export type ReviewContexts = (domain: string) => readonly (string | null)[];

export interface OutstandingRules {
  /** The canonical stored value, or undefined when it is not valid for the field. */
  value: (field: string, value: unknown) => unknown;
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

const chainKey = (change: Pick<OutstandingChange, 'field' | 'source'>) => `${change.field}\0${change.source ?? ''}`;
const times = (values: readonly (string | null)[]) => values.filter((time): time is string => time !== null).sort();

export function emptyWatchlistOutstanding(from: string | null = null, earlier: WatchlistOutstanding['earlier'] = 'known'): WatchlistOutstanding {
  return { from, earlier, members: [] };
}

function change(field: string, source: OutstandingSource, before: unknown, steps: OutstandingStep[], omitted = 0, unconfirmed = 0): OutstandingChange {
  return { field, source, before, steps, ...(omitted ? { omitted: count(omitted) } : {}), ...(unconfirmed ? { unconfirmed: count(unconfirmed) } : {}) };
}

/** Keep the first change, which dates the outstanding work, and the latest ones. */
function boundSteps(value: OutstandingChange, maximum: number = MAX_WATCHLIST_OUTSTANDING_STEPS): OutstandingChange {
  if (value.steps.length <= maximum) return value;
  const kept = maximum <= 1 ? value.steps.slice(-1) : [value.steps[0]!, ...value.steps.slice(-(maximum - 1))];
  return change(value.field, value.source, value.before, kept, (value.omitted ?? 0) + value.steps.length - kept.length, value.unconfirmed);
}

/** The part of a record that arrived after `floor`, starting from the last value that was already covered. */
function after(member: OutstandingMember, floor: number): Pick<OutstandingMember, 'changes' | 'shortened'> {
  if (floor <= 0) return { changes: member.changes, ...(member.shortened ? { shortened: member.shortened } : {}) };
  const changes = member.changes.flatMap(value => {
    const covered = value.steps.filter(step => step.n <= floor);
    if (covered.length === value.steps.length) return [];
    if (!covered.length) return [value];
    // The changes that were counted but not kept lie between the first and second kept ones.
    const omitted = covered.length > 1 ? 0 : value.omitted;
    return [change(value.field, value.source, covered.at(-1)!.value, value.steps.slice(covered.length), omitted, value.unconfirmed)];
  });
  return { changes, ...(member.shortened && member.shortened.n > floor ? { shortened: member.shortened } : {}) };
}

function reviewed(member: OutstandingMember, brandProfileId: string | null): number {
  return member.reviews.find(review => review.brandProfileId === brandProfileId)?.through ?? 0;
}

/** The last change that every review context of the domain has covered. */
function coveredByAll(member: OutstandingMember, contexts: ReviewContexts): number {
  const ids = contexts(member.domain);
  return Math.min(...(ids.length ? ids : [null]).map(id => reviewed(member, id)));
}

export interface OutstandingView {
  domain: string;
  brandProfileId: string | null;
  changes: readonly OutstandingChange[];
  shortened: OutstandingSummary | null;
  /** Every change still waiting, including those counted without detail. */
  count: number;
  fields: readonly string[];
  firstAt: string | null;
  lastAt: string | null;
  /** Whether at least one waiting change has no recorded check time. */
  undated: boolean;
  through: number;
  review: OutstandingReview | null;
}

/** What one review context has not yet covered, or null when nothing is waiting. */
export function outstandingForReview(member: OutstandingMember, brandProfileId: string | null): OutstandingView | null {
  const review = member.reviews.find(item => item.brandProfileId === brandProfileId) ?? null;
  const { changes, shortened = null } = after(member, review?.through ?? 0);
  if (!changes.length && !shortened) return null;
  const steps = changes.flatMap(value => value.steps);
  const dated = times([...steps.map(step => step.at), shortened?.firstAt ?? null, shortened?.lastAt ?? null]);
  return {
    domain: member.domain, brandProfileId, changes, shortened, review,
    count: steps.length + changes.reduce((total, value) => total + (value.omitted ?? 0), 0) + (shortened?.count ?? 0),
    fields: [...new Set([...changes.map(value => value.field), ...shortened?.fields ?? []])],
    firstAt: dated[0] ?? null, lastAt: dated.at(-1) ?? null,
    undated: steps.some(step => step.at === null) || shortened?.lastAt === null,
    through: Math.max(0, ...steps.map(step => step.n), shortened?.n ?? 0),
  };
}

/**
 * Identifies one occurrence of the waiting work. It moves only when another change arrives, so a repeated read, a later
 * check that found nothing or a shortened record does not look like new work.
 */
export function outstandingOccurrence(view: OutstandingView): readonly unknown[] {
  return [view.domain, view.brandProfileId, view.through, view.lastAt];
}

/** Names exactly what was shown. A review with this token cannot cover a change that arrived later. */
export function outstandingReviewToken(view: OutstandingView): string {
  const shown = JSON.stringify([view.domain, view.brandProfileId, view.changes.map(value => [value.field, value.source, value.before, value.omitted ?? 0, value.steps]), view.shortened]);
  return `${view.through}.${sha256IdentityHex(new TextEncoder().encode(shown)).slice(0, 24)}`;
}

function readToken(token: unknown): number {
  const match = typeof token === 'string' ? /^([1-9]\d{0,15})\.[a-f0-9]{24}$/u.exec(token) : null;
  const through = match && ordinal(Number(match[1]));
  if (!through) throw new TypeError('The reviewed changes are not identified. Reopen them before recording a review.');
  return through;
}

export interface OutstandingReviewRequest { domain: string; brandProfileId: string | null; token: string; reviewedAt: string }

/** Record that one context reviewed the changes it was shown. Later changes and other contexts keep their own work. */
export function reviewOutstandingChanges(outstanding: WatchlistOutstanding, request: OutstandingReviewRequest): WatchlistOutstanding {
  const reviewedAt = normalizeExplicitIsoTimestamp(request.reviewedAt);
  if (!reviewedAt) throw new TypeError('A review needs an explicit time.');
  const through = readToken(request.token);
  const member = outstanding.members.find(item => item.domain === request.domain);
  const waiting = member && outstandingForReview(upTo(member, through), request.brandProfileId);
  if (!member || !waiting || outstandingReviewToken(waiting) !== request.token) {
    throw new Error('These changes were updated or reviewed after they were opened. Reopen them; no review was recorded.');
  }
  const next: OutstandingReview = { brandProfileId: request.brandProfileId, reviewedAt, through, changedAt: waiting.lastAt };
  return { ...outstanding, members: outstanding.members.map(item => item === member
    ? { ...member, reviews: [...member.reviews.filter(review => review.brandProfileId !== request.brandProfileId), next] } : item) };
}

/** The record as it was when `through` was the latest change. */
function upTo(member: OutstandingMember, through: number): OutstandingMember {
  const { shortened, ...rest } = member;
  return { ...rest, ...(shortened && shortened.n <= through ? { shortened } : {}),
    changes: member.changes.flatMap(value => {
      const steps = value.steps.filter(step => step.n <= through);
      return steps.length ? [{ ...value, steps }] : [];
    }) };
}

export interface RecordedCheck {
  at: string | null;
  mode: OutstandingMode;
  changes: readonly ObservedWatchlistChange[];
  /** Members whose submitted row was accepted as a new check. */
  checked: ReadonlySet<string>;
  /** Whether this check observed the latest value of a waiting change again, under comparable conditions. */
  confirms: (domain: string, change: Pick<OutstandingChange, 'field' | 'source'>) => boolean;
  contexts: ReviewContexts;
}

/** Add every accepted change of a check, before any history limit is applied. */
export function recordOutstandingChanges(previous: WatchlistOutstanding, check: RecordedCheck): WatchlistOutstanding {
  const byDomain = new Map<string, ObservedWatchlistChange[]>();
  for (const item of check.changes) byDomain.set(item.domain, [...byDomain.get(item.domain) ?? [], item]);
  const members = new Map(previous.members.map(member => [member.domain, member]));
  for (const domain of new Set([...check.checked, ...byDomain.keys()])) {
    const observed = byDomain.get(domain) ?? [], stored = members.get(domain);
    if (!stored && !observed.length) continue;
    // A new change replaces the detail that every context has already reviewed.
    const kept = stored ? observed.length ? after(stored, coveredByAll(stored, check.contexts)) : stored : { changes: [] };
    let n = stored?.n ?? 0;
    const changes = new Map(kept.changes.map(value => [chainKey(value), value]));
    const moved = new Set<string>();
    for (const item of observed) {
      const key = chainKey(item), chain = changes.get(key);
      n = Math.min(n + 1, MAX_ORDINAL);
      const step: OutstandingStep = { n, at: check.at, mode: check.mode, value: item.after };
      // An earlier value that differs from the last one kept means a change between them was not recorded.
      const gap = chain && !same(chain.steps.at(-1)!.value, item.before) ? 1 : 0;
      changes.set(key, boundSteps(chain
        ? change(chain.field, chain.source, chain.before, [...chain.steps, step], (chain.omitted ?? 0) + gap)
        : change(item.field, item.source, item.before, [step])));
      moved.add(key);
    }
    if (check.checked.has(domain)) for (const [key, value] of changes) {
      if (moved.has(key)) continue;
      changes.set(key, change(value.field, value.source, value.before, value.steps, value.omitted,
        check.confirms(domain, value) ? 0 : (value.unconfirmed ?? 0) + 1));
    }
    members.set(domain, { domain, n, changes: [...changes.values()],
      ...(kept.shortened ? { shortened: kept.shortened } : {}), reviews: stored?.reviews ?? [] });
  }
  return { ...previous, from: previous.from ?? check.at, members: [...members.values()] };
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

const stepKey = (field: string, step: OutstandingStep) => JSON.stringify([field, step.at, step.value]);

/** The sources that reported each change of one copy. An older format did not record a source, so it matches any. */
function reportedSteps(changes: readonly OutstandingChange[]) {
  const sources = new Map<string, OutstandingSource[]>();
  for (const value of changes) for (const step of value.steps) sources.set(stepKey(value.field, step), [...sources.get(stepKey(value.field, step)) ?? [], value.source]);
  return (value: Pick<OutstandingChange, 'field' | 'source'>, step: OutstandingStep) =>
    sources.get(stepKey(value.field, step))?.some(source => source === null || value.source === null || source === value.source) ?? false;
}

/** Whether this copy held the change, reviewed it in every context and then dropped its detail when a later one arrived. */
function alreadyReviewed(mine: OutstandingMember, value: OutstandingChange, step: OutstandingStep, contexts: ReviewContexts): boolean {
  const ids = contexts(mine.domain);
  const covered = times((ids.length ? ids : [null]).map(id => mine.reviews.find(review => review.brandProfileId === id)?.changedAt ?? ''))[0];
  if (!covered || !step.at || step.at > covered) return false;
  const kept = mine.changes.find(item => item.field === value.field && (item.source === value.source || !item.source || !value.source));
  if (!kept) return true;
  const joined = value.steps.findIndex(item => same([item.at, item.value], [kept.steps[0]!.at, kept.steps[0]!.value]));
  return joined > 0 && value.steps.indexOf(step) < joined && same(value.steps[joined - 1]!.value, kept.before);
}

/**
 * Combine two copies of one list. A change that both hold is one occurrence. A change that only the accepted copy holds is
 * new here. Another copy's review counts only where it covered exactly the changes that this copy also holds.
 */
export function mergeOutstanding(
  local: WatchlistOutstanding, incoming: WatchlistOutstanding, acceptsEvidence: boolean, contexts: ReviewContexts,
): WatchlistOutstanding {
  const members = new Map(local.members.map(member => [member.domain, member]));
  for (const other of incoming.members) {
    const mine = members.get(other.domain);
    if (!mine) { if (acceptsEvidence) members.set(other.domain, other); continue; }
    const known = reportedSteps(mine.changes);
    let n = mine.n;
    const changes = new Map(mine.changes.map(value => [chainKey(value), value]));
    const unseen = acceptsEvidence ? other.changes.flatMap(value => value.steps
      .filter(step => !known(value, step) && !alreadyReviewed(mine, value, step, contexts)).map(step => ({ value, step })))
      .sort((left, right) => left.step.n - right.step.n) : [];
    for (const { value, step } of unseen) {
      const chain = changes.get(chainKey(value));
      n = Math.min(n + 1, MAX_ORDINAL);
      changes.set(chainKey(value), boundSteps(change(value.field, value.source, chain ? chain.before : value.before,
        [...chain?.steps ?? [], { ...step, n }], Math.max(chain?.omitted ?? 0, value.omitted ?? 0), value.unconfirmed)));
    }
    let shortened = mine.shortened;
    if (acceptsEvidence && other.shortened && !same({ ...other.shortened, n: 0 }, { ...mine.shortened, n: 0 })) {
      n = Math.min(n + 1, MAX_ORDINAL);
      shortened = joinSummaries(mine.shortened, { ...other.shortened, n });
    }
    const next: OutstandingMember = { domain: mine.domain, n, changes: [...changes.values()], ...(shortened ? { shortened } : {}), reviews: mine.reviews };
    members.set(mine.domain, { ...next, reviews: mergeReviews(next, other) });
  }
  return { ...(acceptsEvidence ? joinCoverage(local, incoming) : { from: local.from, earlier: local.earlier }), members: [...members.values()] };
}

/** A copy with an unknown earlier period keeps that gap, because the other copy cannot show what it missed. */
function joinCoverage(...copies: readonly WatchlistOutstanding[]): Pick<WatchlistOutstanding, 'from' | 'earlier'> {
  const partial = copies.filter(copy => copy.earlier === 'unknown');
  if (!partial.length) return { from: times(copies.map(copy => copy.from))[0] ?? null, earlier: 'known' };
  return { from: partial.some(copy => copy.from === null) ? null : times(partial.map(copy => copy.from)).at(-1)!, earlier: 'unknown' };
}

function mergeReviews(mine: OutstandingMember, other: OutstandingMember): OutstandingReview[] {
  const reviews = new Map(mine.reviews.map(review => [review.brandProfileId, review]));
  for (const review of other.reviews) {
    const covered = reportedSteps(other.changes.map(value => ({ ...value, steps: value.steps.filter(step => step.n <= review.through) })));
    const floor = reviewed(mine, review.brandProfileId);
    let through = floor, changedAt: string | null = null;
    // Arrival order can differ between copies, so stop at the first change here that neither review covered.
    const waiting = mine.changes.flatMap(value => value.steps.filter(step => step.n > floor).map(step => ({ value, step })))
      .sort((left, right) => left.step.n - right.step.n);
    const barrier = mine.shortened && mine.shortened.n > floor ? mine.shortened.n : Infinity;
    for (const item of waiting) {
      if (!covered(item.value, item.step) || item.value.omitted || item.step.n >= barrier) break;
      through = item.step.n;
      changedAt = times([changedAt, item.step.at]).at(-1) ?? null;
    }
    if (through > floor) reviews.set(review.brandProfileId, { ...review, through, changedAt });
  }
  return [...reviews.values()].slice(0, MAX_WATCH_CONTEXTS);
}

function joinSummaries(left: OutstandingSummary | undefined, right: OutstandingSummary): OutstandingSummary {
  if (!left) return right;
  const dated = times([left.firstAt, left.lastAt, right.firstAt, right.lastAt]);
  return { n: Math.max(left.n, right.n), fields: [...new Set([...left.fields, ...right.fields])].sort(),
    firstAt: dated[0] ?? null, lastAt: dated.at(-1) ?? null, count: count(left.count + right.count) };
}

function shorten(member: OutstandingMember): OutstandingMember {
  if (!member.changes.length) return member;
  const steps = member.changes.flatMap(value => value.steps), dated = times(steps.map(step => step.at));
  const summary = joinSummaries(member.shortened, {
    n: Math.max(...steps.map(step => step.n)), fields: [...new Set(member.changes.map(value => value.field))].sort(),
    firstAt: dated[0] ?? null, lastAt: dated.at(-1) ?? null,
    count: count(steps.length + member.changes.reduce((total, value) => total + (value.omitted ?? 0), 0)),
  });
  return { domain: member.domain, n: member.n, changes: [], shortened: summary, reviews: member.reviews };
}

export interface OutstandingBudgetList {
  outstanding: WatchlistOutstanding;
  contexts: ReviewContexts;
  /** Higher values keep their detail longer. */
  weight: (member: OutstandingMember) => number;
}

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;

/**
 * Fit the waiting work of several lists into one shared limit without losing any domain. Reviewed detail goes first, then
 * the changes between the first and the latest, then all detail beyond the names, times and counts. Returns null when even
 * that does not fit, so the caller can keep the earlier data.
 */
export function fitOutstanding(lists: readonly OutstandingBudgetList[], maximumBytes: number): WatchlistOutstanding[] | null {
  const output = lists.map(list => ({ ...list.outstanding, members: [...list.outstanding.members] }));
  let total = output.reduce((sum, value) => sum + bytes(value), 0);
  if (total <= maximumBytes) return lists.map(list => list.outstanding);
  const rows = output.flatMap((value, list) => value.members.map((member, index) => ({
    list, index, member: member as OutstandingMember | null, size: bytes(member) + 1,
    weight: lists[list]!.weight(member), done: coveredByAll(member, lists[list]!.contexts) >= member.n,
    reviewedAt: times(member.reviews.map(review => review.reviewedAt)).at(-1) ?? '',
  })));
  const apply = (selected: typeof rows, reduce: (member: OutstandingMember) => OutstandingMember | null) => {
    for (const row of selected) {
      if (total <= maximumBytes) return;
      if (!row.member) continue;
      const next = reduce(row.member), size = next ? bytes(next) + 1 : 0;
      if (size >= row.size) continue;
      total -= row.size - size;
      row.member = next; row.size = size;
    }
  };
  const order = (left: typeof rows[number], right: typeof rows[number]) =>
    left.weight - right.weight || right.size - left.size || left.list - right.list || left.index - right.index;
  apply(rows.filter(row => row.done).sort((left, right) => left.reviewedAt.localeCompare(right.reviewedAt) || order(left, right)), () => null);
  apply(rows.filter(row => row.member).sort(order), member => ({ ...member, changes: member.changes.map(value => boundSteps(value, 2)) }));
  apply(rows.filter(row => row.member).sort(order), shorten);
  if (total > maximumBytes) return null;
  return output.map((value, list) => ({ ...value, members: rows.flatMap(row => row.list === list && row.member ? [row.member] : []) }));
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
    const chains = new Map<string, OutstandingChange>();
    let shortened = summary(row.shortened, rules);
    for (const item of Array.isArray(row.changes) ? row.changes.slice(0, 200) : []) {
      const source = record(item), field = source?.field;
      if (!source || typeof field !== 'string' || !rules.knownField(field)) continue;
      const parsed = chain(source, field, rules);
      if (parsed && !chains.has(chainKey(parsed))) { chains.set(chainKey(parsed), parsed); continue; }
      const steps = (Array.isArray(source.steps) ? source.steps : []).slice(0, 100).map(record).filter(step => step !== null);
      const dated = times(steps.map(step => normalizeExplicitIsoTimestamp(step.at)));
      shortened = joinSummaries(shortened, { n: Math.max(1, ...steps.map(step => ordinal(step.n) ?? 1)), fields: [field],
        firstAt: dated[0] ?? null, lastAt: dated.at(-1) ?? null, count: count(steps.length) || 1 });
    }
    const n = Math.max(ordinal(row.n) ?? 0, shortened?.n ?? 0, ...[...chains.values()].flatMap(item => item.steps.map(step => step.n)));
    if (!n || !chains.size && !shortened) continue;
    members.set(domain, { domain, n, changes: [...chains.values()], ...(shortened ? { shortened } : {}), reviews: reviews(row.reviews, n) });
  }
  return { from: normalizeExplicitIsoTimestamp(input.from), earlier: input.earlier, members: [...members.values()] };
}

function chain(value: Record<string, unknown>, field: string, rules: OutstandingRules): OutstandingChange | null {
  const before = rules.value(field, value.before);
  if (before === undefined || !Array.isArray(value.steps) || !value.steps.length || value.steps.length > MAX_WATCHLIST_OUTSTANDING_STEPS) return null;
  if (value.source !== null && !SOURCES.has(value.source)) return null;
  const steps: OutstandingStep[] = [];
  for (const raw of value.steps) {
    const step = record(raw), n = ordinal(step?.n), observed = step && rules.value(field, step.value);
    if (!step || n === null || n <= (steps.at(-1)?.n ?? 0) || observed === undefined || !MODES.has(step.mode)) return null;
    steps.push({ n, at: normalizeExplicitIsoTimestamp(step.at), mode: step.mode as OutstandingMode, value: observed });
  }
  return change(field, value.source as OutstandingSource, before, steps, count(value.omitted), count(value.unconfirmed));
}

function summary(value: unknown, rules: OutstandingRules): OutstandingSummary | undefined {
  const input = record(value), n = ordinal(input?.n);
  if (!input || !n || !Array.isArray(input.fields)) return undefined;
  const fields = [...new Set(input.fields.slice(0, 100).filter((field): field is string => typeof field === 'string' && rules.knownField(field)))].sort();
  const dated = times([normalizeExplicitIsoTimestamp(input.firstAt), normalizeExplicitIsoTimestamp(input.lastAt)]);
  return fields.length ? { n, fields, firstAt: dated[0] ?? null, lastAt: dated.at(-1) ?? null, count: count(input.count) || 1 } : undefined;
}

function reviews(value: unknown, latest: number): OutstandingReview[] {
  const output = new Map<string | null, OutstandingReview>();
  for (const raw of Array.isArray(value) ? value.slice(0, MAX_WATCH_CONTEXTS * 4) : []) {
    const input = record(raw), through = ordinal(input?.through), reviewedAt = normalizeExplicitIsoTimestamp(input?.reviewedAt);
    const id = input?.brandProfileId ?? null;
    if (!input || !through || through > latest || !reviewedAt || output.size >= MAX_WATCH_CONTEXTS || output.has(id as string | null)
      || id !== null && (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(id))) continue;
    output.set(id, { brandProfileId: id, reviewedAt, through, changedAt: normalizeExplicitIsoTimestamp(input.changedAt) });
  }
  return [...output.values()];
}
