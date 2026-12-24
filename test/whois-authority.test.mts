// Covers lib/whois.mts's authority-aware chain analysis - the decision of
// whether a domain is genuinely unregistered. The bug this replaces was a
// global "any hop's text contained 'no match'" boolean, which turned every
// flaky registrar referral (a timeout, a rate-limit notice, or a misbehaving
// "no match") into a false "available" verdict even when the registry hop
// clearly showed the domain registered. Fixtures model the IANA -> registry
// -> registrar referral shape.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { analyzeWhoisChainAuthority, parseWhoisChain } from '../lib/whois.mts';
import { requiredValue } from './value-assertions.mts';
import { whoisCollectionStatus } from '../lib/whois-authority.mts';
import { MAX_WHOIS_BYTES } from '../lib/whois-transport.mts';
import { resolveRegistrarIanaId } from '../lib/registrar-standing-contract.mts';
import { resolveDomainRegistration } from '../lib/domain-registration.mts';
import { networkFeaturePolicy } from '../lib/feature-policy.mts';
import { computeRiskScore } from '../packages/analysis/risk-scoring.mts';

const IANA = 'whois.iana.org';
const REGISTRY = 'whois.verisign-grs.com';
const REGISTRAR = 'whois.exampleregistrar.com';

// IANA root hop: describes the TLD delegation, refers on to the registry.
const ianaHop = { server: IANA, response: 'domain: COM\norganisation: VeriSign Global Registry Services\nrefer: whois.verisign-grs.com\n' };

const registryPositive = {
  server: REGISTRY,
  response: [
    'Domain Name: EXAMPLE.COM',
    'Registrar: Example Registrar, LLC',
    'Registrar WHOIS Server: whois.exampleregistrar.com',
    'Creation Date: 1995-08-14T04:00:00Z',
    'Registry Expiry Date: 2026-08-13T04:00:00Z',
    'Name Server: NS1.EXAMPLE.COM',
    'Name Server: NS2.EXAMPLE.COM',
  ].join('\n'),
};

const registrarThick = {
  server: REGISTRAR,
  response: [
    'Domain Name: EXAMPLE.COM',
    'Registrar: Example Registrar, LLC',
    'Registrant Name: Jane Roe',
    'Registrant Email: jane@example.com',
  ].join('\n'),
};

const registryNoMatch = { server: REGISTRY, response: 'No match for "NX-UNREGISTERED-9f2b.COM".\n' };
const registrarNoMatch = { server: REGISTRAR, response: 'No match for EXAMPLE.COM.\n' };
const registrarError = { server: REGISTRAR, error: 'connect ETIMEDOUT' };
const registrarRateLimited = { server: REGISTRAR, response: 'WHOIS LIMIT EXCEEDED - please try again later.\n' };

describe('analyzeWhoisChainAuthority', () => {
  test('failed replies qualify the chain but never contribute registration fields', async () => {
    const body = [
      'Domain Name: EXAMPLE.COM',
      'Domain Status: pendingDelete',
      'Name Server: ns.unconfirmed.example',
      'Registrant Email: unconfirmed@example.test',
      'Registrar IANA ID: 1234',
    ].join('\n');
    const registry = parseWhoisChain([ianaHop, registryPositive], 'example.com');
    for (const hop of [
      { ...registrarError, response: body },
      { ...registrarRateLimited, response: registrarRateLimited.response + body },
      { ...registrarRateLimited, response: body + '\n' + registrarRateLimited.response },
    ]) {
      const whoisChain = [ianaHop, registryPositive, hop];
      const parsed = parseWhoisChain(whoisChain, 'example.com');
      assert.deepEqual(parsed, { ...registry, chainStatus: 'partial', failedHop: REGISTRAR });
      const { registration } = await resolveDomainRegistration('example.com', {
        rdapRecord: null, dnsDelegation: null, whoisChain,
      }, networkFeaturePolicy());
      assert.ok('nameservers' in registration);
      assert.deepEqual(registration.nameservers, registry.nameservers);
      assert.deepEqual(registration.statuses, registry.statuses);
    }
  });

  test('a failed referral cannot erase registry dates or manufacture a risk change', async t => {
    const queriedAt = '2026-08-02T00:00:00.000Z';
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(queriedAt) });
    const reply = registryPositive.response.replace('1995-08-14', '2026-07-20').replace('2026-08-13', '2027-08-13');
    const domain = 'example.com';
    async function review(last: { server: string; error?: string; response?: string }, response = reply, at = queriedAt) {
      const whoisChain = [{ ...ianaHop, queriedAt }, { server: REGISTRY, response, queriedAt: at }, { ...last, queriedAt }];
      const { registration } = await resolveDomainRegistration(domain, {
        rdapRecord: null, dnsDelegation: null, whoisChain,
      }, networkFeaturePolicy());
      assert.ok('createdDate' in registration, 'the registry established registration');
      return {
        status: parseWhoisChain(whoisChain, domain).chainStatus,
        dates: [registration.createdDate, registration.expiryDate, registration.domainAgeDays],
        risk: computeRiskScore({ ...registration, faviconMatch: true, hasPasswordField: true }),
      };
    }
    const complete = await review(registrarThick);
    assert.equal(complete.status, 'complete');
    assert.equal(complete.dates[2], 12);
    assert.ok(complete.dates[1]);
    for (const failure of [registrarError, registrarRateLimited]) {
      assert.deepEqual(await review(failure), { ...complete, status: 'partial' });
    }
    assert.deepEqual((await review(registrarNoMatch)).dates, [null, null, null]);
    assert.deepEqual((await review(registrarError, reply, '2026-08-03T00:00:00Z')).dates, [null, null, null]);
    const noDates = reply.split('\n').filter(line => !line.includes('Date:')).join('\n');
    assert.deepEqual((await review({ ...registrarError, response: reply }, noDates)).dates, [null, null, null]);
  });

  test('requires affirmative target-bound discovery before reporting no WHOIS service', () => {
    const record = 'domain: TEST\norganisation: Example Registry\nwhois: \nstatus: ACTIVE\nsource: IANA\n';
    const hop = { server: IANA, response: record };
    assert.equal(whoisCollectionStatus([hop], 'login.example.test'), 'unsupported');
    assert.equal(whoisCollectionStatus([{ ...hop, response: record.replaceAll('\n', '\r\n') }], 'EXAMPLE.TEST.'), 'unsupported');
    const inconclusive = [
      '', ' \n\t', 'No referral', 'Query rate limit exceeded.', 'Service temporarily unavailable.',
      'No match for example.test.', 'Unrecognised discovery response.',
      record.replace('TEST', 'OTHER'), record.replace('source: IANA\n', ''),
      record.replace('whois: \n', ''), record.replace('organisation: Example Registry', 'organisation: '),
      record.replace('status: ACTIVE', 'status: unknown'),
      `${record}domain: TEST\n`, `${record}source: IANA\n`, `${record}whois: \n`,
      `${record}refer: whois.registry.example\n`, `${record}ReferralServer: malformed\n`,
      `${record}whois = whois.registry.example\n`, record.replace('whois: \n', 'whois:\n registry.example\n'),
      `${record}Service temporarily unavailable.\n`, `${record}\u0000`,
      `${record}${' '.repeat(MAX_WHOIS_BYTES)}\nwhois: whois.registry.example\n`,
      `${record}${'\r\n'.repeat(MAX_WHOIS_BYTES / 2)}whois: whois.registry.example\n`,
    ];
    for (const response of inconclusive) {
      const chain = [{ ...hop, response }];
      assert.equal(whoisCollectionStatus(chain, 'example.test'), 'partial', response.slice(0, 160));
      assert.equal(analyzeWhoisChainAuthority(chain, 'example.test').registrationStatus, 'inconclusive');
    }
    assert.equal(whoisCollectionStatus([hop]), 'partial', 'Unknown target cannot establish applicable discovery.');
    assert.equal(whoisCollectionStatus([{ ...hop, server: 'whois.other.example' }], 'example.test'), 'partial');
    assert.equal(whoisCollectionStatus([{ server: IANA }], 'example.test'), 'partial');
    assert.equal(whoisCollectionStatus([null, hop], 'example.test'), 'partial', 'Dropped malformed hops cannot prove a complete response.');
  });

  test('recognises only an explicit not-issued policy hop and preserves historical failures', () => {
    const policy = { server: 'registry capability policy', queryProfile: 'not-issued', status: 'unsupported' };
    assert.equal(whoisCollectionStatus([policy]), 'unsupported');
    assert.equal(whoisCollectionStatus([{ ...policy, status: 'skipped' }]), 'skipped');
    for (const invalid of [
      { ...policy, status: 'invented' }, { ...policy, queryProfile: 'domain' },
      { ...policy, error: 'Fixture failure' }, { ...policy, response: 'Domain Name: EXAMPLE.TEST' },
      { ...policy, queriedAt: '2026-07-01T00:00:00Z' }, { ...policy, address: '192.0.2.1' },
      { server: policy.server, queryProfile: policy.queryProfile, error: 'Historical no-service error' },
    ]) assert.equal(whoisCollectionStatus([invalid]), 'error');
    assert.equal(whoisCollectionStatus([policy, registryPositive]), 'error');
  });
  test('binds echoed positive and negative registry objects to the requested domain', () => {
    const root = { ...ianaHop, response: ianaHop.response.replace('COM', 'TEST') };
    for (const response of [
      'Domain Name: OTHER.TEST\nRegistrar: Example Registrar',
      'Domain Name: example.test/path\nRegistrar: Example Registrar',
      'Domain Name: example.test?query\nRegistrar: Example Registrar',
      'No match for "other.test".',
      'Domain name:\n    other.test\nRelevant dates:\n    Registered: 2020-01-01\nRegistration status:\n    Registered',
      '[Domain Name] OTHER.TEST\n[Registrant] Example',
      'Domain Name: EXAMPLE.TEST\nDomain Name: OTHER.TEST\nRegistrar: Example',
    ]) {
      const chain = [root, { server: REGISTRY, response }];
      assert.equal(analyzeWhoisChainAuthority(chain, 'example.test').registrationStatus, 'inconclusive', response);
      assert.equal(analyzeWhoisChainAuthority(chain, 'example.test').notFound, false);
      assert.equal(parseWhoisChain(chain, 'example.test').registrar, undefined);
    }
    for (const response of ['No match for "EXAMPLE.TEST".', 'Domain Name: example.test\nStatus: available', 'No data found']) {
      assert.equal(analyzeWhoisChainAuthority([root, { server: REGISTRY, response }], 'example.test').registrationStatus, 'not_found', response);
      assert.equal(analyzeWhoisChainAuthority([ianaHop, { server: REGISTRY, response }], 'example.test').registrationStatus, 'inconclusive');
    }
    const idn = [root, { server: REGISTRY, response: 'Domain Name: bücher.test (xn--bcher-kva.test)\nRegistrar: Example' }];
    assert.equal(analyzeWhoisChainAuthority(idn, 'XN--BCHER-KVA.TEST.').registrationStatus, 'registered');
  });

  test('a negative line cannot override alternate publication fields', () => {
    for (const detail of ['Registrar IANA ID: 1234', 'Expiry Date: 2028-01-01', 'paid-till: 2028-01-01']) {
      const registry = { server: REGISTRY, response: ['Domain Name: example.com', detail, 'No data found'].join('\n') };
      const parsed = parseWhoisChain([ianaHop, registry], 'example.com');
      assert.equal(parsed.registrationStatus, 'inconclusive');
      assert.equal(parsed.conflictingHop, REGISTRY);
    }
  });

  test('only the registry supplies lifecycle dates and statuses at the registry observation time', async () => {
    const registry = { server: REGISTRY, response: 'Domain Name: example.com' };
    const referral = { server: REGISTRAR, response: 'Domain Name: example.com\nDomain Status: pendingDelete\nExpiry Date: 2029-01-01' };
    const whoisChain = [ianaHop, registry, referral].map((hop, index) => ({
      ...hop, queriedAt: new Date(Date.UTC(2026, 4, 1, 0, 0, index)).toISOString(),
    }));
    const parsed = parseWhoisChain(whoisChain, 'example.com');
    assert.equal(parsed.expiryDateIso, null);
    assert.deepEqual(parsed.statuses, []);
    const result = await resolveDomainRegistration('example.com', {
      rdapRecord: null, whoisChain, dnsDelegation: null,
    }, networkFeaturePolicy({}));
    assert.equal(result.registration.state, 'registered');
    assert.equal(Reflect.get(result.registration, 'expiresInDays'), null);
    assert.equal(parseWhoisChain([ianaHop, registry, { server: REGISTRAR, response: 'Domain Name: other.test' }], 'example.com').chainStatus, 'partial');
  });

  test('thin registry + registrar chain reads as registered', () => {
    const a = analyzeWhoisChainAuthority([ianaHop, registryPositive, registrarThick]);
    assert.equal(a.notFound, false);
    assert.equal(a.authoritativeHop, REGISTRY);
    assert.equal(a.failedHop, null);
    assert.equal(a.chainStatus, 'complete');
  });

  test('a failed registrar referral does not override positive registry evidence', () => {
    const a = analyzeWhoisChainAuthority([ianaHop, registryPositive, registrarError]);
    assert.equal(a.notFound, false);
    assert.equal(a.authoritativeHop, REGISTRY);
    assert.equal(a.failedHop, REGISTRAR);
    assert.equal(a.chainStatus, 'partial');
  });

  test('a contradictory registrar "no match" does not override the registry', () => {
    const a = analyzeWhoisChainAuthority([ianaHop, registryPositive, registrarNoMatch]);
    assert.equal(a.notFound, false); // positive registry evidence wins
    assert.equal(a.authoritativeHop, REGISTRY);
    assert.equal(a.conflictingHop, REGISTRAR);
    assert.equal(a.chainStatus, 'partial');
  });

  test('a rate-limited registrar hop is not read as "available"', () => {
    const a = analyzeWhoisChainAuthority([ianaHop, registryPositive, registrarRateLimited]);
    assert.equal(a.notFound, false);
    assert.equal(a.failedHop, REGISTRAR);
    assert.equal(a.chainStatus, 'partial');
  });

  test('a genuinely unregistered domain (registry no-match) is reported not-found', () => {
    const a = analyzeWhoisChainAuthority([ianaHop, registryNoMatch]);
    assert.equal(a.notFound, true);
    assert.equal(a.notFoundSource, REGISTRY);
    assert.equal(a.chainStatus, 'complete');
  });

  test('a rate-limited registry with no positive evidence is inconclusive, not available', () => {
    const a = analyzeWhoisChainAuthority([ianaHop, { server: REGISTRY, response: 'Query rate limit exceeded. Try again later.' }]);
    assert.equal(a.notFound, false); // must NOT claim available on a throttle
    assert.equal(a.failedHop, REGISTRY);
    assert.equal(a.chainStatus, 'partial');
  });

  test('an inconclusive registry cannot delegate the existence decision to a registrar', () => {
    const registryInconclusive = { server: REGISTRY, response: '% Registry terms and conditions only.\n' };
    for (const later of [registrarNoMatch, registrarThick]) {
      const authority = analyzeWhoisChainAuthority([ianaHop, registryInconclusive, later]);
      assert.equal(authority.registrationStatus, 'inconclusive');
      assert.equal(authority.authoritativeHop, null);
      assert.equal(authority.notFound, false);
      assert.equal(authority.chainStatus, 'partial');
    }
  });

  test('a malformed or mismatched root referral fails closed', () => {
    for (const chain of [
      [registryPositive, registrarNoMatch],
      [{ ...ianaHop, response: 'domain: COM\nrefer: whois.other-registry.example\n' }, registryPositive],
      [ianaHop, { ...registryPositive, server: 'whois.other-registry.example' }],
    ]) {
      const authority = analyzeWhoisChainAuthority(chain);
      assert.equal(authority.registrationStatus, 'inconclusive');
      assert.equal(authority.authoritativeHop, null);
      assert.equal(authority.notFound, false);
    }
  });

  test('the IANA root hop alone never determines existence', () => {
    const a = analyzeWhoisChainAuthority([ianaHop]);
    assert.equal(a.notFound, false);
    assert.equal(a.authoritativeHop, null);
  });

  test('root referral + registry positive (no registrar hop) reads as registered', () => {
    const a = analyzeWhoisChainAuthority([ianaHop, registryPositive]);
    assert.equal(a.notFound, false);
    assert.equal(a.authoritativeHop, REGISTRY);
    assert.equal(a.chainStatus, 'complete');
  });

  test('an echoed domain followed by Status: available is authoritative not-found', () => {
    const hop = { server: REGISTRY, response: 'Domain Name: FREE-NAME.COM\nStatus: available\n' };
    const a = analyzeWhoisChainAuthority([ianaHop, hop]);
    assert.equal(a.registrationStatus, 'not_found');
    assert.equal(a.notFound, true);
    assert.equal(a.authoritativeHop, REGISTRY);
  });

  test('Registered: no is negative even when the response echoes the domain', () => {
    const hop = { server: REGISTRY, response: 'Domain Name: FREE-NAME.COM\nRegistered: no\n' };
    const a = analyzeWhoisChainAuthority([ianaHop, hop]);
    assert.equal(a.registrationStatus, 'not_found');
    assert.equal(a.notFound, true);
    const parsed = parseWhoisChain([ianaHop, hop]);
    assert.equal(parsed.createdDate, undefined);
  });

  test('terse registry negatives require their complete documented line shape', () => {
    const prose = {
      server: REGISTRY,
      response: [
        'Domain Name: EXAMPLE.COM',
        'Registrar: Example Registrar',
        'The registry search is free for technical use.',
        '% Diagnostics: nothing found in the secondary cache.',
        'The domain has not been registered with the newsletter service.',
        'Note: El dominio no se encuentra registrado en NIC Argentina.',
      ].join('\n'),
    };
    const a = analyzeWhoisChainAuthority([ianaHop, prose]);
    assert.equal(a.registrationStatus, 'registered');
    assert.equal(a.notFound, false);
  });

  test('incidental negative phrases cannot override positive registry fields', () => {
    for (const notice of [
      'NOTICE: supplementary contact data not found in this response.',
      'NOTICE: the billing object is not registered with this service.',
      'NOTICE: no match for the optional registrar reference was returned.',
      'NOTICE: no entries found in the secondary contact cache.',
    ]) {
      const a = analyzeWhoisChainAuthority([ianaHop, {
        server: REGISTRY,
        response: `${registryPositive.response}\n${notice}\n`,
      }]);
      assert.equal(a.registrationStatus, 'registered', notice);
      assert.equal(a.notFound, false, notice);
    }
  });

  test('query-frequency policy footers are not evidence of a refused response', () => {
    for (const footer of [
      'Please wait 60 seconds between queries.',
      'Rate limit: this service permits 100 queries per day.',
      'If the service is busy, try again later.',
    ]) {
      const authority = analyzeWhoisChainAuthority([ianaHop, {
        ...registryPositive, response: `${registryPositive.response}\n${footer}`,
      }]);
      assert.equal(authority.registrationStatus, 'registered', footer);
      assert.equal(authority.chainStatus, 'complete', footer);
      assert.equal(authority.failedHop, null, footer);
      const policyOnly = analyzeWhoisChainAuthority([ianaHop, { server: REGISTRY, response: footer }]);
      assert.equal(policyOnly.registrationStatus, 'inconclusive', footer);
    }
  });

  test('explicit refusals remain incomplete even after positive registry fields', () => {
    for (const refusal of [
      'Rate limit exceeded. Please retry later.',
      'Query limit reached.',
      'Service temporarily unavailable.',
      'Please wait 60 seconds and try again.',
      'Try again later.',
    ]) {
      const authority = analyzeWhoisChainAuthority([ianaHop, {
        ...registryPositive, response: `${registryPositive.response}\n${refusal}`,
      }]);
      assert.equal(authority.registrationStatus, 'inconclusive', refusal);
      assert.equal(authority.failedHop, REGISTRY, refusal);
      assert.equal(authority.chainStatus, 'partial', refusal);
    }
  });

  test('the first authoritative decision wins over a contradictory later hop', () => {
    const a = analyzeWhoisChainAuthority([ianaHop, registryNoMatch, registrarThick]);
    assert.equal(a.registrationStatus, 'not_found');
    assert.equal(a.notFound, true);
    assert.equal(a.authoritativeHop, REGISTRY);
    assert.equal(a.conflictingHop, REGISTRAR);
    assert.equal(a.chainStatus, 'partial');
  });

  test('a domain-only authoritative response is registered, not inconclusive', () => {
    const hop = { server: REGISTRY, response: 'Domain Name: MINIMAL-RECORD.COM\n' };
    const a = analyzeWhoisChainAuthority([ianaHop, hop]);
    assert.equal(a.registrationStatus, 'registered');
    assert.equal(a.notFound, false);
  });

  test('a rate-limit response that echoes Domain Name remains inconclusive', () => {
    const hop = { server: REGISTRY, response: 'Domain Name: EXAMPLE.COM\nQuery limit exceeded. Try again later.\n' };
    const a = analyzeWhoisChainAuthority([ianaHop, hop]);
    assert.equal(a.registrationStatus, 'inconclusive');
    assert.equal(a.notFound, false);
    assert.equal(a.failedHop, REGISTRY);
  });
});

describe('parseWhoisChain wires the authority result through', () => {
  test('retains a longer published registrar ID only for display and rejects competing values', () => {
    const parse = (...ids: string[]) => parseWhoisChain([ianaHop, {
      server: REGISTRY, response: ['Domain Name: example.test', ...ids.map(id => 'Registrar IANA ID: ' + id)].join('\n'),
    }]);
    const raw = '900000002';
    const repeated = parse(raw, raw);
    assert.equal(repeated.registrarIanaId, raw);
    assert.equal(resolveRegistrarIanaId(repeated), null);
    for (const ids of [[raw, '2'], ['2', raw], ['1'.repeat(301)]]) {
      const conflicting = parse(...ids);
      assert.equal(conflicting.registrarIanaId, undefined);
      assert.ok(conflicting.fieldsTruncated.includes('registrarIanaId'));
    }
  });

  test('normalizes malformed imported hops before authority analysis', () => {
    const parsed = parseWhoisChain([
      null,
      { response: 'Domain Name: UNATTRIBUTED.EXAMPLE' },
      ianaHop,
      registryPositive,
      ...Array.from({ length: 10 }, (_, index) => ({
        server: `extra-${index}.example`,
        response: 'No match for domain extra.example.',
      })),
    ]);

    assert.equal(parsed.registrationStatus, 'registered');
    assert.equal(parsed.authoritativeHop, REGISTRY);
    assert.equal(parsed.notFound, false);
  });

  test('positive registry + "no match" registrar: notFound stays false and fields populate', () => {
    const parsed = parseWhoisChain([ianaHop, registryPositive, registrarNoMatch]);
    assert.equal(parsed.notFound, false);
    assert.equal(parsed.chainStatus, 'partial');
    assert.equal(parsed.conflictingHop, 'whois.exampleregistrar.com');
    assert.ok(parsed.nameservers.length >= 1);
    assert.match(requiredValue(parsed.registrar), /Example Registrar/);
  });

  test('registry no-match: notFound true with the source hop', () => {
    const parsed = parseWhoisChain([ianaHop, registryNoMatch]);
    assert.equal(parsed.notFound, true);
    assert.equal(parsed.notFoundSource, REGISTRY);
  });

  test('preserves registry and registrar identifiers, endpoint, reseller, and registrar expiration label', () => {
    const parsed = parseWhoisChain([
      ianaHop,
      {
        server: REGISTRY,
        response: [
          'Domain Name: EXAMPLE.COM',
          'Registry Domain ID: 12345_DOMAIN_COM-VRSN',
          'Registrar: Example Registrar, LLC',
          'Registrar IANA ID: 9999',
          'Registrar WHOIS Server: whois.exampleregistrar.com',
          'Registrar URL: https://registrar.example',
          'Reseller: Example Reseller',
          'Registrar Registration Expiration Date: 2028-04-03T00:00:00Z',
        ].join('\n'),
      },
    ]);
    assert.equal(parsed.registryDomainId, '12345_DOMAIN_COM-VRSN');
    assert.equal(parsed.registrarIanaId, '9999');
    assert.equal(parsed.registrarWhoisServer, 'whois.exampleregistrar.com');
    assert.equal(parsed.reseller, 'Example Reseller');
    assert.equal(parsed.expiryDate, '2028-04-03T00:00:00Z');
  });
});
