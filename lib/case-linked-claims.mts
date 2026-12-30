import { resolveCaseClaimLinks, type ClaimRecord, type CaseClaimLink } from '../packages/cases/case-claim-links.mts';
import type { CaseAttachment } from '../packages/cases/case-attachment-model.mts';
import { MAX_CASE_CLAIM_GROUP, reproduceCaseClaim, type CaseClaimEvidence, type CaseClaimReproduction } from '../packages/cases/case-claim-reproduction.mts';
import { readCaseClaimEvidence, resolveCaseClaimSelection } from './case-claim-evidence.mts';

/** Run the analyst's complete list in bounded groups. Parse each distinct body at most once, including
 * when several references declare the same bytes. Each result preserves its own reference and position.
 * Presence comes only from the verified copy. A read failure cannot become an observed absence. */
export async function reproduceLinkedCaseClaims(
  record: ClaimRecord,
  links: readonly CaseClaimLink[],
  readOriginal: (attachment: CaseAttachment) => Promise<Uint8Array | null>,
  isPresent: (attachment: CaseAttachment) => boolean,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const rows = resolveCaseClaimLinks(record, links);
  const bodies = new Map<string, CaseClaimEvidence>();
  const results: CaseClaimReproduction[] = [];
  for (let offset = 0; offset < rows.length; offset += MAX_CASE_CLAIM_GROUP) {
    const group = rows.slice(offset, offset + MAX_CASE_CLAIM_GROUP);
    for (const row of group) {
      signal?.throwIfAborted();
      const resolved = resolveCaseClaimSelection([record], { pinId: row.pin.id, attachmentId: row.original.id }, isPresent);
      if ('result' in resolved) { results.push(resolved.result); continue; }
      const { attachment, pin } = resolved;
      let evidence = bodies.get(attachment.digestSha256);
      if (!evidence) {
        try {
          const bytes = await readOriginal(attachment);
          signal?.throwIfAborted();
          evidence = bytes ? await readCaseClaimEvidence(bytes, attachment) : { state: 'unverified' };
        } catch { evidence = { state: 'unverified' }; }
        signal?.throwIfAborted();
        bodies.set(attachment.digestSha256, evidence);
      }
      results.push(reproduceCaseClaim(pin, evidence));
    }
  }
  return Object.freeze(results);
}
