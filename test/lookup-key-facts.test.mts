import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  buildLookupKeyFacts, eligibleLookupDate, lookupKeyFactProvenance, lookupKeyFactValueText, lookupRegistrationCreatedObservations,
} from '../lib/lookup-key-facts.mts';
import { sourceEligibility } from '../packages/evidence/evidence-eligibility.mts';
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

test('key facts exclude another domain\u2019s publication and show WHOIS when only it names the domain', () => {
  const at = '2026-08-01T00:00:00.000Z';
  const REGISTRY = ['registration.registrar', 'registration.created', 'registration.expires', 'registration.statuses', 'registration.nameservers'];
  const shown = (rdap: object, whois: object | null, status = 'success') => {
    const document = { type: 'domain', query: 'example.test', registrableDomain: 'example.test', generatedAt: at,
      rdap: { fetchedAt: at, parsed: { registrar: { name: 'RDAP Registrar' }, lifecycle: { createdDateIso: '2020-01-01T00:00:00.000Z', expiryDateIso: '2030-01-01T00:00:00.000Z' }, statuses: ['active'], nameservers: ['ns.rdap.example'], ...rdap } },
      whois: whois && { queriedAt: at, parsed: { registrar: 'WHOIS Registrar', createdDateIso: '2021-01-01T00:00:00.000Z', expiryDateIso: '2031-01-01T00:00:00.000Z', statuses: ['ok'], nameservers: ['ns.whois.example'], ...whois } },
      diagnostics: { rdap: { status, fetchedAt: at }, whois: whois ? { status: 'complete', queriedAt: at } : { status: 'skipped' } },
      availability: { domain: 'example.test', state: 'registered', source: 'rdap', registrar: { name: 'RDAP Registrar' }, nameservers: ['ns.rdap.example'], createdDateIso: '2020-01-01T00:00:00.000Z' } };
    const facts = byId(document);
    const terminal = formatTerminalLookup(document).split('Key facts')[1]!.split('Registration\n')[0]!;
    return { facts: REGISTRY.map(id => { const item = facts.get(id)!; return [item.value, lookupKeyFactProvenance(item)]; }), terminal };
  };
  const RDAP = ['RDAP Registrar', '2020-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z', 'active', 'ns.rdap.example'];
  const WHOIS = ['WHOIS Registrar', '2021-01-01T00:00:00.000Z', '2031-01-01T00:00:00.000Z', 'ok', 'ns.whois.example'];
  const from = (values: readonly (string | null)[], source: string) => values.map(value => [value, source]);
  assert.deepEqual(shown({ domain: 'EXAMPLE.TEST.' }, { domainName: 'example.test' }).facts, from(RDAP, 'Registry RDAP · success'));
  for (const domain of ['other.test', undefined]) {
    const { facts, terminal } = shown({ domain }, { domainName: 'example.test' });
    assert.deepEqual(facts, from(WHOIS, 'WHOIS · complete'), String(domain));
    assert.match(terminal, /WHOIS Registrar/u);
    assert.doesNotMatch(terminal, /RDAP Registrar|ns\.rdap\.example/u);
  }
  for (const whois of [null, { domainName: 'third.test' }]) {
    const { facts, terminal } = shown({ domain: 'other.test' }, whois);
    assert.deepEqual(facts, from(RDAP.map(() => null), 'Registry RDAP · success · incomplete field'));
    assert.doesNotMatch(terminal, /RDAP Registrar|ns\.rdap\.example|WHOIS Registrar/u);
  }
  for (const whois of [null, { domainName: 'third.test' }, {}]) {
    assert.deepEqual(shown({}, whois).facts, from(RDAP, 'Registry RDAP · success · incomplete field'));
  }
  // RDAP that WHOIS replaced does not fill in what WHOIS leaves out, even if the decision repeats it.
  for (const domain of ['other.test', undefined]) {
    assert.deepEqual(shown({ domain }, { domainName: 'example.test', registrar: null }).facts, from([null, ...WHOIS.slice(1)], 'WHOIS · complete'));
    const { facts, terminal } = shown({ domain }, { domainName: 'example.test', registrar: null, createdDateIso: null, expiryDateIso: null, statuses: [], nameservers: [] });
    assert.deepEqual(facts, from(WHOIS.map(() => null), 'WHOIS · complete'));
    assert.doesNotMatch(terminal, /RDAP Registrar|ns\.rdap\.example/u);
  }
  // Truncated values stay visible as incomplete, and WHOIS does not replace them.
  assert.deepEqual(shown({ domain: 'example.test', serverTruncated: true }, { domainName: 'example.test' }).facts, from(RDAP, 'Registry RDAP · success · incomplete field'));
  assert.deepEqual(shown({ domain: 'example.test', nameserversTruncated: true }, null).facts.map(([, source]) => source),
    [...Array(4).fill('Registry RDAP · success'), 'Registry RDAP · success · incomplete field']);
  // A failed RDAP query with no publication keeps its own state for a value WHOIS does not have.
  const failed = byId({ type: 'domain', registrableDomain: 'example.test', rdap: { parsed: null }, whois: { parsed: { domainName: 'example.test', registrar: 'WHOIS Registrar' } },
    diagnostics: { rdap: { status: 'error' }, whois: { status: 'complete' } } });
  assert.equal(failed.get('registration.registrar')?.source, 'WHOIS');
  assert.equal(lookupKeyFactProvenance(failed.get('registration.nameservers')!), 'Registry RDAP · error');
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
  assert.equal(facts.get('registration.nameservers')?.value, nameservers.join(', '));
  assert.match(facts.get('registration.nameservers')?.preview ?? '', /, ns7\.example\.test \+3 more$/u);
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

test('terminal key facts count exactly the nameservers omitted within the display budget', () => {
  for (const count of [8, 9, 40, 200]) {
    const nameservers = Array.from({ length: count }, (_, index) => `ns${index}.${'a'.repeat(56)}.example.test`);
    const lookup = { type: 'domain', rdap: { parsed: { nameservers } }, diagnostics: { rdap: { status: 'success' } } };
    const fact = byId(lookup).get('registration.nameservers')!;
    assert.equal(fact.value, nameservers.join(', '));
    const shown = nameservers.slice(0, 3).join(', ') + ' +' + (count - 3) + ' more';
    assert.equal(fact.preview, shown);
    const line = formatTerminalLookup(lookup).split('Key facts:')[1]!.split('\n').find(text => text.startsWith('Nameservers'));
    assert.equal(line?.trim(), 'Nameservers    ' + shown + ' (Registry RDAP · success)');
  }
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

  // The same holds in a Lookup for a known domain, where the publication may name that domain, name none or name another.
  const domain = 'example.test', createdDateIso = '2001-01-01T00:00:00.000Z';
  const lookup = (whois: object, rdap?: object, status = 'complete') => ({
    type: 'domain', registrableDomain: domain, availability: { domain, source: 'rdap', state: 'registered', createdDateIso: null },
    diagnostics: { rdap: { status: rdap ? 'success' : 'error' }, whois: { status } }, rdap: { parsed: rdap ?? null }, whois: { parsed: whois },
  });
  const read = (document: object) => {
    const dates = lookupRegistrationCreatedObservations(document), whois = dates.find(item => item.source === 'WHOIS')!;
    return { shown: [whois.value, lookupKeyFactProvenance(whois), sourceEligibility({ state: whois.sourceState, complete: whois.complete }).eligible, whois.unidentified === true],
      selected: selectRegistrationCreation(dates), eligible: eligibleLookupDate(document, 'createdDate')?.value ?? null };
  };
  const none = { selected: null, eligible: null }, registry = { selected: { createdAt: createdDateIso, source: 'Registry RDAP' }, eligible: createdDateIso };
  const imprecise = 'Before Aug-1996', precise = '1996-08-01T00:00:00.000Z';
  for (const [name, date, status, provenance, unidentified] of [
    [{}, imprecise, 'complete', 'WHOIS · complete · unusable date', false],
    [{ domainName: domain }, imprecise, 'complete', 'WHOIS · complete · unusable date', false],
    // Another domain's publication, a cut-short date and a failed source keep their own reason.
    [{ domainName: 'other.test' }, imprecise, 'complete', 'WHOIS · complete · incomplete field', false],
    [{ createdDateTruncated: true }, imprecise, 'complete', 'WHOIS · complete · incomplete field', false],
    [{}, imprecise, 'error', 'WHOIS · error', false],
    // A precise date from a publication that names no domain is limited by its scope, not by its form.
    [{}, precise, 'complete', 'WHOIS · complete · incomplete field', true],
  ] as const) {
    const whois = { ...name, createdDate: date }, shown = [date, provenance, false, unidentified], label = JSON.stringify([whois, status]);
    assert.deepEqual(read(lookup(whois, undefined, status)), { shown, ...none }, label);
    // It never takes the place of a usable date from a publication that names the domain.
    assert.deepEqual(read(lookup(whois, { domain, createdDateIso }, status)), { shown, ...registry }, label);
  }
  assert.deepEqual(read(lookup({ domainName: domain, createdDate: precise })), { shown: [precise, 'WHOIS · complete', true, false],
    selected: { createdAt: precise, source: 'WHOIS' }, eligible: precise });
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

// Outcomes that an answer can record beside dates that are otherwise intact, on the answer or in its content.
const CONTRADICTIONS: readonly (readonly [answer: object, publication: object])[] = [
  [{ error: 'The source did not answer.' }, {}], [{ status: 'error' }, {}], [{ status: 'not_found' }, {}], [{ httpStatus: 404 }, {}],
  [{ status: 'partial', error: 'The source did not answer.' }, {}],
  [{}, { registrationStatus: 'inconclusive' }], [{}, { registrationStatus: 'registered', notFound: true }], [{}, { registrationStatus: 'not_found' }],
];
const DATE_FIELDS = ['createdDate', 'expiryDate', 'updatedDate'] as const;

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

test('a partial diagnostic does not hide an RDAP answer that contradicts its own dates', () => {
  const domain = 'example.test', fetchedAt = '2026-08-02T00:00:00.000Z', later = '2026-08-02T00:00:01.000Z';
  const dates = { createdDateIso: '2026-07-20T04:00:00.000Z', expiryDateIso: '2027-07-20T04:00:00.000Z', updatedDateIso: '2026-07-25T12:00:00.000Z' };
  const lookup = (status: string, answer: object = {}, publication: object = {}, whois: object = {}) => ({
    type: 'domain', registrableDomain: domain, generatedAt: later,
    availability: { domain, source: 'rdap', state: 'registered', createdDateIso: dates.createdDateIso, expiryDateIso: dates.expiryDateIso },
    diagnostics: { rdap: { status, httpStatus: 200, fetchedAt }, availability: { status: 'complete' }, ...('whois' in whois ? { whois: { status: 'complete', queriedAt: fetchedAt } } : {}) },
    rdap: { upstreamStatus: 200, fetchedAt, ...answer, parsed: { domain, noticesTruncated: true, ...dates, ...publication } }, ...whois,
  });
  const read = (document: object) => DATE_FIELDS.map(field => eligibleLookupDate(document, field)?.value ?? null);
  const intact = Object.values(dates), directory = ['2020-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z', '2024-01-01T00:00:00.000Z'];
  const whois = { whois: { parsed: { domainName: domain, registrationStatus: 'registered', chainStatus: 'complete',
    createdDateIso: directory[0], expiryDateIso: directory[1], updatedDateIso: directory[2] } } };
  for (const status of ['partial', 'success']) {
    assert.deepEqual(read(lookup(status)), intact, status);
    assert.deepEqual(read(lookup(status, {}, { registrationStatus: 'registered', notFound: false })), intact, status);
    for (const [answer, publication] of CONTRADICTIONS) {
      const label = JSON.stringify([status, answer, publication]);
      assert.deepEqual(read(lookup(status, answer, publication)), [null, null, null], label);
      assert.deepEqual(read(lookup(status, answer, publication, whois)), directory, label);
    }
  }
  assert.deepEqual(read(lookup('partial', { status: 'partial' })), intact);
  // The key fact still shows what the source stated, with its incomplete state.
  const shown = buildLookupKeyFacts(lookup('partial', { error: 'The source did not answer.' })).find(item => item.id === 'registration.created');
  assert.deepEqual([shown?.value, shown?.sourceState], [dates.createdDateIso, 'partial']);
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
  // A failed referral does not excuse a source that is marked incomplete or truncated. Compact results record that only on the diagnostic.
  for (const [limit, recovered] of [[{ complete: false }, false], [{ truncated: true }, false], [{ complete: true, truncated: false }, true]] as const) {
    const limited = { ...diagnostics, whois: { ...diagnostics.whois, ...limit } };
    for (const [placement, sample] of [
      ['full diagnostic', { ...full, diagnostics: limited }], ['full answer', { ...full, whois: { ...limit, parsed } }], ['compact diagnostic', { ...compact, diagnostics: limited }],
    ] as const) {
      assert.deepEqual((['createdDate', 'expiryDate'] as const).map(field => eligibleLookupDate(sample, field)?.value),
        recovered ? [createdDateIso, expiryDateIso] : [undefined, undefined], JSON.stringify([placement, limit]));
    }
  }
  // The failed referral explains the partial chain, not a failure or a result that the registry's own answer records.
  for (const [answer, publication] of CONTRADICTIONS) {
    const contradicted = { ...full, whois: { ...answer, parsed: { ...parsed, ...publication } } };
    for (const field of DATE_FIELDS) assert.equal(eligibleLookupDate(contradicted, field), undefined, JSON.stringify([field, answer, publication]));
  }
  assert.equal(eligibleLookupDate({ ...full, whois: { status: 'partial', parsed: { ...parsed, notFound: false } } }, 'createdDate')?.value, createdDateIso);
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
