import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
import { formatEvidenceDate } from './evidence-time.ts';
import { recheckPlanQuestions } from './case-recheck-questions.ts';
import type { CaseResponseStage, CaseResponseStageId } from './case-response-stage.ts';

export type CaseNextQuestion = Readonly<{
  question: string;
  detail: string;
  status: CaseResponseStage['status'];
  open: Readonly<{ kind: 'question'; id: string }> | Readonly<{ kind: 'stage'; id: CaseResponseStageId }>;
  openLabel: string;
}>;

const STAGE_QUESTIONS: Readonly<Record<CaseResponseStageId, string>> = {
  observation: 'What was observed, and where did it come from?',
  assessment: 'What does the saved evidence support?',
  response_decision: 'Who needs to act, and by when?',
  evidence_handoff: 'What does the recipient need to see?',
  outcome_tracking: 'What changed after the response?',
};

/**
 * The one question to show beside the Case heading: a saved question that is
 * due, or else the first step that is not finished. It reads what is already
 * recorded and does not decide that a Case is complete.
 */
export function caseNextQuestion(record: CaseRecord, stage: CaseResponseStage | undefined, now: string): CaseNextQuestion | null {
  const due = recheckPlanQuestions([record], now).find(item => item.state === 'due');
  if (due) return {
    question: due.statement,
    detail: `Saved question, due ${formatEvidenceDate(due.dueAt!)}.`,
    status: 'attention', open: { kind: 'question', id: due.id }, openLabel: 'Open saved question',
  };
  if (!stage) return null;
  return {
    question: stage.status === 'complete' ? 'Is any follow-up still due?' : STAGE_QUESTIONS[stage.id],
    detail: stage.nextRequirement, status: stage.status,
    open: { kind: 'stage', id: stage.id }, openLabel: `Open ${stage.label.toLowerCase()}`,
  };
}
