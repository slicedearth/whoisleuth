import { requiredValue } from './value-assertions.mts';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { RELATIONSHIP_EVIDENCE_VERSION } from '../packages/contracts/offline-comparison.mts';

import {
  MAX_RELATIONSHIP_OBSERVATIONS,
  RELATIONSHIP_OBSERVATION_SCHEMA,
  RELATIONSHIP_OBSERVATION_SCHEMA_VERSION,
  buildRelationshipObservationExport,
  createRelationshipObservation,
  deleteRelationshipObservation,
  mergeRelationshipObservations,
  normalizeRelationshipObservation,
  normalizeRelationshipObservationStore,
  relationshipObservationId,
  relationshipObservationStoreVersion,
  serializeRelationshipObservationStore,
  upsertRelationshipObservation,
} from '../frontend/src/lib/analysis/relationship-observation-model.ts';

const EARLY = '2026-07-20T01:00:00.000Z';
const LATE = '2026-07-21T01:00:00.000Z';

function input(overrides = {}) {
  return {
    type: 'nameserver_set',
    label: 'Shared nameserver set',
    method: 'Exact normalized set',
    normalizedValue: 'ns1.shared.invalid · ns2.shared.invalid',
    value: 'ns1.shared.invalid · ns2.shared.invalid',
    domains: ['SECOND.INVALID', 'first.invalid', 'first.invalid'],
    description: 'Bounded relationship fixture.',
    sourceEvidence: ['first.invalid', 'second.invalid'].map((domain) => ({ domain, source: 'dns', status: 'success', observedAt: EARLY, complete: true, truncated: false })),
    ...overrides,
  };
}

function observation(overrides = {}, options = {}) {
  return createRelationshipObservation(input(overrides), {
    observedAt: EARLY,
    retainedAt: LATE,
    complete: true,
    truncated: false,
    limitations: ['Shared infrastructure is not proof of common control.'],
    sourceVersion: RELATIONSHIP_EVIDENCE_VERSION,
    ...options,
  });
}

describe('retained relationship observation model', () => {
  test('rejects declared future and invalid portable versions before reading their records', () => {
    const local = [observation()];
    const before = structuredClone(local);
    for (const version of [RELATIONSHIP_OBSERVATION_SCHEMA_VERSION + 1, 1001, 999999, Number.MAX_SAFE_INTEGER]) {
      assert.equal(relationshipObservationStoreVersion({ version }), version);
      assert.throws(() => mergeRelationshipObservations(local, { version, observations: [] }), /newer schema/iu);
    }
    for (const version of [null, undefined, '1', 0, -1, true]) {
      assert.throws(() => mergeRelationshipObservations(local, { version, observations: [] }), /version must be a positive safe integer/iu);
    }
    assert.equal(mergeRelationshipObservations(local, { observations: [] }).observations.length, 1);
    assert.deepEqual(local, before);
  });

  test('creates a deterministic bounded derived observation without mutating input', () => {
    const raw = input();
    const before = structuredClone(raw);
    const first = observation();
    const second = observation();

    assert.deepEqual(raw, before);
    assert.equal(first.id, second.id);
    assert.equal(first.id, relationshipObservationId(raw));
    assert.deepEqual(first.domains, ['first.invalid', 'second.invalid']);
    assert.equal(first.classification, 'derived');
    assert.equal(first.source, 'bulk_relationship_analysis');
    assert.equal(first.sourceVersion, RELATIONSHIP_EVIDENCE_VERSION);
    assert.equal(first.observedAt, EARLY);
    assert.equal(first.retainedAt, LATE);
    assert.equal(first.complete, true);
    assert.equal(first.truncated, false);
  });

  test('re-derives imported identities and fixed provenance from normalized content', () => {
    const source = observation();
    const normalized = normalizeRelationshipObservation({
      ...source,
      id: 'relationship-evil-alias',
      classification: 'direct',
      source: 'untrusted_provider',
      label: 'Misleading label',
      method: 'Approximate ownership match',
      description: 'Misleading description.',
      limitations: [],
    });

    assert.ok(normalized);
    assert.equal(normalized.id, source.id);
    assert.equal(normalized.classification, 'derived');
    assert.equal(normalized.source, 'bulk_relationship_analysis');
    assert.equal(normalized.label, 'Shared nameserver set');
    assert.equal(normalized.method, 'Exact normalised set');
    assert.match(normalized.description, /shared DNS providers are common/i);
    assert.match(normalized.limitations.join(' '), /does not prove ownership/i);
    assert.equal(normalizeRelationshipObservation({ ...source, observedAt: 'not-a-date' }), null);
    assert.equal(normalizeRelationshipObservation({ ...source, domains: [] }), null);
    assert.equal(normalizeRelationshipObservation({ ...source, normalizedValue: 'not a nameserver set!' }), null);
    assert.throws(() => createRelationshipObservation(input({
      type: 'ip_address',
      normalizedValue: '999.0.0.1',
      value: '999.0.0.1',
    })), /supported bounded value/i);
    const undated = createRelationshipObservation(input({ sourceEvidence: [] }), { observedAt: null, retainedAt: LATE });
    assert.equal(undated.observedAt, null);
    assert.equal(undated.complete, false);
  });

  test('refreshes an existing identity, deletes explicitly, and keeps the store bounded', () => {
    const current = observation({}, { retainedAt: EARLY });
    const refreshed = observation({}, { retainedAt: LATE });
    const result = upsertRelationshipObservation([current], refreshed);

    assert.equal(result.added, false);
    assert.equal(result.observations.length, 1);
    assert.equal(requiredValue(result.observations[0]).retainedAt, LATE);
    assert.deepEqual(deleteRelationshipObservation(result.observations, refreshed.id), []);

    const many = Array.from({ length: MAX_RELATIONSHIP_OBSERVATIONS + 10 }, (_, index) => observation({
      type: 'ip_address',
      label: 'Shared IP address',
      method: 'Exact normalized address',
      normalizedValue: `192.0.2.${index % 250}`,
      value: `192.0.2.${index % 250}`,
      domains: [`candidate-${index}.invalid`],
    }, { sourceVersion: 3, retainedAt: new Date(Date.parse(LATE) + index * 1000).toISOString() }));
    const bounded = normalizeRelationshipObservationStore(many).observations;
    const newest = many.at(-1);
    assert.ok(newest);
    assert.equal(bounded.length, MAX_RELATIONSHIP_OBSERVATIONS);
    assert.equal(requiredValue(bounded[0]).retainedAt, newest.retainedAt);
    assert.equal(bounded.some((item) => item.id === requiredValue(many[0]).id), false);
  });

  test('merges non-destructively and refuses future portable sections', () => {
    const local = observation({}, { retainedAt: LATE });
    const older = observation({ description: 'Older archive copy.' }, { retainedAt: EARLY });
    const added = observation({
      type: 'certificate',
      label: 'Shared TLS certificate',
      method: 'Exact leaf-certificate SHA-256',
      normalizedValue: 'a'.repeat(64),
      value: 'a'.repeat(64),
      domains: ['first.invalid', 'third.invalid'],
    });
    const merged = mergeRelationshipObservations([local], {
      schema: RELATIONSHIP_OBSERVATION_SCHEMA,
      version: RELATIONSHIP_OBSERVATION_SCHEMA_VERSION,
      observations: [older, added, { malformed: true }],
    });

    assert.equal(merged.added, 1);
    assert.equal(merged.updated, 0);
    assert.equal(merged.skipped, 2);
    const retained = merged.observations.find((item) => item.id === local.id);
    assert.ok(retained);
    assert.equal(retained.description, local.description);
    assert.throws(() => mergeRelationshipObservations([], {
      schema: RELATIONSHIP_OBSERVATION_SCHEMA,
      version: RELATIONSHIP_OBSERVATION_SCHEMA_VERSION + 1,
      observations: [],
    }), /newer schema/i);
  });

  test('keeps the newest evidence for a relationship whichever way and in whichever order its copies arrive', () => {
    type Times = readonly [observedAt: string | null, retainedAt: string];
    const LATEST = '2026-07-22T01:00:00.000Z';
    const sourced = ([observedAt, retainedAt]: Times) => createRelationshipObservation(input({
      sourceEvidence: ['first.invalid', 'second.invalid'].map(domain => ({ domain, source: 'dns', status: 'success', observedAt, complete: true, truncated: false })),
    }), { retainedAt, complete: true, truncated: false, limitations: [], sourceVersion: RELATIONSHIP_EVIDENCE_VERSION });
    const times = (observations: readonly { observedAt: string | null; retainedAt: string }[]) => observations.map(item => [item.observedAt, item.retainedAt]);
    const pairs: readonly (readonly [newer: Times, older: Times])[] = [
      [[LATE, LATE], [EARLY, EARLY]], [[LATE, LATEST], [LATE, LATE]], [[null, LATEST], [null, LATE]],
      // Saved later, but the evidence itself is older or has no known time.
      [[LATE, LATE], [EARLY, LATEST]], [[LATE, LATE], [null, LATEST]], [[LATE, LATE], [null, EARLY]],
    ];
    for (const [newer, older] of pairs) {
      const label = JSON.stringify([newer, older]), first = sourced(newer), second = sourced(older);
      assert.equal(first.id, second.id, label);
      for (const [held, arriving] of [[first, second], [second, first]] as const) {
        const replaces = arriving === first;
        assert.deepEqual(times(normalizeRelationshipObservationStore([held, arriving]).observations), [newer], label);
        const merged = mergeRelationshipObservations([held], structuredClone(buildRelationshipObservationExport([arriving], LATEST)));
        assert.deepEqual([times(merged.observations), merged.added, merged.updated, merged.skipped], [[newer], 0, replaces ? 1 : 0, replaces ? 0 : 1], label);
        const save = () => upsertRelationshipObservation([held], arriving);
        if (replaces) assert.deepEqual([times(save().observations), save().added], [[newer], false], label);
        else assert.throws(save, older[0] === null && newer[0] !== null ? /no known time.*Nothing was replaced/u : /newer observation.*Nothing was replaced/u, label);
      }
      // Saving the same evidence again refreshes it, and a backup of it changes nothing.
      assert.deepEqual(times(upsertRelationshipObservation([first], sourced(newer)).observations), [newer], label);
      assert.equal(mergeRelationshipObservations([first], buildRelationshipObservationExport([sourced(newer)], LATEST)).updated, 0, label);
    }
  });

  test('serializes and exports only the current bounded contract', () => {
    const record = observation();
    const serialized = JSON.parse(serializeRelationshipObservationStore([record]));
    const exported = buildRelationshipObservationExport([record], LATE);

    assert.equal(serialized.schema, RELATIONSHIP_OBSERVATION_SCHEMA);
    assert.equal(serialized.version, RELATIONSHIP_OBSERVATION_SCHEMA_VERSION);
    assert.equal(serialized.observations.length, 1);
    assert.equal(exported.schema, RELATIONSHIP_OBSERVATION_SCHEMA);
    assert.equal(exported.generatedAt, LATE);
    assert.match(exported.limitations.join(' '), /not proof of ownership/i);
    assert.equal(Object.hasOwn(requiredValue(exported.observations[0]), 'data'), false);
  });
});
