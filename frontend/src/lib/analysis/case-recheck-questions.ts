import { readCaseAttachments, type CaseAttachment } from '../../../../packages/cases/case-attachment-model.mts';
import { answersCurrentWording, caseFollowUps } from '../../../../packages/cases/case-follow-ups.mts';
import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
import { caseRecheckAnswerContext, caseRecheckQuestions, type CaseRecheckAnswerContext } from '../../../../packages/cases/case-recheck-model.mts';
import type { CaseEvidencePin } from '../../../../packages/cases/case-response-records.mts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';

export type RecheckQuestionState = 'due' | 'unanswered' | 'later' | 'answered';

export type RecheckPlanQuestion = Readonly<{
  key: string;
  caseId: string;
  caseDomain: string;
  id: string;
  statement: string;
  state: RecheckQuestionState;
  dueAt: string | null;
  /** The latest measured time for the current wording. An answer that is due again needs a later observation. */
  answeredAt: string | null;
  context: CaseRecheckAnswerContext;
  pins: readonly CaseEvidencePin[];
  originals: readonly CaseAttachment[];
}>;

/** Every open recheck question, due ones first and then in Case order. */
export function recheckPlanQuestions(records: readonly CaseRecord[], now: string): readonly RecheckPlanQuestion[] {
  const at = Date.parse(now), rank: Readonly<Record<RecheckQuestionState, number>> = { due: 0, unanswered: 1, later: 2, answered: 3 };
  return records.flatMap(record => {
    const followUps = caseFollowUps(record);
    const originals = (readCaseAttachments(record.attachments) ?? []).filter(item => item.mediaType === 'application/json');
    return caseRecheckQuestions(record.assertions).map((question): RecheckPlanQuestion => {
      const dueAt = followUps.find(item => item.question?.id === question.id)?.at ?? null;
      const answers = record.observedEffects.reviews.filter(review => review.recheck?.questionId === question.id && answersCurrentWording(question, review));
      const observed = answers.flatMap(review => normalizeExplicitIsoTimestamp(review.observedAt) ?? []).sort();
      return {
        key: `${record.id}:${question.id}`, caseId: record.id, caseDomain: record.domain, id: question.id, statement: question.statement,
        state: dueAt ? Date.parse(dueAt) <= at ? 'due' : 'later' : answers.length ? 'answered' : 'unanswered',
        dueAt, answeredAt: observed.at(-1) ?? null, context: caseRecheckAnswerContext(question, 'unknown'), pins: record.evidencePins, originals,
      };
    });
  }).sort((left, right) => rank[left.state] - rank[right.state] || (left.dueAt && right.dueAt ? Date.parse(left.dueAt) - Date.parse(right.dueAt) : 0));
}
