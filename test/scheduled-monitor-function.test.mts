import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  runScheduledMonitorInvocation,
  scheduledMonitorLogRecord,
  SCHEDULED_MONITOR_CRON,
  SCHEDULED_MONITOR_LOG_SCHEMA,
  SCHEDULED_MONITOR_LOG_VERSION,
  SCHEDULED_MONITOR_STORE_NAME,
} from '../netlify/functions/scheduled-monitor.mts';
import {
  ENABLE_ENV,
  KEY_ENV,
  NAMESPACE_ENV,
  SCHEDULED_MONITOR_UNAVAILABLE_CODE,
} from '../lib/scheduled-monitor-runtime.mts';
import type { EnvironmentInput } from '../lib/scheduled-monitor-configuration.mts';
import type { NetlifyBlobStore } from '../lib/scheduled-monitor-netlify-store.mts';
import { MONITOR_WEBHOOK_URL_ENV } from '../lib/monitor-webhook.mts';
import { MAX_CYCLE_MS } from '../lib/scheduled-monitor-cycle.mts';
import { deferred } from './deferred.mts';

const key = randomBytes(32).toString('base64');
const namespace = 'whoisleuth:scheduled-monitor:function-test';

type BlobEntry = Readonly<{
  data: string;
  etag: string;
  metadata: Record<string, never>;
}>;

function readyEnv(overrides: EnvironmentInput = {}): EnvironmentInput {
  return {
    [ENABLE_ENV]: '1',
    [KEY_ENV]: key,
    [NAMESPACE_ENV]: namespace,
    ...overrides,
  };
}

test('the invocation-bound Blob transport aborts active requests and refuses later retries', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const started = deferred<AbortSignal>();
  let requests = 0;
  let boundFetch: typeof globalThis.fetch | undefined;
  context.mock.method(globalThis, 'fetch', async (_input: unknown, init: RequestInit) => {
    requests += 1;
    assert.ok(init.signal);
    started.resolve(init.signal);
    return new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    });
  });
  const running = runScheduledMonitorInvocation({ deploy: { context: 'production' } }, {
    env: readyEnv(),
    blobStoreFactory: (_name, options) => {
      boundFetch = options.fetch;
      return {
        getWithMetadata: async () => { await options.fetch('https://blob.example.test/state'); return null; },
        set: async () => { throw new Error('A cancelled read must not write.'); },
      };
    },
  });
  const signal = await started.promise;
  context.mock.timers.tick(MAX_CYCLE_MS);
  assert.equal((await running).stopReason, 'deadline');
  assert.equal(signal.aborted, true);
  assert.ok(boundFetch);
  const retry = boundFetch;
  assert.throws(() => retry('https://blob.example.test/state'), { name: 'TimeoutError' });
  assert.equal(requests, 1);
});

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
    this.entry = { data: value, etag: `"v${this.writes}"`, metadata: {} };
    return { modified: true };
  }
}

test('the production worker has a fixed bounded schedule and private store name', () => {
  assert.equal(SCHEDULED_MONITOR_CRON, '*/5 * * * *');
  assert.equal(SCHEDULED_MONITOR_STORE_NAME, 'whoisleuth-scheduled-monitor');
  assert.equal(SCHEDULED_MONITOR_STORE_NAME.includes('/'), false);
  assert.equal(SCHEDULED_MONITOR_STORE_NAME.includes(':'), false);
  assert.ok(Buffer.byteLength(SCHEDULED_MONITOR_STORE_NAME, 'utf8') <= 64);
});

test('worker logs expose bounded cycle provenance without watchlist data', () => {
  const alertWebhook = { status: 'ready', attempted: 2, delivered: 1, rejected: 0, failed: 0 } as const;
  const extraFields = { ...alertWebhook, destination: 'https://private.invalid/path', watchlistId: 'private-watchlist-id' };
  const record = scheduledMonitorLogRecord({
    status: 'partial',
    stopReason: 'complete',
    processedDeliveries: 3,
    lookupDeliveries: 1,
    deferredDeliveries: 0,
    watchlistName: 'Hosted smoke test',
    domain: 'private.invalid',
    alertWebhook: extraFields,
  }, {
    context: 'production',
    published: true,
  });
  assert.deepEqual(record, {
    schema: SCHEDULED_MONITOR_LOG_SCHEMA,
    version: SCHEDULED_MONITOR_LOG_VERSION,
    status: 'partial',
    stopReason: 'complete',
    processedDeliveries: 3,
    lookupDeliveries: 1,
    deferredDeliveries: 0,
    deployContext: 'production',
    published: true,
    alertWebhook,
  });
  assert.equal(JSON.stringify(record).includes('private.invalid'), false);
  assert.equal(JSON.stringify(record).includes('Hosted smoke test'), false);
  assert.equal(JSON.stringify(record).includes('private-watchlist-id'), false);
  assert.equal(scheduledMonitorLogRecord({ ...record, alertWebhook: { ...alertWebhook, attempted: 0 } }, undefined).alertWebhook, undefined);
});

test('worker logs keep missing or malformed deploy metadata explicit', () => {
  const result = {
    status: 'idle',
    stopReason: 'complete',
    processedDeliveries: 1,
    lookupDeliveries: 0,
    deferredDeliveries: 0,
  };
  assert.deepEqual(scheduledMonitorLogRecord(result, undefined), {
    schema: SCHEDULED_MONITOR_LOG_SCHEMA,
    version: SCHEDULED_MONITOR_LOG_VERSION,
    ...result,
    deployContext: null,
    published: null,
  });
  assert.deepEqual(scheduledMonitorLogRecord(result, {
    context: { unexpected: true },
    published: 'true',
  }), {
    schema: SCHEDULED_MONITOR_LOG_SCHEMA,
    version: SCHEDULED_MONITOR_LOG_VERSION,
    ...result,
    deployContext: null,
    published: null,
  });
  assert.deepEqual(scheduledMonitorLogRecord({
    status: `idle\nprivate.invalid`,
    stopReason: 'x'.repeat(41),
    processedDeliveries: -1,
    lookupDeliveries: 101,
    deferredDeliveries: 0.5,
  }, {
    context: 'production\tprivate.invalid',
    published: false,
  }), {
    schema: SCHEDULED_MONITOR_LOG_SCHEMA,
    version: SCHEDULED_MONITOR_LOG_VERSION,
    status: null,
    stopReason: null,
    processedDeliveries: null,
    lookupDeliveries: null,
    deferredDeliveries: null,
    deployContext: null,
    published: false,
  });
});

test('the deployment config registers the worker with a directly analyzable cron', async () => {
  const source = await readFile(new URL('../netlify.toml', import.meta.url), 'utf8');
  assert.match(source, /\[functions\."scheduled-monitor"\]\s+schedule = "\*\/5 \* \* \* \*"/u);
});

test('the disabled worker performs no Blob construction, storage, or lookup work', async () => {
  let storeConstructions = 0;
  let lookups = 0;
  const result = await runScheduledMonitorInvocation({
    deploy: { context: 'production' },
  }, {
    env: {},
    blobStoreFactory: () => {
      storeConstructions += 1;
      throw new Error('The disabled worker must not construct a Blob store.');
    },
    lookup: async () => {
      lookups += 1;
      return {};
    },
  });
  assert.deepEqual(result, {
    status: 'disabled',
    stopReason: 'disabled',
    processedDeliveries: 0,
    lookupDeliveries: 0,
    deferredDeliveries: 0,
  });
  assert.equal(storeConstructions, 0);
  assert.equal(lookups, 0);
});

test('a manual invocation from a non-production deploy cannot touch the site-wide store', async () => {
  let storeConstructions = 0;
  let lookups = 0;
  const result = await runScheduledMonitorInvocation({
    deploy: { context: 'deploy-preview', published: false },
  }, {
    env: readyEnv(),
    blobStoreFactory: () => {
      storeConstructions += 1;
      throw new Error('A preview invocation must not construct the site-wide Blob store.');
    },
    lookup: async () => {
      lookups += 1;
      return {};
    },
  });
  assert.deepEqual(result, {
    status: 'skipped',
    stopReason: 'non_production_deploy',
    processedDeliveries: 0,
    lookupDeliveries: 0,
    deferredDeliveries: 0,
  });
  assert.equal(storeConstructions, 0);
  assert.equal(lookups, 0);
});

test('an invocation without provider deploy metadata fails closed before storage', async () => {
  let storeConstructions = 0;
  let lookups = 0;
  const result = await runScheduledMonitorInvocation({}, {
    env: readyEnv(),
    blobStoreFactory: () => {
      storeConstructions += 1;
      throw new Error('Missing deploy provenance must not construct the site-wide Blob store.');
    },
    lookup: async () => {
      lookups += 1;
      return {};
    },
  });
  assert.deepEqual(result, {
    status: 'skipped',
    stopReason: 'non_production_deploy',
    processedDeliveries: 0,
    lookupDeliveries: 0,
    deferredDeliveries: 0,
  });
  assert.equal(storeConstructions, 0);
  assert.equal(lookups, 0);
});

test('the scheduled production context runs even when published provenance is false', async () => {
  const blobs = new FakeBlobStore();
  const names: string[] = [];
  const result = await runScheduledMonitorInvocation({
    deploy: { context: 'production', published: false },
  }, {
    env: readyEnv(),
    blobStoreFactory: (name) => {
      names.push(name);
      return blobs;
    },
    lookup: async () => {
      throw new Error('An empty scheduled state must not perform a lookup.');
    },
  });
  assert.deepEqual(names, [SCHEDULED_MONITOR_STORE_NAME]);
  assert.deepEqual(result, {
    status: 'idle',
    stopReason: 'complete',
    processedDeliveries: 1,
    lookupDeliveries: 0,
    deferredDeliveries: 0,
    alertWebhook: { status: 'disabled', attempted: 0, delivered: 0, rejected: 0, failed: 0 },
  });
  assert.equal(blobs.reads, 1);
  assert.equal(blobs.writes, 0);
});

test('an explicitly supplied malformed deploy context fails closed before storage', async () => {
  let storeConstructions = 0;
  const result = await runScheduledMonitorInvocation({
    deploy: { published: true },
  }, {
    env: readyEnv(),
    blobStoreFactory: () => {
      storeConstructions += 1;
      throw new Error('Malformed deploy provenance must not construct the site-wide store.');
    },
  });
  assert.deepEqual(result, {
    status: 'skipped',
    stopReason: 'non_production_deploy',
    processedDeliveries: 0,
    lookupDeliveries: 0,
    deferredDeliveries: 0,
  });
  assert.equal(storeConstructions, 0);
});

test('malformed enabled configuration fails before Blob construction or lookup work', async () => {
  let storeConstructions = 0;
  let lookups = 0;
  await assert.rejects(runScheduledMonitorInvocation({
    deploy: { context: 'production' },
  }, {
    env: { [ENABLE_ENV]: '1' },
    blobStoreFactory: () => {
      storeConstructions += 1;
      return new FakeBlobStore();
    },
    lookup: async () => {
      lookups += 1;
      return {};
    },
  }), (error: unknown) => (
    error instanceof Error
    && 'code' in error
    && error.code === SCHEDULED_MONITOR_UNAVAILABLE_CODE
  ));
  assert.equal(storeConstructions, 0);
  assert.equal(lookups, 0);
});

test('an invalid alert configuration does not stop an idle bounded monitoring cycle', async () => {
  const blobs = new FakeBlobStore();
  const names: string[] = [];
  const result = await runScheduledMonitorInvocation({
    deploy: { context: 'production' },
  }, {
    env: readyEnv({ [MONITOR_WEBHOOK_URL_ENV]: 'http://hooks.example/alert' }),
    blobStoreFactory: (name) => {
      names.push(name);
      return blobs;
    },
    lookup: async () => {
      throw new Error('An empty scheduled state must not perform a lookup.');
    },
  });
  assert.deepEqual(names, [SCHEDULED_MONITOR_STORE_NAME]);
  assert.deepEqual(result, {
    status: 'idle',
    stopReason: 'complete',
    processedDeliveries: 1,
    lookupDeliveries: 0,
    deferredDeliveries: 0,
    alertWebhook: { status: 'unavailable', attempted: 0, delivered: 0, rejected: 0, failed: 0 },
  });
  assert.equal(blobs.reads, 1);
  assert.equal(blobs.writes, 0);
});

test('Blob provider construction failures remain explicit and do not start lookups', async () => {
  let lookups = 0;
  await assert.rejects(runScheduledMonitorInvocation({
    deploy: { context: 'production' },
  }, {
    env: readyEnv(),
    blobStoreFactory: () => {
      throw new Error('fixture Blob provider unavailable');
    },
    lookup: async () => {
      lookups += 1;
      return {};
    },
  }), /fixture Blob provider unavailable/i);
  assert.equal(lookups, 0);
});
