import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCaseExport, createCase, mergeCases, normalizeCase, updateCase } from '../packages/cases/case-model.mts';
import { enforceStoreBudget } from '../packages/cases/case-storage-model.mts';
import { buildCaseReport } from '../packages/cases/case-report.mts';
import { MAX_CASE_CLOSURES, MAX_CASE_OBSERVED_EFFECT_REVIEWS } from '../packages/contracts/case-portability.mts';

const time = (minute: number) => new Date(Date.UTC(2026, 7, 1, 0, minute)).toISOString();
const review = (minute: number) => ({
  state: 'not_reproduced', observedAt: time(minute), sourceClass: 'analyst', source: 'Independent review',
  completeness: 'complete', limitations: [],
});
const objectClosure = {
  reason: 'risk_accepted', summary: 'Reviewed the selected domain.',
  responseObject: { kind: 'domain', identifier: 'capacity.example', incidentTargetId: null },
};

function closedCase(count = MAX_CASE_OBSERVED_EFFECT_REVIEWS) {
  let current = createCase({ domain: 'capacity.example' }, time(0));
  for (let i = 1; i <= count; i++) {
    current = updateCase([current], current.id, { observedEffectReview: review(i) }, time(i)).record;
  }
  return updateCase([current], current.id, {
    closure: { reason: 'independently_not_reproduced', summary: 'Independent review recorded.',
      observedEffectReviewId: current.observedEffects.reviews[0]!.id },
  }, time(50)).record;
}

test('a full Case refuses new and backdated observations without losing its closure on save', () => {
  const current = closedCase();
  for (const minute of [51, 0]) {
    assert.throws(() => updateCase([current], current.id, { observedEffectReview: review(minute) }, time(52)), /40 independent reviews/iu);
  }
  const stored = enforceStoreBudget([current]).cases[0]!;
  assert.equal(stored.status, 'resolved');
  assert.equal(stored.closures.records[0]?.observedEffectReviewId, stored.observedEffects.reviews[0]?.id);
  assert.equal(stored.observedEffects.omitted, 0);
});

test('object decisions cannot evict the only whole-Case closure', () => {
  let current = closedCase(1);
  for (let i = 1; i < MAX_CASE_CLOSURES; i++) {
    current = updateCase([current], current.id, { closure: objectClosure }, time(50 + i)).record;
  }
  assert.throws(() => updateCase([current], current.id, { closure: objectClosure }, time(70)), /12 closure/iu);
  assert.equal(enforceStoreBudget([current]).cases[0]?.status, 'resolved');
});

test('import preserves local reviews and closures, counts both omissions and remains repeatable', () => {
  const local = closedCase();
  const other = closedCase(1);
  const incoming = buildCaseExport([{ ...other, id: local.id, updatedAt: time(60) }], time(61));
  const first = mergeCases([local], incoming);
  const saved = enforceStoreBudget(first.cases).cases[0]!;
  assert.equal(first.authoredHistoryOmitted, 2);
  assert.deepEqual(saved.observedEffects, local.observedEffects);
  assert.deepEqual(saved.closures, local.closures);
  assert.equal(saved.status, 'resolved');
  const again = mergeCases([saved], incoming);
  assert.equal(again.authoredHistoryOmitted, 2);
  assert.deepEqual(again.cases, first.cases);
});

test('one remaining review slot goes to the review needed by an incoming closure', () => {
  const local = closedCase(MAX_CASE_OBSERVED_EFFECT_REVIEWS - 1);
  const other = closedCase(2);
  const incoming = buildCaseExport([{ ...other, id: local.id, updatedAt: time(60) }], time(61));
  const first = mergeCases([local], incoming);
  const saved = enforceStoreBudget(first.cases).cases[0]!;
  assert.equal(first.authoredHistoryOmitted, 1);
  assert.equal(saved.observedEffects.reviews.length, MAX_CASE_OBSERVED_EFFECT_REVIEWS);
  assert.equal(saved.closures.records.length, 2);
  for (const closure of saved.closures.records) {
    assert.ok(saved.observedEffects.reviews.some(row => row.id === closure.observedEffectReviewId));
  }
  assert.deepEqual(mergeCases([saved], incoming).cases, first.cases);
});

test('a single free closure slot preserves the most recent incoming whole-Case decision', () => {
  let local = closedCase(1);
  for (let i = 1; i < MAX_CASE_CLOSURES - 1; i++) {
    local = updateCase([local], local.id, { closure: objectClosure }, time(50 + i)).record;
  }
  let other = closedCase(1);
  other = updateCase([other], other.id, {
    closure: { reason: 'risk_accepted', summary: 'Latest whole-Case decision.' },
  }, time(61)).record;
  other = updateCase([other], other.id, { closure: objectClosure }, time(62)).record;
  const incoming = buildCaseExport([{ ...other, id: local.id }], time(63));
  const first = mergeCases([local], incoming);
  const saved = enforceStoreBudget(first.cases).cases[0]!;
  assert.equal(first.authoredHistoryOmitted, 2);
  assert.equal(saved.closures.records.length, MAX_CASE_CLOSURES);
  assert.equal(saved.closures.records.at(-1)?.summary, 'Latest whole-Case decision.');
  assert.deepEqual(mergeCases([saved], incoming).cases, first.cases);
});

test('overfull retained history keeps the linked review and the whole-Case decision', () => {
  const local = closedCase();
  const extra = { ...local.observedEffects.reviews[0]!, id: 'extra', observedAt: time(51) };
  const objects = Array.from({ length: MAX_CASE_CLOSURES }, (_, i) => ({
    ...objectClosure, createdAt: time(51 + i), id: 'object-' + i,
  }));
  const saved = normalizeCase({
    ...local, observedEffects: { reviews: [...local.observedEffects.reviews, extra] },
    closures: { records: [...local.closures.records, ...objects] },
  }, undefined, time(70))!;
  assert.equal(saved.status, 'resolved');
  assert.equal(saved.observedEffects.omitted, 1);
  assert.equal(saved.closures.omitted, 1);
  assert.equal(saved.observedEffects.reviews[0]?.id, local.observedEffects.reviews[0]?.id);
  assert.deepEqual(saved.closures.records[0], local.closures.records[0]);
  const report = buildCaseReport(saved, { generatedAt: time(71) });
  assert.match(report.markdown, /Independent reviews not retained: 1/);
  assert.doesNotMatch(report.markdown, /earlier independent reviews omitted/i);
});
