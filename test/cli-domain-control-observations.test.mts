import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA,
  CLI_DOMAIN_CONTROL_REVIEW_VERSION,
  buildCliDomainControlReview,
  domainControlObservationFromSavedLookup,
  formatCliDomainControlReview,
} from '../cli/domain-control-observations.mts';
import { runCli } from '../cli/runner.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { buildCliLookupDocument, parseSavedLookupDocument } from '../cli/saved-lookup.mts';
import { classifyQuery } from '../lib/classify.mts';
import { buildDomainControlFlightRecorder, DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA, DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION } from '../lib/domain-control-flight-recorder.mts';
import { MAX_BOUNDED_JSON_DEPTH } from '../lib/bounded-json.mts';
import {
  DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA,
  buildDomainControlManifest,
} from '../lib/domain-control-manifest.mts';

const observedAt = '2026-08-05T01:02:03.000Z';

function lookup(domain = 'example.test', generatedAt = observedAt) {
  return {
    schema: 'whoisleuth.cli.lookup', version: 1, generatedAt, mode: 'deep', type: 'domain', query: domain, registrableDomain: domain,
    diagnostics: { rdap: { status: 'success', observedAt: generatedAt }, whois: { status: 'partial', observedAt: generatedAt } },
    rdap: { parsed: { domain, registrar: { name: 'Example Registrar' }, statuses: ['clientTransferProhibited'], dnssec: 'signed', nameservers: ['ns1.example.test'] } },
    whois: { parsed: { nameservers: ['ns1.example.test'] } },
    availability: {
      dns: {
        status: 'success', observedAt: generatedAt,
        records: { ns: ['ns1.example.test'], mx: [{ priority: 10, exchange: 'mail.example.test' }], caa: [{ critical: 0, tag: 'issue', value: 'ca.example' }] },
        delegation: { status: 'success', observedAt: generatedAt, records: { ds: [{ keyTag: 12345, algorithm: 13, digestType: 2, digest: 'ABCDEF' }] } },
      },
      tls: { status: 'success', observedAt: generatedAt, certificate: { fingerprintSha256: 'a'.repeat(64), issuer: { commonNames: ['Example Issuer'] }, publicKey: { fingerprintSha256: 'b'.repeat(64) } } },
      http: { status: 'success', observedAt: generatedAt, finalOrigin: 'https://example.test' },
      pageIdentity: { status: 'success', observedAt: generatedAt, bodySha256: 'c'.repeat(64), title: 'Example account centre' },
    },
  };
}

function manifest() {
  return buildDomainControlManifest({
    schema: DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA,
    version: 1,
    expiresAt: '2026-09-05T01:02:03.000Z',
    entries: [{
      domain: 'example.test', nameservers: ['ns1.example.test'], ds: ['12345 13 2 abcdef'], mx: ['10 mail.example.test'],
      caa: ['0 issue ca.example'], tlsIssuer: 'Example Issuer', tlsSpkiSha256: 'b'.repeat(64), registrarLock: 'required', renewalReviewAt: null, note: null,
    }],
  }, observedAt);
}

function savedHostnameLookup(hostname: string, source = lookup()) {
  return parseSavedLookupDocument(JSON.stringify(buildCliLookupDocument(hostname, classifyQuery(hostname), {
    ...source,
    availability: { ...source.availability, domain: source.registrableDomain, observationHostname: hostname,
      dns: { ...source.availability.dns, delegation: { ...source.availability.dns.delegation, domain: source.registrableDomain } } },
  }, source.generatedAt, 'deep')));
}

describe('CLI domain-control observations', () => {
  test('keeps child services separate while retaining parent registration and explicitly scoped delegation', () => {
    const child = savedHostnameLookup('login.example.test');
    const report = buildCliDomainControlReview(JSON.stringify({
      schema: CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA, version: CLI_DOMAIN_CONTROL_REVIEW_VERSION,
      manifest: manifest(), lookups: [child],
    }), observedAt);
    const comparisons = report.review.domains[0]!.comparisons;
    assert.equal(comparisons.find(item => item.field === 'nameservers')?.state, 'aligned');
    assert.equal(comparisons.find(item => item.field === 'registrarLock')?.state, 'aligned');
    assert.equal(comparisons.find(item => item.field === 'ds')?.state, 'aligned');
    for (const field of ['mx', 'caa', 'tlsIssuer', 'tlsSpkiSha256']) {
      assert.equal(comparisons.find(item => item.field === field)?.state, 'unavailable', field);
    }
    assert.equal(report.review.state, 'partial');
    const parent = domainControlObservationFromSavedLookup(child);
    assert.equal(parent.domain, 'example.test');
    assert.deepEqual(parent.fields.find(item => item.id === 'registry_nameservers')?.values, ['ns1.example.test']);
    assert.equal(parent.fields.some(item => ['mail_exchangers', 'tls_certificate', 'http_origin', 'page_identity'].includes(item.id)), false);
    const service = report.observations.find(item => item.domain === 'login.example.test');
    assert.deepEqual(service?.fields.find(item => item.id === 'mail_exchangers')?.values, ['10 mail.example.test']);
    assert.deepEqual(service?.fields.find(item => item.id === 'http_origin')?.values, ['https://example.test']);
    assert.equal(service?.fields.some(item => item.id === 'registry_nameservers' || item.id === 'delegation_ds'), false);
    const unscopedDelegation = JSON.parse(JSON.stringify(child));
    delete unscopedDelegation.availability.dns.delegation.domain;
    const uncertain = buildCliDomainControlReview(JSON.stringify({
      schema: CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA, version: CLI_DOMAIN_CONTROL_REVIEW_VERSION,
      manifest: manifest(), lookups: [unscopedDelegation],
    }), observedAt);
    assert.equal(uncertain.review.domains[0]!.comparisons.find(item => item.field === 'ds')?.state, 'unavailable');
  });

  test('selects current evidence within hostname scope rather than letting children displace an apex or sibling', () => {
    const apexAt = '2026-08-04T15:30:00.000Z';
    const loginAt = '2026-08-05T00:30:00.000Z';
    const shopAt = '2026-08-05T01:00:00.000Z';
    const login = lookup('example.test', loginAt), shop = lookup('example.test', shopAt);
    login.availability.dns.records.mx = [{ priority: 10, exchange: 'login-mail.example.test' }];
    shop.availability.dns.records.mx = [{ priority: 10, exchange: 'shop-mail.example.test' }];
    const lookups = [savedHostnameLookup('example.test', lookup('example.test', apexAt)),
      savedHostnameLookup('login.example.test', login), savedHostnameLookup('shop.example.test', shop)];
    const input = (documents: typeof lookups) => JSON.stringify({
      schema: CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA, version: CLI_DOMAIN_CONTROL_REVIEW_VERSION,
      manifest: manifest(), lookups: documents,
    });
    const report = buildCliDomainControlReview(input(lookups), observedAt);
    assert.deepEqual(buildCliDomainControlReview(input([...lookups].reverse()), observedAt), report);
    assert.equal(report.review.state, 'aligned');
    const mx = report.review.domains[0]!.comparisons.find(item => item.field === 'mx');
    assert.deepEqual(mx?.observed, ['10 mail.example.test']);
    assert.equal(mx?.observedAt, apexAt);
    for (const [hostname, exchange, time] of [
      ['example.test', 'mail.example.test', apexAt],
      ['login.example.test', 'login-mail.example.test', loginAt],
      ['shop.example.test', 'shop-mail.example.test', shopAt],
    ]) {
      const field = report.observations.find(item => item.domain === hostname)?.fields.find(item => item.id === 'mail_exchangers');
      assert.equal(field?.state, 'observed');
      assert.deepEqual(field?.values, [`10 ${exchange}`]);
      assert.equal(field?.observedAt, time);
    }
    const baseline = buildCliDomainControlReview(input([lookups[0]!]), apexAt);
    const history = buildDomainControlFlightRecorder({
      schema: DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA, version: DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION,
      observations: [...baseline.observations, ...report.observations], approvedWindows: [],
    }, observedAt);
    assert.equal(history.summary.observedChanges, 0);
    assert.equal(history.summary.unexpectedChanges, 0);
  });

  test('retains historical supporting-evidence scope instead of inferring it from the submitted child hostname', () => {
    for (const legacyDomain of ['example.test', undefined]) {
      const historical = JSON.parse(JSON.stringify(savedHostnameLookup('login.example.test')));
      delete historical.availability.observationHostname;
      if (legacyDomain === undefined) delete historical.availability.domain;
      const document = parseSavedLookupDocument(JSON.stringify(historical));
      const report = buildCliDomainControlReview(JSON.stringify({
        schema: CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA, version: CLI_DOMAIN_CONTROL_REVIEW_VERSION,
        manifest: manifest(), lookups: [document],
      }), observedAt);
      assert.equal(document.inputHostname, 'login.example.test');
      assert.equal(report.review.state, 'aligned');
      assert.deepEqual(report.observations.map(item => item.domain), ['example.test']);
      assert.deepEqual(report.observations[0]?.fields.find(item => item.id === 'mail_exchangers')?.values, ['10 mail.example.test']);
    }
  });

  test('groups an accepted spelling of a domain with its manifest entry and its other captures', () => {
    const earlier = savedHostnameLookup('example.test', lookup('example.test', '2026-08-04T15:30:00.000Z'));
    const later = savedHostnameLookup('example.test');
    const review = (latest: unknown) => buildCliDomainControlReview(JSON.stringify({
      schema: CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA, version: CLI_DOMAIN_CONTROL_REVIEW_VERSION,
      manifest: manifest(), lookups: [earlier, latest],
    }), observedAt);
    const expected = review(later);
    assert.equal(expected.review.state, 'aligned');
    for (const spelling of ['EXAMPLE.TEST', 'example.test.']) {
      const availability = later.availability as Record<string, unknown>;
      assert.deepEqual(review({ ...later, registrableDomain: spelling, availability: { ...availability, domain: spelling } }), expected, spelling);
    }
  });

  test('retains null MX and case-sensitive CAA payloads in their canonical form', () => {
    const value = lookup();
    value.availability.dns.records.mx = [{ priority: 0, exchange: '' }];
    value.availability.dns.records.caa = [{ critical: 0, tag: 'iodef', value: 'https://REPORTS.EXAMPLE/Case?Ticket=One' }];
    const observation = domainControlObservationFromSavedLookup(parseSavedLookupDocument(JSON.stringify(value)));
    assert.deepEqual(observation.fields.find((item) => item.id === 'mail_exchangers')?.values, ['0 .']);
    assert.deepEqual(observation.fields.find((item) => item.id === 'caa_policy')?.values, ['0 iodef https://reports.example/Case?Ticket=One']);
    assert.equal(observation.fields.find((item) => item.id === 'caa_policy')?.state, 'observed');
  });

  test('a DNS query whose status contradicts its detail is not observed in a saved Lookup or its control review', () => {
    const families = { ns: 'delegated_nameservers', mx: 'mail_exchangers', caa: 'caa_policy' } as const;
    const settled = { status: 'success', discarded: 0, truncated: false };
    const read = (diagnostics: Record<string, unknown>, records: Record<string, unknown[]> = {}) => {
      const value = lookup();
      Object.assign(value.availability.dns, { diagnostics });
      Object.assign(value.availability.dns.records, records);
      const document = parseSavedLookupDocument(JSON.stringify(value));
      const direct = domainControlObservationFromSavedLookup(document);
      const report = buildCliDomainControlReview(JSON.stringify({ schema: CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA, version: CLI_DOMAIN_CONTROL_REVIEW_VERSION,
        manifest: manifest(), lookups: [document] }), observedAt);
      assert.deepEqual(report.observations[0]?.fields, direct.fields);
      return { report, field: (id: string) => direct.fields.find(item => item.id === id)! };
    };
    const controls = read({ ns: { ...settled, detail: 'records' }, mx: { ...settled, detail: 'records' }, caa: settled });
    for (const id of Object.values(families)) assert.equal(controls.field(id).state, 'observed', id);
    assert.equal(controls.report.review.state, 'aligned');
    for (const [family, id] of Object.entries(families)) {
      assert.equal(read({ [family]: { ...settled, detail: 'records' } }, { [family]: [] }).field(id).state, 'partial');
    }
    for (const detail of ['timeout', 'name_not_found']) {
      const all = read(Object.fromEntries(Object.keys(families).map(family => [family, { ...settled, detail }])));
      for (const id of Object.values(families)) {
        assert.deepEqual([all.field(id).state, all.field(id).values], ['partial', controls.field(id).values], id + ' ' + detail);
      }
      assert.notEqual(all.report.review.state, 'aligned', detail);
      for (const [family, id] of Object.entries(families)) {
        const one = read({ ns: settled, mx: settled, caa: settled, [family]: { ...settled, detail } });
        for (const other of Object.values(families)) assert.equal(one.field(other).state, other === id ? 'partial' : 'observed', other + ' beside ' + id);
      }
    }
    // A complete negative answer is still an observation. One recorded with a timeout is not.
    const absent = (detail?: string) => read({ mx: { ...settled, status: 'not_found', ...(detail ? { detail } : {}) } }, { mx: [] }).field('mail_exchangers').state;
    assert.deepEqual([absent('no_data'), absent(), absent('timeout')], ['observed', 'observed', 'partial']);
    // A cut answer keeps its values as context, but cannot settle them or an absence.
    for (const limit of [{ complete: false }, { truncated: true }, { discarded: 1 }]) for (const [family, id] of Object.entries(families)) {
      const cut = { ...settled, detail: 'records', ...limit };
      assert.deepEqual([read({ [family]: cut }).field(id).state, read({ [family]: cut }).field(id).values], ['partial', controls.field(id).values], id);
      assert.equal(read({ [family]: cut }, { [family]: [] }).field(id).state, 'partial', id);
    }
  });

  test('TLS history rejects a different handshake host and conflicting public keys', () => {
    const fields = (extra: Record<string, unknown>) => {
      const value = lookup();
      Object.assign(value.availability.tls, extra);
      return domainControlObservationFromSavedLookup(parseSavedLookupDocument(JSON.stringify(value))).fields;
    };
    for (const field of fields({ sniHost: 'other.test' }).filter(field => field.source === 'TLS')) {
      assert.equal(field.state, 'partial');
      assert.deepEqual(field.values, []);
    }
    const conflict = fields({ sniHost: 'example.test', spkiSha256: 'c'.repeat(64) });
    assert.equal(conflict.find(field => field.id === 'tls_public_key')?.state, 'partial');
    assert.equal(conflict.find(field => field.id === 'tls_certificate')?.state, 'observed');
  });

  test('maps separately attributed bounded lookup evidence without raw payloads', () => {
    const document = parseSavedLookupDocument(JSON.stringify(lookup()));
    const observation = domainControlObservationFromSavedLookup(document);

    assert.equal(observation.domain, 'example.test');
    assert.deepEqual(observation.fields.find((field) => field.id === 'delegated_nameservers')?.values, ['ns1.example.test']);
    assert.deepEqual(observation.fields.find((field) => field.id === 'mail_exchangers')?.values, ['10 mail.example.test']);
    assert.deepEqual(observation.fields.find((field) => field.id === 'caa_policy')?.values, ['0 issue ca.example']);
    assert.deepEqual(observation.fields.find((field) => field.id === 'delegation_ds')?.values, ['12345 13 2 abcdef']);
    assert.deepEqual(observation.fields.find((field) => field.id === 'tls_public_key')?.values, ['b'.repeat(64)]);
    assert.doesNotMatch(JSON.stringify(observation), /raw|query/iu);
  });

  test('does not relabel registry DS metadata as a DNS delegation observation', () => {
    const value = lookup();
    Object.assign(value.rdap.parsed, {
      dsData: [{ keyTag: 12345, algorithm: 13, digestType: 2, digest: 'ABCDEF' }],
    });
    delete (value.availability.dns as Record<string, unknown>).delegation;
    const observation = domainControlObservationFromSavedLookup(parseSavedLookupDocument(JSON.stringify(value)));
    const delegation = observation.fields.find((field) => field.id === 'delegation_ds');
    assert.deepEqual(delegation, {
      id: 'delegation_ds', source: 'DNS delegation', state: 'unsupported', values: [], observedAt: null,
    });
  });

  test('rejects non-finite saved evidence numbers before parsing', () => {
    for (const value of ['1e400', '-1e400']) {
      const raw = JSON.stringify(lookup()).replace('"registrar":', `"numericExtension":${value},"registrar":`);
      assert.throws(() => parseSavedLookupDocument(raw), /contains a non-finite number/u, value);
    }
    const finite = JSON.stringify(lookup()).replace(
      '"registrar":',
      '"numericExtension":1.7976931348623157e308,"registrar":',
    );
    assert.doesNotThrow(() => parseSavedLookupDocument(finite));
  });

  test('uses the published issuer organisation when the common name is absent', () => {
    const item = lookup();
    Object.assign(item.availability.tls.certificate, { issuer: { organizations: ['Example Issuer'] } });
    const result = buildCliDomainControlReview(JSON.stringify({
      schema: CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA, version: CLI_DOMAIN_CONTROL_REVIEW_VERSION,
      manifest: manifest(), lookups: [item],
    }), observedAt);
    assert.equal(result.review.domains[0]?.comparisons.find(row => row.field === 'tlsIssuer')?.state, 'aligned');
  });

  test('uses only the newest supplied lookup per domain for desired-state review', () => {
    const first = lookup('example.test', '2026-08-04T15:30:00.000Z');
    const firstDns = (first.availability.dns as Record<string, unknown>).records as Record<string, unknown>;
    firstDns.mx = [{ priority: 20, exchange: 'older-mail.example.test' }];
    const latest = lookup('example.test', '2026-08-05T01:00:00.000Z');
    const report = buildCliDomainControlReview(JSON.stringify({
      schema: CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA,
      version: CLI_DOMAIN_CONTROL_REVIEW_VERSION,
      manifest: manifest(),
      lookups: [first, latest],
    }), observedAt);

    assert.equal(report.review.state, 'aligned');
    const comparisons = report.review.domains[0]?.comparisons ?? [];
    assert.equal(comparisons.find((item) => item.field === 'mx')?.state, 'aligned');
    assert.equal(comparisons.find((item) => item.field === 'caa')?.state, 'aligned');
    assert.equal(comparisons.find((item) => item.field === 'ds')?.state, 'aligned');
    assert.equal(report.input.lookupsReceived, 2);
    assert.equal(report.input.latestDomainObservations, 1);
    assert.equal(report.input.ignoredHistoricalLookups, 1);
    assert.match(formatCliDomainControlReview(report), /Domain-control evidence review/u);
  });

  test('keeps conflicting latest fields partial while comparing independent equal fields', () => {
    const first = lookup();
    const second = lookup();
    second.rdap.parsed.nameservers = ['ns2.example.test'];
    second.availability.tls.certificate.issuer.commonNames = ['Another issuer'];
    const older = lookup('example.test', '2026-08-04T01:00:00.000Z');
    const input = (lookups: ReturnType<typeof lookup>[]) => JSON.stringify({ schema: CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA, version: CLI_DOMAIN_CONTROL_REVIEW_VERSION, manifest: manifest(), lookups });
    const forward = buildCliDomainControlReview(input([older, first, second]), observedAt);
    const reverse = buildCliDomainControlReview(input([second, first, older]), observedAt);
    assert.deepEqual(forward, reverse);
    const comparisons = forward.review.domains[0]!.comparisons;
    assert.equal(comparisons.find((item) => item.field === 'nameservers')?.state, 'partial');
    assert.equal(comparisons.find((item) => item.field === 'tlsIssuer')?.state, 'partial');
    assert.equal(comparisons.find((item) => item.field === 'mx')?.state, 'aligned');
    assert.equal(forward.input.ignoredHistoricalLookups, 1);
    const nameservers = forward.observations[0]!.fields.find((item) => item.id === 'registry_nameservers');
    assert.deepEqual(nameservers?.values, ['ns1.example.test', 'ns2.example.test']);
    assert.match(nameservers?.source ?? '', /conflicting observations/u);
    const duplicate = buildCliDomainControlReview(input([first, first]), observedAt);
    assert.equal(duplicate.review.state, 'aligned');
    assert.equal(duplicate.input.ignoredHistoricalLookups, 0);
  });

  test('rejects an unknown root field', () => {
    assert.throws(() => buildCliDomainControlReview(JSON.stringify({
      schema: CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA,
      version: CLI_DOMAIN_CONTROL_REVIEW_VERSION,
      manifest: manifest(),
      lookups: [lookup()],
      rawEvidence: 'not accepted',
    }), observedAt), /unsupported field/iu);
  });

  test('rejects duplicate keys inside an embedded saved Lookup before parsing can collapse them', () => {
    const input = JSON.stringify({
      schema: CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA,
      version: CLI_DOMAIN_CONTROL_REVIEW_VERSION,
      manifest: manifest(),
      lookups: [lookup()],
    }).replace('"mode":"deep"', '"mode":"deep","mode":"fast"');

    assert.throws(
      () => buildCliDomainControlReview(input, observedAt),
      /Domain-control review input contains a duplicate object key/u,
    );
  });

  test('a publication for another domain or an incomplete one cannot establish a registration change', () => {
    const later = '2026-08-06T01:02:03.000Z';
    const observe = (at: string, registrar: string, rdap: object, whois?: object) => {
      const source = lookup('example.test', at);
      Object.assign(source.rdap.parsed, { registrar: { name: registrar }, dnssec: registrar === 'First Registrar' ? 'signed' : 'unsigned', nameservers: [`ns.${registrar.split(' ')[0]!.toLowerCase()}.example`], ...rdap });
      if (whois) {
        source.diagnostics.whois.status = 'complete';
        Object.assign(source.whois, { parsed: { domainName: 'example.test', registrar: 'WHOIS Registrar', nameservers: ['ns.whois.example'], ...whois } });
      }
      return domainControlObservationFromSavedLookup(parseSavedLookupDocument(JSON.stringify(source)));
    };
    const changed = (...observations: ReturnType<typeof observe>[]) => buildDomainControlFlightRecorder({
      schema: DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA, version: DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION, observations, approvedWindows: [],
    }, later).events.filter(event => event.kind === 'observed_change').map(event => event.field).sort();
    const own = { domain: 'example.test' }, other = { domain: 'other.test' };
    assert.deepEqual(changed(observe(observedAt, 'First Registrar', own), observe(later, 'Next Registrar', own)), ['registrar', 'registry_dnssec', 'registry_nameservers']);
    for (const [before, after] of [[other, other], [own, other], [own, { ...own, serverTruncated: true }]] as const) {
      for (const whois of [undefined, {}]) {
        assert.deepEqual(changed(observe(observedAt, 'First Registrar', before, whois), observe(later, 'Next Registrar', after, whois)), [], JSON.stringify([before, after, whois]));
      }
    }
    assert.deepEqual(changed(observe(observedAt, 'First Registrar', own), observe(later, 'Next Registrar', { ...own, truncatedEntityRoles: ['registrar'] })), ['registry_dnssec', 'registry_nameservers']);
    // WHOIS that names the domain can still report its own change.
    assert.deepEqual(changed(observe(observedAt, 'First Registrar', other, {}), observe(later, 'Next Registrar', other, { registrar: 'New WHOIS Registrar' })), ['registrar']);
    const registrar = observe(observedAt, 'First Registrar', other, {}).fields.find(field => field.id === 'registrar');
    assert.deepEqual([registrar?.source, registrar?.state, registrar?.values], ['WHOIS', 'observed', ['WHOIS Registrar']]);
  });

  test('a limited registration answer establishes no change, alignment or drift, even when its diagnostic reports success', () => {
    const later = '2026-08-06T01:02:03.000Z';
    type Key = 'rdap' | 'whois';
    const LIMITS = [{ complete: false }, { truncated: true }, { status: 'partial' }, { status: 'error' }, { error: 'The answer was cut short.' }];
    const documentAt = (version: number, at: string, changed: boolean, key: Key, limit: object) => {
      const source = lookup('example.test', at);
      const publication = { registrar: changed ? 'Next Registrar' : 'First Registrar', statuses: [changed ? 'ok' : 'clientTransferProhibited'],
        dnssec: changed ? 'unsigned' : 'signed', nameservers: [changed ? 'ns2.example.test' : 'ns1.example.test'] };
      // Only one source publishes, so no complete answer from the other can support a conclusion.
      const other = { observedAt: at, status: 'unavailable' };
      if (key === 'rdap') {
        Object.assign(source.rdap.parsed, publication);
        Object.assign(source, { version, whois: { parsed: null }, diagnostics: { ...source.diagnostics, whois: other } });
      } else {
        Object.assign(source, { version, rdap: { parsed: null }, whois: { parsed: { domainName: 'example.test', ...publication } },
          diagnostics: { rdap: other, whois: { status: 'complete', observedAt: at } } });
      }
      Object.assign(source[key], limit);
      return parseSavedLookupDocument(JSON.stringify(source));
    };
    const fields = { rdap: ['registrar', 'registrar_lock', 'registry_dnssec', 'registry_nameservers'], whois: ['registrar', 'registrar_lock', 'whois_nameservers'] };
    const review = (document: ReturnType<typeof documentAt>) => {
      // Registration alone answers the nameserver comparison when delegation was not collected.
      const { comparisons } = buildCliDomainControlReview(JSON.stringify({ schema: CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA, version: CLI_DOMAIN_CONTROL_REVIEW_VERSION,
        manifest: manifest(), lookups: [{ ...document, availability: {} }] }), later).review.domains[0]!;
      return ['registrarLock', 'nameservers'].map(field => comparisons.find(item => item.field === field)?.state);
    };
    for (const version of [1, 2, 3]) {
      for (const key of ['rdap', 'whois'] as const) {
        const changes = (before: object, after: object) => buildDomainControlFlightRecorder({
          schema: DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA, version: DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION, approvedWindows: [],
          observations: [documentAt(version, observedAt, false, key, before), documentAt(version, later, true, key, after)].map(document => domainControlObservationFromSavedLookup(document)),
        }, later).events.filter(event => event.kind === 'observed_change' && fields[key].includes(event.field)).map(event => event.field).sort();
        const label = `v${version} ${key}`;
        assert.deepEqual(changes({}, {}), fields[key], label);
        assert.deepEqual(changes({ status: 'success', complete: true, truncated: false, error: null }, { status: 'complete' }), fields[key], label);
        // The manifest compares nameservers with registry RDAP or delegation, not WHOIS alone.
        assert.deepEqual([false, true].map(changed => review(documentAt(version, observedAt, changed, key, {}))),
          key === 'rdap' ? [['aligned', 'aligned'], ['drift', 'drift']] : [['aligned', 'unavailable'], ['drift', 'unavailable']], label);
        for (const limit of LIMITS) {
          const limited = `${label} ${JSON.stringify(limit)}`;
          assert.deepEqual(changes(limit, {}), [], limited);
          assert.deepEqual(changes({}, limit), [], limited);
          for (const changed of [false, true]) {
            const states = review(documentAt(version, observedAt, changed, key, limit));
            assert.equal(states.some(state => state === 'aligned' || state === 'drift'), false, `${limited} ${states}`);
          }
        }
      }
    }
  });

  test('WHOIS supplies the registrar and lock when RDAP is limited, whichever record holds the limit', () => {
    const later = '2026-08-06T01:02:03.000Z';
    const observe = (version: number, at: string, answer: object, diagnostic: object, whois = {}) => {
      const source = lookup('example.test', at);
      Object.assign(source, { version, whois: { parsed: { domainName: 'example.test', registrar: 'WHOIS Registrar', statuses: ['ok'], nameservers: ['ns2.example.test'], ...whois } } });
      source.diagnostics.whois.status = 'complete';
      Object.assign(source.rdap, answer);
      Object.assign(source.diagnostics.rdap, diagnostic);
      return domainControlObservationFromSavedLookup(parseSavedLookupDocument(JSON.stringify(source)));
    };
    const registration = (item: ReturnType<typeof observe>) => ['registrar', 'registrar_lock', 'registry_dnssec', 'registry_nameservers', 'whois_nameservers']
      .map(id => { const { source, state, values } = item.fields.find(field => field.id === id)!; return [source, state, ...values]; });
    const changed = (...observations: ReturnType<typeof observe>[]) => buildDomainControlFlightRecorder({
      schema: DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA, version: DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION, approvedWindows: [], observations,
    }, later).events.filter(event => event.kind === 'observed_change').map(event => event.field);
    // DNSSEC and the registry nameservers are RDAP's own fields, and WHOIS nameservers are always reported separately.
    const whoisNameservers = ['WHOIS', 'observed', 'ns2.example.test'];
    const complete = [['Registry RDAP', 'observed', 'Example Registrar'], ['Registry RDAP', 'observed', 'required'],
      ['Registry RDAP', 'observed', 'signed'], ['Registry RDAP', 'observed', 'ns1.example.test'], whoisNameservers];
    const limited = (state: string) => [['WHOIS', 'observed', 'WHOIS Registrar'], ['WHOIS', 'observed', 'not_required'],
      ['Registry RDAP', state, 'signed'], ['Registry RDAP', state, 'ns1.example.test'], whoisNameservers];
    for (const version of [1, 2, 3]) {
      const before = observe(version, observedAt, {}, {});
      assert.deepEqual(registration(before), complete);
      for (const [limit, state] of [[{ complete: false }, 'partial'], [{ truncated: true }, 'partial'], [{ status: 'partial' }, 'partial'], [{ status: 'error' }, 'unavailable']] as const) {
        for (const [answer, diagnostic] of [[limit, {}], [{}, limit], [limit, limit]] as const) {
          const label = `v${version} ${JSON.stringify([answer, diagnostic])}`;
          assert.deepEqual(registration(observe(version, observedAt, answer, diagnostic)), limited(state), label);
          // A different source is not a change of registrar, but WHOIS can still report its own.
          assert.deepEqual(changed(before, observe(version, later, answer, diagnostic)), [], label);
          assert.deepEqual(changed(observe(version, observedAt, answer, diagnostic), observe(version, later, answer, diagnostic, { registrar: 'Next WHOIS Registrar' })), ['registrar'], label);
        }
      }
    }
  });

  test('a current Lookup must name its domain, while older saved Lookups without a name are still read', () => {
    const REGISTRATION = ['registrar', 'registrar_lock', 'registry_dnssec', 'registry_nameservers', 'whois_nameservers'];
    const states = (version: number, domain: string | undefined) => {
      const source = lookup();
      source.diagnostics.whois.status = 'complete';
      Object.assign(source, { version });
      Object.assign(source.rdap.parsed, { domain });
      Object.assign(source.whois.parsed, { domainName: domain });
      const { fields } = domainControlObservationFromSavedLookup(parseSavedLookupDocument(JSON.stringify(source)));
      return [...new Set(REGISTRATION.map(id => fields.find(field => field.id === id)?.state))];
    };
    for (const version of [1, 2, 3]) {
      assert.deepEqual(states(version, 'EXAMPLE.TEST.'), ['observed'], String(version));
      assert.deepEqual(states(version, 'other.test'), ['partial'], String(version));
      assert.deepEqual(states(version, undefined), [version === 3 ? 'partial' : 'observed'], String(version));
    }
  });

  test('rejects over-nested embedded evidence with a stable bounded-input error', () => {
    const source = lookup();
    let nested: unknown = 'leaf';
    for (let index = 0; index < MAX_BOUNDED_JSON_DEPTH - 1; index += 1) nested = { value: nested };
    source.rdap = { ...source.rdap, data: nested } as typeof source.rdap & { data: unknown };

    assert.throws(
      () => buildCliDomainControlReview(JSON.stringify({
        schema: CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA,
        version: CLI_DOMAIN_CONTROL_REVIEW_VERSION,
        manifest: manifest(),
        lookups: [source],
      }), observedAt),
      /Domain-control review input exceeds the 50-level nesting limit/u,
    );
  });

  test('accepts an embedded Lookup at its exact standalone nesting boundary', () => {
    const source = lookup();
    let nested: unknown = 'leaf';
    for (let index = 0; index < MAX_BOUNDED_JSON_DEPTH - 2; index += 1) nested = { value: nested };
    source.rdap = { ...source.rdap, data: nested } as typeof source.rdap & { data: unknown };

    assert.doesNotThrow(() => buildCliDomainControlReview(JSON.stringify({
      schema: CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA,
      version: CLI_DOMAIN_CONTROL_REVIEW_VERSION,
      manifest: manifest(),
      lookups: [source],
    }), observedAt));
  });

  test('routes the saved-Lookup review through the existing offline command', async () => {
    let stdout = '';
    let lookupCalled = false;
    const code = await runCli(['domain-control', '--json'], {
      stdout: { write(value) { stdout += value; } },
      stderr: { write() {} },
      now: () => observedAt,
      readArtifactInput: async () => JSON.stringify({
        schema: CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA,
        version: CLI_DOMAIN_CONTROL_REVIEW_VERSION,
        manifest: manifest(),
        lookups: [lookup()],
      }),
      runUnifiedLookup: async () => { lookupCalled = true; return {}; },
    });

    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.equal(lookupCalled, false);
    assert.equal(JSON.parse(stdout).schema, 'whoisleuth.cli.domain-control-review');
  });
});
