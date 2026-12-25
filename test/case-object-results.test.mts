import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeCaseStore, serializeCaseStore } from '../packages/cases/case-model.mts';
import type { CaseRecord } from '../packages/cases/case-record-contracts.mts';
import { buildCaseObjectResults, caseQuestionStatus, reviewCaseQuestions } from '../packages/cases/case-object-results.mts';
import { buildCaseReport } from '../packages/cases/case-report.mts';
import { DAY, START, at, fourPages } from './case-four-page-fixture.mts';

test('one report over four pages keeps every page, result and next step apart when their checks are staggered', () => {
  const pages = fourPages();
  pages.answer(0, 'still_observed', 1);
  pages.answer(1, 'not_reproduced', 2);
  pages.answer(2, 'unavailable', 3);
  const view = buildCaseObjectResults(pages.record, at(4));
  assert.deepEqual(view.objects.map(row => [row.object.identifier, row.state, row.next.kind]), [
    ['https://reported.example/four', 'unrecorded', 'answer'], ['https://reported.example/three', 'unavailable', 'retry'],
    ['https://reported.example/one', 'still_observed', 'review_answer'], ['https://reported.example/two', 'not_reproduced', 'review_answer'],
  ], 'pages that still need work come first');
  assert.ok(view.objects.every(row => row.questions.length === 1 && row.next.questionId === row.questions[0]!.question.id));
  assert.deepEqual(view.questions, { open: 4, answered: 2, unanswered: 2, earlierWording: 0 });
  assert.doesNotMatch(view.objects.map(row => row.label).join(' '), /gone|removed|safe|taken down/iu);
  // The earlier pages are still listed although a later page has the Case-wide latest check time.
  assert.ok(view.objects.every(row => row.checks.shown.length <= 1));
  assert.deepEqual(view.unassigned.checks.shown, []);
  const report = buildCaseReport(pages.record, { generatedAt: at(4) }).markdown;
  const results = report.slice(report.indexOf('Results by reported object'), report.indexOf('Individual reviews'));
  assert.equal(results.match(/^- \*\*page/gmu)?.length, 4, 'the report lists every page with its own result');
  assert.match(report, /It concerns page.*three only\./u, 'the Case-wide latest check names the page it covers');
  const reopened = normalizeCaseStore(JSON.parse(serializeCaseStore([pages.record]))).cases[0]!;
  assert.deepEqual(buildCaseObjectResults(reopened, at(4)), view, 'the same results survive a save and reload');
});

test('tied checks of one page conflict only when they disagree, and never affect another page', () => {
  const pages = fourPages();
  pages.answer(0, 'still_observed', 2);
  pages.answer(0, 'not_reproduced', 2, { source: 'Second observer' });
  pages.answer(1, 'still_observed', 2);
  pages.answer(1, 'still_observed', 2, { source: 'Second observer' });
  const [first, second, third] = pages.objects.map(object => pages.row(object, at(3)));
  assert.equal(first!.state, 'conflicting');
  assert.deepEqual(first!.checks.shown.map(review => review.state).sort(), ['not_reproduced', 'still_observed']);
  assert.equal(first!.next.kind, 'resolve_conflict');
  assert.equal(second!.state, 'still_observed');
  assert.equal(second!.checks.shown.length, 2);
  assert.equal(third!.state, 'unrecorded');
});

test('a failed later check keeps the older conclusive result visible without restating it as current', () => {
  const pages = fourPages();
  pages.answer(0, 'still_observed', 1);
  pages.answer(0, 'unavailable', 2);
  const row = pages.row(pages.objects[0]!, at(3));
  assert.equal(row!.state, 'unavailable');
  assert.deepEqual(row!.lastConclusive.map(review => [review.state, review.observedAt]), [['still_observed', at(1)]]);
  assert.equal(row!.questions[0]!.answered, true);
});

test('provider statements stay beside independent checks and apply only to the objects they name', () => {
  const pages = fourPages();
  const action = pages.record.actions[0]!.id;
  for (const nextState of ['ready_for_review', 'reviewed', 'authorised', 'submitted']) {
    pages.change({ actionUpdate: { id: action, transition: { nextState, sourceClass: 'analyst', provenance: 'Fixture event' } } }, at(1));
  }
  pages.change({ actionUpdate: { id: action, transition: { nextState: 'acknowledged', sourceClass: 'provider', provenance: 'Fixture reply', reference: 'EXAMPLE-1',
    providerOutcome: 'provider_reports_resolved', responseObjects: [pages.objects[0]], objectOutcome: 'removed' } } }, at(2));
  pages.answer(0, 'still_observed', 3);
  const [first, second] = pages.objects.map(object => pages.row(object, at(4)));
  assert.deepEqual(first!.provider.latest.map(event => [event.outcome, event.sourceClass]), [['removed', 'provider']]);
  assert.equal(first!.state, 'still_observed');
  assert.deepEqual(second!.provider.latest, []);
  assert.equal(second!.state, 'unrecorded');
});

test('an answer to earlier wording is kept and flagged, but does not answer the edited question', () => {
  const pages = fourPages();
  pages.answer(0, 'still_observed', 1);
  const question = pages.record.assertions[0]!;
  const edited: CaseRecord = { ...pages.record, assertions: pages.record.assertions.map(item => item.id === question.id
    ? { ...item, statement: 'Does the sign-in form still accept input?', updatedAt: at(2) } : item) };
  const view = buildCaseObjectResults(edited, at(3));
  assert.deepEqual(view.questions, { open: 4, answered: 0, unanswered: 4, earlierWording: 1 });
  const first = view.objects.find(row => row.object.identifier === pages.objects[0]!.identifier)!;
  assert.equal(caseQuestionStatus(first.questions[0]!), 'Unanswered · 1 answer to earlier wording');
  assert.equal(first.state, 'still_observed', 'the retained observation of the object is unchanged');
  const resolved: CaseRecord = { ...pages.record, assertions: pages.record.assertions.map(item => item.id === question.id ? { ...item, state: 'resolved' as const } : item) };
  assert.equal(reviewCaseQuestions(resolved).length, 3, 'only an explicit resolution removes a question');
});

test('records without an exact object stay unassigned even when the hostname matches a reported page', () => {
  const pages = fourPages();
  pages.change({ observedEffectReview: { state: 'changed', observedAt: at(2), sourceClass: 'analyst', source: 'Hostname check', completeness: 'complete' } }, at(2));
  pages.change({ assertion: { kind: 'next_step', statement: 'Has the hostname moved?', state: 'open', recheck: {
    targetHostname: 'reported.example', baselinePinId: null, conditions: 'Compare the hostname' } } }, at(2));
  const view = buildCaseObjectResults(pages.record, at(3));
  assert.ok(view.objects.every(row => row.state === 'unrecorded' && row.questions.length === 1));
  assert.deepEqual(view.unassigned.checks.shown.map(review => review.source), ['Hostname check']);
  assert.deepEqual(view.unassigned.questions.map(item => item.question.statement), ['Has the hostname moved?']);
  const historical: CaseRecord = { ...pages.record, workflowMetadata: { ...pages.record.workflowMetadata!, incidentTargets: [] } };
  assert.deepEqual(buildCaseObjectResults(historical, at(3)).objects.map(row => row.targetRetained), [false, false, false, false]);
});

test('legacy non-reproduction without confirmed conditions is not presented as a comparable result', () => {
  const pages = fourPages();
  pages.answer(0, 'not_reproduced', 1);
  const { recheck: _question, ...legacy } = pages.record.observedEffects.reviews[0]!;
  const record: CaseRecord = { ...pages.record, observedEffects: { ...pages.record.observedEffects, reviews: [legacy] } };
  const row = buildCaseObjectResults(record, at(2)).objects.find(item => item.checks.shown.length)!;
  assert.equal(row.state, 'not_reproduced_unconfirmed');
  assert.deepEqual(row.lastConclusive, []);
});

test('a recorded follow-up becomes due exactly at its time and an unknown clock never makes it due', () => {
  const pages = fourPages();
  pages.answer(0, 'still_observed', 1, { followUpAt: at(5) });
  const row = (now: string) => pages.row(pages.objects[0]!, now);
  assert.equal(row(new Date(START + 5 * DAY - 1).toISOString()).followUpDue, false);
  assert.equal(row(at(5)).followUpDue, true);
  assert.equal(row(at(5)).next.kind, 'due_check');
  assert.equal(row('not a time').followUpDue, null);
});

test('a later observation after an object closure asks for the closure to be reviewed, while the closure stands', () => {
  const pages = fourPages();
  pages.answer(0, 'not_reproduced', 1);
  pages.change({ assertionUpdate: { id: pages.record.assertions[0]!.id, state: 'resolved' } }, at(2));
  pages.change({ closure: { reason: 'independently_not_reproduced', summary: 'Not reproduced in a comparable check.',
    observedEffectReviewId: pages.record.observedEffects.reviews[0]!.id, responseObject: pages.objects[0] } }, at(2));
  assert.equal(pages.row(pages.objects[0]!, at(3)).next.kind, 'none');
  pages.change({ observedEffectReview: { state: 'still_observed', observedAt: at(3), sourceClass: 'analyst', source: 'Later check',
    completeness: 'partial', responseObject: pages.objects[0] } }, at(3));
  const row = pages.row(pages.objects[0]!, at(3));
  assert.equal(row.next.kind, 'review_closure');
  assert.equal(row.closures.length, 1);
  assert.equal(pages.row(pages.objects[1]!, at(3)).next.kind, 'answer');
});

test('a failed check is kept without answering its question', () => {
  const pages = fourPages();
  pages.answer(0, 'unavailable', 1);
  const row = pages.row(pages.objects[0]!, at(2));
  assert.equal(caseQuestionStatus(row.questions[0]!), 'Checked, no answer yet');
  assert.equal(row.next.kind, 'retry');
});
