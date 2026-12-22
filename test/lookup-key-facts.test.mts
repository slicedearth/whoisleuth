import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  buildLookupKeyFacts, eligibleLookupDate, lookupKeyFactProvenance, lookupKeyFactValueText, lookupRegistrationCreatedObservations,
} from '../lib/lookup-key-facts.mts';
import { selectRegistrationCreation } from '../packages/evidence/prior-registration.mts';
import { formatTerminalLookup } from '../cli/formatters/terminal.mts';

const saved = JSON.parse(readFileSync(new URL('./fixtures/cli-lookup-v1.json', import.meta.url), 'utf8'));
const byId = (document: unknown) => new Map(buildLookupKeyFacts(document).map((item) => [item.id, item]));

test('key facts follow registry RDAP before WHOIS and keep each value attributed', () => {
  const facts = byId({
    type: 'domain',
    rdap: { fetchedAt: '2026-08-01T00:00:00.000Z', parsed: { registrar: { name: 'Registry Registrar' }, nameservers: ['ns1.example.test', 'ns1.example.test', 'ns2.example.test'] } },
    whois: { parsed: { registrar: 'WHOIS Registrar', createdDate: '2020-01-02T00:00:00Z' } },
    diagnostics: { rdap: { status: 'success' }, whois: { status: 'complete' } },
  });
  assert.equal(facts.get('registration.registrar')?.value, 'Registry Registrar');
  assert.equal(facts.get('registration.registrar')?.source, 'Registry RDAP');
  assert.equal(facts.get('registration.registrar')?.observedAt, '2026-08-01T00:00:00.000Z');
  assert.equal(facts.get('registration.nameservers')?.value, 'ns1.example.test, ns2.example.test');
  // RDAP published no creation date, so the separately attributed WHOIS value is shown as WHOIS.
  assert.equal(facts.get('registration.created')?.value, '2020-01-02T00:00:00Z');
  assert.equal(lookupKeyFactProvenance(facts.get('registration.created')!), 'WHOIS · complete');
});

test('decision values are used only with the attribution of the source they name', () => {
  const lookup = (source: string) => byId({
    type: 'domain',
    rdap: { parsed: {} },
    diagnostics: { rdap: { status: 'success' } },
    availability: { source, registrar: { name: 'Decision Registrar' } },
  });
  assert.equal(lookup('rdap').get('registration.registrar')?.value, 'Decision Registrar');
  assert.equal(lookup('rdap').get('registration.registrar')?.source, 'Registry RDAP');
  assert.equal(lookup('dns').get('registration.registrar')?.value, null);
});

test('missing values keep their source state instead of becoming absence', () => {
  const facts = byId({
    type: 'domain',
    rdap: { parsed: {} },
    diagnostics: { rdap: { status: 'success' } },
    availability: {
      dns: { status: 'partial', complete: false, records: { a: [], aaaa: [] } },
      http: { status: 'error' },
    },
  });
  assert.equal(lookupKeyFactValueText(facts.get('registration.registrar')!), 'None reported');
  assert.equal(lookupKeyFactValueText(facts.get('dns.addresses')!), 'Not reported; source incomplete');
  assert.equal(lookupKeyFactValueText(facts.get('http.final_origin')!), 'Unavailable');
  assert.equal(lookupKeyFactValueText(facts.get('tls.issuer')!), 'Not collected');
  assert.equal(lookupKeyFactProvenance(facts.get('tls.issuer')!), 'TLS');
});

test('key facts bound untrusted values and reduce website URLs to their origin', () => {
  const nameservers = Array.from({ length: 11 }, (_, index) => `ns${index}.example.test`);
  const facts = byId({
    type: 'domain',
    rdap: { parsed: { registrar: { name: 'Example\u0000‮Registrar' }, nameservers } },
    diagnostics: { rdap: { status: 'success' } },
    availability: { http: { status: 'success', finalUrl: 'https://www.example.test/path?token=private', response: { status: 200 } } },
  });
  assert.equal(facts.get('registration.registrar')?.value, 'Example Registrar');
  assert.match(facts.get('registration.nameservers')?.value ?? '', /, ns7\.example\.test \+3 more$/u);
  assert.equal(facts.get('http.final_origin')?.value, 'https://www.example.test');
  assert.equal(facts.get('http.response_status')?.value, '200');
  assert.equal(byId({ type: 'domain', availability: { http: { status: 'success', finalUrl: 'https://user:pass@example.test/' } } })
    .get('http.final_origin')?.value, null);
});

test('the TLS issuer comes from the collector\u2019s distinguished name', () => {
  const facts = byId({ type: 'domain', availability: { tls: { status: 'success', certificate: {
    issuer: { commonNames: ['Example Issuing CA'], organizations: ['Example CA'], organizationalUnits: [], countries: [], localities: [], states: [] },
  } } } });
  assert.equal(facts.get('tls.issuer')?.value, 'Example Issuing CA · Example CA');
});

test('an imprecise date is not a source failure and is never selected for inference', () => {
  for (const [status, partial, expected] of [
    ['complete', false, 'WHOIS · complete · unusable date'],
    ['complete', true, 'WHOIS · complete · incomplete field'],
    ['error', false, 'WHOIS · error'],
  ] as const) {
    const document = { type: 'domain', diagnostics: { whois: { status } },
      whois: { parsed: { createdDate: 'Before Aug-1996', createdDateTruncated: partial } } };
    const dates = lookupRegistrationCreatedObservations(document);
    assert.equal(lookupKeyFactProvenance(dates[0]!), expected);
    assert.equal(selectRegistrationCreation(dates), null);
  }
});

test('registration creation for inference skips values retained from failed or incomplete sources', () => {
  const lookup = (rdapStatus: string, whoisStatus: string) => ({
    type: 'domain',
    rdap: { parsed: { lifecycle: { createdDateIso: '2024-03-01T00:00:00.000Z' } } },
    whois: { parsed: { createdDate: '2019-05-01T00:00:00Z' } },
    diagnostics: { rdap: { status: rdapStatus, complete: rdapStatus === 'success' ? true : false }, whois: { status: whoisStatus } },
  });
  // The displayed key fact still names the failed RDAP value with its state.
  assert.equal(lookupKeyFactProvenance(byId(lookup('error', 'complete')).get('registration.created')!), 'Registry RDAP · error');
  assert.deepEqual(selectRegistrationCreation(lookupRegistrationCreatedObservations(lookup('error', 'complete'))),
    { createdAt: '2019-05-01T00:00:00.000Z', source: 'WHOIS' });
  assert.deepEqual(selectRegistrationCreation(lookupRegistrationCreatedObservations(lookup('success', 'complete'))),
    { createdAt: '2024-03-01T00:00:00.000Z', source: 'Registry RDAP' });
  assert.equal(selectRegistrationCreation(lookupRegistrationCreatedObservations(lookup('error', 'error'))), null);
  assert.deepEqual(lookupRegistrationCreatedObservations({ type: 'ipv4' }), []);
});

test('a saved registry hop can supersede the discovery time, never the capture boundary', () => {
  const discoveryAt = '2026-08-02T00:00:01.000Z';
  const createdDateIso = '2026-08-02T00:00:02.000Z';
  const registryAt = '2026-08-02T00:00:03.000Z';
  const generatedAt = '2026-08-02T00:00:04.000Z';
  const authoritativeHop = 'whois.registry.example';
  const discovery = { server: 'whois.iana.org', queriedAt: discoveryAt };
  const registry = { server: authoritativeHop, queriedAt: registryAt };
  const registrar = { server: 'whois.registrar.example', queriedAt: generatedAt };
  const from = (first: object, second: object, authority = authoritativeHop) => eligibleLookupDate({
    type: 'domain', registrableDomain: 'example.test', generatedAt,
    diagnostics: { whois: { status: 'complete', queriedAt: discoveryAt, authoritativeHop: authority } },
    whois: {
      parsed: { domainName: 'example.test', createdDateIso, authoritativeHop: authority },
      chain: [first, second, registrar],
    },
  }, 'createdDate');
  assert.equal(from(discovery, registry)?.observedAt, registryAt);
  const rooted = authoritativeHop + '.';
  assert.equal(from(discovery, { ...registry, server: rooted }, rooted)?.observedAt, registryAt);
  assert.equal(from(discovery, { ...registry, server: rooted + '.' }, rooted + '.'), undefined);
  assert.equal(from(discovery, registrar), undefined);
  assert.equal(from(discovery, { server: authoritativeHop }), undefined);
  assert.equal(from(discovery, { ...registry, error: 'timeout' }), undefined);
  assert.equal(from(discovery, { ...registry, queriedAt: 'invalid' }), undefined);
  assert.equal(from(discovery, { ...registry, queriedAt: '2026-08-02T00:00:05Z' }), undefined);
  assert.equal(from({ ...discovery, queriedAt: 'invalid' }, registry), undefined);
  assert.equal(from({ ...discovery, queriedAt: generatedAt }, registry), undefined);
});

test('partial RDAP needs intact dates and a matching decision for creation and expiry', () => {
  const domain = 'example.test';
  const fetchedAt = '2026-08-02T00:00:00.000Z';
  const createdDateIso = '2026-07-20T04:00:00.000Z', expiryDateIso = '2027-07-20T04:00:00.000Z';
  const availability = { domain, source: 'rdap', state: 'registered', createdDateIso, expiryDateIso };
  const diagnostics = { rdap: { status: 'partial', httpStatus: 200, fetchedAt }, availability: { status: 'complete' } };
  const compact = { type: 'domain', registrableDomain: domain, observedAt: fetchedAt, diagnostics, availability };
  const updatedDateIso = '2026-07-25T12:00:00.000Z';
  const parsed = { domain, noticesTruncated: true, createdDateIso, expiryDateIso, updatedDateIso };
  const rdap = { upstreamStatus: 200, fetchedAt, parsed };
  const full = { ...compact, rdap };
  for (const fieldsTruncated of [['events'], ['lifecycle']]) {
    const limited = { ...full, rdap: { ...rdap, parsed: { ...parsed, fieldsTruncated } } };
    for (const field of ['createdDate', 'expiryDate', 'updatedDate'] as const) {
      assert.equal(eligibleLookupDate(limited, field), undefined, field);
    }
  }
  for (const sample of [full, compact]) {
    assert.equal(eligibleLookupDate(sample, 'createdDate')?.sourceState, 'partial');
    assert.equal(eligibleLookupDate(sample, 'expiryDate')?.value, expiryDateIso);
    const updated = eligibleLookupDate(sample, 'updatedDate');
    if (sample === full) {
      assert.equal(updated?.value, updatedDateIso);
      assert.equal(updated?.sourceState, 'partial');
      assert.equal(updated?.observedAt, fetchedAt);
    } else {
      assert.equal(updated, undefined);
    }
    assert.equal(selectRegistrationCreation(lookupRegistrationCreatedObservations(sample)), null);
    for (const changes of [
      { complete: false }, { truncated: true }, { httpStatus: 404 }, { fetchedAt: null }, { fetchedAt: 'invalid' },
      { fetchedAt: '2026-08-03T00:00:00Z' }, { httpStatus: null },
    ]) {
      const altered = { ...diagnostics, rdap: { ...diagnostics.rdap, ...changes } };
      assert.equal(eligibleLookupDate({ ...sample, diagnostics: altered }, 'createdDate'), undefined);
      assert.equal(eligibleLookupDate({ ...sample, diagnostics: altered }, 'updatedDate'), undefined);
    }
    for (const changes of [{ domain: 'other.test' }, { source: 'whois' }, { state: 'unknown' }, { createdDateIso: null }]) {
      assert.equal(eligibleLookupDate({ ...sample, availability: { ...availability, ...changes } }, 'createdDate'), undefined);
    }
  }
  for (const changes of [
    { noticesTruncated: false }, { domain: 'other.test' }, { createdDateIso: '2020-01-01T00:00:00Z' }, { createdDateIso: null },
    { eventsTruncated: true }, { serverTruncated: true }, { createdDateTruncated: true }, { fieldsTruncated: ['createdDate'] },
  ]) {
    const changed = { ...rdap, parsed: { ...parsed, ...changes } };
    assert.equal(eligibleLookupDate({ ...full, rdap: changed }, 'createdDate'), undefined);
  }
  for (const changes of [{ fetchedAt: '2026-08-01T00:00:00Z' }, { complete: false }, { truncated: true }]) {
    assert.equal(eligibleLookupDate({ ...full, rdap: { ...rdap, ...changes } }, 'createdDate'), undefined);
    assert.equal(eligibleLookupDate({ ...full, rdap: { ...rdap, ...changes } }, 'updatedDate'), undefined);
  }
  for (const changes of [
    { noticesTruncated: false }, { domain: 'other.test' }, { serverTruncated: true }, { eventsTruncated: true },
    { updatedDateTruncated: true }, { fieldsTruncated: ['updatedDateIso'] }, { updatedDateIso: null },
    { updatedDateIso: '2026-02-30T12:00:00Z' }, { updatedDateIso: '2026-08-02T00:00:01Z' },
    { events: [{ action: 'last changed', date: createdDateIso }] },
  ]) {
    const changed = { ...rdap, parsed: { ...parsed, ...changes } };
    assert.equal(eligibleLookupDate({ ...full, rdap: changed }, 'updatedDate'), undefined);
  }
});

test('registry dates after a failed WHOIS referral require a consistent decision for each field', () => {
  const domain = 'example.test';
  const observedAt = '2026-08-02T00:00:00.000Z';
  const createdDateIso = '2026-07-20T04:00:00.000Z';
  const expiryDateIso = '2027-08-13T04:00:00.000Z';
  const hops = { authoritativeHop: 'whois.registry.example', failedHop: 'whois.registrar.example', conflictingHop: null };
  const diagnostics = { whois: { status: 'partial', queriedAt: observedAt, ...hops }, availability: { status: 'complete' } };
  const availability = { domain, source: 'whois', state: 'registered', createdDateIso, expiryDateIso };
  const compact = { type: 'domain', registrableDomain: domain, observedAt, diagnostics, availability };
  const parsed = { ...hops, domainName: domain, registrationStatus: 'registered', chainStatus: 'partial',
    createdDateIso, expiryDateIso, updatedDate: '2026-07-22' };
  const full = { ...compact, whois: { parsed } };
  const statusOnly = { ...diagnostics, whois: { status: 'partial', queriedAt: observedAt } };
  const rooted = { ...diagnostics.whois, authoritativeHop: hops.authoritativeHop + '.' };
  assert.equal(eligibleLookupDate({ ...compact, diagnostics: { ...diagnostics, whois: rooted } }, 'createdDate')?.value, createdDateIso);
  const repeated = { ...rooted, failedHop: hops.authoritativeHop.toUpperCase() };
  assert.equal(eligibleLookupDate({ ...compact, diagnostics: { ...diagnostics, whois: repeated } }, 'createdDate'), undefined);
  assert.equal(eligibleLookupDate({ ...full, diagnostics: statusOnly }, 'createdDate')?.value, createdDateIso);
  assert.equal(eligibleLookupDate({ ...compact, diagnostics: statusOnly }, 'createdDate'), undefined);
  for (const sample of [full, compact]) {
    const creation = eligibleLookupDate(sample, 'createdDate');
    assert.equal(creation?.value, createdDateIso);
    assert.equal(creation?.sourceState, 'partial');
    assert.equal(eligibleLookupDate(sample, 'expiryDate')?.value, expiryDateIso);
    assert.equal(eligibleLookupDate(sample, 'updatedDate'), undefined);
    assert.equal(selectRegistrationCreation(lookupRegistrationCreatedObservations(sample)), null);
    for (const patch of [
      { failedHop: null }, { failedHop: hops.authoritativeHop }, { authoritativeHop: null },
      { conflictingHop: hops.failedHop }, { truncated: true }, { queriedAt: 'invalid' },
      { queriedAt: '2026-08-03T00:00:00Z' }, { status: 'error' },
    ]) {
      const whois = { ...diagnostics.whois, ...patch };
      assert.equal(eligibleLookupDate({ ...sample, diagnostics: { ...diagnostics, whois } }, 'createdDate'), undefined);
    }
    for (const patch of [
      { source: 'dns' }, { domain: 'other.test' }, { state: 'unknown' }, { createdDateIso: null },
      { createdDate: '2026-07-19' }, { fieldsTruncated: ['createdDate'] },
    ]) {
      assert.equal(eligibleLookupDate({ ...sample, availability: { ...availability, ...patch } }, 'createdDate'), undefined);
    }
  }
  for (const patch of [
    { createdDateIso: '2026-07-21T00:00:00Z' }, { createdDateTruncated: true }, { domainName: 'other.test' },
    { authoritativeHop: 'whois.other.example' }, { registrationStatus: 'inconclusive' }, { conflictingHop: hops.failedHop },
  ]) {
    assert.equal(eligibleLookupDate({ ...full, whois: { parsed: { ...parsed, ...patch } } }, 'createdDate'), undefined);
  }
  const clipped = { ...full, whois: { parsed: { ...parsed, fieldsTruncated: ['createdDate'] } } };
  assert.equal(eligibleLookupDate(clipped, 'createdDate'), undefined);
  assert.equal(eligibleLookupDate(clipped, 'expiryDate')?.value, expiryDateIso);
  for (const registry of [
    { error: 'timeout' }, { server: hops.failedHop }, { queriedAt: '2026-08-03T00:00:00Z' },
  ]) {
    const whois = { parsed, chain: [{ queriedAt: observedAt }, registry] };
    assert.equal(eligibleLookupDate({ ...full, whois }, 'createdDate'), undefined);
  }
});

test('only domain Lookups produce key facts, and the CLI terminal view lists them outside summaries', () => {
  assert.deepEqual(buildLookupKeyFacts({ type: 'ipv4', rdap: { parsed: {} } }), []);
  const standard = formatTerminalLookup(saved);
  assert.match(standard, /^Key facts:\nRegistrar {6}Example Registrar \(Registry RDAP · success\)$/mu);
  assert.match(standard, /^TLS issuer {5}Not collected \(TLS\)$/mu);
  assert.ok(standard.indexOf('Key facts:') < standard.indexOf('Registration:'));
  assert.doesNotMatch(formatTerminalLookup(saved, { detail: 'summary' }), /Key facts:/u);
});
