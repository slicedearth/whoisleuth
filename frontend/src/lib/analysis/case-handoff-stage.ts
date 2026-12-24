import { buildCaseResponsePreflight, buildCaseResponseReadiness } from './case-response-packet.ts';
import { CASE_RESPONSE_STAGE_DEFINITIONS, type CaseResponseStage } from './case-response-stage.ts';
import { casePacketApprovalState } from './case-packet-approval.ts';
import type { CaseRecord } from '../cases.ts';

export function handoffStage(
  { counts }: ReturnType<typeof buildCaseResponsePreflight>, approval: ReturnType<typeof casePacketApprovalState>,
): CaseResponseStage {
  return {
    id: 'evidence_handoff',
    ...CASE_RESPONSE_STAGE_DEFINITIONS.evidence_handoff,
    status: approval.stageStatus,
    summary: `${counts.pass} preflight pass, ${counts.caution} caution, and ${counts.block} block.`,
    nextRequirement: approval.message,
  };
}

// Until the disclosure is opened the editor has no selected evidence,
// recipient, confirmations or authority. Never prefill on the analyst's behalf.
export function initialHandoffStage(record: CaseRecord, now: string) {
  const input = { profile: 'internal_soc', selectedEvidencePinIds: [] };
  const preflight = buildCaseResponsePreflight(record, input, now);
  return handoffStage(preflight, casePacketApprovalState({
    preflight, readiness: buildCaseResponseReadiness(record, input, now),
    reviewPresent: false, reviewCurrent: false, confirmationsComplete: false, confirmed: false, interrupted: false,
  }));
}
