import { boundedJsonLimitsForBytes, scanBoundedJson } from './bounded-json.ts';
import { IndexedDbLocalDataStorage, UnacknowledgedIndexedDbCommit, LOCAL_DATA_DATABASE_NAME } from './browser-indexeddb-storage.ts';
import {
  assertPreparedLocalDataContent,
  BrowserLocalDataError, plaintextJsonCodec, boundedIdentifier, normalizeDefinition,
  decodeLocalDataSnapshots, prepareLocalDataContent, encodeLocalDataRecords, assertLocalDataManifest, assertLocalDataManifestShape,
  openedLocalDataSize, requireUsableCodec, verifyLocalDataCapture, assertSerializedBound, byteLength, sha256, collectionBinaryReferences,
  captureBrowserLocalDataUpdateOptions, requirePendingLocalDataUpdate,
  collectionContentMatches, proposedManifest,
  LOCAL_DATA_OPERATION_TIMEOUT_MS, MAX_LOCAL_DATA_OPERATION_TIMEOUT_MS,
  MAX_LOCAL_DATA_CODEC_ID_LENGTH, MAX_LOCAL_DATA_COLLECTIONS,
  MAX_LOCAL_DATA_RECORD_ID_LENGTH, MAX_LOCAL_DATA_UPDATE_ATTEMPTS,
  LOCAL_DATA_WORKER_MINIMUM_BYTES, takeLocalDataMeasurement, localDataUpdateResult, readLocalDataRecords, BrowserLocalDataUpgradeError,
  type BrowserLocalDataUpgradeCollection, type BrowserLocalDataUpgradeReview, type BrowserLocalDataUpgradeSource,
  type BrowserStorage, type BrowserLocalDataCodec, type BrowserLocalDataCommitListener,
  type BrowserLocalDataSnapshotDecoder, type BrowserLocalDataPreparer,
  type BrowserLocalDataInitializationOptions, type BrowserLocalDataInitialization, type BrowserLocalDataReadOnly,
  type AnyLocalDataCollectionDefinition, type LocalDataCollectionDefinition,
  type BrowserLocalDataUpdater, type BrowserLocalDataEdit, type BrowserLocalDataEditor, type BrowserLocalDataMeasurer, type BrowserLocalDataUpdateOptions,
  type BrowserLocalDataBatchUpdate, type BrowserLocalDataBatchUpdateOptions, type LegacyRollbackCopyResult,
  type PreparedCollection, type PreparedBinaryFiles, type CollectionSnapshot,
  type BrowserLocalCommitState, type ExpectedManifest, type CapturedLocalDataCollection, type MeasuredLocalDataDocument,
} from './browser-local-data-content.ts';
import { confirmSealedLocalData, openSealedLocalData } from './browser-local-data-sealed.ts';
import { lockPlainData } from '../../../packages/workspace/locked-plain-data.mts';
import type { BrowserLocalBinaryCodec, BrowserLocalStoredBinary } from './browser-local-binaries.ts';
import { captureRetainedFiles, readRetainedFileReference, type RetainedFileInput, type RetainedFileReference } from '../../../packages/evidence/retained-file.mts';
import { MAX_SELECTED_FILES, MAX_SELECTED_FILE_TOTAL_BYTES } from '../../../packages/contracts/selected-file-limits.mts';
import { operationOutcome, type OperationOutcome } from '../../../packages/contracts/operation-outcome.mts';
import {
  localDataManifestMatches as manifestMatchesExpected,
  type LocalDataManifest as BrowserLocalCollectionManifest,
  type LocalDataBinaryChanges as PreparedBinaryChanges,
  type LocalDataStorage,
} from '../../../packages/workspace/local-data-storage.mts';
import { isNewerSection, narrowsWhenAdded, openingNeedsReview } from '../../../packages/workspace/workspace-upgrade.mts';

// Retain the established entry point; the implementations have separate owners.
export {
  LOCAL_DATA_DATABASE_NAME, LOCAL_DATA_DATABASE_VERSION,
  LOCAL_DATA_RECORD_STORE, LOCAL_DATA_MANIFEST_STORE, LOCAL_DATA_BINARY_STORE,
} from './browser-indexeddb-storage.ts';
export {
  BrowserLocalDataError, BrowserLocalDataUpgradeError, isExpectedBrowserLocalDataFailure,
  type BrowserLocalDataUpgradeCollection, type BrowserLocalDataUpgradeReview, type BrowserLocalDataUpgradeSource,
  LOCAL_DATA_OPERATION_TIMEOUT_MS, MAX_LOCAL_DATA_OPERATION_TIMEOUT_MS,
  MAX_LOCAL_DATA_COLLECTIONS, MAX_LOCAL_DATA_RECORDS_PER_COLLECTION,
  MAX_LOCAL_DATA_RECORD_ID_LENGTH, MAX_LOCAL_DATA_CODEC_ID_LENGTH,
  MAX_LOCAL_DATA_UPDATE_ATTEMPTS, localDataStorageRecords,
  captureBrowserLocalDataUpdateOptions, assertPreparedLocalDataContent,
  normalizeDefinition, decodeLocalDataJsonRecord, plaintextJsonCodec,
  decodeLocalDataSnapshots, prepareLocalDataContent, localDataUpdateResult,
  type BrowserLocalStoredRecord, type BrowserLocalCollectionManifest, type CapturedLocalDataCollection,
  type LocalDataRecord, type BrowserLocalDataInitializationOptions,
  type LocalDataCollectionDefinition, type AnyLocalDataCollectionDefinition,
  type EncodedLocalDataRecord, type DecodedLocalDataRecord, type BrowserLocalDataCodec,
  type PreparedLocalDataContent, type BrowserLocalDataUpdater, type BrowserLocalDataEdit, type BrowserLocalDataEditor, type BrowserLocalDataUpdateOptions,
  type BrowserLocalDataBatchUpdate, type BrowserLocalDataBatchUpdateOptions, type BrowserLocalDataPreparer, type BrowserLocalDataSnapshotDecoder,
  type AmendedLocalDataDocument,
  type BrowserLocalDataInitialization, type BrowserLocalDataReadOnly, type LegacyRollbackCopyResult, type BrowserLocalDataCommitListener, type MeasuredLocalDataDocument,
} from './browser-local-data-content.ts';

export type WorkspaceCollectionFootprint = Readonly<{
  id: string;
  label: string;
  recorded: Readonly<{ count: number; bytes: number }> | null;
  limitBytes: number;
  /** The format of a collection that a newer version saved. The limit here does not apply to it. */
  newerVersion?: number;
  referencedOriginals?: Readonly<{ count: number; bytes: number }> | null;
}>;

/** How long the documents that opened with the workspace wait for their first reader. */
const FIRST_READ_MS = 30_000;

/** Both captures hold the same stored bytes under the same manifest. */
function sameCapture(left: CapturedLocalDataCollection, right: CapturedLocalDataCollection): boolean {
  return manifestMatchesExpected(left.manifest, right.manifest) && left.records.length === right.records.length
    && left.records.every((record, index) => {
      const other = right.records[index]!;
      return record.payload === other.payload && record.lookupKey === other.lookupKey && record.ordinal === other.ordinal
        && record.payloadBytes === other.payloadBytes && record.codec === other.codec && record.collection === other.collection;
    });
}

/** Text that differs whenever two normalised documents would be saved differently. Packing takes far longer than plain JSON. */
function documentText(definition: AnyLocalDataCollectionDefinition, document: unknown): string {
  return definition.pack ? JSON.stringify(document) : definition.serialize(document);
}

function snapshotIdentity(manifests: readonly BrowserLocalCollectionManifest[]): string {
  return JSON.stringify(manifests.map(manifest => [
    manifest.collection, manifest.schemaVersion, manifest.codec, manifest.revision, manifest.digest,
    manifest.recordCount, manifest.serializedBytes,
  ]));
}

/** The saved copies that opening a workspace would write again, or for the first time, and what each one holds now. */
type SavedWorkspace = Readonly<{
  snapshots: ReadonlyMap<string, CollectionSnapshot<unknown>>;
  /** Collections without a manifest, from the old browser copy or empty. */
  missing: ReadonlyMap<string, Readonly<{ raw: string | null; version: number | null; prepared: PreparedCollection }>>;
  /** Null when opening changes nothing that an earlier version reads, or when the workspace holds no record. */
  review: BrowserLocalDataUpgradeReview | null;
  /** A newer version saved a section, so opening writes nothing. `missing` is then empty and nothing is reviewed. */
  readOnly: BrowserLocalDataReadOnly | null;
}>;

/**
 * The collection format of an older browser copy. Saved review decisions state a document number of their own, which stays the
 * same when their collection moves on, so a copy that states what this version writes is current.
 */
function savedCollectionVersion(definition: AnyLocalDataCollectionDefinition, saved: unknown): number | null {
  const stated = definition.version(saved);
  const current = definition.version(JSON.parse(definition.serialize(definition.normalize(definition.empty()))));
  return stated !== null && stated === current ? definition.schemaVersion : stated;
}

export class BrowserLocalDataProvider {
  readonly databaseName: string;
  readonly codec: BrowserLocalDataCodec;
  readonly timeoutMs: number;

  #storage: BrowserStorage | undefined;
  #storageAdapter: LocalDataStorage;
  #indexedDb: IndexedDbLocalDataStorage | undefined;
  #now: () => Date;
  #initializationPromise: Promise<BrowserLocalDataInitialization> | null = null;
  #definitions = new Map<string, AnyLocalDataCollectionDefinition>();
  #commitState: BrowserLocalCommitState = 'confirmed';
  #readOnly: BrowserLocalDataReadOnly | null = null;
  #oncommit: BrowserLocalDataCommitListener | undefined;
  #decodeSnapshots: BrowserLocalDataSnapshotDecoder;
  #prepareInBackground: BrowserLocalDataPreparer;
  #editInBackground: BrowserLocalDataEditor | undefined;
  #measureInBackground: BrowserLocalDataMeasurer | undefined;
  #requireExistingCollections: boolean;
  /** Larger packed documents that opened with the workspace and that nobody received yet. */
  #unread = new Map<string, CollectionSnapshot<unknown>>();
  #unreadTimer: ReturnType<typeof setTimeout> | undefined;
  #readback: {
    capture: CapturedLocalDataCollection;
    opened: Promise<{ documents: unknown[] } | { cause: unknown }>;
    committed: boolean;
  } | undefined;
  #readbackTimer: ReturnType<typeof setTimeout> | undefined;
  /** The stored version, and its sizes, of each locked document that a caller received and still holds. */
  #given = new WeakMap<object, Readonly<{ manifest: BrowserLocalCollectionManifest; sizes: unknown }>>();

  /** Only initial provisioning may clean up a database created by this provider. */
  get createdDatabase(): boolean { return this.#indexedDb?.createdDatabase ?? false; }

  constructor(options: Readonly<{
    databaseName?: string;
    indexedDB?: IDBFactory;
    storage?: BrowserStorage;
    /** An explicit non-browser store never reads or migrates this origin's data. */
    storageAdapter?: LocalDataStorage;
    codec?: BrowserLocalDataCodec;
    requireExistingCollections?: boolean;
    timeoutMs?: number;
    now?: () => Date;
    oncommit?: BrowserLocalDataCommitListener;
    decodeSnapshots?: BrowserLocalDataSnapshotDecoder;
    prepareInBackground?: BrowserLocalDataPreparer;
    editInBackground?: BrowserLocalDataEditor;
    measureInBackground?: BrowserLocalDataMeasurer;
  }> = {}) {
    let factory: IDBFactory | undefined;
    let storage: BrowserStorage | undefined;
    try {
      if (!options.storageAdapter) {
        factory = options.indexedDB || globalThis.indexedDB;
        storage = options.storage || globalThis.localStorage;
      }
    } catch (cause) {
      throw new BrowserLocalDataError('LOCAL_DATA_UNSUPPORTED', 'Browser-local storage is unavailable in this context.', { cause });
    }
    if (!options.storageAdapter && !factory) throw new BrowserLocalDataError('LOCAL_DATA_UNSUPPORTED', 'IndexedDB is unavailable in this browser.');
    if (!options.storageAdapter && !storage) throw new BrowserLocalDataError('LOCAL_DATA_UNSUPPORTED', 'Legacy browser storage is unavailable for safe migration.');
    this.databaseName = boundedIdentifier(options.databaseName || LOCAL_DATA_DATABASE_NAME, 'Database name', 160);
    this.codec = options.codec || plaintextJsonCodec;
    boundedIdentifier(this.codec.id, 'Codec identifier', MAX_LOCAL_DATA_CODEC_ID_LENGTH);
    const timeoutMs = options.timeoutMs ?? LOCAL_DATA_OPERATION_TIMEOUT_MS;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_LOCAL_DATA_OPERATION_TIMEOUT_MS) {
      throw new BrowserLocalDataError(
        'INVALID_LOCAL_DATA_TIMEOUT',
        `Browser-local operations require a timeout between 1 and ${MAX_LOCAL_DATA_OPERATION_TIMEOUT_MS} milliseconds.`,
      );
    }
    this.timeoutMs = timeoutMs;
    this.#storage = storage;
    this.#indexedDb = options.storageAdapter ? undefined : new IndexedDbLocalDataStorage({
      databaseName: this.databaseName, timeoutMs, codec: this.codec, factory: factory!,
      definition: id => {
        const definition = this.#definitions.get(id);
        if (!definition) throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', 'The collection is not registered with this provider.');
        return definition;
      },
      assertWritable: () => this.#requireConfirmedCommitState(),
    });
    this.#storageAdapter = options.storageAdapter ?? this.#indexedDb!;
    this.#now = options.now || (() => new Date());
    this.#oncommit = options.oncommit;
    this.#decodeSnapshots = options.decodeSnapshots ?? decodeLocalDataSnapshots;
    this.#prepareInBackground = options.prepareInBackground ?? prepareLocalDataContent;
    this.#editInBackground = options.editInBackground;
    this.#measureInBackground = options.measureInBackground;
    this.#requireExistingCollections = options.requireExistingCollections ?? false;
    this.codec.signal?.addEventListener('abort', () => { this.#forgetUnread(); this.#given = new WeakMap(); }, { once: true });
  }

  /** An older saved format stays as it is, and stops the opening, until `reviewedUpgrade` names exactly this saved data. */
  async initialize(definitions: readonly AnyLocalDataCollectionDefinition[], options: BrowserLocalDataInitializationOptions = {}): Promise<BrowserLocalDataInitialization> {
    if (this.#initializationPromise) return this.#initializationPromise;
    const { normalized, approved } = this.#admitDefinitions(definitions, options);
    this.#initializationPromise = this.#initialize(normalized, approved, options.reviewedUpgrade).catch((cause) => {
      this.#initializationPromise = null;
      throw cause;
    });
    return this.#initializationPromise;
  }

  /** Read the reviewed data as it is saved, before any conversion. Nothing is written, and other saved data is refused. */
  async readUpgradeSource(definitions: readonly AnyLocalDataCollectionDefinition[], options: BrowserLocalDataInitializationOptions): Promise<BrowserLocalDataUpgradeSource> {
    if (this.#initializationPromise) throw new BrowserLocalDataError('INVALID_LOCAL_DATA_UPDATE', 'This workspace is already open in its current format.');
    const { normalized, approved } = this.#admitDefinitions(definitions, options);
    const { snapshots, missing, review } = await this.#inspect(normalized, approved);
    if (!review) throw new BrowserLocalDataError('LOCAL_DATA_CONFLICT', 'This workspace was converted in another tab. Open it again.');
    if (review.identity !== options.reviewedUpgrade) throw new BrowserLocalDataUpgradeError(review, true);
    const documents = new Map<string, unknown>(), older = new Map<string, Readonly<{ version: number | null; document: unknown }>>();
    for (const definition of normalized) {
      const saved = snapshots.get(definition.id), absent = missing.get(definition.id);
      if (saved) {
        documents.set(definition.id, saved.document);
        if (saved.manifest.schemaVersion >= definition.schemaVersion) continue;
        // The records as they are saved, which the current reader has already accepted.
        const records = await readLocalDataRecords(definition, [...saved.capture.records].sort((left, right) => left.ordinal - right.ordinal),
          record => this.codec.decode({ collection: definition.id, lookupKey: record.lookupKey, payload: record.payload, maximumBytes: definition.maximumBytes }));
        older.set(definition.id, { version: saved.manifest.schemaVersion, document: definition.join(records, saved.manifest.schemaVersion) });
      } else {
        const raw = absent?.raw ?? null;
        documents.set(definition.id, this.#normalizeLegacy(definition, raw));
        if (raw !== null && absent!.version !== definition.schemaVersion) older.set(definition.id, { version: absent!.version, document: JSON.parse(raw) });
      }
    }
    requireUsableCodec(this.codec);
    this.#requireUnchangedLegacy(missing);
    return Object.freeze({ documents, older });
  }

  #admitDefinitions(definitions: readonly AnyLocalDataCollectionDefinition[], options: BrowserLocalDataInitializationOptions) {
    if (!Array.isArray(definitions) || definitions.length < 1 || definitions.length > MAX_LOCAL_DATA_COLLECTIONS) {
      throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', `Local data requires between 1 and ${MAX_LOCAL_DATA_COLLECTIONS} collection definitions.`);
    }
    const normalized = definitions.map(normalizeDefinition);
    if (new Set(normalized.map((definition) => definition.id)).size !== normalized.length) {
      throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', 'Local data collection identifiers must be unique.');
    }
    const requested = options.createMissingCollections ?? [];
    if (!Array.isArray(requested) || requested.length > normalized.length
      || requested.some(id => !normalized.some(definition => definition.id === id))
      || new Set(requested).size !== requested.length) {
      throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', 'Only declared collections can be explicitly created.');
    }
    const approved: ReadonlySet<string> = new Set<string>(requested);
    this.#definitions = new Map(normalized.map((definition) => [definition.id, definition]));
    return { normalized, approved };
  }

  async read<T>(definition: LocalDataCollectionDefinition<T>): Promise<T> {
    return (await this.readMeasured(definition)).document;
  }

  /** The same read, with what was measured of exactly this document while it was opened. Small documents are not measured. */
  async readMeasured<T>(definition: LocalDataCollectionDefinition<T>): Promise<MeasuredLocalDataDocument<T>> {
    await this.#requireDefinition(definition);
    const { capture: _capture, manifest, ...opened } = await this.#readSnapshot(definition);
    this.#remember(opened.document, manifest, this.#hold(opened.document, opened.measurement));
    return opened;
  }

  /**
   * Measure a document that a caller received, from its stored records and away from the page. Undefined once other records are
   * stored, or when no worker can do it.
   */
  async measure<T>(definition: LocalDataCollectionDefinition<T>, document: T, options: Readonly<{ signal?: AbortSignal }> = {}): Promise<unknown> {
    await this.#requireDefinition(definition);
    const given = document && typeof document === 'object' ? this.#given.get(document) : undefined;
    if (!given || !this.#measureInBackground) return undefined;
    const capture = (await this.#capture([definition]))[0]!;
    return manifestMatchesExpected(capture.manifest, given.manifest) ? this.#measureInBackground(definition, capture, this.codec, options) : undefined;
  }

  /** All requested collections are captured by one readonly transaction. */
  async readMany(definitions: readonly AnyLocalDataCollectionDefinition[]): Promise<ReadonlyMap<string, unknown>> {
    return (await this.readManySnapshot(definitions)).documents;
  }

  /** Identify the same verified content without reserialising its decoded records. */
  async readManySnapshot(definitions: readonly AnyLocalDataCollectionDefinition[]) {
    this.#assertDefinitionBatch(definitions);
    definitions = [...definitions];
    for (const definition of definitions) await this.#requireDefinition(definition);
    const snapshots = await this.#readSnapshots(definitions);
    return {
      documents: new Map(definitions.map((definition, index) => [definition.id, snapshots[index]!.document])),
      identity: snapshotIdentity(snapshots.map(({ manifest }) => manifest)),
    };
  }

  /** Compare display-cache revisions only; this does not verify any record bodies. */
  async readManySnapshotIdentity(definitions: readonly AnyLocalDataCollectionDefinition[]): Promise<string | null> {
    this.#assertDefinitionBatch(definitions);
    definitions = [...definitions];
    for (const definition of definitions) await this.#requireDefinition(definition);
    this.#requireOpenSections(definitions);
    const state = await this.#readManifestState(definitions);
    const manifests = definitions.map(definition => state.get(definition.id));
    return manifests.every(manifest => manifest !== undefined) ? snapshotIdentity(manifests) : null;
  }

  /** Report admitted metadata only, never binary bodies or physical quota usage. */
  async readFootprint(): Promise<readonly WorkspaceCollectionFootprint[]> {
    const definitions = [...this.#definitions.values()];
    this.#assertDefinitionBatch(definitions);
    const manifests = await this.#readManifestState(definitions, true);
    return Promise.all(definitions.map(async definition => {
      let manifest = manifests.get(definition.id);
      const newerVersion = isNewerSection(definition, manifest?.schemaVersion) ? manifest!.schemaVersion : undefined;
      let referencedOriginals: WorkspaceCollectionFootprint['referencedOriginals'];
      if (definition.binaryReferences) {
        referencedOriginals = null;
        if (manifest) {
          try {
            const snapshot = await this.#readSnapshot(definition);
            const originals = collectionBinaryReferences(definition, snapshot.document);
            manifest = snapshot.manifest;
            referencedOriginals = { count: originals.size, bytes: [...originals.values()].reduce((sum, item) => sum + item.byteLength, 0) };
          } catch { /* An unavailable reference projection is not an empty collection. */ }
        }
      }
      return { id: definition.id, label: definition.label, limitBytes: definition.maximumBytes,
        recorded: manifest ? { count: manifest.recordCount, bytes: manifest.serializedBytes } : null,
        ...(newerVersion === undefined ? {} : { newerVersion }),
        ...(referencedOriginals === undefined ? {} : { referencedOriginals }) };
    }));
  }

  /** Metadata is verified once; only explicitly requested file bodies are read. */
  async readFiles<T>(definition: LocalDataCollectionDefinition<T>, references: readonly RetainedFileReference[]): Promise<ReadonlyMap<string, Blob | null>> {
    if (!Array.isArray(references) || references.length > MAX_SELECTED_FILES) throw new BrowserLocalDataError('INVALID_LOCAL_DATA_UPDATE', `Select at most ${MAX_SELECTED_FILES} files per operation.`);
    const selected = references.map(readRetainedFileReference);
    if (selected.reduce((total, reference) => total + reference.byteLength, 0) > MAX_SELECTED_FILE_TOTAL_BYTES) throw new BrowserLocalDataError('LOCAL_DATA_QUOTA', 'Selected files exceed the combined byte limit.');
    await this.#requireDefinition(definition);
    const codec = this.#binaryCodec(definition);
    const current = collectionBinaryReferences(definition, (await this.#readSnapshot(definition)).document);
    for (const reference of selected) {
      if (current.get(reference.digestSha256)?.byteLength !== reference.byteLength) throw new BrowserLocalDataError('LOCAL_DATA_BINARY_UNREFERENCED', 'The selected file is no longer referenced by this collection. Refresh before continuing.');
    }
    const unique = [...new Map(selected.map(reference => [reference.digestSha256, reference])).values()];
    const keys = await Promise.all(unique.map(reference => codec.lookupKey(definition.id, reference)));
    const stored = await this.#storageAdapter.files(definition.id, keys);
    if (stored.length !== keys.length) throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'The retained-file response is incomplete.');
    const result = new Map<string, Blob | null>();
    for (const [index, reference] of unique.entries()) {
      const record = stored[index];
      if (record === undefined) { result.set(reference.digestSha256, null); continue; }
      try {
        if (!record || record.collection !== definition.id || record.lookupKey !== keys[index] || record.codec !== this.codec.id
          || !Array.isArray(record.key) || record.key.length !== 2 || record.key[0] !== definition.id || record.key[1] !== keys[index]
          || !(record.payload instanceof ArrayBuffer) || record.payload.byteLength < reference.byteLength || record.payload.byteLength > reference.byteLength + 28) throw new Error('Invalid stored file envelope.');
        // Current codecs store exact bytes or a 12-byte nonce and 16-byte tag.
        result.set(reference.digestSha256, await codec.decode({ collection: definition.id, lookupKey: keys[index]!, reference, payload: record.payload }));
      } catch (cause) {
        if (cause instanceof BrowserLocalDataError && cause.code === 'LOCAL_DATA_LOCKED') throw cause;
        throw new BrowserLocalDataError('LOCAL_DATA_BINARY_INTEGRITY', 'Retained file bytes could not be verified. The reference remains available; no file was replaced.', { cause });
      }
    }
    return result;
  }

  #binaryCodec(definition: AnyLocalDataCollectionDefinition): BrowserLocalBinaryCodec {
    if (!definition.binaryReferences || !this.codec.binary) throw new BrowserLocalDataError('LOCAL_DATA_BINARY_UNSUPPORTED', 'This collection or workspace codec does not support retained files.');
    return this.codec.binary;
  }

  async #encodeBinaryFiles(definition: AnyLocalDataCollectionDefinition, files: readonly RetainedFileInput[]): Promise<PreparedBinaryFiles> {
    const encoded = new Map<string, { reference: RetainedFileReference; record: BrowserLocalStoredBinary }>();
    if (!files.length) return encoded;
    const codec = this.#binaryCodec(definition), keys = new Set<string>();
    for (const input of files) {
      const lookupKey = boundedIdentifier(await codec.lookupKey(definition.id, input.reference), 'Retained file lookup key', MAX_LOCAL_DATA_RECORD_ID_LENGTH);
      const previous = encoded.get(input.reference.digestSha256);
      if (previous ? previous.reference.byteLength !== input.reference.byteLength || previous.record.lookupKey !== lookupKey : keys.has(lookupKey)) throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'Retained files have conflicting content identities.');
      const payload = await codec.encode({ ...input, collection: definition.id, lookupKey });
      if (!(payload instanceof ArrayBuffer) || payload.byteLength < input.reference.byteLength || payload.byteLength > input.reference.byteLength + 28) throw new BrowserLocalDataError('INVALID_LOCAL_DATA_CODEC', 'The file codec returned an unsupported envelope.');
      keys.add(lookupKey);
      encoded.set(input.reference.digestSha256, { reference: input.reference, record: {
        key: [definition.id, lookupKey], collection: definition.id, lookupKey, codec: this.codec.id, payload,
      } });
    }
    return encoded;
  }

  async #binaryChanges(definition: AnyLocalDataCollectionDefinition, before: unknown, after: unknown, files: PreparedBinaryFiles = new Map()): Promise<PreparedBinaryChanges> {
    const previous = collectionBinaryReferences(definition, before), next = collectionBinaryReferences(definition, after);
    const writes: BrowserLocalStoredBinary[] = [];
    for (const { reference, record } of files.values()) {
      if (next.get(reference.digestSha256)?.byteLength !== reference.byteLength) throw new BrowserLocalDataError('LOCAL_DATA_BINARY_UNREFERENCED', 'A selected file has no matching reference in the saved collection.');
      writes.push(record);
    }
    const removed = [...previous.values()].filter(reference => !next.has(reference.digestSha256));
    return { collection: definition.id, writes, remove: removed.length
      ? await Promise.all(removed.map(reference => this.#binaryCodec(definition).lookupKey(definition.id, reference))) : [] };
  }

  #assertDefinitionBatch(definitions: readonly AnyLocalDataCollectionDefinition[]): void {
    if (!Array.isArray(definitions) || definitions.length < 1 || definitions.length > MAX_LOCAL_DATA_COLLECTIONS
      || definitions.some((definition) => !definition || typeof definition.id !== 'string')
      || new Set(definitions.map((definition) => definition.id)).size !== definitions.length) {
      throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', 'A local-data batch requires a bounded, non-empty set of distinct collections.');
    }
  }

  async update<T, R>(
    definition: LocalDataCollectionDefinition<T>,
    updater: BrowserLocalDataUpdater<T, R>,
    options: BrowserLocalDataUpdateOptions = {},
  ): Promise<R> {
    return this.#updateOne(definition, updater, null, options);
  }

  /** An update described by plain data, which larger records can receive in one worker. */
  async edit<T, R>(definition: LocalDataCollectionDefinition<T>, edit: BrowserLocalDataEdit<T, R>, options: BrowserLocalDataUpdateOptions = {}): Promise<R> {
    return this.#updateOne(definition, current => ({ document: edit.apply(current), resultFrom: edit.resultFrom }), edit, options);
  }

  async #updateOne<T, R>(definition: LocalDataCollectionDefinition<T>, updater: BrowserLocalDataUpdater<T, R>, edit: BrowserLocalDataEdit<T, R> | null, options: BrowserLocalDataUpdateOptions): Promise<R> {
    options = captureBrowserLocalDataUpdateOptions(options);
    requirePendingLocalDataUpdate(options.signal);
    await this.#requireDefinition(definition);
    this.#requireConfirmedCommitState();
    const files = await this.#encodeBinaryFiles(definition, options.files ?? []);
    for (let attempt = 1; attempt <= MAX_LOCAL_DATA_UPDATE_ATTEMPTS; attempt++) {
      requirePendingLocalDataUpdate(options.signal);
      this.#requireConfirmedCommitState();
      const captured = await this.#capture([definition]);
      const edited = edit && !files.size ? await this.#editCaptured(definition, edit, captured[0]!, options) : null;
      const { snapshot, saved, sizes, result, prepared, binaries } = edited ?? await this.#updateCaptured(definition, updater, captured, files, options, Boolean(edit));
      const unchanged = () => { this.#remember(saved, snapshot.manifest, sizes); return result; };
      if (!prepared) return unchanged();
      requirePendingLocalDataUpdate(options.signal);
      this.#requireConfirmedCommitState();
      if (!files.size && collectionContentMatches(prepared, snapshot.manifest, this.codec.id)) return unchanged();
      try {
        // Once a commit starts, its acknowledgement/recovery owns the outcome.
        // Cancellation must not turn a successful write into a retryable failure.
        this.#requireConfirmedCommitState();
        const manifests = await this.#commit([prepared], new Map([[definition.id, snapshot.manifest]]), binaries, undefined, [snapshot]);
        this.#remember(saved, manifests.get(definition.id)!, sizes);
        this.#notifyCommitted([definition.id]);
        return result;
      } catch (cause) {
        if (!(cause instanceof BrowserLocalDataError) || cause.code !== 'LOCAL_DATA_CONFLICT' || attempt === MAX_LOCAL_DATA_UPDATE_ATTEMPTS) throw cause;
      }
    }
    throw new BrowserLocalDataError('LOCAL_DATA_CONFLICT', 'Browser-local data changed repeatedly in another tab. Try again.');
  }

  async #updateCaptured<T, R>(definition: LocalDataCollectionDefinition<T>, updater: BrowserLocalDataUpdater<T, R>, captured: readonly CapturedLocalDataCollection[],
    files: PreparedBinaryFiles, options: BrowserLocalDataUpdateOptions, hold: boolean) {
    const snapshot = (await this.#openCaptured([definition], captured))[0]!;
    const before = snapshot.manifest.schemaVersion === definition.schemaVersion
      ? documentText(definition, snapshot.document) : null;
    requirePendingLocalDataUpdate(options.signal);
    this.#requireConfirmedCommitState();
    const updated = await updater(snapshot.document);
    const { document, measurement, prepared } = await this.#prepareUpdate(definition, updated.document, snapshot.manifest, files.size ? null : before, options);
    const sizes = hold ? this.#hold(document, measurement) : undefined, result = localDataUpdateResult(updated, document, measurement);
    return { snapshot, saved: document as unknown, sizes, result, prepared, binaries: prepared ? [await this.#binaryChanges(definition, snapshot.document, document, files)] : [] };
  }

  /**
   * Lock a document before a caller receives it, so that it stays exactly what is stored, and take a copy of its sizes that no
   * caller has. A document that was made from a locked one only needs its new parts locked. Undefined when there are no sizes or
   * the document is not plain data, and then every later edit takes the ordinary path.
   */
  #hold(document: unknown, sizes: unknown, from?: unknown): unknown {
    return sizes !== undefined && document && typeof document === 'object' && !this.codec.signal?.aborted && lockPlainData(document, from) ? structuredClone(sizes) : undefined;
  }

  /** The stored version of a locked document, for a later edit of it. */
  #remember(document: unknown, manifest: BrowserLocalCollectionManifest, held: unknown): void {
    if (held !== undefined && !this.codec.signal?.aborted) this.#given.set(document as object, { manifest: { ...manifest }, sizes: held });
  }

  /**
   * Change one record of the version that a caller was given, without opening that version again. As for every update, all stored
   * bytes are read and authenticated first. They have to be the ones that this document was opened from or saved as, so what
   * they hold was verified then. Encrypted records are all sealed again. Null leaves the change, and the reason for a refusal,
   * to the ordinary path. The same revision check and commit follow either one, and null content means that nothing changed.
   */
  async #amend<T>(definition: LocalDataCollectionDefinition<T>, shown: unknown, change: unknown, capture: CapturedLocalDataCollection, signal?: AbortSignal):
    Promise<MeasuredLocalDataDocument<T> & { held: unknown; prepared: PreparedCollection | null } | null> {
    const { codec } = this, { sealed } = codec, { manifest } = capture;
    const given = shown && typeof shown === 'object' ? this.#given.get(shown) : undefined;
    if (!definition.amend || !given || !manifestMatchesExpected(manifest, given.manifest) || manifest.schemaVersion !== definition.schemaVersion || definition.binaryReferences || codec !== plaintextJsonCodec && !sealed) return null;
    try {
      let texts: string[], opened: readonly Uint8Array<ArrayBuffer>[] = [];
      if (sealed) {
        opened = (await openSealedLocalData(definition, capture, codec, sealed)).records;
        texts = opened.map(bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      } else {
        await verifyLocalDataCapture(definition, capture, codec);
        texts = capture.records.map(({ payload }) => payload);
      }
      // Every codec writes a record as {"id":…,"value":…}. Only the changed one is parsed in full.
      const ids = texts.map(text => JSON.parse(/^\{"id":("(?:[^"\\]|\\.)*"),"value":/u.exec(text)?.[1] ?? '""') as string);
      if (ids.some((id, place) => !id || !sealed && id !== capture.records[place]!.lookupKey)) return null;
      if (sealed) await confirmSealedLocalData(definition, capture, ids, sealed);
      requireUsableCodec(codec);
      const amended = definition.amend(change, shown as T, given.sizes, id => (JSON.parse(texts[ids.indexOf(id)] ?? '{}') as { value?: unknown }).value);
      if (!amended) return null;
      const { document, id, value, growth, sizes, measurement } = amended, held = this.#hold(document, sizes, shown), stored = { document, held, ...(measurement === undefined ? {} : { measurement }) };
      if (value === null) return { ...stored, prepared: null };
      const changed = ids.indexOf(id), serializedBytes = manifest.serializedBytes + growth;
      if (changed < 0 || serializedBytes > definition.maximumBytes) return null;
      const { payload } = await plaintextJsonCodec.encode({ collection: definition.id, id, value, maximumBytes: definition.maximumBytes });
      const content = await encodeLocalDataRecords(definition, { serializedBytes, records: ids.map((id, place) => ({ id, place })) }, codec, async ({ id, place }) =>
        !sealed ? { lookupKey: id, payload: place === changed ? payload : texts[place]! }
          : sealed.seal({ collection: definition.id, id, bytes: place === changed ? new TextEncoder().encode(payload) : opened[place]! }), signal);
      requireUsableCodec(codec);
      return { ...stored, prepared: Object.freeze({ ...content, definition, source: 'application' as const, legacyDigest: manifest.legacyDigest }) };
    } catch {
      requireUsableCodec(codec);
      requirePendingLocalDataUpdate(signal);
      return null;
    }
  }

  /**
   * Change only a part of the version that the caller has, or else read, change and pack larger records in one worker, so the page
   * neither rebuilds them nor sends them back. Null when these records take the ordinary path. The same revision check and
   * commit follow each of them.
   */
  async #editCaptured<T, R>(definition: LocalDataCollectionDefinition<T>, { change, resultFrom, shown }: BrowserLocalDataEdit<T, R>, capture: CapturedLocalDataCollection, options: BrowserLocalDataUpdateOptions) {
    const { manifest } = capture, { signal } = options, amended = await this.#amend(definition, shown, change, capture, signal);
    if (amended) return { snapshot: { capture, manifest }, saved: amended.document as unknown, sizes: amended.held, result: resultFrom(amended.document, amended.measurement), binaries: [], prepared: amended.prepared };
    if (!this.#editInBackground || definition.binaryReferences || !this.#runsInBackground(definition, options, manifest.serializedBytes)) return null;
    const edited = await this.#editInBackground(definition, capture, this.codec, change, signal ? { signal } : {});
    requirePendingLocalDataUpdate(signal);
    if (!edited) return null;
    // Only an explicit statement ends an edit without a save.
    const prepared = edited.outcome === 'unchanged' ? null : edited.content;
    if (edited.outcome !== 'unchanged') assertPreparedLocalDataContent(definition, prepared, this.codec.id);
    const sizes = this.#hold(edited.document, edited.measurement);
    return {
      snapshot: { capture, manifest }, saved: edited.document, sizes, result: resultFrom(edited.document as T, edited.measurement), binaries: [],
      prepared: prepared && Object.freeze({ ...prepared, definition, source: 'application' as const, legacyDigest: manifest.legacyDigest }),
    };
  }

  async updateMany<R>(
    definitions: readonly AnyLocalDataCollectionDefinition[],
    updater: (documents: ReadonlyMap<string, unknown>, amended?: ReadonlySet<string>) => BrowserLocalDataBatchUpdate<ReadonlyMap<string, unknown>, ReadonlyMap<string, MeasuredLocalDataDocument<unknown>>, R>,
    options: BrowserLocalDataBatchUpdateOptions = {},
  ): Promise<R> {
    this.#assertDefinitionBatch(definitions);
    definitions = [...definitions];
    const selected = new Map<string, readonly RetainedFileInput[]>();
    if (options.files) {
      if (options.files.size > definitions.length) throw new BrowserLocalDataError('INVALID_LOCAL_DATA_UPDATE', 'The file batch exceeds its collection count.');
      for (const [collection, files] of options.files) {
        if (!definitions.some(definition => definition.id === collection)) throw new BrowserLocalDataError('INVALID_LOCAL_DATA_UPDATE', 'A file batch refers to an undeclared collection.');
        selected.set(collection, captureRetainedFiles(files));
      }
      const allFiles = [...selected.values()].flat();
      if (allFiles.length > MAX_SELECTED_FILES || allFiles.reduce((total, input) => total + input.reference.byteLength, 0) > MAX_SELECTED_FILE_TOTAL_BYTES) {
        throw new BrowserLocalDataError('LOCAL_DATA_QUOTA', 'The selected file batch exceeds its count or combined byte limit.');
      }
    }
    for (const id of options.edits?.keys() ?? []) {
      if (!definitions.some(definition => definition.id === id) || selected.get(id)?.length) throw new BrowserLocalDataError('INVALID_LOCAL_DATA_UPDATE', 'An edit refers to a collection that this batch cannot make it in.');
    }
    for (const definition of definitions) await this.#requireDefinition(definition);
    this.#requireConfirmedCommitState();
    const filesByCollection = new Map<string, PreparedBinaryFiles>();
    for (const definition of definitions) filesByCollection.set(definition.id, await this.#encodeBinaryFiles(definition, selected.get(definition.id) ?? []));
    for (let attempt = 1; attempt <= MAX_LOCAL_DATA_UPDATE_ATTEMPTS; attempt++) {
      this.#requireConfirmedCommitState();
      const captured = await this.#capture(definitions);
      const amended = await Promise.all(definitions.map((definition, index) => {
        const edit = options.edits?.get(definition.id);
        return edit ? this.#amend(definition, edit.shown, edit.change, captured[index]!) : null;
      }));
      const rest = definitions.flatMap((_definition, index) => amended[index] ? [] : [index]);
      const opened = rest.length ? await this.#openCaptured(rest.map(index => definitions[index]!), rest.map(index => captured[index]!)) : [];
      const snapshots: CollectionSnapshot<unknown>[] = captured.map((capture, index) => amended[index] ? { document: amended[index].document, manifest: capture.manifest, capture } : opened[rest.indexOf(index)]!);
      const before = snapshots.map((snapshot, index) => !amended[index] && snapshot.manifest.schemaVersion === definitions[index]!.schemaVersion
        ? documentText(definitions[index]!, snapshot.document) : null);
      this.#requireConfirmedCommitState();
      const current = new Map<string, unknown>();
      for (let index = 0; index < definitions.length; index++) {
        const definition = definitions[index];
        const snapshot = snapshots[index];
        if (!definition || !snapshot) {
          throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'A browser-local batch snapshot is incomplete.');
        }
        current.set(definition.id, snapshot.document);
      }
      const updated = updater(current, new Set(definitions.flatMap(({ id }, index) => amended[index] ? [id] : [])));
      const prepared: (PreparedCollection | null)[] = [], saved = new Map<string, MeasuredLocalDataDocument<unknown>>(), held: unknown[] = [];
      const binaries: PreparedBinaryChanges[] = [];
      for (let index = 0; index < definitions.length; index++) {
        const definition = definitions[index];
        const snapshot = snapshots[index];
        if (!definition || !snapshot) {
          throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'A browser-local batch snapshot is incomplete.');
        }
        if (!updated.documents.has(definition.id)) {
          throw new BrowserLocalDataError('INVALID_LOCAL_DATA_UPDATE', `The ${definition.label} batch update did not return a document.`);
        }
        const part = amended[index];
        if (part && updated.documents.get(definition.id) !== part.document) {
          throw new BrowserLocalDataError('INVALID_LOCAL_DATA_UPDATE', `The ${definition.label} batch update changed a document that already holds its edit. Nothing was saved.`);
        }
        const files = filesByCollection.get(definition.id)!;
        const { prepared: content, document, measurement } = part
          ?? await this.#prepareUpdate(definition, updated.documents.get(definition.id), snapshot.manifest, files.size ? null : before[index]!);
        held.push(part ? part.held : options.edits?.has(definition.id) ? this.#hold(document, measurement) : undefined);
        prepared.push(content);
        saved.set(definition.id, { document, ...(measurement === undefined ? {} : { measurement }) });
        binaries.push(await this.#binaryChanges(definition, snapshot.document, document, files));
      }
      const expectedManifests = new Map<string, ExpectedManifest>();
      for (let index = 0; index < definitions.length; index++) {
        const definition = definitions[index];
        const snapshot = snapshots[index];
        if (!definition || !snapshot) {
          throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'A browser-local batch snapshot is incomplete.');
        }
        expectedManifests.set(definition.id, snapshot.manifest);
      }
      const changed = prepared.filter((item, index): item is PreparedCollection => {
        if (!item) return false;
        const snapshot = snapshots[index];
        return Boolean(filesByCollection.get(item.definition.id)?.size) || !snapshot || !collectionContentMatches(item, snapshot.manifest, this.codec.id);
      });
      const result = 'resultFrom' in updated ? updated.resultFrom(saved) : updated.result;
      const remember = (manifests: ReadonlyMap<string, BrowserLocalCollectionManifest>) => definitions.forEach(({ id }, index) =>
        this.#remember(saved.get(id)!.document, manifests.get(id) ?? snapshots[index]!.manifest, held[index]));
      if (!changed.length) { remember(new Map()); return result; }
      try {
        this.#requireConfirmedCommitState();
        remember(await this.#commit(changed, expectedManifests, binaries, undefined, snapshots));
        this.#notifyCommitted(changed.map((item) => item.definition.id));
        return result;
      } catch (cause) {
        if (!(cause instanceof BrowserLocalDataError) || cause.code !== 'LOCAL_DATA_CONFLICT' || attempt === MAX_LOCAL_DATA_UPDATE_ATTEMPTS) throw cause;
      }
    }
    throw new BrowserLocalDataError('LOCAL_DATA_CONFLICT', 'Browser-local data changed repeatedly in another tab. Try again.');
  }

  #notifyCommitted(collections: readonly string[]): void {
    try { void Promise.resolve(this.#oncommit?.(Object.freeze([...collections]))).catch(() => {}); }
    catch { /* A confirmed write is independent of its read-only observers. */ }
  }

  #forgetUnread(): void {
    clearTimeout(this.#unreadTimer);
    this.#unread.clear();
    this.#dropReadback();
  }

  async close(): Promise<void> {
    this.#forgetUnread();
    try {
      await this.#storageAdapter.close();
    } finally {
      this.#initializationPromise = null;
      this.#commitState = 'confirmed';
      this.#readOnly = null;
    }
  }

  #requireChangesAllowed(): void {
    if (!this.#readOnly) return;
    const sections = this.#readOnly.newer.map(({ label, savedVersion }) => `${label} (format ${savedVersion})`).join(', ');
    throw new BrowserLocalDataError('LOCAL_DATA_READ_ONLY', `This workspace is open read-only, because a newer version saved ${sections}. Nothing was saved. Change it with the version that saved it.`);
  }

  /** A section that stays closed is refused here, before anything is requested from the storage. */
  #requireOpenSections(definitions: readonly AnyLocalDataCollectionDefinition[]): void {
    if (!this.#readOnly) return;
    for (const { id, label } of definitions) {
      const newer = this.#readOnly.newer.find(section => section.id === id);
      if (newer) throw new BrowserLocalDataError('LOCAL_DATA_FUTURE_SCHEMA', `${label}: a newer version saved this section (format ${newer.savedVersion}), so it stays closed here. Open this workspace with that version to use it. Nothing was changed.`);
      if (this.#readOnly.absent.some(section => section.id === id)) {
        throw new BrowserLocalDataError('LOCAL_DATA_READ_ONLY', `${label}: this section is not saved in this workspace, and nothing can be added while the workspace is read-only. Open it with the version that saved it.`);
      }
    }
  }

  /** Every write asks this first, and again just before it is made. */
  #requireConfirmedCommitState(): void {
    this.#requireChangesAllowed();
    if (this.#commitState !== 'confirmed') {
      throw new BrowserLocalDataError(
        'LOCAL_DATA_COMMIT_UNKNOWN',
        this.#commitState === 'recovering'
          ? 'A browser-local write is still being reconciled. Wait for it to finish before retrying any browser-local change.'
          : 'A browser-local write may have been saved, but its committed state could not be verified. Reload before retrying any browser-local change.',
      );
    }
  }

  async restoreLegacyCopies(definitions: readonly AnyLocalDataCollectionDefinition[]): Promise<LegacyRollbackCopyResult> {
    const storage = this.#storage;
    if (!storage) throw new BrowserLocalDataError('LOCAL_DATA_LEGACY_UNAVAILABLE', 'This workspace is stored outside the browser. Use a workspace backup instead of a legacy browser copy.');
    this.#assertDefinitionBatch(definitions);
    definitions = definitions.filter(definition => definition.legacyRollback !== false);
    if (!definitions.length) return Object.freeze({ collectionCount: 0, serializedBytes: 0, keys: Object.freeze([]) });
    const documents = await this.readMany(definitions);
    this.#requireChangesAllowed();
    const copies = definitions.map((definition) => {
      const serialized = definition.serialize(documents.get(definition.id));
      return {
        key: definition.legacyKey,
        value: serialized,
        bytes: assertSerializedBound(serialized, definition.maximumBytes, definition.label),
      };
    });
    let snapshot: Map<string, string | null>;
    try { snapshot = new Map(copies.map((copy) => [copy.key, storage.getItem(copy.key)])); }
    catch (cause) {
      throw new BrowserLocalDataError('LOCAL_DATA_LEGACY_UNAVAILABLE', 'Could not read the legacy rollback copy before updating it.', { cause });
    }
    const applied: Array<{ key: string; value: string }> = [];
    try {
      for (const copy of copies) {
        storage.setItem(copy.key, copy.value);
        applied.push({ key: copy.key, value: copy.value });
      }
    } catch (cause) {
      let concurrentChange = false;
      try {
        for (let index = applied.length - 1; index >= 0; index -= 1) {
          const copy = applied[index]!;
          if (storage.getItem(copy.key) !== copy.value) {
            concurrentChange = true;
            continue;
          }
          const previous = snapshot.get(copy.key) ?? null;
          if (previous === null) storage.removeItem(copy.key);
          else storage.setItem(copy.key, previous);
        }
      } catch (rollbackCause) {
        throw new BrowserLocalDataError('LOCAL_DATA_LEGACY_ROLLBACK_FAILED', 'Could not save or fully restore the legacy rollback copy. Download a workspace backup before changing this browser data.', { cause: rollbackCause });
      }
      if (concurrentChange) {
        throw new BrowserLocalDataError('LOCAL_DATA_CONFLICT', 'The legacy rollback copy changed in another tab while it was being saved. Concurrent data was preserved; retry after reviewing the current browser state.', { cause });
      }
      if (cause instanceof DOMException && cause.name === 'QuotaExceededError') {
        throw new BrowserLocalDataError('LOCAL_DATA_QUOTA', 'The current workspace is too large for a legacy local-storage rollback copy. Download a workspace backup instead.', { cause });
      }
      throw new BrowserLocalDataError('LOCAL_DATA_LEGACY_WRITE_FAILED', 'Could not update the legacy rollback copy. Browser storage may be unavailable.', { cause });
    }
    return Object.freeze({
      collectionCount: copies.length,
      serializedBytes: copies.reduce((sum, copy) => sum + copy.bytes, 0),
      keys: Object.freeze(copies.map((copy) => copy.key)),
    });
  }

  async #requireDefinition<T>(definition: LocalDataCollectionDefinition<T>): Promise<void> {
    if (!this.#initializationPromise) throw new BrowserLocalDataError('LOCAL_DATA_NOT_INITIALIZED', 'Browser-local data has not been initialised.');
    await this.#initializationPromise;
    if (this.#definitions.get(definition.id) !== definition) {
      throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', `The ${definition.label} definition is not registered with this provider.`);
    }
  }

  async #initialize(definitions: readonly AnyLocalDataCollectionDefinition[], approved: ReadonlySet<string>, reviewed: string | undefined): Promise<BrowserLocalDataInitialization> {
    const migratedCollections: string[] = [];
    const retainedLegacyKeys = new Set<string>();
    for (let attempt = 1; ; attempt++) {
      const { snapshots, missing, review, readOnly } = await this.#inspect(definitions, approved);
      const older = definitions.filter(({ id, schemaVersion }) => (snapshots.get(id)?.manifest.schemaVersion ?? schemaVersion) < schemaVersion);
      // While a newer section stays closed, an older one is converted only in memory, each time that it is read.
      if (readOnly || !missing.size && !older.length) {
        this.#readOnly = readOnly;
        // Other collections open quickly, and holding all of them would take far more memory than one view needs.
        for (const definition of definitions) {
          const snapshot = snapshots.get(definition.id);
          if (snapshot && definition.pack && openedLocalDataSize(definition, snapshot.manifest.serializedBytes) >= LOCAL_DATA_WORKER_MINIMUM_BYTES) this.#unread.set(definition.id, snapshot);
        }
        if (this.#unread.size) {
          this.#unreadTimer = setTimeout(() => this.#forgetUnread(), FIRST_READ_MS);
          (this.#unreadTimer as { unref?: () => void }).unref?.();
        }
        if (this.codec.signal?.aborted) this.#forgetUnread();
        return Object.freeze({
          state: 'ready',
          databaseName: this.databaseName,
          migratedCollections: Object.freeze(migratedCollections.slice()),
          retainedLegacyKeys: Object.freeze([...retainedLegacyKeys]),
          codec: this.codec.id,
          ...(readOnly ? { readOnly } : {}),
        });
      }
      // Saved work is converted only with the approval that names exactly this data.
      if (review && review.identity !== reviewed) throw new BrowserLocalDataUpgradeError(review, reviewed !== undefined);
      if (attempt > MAX_LOCAL_DATA_UPDATE_ATTEMPTS) throw new BrowserLocalDataError('LOCAL_DATA_CONFLICT', 'Browser-local data changed repeatedly in another tab. Try again.');
      const prepared = [...missing.values()].map(item => item.prepared);
      for (const definition of older) {
        const { document, manifest } = snapshots.get(definition.id)!;
        prepared.push(await this.#prepare(definition, document, 'application', manifest.legacyDigest));
      }
      for (const { raw, prepared: { definition } } of missing.values()) if (raw !== null) retainedLegacyKeys.add(definition.legacyKey);
      try {
        // Every collection must still be the one that was inspected, so either all of them are written or none is.
        // The older copies are not part of that transaction, so their text is compared while it can still be abandoned.
        await this.#commit(prepared, new Map(definitions.map(({ id }) => [id, snapshots.get(id)?.manifest ?? null])), [], approved, [],
          () => this.#requireUnchangedLegacy(missing));
        migratedCollections.push(...missing.keys());
      } catch (cause) {
        if (!(cause instanceof BrowserLocalDataError) || cause.code !== 'LOCAL_DATA_CONFLICT') throw cause;
      }
      // What was written, here or by another tab, is read and verified before the workspace opens.
    }
  }

  /** Read and verify everything that is saved, and what opening it would write. This writes nothing itself. */
  async #inspect(definitions: readonly AnyLocalDataCollectionDefinition[], approved: ReadonlySet<string>): Promise<SavedWorkspace> {
    const manifests = await this.#readManifestState(definitions, true);
    const newer = definitions.filter(definition => isNewerSection(definition, manifests.get(definition.id)?.schemaVersion));
    const existing = definitions.filter(definition => manifests.get(definition.id) && !newer.includes(definition)), absent = definitions.filter(({ id }) => !manifests.get(id));
    for (const definition of newer) {
      const manifest = manifests.get(definition.id)!;
      // Metadata of another codec belongs to no collection of this workspace. Without any other collection, there is nothing to open.
      if (manifest.codec !== this.codec.id) throw new BrowserLocalDataError('LOCAL_DATA_LOCKED', `${definition.label} uses ${manifest.codec} and cannot be opened with the active local-data codec.`);
      if (!existing.length) assertLocalDataManifest(definition, manifest);
    }
    if (this.#requireExistingCollections && absent.some(definition => !approved.has(definition.id))) {
      throw new BrowserLocalDataError('LOCAL_DATA_MISSING', 'The encrypted workspace is missing collection manifests. No empty collections were created. Restore a backup into a new workspace, or use an explicit supported storage migration.');
    }
    // A collection that lost its metadata is damaged. It is neither reviewed as absent nor replaced by an empty one.
    if (absent.length) await this.#indexedDb?.requireUnused(absent.map(({ id }) => id));
    // One bounded transaction captures every existing collection, without serial transport round trips.
    const opened = existing.length ? await this.#readSnapshots(existing) : [];
    const snapshots = new Map(existing.map(({ id }, index) => [id, opened[index]!]));
    if (newer.length) return { snapshots, missing: new Map(), review: null, readOnly: Object.freeze({
      newer: Object.freeze(newer.map(({ id, label, schemaVersion: currentVersion }) => {
        const { recordCount: records, schemaVersion: savedVersion } = manifests.get(id)!;
        return Object.freeze({ id, label, records, savedVersion, currentVersion });
      })),
      absent: Object.freeze(absent.map(({ id, label }) => Object.freeze({ id, label }))),
    }) };
    const missing = new Map<string, Readonly<{ raw: string | null; version: number | null; prepared: PreparedCollection }>>();
    // All of the older copies are read in one step, so they belong to the same moment.
    const older = new Map(absent.map(definition => [definition.id, this.#readLegacy(definition)]));
    for (const definition of absent) {
      const raw = older.get(definition.id) ?? null;
      if (approved.has(definition.id) && raw !== null) {
        throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'Explicit collection creation cannot replace a retained legacy document.');
      }
      const document = this.#normalizeLegacy(definition, raw);
      missing.set(definition.id, {
        raw, version: raw === null ? definition.schemaVersion : savedCollectionVersion(definition, JSON.parse(raw)),
        prepared: await this.#prepare(definition, document, raw === null ? 'empty' : 'legacy-localstorage', raw === null ? null : await sha256(raw)),
      });
    }
    return { snapshots, missing, review: await this.#upgradeReview(definitions, approved, { snapshots, missing }), readOnly: null };
  }

  async #upgradeReview(definitions: readonly AnyLocalDataCollectionDefinition[], approved: ReadonlySet<string>,
    { snapshots, missing }: Pick<SavedWorkspace, 'snapshots' | 'missing'>): Promise<BrowserLocalDataUpgradeReview | null> {
    const collections: BrowserLocalDataUpgradeCollection[] = [];
    for (const definition of definitions) {
      const { id, label, schemaVersion: currentVersion } = definition, snapshot = snapshots.get(id), absent = missing.get(id);
      if (!snapshot && absent?.raw == null) continue;
      collections.push(Object.freeze(snapshot
        ? { id, label, source: 'workspace' as const, records: snapshot.manifest.recordCount, savedVersion: snapshot.manifest.schemaVersion, currentVersion, files: null }
        : { id, label, source: 'legacy-localstorage' as const, records: absent!.prepared.records.length, savedVersion: absent!.version, currentVersion, files: null }));
    }
    const added = definitions.filter(({ id }) => missing.get(id)?.raw === null)
      .map(({ id, label, schemaVersion: currentVersion }) => Object.freeze({ id, label, currentVersion })).filter(narrowsWhenAdded);
    if (!openingNeedsReview(collections, added)) return null;
    const files = collections.map(item => {
      const definition = definitions.find(({ id }) => id === item.id)!, snapshot = snapshots.get(item.id);
      if (!definition.binaryReferences || !snapshot) return item;
      const originals = [...collectionBinaryReferences(definition, snapshot.document).values()];
      return Object.freeze({ ...item, files: { count: originals.length, bytes: originals.reduce((total, { byteLength }) => total + byteLength, 0) } });
    });
    return Object.freeze({
      identity: await sha256(JSON.stringify([
        this.databaseName, this.codec.id, definitions.map(({ id, schemaVersion }) => [id, schemaVersion]),
        [...snapshots.values()].map(({ manifest }) => [snapshotIdentity([manifest]), manifest.source, manifest.updatedAt, manifest.legacyKey, manifest.legacyDigest]),
        [...missing].map(([id, { raw, prepared }]) => [id, raw === null ? null : prepared.legacyDigest]), [...approved].sort(),
      ])),
      encrypted: this.codec !== plaintextJsonCodec,
      createMissingCollections: Object.freeze([...approved]),
      collections: Object.freeze(files),
      added: Object.freeze(added),
    });
  }

  #readLegacy(definition: AnyLocalDataCollectionDefinition): string | null {
    try { return this.#storage?.getItem(definition.legacyKey) ?? null; }
    catch (cause) {
      throw new BrowserLocalDataError('LOCAL_DATA_LEGACY_UNAVAILABLE', `Could not read legacy ${definition.label} data for migration.`, { cause });
    }
  }

  /** An older copy has no revision. Another tab may have changed, removed or added one since it was read. */
  #requireUnchangedLegacy(missing: SavedWorkspace['missing']): void {
    for (const { raw, prepared: { definition } } of missing.values()) {
      if (this.#readLegacy(definition) !== raw) throw new BrowserLocalDataError('LOCAL_DATA_CONFLICT', `The older ${definition.label} data changed in another tab.`);
    }
  }

  #normalizeLegacy<T>(definition: LocalDataCollectionDefinition<T>, raw: string | null): T {
    if (raw === null) return definition.normalize(definition.empty());
    if (byteLength(raw) > definition.maximumBytes) {
      throw new BrowserLocalDataError('LOCAL_DATA_LEGACY_TOO_LARGE', `Legacy ${definition.label} data exceeds its application limit.`);
    }
    let parsed: unknown;
    try {
      scanBoundedJson(raw, boundedJsonLimitsForBytes(definition.maximumBytes));
      parsed = JSON.parse(raw);
    } catch (cause) {
      throw new BrowserLocalDataError('LOCAL_DATA_LEGACY_MALFORMED', `Legacy ${definition.label} data is malformed and was not migrated.`, { cause });
    }
    if (parsed === null || typeof parsed !== 'object') {
      throw new BrowserLocalDataError('LOCAL_DATA_LEGACY_MALFORMED', `Legacy ${definition.label} data is malformed and was not migrated.`);
    }
    if (!definition.acceptLegacyRoot(parsed)) {
      throw new BrowserLocalDataError('LOCAL_DATA_LEGACY_MALFORMED', `Legacy ${definition.label} data is malformed and was not migrated.`);
    }
    const version = definition.version(parsed);
    if (version === null && definition.acceptsUnversionedLegacy === false) {
      throw new BrowserLocalDataError(
        'LOCAL_DATA_RETIRED_SCHEMA',
        `Unversioned ${definition.label} data is retired. Export it with the last broad-reader release or choose an explicit reset before continuing; no data was changed.`,
      );
    }
    if (version !== null && version < (definition.minimumReadableVersion ?? 1)) {
      throw new BrowserLocalDataError(
        'LOCAL_DATA_RETIRED_SCHEMA',
        `${definition.label} schema ${version} is retired. Export it as schema ${definition.schemaVersion} with the last broad-reader release or choose an explicit reset; no data was changed.`,
      );
    }
    if (version !== null && version > definition.schemaVersion) {
      throw new BrowserLocalDataError('LOCAL_DATA_FUTURE_SCHEMA', `${definition.label} schema ${version} was created by a newer app version. Update the app before migration; no data was changed.`);
    }
    try { return definition.normalize(parsed); }
    catch (cause) {
      throw new BrowserLocalDataError('LOCAL_DATA_LEGACY_MALFORMED', `Legacy ${definition.label} data is malformed and was not migrated.`, { cause });
    }
  }

  /**
   * Normalise, bound and encode what an updater returned. `before` is the text of the document that it started from, and null
   * content means that nothing changed. The result carries the document as it is saved.
   */
  async #prepareUpdate<T>(definition: LocalDataCollectionDefinition<T>, input: T, manifest: BrowserLocalCollectionManifest, before: string | null,
    options: BrowserLocalDataUpdateOptions = {}): Promise<MeasuredLocalDataDocument<T> & { prepared: PreparedCollection | null }> {
    const pending = () => { requirePendingLocalDataUpdate(options.signal); this.#requireConfirmedCommitState(); };
    // Only what `normalize` returned, here or in the worker, is compared, saved or given back.
    const unchanged = (document: T) => before !== null && documentText(definition, document) === before;
    // Records that take long to pack are also normalised by the worker. The page checks their bounds before it copies them there.
    const whole = definition.pack !== undefined && definition.admit !== undefined && this.#runsInBackground(definition, options, manifest.serializedBytes);
    let document = input;
    if (whole) {
      definition.admit(input);
      // The check and the copy each take a while, so the page can respond in between.
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    } else document = definition.normalize(input);
    pending();
    if (!whole && unchanged(document)) return { document, prepared: null };
    const { saved, measurement, ...prepared } = await this.#prepare(definition, document, 'application', manifest.legacyDigest, options, manifest.serializedBytes, true);
    pending();
    if (whole && saved === undefined) throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', `${definition.label} came back from local preparation without the prepared document.`);
    const stored = { document: saved === undefined ? document : saved as T, ...(measurement === undefined ? {} : { measurement }) };
    return { ...stored, prepared: (whole || saved !== undefined) && unchanged(stored.document) ? null : Object.freeze(prepared) };
  }

  /** The decoded snapshot's verified size selects scheduling, never validity. Small and custom-codec updates stay local; no key crosses a worker. */
  #runsInBackground<T>(definition: LocalDataCollectionDefinition<T>, options: BrowserLocalDataUpdateOptions, retainedBytes: number): boolean {
    return options.preparation === 'background'
      || ((this.codec === plaintextJsonCodec || this.codec.sealed !== undefined) && openedLocalDataSize(definition, retainedBytes) >= LOCAL_DATA_WORKER_MINIMUM_BYTES);
  }

  /** `document` is what the definition's `normalize` just returned, unless the preparation runs in the background, which normalises it. */
  async #prepare<T>(
    definition: LocalDataCollectionDefinition<T>,
    document: T,
    source: BrowserLocalCollectionManifest['source'],
    legacyDigest: string | null,
    options: BrowserLocalDataUpdateOptions = {},
    retainedBytes = 0,
    update = false,
  ): Promise<PreparedCollection> {
    const { signal } = options, settings = { ...(signal ? { signal } : {}), ...(update && definition.pack ? { update } : {}) };
    const content = this.#runsInBackground(definition, options, retainedBytes) ? await this.#prepareInBackground(definition, document, this.codec, settings)
      : await prepareLocalDataContent(definition, document, this.codec, { ...settings, normalized: true });
    return Object.freeze({
      ...content,
      definition,
      source,
      legacyDigest,
    });
  }

  async #readSnapshot<T>(definition: LocalDataCollectionDefinition<T>): Promise<CollectionSnapshot<T>> {
    return (await this.#readSnapshots([definition]))[0]!;
  }

  async #readSnapshots<T>(definitions: readonly LocalDataCollectionDefinition<T>[]): Promise<CollectionSnapshot<T>[]> {
    return this.#openCaptured(definitions, await this.#capture(definitions));
  }

  async #capture(definitions: readonly AnyLocalDataCollectionDefinition[]): Promise<readonly CapturedLocalDataCollection[]> {
    this.#requireOpenSections(definitions);
    const captured = await this.#storageAdapter.capture(definitions.map(definition => definition.id));
    if (captured.length !== definitions.length) throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'A browser-local snapshot is incomplete.');
    return captured;
  }

  async #openCaptured<T>(definitions: readonly LocalDataCollectionDefinition<T>[], captured: readonly CapturedLocalDataCollection[]): Promise<CollectionSnapshot<T>[]> {
    const opened = await Promise.all(definitions.map((definition, index) => this.#firstRead(definition, captured[index]!)));
    const rest = captured.flatMap((_capture, index) => opened[index] ? [] : [index]);
    const documents = rest.length ? await this.#decodeSnapshots(rest.map(index => definitions[index]!), rest.map(index => captured[index]!), this.codec) : [];
    if (documents.length !== rest.length) throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'A browser-local snapshot is incomplete.');
    return captured.map((capture, index) => {
      const document = documents[rest.indexOf(index)]!;
      return Object.freeze({ ...(opened[index] ?? { document, ...takeLocalDataMeasurement(document) }), manifest: capture.manifest, capture });
    });
  }

  /**
   * The document that this workspace opened with, for its first reader only, so two callers never share one. Every stored
   * byte is read and checked again, and must be the same as when the document was verified. Otherwise it is decoded again.
   */
  async #firstRead<T>(definition: LocalDataCollectionDefinition<T>, capture: CapturedLocalDataCollection): Promise<MeasuredLocalDataDocument<T> | null> {
    const next = this.#readback;
    if (next?.committed && next.capture.manifest.collection === definition.id) {
      this.#dropReadback();
      if (!sameCapture(next.capture, capture)) return null;
      await verifyLocalDataCapture(definition, capture, this.codec);
      const result = await next.opened;
      requireUsableCodec(this.codec);
      if ('cause' in result) throw result.cause;
      if (result.documents.length !== 1) throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'A browser-local snapshot is incomplete.');
      const document = result.documents[0] as T;
      return { document, ...takeLocalDataMeasurement(document) };
    }
    const known = this.#unread.get(definition.id);
    if (!known) return null;
    this.#unread.delete(definition.id);
    if (!sameCapture(known.capture, capture)) return null;
    await verifyLocalDataCapture(definition, capture, this.codec);
    requireUsableCodec(this.codec);
    const { document, measurement } = known;
    return { document: document as T, ...(measurement === undefined ? {} : { measurement }) };
  }

  /**
   * Start decoding the proposed ciphertext while its transaction is in flight. Keep it for one
   * immediate reread only, never as proof of a write. A decoding failure belongs to the reader.
   */
  #verifyDuringWrite(definition: AnyLocalDataCollectionDefinition, stored: CapturedLocalDataCollection) {
    if (!definition.verifyReadback || !this.codec.sealed || this.codec.signal?.aborted || this.#readback
      || stored.manifest.source !== 'application' || stored.manifest.serializedBytes < LOCAL_DATA_WORKER_MINIMUM_BYTES) return;
    // Verification orders its own array, not the one being written.
    const capture = { manifest: stored.manifest, records: [...stored.records] };
    const opened = Promise.resolve().then(() => this.#decodeSnapshots([definition], [capture], this.codec))
      .then(documents => ({ documents }), (cause: unknown) => ({ cause }));
    const readback = { capture, opened, committed: false };
    this.#readback = readback;
    return readback;
  }

  #dropReadback() {
    clearTimeout(this.#readbackTimer);
    this.#readback = undefined;
  }

  async #commit(
    prepared: readonly PreparedCollection[],
    expected: ReadonlyMap<string, ExpectedManifest>,
    binaries: readonly PreparedBinaryChanges[] = [],
    createEmpty: ReadonlySet<string> = new Set(),
    verified: readonly Pick<CollectionSnapshot<unknown>, 'capture'>[] = [],
    requireUnchangedSource?: () => void,
  ): Promise<ReadonlyMap<string, BrowserLocalCollectionManifest>> {
    this.#requireConfirmedCommitState();
    const now = this.#now();
    const updatedAt = Number.isFinite(now.getTime()) ? now.toISOString() : new Date().toISOString();
    binaries = binaries.filter(change => change.writes.length || change.remove.length);
    for (const [collection, manifest] of expected) {
      if (!this.#definitions.has(collection) || (manifest !== null && manifest.collection !== collection)) {
        throw new BrowserLocalDataError('INVALID_LOCAL_DATA_UPDATE', 'A workspace update contains an invalid expected revision.');
      }
    }
    for (const item of prepared) if (!expected.has(item.definition.id)) {
      throw new BrowserLocalDataError('INVALID_LOCAL_DATA_UPDATE', 'A workspace update is missing its expected revision.');
    }
    for (const change of binaries) if (!prepared.some(item => item.definition.id === change.collection)) {
      throw new BrowserLocalDataError('INVALID_LOCAL_DATA_UPDATE', 'Retained files require an atomic collection update.');
    }
    const collections = prepared.map(item => ({
      manifest: proposedManifest(item, expected.get(item.definition.id)?.revision ?? 0, this.codec.id, updatedAt),
      records: item.records,
    }));
    const manifests = new Map(collections.map(item => [item.manifest.collection, item.manifest]));
    try {
      const change = { expected, collections, binaries, createEmpty };
      if (!this.#indexedDb) requireUnchangedSource?.();
      const readback = collections.length === 1 && verified.length
        ? this.#verifyDuringWrite(prepared[0]!.definition, collections[0]!) : undefined;
      try {
        if (this.#indexedDb) await this.#indexedDb.commit(change, verified.map(item => item.capture), requireUnchangedSource);
        else await this.#storageAdapter.commit(change);
        if (readback && this.#readback === readback) {
          readback.committed = true;
          this.#readbackTimer = setTimeout(() => this.#dropReadback(), 1_000);
          (this.#readbackTimer as { unref?: () => void }).unref?.();
        }
      } finally {
        if (readback && !readback.committed && this.#readback === readback) this.#dropReadback();
      }
      return manifests;
    } catch (cause) {
      if (cause instanceof UnacknowledgedIndexedDbCommit) {
        this.#commitState = 'recovering';
        const outcome = await this.#classifyTimedOutCommit(prepared, expected, manifests);
        this.#commitState = outcome === 'unknown' ? 'unknown' : 'confirmed';
        if (outcome === 'committed') return manifests;
        if (outcome === 'rejected') throw cause;
      }
      if (!(cause instanceof BrowserLocalDataError) || ['LOCAL_DATA_TIMEOUT', 'LOCAL_DATA_COMMIT_UNKNOWN'].includes(cause.code)) {
        this.#commitState = 'unknown';
        throw new BrowserLocalDataError('LOCAL_DATA_COMMIT_UNKNOWN', 'The workspace write may have succeeded, but its outcome could not be confirmed. Reload and review the saved record before making another change.', { cause });
      }
      throw cause;
    }
  }

  async #classifyTimedOutCommit(
    prepared: readonly PreparedCollection[],
    expectedManifests: ReadonlyMap<string, ExpectedManifest>,
    proposedManifests: ReadonlyMap<string, BrowserLocalCollectionManifest>,
  ): Promise<OperationOutcome> {
    try {
      const snapshots = await this.#readSnapshots(prepared.map((item) => item.definition));
      const committed = snapshots.every((snapshot, index) => {
        const item = prepared[index];
        if (!item) return false;
        const proposedManifest = proposedManifests.get(item.definition.id);
        return proposedManifest !== undefined
          && manifestMatchesExpected(snapshot.manifest, proposedManifest)
          && collectionContentMatches(item, snapshot.manifest, this.codec.id);
      });
      if (committed) return operationOutcome({ acknowledged: null, verification: 'exact' });
    } catch {
      // A missing or temporarily unreadable snapshot can still be an exact
      // pre-write state. Compare the bounded manifests separately below.
    }
    try {
      const current = await this.#readManifestState(prepared.map((item) => item.definition));
      const notCommitted = prepared.every((item) => {
        const expectedManifest = expectedManifests.get(item.definition.id);
        return expectedManifest !== undefined
          && manifestMatchesExpected(current.get(item.definition.id), expectedManifest);
      });
      // The recovery transaction runs after the timed-out transaction settles. Only
      // the complete original revision set can establish that it did not commit.
      return operationOutcome({ acknowledged: null, verification: notCommitted ? 'not_written' : 'different' });
    } catch {
      return operationOutcome({ acknowledged: null, verification: 'unavailable' });
    }
  }

  /** `newerSections` also admits the metadata of a section that a newer version saved. Its records stay refused. */
  async #readManifestState(
    definitions: readonly AnyLocalDataCollectionDefinition[],
    newerSections = false,
  ): Promise<Map<string, BrowserLocalCollectionManifest | undefined>> {
    const manifests = await this.#storageAdapter.manifests(definitions.map(definition => definition.id));
    if (manifests.length !== definitions.length) throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'The workspace manifest response is incomplete.');
    return new Map(definitions.map((definition, index) => {
      const manifest = manifests[index];
      if (manifest !== undefined) {
        if (newerSections && isNewerSection(definition, manifest?.schemaVersion)) assertLocalDataManifestShape(definition, manifest);
        else assertLocalDataManifest(definition, manifest);
      }
      return [definition.id, manifest];
    }));
  }
}
