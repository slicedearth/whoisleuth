import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  analystReviewQueue,
  analystReviewTimeLabel,
  analystReviewQueueMembership,
  analystReviewWaitingReasons,
  analystReviewQueues,
  compareAnalystReviewAdmission,
  buildAnalystReviewInbox,
  filterAnalystReviewItems,
  MAX_ANALYST_REVIEW_ITEMS,
  retainTopAnalystReviewItems,
} from '../frontend/src/lib/analysis/analyst-review-inbox.ts';
import {
  analystReviewMaterialFingerprint,
  analystReviewSubjectKey,
  emptyAnalystReviewStateStore,
  setAnalystReviewDecision,
  type AnalystReviewItem,
} from '../frontend/src/lib/analysis/analyst-review-state.ts';
import type { CaseRecord } from '../frontend/src/lib/analysis/case-model.ts';
import { createCase } from '../packages/cases/case-model.mts';
import { projectWatchlistReviews } from '../packages/monitoring/watchlist-context-review.mts';
import type { BulkSession } from '../frontend/src/lib/analysis/bulk-session-model.ts';
import type { WatchlistCollection } from '../frontend/src/lib/analysis/watchlist-store.ts';
import { postClosureFixture } from './post-closure-fixture.mts';

const NOW = '2026-07-28T08:00:00.000Z';
const watched = (collection: WatchlistCollection) => ({ collection, reviews: projectWatchlistReviews(collection, NOW) });

test('one exact-object return is queued even without a dated follow-up', () => {
  const { closed, returned, returnAt, review } = postClosureFixture();
  const inspect = (record: CaseRecord, at = returnAt) => buildAnalystReviewInbox({ cases: [record] }, at).items
    .filter(item => item.kind === 'observed_effect_review');
  const rows = inspect(returned);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.dueAt, null);
  assert.equal(rows[0]!.nextAction, 'review');
  assert.equal(rows[0]!.observedAt, returnAt);
  assert.equal(new URL(rows[0]!.href, 'https://console.example').searchParams.get('section'), 'response');
  assert.ok(rows[0]!.href.endsWith(returned.closures.records[0]!.id));
  assert.equal(inspect(closed).length, 0);
  assert.equal(inspect(returned, closed.updatedAt).length, 0);
  for (const options of [{ other: true }, { comparable: false }, { completeness: 'partial' }]) {
    assert.equal(inspect(review(closed, returnAt, 'still_observed', options)).length, 0);
  }
  const scheduled = { ...returned, observedEffects: { ...returned.observedEffects, reviews: returned.observedEffects.reviews.map(item =>
    item.observedAt === returnAt ? { ...item, followUpAt: '2026-09-06T10:00:00.000Z' } : item) } };
  assert.equal(inspect(scheduled).length, 1);
  assert.equal(inspect(scheduled)[0]!.dueAt, '2026-09-06T10:00:00.000Z');
});

test('review time labels name the underlying event rather than claiming every time is an observation', () => {
  for (const [kind, label] of [
    ['case', 'Case updated'], ['detection_rule', 'Case updated'],
    ['case_action', 'Action updated'], ['incomplete_packet', 'Action updated'],
    ['suppression', 'Baseline updated'], ['change_window', 'Baseline updated'],
    ['bulk_session', 'Session updated'], ['orphaned_state', 'Last decision'],
    ['watchlist_change', 'Check time'], ['evidence_gap', 'Evidence or assertion time'],
    ['observed_effect_review', 'Observed'], ['comparison', 'Observed'],
    ['desired_posture', 'Observed'], ['certificate', 'Observed'],
  ] as const) assert.equal(analystReviewTimeLabel(kind), label);
});

function caseRecord(): CaseRecord {
  return {
    id: 'case-one',
    domain: 'review.invalid',
    status: 'reviewing',
    disposition: 'unreviewed',
    brandProfileIds: [],
    tags: [],
    notes: [],
    source: 'lookup',
    evidenceHistory: [],
    evidencePins: [],
    decisions: [],
    actions: [{
      id: 'action-one',
      type: 'registrar_report',
      recipient: 'Registrar abuse desk',
      contactSource: 'RDAP',
      routeObservedAt: null,
      routeReviewAfter: null,
      contactLimitations: ['Role address not independently verified.'],
      dueAt: '2026-07-27T08:00:00.000Z',
      state: 'ready_for_review',
      reference: null,
      followUpAt: null,
      providerOutcome: null,
      outcome: null,
      originActionId: null,
      history: [{
        id: 'event-create', previousState: null, nextState: 'drafting',
        occurredAt: '2026-07-26T08:00:00.000Z', sourceClass: 'analyst', provenance: 'fixture_creation',
        reference: null, evidencePinId: null, limitations: [], providerOutcome: null,
        outcomeDetail: null, originActionId: null, applied: true,
      }, {
        id: 'event-ready', previousState: 'drafting', nextState: 'ready_for_review',
        occurredAt: '2026-07-27T08:00:00.000Z', sourceClass: 'analyst', provenance: 'fixture_readiness_review',
        reference: null, evidencePinId: null, limitations: [], providerOutcome: null,
        outcomeDetail: null, originActionId: null, applied: true,
      }],
      historyOmitted: 0,
      historyLimitations: [],
      createdAt: '2026-07-26T08:00:00.000Z',
      metadataUpdatedAt: '2026-07-26T08:00:00.000Z',
      updatedAt: '2026-07-27T08:00:00.000Z',
    }],
    assertions: [],
    manualTrail: [],
    sightings: [],
    observedEffects: { reviews: [], omitted: 0, preV13HistoryUnavailable: false, limitations: [] },
    closures: { records: [], omitted: 0, preV13HistoryUnavailable: false, limitations: [] },
    createdAt: '2026-07-26T08:00:00.000Z',
    updatedAt: '2026-07-27T08:00:00.000Z',
  };
}

function bulkSession(): BulkSession {
  return {
    id: 'bulk-one',
    name: 'Candidate review',
    mode: 'deep',
    state: 'partial',
    inputDigest: `sha256:${'a'.repeat(64)}`,
    domains: ['one.invalid', 'two.invalid'],
    results: [],
    startedAt: '2026-07-27T07:00:00.000Z',
    updatedAt: '2026-07-27T09:00:00.000Z',
    completedAt: null,
    profileContext: {
      sourceState: 'ready',
      activeProfileId: null,
      profileUpdatedAt: null,
      limitation: '',
    },
  };
}

function watchlists(domain = 'changed.invalid'): WatchlistCollection {
  return {
    Priority: {
      domainMetadata: [],
      updatedAt: '2026-07-27T10:00:00.000Z',
      results: [{ domain, availability: 'registered', observedAt: '2026-07-27T10:00:00.000Z' } as WatchlistCollection[string]['results'][number]],
      baseline: [],
      history: [{
        checkedAt: '2026-07-27T10:00:00.000Z',
        mode: 'deep',
        resultCount: 2,
        conclusiveCount: 1,
        changeCount: 1,
        omittedChanges: 0,
        changes: [{ domain, field: 'hasMx', before: false, after: true, kind: 'mail_activated', tone: 'warning' }],
      }],
    },
  };
}

describe('analyst review inbox', () => {
  test('uses source times instead of recent Case edits and keeps unavailable dates unknown', () => {
    const record = createCase({ domain: 'review-clock.example', evidencePin: {
      label: 'Limited retained observation', value: 'Unavailable', field: 'tls.issuer', source: 'Fixture source',
      observedAt: '2026-06-01T00:00:00Z', completeness: 'partial', limitations: ['Source incomplete.'],
    } }, NOW);
    const gap = buildAnalystReviewInbox({ cases: [record] }, NOW).items.find((entry) => entry.kind === 'evidence_gap')!;
    assert.equal(gap.observedAt, '2026-06-01T00:00:00.000Z');
    assert.equal(gap.age, 'stale');
    const undated = { ...record, evidencePins: record.evidencePins.map((pin) => ({ ...pin, observedAt: '' })) };
    const unknown = buildAnalystReviewInbox({ cases: [undated] }, NOW).items.find((entry) => entry.kind === 'evidence_gap')!;
    assert.equal(unknown.observedAt, '');
    assert.equal(unknown.age, 'unknown');
    const session = bulkSession();
    for (const updatedAt of ['', '2026-02-30T00:00:00Z', '2026-07-27T09:00:00']) {
      const projected = buildAnalystReviewInbox({ bulkSessions: [{ ...session, updatedAt }] }, NOW).items[0]!;
      assert.equal(projected.observedAt, '');
      assert.equal(projected.age, 'unknown');
    }
  });

  test('an older list gives each changed domain one review, whatever the order of its history', () => {
    const source = watchlists();
    const older = source.Priority!.history[0]!;
    const results = [...source.Priority!.results, { ...source.Priority!.results[0]!, domain: 'recent.example' }];
    const recent = { ...older, checkedAt: '2026-07-28T07:00:00Z', changes: older.changes.map((change) => ({ ...change, domain: 'recent.example' })) };
    const project = (history: WatchlistCollection[string]['history']) => buildAnalystReviewInbox({ watchlists: watched({ Priority: { ...source.Priority!, results, history } }) }, NOW).items
      .filter(item => item.caseDomain !== null).map(item => [item.caseDomain, item.observedAt, item.age, item.completeness]).sort();
    // The older format kept only the time of the list's check, which does not say when either domain was observed.
    const separate = [['changed.invalid', '', 'unknown', 'partial'], ['recent.example', '', 'unknown', 'partial']];
    assert.deepEqual(project([older, recent]), separate);
    assert.deepEqual(project([recent, older]), separate);
    assert.deepEqual(project([{ ...older, checkedAt: null }, recent]), separate);
    const dated = { ...recent, changes: recent.changes.map(change => ({ ...change, observedAt: '2026-07-28T06:00:00.000Z' })) };
    assert.equal(project([older, dated])[1]![1], '2026-07-28T06:00:00.000Z', 'a recorded time of the domain itself is kept');
  });

  test('orders unknown dates and then newest observations without a non-finite comparator', () => {
    const first = buildAnalystReviewInbox({ cases: [caseRecord()] }, NOW).items[0]!;
    const old = { ...first, dueAt: null, observedAt: '2026-06-01T00:00:00Z' };
    const recent = { ...old, observedAt: NOW };
    const undated = { ...old, observedAt: '', dueAt: 'not a date' };
    assert.ok(compareAnalystReviewAdmission(undated, recent, NOW) < 0);
    assert.ok(compareAnalystReviewAdmission(recent, old, NOW) < 0);
    assert.equal(compareAnalystReviewAdmission(undated, { ...undated }, NOW), 0);
  });
  test('combines retained work without changing source semantics', () => {
    const inbox = buildAnalystReviewInbox({
      cases: [caseRecord()],
      watchlists: watched(watchlists()),
      bulkSessions: [bulkSession()],
    }, NOW);
    // The changed domain and the unconfirmed half of the same check are separate facts.
    assert.equal(inbox.counts.all, 5);
    assert.equal(inbox.counts.overdue, 1);
    assert.equal(inbox.items[0]?.kind, 'case_action');
    assert.deepEqual(inbox.items.filter((item) => item.kind === 'watchlist_change').map(item => [item.caseDomain, item.completeness]).sort(), [[null, 'partial'], ['changed.invalid', 'partial']]);
    assert.equal(inbox.items.find((item) => item.kind === 'case')?.completeness, 'inconclusive');
    assert.equal(inbox.items.find((item) => item.kind === 'bulk_session')?.href, '/bulk#bulk-sessions-title');
    assert.equal(inbox.admission.displayed, 5);
    assert.equal(inbox.admission.totalAtLeast, 5);
    assert.equal(inbox.admission.omittedAtLeast, 0);
    assert.equal(inbox.admission.totalIsExact, true);
    assert.equal(inbox.truncated, false);
  });

  test('groups the main queue around analyst action rather than item taxonomy', () => {
    const inbox = buildAnalystReviewInbox({
      cases: [caseRecord()],
      watchlists: watched(watchlists()),
      bulkSessions: [bulkSession()],
    }, NOW);
    assert.equal(analystReviewQueue(inbox.items.find((item) => item.kind === 'watchlist_change')!, NOW), 'needs_action', 'nothing was reviewed before');
    assert.equal(analystReviewQueue(inbox.items.find((item) => item.kind === 'case_action')!, NOW), 'needs_action');
    assert.equal(analystReviewQueue(inbox.items.find((item) => item.kind === 'bulk_session')!, NOW), 'needs_action');
    const reviewed = inbox.items.find((item) => item.kind === 'case_action')!;
    assert.equal(analystReviewQueue({
      ...reviewed,
      lifecycle: { ...reviewed.lifecycle, state: 'resolved' },
    }, NOW), 'reviewed');
    const changed = inbox.items.find((item) => item.kind === 'watchlist_change')!;
    assert.equal(analystReviewQueue({
      ...changed,
      lifecycle: { ...changed.lifecycle, state: 'expected' },
    }, NOW), 'waiting');
  });

  test('queue membership and its explanation share the same decision and priority', () => {
    const record = caseRecord();
    const item = buildAnalystReviewInbox({ cases: [record] }, NOW).items[0]!;
    const changedReason = 'Material evidence changed after the saved decision.';
    const cases = [
      { item, queue: 'needs_action', reason: /No analyst lifecycle decision/u },
      { item: { ...item, dueAt: '2026-07-29T00:00:00.000Z' }, queue: 'waiting', reason: /follow-up time has not arrived/u },
      { item: { ...item, lifecycle: { ...item.lifecycle, state: 'resolved' as const } }, queue: 'reviewed', reason: /outside the action queues/u },
      { item: { ...item, lifecycle: { ...item.lifecycle, state: 'resolved' as const, invalidated: true, reason: changedReason } }, queue: 'changed', reason: /Material evidence changed/u },
    ];
    for (const entry of cases) {
      const membership = analystReviewQueueMembership(entry.item, NOW);
      assert.equal(membership.queue, entry.queue);
      assert.equal(analystReviewQueue(entry.item, NOW), entry.queue);
      assert.match(membership.reason, entry.reason);
    }
    assert.equal(analystReviewQueueMembership({ ...item, dueAt: '2026-07-29T00:00:00.000Z' }, 'unavailable').queue, 'needs_action');
  });

  test('waiting dependencies overlap action queues without inventing a date or changing records', () => {
    const record = caseRecord();
    const action = record.actions[0]!;
    action.dueAt = null;
    action.followUpAt = null;
    const before = structuredClone(record);
    const inbox = buildAnalystReviewInbox({ cases: [record] }, NOW);
    const queues = analystReviewQueues(inbox.items, NOW);
    assert.deepEqual(queues.waiting, inbox.items);
    assert.deepEqual(queues.needs_action, inbox.items);
    for (const item of inbox.items) {
      assert.deepEqual(analystReviewWaitingReasons(item, NOW).map(reason => reason.kind), ['analyst']);
      assert.equal(item.dueAt, null);
      assert.match(item.href, /^\/cases\?case=case-one&section=(assessment|response)$/u);
    }
    assert.deepEqual(record, before);
    const item = inbox.items[0]!;
    const resolved = { ...item, lifecycle: { ...item.lifecycle, state: 'resolved' as const } };
    assert.deepEqual(analystReviewWaitingReasons(resolved, NOW), []);
    const changed = { ...resolved, lifecycle: { ...resolved.lifecycle, invalidated: true, reason: 'The retained evidence changed.' } };
    const future = { ...item, dueAt: '2026-07-29T08:00:00.000Z' };
    const mixed = [changed, resolved, future, item];
    assert.deepEqual(analystReviewQueues(mixed, NOW), {
      changed: [changed], reviewed: [resolved], needs_action: [item], waiting: [changed, future, item], all: mixed,
    });
    assert.ok(analystReviewWaitingReasons(changed, NOW).some(reason => reason.reason === 'The retained evidence changed.'));
  });

  test('waiting reasons distinguish provider review, missing evidence and prepared but undelivered branches', () => {
    const record = caseRecord();
    const action = record.actions[0]!;
    action.state = 'acknowledged'; action.dueAt = null; action.followUpAt = null;
    const item = () => buildAnalystReviewInbox({ cases: [record] }, NOW).items.find(value => value.kind === 'case_action')!;
    for (const outcome of [null, 'accepted_for_review', 'no_response'] as const) {
      action.providerOutcome = outcome;
      assert.deepEqual(analystReviewWaitingReasons(item(), NOW).map(reason => reason.kind), ['provider']);
    }
    for (const outcome of ['more_information_requested', 'referred_elsewhere', 'rejected_outside_policy_scope', 'partially_remediated', 'provider_reports_resolved'] as const) {
      action.providerOutcome = outcome;
      assert.deepEqual(analystReviewWaitingReasons(item(), NOW).map(reason => reason.kind), ['analyst']);
    }
    action.providerOutcome = 'more_information_requested';
    const request = { ...action.history[1]!, id: 'request', previousState: 'submitted' as const, nextState: 'acknowledged' as const,
      sourceClass: 'provider' as const, providerOutcome: 'more_information_requested' as const,
      evidenceRequest: { id: 'need-page', packetDigestSha256: 'a'.repeat(64), summary: 'Supply the retained page observation',
        dueAt: null, state: 'requested' as const, evidencePinIds: [], rationale: '', previousEventIds: [] } };
    action.history.push(request);
    const pending = item();
    assert.equal(pending.dueAt, null);
    assert.deepEqual(pending.waitingOn, [{ kind: 'evidence', reason: 'Evidence requested: Supply the retained page observation' }]);
    action.history.push({ ...request, id: 'prepared', sourceClass: 'analyst', evidenceRequest: {
      ...request.evidenceRequest, state: 'prepared', evidencePinIds: ['retained-pin'], previousEventIds: ['request'],
    } });
    const prepared = item();
    assert.match(prepared.waitingOn![0]!.reason, /^Prepared; delivery not recorded:/u);
    assert.notEqual(prepared.materialFingerprint, pending.materialFingerprint);
    action.history.push({ ...request, id: 'unavailable', sourceClass: 'analyst', evidenceRequest: {
      ...request.evidenceRequest, state: 'unavailable', rationale: 'Original bytes unavailable', previousEventIds: ['request'],
    } });
    assert.equal(item().waitingOn!.length, 2, 'concurrent branches remain separate');
    assert.ok(item().waitingOn!.every(reason => reason.reason.startsWith('Concurrent preparations need review:')));
    action.history.push({ ...request, id: 'reconciled', sourceClass: 'analyst', evidenceRequest: {
      ...request.evidenceRequest, state: 'unavailable', rationale: 'Original bytes unavailable', previousEventIds: ['prepared', 'unavailable'],
    } });
    assert.match(item().waitingOn![0]!.reason, /^Cannot provide; response needs review:/u);
    action.state = 'terminal';
    assert.equal(buildAnalystReviewInbox({ cases: [record] }, NOW).items.some(value => value.kind === 'case_action'), false);
  });

  test('waiting time uses the earliest recorded obligation and never hides an overdue action behind a future follow-up', () => {
    const record = caseRecord();
    record.actions[0]!.followUpAt = '2026-07-29T08:00:00.000Z';
    const item = buildAnalystReviewInbox({ cases: [record] }, NOW).items.find(value => value.kind === 'case_action')!;
    assert.equal(item.dueAt, '2026-07-27T08:00:00.000Z');
    assert.equal(item.priority, 'urgent');
    assert.deepEqual(analystReviewQueues([item], NOW).needs_action, [item]);
    assert.equal(analystReviewWaitingReasons(item, NOW).some(reason => reason.kind === 'time'), false);
    const future = { ...item, dueAt: '2026-07-29T08:00:00.000Z' };
    assert.equal(analystReviewWaitingReasons(future, NOW).some(reason => reason.kind === 'time'), true);
    assert.equal(analystReviewWaitingReasons(future, 'unknown').some(reason => reason.kind === 'time'), false);
    assert.equal(analystReviewWaitingReasons(future, future.dueAt).some(reason => reason.kind === 'time'), false);
  });

  test('links a watchlist change directly to one matching Case but not an ambiguous set', () => {
    const matching = caseRecord();
    const target = 'login.review.invalid';
    matching.evidenceHistory = createCase({ domain: matching.domain, evidence: { inputHostname: target, scanDepth: 'deep', availability: 'registered' } }, NOW).evidenceHistory;
    const linked = buildAnalystReviewInbox({ cases: [matching], watchlists: watched(watchlists(target)) }, NOW)
      .items.find((item) => item.kind === 'watchlist_change' && item.caseDomain === target);
    assert.equal(linked?.caseId, matching.id);
    assert.equal(linked?.href, `/monitor?view=watchlists&watchlist=Priority&domain=${target}`);
    assert.match(linked?.detail ?? '', /Related Case: review\.invalid/u);

    const second = caseRecord();
    second.id = 'case-two';
    second.domain = target;
    const ambiguous = buildAnalystReviewInbox({ cases: [matching, second], watchlists: watched(watchlists(target)) }, NOW)
      .items.find((item) => item.kind === 'watchlist_change' && item.caseDomain === target);
    assert.equal(ambiguous?.caseId, null);
    assert.match(ambiguous?.href ?? '', /^\/monitor\?view=watchlists/u);
    assert.match(ambiguous?.detail ?? '', /2 Cases match/u);
  });

  test('projects explicit case evidence gaps without inventing missing facts', () => {
    const record = caseRecord();
    record.disposition = 'suspicious';
    record.evidencePins = [{
      id: 'pin-limited',
      checkpointId: null,
      field: 'whois.registrar',
      category: 'registration',
      label: 'WHOIS registrar',
      value: 'Unavailable',
      source: 'whois',
      sourceState: 'partial',
      sourceSchema: null,
      observedAt: '2026-07-27T08:00:00.000Z',
      collectionDepth: 'deep',
      completeness: 'partial',
      truncated: false,
      transitionExpectation: null,
      limitations: ['The authoritative WHOIS hop did not answer.'],
      createdAt: '2026-07-27T08:00:00.000Z',
    }];
    record.assertions = [{
      id: 'assertion-unknown',
      kind: 'unknown',
      statement: 'The effective registrar contact remains unresolved.',
      rationale: null,
      evidencePinIds: ['pin-limited'],
      state: 'open',
      createdAt: '2026-07-27T08:00:00.000Z',
      updatedAt: '2026-07-27T08:00:00.000Z',
    }];
    const inbox = buildAnalystReviewInbox({ cases: [record] }, NOW);
    const gap = inbox.items.find((item) => item.kind === 'evidence_gap');
    assert.ok(gap);
    assert.equal(inbox.counts.evidence_gap, 1);
    assert.equal(gap.completeness, 'inconclusive');
    assert.match(gap.detail, /1 open unknown · 1 limited evidence pin/i);
    assert.deepEqual(gap.sourceIds, ['analyst_assertion', 'whois']);
    assert.equal(gap.caseDomain, 'review.invalid');
    assert.equal(gap.age, 'current');
    assert.equal(gap.nextAction, 'refresh');
    assert.match(gap.rankingReason, /high priority/i);
    assert.equal(gap.href, '/cases?case=case-one&section=assessment');
    assert.equal(gap.retryHref, '/lookup?q=review.invalid&depth=deep&case=case-one');
    assert.match(gap.dismissalTarget ?? '', /^evidence-gap-review:case-one:[a-f0-9]{64}$/u);
  });

  test('projects scheduled independent observed-effect follow-up without performing a request', () => {
    const record = caseRecord();
    record.observedEffects.reviews = [{
      id: 'effect-review-one', state: 'still_observed', observedAt: '2026-07-27T07:00:00.000Z',
      sourceClass: 'analyst', source: 'Independent fixture review', completeness: 'partial',
      limitations: ['Only the selected path was reviewed.'], evidencePinId: null, sightingId: null,
      followUpAt: '2026-07-28T07:00:00.000Z', createdAt: '2026-07-27T07:00:00.000Z',
    }];
    const inbox = buildAnalystReviewInbox({ cases: [record] }, NOW);
    const followUp = inbox.items.find((item) => item.kind === 'observed_effect_review');
    assert.ok(followUp);
    assert.equal(inbox.counts.observed_effect_review, 1);
    assert.equal(followUp.priority, 'urgent');
    assert.equal(followUp.nextAction, 'follow_up');
    assert.equal(followUp.retryHref, null);
    assert.deepEqual(followUp.sourceIds, ['observed_effect_review']);
  });

  test('filters the queue by source, age, case, severity, and next action', () => {
    const record = caseRecord();
    record.disposition = 'suspicious';
    record.updatedAt = '2026-06-01T08:00:00.000Z';
    record.evidencePins = [{
      id: 'pin-failed',
      checkpointId: null,
      field: 'whois.registrar',
      category: 'registration',
      label: 'WHOIS registrar',
      value: 'Unavailable',
      source: 'whois',
      sourceState: 'failed',
      sourceSchema: null,
      observedAt: '2026-06-01T08:00:00.000Z',
      collectionDepth: 'deep',
      completeness: 'complete',
      truncated: false,
      transitionExpectation: null,
      limitations: ['The source did not answer.'],
      createdAt: '2026-06-01T08:00:00.000Z',
    }];
    const inbox = buildAnalystReviewInbox({ cases: [record], bulkSessions: [bulkSession()] }, NOW);
    const matches = filterAnalystReviewItems(inbox.items, {
      source: 'whois',
      age: 'stale',
      caseQuery: 'REVIEW.',
      priority: 'high',
      nextAction: 'refresh',
    });
    assert.equal(matches.length, 1);
    assert.equal(matches[0]?.kind, 'evidence_gap');
    assert.match(matches[0]?.detail ?? '', /stale observation/u);
    assert.deepEqual(filterAnalystReviewItems(inbox.items, { source: 'bulk' }).map((item) => item.kind), ['bulk_session']);
  });

  test('hides only an explicitly reviewed gap fingerprint and restores a changed gap', () => {
    const record = caseRecord();
    record.disposition = 'suspicious';
    record.assertions = [{
      id: 'assertion-unknown',
      kind: 'unknown',
      statement: 'The effective service remains unresolved.',
      rationale: null,
      evidencePinIds: [],
      state: 'open',
      createdAt: '2026-07-27T08:00:00.000Z',
      updatedAt: '2026-07-27T08:00:00.000Z',
    }];
    const first = buildAnalystReviewInbox({ cases: [record] }, NOW);
    const gap = first.items.find((item) => item.kind === 'evidence_gap');
    assert.ok(gap?.dismissalTarget);
    record.manualTrail = [{
      id: 'trail-dismissal',
      kind: 'review',
      summary: 'Dismissed the current evidence-gap review: Accepted source limitation.',
      target: gap.dismissalTarget,
      createdAt: NOW,
    }];
    assert.equal(buildAnalystReviewInbox({ cases: [record] }, NOW).counts.evidence_gap, 0);

    record.assertions.push({
      ...record.assertions[0]!,
      id: 'assertion-new',
      statement: 'A new contradiction requires review.',
      kind: 'contradiction',
    });
    const changed = buildAnalystReviewInbox({ cases: [record] }, NOW);
    assert.equal(changed.counts.evidence_gap, 1);
    assert.notEqual(changed.items.find((item) => item.kind === 'evidence_gap')?.dismissalTarget, gap.dismissalTarget);
  });

  test('excludes resolved cases, settled actions, unchanged watchlists, and complete sessions', () => {
    const record = caseRecord();
    record.status = 'resolved';
    record.actions[0]!.state = 'terminal';
    const unchanged = watchlists();
    Object.assign(unchanged.Priority!.history[0]!, { changeCount: 0, conclusiveCount: 2, changes: [] });
    const session = bulkSession();
    session.state = 'complete';
    assert.equal(buildAnalystReviewInbox({ cases: [record], watchlists: watched(unchanged), bulkSessions: [session] }, NOW).items.length, 0);
  });

  test('bounds projected output deterministically', () => {
    const cases = Array.from({ length: MAX_ANALYST_REVIEW_ITEMS + 20 }, (_, index) => ({
      ...caseRecord(),
      id: `case-${index}`,
      domain: `review-${index}.invalid`,
      actions: [],
    }));
    const inbox = buildAnalystReviewInbox({ cases }, NOW);
    assert.equal(inbox.items.length, MAX_ANALYST_REVIEW_ITEMS);
    assert.equal(inbox.truncated, true);
    assert.equal(inbox.admission.totalAtLeast, MAX_ANALYST_REVIEW_ITEMS);
    assert.equal(inbox.admission.omittedAtLeast, 0);
    assert.equal(inbox.admission.totalIsExact, false);
  });

  test('admits every projected family through one global order and reports bounded omissions', () => {
    const base = buildAnalystReviewInbox({ cases: [caseRecord()] }, NOW).items[0];
    assert.ok(base);
    const projected = Array.from({ length: MAX_ANALYST_REVIEW_ITEMS }, (_, index): AnalystReviewItem => ({
      ...base,
      id: `ordinary-${index}`,
      evidenceFamily: 'case',
      subjectKey: analystReviewSubjectKey('case', ['ordinary', index]),
      materialFingerprint: analystReviewMaterialFingerprint(['ordinary', index]),
      priority: 'normal',
      dueAt: null,
    }));
    const urgent: AnalystReviewItem = {
      ...base,
      id: 'urgent-certificate',
      kind: 'certificate',
      evidenceFamily: 'certificate_identity',
      subjectKey: analystReviewSubjectKey('certificate_identity', ['urgent-certificate']),
      materialFingerprint: analystReviewMaterialFingerprint(['urgent-certificate']),
      priority: 'urgent',
    };
    const admissions = [{
      omittedAtLeast: { comparison: 17 },
      lowerBoundFamilies: ['comparison' as const],
    }];
    const inbox = buildAnalystReviewInbox({
      projectedItems: [...projected, urgent],
      projectedAdmissions: admissions,
    }, NOW);
    const reversed = buildAnalystReviewInbox({
      projectedItems: [urgent, ...projected].reverse(),
      projectedAdmissions: admissions,
    }, NOW);

    assert.equal(inbox.items.length, MAX_ANALYST_REVIEW_ITEMS);
    assert.ok(inbox.items.some((item) => item.id === urgent.id));
    assert.deepEqual(reversed.items.map((item) => item.id), inbox.items.map((item) => item.id));
    assert.deepEqual(inbox.admission.byEvidenceFamily.certificate_identity, {
      displayed: 1,
      totalAtLeast: 1,
      omittedAtLeast: 0,
      totalIsExact: true,
    });
    assert.deepEqual(inbox.admission.byEvidenceFamily.case, {
      displayed: MAX_ANALYST_REVIEW_ITEMS - 1,
      totalAtLeast: MAX_ANALYST_REVIEW_ITEMS,
      omittedAtLeast: 1,
      totalIsExact: true,
    });
    assert.equal(inbox.admission.totalAtLeast, MAX_ANALYST_REVIEW_ITEMS + 18);
    assert.equal(inbox.admission.omittedAtLeast, 18);
    assert.equal(inbox.admission.totalIsExact, false);
    assert.equal(inbox.truncated, true);
  });

  test('global and per-producer caps retain actionable work before deferred and reviewed candidates', () => {
    const base = buildAnalystReviewInbox({ cases: [caseRecord()] }, NOW).items[0]!;
    function item(id: string, priority: AnalystReviewItem['priority'], dueAt: string | null): AnalystReviewItem {
      const { lifecycle: _lifecycle, ...input } = base;
      return { ...input, id, priority, dueAt, completeness: 'complete', age: 'current',
        subjectKey: analystReviewSubjectKey('case', [id]), materialFingerprint: analystReviewMaterialFingerprint([id]) };
    }
    const open = item('ordinary-open', 'normal', null), upcoming = item('urgent-upcoming', 'urgent', '2026-07-29T00:00:00Z');
    const resolved = item('urgent-resolved', 'urgent', '2026-07-27T00:00:00Z');
    const reviewState = setAnalystReviewDecision(emptyAnalystReviewStateStore(), resolved, { disposition: 'resolved', rationale: 'Reviewed retained evidence.', reviewedAt: NOW });
    const projectedItems = [resolved, upcoming, open];
    assert.deepEqual(retainTopAnalystReviewItems(projectedItems, { now: NOW, limit: 2, reviewState }).items.map(row => row.id), [open.id, upcoming.id]);
    const inbox = buildAnalystReviewInbox({ projectedItems, reviewState }, NOW);
    assert.deepEqual(inbox.items.map(row => [row.id, analystReviewQueue(row, NOW)]), [[open.id, 'needs_action'], [upcoming.id, 'waiting'], [resolved.id, 'reviewed']]);
  });

  test('does not reuse a dismissal across adversarially colliding legacy gap identifiers', () => {
    const record = caseRecord();
    // These two identifiers collided under the retired short dismissal digest.
    const gapPin = (id: string) => ({
      id,
      checkpointId: null,
      field: 'whois.registrar',
      category: 'registration',
      label: 'WHOIS registrar',
      value: 'Unavailable',
      source: 'whois',
      sourceState: 'partial',
      sourceSchema: null,
      observedAt: '2026-07-27T08:00:00.000Z',
      collectionDepth: 'deep' as const,
      completeness: 'partial' as const,
      truncated: false,
      transitionExpectation: null,
      limitations: ['The source did not answer.'],
      createdAt: '2026-07-27T08:00:00.000Z',
    });
    record.evidencePins = [gapPin('3usv5pnjrl0v')];
    const firstTarget = buildAnalystReviewInbox({ cases: [record] }, NOW)
      .items.find((item) => item.kind === 'evidence_gap')?.dismissalTarget;
    record.evidencePins = [gapPin('dqbukzxeanp1')];
    const secondTarget = buildAnalystReviewInbox({ cases: [record] }, NOW)
      .items.find((item) => item.kind === 'evidence_gap')?.dismissalTarget;
    assert.ok(firstTarget);
    assert.ok(secondTarget);
    assert.notEqual(firstTarget, secondTarget);

    record.manualTrail = [{
      id: 'legacy-collision-check',
      kind: 'review',
      summary: 'Reviewed a different evidence gap.',
      target: firstTarget,
      createdAt: NOW,
    }];
    assert.equal(buildAnalystReviewInbox({ cases: [record] }, NOW).counts.evidence_gap, 1);
  });

  test('filters derived recurrence and invalidation without treating either as a permanent disposition', () => {
    const original = caseRecord();
    const initial = buildAnalystReviewInbox({ cases: [original] }, NOW);
    const action = initial.items.find((item) => item.kind === 'case_action');
    assert.ok(action);
    const reviewState = setAnalystReviewDecision(emptyAnalystReviewStateStore(), action, {
      disposition: 'suppressed',
      rationale: 'The exact retained action is temporarily suppressed for fixture review.',
      reviewedAt: '2026-07-28T07:00:00.000Z',
      expiresAt: '2026-07-29T07:00:00.000Z',
    });
    assert.equal(filterAnalystReviewItems(
      buildAnalystReviewInbox({ cases: [original], reviewState }, NOW).items,
      { lifecycle: 'suppressed' },
    ).length, 1);

    const changed = caseRecord();
    changed.actions[0]!.recipient = 'Different reviewed route';
    const invalidated = buildAnalystReviewInbox({ cases: [changed], reviewState }, NOW);
    const recurrent = filterAnalystReviewItems(invalidated.items, { lifecycle: 'recurred' });
    assert.equal(recurrent.length, 1);
    assert.equal(recurrent[0]?.lifecycle.state, 'invalidated');
    assert.equal(recurrent[0]?.lifecycle.recurred, true);
    assert.equal(filterAnalystReviewItems(invalidated.items, { lifecycle: 'invalidated' }).length, 1);
  });

  test('preserves imported lifecycle state as explicitly orphaned when source evidence is unavailable', () => {
    const action = buildAnalystReviewInbox({ cases: [caseRecord()] }, NOW)
      .items.find((item) => item.kind === 'case_action');
    assert.ok(action);
    const reviewState = setAnalystReviewDecision(emptyAnalystReviewStateStore(), action, {
      disposition: 'expected',
      rationale: 'The exact source-qualified action was reviewed before export.',
      reviewedAt: '2026-07-28T07:00:00.000Z',
      expiresAt: '2026-07-29T07:00:00.000Z',
    });
    const importedWithoutEvidence = buildAnalystReviewInbox({ reviewState }, NOW);
    assert.equal(importedWithoutEvidence.items.length, 1);
    assert.equal(importedWithoutEvidence.items[0]?.kind, 'orphaned_state');
    assert.equal(importedWithoutEvidence.items[0]?.lifecycle.state, 'orphaned');
    assert.equal(importedWithoutEvidence.items[0]?.lifecycle.effectiveDisposition, 'open');
    assert.equal(importedWithoutEvidence.items[0]?.completeness, 'inconclusive');
    assert.equal(filterAnalystReviewItems(importedWithoutEvidence.items, { lifecycle: 'orphaned' }).length, 1);
  });
});
