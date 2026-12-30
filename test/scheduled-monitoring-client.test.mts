import assert from 'node:assert/strict';
import test from 'node:test';
import { planHostedWatchlistReplacement } from '../packages/monitoring/scheduled-watchlist-replacement.mts';
import { SCHEDULED_MONITOR_VERSION_MISMATCH_MESSAGE } from '../packages/monitoring/scheduled-monitor-command.mts';
import {
  fetchScheduledMonitoring,
  mutateScheduledMonitoring,
  normalizeScheduledMonitoringResponse,
  scheduledMutationResult,
  SCHEDULED_MONITOR_VERSION_MISMATCH,
  ScheduledMonitoringRequestError,
} from '../frontend/src/lib/scheduled-monitoring.ts';

const NOW = '2026-07-16T12:00:00.000Z';
// The version of the public form. The stored state has its own.
const PROTOCOL_VERSION = 2;

function required<T>(value: T | null | undefined): T {
  assert.ok(value);
  return value;
}

function entry(domain = 'alpha.invalid') {
  return {
    updatedAt: NOW,
    results: [{
      domain,
      scanDepth: 'fast' as const,
      availability: 'registered',
      registrarName: null,
      nameservers: [],
      mutationTypes: [],
      riskModelVersion: null,
      riskScore: null,
      rawWhois: 'drop me',
    }],
    baseline: [],
    history: [],
    domainMetadata: [],
    privateField: 'drop me',
  };
}

function publicWatchlist(overrides: Record<string, unknown> = {}) {
  return {
    id: 'watchlist-00000001',
    name: 'Priority domains',
    enabled: true,
    intervalHours: 24,
    revision: 1,
    domainCount: 1,
    updatedAt: NOW,
    nextRunAt: NOW,
    lastRunAt: null,
    status: 'idle',
    lastError: null,
    prunedHistoryEvents: 0,
    entry: entry(),
    progress: null,
    lease: { secret: true },
    // Only a host makes these, so a page that expects one form of them fails here.
    contentToken: 'reviewed-copy/1',
    ...overrides,
  };
}

function responseFixture(overrides: Record<string, unknown> = {}) {
  return {
    state: {
      schema: 'whoisleuth.scheduled-monitor',
      version: PROTOCOL_VERSION,
      watchlists: [publicWatchlist()],
    },
    capacity: {
      version: 1,
      triggerIntervalMinutes: 5,
      lookupLimitPerInvocation: 2,
      theoreticalLookupsPerWeek: 4032,
      admittedLookupsPerWeek: 3024,
      projectedLookupsPerWeek: 7,
      remainingLookupsPerWeek: 3017,
      utilizationPercent: 0.23,
      reservePercent: 25,
    },
    ...overrides,
  };
}

test('normalizes public hosted state and discards unknown compact evidence and operational fields', () => {
  const result = normalizeScheduledMonitoringResponse(responseFixture());
  assert.ok(result);
  assert.equal(result.action, null);
  assert.equal(result.id, null);
  assert.equal(result.recovery, null);
  const watchlist = required(result.state.watchlists[0]);
  assert.equal(watchlist.entry.results[0]?.rawWhois, undefined);
  assert.equal(Object.hasOwn(watchlist.entry, 'privateField'), false);
  assert.equal(Object.hasOwn(watchlist, 'lease'), false);
  assert.equal(result.capacity.remainingLookupsPerWeek, 3017);
});

test('accepts only a count-only bounded recovery projection', () => {
  const categories = {
    invalidWatchlists: 1,
    duplicateIdentifiers: 2,
    duplicateNames: 0,
    truncatedInputs: 3,
    normalisedWatchlists: 0,
    invalidActiveRuns: 1,
    releasedMalformedLeases: 1,
    resetInconsistentStatuses: 0,
  };
  const result = normalizeScheduledMonitoringResponse(responseFixture({
    recovery: { version: 1, recoveredItems: 8, categories },
  }));
  assert.deepEqual(result?.recovery, { version: 1, recoveredItems: 8, categories });
  assert.doesNotMatch(JSON.stringify(result?.recovery), /target|watchlist name|lease token|ciphertext/u);

  for (const recovery of [
    { version: 1, recoveredItems: 7, categories },
    { version: 2, recoveredItems: 8, categories },
    { version: 1, recoveredItems: 8, categories: { ...categories, rawTarget: 'private.invalid' } },
    { version: 1, recoveredItems: 1, categories: { ...categories, invalidWatchlists: -1 } },
  ]) {
    assert.equal(normalizeScheduledMonitoringResponse(responseFixture({ recovery })), null);
  }
});

test('accepts a bounded mutation result and validates progress against membership', () => {
  const result = normalizeScheduledMonitoringResponse(responseFixture({
    action: 'updated',
    id: 'watchlist-00000001',
    state: {
      schema: 'whoisleuth.scheduled-monitor',
      version: PROTOCOL_VERSION,
      watchlists: [publicWatchlist({ status: 'running', progress: { completed: 0, total: 1 } })],
    },
  }));
  assert.ok(result);
  assert.equal(result.action, 'updated');
  assert.equal(result.id, 'watchlist-00000001');
  assert.deepEqual(required(result.state.watchlists[0]).progress, { completed: 0, total: 1 });

  assert.equal(normalizeScheduledMonitoringResponse(responseFixture({
    state: {
      schema: 'whoisleuth.scheduled-monitor',
      version: PROTOCOL_VERSION,
      watchlists: [publicWatchlist({ progress: { completed: 0, total: 2 } })],
    },
  })), null);
});

test('rejects future schemas, malformed records, count mismatches, and forged capacity math', () => {
  assert.equal(normalizeScheduledMonitoringResponse(null), null);
  assert.equal(normalizeScheduledMonitoringResponse(responseFixture({
    state: { schema: 'whoisleuth.scheduled-monitor', version: PROTOCOL_VERSION + 1, watchlists: [] },
  })), null);
  assert.equal(normalizeScheduledMonitoringResponse(responseFixture({
    state: {
      schema: 'whoisleuth.scheduled-monitor', version: PROTOCOL_VERSION,
      watchlists: [publicWatchlist({ domainCount: 2 })],
    },
  })), null);
  assert.equal(normalizeScheduledMonitoringResponse(responseFixture({
    capacity: { ...responseFixture().capacity, projectedLookupsPerWeek: 0 },
  })), null);
  assert.equal(normalizeScheduledMonitoringResponse(responseFixture({ action: 'forged' })), null);
  assert.equal(normalizeScheduledMonitoringResponse(responseFixture({ id: 'watchlist-00000001' })), null);
  assert.equal(normalizeScheduledMonitoringResponse(responseFixture({ action: 'updated' })), null);
  for (const field of ['updatedAt', 'nextRunAt', 'lastRunAt'] as const) {
    assert.equal(normalizeScheduledMonitoringResponse(responseFixture({
      state: {
        schema: 'whoisleuth.scheduled-monitor',
        version: PROTOCOL_VERSION,
        watchlists: [publicWatchlist({ [field]: '2026-07-16T12:00:00' })],
      },
    })), null);
  }
});

test('deduplicates bounded watchlists by id and case-insensitive name', () => {
  const result = normalizeScheduledMonitoringResponse(responseFixture({
    state: {
      schema: 'whoisleuth.scheduled-monitor',
      version: PROTOCOL_VERSION,
      watchlists: [
        publicWatchlist(),
        publicWatchlist({ id: 'watchlist-00000002' }),
        publicWatchlist({ id: 'watchlist-00000003', name: 'PRIORITY DOMAINS' }),
      ],
    },
  }));
  assert.ok(result);
  assert.equal(result.state.watchlists.length, 1);
});

test('GET and POST use the canonical same-origin no-store endpoint contract', async () => {
  const calls: Array<{ url: string; options: RequestInit }> = [];
  const fetcher: typeof fetch = async (input, options) => {
    const url = String(input);
    calls.push({ url, options: structuredClone(options || {}) });
    return new Response(JSON.stringify(responseFixture({
      ...(options?.method === 'POST' ? { action: 'created', id: 'watchlist-00000001' } : {}),
    })), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  await fetchScheduledMonitoring(fetcher);
  await mutateScheduledMonitoring({
    action: 'create', name: 'Priority domains', entry: entry(), intervalHours: 24,
  }, fetcher);

  const get = required(calls[0]);
  assert.equal(get.url, '/api/scheduled-monitor');
  assert.equal(get.options.credentials, 'same-origin');
  assert.equal(get.options.cache, 'no-store');
  assert.ok(get.options.signal, 'the bounded response reader must be able to abort the request');
  const post = required(calls[1]);
  assert.equal(post.url, '/api/scheduled-monitor');
  assert.equal(post.options.method, 'POST');
  assert.equal(post.options.credentials, 'same-origin');
  assert.equal(post.options.cache, 'no-store');
  assert.equal(new Headers(post.options.headers).get('Content-Type'), 'application/json');
  const postBody = post.options.body;
  assert.equal(typeof postBody, 'string');
  const envelope = JSON.parse(typeof postBody === 'string' ? postBody : '');
  assert.deepEqual([Object.keys(envelope).sort(), envelope.stateVersion], [['command', 'stateVersion'], PROTOCOL_VERSION]);
  const sent = envelope.command;
  assert.equal(sent.action, 'create'); assert.equal(sent.name, 'Priority domains'); assert.equal(sent.intervalHours, 24);
  assert.deepEqual(Object.keys(sent.entry).sort(), ['baseline', 'history', 'results', 'updatedAt']);
  assert.equal(sent.entry.results[0].domain, 'alpha.invalid');
  assert.equal(Object.hasOwn(sent.entry.results[0], 'rawWhois'), false);
  assert.equal(Object.hasOwn(sent.entry.results[0], 'hasExternalPasswordForm'), false);
  assert.equal(Object.hasOwn(sent.entry, 'domainMetadata'), false);
});

test('outbound hosted projection strips local review metadata and future unknown fields', async () => {
  const local = entry();
  Object.assign(local, { domainMetadata: [{ domain: 'alpha.invalid', contexts: [{ brandProfileId: 'example-brand', priority: 'p1', reason: 'Sensitive local rationale', changedAt: NOW, reviewDueAt: null }], candidate: null }], futureLocalField: 'private' });
  Object.assign(local.results[0]!, { hasExternalPasswordForm: true, futureLocalField: 'private' });
  let body = '';
  await mutateScheduledMonitoring({ action: 'create', name: 'Priority domains', entry: local, intervalHours: 24 }, async (_input, options) => {
    body = String(options?.body);
    return new Response(JSON.stringify(responseFixture({ action: 'created', id: 'watchlist-00000001' })), { headers: { 'Content-Type': 'application/json' } });
  });
  for (const field of ['domainMetadata', 'hasExternalPasswordForm', 'futureLocalField', 'Sensitive local rationale']) assert.equal(body.includes(field), false);
});

test('hosted creation and replacement admit every observed member or send nothing', async () => {
  const hosted = publicWatchlist({ entry: entry('item-100.example') });
  const sent: string[][] = [];
  const fetcher: typeof fetch = async (_input, options) => {
    const payload = JSON.parse(String(options?.body)).command;
    sent.push(payload.entry.results.map((row: { domain: string }) => row.domain));
    const created = payload.action === 'create';
    const list = publicWatchlist({ entry: payload.entry, domainCount: payload.entry.results.length,
      revision: created ? 1 : 2, contentToken: 'saved-copy/2' });
    const { state, capacity } = responseFixture();
    const projected = list.domainCount * 7;
    return Response.json({ action: created ? 'created' : 'updated', id: hosted.id, state: { ...state, watchlists: [list] },
      capacity: { ...capacity, projectedLookupsPerWeek: projected, remainingLookupsPerWeek: 3024 - projected,
        utilizationPercent: Number((projected / 3024 * 100).toFixed(2)) } });
  };
  for (const count of [99, 100, 101, 0]) {
    const domains = Array.from({ length: count }, (_, i) => `item-${i}.example`);
    const local = { ...entry(), results: domains.flatMap(domain => entry(domain).results),
      domainMetadata: [{ domain: 'candidate.example', candidate: null, contexts: [] }] };
    const review = () => planHostedWatchlistReplacement({ hosted, localEntry: local, now: NOW });
    const create = () => mutateScheduledMonitoring({ action: 'create', name: hosted.name, entry: local, intervalHours: 24 }, fetcher);
    const update = () => mutateScheduledMonitoring({ action: 'update', id: hosted.id, entry: local, expectedContent: hosted.contentToken }, fetcher);
    const before = sent.length;
    if (count === 0 || count > 100) {
      const error = count ? /limited to 100 domains/ : /candidate-only/;
      assert.throws(review, error);
      await assert.rejects(create(), error);
      await assert.rejects(update(), error);
      assert.equal(sent.length, before);
    } else {
      assert.deepEqual(review().entry.results.map(row => row.domain), domains);
      await create();
      await update();
      assert.deepEqual(sent.slice(before), [domains, domains]);
    }
  }
});

test('scheduled creation and replacement reject conflicting aliases and mixed valid/invalid rows before sending', async () => {
  const hosted = publicWatchlist();
  let requests = 0;
  const fetcher: typeof fetch = async () => { requests++; throw new Error('Unexpected request'); };
  const valid = required(entry('alpha.example').results[0]);
  for (const domain of ['HTTPS://ALPHA.EXAMPLE/path', 'invalid']) {
    const other = { ...valid, domain, availability: 'available' };
    for (const results of [[valid, other], [other, valid]]) {
      const local = { ...entry(), results };
      assert.throws(() => planHostedWatchlistReplacement({ hosted, localEntry: local, now: NOW }), /valid, distinct/);
      await assert.rejects(mutateScheduledMonitoring({ action: 'create', name: hosted.name, entry: local, intervalHours: 24 }, fetcher), /valid, distinct/);
      await assert.rejects(mutateScheduledMonitoring({ action: 'update', id: hosted.id, entry: local, expectedContent: hosted.contentToken }, fetcher), /valid, distinct/);
    }
  }
  assert.equal(requests, 0);
});

test('bounds server error text and rejects malformed successful responses', async () => {
  await assert.rejects(fetchScheduledMonitoring(async () => new Response(JSON.stringify({
    error: 'Expected management failure',
  }), { status: 409, headers: { 'content-type': 'application/json' } })), /Expected management failure/);
  await assert.rejects(fetchScheduledMonitoring(async () => new Response(JSON.stringify({
    error: `bad\n${'x'.repeat(500)}`,
  }), { status: 503 })), /Hosted monitoring request failed \(503\)/);
  await assert.rejects(fetchScheduledMonitoring(async () => new Response('{}', { status: 200 })), /invalid response/i);
});

test('a change is confirmed only by a reply that names its own action and list', async () => {
  const id = 'watchlist-00000001', other = 'watchlist-00000002';
  type Command = Parameters<typeof mutateScheduledMonitoring>[0];
  const cases: readonly (readonly [Command, readonly string[]])[] = [
    [{ action: 'create', name: 'Priority domains', entry: entry(), intervalHours: 24 }, ['created']],
    [{ action: 'update', id, enabled: true }, ['updated', 'unchanged']],
    [{ action: 'review', id, reviews: [{ domain: 'alpha.invalid', token: 'fixture' }] }, ['reviewed']],
    [{ action: 'delete', id, expectedContent: 'reviewed-copy/1' }, ['deleted']],
  ];
  let requests = 0;
  const send = (command: Command, result: Record<string, unknown>) => mutateScheduledMonitoring(command, async () => {
    requests += 1;
    return new Response(JSON.stringify(responseFixture(result)), { headers: { 'content-type': 'application/json' } });
  });
  const unconfirmed = (error: unknown) => {
    assert.ok(error instanceof ScheduledMonitoringRequestError);
    // No refusal code: the change may have been saved, so the page must not say that it was not.
    assert.deepEqual([error.code, error.otherVersion], [null, false]);
    assert.match(error.message, /without confirming.*refresh/iu);
    return true;
  };
  for (const [command, confirming] of cases) {
    for (const action of ['created', 'updated', 'unchanged', 'reviewed', 'deleted']) {
      const state = action === 'deleted'
        ? { ...responseFixture().state, watchlists: [publicWatchlist({ id: other })] }
        : responseFixture().state;
      if (confirming.includes(action)) assert.equal((await send(command, { action, id, state })).action, action);
      else await assert.rejects(send(command, { action, id }), unconfirmed, `${command.action} answered by ${action}`);
    }
    // A cached or replayed reading of the lists, and the result of a change to another list.
    await assert.rejects(send(command, {}), unconfirmed, command.action);
    await assert.rejects(send(command, { action: confirming[0], id: other }), unconfirmed, command.action);
  }
  await assert.rejects(send({ action: 'delete', id, expectedContent: 'reviewed-copy/1' }, { action: 'deleted', id }), unconfirmed);
  await assert.rejects(send({ action: 'update', id, enabled: false }, { action: 'unchanged', id }), unconfirmed);
  await assert.rejects(send({ action: 'create', name: 'Second list', entry: entry(), intervalHours: 24 }, { action: 'created', id }), unconfirmed);
  assert.equal(requests, cases.length * 7 + 3);
});

test('only the submitted hosted evidence confirms a creation or replacement, even with the same list and member count', async () => {
  const id = 'watchlist-00000001', expectedContent = 'reviewed-copy/1';
  const local = entry('changed.example');
  const create = { action: 'create', name: 'Priority domains', entry: local, intervalHours: 24 } as const;
  const replace = { action: 'update', id, entry: local, expectedContent } as const;
  const answer = (action: string, entry: typeof local, contentToken = 'next-copy/2'): typeof fetch =>
    async () => Response.json(responseFixture({ action, id, state: { ...responseFixture().state,
      watchlists: [publicWatchlist({ entry, contentToken, revision: action === 'created' ? 1 : 2 })] } }));
  const uncertain = (cause: unknown) => {
    assert.ok(cause instanceof ScheduledMonitoringRequestError);
    assert.equal(scheduledMutationResult({ cause }).outcome, 'unknown');
    return true;
  };
  const stale = entry('changed.example');
  stale.results[0]!.availability = 'available';
  const future = { ...local, results: [{ ...local.results[0]!, observedAt: '2026-07-18T12:00:00.000Z' }] };
  for (const [command, success] of [[create, 'created'], [replace, 'updated']] as const) {
    await assert.rejects(mutateScheduledMonitoring(command, answer(success, entry('prior.example'))), uncertain);
    await assert.rejects(mutateScheduledMonitoring(command, answer(success, stale)), uncertain);
    await assert.rejects(mutateScheduledMonitoring(command, answer(success, { ...local, updatedAt: '2026-07-15T12:00:00.000Z' })), uncertain);
    assert.equal((await mutateScheduledMonitoring(command, answer(success, local))).action, success);
    // A host drops an observation time later than its own admission time.
    assert.equal((await mutateScheduledMonitoring({ ...command, entry: future }, answer(success, local))).action, success);
  }
  await assert.rejects(mutateScheduledMonitoring(replace, answer('updated', local, expectedContent)), uncertain);
  await assert.rejects(mutateScheduledMonitoring(replace, answer('unchanged', local)), uncertain);
  const toggle = { action: 'update', id, enabled: true } as const;
  assert.equal((await mutateScheduledMonitoring(toggle, answer('unchanged', local, expectedContent))).action, 'unchanged');
});

test('local admission failures have no uncertain delivery, but a network TypeError remains unconfirmed', async () => {
  const change = (local: ReturnType<typeof entry>) => ({ action: 'create', name: 'Priority domains', intervalHours: 24, entry: local } as const);
  let sent = 0;
  const broken: typeof fetch = async () => { sent++; throw new TypeError('No response'); };
  const failure = (outcome: 'unknown' | 'rejected') => (cause: unknown) => {
    assert.equal(scheduledMutationResult({ cause }).outcome, outcome);
    return true;
  };
  const local = entry();
  for (const results of [[], Array.from({ length: 101 }, (_, i) => entry(`item-${i}.example`).results[0]!)]) {
    await assert.rejects(mutateScheduledMonitoring(change({ ...local, results }), broken), failure('rejected'));
  }
  assert.equal(sent, 0);
  await assert.rejects(mutateScheduledMonitoring(change(local), broken), failure('unknown'));
  assert.equal(sent, 1);
});

test('only a matching status and management refusal can settle a sent change as rejected', async () => {
  assert.deepEqual(scheduledMutationResult('accepted'), { outcome: 'committed', code: null });
  assert.deepEqual(scheduledMutationResult('busy'), { outcome: 'rejected', code: 'busy' });
  assert.deepEqual(scheduledMutationResult('superseded'), { outcome: 'unknown', code: 'superseded' });
  for (const code of [null, 'SCHEDULED_MONITOR_UNAVAILABLE', 'NEW_CODE']) {
    const cause = new ScheduledMonitoringRequestError('Unconfirmed', code);
    assert.deepEqual(scheduledMutationResult({ cause }), { outcome: 'unknown', code });
  }
  assert.deepEqual(scheduledMutationResult({ cause: new Error('Reply lost') }), { outcome: 'unknown', code: null });
  let requests = 0;
  for (const [code, status] of [
    ['SCHEDULED_MONITOR_INVALID_REQUEST', 400],
    ['SCHEDULED_MONITOR_NOT_FOUND', 404],
    ['SCHEDULED_MONITOR_NAME_CONFLICT', 409],
    ['SCHEDULED_MONITOR_LIMIT_REACHED', 409],
    ['SCHEDULED_MONITOR_CAPACITY_EXCEEDED', 409],
    ['SCHEDULED_MONITOR_PRECONDITION_FAILED', 409],
    ['SCHEDULED_MONITOR_VERSION_MISMATCH', 409],
  ] as const) {
    for (const reply of [status, 503]) {
      const pending = mutateScheduledMonitoring({ action: 'update', id: 'watchlist-00000001', enabled: false }, async () => {
        requests++;
        return Response.json({ error: 'Refused.', errorCode: code }, { status: reply });
      });
      await assert.rejects(pending, error => {
        assert.ok(error instanceof ScheduledMonitoringRequestError);
        assert.equal(error.code, reply === status ? code : null);
        assert.equal(scheduledMutationResult({ cause: error }).outcome, reply === status ? 'rejected' : 'unknown');
        return true;
      });
    }
  }
  assert.equal(requests, 14);
});

test('a precondition code under an unexpected status cannot retire a hosted review as refused', async () => {
  const id = 'watchlist-00000001';
  const code = 'SCHEDULED_MONITOR_PRECONDITION_FAILED';
  let requests = 0;
  const change = (status: number) => mutateScheduledMonitoring({ action: 'delete', id, expectedContent: 'reviewed-copy/1' }, async () => {
    requests++;
    return Response.json({ error: 'The copy changed. Nothing was changed.', errorCode: code }, { status });
  });
  await assert.rejects(change(503), error => {
    assert.ok(error instanceof ScheduledMonitoringRequestError);
    assert.equal(error.code, null);
    assert.doesNotMatch(error.message, /nothing was changed/iu);
    return true;
  });
  await assert.rejects(change(409), { code, message: 'The copy changed. Nothing was changed.' });
  assert.equal(requests, 2);
});

test('a reply in another version asks for a reload, and only a known refusal says that nothing was changed', async () => {
  const sent: { command: { expectedContent?: string } }[] = [];
  const host = (status: number, body: unknown): typeof fetch => async (_input, options) => {
    if (options?.body) sent.push(JSON.parse(String(options.body)));
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  const outcome = async (pending: Promise<unknown>) => {
    try { await pending; } catch (error) {
      assert.ok(error instanceof ScheduledMonitoringRequestError);
      return { code: error.code, message: error.message, otherVersion: error.otherVersion };
    }
    return assert.fail('Expected no confirmed result');
  };
  const hosted = publicWatchlist({ entry: entry('beta.invalid') });
  const plan = planHostedWatchlistReplacement({ hosted, localEntry: { ...entry(), domainMetadata: [] }, now: NOW });
  const replace = (fetcher: typeof fetch) => outcome(mutateScheduledMonitoring({
    action: 'update', id: plan.id, entry: plan.entry, expectedContent: plan.expectedContent,
  }, fetcher));
  const refusal = { error: SCHEDULED_MONITOR_VERSION_MISMATCH_MESSAGE, errorCode: SCHEDULED_MONITOR_VERSION_MISMATCH };
  const earlierRefusal = { error: 'A scheduled monitoring action is required.', errorCode: 'SCHEDULED_MONITOR_INVALID_REQUEST' };

  // This release's refusal and the one from hosts before the envelope both come before any write.
  for (const refused of [await replace(host(409, refusal)), await replace(host(400, earlierRefusal))]) {
    assert.equal(refused.code, SCHEDULED_MONITOR_VERSION_MISMATCH);
    assert.equal(refused.otherVersion, true);
    assert.match(refused.message, /nothing was changed.*reload the page/iu);
  }
  // A successful reply in another version may follow a save, so it is not reported as that refusal.
  for (const version of [PROTOCOL_VERSION - 1, PROTOCOL_VERSION + 1]) {
    const state = { ...responseFixture().state, version };
    const change = await replace(host(200, responseFixture({ state, action: 'updated', id: plan.id })));
    const read = await outcome(fetchScheduledMonitoring(host(200, responseFixture({ state }))));
    // Only a change can have an unknown outcome. A read saved nothing either way.
    assert.match(change.message, /not known whether the change was saved/iu);
    assert.doesNotMatch(read.message, /saved/iu);
    for (const unconfirmed of [change, read]) {
      assert.equal(unconfirmed.code, null);
      assert.equal(unconfirmed.otherVersion, true);
      assert.match(unconfirmed.message, /reload the page/iu);
      assert.doesNotMatch(unconfirmed.message, /nothing was changed/iu);
    }
  }
  // Neither body proves a refusal under a status that its host does not use for it.
  for (const [status, body] of [[503, refusal], [400, refusal], [409, earlierRefusal], [500, earlierRefusal]] as const) {
    const unknown = await replace(host(status, body));
    assert.notEqual(unknown.code, SCHEDULED_MONITOR_VERSION_MISMATCH);
    assert.equal(unknown.otherVersion, false);
    assert.doesNotMatch(unknown.message, /nothing was changed/iu);
  }
  // Another refusal of the same kind keeps the host's own explanation.
  const invalid = { error: 'The scheduled interval is unsupported.', errorCode: 'SCHEDULED_MONITOR_INVALID_REQUEST' };
  assert.deepEqual(await replace(host(400, invalid)), { code: invalid.errorCode, message: invalid.error, otherVersion: false });

  // Each attempt sent one request with the reviewed content; none was repeated.
  assert.equal(sent.length, 9);
  assert.ok(sent.every(request => request.command.expectedContent === plan.expectedContent));
  await assert.rejects(fetchScheduledMonitoring(host(200, { ...responseFixture(), state: { schema: 'whoisleuth.other', version: 1, watchlists: [] } })), /invalid response/i);
});
