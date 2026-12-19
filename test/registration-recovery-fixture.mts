import { buildLookupEvidence } from '../lib/evidence-export.mts';

const now = '2026-06-01T00:00:00.000Z';
const first = '2026-04-01T00:00:00.000Z';
const domain = 'example.test';

export function registryEvidence(fetchedAt: string, registrarIanaId: string, name: string, partial = false) {
  return buildLookupEvidence({
    type: 'domain', query: domain, registrableDomain: domain, inputHostname: domain, isSubdomain: false,
    rdap: { rdapServer: 'https://rdap.example/domain/example.test', transportSecurity: 'https', upstreamStatus: 200, fetchedAt,
      parsed: { domain, registrarIanaId, registrar: { name }, statuses: fetchedAt === first ? ['client hold'] : ['active'], statusesTruncated: partial } },
    diagnostics: { rdap: { status: partial ? 'partial' : 'success', attempts: [] }, whois: { status: 'skipped' } }, availability: { domain },
  }, { generatedAt: now });
}
