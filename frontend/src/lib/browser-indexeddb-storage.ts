import {
  BrowserLocalDataError, plaintextJsonCodec, assertLocalDataManifest, encodedByteLimit, verifyStoredRecord,
  type AnyLocalDataCollectionDefinition, type LocalDataCollectionDefinition, type BrowserLocalDataCodec,
  type BrowserLocalStoredRecord, type BrowserLocalCollectionManifest, type CapturedLocalDataCollection,
} from './browser-local-data-content.ts';
import { localDataManifestMatches as manifestMatchesExpected, type LocalDataStorage, type LocalDataStorageCommit } from '../../../packages/workspace/local-data-storage.mts';
import type { BrowserLocalStoredBinary } from './browser-local-binaries.ts';

import {
  LOCAL_DATA_DATABASE_VERSION, LOCAL_DATA_RECORD_STORE, LOCAL_DATA_MANIFEST_STORE, LOCAL_DATA_BINARY_STORE,
} from '../../../packages/contracts/browser-local-storage.mts';
export {
  LOCAL_DATA_DATABASE_NAME, LOCAL_DATA_DATABASE_VERSION, LOCAL_DATA_RECORD_STORE, LOCAL_DATA_MANIFEST_STORE, LOCAL_DATA_BINARY_STORE,
} from '../../../packages/contracts/browser-local-storage.mts';

const RECORD_COLLECTION_INDEX = 'collection';
const RECORD_ORDER_INDEX = 'collection-order';

/**
 * A timed-out IndexedDB transaction has had abort attempted. A subsequent
 * transaction is ordered after it, so the provider can reconcile exact content.
 * A disconnected external request cannot make this guarantee.
 */
export class UnacknowledgedIndexedDbCommit extends BrowserLocalDataError {}

function withDeadline<T>(label: string, task: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new BrowserLocalDataError('LOCAL_DATA_TIMEOUT', `${label} timed out.`)), timeoutMs);
    task.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (cause) => { clearTimeout(timer); reject(cause); },
    );
  });
}

function requestResult<T>(request: IDBRequest<T>, label: string, timeoutMs: number): Promise<T> {
  return withDeadline(label, new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new BrowserLocalDataError('LOCAL_DATA_REQUEST_FAILED', `${label} failed.`));
  }), timeoutMs);
}

function transactionComplete(transaction: IDBTransaction, label: string, timeoutMs: number): Promise<void> {
  const completion = withDeadline(label, new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new BrowserLocalDataError('LOCAL_DATA_TRANSACTION_ABORTED', `${label} was aborted.`));
    transaction.onerror = () => { /* onabort carries the stable terminal failure */ };
  }), timeoutMs);
  // Some operations deliberately await one or more request results before
  // awaiting the transaction. Observe an earlier transaction failure now so a
  // stalled renderer cannot surface it as an unhandled rejection; callers
  // still receive the original rejection when they await `completion`.
  void completion.catch(() => undefined);
  return completion;
}

// Limit materialisation before the per-record and cumulative byte checks.
// Only ask for the next page once every record in this one has passed.
const RECORD_PAGE_SIZE = 16;

async function readBoundedStoredRecords<T>(
  store: IDBObjectStore,
  definition: LocalDataCollectionDefinition<T>,
  manifest: BrowserLocalCollectionManifest,
  codec: BrowserLocalDataCodec,
  timeoutMs: number,
): Promise<BrowserLocalStoredRecord[]> {
  const label = `Reading ${definition.label}`;
  // Use the collection index to include rows with a missing or invalid ordinal.
  const count = await requestResult(store.index(RECORD_COLLECTION_INDEX).count(definition.id), label, timeoutMs);
  if (count > definition.maximumRecords) {
    throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', `${definition.label} exceeds its bounded record count.`);
  }
  if (count !== manifest.recordCount) {
    throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', `${definition.label} record count does not match its manifest.`);
  }

  const records: BrowserLocalStoredRecord[] = [];
  const lookupKeys = new Set<string>();
  const recordLimit = encodedByteLimit(codec, definition.maximumBytes, 1);
  let remaining = encodedByteLimit(codec, definition.maximumBytes * 2, definition.maximumRecords);
  while (records.length < count) {
    const size = Math.min(RECORD_PAGE_SIZE, count - records.length);
    const range = IDBKeyRange.bound([definition.id, records.length], [definition.id, records.length + size - 1]);
    const request = store.index(RECORD_ORDER_INDEX).getAll(range, size) as IDBRequest<BrowserLocalStoredRecord[]>;
    const page = await requestResult(request, label, timeoutMs);
    if (page.length !== size) {
      throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', `${definition.label} contains an incomplete record sequence.`);
    }
    for (const record of page) {
      verifyStoredRecord(record, definition, codec.id, lookupKeys, Math.min(recordLimit, remaining));
      if (record.ordinal !== records.length) {
        throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', `${definition.label} contains an invalid stored record order.`);
      }
      remaining -= record.payloadBytes;
      records.push(record);
    }
  }
  return records;
}

// A manifest checked in this transaction identifies the whole collection
// previously decoded and digest-verified by the coordinator. Never optimise
// creation, upgrades, encrypted content, added or removed keys, or an
// arbitrary permutation. Editing a Case can move it to the front.
export function changedPlaintextRecords(
  prior: CapturedLocalDataCollection | undefined, next: CapturedLocalDataCollection,
) {
  if (!prior || prior.manifest.codec !== plaintextJsonCodec.id || next.manifest.codec !== plaintextJsonCodec.id
    || prior.manifest.schemaVersion !== next.manifest.schemaVersion || next.manifest.source !== 'application'
    || prior.manifest.collection !== next.manifest.collection || prior.manifest.recordCount !== prior.records.length
    || next.manifest.recordCount !== next.records.length || prior.records.length !== next.records.length) return null;

  const ordered = new Map(prior.records.map(record => [record.ordinal, record]));
  if (!next.records.length) return null;
  const moved = prior.records.find(record => record.lookupKey === next.records[0]!.lookupKey);
  if (!moved || moved.ordinal >= next.records.length) return null;
  const writes: BrowserLocalStoredRecord[] = [];
  for (const [index, item] of next.records.entries()) {
    const from = index === 0 ? moved.ordinal : index <= moved.ordinal ? index - 1 : index;
    const old = ordered.get(from);
    if (!old || item.ordinal !== index || old.lookupKey !== item.lookupKey || item.codec !== old.codec
      || old.collection !== item.collection || item.collection !== next.manifest.collection) return null;
    if (from !== index || item.payload !== old.payload || item.payloadBytes !== old.payloadBytes) writes.push(item);
  }
  // Free the old slot first, then move predecessors towards it from the end.
  // There is no transient duplicate in the unique (collection, ordinal) index.
  if (moved.ordinal > 0) writes.reverse();
  return { remove: moved.ordinal > 0 ? moved.key : null, writes };
}

/** IndexedDB transaction I/O. Domain updates, migration and retries stay in the provider. */
export class IndexedDbLocalDataStorage implements LocalDataStorage {
  readonly databaseName: string;
  readonly timeoutMs: number;
  readonly codec: BrowserLocalDataCodec;
  #factory: IDBFactory;
  #definition: (id: string) => AnyLocalDataCollectionDefinition;
  #assertWritable: () => void;
  #databasePromise: Promise<IDBDatabase> | null = null;
  #databaseInvalidated = false;
  #createdDatabase = false;

  get createdDatabase(): boolean { return this.#createdDatabase; }

  constructor(options: Readonly<{
    databaseName: string; timeoutMs: number; codec: BrowserLocalDataCodec; factory: IDBFactory;
    definition: (id: string) => AnyLocalDataCollectionDefinition;
    assertWritable: () => void;
  }>) {
    this.databaseName = options.databaseName;
    this.timeoutMs = options.timeoutMs;
    this.codec = options.codec;
    this.#factory = options.factory;
    this.#definition = options.definition;
    this.#assertWritable = options.assertWritable;
  }

  async files(collection: string, keys: readonly string[]): Promise<(BrowserLocalStoredBinary | undefined)[]> {
    const database = await this.#database();
    const transaction = database.transaction(LOCAL_DATA_BINARY_STORE, 'readonly');
    const done = transactionComplete(transaction, 'Reading retained files', this.timeoutMs);
    try {
      const stored = await Promise.all(keys.map(key => requestResult(transaction.objectStore(LOCAL_DATA_BINARY_STORE).get([collection, key]) as IDBRequest<BrowserLocalStoredBinary | undefined>, 'Reading a retained file', this.timeoutMs)));
      await done;
      return stored;
    } catch (cause) {
      try { transaction.abort(); } catch { /* already terminal */ }
      await done.catch(() => undefined);
      throw new BrowserLocalDataError('LOCAL_DATA_READ_FAILED', 'Selected retained files could not be read. No saved data was changed.', { cause });
    }
  }

  async capture(collections: readonly string[]): Promise<CapturedLocalDataCollection[]> {
    const definitions = collections.map(id => this.#definition(id));
    const database = await this.#database();
    const transaction = database.transaction([LOCAL_DATA_RECORD_STORE, LOCAL_DATA_MANIFEST_STORE], 'readonly');
    const label = definitions.length === 1 ? definitions[0]!.label : 'workspace collections';
    const done = transactionComplete(transaction, `Reading ${label}`, this.timeoutMs);
    let captured: CapturedLocalDataCollection[];
    try {
      captured = await withDeadline(`Reading ${label}`, Promise.all(definitions.map(async (definition) => {
        const manifest = await requestResult(
          transaction.objectStore(LOCAL_DATA_MANIFEST_STORE).get(definition.id) as IDBRequest<BrowserLocalCollectionManifest | undefined>,
          `Reading the ${definition.label} manifest`,
          this.timeoutMs,
        );
        if (!manifest) throw new BrowserLocalDataError('LOCAL_DATA_MISSING', `${definition.label} has no migration manifest.`);
        assertLocalDataManifest(definition, manifest);
        if (manifest.codec !== this.codec.id) {
          throw new BrowserLocalDataError('LOCAL_DATA_LOCKED', `${definition.label} uses ${manifest.codec} and cannot be opened with the active local-data codec.`);
        }
        const records = await readBoundedStoredRecords(
          transaction.objectStore(LOCAL_DATA_RECORD_STORE),
          definition,
          manifest,
          this.codec,
          this.timeoutMs,
        );
        return { manifest, records };
      })), this.timeoutMs);
      await done;
    } catch (cause) {
      try { transaction.abort(); } catch { /* the transaction may already be terminal */ }
      await done.catch(() => undefined);
      if (cause instanceof BrowserLocalDataError) throw cause;
      throw new BrowserLocalDataError(
        'LOCAL_DATA_READ_FAILED',
        `${label} could not be read from workspace storage.`,
        { cause },
      );
    }
    return captured;
  }


  async manifests(collections: readonly string[]): Promise<(BrowserLocalCollectionManifest | undefined)[]> {
    const database = await this.#database();
    const transaction = database.transaction(LOCAL_DATA_MANIFEST_STORE, 'readonly');
    const done = transactionComplete(transaction, 'Reconciling browser-local data', this.timeoutMs);
    try {
      const store = transaction.objectStore(LOCAL_DATA_MANIFEST_STORE);
      const manifests = await Promise.all(collections.map(collection => requestResult(
        store.get(collection) as IDBRequest<BrowserLocalCollectionManifest | undefined>,
        `Reading the ${this.#definition(collection).label} manifest`,
        this.timeoutMs,
      )));
      await done;
      return manifests;
    } catch (cause) {
      try { transaction.abort(); } catch { /* the transaction may already be terminal */ }
      await done.catch(() => undefined);
      if (cause instanceof BrowserLocalDataError) throw cause;
      throw new BrowserLocalDataError('LOCAL_DATA_READ_FAILED', 'Browser-local commit recovery could not read the current manifests.', { cause });
    }
  }

  /**
   * A conversion also depends on text outside this database. `requireUnchangedSource` throws when that text is no longer the
   * text that was read. It runs once the last write is held, while the transaction can still be abandoned as a whole.
   */
  async commit(change: LocalDataStorageCommit, verified: readonly CapturedLocalDataCollection[] = [], requireUnchangedSource?: () => void): Promise<void> {
    this.#assertWritable();
    const database = await this.#database();
    const creating = [...change.expected].filter(([, manifest]) => manifest === null).map(([collection]) => collection);
    const transaction = database.transaction([LOCAL_DATA_RECORD_STORE, LOCAL_DATA_MANIFEST_STORE,
      ...(change.binaries.length || creating.length ? [LOCAL_DATA_BINARY_STORE] : [])], 'readwrite');
    const done = transactionComplete(transaction, 'Saving browser-local data', this.timeoutMs);
    let changedSource: unknown = null;
    try {
      const records = transaction.objectStore(LOCAL_DATA_RECORD_STORE);
      const manifests = transaction.objectStore(LOCAL_DATA_MANIFEST_STORE);
      const expected = [...change.expected];
      const current = await Promise.all(expected.map(([collection]) => requestResult(
        manifests.get(collection) as IDBRequest<BrowserLocalCollectionManifest | undefined>,
        `Checking the ${this.#definition(collection).label} revision`, this.timeoutMs,
      )));
      for (const [index, [collection, manifest]] of expected.entries()) {
        if (!manifestMatchesExpected(current[index], manifest)) {
          throw new BrowserLocalDataError('LOCAL_DATA_CONFLICT', `${this.#definition(collection).label} changed in another tab.`);
        }
      }
      for (const collection of creating) await this.#requireUnused(transaction, collection);
      this.#assertWritable();
      let last: IDBRequest | null = null;
      for (const next of change.collections) {
        const { manifest } = next;
        const expected = change.expected.get(manifest.collection);
        const prior = this.codec === plaintextJsonCodec ? verified.find(item => item.manifest === expected) : undefined;
        const delta = changedPlaintextRecords(prior, next);
        if (!delta) records.delete(IDBKeyRange.bound([manifest.collection], [manifest.collection, []]));
        else if (delta.remove) records.delete(delta.remove);
        for (const record of delta?.writes ?? next.records) records.put(record);
        last = manifests.put(manifest);
      }
      for (const binary of change.binaries) {
        const files = transaction.objectStore(LOCAL_DATA_BINARY_STORE);
        for (const key of binary.remove) files.delete([binary.collection, key]);
        for (const record of binary.writes) files.put(record);
      }
      if (last && requireUnchangedSource) last.onsuccess = () => {
        try { requireUnchangedSource(); } catch (cause) { changedSource = cause; transaction.abort(); }
      };
      await done;
    } catch (cause) {
      try { transaction.abort(); } catch { /* the transaction may already be terminal */ }
      await done.catch(() => undefined);
      if (changedSource instanceof BrowserLocalDataError) throw changedSource;
      if (cause instanceof BrowserLocalDataError && cause.code === 'LOCAL_DATA_TIMEOUT') {
        throw new UnacknowledgedIndexedDbCommit(cause.code, cause.message, { cause });
      }
      if (cause instanceof BrowserLocalDataError) throw cause;
      if (cause instanceof DOMException && cause.name === 'QuotaExceededError') {
        throw new BrowserLocalDataError('LOCAL_DATA_QUOTA', 'Could not save browser-local data because this origin is out of storage space.', { cause });
      }
      throw new BrowserLocalDataError('LOCAL_DATA_WRITE_FAILED', 'Could not save browser-local data. Browser storage may be unavailable.', { cause });
    }
  }

  /** Refuse collections without metadata that still hold records or files. A commit checks this again before it writes. */
  async requireUnused(collections: readonly string[]): Promise<void> {
    const transaction = (await this.#database()).transaction([LOCAL_DATA_RECORD_STORE, LOCAL_DATA_BINARY_STORE], 'readonly');
    const done = transactionComplete(transaction, 'Checking absent collections', this.timeoutMs);
    try {
      for (const collection of collections) await this.#requireUnused(transaction, collection);
      await done;
    } catch (cause) {
      try { transaction.abort(); } catch { /* the transaction may already be terminal */ }
      await done.catch(() => undefined);
      if (cause instanceof BrowserLocalDataError) throw cause;
      throw new BrowserLocalDataError('LOCAL_DATA_READ_FAILED', 'Browser-local data could not be checked before opening. Nothing was changed.', { cause });
    }
  }

  async #requireUnused(transaction: IDBTransaction, collection: string): Promise<void> {
    const range = IDBKeyRange.bound([collection], [collection, []]);
    const counts = await Promise.all([
      requestResult(transaction.objectStore(LOCAL_DATA_RECORD_STORE).count(range), 'Checking retained records before collection creation', this.timeoutMs),
      requestResult(transaction.objectStore(LOCAL_DATA_BINARY_STORE).count(range), 'Checking retained files before collection creation', this.timeoutMs),
    ]);
    if (counts.some(count => count !== 0)) {
      throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'The missing collection still has retained records or files. Nothing was replaced; restore from a verified backup or recover its missing metadata.');
    }
  }

  async close(): Promise<void> {
    try { if (this.#databasePromise) (await this.#databasePromise).close(); }
    finally {
      this.#databasePromise = null;
      this.#databaseInvalidated = false;
      this.#createdDatabase = false;
    }
  }

  async #database(): Promise<IDBDatabase> {
    const factory = this.#factory;
    if (!factory) throw new BrowserLocalDataError('LOCAL_DATA_UNSUPPORTED', 'This workspace does not use IndexedDB.');
    if (this.#databaseInvalidated) {
      throw new BrowserLocalDataError('LOCAL_DATA_VERSION_CHANGED', 'Browser-local data changed in another tab. Reload this page before continuing.');
    }
    if (this.#databasePromise) return this.#databasePromise;
    this.#databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(this.databaseName, LOCAL_DATA_DATABASE_VERSION);
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new BrowserLocalDataError('LOCAL_DATA_TIMEOUT', 'Opening browser-local data timed out.'));
      }, this.timeoutMs);
      const fail = (cause: BrowserLocalDataError) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(cause);
      };
      request.onupgradeneeded = event => {
        if (settled) { request.transaction?.abort(); return; }
        this.#createdDatabase = event.oldVersion === 0;
        const database = request.result;
        if (!database.objectStoreNames.contains(LOCAL_DATA_RECORD_STORE)) {
          const records = database.createObjectStore(LOCAL_DATA_RECORD_STORE, { keyPath: 'key' });
          records.createIndex(RECORD_COLLECTION_INDEX, 'collection', { unique: false });
          records.createIndex(RECORD_ORDER_INDEX, ['collection', 'ordinal'], { unique: true });
        }
        if (!database.objectStoreNames.contains(LOCAL_DATA_MANIFEST_STORE)) {
          database.createObjectStore(LOCAL_DATA_MANIFEST_STORE, { keyPath: 'collection' });
        }
        if (!database.objectStoreNames.contains(LOCAL_DATA_BINARY_STORE)) {
          database.createObjectStore(LOCAL_DATA_BINARY_STORE, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => {
        if (settled) { request.result.close(); return; }
        settled = true;
        clearTimeout(timer);
        request.result.onversionchange = () => {
          this.#databaseInvalidated = true;
          request.result.close();
          this.#databasePromise = null;
        };
        resolve(request.result);
      };
      request.onerror = () => {
        const cause = request.error;
        if (cause?.name === 'VersionError') {
          fail(new BrowserLocalDataError('LOCAL_DATA_FUTURE_DATABASE', 'Browser-local data was created by a newer app version.', { cause }));
          return;
        }
        fail(new BrowserLocalDataError('LOCAL_DATA_OPEN_FAILED', 'Could not open browser-local data.', { cause }));
      };
      request.onblocked = () => {
        fail(new BrowserLocalDataError('LOCAL_DATA_BLOCKED', 'Browser-local data is open in another tab that must be reloaded before migration can continue.'));
      };
    }).catch((cause) => {
      this.#databasePromise = null;
      throw cause;
    });
    return this.#databasePromise;
  }
}
