// One small synthetic evidence ZIP for the public claim-check example. The same bytes serve the
// browser recipient review and `verify-artifact --pick-claim`; every value uses a reserved domain.
import { createHash } from 'node:crypto';
import { buildLookupEvidence } from '../lib/evidence-export.mts';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { appendCaseEvidencePin } from '../packages/cases/case-response-model.mts';
import { addCaseAttachments, readCaseAttachment } from '../packages/cases/case-attachment-model.mts';
import { caseReviewDocument } from '../packages/cases/case-review-package.mts';
import { buildInvestigationPackage } from '../packages/investigation/investigation-package.mts';

const DOMAIN = 'example.test';
const OBSERVED_AT = '2026-08-22T00:00:00.000Z';
const CASE_AT = '2026-08-23T00:00:00.000Z';
const MX = [{ priority: 10, exchange: 'mail.example.test' }, { priority: 20, exchange: 'backup.example.test' }];
export const PUBLIC_CLAIM_EXAMPLE_IDS = Object.freeze({ caseId: 'case-synthetic-claim', pinId: 'pin-synthetic-mx', attachmentId: 'original-lookup-evidence' });

/** The synthetic Lookup evidence that the pinned MX observation was taken from. */
function syntheticLookupEvidence(): Uint8Array {
  const dns = { source: 'dns', status: 'success', observedAt: OBSERVED_AT, complete: true, truncated: false,
    diagnostics: { mx: { status: 'success', detail: 'records', truncated: false, discarded: 0 } },
    records: { mx: MX }, hasMx: true, mxHosts: MX.map(item => item.exchange) };
  return new TextEncoder().encode(JSON.stringify(buildLookupEvidence({
    query: DOMAIN, type: 'domain', inputHostname: DOMAIN, registrableDomain: DOMAIN,
    diagnostics: { rdap: { status: 'success', fetchedAt: OBSERVED_AT }, whois: { status: 'skipped' } },
    rdap: { parsed: { domain: DOMAIN, nameservers: ['ns1.example.test'] } },
    availability: { domain: DOMAIN, observationHostname: DOMAIN, dns, mxHosts: dns.mxHosts, applicable: true, state: 'registered', confidence: 'high' },
  } as unknown as Parameters<typeof buildLookupEvidence>[0], { generatedAt: OBSERVED_AT })));
}

/** Build the example package deterministically: fixed identifiers, times and reserved values. */
export async function buildPublicClaimExample(applicationVersion: string) {
  const original = syntheticLookupEvidence();
  const created = { ...createCase({ domain: DOMAIN, title: 'Synthetic mail claim review' }, CASE_AT), id: PUBLIC_CLAIM_EXAMPLE_IDS.caseId };
  const hosts = MX.map(item => item.exchange).sort();
  const pins = appendCaseEvidencePin(created.evidencePins, {
    field: 'dns.mx', label: 'MX hosts', value: hosts.join(' · '), source: 'Recursive resolver',
    observationHostname: DOMAIN, observedAt: OBSERVED_AT, collectionDepth: 'fast', completeness: 'complete', truncated: false,
  }, CASE_AT).map((pin, index, all) => index === all.length - 1 ? { ...pin, id: PUBLIC_CLAIM_EXAMPLE_IDS.pinId } : pin);
  const attachment = readCaseAttachment({ id: PUBLIC_CLAIM_EXAMPLE_IDS.attachmentId, fileName: 'lookup-evidence.json', mediaType: 'application/json',
    source: 'Saved Lookup evidence', observedAt: OBSERVED_AT, retainedAt: CASE_AT, byteLength: original.byteLength,
    digestSha256: `sha256:${createHash('sha256').update(original).digest('hex')}` });
  const record = addCaseAttachments({ ...created, evidencePins: pins }, [attachment], CASE_AT);
  const built = await buildInvestigationPackage({ workflow: 'Case review', configurationDigestSha256: null, artifacts: [
    { content: caseReviewDocument(record, CASE_AT) }, { content: original, mediaType: 'application/octet-stream' },
  ] }, CASE_AT, applicationVersion);
  return Object.freeze({
    bytes: built.bytes,
    digestSha256: createHash('sha256').update(built.bytes).digest('hex'),
    walkthrough: { domain: DOMAIN, observedAt: OBSERVED_AT, hosts, records: MX, original: attachment.fileName },
  });
}
