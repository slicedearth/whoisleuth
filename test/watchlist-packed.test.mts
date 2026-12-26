import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import * as fc from 'fast-check';
import { fastCheckParameters } from './helpers/fast-check-config.mts';
import { OpenedPackedRecords, packRecords, unpackRecords, UnpackedSizeError } from '../packages/workspace/packed-records.mts';
import { packWatchlistEntry, unpackWatchlistEntry } from '../packages/workspace/watchlist-packed.mts';
import { watchlistOutstanding, type WatchlistComparableRecord } from '../packages/workspace/watchlist-history.mts';
import { outstandingForReview } from '../packages/workspace/watchlist-outstanding.mts';
import { applyReviewedWatchlistUpdate, buildWatchlistExport, mergeWatchlistStores, normalizeWatchlistCollection, normalizeWatchlistStore, openWatchlistStore, packNormalizedWatchlists, planWatchlistUpdate,
  serializeWatchlistStore, watchlistStorageUse, type WatchlistCollection } from '../packages/workspace/watchlist-store.mts';
import { MAX_WATCHLIST_OPEN_BYTES, MAX_WATCHLIST_OPEN_VALUES, WATCHLIST_SCHEMA_VERSION } from '../packages/contracts/workspace-portability.mts';

type Json = Record<string, any>;
const budget = (remaining: number = MAX_WATCHLIST_OPEN_BYTES, cells: number = MAX_WATCHLIST_OPEN_VALUES) => ({ remaining, cells });
const at = (hour: number) => new Date(Date.UTC(2026, 8, 1) + hour * 3_600_000).toISOString();
const retained = readFileSync(new URL('./fixtures/workspace-lifecycle/watchlist-v9-review.json', import.meta.url), 'utf8');

const { value: json } = fc.letrec<{ value: unknown }>(tie => ({
  value: fc.oneof({ maxDepth: 4 },
    fc.constantFrom(null, true, false, 0, -0, 2 ** 48, '2026-08-01', '2026-02-30', '0000-01-01', '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00Z', 'abcdef012345', 'ABCDEF012345', ''),
    fc.integer(), fc.maxSafeInteger(), fc.double({ noNaN: true, noDefaultInfinity: true }), fc.string({ unit: 'grapheme' }),
    fc.date({ noInvalidDate: true, min: new Date(0), max: new Date('9999-01-01') }).map(date => date.toISOString()),
    fc.array(tie('value')), fc.dictionary(fc.constantFrom('a', 'b', 'constructor', 'toString', 'length', 'name'), tie('value'), { noNullPrototype: true })),
}));
const records = fc.dictionary(fc.constantFrom('a', 'b', 'constructor', 'rows'), json, { noNullPrototype: true });

test('packed records read back as the JSON that was written, and both sides count the same size', async () => {
  await fc.assert(fc.property(records, value => {
    const written = budget(), read = budget(), packed = JSON.parse(JSON.stringify(packRecords(value, written)));
    assert.deepEqual(unpackRecords(packed, read), JSON.parse(JSON.stringify(value)));
    assert.deepEqual(read, written);
    const measured = budget();
    packRecords(value, measured, false);
    assert.deepEqual(measured, written, 'measuring without writing counts the same');
    const size = MAX_WATCHLIST_OPEN_BYTES - written.remaining, cells = MAX_WATCHLIST_OPEN_VALUES - written.cells;
    if (size) {
      assert.throws(() => packRecords(value, budget(size - 1)), UnpackedSizeError);
      assert.throws(() => unpackRecords(packed, budget(size - 1)), UnpackedSizeError);
      assert.throws(() => packRecords(value, budget(size, cells - 1)), UnpackedSizeError);
      assert.throws(() => unpackRecords(packed, budget(size, cells - 1)), UnpackedSizeError);
    }
  }), fastCheckParameters(1_500, 90_901));
  await fc.assert(fc.property(fc.array(fc.oneof(fc.integer({ min: -4, max: 4 }), fc.integer(), fc.integer({ min: 1 - 2 ** 48, max: 2 ** 48 - 1 }))), rows => {
    assert.deepEqual(unpackRecords(packRecords({ rows }, budget()), budget()), { rows });
  }), fastCheckParameters(1_500, 90_902));
});

test('one field of packed records can be written again, and the result is what packing all of them gives', () => {
  const made = { written: 0, moved: 0 }, plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as Json;
  const row = fc.record({ name: json, part: json, next: fc.option(json, { nil: undefined, freq: 2 }), after: json }, { noNullPrototype: true });
  fc.assert(fc.property(fc.record({ first: json, rows: fc.array(row, { minLength: 1, maxLength: 12 }), last: json }, { noNullPrototype: true }), json, (value, other) => {
    const records = plain({ ...value, rows: value.rows.map(({ next: _next, ...rest }) => rest) }), changed = structuredClone(records) as Json;
    value.rows.forEach(({ next }, index) => { if (next !== undefined) changed.rows[index].part = plain(next); });
    const was = budget(), is = budget(), packed = packRecords(records, was), expected = packRecords(changed, is), kept = structuredClone(packed), opened = new OpenedPackedRecords(packed);
    const cells = (from: Json) => from.rows.map((item: Json) => item.part);
    assert.deepEqual(opened.read('rows[].part'), cells(unpackRecords(packed, budget()) as Json));
    const result = opened.replace('rows[].part', cells(records), cells(changed));
    assert.ok(result);
    assert.equal(JSON.stringify(result.packed), JSON.stringify(expected));
    assert.deepEqual(result.spent, { remaining: was.remaining - is.remaining, cells: was.cells - is.cells });
    assert.deepEqual(packed, kept, 'the stored records stay as they are');
    // Cells that are not the stored ones change nothing, whatever should replace them.
    const wrong = [plain([other, 'not stored']), ...cells(records).slice(1)];
    if (JSON.stringify(wrong) !== JSON.stringify(cells(records))) assert.equal(opened.replace('rows[].part', wrong, cells(changed)), null);
    made.written += 1;
    if (JSON.stringify(packed.values) !== JSON.stringify(expected.values)) made.moved += 1;
  }), fastCheckParameters(800, 90_903));
  assert.ok(made.moved > 100, JSON.stringify(made));
});

test('packed records refuse what no writer produces', () => {
  const refused = (packed: unknown, reason: string, error: RegExp = /invalid/u) => assert.throws(() => unpackRecords(packed, budget()), error, reason);
  const good = JSON.parse(JSON.stringify(packRecords({ rows: [{ name: 'a' }, { name: 'b' }] }, budget()))) as Json;
  const change = (edit: (packed: Json) => void) => { const copy = structuredClone(good); edit(copy); return copy; };
  for (const value of [null, [], 'text', {}, { columns: {} }, { columns: [], values: [] }, { columns: {}, values: ['a'] }, { columns: {}, values: [[{}]] }, { ...good, extra: 1 }]) refused(value, JSON.stringify(value));
  refused(change(packed => { packed.columns.unused = '01,1;'; packed.columns['unused[]'] = '01,1;'; }), 'a column that nothing refers to');
  refused(change(packed => { delete packed.columns['rows[].name']; packed.columns['rows[].name[]'] = '01,1;'; }), 'items without their list');
  refused(change(packed => { delete packed.columns['rows[]']; }), 'a list without its items');
  refused(change(packed => { packed.columns.rows += '01,1;'; }), 'text after a column');
  refused(change(packed => { packed.values = [['a']]; }), 'a reference to a missing value');
  for (const key of ['__proto__', 'a b', '0', 'a[', `${'a.'.repeat(120)}a`]) {
    refused(change(packed => { Object.defineProperty(packed.columns, key, { value: '01,1;', enumerable: true, configurable: true, writable: true }); }), key);
  }
  for (const text of ['', ';', '0', '0,;', '09', '09,0;', '0-1,1;', '011,1;', '19,1;', '19,1;!', '+', '*', '*0;', '*2;09,1;01,1;', '#0;', '#1;09,1;05,1;', '09.5,1;', '01e3,1;', '099999999999999999,1;', 'x9,1;']) {
    refused(change(packed => { packed.columns.rows = text; }), `column ${text}`);
  }
  assert.equal(({} as Json).polluted, undefined);
});

test('a small packed file cannot ask for more than the reader allows', () => {
  // Each level multiplies the number of items by 10,000 without writing any of them.
  const nested = (depth: number) => {
    const columns: Record<string, string> = { a: '09,1;010000,1;' };
    for (let level = 1; level <= depth; level += 1) columns[`a${'[]'.repeat(level)}`] = level === depth ? '03,1;' : '09,1;010000,1;';
    return { columns, values: [] };
  };
  assert.equal((unpackRecords(nested(1), budget()).a as unknown[]).length, 10_000);
  for (const depth of [2, 3, 8]) {
    const started = performance.now(), before = process.memoryUsage().heapUsed;
    assert.throws(() => unpackRecords(nested(depth), budget()), UnpackedSizeError);
    assert.ok(performance.now() - started < 2_000 && process.memoryUsage().heapUsed - before < 200 * 1024 * 1024, 'it stops before it builds the items');
  }
  assert.throws(() => unpackRecords({ columns: { a: '09,1;010001,1;', 'a[]': '03,1;' }, values: [] }, budget()), /invalid/u, 'a list longer than every reader accepts');
  // One long text that is used many times counts every time.
  const long = 'x'.repeat(100_000);
  assert.throws(() => unpackRecords({ columns: { a: '09,1;01000,1;', 'a[]': '05,1;00,1;' }, values: [[long]] }, budget()), UnpackedSizeError);
});

test('every section of a packed list takes its places before it is opened', { timeout: 60_000 }, async () => {
  // Thirty million items stay below the JSON limit when each is first counted as one byte, but a list of them needs far more memory.
  const crowded = (key: string) => ({ columns: { [key]: '09,1;03000,1;', [`${key}[]`]: '09,1;010000,1;', [`${key}[][]`]: '03,1;' }, values: [] });
  const document = JSON.parse(retained) as Json;
  const read = (watchlists: unknown) => new Promise<string>((resolve, reject) => {
    const worker = new Worker(`const { parentPort, workerData } = require('node:worker_threads');
      import(workerData.module).then(({ normalizeWatchlistStore }) => {
        try { normalizeWatchlistStore(workerData.document); parentPort.postMessage('opened'); } catch (error) { parentPort.postMessage(error.message); }
      });`, { eval: true, resourceLimits: { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 32 },
      workerData: { module: new URL('../packages/workspace/watchlist-store.mts', import.meta.url).href, document: { ...document, watchlists } } });
    worker.once('message', resolve); worker.once('error', reject);
  });
  const { Sources } = document.watchlists as Json;
  assert.equal(await read({ Sources }), 'opened');
  for (const [section, key] of [['current', 'results'], ['history', 'events'], ['waiting', 'members']] as const) {
    assert.match(await read({ Sources: { ...Sources, [section]: crowded(key) } }), /exceed the size/u, section);
  }
  // A baseline is a copy of its result. It counts before it is made.
  const entry = mergeWatchlistStores({}, document).watchlists.Sources!, written = budget(), sparse = budget();
  const packed = JSON.parse(JSON.stringify(packWatchlistEntry(entry, written))) as Json;
  const used = MAX_WATCHLIST_OPEN_VALUES - written.cells;
  unpackWatchlistEntry(packed, sparse);
  assert.equal(sparse.cells, written.cells);
  assert.throws(() => unpackWatchlistEntry(packed, budget(MAX_WATCHLIST_OPEN_BYTES, used - 1)), UnpackedSizeError);
});

test('the retained version 9 file opens to the same records in every later version', () => {
  assert.equal(createHash('sha256').update(retained).digest('hex'), '99228b86c9baec89cce826423d76cb0d902f24aad1a4b26afeb21708392dd9fd', 'the retained file is never rewritten');
  const document = JSON.parse(retained) as Json, opened = Object.fromEntries(Object.entries(document.watchlists as Json).map(([name, entry]) => [name, unpackWatchlistEntry(entry, budget())]));
  assert.equal(createHash('sha256').update(JSON.stringify(opened)).digest('hex'), 'c90f1663ab70d5c06c6d725a3c8b6446d6f6ac2040f26dc6afd08391fcc8d675', 'the packed form still means the same');

  const lists = mergeWatchlistStores({}, document).watchlists, sources = lists.Sources!;
  assert.deepEqual(Object.keys(lists), ['Saved', 'Sources']);
  assert.deepEqual(sources.results.map(row => row.domain), ['one.example', 'two.example', 'three.example']);
  assert.equal(sources.baseline[0]!.registrationSource, 'rdap');
  assert.deepEqual(sources.baseline[0]!.registrationAlternates?.registrarName, { source: 'whois', value: 'Second Registrar' });
  assert.equal(sources.history.length, 12);
  const members = new Map(watchlistOutstanding(sources).members.map(member => [member.domain, member]));
  const values = (domain: string, field: string) => members.get(domain)!.changes.filter(change => change.field === field).flatMap(change => change.steps.map(step => [step.at, step.recordedBy, step.value]));
  assert.deepEqual(values('two.example', 'hasMx'), [[null, at(2), true], [at(11), undefined, false]], 'a receipt time is still not an observation');
  assert.deepEqual(values('three.example', 'pageTitle'), [[null, at(2), 'Résumé – 東京']]);
  const review = members.get('one.example')!.reviews[0]!;
  assert.deepEqual([review.through, review.settled?.count, review.reviewedAt], [16, 16, at(10)]);
  assert.deepEqual(outstandingForReview(members.get('one.example')!, null)!.changes.map(change => change.field), ['hasMx', 'pageTitle', 'riskScore']);
  assert.deepEqual(normalizeWatchlistStore(JSON.parse(serializeWatchlistStore(lists))).watchlists, lists);
});

test('packed lists keep every record through storage, an export and another import', async () => {
  const row = fc.record({
    availability: fc.constantFrom('registered', 'unknown', 'available'), registrationSource: fc.constantFrom('rdap', 'whois', undefined), registrarName: fc.constantFrom('Registrar A', 'Registrar B', undefined),
    nameservers: fc.constantFrom(['ns1.example.net'], ['ns1.example.net', 'ns2.example.net'], undefined), hasMx: fc.constantFrom(true, false, undefined), hasSpf: fc.constantFrom(true, false, undefined),
    pageTitle: fc.constantFrom('Parked', 'Sign in', '2026-08-01', '', undefined), scanDepth: fc.constantFrom('deep', 'fast'), dated: fc.constantFrom('observed', 'receipt'), present: fc.boolean(),
  });
  await fc.assert(fc.property(fc.array(fc.array(row, { minLength: 3, maxLength: 3 }), { minLength: 1, maxLength: 16 }), checks => {
    let lists: WatchlistCollection = {};
    checks.forEach((answers, hour) => {
      const rows = answers.flatMap(({ dated, present, ...answer }, index) => present || !hour
        ? [{ domain: `d${index}.example`, ...answer, observedAt: at(hour), ...(dated === 'receipt' ? { observedAtBasis: 'receipt' } : {}), mutationTypes: [] } as WatchlistComparableRecord] : []);
      if (rows.length) lists = applyReviewedWatchlistUpdate(lists, planWatchlistUpdate(lists, 'Review', rows, 'deep', 'merge'), at(hour)).watchlists;
    });
    const stored = serializeWatchlistStore(lists), opened = normalizeWatchlistStore(JSON.parse(stored)).watchlists;
    assert.deepEqual(opened, lists);
    assert.equal(serializeWatchlistStore(opened), stored, 'writing it again gives the same text');
    // Opening and packing in one pass give the same lists, text and sizes as the separate steps.
    const once = openWatchlistStore(JSON.parse(stored)), again = packNormalizedWatchlists(normalizeWatchlistCollection(lists));
    assert.deepEqual(once.watchlists, lists);
    assert.equal(once.savedBytes(), Buffer.byteLength(stored));
    assert.deepEqual([JSON.stringify(again.document), again.bytes], [stored, Buffer.byteLength(stored)]);
    assert.deepEqual(again.watchlists, lists);
    const use = watchlistStorageUse(structuredClone(lists));
    for (const known of [once.storageUse(), again.storageUse(), watchlistStorageUse(once.watchlists)]) assert.deepEqual(known, use, 'one pass gives the sizes that a separate measurement gives');
    const exported = JSON.parse(JSON.stringify(buildWatchlistExport(lists, at(99))));
    assert.deepEqual(mergeWatchlistStores({}, exported).watchlists, lists);
    assert.deepEqual(mergeWatchlistStores(lists, exported).watchlists, lists, 'an own copy adds nothing');
    const written = budget(), read = budget(), packed = packWatchlistEntry(lists.Review!, written);
    unpackWatchlistEntry(JSON.parse(JSON.stringify(packed)), read);
    assert.deepEqual(read, written, 'the writer knows exactly what the reader will count');
  }), fastCheckParameters(60, 90_903));
});

test('damaged or relabelled packed lists are refused and never partly read', async () => {
  const document = JSON.parse(retained) as Json, local = mergeWatchlistStores({}, document).watchlists;
  const refused = (edit: (sources: Json, copy: Json) => void, reason: string) => {
    const copy = structuredClone(document);
    edit(copy.watchlists.Sources, copy);
    assert.throws(() => normalizeWatchlistStore(copy), Error, reason);
    assert.throws(() => mergeWatchlistStores(local, copy), Error, reason);
  };
  for (const version of [5, 6, 7, 8]) refused((_, copy) => { copy.version = version; }, `version ${version} never had packed records`);
  refused((_, copy) => { copy.version = WATCHLIST_SCHEMA_VERSION + 1; }, 'a newer version');
  refused(entry => { entry.extra = 1; }, 'an unknown field');
  refused(entry => { delete entry.current; }, 'no results');
  refused(entry => { delete entry.history; }, 'no history');
  refused(entry => { entry.domains.pop(); }, 'a domain that is missing from the list');
  refused(entry => { entry.domains[0] = 5; }, 'a domain that is not text');
  refused(entry => { entry.waiting = entry.history; }, 'one part in the place of another');
  refused(entry => { delete entry.current.columns['results[]']; }, 'a missing column');

  // Any single damaged character is refused or still gives a list that the reader fully checked.
  const parts = ['current', 'history', 'waiting'] as const;
  await fc.assert(fc.property(fc.constantFrom(...parts), fc.nat(), fc.nat(), fc.constantFrom('0', '1', '9', 'z', ';', ',', '*', '#', '+', '-', ''), (part, columnAt, at, character) => {
    const copy = structuredClone(document), columns = copy.watchlists.Sources[part].columns as Record<string, string>, names = Object.keys(columns), name = names[columnAt % names.length]!;
    const text = columns[name]!, place = at % text.length;
    columns[name] = text.slice(0, place) + character + text.slice(place + 1);
    let opened: WatchlistCollection;
    try { opened = normalizeWatchlistStore(copy).watchlists; } catch (error) { assert.ok(error instanceof Error); return; }
    assert.deepEqual(normalizeWatchlistStore(JSON.parse(serializeWatchlistStore(opened))).watchlists, opened);
  }), fastCheckParameters(400, 90_904));
});
