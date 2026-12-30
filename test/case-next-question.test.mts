import assert from 'node:assert/strict';
import test from 'node:test';
import { caseNextQuestion } from '../frontend/src/lib/analysis/case-next-question.ts';
import { initialHandoffStage } from '../frontend/src/lib/analysis/case-handoff-stage.ts';
import { buildCaseResponseProgress } from '../frontend/src/lib/analysis/case-response-progress.ts';
import { createCase, updateCase } from '../packages/cases/case-record-operations.mts';

const START = '2026-08-01T00:00:00.000Z', DUE = '2026-08-12T00:00:00.000Z', NOW = '2026-08-20T00:00:00.000Z';
type Case = ReturnType<typeof createCase>;
const change = (record: Case, patch: Parameters<typeof updateCase>[2]) => updateCase([record], record.id, patch, START).record;
const next = (record: Case, now = NOW) =>
  caseNextQuestion(record, buildCaseResponseProgress(record, initialHandoffStage(record, now), now).currentStage, now);

test('the next question follows the first unfinished step', () => {
  const record = createCase({ domain: 'shop.example', source: 'manual' }, START);
  assert.deepEqual([next(record)?.question, next(record)?.open], ['What was observed, and where did it come from?', { kind: 'stage', id: 'observation' }]);
  const pinned = change(record, { evidencePin: { category: 'registration', field: 'registration.registrar', label: 'Registrar', source: 'Registry RDAP',
    value: 'Example Registrar', observedAt: START, observationHostname: 'shop.example', sourceState: 'complete', completeness: 'complete' } });
  assert.deepEqual([next(pinned)?.question, next(pinned)?.status], ['What does the saved evidence support?', 'not_started']);
  assert.equal(caseNextQuestion(pinned, undefined, NOW), null);
});

test('a saved question takes over only when it is due', () => {
  let record = change(createCase({ domain: 'shop.example', source: 'manual' }, START), {
    assertion: { kind: 'next_step', statement: 'Did the registrar change?', recheck: { targetHostname: 'shop.example', baselinePinId: null, conditions: 'Same source' } },
  });
  const question = record.assertions.at(-1)!;
  assert.equal(next(record)?.open.kind, 'stage');
  record = change(record, { observedEffectReview: { state: 'still_observed', observedAt: START, sourceClass: 'analyst', source: 'Analyst review', completeness: 'complete', followUpAt: DUE,
    recheck: { ...question.recheck!, questionId: question.id, question: question.statement, conditionsMatch: 'comparable' } } });
  assert.equal(next(record, START)?.open.kind, 'stage');
  const due = next(record);
  assert.deepEqual([due?.question, due?.status, due?.open], ['Did the registrar change?', 'attention', { kind: 'question', id: question.id }]);
  assert.match(due?.detail ?? '', /^Saved question, due 12 Aug/u);
});
