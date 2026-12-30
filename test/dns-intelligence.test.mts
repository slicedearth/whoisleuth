import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as dns } from 'node:dns';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import {
  collectDnsIntelligence,
  collectEffectiveCaaPolicy,
  collectReverseDnsIntelligence,
  normalizeAddresses,
  normalizeHostnames,
  normalizeMx,
  normalizeTxtPolicies,
  normalizeCaa,
  normalizePtr,
  normalizeSoa,
} from '../lib/dns-intelligence.mts';
import { recordValue, requiredValue } from './value-assertions.mts';
import { parseCompactLookupHttpResponse } from '../lib/lookup-response-contract.mts';
import { normalizeBulkScanResult } from '../frontend/src/lib/analysis/bulk-scan-normalizer.ts';
import { toBulkSessionResult } from '../frontend/src/lib/analysis/bulk-result-model.ts';
import { normalizeBulkSessionResult } from '../frontend/src/lib/analysis/bulk-session-model.ts';

type DnsOptions = NonNullable<Parameters<typeof collectDnsIntelligence>[1]>;
type DnsResolvers = NonNullable<DnsOptions['resolvers']>;

async function missing(): Promise<never> {
  const error = new Error('no data') as NodeJS.ErrnoException;
  error.code = 'ENODATA';
  throw error;
}

function resolvers(overrides: Partial<DnsResolvers> = {}): DnsResolvers {
  return {
    resolve4: missing,
    resolve6: missing,
    resolveCname: missing,
    resolveNs: missing,
    resolveMx: missing,
    resolveTxt: missing,
    resolveCaa: missing,
    resolveSoa: missing,
    resolveHttps: missing,
    ...overrides,
  };
}

test('address-family outcomes separate empty data, name errors and resolver failures without extra queries', async () => {
  for (const [code, detail, status] of [
    [null, 'empty_answer', 'not_found'], ['ENODATA', 'no_data', 'not_found'],
    ['ENOTFOUND', 'name_not_found', 'not_found'], ['ETIMEOUT', 'timeout', 'error'],
    ['ESERVFAIL', 'server_failure', 'error'], ['EREFUSED', 'refused', 'error'],
    ['ENONAME', 'error', 'error'],
  ] as const) {
    const queries: string[] = [];
    const result = await collectDnsIntelligence('example.test', { resolvers: resolvers({
      resolve4: async () => { queries.push('A'); if (code) throw Object.assign(new Error('Fixture resolver outcome'), { code }); return []; },
      resolve6: async () => { queries.push('AAAA'); return ['2001:db8::1']; },
    }) });
    assert.deepEqual(queries.sort(), ['A', 'AAAA']);
    assert.deepEqual(result.records.a, []);
    assert.deepEqual(result.records.aaaa, ['2001:db8::1']);
    assert.equal(recordValue(result.diagnostics.a).detail, detail);
    assert.equal(recordValue(result.diagnostics.a).status, status);
    assert.equal(recordValue(result.diagnostics.aaaa).detail, 'records');
    assert.equal(result.complete, status !== 'error');
    assert.equal(result.hasMx, false);
  }
  const deadline = await collectDnsIntelligence('example.test', { timeoutMs: 1,
    resolvers: resolvers({ resolve4: () => new Promise(() => {}) }) });
  assert.equal(recordValue(deadline.diagnostics.a).detail, 'timeout');
  assert.equal(deadline.complete, false);
});

test('resolver MX metadata does not discard otherwise complete mail records', async () => {
  const result = await collectDnsIntelligence('example.test', { resolvers: resolvers({
    resolveMx: async () => [
      { type: 'MX', priority: 20, exchange: 'MX2.EXAMPLE.TEST.' },
      { type: 'MX', priority: 10, exchange: 'mx1.example.test' },
    ],
  }) });
  assert.deepEqual(result.records.mx, [
    { priority: 10, exchange: 'mx1.example.test' },
    { priority: 20, exchange: 'mx2.example.test' },
  ]);
  assert.equal(result.status, 'success');
  assert.equal(result.complete, true);
  assert.equal(result.hasMx, true);
  assert.equal(result.hasNullMx, false);
  assert.deepEqual(result.diagnostics.mx, { status: 'success', detail: 'records', truncated: false, discarded: 0 });
});

test('native MX resolver records retain their meaning through the collector', async (t) => {
  // Exercise the supported runtime's real result shape against a loopback-only
  // DNS fixture, rather than assuming which metadata its resolver returns.
  const server = createSocket('udp4');
  const resolver = new dns.Resolver({ timeout: 1000, tries: 1 });
  let listening = false;
  t.after(async () => {
    resolver.cancel();
    if (listening) await new Promise<void>((resolve) => server.close(resolve));
  });
  server.on('message', (query, remote) => {
    const header = Buffer.alloc(12);
    query.copy(header, 0, 0, 2);
    header.writeUInt16BE(0x8180, 2);
    header.writeUInt16BE(1, 4);
    header.writeUInt16BE(1, 6);
    const exchange = Buffer.from([2, ...Buffer.from('mx'), 7, ...Buffer.from('example'), 4, ...Buffer.from('test'), 0]);
    const answer = Buffer.alloc(12);
    answer.writeUInt16BE(0xc00c, 0);
    answer.writeUInt16BE(15, 2);
    answer.writeUInt16BE(1, 4);
    answer.writeUInt32BE(60, 6);
    answer.writeUInt16BE(exchange.length + 2, 10);
    const question = query.subarray(12, query.indexOf(0, 12) + 5);
    server.send(Buffer.concat([header, question, answer, Buffer.from([0, 10]), exchange]), remote.port, remote.address);
  });
  const ready = once(server, 'listening');
  server.bind(0, '127.0.0.1');
  await ready;
  listening = true;
  resolver.setServers([`127.0.0.1:${server.address().port}`]);
  const result = await collectDnsIntelligence('example.test', { resolvers: resolvers({
    resolveMx: (hostname) => resolver.resolveMx(hostname),
  }) });
  assert.deepEqual(result.records.mx, [{ priority: 10, exchange: 'mx.example.test' }]);
  assert.equal(result.complete, true);
  assert.equal(result.hasMx, true);
  assert.equal(recordValue(result.diagnostics.mx).discarded, 0);
});

test('unusable DNS answers remain unknown through compact Bulk admission and retention', async () => {
  const result = await collectDnsIntelligence('example.test', { resolvers: resolvers({
    resolveMx: async () => [{ priority: 10, exchange: 'invalid..example' }],
    resolveTxt: async (name) => [[name.startsWith('_dmarc.') ? `v=DMARC1; p=reject; ${'x'.repeat(5000)}` : `v=spf1 ${'x'.repeat(5000)}`]],
  }) });
  assert.equal(result.status, 'partial');
  assert.equal(result.hasMx, null);
  assert.equal(result.hasNullMx, null);
  assert.equal(result.hasSpf, null);
  assert.equal(result.hasDmarc, null);
  for (const family of ['mx', 'spf', 'dmarc'] as const) {
    const diagnostic = recordValue(result.diagnostics[family]);
    assert.equal(diagnostic.status, 'error');
    assert.equal(diagnostic.discarded, 1);
  }
  const parsed = parseCompactLookupHttpResponse({
    availability: { applicable: true, domain: 'example.test', state: 'registered', confidence: 'high', dns: result,
      hasMx: result.hasMx, hasNullMx: result.hasNullMx, hasSpf: result.hasSpf, hasDmarc: result.hasDmarc },
    diagnostics: { version: 7, rdap: { status: 'success' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
  }, 'example.test');
  assert.ok(parsed.ok);
  const bulk = normalizeBulkScanResult(parsed.value, { targetDomain: 'example.test', mode: 'deep', profile: null, candidate: null });
  const retained = normalizeBulkSessionResult(toBulkSessionResult(bulk));
  assert.ok(retained);
  assert.equal(retained.hasMx, null);
  assert.equal(retained.hasSpf, null);
  assert.equal(retained.hasDmarc, null);
  const empty = await collectDnsIntelligence('example.test', { resolvers: resolvers() });
  assert.equal(empty.hasMx, false);
  assert.equal(empty.hasSpf, false);
  assert.equal(empty.hasDmarc, false);
  const positivePartial = await collectDnsIntelligence('example.test', { resolvers: resolvers({
    resolveMx: async () => [{ priority: 10, exchange: 'mx.example.test' }, { priority: -1, exchange: 'invalid.example.test' }],
    resolveTxt: async () => [['v=spf1 -all'], [`v=spf1 ${'x'.repeat(5000)}`]],
  }) });
  assert.equal(positivePartial.hasMx, true);
  assert.equal(positivePartial.hasNullMx, null);
  assert.equal(positivePartial.hasSpf, true);
});

test('normalizers reject malformed neighbours, deduplicate, sort, and disclose caps', () => {
  assert.deepEqual(normalizeAddresses(['192.0.2.2', 'bad', '192.0.2.1', '192.0.2.1'], 4), {
    records: ['192.0.2.1', '192.0.2.2'], truncated: false, discarded: 1,
  });
  assert.deepEqual(normalizeHostnames(['NS2.EXAMPLE.', 'bad_name', 'ns1.example', 'ns1.example']), {
    records: ['ns1.example', 'ns2.example'], truncated: false, discarded: 1,
  });
  const capped = normalizeHostnames(Array.from({ length: 20 }, (_, index) => `ns${String(index).padStart(2, '0')}.example`));
  assert.equal(capped.records.length, 16);
  assert.equal(capped.truncated, true);
  const cappedPtr = normalizePtr(Array.from({ length: 10 }, (_, index) => `ptr${String(index).padStart(2, '0')}.example`));
  assert.equal(cappedPtr.records.length, 8);
  assert.equal(cappedPtr.truncated, true);
});

test('MX, policy, and CAA normalization retains only bounded material records', () => {
  assert.deepEqual(normalizeMx([
    { priority: 20, exchange: 'MX2.EXAMPLE.' },
    { priority: 10, exchange: 'mx1.example' },
    { priority: -1, exchange: 'bad.example' },
    { priority: 0, exchange: '' },
  ]), {
    records: [
      { priority: 0, exchange: '' },
      { priority: 10, exchange: 'mx1.example' },
      { priority: 20, exchange: 'mx2.example' },
    ],
    truncated: false,
    discarded: 1,
  });
  assert.deepEqual(normalizeTxtPolicies([
    ['verification=secret'], ['v=spf10 -all'], ['v=spf1 ', 'include:mail.example -all'], ['V=SPF1 -ALL'], ['v=spf1\n-all'],
  ], 'v=spf1').records, ['V=SPF1 -ALL', 'v=spf1 include:mail.example -all']);
  assert.deepEqual(normalizeTxtPolicies([
    ['v=DMARC10; p=reject'], ['v=dmarc1'], ['V = DMARC1; p=none'], ['unrelated'], ['v=DMARC1; broken'],
  ], 'v=dmarc1').records, ['V = DMARC1; p=none', 'v=DMARC1; broken']);
  assert.deepEqual(normalizeCaa([{ critical: 0, issuemail: 'ca.example' },
    { critical: 0, issue: 'ca.example', iodef: 'other' }]), {
    records: [{ critical: 0, tag: 'issuemail', value: 'ca.example' }], discarded: 1, truncated: false,
  });
  assert.deepEqual(normalizeCaa([
    { critical: 0, tag: 'issue', value: 'ca.example' },
    { critical: 0, tag: 'ISSUE', value: 'ca.example' },
    { critical: 128, issuewild: 'wild-ca.example' },
    { critical: 300, tag: 'issue', value: 'bad.example' },
  ]), {
    records: [
      { critical: 0, tag: 'issue', value: 'ca.example' },
      { critical: 128, tag: 'issuewild', value: 'wild-ca.example' },
    ],
    truncated: false,
    discarded: 1,
  });
});

test('effective CAA stops at the exact hostname when it publishes a policy', async () => {
  const queried: string[] = [];
  const result = await collectEffectiveCaaPolicy('shop.example.test', {
    resolver: async (owner) => {
      queried.push(owner);
      return [{ critical: 0, tag: 'issue', value: 'ca.example' }];
    },
    observedAt: () => '2026-07-31T00:00:00.000Z',
  });

  assert.equal(result.status, 'success');
  assert.equal(result.complete, true);
  assert.equal(result.effectiveOwner, 'shop.example.test');
  assert.equal(result.inherited, false);
  assert.deepEqual(result.records, [{ critical: 0, tag: 'issue', value: 'ca.example' }]);
  assert.deepEqual(queried, ['shop.example.test']);
});

test('effective CAA inherits the first parent policy without merging source owners', async () => {
  const queried: string[] = [];
  const result = await collectEffectiveCaaPolicy('shop.eu.example.test', {
    resolver: async (owner) => {
      queried.push(owner);
      if (owner === 'example.test') {
        return [{ critical: 128, tag: 'issuewild', value: 'parent-ca.example' }];
      }
      return [];
    },
  });

  assert.equal(result.status, 'success');
  assert.equal(result.complete, true);
  assert.equal(result.effectiveOwner, 'example.test');
  assert.equal(result.inherited, true);
  assert.deepEqual(result.queriedOwners.map((query) => query.owner), [
    'shop.eu.example.test',
    'eu.example.test',
    'example.test',
  ]);
  assert.deepEqual(queried, [
    'shop.eu.example.test',
    'eu.example.test',
    'example.test',
  ]);
});

test('effective CAA stops on resolver failure instead of treating it as absence', async () => {
  const queried: string[] = [];
  const result = await collectEffectiveCaaPolicy('shop.example.test', {
    resolver: async (owner) => {
      queried.push(owner);
      if (owner === 'example.test') throw new Error('resolver unavailable');
      return [];
    },
  });

  assert.equal(result.status, 'partial');
  assert.equal(result.complete, false);
  assert.equal(result.effectiveOwner, null);
  assert.equal(result.inherited, null);
  assert.deepEqual(queried, ['shop.example.test', 'example.test']);
  assert.match(String(recordValue(recordValue(result.diagnostics.tree)).error), /resolver unavailable/);
});

test('effective CAA stops parent inheritance when the direct RRset was discarded', async () => {
  const queried: string[] = [];
  const result = await collectEffectiveCaaPolicy('shop.example.test', {
    resolver: async (owner) => {
      queried.push(owner);
      return owner === 'shop.example.test'
        ? [{ critical: 0, unexpected: 'not-a-caa-shape' }]
        : [{ critical: 0, issue: 'parent-ca.example' }];
    },
  });

  assert.equal(result.status, 'partial');
  assert.equal(result.complete, false);
  assert.equal(result.effectiveOwner, null);
  assert.deepEqual(queried, ['shop.example.test']);
  assert.equal(result.queriedOwners[0]?.discarded, 1);
});

test('effective CAA discloses the eight-owner cap without querying closer to the root', async () => {
  const queried: string[] = [];
  const result = await collectEffectiveCaaPolicy('a.b.c.d.e.f.g.h.example.test', {
    resolver: async (owner) => {
      queried.push(owner);
      return [];
    },
  });

  assert.equal(result.status, 'partial');
  assert.equal(result.complete, false);
  assert.equal(result.truncated, true);
  assert.equal(queried.length, 8);
  assert.equal(queried.includes('example.test'), false);
});

test('SOA normalization retains one bounded record and rejects malformed timing values', () => {
  const partial = normalizeSoa({ nsname: 'ns.example', hostmaster: 'unsupported_mailbox.example', serial: 17, refresh: 600,
    retry: 60, expire: 7200, minttl: 30 });
  assert.equal(partial.discarded, 1);
  assert.deepEqual(partial.records, [{ nsname: 'ns.example', hostmaster: '', serial: 17, refresh: 600, retry: 60, expire: 7200, minttl: 30 }]);
  assert.deepEqual(normalizeSoa({
    nsname: 'NS1.EXAMPLE.',
    hostmaster: 'HOSTMASTER.EXAMPLE.',
    serial: 2026072701,
    refresh: 3600,
    retry: 600,
    expire: 1209600,
    minttl: 300,
  }), {
    records: [{
      nsname: 'ns1.example',
      hostmaster: 'hostmaster.example',
      serial: 2026072701,
      refresh: 3600,
      retry: 600,
      expire: 1209600,
      minttl: 300,
    }],
    truncated: false,
    discarded: 0,
  });
  assert.deepEqual(normalizeSoa({
    nsname: 'ns1.example',
    hostmaster: 'hostmaster.example',
    serial: 1,
    refresh: -1,
    retry: 600,
    expire: 1209600,
    minttl: 300,
  }), { records: [], truncated: false, discarded: 1 });
});

test('collector returns deterministic bounded evidence and compatible mail signals', async () => {
  let clock = 100;
  const result = await collectDnsIntelligence('example.test', {
    resolvers: resolvers({
      resolve4: async (name: string) => name === 'example.test'
        ? ['192.0.2.2', '192.0.2.1']
        : ['93.184.216.34'],
      resolve6: async () => ['2001:db8::1'],
      resolveCname: missing,
      resolveNs: async () => ['ns2.example.', 'ns1.example.'],
      resolveMx: async () => [{ priority: 10, exchange: 'mail.example.' }],
      resolveTxt: async (name: string) => name.startsWith('_dmarc.') ? [['v=DMARC1; p=reject']] : [['other=value'], ['v=spf1 -all']],
      resolveCaa: async () => [{ critical: 0, tag: 'issue', value: 'ca.example' }],
      resolveSoa: async () => ({
        nsname: 'ns1.example.',
        hostmaster: 'hostmaster.example.',
        serial: 2026072701,
        refresh: 3600,
        retry: 600,
        expire: 1209600,
        minttl: 300,
      }),
      resolveHttps: async () => ({
        records: [{
          type: 'HTTPS',
          owner: 'example.test',
          ttl: 300,
          priority: 1,
          mode: 'service',
          target: 'example.test',
          targetIsOwner: true,
          serviceUnavailable: false,
          compatible: true,
          parametersIgnored: false,
          parameters: {
            mandatory: [1],
            alpn: ['h2', 'h3'],
            noDefaultAlpn: false,
            port: null,
            ipv4hint: [],
            ipv6hint: [],
            opaque: [{ key: 5, name: 'ech', length: 72 }],
            unknownKeys: [],
            unsupportedMandatoryKeys: [],
          },
        }],
        truncated: false,
      }),
    }),
    includeExtendedContext: true,
    registryEvidence: {
      nameservers: ['ns1.example', 'ns2.example'],
      nameserverDetails: [
        { name: 'ns1.example', addresses: ['93.184.216.34'] },
        { name: 'ns2.example', addresses: ['1.1.1.1'] },
      ],
      delegationSigned: false,
      dsData: [],
    },
    queryAuthority: async () => ({
      nameservers: ['ns1.example', 'ns2.example'],
      soaPrimary: 'ns1.example',
      errorCode: null,
      error: null,
    }),
    now: () => clock += 5,
    observedAt: () => '2026-07-13T00:00:00.000Z',
  });

  assert.equal(result.status, 'success');
  assert.equal(result.complete, true);
  assert.equal(result.observedAt, '2026-07-13T00:00:00.000Z');
  assert.equal(result.durationMs, 15);
  assert.deepEqual(result.records.a, ['192.0.2.1', '192.0.2.2']);
  assert.deepEqual(result.records.ns, ['ns1.example', 'ns2.example']);
  assert.deepEqual(result.records.spf, ['v=spf1 -all']);
  assert.deepEqual(result.records.dmarc, ['v=DMARC1; p=reject']);
  assert.equal(requiredValue(requiredValue(result.records.soa)[0]).nsname, 'ns1.example');
  assert.equal(requiredValue(requiredValue(result.records.soa)[0]).serial, 2026072701);
  assert.deepEqual(requiredValue(requiredValue(result.records.https)[0]).parameters.alpn, ['h2', 'h3']);
  assert.deepEqual(requiredValue(requiredValue(result.records.https)[0]).parameters.opaque, [{ key: 5, name: 'ech', length: 72 }]);
  assert.equal(result.hasMx, true);
  assert.equal(result.hasNullMx, false);
  assert.equal(result.hasSpf, true);
  assert.equal(result.hasDmarc, true);
  assert.equal(recordValue(result.diagnostics.cname).status, 'not_found');
  assert.equal(recordValue(result.diagnostics.soa).status, 'success');
  assert.equal(recordValue(result.diagnostics.https).status, 'success');
  assert.equal(recordValue(result.diagnostics.delegation).status, 'success');
  assert.equal(requiredValue(result.delegation).status, 'success');
});

test('extended SOA and HTTPS work is omitted unless the deep single-lookup caller requests it', async () => {
  let soaCalls = 0;
  let httpsCalls = 0;
  const result = await collectDnsIntelligence('example.test', {
    resolvers: resolvers({
      resolveSoa: async () => {
        soaCalls += 1;
        return {};
      },
      resolveHttps: async () => {
        httpsCalls += 1;
        return { records: [] };
      },
    }),
  });
  assert.equal(soaCalls, 0);
  assert.equal(httpsCalls, 0);
  assert.equal(Object.hasOwn(result.records, 'soa'), false);
  assert.equal(Object.hasOwn(result.records, 'https'), false);
  assert.equal(Object.hasOwn(result.diagnostics, 'soa'), false);
  assert.equal(Object.hasOwn(result.diagnostics, 'https'), false);
  assert.equal(Object.hasOwn(result, 'caaPolicy'), false);
});

test('the full deep DNS collector reuses the exact-owner CAA result before walking parents', async () => {
  const caaQueries: string[] = [];
  const result = await collectDnsIntelligence('shop.example.test', {
    resolvers: resolvers({
      resolveCaa: async (owner) => {
        caaQueries.push(owner);
        return owner === 'example.test'
          ? [{ critical: 0, tag: 'issue', value: 'parent-ca.example' }]
          : [];
      },
    }),
    includeInheritedCaa: true,
  });

  assert.deepEqual(caaQueries, ['shop.example.test', 'example.test']);
  assert.deepEqual(result.records.caa, []);
  const caaPolicy = requiredValue(result.caaPolicy);
  assert.equal(caaPolicy.effectiveOwner, 'example.test');
  assert.equal(caaPolicy.inherited, true);
  assert.deepEqual(caaPolicy.records, [
    { critical: 0, tag: 'issue', value: 'parent-ca.example' },
  ]);
});

test('authoritative absence remains false while resolver failure remains unknown', async () => {
  const result = await collectDnsIntelligence('example.test', {
    resolvers: resolvers({
      resolveMx: async () => { throw new Error('resolver unavailable'); },
      resolveTxt: missing,
    }),
  });
  assert.equal(result.status, 'partial');
  assert.equal(result.complete, false);
  assert.equal(result.hasMx, null);
  assert.equal(result.hasSpf, false);
  assert.equal(result.hasDmarc, false);
  assert.match(String(recordValue(result.diagnostics.mx).error), /resolver unavailable/);
});

test('discarded malformed neighbours make the observation explicitly partial', async () => {
  const result = await collectDnsIntelligence('example.test', {
    resolvers: resolvers({ resolve4: async () => ['192.0.2.1', 'malformed'] }),
  });
  assert.equal(result.status, 'partial');
  assert.equal(result.complete, false);
  assert.deepEqual(result.records.a, ['192.0.2.1']);
  assert.equal(recordValue(result.diagnostics.a).discarded, 1);
});

test('all resolver failures produce an error observation without leaking controls', async () => {
  const fail = async () => { throw new Error('resolver\nfailed'); };
  const result = await collectDnsIntelligence('example.test', { resolvers: resolvers({
    resolve4: fail, resolve6: fail, resolveCname: fail, resolveNs: fail,
    resolveMx: fail, resolveTxt: fail, resolveCaa: fail,
  }) });
  assert.equal(result.status, 'error');
  assert.equal(result.complete, false);
  assert.equal(result.hasSpf, null);
  assert.doesNotMatch(String(recordValue(result.diagnostics.a).error), /\n/);
});

test('a stalled resolver is bounded by the per-query deadline', async () => {
  const result = await collectDnsIntelligence('example.test', {
    resolvers: resolvers({ resolve4: () => new Promise(() => {}) }),
    timeoutMs: 5,
  });
  assert.equal(result.status, 'partial');
  assert.equal(recordValue(result.diagnostics.a).status, 'error');
  assert.match(String(recordValue(result.diagnostics.a).error), /timed out/);
});

test('reverse DNS retains bounded normalized PTR names as non-authoritative context', async () => {
  let clock = 100;
  const result = await collectReverseDnsIntelligence('192.0.2.10', {
    isEligibleAddress: () => true,
    resolver: async () => ['PTR2.EXAMPLE.', 'ptr1.example', 'bad_name.example'],
    now: () => clock += 5,
    observedAt: () => '2026-07-27T00:00:00.000Z',
  });

  assert.equal(result.status, 'partial');
  assert.equal(result.complete, false);
  assert.equal(result.observedAt, '2026-07-27T00:00:00.000Z');
  assert.equal(result.durationMs, 5);
  assert.deepEqual(result.records.ptr, ['ptr1.example', 'ptr2.example']);
  assert.equal(recordValue(result.diagnostics.ptr).discarded, 1);
  assert.match(result.limitations.join(' '), /does not prove hosting control/i);
});

test('a reading whose clock cannot be read stays undated instead of taking the current time', async () => {
  for (const [clock, expected] of [['not a clock', ''], ['2026-07-27T10:00:00+10:00', '2026-07-27T00:00:00.000Z']] as const) {
    const { observedAt, records } = await collectReverseDnsIntelligence('192.0.2.10', {
      isEligibleAddress: () => true, resolver: async () => ['ptr.example'], observedAt: () => clock,
    });
    assert.deepEqual([observedAt, records.ptr], [expected, ['ptr.example']]);
  }
});

test('reverse DNS default binding uses the address-oriented resolver for IPv4 and IPv6', async (context) => {
  const queried: string[] = [];
  context.mock.method(dns, 'reverse', async (address: string) => {
    queried.push(address);
    return [`ptr-${queried.length}.example`];
  });
  context.mock.method(dns, 'resolvePtr', async () => {
    throw new Error('The owner-name PTR resolver must not be called.');
  });

  const ipv4 = await collectReverseDnsIntelligence('192.0.2.10', { isEligibleAddress: () => true });
  const ipv6 = await collectReverseDnsIntelligence('2001:db8::10', { isEligibleAddress: () => true });
  assert.deepEqual(queried, ['192.0.2.10', '2001:db8::10']);
  assert.deepEqual(ipv4.records.ptr, ['ptr-1.example']);
  assert.deepEqual(ipv6.records.ptr, ['ptr-2.example']);
});

test('reverse DNS distinguishes no PTR data, resolver failure, and ineligible addresses', async () => {
  const absent = await collectReverseDnsIntelligence('192.0.2.10', {
    isEligibleAddress: () => true,
    resolver: missing,
  });
  const failed = await collectReverseDnsIntelligence('192.0.2.10', {
    isEligibleAddress: () => true,
    resolver: async () => { throw new Error('resolver unavailable'); },
  });
  let calls = 0;
  const unsupported = await collectReverseDnsIntelligence('192.0.2.10', {
    resolver: async () => {
      calls += 1;
      return ['must-not-run.example'];
    },
  });

  assert.equal(absent.status, 'not_found');
  assert.equal(absent.complete, true);
  assert.equal(failed.status, 'error');
  assert.equal(failed.complete, false);
  assert.match(String(recordValue(failed.diagnostics.ptr).error), /resolver unavailable/);
  assert.equal(unsupported.status, 'unsupported');
  assert.equal(unsupported.complete, false);
  assert.equal(calls, 0);
});
