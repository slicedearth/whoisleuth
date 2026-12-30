import { requiredValue } from './value-assertions.mts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertShortlistStoreBudget,
  buildShortlistExport,
  MAX_SHORTLIST_ENTRIES,
  MAX_SHORTLIST_INPUTS,
  mergeShortlistStores,
  normalizeShortlistRecord,
  normalizeShortlistStore,
  setShortlistSelection,
  serializeShortlistStore,
  SHORTLIST_SCHEMA,
  SHORTLIST_SCHEMA_VERSION,
  shortlistStoreVersion,
} from '../frontend/src/lib/analysis/shortlist-model.ts';

const NOW = '2026-07-14T08:00:00.000Z';

function record(domain = 'example.invalid', overrides = {}) {
  return {
    domain,
    scanDepth: 'deep',
    availability: 'registered',
    registrarName: 'Example Registrar',
    riskModelVersion: 5,
    riskScore: 72,
    opportunityModelVersion: 2,
    opportunityScore: 41,
    mutationTypes: ['omission'],
    savedAt: NOW,
    ...overrides,
  };
}

test('normalizes known shortlist evidence and discards arbitrary imported fields', () => {
  const source = record(' EXAMPLE.INVALID ', {
    registrarName: 'R'.repeat(1000),
    riskScore: 101.4,
    opportunityScore: -8,
    riskFactors: [{ label: `Recent ${'x'.repeat(500)}`, points: 250 }, { label: 'bad\nlabel', points: 4 }],
    rawWhois: 'drop me',
  });
  const before = structuredClone(source);
  const normalized = normalizeShortlistRecord(source);
  assert.deepEqual(source, before);
  assert.ok(normalized);
  assert.equal(normalized.domain, 'example.invalid');
  // No model gives these scores, so neither the nearest limit nor a model version stands in for them.
  assert.deepEqual([normalized.riskScore, normalized.riskModelVersion], [null, null]);
  assert.deepEqual([normalized.opportunityScore, normalized.opportunityModelVersion], [null, null]);
  const registrarName = normalized.registrarName;
  assert.ok(typeof registrarName === 'string');
  assert.equal(registrarName.length, 300);
  assert.equal(normalized.riskFactors.length, 1);
  assert.equal(requiredValue(normalized.riskFactors[0]).label.length, 200);
  assert.equal(requiredValue(normalized.riskFactors[0]).points, 100);
  assert.equal(normalized.rawWhois, undefined);
});

test('a shortlist record keeps its published shape when it comes from a dated and sourced watch row', () => {
  const watched = { observedAt: NOW, registrationSource: 'whois', registrationFieldSources: { createdDate: 'rdap' }, createdDate: '2026-01-01' };
  assert.deepEqual(normalizeShortlistRecord(record('example.invalid', watched)), normalizeShortlistRecord(record('example.invalid', { createdDate: '2026-01-01' })));
});

test('saves the same bytes after reopening, without a check time or its basis', () => {
  const observedAt = '2026-07-14T07:00:00.000Z';
  const rows: readonly (readonly [string, Record<string, unknown>])[] = [
    ['an ordinary row', {}],
    ['an observed row', { observedAt }],
    ['a received row', { observedAt, observedAtBasis: 'receipt' }],
    ['a row saved earlier with the basis alone', { observedAtBasis: 'receipt' }],
  ];
  const evidence = { hasMx: true, hasSpf: false, hasDmarc: null, riskScore: 0, riskModelVersion: 5, savedAt: NOW };
  const ordinary = serializeShortlistStore([record('example.invalid', evidence)]);
  const [entry] = JSON.parse(ordinary).entries;
  assert.deepEqual(Object.fromEntries(Object.keys(evidence).map((key) => [key, entry[key]])), evidence);
  for (const [name, check] of rows) {
    const saved = serializeShortlistStore([record('example.invalid', { ...evidence, ...check })]);
    assert.equal(saved, ordinary, name);
    assert.equal(serializeShortlistStore(JSON.parse(saved)), saved, name);
    const file = { ...buildShortlistExport([], NOW), entries: [{ ...entry, ...check }] };
    assert.deepEqual(mergeShortlistStores([], file).entries, [entry], name);
  }
});

test('internal record collections normalize into the current envelope', () => {
  const store = normalizeShortlistStore([record()]);
  assert.equal(store.version, SHORTLIST_SCHEMA_VERSION);
  assert.equal(requiredValue(store.entries[0]).domain, 'example.invalid');
});

test('adds, refreshes, and removes an explicit selection as one bounded update', () => {
  const added = setShortlistSelection(
    [record('existing.invalid', { riskScore: 10 })],
    [record('existing.invalid', { riskScore: 20 }), record('new.invalid'), record('NEW.INVALID')],
    true,
    NOW,
  );
  assert.deepEqual(
    { added: added.added, updated: added.updated, removed: added.removed, skipped: added.skipped },
    { added: 1, updated: 1, removed: 0, skipped: 1 },
  );
  assert.equal(added.entries.find((item) => item.domain === 'existing.invalid')?.riskScore, 20);

  const removed = setShortlistSelection(added.entries, [record('new.invalid'), record('missing.invalid')], false, NOW);
  assert.deepEqual(
    { added: removed.added, updated: removed.updated, removed: removed.removed, skipped: removed.skipped },
    { added: 0, updated: 0, removed: 1, skipped: 0 },
  );
  assert.deepEqual(removed.entries.map((item) => item.domain), ['existing.invalid']);
});

test('versioned stores normalize, deduplicate, and retain the last bounded record', () => {
  const source = {
    schema: SHORTLIST_SCHEMA,
    version: SHORTLIST_SCHEMA_VERSION,
    entries: [record('repeat.invalid', { riskScore: 10 }), record('REPEAT.INVALID', { riskScore: 80 })],
  };
  const store = normalizeShortlistStore(source);
  assert.equal(shortlistStoreVersion(source), SHORTLIST_SCHEMA_VERSION);
  assert.equal(store.entries.length, 1);
  assert.equal(requiredValue(store.entries[0]).riskScore, 80);
});

test('membership-only nominations preserve observed evidence and only add unknown stubs', () => {
  const original = normalizeShortlistStore([record('observed.example', { pageTitle: 'Retained title', hasWeb: true, nameservers: ['ns1.example'] })]).entries;
  const before = JSON.stringify(original[0]);
  const result = setShortlistSelection(original, [{ domain: 'observed.example' }, { domain: 'new.example' }, { domain: 'new.example' }], true, NOW, 'retain');
  assert.equal(JSON.stringify(result.entries[0]), before);
  assert.deepEqual({ added: result.added, retained: result.retained, updated: result.updated, skipped: result.skipped }, { added: 1, retained: 1, updated: 0, skipped: 1 });
  const reloaded = normalizeShortlistStore(JSON.parse(serializeShortlistStore(result.entries))).entries;
  assert.equal(JSON.stringify(reloaded[0]), before);
  assert.equal(reloaded[1]!.availability, 'unknown');
  assert.equal(reloaded[1]!.riskScore, null);
  assert.equal(reloaded[1]!.opportunityScore, null);
  const peerUpdated = setShortlistSelection(result.entries, [record('new.example', { riskScore: 91 })], true, NOW);
  const nominated = setShortlistSelection(peerUpdated.entries, [{ domain: 'new.example' }], true, NOW, 'retain');
  assert.deepEqual(nominated.entries, peerUpdated.entries);
  const full = Array.from({ length: MAX_SHORTLIST_ENTRIES }, (_, i) => record(`item-${i}.example`));
  const limited = setShortlistSelection(full, [{ domain: 'item-0.example' }, { domain: 'over.example' }], true, NOW, 'retain');
  assert.equal(limited.retained, 1);
  assert.equal(limited.skipped, 1);
  assert.equal(limited.updated, 0);
});

test('store normalization bounds traversal and retained entries', () => {
  const source = Array.from({ length: MAX_SHORTLIST_INPUTS + 20 }, (_, index) => record(`item-${index}.invalid`));
  assert.equal(normalizeShortlistStore(source).entries.length, MAX_SHORTLIST_ENTRIES);
});

test('imports add, update, and disclose invalid and duplicate entries', () => {
  const result = mergeShortlistStores([record('local.invalid')], {
    schema: SHORTLIST_SCHEMA,
    version: SHORTLIST_SCHEMA_VERSION,
    entries: [
      record('local.invalid', { riskScore: 33, savedAt: '2026-07-15T08:00:00.000Z' }),
      record('added.invalid'),
      record('ADDED.INVALID', { riskScore: 88, savedAt: '2026-07-15T08:00:00.000Z' }),
      { domain: '' },
    ],
  });
  assert.deepEqual({ added: result.added, updated: result.updated, skipped: result.skipped }, { added: 1, updated: 1, skipped: 2 });
  const updated = result.entries.find((item) => item.domain === 'local.invalid');
  const added = result.entries.find((item) => item.domain === 'added.invalid');
  assert.ok(updated);
  assert.ok(added);
  assert.equal(updated.riskScore, 33);
  assert.equal(added.riskScore, 88);
});

test('imports the current portable envelope without treating export metadata as evidence', () => {
  const portable = buildShortlistExport([record('portable.invalid')], NOW);
  const result = mergeShortlistStores([], portable);
  assert.deepEqual({ added: result.added, updated: result.updated, skipped: result.skipped }, { added: 1, updated: 0, skipped: 0 });
  assert.equal(requiredValue(result.entries[0]).domain, 'portable.invalid');
  assert.equal(requiredValue(result.entries[0]).exportedAt, undefined);
});

test('shortlist restore preserves newer local evidence and equal-time conflicts', () => {
  const local = normalizeShortlistStore([record('retained.example')]).entries;
  for (const savedAt of [NOW, '2026-07-01T00:00:00.000Z']) {
    const imported = buildShortlistExport([record('retained.example', { savedAt, availability: 'available', riskScore: 0 })]);
    const result = mergeShortlistStores(local, imported);
    assert.deepEqual(result.entries, local);
    assert.equal(result.updated, 0);
    assert.equal(result.skipped, 1);
  }
});

test('imports reject malformed and future structured exports', () => {
  assert.throws(() => mergeShortlistStores([], {}), /current WHOISleuth shortlist export/i);
  assert.throws(() => mergeShortlistStores([], [record()]), /current WHOISleuth shortlist export/i);
  assert.throws(() => mergeShortlistStores([], { schema: 'whoisleuth.cases', entries: [] }), /current WHOISleuth shortlist export/i);
  assert.throws(() => mergeShortlistStores([], { schema: SHORTLIST_SCHEMA, version: 1, entries: [] }), /using schema 3/i);
  assert.throws(() => mergeShortlistStores([], { schema: SHORTLIST_SCHEMA, version: 99, entries: [] }), /newer schema 99/i);
});

test('serialization produces a versioned envelope without mutating records', () => {
  const source = [record()];
  const before = structuredClone(source);
  const parsed = JSON.parse(serializeShortlistStore(source));
  assert.deepEqual(source, before);
  assert.equal(parsed.schema, SHORTLIST_SCHEMA);
  assert.equal(parsed.version, SHORTLIST_SCHEMA_VERSION);
  assert.equal(parsed.entries.length, 1);
});

test('oversized normalized shortlist evidence fails its UTF-8 budget', () => {
  const riskFactors = Array.from({ length: 20 }, (_, index) => ({ label: `${index}-${'x'.repeat(198)}`, points: index }));
  const records = Array.from({ length: MAX_SHORTLIST_ENTRIES }, (_, index) => record(`item-${index}.invalid`, {
    registrarName: 'R'.repeat(300),
    pageTitle: 'T'.repeat(200),
    phishingLanguageMatch: 'P'.repeat(200),
    riskFactors,
  }));
  assert.throws(() => assertShortlistStoreBudget(records), /Shortlist storage is full/);
});

test('portable exports carry schema identity and a deterministic timestamp', () => {
  const result = buildShortlistExport([record()], NOW);
  assert.equal(result.schema, SHORTLIST_SCHEMA);
  assert.equal(result.version, SHORTLIST_SCHEMA_VERSION);
  assert.equal(result.exportedAt, NOW);
  assert.equal(requiredValue(result.entries[0]).domain, 'example.invalid');
});
