import test from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { fastCheckParameters } from './helpers/fast-check-config.mts';
import { applyWatchlistEdit, type WatchlistEdit } from '../frontend/src/lib/local-data-edits.ts';
import { watchlistEditScope } from '../frontend/src/lib/watchlist-amendment.ts';
import { amendWatchlist, MAX_AMENDED_DOMAINS } from '../packages/workspace/watchlist-amend.mts';
import type { WatchDomainContext } from '../packages/workspace/brand-candidate-workflow.mts';
import { lockPlainData } from '../packages/workspace/locked-plain-data.mts';
import { MAX_WATCHLIST_OUTSTANDING_BYTES, MAX_WATCHLIST_STORE_BYTES } from '../packages/contracts/workspace-portability.mts';
import { conditionEvidence, planWatchConditions } from '../packages/workspace/watch-condition-review.mts';
import { WATCH_CONDITIONS } from '../packages/workspace/watch-conditions.mts';
import { watchlistReviewContexts, type WatchlistComparableRecord } from '../packages/workspace/watchlist-history.mts';
import { outstandingForReview, outstandingReviewToken } from '../packages/workspace/watchlist-outstanding.mts';
import type { PackedWatchlistEntry } from '../packages/workspace/watchlist-packed.mts';
import { applyReviewedWatchlistUpdate, normalizeWatchlistCollection, openWatchlistStore, packNormalizedWatchlists, planWatchlistUpdate, watchlistStorageUse,
  type WatchlistCollection, type WatchlistStorageUse } from '../packages/workspace/watchlist-store.mts';

// Changing a part of a stored list has to write, return and measure exactly what saving the whole collection does.

const at = (hour: number) => new Date(Date.UTC(2026, 5, 1) + hour * 3_600_000).toISOString();
type Stored = { watchlists: WatchlistCollection; records: Record<string, PackedWatchlistEntry>; bytes: number; use: WatchlistStorageUse };

/** The lists after an ordinary save, opened again from what it wrote. */
function saved(lists: WatchlistCollection): Stored {
  const { document, bytes } = packNormalizedWatchlists(normalizeWatchlistCollection(lists)), text = JSON.stringify(document), { watchlists } = openWatchlistStore(JSON.parse(text));
  assert.equal(new TextEncoder().encode(text).byteLength, bytes);
  const { reviewedBytes: _reviewed, ...use } = watchlistStorageUse(watchlists);
  assert.ok(lockPlainData(watchlists));
  return { watchlists, records: JSON.parse(text).watchlists, bytes, use };
}
const amend = ({ watchlists, records, use }: Stored, edit: WatchlistEdit) =>
  amendWatchlist(watchlists, use, records[edit.name]!, { ...watchlistEditScope(edit), apply: lists => applyWatchlistEdit(lists, edit) });

/** Make one edit both ways and compare all that they give. */
function both(stored: Stored, edit: WatchlistEdit): Stored {
  const before = structuredClone(stored), full = saved(applyWatchlistEdit(stored.watchlists, edit)), part = amend(stored, edit);
  assert.deepEqual(stored, before, 'neither way changes what it was given');
  assert.ok(part, 'this change does not need the ordinary save');
  assert.equal(JSON.stringify(part.entry), JSON.stringify(full.records[edit.name]));
  assert.deepEqual(part.watchlists, full.watchlists);
  assert.deepEqual(part.use, full.use);
  assert.equal(stored.bytes + part.use.bytes - stored.use.bytes, full.bytes);
  assert.ok(lockPlainData(part.watchlists, stored.watchlists));
  for (const [name, entry] of Object.entries(stored.watchlists)) if (name !== edit.name) assert.equal(part.watchlists[name], entry, 'other lists are the same objects');
  return { watchlists: part.watchlists, records: { ...stored.records, [edit.name]: JSON.parse(JSON.stringify(part.entry)) }, bytes: full.bytes, use: part.use };
}

const LISTS = ['Alpha', 'Bêta “x”', '12'], DOMAINS = Array.from({ length: 9 }, (_, index) => `member-${index}.example`), BRANDS = [null, 'brand-one', 'brand-two'];
const REASONS = ['Seen in a report.', 'Watched for its mail.', 'Zoë asked: “our” sign-in page?', '2026-06-01'], VALUES = ['registered', 'available', 'unknown'] as const;
const row = (domain: string, value: number, hour: number): WatchlistComparableRecord => ({ domain, scanDepth: 'deep', observedAt: at(hour), availability: VALUES[value % 3]!, registrationSource: value % 2 ? 'rdap' : 'whois',
  registrarName: ['Registrar “One”', 'Registrar Two', 'Zoë Registrar'][value % 3]!, nameservers: value % 4 ? [`ns${value % 4}.example`] : [], pageTitle: `Title ${value}`, hasPasswordForm: value % 5 === 0,
  webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' }, mutationTypes: [] });
const check = (lists: WatchlistCollection, name: string, values: readonly (number | null)[], hour: number) => {
  const rows = values.flatMap((value, index) => value === null ? [] : [row(DOMAINS[index]!, value, hour)]);
  return rows.length ? applyReviewedWatchlistUpdate(lists, planWatchlistUpdate(lists, name, rows, 'deep', 'merge'), at(hour)).watchlists : lists;
};
/** Every change that one context of a list still has to review, with the token that its row shows. */
const waiting = (lists: WatchlistCollection, name: string) => {
  const entry = lists[name]!, contexts = watchlistReviewContexts(entry);
  return (entry.outstanding?.members ?? []).flatMap(member => contexts(member.domain).flatMap(brandProfileId => {
    const view = outstandingForReview(member, brandProfileId);
    return view ? [{ domain: member.domain, brandProfileId, token: outstandingReviewToken(view) }] : [];
  }));
};
const contextEdit = (lists: WatchlistCollection, name: string, domains: readonly string[], brandProfileId: string | null, input: Partial<WatchDomainContext>, hour: number, chosen: readonly number[] = []): WatchlistEdit => {
  const entry = lists[name]!, evidence = conditionEvidence(entry), ids = new Set(chosen.map(index => WATCH_CONDITIONS[index % WATCH_CONDITIONS.length]!.id));
  return { kind: 'contexts', name, edits: domains.map(domain => {
    const expected = entry.domainMetadata.find(item => item.domain === domain)!.contexts.find(context => context.brandProfileId === brandProfileId) ?? null;
    const { conditions } = planWatchConditions(expected?.conditions ?? [], evidence(domain), ids);
    return { domain, expected, input: { brandProfileId, priority: 'p2', reason: REASONS[0]!, reviewDueAt: null, ...input, changedAt: at(hour), ...(conditions.length ? { conditions } : {}) } };
  }) };
};

const step = fc.oneof(
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('check' as const), list: fc.nat(2), values: fc.array(fc.option(fc.nat(30), { freq: 5 }), { minLength: 1, maxLength: DOMAINS.length }) }) },
  { weight: 4, arbitrary: fc.record({ kind: fc.constant('review' as const), list: fc.nat(2), from: fc.nat(20), count: fc.integer({ min: 1, max: 12 }) }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('context' as const), list: fc.nat(2), domains: fc.uniqueArray(fc.nat(DOMAINS.length - 1), { maxLength: 4 }), brand: fc.nat(2), reason: fc.nat(3),
    priority: fc.constantFrom('p1' as const, 'p4' as const, 'unassigned' as const), due: fc.boolean(), conditions: fc.array(fc.nat(6), { maxLength: 3 }) }) },
);

test('any sequence of checks, reviews and context changes is saved, returned and measured as the ordinary save does it', async () => {
  const made = { reviews: 0, contexts: 0, conditions: 0, droppedReviews: 0 };
  await fc.assert(fc.property(fc.array(fc.array(fc.nat(30), { minLength: 1, maxLength: DOMAINS.length }), { minLength: 3, maxLength: 3 }), fc.array(step, { minLength: 1, maxLength: 14 }), (first, steps) => {
    // Each list starts with two checks, so that most domains have a change to review.
    let hour = 0, stored = saved([...first, ...first.map(values => values.map(value => value + 1))].reduce((lists, values, index) => check(lists, LISTS[index % 3]!, values, ++hour), {} as WatchlistCollection));
    for (const next of steps) {
      const name = LISTS[next.list]!, lists = stored.watchlists;
      hour++;
      if (next.kind === 'check') { stored = saved(check(lists, name, next.values, hour)); continue; }
      if (next.kind === 'review') {
        const rows = waiting(lists, name), requests = rows.slice(next.from % (rows.length || 1)).slice(0, next.count).map(request => ({ ...request, reviewedAt: at(hour) }));
        if (!requests.length) continue;
        stored = both(stored, { kind: 'review', name, requests });
        made.reviews++;
        continue;
      }
      const members = new Set(lists[name]!.domainMetadata.map(item => item.domain)), domains = next.domains.map(index => DOMAINS[index]!).filter(domain => members.has(domain));
      const edit = contextEdit(lists, name, domains, BRANDS[next.brand]!, { priority: next.priority, reason: REASONS[next.reason]!, reviewDueAt: next.due ? at(hour + 48) : null }, hour, next.conditions);
      const reviews = (of: Stored) => of.watchlists[name]!.outstanding!.members.reduce((total, member) => total + member.reviews.length, 0), before = reviews(stored);
      stored = both(stored, edit);
      made.contexts++;
      if (watchlistEditScope(edit).evidence) made.conditions++;
      if (reviews(stored) < before) made.droppedReviews++;
    }
  }), fastCheckParameters(40, 20_261_226));
  assert.ok(made.reviews > 50 && made.contexts > 50 && made.conditions > 10 && made.droppedReviews > 0, JSON.stringify(made));
});

test('an incremental resolution checks the latest answer as the ordinary save does', () => {
  const lists = check(check({}, 'Review', [0], 1), 'Review', [1], 2);
  const edit: WatchlistEdit = { kind: 'review', name: 'Review',
    requests: waiting(lists, 'Review').map(request => ({ ...request, reviewedAt: at(4), requireConfirmation: true })) };
  const stored = saved(check(lists, 'Review', [2], 3));
  assert.throws(() => applyWatchlistEdit(stored.watchlists, edit), /no longer confirmed/);
  assert.throws(() => amend(stored, edit), /no longer confirmed/);
});

test('a change to a part of a list is left to the ordinary save when it cannot be proven to fit or to belong to that list', () => {
  const values = DOMAINS.map((_, index) => index), stored = saved([0, 1].reduce((lists, hour) => LISTS.reduce((current, name, list) => check(current, name, values.map(value => value * (list + 2) + hour), hour), lists), {} as WatchlistCollection));
  const { use, records, watchlists } = stored, edit: WatchlistEdit = { kind: 'review', name: 'Alpha', requests: waiting(watchlists, 'Alpha').slice(0, 2).map(request => ({ ...request, reviewedAt: at(5) })) };
  const tried = (change: Partial<Stored>) => amend({ ...stored, ...change }, edit), first = use.lists.find(({ name }) => name === 'Alpha')!;
  assert.ok(tried({}));
  // Room for the waiting changes, for all bytes, and for each count of an opened list.
  assert.ok(tried({ use: { ...use, bytes: use.bytes + 1_000, waitingBytes: use.waitingBytes + 1_000 } }));
  assert.equal(tried({ use: { ...use, waitingBytes: MAX_WATCHLIST_OUTSTANDING_BYTES } }), null);
  assert.equal(tried({ use: { ...use, bytes: MAX_WATCHLIST_STORE_BYTES } }), null);
  for (const count of ['values', 'keys', 'stringCodeUnits', 'estimate', 'places'] as const) assert.equal(tried({ use: { ...use, open: { ...use.open, [count]: Number.MAX_SAFE_INTEGER } } }), null, count);
  // Sizes or records of another version.
  assert.equal(tried({ use: { ...use, lists: use.lists.map(list => list === first ? { ...first, bytes: first.bytes + 1 } : list) } }), null);
  assert.equal(tried({ use: { ...use, lists: [] } }), null);
  assert.equal(tried({ records: { ...records, Alpha: records['12']! } }), null);
  const { waiting: _waiting, ...without } = records.Alpha!;
  assert.equal(tried({ records: { ...records, Alpha: without } }), null);
  // Lists that could have changed since they were opened.
  assert.equal(tried({ watchlists: structuredClone(watchlists) }), null);
  assert.equal(tried({ watchlists: { ...watchlists } }), null);
  // A list that is still being recovered, and a list or a domain that is not there.
  const recovering = { ...watchlists, Alpha: { ...watchlists.Alpha!, membershipRecovery: 'legacy_overflow' as const } };
  assert.ok(lockPlainData(recovering));
  assert.equal(tried({ watchlists: recovering }), null);
  assert.equal(amend(stored, { ...edit, name: 'constructor' }), null);
  assert.equal(amend(stored, { kind: 'review', name: 'Alpha', requests: [{ ...edit.requests[0]!, domain: 'missing.example' }] }), null);
  const many = Array.from({ length: MAX_AMENDED_DOMAINS + 1 }, (_, index) => ({ ...edit.requests[0]!, domain: `many-${index}.example` }));
  assert.equal(amend(stored, { kind: 'review', name: 'Alpha', requests: many }), null);
});
