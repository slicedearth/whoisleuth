import { sha256ArtifactBytes } from '../packages/evidence/artifact-integrity.mts';
import type { RetainedFileReference } from '../packages/evidence/retained-file.mts';
import { MAX_CASE_CLAIM_GROUP, reproduceCaseClaim, type CaseClaimEvidence, type CaseClaimReproduction } from '../packages/cases/case-claim-reproduction.mts';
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
    const replay = await parseLookupEvidenceReplay(bytes, { expectedSha256: digest, includeMxObservation: true, includeAddressObservations: true, includeTlsLeafObservation: true });
    return Object.freeze({ state: 'lookup_evidence', mx: replay.mxObservation ?? null,
      addresses: Object.freeze({ a: replay.addressObservations?.a ?? null, aaaa: replay.addressObservations?.aaaa ?? null }),
      tls: replay.tlsLeafObservation ?? null });
  } catch (error) {
    // The shared reader rejects unsupported, malformed and checksum-inconsistent exports with ordinary errors.
    if (error instanceof Error) return Object.freeze({ state: 'unrelated' });
    throw error;
  }
}

/**
 * Check several deliberately selected pins from one Case against one selected original of that Case. Each pin is
 * resolved without reading first; only if at least one pin can be compared is the original read once and passed once
 * through the verified Lookup evidence reader, and every comparable pin is then judged from that one projection.
 * Results keep the selection order and are independent: no combined verdict is formed.
 */
export async function reproduceCaseClaimGroup(
  record: Pick<CaseRecord, 'evidencePins' | 'attachments'>,
  pinIds: readonly string[],
  attachmentId: string,
  readOriginal: (attachment: CaseAttachment) => Promise<Uint8Array | null>,
  isPresent?: (attachment: CaseAttachment) => boolean,
): Promise<readonly CaseClaimReproduction[]> {
  if (!pinIds.length || pinIds.length > MAX_CASE_CLAIM_GROUP || new Set(pinIds).size !== pinIds.length) {
    throw new RangeError(`Select between 1 and ${MAX_CASE_CLAIM_GROUP} different observations.`);
  }
  const resolved = pinIds.map(pinId => resolveCaseClaimSelection([record], { pinId, attachmentId }, isPresent));
  let evidence: CaseClaimEvidence | null = null;
  for (const item of resolved) {
    if ('result' in item) continue;
    // Every comparable pin of this one Case resolves the same referenced original, so one read serves them all.
    evidence ??= await readCaseClaimEvidence(await readOriginal(item.attachment), item.attachment);
  }
  return Object.freeze(resolved.map(item => 'result' in item ? item.result : reproduceCaseClaim(item.pin, evidence!)));
}

export type CaseClaimGroupSelection = Readonly<{ pinIds: readonly string[]; attachmentId: string }>;
export type CaseClaimSelection = Readonly<{ pinId: string; attachmentId: string }>;
type SelectedPin = CaseRecord['evidencePins'][number];
/**
 * A selection resolved without reading any file: either the result the pin or the selection already establishes, or
 * the pin and the referenced original whose verified evidence is still needed.
 */
export type ResolvedCaseClaimSelection =
  | Readonly<{ result: CaseClaimReproduction }>
  | Readonly<{ pin: SelectedPin; attachment: CaseAttachment }>;

const NOT_REFERENCED: CaseClaimEvidence = Object.freeze({ state: 'not_referenced' });

/**
 * Resolve one explicit pin and one explicit original from the Cases in a copy. The selection is the only association:
 * no file is chosen by name, order, proximity or content. A pin identifier held by more than one Case is ambiguous
 * rather than resolved to the first one. The evaluator judges the pin itself before any evidence, so a pin it cannot
 * compare on its own (unsupported or incomplete) gets that exact result here and no file is read for it.
 */
export function resolveCaseClaimSelection(
  records: readonly Pick<CaseRecord, 'evidencePins' | 'attachments'>[],
  selection: CaseClaimSelection,
  isPresent?: (attachment: CaseAttachment) => boolean,
): ResolvedCaseClaimSelection {
  const holders = records.flatMap(record => record.evidencePins.filter(pin => pin.id === selection.pinId).map(pin => ({ record, pin })));
  if (holders.length > 1) return Object.freeze({ result: reproduceCaseClaim('ambiguous', NOT_REFERENCED) });
  const holder = holders[0];
  if (!holder) return Object.freeze({ result: reproduceCaseClaim(null, NOT_REFERENCED) });
  const pinOnly = reproduceCaseClaim(holder.pin, NOT_REFERENCED);
  if (pinOnly.reason !== 'evidence_not_referenced') return Object.freeze({ result: pinOnly });
  const attachment = readCaseAttachments(holder.record.attachments)?.find(item => item.id === selection.attachmentId);
  if (!attachment) return Object.freeze({ result: pinOnly });
  if (isPresent?.(attachment) === false) return Object.freeze({ result: reproduceCaseClaim(holder.pin, { state: 'omitted' }) });
  // A recorded size above the reader limit is known before any claim-specific read or hash.
  if (attachment.byteLength > LOOKUP_EVIDENCE_REPLAY_MAX_BYTES) return Object.freeze({ result: reproduceCaseClaim(holder.pin, Object.freeze({ state: 'oversize' })) });
  return Object.freeze({ pin: holder.pin, attachment });
}

/** Resolve one explicit pin and one explicit original, then read and check the original only when the pin needs it. */
export async function reproduceSelectedCaseClaim(
  records: readonly Pick<CaseRecord, 'evidencePins' | 'attachments'>[],
  selection: CaseClaimSelection,
  readOriginal: (attachment: CaseAttachment) => Promise<Uint8Array | null>,
  isPresent?: (attachment: CaseAttachment) => boolean,
) {
  const resolved = resolveCaseClaimSelection(records, selection, isPresent);
  if ('result' in resolved) return resolved.result;
  return reproduceCaseClaim(resolved.pin, await readCaseClaimEvidence(await readOriginal(resolved.attachment), resolved.attachment));
}

/**
 * Whether this copy carries a referenced original's verified bytes and whether they are within the claim reader's size
 * limit. Presence is not support: the bytes are interpreted only after the analyst selects them.
 */
export type CaseClaimOriginalStatus = 'present_within_limit' | 'too_large' | 'not_in_copy';
export type CaseClaimOriginalChoice = Readonly<{
  attachmentId: string; fileName: string; mediaType: string; byteLength: number; status: CaseClaimOriginalStatus;
}>;
/** Package-local context that tells otherwise identical observations apart. It is shown to the analyst only. */
export type CaseClaimCaseContext = Readonly<{
  /** The Case's position among the Cases in this copy, and how many there are. */
  ordinal: number; caseCount: number;
  domain: string; title: string | null;
  /** Every original the Case references, including any beyond the listed choices. */
  referencedOriginals: number;
}>;
export type CaseClaimCandidate = Readonly<{
  pinId: string; field: string; hostname: string; observedAt: string; originals: readonly CaseClaimOriginalChoice[];
  caseContext: CaseClaimCaseContext;
}>;
/**
 * Returns one explicit selection, or null when the copy offers nothing to select; analyst cancellation throws an
 * AbortError. `omitted` counts listable observations beyond the cap; `withoutOriginal` counts eligible observations
 * whose Case references no original, which are never listed.
 */
export type CaseClaimChooser = (candidates: readonly CaseClaimCandidate[], omitted: number, withoutOriginal: number) => Promise<CaseClaimSelection | null>;
/** Interactive choices stay short enough to read; scripts can still select any pin by identifier. */
export const MAX_CASE_CLAIM_CHOICES = 100;

/**
 * List the pins in a copy that a claim check can compare, each with the originals its own Case references. Eligibility
 * uses the same checks as the comparison; a pin identifier held by more than one Case is left out rather than guessed.
 * A pin whose Case references no original cannot be paired, so it is counted rather than listed, and the cap applies to
 * the pins that remain. Nothing is paired: every original the Case references is listed with whether this copy carries
 * its verified bytes within the size limit. No original is parsed here; whether it is supported evidence is decided only
 * after it is selected.
 */
export function caseClaimCandidates(
  records: readonly Pick<CaseRecord, 'evidencePins' | 'attachments' | 'domain' | 'title'>[],
  isPresent: (attachment: CaseAttachment) => boolean,
): Readonly<{ candidates: readonly CaseClaimCandidate[]; omitted: number; withoutOriginal: number }> {
  const holders = new Map<string, number>();
  for (const record of records) for (const pin of record.evidencePins) holders.set(pin.id, (holders.get(pin.id) ?? 0) + 1);
  const candidates: CaseClaimCandidate[] = [];
  let omitted = 0, withoutOriginal = 0;
  for (const [index, record] of records.entries()) {
    const attachments = readCaseAttachments(record.attachments) ?? [];
    const caseContext: CaseClaimCaseContext = Object.freeze({ ordinal: index + 1, caseCount: records.length,
      domain: record.domain, title: record.title || null, referencedOriginals: attachments.length });
    // One immutable choice list per Case, built only when a listed pin of this Case needs it.
    let originals: readonly CaseClaimOriginalChoice[] | null = null;
    for (const pin of record.evidencePins) {
      if (holders.get(pin.id) !== 1) continue;
      const checked = reproduceCaseClaim(pin, Object.freeze({ state: 'not_referenced' }));
      if (checked.reason !== 'evidence_not_referenced' || !checked.claim?.hostname || !checked.claim.observedAt) continue;
      if (!attachments.length) { withoutOriginal++; continue; }
      if (candidates.length >= MAX_CASE_CLAIM_CHOICES) { omitted++; continue; }
      candidates.push(Object.freeze({
        pinId: pin.id, field: checked.claim.field!, hostname: checked.claim.hostname, observedAt: checked.claim.observedAt, caseContext,
        originals: originals ??= Object.freeze(attachments.slice(0, MAX_CASE_CLAIM_CHOICES).map(attachment => Object.freeze({
          attachmentId: attachment.id, fileName: attachment.fileName, mediaType: attachment.mediaType, byteLength: attachment.byteLength,
          status: !isPresent(attachment) ? 'not_in_copy' as const : attachment.byteLength > LOOKUP_EVIDENCE_REPLAY_MAX_BYTES ? 'too_large' as const : 'present_within_limit' as const,
        }))),
      }));
    }
  }
  return Object.freeze({ candidates: Object.freeze(candidates), omitted, withoutOriginal });
}
