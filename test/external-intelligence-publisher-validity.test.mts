import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { buildCaseExport, createCase, mergeCases, normalizeCaseStore } from '../frontend/src/lib/analysis/case-model.ts';
import { buildCaseReport, buildCaseReportVerificationProjection } from '../frontend/src/lib/analysis/case-report.ts';
import {
  mergeExternalIntelligenceIntoCase,
  parseExternalIntelligenceDocument,
} from '../frontend/src/lib/analysis/external-intelligence-import.ts';
import {
  casePublisherValidityState,
  readCaseAssertionPublisherValidity,
} from '../packages/cases/case-assertion-publisher-validity.mts';
import {
  CASE_SCHEMA_VERSION,
  DELIVERY_CORRECTION_CASE_REPORT_SCHEMA_VERSION,
  PUBLISHER_VALIDITY_CASE_SCHEMA_VERSION,
  ROUTE_GUIDANCE_CASE_SCHEMA_VERSION,
} from '../packages/contracts/case-portability.mts';

const DIGEST = 'b'.repeat(64);
const NOW = '2026-08-22T00:00:00.000Z';
const BEFORE = '2026-08-01T00:00:00.000Z';
const TOMORROW = '2026-08-23T00:00:00.000Z';
const LATER = '2026-09-22T00:00:00.000Z';

function indicator(suffix: string, fields: Record<string, unknown> = {}) {
  return {
    type: 'indicator', spec_version: '2.1', id: `indicator--00000000-0000-4000-8000-0000000000${suffix}`,
    created: BEFORE, modified: BEFORE, pattern_type: 'stix',
    pattern: `[domain-name:value = 'validity-${suffix}.example.test']`, valid_from: BEFORE, ...fields,
  };
}

function preview(objects: unknown[], now = NOW) {
  return parseExternalIntelligenceDocument({ type: 'bundle', id: 'bundle--00000000-0000-4000-8000-000000000099', objects }, DIGEST, { now });
}

describe('STIX publisher withdrawal and validity', () => {
  test('excludes withdrawn and ended indicators and keeps the window on admitted ones', () => {
    const result = preview([
      indicator('01', { revoked: true }),
      indicator('02', { valid_until: NOW }),
      indicator('03', { valid_from: TOMORROW, valid_until: LATER }),
      indicator('04', { valid_until: TOMORROW }),
      indicator('05'),
    ]);
    const reasons = Object.fromEntries(result.exclusions.map((item) => [item.externalId?.slice(-2), item.reason]));
    assert.match(reasons['01'] ?? '', /withdrew/u);
    assert.match(reasons['02'] ?? '', /validity period ended/u);
    assert.deepEqual(result.withdrawnExternalIds, ['indicator--00000000-0000-4000-8000-000000000001']);
    const validity = Object.fromEntries(result.items.map((item) => [item.entityValue, item.publisherValidity]));
    assert.deepEqual(validity['validity-03.example.test'], { validFrom: TOMORROW, validUntil: LATER });
    assert.deepEqual(validity['validity-04.example.test'], { validFrom: BEFORE, validUntil: TOMORROW });
    assert.deepEqual(validity['validity-05.example.test'], { validFrom: BEFORE, validUntil: null });
    assert.equal(result.items.length, 3);
  });

  test('uses only the latest revision of an object, so an earlier copy cannot outlive a withdrawal', () => {
    const withdrawnLater = preview([indicator('06'), indicator('06', { modified: NOW, revoked: true })]);
    assert.equal(withdrawnLater.items.length, 0);
    assert.ok(withdrawnLater.exclusions.some((item) => /withdrew/u.test(item.reason)));
    assert.ok(withdrawnLater.exclusions.some((item) => /later revision/u.test(item.reason)));

    const reinstated = preview([indicator('07', { revoked: true }), indicator('07', { modified: NOW })]);
    assert.deepEqual(reinstated.items.map((item) => item.entityValue), ['validity-07.example.test']);

    const ambiguous = preview([indicator('08', { modified: NOW }), indicator('08', { modified: NOW, revoked: true })]);
    assert.equal(ambiguous.items.length, 0);
    assert.ok(ambiguous.exclusions.every((item) => /share the latest modified time/u.test(item.reason)));
  });

  test('refuses malformed withdrawal and validity values instead of admitting an unqualified claim', () => {
    const result = preview([indicator('09', { revoked: 'yes' }), indicator('10', { valid_until: BEFORE })]);
    assert.equal(result.items.length, 0);
    assert.match(result.exclusions[0]?.reason ?? '', /revoked property is malformed/u);
    assert.match(result.exclusions[1]?.reason ?? '', /valid_until is not after valid_from/u);
    assert.throws(() => preview([indicator('11', { valid_until: '2026-09-01' })]), /explicit timezone/u);
  });

  test('a withdrawn observation does not date an observable', () => {
    const domain = { type: 'domain-name', spec_version: '2.1', id: 'domain-name--00000000-0000-4000-8000-000000000012', value: 'observed.example.test' };
    const observation = (fields: Record<string, unknown>) => ({ type: 'observed-data', spec_version: '2.1',
      id: 'observed-data--00000000-0000-4000-8000-000000000013', created: BEFORE, modified: BEFORE,
      first_observed: BEFORE, last_observed: BEFORE, number_observed: 1, object_refs: [domain.id], ...fields });
    assert.equal(preview([domain, observation({})]).items[0]?.observedAt, BEFORE);
    assert.equal(preview([domain, observation({ revoked: true })]).items[0]?.observedAt, null);
  });
});

describe('Case schema 24 publisher validity', () => {
  test('keeps the window through import, storage, export and the report without changing the assertion', () => {
    const target = createCase({ domain: 'validity.example.test' }, NOW);
    const imported = preview([indicator('14', { valid_until: LATER })]);
    const merged = mergeExternalIntelligenceIntoCase([target], target.id, imported, NOW).record;
    const assertion = merged.assertions[0]!;
    assert.equal(assertion.state, 'open');
    assert.deepEqual(assertion.provenance?.publisherValidity, { validFrom: BEFORE, validUntil: LATER });

    const stored = normalizeCaseStore({ version: CASE_SCHEMA_VERSION, cases: [merged] }).cases[0]!;
    assert.deepEqual(stored.assertions[0]?.provenance?.publisherValidity, { validFrom: BEFORE, validUntil: LATER });
    const exported = buildCaseExport([stored], NOW);
    assert.deepEqual(mergeCases([], exported).cases[0]?.assertions[0]?.provenance?.publisherValidity, { validFrom: BEFORE, validUntil: LATER });

    const report = buildCaseReport(stored, { generatedAt: NOW });
    assert.match(report.markdown, /Publisher validity: 2026-08-01T00:00:00\.000Z to 2026-09-22T00:00:00\.000Z/u);
    assert.throws(() => buildCaseReportVerificationProjection(stored, { generatedAt: NOW }, DELIVERY_CORRECTION_CASE_REPORT_SCHEMA_VERSION),
      /cannot declare publisher validity/u);
  });

  test('is refused in earlier schemas and admitted only exactly', () => {
    const window = { validFrom: BEFORE, validUntil: LATER };
    assert.throws(() => readCaseAssertionPublisherValidity(window, ROUTE_GUIDANCE_CASE_SCHEMA_VERSION), /requires Case schema 24/u);
    assert.deepEqual(readCaseAssertionPublisherValidity(window, PUBLISHER_VALIDITY_CASE_SCHEMA_VERSION), window);
    for (const malformed of [
      { validFrom: null, validUntil: null },
      { validFrom: LATER, validUntil: BEFORE },
      { validFrom: '2026-08-01T00:00:00Z', validUntil: null },
      { validFrom: BEFORE, validUntil: LATER, note: 'extra' },
      { validFrom: BEFORE },
    ]) assert.throws(() => readCaseAssertionPublisherValidity(malformed), /malformed/u);

    const fixture = JSON.parse(readFileSync(new URL('./fixtures/case-lifecycle/case-export-v24-publisher-validity.json', import.meta.url), 'utf8'));
    assert.deepEqual(buildCaseExport(mergeCases([], fixture).cases, fixture.exportedAt), fixture);
    assert.throws(() => mergeCases([], { ...fixture, version: ROUTE_GUIDANCE_CASE_SCHEMA_VERSION }), /requires Case schema 24/u);
  });

  test('reports where a time falls in the window without treating an ended window as a verdict', () => {
    const window = { validFrom: TOMORROW, validUntil: LATER };
    assert.equal(casePublisherValidityState(window, new Date(NOW)), 'not_yet_valid');
    assert.equal(casePublisherValidityState(window, new Date(TOMORROW)), 'within_validity');
    assert.equal(casePublisherValidityState(window, new Date(LATER)), 'validity_ended');
    assert.equal(casePublisherValidityState({ validFrom: null, validUntil: LATER }, new Date(BEFORE)), 'within_validity');
  });
});
