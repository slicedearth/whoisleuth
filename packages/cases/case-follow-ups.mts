import type { CaseRecord } from './case-record-contracts.mts';
import type { CaseAssertionRecord, CaseObservedEffectReview } from './case-response-records.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { caseRecheckAnswerContext, caseRecheckQuestions } from './case-recheck-model.mts';
import { sameCaseResponseObject } from './case-response-object.mts';

type FollowUpRecord = Pick<CaseRecord, 'assertions' | 'observedEffects'>;

/** An answer keeps the question it was given. A later edit to the question does not change what was answered. */
export function answersCurrentWording(question: CaseAssertionRecord, answer: CaseObservedEffectReview): boolean {
  return Boolean(answer.recheck)
    && JSON.stringify(caseRecheckAnswerContext(question, answer.recheck!.conditionsMatch)) === JSON.stringify(answer.recheck);
}

const sameScope = (left: CaseObservedEffectReview, right: CaseObservedEffectReview) => !left.responseObject && !right.responseObject
  || sameCaseResponseObject(left.responseObject, right.responseObject);

/**
 * The independent checks that no later check has replaced, with the open question each one belongs to. A later check
 * replaces an earlier one only for the same object and the same question, so an answer to one question never removes
 * the deadline of another. An answer to earlier wording does not replace one to the current wording. A check without a
 * question replaces other checks without one, and those whose question is no longer open. An undated check cannot be ordered.
 */
export function currentCaseReviews(record: FollowUpRecord): readonly { review: CaseObservedEffectReview; question: CaseAssertionRecord | null }[] {
  const questions = new Map(caseRecheckQuestions(record.assertions).map(question => [question.id, question]));
  const rows = record.observedEffects.reviews.map(review => {
    const asked = review.recheck?.questionId ?? null, question = asked === null ? null : questions.get(asked) ?? null;
    return { review, asked, question, at: normalizeExplicitIsoTimestamp(review.observedAt), current: question !== null && answersCurrentWording(question, review) };
  });
  type Row = typeof rows[number];
  const replaces = (later: Row, earlier: Row) => later.at !== null && earlier.at !== null && Date.parse(later.at) > Date.parse(earlier.at)
    && (later.asked === null ? earlier.question === null : later.asked === earlier.asked && (later.current || !earlier.current))
    && sameScope(later.review, earlier.review);
  return rows.filter(row => !rows.some(later => replaces(later, row))).map(({ review, question }) => ({ review, question }));
}

export interface CaseFollowUp {
  at: string;
  review: CaseObservedEffectReview;
  /** The open question to answer then, or null for a check without one. */
  question: CaseAssertionRecord | null;
}

/** Every scheduled check that still stands, earliest first. Checks at the same time follow the order of their questions. */
export function caseFollowUps(record: FollowUpRecord): readonly CaseFollowUp[] {
  const order = new Map(record.assertions.map((assertion, index) => [assertion.id, index]));
  const rank = (item: CaseFollowUp) => item.question ? order.get(item.question.id)! : order.size;
  return currentCaseReviews(record).flatMap(({ review, question }) => {
    const at = normalizeExplicitIsoTimestamp(review.followUpAt);
    return at ? [{ at, review, question }] : [];
  }).sort((left, right) => Date.parse(left.at) - Date.parse(right.at) || rank(left) - rank(right)
    || (left.review.id < right.review.id ? -1 : left.review.id > right.review.id ? 1 : 0));
}

/** Active work and the checks that still stand; historical inclusion is an explicit read-only choice. */
export function caseFollowUpSources(record: CaseRecord, includeHistorical = false) {
  return {
    actions: includeHistorical ? record.actions : record.actions.filter((action) => action.state !== 'terminal'),
    reviews: includeHistorical ? record.observedEffects.reviews : currentCaseReviews(record).map(({ review }) => review),
  };
}
