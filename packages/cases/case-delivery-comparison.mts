import type { CaseRecord } from './case-record-contracts.mts';
import type { CaseActionRecord, CaseActionTransitionEvent } from './case-response-records.mts';
import type { CaseDeliveryPacketReceipt } from './case-packet-correction.mts';
import type { CaseResponsePacket } from './case-response-packet-types.mts';
import { verifyCaseResponsePacketIntegrity } from './case-response-packet-integrity.mts';
import type { CaseHandoffChange, CaseHandoffCopy, compareCaseHandoffCopies } from './case-handoff-comparison.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';

// "What changed since I sent this?" A recorded delivery receipt names the exact
// canonical packet that was prepared; a selected earlier packet is compared only
// after it is shown to be that packet. A matching digest identifies the packet;
// it does not show that the recipient received or accepted it.

export type CaseHandoffChangeGroup = 'evidence' | 'recipient_scope' | 'issuance';
export const CASE_HANDOFF_CHANGE_GROUPS: readonly CaseHandoffChangeGroup[] = Object.freeze(['evidence', 'recipient_scope', 'issuance']);
export const CASE_HANDOFF_CHANGE_GROUP_LABELS: Readonly<Record<CaseHandoffChangeGroup, string>> = Object.freeze({
  evidence: 'Claims and evidence',
  recipient_scope: 'Recipient and disclosure scope',
  issuance: 'Issuance details',
});

// Packet fields that describe who receives what, and how it was issued. Every
// other field, including any not listed here, is treated as claims or evidence
// so that an unrecognised change is never filed under routine issuance.
const PACKET_RECIPIENT_SCOPE = new Set(['profile', 'recipientRoute', 'contacts', 'actionBinding', 'escalationHistory', 'escalationHistoryOmitted', 'escalationHistoryLimitations']);
const PACKET_ISSUANCE = new Set(['schema', 'schemaVersion', 'generatedAt', 'reviewRequired', 'submissionPerformed', 'authorisation', 'preflight', 'integrity']);
const EXPORT_RECIPIENT_SCOPE = new Set(['actions']);
const EXPORT_ISSUANCE = new Set(['updatedAt']);

export function caseHandoffChangeGroup(kind: CaseHandoffCopy['kind'], field: string): CaseHandoffChangeGroup {
  if (kind === 'response_packet') {
    if (PACKET_RECIPIENT_SCOPE.has(field)) return 'recipient_scope';
    if (PACKET_ISSUANCE.has(field)) return 'issuance';
    return 'evidence';
  }
  if (EXPORT_RECIPIENT_SCOPE.has(field)) return 'recipient_scope';
  if (EXPORT_ISSUANCE.has(field)) return 'issuance';
  return 'evidence';
}

type Comparison = ReturnType<typeof compareCaseHandoffCopies>;
export type CaseHandoffGroupedComparison = Readonly<{ group: CaseHandoffChangeGroup; label: string; comparison: Comparison }>;

/** Splits one comparison into groups; every row lands in exactly one group. */
export function groupCaseHandoffComparison(comparison: Comparison, kind: CaseHandoffCopy['kind']): readonly CaseHandoffGroupedComparison[] {
  return CASE_HANDOFF_CHANGE_GROUPS.map((group) => {
    const rows = comparison.rows.filter((row) => caseHandoffChangeGroup(kind, row.field) === group);
    const counts: Record<CaseHandoffChange, number> = { unchanged: 0, changed: 0, baseline_only: 0, comparison_only: 0 };
    for (const row of rows) counts[row.state] += 1;
    return Object.freeze({ group, label: CASE_HANDOFF_CHANGE_GROUP_LABELS[group],
      comparison: comparison.state === 'ready' ? { state: 'ready' as const, rows, counts } : { state: 'unavailable' as const, rows: [], counts } });
  });
}

/** Event IDs are unique only within one action, so a delivery is keyed by both. */
export type CaseRecordedDelivery = Readonly<{ key: string; action: CaseActionRecord; event: CaseActionTransitionEvent; receipt: CaseDeliveryPacketReceipt }>;

export function caseDeliveryKey(actionId: string, eventId: string): string {
  return JSON.stringify([actionId, eventId]);
}

/** Applied deliveries that retain an exact packet receipt, newest first. */
export function caseRecordedDeliveries(record: CaseRecord): readonly CaseRecordedDelivery[] {
  return record.actions.flatMap((action) => action.history
    .filter((event) => event.applied && event.packetReceipt && event.packetReceipt.caseId === record.id)
    .map((event) => Object.freeze({ key: caseDeliveryKey(action.id, event.id), action, event, receipt: event.packetReceipt! })))
    .sort((left, right) => Date.parse(right.event.occurredAt) - Date.parse(left.event.occurredAt));
}

export function submissionsWithoutPacketReceipts(record: CaseRecord): number {
  return record.actions.reduce((sum, action) => sum + action.history.filter(event => event.applied && event.nextState === 'submitted' && !event.packetReceipt).length, 0);
}

export type CaseSentPacketVerification =
  | Readonly<{ state: 'matched' }>
  | Readonly<{ state: 'mismatched'; reason: string }>;

/** Checks that a selected packet is the one a receipt recorded, recomputing its integrity. */
export async function verifyCaseSentPacket(
  copy: CaseHandoffCopy,
  receipt: Pick<CaseDeliveryPacketReceipt, 'caseId' | 'target' | 'packetDigestSha256' | 'packetVersion'>,
): Promise<CaseSentPacketVerification> {
  if (copy.kind !== 'response_packet') return { state: 'mismatched', reason: 'Select the response packet that was sent, not a Case export.' };
  if (copy.caseId !== receipt.caseId || copy.domain !== receipt.target) return { state: 'mismatched', reason: 'The selected packet belongs to a different Case or target.' };
  if (!await verifyCaseResponsePacketIntegrity(copy.record)) return { state: 'mismatched', reason: 'The selected packet’s integrity block does not match its contents.' };
  const integrity = copy.record.integrity as { digestSha256?: unknown } | undefined;
  if (integrity?.digestSha256 !== receipt.packetDigestSha256) return { state: 'mismatched', reason: 'The selected packet is not the one recorded for this delivery; its canonical digest differs.' };
  if (copy.version !== receipt.packetVersion) return { state: 'mismatched', reason: 'The selected packet’s version differs from the recorded delivery.' };
  return { state: 'matched' };
}

/** A prepared in-memory packet, presented as a comparison copy. */
export function caseHandoffCopyFromPacket(packet: CaseResponsePacket): CaseHandoffCopy {
  return Object.freeze({
    kind: 'response_packet', caseId: packet.case.id, domain: packet.case.domain, version: packet.schemaVersion,
    exportedAt: packet.generatedAt, digest: packet.integrity.digestSha256,
    record: packet as unknown as Readonly<Record<string, unknown>>,
  });
}

/** Same fields the receipt verifier binds: a digest alone is not a verified copy for another target or version. */
export function caseDeliveryCopyKey(receipt: Pick<CaseDeliveryPacketReceipt, 'caseId' | 'target' | 'packetVersion' | 'packetDigestSha256'>): string {
  return JSON.stringify([receipt.caseId, receipt.target, receipt.packetVersion, receipt.packetDigestSha256]);
}

/** Retain only the pin IDs explicitly listed in an exact receipt-matched copy. */
export async function verifiedDeliveryPinInventory(copy: CaseHandoffCopy, deliveries: readonly CaseRecordedDelivery[]) {
  if (copy.kind !== 'response_packet') return null;
  const digest = (copy.record.integrity as { digestSha256?: unknown } | undefined)?.digestSha256;
  const match = deliveries.find(({ receipt }) => receipt.packetDigestSha256 === digest && receipt.caseId === copy.caseId
    && receipt.target === copy.domain && receipt.packetVersion === copy.version);
  if (!match || (await verifyCaseSentPacket(copy, match.receipt)).state !== 'matched') return null;
  const pins = copy.record.selectedEvidence;
  if (!Array.isArray(pins) || !pins.every(pin => pin && typeof pin.id === 'string')) return null;
  return { key: caseDeliveryCopyKey(match.receipt), pinIds: new Set<string>(pins.map(pin => pin.id)) };
}

/** Compare a verified packet with dates on the current pins. Normalised or
 * imported pin dates do not prove when this workspace first held the evidence. */
export function caseDeliveryEvidenceTiming(
  sent: CaseHandoffCopy,
  current: CaseResponsePacket | null,
  record: Pick<CaseRecord, 'evidencePins'>,
  deliveredAt: string,
) {
  const included = sent.kind === 'response_packet' && Array.isArray(sent.record.selectedEvidence)
    ? sent.record.selectedEvidence as readonly CaseResponsePacket['selectedEvidence'][number][] : [];
  const sentIds = new Set(included.map(pin => pin.id));
  const retained = new Map(record.evidencePins.map(pin => [pin.id, pin]));
  const deliveryTime = normalizeExplicitIsoTimestamp(deliveredAt);
  const additional = (current?.selectedEvidence ?? []).filter(pin => !sentIds.has(pin.id)).map(pin => {
    const pinDate = normalizeExplicitIsoTimestamp(retained.get(pin.id)?.createdAt);
    return { pin, pinDate, datedLater: pinDate !== null && deliveryTime !== null && Date.parse(pinDate) > Date.parse(deliveryTime) };
  });
  return { included, laterDated: additional.filter(row => row.datedLater), availabilityUnknown: additional.filter(row => !row.datedLater) };
}

/** Compare declarations in a validated packet with an integrity-verified
 * package. The package verifier, not the packet or a filename, admits bytes.
 * Matching a recorded delivery is a separate check. */
export function compareCaseDeliveryOriginals(
  references: readonly CaseResponsePacket['artefactReferences'][number][],
  verifiedEntries: readonly Readonly<{ id: string; contentDigestSha256: string; byteLength: number }>[],
) {
  const byDigest = new Map<string, typeof verifiedEntries[number][]>();
  for (const entry of verifiedEntries) {
    const copies = byDigest.get(entry.contentDigestSha256) ?? [];
    copies.push(entry);
    byDigest.set(entry.contentDigestSha256, copies);
  }
  // Packet references use bare hex; the verified manifest uses prefixed digests.
  const declarations = new Set<string>();
  const rows = references.map(reference => {
    const digest = `sha256:${reference.digestSha256}`;
    declarations.add(digest);
    const candidates = byDigest.get(digest) ?? [];
    const matches = candidates.filter(entry => entry.byteLength === reference.byteLength);
    const state = reference.byteLength === null ? 'length_undeclared'
      : matches.length ? 'matched' : candidates.length ? 'length_mismatch' : 'not_found';
    return { id: reference.id, label: reference.label, state, matchingIds: matches.map(entry => entry.id) } as const;
  });
  return { rows, unreferencedIds: verifiedEntries.filter(entry => !declarations.has(entry.contentDigestSha256)).map(entry => entry.id) };
}
