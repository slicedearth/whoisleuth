import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { appendWatchlistScan, normalizeWatchlistEntry, watchlistOutstanding, type WatchlistEntry } from '../packages/workspace/watchlist-history.mts';
import { outstandingForReview, outstandingReviewToken, reviewedOutstanding } from '../packages/workspace/watchlist-outstanding.mts';
import { applyReviewedHostedWatchlistRestore, planHostedWatchlistRestore, buildWatchlistExport, mergeWatchlistStores, normalizeWatchlistStore, reviewWatchlistChanges, serializeWatchlistStore, type WatchlistCollection } from '../packages/workspace/watchlist-store.mts';
import { setWatchDomainContexts } from '../packages/workspace/candidate-watch-handoff.mts';
import { normalizeWatchConditions, type WatchConditionId } from '../packages/workspace/watch-conditions.mts';
import { conditionEvidence, confirmableWatchConditions, previewWatchConditions, reviewWatchConditions } from '../packages/workspace/watch-condition-review.mts';
import { projectWatchlistReviews } from '../packages/monitoring/watchlist-context-review.mts';
import { waitingWatchlistRows } from '../frontend/src/lib/analysis/watchlist-review-rows.ts';

const START = Date.UTC(2026, 8, 1);
const at = (check: number) => new Date(START + check * 3_600_000).toISOString();
const A = 'watched.example';
const quality = (page: string) => ({ version: 1, page, favicon: 'complete', combined: page });
const row = (check: number, overrides: Record<string, unknown> = {}) => ({
  domain: A, scanDepth: 'deep', observedAt: at(check), availability: 'registered', registrarName: 'Example Registrar', registrationSource: 'rdap',
  nameservers: ['ns1.example.net', 'ns2.example.net'], expiryDate: '2027-01-01', hasMx: false, hasNullMx: false, hasSpf: false, hasDmarc: false,
  activityStatus: 'parked', pageTitle: 'Parked', hasPasswordField: false, webCollectionQuality: quality('complete'), mutationTypes: [], ...overrides,
});
const fast = (check: number, overrides: Record<string, unknown> = {}) => ({ domain: A, scanDepth: 'fast', observedAt: at(check), availability: 'registered', registrarName: 'Example Registrar',
  registrationSource: 'rdap', nameservers: ['ns1.example.net', 'ns2.example.net'], expiryDate: '2027-01-01', mutationTypes: [], ...overrides });
const partial = (check: number) => row(check, { hasMx: undefined, hasNullMx: undefined, activityStatus: undefined, pageTitle: undefined, hasPasswordField: undefined, webCollectionQuality: quality('partial') });
const failed = (check: number) => ({ domain: A, scanDepth: 'deep', observedAt: at(check), availability: 'unknown', mutationTypes: [] });
const append = (lists: WatchlistCollection, next: object, check: number): WatchlistCollection => ({
  Review: normalizeWatchlistEntry(appendWatchlistScan(lists.Review ?? null, [next], { checkedAt: at(check), mode: (next as { scanDepth: string }).scanDepth }).entry),
});
const evidence = (entry: WatchlistEntry) => conditionEvidence(entry)(A);
const context = (lists: WatchlistCollection) => lists.Review!.domainMetadata.find(item => item.domain === A)!.contexts.find(item => item.brandProfileId === null)!;
/** Save a reason with the chosen conditions, confirmed by the latest check, the way the watchlist form does. */
function watch(lists: WatchlistCollection, ids: readonly WatchConditionId[], check: number, reviewDueAt: string | null = null): WatchlistCollection {
  const confirmable = confirmableWatchConditions(evidence(lists.Review!)).filter(item => ids.includes(item.id));
  assert.deepEqual(confirmable.map(item => item.condition?.id), confirmable.map(item => item.id), 'the latest check confirms every chosen condition');
  return setWatchDomainContexts(lists, 'Review', [{ domain: A, expected: context(lists), input: { brandProfileId: null, priority: 'p3', reason: 'Parked with no mail',
    changedAt: new Date(Date.parse(at(check)) + 1).toISOString(), reviewDueAt, conditions: confirmable.map(item => item.condition!) } }]);
}
const view = (lists: WatchlistCollection) => { const member = watchlistOutstanding(lists.Review!).members.find(item => item.domain === A); return member ? outstandingForReview(member, null) : null; };
function results(lists: WatchlistCollection) {
  const member = watchlistOutstanding(lists.Review!).members.find(item => item.domain === A);
  return reviewWatchConditions(context(lists), evidence(lists.Review!), view(lists), reviewedOutstanding(member, null));
}
const states = (lists: WatchlistCollection) => Object.fromEntries(results(lists).map(item => [item.condition.id, item.state]));
const result = (lists: WatchlistCollection, id: WatchConditionId) => results(lists).find(item => item.condition.id === id)!;
const reviewed = (lists: WatchlistCollection, check: number) => reviewWatchlistChanges(lists, 'Review', [{ domain: A, brandProfileId: null, token: outstandingReviewToken(view(lists)!), reviewedAt: new Date(Date.parse(at(check)) + 2).toISOString() }]);
const listed = (lists: WatchlistCollection, check: number) => projectWatchlistReviews(lists, at(check)).rows.map(item => ({ title: item.item.title, detail: item.item.detail, priority: item.item.priority }));
const ALL: readonly WatchConditionId[] = ['registered', 'registrar', 'nameservers', 'no_mail', 'parked', 'no_password'];

test('each condition holds, stops holding or could not be checked, with the facts behind it', () => {
  let lists = watch(append({}, row(0), 0), ALL, 0);
  assert.deepEqual(new Set(Object.values(states(lists))), new Set(['holds']));
  assert.match(result(lists, 'no_mail').coverage, /Not checked since it was confirmed/u);
  lists = append(lists, row(1), 1);
  assert.match(result(lists, 'no_mail').coverage, /Confirmed by the latest check/u);
  assert.equal(result(lists, 'no_mail').fact, 'No MX record was seen.');
  assert.deepEqual(listed(lists, 1), [], 'a condition that holds never asks for a review');

  // An explicit Null MX is a different fact from an MX record that was not seen, and neither is ordinary mail.
  const nullMx = append(lists, row(2, { hasNullMx: true }), 2);
  assert.deepEqual([states(nullMx).no_mail, result(nullMx, 'no_mail').fact], ['holds', 'The domain states that it accepts no mail (Null MX).']);
  // A different title does not show that parking ended.
  assert.equal(states(append(lists, row(2, { pageTitle: 'For sale' }), 2)).parked, 'holds');
  assert.equal(states(append(lists, row(2, { activityStatus: 'unreachable' }), 2)).parked, 'unchecked');
  // A Fast check answers only the registration conditions.
  const quick = append(lists, fast(2), 2);
  assert.deepEqual(states(quick), { registered: 'holds', registrar: 'holds', nameservers: 'holds', no_mail: 'unchecked', parked: 'unchecked', no_password: 'unchecked' });
  assert.match(result(quick, 'parked').coverage, /Fast check, which covers registration only/u);
  assert.equal(states(append(lists, partial(2), 2)).no_password, 'unchecked');
  assert.deepEqual(new Set(Object.values(states(append(lists, failed(2), 2)))), new Set(['unchecked']));

  const mail = append(lists, row(2, { hasMx: true }), 2);
  assert.deepEqual([states(mail).no_mail, states(mail).parked], ['broken', 'holds']);
  const [item] = listed(mail, 2);
  assert.equal(item!.priority, 'high');
  assert.match(item!.detail, /^“No mail server \(MX\)” no longer holds: A mail server \(MX\) is set\./u);
  // A later check that cannot answer does not clear a condition that stopped holding.
  for (const next of [fast(3), partial(3), failed(3)]) {
    const later = append(mail, next, 3);
    assert.deepEqual([states(later).no_mail, result(later, 'no_mail').waiting], ['broken', true]);
  }
});

test('a named publication establishes a baseline before it can break an expectation', () => {
  for (const field of ['nameservers', 'registrarName'] as const) {
    const id = field === 'registrarName' ? 'registrar' : 'nameservers';
    const check = (n: number, source: string) => row(n, {
      registrationFieldSources: { [field]: source },
      [field]: field === 'registrarName' ? 'Registrar ' + n : ['ns' + n + '.example'],
    });
    const unknown = append({}, check(0, 'not_recorded'), 0);
    const options = confirmableWatchConditions(evidence(unknown.Review!));
    assert.equal(options.find(item => item.id === id)?.condition, null);
    assert.match(options.find(item => item.id === id)!.reason, /source/u);
    const again = append(unknown, check(1, 'not_recorded'), 1);
    const known = append(again, check(2, 'whois'), 2);
    for (const list of [again, known]) assert.deepEqual(list.Review!.history.at(-1)?.changes, []);
    const watched = watch(known, [id], 2);
    const other = append(watched, check(3, 'rdap'), 3);
    assert.equal(states(other)[id], 'unchecked');
    const newer = append(other, check(4, 'whois'), 4);
    assert.equal(states(newer)[id], 'broken');
    assert.deepEqual(newer.Review!.history.at(-1)?.changes.map(item => [item.field, item.source]), [[field, 'whois']]);
    const old = structuredClone(watched);
    context(old).conditions![0]!.source = null;
    const reopened = append(normalizeWatchlistStore(JSON.parse(serializeWatchlistStore(old))).watchlists, check(5, 'whois'), 5);
    assert.equal(states(reopened)[id], 'unchecked');
    assert.equal(result(reopened, id).waiting, false);
  }
});

test('only the source that published the confirmed value can break a registration condition', () => {
  const lists = watch(append({}, row(0), 0), ['registrar', 'nameservers'], 0);
  const whois = append(lists, row(1, { registrationSource: 'whois', registrarName: 'EXAMPLE REGISTRAR PTY LTD' }), 1);
  assert.deepEqual([states(whois), result(whois, 'registrar').waiting], [{ registrar: 'unchecked', nameservers: 'unchecked' }, false]);
  assert.match(result(whois, 'registrar').coverage, /used WHOIS, and the confirmed value came from RDAP/u);
  const back = append(whois, row(2), 2);
  assert.equal(states(back).registrar, 'holds');
  const moved = append(back, row(3, { registrarName: 'Other Registrar' }), 3);
  assert.deepEqual([states(moved).registrar, result(moved, 'registrar').fact], ['broken', 'Registrar: Other Registrar.']);
  assert.equal(states(moved).nameservers, 'holds');
  // A set at the size limit may have been cut short, so it can neither be confirmed nor compared.
  const full = Array.from({ length: 12 }, (_, index) => `ns${index}.example.net`);
  assert.equal(states(append(back, row(3, { nameservers: full }), 3)).nameservers, 'unchecked');
  assert.equal(confirmableWatchConditions(evidence(append({}, row(0, { nameservers: full }), 0).Review!)).find(item => item.id === 'nameservers')!.condition, null);
});

test('only a later observation in a restored snapshot can newly break a confirmed condition', () => {
  const local = watch(append({}, fast(2), 2), ['registered'], 2);
  const restore = (lists: WatchlistCollection, time: number, overrides: Record<string, unknown> = {}) => {
    const snapshot = append({}, fast(time, { availability: 'available', ...overrides }), time);
    return applyReviewedHostedWatchlistRestore(lists, planHostedWatchlistRestore(lists, 'Review', snapshot.Review));
  };
  for (const restored of [restore(local, 1), restore(local, 2), restore(local, 4, { observedAt: null })]) {
    assert.equal(states(restored).registered, 'unchecked');
    assert.deepEqual(listed(restored, 5), []);
    assert.deepEqual(listed(append(restored, failed(6), 6), 7), []);
  }
  assert.equal(states(restore(local, 2, { availability: 'registered' })).registered, 'holds');
  assert.equal(listed(restore(local, 4), 5)[0]?.priority, 'high');
  const pending = append(local, fast(4, { availability: 'available' }), 4);
  assert.equal(result(restore(pending, 1), 'registered').waiting, true);
});

test('a broken condition stays until its change is reviewed, and a return does not hide it', () => {
  let lists = watch(append({}, row(0), 0), ['no_mail', 'parked'], 0);
  lists = append(append(lists, row(1, { hasMx: true }), 1), row(2), 2);
  assert.deepEqual([states(lists).no_mail, result(lists, 'no_mail').waiting, result(lists, 'no_mail').changes.length], ['holds', true, 1]);
  assert.match(listed(lists, 2)[0]!.detail, /stopped holding and later held again/u);
  for (let check = 3; check <= 40; check++) lists = append(lists, row(check), check);
  assert.equal(result(lists, 'no_mail').waiting, true, 'the history has moved past the change, and the prompt has not');
  const done = reviewed(lists, 40);
  assert.deepEqual([listed(done, 41), result(done, 'no_mail').waiting], [[], false]);
  // Reviewing a lasting change ends the prompt. The reason still says that the condition no longer holds.
  const lasting = reviewed(append(done, row(41, { hasMx: true }), 41), 41);
  assert.deepEqual([listed(lasting, 42), states(lasting).no_mail, result(lasting, 'no_mail').waiting], [[], 'broken', false]);
  // The next occurrence asks again.
  const again = append(append(lasting, row(42), 42), row(43, { hasMx: true }), 43);
  assert.equal(result(again, 'no_mail').waiting, true);
});

test('a difference without a recorded change still brings the domain back until the reason is updated', () => {
  const lists = watch(append({}, row(0), 0), ['no_mail'], 0);
  const entry = { ...lists.Review!, results: [row(5, { hasMx: true })], baseline: [row(5, { hasMx: true })] } as unknown as WatchlistEntry;
  const replaced = { Review: normalizeWatchlistEntry(entry) };
  assert.equal(view(replaced), null);
  const rows = waitingWatchlistRows(replaced, at(6)).lists.get('Review')!;
  assert.deepEqual([rows.length, rows[0]!.item.title, rows[0]!.item.watchlistReview], [1, `${A}: watch condition no longer holds`, undefined]);
  assert.throws(() => watch(replaced, ['no_mail'], 6), /confirms every chosen condition/u, 'evidence that contradicts a condition cannot confirm it');
  const updated = setWatchDomainContexts(replaced, 'Review', [{ domain: A, expected: context(replaced), input: { ...context(replaced), conditions: [], changedAt: at(6) } }]);
  assert.deepEqual(listed(updated, 7), []);
});

test('saving accepts only a kept confirmation or what the stored evidence confirms now', () => {
  const lists = watch(append({}, row(0), 0), ['registrar', 'no_mail'], 0), saved = context(lists);
  const edit = (target: WatchlistCollection, conditions: unknown) => setWatchDomainContexts(target, 'Review', [{ domain: A, expected: context(target), input: { ...context(target), changedAt: at(9), conditions: conditions as never } }]);
  const later = append(lists, row(1, { registrarName: 'Other Registrar' }), 1);
  assert.deepEqual(context(edit(later, saved.conditions)).conditions, saved.conditions, 'an unchanged condition keeps its own confirmation');
  const current = confirmableWatchConditions(evidence(later.Review!)).find(item => item.id === 'registrar')!.condition!;
  assert.deepEqual(context(edit(later, [current])).conditions, [{ id: 'registrar', confirmedAt: at(1), source: 'rdap', value: 'Other Registrar' }]);
  for (const forged of [{ ...current, value: 'Invented Registrar' }, { id: 'parked', confirmedAt: at(8) }, { id: 'custom', confirmedAt: at(1) }]) {
    assert.throws(() => edit(later, [forged]), /nothing was overwritten/u);
  }
  assert.deepEqual(normalizeWatchConditions([{ id: 'unregistered', confirmedAt: at(1) }, { id: 'registered', confirmedAt: at(1) }, { id: 'no_mail', confirmedAt: 'yesterday' }, null, { id: 'registrar', confirmedAt: at(1), value: '' }]),
    [{ id: 'unregistered', confirmedAt: at(1) }]);
});

test('conditions survive storage, export and import, and older formats cannot declare them', () => {
  const lists = append(watch(append({}, row(0), 0), ALL, 0), row(1, { hasMx: true }), 1);
  const expected = results(lists);
  const stored = normalizeWatchlistStore(JSON.parse(serializeWatchlistStore(lists))).watchlists;
  const imported = mergeWatchlistStores({}, JSON.parse(JSON.stringify(buildWatchlistExport(lists, at(2))))).watchlists;
  for (const copy of [stored, imported]) assert.deepEqual(results(copy), expected);
  // A file without the newer reason, such as one from a local monitoring cycle, keeps this workspace's conditions.
  const { domainMetadata: _, ...compact } = append(lists, row(2, { hasMx: true, activityStatus: 'active' }), 2).Review!;
  const merged = mergeWatchlistStores(lists, { schema: 'whoisleuth.watchlists', version: 8, watchlists: { Review: compact } }).watchlists;
  assert.deepEqual([states(merged).no_mail, states(merged).parked], ['broken', 'broken']);
  const old = { schema: 'whoisleuth.watchlists', version: 7, watchlists: structuredClone(lists) };
  for (const entry of Object.values(old.watchlists)) delete entry.outstanding;
  assert.throws(() => normalizeWatchlistStore(old), /Watch conditions require Watchlist schema 8/u);
});

test('the retained version 8 file keeps its changes, review and conditions', () => {
  const text = readFileSync(new URL('./fixtures/workspace-lifecycle/watchlist-v8-review.json', import.meta.url), 'utf8');
  assert.equal(createHash('sha256').update(text).digest('hex'), 'cd39af534164ba941d0e8f8ffbbbb5b6be6c9d17eff4b2d98c1d4433d649403b', 'the retained file is never rewritten');
  const lists = mergeWatchlistStores({}, JSON.parse(text)).watchlists, entry = lists.Saved!;
  const outstanding = watchlistOutstanding(entry), first = outstanding.members.find(item => item.domain === 'first.example')!, second = outstanding.members.find(item => item.domain === 'second.example')!;
  assert.deepEqual(first.changes.map(change => [change.field, change.before, change.steps.map(step => step.value)]), [['hasMx', false, [true, false]]]);
  assert.equal(outstandingForReview(second, null), null, 'the reviewed change does not return');
  const reason = entry.domainMetadata.find(item => item.domain === 'first.example')!.contexts[0]!;
  const read = reviewWatchConditions(reason, conditionEvidence(entry)('first.example'), outstandingForReview(first, null), null);
  assert.deepEqual(read.map(item => [item.condition.id, item.state, item.waiting]), [['registrar', 'holds', false], ['no_mail', 'holds', true]]);
});

test('the preview and later checks agree on repeatable sequences, and the preview says what it cannot show', () => {
  type Step = Record<string, unknown> & { scanDepth: string };
  const parked: readonly WatchConditionId[] = ['no_mail', 'parked', 'no_password', 'registrar'];
  const launch = { activityStatus: 'active', pageTitle: 'Welcome' };
  const sequences: Record<string, { steps: Step[]; prompts: string[]; others: string[]; queue: boolean; limits?: RegExp }> = {
    'quiet checks': { steps: [row(1), row(2), row(3)], prompts: [], others: [], queue: false },
    'benign launch': { steps: [row(1), row(2, launch), row(3, launch)], prompts: ['Website still parked'], others: ['Page title'], queue: true },
    'routine renewal': { steps: [row(1), row(2, { expiryDate: '2028-01-01' }), row(3, { expiryDate: '2028-01-01' })], prompts: [], others: ['Expiry date'], queue: true },
    'relevant change outside the conditions': { steps: [row(1), row(2, { nameservers: ['ns1.other.example'] })], prompts: [], others: ['Nameservers'], queue: true },
    'brief change': { steps: [row(1, { hasMx: true }), row(2), row(3)], prompts: ['No mail server (MX)'], others: [], queue: true },
    'source switch': { steps: [row(1, { registrationSource: 'whois', registrarName: 'EXAMPLE REGISTRAR PTY LTD' }), row(2)], prompts: [], others: [], queue: false },
    'partial capture': { steps: [partial(1), partial(2)], prompts: [], others: [], queue: false },
    'failed check': { steps: [failed(1), row(2)], prompts: [], others: [], queue: false, limits: /1 check had at least one domain without a conclusive registration answer/u },
    'Fast checks only': { steps: [fast(1), fast(2)], prompts: [], others: [], queue: false, limits: /2 checks were Fast checks and could not test website or mail/u },
  };
  for (const [label, { steps, prompts, others, queue, limits }] of Object.entries(sequences)) {
    const watched = watch(append({}, row(0), 0), parked, 0);
    let lists = watched;
    for (const step of steps) lists = append(lists, step, Date.parse(String(step.observedAt)) / 3_600_000 - START / 3_600_000);
    const preview = previewWatchConditions(lists.Review!, A, parked);
    assert.deepEqual(preview.prompts.map(item => item.label), prompts, label);
    assert.deepEqual(preview.others.map(item => item.label), others, label);
    // The same conditions, saved before those checks, would have asked for the same reviews.
    assert.deepEqual(results(lists).filter(item => item.waiting).map(item => item.label).sort(), [...prompts].sort(), label);
    // The conditions add a reason. The review queue lists every recorded change with or without them.
    const plain = { Review: { ...lists.Review!, domainMetadata: [] } };
    assert.deepEqual([listed(lists, 9).length > 0, listed(plain, 9).length > 0], [queue, queue], label);
    if (limits) assert.ok(preview.limits.some(text => limits.test(text)), label);
    // A reason with a date returns on that date whatever happened, and says nothing about these changes before it.
    const dated = watch(append({}, row(0), 0), [], 0, at(200));
    assert.deepEqual([listed(dated, 199).length, listed(dated, 200).length], [0, 1], label);
  }
});

test('the preview uses only saved changes and marks a return', () => {
  let lists = append({}, row(0), 0);
  for (let check = 1; check <= 30; check++) lists = append(lists, row(check, check === 5 ? { hasMx: true } : {}), check);
  const ids: readonly WatchConditionId[] = ['no_mail'];
  const [prompt] = previewWatchConditions(lists.Review!, A, ids).prompts;
  assert.deepEqual([prompt!.at, prompt!.returned, prompt!.returnedAt], [at(5), true, at(6)], 'an unreviewed change is older than the history and still counts');
  // Once it is reviewed and the history has moved on, the preview does not claim that nothing happened.
  let later = reviewed(lists, 30);
  later = append(append(later, row(31, { pageTitle: 'Other' }), 31), row(32, { pageTitle: 'Other' }), 32);
  const preview = previewWatchConditions(later.Review!, A, ids);
  assert.deepEqual(preview.prompts, []);
  assert.match(preview.limits[0]!, /last 12 checks.*Earlier reviewed changes are not kept/u);
  // Six changes between two kept values leave a gap that is counted instead of guessed.
  let busy = append({}, row(0), 0);
  for (let check = 1; check <= 9; check++) busy = append(busy, row(check, { hasMx: check % 2 === 1 }), check);
  for (let check = 10; check <= 30; check++) busy = append(busy, row(check, { hasMx: true }), check);
  assert.ok(previewWatchConditions(busy.Review!, A, ids).limits.some(text => /kept without every value/u.test(text)));
});
