import type { CaseRecord } from './case-model.ts';
import { caseSavedNotesHref } from './case-response-stage.ts';
import { caseStatusIsClosed } from './case-record-decisions.ts';
import { analystReviewAttentionHref, analystReviewNeedsAttention } from './analyst-review-attention.ts';
import type { AnalystReviewInbox } from './analyst-review-inbox.ts';
import type {
  AnalystReviewLifecycle,
} from './analyst-review-state.ts';
import type {
  BrowserLocalCollectionDocumentMap,
  BrowserLocalCollectionId,
} from '../browser-local-data-definitions.ts';

export const DASHBOARD_REQUIRED_COLLECTION_IDS = Object.freeze([
  'cases',
  'campaigns',
  'brand_profiles',
  'watchlists',
  'shortlist',
  'ct_history',
  'detection_rules',
  'relationship_observations',
  'bulk_sessions',
  'website_snapshots',
  'investigation_templates',
  'bulk_review',
  'analyst_review_state',
] as const satisfies readonly BrowserLocalCollectionId[]);

export type DashboardWorkspaceState = 'loading' | 'first_use' | 'returning' | 'unavailable';

export const DASHBOARD_ATTENTION_PREVIEW_SIZE = 3;

export type DashboardAttentionItem = Readonly<{
  subjectKey: string;
  title: string;
  detail: string;
  href: string;
  caseLink?: Pick<CaseRecord, 'id' | 'domain' | 'updatedAt' | 'status'>;
  savedNotesHref?: string;
  lifecycle: AnalystReviewLifecycle;
  dueAt: string | null;
  source: string;
}>;

export type DashboardAttentionSummary = Readonly<{
  items: readonly DashboardAttentionItem[];
  attentionNeeded: number;
  overdue: number;
  changedSinceReview: number;
  expired: number;
  dueFollowUps: number;
  openCases: number;
  watchlists: number;
  truncated: boolean;
  limitedReview: boolean;
}>;

function arrayLength(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

export function dashboardCollectionRecordCount(
  collection: BrowserLocalCollectionId,
  document: unknown,
): number {
  if (collection === 'watchlists') return Object.keys(document as BrowserLocalCollectionDocumentMap['watchlists']).length;
  if (collection === 'ct_history') return (document as BrowserLocalCollectionDocumentMap['ct_history']).entries.length;
  if (collection === 'bulk_review') {
    const store = document as BrowserLocalCollectionDocumentMap['bulk_review'];
    return store.presets.length + store.rows.length;
  }
  if (collection === 'analyst_review_state') {
    return (document as BrowserLocalCollectionDocumentMap['analyst_review_state']).records.length;
  }
  return arrayLength(document);
}

export function dashboardWorkspaceState(
  results: readonly Readonly<{ status: 'ready'; count: number } | { status: 'unavailable' }>[],
): DashboardWorkspaceState {
  if (results.some((result) => result.status === 'ready' && result.count > 0)) return 'returning';
  if (results.some((result) => result.status === 'unavailable')) return 'unavailable';
  return results.length === DASHBOARD_REQUIRED_COLLECTION_IDS.length ? 'first_use' : 'loading';
}

function safeTime(value: string | null): number {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
}

/** Only the visible preview offers direct Case links. Other subjects and off-screen
 * queue items must not displace a recent Case, even at the same hostname. */
export function dashboardRecentCases(records: readonly CaseRecord[], summary: DashboardAttentionSummary | null) {
  const featured = new Set(summary?.items.slice(0, DASHBOARD_ATTENTION_PREVIEW_SIZE).map(item => item.caseLink?.id));
  return records.filter(record => !featured.has(record.id))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id))
    .slice(0, 5);
}

export function buildDashboardAttentionSummary(input: Readonly<{
  inbox: Pick<AnalystReviewInbox, 'items' | 'truncated'>;
  cases: readonly CaseRecord[];
  watchlistCount: number;
  now?: string;
}>): DashboardAttentionSummary {
  const now = typeof input.now === 'string' && Number.isFinite(Date.parse(input.now))
    ? new Date(input.now).toISOString()
    : new Date(0).toISOString();
  const cases = new Map(input.cases.map(record => [record.id, record]));
  const bySubject = new Map<string, DashboardAttentionItem>();
  for (const item of input.inbox.items) {
    if (!analystReviewNeedsAttention(item.lifecycle)) continue;
    const record = item.kind === 'case' && item.caseId ? cases.get(item.caseId) : undefined;
    bySubject.set(item.subjectKey, {
      subjectKey: item.subjectKey,
      title: item.title,
      detail: item.kind === 'case' ? 'Awaiting an analyst decision.' : item.detail,
      href: analystReviewAttentionHref(item.subjectKey),
      ...(record ? { caseLink: { id: record.id, domain: record.domain, updatedAt: record.updatedAt, status: record.status } } : {}),
      ...(record?.notes.length ? { savedNotesHref: caseSavedNotesHref(record.id) } : {}),
      lifecycle: item.lifecycle,
      dueAt: item.dueAt,
      source: item.source,
    });
  }
  const all = [...bySubject.values()].sort((left, right) => (
    safeTime(left.dueAt) - safeTime(right.dueAt)
    || left.title.localeCompare(right.title, 'en')
    || left.subjectKey.localeCompare(right.subjectKey, 'en')
  ));
  const nowMs = Date.parse(now);
  return {
    items: all.slice(0, 20),
    attentionNeeded: all.length,
    overdue: all.filter((item) => item.dueAt !== null && Date.parse(item.dueAt) <= nowMs).length,
    changedSinceReview: all.filter((item) => item.lifecycle.invalidated || item.lifecycle.recurred).length,
    expired: all.filter((item) => item.lifecycle.expired).length,
    dueFollowUps: all.filter((item) => item.lifecycle.reviewDue || (item.dueAt !== null && Date.parse(item.dueAt) <= nowMs)).length,
    openCases: input.cases.filter((record) => !caseStatusIsClosed(record.status)).length,
    watchlists: Math.max(0, Math.trunc(input.watchlistCount)),
    truncated: all.length > 20,
    limitedReview: input.inbox.truncated,
  };
}
