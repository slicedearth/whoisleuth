import test from 'node:test';
import assert from 'node:assert/strict';
import { mailWatchlistRows, saveWatchlistRows } from './watchlist-rows-fixture.mts';
import { sharedChangeLink } from '../frontend/src/lib/analysis/shared-change-text.ts';
import { monitorRouteTarget } from '../frontend/src/lib/controllers/monitor-route-controller.ts';
import { waitingWatchlistRows } from '../frontend/src/lib/analysis/watchlist-review-rows.ts';
import { reviewSharedChanges, sharedChangeRowKey, type SharedChangeGroup } from '../packages/monitoring/shared-change-review.mts';
import { setWatchDomainContexts } from '../packages/workspace/candidate-watch-handoff.mts';
import { sharedWatchlistValueKey, type WatchlistComparableRecord } from '../packages/workspace/watchlist-history.mts';
import { normalizeWatchlistStore, reviewWatchlistChanges, serializeWatchlistStore, type WatchlistCollection } from '../packages/workspace/watchlist-store.mts';

const NOW = '2026-06-10T00:00:00.000Z';
type Change = (index: number) => Partial<WatchlistComparableRecord>;
const rows = (hour: number, change: Change = () => ({}), count = 8) =>
  mailWatchlistRows('shop', count, hour).map((row, index) => ({ ...row, registrarName: 'Example Registrar', registrationSource: 'rdap', ...change(index) }) as WatchlistComparableRecord);
/** Every shop starts at hour 0 without mail records. Each later check gives all of them mail records unless `change` says otherwise. */
const after = (...changes: Change[]) => changes.reduce((lists, change, index) => saveWatchlistRows(lists, 'Shops', rows(index * 2 + 1, change), index * 2 + 1),
  saveWatchlistRows({}, 'Shops', rows(0), 0));
const waiting = (lists: WatchlistCollection) => waitingWatchlistRows(lists, NOW).lists.get('Shops') ?? [];
const review = (lists: WatchlistCollection) => reviewSharedChanges('Shops', lists.Shops!, waiting(lists));
const only = (lists: WatchlistCollection): SharedChangeGroup => { const { groups } = review(lists); assert.equal(groups.length, 1); return groups[0]!; };
const names = (members: readonly { domain: string }[]) => members.map(item => item.domain).sort();
const shop = (index: number) => `shop${index}.example`;
const mark = (lists: WatchlistCollection, domain: string, brandProfileId: string | null = null) => {
  const shown = waiting(lists).find(row => row.domain === domain && row.brandProfileId === brandProfileId)!.item.watchlistReview!;
  return reviewWatchlistChanges(lists, 'Shops', [{ domain, brandProfileId, token: shown.token, reviewedAt: NOW }]);
};

test('eight domains with the same three mail changes are one group', () => {
  const group = only(after(() => ({})));
  assert.deepEqual([group.kind, group.sharing.length, group.differing.length, group.waiting.size], ['values', 8, 0, 8]);
  assert.deepEqual(group.fields.map(item => [item.label, item.before, item.after]).sort(), [['DMARC', 'No', 'Yes'], ['MX', 'No', 'Yes'], ['SPF', 'No', 'Yes']]);
  assert.deepEqual(group.missing, { total: 0, domains: [] });
});

test('the one domain with another value stands out and does not split the group', () => {
  const lists = after(index => index === 5 ? { hasDmarc: false } : index === 6 ? { hasDmarc: null } : {});
  const group = only(lists);
  assert.deepEqual([group.fields.length, group.sharing.length], [3, 6]);
  assert.deepEqual(group.differing.map(item => [item.domain, item.differences.map(({ label, state, after: now }) => [label, state, now])]), [
    [shop(5), [['DMARC', 'current', 'No']]], [shop(6), [['DMARC', 'missing', null]]],
  ]);
  assert.ok(group.waiting.has(sharedChangeRowKey({ domain: shop(5), brandProfileId: null })), 'the outlier still has its own decision');
});

test('a domain that this check could not compare is named, and is not counted as unchanged', () => {
  const group = only(after(index => index === 2 ? { hasMx: null, hasSpf: null, hasDmarc: null } : {}));
  assert.equal(group.sharing.length, 7);
  assert.deepEqual(group.missing, { total: 1, domains: [{ domain: shop(2), fields: ['DMARC', 'MX', 'SPF'] }] });
});

test('an older check says that its other domains are unknown, and later changes do not move into it', () => {
  const lists = after(() => ({}), index => ({ hasMx: true, hasSpf: true, hasDmarc: true, ...(index < 2 ? { registrarName: 'Second Registrar' } : {}) }));
  const { groups } = review(lists);
  assert.deepEqual(groups.map(group => [group.fields.map(item => item.label).sort(), group.sharing.length, group.missing === null]).sort(), [
    [['DMARC', 'MX', 'SPF'], 8, true], [['Registrar'], 2, false],
  ]);
});

test('the same field with different values is offered as a lead only', () => {
  const lists = after(index => ({ hasMx: false, hasSpf: false, hasDmarc: false, ...(index < 3 ? { registrarName: `Registrar ${index}` } : {}) }));
  const group = only(lists);
  assert.deepEqual([group.kind, group.sharing.length, names(group.differing)], ['field', 0, [shop(0), shop(1), shop(2)]]);
  assert.deepEqual(group.fields.map(item => [item.label, item.before, item.after]), [['Registrar', null, null]]);
});

test('text that may have been cut when it was saved is never called equal', () => {
  const long = 'A'.repeat(400), quality = { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' } as const;
  const titled = (title: string) => saveWatchlistRows(saveWatchlistRows({}, 'Shops', rows(0, () => ({ pageTitle: 'Parked', webCollectionQuality: quality })), 0), 'Shops',
    rows(2, () => ({ pageTitle: title, webCollectionQuality: quality })), 2);
  assert.equal(only(titled('Sign in')).kind, 'values');
  const cut = only(titled(long));
  assert.equal(cut.kind, 'field');
  assert.equal(cut.sharing.length, 0);
  for (const [field, value] of [['faviconHash', 'a'.repeat(128)], ['httpContentType', 'text/' + 'a'.repeat(95)]] as const) {
    assert.equal(sharedWatchlistValueKey(field, value), null);
    assert.notEqual(sharedWatchlistValueKey(field, value.slice(0, -2)), null);
  }
});

test('a different publisher cannot supply the missing comparison; a conflicting duplicate has no winning value', () => {
  const lists = after(index => ({ registrationSource: index === 0 ? 'whois' : 'rdap', registrarName: 'Second Registrar' }));
  const event = lists.Shops!.history.at(-1)!;
  const change = event.changes.find(item => item.domain === shop(1) && item.field === 'registrarName')!;
  const conflict = { ...change, after: 'Another Registrar' };
  for (const changes of [[conflict, ...event.changes], [...event.changes, conflict]]) {
    const history = [...lists.Shops!.history.slice(0, -1), { ...event, changes }];
    const group = only({ Shops: { ...lists.Shops!, history } });
    assert.deepEqual(group.differing.map(item => [item.domain, item.differences[0]?.state]).sort(), [[shop(0), 'missing'], [shop(1), 'ambiguous']]);
    assert.equal(group.sharing.length, 6);
  }
});

test('two publishers of the same registration value are not one shared change', () => {
  const lists = saveWatchlistRows(saveWatchlistRows({}, 'Shops', rows(0, index => ({ registrationSource: index < 4 ? 'rdap' : 'whois' })), 0), 'Shops',
    rows(2, index => ({ registrationSource: index < 4 ? 'rdap' : 'whois', registrarName: 'Second Registrar' })), 2);
  assert.deepEqual(review(lists).groups.map(group => [group.fields[0]!.source, group.sharing.length]).sort(), [['rdap', 4], ['whois', 4]]);
});

test('reviewing one member keeps the group and its evidence, and leaves every other decision open', () => {
  const lists = after(() => ({})), before = only(lists), next = mark(lists, shop(0)), group = only(next);
  assert.deepEqual([group.id, group.evidence], [before.id, before.evidence]);
  assert.deepEqual([group.waiting.size, group.sharing.length], [7, 8]);
  assert.ok(!group.waiting.has(sharedChangeRowKey({ domain: shop(0), brandProfileId: null })));
  let done = next;
  for (let index = 1; index < 8; index++) done = mark(done, shop(index));
  assert.deepEqual(review(done).groups, []);
});

test('each Brand that watches a member keeps its own decision', () => {
  const input = (brandProfileId: string) => ({ domain: shop(0), expected: null, input: { brandProfileId, priority: 'p2' as const, reason: 'Watch this name', reviewDueAt: null, changedAt: NOW } });
  const lists = setWatchDomainContexts(after(() => ({})), 'Shops', [input('brand-one'), input('brand-two')]);
  assert.equal(only(lists).waiting.size, 9);
  const group = only(mark(lists, shop(0), 'brand-one'));
  assert.equal(group.waiting.size, 8);
  assert.ok(group.waiting.has(sharedChangeRowKey({ domain: shop(0), brandProfileId: 'brand-two' })));
});

test('an open comparison can tell that the evidence behind it changed', () => {
  const lists = after(() => ({})), before = only(lists), event = lists.Shops!.history.at(-1)!;
  const changed = { Shops: { ...lists.Shops!, history: [...lists.Shops!.history.slice(0, -1),
    { ...event, changes: event.changes.map(change => change.domain === shop(3) && change.field === 'hasDmarc' ? { ...change, before: true, after: false } : change) }] } };
  const group = reviewSharedChanges('Shops', changed.Shops, waiting(lists)).groups.find(item => item.id === before.id)!;
  assert.notEqual(group.evidence, before.evidence);
  assert.deepEqual(names(group.differing), [shop(3)]);
});

test('a later change to a member refuses an open comparison and is named, while the shared check stays as it was recorded', () => {
  const before = only(after(() => ({}))), next = after(() => ({}), index => index === 3 ? { registrarName: 'Second Registrar' } : {});
  const group = review(next).groups.find(item => item.id === before.id)!;
  assert.notEqual(group.evidence, before.evidence);
  assert.equal(group.sharing.length, before.sharing.length);
  assert.deepEqual(group.sharing.filter(member => member.since.length).map(member => [member.domain, member.since]), [[shop(3), ['Registrar']]]);
  assert.ok(before.sharing.every(member => !member.since.length));
});

test('a check that kept only part of its changes says that more domains can belong to the group', () => {
  const lists = after(() => ({})), event = lists.Shops!.history.at(-1)!;
  const clipped = { ...lists.Shops!, history: [...lists.Shops!.history.slice(0, -1), { ...event, changes: event.changes.slice(0, 12), omittedChanges: 12 }] };
  const group = reviewSharedChanges('Shops', clipped, waiting(lists)).groups[0]!;
  assert.deepEqual([group.sharing.length, group.omittedChanges], [4, 12]);
});

test('groups are the same after the list is saved and read again, and changes without a time still match', () => {
  const lists = after(() => ({})), reread = normalizeWatchlistStore(JSON.parse(serializeWatchlistStore(lists))).watchlists;
  assert.deepEqual([only(reread).id, only(reread).evidence], [only(lists).id, only(lists).evidence]);
  const undated = saveWatchlistRows(saveWatchlistRows({}, 'Shops', rows(0, () => ({ observedAt: null })), 0), 'Shops', rows(1, () => ({ observedAt: null })), 1);
  const group = only(undated);
  assert.deepEqual([group.sharing.length, group.waiting.size], [8, 8]);
});

test('a full list stays within its bounds', () => {
  const large = (hour: number) => rows(hour, index => ({ registrarName: hour ? `Registrar ${index % 60}` : 'Example Registrar' }), 500);
  const lists = saveWatchlistRows(saveWatchlistRows({}, 'Shops', large(0), 0), 'Shops', large(1), 1);
  const started = performance.now(), result = review(lists);
  assert.ok(result.groups.length <= 40);
  assert.ok(performance.now() - started < 5_000);
  assert.equal(new Set(result.groups.map(group => group.id)).size, result.groups.length);
});

test('a waiting domain links to its group only when other domains share its values', () => {
  const lists = after(index => index === 5 ? { hasDmarc: false } : {});
  const group = only(lists), result = review(lists);
  const link = sharedChangeLink(result, 'Shops', { domain: shop(0), brandProfileId: null })!;
  assert.match(link.label, /^Same change on 6 other domains$/u);
  assert.deepEqual(monitorRouteTarget(new URL(link.href, 'https://console.example')), { kind: 'watchlist', name: 'Shops', shared: group.id });
  // The domain whose value differs, a decided domain and an unknown Brand scope are never offered the common group.
  assert.equal(sharedChangeLink(result, 'Shops', { domain: shop(5), brandProfileId: null }), null);
  assert.equal(sharedChangeLink(review(mark(lists, shop(0))), 'Shops', { domain: shop(0), brandProfileId: null }), null);
  assert.equal(sharedChangeLink(result, 'Shops', { domain: shop(0), brandProfileId: 'another-brand' }), null);
});
