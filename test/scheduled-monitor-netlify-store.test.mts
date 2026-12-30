import { requiredValue } from './value-assertions.mts';
import { randomBytes } from 'node:crypto';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { getStore } from '@netlify/blobs';
import {
  createNetlifyBlobVersionedTextStore,
  MAX_BLOB_KEY_BYTES,
} from '../lib/scheduled-monitor-netlify-store.mts';
import type { NetlifyBlobStore } from '../lib/scheduled-monitor-netlify-store.mts';
import { MAX_ENVELOPE_BYTES } from '../lib/scheduled-monitor-crypto.mts';
import { ScheduledMonitorRepository } from '../lib/scheduled-monitor-repository.mts';
import { deferred } from './deferred.mts';

type BlobRead = Awaited<ReturnType<NetlifyBlobStore['getWithMetadata']>>;
type BlobReadCall = { key: string; options: Parameters<NetlifyBlobStore['getWithMetadata']>[1] };
type BlobWriteCall = {
  key: string;
  value: string;
  options: { onlyIfNew: true } | { onlyIfMatch: string };
};

class FakeBlobStore implements NetlifyBlobStore {
  entry: BlobRead = null;
  reads: BlobReadCall[] = [];
  writes: BlobWriteCall[] = [];

  async getWithMetadata(
    key: string,
    options: BlobReadCall['options'],
  ): Promise<BlobRead> {
    this.reads.push({ key, options });
    return this.entry;
  }

  async set(
    key: string,
    value: string,
    options: BlobWriteCall['options'],
  ): Promise<{ modified: unknown }> {
    this.writes.push({ key, value, options });
    return { modified: true };
  }
}

function blobStream(value: string): ReadableStream<Uint8Array> {
  return new Blob([value]).stream();
}

describe('scheduled monitoring Netlify Blobs adapter', () => {
  test('cancels a held body without waiting for an uncooperative cancellation promise', async () => {
    const controller = new AbortController();
    const reached = deferred<void>();
    let cancelled = 0;
    const blobs = new FakeBlobStore();
    blobs.entry = { etag: '"v1"', data: {
      getReader: () => ({
        read: () => { reached.resolve(); return new Promise(() => {}); },
        cancel: () => { cancelled += 1; return new Promise(() => {}); },
      }),
    } };
    const pending = createNetlifyBlobVersionedTextStore(blobs).read('state', { signal: controller.signal });
    await reached.promise;
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.ok(cancelled > 0);
  });

  test('disposes of a response arriving after its read was cancelled', async () => {
    const controller = new AbortController();
    const reached = deferred<void>();
    const response = deferred<BlobRead>();
    const blobs = new FakeBlobStore();
    blobs.getWithMetadata = () => { reached.resolve(); return response.promise; };
    const pending = createNetlifyBlobVersionedTextStore(blobs).read('state', { signal: controller.signal });
    await reached.promise;
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    const cancelled = deferred<void>();
    response.resolve({ etag: '"v1"', data: new ReadableStream({ cancel() { cancelled.resolve(); } }) });
    await cancelled.promise;
  });
  test('uses a strongly consistent stream read and maps a missing Blob to an empty snapshot', async () => {
    const blobs = new FakeBlobStore();
    const store = createNetlifyBlobVersionedTextStore(blobs);
    assert.deepEqual(await store.read('whoisleuth:scheduled-monitor'), {
      value: null,
      version: null,
    });
    assert.deepEqual(blobs.reads, [{
      key: 'whoisleuth:scheduled-monitor',
      options: { consistency: 'strong', type: 'stream' },
    }]);
  });

  test('preserves bounded ciphertext and the opaque ETag returned by Netlify', async () => {
    const blobs = new FakeBlobStore();
    blobs.entry = { data: blobStream('{"ciphertext":"opaque"}'), etag: 'W/"opaque-version"' };
    const store = createNetlifyBlobVersionedTextStore(blobs);
    assert.deepEqual(await store.read('state'), {
      value: '{"ciphertext":"opaque"}',
      version: 'W/"opaque-version"',
    });
  });

  test('only a matching strong validator can confirm a bodyless conditional read', async () => {
    const blobs = new FakeBlobStore();
    const store = createNetlifyBlobVersionedTextStore(blobs);
    blobs.entry = { data: null, etag: '"v1"' };
    assert.equal(await store.readIfChanged('state', '"v1"'), 'unchanged');
    assert.equal(blobs.reads.at(-1)?.options.etag, '"v1"');
    await assert.rejects(store.readIfChanged('state', '"different"'), TypeError);

    for (const version of ['W/"v1"', '*', '"v1", "v2"']) {
      blobs.entry = { data: blobStream('ciphertext'), etag: '"v2"' };
      assert.deepEqual(await store.readIfChanged('state', version), { value: 'ciphertext', version: '"v2"' });
      assert.equal(blobs.reads.at(-1)?.options.etag, undefined);
    }
  });

  test('creates only when absent and updates only when the observed ETag still matches', async () => {
    const blobs = new FakeBlobStore();
    const store = createNetlifyBlobVersionedTextStore(blobs);
    assert.equal(await store.compareAndSet('state', null, 'ciphertext-1'), true);
    assert.equal(await store.compareAndSet('state', '"v1"', 'ciphertext-2'), true);
    assert.deepEqual(blobs.writes, [
      { key: 'state', value: 'ciphertext-1', options: { onlyIfNew: true } },
      { key: 'state', value: 'ciphertext-2', options: { onlyIfMatch: '"v1"' } },
    ]);
  });

  test('returns a conditional-write conflict without retrying or overwriting unconditionally', async () => {
    const blobs = new FakeBlobStore();
    blobs.set = async (key, value, options) => {
      blobs.writes.push({ key, value, options });
      return { modified: false };
    };
    const store = createNetlifyBlobVersionedTextStore(blobs);
    assert.equal(await store.compareAndSet('state', '"stale"', 'ciphertext'), false);
    assert.deepEqual(requiredValue(blobs.writes[0]).options, { onlyIfMatch: '"stale"' });
  });

  test('SDK conditional responses distinguish successful writes, conflicts and provider failures', async () => {
    let status = 200;
    const writes: RequestInit[] = [];
    const blobs = getStore({
      name: 'fixture-monitor', siteID: 'fixture-site', token: '<example-token>',
      edgeURL: 'https://blobs.example',
      fetch: async (_input, init) => {
        writes.push(init ?? {});
        return new Response('', { status, headers: { etag: '"next"' } });
      },
    });
    const store = createNetlifyBlobVersionedTextStore(blobs);
    assert.equal(await store.compareAndSet('state', '"v1"', 'ciphertext'), true);
    status = 409;
    assert.equal(await store.compareAndSet('state', '"v1"', 'ciphertext'), false);
    status = 400;
    await assert.rejects(store.compareAndSet('state', '"v1"', 'ciphertext'), {
      name: 'BlobsInternalError', status: 400,
    });
    assert.equal(writes.length, 3);
    for (const write of writes) {
      assert.equal(write.method?.toLowerCase(), 'put');
      assert.equal(new Headers(write.headers).get('if-match'), '"v1"');
    }
  });

  test('an SDK resend after a lost reply is refused, and the repository still confirms its one saved write', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const stored: { body: string; etag: string }[] = [];
    const puts: number[] = [];
    const blobs = getStore({
      name: 'fixture-monitor', siteID: 'fixture-site', token: '<example-token>',
      edgeURL: 'https://blobs.example', uncachedEdgeURL: 'https://uncached.example',
      fetch: async (_input, init) => {
        const current = stored.at(-1), headers = new Headers(init?.headers);
        if (init?.method?.toLowerCase() !== 'put') {
          return current ? new Response(current.body, { headers: { etag: current.etag } }) : new Response(null, { status: 404 });
        }
        const refused = headers.get('if-none-match') === '*' ? Boolean(current) : headers.get('if-match') !== current?.etag;
        puts.push(refused ? 412 : 200);
        if (refused) return new Response(null, { status: 412 });
        stored.push({ body: String(init?.body), etag: `"v${stored.length + 1}"` });
        // The value is saved, but its reply never arrives. The SDK waits, then sends the same conditional write again.
        setImmediate(() => t.mock.timers.tick(5_000));
        throw new TypeError('connection reset');
      },
    });
    const repository = new ScheduledMonitorRepository<{ count: number }>({
      rawStore: createNetlifyBlobVersionedTextStore(blobs), encryptionKey: randomBytes(32).toString('base64'), namespace: 'fixture:monitor',
      emptyState: () => ({ count: 0 }), normalizeState: (value) => ({ count: Number((value as { count?: unknown }).count) }),
    });
    for (const expected of [1, 2]) {
      const outcome = await repository.update((state) => ({ state: { count: state.count + 1 }, result: state.count + 1 }));
      assert.deepEqual([outcome.result, outcome.state.count, (await repository.read()).count], [expected, expected, expected]);
    }
    assert.deepEqual(puts, [200, 412, 200, 412]);
  });

  test('rejects malformed stores, Blob keys, entries, versions, values, and write responses', async () => {
    assert.throws(
      () => createNetlifyBlobVersionedTextStore({} as NetlifyBlobStore),
      /Blob store is required/i,
    );

    const blobs = new FakeBlobStore();
    const store = createNetlifyBlobVersionedTextStore(blobs);
    for (const key of ['', '/state', 'bad\nkey', 'x'.repeat(MAX_BLOB_KEY_BYTES + 1)]) {
      await assert.rejects(store.read(key), /Blob key is invalid/i);
    }

    for (const entry of [
      {},
      { data: null, etag: '"v1"' },
      { data: blobStream('ciphertext'), etag: null },
      { data: blobStream('ciphertext'), etag: 'bad\netag' },
      { data: new Blob([new Uint8Array([0xc3, 0x28])]).stream(), etag: '"v1"' },
    ]) {
      blobs.entry = entry as NonNullable<BlobRead>;
      await assert.rejects(store.read('state'), TypeError);
    }

    const invalidMetadataStream = blobStream('ciphertext');
    blobs.entry = { data: invalidMetadataStream, etag: null } as NonNullable<BlobRead>;
    await assert.rejects(store.read('state'), TypeError);
    assert.equal(invalidMetadataStream.locked, false);

    let pulls = 0;
    let cancelled = false;
    blobs.entry = {
      etag: '"v1"',
      data: new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls += 1;
          controller.enqueue(new Uint8Array(pulls === 1 ? MAX_ENVELOPE_BYTES : 1));
        },
        cancel() { cancelled = true; },
      }),
    };
    await assert.rejects(store.read('state'), TypeError);
    assert.ok(pulls >= 2 && pulls <= 3);
    assert.equal(cancelled, true);

    await assert.rejects(store.compareAndSet('state', '', 'ciphertext'), /Blob version is invalid/i);
    await assert.rejects(
      store.compareAndSet('state', null, 'x'.repeat(MAX_ENVELOPE_BYTES + 1)),
      /Blob value is invalid/i,
    );
    blobs.set = async () => ({ modified: 'yes' });
    await assert.rejects(
      store.compareAndSet('state', null, 'ciphertext'),
      /invalid conditional-write result/i,
    );
  });

  test('propagates provider failures so repository retries remain bounded and visible', async () => {
    const blobs = new FakeBlobStore();
    blobs.getWithMetadata = async () => { throw new Error('provider unavailable'); };
    const store = createNetlifyBlobVersionedTextStore(blobs);
    await assert.rejects(store.read('state'), /provider unavailable/i);

    blobs.set = async () => { throw new Error('conditional write unavailable'); };
    await assert.rejects(
      store.compareAndSet('state', null, 'ciphertext'),
      /conditional write unavailable/i,
    );
  });
});
