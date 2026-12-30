import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  BULK_LOOKUP_DEFAULT_RETRY_DELAY_MS,
  BULK_LOOKUP_MAX_RETRY_DELAY_MS,
  bulkLookupRetryDelayMs,
  fetchCompactBulkLookup,
} from '../frontend/src/lib/analysis/bulk-lookup-controller.ts';
import { buildBulkDomainComparison, buildBulkDomainComparisonExport } from '../frontend/src/lib/analysis/bulk-domain-comparison.ts';
import { BULK_REVIEW_STALE_AFTER_DAYS, buildBulkRetryPlan } from '../frontend/src/lib/analysis/bulk-retry-plan.ts';
import { fromBulkSessionResult, toBulkSessionResult, type ScanResult } from '../frontend/src/lib/analysis/bulk-result-model.ts';
import { normalizeBulkScanResult } from '../frontend/src/lib/analysis/bulk-scan-normalizer.ts';
import { bulkCaseInput } from '../frontend/src/lib/controllers/bulk-case-actions.ts';
import { classifyQuery } from '../lib/classify.mts';
import { createLookupHttpResponse } from '../lib/lookup-response-contract.mts';
import { BrowserLocalDataProvider } from '../frontend/src/lib/browser-local-data.ts';
import { BulkMonitorActions } from '../frontend/src/lib/controllers/bulk-monitor-actions.ts';
import { previewWatchlistUpdate, saveReviewedWatchlistUpdate, saveSingleDomainWatchlist } from '../frontend/src/lib/watchlists.ts';
import { createScheduledWatchlist } from '../packages/monitoring/scheduled-monitor-model.mts';
import { projectWatchlistReviews } from '../packages/monitoring/watchlist-context-review.mts';
import { conditionEvidence, confirmableWatchConditions, reviewWatchCondition } from '../packages/workspace/watch-condition-review.mts';
import { watchlistOutstanding } from '../packages/workspace/watchlist-history.mts';
import { verifyOfflineArtifact } from '../cli/artifact-verify.mts';
import { buildComparisonLedgerDetails, buildComparisonLedgerIndex } from '../frontend/src/lib/analysis/comparison-ledger.ts';
import { createCase } from '../packages/cases/case-model.mts';
import { suppliedObservationTime } from '../packages/evidence/observation.mts';
import { buildManagedIndicatorRevision } from '../packages/interchange/managed-indicator-set.mts';
import { buildMispIndicatorExport } from '../packages/interchange/misp-indicator-export.mts';
import { buildStixIndicatorExport } from '../packages/interchange/stix-indicator-export.mts';
import { buildBulkReviewManifest } from '../packages/investigation/bulk-review-export.mts';
import { normalizeBulkSessionResult } from '../packages/workspace/bulk-session-model.mts';
import {
  applyReviewedWatchlistUpdate, buildWatchlistExport, mergeWatchlistStores, normalizeWatchlistStore, planWatchlistUpdate, serializeWatchlistStore,
} from '../packages/workspace/watchlist-store.mts';

function compactResponse(domain = 'example.test') {
  return {
    query: domain,
    type: 'domain',
    inputHostname: domain,
    registrableDomain: domain,
    isSubdomain: false,
    availability: {
      applicable: true,
      domain,
      state: 'registered',
      confidence: 'high',
    },
    diagnostics: {
      version: 7,
      rdap: { status: 'success' },
      whois: { status: 'skipped' },
      availability: { status: 'complete' },
    },
  };
}

function response(
  body: unknown,
  status = 200,
  headers: HeadersInit = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('Bulk lookup request controller', () => {
  it('guards direct transport even when called outside the normal queue', async () => {
    const calls: string[] = [];
    const fetch = async (url: string) => {
      calls.push(url);
      return response(compactResponse());
    };
    for (const url of ['https://192.0.2.1/', 'https://intranet/', 'https://synthetic@example.test/', 'ftp://example.test/']) {
      await assert.rejects(fetchCompactBulkLookup(url + 'restricted?q=value#fragment', 'fast',
        new AbortController().signal, { fetch }), /valid Bulk target/u);
    }
    assert.deepEqual(calls, []);
    await fetchCompactBulkLookup('https://portal.example.test:8443/restricted?q=value#fragment', 'fast',
      new AbortController().signal, { fetch });
    assert.deepEqual(calls, ['/api/lookup?q=example.test&fast=1&compact=1']);
  });

  it('builds the compact request and validates the response contract', async () => {
    const calls: string[] = [];
    const result = await fetchCompactBulkLookup(
      'portal.example.test',
      'deep',
      new AbortController().signal,
      {
        fetch: async (url) => {
          calls.push(url);
          return response({
            ...compactResponse(),
            query: 'portal.example.test',
            inputHostname: 'portal.example.test',
            registrableDomain: 'example.test',
            isSubdomain: true,
          });
        },
      },
    );

    assert.deepEqual(calls, [
      '/api/lookup?q=portal.example.test&fast=0&compact=1',
    ]);
    assert.equal(result.availability.domain, 'example.test');
  });

  it('retries bounded rate limits and accepts an eventual result', async () => {
    const queue = [
      new Response('<h1>Rate limited by proxy</h1>', {
        status: 429,
        headers: { 'content-type': 'text/html', 'Retry-After': '4' },
      }),
      response({ error: 'Still busy' }, 429, { 'Retry-After': '60' }),
      response(compactResponse()),
    ];
    const waits: number[] = [];
    const result = await fetchCompactBulkLookup(
      'example.test',
      'fast',
      new AbortController().signal,
      {
        fetch: async () => queue.shift() ?? response(compactResponse()),
        wait: async (delayMs) => { waits.push(delayMs); },
      },
    );

    assert.equal(result.availability.state, 'registered');
    assert.deepEqual(waits, [4_000, BULK_LOOKUP_MAX_RETRY_DELAY_MS]);
  });

  it('surfaces bounded HTTP and contract errors', async () => {
    await assert.rejects(
      fetchCompactBulkLookup(
        'example.test',
        'fast',
        new AbortController().signal,
        { fetch: async () => response({ error: 'Unavailable' }, 503) },
      ),
      /Unavailable/u,
    );
    await assert.rejects(
      fetchCompactBulkLookup(
        'example.test',
        'fast',
        new AbortController().signal,
        { fetch: async () => response({ availability: {} }) },
      ),
      /invalid response/u,
    );
  });

  it('rejects duplicate compact-response keys before parsing can collapse them', async () => {
    const raw = JSON.stringify(compactResponse()).replace(
      '"type":"domain"',
      '"type":"domain","type":"domain"',
    );
    await assert.rejects(
      fetchCompactBulkLookup(
        'example.test',
        'fast',
        new AbortController().signal,
        { fetch: async () => new Response(raw, { headers: { 'content-type': 'application/json' } }) },
      ),
      /bounded JSON structure contract/u,
    );
  });

  it('normalizes numeric, date, absent, and excessive retry hints', () => {
    const now = Date.parse('2026-01-01T00:00:00.000Z');
    assert.equal(bulkLookupRetryDelayMs('1.25', now), 1_250);
    assert.equal(bulkLookupRetryDelayMs('Thu, 01 Jan 2026 00:00:03 GMT', now), 3_000);
    assert.equal(bulkLookupRetryDelayMs(null, now), BULK_LOOKUP_DEFAULT_RETRY_DELAY_MS);
    assert.equal(bulkLookupRetryDelayMs('999999', now), BULK_LOOKUP_MAX_RETRY_DELAY_MS);
    assert.equal(bulkLookupRetryDelayMs('invalid', now), BULK_LOOKUP_DEFAULT_RETRY_DELAY_MS);
  });
});

describe('Live Bulk check times', () => {
  const [T1, T2, T3, T4] = ['15', '16', '17', '18'].map(day => `2026-07-${day}T08:00:00.000Z`) as [string, string, string, string];
  type Overrides = Readonly<{ availability?: object; diagnostics?: object; [key: string]: unknown }>;
  const answer = (domain: string, registrar: string, { availability, diagnostics, ...top }: Overrides = {}) => {
    const base = compactResponse(domain);
    return createLookupHttpResponse(domain, classifyQuery(domain), {
      availability: { ...base.availability, registrar: { name: registrar }, nameservers: ['ns1.example.net'], source: 'rdap', ...availability },
      diagnostics: { ...base.diagnostics, ...diagnostics },
      ...top,
    });
  };
  const receive = (body: unknown, receivedAt: string, domain = 'a.example') => fetchCompactBulkLookup(
    domain, 'fast', new AbortController().signal, { fetch: async () => response(body), now: () => Date.parse(receivedAt) });
  const normalize = (body: Awaited<ReturnType<typeof receive>>, domain = 'a.example') =>
    normalizeBulkScanResult(body, { targetDomain: domain, mode: 'fast', profile: null, candidate: null });
  const live = async (domain: string, registrar: string, receivedAt: string, overrides?: Overrides) =>
    normalize(await receive(answer(domain, registrar, overrides), receivedAt, domain), domain);
  const reopen = (row: ScanResult) => fromBulkSessionResult(normalizeBulkSessionResult(JSON.parse(JSON.stringify(toBulkSessionResult(row))))!);
  type Store = Parameters<typeof planWatchlistUpdate>[0];
  const save = (current: Store, rows: readonly ScanResult[]) => {
    const input = rows.map(row => ({ ...row.saved, sourceCoverage: row.sourceCoverage }));
    const { watchlists, changes } = applyReviewedWatchlistUpdate(current, planWatchlistUpdate(current, 'Review', input, 'fast', 'merge'));
    // Read back what an export and a reload would keep.
    return { changes, watchlists: mergeWatchlistStores({}, JSON.parse(JSON.stringify(buildWatchlistExport(watchlists, T4)))).watchlists };
  };

  it('uses the receipt of the final response only when that response gives no overall time', async () => {
    let clock = Date.parse(T1);
    const queue = [response({ error: 'Busy' }, 429, { 'Retry-After': '1' }), response(answer('a.example', 'First'))];
    const retried = await fetchCompactBulkLookup('a.example', 'fast', new AbortController().signal, {
      fetch: async () => queue.shift()!, wait: async () => { clock = Date.parse(T2); }, now: () => clock,
    });
    assert.equal(normalize(retried).saved.observedAt, T2);
    assert.equal(normalize(retried).saved.observedAtBasis, 'receipt');

    for (const [observedAt, expected] of [
      [T1, T1], [null, null], ['', null], ['not recorded', null], ['2026-07-15T08:00:00', null],
    ] as const) {
      const row = normalize(await receive({ ...answer('a.example', 'First'), observedAt }, T3));
      assert.equal(row.saved.observedAt, expected, String(observedAt));
      assert.equal(row.saved.observedAtBasis, undefined, String(observedAt));
    }
    // A response cannot supply its own receipt time, and a source's time does not become the time of the row.
    const supplied = normalize(await receive({ ...answer('a.example', 'First', { diagnostics: { rdap: { status: 'success', fetchedAt: T1 } } }), receivedAt: T1 }, T3));
    assert.equal(supplied.saved.observedAt, T3);
    assert.equal(supplied.sourceCoverage.find(item => item.source === 'rdap')?.observedAt, T1);
    const { isSubdomain: _scope, ...unavailable } = answer('a.example', 'First');
    assert.equal(normalize(await receive({ ...unavailable, observedAt: null, receivedAt: T1 }, T3)).saved.observedAt, null);
  });

  it('carries each row time through a saved session into Monitor, where a rescan can update a dated member', async () => {
    for (const form of [(row: ScanResult) => row, reopen]) {
      const first = form(await live('a.example', 'First', T1)), other = form(await live('b.example', 'First', T2));
      const { watchlists } = save({}, [first, other]);
      assert.deepEqual(watchlists.Review!.results.map(row => [row.domain, row.observedAt]), [['a.example', T1], ['b.example', T2]]);

      const updated = save(watchlists, [form(await live('a.example', 'Second', T3))]);
      assert.deepEqual(updated.changes.map(change => [change.domain, change.field, change.before, change.after]), [['a.example', 'registrarName', 'First', 'Second']]);
      assert.deepEqual(updated.watchlists.Review!.results.map(row => row.observedAt), [T3, T2]);
      // Reopening the first scan later does not make it newer.
      assert.throws(() => save(updated.watchlists, [reopen(first)]), /newer check/u);

      const undated = await live('a.example', 'Third', T4, { observedAt: null });
      assert.equal(form(undated).saved.observedAt, null);
      assert.throws(() => save(updated.watchlists, [form(undated)]), /observation time is unavailable/u);
      const rescanned = save(updated.watchlists, [form(await live('a.example', 'Third', T4))]);
      assert.deepEqual(rescanned.changes.map(change => [change.before, change.after]), [['Second', 'Third']]);
    }
  });

  it('saves a receipt to Monitor for ordering only, and never as an observation or a confirmation', async t => {
    const ready = { sourceState: 'ready', activeProfileId: null, profileUpdatedAt: null, limitation: '' } as const;
    const covered = { availability: { observedAt: T1 }, diagnostics: { rdap: { status: 'success', fetchedAt: T1 }, availability: { status: 'complete' } } };
    const form = async (domain: string, registrar: string, received: string, supplied: string | null) => {
      const found = await live(domain, registrar, received, { ...covered, ...(supplied ? { observedAt: supplied } : {}) });
      return { ...found, saved: { ...found.saved, profileContext: ready } };
    };
    // Only the database is replaced. The Bulk action, both browser save functions and the stored format are the real ones.
    let lists: Store = {};
    for (const [name, value] of Object.entries({ indexedDB: { open: () => assert.fail('No real database is opened.') }, localStorage: { getItem: () => null, setItem: () => assert.fail('No legacy write is expected.') } })) {
      const previous = Object.getOwnPropertyDescriptor(globalThis, name);
      Object.defineProperty(globalThis, name, { configurable: true, value });
      t.after(() => { if (previous) Object.defineProperty(globalThis, name, previous); else Reflect.deleteProperty(globalThis, name); });
    }
    t.mock.method(BrowserLocalDataProvider.prototype, 'initialize', async () => ({ state: 'ready', migratedCollections: [] }));
    t.mock.method(BrowserLocalDataProvider.prototype, 'read', async () => structuredClone(lists));
    t.mock.method(BrowserLocalDataProvider.prototype, 'update', async (_definition: unknown, update: (current: Store) => Promise<{ document: Store; result: unknown }>) => {
      const { document, result } = await update(structuredClone(lists));
      lists = normalizeWatchlistStore(JSON.parse(serializeWatchlistStore(document))).watchlists;
      return result;
    });
    const inbox = (lists: Store, now: string) => projectWatchlistReviews(lists, now).rows.map(item => item.item);
    for (const scope of ['row', 'selected', 'all'] as const) for (const supplied of [false, true]) {
      const label = `${scope} ${supplied ? 'with' : 'without'} an observation time`;
      const actions = new BulkMonitorActions({ previewSnapshot: previewWatchlistUpdate, saveSnapshot: saveReviewedWatchlistUpdate, saveSingle: saveSingleDomainWatchlist });
      lists = {};
      const put = async (registrar: string, received: string) => {
        const rows = await Promise.all((scope === 'row' ? ['a.example'] : ['a.example', 'b.example']).map(domain =>
          form(domain, domain === 'a.example' ? registrar : 'First', received, supplied ? received : null)));
        const submitted = await actions.submit({ rows, name: 'Review', mode: 'fast', profileReady: true, scope });
        return scope === 'row' ? submitted : actions.confirm();
      };
      await put('First', T1);
      await put('Second', T2);
      const saved = () => lists.Review!.results.find(item => item.domain === 'a.example')!;
      assert.deepEqual([saved().registrarName, saved().observedAt, saved().observedAtBasis], ['Second', T2, supplied ? undefined : 'receipt'], label);
      const [found] = inbox(lists, T4);
      assert.ok(found, label);
      const step = watchlistOutstanding(lists.Review!).members[0]!.changes[0]!.steps[0]!;
      assert.deepEqual([step.at, step.recordedBy], supplied ? [T2, undefined] : [null, T2], label);
      assert.equal(lists.Review!.history.at(-1)!.changes[0]!.observedAt, supplied ? T2 : null, label);
      assert.deepEqual([found.observedAt, found.completeness, found.age === 'unknown'], supplied ? [T2, 'complete', false] : ['', 'partial', true], label);

      // A later answer with the same value confirms it only when the answer says when it was observed.
      await put('Second', T3);
      const [later] = inbox(lists, T4);
      assert.equal(/Still the same/u.test(later!.detail), supplied, label);
      assert.equal(/could not confirm/u.test(later!.detail), !supplied, label);
      const evidence = conditionEvidence(lists.Review!)('a.example');
      assert.equal(confirmableWatchConditions(evidence).some(item => item.condition), supplied, `${label}: a watch condition needs an observation time`);
      const same = { id: 'registrar', confirmedAt: T1, source: 'rdap', value: 'Second' } as const;
      assert.equal(reviewWatchCondition(same, evidence, null).state, supplied ? 'holds' : 'unchecked', label);
      assert.equal(reviewWatchCondition({ ...same, value: 'First' }, evidence, null).state, supplied ? 'broken' : 'unchecked', `${label}: only a dated answer shows that a value changed`);

      // The receipt still orders the checks, so a reopened older answer cannot replace this one.
      const before = JSON.stringify(lists);
      const old = await put('First', T1);
      assert.match(old!.status, /newer check/u, label);
      assert.equal(JSON.stringify(lists), before, label);
      // Copies keep the marker, and a list format without it cannot carry it.
      const file = JSON.parse(JSON.stringify(buildWatchlistExport(lists, T4)));
      assert.deepEqual(mergeWatchlistStores({}, file).watchlists.Review!.results, lists.Review!.results, label);
      if (!supplied) assert.throws(() => mergeWatchlistStores({}, { ...file, version: 7, watchlists: { Review: { results: lists.Review!.results } } }), /receipt time requires Watchlist schema 8/u, label);
      const hosted = createScheduledWatchlist({ name: 'Review', entry: lists.Review!, now: T4 }).entry.results.find(item => item.domain === 'a.example')!;
      assert.deepEqual([hosted.observedAt, hosted.observedAtBasis], [supplied ? T3 : undefined, undefined], `${label}: a receipt time stays in this workspace`);

      // An earlier version stored the same answer without the marker. Either copy still counts as a receipt.
      const unmarked = structuredClone(lists);
      for (const row of unmarked.Review!.results) delete row.observedAtBasis;
      const imported = buildWatchlistExport({ Review: { ...unmarked.Review!, updatedAt: T4 } }, T4);
      const marks = (value: Store) => value.Review!.results.map(row => row.observedAtBasis);
      assert.deepEqual(marks(mergeWatchlistStores(lists, imported).watchlists), marks(lists), `${label}: import`);
      lists = unmarked;
      await put('Second', T3);
      assert.deepEqual(marks(lists), lists.Review!.results.map(() => supplied ? undefined : 'receipt'), `${label}: saved again`);
    }
  });

  async function checkIndicatorTimes(candidate: { domain: string }, expected: string | null) {
    const misp = JSON.parse(buildMispIndicatorExport([candidate], { generatedAt: T4 }).content).Event.Attribute[0];
    assert.deepEqual([misp.first_seen ?? null, misp.last_seen ?? null], [expected, expected]);
    const stix = JSON.parse(buildStixIndicatorExport([candidate], { generatedAt: T4 }).content).objects as Array<Record<string, unknown>>;
    assert.deepEqual(stix.filter(item => item.type === 'observed-data').map(item => item.first_observed), expected ? [expected] : []);
    const { manifest } = await buildManagedIndicatorRevision({ name: 'Reviewed', basis: 'Reviewed fixture', rows: [candidate], selectedDomains: [candidate.domain], expiresAt: '2026-08-18T08:00:00.000Z' }, T4);
    assert.equal(manifest.entries[0]!.observation.observedAt, expected);
  }

  it('presents a receipt as an observation nowhere outside this session, and keeps every supplied time', async () => {
    const view: Parameters<typeof buildBulkReviewManifest>[0]['view'] = { primaryFilter: 'all', mutationFilter: '', signalFilters: [], sourceFilter: '', lifecycleFilter: '', ageFilter: '', mailFilter: '',
      registrarFilter: '', caseDispositionFilter: '', reviewStateFilter: '', groupBy: '', sortKey: 'risk', sortDirection: -1 };
    const ready = { sourceState: 'ready', activeProfileId: null, profileUpdatedAt: null, limitation: '' } as const;
    const session = (id: string, row: ScanResult, startedAt: string, completedAt: string) => ({ id, name: id, mode: 'fast', state: 'complete', inputDigest: `sha256:${'1'.repeat(64)}`,
      domains: [row.domain], results: [toBulkSessionResult(row)], startedAt, updatedAt: completedAt, completedAt,
      profileContext: ready });
    const scored = (row: ScanResult, risk: number): ScanResult => ({ ...row, risk, opportunity: risk, saved: { ...row.saved, riskScore: risk, riskModelVersion: 1, profileContext: ready } });
    const sourced = { availability: { observedAt: T1 }, diagnostics: { rdap: { status: 'success', fetchedAt: T1 } } };
    for (const form of [(row: ScanResult) => row, reopen]) for (const [overrides, expected] of [[sourced, null], [{ ...sourced, observedAt: T2 }, T2]] as const) {
      const row = form(scored(await live('a.example', 'First', T3, overrides), 85));
      // The session itself still records when the response arrived, and that it is only a receipt.
      assert.deepEqual([row.saved.observedAt, row.saved.observedAtBasis], expected ? [expected, undefined] : [T3, 'receipt']);

      const { document, content } = await buildBulkReviewManifest({ rows: [toBulkSessionResult(row)], reviewStates: [], view, lookupProfile: 'fast', observedAt: T3, generatedAt: T4 });
      assert.deepEqual([document.rows[0]!.observedAt, document.observedAt, document.generatedAt], [expected, T3, T4]);
      assert.equal(document.rows[0]!.sourceCoverage.find(item => item.source === 'rdap')?.observedAt, T1);
      assert.equal((await verifyOfflineArtifact(content)).checks.contentIntegrity, 'verified');

      const sessions = [session('first', row, T1, T3), session('last', form(scored(await live('a.example', 'First', T4, { ...overrides, availability: { state: 'available', observedAt: T1 }, ...(expected ? { observedAt: T3 } : {}) }), 90)), T3, T4)];
      const input = { bulkSessions: sessions, bulkPairs: [{ earlierSessionId: 'first', laterSessionId: 'last' }] };
      const { rows } = buildComparisonLedgerDetails(input, { itemIds: buildComparisonLedgerIndex(input).items.map(item => item.id) });
      const times = (field: string) => { const found = rows.find(item => item.field === field)!; return [found.earlier.observedAt, found.later.observedAt, found.earlier.retainedAt]; };
      for (const field of ['Risk score', 'Opportunity score']) assert.deepEqual(times(field), [expected, expected && T3, T3], field);
      assert.deepEqual(times('Availability'), [T1, T1, T3], 'a source keeps its own time');

      const candidate = { ...row, analystDisposition: 'suspicious' };
      await checkIndicatorTimes(candidate, expected);
    }
  });

  it('withholds an unknown clock basis through Bulk, Monitor and their handoffs without discarding source times', async () => {
    const scan = await live('a.example', 'First', T3, { diagnostics: { rdap: { status: 'success', fetchedAt: T1 } } });
    const result = toBulkSessionResult(scan);
    const original = save({}, [scan]).watchlists;
    const entry = original.Review!;
    for (const observedAtBasis of ['server', false, null]) {
      const raw = { ...result, observedAtBasis };
      assert.equal(suppliedObservationTime(raw), null);
      const reopened = fromBulkSessionResult(normalizeBulkSessionResult(raw)!);
      assert.equal(reopened.saved.observedAt, null);
      assert.equal(reopened.sourceCoverage.find(item => item.source === 'rdap')?.observedAt, T1);
      assert.equal(buildBulkRetryPlan([raw], 'fast', Date.parse(T4)).freshness.unknown, 1);
      assert.equal(save({}, [reopened]).watchlists.Review!.results[0]!.observedAt, undefined);
      assert.throws(() => save(original, [reopened]), /observation time is unavailable/u);

      const copy = { ...entry, results: [{ ...entry.results[0], observedAtBasis }] };
      const file = { ...buildWatchlistExport(original, T4), watchlists: { Review: copy } };
      const imported = mergeWatchlistStores({}, file).watchlists.Review!;
      assert.equal(imported.results[0]!.observedAt, undefined);
      assert.equal(imported.results[0]!.registrarName, 'First');
      assert.equal(createScheduledWatchlist({ name: 'Review', entry: imported, now: T4 }).entry.results[0]!.observedAt, undefined);
    }
  });

  it('only dates indicator exports when flat and nested copies of the check agree', async () => {
    const found = await live('a.example', 'First', T3, { observedAt: T2 });
    const candidate = { ...found, risk: 85, analystDisposition: 'suspicious' };
    const observation = { observedAt: T2 };
    await checkIndicatorTimes({ ...candidate, ...observation }, T2);
    for (const other of [{ ...observation, observedAtBasis: 'other' }, { ...observation, observedAtBasis: 'receipt' }, { observedAt: T1 }]) {
      for (const [outer, inner] of [[observation, other], [other, observation]] as const) {
        const mixed = { ...candidate, ...outer, saved: { ...candidate.saved, ...inner } };
        await checkIndicatorTimes(mixed, null);
      }
    }
  });

  it('ages a receipt as a local check when planning a retry, without dating the evidence', async () => {
    const day = 24 * 60 * 60 * 1000, received = Date.parse(T1);
    const row = toBulkSessionResult(reopen(await live('a.example', 'First', T1)));
    const plan = (value: typeof row, now: number) => buildBulkRetryPlan([value], 'fast', now);
    assert.deepEqual(plan(row, received + (BULK_REVIEW_STALE_AFTER_DAYS - 1) * day).freshness, { current: 1, stale: 0, unknown: 0 });
    const stale = plan(row, received + BULK_REVIEW_STALE_AFTER_DAYS * day);
    assert.deepEqual([stale.freshness, stale.rows.map(item => item.reasons.includes('stale'))], [{ current: 0, stale: 1, unknown: 0 }, [true]]);
    assert.match(stale.limitations.join(' '), /local check, not of an upstream/u);
    assert.deepEqual(plan({ ...row, observedAt: null }, received).freshness, { current: 0, stale: 0, unknown: 1 });
  });

  it('does not turn two matching receipt times into one shared observation time', async () => {
    const received = async (domain: string) => toBulkSessionResult(reopen(await live(domain, 'First', T1)));
    const supplied = async (domain: string) => toBulkSessionResult(reopen(await live(domain, 'First', T2, { observedAt: T1 })));
    for (const [left, right, expected] of [
      [await received('a.example'), await received('b.example'), [null, null]],
      [await received('a.example'), await supplied('b.example'), [null, T1]],
      [await supplied('a.example'), await supplied('b.example'), [T1, T1]],
    ] as const) {
      assert.deepEqual([left.observedAt, right.observedAt], [T1, T1], 'the times alone cannot tell these cases apart');
      const times = [left, right].map(suppliedObservationTime);
      assert.deepEqual(times, expected);
      const shared = times[0] === times[1] ? times[0]! : null;
      const { document } = await buildBulkDomainComparisonExport(buildBulkDomainComparison(left, right, shared, { now: Date.parse(T1) }), T4);
      assert.deepEqual([document.comparison.observedAt, document.comparison.freshness.state], shared ? [T1, 'current'] : [null, 'unknown']);
    }
  });

  it('changes no score, registration date, source state or Case time, even when this device runs behind the source', async () => {
    const body = answer('a.example', 'First', {
      availability: { createdDate: '2026-07-15T09:00:00.000Z', expiryDate: '2027-07-15T09:00:00.000Z' },
      diagnostics: { rdap: { status: 'success', fetchedAt: T2 } },
    });
    const dated = normalize(await receive(body, T1));
    const { receivedAt: _receipt, ...unstamped } = await receive(body, T1);
    const undated = normalize(unstamped as Awaited<ReturnType<typeof receive>>);
    assert.equal(undated.saved.observedAt, null);
    assert.ok(dated.registrationCreation && dated.saved.createdDate);
    const { observedAtBasis: _basis, ...saved } = dated.saved;
    assert.deepEqual({ ...dated, saved: { ...saved, observedAt: null } }, undated);

    const history = (row: ScanResult) => createCase(bulkCaseInput(row), T4).evidenceHistory.map(item => item.capturedAt);
    const unanswered = await live('a.example', 'First', T3);
    for (const form of [(row: ScanResult) => row, reopen]) {
      assert.deepEqual(history(form(dated)), [T2]);
      assert.deepEqual(history(form(unanswered)), []);
    }
  });
});
