import { parseBoundedJsonObject } from '../analysis/bounded-json.mts';
import { claimSharingMarkings, markingFromText, scanSharingMetadata, TLP_MARKINGS, tlpLabel } from '../interchange/sharing-policy.mts';
import type { CaseRecord } from './case-record-contracts.mts';
import type { buildCaseResponseReviewInputs } from './case-response-packet.mts';

type PacketMaterial = ReturnType<typeof buildCaseResponseReviewInputs>;

function sharingMetadata(value: Record<string, unknown>) {
  const { importedMarkings, riskyKeyCount } = scanSharingMetadata(value);
  return { markings: TLP_MARKINGS.filter(marking => importedMarkings.includes(marking)).map(tlpLabel), riskyKeyCount };
}

/** The exact recipient fields and their explicitly linked claims, not a dump of the Case. */
export function reviewPacketSharingMetadata(record: Pick<CaseRecord, 'assertions'>, material: PacketMaterial) {
  const selectedPins = new Map(material.selectedEvidence.map(pin => [pin.id, pin.label]));
  const included = new Set(material.contradictions.map(claim => claim.id));
  const claims = record.assertions.flatMap(claim => {
    const markings = claim.provenance ? claimSharingMarkings(claim.provenance) : [];
    if (!markings.length) return [];
    const selected = claim.evidencePinIds.filter(id => selectedPins.has(id));
    const disclosed = included.has(claim.id);
    if (!selected.length && !disclosed) return [];
    return [{ id: claim.id, disclosed, pins: selected.map(id => ({ id, label: selectedPins.get(id)! })),
      otherMarkings: markings.some(marking => markingFromText(marking) === null),
      ...sharingMetadata({ markings }) }];
  });
  return { ...sharingMetadata(material), claims };
}

export const MAX_PACKET_SHARING_FILES = 8;
export const MAX_PACKET_SHARING_FILE_BYTES = 1024 * 1024;

/** Review only structured metadata in one explicitly selected, already verified JSON original. */
export async function readPacketFileSharingMetadata(file: Blob) {
  if (!file.size || file.size > MAX_PACKET_SHARING_FILE_BYTES) throw new RangeError('Sharing metadata review accepts JSON originals up to 1 MiB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    return sharingMetadata(parseBoundedJsonObject(new TextDecoder('utf-8', { fatal: true }).decode(bytes), {
      label: 'Selected JSON original', maximumBytes: MAX_PACKET_SHARING_FILE_BYTES,
    }));
  } finally { bytes.fill(0); }
}
