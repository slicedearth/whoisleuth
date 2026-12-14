import { buildLookupEvidence } from '../lib/evidence-export.mts';
import { sha256ArtifactBytes } from '../packages/evidence/artifact-integrity.mts';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { appendCaseEvidencePin } from '../packages/cases/case-response-model.mts';
import { addCaseAttachments, readCaseAttachment } from '../packages/cases/case-attachment-model.mts';
import { dnsChangeMxRecheck, RECHECK_AT } from './dns-change-verification-fixture.mts';

export const CLAIM_DOMAIN = 'example.test';
export const CLAIM_CASE_AT = '2026-08-22T00:00:00.000Z';
export const CLAIM_MX_VALUE = 'mx-backup.example · mx-intended.example';
const encoder = new TextEncoder();

/** The Lookup response a checkpoint and its evidence export are both produced from. */
export function claimLookupResponse(mx = dnsChangeMxRecheck(CLAIM_DOMAIN), observationHostname = CLAIM_DOMAIN) {
  return {
    query: CLAIM_DOMAIN, type: 'domain' as const, inputHostname: observationHostname, registrableDomain: CLAIM_DOMAIN, diagnostics: mx.diagnostics, rdap: mx.rdap,
    availability: { domain: CLAIM_DOMAIN, observationHostname, dns: mx.dns, mxHosts: mx.dns.mxHosts, applicable: true, state: 'registered', confidence: 'high' },
  };
}

export function claimLookupEvidence(mx = dnsChangeMxRecheck(CLAIM_DOMAIN), observationHostname = CLAIM_DOMAIN) {
  return encoder.encode(JSON.stringify(buildLookupEvidence(claimLookupResponse(mx, observationHostname), { generatedAt: RECHECK_AT })));
}

export function claimPin(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pin-mx', field: 'dns.mx', label: 'MX hosts', value: CLAIM_MX_VALUE,
    observationHostname: CLAIM_DOMAIN, observedAt: RECHECK_AT, completeness: 'complete' as const, truncated: null,
    ...overrides,
  };
}

/** One Case holding one retained MX pin and one original; the pin does not record which original it came from. */
export async function claimCaseFixture(options: Readonly<{ value?: string; original?: Uint8Array; fileName?: string; field?: string }> = {}) {
  const original = options.original ?? claimLookupEvidence();
  const base = createCase({ domain: CLAIM_DOMAIN, title: 'Mail cutover review', note: 'A retained private note.' }, CLAIM_CASE_AT);
  const pinned = { ...base, evidencePins: appendCaseEvidencePin(base.evidencePins, {
    field: options.field ?? 'dns.mx', label: 'MX hosts', value: options.value ?? CLAIM_MX_VALUE, source: 'Recursive resolver',
    observationHostname: CLAIM_DOMAIN, observedAt: RECHECK_AT, collectionDepth: 'fast', completeness: 'complete', truncated: false,
  }, CLAIM_CASE_AT) };
  const attachment = readCaseAttachment({ id: 'original-lookup', fileName: options.fileName ?? 'lookup-evidence.json', mediaType: 'application/json',
    source: 'Saved Lookup evidence', observedAt: RECHECK_AT, retainedAt: CLAIM_CASE_AT,
    byteLength: original.byteLength, digestSha256: await sha256ArtifactBytes(original) })!;
  const record = addCaseAttachments(pinned, [attachment], CLAIM_CASE_AT);
  const pin = record.evidencePins.at(-1)!;
  return { record, pin, attachment, original, read: async () => [{ attachment, file: new Blob([new Uint8Array(original)]) }] };
}
