import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { buildCaseExport, createCase, mergeCases, normalizeCaseStore } from '../frontend/src/lib/analysis/case-model.ts';
import { buildCaseReport, buildCaseReportVerificationProjection } from '../frontend/src/lib/analysis/case-report.ts';
import { matchCaseWithdrawals, reviewCaseWithdrawal } from '../frontend/src/lib/analysis/case-withdrawal-review.ts';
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

  test('uses only the latest revision of an object, and a withdrawal is permanent for its ID', () => {
    const withdrawnLater = preview([indicator('06'), indicator('06', { modified: NOW, revoked: true })]);
    assert.equal(withdrawnLater.items.length, 0);
    assert.deepEqual(withdrawnLater.withdrawnExternalIds, ['indicator--00000000-0000-4000-8000-000000000006']);
    assert.equal(withdrawnLater.exclusions.filter((item) => item.externalId?.endsWith('06')).length, 1);

    // A later version cannot reinstate a revoked ID; a reissue under a new ID is admitted.
    const reinstated = preview([indicator('07', { revoked: true }), indicator('07', { modified: NOW })]);
    assert.equal(reinstated.items.length, 0);
    assert.match(reinstated.exclusions[0]?.reason ?? '', /Revocation is permanent/u);
    const reissued = preview([indicator('07', { revoked: true }), indicator('17', { modified: NOW, pattern: "[domain-name:value = 'validity-07.example.test']" })]);
    assert.deepEqual(reissued.items.map((item) => item.externalId), ['indicator--00000000-0000-4000-8000-000000000017']);

    // A withdrawal paired with an unversioned copy admits nothing.
    const { modified: _modified, ...unversioned } = indicator('15');
    const mixedWithdrawal = preview([indicator('15', { revoked: true }), unversioned]);
    assert.equal(mixedWithdrawal.items.length, 0);
    assert.deepEqual(mixedWithdrawal.withdrawnExternalIds, ['indicator--00000000-0000-4000-8000-000000000015']);
    const mixed = preview([indicator('16'), { ...unversioned, id: 'indicator--00000000-0000-4000-8000-000000000016' }]);
    assert.equal(mixed.items.length, 0);
    assert.match(mixed.exclusions[0]?.reason ?? '', /mix versioned and unversioned/u);

    // Equal latest revisions that differ only in key order are the same content.
    const original = indicator('18', { modified: NOW });
    const reordered = Object.fromEntries(Object.entries(original).reverse());
    assert.equal(preview([original, reordered]).items.length, 1);

    const ambiguous = preview([indicator('08', { modified: NOW }), indicator('08', { modified: NOW, valid_until: LATER })]);
    assert.equal(ambiguous.items.length, 0);
    assert.equal(ambiguous.exclusions.length, 1);
    assert.match(ambiguous.exclusions[0]?.reason ?? '', /share the latest modified time/u);
  });

  test('reports a withdrawal even when the revoked indicator\'s pattern cannot be imported', () => {
    const compound = "[domain-name:value = 'validity-16.example.test'] OR [domain-name:value = 'other-16.example.test']";
    const result = preview([indicator('16', { modified: NOW, revoked: true, pattern: compound })]);
    assert.equal(result.items.length, 0);
    assert.deepEqual(result.withdrawnExternalIds, ['indicator--00000000-0000-4000-8000-000000000016']);
    assert.deepEqual(result.exclusions.map((item) => item.reason), ['The publisher withdrew this STIX object (revoked). Revocation is permanent; no version of it is admitted.']);
    // The same pattern without a withdrawal is still refused as unsupported, not imported.
    const unsupported = preview([indicator('17', { pattern: compound })]);
    assert.equal(unsupported.items.length, 0);
    assert.deepEqual(unsupported.withdrawnExternalIds, []);
    assert.match(unsupported.exclusions[0]?.reason ?? '', /Unsupported/u);
  });

  test('an exact withdrawal surfaces its retained citations without rewriting the Case', () => {
    const target = createCase({ domain: 'candidate.example', evidencePin: {
      label: 'Original reviewed evidence', source: 'Selected fixture', value: 'Retained observation', observedAt: BEFORE,
    } }, BEFORE);
    const imported = mergeExternalIntelligenceIntoCase([target], target.id, preview([indicator('09'), indicator('10')]), BEFORE).record;
    const id = indicator('09').id;
    const pin = imported.evidencePins[0]!;
    const saved = { ...imported, assertions: imported.assertions.map(claim => claim.provenance?.externalId === id
      ? { ...claim, evidencePinIds: [pin.id] } : claim) };
    const prior = structuredClone(saved);
    const revoked = preview([indicator('09', { modified: NOW, revoked: true })]);
    assert.deepEqual(matchCaseWithdrawals([saved], 'misp', revoked.withdrawnExternalIds), []);
    const matches = matchCaseWithdrawals([saved], 'stix', revoked.withdrawnExternalIds);
    assert.deepEqual(matches.map(item => item.assertions.map(claim => claim.provenance?.externalId)), [[id]]);
    assert.deepEqual(reviewCaseWithdrawal(matches[0]!).pins, [pin]);
    assert.deepEqual(saved, prior);
  });

  test('unrelated withdrawn context objects cannot crowd a claim withdrawal out of Case matching', () => {
    const identities = Array.from({ length: 100 }, (_, index) => ({ type: 'identity', spec_version: '2.1', name: `Retired ${index}`,
      id: `identity--00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, created: BEFORE, modified: NOW, revoked: true }));
    const result = preview([...identities, indicator('18', { modified: NOW, revoked: true })]);
    assert.deepEqual(result.withdrawnExternalIds, ['indicator--00000000-0000-4000-8000-000000000018']);
    assert.equal(result.truncated, false);
  });

  test('an object whose identifier names another type is malformed and cannot withdraw that ID', () => {
    const misnamed = { type: 'identity', spec_version: '2.1', name: 'Retired', id: 'indicator--00000000-0000-4000-8000-000000000019',
      created: BEFORE, modified: NOW, revoked: true };
    const alone = preview([misnamed]);
    assert.deepEqual(alone.withdrawnExternalIds, []);
    assert.match(alone.exclusions[0]?.reason ?? '', /different object type/u);
    // Beside a valid indicator with that ID, the misnamed copy does not join its version chain.
    const beside = preview([misnamed, indicator('19')]);
    assert.deepEqual(beside.withdrawnExternalIds, []);
    assert.equal(beside.items.length, 1);
  });

  test('a bare observable withdrawal cannot retire an ordinary domain; a producer-versioned one can', () => {
    const domain = { type: 'domain-name', id: 'domain-name--00000000-0000-4000-8000-000000000026', value: 'observed.example.test' };
    const creator = 'identity--00000000-0000-4000-8000-000000000027';
    const version = { ...domain, created_by_ref: creator, created: BEFORE, modified: BEFORE };
    for (const fields of [{}, { modified: NOW }, { created_by_ref: creator, created: NOW, modified: BEFORE },
      { created_by_ref: 'identity--deadbeef', created: BEFORE, modified: NOW }]) {
      const flagged = { ...domain, ...fields, revoked: true };
      for (const objects of [[flagged, domain], [domain, flagged]]) {
        const result = preview(objects);
        assert.deepEqual(result.items.map((item) => item.entityValue), [domain.value]);
        assert.deepEqual(result.withdrawnExternalIds, []);
        assert.equal(result.exclusions.length, 1);
      }
    }
    const withdrawn = preview([version, { ...version, modified: NOW, revoked: true }]);
    assert.deepEqual(withdrawn.items, []);
    assert.deepEqual(withdrawn.withdrawnExternalIds, [domain.id]);
  });

  test('a withdrawal needs a consistent version chain, not just a matching ID', () => {
    const creator = 'identity--00000000-0000-4000-8000-000000000031';
    const other = 'identity--00000000-0000-4000-8000-000000000032';
    const domain = { type: 'domain-name', id: 'domain-name--00000000-0000-4000-8000-000000000033',
      value: 'observed.example.test', created: BEFORE, modified: BEFORE, created_by_ref: creator };
    for (const active of [domain, indicator('34', { created_by_ref: creator })]) {
      for (const metadata of [{ created_by_ref: other }, { created: '2026-08-02T00:00:00Z' }, { created: '2026-08-01T00:00:00.0001Z' }]) {
        const retired = { ...active, modified: NOW, revoked: true, ...metadata };
        for (const copies of [[retired, active], [active, retired]]) {
          const result = preview(copies);
          assert.deepEqual(result.items, []);
          assert.deepEqual(result.withdrawnExternalIds, []);
          assert.equal(result.exclusions.length, 1);
        }
      }
      const retired = { ...active, created: '2026-08-01T10:00:00+10:00', modified: NOW, revoked: true };
      assert.deepEqual(preview([active, retired]).withdrawnExternalIds, [active.id]);
    }
    const first = { ...domain, created: '2026-08-01T00:00:00.0001Z', modified: '2026-08-01T00:00:00.0001Z' };
    assert.deepEqual(preview([first, { ...first, modified: '2026-08-01T00:00:00.0002Z', revoked: true }]).withdrawnExternalIds, [domain.id]);
  });

  test('a producer cannot retire a shared, value-derived observable by adding version metadata', () => {
    // UUIDv5 of this reserved address's canonical value in the standard STIX SCO namespace.
    const shared = { type: 'ipv4-addr', id: 'ipv4-addr--28bb3599-77cd-5a82-a950-b5bc3caf07c4', value: '198.51.100.3' };
    const retired = { ...shared, created_by_ref: 'identity--00000000-0000-4000-8000-000000000035',
      created: BEFORE, modified: NOW, revoked: true };
    for (const copies of [[retired, shared], [shared, retired]]) {
      const result = preview(copies);
      assert.deepEqual(result.items.map((item) => item.entityValue), [shared.value]);
      assert.deepEqual(result.withdrawnExternalIds, []);
      assert.equal(result.exclusions.length, 1);
    }
    assert.deepEqual(preview([retired]).withdrawnExternalIds, []);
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

  test('an older preview cannot admit a claim whose validity ended before the save', () => {
    const target = createCase({ domain: 'validity.example.test' }, NOW);
    const imported = preview([indicator('19', { valid_until: TOMORROW }), indicator('20')]);
    assert.equal(imported.items.length, 2);
    const saved = mergeExternalIntelligenceIntoCase([target], target.id, imported, LATER);
    assert.equal(saved.assertionsAdded, 1);
    assert.equal(saved.expiredSkipped, 1);
    assert.equal(saved.record.assertions[0]?.provenance?.entityValue, 'validity-20.example.test');
    assert.equal(mergeExternalIntelligenceIntoCase([target], target.id, imported, NOW).expiredSkipped, 0);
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
