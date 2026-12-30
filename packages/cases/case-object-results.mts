// Reads what is retained about each exact reported object. Nothing here is saved, collected or decided.
import type { CaseRecord } from './case-record-contracts.mts';
import type { CaseObservedEffectReview } from './case-response-records.mts';
import { buildCaseIncidentCoverage } from './case-object-coverage.mts';
import { answersCurrentWording, caseFollowUps, type CaseFollowUp } from './case-follow-ups.mts';
import { CASE_RECHECK_CONDITIONS, caseRecheckQuestions } from './case-recheck-model.mts';
import { sameCaseResponseObject, type CaseResponseObject } from './case-response-object.mts';
import { latestObservationCohort } from '../evidence/latest-observations.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';

const CONCLUSIVE_STATES: ReadonlySet<CaseObjectResultState> = new Set(['still_observed', 'changed', 'not_reproduced']);

export type CaseObjectResultState =
  | 'still_observed' | 'changed' | 'not_reproduced' | 'not_reproduced_unconfirmed'
  | 'unavailable' | 'not_checked' | 'conflicting' | 'unrecorded';

export const CASE_OBJECT_RESULT_LABELS: Readonly<Record<CaseObjectResultState, string>> = Object.freeze({
  still_observed: 'Still observed',
  changed: 'Changed',
  not_reproduced: 'Not reproduced under comparable conditions',
  not_reproduced_unconfirmed: 'Not reproduced; comparable conditions not confirmed',
  unavailable: 'Could not be checked',
  not_checked: 'Not checked yet',
  conflicting: 'Conflicting results at the same time',
  unrecorded: 'No independent check recorded',
});

/** A limited observation keeps its own wording, and never becomes a claim that the object is gone. */
export function caseReviewResultState(review: Pick<CaseObservedEffectReview, 'state' | 'completeness' | 'recheck'>): CaseObjectResultState {
  return review.state === 'not_reproduced' && !(review.completeness === 'complete' && review.recheck?.conditionsMatch === 'comparable')
    ? 'not_reproduced_unconfirmed' : review.state;
}

export function caseReviewResultLabel(review: Parameters<typeof caseReviewResultState>[0]): string {
  return CASE_OBJECT_RESULT_LABELS[caseReviewResultState(review)];
}

function isConclusive(review: CaseObservedEffectReview): boolean {
  return CONCLUSIVE_STATES.has(caseReviewResultState(review));
}

function reviewCohort(reviews: readonly CaseObservedEffectReview[]) {
  const cohort = latestObservationCohort(reviews, review => review.observedAt);
  // An undated record cannot be ordered, so it stays beside the latest dated ones instead of behind them.
  return { ...cohort, shown: [...cohort.latest, ...cohort.undated] };
}

function resultState(shown: readonly CaseObservedEffectReview[]): CaseObjectResultState {
  const states = new Set(shown.map(review => `${caseReviewResultState(review)}\u0000${review.objectOutcome ?? ''}`));
  return !shown.length ? 'unrecorded' : states.size > 1 ? 'conflicting' : caseReviewResultState(shown[0]!);
}

/** The latest result for one object's own reviews. It says nothing about other objects on the same host. */
export function caseObjectResultLabel(reviews: readonly CaseObservedEffectReview[]): string {
  return CASE_OBJECT_RESULT_LABELS[resultState(reviewCohort(reviews).shown)];
}

export function reviewCaseQuestions(record: Pick<CaseRecord, 'assertions' | 'observedEffects'>) {
  return caseRecheckQuestions(record.assertions).map(question => {
    const answers = record.observedEffects.reviews.filter(review => review.recheck?.questionId === question.id);
    const current = answers.filter(answer => answersCurrentWording(question, answer));
    return {
      question, answers,
      latest: latestObservationCohort(answers, answer => answer.observedAt),
      /** A failed, skipped or unconfirmed check is retained, but it does not answer the question. */
      answered: current.some(isConclusive),
      attempted: current.length > 0,
      earlierWording: answers.length - current.length,
    };
  });
}

export type CaseQuestionReview = ReturnType<typeof reviewCaseQuestions>[number];

export function caseQuestionStatus(item: Pick<CaseQuestionReview, 'answered' | 'attempted' | 'earlierWording'>): string {
  const status = item.answered ? 'Answered, still open' : item.attempted ? 'Checked, no answer yet' : 'Unanswered';
  return item.earlierWording
    ? `${status} · ${item.earlierWording} answer${item.earlierWording === 1 ? '' : 's'} to earlier wording` : status;
}

/** Most pressing first. The order only arranges the view; it is not a severity or a deadline. */
const NEXT_STEPS = Object.freeze({
  resolve_conflict: 'Record a check to settle the conflict',
  review_closure: 'Review the closure against the later check',
  due_check: 'Record the recheck that is due',
  answer: 'Answer the open question',
  retry: 'Record another check',
  first_check: 'Record an independent check',
  review_answer: 'Resolve the question or keep it open',
  scheduled: 'Wait for the next recorded check',
  none: 'No next step recorded',
});
export type CaseObjectNextStepKind = keyof typeof NEXT_STEPS;
const NEXT_STEP_ORDER = Object.keys(NEXT_STEPS) as CaseObjectNextStepKind[];

type NextStepInput = Readonly<{
  state: CaseObjectResultState; questions: readonly CaseQuestionReview[];
  followUps: readonly CaseObjectFollowUp[]; settled: boolean; checkedAfterClosure: boolean;
}>;

/** One scheduled check of an object. `due` is null when the current time is unknown. */
export type CaseObjectFollowUp = Readonly<{ at: string; due: boolean | null; questionId: string | null; question: string | null }>;

function objectFollowUps(followUps: readonly CaseFollowUp[], clock: string | null): CaseObjectFollowUp[] {
  const rows = followUps.map(({ at, question }) => ({ at, due: clock === null ? null : at <= clock, questionId: question?.id ?? null, question: question?.statement ?? null }));
  return rows.filter((row, index) => rows.findIndex(other => other.at === row.at && other.questionId === row.questionId) === index);
}

/** One line for each scheduled check, naming its question. */
export function caseFollowUpText(followUp: CaseObjectFollowUp, time: (value: string) => string = value => value): string {
  return `Next check: ${time(followUp.at)} · ${followUp.due === null ? 'Clock unavailable' : followUp.due ? 'Due now' : 'Upcoming'}`;
}

function nextStep(input: NextStepInput) {
  const { state, questions } = input;
  const unanswered = questions.find(item => !item.answered), answered = questions.find(item => item.answered);
  const step = (kind: CaseObjectNextStepKind, questionId = (unanswered ?? answered)?.question.id ?? null) => ({ kind, label: NEXT_STEPS[kind], questionId });
  if (state === 'conflicting') return step('resolve_conflict');
  if (input.checkedAfterClosure) return step('review_closure');
  // The check that is due belongs to one question, or to none. Another open question does not take its place.
  if (input.followUps[0]?.due) return step('due_check', input.followUps[0].questionId);
  if (unanswered) return step(unanswered.attempted ? 'retry' : 'answer');
  if (answered) return step(state === 'unavailable' || state === 'not_checked' ? 'retry' : 'review_answer');
  if (input.followUps.length) return step('scheduled');
  if (input.settled) return step('none');
  if (state === 'unrecorded') return step('first_check');
  return step(isInconclusive(state) ? 'retry' : 'none');
}

function isInconclusive(state: CaseObjectResultState): boolean {
  return state === 'unavailable' || state === 'not_checked' || state === 'not_reproduced_unconfirmed';
}

/**
 * One row per exact object, never per hostname. Provider statements, independent checks and questions stay separate, and a
 * record without an exact object is listed on its own instead of being assigned to one.
 */
export function buildCaseObjectResults(
  record: Parameters<typeof buildCaseIncidentCoverage>[0] & Pick<CaseRecord, 'assertions' | 'observedEffects'>, now: string,
) {
  const clock = normalizeExplicitIsoTimestamp(now);
  const questions = reviewCaseQuestions(record), scheduled = caseFollowUps(record);
  const objects = buildCaseIncidentCoverage(record).map(row => {
    const checks = reviewCohort(row.reviews);
    const state = resultState(checks.shown);
    const asked = questions.filter(item => sameCaseResponseObject(item.question.recheck?.responseObject, row.responseObject));
    const followUps = objectFollowUps(scheduled.filter(item => sameCaseResponseObject(item.review.responseObject, row.responseObject)), clock);
    const closed = latestObservationCohort(row.closures, closure => closure.createdAt);
    return {
      key: JSON.stringify(row.responseObject), object: row.responseObject,
      targetRetained: row.targetRetained, targetState: row.targetRetained ? row.target.state : null,
      actionCoverage: row.actionCoverage,
      provider: latestObservationCohort(row.providerEvents, event => event.occurredAt),
      unappliedProviderEvents: row.unappliedProviderEvents.length,
      state, label: CASE_OBJECT_RESULT_LABELS[state], checks,
      /** What an inconclusive latest check leaves standing. It is older evidence, not the current state. */
      lastConclusive: isInconclusive(state) ? latestObservationCohort(row.reviews.filter(isConclusive), review => review.observedAt).latest : [],
      questions: asked, followUps, followUpAt: followUps[0]?.at ?? null, followUpDue: followUps[0]?.due ?? null, closures: row.closures,
      next: nextStep({ state, questions: asked, followUps,
        settled: row.closures.length > 0 || (row.targetRetained && row.target.state === 'resolved'),
        checkedAfterClosure: closed.observedAt !== null && (state === 'still_observed' || state === 'changed')
          && checks.latest.length > 0 && checks.observedAt! > closed.observedAt }),
    };
  }).sort((left, right) => NEXT_STEP_ORDER.indexOf(left.next.kind) - NEXT_STEP_ORDER.indexOf(right.next.kind));
  const listed = new Set(objects.map(row => row.key));
  const unlisted = (object: CaseResponseObject | undefined) => !object || !listed.has(JSON.stringify(object));
  const answered = questions.filter(item => item.answered).length;
  return {
    objects,
    unassigned: {
      checks: reviewCohort(record.observedEffects.reviews.filter(review => unlisted(review.responseObject))),
      questions: questions.filter(item => unlisted(item.question.recheck?.responseObject)),
      followUps: objectFollowUps(scheduled.filter(item => unlisted(item.review.responseObject)), clock),
    },
    questions: { open: questions.length, answered, unanswered: questions.length - answered,
      earlierWording: questions.filter(item => item.earlierWording > 0).length },
  };
}

export type CaseObjectResult = ReturnType<typeof buildCaseObjectResults>['objects'][number];

export function caseObjectName(object: CaseResponseObject): string {
  return `${object.kind.replaceAll('_', ' ')} · ${object.identifier}`;
}

export function caseCheckConditions(review: Pick<CaseObservedEffectReview, 'recheck'>): string | null {
  return review.recheck ? `${CASE_RECHECK_CONDITIONS[review.recheck.conditionsMatch]}: ${review.recheck.conditions}` : null;
}
