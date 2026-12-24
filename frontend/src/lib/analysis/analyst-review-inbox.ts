import { caseObjectReturnAnchor, caseWorkspaceHref } from './case-response-stage.ts';
import { caseLookupTarget } from '../../../../packages/cases/case-evidence-model.mts';
import type { CaseRecord } from './case-model.ts';
import { caseStatusIsClosed, isReviewedCaseDisposition } from './case-record-decisions.ts';
import type { BulkSession } from './bulk-session-model.ts';
import type { WatchlistCollection } from './watchlist-store.ts';
import type { AnalystReviewQueue } from '../../../../packages/contracts/analyst-review-state-contract.mts';
export { ANALYST_REVIEW_QUEUE_OPTIONS, type AnalystReviewQueue } from '../../../../packages/contracts/analyst-review-state-contract.mts';
import { normalizeExplicitIsoTimestamp as timestamp } from '../../../../packages/evidence/observation.mts';
import { latestObservationCohort } from '../../../../packages/evidence/latest-observations.mts';
import { caseActionSchedule, caseRequestedEvidenceQueue } from '../../../../packages/cases/case-response-queue.mts';
import { caseObjectReturnReview, caseRecheckEvidenceWindow } from '../../../../packages/cases/case-response-outcomes.mts';
import { formatEvidenceDate } from './evidence-time.ts';
import {
  ANALYST_REVIEW_EVIDENCE_FAMILIES,
  ANALYST_REVIEW_KINDS,
  MAX_ANALYST_REVIEW_ITEMS,
  prepareAnalystReviewLifecycle,
  analystReviewAgeAt as ageAt,
  analystReviewMaterialFingerprint,
  analystReviewSubjectKey,
} from './analyst-review-state.ts';
import type {
  AnalystReviewAge,
  AnalystReviewCompleteness,
  AnalystReviewEvidenceFamily,
  AnalystReviewItem,
  AnalystReviewKind,
  AnalystReviewLifecycle,
  AnalystReviewLifecycleState,
  AnalystReviewNextAction,
  AnalystReviewPriority,
  AnalystReviewStateStore,
} from './analyst-review-state.ts';

export {
  ANALYST_REVIEW_AGING_AFTER_DAYS,
  ANALYST_REVIEW_STALE_AFTER_DAYS,
  ANALYST_REVIEW_EVIDENCE_FAMILIES,
  ANALYST_REVIEW_KINDS,
  MAX_ANALYST_REVIEW_ITEMS,
} from './analyst-review-state.ts';
export type {
  AnalystReviewAge,
  AnalystReviewCompleteness,
  AnalystReviewEvidenceFamily,
  AnalystReviewItem,
  AnalystReviewKind,
  AnalystReviewLifecycle,
  AnalystReviewLifecycleState,
  AnalystReviewNextAction,
  AnalystReviewPriority,
  AnalystReviewStateStore,
} from './analyst-review-state.ts';
export const ANALYST_REVIEW_DISMISSAL_REASONS = [
  { value: 'accepted_limitation', label: 'Accepted source limitation' },
  { value: 'reviewed_not_actionable', label: 'Reviewed, not actionable' },
  { value: 'superseded', label: 'Superseded by newer evidence' },
] as const;
export type AnalystReviewDismissalReason = typeof ANALYST_REVIEW_DISMISSAL_REASONS[number]['value'];

export type AnalystReviewInboxItem = AnalystReviewItem & Readonly<{ lifecycle: AnalystReviewLifecycle }>;

/** Names the retained event; it does not reinterpret or replace its timestamp. */
export function analystReviewTimeLabel(kind: AnalystReviewKind): string {
  switch (kind) {
    case 'case':
    case 'detection_rule': return 'Case updated';
    case 'case_action':
    case 'incomplete_packet': return 'Action updated';
    case 'suppression':
    case 'change_window': return 'Baseline updated';
    case 'bulk_session': return 'Session updated';
    case 'orphaned_state': return 'Last decision';
    case 'watchlist_change': return 'Check time';
    case 'evidence_gap': return 'Evidence or assertion time';
    case 'observed_effect_review':
    case 'comparison':
    case 'desired_posture':
    case 'certificate': return 'Observed';
    default: return 'Recorded time';
  }
}

export type AnalystReviewProjectionAdmission = Readonly<{
  omittedAtLeast: Readonly<Partial<Record<AnalystReviewEvidenceFamily, number>>>;
  lowerBoundFamilies: readonly AnalystReviewEvidenceFamily[];
  currentSubjectKeys?: readonly string[];
}>;

export type AnalystReviewAdmissionCount = Readonly<{
  displayed: number;
  totalAtLeast: number;
  omittedAtLeast: number;
  totalIsExact: boolean;
}>;

export type AnalystReviewAdmission = AnalystReviewAdmissionCount & Readonly<{
  byEvidenceFamily: Readonly<Record<AnalystReviewEvidenceFamily, AnalystReviewAdmissionCount>>;
}>;

export type AnalystReviewFilter = Readonly<{
  source?: string;
  age?: AnalystReviewAge;
  caseQuery?: string;
  priority?: AnalystReviewPriority;
  nextAction?: AnalystReviewNextAction;
  evidenceFamily?: AnalystReviewEvidenceFamily;
  lifecycle?: AnalystReviewLifecycleState;
}>;

export type AnalystReviewInbox = Readonly<{
  items: AnalystReviewInboxItem[];
  counts: Readonly<Record<AnalystReviewKind | 'all' | 'overdue', number>>;
  admission: AnalystReviewAdmission;
  truncated: boolean;
  limitations: readonly string[];
}>;

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

const OPEN_ACTION_STATES = new Set(['drafting', 'ready_for_review', 'reviewed', 'authorised', 'submitted', 'acknowledged']);
const LIMITED_SOURCE_STATES = new Set([
  'blocked',
  'error',
  'failed',
  'inconclusive',
  'partial',
  'rate_limited',
  'stale',
  'timeout',
  'truncated',
  'unavailable',
]);
const PRIORITY_RANK: Record<AnalystReviewPriority, number> = { urgent: 0, high: 1, normal: 2 };
const COMPLETENESS_RANK: Record<AnalystReviewCompleteness, number> = { inconclusive: 0, partial: 1, complete: 2 };
const DISMISSAL_PREFIX = 'evidence-gap-review:';
const CHANGED_REVIEW_KINDS = new Set<AnalystReviewKind>(['watchlist_change', 'comparison', 'certificate']);

export function analystReviewQueue(
  item: AnalystReviewInboxItem,
  now: unknown,
): Exclude<AnalystReviewQueue, 'all'> {
  return analystReviewQueueMembership(item, now).queue;
}

export function analystReviewWaitingReasons(item: AnalystReviewInboxItem, now: unknown) {
  const future = futureFollowUp(item, timestamp(now));
  return primaryReviewQueue(item, future) === 'reviewed' ? [] : waitingReasons(item, future);
}

function futureFollowUp(item: AnalystReviewInboxItem, now: string | null): boolean {
  const due = timestamp(item.dueAt);
  return now !== null && due !== null && due > now;
}

function waitingReasons(item: AnalystReviewInboxItem, future: boolean) {
  const reasons: Array<Readonly<{ kind: 'evidence' | 'provider' | 'analyst' | 'time'; reason: string }>> = [...item.waitingOn ?? []];
  if (item.lifecycle.invalidated || item.lifecycle.recurred || item.lifecycle.expired || item.lifecycle.reviewDue) {
    reasons.push({ kind: 'analyst', reason: item.lifecycle.reason });
  } else if (item.lifecycle.state === 'expected' || item.lifecycle.state === 'suppressed') {
    reasons.push({ kind: item.lifecycle.decision?.reviewDueAt || item.lifecycle.decision?.expiresAt ? 'time' : 'analyst', reason: item.lifecycle.reason });
  }
  if (future) {
    reasons.push({ kind: 'time', reason: 'The recorded follow-up time has not arrived.' });
  }
  return reasons;
}

/** Dependencies overlap action queues: waiting for evidence must not hide work. */
export function analystReviewQueues(items: readonly AnalystReviewInboxItem[], now: unknown) {
  const clock = timestamp(now);
  const groups: Record<Exclude<AnalystReviewQueue, 'all'>, AnalystReviewInboxItem[]> = {
    needs_action: [], changed: [], waiting: [], reviewed: [],
  };
  for (const item of items) {
    const future = futureFollowUp(item, clock);
    const primary = primaryReviewQueue(item, future);
    groups[primary].push(item);
    if (primary !== 'waiting' && primary !== 'reviewed' && waitingReasons(item, future).length) {
      groups.waiting.push(item);
    }
  }
  return { ...groups, all: items };
}

export function analystReviewQueueMembership(
  item: AnalystReviewInboxItem,
  now: unknown,
): Readonly<{ queue: Exclude<AnalystReviewQueue, 'all'>; reason: string }> {
  const future = futureFollowUp(item, timestamp(now));
  const queue = primaryReviewQueue(item, future);
  if (queue === 'reviewed') return { queue, reason: 'The retained resolved decision still applies. This item is outside the action queues.' };
  if (queue === 'waiting' && !deferredLifecycle(item)) return { queue, reason: 'The retained follow-up time has not arrived.' };
  if (queue === 'changed' && !changedLifecycle(item)) return { queue, reason: 'This retained change or comparison is awaiting review.' };
  return { queue, reason: item.lifecycle.reason };
}

type AdmissionComparableItem = AnalystReviewItem & Readonly<{ lifecycle?: AnalystReviewLifecycle }>;
const changedLifecycle = (item: AdmissionComparableItem) => item.lifecycle?.invalidated || item.lifecycle?.recurred;
const deferredLifecycle = (item: AdmissionComparableItem) => item.lifecycle?.state === 'expected' || item.lifecycle?.state === 'suppressed';

function primaryReviewQueue(item: AdmissionComparableItem, future: boolean): Exclude<AnalystReviewQueue, 'all'> {
  if (changedLifecycle(item)) return 'changed';
  if (item.lifecycle?.state === 'resolved') return 'reviewed';
  if (deferredLifecycle(item) || future) return 'waiting';
  return CHANGED_REVIEW_KINDS.has(item.kind) ? 'changed' : 'needs_action';
}

function lifecycleAdmissionRank(item: AdmissionComparableItem): number {
  if (item.lifecycle?.invalidated || item.lifecycle?.recurred) return 0;
  if (item.lifecycle?.expired || item.lifecycle?.reviewDue) return 1;
  if (item.lifecycle?.state === 'orphaned') return 2;
  return 3;
}

export function compareAnalystReviewAdmission(
  left: AdmissionComparableItem,
  right: AdmissionComparableItem,
  now: unknown,
): number {
  const nowMs = Date.parse(timestamp(now) ?? '');
  return compareAdmissionKeys(admissionKey(left, nowMs), admissionKey(right, nowMs));
}

function admissionKey(item: AdmissionComparableItem, nowMs: number) {
  const due = Date.parse(timestamp(item.dueAt) ?? '');
  const queue = primaryReviewQueue(item, due > nowMs);
  return {
    work: queue === 'reviewed' ? 2 : queue === 'waiting' ? 1 : 0,
    priority: PRIORITY_RANK[item.priority], overdue: due <= nowMs ? 0 : 1,
    lifecycle: lifecycleAdmissionRank(item), due: Number.isFinite(due) ? due : Number.POSITIVE_INFINITY,
    completeness: COMPLETENESS_RANK[item.completeness], observed: Date.parse(timestamp(item.observedAt) ?? ''),
    subjectKey: item.subjectKey, id: item.id,
  };
}

type AdmissionKey = ReturnType<typeof admissionKey>;
function compareAdmissionKeys(left: AdmissionKey, right: AdmissionKey): number {
  const order = left.work - right.work || left.priority - right.priority || left.overdue - right.overdue
    || left.lifecycle - right.lifecycle || (left.due === right.due ? 0 : left.due - right.due)
    || left.completeness - right.completeness;
  if (order) return order;
  if (Number.isNaN(left.observed) !== Number.isNaN(right.observed)) return Number.isNaN(left.observed) ? -1 : 1;
  if (Number.isFinite(left.observed) && Number.isFinite(right.observed) && left.observed !== right.observed) return right.observed - left.observed;
  return compareCodeUnits(left.subjectKey, right.subjectKey) || compareCodeUnits(left.id, right.id);
}

type RetainedReviewItems<T extends AnalystReviewItem> = Readonly<{
  items: readonly T[];
  candidateCounts: Readonly<Record<AnalystReviewEvidenceFamily, number>>;
  retainedCounts: Readonly<Record<AnalystReviewEvidenceFamily, number>>;
}>;

function emptyFamilyCounts(): Record<AnalystReviewEvidenceFamily, number> {
  return Object.fromEntries(ANALYST_REVIEW_EVIDENCE_FAMILIES.map((family) => [family, 0])) as Record<AnalystReviewEvidenceFamily, number>;
}

function heapSiftUp<T extends AnalystReviewItem>(
  heap: Array<Readonly<{ item: T; key: AdmissionKey }>>,
  start: number,
): void {
  let index = start;
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    if (compareAdmissionKeys(heap[parent]!.key, heap[index]!.key) >= 0) break;
    [heap[parent], heap[index]] = [heap[index]!, heap[parent]!];
    index = parent;
  }
}

function heapSiftDown<T extends AnalystReviewItem>(
  heap: Array<Readonly<{ item: T; key: AdmissionKey }>>,
): void {
  let index = 0;
  while (true) {
    const left = index * 2 + 1;
    if (left >= heap.length) return;
    const right = left + 1;
    const worse = right < heap.length
      && compareAdmissionKeys(heap[right]!.key, heap[left]!.key) > 0
      ? right
      : left;
    if (compareAdmissionKeys(heap[index]!.key, heap[worse]!.key) >= 0) return;
    [heap[index], heap[worse]] = [heap[worse]!, heap[index]!];
    index = worse;
  }
}

export function retainTopAnalystReviewItems<T extends AnalystReviewItem>(
  candidates: Iterable<T>,
  options: Readonly<{
    now: unknown;
    reviewState?: AnalystReviewStateStore;
    limit?: number;
  }>,
): RetainedReviewItems<T> {
  const nowIso = timestamp(options.now) ?? '';
  const nowMs = Date.parse(nowIso);
  const limit = Math.max(0, Math.min(MAX_ANALYST_REVIEW_ITEMS, Math.trunc(options.limit ?? MAX_ANALYST_REVIEW_ITEMS)));
  const candidateCounts = emptyFamilyCounts();
  const lifecycle = options.reviewState ? prepareAnalystReviewLifecycle(options.reviewState, nowIso) : null;
  const heap: Array<Readonly<{ item: T; key: AdmissionKey }>> = [];
  for (const item of candidates) {
    candidateCounts[item.evidenceFamily] += 1;
    const comparable: AdmissionComparableItem = lifecycle
      ? { ...item, lifecycle: lifecycle.evaluate(item) }
      : item;
    if (limit === 0) continue;
    const entry = { item, key: admissionKey(comparable, nowMs) };
    if (heap.length < limit) {
      heap.push(entry);
      heapSiftUp(heap, heap.length - 1);
    } else if (compareAdmissionKeys(entry.key, heap[0]!.key) < 0) {
      heap[0] = entry;
      heapSiftDown(heap);
    }
  }
  const items = heap
    .sort((left, right) => compareAdmissionKeys(left.key, right.key))
    .map((entry) => entry.item);
  const retainedCounts = emptyFamilyCounts();
  for (const item of items) retainedCounts[item.evidenceFamily] += 1;
  return { items, candidateCounts, retainedCounts };
}

function gapDismissalTarget(record: CaseRecord, gapIds: readonly string[]): string {
  const canonicalGapIds = [...new Set(gapIds)].sort(compareCodeUnits);
  const digest = analystReviewMaterialFingerprint([
    'case-evidence-gap-dismissal-v1',
    record.id,
    canonicalGapIds,
  ]).slice('material:'.length);
  return `${DISMISSAL_PREFIX}${record.id}:${digest}`;
}

function sourceId(value: unknown): string {
  if (typeof value !== 'string') return 'unknown';
  const normalized = value.trim().toLowerCase().replace(/[^a-z0-9]+/gu, '_').replace(/^_+|_+$/gu, '');
  return normalized.slice(0, 40) || 'unknown';
}

function rankingReason(priority: AnalystReviewPriority, dueAt: string | null, nowIso: string): string {
  if (dueAt && Date.parse(dueAt) <= Date.parse(nowIso)) return 'Overdue work is listed first.';
  if (dueAt) return 'Dated work is ordered by its next due time.';
  if (priority === 'urgent') return 'Escalated or overdue review receives urgent priority.';
  if (priority === 'high') return 'Contradictory, failed, or submission-stage evidence receives high priority.';
  return 'Work is ordered by priority, unknown time first, then newest observation and stable identity.';
}

type AnalystReviewItemSeed = Omit<
  AnalystReviewItem,
  'age' | 'rankingReason' | 'subjectKey' | 'materialFingerprint' | 'evidenceFamily' | 'requiresExpiry' | 'campaignIds'
> & Partial<Pick<AnalystReviewItem, 'evidenceFamily' | 'requiresExpiry' | 'campaignIds'>>;

function reviewEvidenceFamily(kind: AnalystReviewKind): AnalystReviewEvidenceFamily {
  if (kind === 'watchlist_change' || kind === 'comparison') return 'comparison';
  if (kind === 'bulk_session') return 'bulk';
  if (kind === 'certificate') return 'certificate_identity';
  if (kind === 'desired_posture') return 'desired_posture';
  if (kind === 'suppression') return 'suppression';
  if (kind === 'change_window') return 'change_window';
  if (kind === 'detection_rule') return 'rule';
  if (kind === 'incomplete_packet') return 'packet';
  return 'case';
}

function withReviewMetadata(
  item: AnalystReviewItemSeed,
  nowIso: string,
  material?: readonly unknown[],
): AnalystReviewItem {
  const evidenceFamily = item.evidenceFamily ?? reviewEvidenceFamily(item.kind);
  const subjectKey = analystReviewSubjectKey(evidenceFamily, [item.kind, item.id, item.caseId, item.caseDomain]);
  const materialFingerprint = analystReviewMaterialFingerprint([
    item.kind,
    item.priority,
    item.title,
    item.detail,
    item.sourceIds,
    item.observedAt,
    item.dueAt,
    item.completeness,
    item.nextAction,
    ...(material ? [material] : []),
  ]);
  return {
    ...item,
    evidenceFamily,
    subjectKey,
    materialFingerprint,
    requiresExpiry: item.requiresExpiry ?? true,
    campaignIds: item.campaignIds ?? [],
    age: ageAt(item.observedAt, nowIso),
    rankingReason: rankingReason(item.priority, item.dueAt, nowIso),
  };
}

export function analystReviewDismissalReasonLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return ANALYST_REVIEW_DISMISSAL_REASONS.find((item) => item.value === value)?.label ?? null;
}

function currentCaseEvidenceGap(record: CaseRecord, nowIso: string) {
  const openUnknownRecords = record.assertions.filter((item) => item.state === 'open' && item.kind === 'unknown');
  const openContradictionRecords = record.assertions.filter((item) => item.state === 'open' && item.kind === 'contradiction');
  const stalePinRecords = record.evidencePins.filter((item) => ageAt(item.observedAt, nowIso) === 'stale');
  const stalePinIds = new Set(stalePinRecords.map((item) => item.id));
  const limitedPinRecords = record.evidencePins.filter((item) =>
    item.completeness !== 'complete'
    || item.truncated === true
    || LIMITED_SOURCE_STATES.has(item.sourceState?.toLowerCase() ?? '')
    || stalePinIds.has(item.id)
  );
  const gapIds = [
    ...openUnknownRecords.map((item) => `unknown:${item.id}`),
    ...openContradictionRecords.map((item) => `contradiction:${item.id}`),
    ...limitedPinRecords.map((item) => `pin:${item.id}:${item.completeness}:${String(item.truncated)}`),
  ];
  const dismissalTarget = gapIds.length ? gapDismissalTarget(record, gapIds) : null;
  const times = [...openUnknownRecords, ...openContradictionRecords]
    .map((entry) => timestamp(entry.provenance ? entry.provenance.observedAt : entry.updatedAt));
  times.push(...limitedPinRecords.map((entry) => timestamp(entry.observedAt)));
  const observedAt = times.every((value): value is string => value !== null) ? times.sort()[0] ?? '' : '';
  return {
    openUnknownRecords,
    openContradictionRecords,
    stalePinRecords,
    limitedPinRecords,
    observedAt,
    dismissalTarget,
    dismissed: dismissalTarget !== null && record.manualTrail.some((event) =>
      event.kind === 'review' && event.target === dismissalTarget
    ),
  };
}

export function currentCaseEvidenceGapDismissedPinIds(record: CaseRecord, nowRaw: unknown): ReadonlySet<string> {
  if (caseStatusIsClosed(record.status)) return new Set();
  const nowIso = timestamp(nowRaw) ?? '';
  const gap = currentCaseEvidenceGap(record, nowIso);
  return gap.dismissed ? new Set(gap.limitedPinRecords.map((item) => item.id)) : new Set();
}

function caseItems(records: readonly CaseRecord[], nowIso: string): AnalystReviewItem[] {
  const items: AnalystReviewItem[] = [];
  for (const record of records.slice(0, 500)) {
    const updatedAt = timestamp(record.updatedAt) ?? '';
    if (!caseStatusIsClosed(record.status) && !isReviewedCaseDisposition(record.disposition)) {
      items.push(withReviewMetadata({
        id: `case:${record.id}`,
        kind: 'case',
        priority: record.status === 'escalated' ? 'urgent' : record.status === 'reviewing' ? 'high' : 'normal',
        title: `Review ${record.domain}`,
        detail: 'This open case has no analyst disposition.',
        source: 'Saved Case',
        sourceIds: ['case'],
        caseDomain: record.domain,
        observedAt: updatedAt,
        dueAt: null,
        completeness: record.evidenceHistory.length || record.evidencePins.length ? 'partial' : 'inconclusive',
        nextAction: 'review',
        href: caseWorkspaceHref(record.id, 'assessment'),
        retryHref: null,
        caseId: record.id,
        dismissalTarget: null,
        waitingOn: [{ kind: 'analyst', reason: 'This open Case has no analyst disposition.' }],
      }, nowIso));
    }
    const {
      openUnknownRecords,
      openContradictionRecords,
      stalePinRecords,
      limitedPinRecords,
      observedAt: gapObservedAt,
      dismissalTarget,
      dismissed,
    } = currentCaseEvidenceGap(record, nowIso);
    const openUnknowns = openUnknownRecords.length;
    const openContradictions = openContradictionRecords.length;
    const limitedPins = limitedPinRecords.length;
    const gapCount = openUnknowns + openContradictions + limitedPins;
    if (!caseStatusIsClosed(record.status) && gapCount > 0) {
      if (!dismissed) {
        const parts = [
          openUnknowns ? `${openUnknowns} open unknown${openUnknowns === 1 ? '' : 's'}` : '',
          openContradictions ? `${openContradictions} open contradiction${openContradictions === 1 ? '' : 's'}` : '',
          limitedPins ? `${limitedPins} limited evidence pin${limitedPins === 1 ? '' : 's'}` : '',
          stalePinRecords.length ? `${stalePinRecords.length} stale observation${stalePinRecords.length === 1 ? '' : 's'}` : '',
        ].filter(Boolean);
        const priority: AnalystReviewPriority = openContradictions > 0
          || limitedPinRecords.some((item) => LIMITED_SOURCE_STATES.has(item.sourceState?.toLowerCase() ?? ''))
          ? 'high'
          : 'normal';
        items.push(withReviewMetadata({
          id: `evidence-gap:${record.id}`,
          kind: 'evidence_gap',
          priority,
          title: `Review evidence gaps for ${record.domain}`,
          detail: parts.join(' · '),
          source: 'Saved Case evidence and analyst assertions',
          sourceIds: [...new Set([
            ...limitedPinRecords.map((item) => sourceId(item.source)),
            ...(openUnknowns || openContradictions ? ['analyst_assertion'] : []),
          ])].sort(),
          caseDomain: record.domain,
          observedAt: gapObservedAt,
          dueAt: null,
          completeness: openContradictions || openUnknowns ? 'inconclusive' : 'partial',
          nextAction: limitedPins ? 'refresh' : 'review',
          href: caseWorkspaceHref(record.id, openUnknowns || openContradictions ? 'assessment' : 'evidence'),
          retryHref: `/lookup?q=${encodeURIComponent(caseLookupTarget(record))}&depth=deep&case=${encodeURIComponent(record.id)}`,
          caseId: record.id,
          dismissalTarget: dismissalTarget!,
          waitingOn: [{ kind: 'evidence', reason: parts.join(' · ') }],
        }, nowIso));
      }
    }
    const evidenceRequests = caseRequestedEvidenceQueue(record, nowIso);
    for (const action of record.actions.slice(-50)) {
      if (!OPEN_ACTION_STATES.has(action.state)) continue;
      const requests = evidenceRequests.filter(request => request.actionId === action.id && request.editable && !request.deliveries.length);
      const waitingOn: NonNullable<AnalystReviewItem['waitingOn']>[number][] = requests.map(request => ({
        kind: 'evidence', reason: `${request.label}: ${request.request.summary}`,
      }));
      if (action.state === 'submitted' || action.state === 'acknowledged') {
        if (action.providerOutcome === null || action.providerOutcome === 'accepted_for_review' || action.providerOutcome === 'no_response') {
          waitingOn.push({ kind: 'provider', reason: action.providerOutcome === 'accepted_for_review'
            ? 'The recipient accepted this action for review; no final provider outcome is recorded.'
            : action.providerOutcome === 'no_response' ? 'No provider response was recorded at the last review.'
              : 'The submitted action has no current provider outcome recorded.' });
        } else if (!requests.length) {
          waitingOn.push({ kind: 'analyst', reason: 'A provider outcome is recorded. Review the response and any independent follow-up.' });
        }
      } else {
        waitingOn.push({ kind: 'analyst', reason: `The action is ${action.state.replaceAll('_', ' ')}; submission is not recorded.` });
      }
      const dueAt = [caseActionSchedule(action, nowIso).nextAt, ...requests.map(request => request.deadline)]
        .filter((at): at is string => at !== null).sort((left, right) => Date.parse(left) - Date.parse(right))[0] ?? null;
      const overdue = dueAt !== null && Date.parse(dueAt) <= Date.parse(nowIso);
      const priority: AnalystReviewPriority = overdue ? 'urgent' : ['ready_for_review', 'reviewed', 'authorised', 'submitted'].includes(action.state) ? 'high' : 'normal';
      items.push(withReviewMetadata({
        id: `action:${record.id}:${action.id}`,
        kind: 'case_action',
        priority,
        title: `${action.type.replaceAll('_', ' ')} for ${record.domain}`,
        detail: `${action.state.replaceAll('_', ' ')} · ${action.recipient}`,
        source: 'Reviewed case action',
        sourceIds: ['case_action'],
        caseDomain: record.domain,
        observedAt: timestamp(action.updatedAt) ?? '',
        dueAt,
        completeness: action.state === 'submitted' || action.state === 'acknowledged' ? 'complete' : 'partial',
        nextAction: 'follow_up',
        href: caseWorkspaceHref(record.id, 'response'),
        retryHref: null,
        caseId: record.id,
        dismissalTarget: null,
        waitingOn,
      }, nowIso, [action.providerOutcome, requests.map(request => [request.eventId, request.request, request.concurrent])]));
    }
    const returnReviews = new Map((record.closures?.records.length ? caseObjectReturnReview(record) : [])
      .flatMap(entry => entry.returned && Date.parse(entry.returned.createdAt) <= Date.parse(nowIso)
        ? [[entry.returned.id, entry] as const] : []));
    for (const review of (record.observedEffects?.reviews ?? []).slice(-40)) {
      const dueAt = timestamp(review.followUpAt);
      const returnReview = returnReviews.get(review.id);
      if (!dueAt && !returnReview) continue;
      const overdue = dueAt !== null && Date.parse(dueAt) <= Date.parse(nowIso);
      const window = returnReview?.window ?? (Date.parse(review.createdAt) <= Date.parse(nowIso) ? caseRecheckEvidenceWindow(record, review) : null);
      const comparison = window ? ` Evidence window: ${formatEvidenceDate(window.start)} to ${formatEvidenceDate(window.end)}${window.between.length ? ` · ${window.between.length} intervening ${window.between.length === 1 ? 'check' : 'checks'}` : ''}.` : '';
      const item = withReviewMetadata({
        id: `observed-effect:${record.id}:${review.id}`,
        kind: 'observed_effect_review',
        priority: overdue ? 'urgent' : review.state === 'still_observed' || review.state === 'unavailable' ? 'high' : 'normal',
        title: returnReview ? `Possible return for ${record.domain}` : `Independent effect follow-up for ${record.domain}`,
        detail: returnReview ? `Later comparable observation for the same ${returnReview.object.kind.replaceAll('_', ' ')}. Review it alongside the observation used for closure.`
          : `${review.state.replaceAll('_', ' ')} · ${review.source} · ${review.completeness}`,
        source: returnReview ? 'Saved exact-object recheck' : 'Independent saved observed-effect review',
        sourceIds: ['observed_effect_review'],
        caseDomain: record.domain,
        observedAt: timestamp(review.observedAt) ?? '',
        dueAt,
        completeness: review.completeness === 'complete' ? 'complete' : review.completeness === 'partial' ? 'partial' : 'inconclusive',
        nextAction: returnReview ? 'review' : 'follow_up',
        href: `${caseWorkspaceHref(record.id, 'response')}${returnReview ? `#${caseObjectReturnAnchor(record.id, returnReview.closure.id)}` : ''}`,
        retryHref: null,
        caseId: record.id,
        dismissalTarget: null,
      }, nowIso, returnReview ? [returnReview.closure.id, returnReview.baseline.id, review.evidencePinId] : undefined);
      // Presentation of existing evidence is not a new review decision or a new item identity.
      items.push({ ...item, detail: item.detail + comparison });
    }
  }
  return items;
}

function watchlistItems(
  watchlists: WatchlistCollection,
  cases: readonly CaseRecord[],
  nowIso: string,
): AnalystReviewItem[] {
  const items: AnalystReviewItem[] = [];
  for (const [name, watchlist] of Object.entries(watchlists).slice(0, 100)) {
    const cohort = latestObservationCohort(watchlist.history.filter((event) => event.changeCount > 0), (event) => event.checkedAt);
    const candidates = [...cohort.latest, ...cohort.undated];
    if (!candidates.length) continue;
    if (cohort.undated.length || cohort.latest.length !== 1) {
      items.push(withReviewMetadata({
        id: `watchlist:${name}`, kind: 'watchlist_change', priority: 'high',
        title: `Review change history for ${name}`,
        detail: cohort.undated.length
          ? 'Material-change history includes an unknown check time. No single latest change is selected.'
          : 'Distinct material-change records share the latest check time. No single latest change is selected.',
        source: 'Saved watchlist history', sourceIds: ['watchlist'], caseDomain: null,
        observedAt: cohort.undated.length ? '' : cohort.observedAt ?? '', dueAt: null, completeness: 'inconclusive',
        nextAction: 'review', href: `/monitor?view=watchlists&watchlist=${encodeURIComponent(name)}`,
        retryHref: null, caseId: null, dismissalTarget: null,
      }, nowIso, candidates.map((event) => analystReviewMaterialFingerprint([event])).sort()));
      continue;
    }
    const latestChange = cohort.latest[0]!;
    const observedAt = cohort.observedAt ?? '';
    const priority: AnalystReviewPriority = latestChange.changes.some((change) => change.tone === 'danger') ? 'high' : 'normal';
    const changedDomains = new Set(latestChange.changes.map((change) => change.domain));
    const relatedCases = cases.filter((record) => (
      changedDomains.has(record.domain) || changedDomains.has(caseLookupTarget(record))
    ));
    const relatedCase = changedDomains.size === 1 && relatedCases.length === 1 ? relatedCases[0] ?? null : null;
    items.push(withReviewMetadata({
      id: `watchlist:${name}`,
      kind: 'watchlist_change',
      priority,
      title: `${name} has ${latestChange.changeCount} material change${latestChange.changeCount === 1 ? '' : 's'}`,
      detail: `${latestChange.conclusiveCount} of ${latestChange.resultCount} results were conclusive. ${latestChange.omittedChanges} changes were omitted by the history bound.${relatedCase ? ` Related Case: ${relatedCase.domain}.` : relatedCases.length ? ` ${relatedCases.length} Case${relatedCases.length === 1 ? '' : 's'} match${relatedCases.length === 1 ? 'es' : ''} ${changedDomains.size > 1 ? 'only part of the changed scope' : 'the changed hostname'}; review the watchlist before choosing one.` : ''}`,
      source: 'Saved watchlist history',
      sourceIds: ['watchlist'],
      caseDomain: relatedCase?.domain ?? null,
      observedAt,
      dueAt: null,
      completeness: latestChange.conclusiveCount === latestChange.resultCount && latestChange.omittedChanges === 0 ? 'complete' : 'partial',
      nextAction: 'review',
      href: relatedCase
        ? caseWorkspaceHref(relatedCase.id, 'evidence')
        : `/monitor?view=watchlists&watchlist=${encodeURIComponent(name)}`,
      retryHref: null,
      caseId: relatedCase?.id ?? null,
      dismissalTarget: null,
    }, nowIso, [latestChange]));
  }
  return items;
}

function bulkItems(sessions: readonly BulkSession[], nowIso: string): AnalystReviewItem[] {
  const items: AnalystReviewItem[] = [];
  for (const session of sessions.slice(0, 10)) {
    const errorCount = session.results.filter((result) => result.status === 'error').length;
    if (session.state === 'complete' && errorCount === 0) continue;
    const pending = Math.max(0, session.domains.length - session.results.length);
    const priority: AnalystReviewPriority = errorCount > 0 ? 'high' : 'normal';
    items.push(withReviewMetadata({
      id: `bulk:${session.id}`,
      kind: 'bulk_session',
      priority,
      title: `Continue ${session.name}`,
      detail: `${pending} pending and ${errorCount} failed result${errorCount === 1 ? '' : 's'} in a ${session.state} ${session.mode} session.`,
      source: 'Saved Bulk session',
      sourceIds: ['bulk'],
      caseDomain: null,
      observedAt: timestamp(session.updatedAt) ?? '',
      dueAt: null,
      completeness: 'partial',
      nextAction: 'resume',
      href: '/bulk#bulk-sessions-title',
      retryHref: null,
      caseId: null,
      dismissalTarget: null,
    }, nowIso));
  }
  return items;
}

export function filterAnalystReviewItems(
  items: readonly AnalystReviewInboxItem[],
  filter: AnalystReviewFilter,
): AnalystReviewInboxItem[] {
  const source = sourceId(filter.source ?? '');
  const query = typeof filter.caseQuery === 'string'
    ? filter.caseQuery.trim().toLowerCase().slice(0, 253)
    : '';
  return items.filter((item) =>
    (!filter.source || item.sourceIds.includes(source))
    && (!filter.age || item.age === filter.age)
    && (!query || item.caseDomain?.toLowerCase().includes(query))
    && (!filter.priority || item.priority === filter.priority)
    && (!filter.nextAction || item.nextAction === filter.nextAction)
    && (!filter.evidenceFamily || item.evidenceFamily === filter.evidenceFamily)
    && (!filter.lifecycle || (filter.lifecycle === 'recurred'
      ? item.lifecycle.recurred
      : item.lifecycle.state === filter.lifecycle))
  );
}

function orphanedReviewItem(
  decision: AnalystReviewStateStore['records'][number],
  nowIso: string,
): AnalystReviewInboxItem {
  const dueAt = decision.reviewDueAt ?? decision.expiresAt;
  const nowMs = Date.parse(nowIso);
  const expired = decision.expiresAt !== null && Date.parse(decision.expiresAt) <= nowMs;
  const reviewDue = decision.reviewDueAt !== null && Date.parse(decision.reviewDueAt) <= nowMs;
  const familyLabel = decision.evidenceFamily.replaceAll('_', ' ');
  return {
    id: `orphaned:${decision.subjectKey.slice(-64)}`,
    kind: 'orphaned_state',
    evidenceFamily: decision.evidenceFamily,
    subjectKey: decision.subjectKey,
    materialFingerprint: decision.reviewedFingerprint,
    requiresExpiry: true,
    priority: expired || reviewDue ? 'high' : 'normal',
    title: `Source evidence unavailable for retained ${familyLabel} review`,
    detail: `The imported or retained analyst decision has no current matching Review Item. Its ${familyLabel} source evidence is unavailable in this workspace, so the earlier disposition cannot resolve or hide current evidence.`,
    source: 'Saved analyst Review Item lifecycle',
    sourceIds: ['analyst_review_state'],
    caseDomain: null,
    observedAt: decision.reviewedAt,
    dueAt,
    age: ageAt(decision.reviewedAt, nowIso),
    completeness: 'inconclusive',
    nextAction: 'review',
    rankingReason: expired || reviewDue
      ? 'The retained lifecycle time has arrived, but its source evidence is unavailable.'
      : 'The source evidence for this retained analyst decision is unavailable.',
    href: '/monitor?view=inbox',
    retryHref: null,
    caseId: decision.caseIds[0] ?? null,
    campaignIds: decision.campaignIds,
    dismissalTarget: null,
    lifecycle: {
      state: 'orphaned',
      effectiveDisposition: 'open',
      decision,
      reason: 'The retained analyst decision has no matching current evidence. It remains preserved but unavailable and cannot be treated as resolved.',
      expired,
      invalidated: false,
      recurred: false,
      reviewDue,
    },
  };
}

function boundedAdmissionCount(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? Math.min(value, Number.MAX_SAFE_INTEGER)
    : 0;
}

function projectionAdmission(
  admissions: readonly AnalystReviewProjectionAdmission[],
): Readonly<{
  omittedAtLeast: Readonly<Record<AnalystReviewEvidenceFamily, number>>;
  lowerBoundFamilies: Set<AnalystReviewEvidenceFamily>;
  currentSubjectKeys: Set<string>;
}> {
  const omittedAtLeast = emptyFamilyCounts();
  const lowerBoundFamilies = new Set<AnalystReviewEvidenceFamily>();
  const currentSubjectKeys = new Set<string>();
  for (const admission of admissions) {
    for (const family of ANALYST_REVIEW_EVIDENCE_FAMILIES) {
      const next = boundedAdmissionCount(admission.omittedAtLeast[family]);
      omittedAtLeast[family] = Math.min(Number.MAX_SAFE_INTEGER, omittedAtLeast[family] + next);
    }
    for (const family of admission.lowerBoundFamilies) {
      if (ANALYST_REVIEW_EVIDENCE_FAMILIES.includes(family)) lowerBoundFamilies.add(family);
    }
    for (const subjectKey of admission.currentSubjectKeys ?? []) {
      if (/^review:[a-z_]+:[a-f0-9]{64}$/u.test(subjectKey)) currentSubjectKeys.add(subjectKey);
    }
  }
  return { omittedAtLeast, lowerBoundFamilies, currentSubjectKeys };
}

function buildAdmission(
  candidates: readonly AnalystReviewInboxItem[],
  displayed: readonly AnalystReviewInboxItem[],
  projected: ReturnType<typeof projectionAdmission>,
): AnalystReviewAdmission {
  const candidateCounts = emptyFamilyCounts();
  const displayedCounts = emptyFamilyCounts();
  for (const item of candidates) candidateCounts[item.evidenceFamily] += 1;
  for (const item of displayed) displayedCounts[item.evidenceFamily] += 1;
  const byEvidenceFamily = Object.fromEntries(ANALYST_REVIEW_EVIDENCE_FAMILIES.map((family) => {
    const totalAtLeast = Math.min(
      Number.MAX_SAFE_INTEGER,
      candidateCounts[family] + projected.omittedAtLeast[family],
    );
    return [family, Object.freeze({
      displayed: displayedCounts[family],
      totalAtLeast,
      omittedAtLeast: Math.max(0, totalAtLeast - displayedCounts[family]),
      totalIsExact: !projected.lowerBoundFamilies.has(family),
    })];
  })) as Record<AnalystReviewEvidenceFamily, AnalystReviewAdmissionCount>;
  const totalAtLeast = Object.values(byEvidenceFamily)
    .reduce((sum, count) => Math.min(Number.MAX_SAFE_INTEGER, sum + count.totalAtLeast), 0);
  return {
    displayed: displayed.length,
    totalAtLeast,
    omittedAtLeast: Math.max(0, totalAtLeast - displayed.length),
    totalIsExact: Object.values(byEvidenceFamily).every((count) => count.totalIsExact),
    byEvidenceFamily,
  };
}

export function buildAnalystReviewInbox(
  input: Readonly<{
    cases?: readonly CaseRecord[];
    watchlists?: WatchlistCollection;
    bulkSessions?: readonly BulkSession[];
    reviewState?: AnalystReviewStateStore;
    projectedItems?: readonly AnalystReviewItem[];
    projectedAdmissions?: readonly AnalystReviewProjectionAdmission[];
  }>,
  now: unknown = new Date().toISOString(),
): AnalystReviewInbox {
  const nowIso = timestamp(now) ?? '';
  const nowMs = Date.parse(nowIso);
  const projected = projectionAdmission(input.projectedAdmissions ?? []);
  if ((input.cases?.length ?? 0) > 500) projected.lowerBoundFamilies.add('case');
  if (Object.keys(input.watchlists ?? {}).length > 100) projected.lowerBoundFamilies.add('comparison');
  if ((input.bulkSessions?.length ?? 0) > 10) projected.lowerBoundFamilies.add('bulk');
  const all = [
    ...caseItems(Array.isArray(input.cases) ? input.cases : [], nowIso),
    ...watchlistItems(
      input.watchlists && typeof input.watchlists === 'object' ? input.watchlists : {},
      Array.isArray(input.cases) ? input.cases : [],
      nowIso,
    ),
    ...bulkItems(Array.isArray(input.bulkSessions) ? input.bulkSessions : [], nowIso),
    ...(Array.isArray(input.projectedItems) ? input.projectedItems : []),
  ];
  const review = prepareAnalystReviewLifecycle(input.reviewState, nowIso);
  const currentItems = all.map((item) => ({
    ...item,
    lifecycle: review.evaluate(item),
  }));
  const currentSubjects = new Set([
    ...currentItems.map((item) => item.subjectKey),
    ...projected.currentSubjectKeys,
  ]);
  const orphanedItems = review.records
    .filter((decision) => !currentSubjects.has(decision.subjectKey))
    .map((decision) => orphanedReviewItem(decision, nowIso));
  const combinedItems = [...currentItems, ...orphanedItems];
  const items = retainTopAnalystReviewItems(combinedItems, { now: nowIso }).items as AnalystReviewInboxItem[];
  const admission = buildAdmission(combinedItems, items, projected);
  const counts = Object.fromEntries([
    ...ANALYST_REVIEW_KINDS.map((kind) => [kind, 0]), ['all', items.length], ['overdue', 0],
  ]) as Record<AnalystReviewKind | 'all' | 'overdue', number>;
  for (const item of items) {
    counts[item.kind] += 1;
    if (item.dueAt !== null && Date.parse(item.dueAt) <= nowMs) counts.overdue += 1;
  }
  return {
    items,
    counts,
    admission,
    truncated: !admission.totalIsExact || admission.omittedAtLeast > 0,
    limitations: [
      'This review queue makes no request and does not change its source records.',
      'Partial, unavailable and inconclusive evidence remains open for review; it is not treated as absence or safety.',
      'A lifecycle decision applies only to the exact retained evidence. Material change, expiry or unavailable source evidence returns it to review.',
    ],
  };
}
