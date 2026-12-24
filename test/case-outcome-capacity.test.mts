import assert from 'node:assert/strict';
import { test } from 'node:test';
import { responseCase } from './case-outcome-capacity-fixture.mts';
import { buildCaseExport, createCase, mergeCases, normalizeCase, updateCase } from '../packages/cases/case-model.mts';
import { enforceStoreBudget, prepareCaseImport } from '../packages/cases/case-storage-model.mts';
import { buildWorkspaceArchive, mergeReadyWorkspaceArchiveData, previewWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { MAX_CASE_INVESTIGATION_BRANCHES } from '../packages/cases/case-investigation-branch-model.mts';
import { buildCaseReport } from '../packages/cases/case-report.mts';
import { MAX_CASE_ACTIONS, MAX_CASE_ACTION_EVENTS_PER_ACTION, MAX_CASE_CLOSURES, MAX_CASE_OBSERVED_EFFECT_REVIEWS } from '../packages/contracts/case-portability.mts';

const time = (minute: number) => new Date(Date.UTC(2026, 7, 1, 0, minute)).toISOString();

test('Case and backup previews preserve every local action and branch and report displaced imports', async () => {
  const local = responseCase(MAX_CASE_ACTIONS, MAX_CASE_INVESTIGATION_BRANCHES, 1);
  const incoming = { ...responseCase(MAX_CASE_ACTIONS, MAX_CASE_INVESTIGATION_BRANCHES, 80), id: local.id };
  const expected = incoming.actions.length + incoming.branches!.length;
  const preview = prepareCaseImport([local], buildCaseExport([incoming], time(160)));
  assert.equal(preview.authoredHistoryOmitted, expected);
  assert.equal(preview.actionsOmitted, MAX_CASE_ACTIONS);
  assert.equal(preview.branchesOmitted, MAX_CASE_INVESTIGATION_BRANCHES);
  const saved = preview.cases[0]!;
  assert.deepEqual(saved.actions, local.actions);
  assert.deepEqual(saved.branches, local.branches);
  const archive = await buildWorkspaceArchive({ cases: [incoming] }, { generatedAt: time(160) });
  const current = { cases: [local] };
  const review = await previewWorkspaceArchive(archive, current, { selectedSectionIds: ['cases'] });
  const section = review.sections.find(item => item.id === 'cases')!;
  assert.equal(section.authoredHistoryOmitted, expected);
  assert.equal(section.actionsOmitted, MAX_CASE_ACTIONS);
  assert.equal(section.branchesOmitted, MAX_CASE_INVESTIGATION_BRANCHES);
  const merged = mergeReadyWorkspaceArchiveData(current, [section], time(161))[0]!;
  assert.equal(merged.authoredHistoryOmitted, expected);
  assert.deepEqual(merged.document, preview.cases);
});

test('a full branch list is preserved even when the related action fits', () => {
  const local = responseCase(MAX_CASE_INVESTIGATION_BRANCHES, MAX_CASE_INVESTIGATION_BRANCHES, 1);
  const incoming = { ...responseCase(1, 1, 80), id: local.id };
  const preview = prepareCaseImport([local], buildCaseExport([incoming], time(100)));
  assert.equal(preview.actionsOmitted, 0);
  assert.equal(preview.branchesOmitted, 1);
  assert.equal(preview.cases[0]!.actions.length, local.actions.length + 1);
  assert.deepEqual(preview.cases[0]!.branches, local.branches);
});

test('event identity alone does not let a different event replace the local observation', () => {
  const local = responseCase(1, 1, 1);
  const incoming = structuredClone(local);
  incoming.actions[0]!.history[0]!.provenance = 'a_changed_source';
  const data = buildCaseExport([incoming], time(10));
  assert.throws(() => prepareCaseImport([local], data), /change a recorded event/);
});

test('same-action updates cannot force an earlier local transition out of the event budget', () => {
  const local = responseCase(1, 1, 1);
  const action = local.actions[0]!;
  const incoming = { ...local, actions: [{ ...action, history: Array.from({ length: MAX_CASE_ACTION_EVENTS_PER_ACTION }, (_, i) => ({
    ...action.history[0]!, id: 'incoming-' + i, occurredAt: time(i + 5),
  })) }] };
  const data = buildCaseExport([incoming], time(75));
  assert.throws(() => prepareCaseImport([local], data), /remove local response history/);
  assert.equal(action.history.length, 1);
});

test('a free action slot admits a linked branch, counts an orphan and does not double-count repeat imports', () => {
  const local = responseCase(MAX_CASE_ACTIONS - 1, 0, 1);
  const incoming = { ...responseCase(2, 2, 80), id: local.id };
  const data = buildCaseExport([incoming], time(95));
  const first = prepareCaseImport([local], data);
  const saved = first.cases[0]!;
  assert.equal(first.authoredHistoryOmitted, 2);
  assert.equal(saved.actions.length, MAX_CASE_ACTIONS);
  assert.equal(saved.branches?.length, 1);
  assert.deepEqual(saved.branches?.[0]?.actionIds, [saved.actions.at(-1)!.id]);
  assert.deepEqual(saved.actions.slice(0, -1), local.actions);
  const repeat = prepareCaseImport(first.cases, data);
  assert.equal(repeat.authoredHistoryOmitted, 2);
  assert.deepEqual(repeat.cases, first.cases);
});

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
