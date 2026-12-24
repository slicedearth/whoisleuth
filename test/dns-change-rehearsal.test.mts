import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  DNS_CHANGE_REHEARSAL_EXPORT_SCHEMA,
  MAX_REHEARSAL_NAMESERVERS,
  MAX_REHEARSAL_RECORDS,
  buildDnsChangeRehearsal,
  buildDnsChangeRehearsalExport,
} from '../frontend/src/lib/analysis/dns-change-rehearsal.ts';
import { readDnsChangePlan } from '../packages/investigation/dns-change-verification.mts';

const BASE = {
  domain: 'example.test',
  currentNameservers: ['ns1.example.net', 'ns2.example.net'],
  registryNameservers: ['ns1.example.net', 'ns2.example.net'],
  currentGlue: [],
  currentDs: [{ keyTag: 12345, algorithm: 13, digestType: 2, digest: 'a'.repeat(64) }],
  currentMx: [{ priority: 10, exchange: 'mail.example.net' }],
  currentCaa: [{ critical: 0, tag: 'issue', value: 'ca.example' }],
  currentCriticalAddresses: [{ hostname: 'www.example.test', addresses: ['93.184.216.34'] }],
  currentRegistrationStatuses: ['clientTransferProhibited'],
  currentTlsSpkiSha256: 'b'.repeat(64),
  proposedNameservers: 'ns3.example.net\nns4.example.net',
  proposedGlue: '',
  proposedDs: `12345 13 2 ${'a'.repeat(64)}`,
  proposedMx: '10 mail.example.net',
  proposedCaa: '0 issue ca.example',
  proposedCriticalAddresses: 'www.example.test 93.184.216.34',
  dnssecChange: 'unchanged' as const,
  registrarLockChange: 'unchanged' as const,
  certificateKeyChange: 'unchanged' as const,
  proposedTlsSpkiSha256: '',
  certificateReplacementReady: false,
  ttlLowered: true,
  zonePrepublished: true,
  currentEvidenceComplete: true,
};

describe('DNS change rehearsal', () => {
  test('preserves null MX and case-sensitive CAA values without inventing a planned change', () => {
    const result = buildDnsChangeRehearsal({ ...BASE,
      currentMx: [{ priority: 0, exchange: '' }], proposedMx: '0 .',
      currentCaa: [{ critical: 0, tag: 'iodef', value: 'https://REPORTS.EXAMPLE/Case' }], proposedCaa: '0 iodef https://reports.example/Case',
    });
    assert.deepEqual(result.observed.mx, ['0 .']);
    assert.deepEqual(result.proposed.mx, ['0 .']);
    assert.equal(result.findings.find((item) => item.id === 'mx')?.state, 'ready');
    assert.equal(result.findings.find((item) => item.id === 'caa')?.state, 'ready');
    assert.deepEqual(buildDnsChangeRehearsalExport(result, { domain: BASE.domain }).analystProposed.caa, ['0 iodef https://reports.example/Case']);
  });

  test('an inconsistent Null MX set is not projected as a valid mail-routing change or a nameserver blocker', () => {
    const result = buildDnsChangeRehearsal({ ...BASE, proposedMx: '0 .\n10 mail.example.net' });
    assert.equal(result.findings.find(item => item.id === 'mx')?.state, 'blocked');
    const plan = readDnsChangePlan(JSON.stringify(buildDnsChangeRehearsalExport(result, {
      domain: BASE.domain, generatedAt: '2026-07-29T01:00:00.000Z',
    })));
    assert.deepEqual(plan.plannedNs, ['ns3.example.net', 'ns4.example.net']);
    assert.equal(plan.intendedMx, null);
  });

  test('withholds each record-family equivalence when intended values are invalid or omitted', () => {
    const families = [
      { id: 'ds', proposed: 'proposedDs', current: 'currentDs', values: Array.from({ length: 33 }, (_, index) => `${index + 1} 13 2 ${'a'.repeat(64)}`) },
      { id: 'mx', proposed: 'proposedMx', current: 'currentMx', values: Array.from({ length: 33 }, (_, index) => `${index} mx${index}.example.test`) },
      { id: 'caa', proposed: 'proposedCaa', current: 'currentCaa', values: Array.from({ length: 33 }, (_, index) => `0 issue ca${index}.example`) },
    ];
    for (const family of families) {
      const valid = buildDnsChangeRehearsal({ ...BASE, [family.current]: family.values.slice(0, 1), [family.proposed]: family.values[0] });
      assert.equal(valid.findings.find((item) => item.id === family.id)?.state, 'ready');
      for (const [values, qualification] of [[`${family.values[0]}\ninvalid record`, '1 invalid'], [family.values.join('\n'), '1 over-bound']] as const) {
        const result = buildDnsChangeRehearsal({ ...BASE, [family.current]: family.values.slice(0, 32), [family.proposed]: values });
        assert.equal(result.ready, false);
        assert.equal(result.findings.find((item) => item.id === family.id)?.state, 'blocked');
        assert.ok(result.findings.find((item) => item.id === family.id)?.detail.includes(qualification));
        const exported = buildDnsChangeRehearsalExport(result, { domain: BASE.domain });
        assert.equal(exported.reviewState, 'unresolved');
        assert.ok(exported.findings.find((item) => item.id === family.id)?.detail.includes(qualification));
      }
      const incompleteCurrent = buildDnsChangeRehearsal({ ...BASE, [family.current]: [family.values[0], 'invalid record'], [family.proposed]: family.values[0] });
      assert.equal(incompleteCurrent.observed.complete, false);
      assert.equal(incompleteCurrent.findings.find((item) => item.id === family.id)?.state, 'unknown');
    }
  });

  test('builds a ready local sequence without claiming a successful change', () => {
    const result = buildDnsChangeRehearsal(BASE);
    assert.equal(result.ready, true);
    assert.equal(result.findings.find(item => item.id === 'dnssec')?.state, 'review');
    const same = buildDnsChangeRehearsal({ ...BASE, proposedNameservers: BASE.currentNameservers.join('\n') });
    assert.equal(same.findings.find(item => item.id === 'dnssec')?.state, 'ready');
    assert.deepEqual(result.proposed.nameservers, ['ns3.example.net', 'ns4.example.net']);
    assert.match(result.sequence.join(' '), /submit the parent nameserver change/i);
    assert.match(result.limitations.join(' '), /does not change DNS/i);
    assert.match(result.limitations.join(' '), /does not guarantee/i);
  });

  test('keeps registrar controls and certificate-key assertions separate from observations', () => {
    const result = buildDnsChangeRehearsal({
      ...BASE,
      registrarLockChange: 'disable',
      certificateKeyChange: 'rotate',
      proposedTlsSpkiSha256: 'c'.repeat(64),
      certificateReplacementReady: true,
    });
    assert.equal(result.observed.registrarLock, 'observed');
    assert.equal(result.observed.tlsSpkiSha256, 'b'.repeat(64));
    assert.equal(result.proposed.registrarLockChange, 'disable');
    assert.equal(result.proposed.tlsSpkiSha256, 'c'.repeat(64));
    assert.equal(result.findings.find((item) => item.id === 'registrar_lock')?.state, 'review');
    assert.equal(result.findings.find((item) => item.id === 'certificate_key')?.state, 'review');
    assert.match(result.sequence.join(' '), /re-enable and verify/i);
  });

  test('blocks an unready or unchanged replacement certificate key', () => {
    const unchanged = buildDnsChangeRehearsal({
      ...BASE,
      certificateKeyChange: 'rotate',
      proposedTlsSpkiSha256: 'b'.repeat(64),
      certificateReplacementReady: true,
    });
    assert.equal(unchanged.findings.find((item) => item.id === 'certificate_key')?.state, 'blocked');

    const unready = buildDnsChangeRehearsal({
      ...BASE,
      certificateKeyChange: 'rotate',
      proposedTlsSpkiSha256: 'c'.repeat(64),
      certificateReplacementReady: false,
    });
    assert.equal(unready.findings.find((item) => item.id === 'certificate_key')?.state, 'blocked');
  });

  test('blocks missing in-bailiwick glue and unconfirmed authority readiness', () => {
    const result = buildDnsChangeRehearsal({
      ...BASE,
      proposedNameservers: 'ns1.example.test ns2.example.net',
      ttlLowered: false,
      zonePrepublished: false,
    });
    assert.equal(result.ready, false);
    assert.equal(result.findings.find((item) => item.id === 'glue')?.state, 'blocked');
    assert.equal(result.findings.find((item) => item.id === 'zone')?.state, 'blocked');
    assert.equal(result.findings.find((item) => item.id === 'ttl')?.state, 'review');
  });

  test('accepts bounded glue and explains DNSSEC sequencing', () => {
    const result = buildDnsChangeRehearsal({
      ...BASE,
      proposedNameservers: 'ns1.example.test ns2.example.net',
      proposedGlue: 'ns1.example.test 93.184.216.34',
      dnssecChange: 'rotate',
    });
    assert.equal(result.findings.find((item) => item.id === 'glue')?.state, 'ready');
    assert.match(result.findings.find((item) => item.id === 'dnssec')?.detail ?? '', /overlap/i);
  });

  test('counts distinct planned addresses per host across lines for glue and critical records', () => {
    const host = 'ns1.example.test';
    const addresses = Array.from({ length: MAX_REHEARSAL_RECORDS }, (_, index) => `93.184.216.${index + 1}`);
    const rows = `${host} ${addresses.join(' ')}\n${host.toUpperCase()} ${addresses[0]}`;
    for (const key of ['proposedGlue', 'proposedCriticalAddresses'] as const) {
      const plan = { ...BASE, proposedNameservers: host, [key]: rows };
      const result = buildDnsChangeRehearsal(plan);
      const records = key === 'proposedGlue' ? result.proposed.glue : result.proposed.criticalAddresses;
      assert.deepEqual(records.map(row => row.addresses), [[...addresses].sort()]);
      assert.equal(result.findings.find(item => item.id === 'intended_input')?.state, 'ready');
      const excess = buildDnsChangeRehearsal({ ...plan, [key]: rows + ' 93.184.216.200' });
      assert.equal(excess.findings.find(item => item.id === 'intended_input')?.state, 'blocked');
    }
  });

  test('blocks malformed, non-public and mixed-invalid intended values', () => {
    for (const proposedGlue of [
      'ns1.example.test :::',
      'ns1.example.test 127.0.0.1',
      'ns1.example.test 93.184.216.34 127.0.0.1',
    ]) {
      const result = buildDnsChangeRehearsal({
        ...BASE,
        proposedNameservers: 'ns1.example.test',
        proposedGlue,
      });
      assert.equal(result.ready, false, proposedGlue);
      assert.equal(result.findings.find((item) => item.id === 'intended_input')?.state, 'blocked');
    }

    const mixedNameservers = buildDnsChangeRehearsal({
      ...BASE,
      proposedNameservers: 'ns3.example.net invalid_name',
    });
    assert.equal(mixedNameservers.ready, false);
    assert.match(mixedNameservers.findings.find((item) => item.id === 'intended_input')?.detail ?? '', /1 invalid/u);
  });

  test('compares all admitted addresses and never equates an omitted or invalid observed set', () => {
    const addresses = ['93.184.216.34', '93.184.216.35', '93.184.216.36'];
    const currentCriticalAddresses = [{ hostname: 'www.example.test', addresses }];
    const complete = buildDnsChangeRehearsal({ ...BASE, currentCriticalAddresses,
      proposedCriticalAddresses: `www.example.test ${addresses.join(' ')}`,
      currentGlue: [{ name: 'ns1.example.test', addresses }],
    });
    assert.deepEqual(complete.observed.criticalAddresses[0]?.addresses, addresses);
    assert.deepEqual(complete.observed.glue[0]?.addresses, addresses);
    assert.equal(complete.findings.find(item => item.id === 'critical_addresses')?.state, 'ready');
    const changed = buildDnsChangeRehearsal({ ...BASE, currentCriticalAddresses,
      proposedCriticalAddresses: `www.example.test ${addresses.slice(0, 2).join(' ')}`,
    });
    assert.equal(changed.findings.find(item => item.id === 'critical_addresses')?.state, 'review');
    for (const incomplete of [
      [...addresses, 'invalid'],
      Array.from({ length: 33 }, (_, index) => `93.184.216.${index + 1}`),
    ]) {
      const result = buildDnsChangeRehearsal({ ...BASE,
        currentCriticalAddresses: [{ hostname: 'www.example.test', addresses: incomplete }],
      });
      assert.equal(result.observed.complete, false);
      assert.equal(result.findings.find(item => item.id === 'critical_addresses')?.state, 'unknown');
    }
  });

  test('counts omissions and invalid names in both retained nameserver sources', () => {
    const eight = Array.from({ length: 8 }, (_, index) => `ns${index}.example.net`);
    for (const field of ['currentNameservers', 'registryNameservers'] as const) {
      for (const [extra, expected] of [
        [[], null],
        [['ns8.example.net'], /\b1 omitted\b/u],
        [['ns8.example.net', 'ns9.example.net'], /\b2 omitted\b/u],
        [['invalid_name'], /\b1 invalid\b/u],
      ] as const) {
        const result = buildDnsChangeRehearsal({ ...BASE, [field]: [...eight, ...extra] });
        assert.equal(result.observed.complete, expected === null);
        if (expected === null) continue;
        const finding = result.findings.find(item => item.id === 'current_evidence')!;
        assert.equal(finding.state, 'unknown');
        assert.match(finding.detail, expected);
      }
    }
  });

  test('blocks rather than approving a silently shortened nameserver set', () => {
    const retained = Array.from({ length: MAX_REHEARSAL_NAMESERVERS }, (_, index) => `ns${index}.example.net`);
    const result = buildDnsChangeRehearsal({
      ...BASE,
      currentNameservers: retained,
      registryNameservers: retained,
      proposedNameservers: [...retained, 'ns8.example.net'].join(' '),
    });
    assert.equal(result.proposed.nameservers.length, MAX_REHEARSAL_NAMESERVERS);
    assert.equal(result.ready, false);
    assert.match(result.findings.find((item) => item.id === 'intended_input')?.detail ?? '', /1 over-bound/u);
  });

  test('bounds nameservers and keeps incomplete observed evidence unknown', () => {
    const proposedNameservers = Array.from(
      { length: MAX_REHEARSAL_NAMESERVERS + 8 },
      (_, index) => `ns${index}.example.net`,
    ).join(' ');
    const result = buildDnsChangeRehearsal({
      ...BASE,
      proposedNameservers,
      currentEvidenceComplete: false,
    });
    assert.equal(result.proposed.nameservers.length, MAX_REHEARSAL_NAMESERVERS);
    assert.equal(result.ready, false);
    assert.equal(result.findings.find((item) => item.id === 'current_evidence')?.state, 'unknown');
  });

  test('keeps desired records separate, reports contradictory sets, and exports a reviewed checklist', () => {
    const result = buildDnsChangeRehearsal({
      ...BASE,
      proposedMx: '20 replacement.example.net',
      proposedCaa: '',
    });
    assert.equal(result.observed.mx[0], '10 mail.example.net');
    assert.equal(result.proposed.mx[0], '20 replacement.example.net');
    assert.equal(result.findings.find((item) => item.id === 'mx')?.state, 'review');
    assert.equal(result.findings.find((item) => item.id === 'caa')?.state, 'unknown');
    assert.match(result.unknowns.join(' '), /CAA policy/i);

    const exported = buildDnsChangeRehearsalExport(result, {
      domain: 'example.test',
      generatedAt: '2026-07-30T00:00:00Z',
    });
    assert.equal(exported.schema, DNS_CHANGE_REHEARSAL_EXPORT_SCHEMA);
    assert.equal(exported.reviewState, 'unresolved');
    assert.notDeepEqual(exported.observed.mx, exported.analystProposed.mx);
    assert.equal(exported.generatedAt, '2026-07-30T00:00:00.000Z');
  });
});
