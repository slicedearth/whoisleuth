import type { CaseRecord } from './case-record-contracts.mts';
import type { CaseEvidencePin } from './case-response-records.mts';

export const CONTAINMENT_REHEARSAL_FILE_NAME = 'containment-rehearsal.json';
export const CONTAINMENT_PROPOSAL_REVIEW_TITLE = 'Reviewed containment rehearsal';

/** The retained review summary pin that records this exact proposal file. */
export function containmentProposalSummaryPin(record: Pick<CaseRecord, 'evidencePins'>, digestSha256: string): CaseEvidencePin | null {
  const matches = record.evidencePins.filter(pin => pin.label === 'Local review summary' && pin.source === CONTAINMENT_PROPOSAL_REVIEW_TITLE
    && pin.value.endsWith(`Review file: ${digestSha256}.`));
  return matches.length === 1 ? matches[0]! : null;
}

export function containmentProposalFiles(record: Pick<CaseRecord, 'attachments' | 'evidencePins'>) {
  const candidates = (record.attachments ?? []).filter(item =>
    item.fileName === CONTAINMENT_REHEARSAL_FILE_NAME && item.mediaType === 'application/json');
  const reviewed = candidates.filter(item => containmentProposalSummaryPin(record, item.digestSha256));
  return { reviewed, withoutReview: candidates.length - reviewed.length };
}
