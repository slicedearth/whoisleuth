import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  LOOKUP_READABLE_REPORT_VERSION,
  MAX_LOOKUP_READABLE_REPORT_BYTES,
  buildLookupReadableReport,
  lookupReadableReportFilename,
  projectLookupForReadableReport,
} from '../lib/lookup-readable-report.mts';
import { buildDecisionFacts } from '../packages/evidence/decision-fact.mts';
import { capturedWebCollectionQuality } from '../packages/evidence/collection-quality.mts';
import {
  isJsonObject,
  type JsonObject,
  type LookupHttpResponse,
} from '../lib/lookup-response-contract.mts';
import { buildFixtureRegistrarStanding as buildRegistrarStanding } from './registrar-standing-fixture.mts';

function lookupResponse(overrides: Partial<LookupHttpResponse> = {}): LookupHttpResponse {
  return {
    query: 'report.example.test',
    type: 'domain',
    inputHostname: 'report.example.test',
    registrableDomain: 'example.test',
    isSubdomain: true,
    rdap: {
      rdapServer: 'https://rdap.example.test/domain/example.test',
      transportSecurity: 'https',
      upstreamStatus: 200,
      fetchedAt: '2026-07-26T01:02:03.000Z',
      data: { rawRegistryMarker: 'must-not-enter-readable-report' },
      parsed: {
        domain: 'EXAMPLE.TEST',
        handle: 'REGISTRY-1',
        registrar: { name: 'Example Registrar', privateField: 'omit-me' },
        lifecycle: { createdDate: '2025-01-01', expiryDate: '2030-01-01' },
        statuses: ['active'],
        nameservers: ['ns1.example.test'],
        serverTruncated: true,
        entitiesByRole: {
          registrant: [{ emails: ['private-contact@example.test'] }],
        },
      },
      registrarRdap: {
        status: 'success',
        endpoint: 'https://registrar.example.test/domain/example.test',
        upstreamStatus: 200,
        parsed: {
          domain: 'example.test',
          handle: 'REGISTRAR-1',
          registrar: { name: 'EXAMPLE REGISTRAR' },
          lifecycle: { createdDate: '2025-01-01', expiryDate: '2031-01-01' },
          statuses: ['active'],
          nameservers: ['NS1.EXAMPLE.TEST.'],
          entitiesByRole: {
            abuse: [{ emails: ['registrar-contact@example.test'] }],
          },
        },
      },
    },
    whois: {
      parsed: {
        domainName: 'EXAMPLE.TEST',
        registrar: 'Example Registrar',
        createdDate: '2025-01-01',
        chainStatus: 'partial',
        nameservers: ['ns1.example.test'],
      },
      chain: [{
        queriedAt: '2026-07-26T01:02:04.000Z',
        response: 'Registrant Email: whois-contact@example.test',
      }],
    },
    availability: {
      applicable: true,
      state: 'registered',
      confidence: 'medium',
      detail: 'Registry evidence supports a registered assessment.',
      deepScanComplete: false,
      dns: {
        status: 'partial',
        observedAt: '2026-07-26T01:02:05.000Z',
        records: {
          soa: [{
            nsname: 'ns1.example.test',
            hostmaster: 'hostmaster.example.test',
            serial: 2026072601,
            refresh: 3600,
            retry: 600,
            expire: 1_209_600,
            minttl: 300,
            privateField: 'must-not-enter-readable-report',
          }],
        },
      },
      http: { status: 'unavailable' },
      tls: { status: 'partial' },
      technologyProfile: {
        profileVersion: 11,
        status: 'success',
        observedAt: '2026-07-26T01:02:06.000Z',
        complete: true,
        truncated: false,
        limitations: [],
        privateProfileValue: 'must-not-enter-readable-report',
        findings: [
          { name: 'Example Edge', roles: ['observed_edge'], privateFindingValue: 'must-not-enter-readable-report' },
          { name: 'Example Platform', roles: ['application_platform'] },
          { name: 'Example Runtime', roles: ['framework_runtime'] },
          { name: 'Example Dependency', roles: ['embedded_dependency'] },
        ],
      },
    },
    networkContext: {
      contextVersion: 1,
      version: 1,
      status: 'partial',
      complete: false,
      truncated: true,
      limitations: ['One bounded network record was omitted.'],
      endpoint: { address: '192.0.2.20', family: 4, selectedFrom: 'dns_a' },
      rdap: { data: { rawNetworkMarker: 'must-not-enter-readable-report' } },
      network: { name: 'Example network', holder: 'Example holder', cidrs: ['192.0.2.0/24'] },
    },
    diagnostics: {
      version: 8,
      privateDiagnostic: 'must-not-enter-readable-report',
      rdap: { status: 'success', registrar: { status: 'success' } },
      whois: { status: 'partial' },
      availability: { status: 'complete' },
    },
    ...overrides,
  };
}

function object(value: unknown): JsonObject {
  assert.ok(isJsonObject(value));
  return value;
}

const reportFacts = buildDecisionFacts([{
  id: 'lookup-decision:registration',
  question: 'What do the registration publications establish?',
  conclusion: 'The bounded publications require [review](https://untrusted.example) <script>ignored</script>.',
  importance: 'high',
  evidenceState: 'partial',
  freshness: 'current',
  consistency: 'contradictory',
  contributors: [{
    id: 'evidence:rdap',
    label: 'Registry RDAP',
    provenance: 'provider_reported',
    evidenceState: 'observed',
    references: ['#registry', 'lookup-evidence:rdap'],
    observedAt: '2026-07-26T01:02:03.000Z',
    limitations: ['Source order does not decide authority.'],
  }],
  references: ['#registry', 'lookup-evidence:rdap'],
  contradictions: ['Separately attributed values differ.'],
  limitations: ['Source order does not decide authority.'],
  nextActions: [{
    id: 'review-registration',
    label: 'Review registration evidence',
    reason: 'The attributed values differ.',
    expectedOutcome: 'Record whether the disagreement remains unresolved.',
    href: '#registry',
    importance: 'high',
  }],
}, {
  id: 'lookup-evidence:http',
  question: 'What did HTTP establish?',
  conclusion: 'HTTP was unavailable for this Lookup.',
  importance: 'medium',
  evidenceState: 'unavailable',
  freshness: 'unknown',
  consistency: 'not_applicable',
  contributors: [{
    id: 'evidence:http',
    label: 'HTTP',
    provenance: 'direct_observation',
    evidenceState: 'unavailable',
    references: ['#evidence-http', 'lookup-evidence:http'],
    observedAt: null,
    limitations: ['The source returned no retained result.'],
  }],
  references: ['#evidence-http', 'lookup-evidence:http'],
  contradictions: [],
  limitations: ['The source returned no retained result.'],
  nextActions: [],
}]);

describe('browser-local readable Lookup report', () => {
  test('projects known normalized evidence before formatting and does not mutate the response', () => {
    const source = lookupResponse();
    const before = structuredClone(source);
    const projected = projectLookupForReadableReport(source);
    const serialized = JSON.stringify(projected);

    assert.equal(serialized.includes('rawRegistryMarker'), false);
    assert.equal(serialized.includes('private-contact@example.test'), false);
    assert.equal(serialized.includes('registrar-contact@example.test'), false);
    assert.equal(serialized.includes('whois-contact@example.test'), false);
    assert.equal(serialized.includes('privateDiagnostic'), false);
    assert.equal(serialized.includes('rawNetworkMarker'), false);
    assert.equal(serialized.includes('REGISTRAR-1'), false);
    assert.equal(serialized.includes('must-not-enter-readable-report'), false);
    const availability = object(projected.availability);
    const technology = object(availability.technologyProfile);
    assert.deepEqual(
      (technology.findings as JsonObject[]).map((finding) => [finding.name, finding.roles]),
      [
        ['Example Edge', ['observed_edge']],
        ['Example Platform', ['application_platform']],
        ['Example Runtime', ['framework_runtime']],
        ['Example Dependency', ['embedded_dependency']],
      ],
    );
    const whois = object(projected.whois);
    const whoisParsed = object(whois.parsed);
    assert.deepEqual(whoisParsed.registrar, { name: 'Example Registrar' });
    const dns = object(availability.dns);
    const records = object(dns.records);
    assert.ok(Array.isArray(records.soa));
    const soa = object(records.soa[0]);
    assert.equal(soa.nsname, 'ns1.example.test');
    assert.equal(soa.serial, 2026072601);
    assert.deepEqual(source, before);
  });

  test('dates the readable WHOIS publication at the registry without copying the referral chain', () => {
    const discoveryAt = '2026-07-26T01:02:01.000Z';
    const registryAt = '2026-07-26T01:02:03.000Z';
    const authoritativeHop = 'whois.registry.example';
    const source = lookupResponse({
      rdap: {
        fetchedAt: '2026-07-26T01:02:04.000Z',
        parsed: { domain: 'example.test', lifecycle: { createdDate: '2020-01-01' } },
      },
      whois: {
        parsed: {
          domainName: 'example.test', authoritativeHop, chainStatus: 'complete',
          createdDateIso: '2026-07-26T01:02:02.000Z',
        },
        chain: [
          { server: 'whois.iana.org', queriedAt: discoveryAt },
          { server: authoritativeHop, queriedAt: registryAt, response: 'private registry response' },
          { server: 'whois.registrar.example', queriedAt: '2026-07-26T01:02:05.000Z' },
        ],
      },
      diagnostics: {
        rdap: { status: 'success' }, availability: { status: 'complete' },
        whois: { status: 'complete', queriedAt: discoveryAt, authoritativeHop },
      },
    });
    const report = buildLookupReadableReport(source, {
      generatedAt: '2026-07-26T02:00:00.000Z',
      decisionFacts: reportFacts,
    }).replaceAll('\\', '');
    assert.ok(report.includes('**Queried:** ' + registryAt));
    assert.ok(report.includes('**Created:** Conflict'));
    const projected = object(projectLookupForReadableReport(source).whois);
    assert.equal(projected.queriedAt, registryAt);
    assert.equal(projected.chain, undefined);
    assert.doesNotMatch(JSON.stringify(projected), /private registry response/);
  });

  test('does not turn a malformed WHOIS clock into a missing one or repeat its text', () => {
    const source = lookupResponse();
    const badTime = 'private malformed clock';
    const projected = projectLookupForReadableReport({
      ...source, whois: { ...source.whois, queriedAt: badTime },
    });
    assert.equal(object(projected.whois).queriedAt, '');
    assert.doesNotMatch(JSON.stringify(projected), /private malformed clock/);
    const missing = projectLookupForReadableReport({ ...source, whois: { parsed: {} } });
    assert.equal(object(missing.whois).queriedAt, null);
  });

  test('renders bounded source health, Risk explanation, truncation, and limitations without private fields', () => {
    const source = lookupResponse();
    const report = buildLookupReadableReport(source, {
      applicationVersion: '1.35.0',
      generatedAt: '2026-07-26T02:00:00.000Z',
      decisionFacts: reportFacts,
      risk: {
        modelVersion: 6,
        score: 42,
        factors: [{
          label: 'Hostile [factor](https://untrusted.example) <script>alert(1)</script>',
          delta: 15,
        }],
      },
    });

    assert.match(report, /^# Lookup evidence report/u);
    assert.match(report, /Generated:\*\* 2026\\-07\\-26T02\\:00\\:00\\\.000Z/u);
    assert.match(report, /Generator:\*\* WHOISleuth 1\\\.35\\\.0/u);
    assert.match(report, /Project:\*\* https\\:\/\/github\\\.com\/slicedearth\/whoisleuth/u);
    assert.match(report, /Risk score:\*\* 42\/100/u);
    assert.match(report, /Risk model:\*\* v6/u);
    assert.match(report, /Risk factors:\*\* Hostile/u);
    assert.match(report, /Source status:\*\* Partial/u);
    assert.match(report, /### Registrar RDAP/u);
    assert.match(report, /## Registry interpretation/u);
    assert.match(report, /Lifecycle:\*\* Registered/u);
    assert.match(report, /Registry RDAP disclosure:\*\* Unavailable/u);
    assert.match(report, /registrar\\\.example\\\.test\/domain\/example\\\.test/u);
    assert.match(report, /Server-declared truncation:\*\* Yes/u);
    assert.match(report, /Truncated response:\*\* Yes/u);
    assert.match(report, /One bounded network record was omitted/u);
    assert.match(report, /SOA primary server:\*\* ns1\\\.example\\\.test/u);
    assert.match(report, /SOA serial:\*\* 2026072601/u);
    assert.match(report, /Observed edge, CDN, reverse proxy or WAF:\*\* Example Edge/u);
    assert.match(report, /Application-platform indicators:\*\* Example Platform/u);
    assert.match(report, /Framework or runtime indicators:\*\* Example Runtime/u);
    assert.match(report, /Embedded or third-party dependencies:\*\* Example Dependency/u);
    assert.match(report, /heuristic review priority/u);
    assert.match(report, /## Canonical Decision Facts/u);
    assert.ok(report.includes(`whoisleuth\\.lookup\\-readable\\-report v${LOOKUP_READABLE_REPORT_VERSION}`));
    assert.match(report, /2 of 2 included; 0 omitted/u);
    assert.match(report, /lookup\\-decision\\:registration/u);
    assert.match(report, /observed 2026\\-07\\-26T01\\:02\\:03\\.000Z/u);
    assert.match(report, /Generated with WHOISleuth 1\.35\.0/u);
    assert.doesNotMatch(report, /must-not-enter-readable-report/u);
    assert.doesNotMatch(report, /contact@example\.test/u);
    assert.doesNotMatch(report, /REGISTRAR-1/u);
    assert.doesNotMatch(report, /<script>|\]\(https:\/\//iu);
    assert.ok(new TextEncoder().encode(report).byteLength <= MAX_LOOKUP_READABLE_REPORT_BYTES);
  });

  test('reports absent technology roles as unreported without inventing indicators', () => {
    const source = lookupResponse();
    const availability = source.availability as unknown as Record<string, unknown>;
    delete availability.technologyProfile;
    const report = buildLookupReadableReport(source, {
      applicationVersion: '1.35.0',
      generatedAt: '2026-07-26T02:00:00.000Z',
      decisionFacts: reportFacts,
    });

    assert.match(report, /Observed edge, CDN, reverse proxy or WAF:\*\* Not reported/u);
    assert.match(report, /Application-platform indicators:\*\* Not reported/u);
    assert.match(report, /Framework or runtime indicators:\*\* Not reported/u);
    assert.match(report, /Embedded or third-party dependencies:\*\* Not reported/u);
    assert.doesNotMatch(report, /Example (?:Edge|Platform|Runtime|Dependency)/u);
  });

  test('omits absent view-model fields before applying the strict portable JSON contract', () => {
    const completeSource = lookupResponse({
      rdap: {
        parsed: { handle: 'REGISTRY-1' },
        registrarRdap: {
          status: 'success',
          parsed: { domain: 'report.example.test' },
        },
      },
      whois: { parsed: {}, chain: [] },
      availability: {
        state: 'registered',
        confidence: 'high',
      },
    });
    const { inputHostname: _omittedInputHostname, ...source } = completeSource;

    const projected = projectLookupForReadableReport(source);
    const pending: unknown[] = [projected];
    while (pending.length) {
      const current = pending.pop();
      assert.notEqual(current, undefined);
      if (Array.isArray(current)) pending.push(...current);
      else if (isJsonObject(current)) pending.push(...Object.values(current));
    }
    assert.doesNotThrow(() => buildLookupReadableReport(source, {
      generatedAt: '2026-07-26T02:00:00.000Z',
      decisionFacts: reportFacts,
    }));
  });

  test('uses a deterministic safe filename', () => {
    assert.equal(
      lookupReadableReportFilename(
        lookupResponse({ registrableDomain: '../Unsafe Name.example.test' }),
        Date.parse('2026-07-26T03:04:05.006Z'),
      ),
      'whoisleuth-lookup-report-unsafe-name.example.test-2026-07-26T03-04-05-006Z.md',
    );
  });

  test('can omit only the readable generator footer', () => {
    const report = buildLookupReadableReport(lookupResponse(), {
      applicationVersion: '1.35.0',
      generatedAt: '2026-07-26T02:00:00.000Z',
      includeAttribution: false,
      decisionFacts: reportFacts,
    });

    assert.match(report, /# Lookup evidence report/u);
    assert.match(report, /Generator:\*\* WHOISleuth 1\\\.35\\\.0/u);
    assert.doesNotMatch(report, /Generated with WHOISleuth/u);
  });

  test('distinguishes an inspected page without a password field from incomplete inspection', () => {
    const source = lookupResponse();
    for (const [page, hasPasswordField, expected] of [
      ['complete', true, 'Yes'],
      ['complete', false, 'No'],
      ['partial', false, 'Unknown'],
      ['unavailable', false, 'Unknown'],
      [null, false, 'Unknown'],
    ] as const) {
      const report = buildLookupReadableReport({
        ...source,
        availability: {
          ...source.availability,
          http: { status: 'success', bodyInspected: page === 'complete', response: { status: page === 'unavailable' ? 403 : 200 } },
          hasPasswordField,
          ...(page ? { webCollectionQuality: capturedWebCollectionQuality(page, 'unknown') } : {}),
        },
      }, { generatedAt: '2026-07-26T02:00:00.000Z', decisionFacts: reportFacts });
      assert.ok(report.includes(`**Password field observed:** ${expected}\n`), `${page}: ${expected}`);
    }
  });

  test('retains direct official notice evidence without turning provider standing into a domain verdict', () => {
    const report = buildLookupReadableReport(lookupResponse({
      rdap: {
        parsed: { domain: 'EXAMPLE.TEST', registrarIanaId: '900003' },
      },
      whois: {
        parsed: { domainName: 'EXAMPLE.TEST', registrarIanaId: '900003' },
        chain: [],
      },
      registrarStanding: buildRegistrarStanding({
        registrarIanaId: '900003',
        now: new Date('2026-09-03T12:00:00.000Z'),
      }) as unknown as JsonObject,
    }), {
      generatedAt: '2026-09-03T12:00:00.000Z',
      decisionFacts: reportFacts,
    });

    assert.match(report, /Official notice 1/u);
    assert.match(report, /Termination issued 2026\\-07\\-13/u);
    assert.ok(report.includes('www\\.icann\\.org/uploads/compliance\\_notice/attachment/90000001'));
    assert.match(report, /not whether this domain is malicious/iu);
    assert.doesNotMatch(report, /proves? (?:the )?domain (?:is )?malicious/iu);

    const unavailable = buildLookupReadableReport(lookupResponse({
      rdap: { parsed: { domain: 'EXAMPLE.TEST', registrarIanaId: '900003' } },
      whois: { parsed: {}, chain: [] },
      registrarStanding: buildRegistrarStanding({
        registrarIanaId: '900003',
        catalogue: {},
        now: new Date('2026-09-03T12:00:00.000Z'),
      }) as unknown as JsonObject,
    }), {
      generatedAt: '2026-09-03T12:00:00.000Z',
      decisionFacts: reportFacts,
    });
    assert.match(unavailable, /Unavailable because the retained catalogue could not be validated/u);
    assert.doesNotMatch(unavailable, /None in the reviewed current-year catalogue/u);
  });

  test('requires the already-built canonical facts for domain reports', () => {
    assert.throws(
      () => buildLookupReadableReport(lookupResponse(), {
        generatedAt: '2026-07-26T02:00:00.000Z',
      }),
      /require canonical Decision Facts/iu,
    );
  });

  test('renders a bounded IP report with registration, reverse-DNS, and source health', () => {
    const source = lookupResponse({
      query: '192.0.2.8',
      type: 'ipv4',
      inputHostname: '',
      registrableDomain: '',
      isSubdomain: false,
      rdap: {
        rdapServer: 'https://rdap.example.test/ip/192.0.2.8?discard=this',
        transportSecurity: 'https',
        upstreamStatus: 200,
        fetchedAt: '2026-07-29T01:02:03.000Z',
        data: { raw: 'excluded' },
        parsed: {
          handle: 'NET-192-0-2-0-1',
          name: 'Example Network',
          startAddress: '192.0.2.0',
          endAddress: '192.0.2.255',
          cidrs: ['192.0.2.0/24'],
          cidrsTruncated: false,
          country: 'AU',
          networkType: 'DIRECT ALLOCATION',
          statuses: ['active'],
          lifecycle: {
            createdDateIso: '2001-02-03T04:05:06.000Z',
            updatedDateIso: '2024-05-06T07:08:09.000Z',
          },
          entitiesByRole: { registrant: [{ emails: ['private@example.test'] }] },
        },
      },
      reverseDns: {
        version: 1,
        status: 'partial',
        observedAt: '2026-07-29T01:02:04.000Z',
        scanMode: 'deep',
        complete: false,
        truncated: true,
        limitations: ['One PTR answer was omitted.'],
        records: { ptr: ['edge.example.test'] },
        raw: 'excluded',
      },
      diagnostics: {
        version: 8,
        rdap: { status: 'success' },
        whois: { status: 'unsupported' },
        availability: { status: 'not_applicable' },
        reverseDns: { status: 'partial' },
      },
    });
    const projected = projectLookupForReadableReport(source);
    const report = buildLookupReadableReport(source, {
      applicationVersion: '1.35.0',
      generatedAt: '2026-07-29T02:00:00.000Z',
    });

    assert.match(report, /^# IP evidence report/u);
    assert.match(report, /192\\\.0\\\.2\\\.0 to 192\\\.0\\\.2\\\.255/u);
    assert.match(report, /192\\\.0\\\.2\\\.0\/24/u);
    assert.match(report, /edge\\\.example\\\.test/u);
    assert.match(report, /Reverse DNS:\*\* partial/u);
    assert.match(report, /WHOIS:\*\* unsupported/u);
    assert.match(report, /Generator:\*\* WHOISleuth 1\\\.35\\\.0/u);
    assert.match(report, /One PTR answer was omitted/u);
    const slow = buildLookupReadableReport(source, { generatedAt: '2026-07-29T01:02:03.000Z' }).replaceAll('\\', '');
    assert.match(slow, /Reverse DNS: observation time withheld.*later than the export/u);
    assert.ok(!slow.includes('2026-07-29T01:02:04.000Z'));
    assert.ok(slow.includes('edge.example.test'));
    assert.ok(slow.includes('RDAP fetched:** 2026-07-29T01:02:03.000Z'));
    assert.match(report, /Generated with WHOISleuth 1\.35\.0/u);
    assert.equal(JSON.stringify(projected).includes('private@example.test'), false);
    assert.equal(JSON.stringify(projected).includes('"raw"'), false);
    assert.doesNotMatch(report, /private@example\.test|discard=this|Canonical Decision Facts/u);
  });

  test('renders a bounded ASN report without inventing reverse-DNS context', () => {
    const source = lookupResponse({
      query: 'AS64496',
      type: 'asn',
      inputHostname: '',
      registrableDomain: '',
      isSubdomain: false,
      rdap: {
        upstreamStatus: 200,
        fetchedAt: '2026-07-29T01:02:03.000Z',
        parsed: {
          handle: 'AS64496',
          name: 'Example Autonomous System',
          startAutnum: 64496,
          endAutnum: 64500,
          country: 'AU',
          autnumType: 'DIRECT ALLOCATION',
          statuses: ['active'],
          lifecycle: {
            createdDate: '2003-04-05T06:07:08Z',
            updatedDate: '2024-05-06T07:08:09Z',
          },
          entitiesByRole: { abuse: [{ emails: ['private@example.test'] }] },
        },
      },
      diagnostics: {
        version: 8,
        rdap: { status: 'partial' },
        whois: { status: 'unavailable' },
        availability: { status: 'not_applicable' },
      },
    });
    const report = buildLookupReadableReport(source, {
      applicationVersion: '1.35.0',
      generatedAt: '2026-07-29T02:00:00.000Z',
    });

    assert.match(report, /^# ASN evidence report/u);
    assert.match(report, /64496 to 64500/u);
    assert.match(report, /DIRECT ALLOCATION/u);
    assert.match(report, /RDAP:\*\* partial/u);
    assert.match(report, /WHOIS:\*\* unavailable/u);
    assert.match(report, /Generator:\*\* WHOISleuth 1\\\.35\\\.0/u);
    assert.doesNotMatch(report, /Reverse DNS context|private@example\.test|Canonical Decision Facts/u);
  });

  test('network reports distinguish missing RDAP times from late and rejected ones', () => {
    const generatedAt = '2026-07-29T01:02:03.000Z';
    for (const [type, query] of [['ipv4', '192.0.2.8'], ['ipv6', '2001:db8::8'], ['asn', 'AS64496']] as const) {
      const report = (fetchedAt?: string) => buildLookupReadableReport(lookupResponse({
        type, query, inputHostname: '', registrableDomain: '', isSubdomain: false,
        generatedAt: '2026-07-29T01:02:04.000Z',
        rdap: { parsed: {}, ...(fetchedAt ? { fetchedAt } : {}) },
        diagnostics: { rdap: { status: 'success' }, whois: { status: 'unsupported' } },
      }), { generatedAt }).replaceAll('\\', '');
      assert.match(report('2026-07-29T01:02:04.000Z'), /RDAP: observation time withheld.*later than the export/u);
      assert.match(report('2026-07-29T01:02:04.001Z'), /RDAP: observation time withheld.*could not be verified/u);
      assert.doesNotMatch(report(), /RDAP: observation time withheld/u);
    }
  });

  test('can omit the readable generator footer from network identifier reports', () => {
    const report = buildLookupReadableReport(lookupResponse({
      query: 'AS64496',
      type: 'asn',
      inputHostname: '',
      registrableDomain: '',
      isSubdomain: false,
      diagnostics: {
        version: 8,
        rdap: { status: 'unavailable' },
        whois: { status: 'unsupported' },
        availability: { status: 'not_applicable' },
      },
    }), {
      applicationVersion: '1.35.0',
      generatedAt: '2026-07-29T02:00:00.000Z',
      includeAttribution: false,
    });

    assert.match(report, /# ASN evidence report/u);
    assert.match(report, /Generator:\*\* WHOISleuth 1\\\.35\\\.0/u);
    assert.doesNotMatch(report, /Generated with WHOISleuth|Canonical Decision Facts/u);
  });
});
