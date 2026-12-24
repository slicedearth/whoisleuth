import { buildLookupEvidence } from '../lib/evidence-export.mts';
const domain = 'pay.example';
export function rolloutSample(fingerprintSha256: string, fields: Record<string, unknown> = {}) {
  const tls: Record<string, unknown> = { source: 'tls', scanMode: 'deep', status: 'success', complete: true, truncated: false,
    sniHost: domain, port: 443, observedAt: '2026-05-16T12:15:00Z',
    certificate: { fingerprintSha256, publicKey: { fingerprintSha256: '12'.repeat(32) } }, ...fields };
  for (const [field,value] of Object.entries(tls)) if (value === undefined) delete tls[field];
  return buildLookupEvidence({ type: 'domain', query: domain, registrableDomain: domain, inputHostname: domain,
    isSubdomain: false, availability: {domain, observationHostname: domain, tls},
    diagnostics: { rdap: {status:'skipped'}, whois: {status:'skipped'} },
  }, { generatedAt:'2026-05-30T12:00:00Z' });
}
