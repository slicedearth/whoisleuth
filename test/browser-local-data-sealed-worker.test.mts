import assert from 'node:assert/strict';
import { test } from 'node:test';
import { richBulkSessionStore } from './bulk-session-fixture.mts';
import { createBrowserWorkspaceEncryption, unlockBrowserWorkspaceEncryption } from '../frontend/src/lib/browser-workspace-encryption.ts';
import {
  BrowserLocalDataError, decodeLocalDataSnapshots, prepareLocalDataContent, type BrowserLocalDataCodec, type CapturedLocalDataCollection, type PreparedLocalDataContent,
} from '../frontend/src/lib/browser-local-data.ts';
import { BULK_SESSIONS_COLLECTION } from '../frontend/src/lib/browser-local-data-definitions.ts';
import { decodeBrowserLocalDataSnapshots } from '../frontend/src/lib/browser-local-data-worker.ts';
import { prepareBrowserLocalDataContent } from '../frontend/src/lib/browser-local-data-preparation.ts';
import { runLocalDataWorkerRequest, type LocalDataWorkerRequest } from '../frontend/src/lib/browser-local-data-worker-model.ts';
import { BROWSER_WORKER_OPERATION_TIMEOUT_MS } from '../frontend/src/lib/browser-worker-operation.ts';

// An encrypted workspace may use the local worker for plain work only. Its keys, and the decision to trust a record, stay in the page.

const ID = '00000000-0000-4000-8000-000000000001', PASSPHRASE = 'synthetic workspace fixture phrase', NOW = '2026-09-01T00:00:00.000Z';
const encryption = await createBrowserWorkspaceEncryption(ID, PASSPHRASE);
const unlock = () => unlockBrowserWorkspaceEncryption(ID, encryption, PASSPHRASE);
const DEFINITION = BULK_SESSIONS_COLLECTION, DOCUMENT = DEFINITION.normalize(richBulkSessionStore(600));
const has = (code: string) => (cause: unknown) => cause instanceof BrowserLocalDataError && cause.code === code;
/** A failed preparation says that nothing was saved, and keeps the reason. */
const notPrepared = (code: string) => (cause: unknown) => has('LOCAL_DATA_PREPARATION_FAILED')(cause) && has(code)((cause as Error).cause);

class ControlledWorker {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  message: LocalDataWorkerRequest | undefined;
  terminated = 0;
  private markPosted!: () => void;
  readonly posted = new Promise<void>(resolve => { this.markPosted = resolve; });
  postMessage(value: LocalDataWorkerRequest, transfer: Transferable[] = []) { this.message = structuredClone(value, { transfer }); this.markPosted(); }
  terminate() { this.terminated += 1; }
  reply(value: unknown) { this.onmessage?.(new MessageEvent('message', { data: value })); }
  fail() { this.onerror?.({ preventDefault() {} } as ErrorEvent); }
  factory = () => this as unknown as Worker;
}

function captured({ records, digest, serializedBytes }: PreparedLocalDataContent, codec: BrowserLocalDataCodec): CapturedLocalDataCollection {
  return { records: [...records], manifest: {
    collection: DEFINITION.id, schemaVersion: DEFINITION.schemaVersion, codec: codec.id, revision: 1, recordCount: records.length, serializedBytes, digest,
    source: 'application', updatedAt: NOW, legacyKey: DEFINITION.legacyKey, legacyDigest: null,
  } };
}

async function saved() {
  const unlocked = await unlock(), { codec } = unlocked;
  return { ...unlocked, capture: captured(await prepareLocalDataContent(DEFINITION, DOCUMENT, codec), codec) };
}

/** Every value in a message, so that a key or a sealed record in it cannot be overlooked. */
function* values(value: unknown): Generator<unknown> {
  yield value;
  if (value && typeof value === 'object' && !ArrayBuffer.isView(value)) for (const child of Object.values(value)) yield* values(child);
}
function assertNothingSecret(message: unknown, capture?: CapturedLocalDataCollection) {
  const sent = [...values(message)], sealed = new Set(capture?.records.flatMap(record => [record.payload, record.lookupKey]) ?? []);
  assert.ok(sent.length > 3);
  assert.equal(sent.some(value => value instanceof CryptoKey || typeof value === 'function' || value === PASSPHRASE), false);
  assert.equal(sent.some(value => typeof value === 'string' && sealed.has(value)), false);
}

test('a sealed read sends the worker opened records without any key, and accepts only records that the page can confirm', async () => {
  const { codec, capture } = await saved(), worker = new ControlledWorker();
  const pending = decodeBrowserLocalDataSnapshots([DEFINITION], [capture], codec, { createWorker: worker.factory });
  await worker.posted;
  assert.equal(worker.message!.kind, 'read');
  assertNothingSecret(worker.message, capture);
  const response = await runLocalDataWorkerRequest(worker.message!);
  worker.reply(response);
  assert.deepEqual(await pending, [DOCUMENT]);
  assert.equal(worker.terminated, 1);

  assert.equal(response.kind, 'read');
  if (response.kind !== 'read') return;
  const [entry] = response.collections, ids = entry!.ids;
  for (const [name, collections] of Object.entries({
    'another identifier': [{ ...entry, ids: ids.map((id, index) => index ? id : `${id}x`) }],
    'too few identifiers': [{ ...entry, ids: ids.slice(1) }],
    'no document': [{ ...entry, document: null }],
    'another collection': [{ ...entry, collection: 'cases' }],
    'no collection': [],
  })) {
    const other = new ControlledWorker();
    const rejected = assert.rejects(decodeBrowserLocalDataSnapshots([DEFINITION], [capture], codec, { createWorker: other.factory }), has('LOCAL_DATA_INTEGRITY'), name);
    await other.posted; other.reply({ kind: 'read', collections }); await rejected;
    assert.equal(other.terminated, 1, name);
  }
});

test('a damaged sealed record is refused before a worker receives anything', async () => {
  const { codec, capture } = await saved(), [first, ...rest] = capture.records;
  const payload = first!.payload.replace(/.(?=.{40}$)/u, character => character === 'A' ? 'B' : 'A');
  const worker = new ControlledWorker();
  await assert.rejects(decodeBrowserLocalDataSnapshots([DEFINITION], [{ ...capture, records: [{ ...first!, payload }, ...rest] }], codec, { createWorker: worker.factory }), has('LOCAL_DATA_INTEGRITY'));
  assert.equal(worker.message, undefined);
});

test('locking ends sealed work in the worker at once, and a late reply changes nothing', async () => {
  for (const start of [
    (codec: BrowserLocalDataCodec, capture: CapturedLocalDataCollection, worker: ControlledWorker) =>
      decodeBrowserLocalDataSnapshots([DEFINITION], [capture], codec, { createWorker: worker.factory }),
    (codec: BrowserLocalDataCodec, _capture: CapturedLocalDataCollection, worker: ControlledWorker) =>
      prepareBrowserLocalDataContent(DEFINITION, DOCUMENT, codec, { createWorker: worker.factory }),
  ]) {
    const { codec, lock, capture } = await saved(), worker = new ControlledWorker();
    const rejected = assert.rejects(start(codec, capture, worker), has('LOCAL_DATA_LOCKED'));
    await worker.posted;
    const response = await runLocalDataWorkerRequest(worker.message!), { onmessage } = worker;
    assert.equal(worker.terminated, 0);
    lock();
    assert.equal(worker.terminated, 1);
    onmessage?.(new MessageEvent('message', { data: response }));
    await rejected;
    const after = new ControlledWorker();
    await assert.rejects(start(codec, capture, after), BrowserLocalDataError);
    assert.equal(after.message, undefined);
  }
});

test('the page seals what the worker packed, and refuses a reply that is incomplete or not bounded', async () => {
  const { codec } = await unlock(), worker = new ControlledWorker();
  const pending = prepareBrowserLocalDataContent(DEFINITION, DOCUMENT, codec, { createWorker: worker.factory });
  await worker.posted;
  assert.equal(worker.message!.kind, 'pack');
  assertNothingSecret(worker.message);
  const response = await runLocalDataWorkerRequest(worker.message!);
  worker.reply(response);
  const content = await pending;
  assert.deepEqual(await decodeLocalDataSnapshots([DEFINITION], [captured(content, codec)], codec), [DOCUMENT]);
  assert.equal(response.kind, 'packed');
  if (response.kind !== 'packed') return;
  const [record] = response.content.records;
  for (const [name, reply] of Object.entries({
    'another collection': { ...response, collection: 'cases' },
    'too many bytes': { ...response, content: { ...response.content, serializedBytes: DEFINITION.maximumBytes + 1 } },
    'too many records': { ...response, content: { ...response.content, records: Array(DEFINITION.maximumRecords + 1).fill(record) } },
    'text instead of bytes': { ...response, content: { ...response.content, records: [{ ...record, bytes: 'text' }] } },
    'an empty record': { ...response, content: { ...response.content, records: [{ ...record, bytes: new Uint8Array() }] } },
    'no content': { kind: 'packed', collection: DEFINITION.id },
  })) {
    const other = new ControlledWorker();
    const rejected = assert.rejects(prepareBrowserLocalDataContent(DEFINITION, DOCUMENT, codec, { createWorker: other.factory }), notPrepared('LOCAL_DATA_INTEGRITY'), name);
    await other.posted; other.reply(reply); await rejected;
  }
});

/** The same codec, counting what the page reads or seals by itself. */
function counting(codec: BrowserLocalDataCodec, onuse: () => void = () => {}) {
  const page = { decoded: 0, encoded: 0 };
  return { page, codec: {
    ...codec,
    decode: input => { page.decoded += 1; onuse(); return codec.decode(input); },
    encode: input => { page.encoded += 1; onuse(); return codec.encode(input); },
  } satisfies BrowserLocalDataCodec };
}
type Options = Readonly<{ createWorker: () => Worker; signal?: AbortSignal }>;
const ROUTES = {
  read: (codec: BrowserLocalDataCodec, capture: CapturedLocalDataCollection, options: Options): Promise<unknown> => decodeBrowserLocalDataSnapshots([DEFINITION], [capture], codec, options),
  save: (codec: BrowserLocalDataCodec, _capture: CapturedLocalDataCollection, options: Options): Promise<unknown> => prepareBrowserLocalDataContent(DEFINITION, DOCUMENT, codec, options),
} as const;
const blocked = () => { throw new Error('private-environment-path'); };
const aborted = (cause: unknown) => cause instanceof DOMException && cause.name === 'AbortError';

test('sealed work continues in the page only when no worker could be constructed', async () => {
  const { codec, capture } = await saved(), read = counting(codec), save = counting(codec);
  assert.deepEqual(await ROUTES.read(read.codec, capture, { createWorker: blocked }), [DOCUMENT]);
  assert.equal(read.page.decoded, capture.records.length);
  const content = await prepareBrowserLocalDataContent(DEFINITION, DOCUMENT, save.codec, { createWorker: blocked });
  assert.equal(save.page.encoded, content.records.length);
  assert.deepEqual(await decodeLocalDataSnapshots([DEFINITION], [captured(content, codec)], codec), [DOCUMENT]);
});

for (const [route, start] of Object.entries(ROUTES)) {
  test(`a sealed ${route} that fails after its worker received the records is reported and never repeated in the page`, async context => {
    const { codec, capture } = await saved(), failed = route === 'read' ? 'LOCAL_DATA_READ_FAILED' : 'LOCAL_DATA_PREPARATION_FAILED';
    context.mock.timers.enable({ apis: ['setTimeout'] });
    for (const [mode, act, expected] of [
      ['error', worker => worker.fail(), has(failed)],
      ['unreadable message', worker => worker.onmessageerror?.(), has(failed)],
      ['timeout', () => context.mock.timers.tick(BROWSER_WORKER_OPERATION_TIMEOUT_MS), has(failed)],
      ['cancellation', (_worker, controller) => controller.abort(), aborted],
      ['incomplete reply', worker => worker.reply({ kind: route === 'read' ? 'read' : 'packed', collection: DEFINITION.id }), route === 'read' ? has('LOCAL_DATA_INTEGRITY') : notPrepared('LOCAL_DATA_INTEGRITY')],
      ['reported failure', worker => worker.reply({ kind: 'error', code: 'LOCAL_DATA_BYTE_LIMIT', detail: 'The saved records are too large.' }), route === 'read' ? has('LOCAL_DATA_BYTE_LIMIT') : notPrepared('LOCAL_DATA_BYTE_LIMIT')],
    ] as readonly [string, (worker: ControlledWorker, controller: AbortController) => void, (cause: unknown) => boolean][]) {
      const worker = new ControlledWorker(), controller = new AbortController(), used = counting(codec);
      const rejected = assert.rejects(start(used.codec, capture, { createWorker: worker.factory, signal: controller.signal }), expected, mode);
      await worker.posted;
      act(worker, controller);
      await rejected;
      assert.deepEqual(used.page, { decoded: 0, encoded: 0 }, mode);
      assert.equal(worker.terminated, 1, mode);
    }
  });

  test(`cancelling or locking around the page's own sealed ${route} gives no result`, async () => {
    const { codec, lock, capture } = await saved(), before = new AbortController(), during = new AbortController(), unused = counting(codec);
    await assert.rejects(start(unused.codec, capture, { signal: before.signal, createWorker: () => { before.abort(); return blocked(); } }), aborted);
    assert.deepEqual(unused.page, { decoded: 0, encoded: 0 });
    await assert.rejects(start(counting(codec, () => during.abort()).codec, capture, { signal: during.signal, createWorker: blocked }), aborted);
    await assert.rejects(start(counting(codec, lock).codec, capture, { createWorker: blocked }), has('LOCAL_DATA_LOCKED'));
  });
}
