import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as fc from 'fast-check';
import { fastCheckParameters } from './helpers/fast-check-config.mts';
import { appendWatchlistScan, normalizeWatchlistEntry, watchlistOutstanding, type WatchlistEntry } from '../packages/workspace/watchlist-history.mts';
import { fitOutstanding, outstandingForReview, outstandingOccurrence, outstandingReviewToken } from '../packages/workspace/watchlist-outstanding.mts';
import {
  applyReviewedHostedWatchlistRestore, applyReviewedWatchlistUpdate, assertWatchlistStoreBudget, buildWatchlistExport, mergeWatchlistStores,
  normalizeWatchlistStore, planHostedWatchlistRestore, planWatchlistUpdate, reviewWatchlistChanges, serializeWatchlistStore, watchlistStorageUse, type WatchlistCollection,
} from '../packages/workspace/watchlist-store.mts';
import {
  describeOutstandingChange, outstandingChangeSummaries, outstandingFieldLabels, outstandingHeadline, outstandingIsLimited, outstandingLimitNote, outstandingTone, reviewableOutstanding,
} from '../packages/workspace/watchlist-outstanding-summary.mts';
import { buildWorkspaceArchive, mergeReadyWorkspaceArchiveData, previewWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { decryptWorkspaceArchive, encryptWorkspaceArchive } from '../packages/workspace/workspace-archive-crypto.mts';
import { MAX_WATCHLIST_OUTSTANDING_BYTES, MAX_WATCHLIST_STORE_BYTES } from '../packages/contracts/workspace-portability.mts';

const START = Date.UTC(2026, 8, 1);
const at = (check: number) => new Date(START + check * 3_600_000).toISOString();
const name = (index: number) => `name-${String(index).padStart(3, '0')}.example`;
/** One complete deep row with no ordinary mail, no password field and a parked page. */
const quiet = (domain: string, check: number, overrides: Record<string, unknown> = {}) => ({
  domain, scanDepth: 'deep', observedAt: at(check), availability: 'registered', registrarName: 'Example Registrar', registrationSource: 'rdap',
  nameservers: ['ns1.example.net', 'ns2.example.net'], createdDate: '2026-01-01', expiryDate: '2027-01-01', privacyProtected: true,
  hasMx: false, hasSpf: false, hasDmarc: false, activityStatus: 'parked', pageTitle: 'Parked', hasPasswordField: false, riskScore: 10, riskModelVersion: 2,
  webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' }, mutationTypes: [], ...overrides,
});
const append = (entry: WatchlistEntry | null, rows: object[], check: number, mode = 'deep') =>
  normalizeWatchlistEntry(appendWatchlistScan(entry, rows, { checkedAt: at(check), mode }).entry);
const waiting = (entry: WatchlistEntry, domain: string, brand: string | null = null) => {
  const member = watchlistOutstanding(entry).members.find(item => item.domain === domain);
  return member ? outstandingForReview(member, brand) : null;
};

test('one changed domain among forty stays outstanding through history rollover, a reversal and later changes', () => {
  const names = Array.from({ length: 40 }, (_, index) => name(index));
  let entry = append(null, names.map(domain => quiet(domain, 0)), 0);
  entry = append(entry, names.map(domain => quiet(domain, 1)), 1);
  assert.equal(watchlistOutstanding(entry).members.length, 0, 'forty quiet names have no outstanding work');
  assert.equal(watchlistOutstanding(entry).earlier, 'known');
  const changed = { hasMx: true, hasPasswordField: true, pageTitle: 'Sign in' };
  const scan = (check: number, overrides: Record<string, unknown>) => names.map((domain, index) => quiet(domain, check, index === 17 ? overrides : {}));
  entry = append(entry, scan(2, changed), 2);
  for (let check = 3; check <= 102; check++) entry = append(entry, scan(check, changed), check);
  assert.equal(entry.history.some(event => event.changeCount > 0), false, 'the bounded history no longer holds the change');
  const view = waiting(entry, name(17))!;
  assert.deepEqual([...view.fields].sort(), ['hasMx', 'hasPasswordField', 'pageTitle']);
  assert.equal(view.firstAt, at(2));
  assert.equal(view.changes[0]!.unconfirmed, undefined, 'each quiet check confirmed the changed value again');
  assert.equal(watchlistOutstanding(entry).members.length, 1);
  const occurrence = outstandingOccurrence(view);

  entry = append(entry, scan(103, { ...changed, hasMx: false }), 103);
  entry = append(entry, scan(104, { ...changed, hasMx: false, pageTitle: 'Account access', expiryDate: '2028-01-01' }), 104);
  const later = waiting(entry, name(17))!;
  assert.notDeepEqual(outstandingOccurrence(later), occurrence);
  const field = (key: string) => later.changes.find(change => change.field === key)!;
  assert.deepEqual([field('hasMx').before, field('hasMx').steps.map(step => step.value)], [false, [true, false]]);
  assert.deepEqual([field('pageTitle').before, field('pageTitle').steps.map(step => step.value)], ['Parked', ['Sign in', 'Account access']]);
  assert.deepEqual([field('expiryDate').source, field('expiryDate').steps[0]!.at], ['rdap', at(104)]);
  assert.equal(field('hasPasswordField').steps[0]!.at, at(2));
});

for (const [label, order] of [['given', (rows: object[]) => rows], ['reversed', (rows: object[]) => [...rows].reverse()]] as const) {
  test(`a check with more changes than its history event keeps every affected domain in ${label} order`, () => {
    const names = Array.from({ length: 140 }, (_, index) => name(index));
    let entry = append(null, names.map(domain => quiet(domain, 0)), 0);
    entry = append(entry, order(names.map(domain => quiet(domain, 1, { hasMx: true, hasSpf: true, hasPasswordField: true, pageTitle: 'Sign in' }))), 1);
    const event = entry.history.at(-1)!;
    assert.deepEqual([event.changeCount, event.changes.length, event.omittedChanges], [560, 500, 60]);
    assert.deepEqual(names.filter(domain => waiting(entry, domain)?.count !== 4), []);
  });
}

const A = 'name-000.example', B = 'name-001.example';
const save = (lists: WatchlistCollection, rows: object[], check: number, operation: 'merge' | 'replace' = 'merge') =>
  applyReviewedWatchlistUpdate(lists, planWatchlistUpdate(lists, 'Review', rows as never, 'deep', operation), at(check)).watchlists;
const reread = (lists: WatchlistCollection) => normalizeWatchlistStore(JSON.parse(serializeWatchlistStore(lists))).watchlists;
const exported = (lists: WatchlistCollection, check = 200) => JSON.parse(JSON.stringify(buildWatchlistExport(lists, at(check))));
const values = (lists: WatchlistCollection, domain: string, brand: string | null = null) =>
  waiting(lists.Review!, domain, brand)?.changes.map(change => [change.field, change.before, ...change.steps.map(step => step.value)]) ?? null;
const request = (lists: WatchlistCollection, domain: string, brand: string | null = null) =>
  ({ domain, brandProfileId: brand, token: outstandingReviewToken(waiting(lists.Review!, domain, brand)!), reviewedAt: at(150) });
const review = (lists: WatchlistCollection, domain: string, brand: string | null = null) => reviewWatchlistChanges(lists, 'Review', [request(lists, domain, brand)]);
/** A and B are first seen without mail; then A starts to accept mail. */
const mailChange = () => save(save({}, [quiet(A, 0), quiet(B, 0)], 0), [quiet(A, 1, { hasMx: true })], 1);

test('a review covers only the changes it was shown, and a recurrence is new work', () => {
  const first = mailChange();
  const reviewed = reread(review(first, A));
  assert.equal(values(reviewed, A), null);
  assert.equal(save(reviewed, [quiet(A, 1, { hasMx: true })], 1).Review!.outstanding!.members[0]!.changes.length, 1, 'the same check again adds nothing');
  assert.equal(values(save(reviewed, [quiet(A, 1, { hasMx: true })], 1), A), null);
  const reversed = save(reviewed, [quiet(A, 2)], 2);
  assert.deepEqual(values(reversed, A), [['hasMx', true, false]]);
  const again = save(review(reversed, A), [quiet(A, 3, { hasMx: true })], 3);
  assert.deepEqual(values(again, A), [['hasMx', false, true]]);
  assert.notDeepEqual(outstandingOccurrence(waiting(again.Review!, A)!), outstandingOccurrence(waiting(first.Review!, A)!));
});

test('a stale review neither hides a later change nor is accepted after the shown changes were reviewed or replaced', () => {
  const opened = mailChange(), stale = request(opened, A);
  const later = save(opened, [quiet(A, 2)], 2);
  const partly = reviewWatchlistChanges(later, 'Review', [stale]);
  assert.deepEqual(values(partly, A), [['hasMx', true, false]], 'the later reversal still waits');
  assert.throws(() => reviewWatchlistChanges(partly, 'Review', [stale]), /updated or reviewed/u);
  const recreated = save(save({}, [quiet(A, 0)], 0), [quiet(A, 1, { pageTitle: 'Sign in' })], 1);
  assert.throws(() => reviewWatchlistChanges(recreated, 'Review', [stale]), /updated or reviewed/u);
  assert.throws(() => reviewWatchlistChanges({}, 'Review', [stale]), /was removed/u);
  const both = save(opened, [quiet(B, 2, { hasMx: true })], 2);
  const absent = `9.${'0'.repeat(24)}`;
  assert.throws(() => reviewWatchlistChanges(both, 'Review', [request(both, B), { ...stale, token: absent }]), /updated or reviewed/u);
  assert.deepEqual(values(both, B), [['hasMx', false, true]], 'one stale request leaves every other review unrecorded');
});

test('two Brands review one domain separately', () => {
  const lists = mailChange(), row = lists.Review!.domainMetadata.find(item => item.domain === A)!;
  const context = (brandProfileId: string) => ({ ...row.contexts[0]!, brandProfileId });
  const shared: WatchlistCollection = reread({ Review: { ...lists.Review!, domainMetadata: [{ ...row, contexts: [context('brand-one'), context('brand-two')] },
    ...lists.Review!.domainMetadata.filter(item => item.domain !== A)] } });
  const one = review(shared, A, 'brand-one');
  assert.deepEqual([values(one, A, 'brand-one'), values(one, A, 'brand-two')], [null, [['hasMx', false, true]]]);
  const next = save(one, [quiet(A, 2, { hasMx: true, pageTitle: 'Sign in' })], 2);
  assert.deepEqual(values(next, A, 'brand-one'), [['pageTitle', 'Parked', 'Sign in']]);
  assert.deepEqual(values(next, A, 'brand-two'), [['hasMx', false, true], ['pageTitle', 'Parked', 'Sign in']]);
  assert.throws(() => reviewWatchlistChanges(next, 'Review', [{ ...request(next, A, 'brand-two'), brandProfileId: 'brand-three' }]), /Brand context was removed/u);
});

test('tied or older imports, repeated files and another copy cannot clear, duplicate or lend a review', () => {
  const opened = mailChange(), file = exported(opened);
  const reviewed = review(opened, A);
  assert.equal(values(mergeWatchlistStores(reviewed, file).watchlists, A), null, 'the older file does not reopen reviewed work');
  assert.equal(values(mergeWatchlistStores(opened, exported(reviewed)).watchlists, A), null, 'a review of exactly the same change carries over');
  const later = save(opened, [quiet(A, 2, { hasMx: true, pageTitle: 'Sign in' })], 2);
  const partly = mergeWatchlistStores(later, exported(reviewed)).watchlists;
  assert.deepEqual(values(partly, A), [['pageTitle', 'Parked', 'Sign in']], 'a change that the file never held still waits');
  assert.deepEqual(mergeWatchlistStores(later, exported(later)).watchlists, later);

  // The other copy moved on separately from the same start: its new change arrives once, and the local one stays.
  const other = save(opened, [quiet(A, 5, { hasMx: true, hasSpf: true })], 5);
  const merged = mergeWatchlistStores(later, exported(other)).watchlists;
  assert.deepEqual(values(merged, A)!.map(([field]) => field).sort(), ['hasMx', 'hasSpf', 'pageTitle']);
  assert.deepEqual(mergeWatchlistStores(merged, exported(other)).watchlists, merged);
  // A newer copy that still lists a change which this copy reviewed and then replaced does not bring it back.
  const moved = save(reviewed, [quiet(A, 3, { hasMx: false })], 3);
  const sibling = save(save(opened, [quiet(A, 3, { hasMx: false })], 3), [quiet(A, 6, { hasMx: false, hasSpf: true })], 6);
  assert.deepEqual(values(mergeWatchlistStores(moved, exported(sibling)).watchlists, A), [['hasMx', true, false], ['hasSpf', false, true]]);
});

/** The same list as version 7 wrote it: no kept changes, and no time or publisher on a recorded change. */
function versionSeven({ outstanding: _none, ...entry }: WatchlistCollection[string]) {
  return { ...entry, history: entry.history.map(check => ({ ...check, changes: check.changes.map(({ observedAt: _time, source: _publisher, ...change }) => change) })) };
}

test('a merged list claims no longer coverage than its copies can support', () => {
  const coverage = (lists: WatchlistCollection) => { const { from, earlier } = watchlistOutstanding(lists.Review!); return [from, earlier]; };
  // An older format whose history no longer holds the first check, then a new check in the current format.
  const entry = versionSeven(mailChange().Review!);
  const older = normalizeWatchlistStore({ schema: 'whoisleuth.watchlists', version: 7, watchlists: { Review: { ...entry, history: entry.history.slice(1) } } }).watchlists;
  const partial = save(older, [quiet(A, 4, { hasMx: true })], 4);
  assert.deepEqual(coverage(partial), [at(1), 'unknown']);
  const complete = save(mailChange(), [quiet(A, 6, { hasMx: true, hasSpf: true })], 6);
  assert.deepEqual(coverage(complete), [at(0), 'known']);
  assert.deepEqual(coverage(mergeWatchlistStores(partial, exported(complete)).watchlists), [at(1), 'unknown'], 'a complete copy cannot fill the gap in this copy');
  const later = save(partial, [quiet(A, 8, { hasMx: true })], 8);
  assert.deepEqual(coverage(mergeWatchlistStores(complete, exported(later)).watchlists), [at(1), 'unknown'], 'an accepted copy brings its gap with it');
  // Only a review is taken from a copy that is not newer, so the coverage of this copy does not move.
  const local = save(mailChange(), [quiet(A, 9, { hasMx: true })], 9), both = mergeWatchlistStores(complete, exported(later)).watchlists;
  const merged = mergeWatchlistStores(local, exported(review(both, A))).watchlists;
  assert.deepEqual([values(merged, A), coverage(merged)], [null, [at(0), 'known']]);
  const undated = mergeWatchlistStores(local, exported(review(later, A))).watchlists;
  assert.deepEqual([values(undated, A), coverage(undated)], [[['hasMx', false, true]], [at(0), 'known']], 'a review of a change without its own time cannot be shown to cover this one');
  // Two complete copies account for every check that either one made.
  const second = save(save({}, [quiet(A, 5, { hasMx: true })], 5), [quiet(A, 7, { hasMx: true, hasSpf: true })], 7);
  assert.deepEqual(coverage(mergeWatchlistStores(second, exported(save(mailChange(), [quiet(A, 10), quiet(B, 10)], 10))).watchlists), [at(0), 'known']);
});

test('merging, replacing, renaming and removing keep outstanding work with the domains that remain', () => {
  const opened = mailChange();
  const merged = save(opened, [quiet(B, 2, { hasMx: true })], 2);
  assert.deepEqual([values(merged, A), values(merged, B)], [[['hasMx', false, true]], [['hasMx', false, true]]]);
  const replaced = save(merged, [quiet(B, 3, { hasMx: true })], 3, 'replace');
  assert.deepEqual(replaced.Review!.outstanding!.members.map(member => member.domain), [B]);
  assert.equal(values(save(replaced, [quiet(A, 4)], 4), A), null, 'a removed domain starts again without its earlier work');
  const { Review, ...rest } = merged;
  assert.deepEqual(reread({ ...rest, Renamed: Review! }).Renamed!.outstanding, Review!.outstanding);
});

test('restoring hosted evidence keeps local work and does not treat the shared hosted review as this workspace\'s own', () => {
  const local = save(mailChange(), [quiet(B, 2, { pageTitle: 'Sign in' })], 2);
  const hosted = review(save(save({}, [quiet(A, 0), quiet(B, 0)], 0), [quiet(A, 4, { hasSpf: true }), quiet(B, 4)], 4, 'replace'), A).Review!;
  const restored = applyReviewedHostedWatchlistRestore(local, planHostedWatchlistRestore(local, 'Review', hosted));
  assert.deepEqual(values(restored, A), [['hasMx', false, true], ['hasSpf', false, true]]);
  assert.deepEqual(values(restored, B), [['pageTitle', 'Parked', 'Sign in']]);
});

test('a list saved before outstanding work was recorded says that earlier coverage is unknown and keeps what its history still holds', () => {
  const entry = versionSeven(mailChange().Review!);
  const old = { schema: 'whoisleuth.watchlists', version: 7, watchlists: { Review: entry } };
  const read = normalizeWatchlistStore(old).watchlists;
  assert.equal(read.Review!.outstanding, undefined, 'reading does not write a claim');
  assert.equal(watchlistOutstanding(read.Review!).earlier, 'unknown');
  assert.deepEqual(values(read, A), [['hasMx', false, true]]);
  let checked = read;
  for (let check = 2; check < 20; check++) checked = save(checked, [quiet(A, check, { hasMx: true })], check);
  assert.deepEqual(values(checked, A), [['hasMx', false, true]]);
  assert.equal(checked.Review!.outstanding!.earlier, 'unknown');
  assert.equal(watchlistOutstanding(mailChange().Review!).earlier, 'known');
  const migrated = waiting(read.Review!, A)!;
  assert.deepEqual([migrated.lastAt, migrated.changes[0]!.source, migrated.changes[0]!.steps[0]!.at], [null, null, null], 'an older record names no time or publisher of its own');
  assert.throws(() => normalizeWatchlistStore({ ...old, watchlists: mailChange() }), /schema 8/u);
  const { outstanding: _kept, ...current } = mailChange().Review!;
  assert.throws(() => normalizeWatchlistStore({ ...old, watchlists: { Review: current } }), /schema 8/u, 'version 7 cannot carry the new history detail');
  assert.throws(() => mergeWatchlistStores({}, { ...exported(mailChange()), version: 10 }), /newer schema 10|version/u);
});

test('evidence that cannot confirm a change leaves it waiting and is counted', () => {
  let lists = save({}, [quiet(A, 0)], 0);
  lists = save(lists, [quiet(A, 1, { registrarName: 'Second Registrar', hasMx: true })], 1);
  const partial = [{ source: 'dns', state: 'partial' }, { source: 'rdap', state: 'unavailable' }, { source: 'whois', state: 'complete' }];
  lists = save(lists, [quiet(A, 2, { registrarName: 'Example Registrar', registrationSource: 'whois', hasMx: false, sourceCoverage: partial })], 2);
  const view = waiting(lists.Review!, A)!;
  assert.deepEqual(view.changes.map(change => [change.field, change.source, change.steps.length, change.unconfirmed]),
    [['registrarName', 'rdap', 1, 1], ['hasMx', null, 1, 1]], 'another publisher or a partial answer is not a reversal');
  lists = save(lists, [quiet(A, 3, { registrarName: 'Second Registrar', hasMx: true })], 3);
  assert.deepEqual(waiting(lists.Review!, A)!.changes.map(change => change.unconfirmed), [undefined, undefined]);
});

test('a full store shortens the least significant work first and otherwise keeps the earlier data', () => {
  // Text that differs everywhere cannot be stored more briefly.
  const names = Array.from({ length: 900 }, (_, index) => name(index));
  const text = (...parts: unknown[]) => ['first', 'second', 'third'].map(half => createHash('sha512').update(JSON.stringify([half, ...parts])).digest('base64')).join('');
  let lists = save({}, names.map(domain => quiet(domain, 0)), 0);
  for (let check = 1; check <= 4; check++) {
    lists = save(lists, names.map((domain, index) => quiet(domain, check, { pageTitle: text(domain, check, 'title'), registrarName: text(domain, check, 'registrar'),
      nameservers: [1, 2, 3, 4].map(server => `${text(domain, check, server).replace(/[^a-z]/giu, '').toLowerCase().slice(0, 50)}.example`), hasPasswordField: index < 20 && check % 2 === 1 })), check);
  }
  const outstanding = lists.Review!.outstanding!, use = watchlistStorageUse(lists);
  assert.ok(use.waitingBytes <= MAX_WATCHLIST_OUTSTANDING_BYTES && use.waitingBytes > MAX_WATCHLIST_OUTSTANDING_BYTES * 0.9, `${use.waitingBytes} bytes`);
  assert.equal(use.bytes, Buffer.byteLength(serializeWatchlistStore(lists)));
  assert.ok(use.bytes <= MAX_WATCHLIST_STORE_BYTES);
  assert.deepEqual(names.filter(domain => !waiting(lists.Review!, domain)), [], 'every affected domain is still named');
  assert.deepEqual(names.slice(0, 20).filter(domain => waiting(lists.Review!, domain)!.shortened), []);
  const short = names.map(domain => waiting(lists.Review!, domain)!).filter(view => view.shortened && !view.changes.length);
  assert.ok(short.length > 0 && short.length < 450, `${short.length} domains without values`);
  assert.deepEqual([short[0]!.fields, short[0]!.count, short[0]!.firstAt, short[0]!.lastAt], [['nameservers', 'pageTitle', 'registrarName'], 12, at(1), at(4)]);
  assert.deepEqual(reread(lists), lists);

  const full = { ...lists };
  assert.throws(() => { for (let copy = 0; copy < 12; copy++) { full[`Copy ${copy}`] = lists.Review!; assertWatchlistStoreBudget(full); } }, /storage is full/u);
  assert.equal(fitOutstanding([{ outstanding, contexts: () => [null], weight: () => 0 }], 1_000), null);
});

test('a complete backup and its encrypted copy carry the changes and the reviews that were recorded', async () => {
  const lists = review(save(mailChange(), [quiet(B, 2, { pageTitle: 'Sign in' })], 2), A);
  const archive = await buildWorkspaceArchive({ watchlists: lists }, { generatedAt: at(3) });
  const encrypted = await encryptWorkspaceArchive(archive, 'a fictional passphrase');
  const decrypted = await decryptWorkspaceArchive(encrypted, 'a fictional passphrase');
  for (const raw of [JSON.parse(JSON.stringify(archive)), decrypted]) {
    const { sections, generatedAt } = await previewWorkspaceArchive(raw, {});
    const ready = sections.filter(section => section.id === 'watchlists' && section.status === 'ready');
    const [restored] = mergeReadyWorkspaceArchiveData({}, ready as never, generatedAt);
    const watchlists = restored!.document as WatchlistCollection;
    assert.deepEqual([values(watchlists, A), values(watchlists, B)], [null, [['pageTitle', 'Parked', 'Sign in']]]);
    // Restoring over the same work adds nothing, and over an unreviewed copy it records the review that covered those changes.
    const [again] = mergeReadyWorkspaceArchiveData({ watchlists }, ready as never, generatedAt);
    assert.deepEqual((again!.document as WatchlistCollection).Review!.outstanding, watchlists.Review!.outstanding);
  }
});

test('the plain-language summary names values, limits and what later checks found', () => {
  const change = (field: string, before: unknown, ...steps: unknown[]) => ({ field, source: null, before, steps: steps.map((value, index) => ({ n: index + 1, at: at(index), mode: 'deep' as const, value })) });
  const headers = describeOutstandingChange(change('httpSecurityHeaders', [], ['hsts']));
  assert.deepEqual([headers.label, headers.values], ['Observed security headers', 'None → HSTS']);
  const long = describeOutstandingChange(change('pageTitle', 'Parked', `${'long title '.repeat(40)}\u0000`));
  assert.ok(long.steps[0]!.value.length <= 120 && !/[\u0000-\u001f]/u.test(long.steps[0]!.value));
  const mail = change('hasMx', false, true, false), returned = describeOutstandingChange({ ...mail, omitted: 3, unconfirmed: 1,
    steps: [mail.steps[0]!, { ...mail.steps[1]!, prior: 'a'.repeat(12) }] });
  assert.deepEqual([returned.values, returned.reversed, returned.unconfirmed], ['No → Yes → … → No', true, 1]);
  const view = { changes: ['pageTitle', 'hasMx', 'hasSpf', 'hasDmarc', 'registrarName'].map(field => change(field, null, 'x')), shortened: undefined } as never;
  assert.match(outstandingFieldLabels(view), /, .+, .+ and 2 more$/u);
  assert.match(outstandingHeadline(view), /; 2 more fields$/u);
  const shortened = { changes: [], shortened: { n: 2, count: 2, fields: ['hasMx'], firstAt: at(0), lastAt: at(1) } } as never;
  assert.match(outstandingHeadline(shortened), /^MX changed; detail was shortened/u);
  assert.match(outstandingLimitNote(shortened)!, /2 changes to MX/u);
  assert.equal(reviewableOutstanding({ fields: ['riskScore'] }), false, 'a score that moves alone asks for nothing');
});

test('what ranks a change agrees with the text that describes it', () => {
  // Each limit is rare, so that records with and without any both occur often.
  const either = <T,>(value: fc.Arbitrary<T>, weight: number, missing: number) => fc.oneof({ weight, arbitrary: value }, { weight: missing, arbitrary: fc.constant(undefined) });
  const rarely = <T,>(value: fc.Arbitrary<T>) => either(value, 1, 14), prior = rarely(fc.constantFrom('a'.repeat(12), 'b'.repeat(12)));
  const value = fc.constantFrom<unknown>(null, true, false, 'registered', 'available', 'Parked', 'Sign in', 40, 90);
  const change = fc.record({
    field: fc.constantFrom('hasMx', 'hasPasswordField', 'pageTitle', 'availability', 'registrarName', 'riskScore'), source: fc.constant(null), before: either(value, 14, 1),
    steps: fc.array(fc.record({ at: fc.constantFrom(at(0), at(1), at(2), null), mode: fc.constant('deep' as const), value, prior }), { minLength: 1, maxLength: 4 })
      .map(steps => steps.map((step, index) => ({ n: index + 1, ...step }))),
    omitted: rarely(fc.constantFrom(0, 2)), unconfirmed: rarely(fc.constantFrom(0, 1)),
  });
  const view = fc.record({ changes: fc.array(change, { maxLength: 4 }), count: fc.constant(9), mayRepeat: fc.nat(14).map(value => value ? 0 : 1),
    shortened: rarely(fc.constant({ n: 9, count: 2, fields: ['hasMx'], firstAt: at(0), lastAt: at(1) })) });
  const seen = { limited: 0, complete: 0 };
  fc.assert(fc.property(view, input => {
    const shown = JSON.parse(JSON.stringify(input)) as Parameters<typeof outstandingLimitNote>[0], limited = outstandingIsLimited(shown);
    assert.equal(limited, outstandingLimitNote(shown) !== null);
    assert.equal(outstandingTone(shown), outstandingChangeSummaries(shown)[0]?.tone ?? 'neutral');
    seen[limited ? 'limited' : 'complete'] += 1;
  }), fastCheckParameters(1_500, 90_911));
  assert.ok(seen.limited > 100 && seen.complete > 100, JSON.stringify(seen));
});

test('any order of checks, reviews, rereads and repeated files keeps exactly the changes since the last review', async () => {
  const fields = { hasMx: [false, true], pageTitle: ['Parked', 'Sign in', 'Account access'], registrarName: ['Example Registrar', 'Other Registrar'] } as const;
  type Field = keyof typeof fields;
  const observed = fc.record({ hasMx: fc.constantFrom(...fields.hasMx), pageTitle: fc.constantFrom(...fields.pageTitle), registrarName: fc.constantFrom(...fields.registrarName) });
  const step = fc.oneof({ weight: 4, arbitrary: observed }, fc.constantFrom('review' as const, 'reread' as const, 'import own file' as const, 'import older file' as const, 'failed check' as const));
  await fc.assert(fc.property(fc.array(step, { minLength: 1, maxLength: 24 }), steps => {
    let lists = save({}, [quiet(A, 0), quiet(B, 0)], 0), check = 0, older = exported(lists);
    // The model holds the last value that was seen and every change that no review has covered.
    let last: Record<Field, unknown> = { hasMx: false, pageTitle: 'Parked', registrarName: 'Example Registrar' };
    let expected = new Map<Field, unknown[]>();
    for (const next of steps) {
      if (next === 'review') { if (expected.size) lists = review(lists, A); expected = new Map(); }
      else if (next === 'reread') lists = reread(lists);
      else if (next === 'import own file') lists = mergeWatchlistStores(lists, exported(lists)).watchlists;
      else if (next === 'import older file') { lists = mergeWatchlistStores(lists, older).watchlists; older = exported(lists); }
      else if (next === 'failed check') { check += 1; lists = save(lists, [{ ...quiet(A, check), availability: 'unknown', registrationSource: undefined, registrarName: '', webCollectionQuality: undefined, hasMx: undefined, pageTitle: undefined }], check); }
      else {
        check += 1;
        lists = save(lists, [quiet(A, check, next)], check);
        for (const field of Object.keys(fields) as Field[]) if (next[field] !== last[field]) expected.set(field, [...expected.get(field) ?? [last[field]], next[field]]);
        last = { ...next };
      }
      const view = waiting(lists.Review!, A);
      assert.deepEqual([...view?.fields ?? []].sort(), [...expected.keys()].sort());
      for (const change of view?.changes ?? []) {
        const values = expected.get(change.field as Field)!;
        assert.deepEqual([change.before, change.steps[0]!.value, change.steps.at(-1)!.value], [values[0], values[1], values.at(-1)]);
        assert.equal(change.steps.length + (change.omitted ?? 0), values.length - 1);
      }
      assert.equal(waiting(lists.Review!, B), null, 'another domain never gains work');
    }
  }), fastCheckParameters(120));
});
