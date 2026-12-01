import { buildDnsChangeRehearsal, buildDnsChangeRehearsalExport, type DnsChangeRehearsalInput } from '../packages/interchange/dns-change-rehearsal.mts';

export const PLAN_AT = '2026-08-20T00:00:00.000Z';
export const RECHECK_AT = '2026-08-21T00:00:00.000Z';
export const OLD_NS = 'ns-before.example';
export const NEW_NS = 'ns-intended.example';
export const RECHECK_DS = { keyTag: 251, algorithm: 13, digestType: 2, digest: 'a'.repeat(64) };

export function dnsChangePlan(domain: string, overrides: Partial<DnsChangeRehearsalInput> = {}) {
  return buildDnsChangeRehearsalExport(buildDnsChangeRehearsal({
    domain, currentNameservers: [OLD_NS], registryNameservers: [OLD_NS],
    proposedNameservers: NEW_NS, proposedGlue: '', proposedDs: `251 13 2 ${RECHECK_DS.digest}`,
    dnssecChange: 'rotate', registrarLockChange: 'unchanged', certificateKeyChange: 'unchanged',
    certificateReplacementReady: false, ttlLowered: true, zonePrepublished: true, currentEvidenceComplete: true,
    ...overrides,
  }), { domain, generatedAt: PLAN_AT });
}

export function dnsChangeRecheck(domain: string) {
  return {
    diagnostics: { rdap: { status: 'success', fetchedAt: RECHECK_AT }, whois: { status: 'skipped' } },
    rdap: { parsed: { domain, nameservers: [NEW_NS], nameserversTruncated: false, delegationSigned: true,
      dsData: [RECHECK_DS], dsDataTruncated: false } },
    dns: {
      source: 'dns', status: 'success', observedAt: RECHECK_AT, complete: true, truncated: false,
      diagnostics: { ns: { status: 'success', truncated: false, discarded: 0 } },
      records: { ns: [OLD_NS] },
      delegation: { delegationHealthVersion: 1, domain, source: 'dns_delegation', status: 'success',
        observedAt: RECHECK_AT, complete: true, truncated: false, parent: { state: 'success', nameservers: [OLD_NS] },
        registry: { nameservers: [NEW_NS] }, authorities: [{ nameserver: NEW_NS, state: 'success',
          nameservers: [NEW_NS], attempts: [{ state: 'success', nameservers: [NEW_NS] }] }] },
    },
  };
}
