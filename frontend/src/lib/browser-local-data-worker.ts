import { BrowserWorkerUnavailableError, runBrowserWorkerOperation } from './browser-worker-operation.ts';
import { DEFERRED_MODULE_RECOVERY_DETAIL, loadDeferredModule } from './deferred-module.ts';
import {
  BrowserLocalDataError,
  LOCAL_DATA_WORKER_MINIMUM_BYTES,
  attachLocalDataMeasurement,
  decodeLocalDataSnapshots,
  openedLocalDataSize,
  plaintextJsonCodec,
  readLocalDataRecords,
  requireUsableCodec,
  verifyLocalDataCapture,
  workerSignal,
  type BrowserLocalDataCodec,
  type CapturedLocalDataCollection,
  type LocalDataCollectionDefinition,
} from './browser-local-data-content.ts';
import type { LocalDataWorkerRequest, LocalDataWorkerResponse, OpenedLocalDataDocument } from './browser-local-data-worker-model.ts';

type LocalWorkerOptions = Readonly<{ createWorker?: () => Worker; signal?: AbortSignal }>;

export async function loadBrowserLocalDataPreparation(options: Readonly<{ signal?: AbortSignal }> = {}) {
  try { return await loadDeferredModule(() => import('./browser-local-data-preparation.ts'), options); }
  catch (cause) {
    if (options.signal?.aborted) throw new DOMException('Browser-local preparation was cancelled.', 'AbortError');
    throw new BrowserLocalDataError('LOCAL_DATA_PREPARATION_FAILED', `Local preparation is unavailable. No changes were saved. ${DEFERRED_MODULE_RECOVERY_DETAIL}`, { cause });
  }
}

/**
 * Read verified collections. Larger ones are checked and rebuilt in a worker by the same code. For a sealed codec the page
 * authenticates and opens the records itself, so that no key leaves it, and stops the worker as soon as the codec is locked.
 */
export async function decodeBrowserLocalDataSnapshots<T>(
  definitions: readonly LocalDataCollectionDefinition<T>[],
  captured: readonly CapturedLocalDataCollection[],
  codec: BrowserLocalDataCodec,
  options: LocalWorkerOptions = {},
): Promise<T[]> {
  const requirePending = () => { if (options.signal?.aborted) throw new DOMException('Browser-local verification was cancelled.', 'AbortError'); };
  requirePending();
  const local = () => decodeLocalDataSnapshots(definitions, captured, codec), { sealed } = codec;
  const storedBytes = captured.map(({ records }) => records.reduce((total, record) => total + record.payloadBytes, 0));
  const total = (sizes: readonly number[]) => sizes.reduce((sum, size) => sum + size, 0);
  // Small collections and custom codecs/definitions use the same local decoder.
  if ((!options.createWorker && typeof Worker === 'undefined') || (codec !== plaintextJsonCodec && !sealed) || captured.length !== definitions.length
    || total(storedBytes.map((bytes, index) => openedLocalDataSize(definitions[index]!, bytes))) < LOCAL_DATA_WORKER_MINIMUM_BYTES) return local();
  const { BROWSER_LOCAL_COLLECTIONS } = await import('./browser-local-data-definitions.ts');
  if (definitions.some((definition) => !BROWSER_LOCAL_COLLECTIONS.some((canonical: object) => canonical === definition))) return local();
  const run = <Result>(request: LocalDataWorkerRequest, transfer: readonly Transferable[], readResult: (reply: LocalDataWorkerResponse | null) => Result) =>
    runBrowserWorkerOperation<LocalDataWorkerRequest, Result>(request, {
      ...options, transfer,
      ...workerSignal(codec, options.signal),
      createWorker: options.createWorker ?? (() => new Worker(new URL('./workers/browser-local-data.worker.ts', import.meta.url), { type: 'module', name: 'browser-local-data-verification' })),
      messages: {
        cancelled: 'Browser-local verification was cancelled.',
        unavailable: 'The browser-local verification worker is unavailable. Retry to load the saved records.',
        timeout: 'Browser-local verification did not finish. Saved records were not changed.',
        unreadable: 'Browser-local verification returned unreadable data. Saved records were not changed.',
        send: 'The saved records could not be sent for local verification. Saved records were not changed.',
      },
      readResponse(value) {
        const reply = value as LocalDataWorkerResponse | null;
        if (reply?.kind === 'error' && typeof reply.code === 'string' && typeof reply.detail === 'string') {
          throw new BrowserLocalDataError(reply.code, reply.detail);
        }
        return readResult(reply);
      },
    });
  const incomplete = () => new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'Browser-local verification returned an incomplete or unexpected snapshot.');
  // Each document has passed its owning definition in the worker.
  const readDocuments = (entries: readonly OpenedLocalDataDocument[] | undefined): T[] => {
    if (!Array.isArray(entries) || entries.length !== definitions.length || entries.some((entry, index) => !entry
      || entry.collection !== definitions[index]!.id || !entry.document || typeof entry.document !== 'object')) throw incomplete();
    for (const { document, measurement } of entries) attachLocalDataMeasurement(document as object, measurement);
    return entries.map((entry) => entry.document) as T[];
  };
  try {
    if (!sealed) return await run({ kind: 'decode', input: { captured } }, [], reply => readDocuments(reply?.kind === 'decoded' ? reply.documents : undefined));
    const collections = await Promise.all(captured.map(async (capture, index) => {
      const definition = definitions[index]!;
      await verifyLocalDataCapture(definition, capture, codec);
      return { manifest: capture.manifest, records: await readLocalDataRecords(definition, capture.records,
        record => sealed.open({ collection: definition.id, lookupKey: record.lookupKey, payload: record.payload, maximumBytes: definition.maximumBytes })) };
    }));
    // The opened bytes move to the worker, so the page keeps no second copy of them.
    const { entries, documents } = await run({ kind: 'read', collections }, collections.flatMap(({ records }) => records.map(({ buffer }) => buffer)), reply => {
      const entries = reply?.kind === 'read' ? reply.collections : undefined, documents = readDocuments(entries);
      if (entries!.some(({ ids }, index) => !Array.isArray(ids) || ids.length !== captured[index]!.records.length)) throw incomplete();
      return { entries: entries!, documents };
    });
    for (const [index, { ids }] of entries.entries()) {
      const definition = definitions[index]!, { records } = captured[index]!;
      await readLocalDataRecords(definition, ids.map((id, place) => ({ id, lookupKey: records[place]!.lookupKey })),
        record => sealed.confirm({ collection: definition.id, ...record }));
    }
    requireUsableCodec(codec);
    return documents;
  } catch (cause) {
    requireUsableCodec(codec);
    // Without a worker, work that a page of this size can do itself continues here, by the same code. Any failure after that is
    // reported instead, because the worker may already have read everything.
    if (cause instanceof BrowserWorkerUnavailableError && (sealed || total(storedBytes) < LOCAL_DATA_WORKER_MINIMUM_BYTES)) {
      requirePending();
      const documents = await local().catch(failure => { requireUsableCodec(codec); throw failure; });
      requirePending();
      requireUsableCodec(codec);
      return documents;
    }
    if (cause instanceof BrowserLocalDataError || (cause instanceof DOMException && cause.name === 'AbortError')) throw cause;
    throw new BrowserLocalDataError('LOCAL_DATA_READ_FAILED', cause instanceof Error ? cause.message : 'Browser-local verification failed. Saved records were not changed.');
  }
}
