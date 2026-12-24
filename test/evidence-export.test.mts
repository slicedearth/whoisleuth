import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import * as evidence from '../frontend/src/lib/analysis/evidence-export.ts';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parseLookupEvidenceReplay } from '../frontend/src/lib/analysis/lookup-evidence-replay.ts';
import { validateLookupEvidenceArtifactStructure } from '../cli/artifact-validation/lookup-evidence.mts';
import { buildLookupEvidenceReport } from '../lib/evidence-report.mts';
import { analyzeStructuredDataIdentity } from '../lib/structured-data-identity.mts';
import { analyzeCredentialSurfaceProfile } from '../lib/credential-surface-profile.mts';
import { analyzePageRole } from '../lib/page-role-profile.mts';
import { analyzeClientBehavior } from '../lib/client-behavior-profile.mts';
import { arrayValue, recordValue, requiredValue } from './value-assertions.mts';
import {
  httpDeliveryMetadataFixture,
  pagePublicationMetadataFixture,
} from './homepage-metadata-fixtures.mts';
import { buildFixtureRegistrarStanding as buildRegistrarStanding } from './registrar-standing-fixture.mts';

function fixtureResponse(): Record<string, unknown> {
  return {
    query: 'login.example.com',
    type: 'domain',
    inputHostname: 'login.example.com',
    registrableDomain: 'example.com',
    isSubdomain: true,
    registrarStanding: buildRegistrarStanding({
      registrarIanaId: '999',
      now: new Date('2026-09-03T12:00:00.000Z'),
    }),
    rdap: {
      rdapServer: 'https://rdap.example/domain/example.com',
      transportSecurity: 'https',
      upstreamStatus: 200,
      fetchedAt: '2026-07-11T01:02:03.000Z',
      attempts: [{
        endpoint: 'https://rdap.example/domain/example.com?token=must-not-export#private', transportSecurity: 'https',
        status: 200, outcome: 'success', detail: 'The endpoint returned the requested RDAP object.', selected: true,
        authorization: 'Bearer must-not-export', cookie: 'session=must-not-export',
      }],
      parsed: {
        domain: 'EXAMPLE.COM',
        handle: 'REGISTRY-OBJECT',
        registrar: { name: 'Example Registrar' },
        registrarIanaId: '999',
        nameservers: ['NS1.EXAMPLE'],
        lifecycle: {
          createdDate: '2020-01-01T00:00:00Z',
          expiryDate: '2030-01-01T00:00:00Z',
        },
        dnssec: 'Signed',
        statuses: ['clientTransferProhibited'],
        linksTruncated: true,
        noticesTruncated: false,
        events: [{ action: 'registration', date: '2020-01-01T00:00:00Z' }],
        registrant: {
          name: 'Private Registrant Marker',
          email: 'private-registrant@example.test',
          phone: '+61 2 5550 0100',
          address: '1 Private Street',
        },
        entitiesByRole: {
          registrant: [{ vcardArray: ['vcard', [['fn', {}, 'text', 'Private VCard Marker']]] }],
        },
      },
      data: {
        objectClassName: 'domain',
        ldhName: 'EXAMPLE.COM',
        entities: [{ vcardArray: ['vcard', [['email', {}, 'text', 'private-raw@example.test']]] }],
      },
      registrarRdap: {
        status: 'success', endpoint: 'https://registrar.example/domain/example.com',
        data: { ldhName: 'EXAMPLE.COM', privateTestValue: 'not part of the structured export' },
        parsed: {
          domain: 'EXAMPLE.COM', handle: 'REGISTRAR-OBJECT',
          registrar: { name: 'EXAMPLE REGISTRAR' }, registrarIanaId: '999',
          lifecycle: { createdDate: '2020-01-01', expiryDate: '2031-01-01' },
          dnssec: 'Signed', statuses: ['client transfer prohibited'], nameservers: ['ns1.example.'],
          entitiesByRole: { abuse: [{ email: 'private-nested@example.test' }] },
        },
      },
    },
    whois: {
      parsed: {
        domainName: 'EXAMPLE.COM',
        registrar: 'Example Registrar',
        nameservers: ['ns1.example.'],
        createdDate: '2020-01-01',
        chainStatus: 'complete',
        authoritativeHop: 'whois.registry.example',
        registrantName: 'Private WHOIS Marker',
        registrantEmail: 'private-whois@example.test',
      },
      chain: [
        { server: 'whois.iana.org', queriedAt: '2026-07-11T01:02:03.000Z', response: 'refer: whois.registry.example', cookie: 'must-not-export' },
        { server: 'whois.registry.example', queriedAt: '2026-07-11T01:02:04.000Z', response: 'Domain Name: EXAMPLE.COM', authorization: 'must-not-export' },
      ],
    },
    networkContext: {
      contextVersion: 1, version: 1, status: 'success', observedAt: '2026-07-11T01:02:06.000Z',
      scanMode: 'deep', source: 'ip_rdap', durationMs: 18, complete: true, truncated: false,
      limitations: ['The selected address can represent shared edge infrastructure.'],
      diagnostics: { requestCount: 1, addressSource: 'tls_connection', httpStatus: 200, cidrCount: 1 },
      detail: 'The selected endpoint address was mapped to its network registration.',
      endpoint: { address: '93.184.216.34', family: 4, selectedFrom: 'tls_connection' },
      rdap: {
        endpoint: 'https://network.example/ip/93.184.216.34?token=must-not-export#private', transportSecurity: 'https',
        httpStatus: 200, fetchedAt: '2026-07-11T01:02:06.000Z',
        attempts: [{ endpoint: 'https://network.example/ip/93.184.216.34?token=must-not-export', transportSecurity: 'https', status: 200, outcome: 'success', detail: null, selected: true }],
      },
      network: {
        handle: 'NET-EXAMPLE', name: 'Example edge network', holder: 'Example network holder',
        cidrs: ['93.184.216.0/24'], startAddress: '93.184.216.0', endAddress: '93.184.216.255',
        country: 'AU', networkType: 'ALLOCATED', databaseUpdatedAt: '2026-07-10T00:00:00.000Z',
        rawContacts: [{ email: 'must-not-export@example.test' }],
      },
      unknownImportedField: 'must not export',
    },
    reverseDns: {
      version: 1, status: 'success', source: 'reverse_dns',
      observedAt: '2026-07-11T01:02:06.000Z', scanMode: 'deep',
      durationMs: 8, complete: true, truncated: false,
      limitations: ['PTR names are operator-published routing context and do not prove hosting control.'],
      diagnostics: { ptr: { status: 'success', count: 1 } },
      records: { ptr: ['edge.example.test'], privateField: 'must-not-export' },
      unknownImportedField: 'must-not-export',
    },
    securityTxt: {
      securityTxtVersion: 1, version: 1, state: 'present', status: 'success',
      observedAt: '2026-07-11T01:02:07.000Z', scanMode: 'deep', source: 'security_txt',
      durationMs: 12, complete: true, truncated: false, limitations: [],
      detail: 'A current security disclosure file was published for this hostname.',
      requestedUrl: 'https://login.example.com/.well-known/security.txt',
      finalUrl: 'https://login.example.com/.well-known/security.txt#discarded',
      httpStatus: 200, redirectCount: 0, expiresAt: '2027-01-01T00:00:00Z',
      signed: false, canonicalMatches: true,
      contacts: ['mailto:security@example.test', 'javascript:must-not-export'],
      policies: ['https://login.example.com/security-policy'], encryption: ['openpgp4fpr:0123456789ABCDEF'],
      canonical: ['https://login.example.com/.well-known/security.txt'], preferredLanguages: ['en'],
      rawBody: 'must-not-export-security-txt-body', unknownImportedField: 'must not export',
    },
    sslbl: {
      sslblVersion: 1,
      source: 'sslbl',
      status: 'success',
      verdict: 'listed',
      complete: true,
      observedAt: '2026-07-11T01:02:08.000Z',
      fingerprintSha1: '3'.repeat(40),
      referenceUrl: `https://sslbl.abuse.ch/ssl-certificates/sha1/${'3'.repeat(40)}/?discard=yes`,
      snapshot: {
        sourceUpdatedAt: '2026-07-11T00:00:00.000Z',
        generatedAt: '2026-07-11T00:05:00.000Z',
        ageSeconds: 3600,
        entryCount: 10_000,
        digestSha256: '4'.repeat(64),
        rawReasons: ['must-not-export'],
      },
      detail: 'The observed leaf certificate appears in the local snapshot.',
      limitations: ['A match does not prove current activity.'],
      unknownImportedField: 'must-not-export',
    },
    availability: {
      applicable: true,
      domain: 'example.com',
      state: 'registered',
      registrar: { name: 'Availability Registrar Marker' },
      registrant: {
        name: 'Availability Registrant Marker',
        email: 'availability-private@example.test',
        phone: '+61 2 5550 0199',
        address: '99 Availability Street',
      },
      abuse: { email: 'availability-abuse@example.test' },
      hasMx: true,
      dns: {
        version: 1,
        status: 'success',
        source: 'dns',
        complete: true,
        truncated: false,
        records: {
          https: [{
            type: 'HTTPS',
            owner: 'example.com',
            ttl: 300,
            priority: 1,
            mode: 'service',
            target: 'example.com',
            targetIsOwner: true,
            serviceUnavailable: false,
            compatible: true,
            parametersIgnored: false,
            parameters: {
              mandatory: [1],
              alpn: ['h2'],
              noDefaultAlpn: false,
              port: null,
              ipv4hint: [],
              ipv6hint: [],
              opaque: [{ key: 5, name: 'ech', length: 24 }],
              unknownKeys: [],
              unsupportedMandatoryKeys: [],
            },
          }],
        },
        diagnostics: { https: { status: 'success', error: null, truncated: false, discarded: 0 } },
      },
      http: {
        version: 1,
        status: 'success',
        source: 'http',
        observedAt: '2026-07-11T01:02:05.000Z',
        finalUrl: 'https://example.com/',
        redirectCount: 0,
        response: {
          status: 200,
          contentType: 'text/html',
          bodyHash: {
            algorithm: 'sha256',
            value: 'a'.repeat(64),
            scope: 'complete-body',
            bytes: 22,
          },
        },
      },
      tls: {
        version: 1,
        profileVersion: 1,
        status: 'success',
        observedAt: '2026-07-11T01:02:05.000Z',
        scanMode: 'deep',
        source: 'tls',
        complete: true,
        truncated: false,
        connectedAddress: '93.184.216.34',
        sniHost: 'example.com',
        protocol: 'TLSv1.3',
        cipher: { standardName: 'TLS_AES_256_GCM_SHA384' },
        authorization: { authorized: true, error: null },
        hostname: { matches: true, error: null },
        validity: { status: 'valid' },
        certificate: {
          fingerprintSha256: '2'.repeat(64),
          subjectAltNames: {
            dnsNames: ['example.com'],
            ipAddresses: ['93.184.216.34'],
            classes: {
              dns: 1,
              ip: 1,
              email: 1,
              uri: 1,
              directoryName: 1,
              registeredId: 1,
              otherName: 1,
              unclassified: 1,
            },
            truncated: false,
          },
        },
        chain: [],
        findings: [],
      },
      pageIdentity: {
        identityVersion: 3,
        version: 1,
        status: 'success',
        observedAt: '2026-07-11T01:02:05.000Z',
        scanMode: 'deep',
        source: 'html',
        complete: true,
        truncated: false,
        limitations: ['Static HTML metadata only; JavaScript-rendered changes are not evaluated.'],
        diagnostics: { tagsExamined: 4, discardedUrls: 0, formsObserved: 1 },
        documentLanguage: 'en',
        canonical: { url: 'https://example.com/', queryOmitted: true, pathTruncated: false },
        metaRefresh: null,
        openGraph: { title: 'Example', siteName: 'Example site', url: null },
        generator: null,
        forms: { count: 1, postCount: 1, insecureActionCount: 0, externalActionOrigins: [], truncated: false },
        resources: { count: 2, byType: { image: 1, script: 1, stylesheet: 0, link: 0, frame: 0, media: 0, object: 0 }, externalOrigins: ['https://cdn.example'], truncated: false },
        embeddedOrigins: [],
        contactDomains: ['example.com'],
        downloads: { count: 0, explicitCount: 0, riskyCount: 0, externalOrigins: [], riskyFileTypes: [], truncated: false },
        trackingIdentifiers: [{ type: 'tag-container', value: 'GTM-AB12' }],
        fingerprints: {
          fingerprintVersion: 1,
          exact: { algorithm: 'sha256', value: 'a'.repeat(64), scope: 'complete-body', bytes: 22, source: 'captured-response-bytes' },
          normalizedHtml: { algorithm: 'sha256', value: 'b'.repeat(64), tokenCount: 12, truncated: false },
          visibleText: { algorithm: 'simhash64-v1', value: 'c'.repeat(16), tokenCount: 4, featureCount: 2, truncated: false },
          domStructure: {
            algorithm: 'sha256',
            value: 'd'.repeat(64),
            nodeCount: 8,
            parser: 'static-tag-sequence-v1',
            truncated: false,
            similarity: {
              algorithm: 'simhash64-v1', value: '2'.repeat(16), tokenCount: 8, featureCount: 6, truncated: false,
            },
          },
          formStructure: { algorithm: 'sha256', value: 'e'.repeat(64), formCount: 1, controlCount: 2, truncated: false },
          resourceHosts: { algorithm: 'set-sha256', value: 'f'.repeat(64), values: ['cdn.example'], truncated: false },
          identifiers: { algorithm: 'set-sha256', value: '1'.repeat(64), values: [{ type: 'tag-container', value: 'GTM-AB12' }], truncated: false },
          complete: true, truncated: false, limitations: [],
        },
      },
      credentialSurfaceProfile: {
        credentialSurfaceVersion: 1, version: 1, status: 'success', observedAt: '2026-07-11T01:02:05.000Z',
        scanMode: 'deep', source: 'html', complete: true, truncated: false,
        limitations: ['Fixed semantic categories and counts only.'],
        diagnostics: { formsObserved: 1, inputsObserved: 2, classifiedInputs: 2, unclassifiedActions: 0 },
        forms: {
          count: 1,
          methods: { missing: 0, get: 0, post: 1, dialog: 0, other: 0 },
          actions: { sameOrigin: 0, external: 1, missing: 0, cleartext: 0, unclassified: 0 },
        },
        inputs: {
          count: 2,
          classifiedCount: 2,
          categories: { password: 1, email: 1, username: 0, one_time_code: 0, payment: 0 },
        },
      },
      structuredDataIdentity: {
        structuredDataVersion: 1, version: 1, status: 'success', observedAt: '2026-07-11T01:02:05.000Z',
        scanMode: 'deep', source: 'html', complete: true, truncated: false,
        limitations: ['Publisher-declared metadata does not prove identity.'],
        diagnostics: { scriptsObserved: 1, entities: 1 },
        entities: [{
          types: ['Organization'],
          name: 'Example publisher',
          declaredOrigin: 'https://example.com',
          sameAsHosts: ['social.example'],
        }],
      },
      technologyProfile: {
        profileVersion: 3, version: 1, status: 'success', observedAt: '2026-07-11T01:02:05.000Z',
        scanMode: 'deep', source: 'derived', complete: true, truncated: false,
        limitations: ['Curated signature matching is selective.'], diagnostics: { findings: 1 },
        findings: [{
          id: 'fixture-framework', name: 'Fixture Framework', category: 'web framework', confidence: 'high',
          evidence: [{ source: 'static HTML', description: 'Static markup contains a fixture framework marker.' }],
        }],
        browserLibraryProfile: {
          profileVersion: 1, version: 1, status: 'success', observedAt: '2026-07-11T01:02:05.000Z',
          scanMode: 'deep', source: 'derived', complete: true, truncated: false,
          catalog: {
            name: 'Retire.js',
            version: 'retire.js-5.4.3',
            sourceRevision: '56ea22d889656f4fbfe47b7df58d410a06ea59b7',
          },
          limitations: ['An advisory match does not prove exploitability.'],
          diagnostics: { findings: 1, advisoryMatches: 1 },
          findings: [{
            id: 'fixture-library',
            name: 'fixture-library',
            apparentVersion: '1.2.3',
            detectionMethods: ['script filename'],
            advisoryCount: 1,
            highestSeverity: 'high',
            advisoryIdentifiers: ['CVE-0000-0000'],
            weaknessClasses: ['CWE-000'],
          }],
        },
      },
      securityPosture: {
        postureVersion: 1, version: 1, status: 'partial', observedAt: '2026-07-11T01:02:05.000Z',
        scanMode: 'deep', source: 'derived', complete: false, truncated: false,
        limitations: ['Passive point-in-time interpretation.'],
        summary: { observed: 1, potentialExposure: 1, observedAbsence: 0, unavailable: 0 },
        findings: [{
          id: 'fixture-header', category: 'response headers', state: 'observed_absence', tone: 'review',
          label: 'Fixture header not observed', detail: 'The selected response did not include the fixture header.',
          evidence: ['Selected HTTP response headers'],
        }],
      },
    },
    diagnostics: {
      version: 4,
      rdap: {
        status: 'success', errorCode: null, attempts: [],
        registrar: { status: 'success', endpoint: 'https://registrar.example/domain/example.com' },
      },
      whois: { status: 'complete', errorCode: null },
      availability: { status: 'complete', errorCode: null, resultState: 'registered' },
    },
  };
}

describe('lookup evidence export', () => {
  test('qualifies portable registration sets when validation or the entry limit drops a member', () => {
    const source = fixtureResponse();
    recordValue(recordValue(source.rdap).parsed).nameservers = ['ns1.example', null];
    recordValue(recordValue(source.whois).parsed).statuses = Array(101).fill('clientTransferProhibited');
    const exported = evidence.buildLookupEvidence(source, { generatedAt: '2026-09-03T12:00:00.000Z' });
    assert.equal(recordValue(exported.sources.rdap.parsed).nameserversTruncated, true);
    assert.equal(recordValue(exported.sources.whois.parsed).statusesTruncated, true);
    const fields = exported.analysis.registryComparison.fields;
    assert.equal(fields.find(field => field.label === 'Name servers')?.status, 'rdap_incomplete');
    assert.equal(fields.find(field => field.label === 'Statuses')?.status, 'whois_incomplete');
    assert.doesNotThrow(() => validateLookupEvidenceArtifactStructure(exported));
  });

  test('retains a frozen 2.13.0 interpretation without admitting it for a new publication', async () => {
    const bytes = readFileSync(new URL('./fixtures/lookup-evidence-v31-comparison.json', import.meta.url));
    const earlier = JSON.parse(bytes.toString('utf8'));
    assert.equal(earlier.schemaVersion, 31);
    validateLookupEvidenceArtifactStructure(earlier);
    assert.equal((await parseLookupEvidenceReplay(bytes)).schemaVersion, 31);
    assert.equal(earlier.analysis.registryComparison.counts.conflict, 2);
  });

  test('legacy partial evidence stays readable but its ambiguous time cannot order a recovery', async () => {
    const bytes = readFileSync(new URL('./fixtures/lookup-evidence-v32-partial.json', import.meta.url), 'utf8');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), '6f1200930d419790c124631d33084d1f1e7d234ddc4f908ff1b5f48581bb0316');
    const file = JSON.parse(bytes);
    validateLookupEvidenceArtifactStructure(file);
    assert.equal(file.diagnostics.rdap.fetchedAt, null);
    assert.equal(file.sources.rdap.fetchedAt, '2026-05-01T00:00:00.000Z');
    const report = buildLookupEvidenceReport(file);
    const group = requiredValue(report.registryGroups.find(row => row.title === 'Registry RDAP'));
    assert.equal(group.fields.find(row => row.label === 'Fetched')?.value, 'Not reported');
    const replay = await parseLookupEvidenceReplay(bytes, {
      includeRecovery: true, includeRegistrationExpiry: true, includeDnsChangeObservation: true,
    });
    const registry = requiredValue(replay.sources.find(source => source.id === 'rdap'));
    assert.equal(registry.observedAt, null);
    assert.match(registry.limitations.join(' '), /earlier export/i);
    assert.equal(replay.recoveryPublication, undefined);
    assert.equal(replay.registrationExpiry?.observedAt, null);
    assert.equal(replay.dnsChangeObservation?.registryNs.observedAt, null);
    assert.equal(replay.graph.edges.find(row => row.kind === 'registered-via')?.observedAt, null);
  });

  test('a slow export clock does not date an unbounded older publication or move the export', async () => {
    const generatedAt = '2026-09-03T12:00:00.000Z';
    const later = '2026-09-03T12:00:00.001Z';
    const response = {
      type: 'domain', query: 'example.test', registrableDomain: 'example.test',
      rdap: { fetchedAt: later, registrarRdap: { fetchedAt: later, status: 'success' } },
      whois: { queriedAt: later },
      diagnostics: {
        rdap: { status: 'success', fetchedAt: later, registrar: { status: 'success', fetchedAt: later } },
        whois: { status: 'complete', queriedAt: later },
      },
    };
    const file = evidence.buildLookupEvidence(response, { generatedAt });
    assert.equal(file.generatedAt, generatedAt);
    assert.equal(file.sources.rdap.fetchedAt, null);
    assert.equal(file.sources.whois.queriedAt, null);
    for (const row of [file.diagnostics.rdap, file.diagnostics.rdap.registrar, file.diagnostics.whois]) {
      assert.equal(row?.timeStatus, 'after_export');
      assert.equal(row?.status, 'partial');
      assert.equal(recordValue(row).reportedAt, later);
    }
    validateLookupEvidenceArtifactStructure(file);
    const replay = await parseLookupEvidenceReplay(JSON.stringify(file));
    for (const id of ['rdap', 'whois']) {
      const source = requiredValue(replay.sources.find(row => row.id === id));
      assert.equal(source.observedAt, null);
      assert.match(source.limitations.join(' '), /later than the export/i);
    }
    const captured = evidence.buildLookupEvidence({ ...response, generatedAt }, { generatedAt: later });
    assert.equal(captured.diagnostics.rdap.timeStatus, 'rejected');
    assert.equal(captured.diagnostics.whois.timeStatus, 'rejected');
    assert.equal(Object.hasOwn(captured.diagnostics.whois, 'reportedAt'), false);
    const beforeBoth = evidence.buildLookupEvidence({ ...response, generatedAt }, { generatedAt: '2026-09-03T11:59:59.999Z' });
    for (const row of [beforeBoth.diagnostics.rdap, beforeBoth.diagnostics.rdap.registrar, beforeBoth.diagnostics.whois]) {
      assert.equal(row?.timeStatus, 'rejected', 'a source later than capture was never eligible for clock context');
      assert.equal(Object.hasOwn(recordValue(row), 'reportedAt'), false);
    }
    for (const patch of [{ reportedAt: generatedAt }, { reportedAt: null }, { timeStatus: 'rejected' }, { queriedAt: later }]) {
      const invalid = structuredClone(file);
      Object.assign(invalid.diagnostics.whois, patch);
      assert.throws(() => validateLookupEvidenceArtifactStructure(invalid));
      await assert.rejects(parseLookupEvidenceReplay(JSON.stringify(invalid)));
    }
  });

  test('a historical late observation is undated on replay, not rewritten or allowed to claim a newer diagnostic', async () => {
    const historical = JSON.parse(readFileSync(new URL('./fixtures/lookup-evidence-v32-partial.json', import.meta.url), 'utf8'));
    const observedAt = '2026-06-01T00:00:00.001Z';
    historical.analysis.availability.dns = { status: 'success', observedAt, complete: true };
    validateLookupEvidenceArtifactStructure(historical);
    const replay = await parseLookupEvidenceReplay(JSON.stringify(historical));
    const source = requiredValue(replay.sources.find(row => row.id === 'dns'));
    assert.equal(source.observedAt, null);
    assert.equal(source.complete, false);
    assert.equal(historical.analysis.availability.dns.observedAt, observedAt);
    const malformed = structuredClone(historical);
    malformed.analysis.availability.dns.observedAt = '2026-06-01T00:00:00';
    assert.throws(() => validateLookupEvidenceArtifactStructure(malformed));
    await assert.rejects(parseLookupEvidenceReplay(JSON.stringify(malformed)));
    historical.diagnostics.clockIssues = { dns: { timeStatus: 'rejected' } };
    assert.throws(() => validateLookupEvidenceArtifactStructure(historical));
    await assert.rejects(parseLookupEvidenceReplay(JSON.stringify(historical)));
  });

  test('uses the correct singular form for one conflict in new exports', async () => {
    const response = fixtureResponse();
    const whois = recordValue(recordValue(response.whois).parsed);
    whois.nameservers = ['other.example'];
    const build = () => evidence.buildLookupEvidence(response, { generatedAt: '2026-09-03T12:00:00.000Z' });
    const file = build();
    const summary = recordValue(recordValue(file.analysis.registryInsights).reconciliation);
    assert.equal(summary.summary, '1 normalised registry conflict requires source review.');
    validateLookupEvidenceArtifactStructure(file);
    const earlier = '1 normalised registry conflict require source review.';
    await parseLookupEvidenceReplay(JSON.stringify(file));
    summary.summary = earlier;
    assert.throws(() => validateLookupEvidenceArtifactStructure(file), /registry insight derivation/u);
    whois.registrar = 'Other Registrar';
    const plural = build();
    const several = recordValue(recordValue(plural.analysis.registryInsights).reconciliation);
    assert.equal(several.summary, '2 normalised registry conflicts require source review.');
    several.summary = earlier;
    assert.throws(() => validateLookupEvidenceArtifactStructure(plural), /registry insight derivation/u);
  });

  test('both readers bind each time qualification to its own source and schema', async () => {
    const response = fixtureResponse();
    const generatedAt = '2026-09-03T12:00:00.000Z';
    const evidenceFile = evidence.buildLookupEvidence(response, { generatedAt });
    assert.equal(evidenceFile.diagnostics.rdap.timeStatus, 'legacy');
    assert.equal(evidenceFile.diagnostics.whois.timeStatus, 'legacy');
    assert.equal(evidenceFile.diagnostics.rdap.registrar?.timeStatus, 'missing');
    validateLookupEvidenceArtifactStructure(evidenceFile);
    await parseLookupEvidenceReplay(JSON.stringify(evidenceFile));
    for (const change of [
      (file: typeof evidenceFile) => { file.schemaVersion = 32; },
      (file: typeof evidenceFile) => { delete recordValue(file.diagnostics.whois).timeStatus; },
      (file: typeof evidenceFile) => { recordValue(file.diagnostics.rdap).timeStatus = 'unchecked'; },
      (file: typeof evidenceFile) => { recordValue(file.diagnostics.rdap.registrar).timeStatus = 'accepted'; },
      (file: typeof evidenceFile) => { recordValue(file.diagnostics.whois).timeStatus = 'missing'; },
      (file: typeof evidenceFile) => { file.sources.rdap.fetchedAt = generatedAt; },
      (file: typeof evidenceFile) => {
        file.sources.rdap.fetchedAt = file.diagnostics.rdap.fetchedAt = '2026-09-03T12:00:00.001Z';
      },
    ]) {
      const file = structuredClone(evidenceFile);
      change(file);
      assert.throws(() => validateLookupEvidenceArtifactStructure(file));
      await assert.rejects(parseLookupEvidenceReplay(JSON.stringify(file)));
    }
  });

  test('rejects obsolete interpretations even when comparison and reconciliation agree', async () => {
    const response = fixtureResponse();
    recordValue(recordValue(response.whois).parsed).nameservers = ['ns2.example'];
    const options = { generatedAt: '2026-09-03T12:00:00.000Z' };
    const original = evidence.buildLookupEvidence(response, options);
    recordValue(recordValue(response.rdap).parsed).nameserversTruncated = true;
    const corrected = evidence.buildLookupEvidence(response, options);
    assert.equal(corrected.analysis.registryComparison.fields.find(field => field.label === 'Name servers')?.status, 'rdap_incomplete');
    assert.doesNotThrow(() => validateLookupEvidenceArtifactStructure(corrected));
    // Earlier producers retained the loss flag but compared the visible subset.
    const historical = structuredClone(corrected);
    historical.analysis.registryComparison = original.analysis.registryComparison;
    historical.analysis.registryInsights = original.analysis.registryInsights;
    assert.throws(() => validateLookupEvidenceArtifactStructure(historical), /registry comparison derivation/u);
    const replay = await parseLookupEvidenceReplay(JSON.stringify(historical));
    assert.ok(!replay.contradictions.some(item => item.includes('Name servers')));
    corrected.analysis.registryInsights = original.analysis.registryInsights;
    assert.throws(() => validateLookupEvidenceArtifactStructure(corrected), /registry insight derivation/u);
  });

  test('checks earlier DNSSEC and calendar comparisons without repeating those conclusions on new exports', () => {
    const response = fixtureResponse();
    const whois = recordValue(recordValue(response.whois).parsed);
    const options = { generatedAt: '2026-09-03T12:00:00.000Z' };
    Object.assign(whois, { dnssec: 'Signed', createdDate: '2025-03-03' });
    // Historical comparison matched a substring and compared the raw date
    // prefix. Its derived counts and states were equivalent and conflict.
    const historical = evidence.buildLookupEvidence(response, options);
    const published = { dnssec: 'not secure', createdDate: '2025-02-31' };
    Object.assign(recordValue(historical.sources.whois.parsed), published);
    const fields = historical.analysis.registryComparison.fields;
    const dnssec = fields.find(field => field.label === 'DNSSEC')!;
    const created = fields.find(field => field.label === 'Created')!;
    assert.equal(dnssec.status, 'equivalent');
    assert.equal(created.status, 'conflict');
    dnssec.whoisDisplay = published.dnssec;
    created.whoisDisplay = published.createdDate;
    assert.throws(() => validateLookupEvidenceArtifactStructure(historical), /registry comparison derivation/u);
    Object.assign(whois, published);
    const current = evidence.buildLookupEvidence(response, options);
    for (const label of ['DNSSEC', 'Created']) {
      assert.equal(current.analysis.registryComparison.fields.find(field => field.label === label)?.status, 'whois_incomplete');
    }
    assert.doesNotThrow(() => validateLookupEvidenceArtifactStructure(current));
    current.analysis.registryInsights = historical.analysis.registryInsights;
    assert.throws(() => validateLookupEvidenceArtifactStructure(current), /registry insight derivation/u);
  });

  test('restoration qualifiers apply to new publications, never to the interpretation of an earlier export', async () => {
    const bytes = readFileSync(new URL('./fixtures/lookup-evidence-v31-pending-delete.json', import.meta.url), 'utf8');
    const earlier = JSON.parse(bytes);
    validateLookupEvidenceArtifactStructure(earlier);
    assert.equal((await parseLookupEvidenceReplay(bytes)).schemaVersion, 31);
    assert.equal(earlier.analysis.registryInsights.lifecycle.stage, 'pending_delete');
    const response = fixtureResponse();
    recordValue(recordValue(response.rdap).parsed).statuses = earlier.analysis.registryInsights.lifecycle.rawStatuses;
    const current = evidence.buildLookupEvidence(response, { generatedAt: '2026-09-03T12:00:00.000Z' });
    validateLookupEvidenceArtifactStructure(current);
    const lifecycle = recordValue(recordValue(current.analysis.registryInsights).lifecycle);
    assert.equal(lifecycle.stage, 'redemption');
    assert.equal(lifecycle.source, 'registry_rdap');
    assert.equal(lifecycle.pendingDelete, true);
    assert.equal((await parseLookupEvidenceReplay(JSON.stringify(current))).schemaVersion, 33);
    earlier.schemaVersion = 32;
    assert.throws(() => validateLookupEvidenceArtifactStructure(earlier), /registry insight derivation/u);
    await assert.rejects(() => parseLookupEvidenceReplay(JSON.stringify(earlier)), /registry interpretation.*schema version/u);
  });

  test('keeps WHOIS registration authority in new evidence without changing historical verification', async () => {
    // Frozen pre-repair schema-30 producer output, not recomputed expectations.
    const historicalBytes = readFileSync(new URL('./fixtures/lookup-evidence-v30-negative-whois.json', import.meta.url));
    assert.equal(createHash('sha256').update(historicalBytes).digest('hex'), 'cf80c5a301c27c14c25ac44e566ea55cdde21fe15ddac13ee32d8690b95f3542');
    const historical = JSON.parse(historicalBytes.toString('utf8'));
    assert.equal(historical.schemaVersion, 30);
    assert.equal(historical.analysis.registryInsights.version, 1);
    assert.equal(historical.analysis.registryInsights.lifecycle.stage, 'registered');
    assert.doesNotThrow(() => validateLookupEvidenceArtifactStructure(historical));
    assert.equal((await parseLookupEvidenceReplay(historicalBytes.toString('utf8'))).schemaVersion, 30);
    const relabelled = structuredClone(historical);
    relabelled.schemaVersion = 31;
    assert.throws(() => validateLookupEvidenceArtifactStructure(relabelled), /registry insight derivation/u);
    await assert.rejects(() => parseLookupEvidenceReplay(JSON.stringify(relabelled)), /registry interpretation.*schema version/u);

    for (const registrationStatus of ['registered', 'not_found', 'inconclusive', undefined]) {
      const response = fixtureResponse();
      response.rdap = { error: 'Fixture unavailable' };
      response.registrarStanding = null;
      recordValue(response.diagnostics).rdap = { status: 'error', errorCode: 'RDAP_UPSTREAM_FAILED', attempts: [] };
      recordValue(response.whois).parsed = { ...(registrationStatus === undefined ? {} : { registrationStatus }), statuses: [], chainStatus: 'complete', registrantEmail: 'private-authority@example.test' };
      const current = evidence.buildLookupEvidence(response);
      assert.equal(current.schemaVersion, 33);
      const parsed = recordValue(current.sources.whois.parsed);
      assert.equal(parsed.registrationStatus, registrationStatus);
      const insights = recordValue(current.analysis.registryInsights);
      assert.equal(insights.version, 3);
      const lifecycle = recordValue(insights.lifecycle);
      assert.equal(lifecycle.stage, registrationStatus === 'registered' ? 'registered' : 'unknown');
      assert.equal(recordValue(lifecycle.locks).server, registrationStatus === 'registered' ? false : null);
      assert.doesNotMatch(JSON.stringify(current), /private-authority/u);
      assert.doesNotThrow(() => validateLookupEvidenceArtifactStructure(current));
      assert.equal((await parseLookupEvidenceReplay(JSON.stringify(current))).schemaVersion, 33);

      for (const change of [
        (value: typeof current) => { value.schemaVersion = 30; },
        (value: typeof current) => { recordValue(value.sources.whois.parsed).registrationStatus = 'private arbitrary value'; },
        (value: typeof current) => { value.schemaVersion = 34; },
        (value: typeof current) => { recordValue(value.analysis.registryInsights).version = 1; },
      ]) {
        const altered = structuredClone(current); change(altered);
        assert.throws(() => validateLookupEvidenceArtifactStructure(altered));
        await assert.rejects(() => parseLookupEvidenceReplay(JSON.stringify(altered)));
      }
    }
  });

  test('minimised recipient evidence explicitly excludes collection receipts and selection metadata', () => {
    const response = fixtureResponse();
    response.collectionReceipt = JSON.parse(readFileSync(new URL('./fixtures/cli-lookup-v3.json', import.meta.url), 'utf8')).collectionReceipt;
    const exported = evidence.buildLookupEvidence(response, { generatedAt: '2026-09-03T12:00:00.000Z' });
    const serialized = JSON.stringify(exported);
    assert.equal(serialized.includes('collectionReceipt'), false);
    assert.equal(serialized.includes('originalChoices'), false);
    assert.equal(serialized.includes('prerequisite_unavailable'), false);
    assert.ok(response.collectionReceipt, 'The original private receipt is not removed.');
  });
  test('preserves attributed form origins in the new epoch without admitting private controls or historical relabelling', () => {
    const response = fixtureResponse();
    const profile = analyzeCredentialSurfaceProfile({
      html: '<form id="private-form" action="https://collector.example/private?secret=fixture"><input type=password name="private-field" value="private-value"></form>',
      baseUrl: 'https://login.example.com/',
      observedAt: '2026-07-11T01:02:05.000Z',
    });
    Object.assign(recordValue(response.availability), { credentialSurfaceProfile: profile, hasExternalPasswordForm: true });
    const current = evidence.buildLookupEvidence(response);
    assert.equal(current.schemaVersion, 33);
    assert.doesNotThrow(() => validateLookupEvidenceArtifactStructure(current));
    const availability = recordValue(current.analysis.availability);
    assert.equal(availability.hasExternalPasswordForm, true);
    const retained = recordValue(availability.credentialSurfaceProfile);
    assert.deepEqual(retained.formAttribution, profile.formAttribution);
    assert.doesNotMatch(JSON.stringify(retained), /private-form|private-field|private-value|\/private|secret=fixture/u);
    const historical = JSON.parse(readFileSync(new URL('./fixtures/lookup-evidence-v30-negative-whois.json', import.meta.url), 'utf8'));
    historical.schemaVersion = 29;
    historical.analysis.availability = availability;
    assert.throws(() => validateLookupEvidenceArtifactStructure(historical), /form-attribution epoch/u);
    const conflicting = structuredClone(current);
    recordValue(conflicting.analysis.availability).hasExternalPasswordForm = false;
    assert.throws(() => validateLookupEvidenceArtifactStructure(conflicting), /form-attribution consistency/u);
    const malformed = structuredClone(current);
    recordValue(recordValue(malformed.analysis.availability).credentialSurfaceProfile).formAttribution = { ...profile.formAttribution, unassociatedInputs: 1 };
    assert.throws(() => validateLookupEvidenceArtifactStructure(malformed), /form-attribution profile/u);
  });

  test('retains exact published URI validation separately from current privacy-minimised output', () => {
    for (const version of [26, 27, 28]) {
      const historical = JSON.parse(readFileSync(new URL(`./fixtures/lookup-evidence-v${version}.json`, import.meta.url), 'utf8'));
      validateLookupEvidenceArtifactStructure(historical);
      historical.analysis.availability.pageIdentity = { canonical: { url: 'mailto:role@example.test?body=historical-value#historical-fragment' } };
      assert.doesNotThrow(() => validateLookupEvidenceArtifactStructure(historical));
      const projected = evidence.projectLookupEvidenceAvailability(historical.analysis.availability);
      assert.doesNotMatch(JSON.stringify(projected), /historical-value|historical-fragment/u);
    }
  });

  test('does not normalise non-ASCII case-folding aliases into exported hostnames', () => {
    for (const inputHostname of ['portal.\u212a.example', 'portal.\u017f.example']) {
      assert.deepEqual(evidence.projectLookupEvidenceQuery({
        type: 'domain', inputHostname, registrableDomain: 'example.test', submitted: inputHostname,
      }), {
        submitted: 'example.test',
        type: 'domain',
        inputHostname: 'example.test',
        registrableDomain: 'example.test',
        isSubdomain: false,
      });
    }
  });

  test('requires explicit zones for current source provenance timestamps', () => {
    const zoneLess = evidence.projectLookupEvidenceRdapSourcePublication({
      status: 'success',
      endpoint: 'https://rdap.example.test/domain/example.test',
      httpStatus: 200,
      fetchedAt: '2026-01-15T12:00:00',
      attempts: [],
      parsed: { domain: 'EXAMPLE.TEST' },
    });
    assert.equal(zoneLess?.fetchedAt, null);

    const explicitOffset = evidence.projectLookupEvidenceRdapSourcePublication({
      status: 'success',
      endpoint: 'https://rdap.example.test/domain/example.test',
      httpStatus: 200,
      fetchedAt: '2026-01-15T12:00:00+11:00',
      attempts: [],
      parsed: { domain: 'EXAMPLE.TEST' },
    });
    assert.equal(explicitOffset?.fetchedAt, '2026-01-15T01:00:00.000Z');
  });

  test('binds registrar standing to the unambiguous retained registration identity', () => {
    const response = fixtureResponse();
    response.registrarStanding = buildRegistrarStanding({
      registrarIanaId: '900003',
      now: new Date('2026-09-03T12:00:00.000Z'),
    });
    assert.throws(
      () => evidence.buildLookupEvidence(response, { generatedAt: '2026-09-03T12:00:00.000Z' }),
      /does not match the retained registration sources/iu,
    );

    const conflicting = fixtureResponse();
    conflicting.registrarStanding = buildRegistrarStanding({
      registrarIanaId: '999',
      now: new Date('2026-09-03T12:00:00.000Z'),
    });
    recordValue(recordValue(conflicting.rdap).parsed).registrarIanaId = '999';
    recordValue(recordValue(conflicting.whois).parsed).registrarIanaId = '2';
    assert.throws(
      () => evidence.buildLookupEvidence(conflicting, { generatedAt: '2026-09-03T12:00:00.000Z' }),
      /conflicting retained registrar identifiers/iu,
    );
  });

  test('packages query context, privacy-minimized sources, analysis, and provenance', () => {
    const response = fixtureResponse();
    const injectedDiagnostics = recordValue(response.diagnostics);
    const injectedRdapDiagnostics = recordValue(injectedDiagnostics.rdap);
    injectedRdapDiagnostics.endpoint = 'https://rdap.example/domain/example.com?token=must-not-export#private';
    injectedRdapDiagnostics.attempts = [{
      endpoint: 'https://rdap.example/domain/example.com?token=must-not-export',
      outcome: 'success', status: 200, selected: true,
      authorization: 'Bearer must-not-export', cookie: 'session=must-not-export',
    }];
    const injectedAvailability = recordValue(response.availability);
    injectedAvailability.sessionToken = 'must-not-export';
    const injectedHttpResponse = recordValue(recordValue(injectedAvailability.http).response);
    injectedHttpResponse.authorization = 'must-not-export';
    injectedHttpResponse.authorizationHeader = 'Bearer composite-private';
    injectedHttpResponse.authHeader = 'Bearer private-extension';
    injectedHttpResponse.sessionCookie = 'session=composite-private';
    injectedHttpResponse.sessionKey = 'private-session-key';
    injectedHttpResponse.password = 'fixture-private-marker';
    injectedHttpResponse.passwordValue = 'private-password-value';
    injectedHttpResponse.xApiKey = 'composite-private';
    injectedHttpResponse.unknownExtension = 'unreviewed-extension';
    injectedHttpResponse.deliveryMetadata = httpDeliveryMetadataFixture();
    recordValue(injectedAvailability.pageIdentity).publicationMetadata = pagePublicationMetadataFixture();
    recordValue(injectedAvailability.credentialSurfaceProfile).credentialSurfaceSecret = 'private-credential';
    recordValue(injectedAvailability.technologyProfile).credentials = { secret: 'fixture-secret-marker' };
    response.threatIntelligence = {
      version: 1,
      providers: [{ provider: { id: 'fixture_provider' }, findings: [{ detail: 'provider-only-secret' }] }],
    };
    response.registryInsights = {
      version: 99,
      abuseRouting: [{ contact: 'untrusted-registry-insight@example.test' }],
    };
    const result = evidence.buildLookupEvidence(response, { generatedAt: '2026-09-03T12:00:00.000Z' });
    const diagnostics = recordValue(result.diagnostics);
    const rdapDiagnostics = recordValue(diagnostics.rdap);
    const registrarDiagnostics = recordValue(rdapDiagnostics.registrar);
    const rdapParsed = recordValue(result.sources.rdap.parsed);
    const whoisParsed = recordValue(result.sources.whois.parsed);
    const rdapAttempts = arrayValue(result.sources.rdap.attempts).map(recordValue);
    const whoisChain = arrayValue(result.sources.whois.chain).map(recordValue);
    const network = requiredValue(result.sources.network);
    const networkEndpoint = requiredValue(network.endpoint);
    const networkRegistration = requiredValue(network.network);
    const networkRdap = requiredValue(network.rdap);
    const networkAttempts = networkRdap.attempts.map(recordValue);
    const reverseDns = requiredValue(result.sources.reverseDns);
    const reverseDnsDiagnostics = requiredValue(reverseDns.diagnostics);
    const securityTxt = requiredValue(result.sources.securityTxt);
    const sslbl = requiredValue(result.sources.sslbl);
    const availability = recordValue(result.analysis.availability);
    const http = recordValue(availability.http);
    const httpResponse = recordValue(http.response);
    const bodyHash = recordValue(httpResponse.bodyHash);
    const tls = recordValue(availability.tls);
    const certificate = recordValue(tls.certificate);
    const subjectAltNames = recordValue(certificate.subjectAltNames);
    const sanClasses = recordValue(subjectAltNames.classes);
    const pageIdentity = recordValue(availability.pageIdentity);
    const canonical = recordValue(pageIdentity.canonical);
    const forms = recordValue(pageIdentity.forms);
    const resources = recordValue(pageIdentity.resources);
    const pageFingerprints = recordValue(pageIdentity.fingerprints);
    const exactFingerprint = recordValue(pageFingerprints.exact);
    const visibleTextFingerprint = recordValue(pageFingerprints.visibleText);
    const domStructureFingerprint = recordValue(pageFingerprints.domStructure);
    const domStructureSimilarity = recordValue(domStructureFingerprint.similarity);
    const resourceHostFingerprint = recordValue(pageFingerprints.resourceHosts);
    const trackingIdentifiers = arrayValue(pageIdentity.trackingIdentifiers).map(recordValue);
    const credentialSurface = recordValue(availability.credentialSurfaceProfile);
    const credentialInputs = recordValue(credentialSurface.inputs);
    const credentialCategories = recordValue(credentialInputs.categories);
    const credentialForms = recordValue(credentialSurface.forms);
    const credentialActions = recordValue(credentialForms.actions);
    const structuredData = recordValue(availability.structuredDataIdentity);
    const structuredEntities = arrayValue(structuredData.entities).map(recordValue);
    const dns = recordValue(availability.dns);
    const dnsRecords = recordValue(dns.records);
    const httpsRecords = arrayValue(dnsRecords.https).map(recordValue);
    const httpsParameters = recordValue(requiredValue(httpsRecords[0]).parameters);
    const opaqueParameters = arrayValue(httpsParameters.opaque).map(recordValue);
    const technology = recordValue(availability.technologyProfile);
    const technologyFindings = arrayValue(technology.findings).map(recordValue);
    const technologyEvidence = arrayValue(technologyFindings[0]?.evidence).map(recordValue);
    const libraryProfile = recordValue(technology.browserLibraryProfile);
    const libraryFindings = arrayValue(libraryProfile.findings).map(recordValue);
    const securityPosture = recordValue(availability.securityPosture);
    const securityFindings = arrayValue(securityPosture.findings).map(recordValue);
    const registrarComparison = requiredValue(result.analysis.registrarPublicationComparison);
    const registryInsights = requiredValue(result.analysis.registryInsights);
    const registrarStanding = recordValue(result.analysis.registrarStanding);

    assert.equal(result.schema, 'whoisleuth.lookup-evidence');
    assert.equal(result.schemaVersion, evidence.LOOKUP_EVIDENCE_SCHEMA_VERSION);
    assert.equal(registrarStanding.ianaId, '999');
    assert.equal(recordValue(registrarStanding.accreditation).state, 'terminated');
    assert.equal(recordValue(registrarStanding.assessment).state, 'terminated');
    assert.match(JSON.stringify(registrarStanding), /not whether this domain is malicious/iu);
    assert.equal(result.query.submitted, 'login.example.com');
    assert.equal(result.query.registrableDomain, 'example.com');
    assert.equal(rdapDiagnostics.status, 'success');
    assert.equal(registrarDiagnostics.status, 'success');
    assert.equal(result.sources.rdap.endpoint, 'https://rdap.example/domain/example.com');
    assert.equal(result.sources.rdap.transportSecurity, 'https');
    assert.equal(Object.hasOwn(result.sources.rdap, 'raw'), false);
    assert.equal(rdapParsed.contactsExcluded, true);
    assert.equal(whoisParsed.contactsExcluded, true);
    assert.equal(Object.hasOwn(rdapParsed, 'registrant'), false);
    assert.equal(Object.hasOwn(rdapParsed, 'entitiesByRole'), false);
    assert.equal(rdapParsed.linksTruncated, true);
    assert.equal(rdapParsed.noticesTruncated, false);
    assert.equal(requiredValue(rdapAttempts[0]).outcome, 'success');
    assert.equal(requiredValue(rdapAttempts[0]).endpoint, 'https://rdap.example/domain/example.com');
    assert.deepEqual(Object.keys(requiredValue(rdapAttempts[0])), [
      'endpoint', 'transportSecurity', 'status', 'outcome', 'detail', 'selected',
    ]);
    assert.equal(Object.hasOwn(result.sources.rdap, 'registrarRdap'), false);
    assert.equal(JSON.stringify(result.sources).includes('privateTestValue'), false);
    assert.equal(JSON.stringify(result).includes('provider-only-secret'), false);
    assert.deepEqual(Object.keys(requiredValue(whoisChain[1])), [
      'server', 'address', 'queriedAt', 'queryProfile', 'responseEncoding', 'status', 'detail',
    ]);
    assert.equal(requiredValue(whoisChain[1]).status, 'success');
    assert.equal(Object.hasOwn(requiredValue(whoisChain[1]), 'response'), false);
    assert.doesNotMatch(JSON.stringify(result.sources), /must-not-export|authorization|cookie/iu);
    assert.doesNotMatch(JSON.stringify(result.diagnostics), /must-not-export|authorization|cookie|token/iu);
    assert.doesNotMatch(
      JSON.stringify(result.analysis),
      /must-not-export|composite-private|fixture-private-marker|fixture-secret-marker|private-extension|private-session|private-password|private-credential|unreviewed-extension|authorization|sessionCookie|sessionToken|xApiKey|"credentials"|"password":"/iu,
    );
    assert.equal(result.sources.whois.authoritativeHop, 'whois.registry.example');
    assert.equal(networkEndpoint.address, '93.184.216.34');
    assert.equal(networkRegistration.holder, 'Example network holder');
    assert.deepEqual(networkRegistration.cidrs, ['93.184.216.0/24']);
    assert.equal(requiredValue(networkAttempts[0]).outcome, 'success');
    assert.equal(networkRdap.endpoint, 'https://network.example/ip/93.184.216.34');
    assert.equal(requiredValue(networkAttempts[0]).endpoint, 'https://network.example/ip/93.184.216.34');
    assert.equal(JSON.stringify(network).includes('must-not-export'), false);
    assert.equal(JSON.stringify(network).includes('unknownImportedField'), false);
    assert.equal(reverseDns.status, 'success');
    assert.deepEqual(reverseDns.records.ptr, ['edge.example.test']);
    assert.equal(requiredValue(reverseDnsDiagnostics.ptr).status, 'success');
    assert.equal(JSON.stringify(reverseDns).includes('must-not-export'), false);
    assert.equal(securityTxt.state, 'present');
    assert.deepEqual(securityTxt.contacts, ['mailto:security@example.test']);
    assert.equal(securityTxt.finalUrl, 'https://login.example.com/.well-known/security.txt');
    assert.equal(JSON.stringify(securityTxt).includes('must-not-export-security-txt-body'), false);
    assert.equal(JSON.stringify(securityTxt).includes('javascript:'), false);
    assert.equal(sslbl.verdict, 'listed');
    assert.equal(sslbl.fingerprintSha1, '3'.repeat(40));
    assert.equal(sslbl.referenceUrl, `https://sslbl.abuse.ch/ssl-certificates/sha1/${'3'.repeat(40)}/`);
    assert.equal(requiredValue(sslbl.snapshot).digestSha256, '4'.repeat(64));
    assert.equal(JSON.stringify(sslbl).includes('must-not-export'), false);
    const unsafeResponse = fixtureResponse();
    unsafeResponse.sslbl = {
      ...recordValue(unsafeResponse.sslbl),
      referenceUrl: `https://provider.invalid/ssl-certificates/sha1/${'3'.repeat(40)}/`,
    };
    const unsafeSslbl = evidence.buildLookupEvidence(unsafeResponse);
    assert.equal(requiredValue(requiredValue(unsafeSslbl.sources).sslbl).referenceUrl, null);
    assert.equal(availability.hasMx, true);
    assert.equal(availability.registryContactsExcluded, true);
    assert.equal(Object.hasOwn(availability, 'registrar'), false);
    assert.equal(Object.hasOwn(availability, 'registrant'), false);
    assert.equal(Object.hasOwn(availability, 'abuse'), false);
    assert.equal(httpResponse.status, 200);
    assert.equal(bodyHash.value, 'a'.repeat(64));
    assert.equal(bodyHash.scope, 'complete-body');
    assert.equal(tls.connectedAddress, '93.184.216.34');
    assert.equal(certificate.fingerprintSha256, '2'.repeat(64));
    assert.deepEqual(sanClasses, {
      dns: 1,
      ip: 1,
      email: 1,
      uri: 1,
      directoryName: 1,
      registeredId: 1,
      otherName: 1,
      unclassified: 1,
    });
    assert.equal(pageIdentity.identityVersion, 3);
    assert.equal(canonical.url, 'https://example.com/');
    assert.equal(forms.postCount, 1);
    assert.deepEqual(resources.externalOrigins, ['https://cdn.example']);
    assert.deepEqual(pageIdentity.contactDomains, ['example.com']);
    assert.equal(requiredValue(trackingIdentifiers[0]).value, 'GTM-AB12');
    assert.equal(pageFingerprints.fingerprintVersion, 1);
    assert.equal(exactFingerprint.value, 'a'.repeat(64));
    assert.equal(visibleTextFingerprint.value, 'c'.repeat(16));
    assert.equal(domStructureSimilarity.value, '2'.repeat(16));
    assert.deepEqual(resourceHostFingerprint.values, ['cdn.example']);
    assert.equal(credentialSurface.credentialSurfaceVersion, 1);
    assert.equal(credentialCategories.password, 1);
    assert.equal(credentialActions.external, 1);
    assert.equal(structuredData.structuredDataVersion, 1);
    assert.equal(requiredValue(structuredEntities[0]).name, 'Example publisher');
    assert.equal(requiredValue(opaqueParameters[0]).name, 'ech');
    assert.equal(technology.profileVersion, 3);
    assert.equal(requiredValue(technologyFindings[0]).name, 'Fixture Framework');
    assert.equal(
      requiredValue(technologyEvidence[0]).description,
      'Static markup contains a fixture framework marker.',
    );
    assert.equal(libraryProfile.profileVersion, 1);
    assert.equal(requiredValue(libraryFindings[0]).advisoryCount, 1);
    assert.equal(securityPosture.postureVersion, 1);
    assert.equal(requiredValue(securityFindings[0]).state, 'observed_absence');
    assert.equal(result.analysis.idn, null);
    assert.equal(result.analysis.registryComparison.counts.conflict, 0);
    assert.equal(registryInsights.version, 3);
    assert.equal(Object.hasOwn(registryInsights, 'abuseRouting'), false);
    assert.equal(JSON.stringify(registryInsights).includes('untrusted-registry-insight'), false);
    assert.equal(registrarComparison.counts.conflict, 1);
    assert.equal(registrarComparison.counts.equivalent, 7);
    assert.equal(registrarComparison.sourceHealth.registry.status, 'success');
    assert.equal(registrarComparison.sourceHealth.registrar.status, 'success');
    const expiry = requiredValue(registrarComparison.fields.find((field) => field.label === 'Expires'));
    assert.equal(expiry.registryDisplay, '2030-01-01T00:00:00Z');
    assert.equal(expiry.registrarDisplay, '2031-01-01');
    assert.equal(registrarComparison.fields.some((field) => field.label === 'Registry object ID'), false);
    assert.equal(JSON.stringify(result).includes('REGISTRAR-OBJECT'), false);
    assert.equal(JSON.stringify(result).includes('private-nested@example.test'), false);
    assert.doesNotMatch(
      evidence.serializeLookupEvidence(result),
      /Private Registrant Marker|private-registrant|Private VCard Marker|private-raw|Private WHOIS Marker|private-whois|1 Private Street|5550 0100|Availability Registrar Marker|Availability Registrant Marker|availability-private|availability-abuse|99 Availability Street|5550 0199/iu,
    );
    assert.deepEqual(recordValue(pageIdentity.publicationMetadata), pagePublicationMetadataFixture());
    assert.deepEqual(recordValue(httpResponse.deliveryMetadata), httpDeliveryMetadataFixture());
    assert.equal(result.generatedAt, '2026-09-03T12:00:00.000Z');
  });

  test('requires explicit generation times and canonicalizes explicit offsets', () => {
    assert.throws(
      () => evidence.buildLookupEvidence(fixtureResponse(), { generatedAt: '2026-09-03T12:00:00' }),
      /explicit timezone/u,
    );
    assert.equal(
      evidence.buildLookupEvidence(fixtureResponse(), { generatedAt: '2026-09-03T12:00:00+01:00' }).generatedAt,
      '2026-09-03T11:00:00.000Z',
    );
  });

  test('withholds only out-of-time standing without concealing an invalid assessment or identifier', async () => {
    const response = fixtureResponse();
    const generatedAt = '2026-09-03T08:00:00.000Z';
    const file = evidence.buildLookupEvidence(response, { generatedAt });
    assert.equal(file.analysis.registrarStanding, null);
    assert.equal(file.diagnostics.clockIssues?.['registrar-standing']?.timeStatus, 'after_export');
    assert.equal(file.sources.rdap.fetchedAt, '2026-07-11T01:02:03.000Z');
    validateLookupEvidenceArtifactStructure(file);
    const replay = await parseLookupEvidenceReplay(JSON.stringify(file));
    assert.match(replay.limitations.join(' '), /Registrar standing: assessment withheld.*later than the export/u);
    assert.match(buildLookupEvidenceReport(file).limitations.join(' '), /Registrar standing: assessment withheld/u);
    assert.equal(replay.sources.some(row => row.id === 'registrar-accreditation'), false);
    const stale = { ...file, analysis: { ...file.analysis, registrarStanding: response.registrarStanding } };
    assert.throws(() => validateLookupEvidenceArtifactStructure(stale));
    await assert.rejects(parseLookupEvidenceReplay(JSON.stringify(stale)));
    for (const registrarStanding of [{}, { ...recordValue(response.registrarStanding), ianaId: '7' }]) {
      assert.throws(() => evidence.buildLookupEvidence({ ...response, registrarStanding }, { generatedAt }), /standing/u);
    }
  });

  test('qualifies individual observations through export, verification, replay and claim projections', async () => {
    const response = fixtureResponse();
    const generatedAt = '2026-07-11T01:02:04.000Z';
    const later = '2026-07-11T01:02:05.000Z';
    const available = recordValue(response.availability);
    Object.assign(recordValue(available.dns), {
      observedAt: later, source: 'dns',
      delegation: { observedAt: later, status: 'partial' },
      caaPolicy: { observedAt: later, status: 'partial', policyVersion: 1 },
    });
    const page = { html: '<main>Example</main>', observedAt: later };
    available.pageRoleProfile = analyzePageRole(page);
    available.clientBehaviorProfile = analyzeClientBehavior(page);
    recordValue(recordValue(available.tls).certificate).validTo = '2027-05-01T12:00:00.000Z';
    const original = structuredClone(response);
    const file = evidence.buildLookupEvidence(response, { generatedAt });
    assert.deepEqual(response, original);
    validateLookupEvidenceArtifactStructure(file);
    assert.equal(file.sources.whois.queriedAt, generatedAt);
    assert.equal(file.sources.network?.rdap?.fetchedAt, null);
    const projected = requiredValue(file.analysis.availability);
    const children = {
      delegation: recordValue(projected.dns).delegation,
      caa: recordValue(projected.dns).caaPolicy,
      'browser-libraries': recordValue(projected.technologyProfile).browserLibraryProfile,
      credentialSurface: projected.credentialSurfaceProfile,
      'structured-data': projected.structuredDataIdentity,
      'page-role': projected.pageRoleProfile,
      'client-behaviour': projected.clientBehaviorProfile,
    };
    for (const [id, child] of Object.entries(children)) {
      assert.equal(recordValue(child).observedAt, null, id);
      assert.deepEqual(recordValue(file.diagnostics.clockIssues)[id], { timeStatus: 'after_export', reportedAt: later }, id);
    }
    assert.equal(file.sources.network?.network?.databaseUpdatedAt, '2026-07-10T00:00:00.000Z');
    assert.equal(recordValue(recordValue(file.analysis.availability?.tls).certificate).validTo, '2027-05-01T12:00:00.000Z');
    const replay = await parseLookupEvidenceReplay(JSON.stringify(file), {
      includeTlsLeafObservation: true, includeMxObservation: true, includeAddressObservations: true, includeDnsChangeObservation: true,
    });
    for (const id of ['dns', 'http', 'tls', 'page-identity', 'technology', 'security-posture',
      'security-txt', 'sslbl', 'network-context', 'reverse-dns'] as const) {
      assert.equal(file.diagnostics.clockIssues?.[id]?.timeStatus, 'after_export', id);
      const item = requiredValue(replay.sources.find(row => row.id === id));
      assert.equal(item.observedAt, null, id);
      assert.equal(item.complete, false, id);
      assert.match(item.limitations.join(' '), /later than the export/u);
    }
    assert.equal(replay.tlsLeafObservation?.complete, false);
    assert.equal(replay.mxObservation?.complete, false);
    assert.equal(replay.dnsChangeObservation?.recursiveNs.observedAt, null);
    assert.ok(replay.graph.edges.length);
    assert.ok(replay.graph.edges.every(edge => !edge.observedAt || edge.observedAt <= generatedAt));
    for (const change of [
      { dns: { timeStatus: 'after_export', reportedAt: generatedAt } },
      { other: { timeStatus: 'rejected' } },
      { tls: { timeStatus: 'rejected', reportedAt: later } },
    ]) {
      const bad = structuredClone(file);
      Object.assign(recordValue(bad.diagnostics.clockIssues), change);
      assert.throws(() => validateLookupEvidenceArtifactStructure(bad));
      await assert.rejects(parseLookupEvidenceReplay(JSON.stringify(bad)));
    }
    for (const time of [generatedAt, later]) {
      const bad = structuredClone(file);
      recordValue(bad.sources.reverseDns).observedAt = time;
      assert.throws(() => validateLookupEvidenceArtifactStructure(bad));
      await assert.rejects(parseLookupEvidenceReplay(JSON.stringify(bad)));
    }
  });

  test('retains an explicitly supplied bounded IDN analysis without reading browser state', () => {
    const result = evidence.buildLookupEvidence(fixtureResponse(), {
      idnAnalysis: {
        version: 1,
        mappingVersion: 'tr39-curated-ascii-v1',
        asciiDomain: 'xn--example.test',
        unicodeDomain: 'éxample.test',
        mixedScript: false,
        referenceMatches: [],
        session: 'must-not-export',
        unknownImportedField: 'must-not-export',
      },
    });

    assert.equal(result.schemaVersion, evidence.LOOKUP_EVIDENCE_SCHEMA_VERSION);
    const idn = recordValue(result.analysis.idn);
    assert.equal(idn.version, 1);
    assert.equal(idn.unicodeDomain, 'éxample.test');
    assert.equal(Object.hasOwn(idn, 'session'), false);
    assert.equal(Object.hasOwn(idn, 'unknownImportedField'), false);
  });

  test('retains bounded generator metadata without accepting an arbitrary version or URL', () => {
    const result = evidence.buildLookupEvidence(fixtureResponse(), { applicationVersion: '1.35.0' });
    assert.deepEqual(result.application, {
      name: 'WHOISleuth',
      version: '1.35.0',
      projectUrl: 'https://github.com/slicedearth/whoisleuth',
    });
    assert.equal(evidence.buildLookupEvidence(fixtureResponse(), {
      applicationVersion: 'not a version\nhttps://untrusted.example',
    }).application.version, null);
  });

  test('retains bounded DNS provenance already present in the availability assessment', () => {
    const response = fixtureResponse();
    recordValue(response.availability).dns = {
      version: 1, status: 'partial', source: 'dns', complete: false, truncated: false,
      records: { a: ['192.0.2.1'], caa: [{ critical: 0, tag: 'issue', value: 'ca.example' }] },
      diagnostics: { a: { status: 'success' }, caa: { status: 'error', error: 'resolver timed out' } },
    };
    const result = evidence.buildLookupEvidence(response);
    const availability = recordValue(result.analysis.availability);
    const dns = recordValue(availability.dns);
    const records = recordValue(dns.records);
    const diagnostics = recordValue(dns.diagnostics);
    assert.deepEqual(records.a, ['192.0.2.1']);
    assert.equal(dns.version, 1);
    assert.equal(recordValue(diagnostics.caa).status, 'error');
  });

  test('admits ambiguous availability fields only at their reviewed model paths', () => {
    const response = fixtureResponse();
    const availability = recordValue(response.availability);
    const structured = recordValue(availability.structuredDataIdentity);
    structured.entities = [{
      types: ['Organization'],
      name: 'Example publisher',
      declaredOrigin: 'https://example.com/path?source=private#fragment',
      sameAsHosts: ['social.example'],
      email: 'nested-private@example.test',
      owner: 'Private owner',
      value: 'https://example.test/path?session=private#fragment',
      url: 'https://example.test/path?session=private#fragment',
      password: 'placeholder',
    }];
    const projected = recordValue(evidence.buildLookupEvidence(response).analysis.availability);
    const entity = requiredValue(arrayValue(recordValue(projected.structuredDataIdentity).entities)[0]);
    const categories = recordValue(recordValue(recordValue(projected.credentialSurfaceProfile).inputs).categories);

    assert.deepEqual(entity, {
      types: ['Organization'],
      name: 'Example publisher',
      declaredOrigin: 'https://example.com/path',
      sameAsHosts: ['social.example'],
      url: 'https://example.test/path',
    });
    assert.deepEqual(categories, {
      password: 1, email: 1, username: 0, one_time_code: 0, payment: 0,
    });
    assert.equal(projected.registryContactsExcluded, true);
  });

  test('sanitizes URL-shaped current-schema strings after whitespace and default-ignorable prefixes', () => {
    const hiddenCredentialUrl = '\u034fhttps://analyst:secret@evidence.example.test/path?trace=private#fragment';
    const response = fixtureResponse();
    recordValue(response.availability).structuredDataIdentity = analyzeStructuredDataIdentity({
      html: `<script type="application/ld+json">${JSON.stringify({
        '@type': 'Organization',
        name: hiddenCredentialUrl,
      })}</script>`,
      baseUrl: 'https://example.test/',
      observedAt: '2026-08-15T00:00:00.000Z',
    });
    const produced = recordValue(evidence.buildLookupEvidence(response).analysis.availability);
    assert.deepEqual(recordValue(produced.structuredDataIdentity).entities, []);
    assert.doesNotMatch(JSON.stringify(produced), /analyst|secret|trace=private|\u034f/iu);

    for (const name of [
      ...[' ', '\u0001', '\u0085', '\u00ad', '\u034f', '\u034f ']
        .map((prefix) => `${prefix}https://evidence.example.test/path?trace=private#fragment`),
      'ftp://analyst:secret@evidence.example.test/path?trace=private#fragment',
      '\u034fftp://analyst:secret@evidence.example.test/path?trace=private#fragment',
      'mailto:private@example.test?subject=secret',
      'urn:example:private-identifier',
      `${'a'.repeat(33)}://analyst:secret@evidence.example.test/path?trace=private#fragment`,
      `${'A'.repeat(64)}://analyst:secret@evidence.example.test/path?trace=private#fragment`,
    ]) {
      const projected = recordValue(evidence.projectLookupEvidenceAvailability({
        structuredDataIdentity: {
          entities: [{
            name,
          }],
        },
      }));
      const entity = recordValue(arrayValue(recordValue(projected.structuredDataIdentity).entities)[0]);
      assert.equal(entity.name, null);
      assert.doesNotMatch(JSON.stringify(projected), /analyst|secret|private-identifier|trace=private|fragment|[\u0001\u0085\u00ad\u034f]/iu);
    }

    for (const name of ['Example: Trading \ufffd', 'K:Trading', 'ſ:Trading']) {
      const ordinary = recordValue(evidence.projectLookupEvidenceAvailability({
        structuredDataIdentity: { entities: [{ name }] },
      }));
      assert.equal(recordValue(arrayValue(recordValue(ordinary.structuredDataIdentity).entities)[0]).name, name);
    }
  });

  test('retains partial source failures without failing the export', () => {
    const response = fixtureResponse();
    response.rdap = { error: 'RDAP timed out', attempts: [{ outcome: 'timeout' }] };
    const whois = recordValue(response.whois);
    const whoisParsed = recordValue(whois.parsed);
    whoisParsed.chainStatus = 'partial';
    whoisParsed.failedHop = 'whois.registrar.example';
    const diagnostics = recordValue(response.diagnostics);
    recordValue(diagnostics.rdap).status = 'error';
    recordValue(diagnostics.whois).status = 'partial';
    const result = evidence.buildLookupEvidence(response);

    assert.deepEqual(result.sources.rdap, {
      status: 'error',
      error: 'RDAP timed out',
      attempts: [{
        endpoint: null, transportSecurity: null, status: null,
        outcome: 'timeout', detail: null, selected: false,
      }],
    });
    assert.equal(result.sources.whois.status, 'partial');
    assert.equal(result.sources.whois.failedHop, 'whois.registrar.example');
    assert.equal(result.analysis.registryComparison.counts.rdap_unavailable, 4);
    assert.equal(result.analysis.registryComparison.counts.whois_only, 0);
    assert.equal(result.analysis.registryComparison.sourceHealth.rdap.condition, 'unavailable');
    assert.equal(result.analysis.registryComparison.sourceHealth.whois.condition, 'incomplete');
    assert.equal(result.analysis.registrarStanding, null);
  });

  test('keeps partial registration sources explicit when no publication payload was retained', () => {
    const response = fixtureResponse();
    response.rdap = {};
    response.whois = { chain: [] };
    const diagnostics = recordValue(response.diagnostics);
    recordValue(diagnostics.rdap).status = 'partial';
    recordValue(diagnostics.whois).status = 'partial';

    const result = evidence.buildLookupEvidence(response);
    assert.equal(result.sources.rdap.status, 'partial');
    assert.equal(result.sources.rdap.parsed, null);
    assert.equal(Object.hasOwn(result.sources.rdap, 'raw'), false);
    assert.equal(result.sources.whois.status, 'partial');
    assert.equal(result.sources.whois.parsed, null);
    assert.deepEqual(result.sources.whois.chain, []);
    assert.equal(result.analysis.registrarStanding, null);
  });

  test('refuses complete registration sources without normalized publication data', () => {
    const missingRdap = fixtureResponse();
    missingRdap.rdap = {};
    assert.throws(
      () => evidence.buildLookupEvidence(missingRdap),
      /successful RDAP without normalised publication data/iu,
    );

    const missingWhois = fixtureResponse();
    missingWhois.whois = { chain: [] };
    assert.throws(
      () => evidence.buildLookupEvidence(missingWhois),
      /complete WHOIS without normalised publication data/iu,
    );
  });

  test('discloses redaction declarations omitted by the portable projection', () => {
    const overCap = fixtureResponse();
    const overCapParsed = recordValue(recordValue(overCap.rdap).parsed);
    overCapParsed.redactions = Array.from({ length: 101 }, (_, index) => ({
      name: `Field ${index}`,
      reason: null,
      method: 'removal',
      pathLanguage: 'jsonpath',
      prePath: `$.entities[${index}]`,
      postPath: null,
      replacementPath: null,
    }));
    overCapParsed.redactionsTruncated = false;
    const bounded = recordValue(evidence.buildLookupEvidence(overCap).sources.rdap.parsed);
    assert.equal(arrayValue(bounded.redactions).length, 100);
    assert.equal(bounded.redactionsTruncated, true);

    const malformed = fixtureResponse();
    const malformedParsed = recordValue(recordValue(malformed.rdap).parsed);
    malformedParsed.redactions = [{ name: 7 }];
    malformedParsed.redactionsTruncated = false;
    const filtered = recordValue(evidence.buildLookupEvidence(malformed).sources.rdap.parsed);
    assert.deepEqual(filtered.redactions, []);
    assert.equal(filtered.redactionsTruncated, true);
  });

  test('does not derive registry claims from publications whose diagnostics are unavailable', () => {
    const result = evidence.buildLookupEvidence({
      query: 'example.test',
      type: 'domain',
      inputHostname: 'example.test',
      registrableDomain: 'example.test',
      diagnostics: {
        rdap: { status: 'unsupported' },
        whois: { status: 'skipped' },
      },
      rdap: {
        parsed: { domain: 'INJECTED.EXAMPLE', registrar: { name: 'Injected Registrar' } },
        data: { authorization: 'must-not-export' },
      },
      whois: {
        parsed: { domainName: 'INJECTED.EXAMPLE', registrar: 'Injected Registrar' },
        chain: [{ server: 'whois.example.test', response: 'private publication' }],
      },
      availability: { applicable: true, state: 'unknown', confidence: 'low' },
    });
    assert.equal(result.sources.rdap.parsed, null);
    assert.equal(Object.hasOwn(result.sources.rdap, 'raw'), false);
    assert.equal(result.sources.whois.parsed, null);
    assert.deepEqual(result.sources.whois.chain, []);
    assert.deepEqual(result.analysis.registryComparison.fields, []);
    const registryInsights = recordValue(requiredValue(result.analysis.registryInsights));
    const contactDisclosure = recordValue(registryInsights.contactDisclosure);
    assert.equal(recordValue(contactDisclosure.registryRdap).state, 'unavailable');
    assert.equal(recordValue(contactDisclosure.whois).state, 'unavailable');
    assert.doesNotMatch(JSON.stringify(result.analysis), /Injected Registrar|INJECTED\.EXAMPLE/iu);
  });

  test('keeps an unavailable registrar publication neutral instead of inventing a discrepancy', () => {
    const response = fixtureResponse();
    const rdap = recordValue(response.rdap);
    rdap.registrarRdap = {
      status: 'unsupported',
      detail: 'The registry did not publish an eligible registrar RDAP link.',
    };
    const diagnostics = recordValue(response.diagnostics);
    recordValue(diagnostics.rdap).registrar = { status: 'unsupported' };
    const result = evidence.buildLookupEvidence(response);
    const comparison = requiredValue(result.analysis.registrarPublicationComparison);

    assert.equal(comparison.counts.conflict, 0);
    assert.equal(comparison.counts.registry_only, 0);
    assert.ok(comparison.counts.registrar_unavailable > 0);
    assert.equal(comparison.sourceHealth.registrar.condition, 'unavailable');
  });

  test('uses null when no registrar publication follow-up was represented', () => {
    const response = fixtureResponse();
    delete recordValue(response.rdap).registrarRdap;
    delete recordValue(recordValue(response.diagnostics).rdap).registrar;
    const result = evidence.buildLookupEvidence(response);
    assert.equal(result.analysis.registrarPublicationComparison, null);
  });

  test('uses null when no bounded observed network context was represented', () => {
    const response = fixtureResponse();
    delete response.networkContext;
    const result = evidence.buildLookupEvidence(response);
    assert.equal(result.sources.network, null);
  });

  test('uses null when no bounded reverse DNS source was represented', () => {
    const response = fixtureResponse();
    delete response.reverseDns;
    const result = evidence.buildLookupEvidence(response);
    assert.equal(result.sources.reverseDns, null);
  });

  test('suppresses unavailable network and reverse-DNS publications without erasing complete no-data observations', () => {
    for (const status of ['not_found', 'unsupported', 'error']) {
      const response = fixtureResponse();
      response.networkContext = {
        ...recordValue(response.networkContext),
        status,
        complete: true,
      };
      const source = requiredValue(evidence.buildLookupEvidence(response).sources.network);
      assert.equal(source.status, status);
      assert.equal(source.complete, status === 'not_found');
      assert.equal(source.endpoint, null);
      assert.equal(source.rdap, null);
      assert.equal(source.network, null);
    }
    for (const status of ['not_found', 'unsupported', 'skipped', 'error']) {
      const response = fixtureResponse();
      response.reverseDns = {
        ...recordValue(response.reverseDns),
        status,
        complete: true,
      };
      const source = requiredValue(evidence.buildLookupEvidence(response).sources.reverseDns);
      assert.equal(source.status, status);
      assert.equal(source.complete, status === 'not_found');
      assert.deepEqual(source.records.ptr, []);
    }
  });

  test('canonicalizes the submitted target instead of retaining URL paths, queries, or fragments', () => {
    const response = fixtureResponse();
    response.query = 'https://login.example.com/private/path?token=session-private#fragment';
    const result = evidence.buildLookupEvidence(response);

    assert.deepEqual(result.query, {
      submitted: 'login.example.com',
      type: 'domain',
      inputHostname: 'login.example.com',
      registrableDomain: 'example.com',
      isSubdomain: true,
    });
    assert.doesNotMatch(JSON.stringify(result.query), /private|token|fragment/iu);
  });

  test('uses null when no bounded security.txt source was represented', () => {
    const response = fixtureResponse();
    delete response.securityTxt;
    const result = evidence.buildLookupEvidence(response);
    assert.equal(result.sources.securityTxt, null);
  });

  test('rejects current homepage metadata that contradicts its parent source state', () => {
    for (const family of ['page', 'http'] as const) {
      const withoutChild = fixtureResponse();
      const withoutAvailability = recordValue(withoutChild.availability);
      if (family === 'page') {
        recordValue(withoutAvailability.pageIdentity).status = 'error';
      } else {
        recordValue(withoutAvailability.http).status = 'error';
      }
      assert.doesNotThrow(() => evidence.buildLookupEvidence(withoutChild));

      const response = fixtureResponse();
      const availability = recordValue(response.availability);
      if (family === 'page') {
        const page = recordValue(availability.pageIdentity);
        page.status = 'error';
        page.publicationMetadata = pagePublicationMetadataFixture();
      } else {
        const http = recordValue(availability.http);
        http.status = 'error';
        recordValue(http.response).deliveryMetadata = httpDeliveryMetadataFixture();
      }
      assert.throws(
        () => evidence.buildLookupEvidence(response),
        /invalid (?:page publication|HTTP delivery) metadata/iu,
      );
    }
  });

  test('bounds malformed imported lookup structures at the export boundary', () => {
    const result = evidence.buildLookupEvidence({
      rdap: { parsed: 'invalid' },
      whois: { parsed: 'invalid', chain: [null, 'invalid'] },
      diagnostics: 'invalid',
    });

    assert.deepEqual(result.analysis.registryComparison.fields, []);
    assert.equal(result.analysis.registrarPublicationComparison, null);
    assert.equal(result.sources.whois.status, 'error');
    assert.equal(result.sources.whois.queriedAt, undefined);
  });

  test('sanitizes over-bound strings before truncation and keeps the projection idempotent', () => {
    const raw = `prefix\u0000${'x'.repeat(evidence.LOOKUP_EVIDENCE_PORTABLE_MAX_STRING_LENGTH)}`;
    const projected = evidence.projectLookupEvidencePrivacySafeTree({ value: raw });
    const projectedAgain = evidence.projectLookupEvidencePrivacySafeTree(projected);

    assert.equal(projected.value.length, evidence.LOOKUP_EVIDENCE_PORTABLE_MAX_STRING_LENGTH);
    assert.doesNotMatch(projected.value, /[\u0000-\u001f\u007f]/u);
    assert.deepEqual(projectedAgain, projected);
    assert.doesNotThrow(() => evidence.assertLookupEvidencePrivacySafeTree(projected));
    assert.doesNotThrow(() => evidence.serializeLookupEvidence(projected));
  });

  test('fails portable projection at controlled depth before JavaScript recursion can overflow', () => {
    let nested: unknown = 'leaf';
    for (let index = 0; index <= evidence.LOOKUP_EVIDENCE_PORTABLE_MAX_DEPTH; index += 1) {
      nested = { detail: nested };
    }
    for (const project of [
      () => evidence.projectLookupEvidencePrivacySafeTree(nested),
      () => evidence.projectLookupEvidenceAvailability({ dns: { records: nested } }),
    ]) {
      assert.throws(project, (cause) => cause instanceof TypeError
        && !(cause instanceof RangeError)
        && /portable nesting limit/u.test(cause.message));
    }
  });

  test('applies the portable entry budget while projecting privacy and availability trees', () => {
    const records = Array.from(
      { length: evidence.LOOKUP_EVIDENCE_PORTABLE_MAX_ARRAY_ITEMS },
      (_, index) => ({ name: `record-${index}`, value: index }),
    );
    for (const project of [
      () => evidence.projectLookupEvidencePrivacySafeTree(records),
      () => evidence.projectLookupEvidenceAvailability({ dns: { records } }),
    ]) {
      assert.throws(project, (cause) => cause instanceof TypeError
        && !(cause instanceof RangeError)
        && /entry portable limit/u.test(cause.message));
    }
  });

  test('rejects prototype-sensitive source keys before they can become inherited derived evidence', () => {
    for (const key of ['__proto__']) {
      const response = fixtureResponse();
      recordValue(response.rdap).parsed = JSON.parse(
        `{"${key}":{"domain":"forged.example.test","statuses":["pendingDelete"]},"handle":"REAL-1"}`,
      );
      assert.throws(
        () => evidence.buildLookupEvidence(response),
        /Lookup response contains an unsafe object key/u,
        key,
      );
      assert.throws(
        () => evidence.projectLookupEvidencePrivacySafeTree(recordValue(response.rdap).parsed),
        /Lookup evidence projection contains an unsafe object key/u,
        key,
      );
    }
    const projected = evidence.projectLookupEvidencePrivacySafeTree(JSON.parse(
      '{"constructor":"ordinary additive value","prototype":"ordinary additive value"}',
    ));
    assert.deepEqual({ ...projected }, {
      constructor: 'ordinary additive value',
      prototype: 'ordinary additive value',
    });
    assert.equal(Object.getPrototypeOf(projected), Object.prototype);
  });

  test('requires every built evidence document to satisfy the portable tree contract', () => {
    const response = fixtureResponse();
    let nested: unknown = 'leaf';
    for (let index = 0; index <= evidence.LOOKUP_EVIDENCE_PORTABLE_MAX_DEPTH; index += 1) {
      nested = { detail: nested };
    }
    recordValue(response.availability).http = nested;
    assert.throws(
      () => evidence.buildLookupEvidence(response),
      (cause) => cause instanceof TypeError
        && !(cause instanceof RangeError)
        && /portable nesting limit/u.test(cause.message),
    );
  });

  test('rejects values that cannot round-trip through portable JSON', () => {
    for (const value of [
      Number.POSITIVE_INFINITY,
      Number.NaN,
      undefined,
      () => 'fixture',
      Symbol('fixture'),
      BigInt(1),
      new Date('2026-08-12T00:00:00.000Z'),
    ]) {
      assert.throws(
        () => evidence.serializeLookupEvidence({ value }),
        /non-(?:finite number|JSON value|JSON object)/u,
        String(value),
      );
    }
    const accepted = {
      minimum: -Number.MAX_VALUE,
      maximum: Number.MAX_VALUE,
      zero: 0,
      enabled: true,
      absent: null,
    };
    const serialized = evidence.serializeLookupEvidence(accepted);
    assert.equal(typeof serialized, 'string');
    assert.deepEqual(JSON.parse(serialized), accepted);
  });

  test('creates a bounded, filesystem-safe filename', () => {
    const filename = evidence.evidenceFilename(
      { registrableDomain: 'Bücher.Example/path' },
      Date.parse('2026-07-11T02:03:04.000Z')
    );
    assert.equal(filename, 'whoisleuth-evidence-b-cher.example-path-2026-07-11T02-03-04-000Z.json');
  });
});
