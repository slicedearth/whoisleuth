import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeCaseStore, serializeCaseStore } from '../packages/cases/case-model.mts';
import type { CaseRecord } from '../packages/cases/case-record-contracts.mts';
import { buildCaseObjectResults, caseQuestionStatus, reviewCaseQuestions } from '../packages/cases/case-object-results.mts';
import { buildCaseReport } from '../packages/cases/case-report.mts';
import { caseFollowUps, caseFollowUpSources } from '../packages/cases/case-follow-ups.mts';
import { caseRecheckAnswerContext } from '../packages/cases/case-recheck-model.mts';
import { buildCaseDecisionOverview } from '../packages/cases/case-decision-overview.mts';
import { caseWorkspaceContext } from '../frontend/src/lib/analysis/case-workspace-context.ts';
import { buildCaseLifecycleEvents, projectCaseLifecycleEvents } from '../frontend/src/lib/analysis/case-lifecycle-calendar.ts';
import { buildAnalystReviewInbox } from '../frontend/src/lib/analysis/analyst-review-inbox.ts';
import { DAY, START, at, fourPages } from './case-four-page-fixture.mts';
import { postClosureFixture } from './post-closure-fixture.mts';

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

/** Each scheduled check that the other Case views and the inbox still show, as its time. */
const deadlines = (record: CaseRecord, now: string) => ({
  overview: buildCaseDecisionOverview(record, now).reviews.map(item => item.at),
  context: caseWorkspaceContext(record).followUps.map(item => item.at),
  calendar: buildCaseLifecycleEvents([record], now).filter(event => event.kind === 'observed_effect_follow_up').map(event => event.startsAt),
  inbox: buildAnalystReviewInbox({ cases: [record] }, now).items.filter(item => item.kind === 'observed_effect_review' && item.dueAt).map(item => item.dueAt).sort(),
});
const everywhere = (...times: string[]) => ({ overview: times, context: times, calendar: times, inbox: times });

/** Two questions about the first page. `ask(1)` answers the second one. */
function twoQuestions() {
  const pages = fourPages(), object = pages.objects[0]!, first = pages.record.assertions[0]!;
  pages.change({ assertion: { kind: 'next_step', statement: 'Does its form still accept input?', state: 'open', recheck: {
    targetHostname: 'reported.example', baselinePinId: first.recheck!.baselinePinId, conditions: 'Same signed-out desktop view', responseObject: object } } }, at(0));
  const second = pages.record.assertions.at(-1)!.id;
  const ask = (question: 0 | 1, day: number, extra: Record<string, unknown> = {}) => pages.answer(0, 'still_observed', day, question
    ? { recheck: caseRecheckAnswerContext(pages.record.assertions.find(item => item.id === second)!, 'comparable'), ...extra } : extra);
  const unbound = (day: number, extra: Record<string, unknown> = {}) => pages.answer(0, 'still_observed', day, { recheck: undefined, ...extra });
  const row = (day: number) => pages.row(object, at(day));
  const next = (day: number) => [row(day).next.kind, row(day).next.questionId];
  const shown = (day: number) => ({ queue: row(day).followUps.map(item => item.at), ...deadlines(pages.record, at(day)) });
  return { ...pages, get record() { return pages.record; }, ids: [first.id, second] as const, ask, unbound, row, next, shown };
}

test('a due check leads to its own question, and answering another question does not remove it', () => {
  const page = twoQuestions(), [first, second] = page.ids;
  page.ask(0, 1, { followUpAt: at(5) });
  assert.deepEqual(page.next(6), ['due_check', first], 'the other question is still unanswered, but this one is due');
  page.ask(1, 2);
  assert.equal(page.row(6).followUpAt, at(5));
  assert.equal(page.row(6).followUpDue, true);
  assert.deepEqual(page.next(6), ['due_check', first]);
  assert.deepEqual(page.shown(6), { queue: [at(5)], ...everywhere(at(5)) }, 'every view agrees');
  const report = buildCaseReport(page.record, { generatedAt: at(6) }).markdown;
  assert.match(report, /Next check: .*Due now, for the question Is .*still served/u);
  const reopened = normalizeCaseStore(JSON.parse(serializeCaseStore([page.record]))).cases[0]!;
  assert.deepEqual(caseFollowUps(reopened).map(item => [item.at, item.question?.id]), [[at(5), first]]);
  // Answering the question that was due settles it. The view then moves on.
  page.ask(0, 6);
  assert.deepEqual(page.shown(7), { queue: [], ...everywhere() });
  assert.equal(page.row(7).next.kind, 'review_answer');
  assert.match(buildCaseReport(page.record, { generatedAt: at(7) }).markdown, /Scheduled local follow-up: .*; replaced by a later check/u);
  assert.notEqual(second, first);
});

test('every view drops one of two deadlines only when its own question is checked again', () => {
  const page = twoQuestions(), historical = () => projectCaseLifecycleEvents([page.record], { window: 'all', includeHistorical: true }, at(9)).events
    .filter(event => event.kind === 'observed_effect_follow_up').map(event => event.startsAt);
  page.ask(0, 1, { followUpAt: at(5) });
  page.ask(1, 2, { followUpAt: at(7) });
  assert.deepEqual(page.shown(6), { queue: [at(5), at(7)], ...everywhere(at(5), at(7)) });
  // Another page has its own deadline throughout, and its check settles nothing here.
  page.answer(1, 'still_observed', 3, { followUpAt: at(8) });
  assert.deepEqual(deadlines(page.record, at(6)), everywhere(at(5), at(7), at(8)));
  page.ask(0, 6);
  assert.deepEqual(page.shown(8), { queue: [at(7)], ...everywhere(at(7), at(8)) }, 'the other question keeps its deadline');
  page.ask(1, 8);
  assert.deepEqual(page.shown(9), { queue: [], ...everywhere(at(8)) }, 'both questions were checked again');
  assert.deepEqual(historical(), [at(5), at(7), at(8)], 'replaced deadlines are shown only when they are asked for');
});

test('checks that cannot be ordered keep every deadline in every view', () => {
  const page = twoQuestions();
  page.ask(0, 1, { followUpAt: at(5) });
  page.ask(0, 1, { followUpAt: at(6) });
  assert.deepEqual(page.shown(7), { queue: [at(5), at(6)], ...everywhere(at(5), at(6)) }, 'checks at the same time do not replace each other');
  const [saved] = page.record.observedEffects.reviews;
  const undated: CaseRecord = { ...page.record, observedEffects: { ...page.record.observedEffects, reviews: [saved!, { ...saved!, id: 'undated', observedAt: '', followUpAt: null }] } };
  assert.deepEqual(deadlines(undated, at(7)), everywhere(saved!.followUpAt!), 'an undated check cannot replace a dated one');
});

test('a possible return stays in the inbox after its own deadline was replaced', () => {
  const { returned } = postClosureFixture(), found = returned.observedEffects.reviews.at(-1)!;
  const day = (count: number) => new Date(Date.parse(found.observedAt) + count * DAY).toISOString();
  const record = (reviews: CaseRecord['observedEffects']['reviews']): CaseRecord => ({ ...returned, assertions: returned.assertions.map(item => ({ ...item, state: 'resolved' as const })),
    observedEffects: { ...returned.observedEffects, reviews: [...returned.observedEffects.reviews.slice(0, -1), ...reviews] } });
  const returns = (value: CaseRecord) => buildAnalystReviewInbox({ cases: [value] }, day(9)).items.filter(item => item.title.startsWith('Possible return')).map(item => item.dueAt);
  const scheduled = { ...found, followUpAt: day(5) }, waiting = record([scheduled]);
  assert.deepEqual([returns(waiting), deadlines(waiting, day(9))], [[day(5)], everywhere(day(5))]);
  const replaced = record([scheduled, { ...found, id: 'later-check', observedAt: day(6), createdAt: day(6), followUpAt: null, recheck: undefined as never }]);
  assert.deepEqual([returns(replaced), deadlines(replaced, day(9))], [[null], everywhere()]);
});

test('several deadlines of one page stay in order, and equal times follow the order of the questions', () => {
  const page = twoQuestions(), [first, second] = page.ids;
  page.ask(1, 1, { followUpAt: at(5) });
  page.ask(0, 2, { followUpAt: at(8) });
  assert.deepEqual(page.row(3).followUps.map(item => [item.at, item.due, item.questionId]), [[at(5), false, second], [at(8), false, first]]);
  assert.deepEqual([page.next(6), page.next(9)], [['due_check', second], ['due_check', second]]);
  page.ask(1, 6);
  assert.deepEqual([page.row(7).followUpAt, page.next(9)], [at(8), ['due_check', first]]);
  const tied = twoQuestions();
  tied.ask(1, 1, { followUpAt: at(5) });
  tied.ask(0, 1, { followUpAt: at(5) });
  assert.deepEqual(tied.row(6).followUps.map(item => item.questionId), [...tied.ids]);
  assert.deepEqual(tied.next(6), ['due_check', tied.ids[0]]);
  assert.equal(tied.row(6).followUps.every(item => item.due), true);
});

test('a scheduled check without a question is kept apart from the questions', () => {
  const page = twoQuestions(), [first] = page.ids;
  page.unbound(1, { followUpAt: at(4) });
  page.ask(0, 2, { followUpAt: at(6) });
  assert.deepEqual(page.next(5), ['due_check', null], 'no open question is named for it');
  page.unbound(5);
  assert.deepEqual([page.row(7).followUps.map(item => item.at), page.next(7)], [[at(6)], ['due_check', first]]);
  // A check of another page, or of no exact page, never settles this one.
  page.answer(1, 'still_observed', 8);
  page.change({ observedEffectReview: { state: 'changed', observedAt: at(8), sourceClass: 'analyst', source: 'Hostname check', completeness: 'complete', followUpAt: at(9) } }, at(8));
  assert.deepEqual(page.next(9), ['due_check', first]);
  assert.deepEqual(buildCaseObjectResults(page.record, at(9)).unassigned.followUps, [{ at: at(9), due: true, questionId: null, question: null }]);
});

test('edited and resolved questions keep their deadlines without leading to the wrong question', () => {
  const page = twoQuestions(), [first] = page.ids, earlier = caseRecheckAnswerContext(page.record.assertions[0]!, 'comparable');
  page.ask(0, 1, { followUpAt: at(5) });
  const withQuestion = (patch: Record<string, unknown>, reviews = page.record.observedEffects.reviews): CaseRecord => ({ ...page.record,
    assertions: page.record.assertions.map(item => item.id === first ? { ...item, ...patch } : item), observedEffects: { ...page.record.observedEffects, reviews } });
  const edited = withQuestion({ statement: 'Is the edited page still served?', updatedAt: at(2) });
  assert.deepEqual(caseFollowUps(edited).map(item => [item.at, item.question?.statement]), [[at(5), 'Is the edited page still served?']]);
  // An answer to the current wording was given on day 3. A later answer to the earlier wording does not replace its deadline.
  const [saved] = page.record.observedEffects.reviews, current = caseRecheckAnswerContext(edited.assertions[0]!, 'comparable');
  const answers = [saved!, { ...saved!, id: 'current', observedAt: at(3), followUpAt: at(7), recheck: current }, { ...saved!, id: 'late-copy', observedAt: at(4), followUpAt: null, recheck: earlier }];
  assert.deepEqual(caseFollowUps(withQuestion({ statement: 'Is the edited page still served?', updatedAt: at(2) }, answers)).map(item => item.review.id), ['current']);
  const resolved = withQuestion({ state: 'resolved' });
  assert.deepEqual(caseFollowUps(resolved).map(item => [item.at, item.question]), [[at(5), null]], 'the deadline stands, but the question is closed');
  const settled = withQuestion({ state: 'resolved' }, [saved!, { ...saved!, id: 'unbound', observedAt: at(4), followUpAt: null, recheck: undefined as never }]);
  assert.deepEqual(caseFollowUps(settled), []);
  const undated = withQuestion({}, [saved!, { ...saved!, id: 'undated', observedAt: '', followUpAt: null }]);
  assert.equal(caseFollowUps(undated).length, 1, 'an undated check cannot be shown to be later');
  assert.deepEqual(caseFollowUpSources(undated).reviews.length, 2);
});
