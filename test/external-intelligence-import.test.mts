import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { prepareCaseReportPreview } from '../packages/cases/case-report-preview.mts';
import { createCase, normalizeCaseStore } from '../frontend/src/lib/analysis/case-model.ts';
import {
  MAX_EXTERNAL_INTELLIGENCE_EXCLUSIONS,
  MAX_EXTERNAL_INTELLIGENCE_TREE_DEPTH,
  assertExternalIntelligenceTreeBounds,
  mergeExternalIntelligenceIntoCase,
  parseExternalIntelligenceDocument,
  externalIntelligenceAssertionContent,
} from '../frontend/src/lib/analysis/external-intelligence-import.ts';

const DIGEST = 'a'.repeat(64);
const NOW = '2026-07-29T02:00:00.000Z';
const OBSERVED = '2026-07-28T01:00:00.000Z';

test('rejects an over-bound canonical URL instead of retaining a different shortened identity', () => {
  for (const count of [100, 200]) {
    const value = `https://example.test/${'ü'.repeat(count)}`;
    const preview = parseExternalIntelligenceDocument(stixBundle([{
      type: 'url', spec_version: '2.1', id: 'url--00000000-0000-4000-8000-000000000010', value,
    }]), DIGEST);
    if (count === 100) assert.equal(preview.items[0]?.entityValue, new URL(value).toString());
    else {
      assert.equal(preview.items.length, 0);
      assert.ok(preview.limitations.length > 0);
    }
  }
});

test('intelligence retention preview preserves source time and excludes generated save metadata', () => {
  const preview = parseExternalIntelligenceDocument(stixBundle(stixObjects()), DIGEST);
  const item = preview.items.find((value) => value.entityValue === 'candidate.invalid' && value.observedAt === OBSERVED);
  assert.ok(item);
  const content = externalIntelligenceAssertionContent(item, preview);
  assert.equal(content.provenance?.sourceDigestSha256, DIGEST);
  assert.equal(content.provenance?.observedAt, OBSERVED);
  assert.equal(content.kind, 'unknown');
  assert.equal(content.state, 'open');
  assert.deepEqual(content.evidencePinIds, []);
  assert.equal(Object.hasOwn(content, 'createdAt'), false);
  assert.equal(Object.hasOwn(content, 'id'), false);
  const target = createCase({ domain: 'candidate.invalid' }, NOW);
  const merged = mergeExternalIntelligenceIntoCase([target], target.id, { ...preview, items: [item] }, NOW);
  const { id: _id, createdAt: _created, updatedAt: _updated, ...saved } = merged.record.assertions[0]!;
  assert.deepEqual(saved, content);
});

test('source relationship inspection preserves references without importing unsupported semantics or descriptions', () => {
  const domain = { type: 'domain-name', spec_version: '2.1', id: 'domain-name--00000000-0000-4000-8000-000000000004', value: 'candidate.invalid' };
  const relation = { type: 'relationship', spec_version: '2.1', id: 'relationship--00000000-0000-4000-8000-000000000090',
    relationship_type: 'related-to', source_ref: domain.id, target_ref: 'infrastructure--00000000-0000-4000-8000-000000000091',
    created: NOW, modified: NOW, description: 'private-unimported-description', object_marking_refs: ['marking-definition--00000000-0000-4000-8000-000000000003'] };
  const input = stixBundle([domain, relation]);
  const before = structuredClone(input);
  const preview = parseExternalIntelligenceDocument(input, DIGEST);
  assert.equal(preview.items.length, 1);
  const row = preview.sourceInspection!.relationships[0]!;
  assert.equal(row.sourceState, 'Accepted claim');
  assert.equal(row.targetState, 'Referenced object not present');
  assert.equal(row.modifiedAt, NOW);
  assert.equal(row.source, domain.id); assert.equal(row.target, relation.target_ref);
  assert.equal(row.createdAt, NOW); assert.deepEqual(row.markings, relation.object_marking_refs);
  const target = createCase({ domain: 'candidate.invalid' }, NOW);
  const merged = mergeExternalIntelligenceIntoCase([target], target.id, preview, NOW);
  assert.equal(merged.assertionsAdded, 1);
  assert.doesNotMatch(JSON.stringify(merged.record), /private-unimported-description|sourceInspection|related-to|infrastructure--/u);
  assert.deepEqual(input, before);
  const duplicate = parseExternalIntelligenceDocument(stixBundle([domain, { ...domain, value: 'other.invalid' }, relation]), DIGEST);
  assert.equal(duplicate.sourceInspection!.relationships[0]!.sourceState, 'Ambiguous repeated source identifier');
  assert.equal(duplicate.items.length, 0);
});

test('MISP object references remain inspection-only and report missing objects rather than constructing associations', () => {
  const input = mispEvent();
  const objectId = 'AAAAAAAA-0000-4000-8000-000000000091';
  const enriched = { Event: { ...input.Event, Object: [{ uuid: objectId, name: 'domain-ip', ObjectReference: [{
    uuid: 'aaaaaaaa-0000-4000-8000-000000000092', relationship_type: 'resolves-to',
    referenced_uuid: 'aaaaaaaa-0000-4000-8000-000000000093', timestamp: '1785376800', comment: 'private-reference-comment',
  }] }] } };
  const preview = parseExternalIntelligenceDocument(enriched, DIGEST);
  const row = preview.sourceInspection!.relationships[0]!;
  assert.equal(row.source, objectId.toLowerCase());
  assert.equal(row.sourceState, 'Source object not imported as a claim');
  assert.equal(row.targetState, 'Referenced object not present');
  assert.equal(row.modifiedAt, '2026-07-30T02:00:00.000Z');
  assert.ok(preview.sourceInspection!.transformations.some(value => value.includes('not imported')));
  assert.doesNotMatch(JSON.stringify(preview), /private-reference-comment/u);
  assert.equal(preview.items.length, parseExternalIntelligenceDocument(input, DIGEST).items.length);
  const invalid = structuredClone(enriched) as { Event: { Object: Array<{ ObjectReference: Array<{ timestamp: unknown }> }> } };
  invalid.Event.Object[0]!.ObjectReference[0]!.timestamp = 1e20;
  const invalidTime = parseExternalIntelligenceDocument(invalid, DIGEST);
  assert.deepEqual(invalidTime.items, preview.items);
  assert.equal(invalidTime.sourceInspection!.relationships[0]!.modifiedAt, null);
});

test('MISP false-positive sightings qualify the exact attribute in preview only; an expiration sighting is its stated expiry', () => {
  const input = mispEvent();
  const [first, second] = input.Event.Attribute;
  // As MISP writes them: `uuid` is the sighting's own identity and `attribute_uuid` is what it reports on.
  const source = { type: '1', uuid: '00000000-0000-4000-8000-0000000000a1', attribute_uuid: first!.uuid.toUpperCase(), date_sighting: '1785376800', org_id: '7',
    Organisation: { id: 7, name: 'Second review team' }, source: 'private-sighting-source' };
  const withSightings = { Event: { ...input.Event, Sighting: [source, { ...source, attribute_uuid: '00000000-0000-4000-8000-000000000090' }],
    Attribute: [{ ...first!, Sighting: [source, { ...source, type: 0 }, { ...source, attribute_uuid: second!.uuid, date_sighting: '1785376801' }] },
      { ...second!, Sighting: [{ type: 2, date_sighting: '1788048000', Organisation: { id: 7, name: 'Anonymised reporter' } }] },
      ...input.Event.Attribute.slice(2)] } };
  const base = parseExternalIntelligenceDocument(input, DIGEST, { now: NOW });
  const preview = parseExternalIntelligenceDocument(withSightings, DIGEST, { now: NOW });
  // The future expiration on the second attribute is carried as its stated expiry; everything else is unchanged.
  assert.deepEqual(preview.items.map((item) => ({ ...item, publisherValidity: null })), base.items);
  assert.deepEqual(preview.items.map((item) => item.publisherValidity), [null, { validFrom: null, validUntil: '2026-08-30T00:00:00.000Z' }]);
  const notes = preview.sourceInspection?.mispSightings;
  assert.deepEqual(notes?.notes.map(({ attributeId, kind, organisation }) => [attributeId, kind, organisation]), [
    [first!.uuid, 'false_positive', 'Second review team'], [second!.uuid, 'expiry', null],
  ]);
  assert.equal(notes?.notes[0]?.time, '2026-07-30T02:00:00.000Z');
  assert.equal(notes?.omitted, 0);
  assert.doesNotMatch(JSON.stringify(preview), /private-sighting-source|Anonymised reporter/u);
  const target = createCase({ domain: 'case.example' }, NOW);
  const merge = (doc: typeof preview, at = NOW) => mergeExternalIntelligenceIntoCase([target], target.id, doc, at);
  assert.equal(merge(preview).assertionsAdded, merge(base).assertionsAdded);
  // Saved after the expiration, the same preview does not create that claim.
  const late = merge(preview, '2026-09-01T00:00:00.000Z');
  assert.deepEqual([late.assertionsAdded, late.expiredSkipped], [merge(base).assertionsAdded - 1, 1]);
});

test('MISP expiry is decided per attribute before display caps and revalidated at save', () => {
  const input = mispEvent();
  const [first, second] = input.Event.Attribute;
  // One hundred distinct contrary notes fill the display cap before the elapsed expiration for the second attribute.
  const contrary = Array.from({ length: 100 }, (_, index) => ({ type: '1', uuid: sightingId(index), attribute_uuid: first!.uuid, date_sighting: String(1785376800 + index) }));
  const elapsed = { Event: { ...input.Event, Sighting: [...contrary, { type: '2', uuid: sightingId(100), attribute_uuid: second!.uuid, date_sighting: '1785200400' }] } };
  const preview = parseExternalIntelligenceDocument(elapsed, DIGEST, { now: NOW });
  // The display notes reach their cap on the contrary opinions; the expiry decision does not depend on them.
  assert.equal(preview.sourceInspection?.mispSightings?.notes.length, 100);
  assert.equal(preview.items.some((item) => item.externalId === second!.uuid), false);
  assert.ok(preview.exclusions.some((item) => item.externalId === second!.uuid && /expired at 2026-07-28T01:00:00.000Z/u.test(item.reason)));
  // A future expiry previewed before its date is skipped when saved after it, and its source time is retained.
  const future = { Event: { ...input.Event, Attribute: [first, { ...second!, Sighting: [{ type: '2', date_sighting: '1788048000' }] }, ...input.Event.Attribute.slice(2)] } };
  const early = parseExternalIntelligenceDocument(future, DIGEST, { now: NOW });
  const target = createCase({ domain: 'case.example' }, NOW);
  const savedBefore = mergeExternalIntelligenceIntoCase([target], target.id, early, NOW);
  const assertion = savedBefore.record.assertions.find((item) => item.provenance?.origin === 'external_import' && item.provenance.externalId === second!.uuid);
  assert.deepEqual(assertion?.provenance?.origin === 'external_import' ? assertion.provenance.publisherValidity : null, { validFrom: null, validUntil: '2026-08-30T00:00:00.000Z' });
  const savedAfter = mergeExternalIntelligenceIntoCase([target], target.id, early, '2026-09-01T00:00:00.000Z');
  assert.equal(savedAfter.expiredSkipped, 1);
  assert.equal(savedAfter.record.assertions.some((item) => item.provenance?.origin === 'external_import' && item.provenance.externalId === second!.uuid), false);
  // An expiration without a usable time leaves the expiry unknown, so the attribute is excluded rather than imported active.
  const unknown = { Event: { ...input.Event, Attribute: [first, { ...second!, Sighting: [{ type: '2', date_sighting: 'not-a-time' }] }, ...input.Event.Attribute.slice(2)] } };
  const unknownPreview = parseExternalIntelligenceDocument(unknown, DIGEST, { now: NOW });
  assert.equal(unknownPreview.items.some((item) => item.externalId === second!.uuid), false);
  assert.ok(unknownPreview.exclusions.some((item) => item.externalId === second!.uuid && /cannot be established/u.test(item.reason)));
});

// Distinct from every attribute UUID, so a sighting's own identity can never be mistaken for its reference.
function sightingId(index: number) {
  return `00000000-0000-4000-9000-${String(index).padStart(12, '0')}`;
}

function withMispSightings(sightings: { event?: unknown[]; first?: unknown[]; second?: unknown[] }) {
  const input = mispEvent();
  const [first, second, ...rest] = input.Event.Attribute;
  return { Event: { ...input.Event, ...(sightings.event ? { Sighting: sightings.event } : {}), Attribute: [
    { ...first!, ...(sightings.first ? { Sighting: sightings.first } : {}) },
    { ...second!, ...(sightings.second ? { Sighting: sightings.second } : {}) }, ...rest] } };
}

function saveMispClaims(preview: ReturnType<typeof parseExternalIntelligenceDocument>, at: string) {
  const target = createCase({ domain: 'case.example' }, NOW);
  const result = mergeExternalIntelligenceIntoCase([target], target.id, preview, at);
  return { added: result.assertionsAdded, expired: result.expiredSkipped, record: result.record,
    ids: result.record.assertions.flatMap((item) => item.provenance?.origin === 'external_import' ? [item.provenance.externalId] : []) };
}

test('native MISP sightings bind by attribute reference, never by their own UUID, at event and attribute level', () => {
  const [first, second] = mispEvent().Event.Attribute;
  const native = (type: string, date: string, index = 1) => ({ id: String(index), uuid: sightingId(index), attribute_id: '42', attribute_uuid: second!.uuid,
    event_id: '9', org_id: '7', date_sighting: date, source: 'private-sighting-source', type, Organisation: { id: '7', uuid: sightingId(900), name: 'Second review team' } });
  const AFTER = '2026-09-01T00:00:00.000Z';
  for (const place of ['event', 'second'] as const) {
    // Elapsed: excluded from the preview, so no claim is saved.
    const elapsed = parseExternalIntelligenceDocument(withMispSightings({ [place]: [native('2', '1785200400')] }), DIGEST, { now: NOW });
    assert.deepEqual(elapsed.items.map((item) => item.externalId), [first!.uuid], place);
    assert.ok(elapsed.exclusions.some((item) => item.externalId === second!.uuid && /expired at 2026-07-28T01:00:00.000Z/u.test(item.reason)), place);
    assert.deepEqual(saveMispClaims(elapsed, NOW).ids, [first!.uuid], place);
    // Future: the stated expiry, displayed against the same attribute and checked again when saving.
    const future = parseExternalIntelligenceDocument(withMispSightings({ [place]: [native('2', '1788048000')] }), DIGEST, { now: NOW });
    assert.deepEqual(future.items.map((item) => item.publisherValidity?.validUntil ?? null), [null, '2026-08-30T00:00:00.000Z'], place);
    assert.deepEqual(future.sourceInspection?.mispSightings?.notes, [{ attributeId: second!.uuid, kind: 'expiry', time: '2026-08-30T00:00:00.000Z', organisation: 'Second review team' }], place);
    const before = saveMispClaims(future, NOW), after = saveMispClaims(future, AFTER);
    assert.deepEqual([before.added, before.expired, before.ids], [2, 0, [first!.uuid, second!.uuid]], place);
    assert.deepEqual([after.added, after.expired, after.ids], [1, 1, [first!.uuid]], place);
    // Only the time is kept; the sighting's identity, organisation and source are not.
    assert.doesNotMatch(JSON.stringify(before.record), /00000000-0000-4000-9000|Second review team|private-sighting-source/u, place);
  }
  // Both places together use the earliest expiry, and an opinion binds by the same reference.
  const both = parseExternalIntelligenceDocument(withMispSightings({ event: [native('2', '1788048000', 1), native('1', '1785376800', 2)], second: [native('2', '1787788800', 3)] }), DIGEST, { now: NOW });
  assert.equal(both.items[1]?.publisherValidity?.validUntil, '2026-08-27T00:00:00.000Z');
  assert.deepEqual(both.sourceInspection?.mispSightings?.notes.map((note) => [note.attributeId, note.kind]),
    [[second!.uuid, 'expiry'], [second!.uuid, 'false_positive'], [second!.uuid, 'expiry']]);
});

test('a MISP sighting with a missing, unusable or conflicting reference never reaches another attribute', () => {
  const [first, second] = mispEvent().Event.Attribute;
  const elapsed = { type: '2', date_sighting: '1785200400' };
  const bound = (sightings: Parameters<typeof withMispSightings>[0]) => {
    const preview = parseExternalIntelligenceDocument(withMispSightings(sightings), DIGEST, { now: NOW });
    return { kept: preview.items.map((item) => item.externalId), notes: preview.sourceInspection?.mispSightings?.notes.map((note) => note.attributeId) };
  };
  const all = [first!.uuid, second!.uuid];
  const unbound = { kept: all, notes: [] };
  // Event level: the sighting's own UUID is not a reference, even when it equals an attribute's.
  assert.deepEqual(bound({ event: [{ ...elapsed, uuid: second!.uuid }] }), unbound);
  assert.deepEqual(bound({ event: [elapsed, { ...elapsed, attribute_uuid: 'not-a-uuid' }, { ...elapsed, attribute_uuid: sightingId(5) }] }), unbound);
  // Nested: a reference that names another attribute, or nothing usable, binds to neither it nor the enclosing one.
  for (const attribute_uuid of [second!.uuid, sightingId(5), 'not-a-uuid', '', 7]) {
    assert.deepEqual(bound({ first: [{ ...elapsed, uuid: sightingId(1), attribute_uuid }] }), unbound, String(attribute_uuid));
    assert.deepEqual(bound({ first: [{ ...elapsed, type: '1', uuid: first!.uuid, attribute_uuid }] }), unbound, String(attribute_uuid));
  }
  // Nested without a reference: the enclosing attribute, whatever the sighting's own UUID says.
  for (const own of [{}, { uuid: sightingId(1) }, { uuid: second!.uuid }, { uuid: sightingId(1), attribute_uuid: null }, { attribute_uuid: first!.uuid.toUpperCase() }]) {
    assert.deepEqual(bound({ first: [{ ...elapsed, ...own }] }).kept, [second!.uuid]);
    assert.deepEqual(bound({ first: [{ ...elapsed, ...own, type: '1' }] }), { kept: all, notes: [first!.uuid] });
  }
});

test('an expiration outside the Case timestamp range withholds only its own attribute', () => {
  const [first, second] = mispEvent().Event.Attribute;
  const input = withMispSightings({ second: [
    { type: '2', date_sighting: '253402300800' },
    { type: '2', date_sighting: '1785200400' },
  ] });
  const preview = parseExternalIntelligenceDocument(input, DIGEST, { now: NOW });
  assert.deepEqual(preview.items.map(item => item.externalId), [first!.uuid]);
  assert.ok(preview.exclusions.some(item => item.externalId === second!.uuid));
  assert.doesNotMatch(JSON.stringify(preview), /\+010000/u);
});

test('current interchange fixtures retain unknown observation times through the browser importer', () => {
  for (const format of ['stix', 'misp']) {
    const content = readFileSync(new URL(`./fixtures/extracted-domain-lifecycle/${format}-indicators-v2.json`, import.meta.url), 'utf8');
    const preview = parseExternalIntelligenceDocument(JSON.parse(content), DIGEST);
    const known = preview.items.filter((item) => item.entityValue === 'known.example');
    const unknown = preview.items.filter((item) => item.entityValue === 'unknown.example');
    assert.ok(known.length > 0);
    assert.ok(unknown.length > 0);
    assert.ok(known.some((item) => item.observedAt === '2026-08-31T12:00:00.000Z'));
    assert.ok(unknown.every((item) => item.observedAt === null));
  }
});

test('reports only actual omissions from each bounded conflict and exclusion list', () => {
  const limit = MAX_EXTERNAL_INTELLIGENCE_EXCLUSIONS;
  for (const count of [limit - 1, limit, limit + 1]) {
    for (const kind of ['conflicts', 'exclusions'] as const) {
      const objects = Array.from({ length: count }, (_, index) => ({
        type: 'domain-name', id: 'domain-name--00000000-0000-4000-8000-000000000004',
        value: kind === 'conflicts' ? `item-${index}.invalid` : 'not a domain',
      }));
      const preview = parseExternalIntelligenceDocument(stixBundle(objects), DIGEST);
      assert.equal(preview[kind].length, Math.min(count, limit));
      assert.equal(preview.truncated, count > limit);
      assert.equal(preview.items.length, 0);
    }
  }
});

function stixBundle(objects: unknown[]) {
  return {
    type: 'bundle',
    id: 'bundle--00000000-0000-4000-8000-000000000001',
    objects,
  };
}

test('STIX claims reach a Case report with their supported markings or stay out of the Case', () => {
  const obj = { type: 'domain-name', id: 'domain-name--00000000-0000-4000-8000-000000000004', value: 'restricted.example' };
  const definitions = Array.from({ length: 13 }, (_, index) => ({
    type: 'marking-definition', id: `marking-definition--00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    definition_type: 'tlp', definition: { tlp: index === 12 ? 'red' : 'green' },
  }));
  const red = definitions[12]!.id;
  const accepted = parseExternalIntelligenceDocument(stixBundle([...definitions, obj, { ...obj, object_marking_refs: [red] }]), DIGEST, { now: NOW });
  const target = createCase({ domain: 'case.example' }, NOW);
  const saved = mergeExternalIntelligenceIntoCase([target], target.id, accepted, NOW);
  const options = { applicationVersion: '2.11.0', includeNotes: false, includeAttribution: true };
  assert.equal(saved.assertionsAdded, 1);
  assert.equal(prepareCaseReportPreview(saved.record, options, NOW).strictestMarking, 'TLP:RED');

  for (const fields of [
    { granular_markings: [{ marking_ref: red, selectors: ['value'] }] },
    { object_marking_refs: definitions.map(mark => mark.id) },
    { object_marking_refs: ['marking-definition--00000000-0000-4000-8000-000000000020'] },
    { object_marking_refs: null },
  ]) {
    const corroborating = { ...obj, ...fields };
    const preview = parseExternalIntelligenceDocument(stixBundle([...definitions, obj, corroborating]), DIGEST, { now: NOW });
    assert.equal(preview.items.length, 0);
    assert.ok(preview.exclusions.length > 0);
    assert.ok(!JSON.stringify(preview).includes(obj.value));
    const merge = mergeExternalIntelligenceIntoCase([target], target.id, preview, NOW);
    assert.equal(merge.assertionsAdded, 0);
    assert.ok(!prepareCaseReportPreview(merge.record, options, NOW).files.json.content.includes(obj.value));
  }
});

test('STIX does not borrow restricted publisher context or substitute an earlier observation', () => {
  const id = 'domain-name--00000000-0000-4000-8000-000000000004';
  const producer = { type: 'identity', id: 'identity--00000000-0000-4000-8000-000000000002', name: 'Selected producer' };
  const observ = { type: 'observed-data', id: 'observed-data--00000000-0000-4000-8000-000000000005',
    last_observed: OBSERVED, object_refs: [id], created_by_ref: producer.id };
  const domain = { type: 'domain-name', id, value: 'example.test' };
  const compare = (objects: unknown[]) => parseExternalIntelligenceDocument(stixBundle(objects), DIGEST, { now: NOW }).items[0]!;
  const plain = compare([domain, producer, observ]);
  assert.equal(plain.publisher, producer.name);
  assert.equal(plain.observedAt, OBSERVED);
  const privateProducer = compare([domain, { ...producer, granular_markings: [{ selectors: ['name'] }] }, observ]);
  assert.equal(privateProducer.publisher, null);
  assert.equal(privateProducer.observedAt, OBSERVED);
  const privateTime = compare([domain, producer, observ, { ...observ, id: 'observed-data--00000000-0000-4000-8000-000000000007',
    last_observed: NOW, granular_markings: [{ selectors: ['last_observed'] }] }]);
  assert.equal(privateTime.publisher, null);
  assert.equal(privateTime.observedAt, null);
});

function stixObjects() {
  return [
    {
      type: 'identity',
      spec_version: '2.1',
      id: 'identity--00000000-0000-4000-8000-000000000002',
      name: 'External review team',
    },
    {
      type: 'marking-definition',
      spec_version: '2.1',
      id: 'marking-definition--00000000-0000-4000-8000-000000000003',
      definition_type: 'tlp',
      definition: { tlp: 'amber' },
    },
    {
      type: 'domain-name',
      spec_version: '2.1',
      id: 'domain-name--00000000-0000-4000-8000-000000000004',
      value: 'Candidate.Invalid',
    },
    {
      type: 'observed-data',
      spec_version: '2.1',
      id: 'observed-data--00000000-0000-4000-8000-000000000005',
      first_observed: OBSERVED,
      last_observed: OBSERVED,
      object_refs: ['domain-name--00000000-0000-4000-8000-000000000004'],
    },
    {
      type: 'indicator',
      spec_version: '2.1',
      id: 'indicator--00000000-0000-4000-8000-000000000006',
      created_by_ref: 'identity--00000000-0000-4000-8000-000000000002',
      pattern_type: 'stix',
      pattern: "[domain-name:value = 'candidate.invalid']",
      valid_from: OBSERVED,
      confidence: 72,
      labels: ['review', 'phishing'],
      object_marking_refs: ['marking-definition--00000000-0000-4000-8000-000000000003'],
    },
    {
      type: 'autonomous-system',
      spec_version: '2.1',
      id: 'autonomous-system--00000000-0000-4000-8000-000000000007',
      number: 64_496,
    },
    {
      type: 'malware',
      spec_version: '2.1',
      id: 'malware--00000000-0000-4000-8000-000000000008',
      name: 'Unsupported object',
    },
  ];
}

test('STIX publisher attribution requires an explicit producer and keeps observation time paired with it', () => {
  const target = { type: 'domain-name', spec_version: '2.1', id: 'domain-name--00000000-0000-4000-8000-000000000004', value: 'candidate.invalid' };
  const first = { type: 'identity', id: 'identity--00000000-0000-4000-8000-000000000002', name: 'First producer' };
  const second = { type: 'identity', id: 'identity--00000000-0000-4000-8000-000000000003', name: 'Second producer' };
  const observation = (time: string, creator: string | null) => ({ type: 'observed-data', id: 'observed-data--00000000-0000-4000-8000-000000000005', last_observed: time, created_by_ref: creator, object_refs: [target.id] });
  const preview = (objects: unknown[]) => parseExternalIntelligenceDocument(stixBundle(objects), DIGEST);
  const unbound = preview([first, target]);
  assert.equal(unbound.publisher, null);
  assert.equal(unbound.items[0]?.publisher, null);
  const older = observation(OBSERVED, first.id), later = observation(NOW, second.id);
  for (const ordered of [[older, later], [later, older]]) {
    const item = preview([first, second, target, ...ordered]).items[0];
    assert.equal(item?.observedAt, NOW);
    assert.equal(item?.publisher, 'Second producer');
  }
  for (const ordered of [[first.id, second.id], [second.id, first.id]]) {
    const item = preview([first, second, target, ...ordered.map(id => observation(NOW, id))]).items[0];
    assert.equal(item?.observedAt, NOW);
    assert.equal(item?.publisher, null);
  }
  assert.equal(preview([first, target, observation(NOW, second.id)]).items[0]?.publisher, null);
  assert.equal(preview([first, { ...first, name: 'Conflicting identity' }, target, observation(NOW, first.id)]).items[0]?.publisher, null);
  const indicator = { type: 'indicator', id: 'indicator--00000000-0000-4000-8000-000000000006', pattern_type: 'stix', pattern: "[domain-name:value = 'candidate.invalid']" };
  assert.equal(preview([first, indicator]).items[0]?.publisher, null);
  assert.equal(preview([first, { ...indicator, created_by_ref: first.id }]).items[0]?.publisher, 'First producer');
});

test('MISP handling tags survive label limits, duplicate attributes and older labelled claims', () => {
  const input = mispEvent();
  const attribute = input.Event.Attribute[0]!;
  input.Event.Tag = [...Array.from({ length: 24 }, (_, i) => ({ name: 'label-' + i })), { name: 'tlp:amber' }];
  const Attribute = [...input.Event.Attribute, { ...attribute, Tag: [{ name: 'tlp:red' }] }];
  const preview = parseExternalIntelligenceDocument({ Event: { ...input.Event, Attribute } }, DIGEST, { now: NOW });
  const markings = preview.items.find(item => item.externalId === attribute.uuid)?.markings;
  assert.ok(markings);
  assert.ok(markings.includes('TLP:AMBER') && markings.includes('TLP:RED'));
  assert.ok(markings.includes('distribution=0') && markings.includes('attribute-distribution=5'));
  const target = createCase({ domain: 'case.example' }, NOW);
  const { record } = mergeExternalIntelligenceIntoCase([target], target.id, preview, NOW);
  const options = { applicationVersion: '2.14.0', includeNotes: false, includeAttribution: true };
  assert.equal(prepareCaseReportPreview(record, options, NOW).strictestMarking, 'TLP:RED');
  const legacy = { ...record, assertions: record.assertions.map(item => ({
    ...item, provenance: { ...item.provenance!, labels: ['tlp:amber+strict', 'red'], markings: ['distribution=0'] },
  })) };
  assert.equal(prepareCaseReportPreview(legacy, options, NOW).strictestMarking, 'TLP:AMBER+STRICT');
});

function mispEvent() {
  return {
    Event: {
      uuid: '00000000-0000-4000-8000-000000000010',
      info: 'Imported defensive review',
      distribution: '0',
      Orgc: { name: 'External MISP publisher' },
      Tag: [{ name: 'tlp:amber' }],
      Attribute: [
        {
          uuid: '00000000-0000-4000-8000-000000000011',
          type: 'hostname',
          value: 'Host.Candidate.Invalid',
          first_seen: OBSERVED,
          distribution: '5',
          Tag: [{ name: 'confidence:medium' }],
        },
        {
          uuid: '00000000-0000-4000-8000-000000000012',
          type: 'ip-dst',
          value: '192.0.2.25',
          timestamp: '1785200400',
        },
        {
          uuid: '00000000-0000-4000-8000-000000000013',
          type: 'email-src',
          value: 'not-retained@candidate.invalid',
        },
      ],
    },
  };
}

describe('bounded STIX and MISP import preview', () => {
  test('rejects zone-less protocol timestamps while preserving explicit offsets and epochs', () => {
    const zoneLessObjects = stixObjects().map((item) => (
      (item as Record<string, unknown>).type === 'observed-data'
        ? { ...item, first_observed: '2026-01-15T12:00:00.000', last_observed: '2026-01-15T12:00:00.000' }
        : item
    ));
    assert.throws(
      () => parseExternalIntelligenceDocument(stixBundle(zoneLessObjects), DIGEST),
      /explicit timezone/u,
    );

    const offsetObjects = stixObjects().map((item) => (
      (item as Record<string, unknown>).type === 'observed-data'
        ? { ...item, first_observed: '2026-01-15T12:00:00.000+01:00', last_observed: '2026-01-15T12:00:00.000+01:00' }
        : item
    ));
    const offset = parseExternalIntelligenceDocument(stixBundle(offsetObjects), DIGEST);
    assert.equal(
      offset.items.find((item) => item.entityType === 'domain' && item.claimType === 'observable')?.observedAt,
      '2026-01-15T11:00:00.000Z',
    );

    const misp = parseExternalIntelligenceDocument(mispEvent(), DIGEST);
    const timestampOnly = misp.items.find((item) => item.entityType === 'ipv4');
    assert.equal(timestampOnly?.observedAt, null);
    assert.equal(timestampOnly?.createdAt, null);
    assert.equal(timestampOnly?.modifiedAt, '2026-07-28T01:00:00.000Z');
    const malformedMisp = mispEvent();
    (malformedMisp.Event.Attribute[0] as Record<string, unknown>).first_seen = '2026-01-15T12:00:00.000';
    assert.throws(() => parseExternalIntelligenceDocument(malformedMisp, DIGEST), /explicit timezone/u);
  });

  test('normalizes supported STIX entities while preserving markings and publisher metadata', () => {
    const preview = parseExternalIntelligenceDocument(stixBundle(stixObjects()), DIGEST);
    assert.equal(preview.format, 'stix');
    assert.equal(preview.items.length, 3);
    assert.equal(preview.exclusions.length, 1);
    assert.equal(preview.items.find((item) => item.claimType === 'observable' && item.entityType === 'domain')?.observedAt, OBSERVED);
    const indicator = preview.items.find((item) => item.claimType === 'indicator');
    assert.equal(indicator?.entityValue, 'candidate.invalid');
    assert.equal(indicator?.publisher, 'External review team');
    assert.equal(indicator?.confidence, 72);
    assert.deepEqual(indicator?.labels, ['phishing', 'review']);
    assert.deepEqual(indicator?.markings, ['TLP:AMBER']);
    assert.equal(indicator?.observedAt, null);
    assert.match(preview.limitations.join(' '), /valid_until are kept as the publisher's validity window, not as observation times/u);
    assert.equal(preview.items.find((item) => item.entityType === 'asn')?.entityValue, 'AS64496');
  });

  test('normalizes a bounded MISP subset and lists unsupported attributes without retaining their values', () => {
    const preview = parseExternalIntelligenceDocument(mispEvent(), DIGEST);
    assert.equal(preview.format, 'misp');
    assert.equal(preview.sourceName, 'Imported defensive review');
    assert.equal(preview.publisher, 'External MISP publisher');
    assert.deepEqual(preview.items.map((item) => item.entityValue), ['host.candidate.invalid', '192.0.2.25']);
    assert.equal(preview.exclusions.length, 1);
    assert.equal(preview.exclusions[0]?.type, 'email-src');
    assert.doesNotMatch(JSON.stringify(preview.exclusions), /not-retained/u);
  });

  test('reports duplicate and conflicting identifiers before merge', () => {
    const domain = stixObjects()[2] as Record<string, unknown>;
    const duplicate = { ...domain };
    const conflict = { ...domain, value: 'other.invalid' };
    const preview = parseExternalIntelligenceDocument(stixBundle([domain, duplicate, conflict]), DIGEST);
    assert.equal(preview.items.length, 0);
    assert.equal(preview.conflicts.length, 3);
  });

  test('rejects future STIX versions, missing digests, and excessive nesting', () => {
    assert.throws(() => parseExternalIntelligenceDocument(stixBundle([{
      type: 'domain-name',
      spec_version: '2.2',
      id: 'domain-name--00000000-0000-4000-8000-000000000020',
      value: 'candidate.invalid',
    }]), DIGEST), /STIX 2.1/u);
    assert.throws(() => parseExternalIntelligenceDocument(mispEvent(), 'bad'), /SHA-256 digest/u);
    let nested: unknown = 'leaf';
    for (let index = 0; index <= MAX_EXTERNAL_INTELLIGENCE_TREE_DEPTH; index += 1) nested = { child: nested };
    assert.throws(() => assertExternalIntelligenceTreeBounds(nested), /nested too deeply/u);
  });

  test('rejects retained Unicode formatting controls in STIX and MISP provenance', () => {
    for (const unsafe of ['\u202e', '\u2060']) {
      const stixPublisher = structuredClone(stixObjects());
      (stixPublisher[0] as Record<string, unknown>).name = `External${unsafe}publisher`;
      assert.throws(
        () => parseExternalIntelligenceDocument(stixBundle(stixPublisher), DIGEST),
        /unsafe control or formatting/iu,
      );

      const mispSource = structuredClone(mispEvent());
      mispSource.Event.info = `Imported${unsafe}review`;
      assert.throws(
        () => parseExternalIntelligenceDocument(mispSource, DIGEST),
        /unsafe control or formatting/iu,
      );

      const mispDistribution = structuredClone(mispEvent());
      mispDistribution.Event.Attribute[0]!.distribution = `5${unsafe}`;
      assert.throws(
        () => parseExternalIntelligenceDocument(mispDistribution, DIGEST),
        /unsafe control or formatting/iu,
      );
    }
  });
});

describe('external intelligence case merge', () => {
  test('source domains must be literal hostnames from import through Case storage', () => {
    const current = createCase({ domain: 'case.invalid' }, NOW);
    const uuid = '00000000-0000-4000-8000-000000000003';
    for (const value of ['https://candidate.invalid/path', 'candidate.invalid:8080', ['candidate.invalid'], ' BÜCHER.example', 'BÜCHER.example.']) {
      const documents: unknown[] = [
        stixBundle([{ type: 'domain-name', id: 'domain-name--' + uuid, value }]),
        { Event: { Attribute: [{ type: 'hostname', uuid, value }] } },
      ];
      if (typeof value === 'string') documents.push(stixBundle([{ type: 'indicator', id: 'indicator--' + uuid,
        pattern_type: 'stix', pattern: "[domain-name:value = '" + value + "']" }]));
      for (const input of documents) {
        const preview = parseExternalIntelligenceDocument(input, DIGEST, { now: NOW });
        const saved = mergeExternalIntelligenceIntoCase([current], current.id, preview, NOW);
        const expected = value === 'BÜCHER.example.' ? ['xn--bcher-kva.example'] : [];
        assert.deepEqual(preview.items.map(item => item.entityValue), expected);
        assert.deepEqual(normalizeCaseStore(saved.cases).cases[0]!.assertions.map(item => item.provenance?.entityValue), expected);
      }
    }
  });

  test('later STIX observation context reaches the saved claim on either side of the preview limit', () => {
    const target = createCase({ domain: 'case.invalid' }, NOW);
    const id = 'domain-name--00000000-0000-4000-8000-000000000004';
    const others = Array.from({ length: 100 }, (_, i) => 'file--00000000-0000-4000-8000-' + String(i).padStart(12, '0'));
    const earlier = { type: 'observed-data', id: 'observed-data--00000000-0000-4000-8000-000000000005', last_observed: OBSERVED, object_refs: [id] };
    for (const marked of [false, true]) for (const refs of [[id, ...others], [...others, id]]) {
      const later = { type: 'observed-data', id: 'observed-data--00000000-0000-4000-8000-000000000006',
        last_observed: NOW, object_refs: refs, ...(marked ? { granular_markings: [{ selectors: ['last_observed'] }] } : {}) };
      const preview = parseExternalIntelligenceDocument(stixBundle([{ type: 'domain-name', id, value: 'sample.example' }, earlier, later]), DIGEST, { now: NOW });
      const saved = mergeExternalIntelligenceIntoCase([target], target.id, preview, NOW);
      assert.equal(normalizeCaseStore(saved.cases).cases[0]?.assertions[0]?.provenance?.observedAt, marked ? null : NOW);
    }
  });

  test('MISP copies cannot select conflicting provenance or offer a simultaneous withdrawal', () => {
    const current = createCase({ domain: 'case.invalid' }, NOW);
    const first = { ...mispEvent().Event.Attribute[0]!, last_seen: OBSERVED, confidence: 55 };
    const read = (...Attribute: unknown[]) => parseExternalIntelligenceDocument({ Event: { Attribute } }, DIGEST, { now: NOW });
    const exact = read(first, first);
    assert.equal(exact.duplicatesSkipped, 1);
    const original = mergeExternalIntelligenceIntoCase([current], current.id, exact, NOW);
    assert.equal(original.assertionsAdded, 1);
    for (const change of [{ last_seen: NOW }, { confidence: 60 }, { deleted: true }, { timestamp: '1785200400' }, { value: 'other.invalid' }]) {
      const other = { ...first, ...change };
      for (const preview of [read(first, other), read(other, first)]) {
        assert.deepEqual(preview.items, []);
        assert.ok(preview.conflicts.length);
        assert.deepEqual(preview.withdrawnExternalIds, []);
        const merged = mergeExternalIntelligenceIntoCase(original.cases, current.id, preview, NOW);
        assert.deepEqual(merged.record.assertions, original.record.assertions);
      }
    }
    assert.deepEqual(read({ ...first, deleted: true }).withdrawnExternalIds, [first.uuid]);
  });

  test('adds separately attributed assertions only to an existing selected case', () => {
    const current = createCase({
      domain: 'case.invalid',
      status: 'reviewing',
      disposition: 'suspicious',
      source: 'manual',
    }, NOW);
    const preview = parseExternalIntelligenceDocument(mispEvent(), DIGEST);
    const merged = mergeExternalIntelligenceIntoCase([current], current.id, preview, NOW);
    assert.equal(merged.assertionsAdded, 2);
    assert.equal(merged.record.domain, 'case.invalid');
    assert.equal(merged.record.status, 'reviewing');
    assert.equal(merged.record.disposition, 'suspicious');
    assert.equal(merged.record.evidenceHistory.length, 0);
    assert.equal(merged.record.evidencePins.length, 0);
    assert.equal(merged.record.assertions[0]?.kind, 'unknown');
    assert.equal(merged.record.assertions[0]?.provenance?.origin, 'external_import');
    assert.equal(merged.record.assertions[0]?.provenance?.sourceDigestSha256, DIGEST);
    assert.match(merged.record.assertions[0]?.rationale ?? '', /did not collect or independently verify/u);
    const restored = normalizeCaseStore(merged.cases).cases[0];
    assert.equal(restored?.assertions[0]?.provenance?.entityValue, 'host.candidate.invalid');
    assert.deepEqual(restored?.assertions[0]?.provenance?.labels, ['confidence:medium', 'tlp:amber']);
    const timestampOnly = restored?.assertions.find((item) => item.provenance?.entityType === 'ipv4');
    assert.equal(timestampOnly?.provenance?.observedAt, null);
    assert.equal(timestampOnly?.provenance?.modifiedAt, '2026-07-28T01:00:00.000Z');
  });

  test('is idempotent and never creates a case for a missing selection', () => {
    const current = createCase({ domain: 'case.invalid', source: 'manual' }, NOW);
    const preview = parseExternalIntelligenceDocument(mispEvent(), DIGEST);
    const first = mergeExternalIntelligenceIntoCase([current], current.id, preview, NOW);
    const second = mergeExternalIntelligenceIntoCase(first.cases, current.id, preview, NOW);
    assert.equal(second.assertionsAdded, 0);
    assert.equal(second.duplicatesSkipped, 2);
    assert.equal(second.cases.length, 1);
    assert.throws(() => mergeExternalIntelligenceIntoCase([], current.id, preview, NOW), /no longer exists/u);
  });
});
