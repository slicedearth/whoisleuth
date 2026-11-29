import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
import { caseRecordedDeliveries, submissionsWithoutPacketReceipts } from '../../../../packages/cases/case-delivery-comparison.mts';
import type { ExternalIntelligenceFormat } from './external-intelligence-import.ts';

/** A format and record ID match is evidence of a reference, not authentication of the file. */
export function matchCaseWithdrawals(cases: readonly CaseRecord[], format: ExternalIntelligenceFormat, withdrawnIds: readonly string[]) {
  const ids = new Set(withdrawnIds);
  if (!ids.size) return [];
  return cases.flatMap(record => {
    const assertions = record.assertions.filter(({ provenance }) => provenance?.format === format
      && provenance.externalId !== null && ids.has(provenance.externalId));
    return assertions.length ? [{ record, assertions }] : [];
  });
}

export function reviewCaseWithdrawal({ record, assertions }: ReturnType<typeof matchCaseWithdrawals>[number]) {
  const references = new Set(assertions.flatMap(assertion => assertion.evidencePinIds));
  const pins = record.evidencePins.filter(pin => references.has(pin.id));
  const pinIds = new Set(pins.map(pin => pin.id));
  return {
    pins,
    pinIds,
    decisions: record.decisions.filter(decision => decision.evidencePinIds.some(id => pinIds.has(id))),
    deliveries: pinIds.size ? caseRecordedDeliveries(record) : [],
    withoutReceipts: pinIds.size ? submissionsWithoutPacketReceipts(record) : 0,
  };
}
