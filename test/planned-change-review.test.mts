import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_PLANNED_CHANGE_ROWS, reviewPlannedChange } from '../packages/monitoring/planned-change-review.mts';
import { readDnsChangePlan } from '../packages/investigation/dns-change-verification.mts';
import { appendWatchlistScan, normalizeWatchlistEntry, type WatchlistComparableRecord, type WatchlistEntry } from '../packages/workspace/watchlist-history.mts';
import { domainsAwaitingReview } from '../packages/workspace/watchlist-outstanding-summary.mts';
import { dnsChangePlan, INTENDED_MX, NEW_NS, OLD_NS, PLAN_AT } from './dns-change-verification-fixture.mts';

const DOMAIN = 'service.example';
const WINDOW = { id: 'w1', startsAt: '2026-08-21T00:00:00.000Z', endsAt: '2026-08-21T04:00:00.000Z', summary: 'Move DNS hosting' };
const DURING = '2026-08-21T01:00:00.000Z', AFTER = '2026-08-22T00:00:00.000Z', BEFORE = '2026-08-19T00:00:00.000Z', NOW = '2026-08-23T00:00:00.000Z';
const row = (observedAt: string | null, more: Partial<WatchlistComparableRecord> = {}): WatchlistComparableRecord => ({
  domain: DOMAIN, scanDepth: 'deep', ...(observedAt ? { observedAt } : {}), availability: 'registered', registrationSource: 'rdap',
  registrarName: 'Example Registrar', nameservers: [OLD_NS], hasMx: true, hasSpf: true, hasDmarc: true, mutationTypes: [], ...more,
});
const entry = (...checks: readonly (readonly [string, WatchlistComparableRecord])[]): WatchlistEntry =>
  checks.reduce((saved, [at, result]) => normalizeWatchlistEntry(appendWatchlistScan(saved, [result], { checkedAt: at, mode: 'deep' }).entry), normalizeWatchlistEntry({}));
const plan = (overrides: Parameters<typeof dnsChangePlan>[1] = {}) => readDnsChangePlan(JSON.stringify(dnsChangePlan(DOMAIN, overrides)));
const review = (watchlists: Record<string, WatchlistEntry>, chosen = plan()) => reviewPlannedChange({ window: WINDOW, plan: chosen, watchlists, now: NOW });

test('a nameserver change that equals the plan is separate from a mail change seen at the same check', () => {
  const saved = entry([BEFORE, row(BEFORE)], [DURING, row(DURING, { nameservers: [NEW_NS], hasMx: false })]);
  const before = structuredClone(saved), result = review({ Owned: saved });
  const nameservers = result.rows.find(item => item.field === 'nameservers')!, mail = result.rows.find(item => item.field === 'hasMx')!;
  assert.deepEqual([nameservers.state, nameservers.timing, nameservers.intended, nameservers.after, nameservers.source], ['matches', 'during', NEW_NS, NEW_NS, 'RDAP']);
  assert.deepEqual([mail.state, mail.timing, mail.waiting], ['other', 'during', true]);
  assert.ok(result.rows.indexOf(mail) < result.rows.indexOf(nameservers), 'the unplanned change is read before the expected one');
  // Agreement with the plan approves nothing: both changes still wait and the list is untouched.
  assert.equal(nameservers.waiting, true);
  assert.deepEqual(domainsAwaitingReview(saved), [DOMAIN]);
  assert.deepEqual(saved, before);
  assert.deepEqual(result.lists, [{ name: 'Owned', checks: 2, omittedChanges: 0, waiting: true }]);
});

test('a date inside the window never turns another value into a match', () => {
  const unexpected = review({ Owned: entry([BEFORE, row(BEFORE)], [DURING, row(DURING, { nameservers: ['ns-other.example'] })]) });
  const changed = unexpected.rows.find(item => item.field === 'nameservers')!;
  assert.deepEqual([changed.state, changed.timing], ['differs', 'during']);
  const back = review({ Owned: entry([BEFORE, row(BEFORE)], [DURING, row(DURING, { nameservers: [NEW_NS] })], [AFTER, row(AFTER)]) });
  assert.deepEqual(back.rows.filter(item => item.field === 'nameservers').map(item => [item.state, item.timing]), [['differs', 'after'], ['matches', 'during']]);
  assert.match(back.rows.find(item => item.state === 'differs')!.reason, /recorded before the change/u);
});

test('an equal value without an observation time, or from before the rehearsal, verifies nothing', () => {
  const undated = review({ Owned: entry([BEFORE, row(null)], [DURING, row(null, { nameservers: [NEW_NS] })]) }).rows.find(item => item.field === 'nameservers')!;
  assert.deepEqual([undated.state, undated.timing, undated.observedAt, undated.receivedAt], ['not_comparable', 'unknown', null, DURING]);
  assert.match(undated.reason, /no observation time/u);
  const earlier = '2026-08-18T00:00:00.000Z';
  const old = review({ Owned: entry([earlier, row(earlier)], [BEFORE, row(BEFORE, { nameservers: [NEW_NS] })]) }).rows.find(item => item.field === 'nameservers')!;
  assert.deepEqual([old.state, old.timing], ['not_comparable', 'before']);
  const atPlan = review({ Owned: entry([BEFORE, row(BEFORE)], [PLAN_AT, row(PLAN_AT, { nameservers: [NEW_NS] })]) }).rows.find(item => item.field === 'nameservers')!;
  assert.equal(atPlan.state, 'not_comparable');
});

test('a list with no recorded nameserver change still says what its latest check shows', () => {
  const unchanged = review({ Owned: entry([AFTER, row(AFTER)]) }).rows.find(item => item.field === 'nameservers')!;
  assert.deepEqual([unchanged.state, unchanged.before, unchanged.after, unchanged.waiting], ['differs', null, OLD_NS, false]);
  assert.equal(unchanged.source, 'RDAP');
  const missing = review({ Owned: entry([AFTER, row(AFTER, { nameservers: undefined })]) }).rows.find(item => item.field === 'nameservers')!;
  assert.deepEqual([missing.state, missing.after], ['not_comparable', null]);
});

test('records that a saved list never holds are named, and an unmonitored domain is not a match', () => {
  const chosen = plan({ proposedMx: INTENDED_MX });
  const result = review({ Other: normalizeWatchlistEntry({}) }, chosen);
  assert.deepEqual(result.lists, []);
  assert.deepEqual(result.rows.map(item => [item.field, item.state]).sort(), [['ds', 'not_comparable'], ['mx', 'not_comparable'], ['nameservers', 'not_comparable']]);
  const mail = review({ Owned: entry([BEFORE, row(BEFORE)], [DURING, row(DURING, { hasMx: false })]) }, chosen).rows.find(item => item.field === 'hasMx')!;
  assert.equal(mail.state, 'other');
  assert.match(mail.reason, /only records whether MX exists/u);
});

test('each list stays separate, rows are bounded, and a score is not a change', () => {
  const change = entry([BEFORE, row(BEFORE, { riskModelVersion: 1, riskScore: 10 })], [DURING, row(DURING, { nameservers: [NEW_NS], riskModelVersion: 1, riskScore: 60 })]);
  const two = review({ First: change, Second: change });
  assert.deepEqual(two.rows.filter(item => item.field === 'nameservers').map(item => item.list), ['First', 'Second']);
  assert.equal(two.rows.some(item => item.field === 'riskScore'), false);
  const many = review(Object.fromEntries(Array.from({ length: MAX_PLANNED_CHANGE_ROWS + 5 }, (_, index) => [`List ${index}`, change])));
  assert.equal(many.rows.length, MAX_PLANNED_CHANGE_ROWS);
  assert.ok(many.omittedRows > 0);
  assert.throws(() => reviewPlannedChange({ window: { ...WINDOW, endsAt: BEFORE }, plan: plan(), watchlists: {}, now: NOW }), /valid start and end/u);
});

test('a future, unsourced or disputed answer cannot establish the intended switch', () => {
  const saved = entry([BEFORE, row(BEFORE)], [DURING, row(DURING, { nameservers: [NEW_NS] })]);
  const early = reviewPlannedChange({ window: WINDOW, plan: plan(), watchlists: { Owned: saved }, now: WINDOW.startsAt });
  assert.equal(early.rows.find(item => item.field === 'nameservers')?.state, 'not_comparable');
  const { registrationSource: _source, ...unsourced } = row(DURING, { nameservers: [NEW_NS] });
  const legacy = entry([DURING, unsourced]);
  assert.equal(review({ Owned: legacy }).rows.find(item => item.field === 'nameservers')?.state, 'not_comparable');

  const event = saved.history.at(-1)!, change = event.changes.find(item => item.field === 'nameservers')!;
  const conflict = { ...change, after: ['ns-other.example'] };
  for (const changes of [[change, conflict], [conflict, change]]) {
    const result = review({ Owned: { ...saved, history: [{ ...event, changes }] } });
    assert.deepEqual(result.rows.filter(item => item.field === 'nameservers').map(item => item.state), ['not_comparable', 'not_comparable']);
  }
});
