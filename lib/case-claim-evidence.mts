import { sha256ArtifactBytes } from '../packages/evidence/artifact-integrity.mts';
import type { RetainedFileReference } from '../packages/evidence/retained-file.mts';
import { reproduceCaseClaim, type CaseClaimEvidence } from '../packages/cases/case-claim-reproduction.mts';
import { readCaseAttachments, type CaseAttachment } from '../packages/cases/case-attachment-model.mts';
import type { CaseRecord } from '../packages/cases/case-record-contracts.mts';
import { LOOKUP_EVIDENCE_REPLAY_MAX_BYTES, parseLookupEvidenceReplay } from './lookup-evidence-replay.mts';

/**
 * Read one explicitly selected Case file for a claim check. Null bytes mean the copy does not carry the file.
 * The bytes must match the Case reference before the shared Lookup-evidence reader interprets them.
 */
export async function readCaseClaimEvidence(bytes: Uint8Array | null, reference: RetainedFileReference): Promise<CaseClaimEvidence> {
  if (!bytes) return Object.freeze({ state: 'omitted' });
  if (reference.byteLength > LOOKUP_EVIDENCE_REPLAY_MAX_BYTES) return Object.freeze({ state: 'oversize' });
  if (bytes.byteLength !== reference.byteLength || await sha256ArtifactBytes(bytes) !== reference.digestSha256) {
    return Object.freeze({ state: 'unverified' });
  }
  const digest = /^sha256:([a-f0-9]{64})$/u.exec(reference.digestSha256)?.[1];
  if (!digest) return Object.freeze({ state: 'unrelated' });
  try {
    const replay = await parseLookupEvidenceReplay(bytes, { expectedSha256: digest, includeMxObservation: true });
    return Object.freeze({ state: 'lookup_evidence', mx: replay.mxObservation ?? null });
  } catch (error) {
    // The shared reader rejects unsupported, malformed and checksum-inconsistent exports with ordinary errors.
    if (error instanceof Error) return Object.freeze({ state: 'unrelated' });
    throw error;
  }
}

export type CaseClaimSelection = Readonly<{ pinId: string; attachmentId: string }>;

/**
 * Resolve one explicit pin and one explicit original from the Cases in a copy, then check the claim. The selection is
 * the only association: no file is chosen by name, order, proximity or content. A pin identifier held by more than one
 * Case is ambiguous rather than resolved to the first one.
 */
export async function reproduceSelectedCaseClaim(
  records: readonly Pick<CaseRecord, 'evidencePins' | 'attachments'>[],
  selection: CaseClaimSelection,
  readOriginal: (attachment: CaseAttachment) => Promise<Uint8Array | null>,
) {
  const holders = records.flatMap(record => record.evidencePins.filter(pin => pin.id === selection.pinId).map(pin => ({ record, pin })));
  if (holders.length > 1) return reproduceCaseClaim('ambiguous', Object.freeze({ state: 'not_referenced' }));
  const holder = holders[0];
  if (!holder) return reproduceCaseClaim(null, Object.freeze({ state: 'not_referenced' }));
  const attachment = readCaseAttachments(holder.record.attachments)?.find(item => item.id === selection.attachmentId);
  if (!attachment) return reproduceCaseClaim(holder.pin, Object.freeze({ state: 'not_referenced' }));
  // A recorded size above the reader limit is known before any claim-specific read or hash.
  if (attachment.byteLength > LOOKUP_EVIDENCE_REPLAY_MAX_BYTES) return reproduceCaseClaim(holder.pin, Object.freeze({ state: 'oversize' }));
  return reproduceCaseClaim(holder.pin, await readCaseClaimEvidence(await readOriginal(attachment), attachment));
}
