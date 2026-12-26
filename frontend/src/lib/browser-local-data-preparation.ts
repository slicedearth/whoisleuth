import { BrowserWorkerUnavailableError, runBrowserWorkerOperation } from './browser-worker-operation.ts';
import {
  BrowserLocalDataError, prepareLocalDataContent, plaintextJsonCodec, assertPreparedLocalDataContent, encodeLocalDataRecords,
  requireUsableCodec, workerSignal,
  type AnyLocalDataCollectionDefinition, type BrowserLocalDataCodec, type CapturedLocalDataCollection, type EditedLocalDataContent, type PreparedLocalDataContent,
} from './browser-local-data-content.ts';
import { confirmSealedLocalData, openSealedLocalData } from './browser-local-data-sealed.ts';
import type { BrandProfileFileMerge, LocalDataWorkerRequest, LocalDataWorkerResponse, PackedLocalDataCollection } from './browser-local-data-worker-model.ts';
import type { BrandProfile } from './analysis/brand-profile-model.ts';
import { MAX_PROFILE_IMPORT_BYTES } from '../../../packages/contracts/workspace-portability.mts';

type LocalWorkerOptions = Readonly<{ createWorker?: () => Worker; signal?: AbortSignal; transfer?: readonly Transferable[] }>;

function preparationFailure(cause: unknown): never {
  if (cause instanceof DOMException && cause.name === 'AbortError') throw cause;
  throw new BrowserLocalDataError('LOCAL_DATA_PREPARATION_FAILED', cause instanceof Error ? cause.message : 'Browser-local preparation failed. No changes were saved.', { cause });
}

async function runPreparation<Result>(
  request: LocalDataWorkerRequest,
  readResult: (reply: LocalDataWorkerResponse | null) => Result,
  options: LocalWorkerOptions,
): Promise<Result> {
  function readResponse(value: unknown): Result {
    const reply = value as LocalDataWorkerResponse | null;
    if (reply?.kind === 'error' && typeof reply.code === 'string' && typeof reply.detail === 'string') {
      throw new BrowserLocalDataError(reply.code, reply.detail);
    }
    return readResult(reply);
  }
  try {
    if (options.signal?.aborted) throw new DOMException('Browser-local preparation was cancelled.', 'AbortError');
    if (!options.createWorker && typeof Worker === 'undefined') {
      const { runLocalDataWorkerRequest } = await import('./browser-local-data-worker-model.ts');
      if (options.signal?.aborted) throw new DOMException('Browser-local preparation was cancelled.', 'AbortError');
      const response = await runLocalDataWorkerRequest(request);
      if (options.signal?.aborted) throw new DOMException('Browser-local preparation was cancelled.', 'AbortError');
      return readResponse(response);
    }
    return await runBrowserWorkerOperation(request, {
      ...options, readResponse,
      createWorker: options.createWorker ?? (() => new Worker(new URL('./workers/browser-local-data.worker.ts', import.meta.url), { type: 'module', name: 'browser-local-data-preparation' })),
      messages: {
        cancelled: 'Browser-local preparation was cancelled.',
        unavailable: 'The browser-local preparation worker is unavailable. No changes were saved.',
        timeout: 'Browser-local preparation did not finish. No changes were saved.',
        unreadable: 'Browser-local preparation returned unreadable data. No changes were saved.',
        send: 'The selected data could not be sent for local preparation. No changes were saved.',
      },
    });
  } catch (cause) {
    preparationFailure(cause);
  }
}

const readPackedCollection = (definition: AnyLocalDataCollectionDefinition, reply: LocalDataWorkerResponse | null) =>
  readPackedRecords(definition, reply?.kind === 'packed' && reply.collection === definition.id ? reply.content : null);

function readPackedRecords(definition: AnyLocalDataCollectionDefinition, content: PackedLocalDataCollection | null | undefined): PackedLocalDataCollection {
  if (!content || !Number.isSafeInteger(content.serializedBytes) || content.serializedBytes < 0 || content.serializedBytes > definition.maximumBytes
    || !Array.isArray(content.records) || content.records.length > definition.maximumRecords
    || content.records.some(record => !(record?.bytes instanceof Uint8Array) || !record.bytes.length || record.bytes.length > definition.maximumBytes)) {
    throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'Browser-local preparation returned an incomplete or unexpected collection.');
  }
  return content;
}

/** Explicit imports and larger verified collections share preparation. */
export async function prepareBrowserLocalDataContent(
  definition: AnyLocalDataCollectionDefinition, input: unknown, codec: BrowserLocalDataCodec,
  { update = false, ...options }: LocalWorkerOptions & Readonly<{ update?: boolean }> = {},
): Promise<PreparedLocalDataContent> {
  const requirePending = () => { if (options.signal?.aborted) throw new DOMException('Browser-local preparation was cancelled.', 'AbortError'); };
  requirePending();
  const work = { collection: definition.id, input, ...(update ? { update } : {}) };
  const { sealed } = codec, local = () => prepareLocalDataContent(definition, input, codec, { ...options, update }).catch(preparationFailure);
  if (codec !== plaintextJsonCodec && !sealed || (!options.createWorker && typeof Worker === 'undefined')) return local();
  const { BROWSER_LOCAL_COLLECTIONS } = await import('./browser-local-data-definitions.ts');
  if (!BROWSER_LOCAL_COLLECTIONS.some((canonical: object) => canonical === definition)) return local();
  // Without a worker, work that did not need one before continues here, by the same code. Any failure after that is reported.
  const withoutWorker = async (cause: unknown) => {
    if (!(cause instanceof BrowserLocalDataError && cause.cause instanceof BrowserWorkerUnavailableError)) throw cause;
    requirePending();
    const content = await local().catch(failure => { requireUsableCodec(codec); throw failure; });
    requirePending();
    requireUsableCodec(codec);
    return content;
  };
  if (sealed) {
    try {
      // The worker packs and bounds the records. Sealing them stays here with the keys.
      const packed = await runPreparation({ kind: 'pack', ...work },
        reply => readPackedCollection(definition, reply), { ...options, ...workerSignal(codec, options.signal) });
      const content = await encodeLocalDataRecords(definition, packed, codec, ({ id, bytes }) => sealed.seal({ collection: definition.id, id, bytes }), options.signal);
      requireUsableCodec(codec);
      const { records: _records, serializedBytes: _bytes, ...saved } = packed;
      return Object.freeze({ ...content, ...saved });
    } catch (cause) {
      requireUsableCodec(codec);
      if (cause instanceof BrowserLocalDataError) return withoutWorker(cause);
      return preparationFailure(cause);
    }
  }
  return runPreparation({ kind: 'prepare', ...work }, (reply) => {
    if (reply?.kind !== 'prepared' || reply.collection !== definition.id) {
      throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'Browser-local preparation returned an incomplete or unexpected collection.');
    }
    assertPreparedLocalDataContent(definition, reply.content, codec.id);
    return reply.content;
  }, options).catch(cause => { if (definition.openedSizeFactor) return withoutWorker(cause); throw cause; });
}

/**
 * Make one known change to a captured collection in a single worker: it reads the records, changes them and packs them again by
 * the same code that reads and saves them apart. Keys stay here, as they do for a read and a save. Null means that no worker
 * could be started and that nothing was sent to one. Every later failure is reported.
 */
export async function editBrowserLocalDataContent(
  definition: AnyLocalDataCollectionDefinition, capture: CapturedLocalDataCollection, codec: BrowserLocalDataCodec, change: unknown, options: LocalWorkerOptions = {},
): Promise<EditedLocalDataContent | null> {
  const { sealed } = codec;
  if (codec !== plaintextJsonCodec && !sealed || (!options.createWorker && typeof Worker === 'undefined')) return null;
  const { BROWSER_LOCAL_COLLECTIONS } = await import('./browser-local-data-definitions.ts');
  if (!BROWSER_LOCAL_COLLECTIONS.some((canonical: object) => canonical === definition)) return null;
  const incomplete = () => new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'Browser-local preparation returned an incomplete or unexpected collection.');
  const readEdited = (reply: LocalDataWorkerResponse | null) => {
    if (reply?.kind !== 'edited' || reply.collection !== definition.id || !reply.document || typeof reply.document !== 'object') throw incomplete();
    if (sealed && (!Array.isArray(reply.ids) || reply.ids.length !== capture.records.length)) throw incomplete();
    const { outcome } = reply;
    // Equal plain records are recognised by their digest when they are saved, so only sealed ones may be reported as unchanged.
    // Records of an earlier format are never up to date.
    if (outcome?.kind === 'unchanged' && sealed && !('content' in outcome) && capture.manifest.schemaVersion === definition.schemaVersion) return reply;
    if (outcome?.kind === 'packed' && sealed) readPackedRecords(definition, outcome.content);
    else if (outcome?.kind === 'prepared' && !sealed) assertPreparedLocalDataContent(definition, outcome.content, codec.id);
    else throw incomplete();
    return reply;
  };
  try {
    const opened = sealed ? await openSealedLocalData(definition, capture, codec, sealed) : null;
    const work = { kind: 'edit' as const, collection: definition.id, change };
    const { document, measurement, ids, outcome } = await runPreparation(opened ? { ...work, opened } : { ...work, captured: capture }, readEdited,
      { ...options, ...workerSignal(codec, options.signal), ...(opened ? { transfer: opened.records.map(({ buffer }) => buffer) } : {}) });
    const edited = { document, ...(measurement === undefined ? {} : { measurement }) };
    if (outcome.kind === 'prepared') return { ...edited, outcome: 'prepared', content: outcome.content };
    if (!sealed) throw incomplete();
    await confirmSealedLocalData(definition, capture, ids, sealed);
    const saved = outcome.kind === 'unchanged' ? { outcome: outcome.kind } : { outcome: 'prepared' as const,
      content: await encodeLocalDataRecords(definition, outcome.content, codec, ({ id, bytes }) => sealed.seal({ collection: definition.id, id, bytes }), options.signal) };
    requireUsableCodec(codec);
    return { ...edited, ...saved };
  } catch (cause) {
    requireUsableCodec(codec);
    if (cause instanceof BrowserLocalDataError && cause.cause instanceof BrowserWorkerUnavailableError) {
      if (options.signal?.aborted) throw new DOMException('Browser-local preparation was cancelled.', 'AbortError');
      return null;
    }
    // A record that cannot be read and a change that is refused keep their own reasons.
    if (cause instanceof BrowserLocalDataError) throw cause.cause instanceof BrowserLocalDataError ? cause.cause : cause;
    return preparationFailure(cause);
  }
}

/** Measure captured records in a worker that receives no key and saves nothing. Nothing is returned when no worker can be used. */
export async function measureBrowserLocalDataContent(
  definition: AnyLocalDataCollectionDefinition, capture: CapturedLocalDataCollection, codec: BrowserLocalDataCodec, options: LocalWorkerOptions = {},
): Promise<unknown> {
  const { sealed } = codec;
  if (codec !== plaintextJsonCodec && !sealed || (!options.createWorker && typeof Worker === 'undefined')) return undefined;
  const opened = sealed ? await openSealedLocalData(definition, capture, codec, sealed) : null, work = { kind: 'measure' as const, collection: definition.id };
  return runPreparation(opened ? { ...work, opened } : { ...work, captured: capture }, reply => {
    if (reply?.kind !== 'measured' || reply.collection !== definition.id) throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'Browser-local preparation returned an incomplete or unexpected collection.');
    return reply.measurement;
  }, { ...options, createWorker: options.createWorker ?? (() => new Worker(new URL('./workers/browser-local-data.worker.ts', import.meta.url), { type: 'module', name: 'browser-local-data-measurement' })), ...workerSignal(codec, options.signal), ...(opened ? { transfer: opened.records.map(({ buffer }) => buffer) } : {}) });
}

export async function mergeBrowserBrandProfileFile(
  current: readonly BrandProfile[], file: Blob, options: LocalWorkerOptions = {},
): Promise<BrandProfileFileMerge> {
  if (file.size > MAX_PROFILE_IMPORT_BYTES) throw new Error(`Profile imports are limited to ${MAX_PROFILE_IMPORT_BYTES / 1024 / 1024} MiB.`);
  return runPreparation({ kind: 'import-profiles', current, file, nowIso: new Date().toISOString() }, (reply) => {
    if (reply?.kind !== 'profiles-merged' || !reply.result || !Array.isArray(reply.result.profiles)
      || ![reply.result.added, reply.result.updated, reply.result.skipped].every((count) => Number.isSafeInteger(count) && count >= 0)) {
      throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'Profile import returned an incomplete or unexpected collection.');
    }
    return reply.result;
  }, options);
}
