import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareMxValues, DNS_QUERY_OUTCOMES, dnsAddressFamilyEvidence, dnsMailFlags, dnsMxEvidence, dnsQueryAnswered, dnsQueryFailureOutcome, dnsQueryLimited, dnsQueryState,
  readDnsQueryOutcome } from '../packages/evidence/dns-query-outcome.mts';
import { createObservation, readObservationEnvelope } from '../packages/evidence/observation.mts';
import { relationshipObservation } from '../packages/comparison/relationship-evidence.mts';
import { buildAcquisitionDueDiligence } from '../packages/investigation/acquisition-due-diligence.mts';
import { projectDnsChangeObservation } from '../packages/investigation/dns-change-verification.mts';
import { buildServiceDependencyReview } from '../packages/investigation/service-dependency-review.mts';
import { selectObservedNetworkAddress } from '../lib/observed-network-context.mts';
import { analyzeWebsiteSecurityPosture } from '../lib/website-security-posture.mts';
import { buildCliLookupBrief } from '../cli/lookup-brief.mts';
import { buildLookupEvidence } from '../lib/evidence-export.mts';
import { buildLookupEvidenceReport } from '../lib/evidence-report.mts';
import { projectLookupForReadableReport } from '../lib/lookup-readable-report.mts';
import { createLookupViewModel, type LookupHttpResponse } from '../lib/lookup-response-contract.mts';
import { toBulkSessionResult } from '../frontend/src/lib/analysis/bulk-result-model.ts';
import { normalizeBulkScanResult } from '../frontend/src/lib/analysis/bulk-scan-normalizer.ts';
import { buildCertificatePolicyReview } from '../frontend/src/lib/analysis/certificate-policy-review.ts';
import { buildLookupDnsDisplay } from '../frontend/src/lib/analysis/lookup-dns-display.ts';
import { buildHttpsSettingsView } from '../frontend/src/lib/analysis/lookup-https-settings.ts';
import type { CompactLookupHttpResponse, JsonObject } from '../frontend/src/lib/analysis/lookup-response.ts';
import { buildLookupRouteAnalysis } from '../frontend/src/lib/analysis/lookup-route-analysis.ts';

test('an omitted or empty MX answer contradicts a retained records outcome', () => {
  for (const records of [{ mx: [] }, {}]) {
    const dns = { records, diagnostics: { mx: { status: 'success', detail: 'records' } } };
    assert.equal(dnsMxEvidence(dns).complete, false);
    assert.equal(dnsQueryLimited(dns, 'mx'), true);
    assert.equal(dnsMailFlags(dns, { hasMx: false }).hasMx, null);
  }
});

test('an error contradicts positive and negative answers only for its own query', () => {
  const success = { status: 'success', detail: 'records' };
  for (const present of [true, false]) {
    const failed = { ...(present ? success : { status: 'not_found', detail: 'no_data' }), error: 'SERVFAIL' };
    const dns = { diagnostics: { a: failed, mx: failed, aaaa: success }, records: {
      a: present ? ['192.0.2.1'] : [], aaaa: ['2001:db8::1'], mx: present ? [{ priority: 0, exchange: 'mx.example' }] : [],
    } };
    assert.equal(dnsAddressFamilyEvidence(dns, 'a').complete, false);
    assert.equal(dnsMxEvidence(dns).complete, false);
    assert.equal(dnsAddressFamilyEvidence(dns, 'aaaa').complete, true);
  }
});

test('a status that contradicts its recorded detail is neither an answer nor an absence', () => {
  const details = Object.entries(DNS_QUERY_OUTCOMES);
  for (const status of ['success', 'not_found']) for (const [detail, outcome] of details) {
    const matches = outcome.status === status, query = { status, detail };
    assert.equal(readDnsQueryOutcome(query), matches ? detail : 'invalid_response', status + ' ' + detail);
    assert.equal(dnsQueryState(query), matches ? status : 'error');
    assert.equal(dnsQueryAnswered(query), matches);
    const answers = detail === 'records' ? ['ns.example.test'] : [];
    assert.equal(dnsQueryLimited({ diagnostics: { ns: query }, records: { ns: answers } }, 'ns'), !matches);
    if (detail === 'records') assert.equal(dnsQueryLimited({ diagnostics: { ns: query }, records: { ns: [] } }, 'ns'), true);
  }
  // A failure or an omitted query claims no answer, and older or unknown details leave the status as it was.
  for (const [detail] of details) {
    assert.equal(dnsQueryState({ status: 'error', detail }), 'error');
    assert.equal(dnsQueryState({ status: 'skipped', detail }), 'skipped');
  }
  for (const detail of [undefined, null, '', 'A future detail', 'toString', 7]) for (const status of ['success', 'not_found']) {
    assert.equal(dnsQueryState({ status, detail }), status);
    assert.equal(readDnsQueryOutcome({ status, detail }), null);
  }
  // An explicit limit keeps the state of the query, but a cut answer is neither a complete set nor an absence.
  for (const status of ['success', 'not_found']) for (const limit of [{ complete: false }, { truncated: true }, { discarded: 1 }]) {
    assert.deepEqual([dnsQueryState({ status, ...limit }), dnsQueryAnswered({ status, ...limit })], [status, false]);
  }
});

test('every reader of a DNS query withholds its conclusion when the status and detail disagree or the answer was cut', () => {
  const AT = '2026-10-01T00:00:00.000Z', domain = 'reader.example';
  const answers: Record<string, unknown[]> = {
    a: ['93.184.216.34'], aaaa: [], cname: [], ns: ['ns1.reader.example'], mx: [], spf: [], dmarc: [], https: [],
    caa: [{ critical: 0, tag: 'issue', value: 'letsencrypt.org' }],
  };
  type Dns = JsonObject & { records: JsonObject };
  type Changes = Readonly<Record<string, Readonly<{ records?: unknown[]; detail?: string | null; limit?: JsonObject }>>>;
  const dnsEvidence = (changes: Changes = {}): Dns => {
    const records = Object.fromEntries(Object.entries(answers).map(([family, value]) => [family, changes[family]?.records ?? value]));
    const diagnostics = Object.fromEntries(Object.entries(records).map(([family, value]) => {
      const detail = changes[family]?.detail;
      return [family, { status: value.length ? 'success' : 'not_found', error: null, truncated: false, discarded: 0,
        ...(detail === null ? {} : { detail: detail ?? (value.length ? 'records' : 'no_data') }), ...changes[family]?.limit }];
    }));
    return { version: 1, source: 'dns', status: 'success', complete: true, truncated: false, observedAt: AT, scanMode: 'deep', durationMs: 1, limitations: [], diagnostics, records } as Dns;
  };
  const review = (dns: Dns, id: string) => buildAcquisitionDueDiligence({ dnsEvidence: dns, dnsRecords: dns.records }).transitionDependencies.find(item => item.id === id)?.state;
  const display = (dns: Dns, label: string) => buildLookupDnsDisplay({ availability: { dns }, reverseDns: {}, reverseDnsRecords: {}, dnsEvidence: dns, dnsRecords: dns.records })
    .dnsRows.find(row => row.label === label)?.value;
  const issuer = (dns: Dns) => buildCertificatePolicyReview({ dnsEvidence: dns, dnsRecords: dns.records, queriedName: domain, tlsIssuer: { organization: "Let's Encrypt" } })
    .findings.find(item => item.id === 'caa')?.state;
  const caaFinding = (dns: Dns) => analyzeWebsiteSecurityPosture({ dns, observedAt: AT }).findings.find(item => item.id.startsWith('caa_'))?.state;
  const shared = (dns: Dns, kind: 'ip_address' | 'nameserver_set') => relationshipObservation({ dns }).sourceEvidence[kind]?.at(-1)?.complete;
  const services = (dns: Dns) => buildServiceDependencyReview({ domain, dnsEvidence: dns, dnsRecords: dns.records, observedAt: AT, now: Date.parse(AT) });

  // The last value is what a cut answer still supports, where that is more than a contradictory one.
  const readers: ReadonlyArray<readonly [string, string, unknown[] | undefined, (dns: Dns) => unknown, unknown, unknown, unknown?]> = [
    ['certificate policy match', 'caa', undefined, issuer, 'aligned', 'indeterminate'],
    ['certificate policy absence', 'caa', [], issuer, 'no_target_policy_observed', 'indeterminate'],
    ['CAA posture', 'caa', undefined, caaFinding, 'observed', 'unavailable', 'observed'],
    ['CAA posture absence', 'caa', [], caaFinding, 'observed_absence', 'unavailable'],
    ['nameserver recheck', 'ns', undefined, dns => projectDnsChangeObservation({ domain, availability: { domain, dns }, rdap: {}, rdapDiagnostic: {} })?.recursiveNs.complete, true, false],
    ['HTTPS record absence', 'https', undefined, dns => buildHttpsSettingsView({ dnsEvidence: dns, dnsRecords: dns.records, tlsEvidence: {}, observationHostname: domain })?.advertised.state, 'none', 'unavailable'],
    ['service dependencies', 'cname', undefined, dns => services(dns)?.complete, true, false],
    ['service dependency absence', 'ns', [], dns => services(dns)?.state, 'not_observed', 'unavailable'],
    ['network endpoint', 'a', undefined, dns => selectObservedNetworkAddress({ dns })?.address ?? null, '93.184.216.34', null, '93.184.216.34'],
    ['nameserver transition', 'ns', [], dns => review(dns, 'nameservers'), 'review', 'unavailable'],
    ['mail transition', 'dmarc', undefined, dns => review(dns, 'mail'), 'observed', 'unavailable'],
    ['shared address', 'a', undefined, dns => shared(dns, 'ip_address'), true, false],
    ['shared nameserver', 'ns', undefined, dns => shared(dns, 'nameserver_set'), true, false],
    ['displayed absence', 'spf', undefined, dns => display(dns, 'SPF'), 'Not observed', 'Not established (partial source)'],
    ['displayed records', 'ns', undefined, dns => display(dns, 'Nameservers'), 'ns1.reader.example', 'ns1.reader.example · ' + DNS_QUERY_OUTCOMES.invalid_response.label,
      'ns1.reader.example · additional malformed or excess values withheld'],
  ];
  const limits = [{ complete: false }, { truncated: true }, { discarded: 1 }].map(limit => ({ status: 'success', detail: 'records', ...limit }));
  for (const [label, family, records, read, settled, withheld, limited = withheld] of readers) {
    const build = (detail?: string | null) => read(dnsEvidence({ [family]: { ...(records ? { records } : {}), ...(detail === undefined ? {} : { detail }) } }));
    assert.equal(build(), settled, label);
    // Evidence saved before the detail was kept is still read.
    assert.equal(build(null), settled, label + ' without a detail');
    const present = (records ?? answers[family]!).length > 0;
    const contradictions = present ? ['timeout', 'name_not_found'] : ['timeout', 'records'];
    for (const detail of contradictions) assert.equal(build(detail), withheld, label + ' with ' + detail);
    for (const limit of limits) assert.equal(read(dnsEvidence({ [family]: { ...(records ? { records } : {}), limit } })), limited, label + ' ' + JSON.stringify(limit));
    // A settled status that reports no records contradicts the ones beside it, even when its own detail agrees with it.
    if (present && label !== 'displayed records') {
      const absent = { status: 'not_found', detail: 'no_data' };
      assert.equal(read(dnsEvidence({ [family]: { ...(records ? { records } : {}), limit: absent } })), withheld, label + ' beside a status without records');
    }
    // Another family's contradiction does not decide this one.
    const unrelated = family === 'spf' ? 'caa' : 'spf';
    if (family !== 'dmarc') assert.equal(read(dnsEvidence({ ...(records ? { [family]: { records } } : {}), [unrelated]: { detail: 'timeout' } })), settled, label + ' beside ' + unrelated);
  }

  // A completed effective-policy walk is separate evidence, so a contradictory direct CAA query does not withhold it.
  const walk = { source: 'dns', status: 'success', complete: true, truncated: false, observedAt: AT, policyVersion: 1, queriedOwners: [domain],
    effectiveOwner: domain, inherited: false, records: answers.caa, diagnostics: {} };
  for (const detail of ['timeout', 'name_not_found']) {
    const direct = dnsEvidence({ caa: { detail } });
    assert.deepEqual([issuer(direct), caaFinding(direct)], ['indeterminate', 'unavailable']);
    const effective = { ...direct, caaPolicy: walk } as Dns;
    assert.deepEqual([issuer(effective), caaFinding(effective), display(effective, 'Effective CAA policy')], ['aligned', 'observed', '0 issue letsencrypt.org'], detail);
    // The network context can still use the other address family.
    const addresses = (aaaa: string) => selectObservedNetworkAddress({ dns: dnsEvidence({ a: { detail }, aaaa: { records: ['2606:2800:220:1:248:1893:25c8:1946'], detail: aaaa } }) });
    assert.deepEqual([addresses('records')?.selectedFrom, addresses(detail)], ['dns_aaaa', null], detail);
  }
  for (const limit of limits) {
    const direct = dnsEvidence({ caa: { records: [], limit } }), effective = { ...direct, caaPolicy: walk } as Dns;
    assert.deepEqual([issuer(direct), caaFinding(direct), issuer(effective), caaFinding(effective)], ['indeterminate', 'unavailable', 'aligned', 'observed']);
  }

  // Reverse DNS is a separate collection with one query.
  const pointer = (names: string[], query: JsonObject) => buildLookupDnsDisplay({ availability: {}, dnsEvidence: {}, dnsRecords: {}, reverseDnsRecords: { ptr: names },
    reverseDns: { status: 'success', diagnostics: { ptr: { status: 'success', ...query } } } }).reverseDnsRows[0]?.value;
  assert.deepEqual([pointer(['host.example'], {}), pointer([], {})], ['host.example', 'Not observed']);
  for (const limit of limits) {
    assert.match(pointer(['host.example'], limit) ?? '', /^host\.example · ./u);
    assert.match(pointer([], limit) ?? '', /^Not established/u);
  }
});

test('every summary of the mail flags needs the query of that family before it reports an absence', () => {
  const AT = '2026-10-01T00:00:00.000Z', LATER = '2026-10-02T00:00:00.000Z';
  const families = ['mx', 'spf', 'dmarc'] as const;
  type Flags = readonly (boolean | null)[];
  const answers = { mx: { priority: 10, exchange: 'mx.mail.example' }, spf: 'v=spf1 -all', dmarc: 'v=DMARC1; p=none' };
  const domain = 'mail.example';
  const response = (flags: Flags, changed: number, query: JsonObject | null | undefined) => {
    const records = Object.fromEntries(families.map((family, index) => [family, flags[index] ? [answers[family]] : []]));
    const settled = families.map((family, index) => [family, flags[index] ? { status: 'success', detail: 'records' } : { status: 'not_found', detail: 'no_data' }] as const);
    const mail = { hasMx: flags[0], hasNullMx: false, hasSpf: flags[1], hasDmarc: flags[2], mxHosts: flags[0] ? [answers.mx.exchange] : [] };
    return {
      query: domain, type: 'domain', inputHostname: domain, registrableDomain: domain, isSubdomain: false, observedAt: AT, rdap: { parsed: { domain } }, whois: {},
      availability: {
        applicable: true, domain, state: 'registered', confidence: 'high', ...mail,
        dns: { version: 1, source: 'dns', status: 'success', complete: true, truncated: false, observedAt: AT, scanMode: 'deep', durationMs: 1, limitations: [], ...mail,
          records: { a: [], aaaa: [], cname: [], ns: [], caa: [], ...records },
          // A null query stands for an older file that kept no per-query results at all.
          ...(query === null ? {} : { diagnostics: Object.fromEntries(settled.flatMap(([family, own], index) => index !== changed ? [[family, own]] : query ? [[family, query]] : [])) }) },
      },
      diagnostics: { version: 7, rdap: { status: 'success' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    } as unknown as LookupHttpResponse;
  };
  const flag = (value: unknown) => /^(?:Yes|Observed)$/u.test(String(value)) ? true : /^(?:No$|Not observed)/u.test(String(value)) ? false : null;
  const report = (body: unknown) => {
    const { assessment } = buildLookupEvidenceReport(buildLookupEvidence(body, { generatedAt: LATER }));
    return ['MX observed', 'SPF observed', 'DMARC observed'].map(label => flag(assessment.find(item => item.label === label)?.value));
  };
  const lookup = (body: LookupHttpResponse) =>
    buildLookupRouteAnalysis({ now: LATER, result: body, lookupView: createLookupViewModel(body), profile: null, task: 'general', completedLookupDepth: 'deep' });
  const readers: Record<string, (body: LookupHttpResponse) => Flags> = {
    brief: body => {
      const { facts } = buildCliLookupBrief(JSON.stringify({ schema: 'whoisleuth.cli.lookup', version: 1, generatedAt: AT, mode: 'deep', ...body }), LATER);
      return ['Mail exchanger', 'SPF publication', 'DMARC publication'].map(label => flag(facts.find(item => item.label === label)?.value));
    },
    report,
    readable: body => report(projectLookupForReadableReport(body, LATER)),
    case: body => {
      const { caseEvidence } = lookup(body);
      return [caseEvidence.hasMx, caseEvidence.hasSpf, caseEvidence.hasDmarc] as Flags;
    },
    bulk: body => {
      const row = toBulkSessionResult(normalizeBulkScanResult(body as unknown as CompactLookupHttpResponse, { targetDomain: domain, mode: 'deep', profile: null, candidate: null }));
      return [row.hasMx, row.hasSpf, row.hasDmarc];
    },
  };
  const read = (flags: Flags, changed: number, query: JsonObject | null | undefined, expected: Flags) => {
    for (const [name, reader] of Object.entries(readers)) {
      assert.deepEqual(reader(response(flags, changed, query)), expected, `${name} ${families[changed]} ${flags.join()} ${JSON.stringify(query)}`);
    }
  };
  const cut = { status: 'success', detail: 'records' };
  const limited = [cut, { status: 'success', detail: 'timeout' }, { status: 'not_found', detail: 'timeout' }, { status: 'error', detail: 'server_failure' },
    { ...cut, complete: false }, { ...cut, truncated: true }, { ...cut, discarded: 1 }];
  for (const [index] of families.entries()) for (const others of [true, false]) {
    const recorded = (own: boolean | null) => families.map((_family, position) => position === index ? own : others);
    for (const query of limited) {
      // The other two answers stay as they were, and an observed record is kept beside its limited query.
      read(recorded(false), index, query, recorded(null));
      read(recorded(true), index, query, recorded(true));
    }
    // A negative answer supports the absence. Older files can lack its detail, the query, or every query.
    for (const query of [{ status: 'not_found', detail: 'no_data' }, { status: 'not_found', detail: 'name_not_found' }, { status: 'not_found' }, undefined, null]) {
      read(recorded(false), index, query, recorded(false));
    }
  }
  // The Lookup mail summary uses the queries that did settle.
  const timeout = { status: 'success', detail: 'timeout' };
  const summary = (flags: Flags, changed: number, query?: JsonObject) => lookup(response(flags, changed, query)).activationContext.mail.state;
  assert.deepEqual([summary([true, false, true], 1, timeout), summary([true, false, false], 1, timeout), summary([true, false, true], 1)], ['mail_observed', 'mail_auth_gap', 'mail_auth_gap']);
  assert.deepEqual([summary([false, false, false], 0, timeout), summary([false, false, false], 1, timeout)], ['inconclusive', 'no_mail_observed']);
  // A null MX must be the only record, so a cut answer cannot establish or exclude it.
  for (const hasNullMx of [true, false]) {
    const nullMx = (query?: JsonObject) => dnsMailFlags(query ? {
      diagnostics: { mx: query }, records: { mx: hasNullMx ? [{ priority: 0, exchange: '.' }] : [answers.mx] },
    } : {}, { hasMx: false, hasNullMx });
    assert.deepEqual(nullMx({ ...cut, discarded: 1 }), { hasMx: null, hasNullMx: null, hasSpf: null, hasDmarc: null });
    assert.deepEqual(nullMx(cut), { hasMx: false, hasNullMx, hasSpf: null, hasDmarc: null });
    assert.deepEqual(nullMx(), nullMx(cut));
  }
});

test('DNS outcome identity survives the existing bounded observation envelope', () => {
  for (const [code, detail, status] of [
    ['ENODATA', 'no_data', 'not_found'], ['ENOTFOUND', 'name_not_found', 'not_found'],
    ['ETIMEOUT', 'timeout', 'error'], ['ESERVFAIL', 'server_failure', 'error'],
    ['EREFUSED', 'refused', 'error'], ['EBADRESP', 'invalid_response', 'error'],
    ['ENONAME', 'error', 'error'], ['private unexpected detail', 'error', 'error'],
  ]) {
    assert.equal(dnsQueryFailureOutcome(code), detail);
    const observation = createObservation({ status: 'success', source: 'dns', observedAt: '2026-10-01T00:00:00.000Z',
      diagnostics: { a: { status, detail, error: null, truncated: false, discarded: 0 } } });
    const read = readObservationEnvelope(observation);
    assert.equal(read.state, 'supported');
    assert.equal(readDnsQueryOutcome(read.observation?.diagnostics.a), detail);
  }
  assert.equal(readDnsQueryOutcome({ status: 'not_found' }), null);
  assert.equal(readDnsQueryOutcome({ status: 'not_found', detail: 'timeout' }), 'invalid_response');
  assert.equal(readDnsQueryOutcome({ status: 'not_found', detail: '__proto__' }), null);
});

test('DNS families retain independent complete outcomes without turning failures into absence', () => {
  const dns = { status: 'partial', complete: false, records: { a: [], aaaa: ['2001:db8::1'] },
    diagnostics: { a: { status: 'not_found', detail: 'no_data' }, aaaa: { status: 'success', detail: 'records' }, mx: { status: 'error' } } };
  assert.deepEqual(dnsAddressFamilyEvidence(dns, 'a'), {
    outcome: 'no_data', value: 'No data for this record type (NODATA)', state: 'not_found', complete: true, truncated: false,
  });
  assert.equal(dnsAddressFamilyEvidence(dns, 'aaaa').value, '2001:db8::1');
  assert.equal(dnsAddressFamilyEvidence(dns, 'aaaa').complete, true);
  for (const [detail, status, value, complete] of [
    ['empty_answer', 'not_found', 'No records returned', true],
    ['name_not_found', 'not_found', 'Name not found by resolver', true],
    ['timeout', 'error', 'DNS query timed out', false],
    ['server_failure', 'error', 'DNS server failed to answer (SERVFAIL)', false],
    ['refused', 'error', 'DNS query refused', false],
    [undefined, 'not_found', 'Negative DNS outcome not recorded', false],
  ] as const) {
    const family = dnsAddressFamilyEvidence({ records: { a: [] }, diagnostics: { a: { status, detail } } }, 'a');
    assert.equal(family.value, value);
    assert.equal(family.complete, complete);
  }
});

test('DNS family projections reject contradictory, malformed and incomplete observations', () => {
  for (const [records, diagnostic] of [
    [[], { status: 'success', detail: 'records' }],
    [['192.0.2.1'], { status: 'not_found', detail: 'name_not_found' }],
    [['malformed'], { status: 'not_found', detail: 'no_data' }],
    [['2001:db8::1'], { status: 'success', detail: 'records' }],
    [null, { status: 'not_found', detail: 'no_data' }],
    [[], { status: 'not_found', detail: 'no_data', discarded: 1 }],
    [[], { status: 'not_found', detail: 'no_data', truncated: true }],
  ]) {
    assert.equal(dnsAddressFamilyEvidence({ records: { a: records }, diagnostics: { a: diagnostic } }, 'a').complete, false);
  }
  assert.equal(dnsAddressFamilyEvidence({}, 'a').value, null);
  assert.equal(dnsAddressFamilyEvidence({ status: 'skipped' }, 'a').value, 'Not queried');
});

test('MX evidence keeps preferences, the root target and explicit negative outcomes', () => {
  const records = { mx: [{ priority: 20, exchange: 'b.example' }, { priority: 10, exchange: 'A.example.' }] };
  assert.deepEqual(dnsMxEvidence({ records, diagnostics: { mx: { status: 'success', detail: 'records' } } }).records,
    ['10 a.example', '20 b.example']);
  assert.deepEqual(dnsMxEvidence({ records: { mx: [{ priority: 0, exchange: '' }] }, diagnostics: { mx: { status: 'success', detail: 'records' } } }).records, ['0 .']);
  const empty = dnsMxEvidence({ records: { mx: [] }, diagnostics: { mx: { status: 'not_found', detail: 'no_data' } } });
  assert.deepEqual([empty.complete, empty.records], [true, []]);
  assert.equal(dnsMxEvidence({ records: { mx: [] }, diagnostics: { mx: { status: 'not_found' } } }).complete, false);
  const malformed = dnsMxEvidence({ records: { mx: [{ priority: 10, exchange: 'a.example' }, { exchange: 'no-priority.example' }] },
    diagnostics: { mx: { status: 'success', detail: 'records' } } });
  assert.deepEqual([malformed.state, malformed.complete, malformed.records], ['error', false, null]);
  const over = dnsMxEvidence({ records: { mx: Array.from({ length: 17 }, (_, index) => ({ priority: index, exchange: `m${index}.example` })) },
    diagnostics: { mx: { status: 'success', detail: 'records' } } });
  assert.deepEqual([over.state, over.complete], ['partial', false]);
  assert.deepEqual(['20 b.example', 'c.example', '10 z.example', '10 a.example'].sort(compareMxValues),
    ['10 a.example', '10 z.example', '20 b.example', 'c.example']);
});
