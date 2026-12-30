import type { CaseRecord } from './case-record-contracts.mts';
import type { CaseActionRecord } from './case-response-records.mts';
import { caseDeliveryCopyKey, caseRecordedDeliveries, submissionsWithoutPacketReceipts, type CaseRecordedDelivery } from './case-delivery-comparison.mts';
import { correctionDelivery } from './case-packet-correction.mts';

// "This claim was wrong. Who was told?" A read-only view that joins one claim's linked pins, the decisions that cite the
// same pins, the deliveries whose exact packet is shown to contain them, and the corrections recorded for each delivery.
// A packet that was not supplied stays unknown. Sharing a pin does not show that a decision relied on the claim, or that a
// recipient was told about the decision.

export type CaseCorrectionStance = 'supports' | 'contradicts' | 'unresolved';
type Claim = CaseRecord['assertions'][number];

export type CaseCorrectionDelivery = CaseRecordedDelivery & Readonly<{
  /** The linked pins listed in a verified copy of this packet, or null while no copy has been verified. */
  includedPinIds: readonly string[] | null;
  /** Every correction or retraction request already recorded for this exact delivery, oldest first. */
  corrections: readonly CaseActionRecord[];
  /** Why no new draft is offered here, or null when one can be prepared. */
  unavailable: string | null;
}>;

export interface CaseCorrectionImpact {
  claim: Claim;
  pins: readonly Readonly<{ pin: CaseRecord['evidencePins'][number]; stance: CaseCorrectionStance }>[];
  /** References to pins that this Case no longer keeps. */
  missingPins: number;
  /** Decisions and other claims that cite at least one of the same pins. */
  decisions: readonly Readonly<{ decision: CaseRecord['decisions'][number]; pinIds: readonly string[] }>[];
  otherClaims: readonly Readonly<{ claim: Claim; pinIds: readonly string[] }>[];
  deliveries: readonly CaseCorrectionDelivery[];
  submissionsWithoutReceipts: number;
}

/** Applies the same rules as a saved correction to the exact delivery, so a draft is never offered that could not be recorded. */
function ineligible(record: CaseRecord, { action, event, receipt }: CaseRecordedDelivery): string | null {
  try {
    correctionDelivery(record.actions, { originActionId: action.id, recipient: receipt.recipient, responseObjects: receipt.responseObjects,
      correction: { version: 1, purpose: 'correction', deliveryEventId: event.id, packetDigestSha256: receipt.packetDigestSha256, packetVersion: receipt.packetVersion,
        reason: '', previousStatement: '', correctedStatement: '', evidencePinIds: [], profile: receipt.profile } }, { caseId: record.id, target: record.domain });
    return null;
  } catch { return 'This delivery’s recipient, target or receipt does not allow a linked correction.'; }
}

export function caseCorrectionImpact(record: CaseRecord, claimId: string, inventories: ReadonlyMap<string, ReadonlySet<string>> = new Map()): CaseCorrectionImpact | null {
  const claim = record.assertions.find(item => item.id === claimId);
  if (!claim) return null;
  // Matches the Case model: citations stored without a stance are read as support.
  const stances = new Map<string, CaseCorrectionStance>(claim.evidencePinIds.map(id => [id, 'supports']));
  for (const relation of claim.evidenceRelations ?? []) stances.set(relation.evidencePinId, relation.stance);
  const pins = record.evidencePins.filter(pin => stances.has(pin.id)).map(pin => ({ pin, stance: stances.get(pin.id)! }));
  const linked = new Set(pins.map(({ pin }) => pin.id)), shared = (ids: readonly string[]) => ids.filter(id => linked.has(id));
  return {
    claim, pins, missingPins: stances.size - pins.length,
    decisions: record.decisions.map(decision => ({ decision, pinIds: shared(decision.evidencePinIds) })).filter(item => item.pinIds.length),
    otherClaims: record.assertions.filter(item => item !== claim).map(item => ({ claim: item, pinIds: shared(item.evidencePinIds) })).filter(item => item.pinIds.length),
    deliveries: linked.size ? caseRecordedDeliveries(record).map((delivery): CaseCorrectionDelivery => {
      const inventory = inventories.get(caseDeliveryCopyKey(delivery.receipt)), includedPinIds = inventory ? [...linked].filter(id => inventory.has(id)) : null;
      const corrections = record.actions.filter(action => action.originActionId === delivery.action.id && action.correction?.deliveryEventId === delivery.event.id);
      return { ...delivery, includedPinIds, corrections,
        unavailable: includedPinIds === null ? 'Verify a copy of this packet first.'
          : !includedPinIds.length ? 'This packet did not list a pin linked to the claim.'
            : corrections.some(action => ['drafting', 'ready_for_review', 'reviewed', 'authorised'].includes(action.state)) ? 'A correction for this delivery is already being prepared.'
              : ineligible(record, delivery) };
    }) : [],
    submissionsWithoutReceipts: submissionsWithoutPacketReceipts(record),
  };
}
