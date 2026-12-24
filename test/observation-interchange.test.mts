import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { buildCtEventFindings } from '../cli/ct-event-intake.mts';
import {
  EXTERNAL_OBSERVATION_MAPPING_SCHEMA,
  mapExternalObservations,
} from '../cli/external-observation-mapping.mts';
import { buildOpenAssetModelBridge } from '../cli/open-asset-model-bridge.mts';
import { parseExternalFindingsDocument } from '../frontend/src/lib/analysis/external-findings-import.ts';

const NOW = '2026-08-05T10:00:00.000Z';

function mappingInput() {
  return {
    schema: EXTERNAL_OBSERVATION_MAPPING_SCHEMA,
    version: 1,
    source: { name: 'Local source fixture', reference: 'fixture:batch', collectedAt: NOW },
    profile: {
      id: 'fixture-profile', version: 1,
      domainField: 'target.domain', summaryField: 'finding.summary', observedAtField: 'time.observed',
      referenceField: 'finding.reference', completenessField: 'finding.completeness',
      category: 'reputation', evidenceClass: 'provider_report',
      limitations: ['Fixture data only.'],
    },
    records: [{
      target: { domain: 'Portal.Example.Test' },
      finding: { summary: 'Fixture observation', reference: 'fixture:1', completeness: 'partial' },
      time: { observed: NOW },
    }],
  };
}

describe('external observation mapping and asset bridge', () => {
  test('requires the selected domain field to contain the entire hostname', () => {
    const source = mappingInput();
    const mapped = (domain: string) => mapExternalObservations({
      ...source, records: [{ ...source.records[0]!, target: { domain } }],
    });
    for (const name of ['example.test/path', '*.example.test?query', 'example.test#fragment', 'example.test\\path']) {
      assert.throws(() => mapped(name), /valid DNS name/u);
    }
    assert.equal(mapped('*.BÜCHER.test.').findings[0]?.domain, 'xn--bcher-kva.test');
  });

  test('selects capped domains and summary ties without locale-sensitive collation', t => {
    t.mock.method(String.prototype, 'localeCompare', () => assert.fail('Selection must not use host collation'));
    const base = mappingInput();
    const names = ['z.example', 'aa.example', ...Array.from({ length: 24 }, (_, i) => `a${String(i).padStart(2, '0')}.example`)];
    const input = { ...base, records: names.map(domain => ({ ...base.records[0]!, target: { domain } })) };
    const result = mapExternalObservations(input);
    assert.deepEqual(result.findings.map(item => item.domain), [...names.slice(2), 'aa.example']);
    assert.deepEqual(mapExternalObservations({ ...input, records: [...input.records].reverse() }), result);
    const summaries = ['ä', 'z', ...Array.from({ length: 19 }, (_, i) => `A${String(i).padStart(2, '0')}`)];
    const ties = mapExternalObservations({ ...base, records: summaries.map(summary => ({
      ...base.records[0]!, finding: { ...base.records[0]!.finding, summary },
    })) });
    assert.deepEqual(ties.findings.map(item => item.summary), [...summaries.slice(2), 'z']);
  });

  test('applies a non-executable dotted-field profile into browser-compatible findings', () => {
    const document = mapExternalObservations(mappingInput());
    assert.equal(parseExternalFindingsDocument(document).findings[0]?.domain, 'portal.example.test');
    assert.equal(document.findings[0]?.completeness, 'partial');
    assert.match(document.findings[0]?.limitations.join(' ') ?? '', /profile fixture-profile version 1/iu);
  });

  test('reserves bounded mapping and omission notices before supplied qualifications', () => {
    const input = mappingInput();
    input.profile.limitations = Array.from({ length: 8 }, (_, index) => `Source qualification ${index + 1}`);
    input.records = Array.from({ length: 21 }, (_, index) => ({
      ...structuredClone(input.records[0]!),
      finding: { ...input.records[0]!.finding, summary: `Observation ${index}`, completeness: 'complete' },
    }));
    const before = structuredClone(input);
    const document = mapExternalObservations(input);
    assert.equal(document.findings.length, 20);
    for (const finding of document.findings) {
      assert.equal(finding.limitations.length, 8);
      assert.match(finding.limitations.join(' '), /profile fixture-profile version 1.*20 of 21 unique findings.*3 supplied limitations were omitted/u);
      assert.deepEqual(finding.limitations.filter((item) => item.startsWith('Source qualification')), input.profile.limitations.slice(0, 5));
    }
    assert.deepEqual(input, before);
    const full = mapExternalObservations({ ...input, records: input.records.slice(0, 1) });
    assert.match(full.findings[0]!.limitations.join(' '), /2 supplied limitations were omitted/u);
    assert.doesNotMatch(full.findings[0]!.limitations.join(' '), /unique findings/u);
  });

  test('rejects prototype paths, unsupported completeness, and additional fields', () => {
    const unsafe = mappingInput();
    unsafe.profile.domainField = '__proto__.domain';
    assert.throws(() => mapExternalObservations(unsafe), /safe bounded dotted field path/iu);
    const incomplete = mappingInput();
    incomplete.records[0]!.finding.completeness = 'successful';
    assert.throws(() => mapExternalObservations(incomplete), /completeness is unsupported/iu);
    assert.throws(() => mapExternalObservations({ ...mappingInput(), executable: true }), /unknown field/iu);
  });

  test('projects certificate findings into bounded documented asset and relation vocabulary', () => {
    const findings = buildCtEventFindings({
      schema: 'whoisleuth.ct-event-batch', version: 1,
      source: { name: 'Local certificate fixture', reference: null, collectedAt: NOW },
      events: [{
        logId: 'fixture:1', observedAt: NOW, certificateSha256: 'a'.repeat(64),
        dnsNames: ['certificate.example.test'], issuer: 'Fixture issuer', notAfter: '2026-12-01T00:00:00Z',
        completeness: 'complete', limitations: [],
      }],
    });
    const bridge = buildOpenAssetModelBridge(findings, NOW);
    assert.deepEqual(bridge.assets.map((asset) => asset.type), ['FQDN', 'TLSCertificate']);
    assert.equal(bridge.relations[0]?.label, 'san_dns_name');
    assert.equal('confidence' in bridge.relations[0]!, false);
    assert.match(bridge.limitations.join(' '), /receiving tools must still validate/iu);
  });

  test('rejects malformed certificate digests and does not treat non-address DNS fields as address relations', () => {
    const findings = buildCtEventFindings({
      schema: 'whoisleuth.ct-event-batch', version: 1,
      source: { name: 'Local certificate fixture', reference: null, collectedAt: NOW },
      events: [{
        logId: 'fixture:1', observedAt: NOW, certificateSha256: 'a'.repeat(64),
        dnsNames: ['certificate.example.test'], issuer: null, notAfter: null,
        completeness: 'complete', limitations: [],
      }],
    });
    const malformed = {
      ...findings,
      findings: findings.findings.map((finding, index) => index === 0 ? {
        ...finding,
        structuredObservation: { ...finding.structuredObservation!, value: 'not-a-digest' },
      } : finding),
    };
    assert.throws(() => buildOpenAssetModelBridge(malformed, NOW), /SHA-256 hexadecimal digest/iu);

    const dns = {
      ...findings,
      findings: findings.findings.map((finding, index) => index === 0 ? {
        ...finding,
        category: 'dns' as const,
        structuredObservation: {
          ...finding.structuredObservation!,
          sourceSchema: 'whoisleuth.dns-observation-rows' as const,
          field: 'TXT',
          value: '192.0.2.1',
          eventId: null,
          logId: null,
          certificateSha256: null,
          dnsNameCount: null,
          namesComplete: null,
        },
      } : finding),
    };
    const bridge = buildOpenAssetModelBridge(dns, NOW);
    assert.deepEqual(bridge.assets.map((asset) => asset.type), ['FQDN']);
    assert.equal(bridge.relations.length, 0);
  });
});
