// Which queue an item belongs to, and the order of the queues. The inbox, the
// Dashboard and the watchlist all count and rank with these rules. This module
// has no evidence model, so a page that only counts items stays light.

import { normalizeExplicitIsoTimestamp as timestamp } from '../../../../packages/evidence/observation.mts';
import type {
  AnalystReviewCompleteness, AnalystReviewItem, AnalystReviewLifecycle, AnalystReviewPriority, AnalystReviewQueue,
} from '../../../../packages/contracts/analyst-review-state-contract.mts';

export { ANALYST_REVIEW_QUEUE_OPTIONS, type AnalystReviewQueue } from '../../../../packages/contracts/analyst-review-state-contract.mts';

export type AnalystReviewInboxItem = AnalystReviewItem & Readonly<{ lifecycle: AnalystReviewLifecycle }>;

export function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

const PRIORITY_RANK: Record<AnalystReviewPriority, number> = { urgent: 0, high: 1, normal: 2 };
const COMPLETENESS_RANK: Record<AnalystReviewCompleteness, number> = { inconclusive: 0, partial: 1, complete: 2 };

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

/** Work for the analyst now. The Dashboard and the inbox both count it with this rule. */
export function analystReviewItemNeedsAttention(item: AnalystReviewInboxItem, now: unknown): boolean {
  const queue = analystReviewQueue(item, now);
  return queue === 'needs_action' || queue === 'changed';
}

export function analystReviewQueueMembership(
  item: AnalystReviewInboxItem,
  now: unknown,
): Readonly<{ queue: Exclude<AnalystReviewQueue, 'all'>; reason: string }> {
  const future = futureFollowUp(item, timestamp(now));
  const queue = primaryReviewQueue(item, future);
  if (queue === 'reviewed') return { queue, reason: 'The retained resolved decision still applies. This item is outside the action queues.' };
  if (queue === 'waiting' && !deferredLifecycle(item)) return { queue, reason: 'The retained follow-up time has not arrived.' };
  return { queue, reason: item.lifecycle.reason };
}

export type AdmissionComparableItem = AnalystReviewItem & Readonly<{ lifecycle?: AnalystReviewLifecycle }>;
/** "Changed since review" means that the evidence moved on after a decision. A date that passed is due work instead. */
type ItemLifecycle = Pick<AdmissionComparableItem, 'lifecycle'>;
const changedLifecycle = (item: ItemLifecycle) => item.lifecycle?.invalidated;
const returnedLifecycle = (item: ItemLifecycle) => item.lifecycle?.expired || item.lifecycle?.reviewDue;
const deferredLifecycle = (item: ItemLifecycle) => item.lifecycle?.state === 'expected' || item.lifecycle?.state === 'suppressed';

function primaryReviewQueue(item: ItemLifecycle, future: boolean): Exclude<AnalystReviewQueue, 'all'> {
  if (changedLifecycle(item)) return 'changed';
  if (item.lifecycle?.state === 'resolved') return 'reviewed';
  if (returnedLifecycle(item)) return 'needs_action';
  if (deferredLifecycle(item) || future) return 'waiting';
  return 'needs_action';
}

function lifecycleAdmissionRank(item: ItemLifecycle): number {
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

/** Work for now comes first, then what waits, then what is reviewed. */
export const ADMISSION_WORK = { needs_action: 0, changed: 0, waiting: 1, reviewed: 2 } as const;

/** What ranks one item. Calculate it once for each item, not for each comparison. It reads no text of the item. */
export function admissionKey(item: AdmissionComparableItem, nowMs: number, lifecycle = item.lifecycle) {
  const due = Date.parse(timestamp(item.dueAt) ?? '');
  const judged: ItemLifecycle = lifecycle ? { lifecycle } : {}, queue = primaryReviewQueue(judged, due > nowMs);
  return {
    work: ADMISSION_WORK[queue],
    priority: PRIORITY_RANK[item.priority], overdue: due <= nowMs ? 0 : 1,
    lifecycle: lifecycleAdmissionRank(judged), due: Number.isFinite(due) ? due : Number.POSITIVE_INFINITY,
    completeness: COMPLETENESS_RANK[item.completeness], observed: Date.parse(timestamp(item.observedAt) ?? ''),
    subjectKey: item.subjectKey, id: item.id,
  };
}

export type AdmissionKey = ReturnType<typeof admissionKey>;
export function compareAdmissionKeys(left: AdmissionKey, right: AdmissionKey): number {
  const order = left.work - right.work || left.priority - right.priority || left.overdue - right.overdue
    || left.lifecycle - right.lifecycle || (left.due === right.due ? 0 : left.due - right.due)
    || left.completeness - right.completeness;
  if (order) return order;
  if (Number.isNaN(left.observed) !== Number.isNaN(right.observed)) return Number.isNaN(left.observed) ? -1 : 1;
  if (Number.isFinite(left.observed) && Number.isFinite(right.observed) && left.observed !== right.observed) return right.observed - left.observed;
  return compareCodeUnits(left.subjectKey, right.subjectKey) || compareCodeUnits(left.id, right.id);
}
