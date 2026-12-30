import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import test from 'node:test';
import { deliverMonitorAlert, MONITOR_WEBHOOK_SECRET_ENV, MONITOR_WEBHOOK_URL_ENV, type MonitorAlert } from '../lib/monitor-webhook.mts';
import { runScheduledMonitorInvocation, scheduledMonitorLogRecord } from '../netlify/functions/scheduled-monitor.mts';
import { createNetlifyBlobVersionedTextStore } from '../lib/scheduled-monitor-netlify-store.mts';
import { ScheduledMonitorRepository } from '../lib/scheduled-monitor-repository.mts';
import {
  createScheduledMonitorRuntime,
  ENABLE_ENV,
  KEY_ENV,
  NAMESPACE_ENV,
  scheduledMonitorRuntimeConfiguration,
  SCHEDULED_MONITOR_UNAVAILABLE_CODE,
} from '../lib/scheduled-monitor-runtime.mts';
import {
  createScheduledWatchlist,
  emptyScheduledMonitorState,
  normalizeScheduledMonitorState,
} from '../frontend/src/lib/analysis/scheduled-monitor-model.ts';
import type { EnvironmentInput } from '../lib/scheduled-monitor-configuration.mts';
import type { NetlifyBlobStore } from '../lib/scheduled-monitor-netlify-store.mts';
import type { ScheduledMonitorState } from '../frontend/src/lib/analysis/scheduled-monitor-model.ts';
import type { ScheduledMonitorLookupOptions } from '../packages/monitoring/scheduled-monitor-dispatcher.mts';

const START = Date.parse('2026-07-16T12:00:00.000Z');
const key = randomBytes(32).toString('base64');
const namespace = 'whoisleuth:scheduled-monitor:runtime-test';

type BlobEntry = Readonly<{
  data: string;
  etag: string;
  metadata: Record<string, never>;
}>;

function required<T>(value: T | null | undefined): T {
  assert.ok(value);
  return value;
}

function readyEnv(overrides: EnvironmentInput = {}): EnvironmentInput {
  return {
    [ENABLE_ENV]: '1',
    [KEY_ENV]: key,
    [NAMESPACE_ENV]: namespace,
    ...overrides,
  };
}

class FakeBlobStore implements NetlifyBlobStore {
  entry: BlobEntry | null = null;
  reads = 0;
  writes = 0;

  async getWithMetadata(_key: string, _options: { consistency: 'strong'; type: 'stream' }) {
    this.reads += 1;
    return this.entry ? { ...this.entry, data: new Blob([this.entry.data]).stream() } : null;
  }

  async set(
    _key: string,
    value: string,
    options: { onlyIfNew: true } | { onlyIfMatch: string },
  ) {
    this.writes += 1;
    const current = this.entry?.etag || null;
    if (('onlyIfNew' in options && options.onlyIfNew === true && current !== null)
      || ('onlyIfMatch' in options && options.onlyIfMatch !== current)) {
      return { modified: false };
    }
    const etag = `"v${this.writes}"`;
    this.entry = { data: value, etag, metadata: {} };
    return { modified: true, etag };
  }
}

function fixtureEntry(domains: readonly string[]) {
  return {
    updatedAt: new Date(START - 60_000).toISOString(),
    results: domains.map((domain) => ({
      domain,
      scanDepth: 'fast',
      availability: 'available',
      mutationTypes: [],
    })),
    baseline: domains.map((domain) => ({
      domain,
      scanDepth: 'fast',
      availability: 'available',
    })),
    history: [],
  };
}

test('configuration is disabled by default and accepts explicit true and false values', () => {
  for (const value of [undefined, '', '0', 'false', 'no', 'off']) {
    const configuration = scheduledMonitorRuntimeConfiguration(
      value === undefined ? {} : { [ENABLE_ENV]: value },
    );
    assert.equal(configuration.status, 'disabled');
    assert.equal(configuration.enabled, false);
  }
  for (const value of ['1', 'true', 'yes', 'on', ' TRUE ']) {
    assert.equal(scheduledMonitorRuntimeConfiguration(readyEnv({ [ENABLE_ENV]: value })).status, 'ready');
  }
});

test('malformed enabled configuration fails closed without exposing the encryption key', () => {
  const cases: Array<readonly [EnvironmentInput, string]> = [
    [{ [ENABLE_ENV]: true }, ENABLE_ENV],
    [{ [ENABLE_ENV]: 'sometimes' }, ENABLE_ENV],
    [{ [ENABLE_ENV]: '1', [NAMESPACE_ENV]: namespace }, KEY_ENV],
    [{ [ENABLE_ENV]: '1', [KEY_ENV]: 'not-a-key', [NAMESPACE_ENV]: namespace }, KEY_ENV],
    [{ [ENABLE_ENV]: '1', [KEY_ENV]: key }, NAMESPACE_ENV],
    [readyEnv({ [NAMESPACE_ENV]: 'invalid namespace' }), NAMESPACE_ENV],
  ];
  for (const [env, expected] of cases) {
    const configuration = scheduledMonitorRuntimeConfiguration(env);
    assert.equal(configuration.status, 'unavailable');
    assert.ok(configuration.reason);
    assert.match(configuration.reason, new RegExp(expected));
    assert.equal(JSON.stringify(configuration).includes(key), false);
  }
});

test('disabled and unavailable runtimes perform no Blob or lookup work', async () => {
  const blobs = new FakeBlobStore();
  let lookups = 0;
  const disabled = createScheduledMonitorRuntime({
    env: {},
    openStore: () => createNetlifyBlobVersionedTextStore(blobs),
    lookup: async () => { lookups += 1; return {}; },
  });
  assert.deepEqual(await disabled.run(), {
    status: 'disabled',
    stopReason: 'disabled',
    processedDeliveries: 0,
    lookupDeliveries: 0,
    deferredDeliveries: 0,
  });

  const unavailable = createScheduledMonitorRuntime({
    env: { [ENABLE_ENV]: '1' },
    openStore: () => createNetlifyBlobVersionedTextStore(blobs),
    lookup: async () => { lookups += 1; return {}; },
  });
  await assert.rejects(unavailable.run(), (error: unknown) => {
    assert.ok(error instanceof Error && 'code' in error);
    assert.equal(error.code, SCHEDULED_MONITOR_UNAVAILABLE_CODE);
    return true;
  });
  assert.equal(blobs.reads, 0);
  assert.equal(blobs.writes, 0);
  assert.equal(lookups, 0);
});

test('an enabled runtime requires a Blob store before reading or looking up', async () => {
  let lookups = 0;
  const runtime = createScheduledMonitorRuntime({
    env: readyEnv(),
    lookup: async () => { lookups += 1; return {}; },
  });
  assert.equal(runtime.status, 'unavailable');
  assert.ok(runtime.reason);
  assert.match(runtime.reason, /storage is unavailable/i);
  await assert.rejects(runtime.run(), (error: unknown) => (
    error instanceof Error
    && 'code' in error
    && error.code === SCHEDULED_MONITOR_UNAVAILABLE_CODE
  ));
  assert.equal(lookups, 0);
});

test('a ready runtime composes encrypted storage and the fast compact cycle without exposing secrets', async () => {
  const blobs = new FakeBlobStore();
  const repository = new ScheduledMonitorRepository<ScheduledMonitorState>({
    rawStore: createNetlifyBlobVersionedTextStore(blobs),
    encryptionKey: key,
    namespace,
    emptyState: emptyScheduledMonitorState,
    normalizeState: normalizeScheduledMonitorState,
  });
  await repository.update((state) => ({
    state: {
      ...state,
      watchlists: [createScheduledWatchlist({
        id: 'watchlist-00000001',
        name: 'Priority domains',
        entry: fixtureEntry(['alpha.invalid']),
        intervalHours: 24,
        now: new Date(START).toISOString(),
      })],
    },
    result: null,
  }));
  const calls: Array<{
    domain: string;
    options: ScheduledMonitorLookupOptions;
  }> = [];
  let id = 0;
  const runtime = createScheduledMonitorRuntime({
    env: readyEnv(),
    openStore: () => createNetlifyBlobVersionedTextStore(blobs),
    lookup: async (domain, options) => {
      assert.ok(options.signal instanceof AbortSignal);
      calls.push({ domain, options: { fast: options.fast, compact: options.compact } });
      return { availability: { state: 'registered' } };
    },
    now: () => START,
    randomUUID: () => `generated-${String(++id).padStart(8, '0')}`,
  });
  assert.deepEqual(
    { status: runtime.status, enabled: runtime.enabled, configured: runtime.configured, reason: runtime.reason },
    { status: 'ready', enabled: true, configured: true, reason: null },
  );
  assert.equal(JSON.stringify(runtime).includes(key), false);
  const result = await runtime.run();
  assert.equal(result.status, 'complete');
  assert.deepEqual(calls, [{ domain: 'alpha.invalid', options: { fast: true, compact: true } }]);
  assert.equal(required(blobs.entry).data.includes('alpha.invalid'), false);
});

test('signed alerts use the cycle deadline and count destination outcomes without exposing watchlist data', async () => {
  const blobs = new FakeBlobStore();
  const repository = new ScheduledMonitorRepository<ScheduledMonitorState>({
    rawStore: createNetlifyBlobVersionedTextStore(blobs),
    encryptionKey: key,
    namespace,
    emptyState: emptyScheduledMonitorState,
    normalizeState: normalizeScheduledMonitorState,
  });
  const watchlistIds = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'];
  const signingSecret = 'fixture signing key '.repeat(2).trim();
  await repository.update((state) => ({
    state: { ...state, watchlists: watchlistIds.map((watchlistId, index) => createScheduledWatchlist({
      id: watchlistId,
      name: `Private label ${index + 1} for alpha.invalid`,
      entry: fixtureEntry(['alpha.invalid']),
      now: new Date(START).toISOString(),
    })) },
    result: null,
  }));
  let cycleSignal: AbortSignal | undefined;
  const deliveries: Array<{ alert: MonitorAlert; signal?: AbortSignal }> = [];
  const deploy = { context: 'production', published: true };
  const result = await runScheduledMonitorInvocation({ deploy }, {
    env: readyEnv({ [MONITOR_WEBHOOK_URL_ENV]: 'https://hooks.example/alert', [MONITOR_WEBHOOK_SECRET_ENV]: signingSecret }),
    blobStoreFactory: () => blobs,
    lookup: async (_domain, options) => {
      cycleSignal = options.signal;
      return { availability: { state: 'registered' } };
    },
    now: () => START,
    deliverAlert: (configuration, alert, options) => {
      deliveries.push({ alert, ...(options?.signal ? { signal: options.signal } : {}) });
      return deliverMonitorAlert(configuration, alert, { ...options, fetcher: async (_url, init) => {
        const headers = new Headers(init?.headers);
        const timestamp = headers.get('X-WHOISleuth-Timestamp');
        assert.equal(timestamp, String(START / 1000));
        const body = String(init?.body);
        const digest = createHmac('sha256', signingSecret).update(`${timestamp}.`).update(body).digest('hex');
        assert.equal(headers.get('X-WHOISleuth-Signature'), `sha256=${digest}`);
        assert.deepEqual(JSON.parse(body), alert);
        return new Response(null, { status: deliveries.length === 1 ? 204 : 503 });
      } });
    },
  });
  assert.equal(result.status, 'complete');
  const log = scheduledMonitorLogRecord(result, deploy);
  assert.deepEqual(log.alertWebhook, { status: 'ready', attempted: 2, delivered: 1, rejected: 1, failed: 0 });
  assert.equal(deliveries.length, 2);
  assert.ok(cycleSignal);
  assert.ok(deliveries.every(delivery => delivery.signal === cycleSignal));
  assert.deepEqual(deliveries.map(delivery => delivery.alert.watchlistId).sort(), watchlistIds);
  assert.doesNotMatch(JSON.stringify(deliveries.map(delivery => delivery.alert)), /Private label|alpha\.invalid/u);
  assert.doesNotMatch(JSON.stringify(log), /00000000-0000|Private label|alpha\.invalid|hooks\.example|fixture signing key/u);
  assert.deepEqual((await repository.read()).watchlists.map(watchlist => watchlist.status), ['complete', 'complete']);
});

test('a run whose storage replies are lost after saving looks up once and sends one alert, which is never sent again', async () => {
  // The destination can take the alert and lose its own reply. That is a failure here, not an acknowledgement.
  for (const [acknowledged, counts] of [
    [true, { attempted: 1, delivered: 1, rejected: 0, failed: 0 }],
    [false, { attempted: 1, delivered: 0, rejected: 0, failed: 1 }],
  ] as const) {
    const blobs = new FakeBlobStore();
    const watchlistId = '00000000-0000-4000-8000-000000000001';
    await new ScheduledMonitorRepository<ScheduledMonitorState>({
      rawStore: createNetlifyBlobVersionedTextStore(blobs), encryptionKey: key, namespace,
      emptyState: emptyScheduledMonitorState, normalizeState: normalizeScheduledMonitorState,
    }).update((state) => ({ result: null, state: { ...state, watchlists: [createScheduledWatchlist({
      id: watchlistId, name: 'Priority domains', entry: fixtureEntry(['alpha.invalid']), intervalHours: 24, now: new Date(START).toISOString(),
    })] } }));
    const seeded = blobs.writes;
    let lookups = 0, saved = 0;
    const received: MonitorAlert[] = [];
    const deploy = { context: 'production', published: true };
    const run = (now: number) => runScheduledMonitorInvocation({ deploy }, {
      env: readyEnv({ [MONITOR_WEBHOOK_URL_ENV]: 'https://hooks.example/alert' }),
      blobStoreFactory: () => ({
        getWithMetadata: blobs.getWithMetadata.bind(blobs),
        async set(...args) {
          if ((await blobs.set(...args)).modified) saved += 1;
          return blobs.set(...args);
        },
      }),
      lookup: async () => { lookups += 1; return { availability: { state: 'registered' } }; },
      now: () => now,
      deliverAlert: (configuration, alert, options) => deliverMonitorAlert(configuration, alert, { ...options, fetcher: async (_url, init) => {
        received.push(JSON.parse(String(init?.body)));
        if (!acknowledged) throw new Error('reply lost');
        return new Response(null, { status: 204 });
      } }),
    });
    const result = await run(START);
    assert.equal(result.status, 'complete');
    assert.deepEqual(scheduledMonitorLogRecord(result, deploy).alertWebhook, { status: 'ready', ...counts });
    assert.deepEqual([lookups, received.length, received[0]?.watchlistId], [1, 1, watchlistId]);
    // Each saved step was refused once when it was resent, and no step was saved twice.
    assert.equal(blobs.writes - seeded, saved * 2);
    const later = await run(START + 5 * 60_000);
    assert.equal(scheduledMonitorLogRecord(later, deploy).alertWebhook?.attempted, 0);
    assert.deepEqual([lookups, received.length], [1, 1]);
  }
});

test('the default lookup path honors the hosted lookup emergency switch without network work', async () => {
  const blobs = new FakeBlobStore();
  const repository = new ScheduledMonitorRepository<ScheduledMonitorState>({
    rawStore: createNetlifyBlobVersionedTextStore(blobs),
    encryptionKey: key,
    namespace,
    emptyState: emptyScheduledMonitorState,
    normalizeState: normalizeScheduledMonitorState,
  });
  await repository.update((state) => ({
    state: {
      ...state,
      watchlists: [createScheduledWatchlist({
        id: 'watchlist-00000001',
        name: 'Priority domains',
        entry: fixtureEntry(['alpha.invalid']),
        intervalHours: 24,
        now: new Date(START).toISOString(),
      })],
    },
    result: null,
  }));
  let id = 0;
  const runtime = createScheduledMonitorRuntime({
    env: readyEnv({ WHOISLEUTH_DISABLE_LOOKUP: '1' }),
    openStore: () => createNetlifyBlobVersionedTextStore(blobs),
    now: () => START,
    randomUUID: () => `generated-${String(++id).padStart(8, '0')}`,
  });
  const result = await runtime.run();
  assert.equal(result.status, 'partial');
  const state = await repository.read();
  const watchlist = required(state.watchlists[0]);
  assert.equal(watchlist.entry.results[0]?.availability, 'error');
  assert.equal(watchlist.entry.baseline[0]?.availability, 'available');
});
