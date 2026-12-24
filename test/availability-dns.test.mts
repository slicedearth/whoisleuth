import assert from 'node:assert/strict';
import test from 'node:test';
import { checkDnsDelegation, checkDomainAvailability, isPrivacyProtected } from '../lib/availability.mts';
import { recordValue, requiredValue, stringValue } from './value-assertions.mts';
import { promises as dns } from 'node:dns';
import { deferred } from './deferred.mts';
import { fetchRdapFromBases } from '../lib/rdap.mts';
import { skippedDnsIntelligence } from '../lib/dns-intelligence.mts';
import { skippedTlsObservation } from '../lib/tls-intelligence.mts';
import { skippedHttpObservation } from '../lib/http-intelligence.mts';

test('RDAP absence confidence follows the deciding endpoint transport, including redirected failover', async () => {
  for (const scheme of ['http', 'https']) {
    let requests = 0;
    const rdapRecord = await fetchRdapFromBases('domain', 'example.test', [
      'https://first.example.test', 'https://second.example.test',
    ], async () => ++requests === 1
      ? { status: 503, ok: false, text: '' }
      : { status: 404, ok: false, text: '', finalUrl: `${scheme}://final.example.test/domain/example.test` });
    const result = await checkDomainAvailability('example.test', { fast: true, rdapRecord,
      resolveNs: async () => { throw new Error('Unexpected DNS request'); } });
    assert.equal(requests, 2);
    assert.equal(result.state, 'available');
    assert.equal(result.confidence, scheme === 'http' ? 'medium' : 'high');
    if (scheme === 'http') assert.match(result.detail, /unencrypted HTTP.*not authenticated/u);
    else assert.doesNotMatch(result.detail, /unencrypted/u);
  }
});

test('cancellation interrupts a private DNS resolver without becoming an absence', async (context) => {
  const started = deferred<void>();
  const controller = new AbortController();
  let cancelled = 0;
  context.mock.method(dns.Resolver.prototype, 'resolveNs', () => {
    started.resolve();
    return new Promise<string[]>(() => {});
  });
  context.mock.method(dns.Resolver.prototype, 'cancel', () => { cancelled += 1; });
  const pending = checkDnsDelegation('example.test', { signal: controller.signal });
  await started.promise;
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(cancelled, 1);
});

test('an interrupted registry request cannot trigger a DNS fallback', async () => {
  const controller = new AbortController();
  let dnsCalls = 0;
  const result = checkDomainAvailability('example.test', {
    fast: true, signal: controller.signal,
    rdapRecordPromise: new Promise(() => {}),
    resolveNs: async () => { dnsCalls += 1; return ['ns.example']; },
  });
  controller.abort();
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(dnsCalls, 0);
});

test('cancelling concurrent delegation and WHOIS does not leak a rejection or start later probes', async () => {
  const controller = new AbortController();
  const started = deferred<void>();
  let probes = 0;
  const pending = checkDomainAvailability('example.test', {
    signal: controller.signal, rdapRecord: null,
    whoisChainPromise: new Promise(() => {}),
    resolveNs: () => { started.resolve(); return new Promise(() => {}); },
    fetchHomepage: async () => { probes += 1; throw new Error('Unexpected probe'); },
  });
  await started.promise;
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(probes, 0);
});

async function availability(domain: string, options: unknown): Promise<Record<string, unknown>> {
  return recordValue(await checkDomainAvailability(
    domain,
    {
      collectDnsIntelligence: async () => skippedDnsIntelligence('Not collected by this registration fixture.'),
      collectTlsIntelligence: async () => skippedTlsObservation(),
      fetchHomepage: async () => ({ text: null, status: 'skipped', detail: 'Not collected by this registration fixture.', http: skippedHttpObservation() }),
      fetchFaviconHash: async () => null,
      ...options as Parameters<typeof checkDomainAvailability>[1],
    },
  ));
}

test('DNS delegation fallback normalizes, deduplicates, and sorts nameservers', async () => {
  const result = await checkDnsDelegation('example.test', {
    resolver: async () => ['NS2.EXAMPLE.', 'ns1.example', 'ns2.example.', '', 'bad_name.example'],
  });

  assert.deepEqual(result, {
    delegated: true,
    nameservers: ['ns1.example', 'ns2.example'],
    nameserversTruncated: false,
    error: null,
  });
});

test('DNS delegation fallback treats an authoritative absence as non-delegated, not available', async () => {
  const error = Object.assign(new Error('queryA ENOTFOUND'), { code: 'ENOTFOUND' });
  const result = await checkDnsDelegation('missing.test', {
    resolver: async () => { throw error; },
  });

  assert.deepEqual(result, {
    delegated: false,
    nameservers: [],
    nameserversTruncated: false,
    error: null,
  });
});

test('DNS delegation fallback preserves resolver failures as inconclusive diagnostics', async () => {
  const error = Object.assign(new Error('temporary resolver failure'), { code: 'ESERVFAIL' });
  const result = await checkDnsDelegation('example.test', {
    resolver: async () => { throw error; },
  });

  assert.equal(result.delegated, false);
  assert.deepEqual(result.nameservers, []);
  assert.match(requiredValue(result.error), /temporary resolver failure/);
});

test('DNS delegation fallback keeps an empty Error message explicitly inconclusive', async () => {
  const result = await checkDnsDelegation('example.test', {
    resolver: async () => { throw new Error(); },
  });

  assert.equal(result.delegated, false);
  assert.deepEqual(result.nameservers, []);
  assert.equal(result.error, 'Error');
});

test('DNS delegation fallback caps only the normalized unique nameserver inventory', async () => {
  const records = Array.from({ length: 51 }, (_, index) => `ns${String(index).padStart(2, '0')}.example`);
  records.push('NS00.EXAMPLE.', 'bad_name.example');
  const result = await checkDnsDelegation('example.test', { resolver: async () => records });

  assert.equal(result.delegated, true);
  assert.equal(result.nameservers.length, 50);
  assert.equal(result.nameserversTruncated, true);
  assert.equal(result.nameservers[0], 'ns00.example');
  assert.equal(result.nameservers.at(-1), 'ns49.example');
});

test('fast availability positively confirms a DNS-delegated domain when RDAP is unsupported', async () => {
  const result = await availability('example.test', {
    fast: true,
    rdapRecord: null,
    dnsDelegation: {
      delegated: true,
      nameservers: ['ns1.example', 'ns2.example'],
      nameserversTruncated: false,
      error: null,
    },
  });

  assert.equal(result.state, 'registered');
  assert.equal(result.confidence, 'medium');
  assert.equal(result.source, 'dns');
  assert.equal(result.privacyProtected, null);
  assert.deepEqual(result.nameservers, ['ns1.example', 'ns2.example']);
  assert.match(stringValue(result.detail), /DNS delegation confirms/i);
});

test('fast availability never treats a missing DNS delegation as available', async () => {
  const result = await availability('missing.test', {
    fast: true,
    rdapRecord: null,
    dnsDelegation: {
      delegated: false,
      nameservers: [],
      nameserversTruncated: false,
      error: null,
    },
  });

  assert.equal(result.state, 'unknown');
  assert.equal(result.confidence, 'low');
  assert.notEqual(result.state, 'available');
});

test('privacy is tri-state and requires an explicit marker or usable contact evidence', () => {
  assert.equal(isPrivacyProtected(null), null);
  assert.equal(isPrivacyProtected({ handle: null, name: null, org: null, email: null, phone: null }), null);
  assert.equal(isPrivacyProtected({ handle: null, name: 'Redacted for privacy', org: null, email: null, phone: null }), true);
  assert.equal(isPrivacyProtected({ handle: null, name: 'Fixture Registrant', org: null, email: null, phone: null }), false);
});

test('missing current RDAP evidence remains unknown without claiming a retained capability refusal', async () => {
  const result = await availability('example.gt', {
    fast: true,
    rdapRecord: null,
    dnsDelegation: {
      delegated: false,
      nameservers: [],
      nameserversTruncated: false,
      error: null,
    },
  });

  assert.equal(result.state, 'unknown');
  assert.doesNotMatch(stringValue(result.detail), /RDAP was not queried|no IANA-published RDAP service/u);
  assert.notEqual(result.state, 'available');
});

test('deep availability names a registry permission requirement', async () => {
  const result = await availability('example.es', {
    rdapRecord: null,
    whoisChain: [{
      server: 'registry capability policy',
      queryProfile: 'not-issued',
      responseEncoding: 'utf-8',
      error: 'WHOIS collection requires registry permission or source authorization; no socket was opened.',
    }],
    dnsDelegation: {
      delegated: false,
      nameservers: [],
      nameserversTruncated: false,
      error: null,
    },
  });

  assert.equal(result.state, 'unknown');
  assert.match(stringValue(result.detail), /registry permission or source authorisation is required/u);
});

test('later WHOIS hops cannot decide availability after an inconclusive registry response', async () => {
  const root = {
    server: 'whois.iana.org',
    response: 'domain: TEST\nrefer: whois.registry.example\n',
  };
  const registry = { server: 'whois.registry.example', response: '% Registry terms only.\n' };
  const dnsDelegation = { delegated: false, nameservers: [], nameserversTruncated: false, error: null };
  for (const registrarResponse of [
    'No match for EXAMPLE.TEST.\n',
    'Domain Name: EXAMPLE.TEST\nRegistrar: Example Registrar\nName Server: NS1.EXAMPLE.TEST\n',
  ]) {
    const result = await availability('example.test', {
      rdapRecord: null,
      whoisChain: [root, registry, { server: 'whois.registrar.example', response: registrarResponse }],
      dnsDelegation,
    });
    assert.equal(result.state, 'unknown');
    assert.equal(result.confidence, 'low');
    assert.notEqual(result.state, 'available');
  }

  const delegated = await availability('example.test', {
    rdapRecord: null,
    whoisChain: [root, registry, {
      server: 'whois.registrar.example',
      response: 'Domain Name: EXAMPLE.TEST\nRegistrar: Example Registrar\nName Server: NS1.REGISTRAR.EXAMPLE\n',
    }],
    dnsDelegation: {
      delegated: true,
      nameservers: ['ns1.dns.example'],
      nameserversTruncated: false,
      error: null,
    },
  });
  assert.equal(delegated.state, 'registered');
  assert.equal(delegated.source, 'dns');
  assert.deepEqual(delegated.nameservers, ['ns1.dns.example']);
  assert.equal(delegated.registrar, null);
  assert.deepEqual(delegated.statuses, []);
});

test('contradictory registry lines never release a registered name, even with delegation', async () => {
  for (const tail of ['Contact:\n  Not found', 'DNSSEC:\n  No data found', 'Status: free', 'Registered: no']) {
    for (const delegated of [false, true]) {
      const result = await availability('supplier.example', {
        rdapRecord: null,
        whoisChain: [
          { server: 'whois.iana.org', response: 'domain: EXAMPLE\nrefer: whois.registry.example\n' },
          { server: 'whois.registry.example', response:
            'Domain Name: SUPPLIER.EXAMPLE\nRegistrar: Fixture\nCreation Date: 2020-01-01\nName Server: ns.example\n' + tail },
        ],
        dnsDelegation: { delegated, nameservers: delegated ? ['ns.example'] : [], nameserversTruncated: false, error: null },
      });
      assert.equal(result.state, 'unknown', tail);
      assert.equal(result.confidence, 'low');
      assert.match(stringValue(result.detail), /conflict/i);
    }
  }
});

test('a missing contact is not a negative domain answer even if the registry only repeats the query', async () => {
  const result = await availability('supplier.example', {
    rdapRecord: null,
    whoisChain: [
      { server: 'whois.iana.org', response: 'domain: EXAMPLE\nrefer: whois.registry.example\n' },
      { server: 'whois.registry.example', response: 'Domain: supplier.example\nTechnical contact:\n  Not found' },
    ],
  });
  assert.equal(result.state, 'unknown');
});

test('RDAP registration remains authoritative and does not invoke the DNS fallback', async () => {
  let dnsCalls = 0;
  const result = await availability('example.test', {
    fast: true,
    rdapRecord: {
      upstreamStatus: 200,
      rdapServer: 'https://rdap.example/domain/example.test',
      parsed: { statuses: ['active'], nameservers: [], events: [] },
    },
    resolveNs: async () => { dnsCalls += 1; return ['ns1.example']; },
  });

  assert.equal(result.state, 'registered');
  assert.equal(result.confidence, 'high');
  assert.equal(result.source, 'rdap');
  assert.equal(dnsCalls, 0);
});

test('RDAP lifecycle spelling is normalized before availability classification', async () => {
  for (const statuses of [['not pending delete'], ['pending delete', 'pending restore']]) {
    const result = await availability('example.test', {
      fast: true, rdapRecord: { upstreamStatus: 200, parsed: { statuses, nameservers: [] } },
    });
    assert.equal(result.state, 'registered');
  }
  for (const status of ['redemption period', 'Redemption-Period', 'redemptionPeriod', 'pending delete']) {
    const result = await availability('example.test', {
      fast: true,
      rdapRecord: {
        upstreamStatus: 200,
        parsed: { statuses: [status], nameservers: ['ns1.example.test'] },
      },
    });
    assert.equal(result.state, 'expiring', status);
  }
});
