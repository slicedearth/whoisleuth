import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import candidateWatchInput from './fixtures/brand-candidate-workflow/candidate-watch-input-v1.json' with { type: 'json' };
import { normalizeBrandProfile } from '../packages/workspace/brand-profile-model.mts';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { buildWorkspaceReviewInbox } from '../frontend/src/lib/analysis/workspace-review-inbox.ts';
import { requiredValue } from './value-assertions.mts';

import {
  DASHBOARD_REQUIRED_COLLECTION_IDS,
  buildDashboardAttentionSummary,
  dashboardRecentCases,
  dashboardWorkspaceState,
} from '../frontend/src/lib/analysis/dashboard-workspace-state.ts';
import {
  ANALYST_REVIEW_REQUIRED_COLLECTION_IDS,
  analystReviewRequiredSourceState,
} from '../frontend/src/lib/analysis/analyst-review-source-state.ts';
import {
  analystReviewLifecycle,
  analystReviewMaterialFingerprint,
  analystReviewSubjectKey,
  emptyAnalystReviewStateStore,
  setAnalystReviewDecision,
  type AnalystReviewItem,
} from '../frontend/src/lib/analysis/analyst-review-state.ts';

const NOW = '2026-08-23T04:00:00.000Z';

function item(fingerprint = analystReviewMaterialFingerprint(['first'])): AnalystReviewItem {
  return {
    id: 'dashboard-review',
    kind: 'comparison',
    evidenceFamily: 'comparison',
    subjectKey: analystReviewSubjectKey('comparison', ['dashboard-review']),
    materialFingerprint: fingerprint,
    requiresExpiry: true,
    priority: 'high',
    title: 'Review retained material change',
    detail: 'A retained comparison changed after an explicit review.',
    source: 'Retained comparison',
    sourceIds: ['comparison_ledger'],
    caseDomain: 'dashboard.example',
    observedAt: NOW,
    dueAt: '2026-08-23T03:00:00.000Z',
    age: 'current',
    completeness: 'complete',
    nextAction: 'review',
    rankingReason: 'The explicit due time has arrived.',
    href: '/monitor?view=timeline',
    retryHref: null,
    caseId: null,
    campaignIds: [],
    dismissalTarget: null,
  };
}

describe('Dashboard workspace and attention states', () => {
  test('requires every Review Item source before reporting a count', () => {
    const ready = Object.fromEntries(ANALYST_REVIEW_REQUIRED_COLLECTION_IDS.map((collection) => [collection, 'ready'])) as Record<(typeof ANALYST_REVIEW_REQUIRED_COLLECTION_IDS)[number], 'ready'>;
    assert.equal(analystReviewRequiredSourceState(ready), 'ready');
    assert.equal(analystReviewRequiredSourceState({ ...ready, detection_rules: 'unavailable' }), 'unavailable');
    assert.equal(analystReviewRequiredSourceState({ ...ready, website_snapshots: 'unavailable' }), 'unavailable');
    assert.equal(analystReviewRequiredSourceState({ ...ready, website_snapshots: 'loading' }), 'loading');
  });

  test('distinguishes loading, genuine first use, unavailable, and returning work', () => {
    const empty = DASHBOARD_REQUIRED_COLLECTION_IDS.map(() => ({ status: 'ready' as const, count: 0 }));
    assert.equal(dashboardWorkspaceState(empty.slice(0, -1)), 'loading');
    assert.equal(dashboardWorkspaceState(empty), 'first_use');
    assert.equal(dashboardWorkspaceState(empty.map((entry, index) => index === 2 ? { status: 'unavailable' as const } : entry)), 'unavailable');
    assert.equal(dashboardWorkspaceState(empty.map((entry, index) => index === 0 ? { status: 'ready' as const, count: 1 } : entry)), 'returning');
  });

  test('only visible Case actions displace a recent Case, never a shared hostname or a related review', () => {
    const records = Array.from({ length: 9 }, (_, index) => ({
      ...createCase({ domain: 'shared.example', note: 'Local note' }, NOW), id: `case-${index}`,
    }));
    const reviews = records.map((record, index): AnalystReviewItem => {
      const kind = index === 0 ? 'comparison' : 'case';
      return {
        ...item(),
        title: `Review ${record.domain}`,
        kind,
        evidenceFamily: kind,
        subjectKey: analystReviewSubjectKey(kind, [record.id]),
        caseId: record.id,
        caseDomain: record.domain,
        dueAt: `2026-08-22T0${index}:00:00.000Z`,
      };
    });
    const summary = buildDashboardAttentionSummary({
      inbox: {
        items: reviews.map(review => ({ ...review, lifecycle: analystReviewLifecycle(review, emptyAnalystReviewStateStore(), NOW) })),
        truncated: false,
      },
      cases: records, watchlistCount: 0, now: NOW,
    });
    assert.equal(summary.attentionNeeded, 9);
    assert.equal(summary.items[0]?.caseLink, undefined);
    assert.equal(summary.items[1]?.caseLink?.id, 'case-1');
    assert.equal(summary.items[1]?.caseLink?.updatedAt, NOW);
    assert.equal(summary.items[1]?.savedNotesHref, '/cases?case=case-1&section=history#case-saved-notes-case-1');
    assert.deepEqual(dashboardRecentCases(records, summary).map(record => record.id),
      ['case-0', 'case-3', 'case-4', 'case-5', 'case-6']);
    assert.deepEqual(dashboardRecentCases(records, null), records.slice(0, 5));
  });

  test('uses retained Brand candidate decisions in both the Inbox and Dashboard attention', () => {
    const { selection } = candidateWatchInput;
    const profile = requiredValue(normalizeBrandProfile({
      id: selection.brandProfileId, name: 'Example Brand', officialDomains: ['brand.example'],
      createdAt: NOW, updatedAt: NOW, candidateObservations: selection.candidates,
    }));
    const input = {
      profiles: [profile], cases: [], bulkSessions: [], watchlists: {}, websiteSnapshots: [],
      detectionRules: [], reviewState: emptyAnalystReviewStateStore(),
    };
    const summarize = (inbox: ReturnType<typeof buildWorkspaceReviewInbox>) => buildDashboardAttentionSummary({
      inbox, cases: [], watchlistCount: 0, now: NOW,
    });
    const open = buildWorkspaceReviewInbox(input, NOW);
    assert.equal(open.items.length, 1);
    assert.equal(summarize(open).items[0]?.subjectKey, open.items[0]?.subjectKey);
    const reviewState = setAnalystReviewDecision(input.reviewState, requiredValue(open.items[0]), {
      disposition: 'expected', rationale: 'Reviewed this exact nomination.', reviewedAt: NOW,
      expiresAt: '2026-08-24T04:00:00.000Z',
    });
    const reviewed = buildWorkspaceReviewInbox({ ...input, reviewState }, NOW);
    assert.equal(reviewed.items[0]?.lifecycle.state, 'expected');
    assert.equal(summarize(reviewed).attentionNeeded, 0);
  });

  test('counts changed-since-review only from explicit fingerprint-bound lifecycle state', () => {
    const reviewed = setAnalystReviewDecision(emptyAnalystReviewStateStore(), item(), {
      disposition: 'resolved',
      rationale: 'The exact retained comparison was reviewed.',
      reviewedAt: '2026-08-23T01:00:00.000Z',
    });
    const changed = item(analystReviewMaterialFingerprint(['second']));
    const lifecycle = analystReviewLifecycle(changed, reviewed, NOW);
    const summary = buildDashboardAttentionSummary({
      inbox: { items: [{ ...changed, lifecycle }], truncated: true },
      cases: [],
      watchlistCount: 0,
      now: NOW,
    });
    assert.equal(lifecycle.invalidated, true);
    assert.equal(lifecycle.recurred, true);
    assert.equal(summary.changedSinceReview, 1);
    assert.equal(summary.overdue, 1);
    assert.equal(summary.attentionNeeded, 1);
    assert.equal(summary.limitedReview, true);
    assert.equal(summary.truncated, false);
    const destination = new URL(summary.items[0]!.href, 'https://example.test');
    assert.equal(destination.pathname, '/monitor');
    assert.equal(destination.searchParams.get('attention'), '1');
    assert.equal(destination.searchParams.get('review'), changed.subjectKey);

    const neverReviewed = item(analystReviewMaterialFingerprint(['unreviewed']));
    const unreviewedSummary = buildDashboardAttentionSummary({
      inbox: { items: [{ ...neverReviewed, lifecycle: analystReviewLifecycle(neverReviewed, emptyAnalystReviewStateStore(), NOW) }], truncated: false },
      cases: [],
      watchlistCount: 0,
      now: NOW,
    });
    assert.equal(unreviewedSummary.changedSinceReview, 0);
    assert.equal(unreviewedSummary.limitedReview, false);
  });
});
