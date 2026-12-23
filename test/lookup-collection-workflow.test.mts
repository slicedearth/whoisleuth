import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  LookupCollectionWorkflow,
  type LookupCollectionContext,
  type LookupCollectionEffects,
} from '../frontend/src/lib/controllers/lookup-collection-workflow.ts';
import {
  LookupRequestController,
  type LookupRequest,
} from '../frontend/src/lib/controllers/lookup-request-controller.ts';
import {
  createLookupSessionState,
  LookupSession,
} from '../frontend/src/lib/controllers/lookup-session.ts';
import type { LookupHttpResponse } from '../lib/lookup-response-contract.mts';
import type { Candidate } from '../frontend/src/lib/candidate-handoff.ts';
import { createLookupCollectionReceiptTracker } from '../lib/lookup-collection-receipt.mts';
import { classifyQuery } from '../lib/classify.mts';
import { parseLookupCollectionReceipt } from '../packages/evidence/lookup-collection-receipt.mts';
import { parseDomainInput } from '../frontend/src/lib/analysis/utils.ts';
import { MAX_HANDOFF_CANDIDATES } from '../packages/investigation/candidate-handoff.mts';

const response: LookupHttpResponse = {
  query: 'example.test',
  type: 'domain',
  rdap: {},
  whois: {},
  availability: {},
  diagnostics: {},
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function harness(request?: LookupRequest, overrides: Partial<LookupCollectionEffects> = {}) {
  const state = createLookupSessionState();
  state.request.query = 'example.test';
  const seen: string[] = [];
  const calls: Array<{ url: string; selectedUrl?: string }> = [];
  const handoffs: Candidate[][] = [];
  const requests = new LookupRequestController({
    request: async (url, options) => {
      calls.push({ url, ...(options.selectedUrl ? { selectedUrl: options.selectedUrl } : {}) });
      seen.push('request');
      return request ? request(url, options) : { ok: true, value: response };
    },
  });
  const session = new LookupSession(state, {
    invalidateRequest: () => requests.invalidate(),
    resetSavedContext: (preserve) => seen.push(`reset:${preserve}`),
  });
  let context: LookupCollectionContext = {
    disabled: null,
    tooLarge: false,
    entries: ['example.test'],
    preferredCase: { id: 'case-original', domain: 'example.test' },
    capabilities: {
      externalIntelligenceSupported: false,
      malwareHostIntelligenceSupported: false,
      malwareIocIntelligenceSupported: false,
      websiteObservationSupported: true,
      securityTxtEligible: true,
    },
  };
  const effects: LookupCollectionEffects = {
    context: () => context,
    active: () => true,
    saveHandoff: (_source, candidates) => {
      handoffs.push(candidates);
      return { saved: true, token: '<fixture-handoff>', generatedContextTruncated: false };
    },
    navigate: async (href) => {
      seen.push(href);
    },
    stopReveal: () => {
      seen.push('stop');
    },
    captureReveal: () => ({
      current: () => true,
      dispose: () => {
        seen.push('dispose');
      },
    }),
    refreshProfile: async () => {
      seen.push('profile');
    },
    refreshCase: async (_revision, preferred) => {
      seen.push(`case:${preferred?.id}`);
      context = { ...context, preferredCase: preferred };
    },
    refreshWatchlist: async () => {
      seen.push('watchlist');
    },
    retainCase: async () => {
      seen.push('retain');
    },
    rendered: async () => {
      seen.push('render');
    },
    reveal: (refresh) => {
      seen.push(`reveal:${refresh}`);
    },
    ...overrides,
  };
  return {
    state,
    session,
    requests,
    seen,
    calls,
    handoffs,
    effects,
    workflow: new LookupCollectionWorkflow(session, requests, effects),
    context: (patch: Partial<LookupCollectionContext>) => {
      context = { ...context, ...patch };
    },
  };
}

test('collection admission preserves existing evidence and starts no effects for invalid or blocked input', async (t) => {
  for (const condition of [
    'disabled',
    'oversized',
    'empty',
    'busy',
    'incident',
    'selected-fast',
    'selected-disabled',
  ] as const) {
    const h = harness();
    t.after(() => h.requests.dispose());
    h.state.observation.response = response;
    if (condition === 'disabled') h.context({ disabled: { reason: 'Disabled by policy.' } });
    if (condition === 'oversized') h.context({ tooLarge: true });
    if (condition === 'empty') h.context({ entries: [] });
    if (condition === 'busy') h.state.loading = true;
    if (condition === 'incident') {
      h.state.task = 'incident';
      h.context({ entries: ['https://user:password@example.test/'] });
    }
    if (condition.startsWith('selected-')) {
      h.state.collectSelectedUrl = true;
      h.state.request.lookupMode = condition === 'selected-fast' ? 'fast' : 'deep';
      h.context({ entries: ['https://example.test/path'] });
      if (condition === 'selected-disabled')
        h.context({
          capabilities: {
            ...h.effects.context().capabilities,
            websiteObservationSupported: false,
          },
        });
    }
    assert.equal(await h.workflow.run(), undefined, condition);
    assert.deepEqual(h.calls, [], condition);
    assert.deepEqual(h.handoffs, [], condition);
    assert.deepEqual(h.seen, [], condition);
    assert.equal(h.state.observation.response, response, condition);
    if (!['empty', 'busy'].includes(condition)) assert.ok(h.state.error, condition);
  }
});

test('multiple targets use the existing handoff without collection and failed retention prevents navigation', async (t) => {
  for (const saved of [true, false]) {
    const h = harness(
      undefined,
      saved ? {} : { saveHandoff: () => ({ saved: false, reason: 'storage_unavailable' }) },
    );
    t.after(() => h.requests.dispose());
    h.context({ entries: ['One.example.test', 'two.example.test'] });
    await h.workflow.run();
    assert.deepEqual(h.calls, []);
    if (saved) {
      assert.deepEqual(
        h.handoffs[0]?.map((candidate) => candidate.domain),
        ['one.example.test', 'two.example.test'],
      );
      assert.deepEqual(h.seen, ['reset:false', '/bulk?source=manual&handoff=<fixture-handoff>']);
    } else {
      assert.match(h.state.error, /could not retain/);
      assert.deepEqual(h.seen, ['reset:false']);
    }
  }
});

test('multi-target Lookup only hands off domains and retains no URL parts in navigation', async (t) => {
  const h = harness();
  t.after(() => h.requests.dispose());
  const entered = 'https://portal.alpha.example:8443/restricted;hidden.example?q=base,private.example#fragment\ntwo.example';
  h.state.request.query = entered;
  const { entries } = parseDomainInput(entered);
  assert.equal(entries.length, 2);
  h.context({ entries });
  await h.workflow.run();
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.handoffs[0]?.map(({ domain }) => domain), ['portal.alpha.example', 'two.example']);
  const snapshot = h.session.snapshot();
  assert.equal(snapshot.query, 'portal.alpha.example\ntwo.example');
  assert.doesNotMatch(JSON.stringify([h.handoffs, h.seen, snapshot]), /restricted|8443|private\.example|hidden\.example|fragment/u);
});

test('handoff capacity rejects an excess list without sending a prefix or discarding prior evidence', async (t) => {
  const h = harness();
  t.after(() => h.requests.dispose());
  h.state.observation.response = response;
  const entries = Array.from({ length: MAX_HANDOFF_CANDIDATES }, (_, i) => 'domain' + i + '.example');
  h.context({ entries: [...entries, 'extra.example'] });
  await h.workflow.run();
  assert.match(h.state.error, /Reduce the list/u);
  assert.equal(h.state.observation.response, response);
  assert.deepEqual(h.calls, []);
  assert.equal(h.handoffs.length, 0);
  assert.deepEqual(h.seen, []);
  h.context({ entries });
  await h.workflow.run();
  assert.equal(h.handoffs[0]?.length, MAX_HANDOFF_CANDIDATES);
  assert.equal(h.handoffs[0]?.at(-1)?.domain, entries.at(-1));
});

test('one unsuitable URL prevents a partial handoff and never becomes a navigation target', async (t) => {
  for (const url of ['https://192.0.2.1/', 'https://[2001:db8::1]/', 'https://intranet/', 'https://synthetic@alpha.example/', 'ftp://alpha.example/']) {
    const h = harness();
    t.after(() => h.requests.dispose());
    h.state.request.query = url + 'restricted?refs=base,private.example#fragment\ntwo.example';
    h.context({ entries: parseDomainInput(h.state.request.query).entries });
    await h.workflow.run();
    assert.match(h.state.error, /registrable domain/u);
    assert.deepEqual(h.calls, []);
    assert.deepEqual(h.handoffs, []);
    assert.deepEqual(h.seen, []);
    assert.doesNotMatch(JSON.stringify(h.session.snapshot()), /restricted|refs=|private\.example|fragment/u);
  }
});

test('a submitted investigation owns target, Case preference and completion order across profile refresh', async (t) => {
  const h = harness(async () => ({ ok: true, value: { ...response, query: 'login.example.test', inputHostname: 'login.example.test',
    availability: { webObservationMode: 'selected_url', observationHostname: 'login.example.test', http: { requestUrl: 'https://login.example.test/path' } } } }));
  t.after(() => h.requests.dispose());
  h.state.task = 'incident';
  h.state.collectSelectedUrl = true;
  h.state.request.lookupMode = 'deep';
  h.context({ entries: ['https://login.example.test/path'] });
  const preferred = h.effects.context().preferredCase;
  // The injected context may change while preparation runs; the submitted Case is retained.
  const workflow = new LookupCollectionWorkflow(h.session, h.requests, {
    ...h.effects,
    refreshProfile: async () => {
      h.seen.push('profile');
      h.context({ preferredCase: { id: 'case-later', domain: 'example.test' } });
    },
  });
  const operation = await workflow.run({ refreshCaseEvidence: true });
  assert.ok(operation?.current());
  assert.equal(preferred?.id, 'case-original');
  assert.deepEqual(h.calls, [
    { url: '/api/lookup?q=login.example.test', selectedUrl: 'https://login.example.test/path' },
  ]);
  assert.equal(h.state.observation.target, 'login.example.test');
  assert.equal(h.state.observation.incidentUrl, 'https://login.example.test/path');
  assert.equal(h.state.observation.depth, 'deep');
  assert.deepEqual(h.seen, [
    'stop',
    'reset:true',
    'profile',
    'request',
    'case:case-original',
    'watchlist',
    'retain',
    'render',
    'reveal:true',
    'dispose',
  ]);
  assert.equal(h.state.loading, false);
  assert.equal(h.state.sourceProgress, null);
});

test('receipt binds pre-filter submitted choices through a delayed profile refresh, not changed controls', async (t) => {
  const held = deferred<void>(), entered = deferred<void>();
  const tracker = createLookupCollectionReceiptTracker(classifyQuery('example.test'), {});
  tracker.started('rdap'); tracker.settled('rdap', 'fulfilled', null);
  const serverReceipt = tracker.finish();
  const h = harness(async () => ({ ok: true, value: { ...response, collectionReceipt: {
    ...serverReceipt, sources: serverReceipt.sources.map(row => ({ ...row })),
  } } }), { refreshProfile: async () => { entered.resolve(); await held.promise; } });
  t.after(() => h.requests.dispose());
  h.state.request.lookupMode = 'deep';
  h.state.request.includeExternalIntelligence = true;
  const pending = h.workflow.run();
  await entered.promise;
  h.state.request.includeExternalIntelligence = false;
  h.state.request.includeSecurityTxt = true;
  held.resolve();
  await pending;
  assert.deepEqual(h.calls, [{ url: '/api/lookup?q=example.test' }], 'Unsupported optional collection was never admitted.');
  const receipt = parseLookupCollectionReceipt(h.state.observation.response?.collectionReceipt)!;
  assert.equal(receipt.originalChoices.externalIntelligence, true);
  assert.equal(receipt.originalChoices.securityTxt, false);
  assert.deepEqual(receipt.sources.find(row => row.source === 'external_intelligence'), {
    source: 'external_intelligence', intent: 'requested', admission: 'unknown', attempt: 'not_started', settlement: 'unknown', complete: null, truncated: null,
  });
  assert.equal(receipt.sources.find(row => row.source === 'rdap')?.settlement, 'unsupported');
  assert.equal(serverReceipt.originalChoices.externalIntelligence, false, 'Binding does not mutate the server result.');
  assert.equal(h.state.loading, false);
});

test('a receipt for another mode is rejected before publication or Case retention', async (t) => {
  const tracker = createLookupCollectionReceiptTracker(classifyQuery('example.test'), { fast: true });
  const receipt = tracker.finish();
  const h = harness(async () => ({ ok: true, value: { ...response, collectionReceipt: { ...receipt, sources: receipt.sources.map(row => ({ ...row })) } } }));
  t.after(() => h.requests.dispose());
  h.state.request.lookupMode = 'deep';
  await h.workflow.run({ refreshCaseEvidence: true });
  assert.equal(h.state.observation.response, null);
  assert.equal(h.seen.includes('retain'), false);
  assert.ok(h.state.error);
});

test('input invalidation while collecting or reconciling prevents later retention and reveal', async (t) => {
  for (const phase of ['collection', 'reconciliation'] as const) {
    const held = deferred<void>(),
      entered = deferred<void>();
    const h = harness(
      phase === 'collection'
        ? async () => {
            entered.resolve();
            await held.promise;
            return { ok: true, value: response };
          }
        : undefined,
      phase === 'reconciliation'
        ? {
            refreshCase: async () => {
              entered.resolve();
              await held.promise;
            },
          }
        : {},
    );
    t.after(() => h.requests.dispose());
    const pending = h.workflow.run({ refreshCaseEvidence: true });
    await entered.promise;
    h.session.changeQuery('other.test');
    h.context({ entries: ['other.test'] });
    held.resolve();
    assert.equal(await pending, undefined);
    assert.equal(h.state.observation.response, null);
    assert.equal(h.state.loading, false);
    assert.equal(h.seen.includes('retain'), false);
    assert.equal(
      h.seen.some((step) => step.startsWith('reveal:')),
      false,
    );
    assert.equal(h.seen.at(-1), 'dispose');
  }
});

test('preparation and collection failures leave a retryable idle state without leaking unexpected details', async (t) => {
  for (const phase of ['prepare', 'request', 'outcome'] as const) {
    const fail = async (): Promise<never> => {
      throw new Error('private implementation detail');
    };
    const h = harness(
      phase === 'request'
        ? fail
        : phase === 'outcome'
          ? async () => ({ ok: false, kind: 'network', message: 'Lookup unavailable.' })
          : undefined,
      phase === 'prepare' ? { refreshProfile: fail } : {},
    );
    t.after(() => h.requests.dispose());
    await h.workflow.run();
    assert.equal(h.state.observation.response, null);
    assert.equal(h.state.loading, false);
    assert.equal(
      h.state.error,
      phase === 'outcome' ? 'Lookup unavailable.' : 'Lookup request could not be prepared.',
    );
    assert.equal(h.seen.at(-1), 'dispose');
    assert.equal(h.seen.includes('retain'), false);
  }
});

test('post-collection failures preserve the observation and distinguish refresh, uncertain writes and presentation', async (t) => {
  const expected = {
    refreshCase: 'Lookup completed, but its saved Case or watchlist context could not be refreshed.',
    refreshWatchlist: 'Lookup completed, but its saved Case or watchlist context could not be refreshed.',
    retainCase: 'Lookup completed, but the Case update could not be confirmed. Check the saved Case before retrying the update.',
    rendered: 'Lookup completed, but the result view could not be updated.',
    reveal: 'Lookup completed, but the result view could not be updated.',
  } as const;
  for (const method of Object.keys(expected) as Array<keyof typeof expected>) {
    let writes = 0;
    const failure = () => { throw new Error('private implementation detail'); };
    const h = harness(undefined, {
      retainCase: async () => { writes++; },
      [method]: method === 'retainCase'
        ? async () => { writes++; failure(); }
        : failure,
    });
    t.after(() => h.requests.dispose());
    assert.equal(await h.workflow.run({ refreshCaseEvidence: true }), undefined);
    assert.equal(h.state.error, expected[method]);
    assert.equal(h.state.observation.response, response);
    assert.equal(h.state.observation.target, 'example.test');
    assert.equal(h.state.loading, false);
    assert.equal(h.state.sourceProgress, null);
    assert.equal(writes, method.startsWith('refresh') ? 0 : 1, 'never retry a possibly committed write');
    assert.equal(h.seen.at(-1), 'dispose');
  }
});

test('cancelled reveal intent preserves an explicit Case refresh without moving focus', async (t) => {
  const h = harness(undefined, { captureReveal: () => ({ current: () => false, dispose() {} }) });
  t.after(() => h.requests.dispose());
  assert.ok(await h.workflow.run({ refreshCaseEvidence: true }));
  assert.equal(h.state.observation.response, response);
  assert.equal(h.seen.includes('render'), true);
  assert.equal(h.seen.includes('retain'), true);
  assert.equal(
    h.seen.some((step) => step.startsWith('reveal:')),
    false,
  );
});

test('a missing or changed Case after reconciliation cannot receive a recheck write', async (t) => {
  for (const selected of [null, { id: 'other-case', domain: 'example.test' }, { id: 'case-original', domain: 'other.test' }]) {
    const h = harness();
    t.after(() => h.requests.dispose());
    const workflow = new LookupCollectionWorkflow(h.session, h.requests, {
      ...h.effects, refreshCase: async () => { h.context({ preferredCase: selected }); },
    });
    assert.ok(await workflow.run({ refreshCaseEvidence: true }));
    assert.equal(h.seen.includes('retain'), false);
    assert.equal(h.state.observation.response, response);
    assert.match(h.state.error, /selected Case changed/u);
  }
});

test('a response for a sibling host is never published or retained in the selected Case', async t => {
  const h = harness(async () => ({ ok: true, value: { ...response, query: 'login.example.test' } }));
  t.after(() => h.requests.dispose());
  h.context({ entries: ['shop.example.test'] });
  await h.workflow.run({ refreshCaseEvidence: true });
  assert.equal(h.state.observation.response, null);
  assert.ok(h.state.error);
  assert.ok(!h.seen.includes('retain'));
});

test('ordinary collection does not save a Case even when reveal remains active', async (t) => {
  const h = harness();
  t.after(() => h.requests.dispose());
  assert.ok(await h.workflow.run());
  assert.equal(h.seen.includes('retain'), false);
});
