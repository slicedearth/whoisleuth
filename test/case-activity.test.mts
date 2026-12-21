import test from 'node:test';
import assert from 'node:assert/strict';
import { createCase, updateCase } from '../packages/cases/case-model.mts';
import { caseActivity, orderedCaseActivity } from '../frontend/src/lib/analysis/case-activity.ts';
import { caseWorkspaceRelationships } from '../frontend/src/lib/analysis/case-workspace-relationships.ts';

const at = '2026-03-01T12:00:00.000Z';
const before = '2026-02-20T12:00:00.000Z';
const after = '2026-04-01T12:00:00.000Z';

function retained(domain = 'activity.example') {
  return createCase({ domain, evidence: { capturedAt: at, firstCapturedAt: before, nameservers: ['ns.shared.example'] } }, at);
}

test('a Case closed after selection refuses an open-only handoff without recording an event', () => {
  const record = retained();
  const patch = { requireOpenCase: true, trailEvent: { kind: 'handoff', summary: 'Prepared a local handoff.' } } as const;
  assert.equal(updateCase([record], record.id, patch, after).record.manualTrail.length, 1);
  assert.throws(() => updateCase([{ ...record, status: 'resolved' }], record.id, patch, after), /Case has closed/);
  assert.deepEqual(record.manualTrail, []);
});

test('Case activity keeps supplied clocks distinct, retains ties and sorts unavailable times last', () => {
  const record = retained();
  record.notes = [
    { id: 'note-1', body: 'Most recent entry', createdAt: after },
    { id: 'note-2', body: 'No timezone', createdAt: '2026-04-01T12:00' },
    { id: 'note-3', body: 'Only a date', createdAt: '2026-03-01' },
  ];
  record.decisions = [{ id: 'decision-1', summary: 'Need more evidence', rationale: 'Sources disagree',
    confidence: 'low', confidenceBasis: 'Two observations', evidencePinIds: [], createdAt: '2026-03-01T13:00:00+01:00' }];
  record.sightings = [{ id: 'sighting-1', category: 'website', state: 'reported_by_provider', sourceClass: 'provider',
    observedAt: after, source: 'Route', createdAt: before, evidencePinId: null, completeness: 'partial', limitations: [] }];
  const original = structuredClone(record);
  const { events } = caseActivity(record);
  const newest = orderedCaseActivity(events, 'All', false);
  assert.deepEqual(newest.map(event => event.at), [after, at, at, before, null, null]);
  assert.deepEqual(orderedCaseActivity(events, 'All', true).map(event => event.at), [before, at, at, after, null, null]);
  const evidence = orderedCaseActivity(events, 'Evidence', false);
  assert.equal(evidence.length, 2);
  assert.equal(evidence[0]?.snapshotId, record.evidenceHistory[0]?.id);
  assert.equal(evidence[0]?.clock, 'Last observed');
  assert.match(evidence[0]!.detail, /first observed:/u);
  assert.match(evidence[1]!.detail, /provider · partial · observed:/u);
  assert.deepEqual(orderedCaseActivity(events, 'Response', false), []);
  assert.deepEqual(record, original);
});

test('event rows keep destinations private and separate provider reports, unapplied events and independent reviews', () => {
  const sensitive = 'https://secret.example/retained-path?private=value';
  const record = createCase({ domain: 'activity.example', note: sensitive,
    action: { type: 'internal_review', recipient: sensitive, contactSource: sensitive, followUpAt: after },
    trailEvent: { kind: 'review', summary: 'Initial review', target: sensitive },
    evidencePin: { label: 'Test', source: sensitive, value: sensitive },
  }, at);
  const action = record.actions[0]!;
  action.historyOmitted = 3;
  action.history.push({ ...action.history[0]!, id: 'not-applied', occurredAt: before, sourceClass: 'provider',
    nextState: 'terminal', providerOutcome: 'provider_reports_resolved', applied: false, reference: sensitive });
  record.observedEffects.reviews.push({ id: 'review', state: 'unavailable', sourceClass: 'analyst', observedAt: before,
    source: sensitive, completeness: 'partial', limitations: [], evidencePinId: null, sightingId: null, followUpAt: after, createdAt: at });
  record.closures.preV13HistoryUnavailable = true;
  const activity = caseActivity(record);
  assert.doesNotMatch(JSON.stringify(activity), /secret|retained-path|private=value/u);
  assert.equal(activity.events.some(row => row.at === after), false);
  const rows = orderedCaseActivity(activity.events, 'Response', true);
  assert.equal(rows.length, 3);
  assert.match(rows[0]!.detail, /not applied.*provider reports resolved/u);
  assert.match(rows[2]!.title, /Independent review · unavailable/u);
  assert.match(activity.limitations.join(' '), /3 omitted events.*Closures: earlier history unavailable/u);
});

test('Case detail counts empty, ambiguous and same-domain incidents without borrowing their evidence', () => {
  const current = retained(), duplicate = retained(), other = retained('other.example');
  const empty = createCase({ domain: 'empty.example' }, at);
  const ambiguous = retained('ambiguous.example');
  ambiguous.evidenceHistory.push({ ...ambiguous.evidenceHistory[0]!, id: 'tied', nameservers: [] });
  const records = [current, duplicate, other, empty, ambiguous];
  for (const input of [records, [...records].reverse()]) {
    const group = caseWorkspaceRelationships(input, current.id).groups[0]!;
    assert.deepEqual(group.cases.map(item => item.id), [current.id, other.id]);
    assert.equal(group.workspaceCaseCount, 5);
    assert.equal(group.localFrequencyPercent, 100);
    assert.match(group.commonalityExplanation ?? '', /Coverage: 2 of 5 workspace cases/);
  }
});

test('related Case pivots exclude ambiguous latest observations and never choose between duplicate domains', () => {
  const current = retained();
  const other = retained('other.example');
  const distinct = caseWorkspaceRelationships([current, other], current.id);
  assert.equal(distinct.groups[0]?.label, 'Shared nameserver set');
  const duplicate = retained(other.domain);
  for (const records of [[current, other, duplicate], [duplicate, other, current]]) {
    const result = caseWorkspaceRelationships(records, current.id);
    assert.equal(result.truncated, true);
    assert.equal(result.groups.length, 0);
  }
  other.evidenceHistory.push({ ...other.evidenceHistory[0]!, id: 'other-at-same-time', nameservers: [] });
  assert.deepEqual(caseWorkspaceRelationships([current, other], current.id).groups, []);
  const tied = caseActivity(other).events;
  assert.equal(tied.length, 2);
  assert.ok(tied.every(row => /no unique before-and-after order/u.test(row.detail)));
});
