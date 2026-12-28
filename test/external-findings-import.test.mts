import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { canonicalArtifactJsonV2 } from '../packages/evidence/artifact-integrity.mts';
import {
  EXTERNAL_FINDINGS_SCHEMA,
  EXTERNAL_FINDINGS_VERSION,
  MAX_EXTERNAL_FINDINGS_PER_DOMAIN,
  mergeExternalFindingsIntoCase,
  mergeExternalFindingsIntoCases,
  parseExternalFindingsDocument,
  retainExternalFindingLimitations,
  externalFindingCaseProjection,
} from '../frontend/src/lib/analysis/external-findings-import.ts';
import { buildCaseExport, createCase, mergeCases } from '../frontend/src/lib/analysis/case-model.ts';
import { SUPPORTED_EXTERNAL_FINDINGS_VERSIONS } from '../packages/contracts/external-observation-interchange.mts';

const NOW = '2026-07-28T04:00:00.000Z';

function document(overrides: Record<string, unknown> = {}) {
  return {
    schema: EXTERNAL_FINDINGS_SCHEMA,
    schemaVersion: EXTERNAL_FINDINGS_VERSION,
    source: { name: 'Local analyst export', reference: 'offline collection' },
    findings: [{
      domain: 'review.example',
      category: 'page',
      evidenceClass: 'provider_report',
      summary: 'A login form was reported in a retained external observation.',
      observedAt: '2026-07-27T01:00:00.000Z',
      completeness: 'partial',
      limitations: ['Rendered behavior was not retained.'],
      reference: 'finding-17',
    }],
    ...overrides,
  };
}

describe('strict external findings import', () => {
  test('the import guide distinguishes the current writer from supported historical input', () => {
    const guide = readFileSync(new URL('../docs/external-findings-import.md', import.meta.url), 'utf8');
    const section = guide.split('## Current and historical schemas')[1]!.split('```')[0]!;
    assert.equal(Number(/current writer emits version (\d+)/u.exec(section)?.[1]), EXTERNAL_FINDINGS_VERSION);
    const readers = /reader supports versions ([\d, and]+)/u.exec(section)?.[1]?.match(/\d+/gu)?.map(Number);
    assert.deepEqual(readers, [...SUPPORTED_EXTERNAL_FINDINGS_VERSIONS]);
    const example = JSON.parse(/```json\n([\s\S]+?)\n```/u.exec(guide)![1]!);
    assert.equal(example.schemaVersion, 4);
    assert.equal(parseExternalFindingsDocument(example).schemaVersion, 4);
    assert.match(section, /version 4 example below remains supported historical input/u);
    assert.match(guide, /`infrastructureObservation`: version 5 only/u);
  });

  test('deduplicates only identical admitted findings, retaining distinct references, qualifications and structured values', () => {
    const base = document().findings[0]!;
    const findings = [base, { ...base, reference: 'finding-18' }, { ...base, limitations: ['Different qualification.'] },
      { ...base, structuredObservation: { sourceSchema: 'whoisleuth.certificate-observation-rows', sourceVersion: 1, field: 'issuer', value: 'Issuer A' } },
      { ...base, structuredObservation: { sourceSchema: 'whoisleuth.certificate-observation-rows', sourceVersion: 1, field: 'issuer', value: 'Issuer B' } }];
    const forward = parseExternalFindingsDocument(document({ findings: [...findings, structuredClone(base)] }));
    const reverse = parseExternalFindingsDocument(document({ findings: [...findings].reverse() }));
    assert.equal(forward.findings.length, findings.length);
    assert.deepEqual(new Set(forward.findings.map(finding => JSON.stringify(finding))), new Set(reverse.findings.map(finding => JSON.stringify(finding))));
    const combined = mergeExternalFindingsIntoCases([], forward, NOW);
    assert.equal(combined.casesCreated, 1);
    assert.equal(combined.casesUpdated, 0);
    assert.equal(combined.findingsAdded, findings.length);
    const replay = mergeExternalFindingsIntoCases(combined.cases, reverse, NOW);
    assert.equal(replay.casesCreated, 0);
    assert.equal(replay.casesUpdated, 0);
    assert.equal(replay.duplicatesSkipped, findings.length);
    assert.equal(combined.cases[0]!.evidencePins.length, findings.length);
  });

  test('previews the exact retained material and keeps long reimports distinct from changed suffixes', () => {
    const raw = document({
      source: { name: 'S'.repeat(80), reference: 'R'.repeat(500) },
      findings: [{ ...document().findings[0], summary: 'V'.repeat(900), reference: `${'x'.repeat(499)}A`,
        limitations: Array.from({ length: 8 }, (_, index) => `Qualification ${index + 1}`) }],
    });
    const parsed = parseExternalFindingsDocument(raw);
    const finding = parsed.findings[0]!;
    const projection = externalFindingCaseProjection(finding, parsed.source);
    assert.deepEqual(projection.shortenedFields, ['finding value', 'source label', 'source reference']);
    assert.equal(projection.omittedLimitations, 4);
    assert.equal(projection.evidencePin.value.length, 1_000);
    assert.equal(projection.evidencePin.source.length, 80);
    assert.equal(projection.evidencePin.truncated, true);
    assert.equal(projection.evidencePin.limitations.length, 8);
    assert.ok(projection.evidencePin.limitations.every((item) => item.length <= 240));
    assert.ok(projection.evidencePin.limitations.some((item) => /4 supplied limitations were omitted/u.test(item)));
    assert.match(projection.evidencePin.importContentSha256!, /^[a-f0-9]{64}$/u);
    assert.match(projection.evidencePin.limitations[0]!, /did not collect or independently verify/u);
    assert.equal(projection.sighting.state, 'reported_by_provider');
    assert.equal(projection.sighting.sourceClass, 'provider');
    assert.equal(projection.sighting.category, 'website');
    assert.equal(projection.sighting.observedAt, '2026-07-27T01:00:00.000Z');
    const merged = mergeExternalFindingsIntoCases([], parsed, NOW);
    const retained = merged.cases[0]!;
    const { id: _pinId, createdAt: _pinTime, ...material } = retained.evidencePins[0]!;
    const { id: _sightingId, createdAt: _sightingTime, evidencePinId: _reference, ...sighting } = retained.sightings[0]!;
    assert.deepEqual(material, projection.evidencePin);
    assert.deepEqual(sighting, projection.sighting);
    assert.equal(retained.evidencePins[0]!.createdAt, NOW);
    const restored = mergeCases([], buildCaseExport(merged.cases, NOW));
    assert.equal(restored.cases[0]!.evidencePins[0]!.importContentSha256, projection.evidencePin.importContentSha256);
    assert.equal(mergeExternalFindingsIntoCases(restored.cases, parsed, NOW).duplicatesSkipped, 1);
    assert.equal(mergeExternalFindingsIntoCases(merged.cases, parsed, NOW).duplicatesSkipped, 1);
    const changed = parseExternalFindingsDocument({ ...raw, findings: [{ ...raw.findings[0], reference: `${'x'.repeat(499)}B` }] });
    assert.equal(externalFindingCaseProjection(changed.findings[0]!, changed.source).evidencePin.value, projection.evidencePin.value);
    const distinct = mergeExternalFindingsIntoCases(merged.cases, changed, NOW);
    assert.equal(distinct.findingsAdded, 1);
    assert.equal(distinct.cases[0]!.evidencePins.length, 2);
    assert.notEqual(distinct.cases[0]!.evidencePins[0]!.importContentSha256, distinct.cases[0]!.evidencePins[1]!.importContentSha256);
    const modified = structuredClone(merged.cases);
    modified[0]!.evidencePins[0]!.value = 'Changed after import';
    assert.equal(mergeExternalFindingsIntoCases(modified, parsed, NOW).findingsAdded, 1);
    const historical = structuredClone(merged.cases);
    delete historical[0]!.evidencePins[0]!.importContentSha256;
    assert.equal(mergeExternalFindingsIntoCases(historical, parsed, NOW).findingsAdded, 1);
  });

  test('recognises complete historical marker-free pins but not changed qualifications', () => {
    const parsed = parseExternalFindingsDocument(document());
    const saved = mergeExternalFindingsIntoCases([], parsed, NOW);
    const old = structuredClone(saved.cases);
    for (const pin of old[0]!.evidencePins) delete pin.importContentSha256;
    assert.equal(mergeExternalFindingsIntoCases(old, parsed, NOW).duplicatesSkipped, 1);
    const changed = parseExternalFindingsDocument(document({ findings: [{ ...document().findings[0], limitations: ['A conflicting source qualification.'] }] }));
    assert.equal(mergeExternalFindingsIntoCases(old, changed, NOW).findingsAdded, 1);
  });
  test('keeps bounded supplied qualifications intact unless mandatory facts need space', () => {
    const supplied = Array.from({ length: 8 }, (_, index) => `Qualification ${index + 1}`);
    assert.deepEqual(retainExternalFindingLimitations(supplied, []), supplied);
    assert.deepEqual(retainExternalFindingLimitations(['Repeated', 'Repeated', 'Additional'], ['Repeated']), ['Repeated', 'Additional']);
    assert.throws(() => retainExternalFindingLimitations(['Additional'], supplied), /no room to disclose/u);
    assert.throws(() => retainExternalFindingLimitations(['x'.repeat(241)], []), /bounded text/u);
    assert.throws(() => retainExternalFindingLimitations(supplied.concat('Additional'), []), /no more than 8/u);
  });

  test('normalizes the documented inert schema', () => {
    const parsed = parseExternalFindingsDocument(document());
    assert.equal(parsed.source.name, 'Local analyst export');
    assert.equal(parsed.findings[0]?.domain, 'review.example');
    assert.equal(parsed.findings[0]?.reference, 'finding-17');
    assert.equal(parsed.findings[0]?.evidenceClass, 'provider_report');
  });

  test('rejects reader-only version 1 and preserves current deployment observations', () => {
    assert.throws(() => parseExternalFindingsDocument(document({ schemaVersion: 1 })), /schema version 4/u);
    const deployment = document({ findings: [{ ...document().findings[0], evidenceClass: 'deployment_observation' }] });
    assert.equal(parseExternalFindingsDocument(deployment).findings[0]?.evidenceClass, 'deployment_observation');
  });

  test('requires explicit zones in schema 4 and rejects reader-only timestamps', () => {
    const zoneLess = '2026-07-27T12:00:00.000';
    assert.throws(() => parseExternalFindingsDocument(document({
      source: { name: 'Current import', reference: null, collectedAt: zoneLess },
      findings: [{ ...document().findings[0], observedAt: zoneLess }],
    })), /explicit timezone/u);

    assert.throws(() => parseExternalFindingsDocument(document({
      schemaVersion: 3,
      source: { name: 'Legacy import', reference: null, collectedAt: zoneLess },
      findings: [{ ...document().findings[0], observedAt: zoneLess }],
    })), /schema version 4/u);

    const offset = parseExternalFindingsDocument(document({
      source: { name: 'Current import', reference: null, collectedAt: '2026-07-27T12:00:00.000+01:00' },
      findings: [{ ...document().findings[0], observedAt: '2026-07-27T12:00:00.000+01:00' }],
    }));
    assert.equal(offset.findings[0]?.observedAt, '2026-07-27T11:00:00.000Z');
  });

  test('rejects future schemas, additional fields, controls, and unsupported categories', () => {
    assert.equal(parseExternalFindingsDocument(document({ schemaVersion: 5 })).schemaVersion, 5);
    assert.throws(() => parseExternalFindingsDocument(document({ schemaVersion: 6 })), /schema version/u);
    assert.throws(() => parseExternalFindingsDocument({ ...document(), executable: 'no' }), /additional top-level/u);
    assert.throws(() => parseExternalFindingsDocument(document({
      findings: [{ ...document().findings[0], summary: 'bad\u0000value' }],
    })), /control characters/u);
    assert.throws(() => parseExternalFindingsDocument(document({
      findings: [{ ...document().findings[0], category: 'ownership' }],
    })), /category is unsupported/u);
  });

  test('rejects Unicode formatting controls across retained finding fields', () => {
    for (const unsafe of ['\u202e', '\u2060']) {
      for (const unsafeDocument of [
        document({ source: { name: `Local${unsafe}source`, reference: null } }),
        document({ findings: [{ ...document().findings[0], summary: `Reported${unsafe}claim` }] }),
        document({ findings: [{ ...document().findings[0], limitations: [`Bounded${unsafe}limitation`] }] }),
        document({ findings: [{ ...document().findings[0], reference: `finding${unsafe}17` }] }),
      ]) {
        assert.throws(
          () => parseExternalFindingsDocument(unsafeDocument),
          /unsafe control.*formatting/iu,
        );
      }
    }
  });

  test('requires complete, matching event metadata only on certificate observations', () => {
    const structuredObservation = {
      sourceSchema: 'whoisleuth.certificate-observation-rows',
      sourceVersion: 1,
      field: 'certificateSha256',
      value: 'a'.repeat(64),
      issuer: 'Fixture issuer',
      notAfter: '2026-12-01T00:00:00.000Z',
      eventId: 'b'.repeat(64),
      logId: 'fixture-log',
      certificateSha256: 'a'.repeat(64),
      dnsNameCount: 2,
      namesComplete: true,
    };
    const certificate = {
      ...document().findings[0],
      category: 'certificate',
      structuredObservation,
    };
    const parsed = parseExternalFindingsDocument(document({ findings: [certificate] }));
    assert.equal(parsed.findings[0]?.structuredObservation?.eventId, 'b'.repeat(64));
    assert.throws(() => parseExternalFindingsDocument(document({
      schemaVersion: 3,
      findings: [certificate],
    })), /schema version 4/u);
    assert.throws(() => parseExternalFindingsDocument(document({
      findings: [{ ...certificate, structuredObservation: { ...structuredObservation, certificateSha256: 'c'.repeat(64) } }],
    })), /digest must match/u);
    assert.throws(() => parseExternalFindingsDocument(document({
      findings: [{ ...certificate, structuredObservation: { ...structuredObservation, executable: true } }],
    })), /additional fields/u);
  });

  test('rejects a single-domain import beyond the evidence-pin budget boundary', () => {
    assert.throws(() => parseExternalFindingsDocument(document({
      findings: Array.from({ length: MAX_EXTERNAL_FINDINGS_PER_DOMAIN + 1 }, (_, index) => ({
        ...document().findings[0],
        summary: `Finding ${index}`,
      })),
    })), /per-domain limit/u);
  });

  test('adds local evidence pins without changing analyst status or disposition', () => {
    const current = createCase({
      domain: 'review.example',
      status: 'resolved',
      disposition: 'false_positive',
      source: 'lookup',
      closure: {
        reason: 'false_positive',
        summary: 'The analyst deliberately closed the retained false-positive case.',
        limitations: ['This closure does not establish remediation or safety.'],
      },
    }, NOW);
    const parsed = parseExternalFindingsDocument(document());
    const merged = mergeExternalFindingsIntoCases([current], parsed, NOW);
    const record = merged.cases[0];
    assert.equal(merged.casesUpdated, 1);
    assert.equal(merged.findingsAdded, 1);
    assert.equal(record?.status, 'resolved');
    assert.equal(record?.disposition, 'false_positive');
    assert.equal(record?.evidencePins[0]?.source, 'Provider report: Local analyst export');
    assert.match(record?.evidencePins[0]?.limitations[0] ?? '', /did not collect or independently verify/u);
    assert.equal(record?.sightings[0]?.state, 'reported_by_provider');
    assert.equal(record?.sightings[0]?.evidencePinId, record?.evidencePins[0]?.id);
  });

  test('creates missing cases and makes repeated imports idempotent', () => {
    const parsed = parseExternalFindingsDocument(document());
    const first = mergeExternalFindingsIntoCases([], parsed, NOW);
    const second = mergeExternalFindingsIntoCases(first.cases, parsed, NOW);
    assert.equal(first.casesCreated, 1);
    assert.equal(first.findingsAdded, 1);
    assert.equal(second.findingsAdded, 0);
    assert.equal(second.duplicatesSkipped, 1);
    assert.equal(second.cases[0]?.evidencePins.length, 1);
    assert.equal(second.cases[0]?.sightings.length, 1);
  });

  test('targets an exact captured hostname into its selected registrable-domain Case', () => {
    const current = createCase({ domain: 'review.example', source: 'lookup' }, NOW);
    const parsed = parseExternalFindingsDocument(document({
      findings: [{ ...document().findings[0], domain: 'login.review.example' }],
    }));
    const first = mergeExternalFindingsIntoCase([current], current.id, parsed, NOW);
    const second = mergeExternalFindingsIntoCase(first.cases, current.id, parsed, NOW);

    assert.equal(first.cases.length, 1);
    assert.equal(first.record.id, current.id);
    assert.equal(first.record.domain, 'review.example');
    assert.equal(first.findingsAdded, 1);
    assert.equal(first.record.evidencePins[0]?.observationHostname, 'login.review.example');
    assert.ok(first.record.evidencePins[0]?.value.startsWith(parsed.findings[0]!.summary));
    assert.equal(second.findingsAdded, 0);
    assert.equal(second.duplicatesSkipped, 1);
    assert.equal(second.record.evidencePins.length, 1);
  });

  for (const category of ['dns', 'certificate'] as const) test(`retains exact ${category} hostname and complete finding identity through selected Case export`, () => {
    const current = createCase({ domain: 'review.example', source: 'lookup' }, NOW);
    const parsed = parseExternalFindingsDocument(document({
      findings: ['A', 'B'].map(suffix => ({
        ...document().findings[0], category, domain: 'login.review.example',
        summary: `${'x'.repeat(899)}${suffix}`,
        structuredObservation: {
          sourceSchema: category === 'dns' ? 'whoisleuth.dns-observation-rows' : 'whoisleuth.certificate-observation-rows',
          sourceVersion: 1, field: category === 'dns' ? 'a' : 'issuer',
          value: category === 'dns' ? '192.0.2.1' : 'Fixture issuer',
        },
      })),
    }));
    const original = structuredClone(parsed);
    const expectedDigests = parsed.findings.map(finding => createHash('sha256').update(canonicalArtifactJsonV2({
      sourceName: parsed.source.name, sourceReference: parsed.source.reference, finding,
    })).digest('hex'));
    assert.notEqual(expectedDigests[0], expectedDigests[1]);
    const merged = mergeExternalFindingsIntoCase([current], current.id, parsed, NOW);
    assert.equal(merged.findingsAdded, 2);
    assert.equal(merged.duplicatesSkipped, 0);
    assert.deepEqual(parsed, original);
    const exported = buildCaseExport(merged.cases, NOW);
    const restored = mergeCases([], JSON.parse(JSON.stringify(exported))).cases;
    for (const record of [merged.record, exported.cases[0]!, restored[0]!]) {
      assert.equal(record.domain, 'review.example');
      assert.equal(record.evidencePins.length, 2);
      assert.deepEqual(new Set(record.evidencePins.map(pin => pin.importContentSha256)), new Set(expectedDigests));
      for (const pin of record.evidencePins) {
        assert.equal(pin.observationHostname, 'login.review.example');
        assert.equal(pin.value, parsed.findings[0]!.structuredObservation!.value);
        assert.equal(pin.sourceSchema?.schema, parsed.findings[0]!.structuredObservation!.sourceSchema);
      }
    }
    const repeated = mergeExternalFindingsIntoCase(restored, current.id, parsed, NOW);
    assert.equal(repeated.findingsAdded, 0);
    assert.equal(repeated.duplicatesSkipped, 2);
  });

  test('updates only the selected Case identity when recovered local data contains a duplicate domain', () => {
    const first = createCase({ domain: 'review.example', source: 'lookup' }, NOW);
    const selected = createCase({ domain: 'review.example', source: 'manual' }, NOW);
    const parsed = parseExternalFindingsDocument(document({
      findings: [{ ...document().findings[0], domain: 'capture.review.example' }],
    }));

    const merged = mergeExternalFindingsIntoCase([first, selected], selected.id, parsed, NOW);
    assert.equal(merged.cases.find((record) => record.id === first.id)?.evidencePins.length, 0);
    assert.equal(merged.cases.find((record) => record.id === selected.id)?.evidencePins.length, 1);
    assert.equal(merged.record.id, selected.id);
  });

  test('rejects unrelated targeted findings without changing the selected Case', () => {
    const current = createCase({ domain: 'review.example', source: 'lookup' }, NOW);
    const parsed = parseExternalFindingsDocument(document({
      findings: [{ ...document().findings[0], domain: 'unrelated.example' }],
    }));

    assert.throws(
      () => mergeExternalFindingsIntoCase([current], current.id, parsed, NOW),
      /does not belong to the selected Case/u,
    );
    assert.equal(current.evidencePins.length, 0);
    assert.equal(current.sightings.length, 0);
  });

  test('fails closed when a targeted import names a missing Case', () => {
    const parsed = parseExternalFindingsDocument(document());
    assert.throws(
      () => mergeExternalFindingsIntoCase([], 'missing-case', parsed, NOW),
      /Select an existing Case/u,
    );
  });
});
