import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeSnapshot } from '../packages/cases/case-evidence-model.mts';
import type { CaseAssertionRecord, CaseDecisionRecord } from '../packages/cases/case-response-records.mts';
import { caseQualityReview } from '../packages/investigation/case-quality-review.mts';
import { claimCaseFixture, CLAIM_CASE_AT } from './case-claim-reproduction-fixture.mts';

const LATER = '2026-09-01T00:00:00.000Z';
const assessment: CaseAssertionRecord = {
  id: 'assessment', kind: 'verified_fact', statement: 'Mail evidence reviewed', rationale: null, state: 'open',
  evidencePinIds: [], createdAt: CLAIM_CASE_AT, updatedAt: CLAIM_CASE_AT,
};
const decision: CaseDecisionRecord = {
  id: 'decision', summary: 'Continue review', rationale: 'Mail observation', confidence: 'low',
  confidenceBasis: 'Limited scope', evidencePinIds: [], createdAt: CLAIM_CASE_AT,
};

test('an old observation is not automatically stale and a resolved question is not outstanding', async () => {
  const { record, pin } = await claimCaseFixture();
  record.evidencePins = [{ ...pin, sourceState: 'complete' }];
  record.assertions = [{ ...assessment, evidencePinIds: [pin.id], evidenceRelations: [{ evidencePinId: pin.id, stance: 'supports' }] },
    { ...assessment, id: 'question', kind: 'unknown', state: 'resolved' }];
  record.decisions = [{ ...decision, evidencePinIds: [pin.id] }];
  const before = structuredClone(record);
  const groups = caseQualityReview(record, '2030-01-01T00:00:00.000Z', () => 'verified');
  assert.deepEqual(groups.flatMap(group => group.items), []);
  assert.deepEqual(record, before);
});

test('missing citations, contrary links, stale evidence and unanswered questions stay distinct and actionable', async () => {
  const { record, pin } = await claimCaseFixture();
  record.evidencePins = [{ ...pin, sourceState: 'stale' }];
  record.decisions = [decision, { ...decision, id: 'cited', evidencePinIds: ['missing'] }];
  record.assertions = [assessment,
    { ...assessment, id: 'alternative', kind: 'hypothesis', evidencePinIds: [pin.id, 'gone'],
      evidenceRelations: [{ evidencePinId: pin.id, stance: 'contradicts' }, { evidencePinId: 'gone', stance: 'unresolved' }] },
    { ...assessment, id: 'question', kind: 'unknown', statement: 'Who can check the source?' },
    { ...assessment, id: 'step', kind: 'next_step', statement: 'Check delivery' }];
  const before = structuredClone(record);
  const groups = caseQualityReview(record, LATER, () => 'missing');
  assert.deepEqual(groups.map(group => group.items.length), [5, 2, 1, 2, 1]);
  assert.match(groups[0]!.items[1]!.reason, /cannot be resolved uniquely/u);
  assert.match(groups[0]!.items[3]!.reason, /marked as supporting/u);
  assert.match(groups[1]!.items[0]!.reason, /opposing sources/u);
  assert.match(groups[2]!.items[0]!.reason, /stale/u);
  assert.deepEqual(groups[3]!.items.map(item => item.subject), ['Who can check the source?', 'Check delivery']);
  assert.match(groups[4]!.items[0]!.reason, /Restore/u);
  assert.deepEqual(record, before);
});

test('staleness does not hide truncation, partial coverage or a missing observation time', async () => {
  const { record, pin } = await claimCaseFixture();
  record.evidencePins = [{ ...pin, sourceState: 'stale', completeness: 'partial', truncated: true, observedAt: null }];
  const groups = caseQualityReview(record, LATER, () => 'verified');
  assert.match(groups[0]!.items[0]!.reason, /partial, truncated.*time unavailable/u);
  assert.match(groups[2]!.items[0]!.reason, /stale/u);
});

test('review checks the publisher window without inferring validity or changing the assertion', async () => {
  const { record } = await claimCaseFixture();
  record.assertions = [{ ...assessment, provenance: { origin: 'external_import', format: 'stix', sourceName: 'Imported review',
    sourceDigestSha256: 'a'.repeat(64), publisher: null, externalId: null, entityType: 'domain', entityValue: record.domain,
    observedAt: CLAIM_CASE_AT, createdAt: null, modifiedAt: null, confidence: null, labels: [], markings: [],
    publisherValidity: { validFrom: CLAIM_CASE_AT, validUntil: LATER } } }];
  const review = (at: string) => caseQualityReview(record, at, () => 'verified')[2]!.items;
  assert.match(review('2026-08-01T00:00:00.000Z').map(row => row.reason).join(' '), /starts/u);
  assert.deepEqual(review(CLAIM_CASE_AT), []);
  assert.match(review(LATER)[0]!.reason, /validity ended/u);
  assert.equal(record.assertions[0]!.state, 'open');
});

test('only comparable, ordered snapshot changes are labelled and later observations are separate prompts', async () => {
  const { record } = await claimCaseFixture();
  record.assertions = [assessment]; record.decisions = [decision];
  const previous = normalizeSnapshot({ capturedAt: CLAIM_CASE_AT, availability: 'registered' })!;
  const newer = normalizeSnapshot({ capturedAt: LATER, availability: 'available' })!;
  record.evidenceHistory = [previous, newer];
  const changes = () => caseQualityReview(record, LATER, () => 'verified')[2]!.items.map(item => item.reason).join(' ');
  assert.match(changes(), /added after this decision.*newer than this assessment.*Comparable changes: Availability/u);
  record.evidenceHistory = [previous, { ...newer, capturedAt: CLAIM_CASE_AT, firstCapturedAt: CLAIM_CASE_AT }];
  assert.match(changes(), /No single latest assessment/u);
  assert.doesNotMatch(changes(), /Comparable changes|newer than/u);
});

test('check the observation against both clocks and compare a later same-host value without relying on save order', async () => {
  const { record, pin } = await claimCaseFixture();
  const cited = { ...pin, sourceState: 'success' };
  record.assertions = [{ ...assessment, evidencePinIds: [cited.id], evidenceRelations: [{ evidencePinId: cited.id, stance: 'supports' }] }];
  const next = { ...cited, id: 'latest', createdAt: LATER, observedAt: LATER, value: 'new.example' };
  const review = (at = LATER) => caseQualityReview(record, at, () => 'verified')[2]!.items.map(row => row.reason);
  record.evidencePins = [{ ...cited, observedAt: LATER }];
  assert.match(review()[0]!, /saved or review time/u);
  record.evidencePins = [cited, next];
  assert.match(review(CLAIM_CASE_AT)[0]!, /saved or review time/u);
  assert.match(review()[0]!, /later observation/u);
  for (const patch of [{ observedAt: cited.observedAt }, { value: cited.value }, { observationHostname: 'other.test' },
    { source: 'Another resolver' }, { truncated: true }, { webObservationMode: 'selected_url' as const }]) {
    record.evidencePins = [cited, { ...next, ...patch }];
    assert.deepEqual(review(), []);
  }
});

test('a reference can be unchecked, missing, unreadable or omitted from this copy; no two labels collapse', async () => {
  const { record } = await claimCaseFixture();
  for (const [state, reason] of [['not_checked', /unchecked/u], ['missing', /Missing locally/u],
    ['unverified', /Could not verify/u], ['omitted', /No matching bytes in this copy/u]] as const) {
    const files = caseQualityReview(record, LATER, () => state).at(-1)!.items;
    assert.equal(files.length, 1); assert.match(files[0]!.reason, reason);
  }
});
