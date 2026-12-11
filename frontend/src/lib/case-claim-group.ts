import type { CaseRecord } from '#lib/cases.ts';
import type { CaseAttachment } from '../../../packages/cases/case-attachment-model.mts';
import { reproduceCaseClaim, type CaseClaimEvidence, type CaseClaimReproduction } from '../../../packages/cases/case-claim-reproduction.mts';
import { readCaseClaimEvidence, resolveCaseClaimSelection } from '../../../lib/case-claim-evidence.mts';

/** At most this many retained observations are checked together against one original. */
export const MAX_CASE_CLAIM_GROUP = 5;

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
): Promise<readonly CaseClaimReproduction[]> {
  if (!pinIds.length || pinIds.length > MAX_CASE_CLAIM_GROUP || new Set(pinIds).size !== pinIds.length) {
    throw new RangeError(`Select between 1 and ${MAX_CASE_CLAIM_GROUP} different observations.`);
  }
  const resolved = pinIds.map(pinId => resolveCaseClaimSelection([record], { pinId, attachmentId }));
  let evidence: CaseClaimEvidence | null = null;
  for (const item of resolved) {
    if ('result' in item) continue;
    // Every comparable pin of this one Case resolves the same referenced original, so one read serves them all.
    evidence ??= await readCaseClaimEvidence(await readOriginal(item.attachment), item.attachment);
  }
  return Object.freeze(resolved.map(item => 'result' in item ? item.result : reproduceCaseClaim(item.pin, evidence!)));
}
