import { buildDnsChangeRehearsal, buildDnsChangeRehearsalExport, type DnsChangeRehearsalInput } from '../packages/interchange/dns-change-rehearsal.mts';

export const PLAN_AT = '2026-08-20T00:00:00.000Z';
export const RECHECK_AT = '2026-08-21T00:00:00.000Z';
export const OLD_NS = 'ns-before.example';
export const NEW_NS = 'ns-intended.example';
export const RECHECK_DS = { keyTag: 251, algorithm: 13, digestType: 2, digest: 'a'.repeat(64) };

export function dnsChangePlan(domain: string, overrides: Partial<DnsChangeRehearsalInput> = {},
  observation?: Parameters<typeof buildDnsChangeRehearsalExport>[1]['observation']) {
  return buildDnsChangeRehearsalExport(buildDnsChangeRehearsal({
    domain, currentNameservers: [OLD_NS], registryNameservers: [OLD_NS],
    proposedNameservers: NEW_NS, proposedGlue: '', proposedDs: `251 13 2 ${RECHECK_DS.digest}`,
    dnssecChange: 'rotate', registrarLockChange: 'unchanged', certificateKeyChange: 'unchanged',
    certificateReplacementReady: false, ttlLowered: true, zonePrepublished: true, currentEvidenceComplete: true,
    ...overrides,
  }), { domain, generatedAt: PLAN_AT, observation });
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

export function dnsChangeGaps(domain: string) {
  const unsampled = 'ns-unsampled.example', unreachableAddress = '2001:db8::8';
  const planned = [NEW_NS, unsampled];
  const base = dnsChangeRecheck(domain);
  const later = { ...base, rdap: { parsed: { ...base.rdap.parsed, nameservers: planned } },
    dns: { ...base.dns, delegation: { ...base.dns.delegation,
      authorities: [{ nameserver: NEW_NS, state: 'partial', nameservers: planned, attempts: [
        { address: '192.0.2.8', state: 'success', nameservers: planned },
        { address: unreachableAddress, state: 'unreachable', nameservers: [] },
      ] }],
    } },
  };
  return { later, plan: dnsChangePlan(domain, { proposedNameservers: planned.join('\n') }), unsampled, unreachableAddress };
}

export const INTENDED_MX = '10 mx-intended.example\n20 mx-backup.example';

/** A later Lookup whose resolver retained one complete MX answer for the observed hostname. */
export function dnsChangeMxRecheck(domain: string, mx: readonly Readonly<{ priority: number; exchange: string }>[] = [
  { priority: 10, exchange: 'mx-intended.example' }, { priority: 20, exchange: 'mx-backup.example' },
], diagnostic: Record<string, unknown> = mx.length
  ? { status: 'success', detail: 'records', truncated: false, discarded: 0 }
  : { status: 'not_found', detail: 'no_data', truncated: false, discarded: 0 }) {
  const base = dnsChangeRecheck(domain);
  const real = mx.filter(item => item.exchange && item.exchange !== '.');
  return { ...base, dns: { ...base.dns,
    diagnostics: { ...base.dns.diagnostics, mx: diagnostic },
    records: { ...base.dns.records, mx: mx.map(item => ({ ...item })) },
    hasMx: real.length > 0, mxHosts: real.map(item => item.exchange),
  } };
}
