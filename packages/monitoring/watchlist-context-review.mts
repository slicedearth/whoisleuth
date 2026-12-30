// Review items for watchlists. Every changed domain has one item for each Brand
// that watches it. The inbox, the Dashboard and the watchlist all read this
// projection, so they show the same work.

import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { domainTransitionReview } from '../investigation/domain-transition-review.mts';
import type { WatchDomainContext } from '../workspace/brand-candidate-workflow.mts';
import { checkCoverageGap, checkCoverageRows, omittedCheckDetails, watchlistCheckCoverage } from '../workspace/watchlist-check-coverage.mts';
import {
  classifyWatchlistChange, comparableWatchlistValue, memberObservedAt, watchlistOutstanding, watchlistReviewContexts, type CompactWatchlistRecord, type WatchlistEntry,
} from '../workspace/watchlist-history.mts';
import {
  outstandingChangeSummaries, outstandingFieldLabels, outstandingHeadline, outstandingIsLimited, outstandingLimitNote, outstandingStatus, outstandingTone,
  reviewableOutstanding, type OutstandingStatus,
} from '../workspace/watchlist-outstanding-summary.mts';
import {
  outstandingEvidence, outstandingForReview, outstandingOccurrence, outstandingReviewToken, outstandingSequence, reviewedOutstanding,
  type OutstandingMember, type OutstandingView, type WatchlistOutstanding,
} from '../workspace/watchlist-outstanding.mts';
import { isLockedData, lockPlainData } from '../workspace/locked-plain-data.mts';
import { brokenConditionText, conditionEvidence, reviewWatchConditions, type WatchConditionReview } from '../workspace/watch-condition-review.mts';
import { applyWatchlistReviews, type WatchlistCollection } from '../workspace/watchlist-store.mts';
import {
  analystReviewAgeAt, analystReviewMaterialFingerprint, analystReviewSubjectKey, prepareAnalystReviewLifecycle, setAnalystReviewDecision, watchlistSubjectKey,
  type AnalystReviewItem, type AnalystReviewLifecycle, type AnalystReviewStateRecord, type AnalystReviewStateStore,
} from './analyst-review-state.mts';

const MAX_REVIEW_LISTS = 100;
/** A bound on work, not on display: the inbox ranks every item before it applies its own limit. */
export const MAX_WATCHLIST_REVIEW_ITEMS = 10_000;

export interface WatchlistReviewRow {
  name: string;
  domain: string;
  brandProfileId: string | null;
  context: WatchDomainContext | null;
  /** The changes this Brand context has not reviewed, or null when only a date or a saved decision remains. */
  view: OutstandingView | null;
  /** The review date set for this domain, once it has arrived. */
  due: string | null;
  /** The conditions behind this Brand's watch reason, compared with the saved evidence. */
  conditions: readonly WatchConditionReview[];
  item: AnalystReviewItem;
  lifecycle: AnalystReviewLifecycle;
}

export interface WatchlistReviewOptions {
  reviewState?: AnalystReviewStateStore | undefined;
  /** The name of a Brand profile, when the caller holds the profiles. */
  brandName?: ((id: string) => string | null) | undefined;
}

export interface WatchlistReviewProjection {
  rows: WatchlistReviewRow[];
  /** One item per list for what no domain can represent: gaps in the latest check, or changes without detail. */
  lists: AnalystReviewItem[];
  /** Subjects whose watchlist still exists, so an earlier decision is not reported as having lost its evidence. */
  currentSubjectKeys: string[];
  truncated: boolean;
}

export function watchDomainSubjectKey(name: string, domain: string, brandProfileId: string | null): string {
  return analystReviewSubjectKey('comparison', ['watch_domain_context', name, domain, brandProfileId]);
}

export const watchlistReviewHref = (name: string, domain?: string) =>
  `/monitor?view=watchlists&watchlist=${encodeURIComponent(name)}${domain ? `&domain=${encodeURIComponent(domain)}` : ''}`;

/**
 * Whether decisions saved before changes had an order of arrival already covered everything that is waiting. Those
 * decisions named only the values of the latest check, so each check must match a decision made after it. The same values
 * seen again later are a new occurrence.
 */
function earlierDecisionCovers(view: OutstandingView, reason: string, decision: AnalystReviewStateRecord): boolean {
  if (view.shortened) return false;
  const checks = new Map<string, unknown[]>();
  for (const change of view.changes) for (const { step, previous: before, gap } of outstandingSequence(change).steps) {
    // Those decisions name a check by the time of the list, which is all that the earlier format recorded for a change.
    const recorded = step.at ?? step.recordedBy;
    if (gap || before === undefined || !recorded) return false;
    const rows = checks.get(recorded) ?? [];
    checks.set(recorded, rows);
    if (domainTransitionReview(change.field, before, step.value)) {
      rows.push([change.field, before, step.value, classifyWatchlistChange(change.field, before, step.value).kind]);
    }
  }
  const covers = (at: string, rows: unknown[], decisions: readonly Pick<AnalystReviewStateRecord, 'reviewedFingerprint' | 'reviewedAt'>[]) => {
    const material = analystReviewMaterialFingerprint([view.domain, view.brandProfileId, reason,
      rows.sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))]);
    return decisions.some(saved => saved.reviewedFingerprint === material && Date.parse(saved.reviewedAt) >= Date.parse(at));
  };
  const latest = [...checks.keys()].sort().at(-1)!;
  return covers(latest, checks.get(latest)!, [decision])
    && [...checks].every(([at, rows]) => at === latest || covers(at, rows, [decision, ...decision.history]));
}

/** Calculated when it is first read, and then kept. */
function lazily<T>(calculate: () => T): () => T {
  let held: { value: T } | undefined;
  return () => (held ??= { value: calculate() }).value;
}

/** What the saved changes and the latest check of a domain say to one Brand context. Time and saved decisions have no part in it. */
interface MemberEvidence {
  subjectKey: () => string;
  view: OutstandingView | null;
  status: OutstandingStatus | null;
  limited: boolean;
  tone: ReturnType<typeof outstandingTone> | null;
  /** Whether the latest check found or confirmed these values. */
  holds: boolean;
  confirmedAt: string | null;
  observedAt: string | null;
  summaries: () => ReturnType<typeof outstandingChangeSummaries>;
  token: () => string;
}
function memberEvidence(name: string, domain: string, member: OutstandingMember | undefined, brandProfileId: string | null, row: CompactWatchlistRecord | undefined): MemberEvidence {
  const found = member ? outstandingForReview(member, brandProfileId) : null, view = found && reviewableOutstanding(found) ? found : null;
  const status = view ? outstandingStatus(view, row) : null, checkedAt = memberObservedAt(row);
  // A value that the latest check found or confirmed is as old as that check. Otherwise it is as old as its own observation.
  const holds = !status || status.state === 'confirmed' || status.state === 'latest';
  return { subjectKey: lazily(() => watchDomainSubjectKey(name, domain, brandProfileId)), view, status, holds, limited: view ? outstandingIsLimited(view) : false, tone: view ? outstandingTone(view) : null,
    confirmedAt: holds ? checkedAt ?? view?.lastAt ?? null : view!.lastAt,
    observedAt: view ? view.undated ? null : normalizeExplicitIsoTimestamp(view.lastAt) : checkedAt,
    summaries: lazily(() => view ? outstandingChangeSummaries(view) : []), token: lazily(() => outstandingReviewToken(view!)) };
}

/** Every later projection hands out a kept view again, so nothing in it may change. Its evidence is still only read when it is asked for. */
function lockView(view: OutstandingView): void {
  for (const { value } of Object.values(Object.getOwnPropertyDescriptors(view))) if (value !== null && typeof value === 'object') lockPlainData(value);
  Object.freeze(view);
}

const keptEvidence = new WeakMap<OutstandingMember, Readonly<{ name: string; row: CompactWatchlistRecord | undefined; contexts: Map<string | null, MemberEvidence> }>>();
/** The same for a domain of locked lists, where a save keeps every part that it did not change. Only changed domains are read again. */
function lockedMemberEvidence(name: string, domain: string, member: OutstandingMember | undefined, brandProfileId: string | null, row: CompactWatchlistRecord | undefined): MemberEvidence {
  if (!member) return memberEvidence(name, domain, member, brandProfileId, row);
  let kept = keptEvidence.get(member);
  if (kept?.name !== name || kept.row !== row) keptEvidence.set(member, kept = { name, row, contexts: new Map() });
  let evidence = kept.contexts.get(brandProfileId);
  if (!evidence) {
    const found = memberEvidence(name, domain, member, brandProfileId, row);
    if (found.view) lockView(found.view);
    evidence = { ...found, summaries: lazily(() => { const summaries = found.summaries(); lockPlainData(summaries); return summaries; }) };
    kept.contexts.set(brandProfileId, evidence);
  }
  return evidence;
}

/**
 * The parts that order, count and date an item are ready at once. Its text, evidence identity and review token are
 * calculated when they are read, because most of the items that are ranked are not on screen.
 */
function watchlistItem(input: Omit<WatchlistReviewRow, 'item' | 'lifecycle'>, member: OutstandingMember | undefined, row: CompactWatchlistRecord | undefined,
  { subjectKey, status, limited, tone, holds, confirmedAt, observedAt, summaries, token }: MemberEvidence,
  decision: AnalystReviewStateRecord | undefined, ageOf: (at: string | null) => AnalystReviewItem['age'], brandName: WatchlistReviewOptions['brandName']): AnalystReviewItem {
  const { name, domain, brandProfileId, context, view, due } = input, broken = brokenConditionText(input.conditions);
  const review = member?.reviews.find(value => value.brandProfileId === brandProfileId) ?? null;
  // After a review, the item still names the evidence that was reviewed.
  const occurrence = () => outstandingOccurrence(view ?? { domain, brandProfileId, evidence: review?.mark ?? (member ? outstandingEvidence(member) : '') });
  const priority = context?.priority ?? 'unassigned';
  const conclusive = comparableWatchlistValue('availability', row) !== undefined;
  const brand = brandProfileId ? brandName?.(brandProfileId) ?? 'another Brand' : null;
  const detail = lazily(() => [
    broken,
    view ? `${outstandingHeadline(view, undefined, summaries())}.` : due ? 'The review date set for this domain has arrived.' : broken ? '' : 'No change has been recorded since this was reviewed.',
    status?.text, view && outstandingLimitNote(view),
    view && due ? 'The review date set for this domain has also arrived.' : '',
    due && !row ? 'No check of this domain is saved, so there is nothing to compare.' : '',
    !view && row && !conclusive ? 'The latest check did not establish a registration answer.' : '',
    brand ? `Watched for ${brand}.` : '',
    context?.reason ? `Watch reason: ${context.reason}` : '',
  ].filter(Boolean).join(' '));
  const title = lazily(() => `${domain}: ${view ? `${outstandingFieldLabels(view, undefined, summaries())} changed` : due ? 'review date reached' : broken ? 'watch condition no longer holds' : 'reviewed changes'}${brand ? ` (${brand})` : ''}`);
  const materialFingerprint = lazily(() => view && !due && decision && earlierDecisionCovers(view, context?.reason ?? '', decision)
    ? decision.reviewedFingerprint : analystReviewMaterialFingerprint(['watch_outstanding', ...occurrence(), due,
      // Without a recorded change, the broken conditions themselves are what was decided on.
      ...(broken && !view ? [input.conditions.filter(item => item.waiting).map(item => [item.condition, item.fact])] : [])]));
  return {
    id: `watch-context:${name}:${domain}:${brandProfileId ?? 'local'}`,
    kind: 'watchlist_change', evidenceFamily: 'comparison',
    subjectKey: subjectKey(),
    get materialFingerprint() { return materialFingerprint(); },
    requiresExpiry: true,
    priority: priority === 'p1' ? 'urgent' : priority === 'p2' || due || broken || tone === 'danger' ? 'high' : 'normal',
    get title() { return title(); },
    get detail() { return detail(); },
    source: `Watchlist: ${name}`, sourceIds: ['watchlist'], caseDomain: domain,
    observedAt: observedAt ?? '',
    dueAt: due, age: view?.undated ? 'unknown' : ageOf(confirmedAt),
    completeness: view ? !holds || view.undated || limited ? 'partial' : 'complete' : observedAt && conclusive ? 'complete' : 'inconclusive',
    nextAction: view || !due ? 'review' : 'follow_up',
    rankingReason: due ? 'Its review date has arrived.' : broken ? 'A condition behind its watch reason stopped holding.' : priority === 'p1' || priority === 'p2' ? 'You gave this domain a high watch priority.'
      : tone === 'danger' ? 'One of these changes can put visitors or mail at risk.' : 'Listed by the time of its latest change.',
    href: watchlistReviewHref(name, domain), retryHref: null, caseId: null, campaignIds: [], dismissalTarget: null,
    ...(view ? { watchlistReview: { name, domain, brandProfileId, get token() { return token(); } } } : {}),
  };
}


/** The latest check and an older list's lost detail are facts about the list, not about one of its domains. */
function listItem(name: string, entry: WatchlistEntry, record: WatchlistOutstanding, now: string): AnalystReviewItem | null {
  const latest = entry.history.at(-1);
  if (!latest) return null;
  const covered = watchlistCheckCoverage(latest), gap = checkCoverageGap(covered);
  const lost = record.earlier === 'unknown'
    ? entry.history.filter(event => record.from === null || !event.checkedAt || event.checkedAt < record.from).reduce((sum, event) => sum + omittedCheckDetails(event), 0) : 0;
  if (!gap && !lost) return null;
  // Only the saved identity of this item combines the two counts, so that earlier decisions still apply. It is never shown.
  const recorded = Math.max(latest.resultCount - latest.conclusiveCount, latest.webComparisonLimitedCount ?? 0, 0);
  const observedAt = normalizeExplicitIsoTimestamp(latest.checkedAt) ?? '';
  const lostText = lost ? `An earlier version kept only part of a large check, so ${lost.toLocaleString('en-AU')} ${lost === 1 ? 'change' : 'changes'} cannot be matched to a domain. Compare the list with its current evidence.` : '';
  return {
    id: `watchlist:${name}`, kind: 'watchlist_change', evidenceFamily: 'comparison',
    subjectKey: watchlistSubjectKey(name),
    // A count that moves from check to check is the same limit. Losing every answer is not.
    materialFingerprint: analystReviewMaterialFingerprint(['watchlist_limits', name, recorded > 0, recorded >= latest.resultCount, lost]),
    requiresExpiry: true, priority: 'normal',
    title: gap ? `${name}: ${gap.title}` : `${name}: ${lost.toLocaleString('en-AU')} earlier ${lost === 1 ? 'change has' : 'changes have'} no detail`,
    detail: [gap?.detail, lostText].filter(Boolean).join(' '),
    ...(gap ? { coverage: { rows: checkCoverageRows(covered), note: [gap.note, lostText].filter(Boolean).join(' ') } } : {}),
    source: `Watchlist: ${name}`, sourceIds: ['watchlist'], caseDomain: null, observedAt, dueAt: null, age: analystReviewAgeAt(observedAt, now),
    completeness: 'partial', nextAction: gap ? 'refresh' : 'review',
    rankingReason: gap ? 'Gaps in the latest check stay listed until a later check closes them.' : 'Lost detail stays listed until you record a decision.',
    href: watchlistReviewHref(name), retryHref: null, caseId: null, campaignIds: [], dismissalTarget: null,
  };
}

/** The next saved date that can bring an item back or end a decision, or null when none is ahead. */
export function nextWatchlistReviewTime(watchlists: WatchlistCollection, reviewState: AnalystReviewStateStore | undefined, now: string): number | null {
  const after = Date.parse(now);
  let next = Infinity;
  const consider = (value: string | null | undefined) => { const time = value ? Date.parse(value) : NaN; if (time > after && time < next) next = time; };
  for (const entry of Object.values(watchlists)) for (const row of entry.domainMetadata ?? []) for (const context of row.contexts) consider(context.reviewDueAt);
  for (const record of reviewState?.records ?? []) { consider(record.reviewDueAt); consider(record.expiresAt); }
  return Number.isFinite(next) ? next : null;
}

/**
 * Save a decision and, when it resolves watchlist changes, mark exactly those changes as reviewed. The caller writes both
 * documents together, so a change that arrived after the item was shown refuses the whole decision.
 */
export function applyWatchlistReviewDecision(documents: { watchlists: WatchlistCollection; reviewState: AnalystReviewStateStore }, item: AnalystReviewItem,
  input: Parameters<typeof setAnalystReviewDecision>[2] & { reviewedAt: string }): { watchlists: WatchlistCollection; reviewState: AnalystReviewStateStore } {
  const shown = item.watchlistReview;
  if (input.disposition === 'resolved' && !shown) {
    // Due dates and conditions can be resolved even without a change token.
    const current = projectWatchlistReviews(documents.watchlists, input.reviewedAt, { reviewState: documents.reviewState })
      .rows.find(row => row.item.subjectKey === item.subjectKey)?.item;
    if (!current || current.watchlistReview || current.materialFingerprint !== item.materialFingerprint) {
      throw new Error('The watchlist changed. Reopen the item before resolving it.');
    }
    return { ...documents, reviewState: setAnalystReviewDecision(documents.reviewState, current, input) };
  }
  const reviewState = setAnalystReviewDecision(documents.reviewState, item, input);
  if (input.disposition !== 'resolved' || !shown) return { ...documents, reviewState };
  const request = { domain: shown.domain, brandProfileId: shown.brandProfileId, token: shown.token, reviewedAt: input.reviewedAt, requireConfirmation: true };
  return { watchlists: applyWatchlistReviews(documents.watchlists, shown.name, [request]), reviewState };
}

/** A decision keeps its place while its own evidence or reminder still applies, even when nothing new is waiting. */
export function analystReviewDecisionApplies(lifecycle: AnalystReviewLifecycle): boolean {
  return lifecycle.decision !== null && (!lifecycle.invalidated || lifecycle.reviewDue);
}

export function projectWatchlistReviews(watchlists: WatchlistCollection, now: string, options: WatchlistReviewOptions = {}): WatchlistReviewProjection {
  const decisions = prepareAnalystReviewLifecycle(options.reviewState, now);
  const saved = new Map(decisions.records.map(record => [record.subjectKey, record] as const));
  const nowMs = Date.parse(now), entries = Object.entries(watchlists), readEvidence = isLockedData(watchlists) ? lockedMemberEvidence : memberEvidence;
  // Many domains were last confirmed by the same check.
  const ages = new Map<string | null, AnalystReviewItem['age']>();
  const ageOf = (at: string | null) => { let age = ages.get(at); if (!age) ages.set(at, age = analystReviewAgeAt(at, now)); return age; };
  const output: WatchlistReviewProjection = { rows: [], lists: [], currentSubjectKeys: [], truncated: entries.length > MAX_REVIEW_LISTS };
  for (const [name, entry] of entries.slice(0, MAX_REVIEW_LISTS)) {
    const outstanding = watchlistOutstanding(entry), contexts = watchlistReviewContexts(entry);
    const list = listItem(name, entry, outstanding, now), listSubject = watchlistSubjectKey(name);
    if (list) output.lists.push(list);
    // An elapsed reminder on an older list-wide decision still surfaces when its evidence has left the history.
    const listDecision = saved.get(listSubject);
    if (listDecision && ![listDecision.reviewDueAt, listDecision.expiresAt].some(time => time !== null && Date.parse(time) <= nowMs)) output.currentSubjectKeys.push(listSubject);
    const members = new Map(outstanding.members.map(member => [member.domain, member]));
    const metadata = new Map((entry.domainMetadata ?? []).map(row => [row.domain, row.contexts]));
    const checked = new Map(entry.results.map(row => [row.domain, row])), evidence = conditionEvidence(entry);
    for (const domain of new Set([...metadata.keys(), ...members.keys()])) {
      const member = members.get(domain), ids = contexts(domain);
      for (const brandProfileId of ids.length ? ids : [null]) {
        // Hashing every watched domain is only useful when a saved decision could match it.
        const saysNow = readEvidence(name, domain, member, brandProfileId, checked.get(domain)), { view } = saysNow;
        const decision = saved.size ? saved.get(saysNow.subjectKey()) : undefined;
        const context = metadata.get(domain)?.find(value => value.brandProfileId === brandProfileId) ?? null;
        const dueAt = normalizeExplicitIsoTimestamp(context?.reviewDueAt), due = dueAt && Date.parse(dueAt) <= nowMs ? dueAt : null;
        const conditions = context?.conditions
          ? reviewWatchConditions(context, evidence(domain), view, reviewedOutstanding(member, brandProfileId)) : [];
        const waiting = conditions.some(item => item.waiting);
        if (!view && !due && !waiting && !decision) continue;
        const base = { name, domain, brandProfileId, context, view, due, conditions };
        const item = watchlistItem(base, member, checked.get(domain), saysNow, decision, ageOf, options.brandName);
        const lifecycle = decisions.evaluate(item);
        if (decision) output.currentSubjectKeys.push(item.subjectKey);
        // Reviewed evidence that has only grown old does not become new work.
        const settled = !view && !waiting && decision?.disposition === 'resolved' && decision.reviewedFingerprint === item.materialFingerprint
          && !lifecycle.reviewDue && !lifecycle.expired && Date.parse(decision.reviewedAt) <= nowMs;
        if (settled ? lifecycle.state !== 'resolved' : !view && !due && !waiting && !analystReviewDecisionApplies(lifecycle)) continue;
        if (output.rows.length >= MAX_WATCHLIST_REVIEW_ITEMS) { output.truncated = true; return output; }
        output.rows.push({ ...base, item, lifecycle });
      }
    }
  }
  return output;
}
