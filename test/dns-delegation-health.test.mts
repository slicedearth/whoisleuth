import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  MAX_AUTHORITIES,
  MAX_AUTHORITY_ADDRESSES,
  collectDnsDelegationHealth,
  normaliseAuthorityValues,
  skippedDnsDelegationHealth,
} from '../lib/dns-delegation-health.mts';
import { recordValue, requiredValue } from './value-assertions.mts';

const OBSERVED_AT = '2026-07-30T02:03:04.000Z';
const PARENT = {
  status: 'success' as const,
  records: ['ns1.example.test', 'ns2.example.test'],
  error: null,
  truncated: false,
  discarded: 0,
};
const REGISTRY = {
  nameservers: ['ns1.example.test', 'ns2.example.test'],
  nameserverDetails: [
    { name: 'ns1.example.test', addresses: ['93.184.216.34'] },
    { name: 'ns2.example.test', addresses: ['1.1.1.1'] },
  ],
  delegationSigned: true,
  dsData: [{ keyTag: 1, algorithm: 13, digestType: 2, digest: 'aa' }],
};

describe('DNS delegation health', () => {
  test('preserves additional CAA tags and does not invent flags for invalid records', () => {
    assert.deepEqual(normaliseAuthorityValues('CAA', [
      { type: 'CAA', critical: 0, issuemail: 'ca.example' },
      { critical: 128, issuevmc: 'ca.example' },
      { critical: 256, issue: 'ca.example' },
    ]), ['0 issuemail ca.example', '128 issuevmc ca.example']);
  });

  test('native authority MX metadata does not hide matching record values', () => {
    assert.deepEqual(normaliseAuthorityValues('MX', [
      { type: 'MX', priority: 10, exchange: 'mx.example.test' },
      { type: 'MX', priority: 0, exchange: '' },
    ]), ['0 .', '10 mx.example.test']);
    assert.deepEqual(normaliseAuthorityValues('MX', [
      { type: 'TXT', priority: 10, exchange: 'mx.example.test' },
    ]), []);
  });

  test('retains null MX through the same record normaliser as other control projections', () => {
    assert.deepEqual(normaliseAuthorityValues('MX', [{ priority: 0, exchange: '' }, { priority: 0, exchange: '.' }]), ['0 .']);
    assert.deepEqual(normaliseAuthorityValues('MX', [{ priority: false, exchange: '.' }]), []);
  });

  test('retains private and reserved addresses as observed record data only', () => {
    assert.deepEqual(normaliseAuthorityValues('A', ['10.0.0.1', '192.0.2.10', 'invalid']), [
      '10.0.0.1',
      '192.0.2.10',
    ]);
  });

  test('does not report an empty authority inventory as a complete collection', async () => {
    const result = await collectDnsDelegationHealth('example.test', {
      status: 'not_found', records: [], error: null, truncated: false, discarded: 0,
    }, {
      registryEvidence: {},
      observedAt: () => OBSERVED_AT,
    });

    assert.equal(result.status, 'partial');
    assert.equal(result.complete, false);
    assert.deepEqual(result.authorities, []);
    assert.equal(result.findings.find((finding) => finding.id === 'in_bailiwick_glue')?.state, 'unknown');
    assert.match(result.limitations.join(' '), /no eligible authority/iu);
  });

  test('keeps registry, recursive, and direct authority evidence separately attributed', async () => {
    const calls: Array<{ nameserver: string; address: string }> = [];
    const result = await collectDnsDelegationHealth('example.test', PARENT, {
      registryEvidence: REGISTRY,
      queryAuthority: async ({ nameserver, address }) => {
        calls.push({ nameserver, address });
        return {
          nameservers: PARENT.records,
          soaPrimary: 'ns1.example.test',
          soa: {
            nsname: 'ns1.example.test',
            hostmaster: 'hostmaster.example.test',
            serial: 2026080301,
            refresh: 3600,
            retry: 600,
            expire: 1209600,
            minttl: 300,
          },
          errorCode: null,
          error: null,
        };
      },
      observedAt: () => OBSERVED_AT,
    });

    assert.equal(result.status, 'success');
    assert.equal(result.complete, true);
    assert.equal(result.source, 'dns_delegation');
    assert.equal(result.observedAt, OBSERVED_AT);
    assert.deepEqual(result.parent.nameservers, PARENT.records);
    assert.deepEqual(result.registry.nameservers, PARENT.records);
    assert.deepEqual(calls, [
      { nameserver: 'ns1.example.test', address: '93.184.216.34' },
      { nameserver: 'ns2.example.test', address: '1.1.1.1' },
    ]);
    assert.equal(recordValue(requiredValue(result.authorities[0]).soa).serial, 2026080301);
    assert.equal(result.findings.find((finding) => finding.id === 'authority_soa_consistency')?.state, 'healthy');
    assert.equal(result.authorities.every((authority) => authority.addressSource === 'registry_glue'), true);
    assert.equal(result.findings.every((finding) => finding.state === 'healthy'), true);
    assert.match(result.limitations.join(' '), /does not decide registration availability/i);
    assert.match(result.limitations.join(' '), /not a direct parent-server query/u);
    assert.match(result.findings[0]?.detail ?? '', /Recursive resolver:/u);
    assert.doesNotMatch(result.findings[0]?.summary ?? '', /parent/iu);
  });

  test('a truncated registry publication cannot establish a nameserver difference', async () => {
    for (const [serverTruncated, state] of [[false, 'warning'], [true, 'unknown']] as const) {
      const result = await collectDnsDelegationHealth('example.test', PARENT, {
        registryEvidence: { ...REGISTRY, nameservers: ['ns1.example.test'], serverTruncated },
        queryAuthority: async () => ({ nameservers: PARENT.records, soaPrimary: 'ns1.example.test', errorCode: null, error: null }),
        observedAt: () => OBSERVED_AT,
      });
      assert.equal(result.findings.find((finding) => finding.id === 'parent_registry_ns')?.state, state);
    }
  });

  test('distinguishes complete authority coverage from a bounded sample of eligible nameservers', async () => {
    for (const count of [MAX_AUTHORITIES, MAX_AUTHORITIES + 2]) {
      const nameservers = Array.from({ length: count }, (_, index) => `ns${index}.example.test`);
      const queried: string[] = [];
      const result = await collectDnsDelegationHealth('example.test', { ...PARENT, records: nameservers }, {
        registryEvidence: { nameservers },
        resolve4: async () => ['93.184.216.34'],
        resolve6: async () => [],
        queryAuthority: async ({ nameserver }) => {
          queried.push(nameserver);
          return { nameservers, soaPrimary: nameservers[0], errorCode: null, error: null };
        },
        observedAt: () => OBSERVED_AT,
      });
      assert.equal(queried.length, MAX_AUTHORITIES);
      assert.equal(result.diagnostics.eligibleAuthorityCount, count);
      assert.equal(result.diagnostics.queriedAuthorityCount, MAX_AUTHORITIES);
      assert.equal(result.diagnostics.omittedAuthorityCount, count - MAX_AUTHORITIES);
      assert.equal(result.status, count === MAX_AUTHORITIES ? 'success' : 'partial');
      assert.equal(result.complete, count === MAX_AUTHORITIES);
      assert.equal(result.truncated, count !== MAX_AUTHORITIES);
      if (count > MAX_AUTHORITIES) assert.ok(result.limitations.includes('4 of 6 eligible nameservers were selected; 2 were not queried.'));
    }
  });

  test('a failed address keeps the delegation partial and a divergent complete sample is not hidden', async () => {
    const registryEvidence = { ...REGISTRY, nameserverDetails: [
      { name: 'ns1.example.test', addresses: ['93.184.216.34', '1.1.1.2'] },
      REGISTRY.nameserverDetails[1]!,
    ] };
    const collect = (unreachable: boolean) => collectDnsDelegationHealth('example.test', { ...PARENT, discarded: 1 }, {
      registryEvidence,
      observedAt: () => OBSERVED_AT,
      queryAuthority: async ({ address }) => address !== '1.1.1.2'
        ? { nameservers: PARENT.records, soaPrimary: PARENT.records[0]!, errorCode: null, error: null } : unreachable
          ? { nameservers: [], soaPrimary: null, errorCode: 'ETIMEOUT', error: 'No answer' }
          : { nameservers: ['other.example.test'], soaPrimary: PARENT.records[0]!, errorCode: null, error: null },
    });
    const partial = await collect(true);
    const finding = (result: typeof partial, id: string) => result.findings.find(item => item.id === id)?.state;
    assert.deepEqual([partial.complete, partial.truncated], [false, false]);
    assert.deepEqual(partial.authorities[0]?.attempts.map(item => item.state), ['success', 'unreachable']);
    assert.equal(finding(partial, 'parent_registry_ns'), 'unknown');
    assert.equal(finding(partial, 'authority_ns_consistency'), 'unknown');
    assert.equal(finding(await collect(false), 'authority_ns_consistency'), 'warning');
  });

  test('compares bounded direct authority record sets without merging their provenance', async () => {
    const recordCalls: Array<{ nameserver: string; address: string }> = [];
    const result = await collectDnsDelegationHealth('example.test', PARENT, {
      registryEvidence: REGISTRY,
      queryAuthority: async () => ({
        nameservers: PARENT.records,
        soaPrimary: 'ns1.example.test',
        errorCode: null,
        error: null,
      }),
      queryAuthorityRecords: async ({ nameserver, address }) => {
        recordCalls.push({ nameserver, address });
        return [
          { type: 'A', state: 'success', values: [nameserver.startsWith('ns1') ? '192.0.2.10' : '192.0.2.20'], error: null },
          { type: 'AAAA', state: 'not_found', values: [], error: null },
          { type: 'CAA', state: 'success', values: ['0 issue ca.example'], error: null },
          { type: 'MX', state: 'error', values: [], error: 'query timed out' },
        ];
      },
      observedAt: () => OBSERVED_AT,
    });

    assert.deepEqual(recordCalls, [
      { nameserver: 'ns1.example.test', address: '93.184.216.34' },
      { nameserver: 'ns2.example.test', address: '1.1.1.1' },
    ]);
    assert.equal(result.recordMatrix.find((row) => row.type === 'A')?.state, 'different');
    assert.equal(result.recordMatrix.find((row) => row.type === 'AAAA')?.state, 'aligned');
    assert.equal(result.recordMatrix.find((row) => row.type === 'MX')?.state, 'partial');
    assert.equal(result.status, 'partial');
    assert.equal(result.findings.find((finding) => finding.id === 'authority_record_consistency')?.state, 'warning');
  });

  test('keeps capped or unusable authority values partial instead of reporting false agreement', async () => {
    const common = Array.from({ length: 16 }, (_, index) => `192.0.2.${index + 1}`);
    const result = await collectDnsDelegationHealth('example.test', PARENT, {
      registryEvidence: REGISTRY,
      queryAuthority: async () => ({
        nameservers: PARENT.records,
        soaPrimary: 'ns1.example.test',
        errorCode: null,
        error: null,
      }),
      queryAuthorityRecords: async ({ nameserver }) => [
        {
          type: 'A', state: 'success', error: null,
          values: [...common, nameserver.startsWith('ns1') ? '203.0.113.250' : '203.0.113.251'],
        },
        { type: 'AAAA', state: 'success', values: ['2001:db8::1'], error: null },
        { type: 'CAA', state: 'success', values: ['\u0000discarded'], error: null },
        { type: 'MX', state: 'not_found', values: [], error: null },
      ],
      observedAt: () => OBSERVED_AT,
    });

    const addresses = requiredValue(result.recordMatrix.find((row) => row.type === 'A'));
    assert.equal(addresses.state, 'partial');
    assert.equal(addresses.observations.every((item) => item.values.length === 16), true);
    assert.equal(addresses.observations.every((item) => item.truncated && item.discarded === 1), true);
    assert.equal(result.recordMatrix.find((row) => row.type === 'AAAA')?.state, 'aligned');
    assert.equal(result.recordMatrix.find((row) => row.type === 'CAA')?.state, 'partial');
    assert.equal(result.status, 'partial');
    assert.equal(result.complete, false);
    assert.equal(result.truncated, true);
    assert.equal(result.diagnostics.truncatedAuthorityRecordSetCount, 2);
    assert.equal(result.diagnostics.discardedAuthorityRecordValueCount, 4);
    assert.equal(result.findings.find((finding) => finding.id === 'authority_record_consistency')?.state, 'unknown');
  });

  test('flags different authoritative SOA serials without treating either answer as absent', async () => {
    const result = await collectDnsDelegationHealth('example.test', PARENT, {
      registryEvidence: REGISTRY,
      queryAuthority: async ({ nameserver }) => ({
        nameservers: PARENT.records,
        soaPrimary: 'ns1.example.test',
        soa: {
          nsname: 'ns1.example.test',
          hostmaster: 'hostmaster.example.test',
          serial: nameserver.startsWith('ns1') ? 2026080301 : 2026080209,
          refresh: 3600,
          retry: 600,
          expire: 1209600,
          minttl: 300,
        },
        errorCode: null,
        error: null,
      }),
      observedAt: () => OBSERVED_AT,
    });
    const finding = requiredValue(result.findings.find((item) => item.id === 'authority_soa_consistency'));
    assert.equal(finding.state, 'warning');
    assert.match(finding.summary, /different SOA serials/u);
    assert.equal(result.complete, true);
  });

  test('reports authority failures without treating absent optional registry addresses as missing glue', async () => {
    const result = await collectDnsDelegationHealth('example.test', PARENT, {
      registryEvidence: {
        nameservers: ['ns1.example.test', 'ns3.example.test'],
        nameserverDetails: [{ name: 'ns1.example.test', addresses: ['93.184.216.34'] }],
        delegationSigned: true,
        dsData: [],
      },
      resolve4: async (name) => name === 'ns2.example.test' ? ['1.1.1.1'] : [],
      resolve6: async () => [],
      queryAuthority: async ({ nameserver }) => {
        if (nameserver === 'ns1.example.test') {
          return {
            nameservers: ['ns1.example.test', 'ns3.example.test'],
            soaPrimary: 'ns1.example.test',
            errorCode: null,
            error: null,
          };
        }
        if (nameserver === 'ns2.example.test') {
          return {
            nameservers: [],
            soaPrimary: null,
            errorCode: 'EREFUSED',
            error: 'query refused',
          };
        }
        return {
          nameservers: [],
          soaPrimary: null,
          errorCode: 'ETIMEOUT',
          error: 'query timed out',
        };
      },
      observedAt: () => OBSERVED_AT,
    });

    assert.equal(result.status, 'partial');
    assert.equal(result.complete, false);
    assert.equal(result.authorities.find((item) => item.nameserver === 'ns2.example.test')?.state, 'lame');
    assert.equal(result.authorities.find((item) => item.nameserver === 'ns3.example.test')?.state, 'unreachable');
    assert.equal(result.findings.find((item) => item.id === 'parent_registry_ns')?.state, 'warning');
    assert.equal(result.findings.find((item) => item.id === 'authority_reachability')?.state, 'danger');
    assert.equal(result.findings.find((item) => item.id === 'authority_ns_consistency')?.state, 'warning');
    assert.equal(result.findings.find((item) => item.id === 'in_bailiwick_glue')?.state, 'unknown');
    assert.match(result.findings.find((item) => item.id === 'in_bailiwick_glue')?.detail ?? '', /do not establish that parent-zone glue is absent/u);
    assert.equal(result.findings.find((item) => item.id === 'dnssec_delegation')?.state, 'unknown');
  });

  test('bounds authority and address fan-out and rejects non-public addresses', async () => {
    const nameservers = Array.from({ length: MAX_AUTHORITIES + 3 }, (_, index) => `ns${index}.outside.test`);
    let calls = 0;
    const result = await collectDnsDelegationHealth('example.test', {
      ...PARENT,
      records: nameservers,
    }, {
      registryEvidence: {
        nameservers,
        nameserverDetails: nameservers.map((name) => ({
          name,
          addresses: ['127.0.0.1', '10.0.0.1', '93.184.216.34', '1.1.1.1', '8.8.8.8'],
        })),
      },
      queryAuthority: async () => {
        calls += 1;
        return { nameservers, soaPrimary: nameservers[0], errorCode: null, error: null };
      },
    });

    assert.equal(result.authorities.length, MAX_AUTHORITIES);
    assert.equal(result.authorities.every((authority) => authority.addresses.length <= MAX_AUTHORITY_ADDRESSES), true);
    assert.equal(result.authorities.some((authority) => authority.addresses.includes('127.0.0.1')), false);
    assert.equal(result.authorities.some((authority) => authority.addresses.includes('10.0.0.1')), false);
    assert.equal(calls, MAX_AUTHORITIES * MAX_AUTHORITY_ADDRESSES);
  });

  test('preserves a partial direct authority answer without calling it unreachable', async () => {
    const result = await collectDnsDelegationHealth('example.test', {
      ...PARENT,
      records: ['ns1.example.test'],
    }, {
      registryEvidence: {
        nameservers: ['ns1.example.test'],
        nameserverDetails: [{ name: 'ns1.example.test', addresses: ['8.8.8.8'] }],
      },
      queryAuthority: async () => ({
        nameservers: ['ns1.example.test'],
        soaPrimary: null,
        errorCode: 'ETIMEOUT',
        error: 'SOA query timed out',
      }),
      now: () => 0,
      observedAt: () => OBSERVED_AT,
    });

    assert.equal(result.status, 'partial');
    assert.equal(result.authorities[0]?.state, 'partial');
    assert.deepEqual(result.authorities[0]?.nameservers, ['ns1.example.test']);
    assert.equal(result.diagnostics.partialAuthorityCount, 1);
    assert.equal(result.diagnostics.unreachableAuthorityCount, 0);
  });

  test('rejects non-ASCII case-folding aliases before authority queries', async () => {
    const calls: string[] = [];
    const nameservers = ['ns1.example.test', 'n\u212a.example.test', 'n\u017f.example.test'];
    const result = await collectDnsDelegationHealth('example.test', {
      ...PARENT,
      records: nameservers,
    }, {
      registryEvidence: {
        nameservers,
        nameserverDetails: nameservers.map((name) => ({ name, addresses: ['8.8.8.8'] })),
      },
      queryAuthority: async ({ nameserver }) => {
        calls.push(nameserver);
        return { nameservers: ['ns1.example.test'], soaPrimary: 'ns1.example.test', errorCode: null, error: null };
      },
      observedAt: () => OBSERVED_AT,
    });

    assert.deepEqual(calls, ['ns1.example.test']);
    assert.deepEqual(result.authorities.map((item) => item.nameserver), ['ns1.example.test']);
  });

  test('keeps resolver failure inconclusive and exposes no source payload', async () => {
    const result = await collectDnsDelegationHealth('example.test', {
      status: 'error',
      records: [],
      error: 'resolver failed',
      truncated: false,
      discarded: 0,
    }, {
      registryEvidence: {},
      observedAt: () => OBSERVED_AT,
    });
    assert.equal(result.status, 'error');
    assert.equal(result.complete, false);
    assert.equal(result.parent.state, 'error');
    assert.match(result.parent.error ?? '', /resolver failed/i);
    assert.deepEqual(result.authorities, []);
  });

  test('returns a stable skipped envelope for ineligible or disabled collection', async () => {
    const ineligible = await collectDnsDelegationHealth('invalid', PARENT);
    const skipped = skippedDnsDelegationHealth('Disabled for this fixture.');
    assert.equal(ineligible.status, 'skipped');
    assert.equal(skipped.status, 'skipped');
    assert.equal(recordValue(requiredValue(skipped.parent)).state, 'not_collected');
  });
});
