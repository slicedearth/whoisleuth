import {
  BrowserLocalDataError,
  BrowserLocalDataProvider,
  BrowserLocalDataUpgradeError,
  captureBrowserLocalDataUpdateOptions,
  type AnyLocalDataCollectionDefinition,
  type BrowserLocalDataInitialization,
  type BrowserLocalDataInitializationOptions,
  type BrowserLocalDataUpgradeReview,
  type BrowserLocalDataUpgradeSource,
  type BrowserLocalDataCommitListener,
  type LocalDataCollectionDefinition,
  type BrowserLocalDataUpdater,
  type BrowserLocalDataEdit,
  type BrowserLocalDataBatchUpdate,
  type BrowserLocalDataUpdateOptions,
  type BrowserLocalDataBatchUpdateOptions,
  type MeasuredLocalDataDocument,
} from './browser-local-data.ts';
import type {
  BrowserLocalCollectionDocumentMap,
  BrowserLocalCollectionId,
} from './browser-local-data-definitions.ts';
import { isDeferredModuleLoadError, loadDeferredModule } from './deferred-module.ts';
import { decodeBrowserLocalDataSnapshots, loadBrowserLocalDataPreparation } from './browser-local-data-worker.ts';
import { currentBrowserWorkspaceId, DEFAULT_BROWSER_WORKSPACE } from './browser-workspace-context.ts';
import { isLocalApplication } from './local-application-context.ts';

export type BrowserLocalDataServiceState =
  | Readonly<{ state: 'idle' | 'initializing' }>
  | Readonly<{ state: 'ready'; initialization: BrowserLocalDataInitialization }>
  /** Saved work is in an older format. It stays as it is until this review is approved, and every other reader is refused. */
  | Readonly<{ state: 'upgrade'; review: BrowserLocalDataUpgradeReview; changed: boolean }>
  | Readonly<{ state: 'error'; code: string; detail: string }>;

/** Loading one collection is distinct from initialising the shared provider. */
export type BrowserLocalCollectionLoadState = 'idle' | 'loading' | 'ready' | 'unavailable';

export type BrowserLocalDataProviderBoundary = Readonly<{
  initialize: BrowserLocalDataProvider['initialize'];
  readUpgradeSource?: BrowserLocalDataProvider['readUpgradeSource'];
  restoreLegacyCopies: BrowserLocalDataProvider['restoreLegacyCopies'];
  read: BrowserLocalDataProvider['read'];
  readMeasured?: BrowserLocalDataProvider['readMeasured'];
  readMany: BrowserLocalDataProvider['readMany'];
  readManySnapshot: BrowserLocalDataProvider['readManySnapshot'];
  readManySnapshotIdentity: BrowserLocalDataProvider['readManySnapshotIdentity'];
  update: BrowserLocalDataProvider['update'];
  edit: BrowserLocalDataProvider['edit'];
  measure?: BrowserLocalDataProvider['measure'];
  updateMany: BrowserLocalDataProvider['updateMany'];
  close?: BrowserLocalDataProvider['close'];
}>;

export type BrowserLocalDataServiceDependencies = Readonly<{
  loadCollections: () => Promise<readonly AnyLocalDataCollectionDefinition[]>;
  createProvider: (oncommit: BrowserLocalDataCommitListener) => BrowserLocalDataProviderBoundary | Promise<BrowserLocalDataProviderBoundary>;
}>;

function boundedDetail(cause: unknown): string {
  return (cause instanceof Error ? cause.message : 'Browser-local data could not be initialised.')
    .replace(/[\u0000-\u001f\u007f]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 240) || 'Browser-local data could not be initialised.';
}

export function createBrowserLocalDataService(
  dependencies: Partial<BrowserLocalDataServiceDependencies> = {},
) {
  const loadCollections = dependencies.loadCollections ?? (() => loadDeferredModule(
    () => import('./browser-local-data-definitions.ts'),
  )
    .then((module) => isLocalApplication() ? module.FILESYSTEM_COLLECTIONS : module.BROWSER_LOCAL_COLLECTIONS));
  const createProvider = dependencies.createProvider ?? (async (oncommit: BrowserLocalDataCommitListener) => {
    const options: ConstructorParameters<typeof BrowserLocalDataProvider>[0] = {
      oncommit, decodeSnapshots: decodeBrowserLocalDataSnapshots,
      prepareInBackground: async (...args) => {
        const { prepareBrowserLocalDataContent } = await loadBrowserLocalDataPreparation(args[3] ?? {});
        return prepareBrowserLocalDataContent(...args);
      },
      editInBackground: async (...args) => {
        const { editBrowserLocalDataContent } = await loadBrowserLocalDataPreparation(args[4] ?? {});
        return editBrowserLocalDataContent(...args);
      },
      measureInBackground: async (...args) => {
        const { measureBrowserLocalDataContent } = await loadBrowserLocalDataPreparation(args[3] ?? {});
        return measureBrowserLocalDataContent(...args);
      },
    };
    if (isLocalApplication()) {
      const { createLocalApplicationStorage, localApplicationInfo } = await loadDeferredModule(() => import('./local-application-storage.ts'));
      const info = await localApplicationInfo();
      return new BrowserLocalDataProvider({ ...options, databaseName: `local-workspace-${info.workspaceId}`, timeoutMs: 60_000,
        storageAdapter: createLocalApplicationStorage(location.origin, info.workspaceId) });
    }
    if (currentBrowserWorkspaceId() === DEFAULT_BROWSER_WORKSPACE) return new BrowserLocalDataProvider(options);
    const { createNamedWorkspaceProvider } = await loadDeferredModule(() => import('./browser-workspace-provider.ts'));
    return createNamedWorkspaceProvider(options);
  });
  const listeners = new Map<BrowserLocalCollectionId, Set<() => void>>();
  let providerPromise: Promise<BrowserLocalDataProviderBoundary> | null = null;
  let collectionsPromise: Promise<readonly AnyLocalDataCollectionDefinition[]> | null = null;
  let serviceState: BrowserLocalDataServiceState = Object.freeze({ state: 'idle' });

  function subscribe(id: BrowserLocalCollectionId, listener: () => void): () => void {
    const collectionListeners = listeners.get(id) ?? new Set<() => void>();
    collectionListeners.add(listener);
    listeners.set(id, collectionListeners);
    return () => {
      collectionListeners.delete(listener);
      if (!collectionListeners.size) listeners.delete(id);
    };
  }

  function notifyCommitted(ids: readonly string[]): void {
    for (const [id, collectionListeners] of listeners) {
      if (!ids.includes(id)) continue;
      for (const listener of [...collectionListeners]) {
        try { void Promise.resolve(listener()).catch(() => {}); } catch { /* Observers do not participate in persistence. */ }
      }
    }
  }

  function collections(): Promise<readonly AnyLocalDataCollectionDefinition[]> {
    if (collectionsPromise) return collectionsPromise;
    const loading = loadCollections().catch((cause) => {
      collectionsPromise = null;
      throw cause;
    });
    collectionsPromise = loading;
    return loading;
  }

  async function collection<Collection extends BrowserLocalCollectionId>(
    id: Collection,
  ): Promise<LocalDataCollectionDefinition<BrowserLocalCollectionDocumentMap[Collection]>> {
    const definitions = await collections();
    const definition = definitions.find((candidate) => candidate.id === id);
    if (!definition) {
      throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', `The ${id} collection is unavailable.`);
    }
    return definition as LocalDataCollectionDefinition<BrowserLocalCollectionDocumentMap[Collection]>;
  }

  async function activeProvider(options: BrowserLocalDataInitializationOptions = {}): Promise<BrowserLocalDataProviderBoundary> {
    if (providerPromise) return providerPromise;
    serviceState = Object.freeze({ state: 'initializing' });
    providerPromise = (async () => {
      try {
        const definitions = await collections();
        const nextProvider = await createProvider(notifyCommitted);
        const initialization = await nextProvider.initialize(definitions, options).catch(async (cause) => {
          try { await nextProvider.close?.(); } catch { /* Preserve the original initialisation failure. */ }
          throw cause;
        });
        serviceState = Object.freeze({ state: 'ready', initialization });
        return nextProvider;
      } catch (cause) {
        providerPromise = null;
        serviceState = cause instanceof BrowserLocalDataUpgradeError
          ? Object.freeze({ state: 'upgrade', review: cause.review, changed: cause.changed })
          : Object.freeze({
            state: 'error',
            code: cause instanceof BrowserLocalDataError
              ? cause.code
              : isDeferredModuleLoadError(cause)
                ? 'DEFERRED_MODULE_UNAVAILABLE'
                : 'LOCAL_DATA_INITIALIZATION_FAILED',
            detail: boundedDetail(cause),
          });
        throw cause;
      }
    })();
    return providerPromise;
  }

  async function initialize(options: BrowserLocalDataInitializationOptions = {}): Promise<BrowserLocalDataServiceState> {
    const captured = {
      ...(options.createMissingCollections ? { createMissingCollections: [...options.createMissingCollections] } : {}),
      ...(options.reviewedUpgrade === undefined ? {} : { reviewedUpgrade: options.reviewedUpgrade }),
    };
    // An opening that began before this approval cannot use it. Let it end first, so the approval is not lost.
    while (captured.reviewedUpgrade !== undefined && providerPromise) {
      try { await providerPromise; break; } catch { /* its own caller received the failure */ }
    }
    try { await activeProvider(captured); }
    catch { /* the explicit error state is returned below */ }
    return serviceState;
  }

  /** Convert exactly the reviewed data. If it changed, nothing is converted and the state holds its new review. */
  function approveUpgrade(review: BrowserLocalDataUpgradeReview): Promise<BrowserLocalDataServiceState> {
    return initialize({ createMissingCollections: review.createMissingCollections, reviewedUpgrade: review.identity });
  }

  /** The reviewed data before its conversion, through a provider of its own that writes nothing. */
  async function readUpgradeSource(review: BrowserLocalDataUpgradeReview): Promise<BrowserLocalDataUpgradeSource> {
    const definitions = await collections(), provider = await createProvider(notifyCommitted);
    try {
      if (!provider.readUpgradeSource) throw new BrowserLocalDataError('LOCAL_DATA_UNSUPPORTED', 'This workspace cannot be read before its conversion.');
      return await provider.readUpgradeSource(definitions, { createMissingCollections: review.createMissingCollections, reviewedUpgrade: review.identity });
    } finally { await provider.close?.(); }
  }

  async function restoreLegacyCopies() {
    if (currentBrowserWorkspaceId() !== DEFAULT_BROWSER_WORKSPACE) throw new Error('Named workspaces use portable backups; no historical legacy copy exists.');
    const [provider, definitions] = await Promise.all([activeProvider(), collections()]);
    return provider.restoreLegacyCopies(definitions);
  }

  async function read<Collection extends BrowserLocalCollectionId>(
    id: Collection,
  ): Promise<BrowserLocalCollectionDocumentMap[Collection]> {
    const [provider, definition] = await Promise.all([activeProvider(), collection(id)]);
    return provider.read(definition);
  }

  async function readMeasured<Collection extends BrowserLocalCollectionId>(
    id: Collection,
  ): Promise<MeasuredLocalDataDocument<BrowserLocalCollectionDocumentMap[Collection]>> {
    const [provider, definition] = await Promise.all([activeProvider(), collection(id)]);
    return provider.readMeasured ? provider.readMeasured(definition) : { document: await provider.read(definition) };
  }

  async function readMany<Collection extends BrowserLocalCollectionId>(
    ids: readonly Collection[],
  ): Promise<Pick<BrowserLocalCollectionDocumentMap, Collection>> {
    const [provider, definitions] = await Promise.all([activeProvider(), Promise.all(ids.map(collection))]);
    const documents = await provider.readMany(definitions);
    return Object.fromEntries(documents) as Pick<BrowserLocalCollectionDocumentMap, Collection>;
  }

  async function readManySnapshot<Collection extends BrowserLocalCollectionId>(ids: readonly Collection[]) {
    const [provider, definitions] = await Promise.all([activeProvider(), Promise.all(ids.map(collection))]);
    const { documents, identity } = await provider.readManySnapshot(definitions);
    return { documents: Object.fromEntries(documents) as Pick<BrowserLocalCollectionDocumentMap, Collection>, identity };
  }

  async function readManySnapshotIdentity(ids: readonly BrowserLocalCollectionId[]) {
    const [provider, definitions] = await Promise.all([activeProvider(), Promise.all(ids.map(collection))]);
    return provider.readManySnapshotIdentity(definitions);
  }

  async function update<Collection extends BrowserLocalCollectionId, Result>(
    id: Collection,
    updater: BrowserLocalDataUpdater<BrowserLocalCollectionDocumentMap[Collection], Result>,
    options: BrowserLocalDataUpdateOptions = {},
  ): Promise<Result> {
    options = captureBrowserLocalDataUpdateOptions(options);
    const [provider, definition] = await Promise.all([activeProvider(), collection(id)]);
    return provider.update(definition, updater, options);
  }

  async function edit<Collection extends BrowserLocalCollectionId, Result>(
    id: Collection,
    change: BrowserLocalDataEdit<BrowserLocalCollectionDocumentMap[Collection], Result>,
  ): Promise<Result> {
    const [provider, definition] = await Promise.all([activeProvider(), collection(id)]);
    return provider.edit(definition, change);
  }

  async function measure<Collection extends BrowserLocalCollectionId>(
    id: Collection, document: BrowserLocalCollectionDocumentMap[Collection], options: Readonly<{ signal?: AbortSignal }> = {},
  ): Promise<unknown> {
    const [provider, definition] = await Promise.all([activeProvider(), collection(id)]);
    return provider.measure?.(definition, document, options);
  }

  async function updateMany<Collection extends BrowserLocalCollectionId, Result>(
    ids: readonly Collection[],
    updater: (documents: Pick<BrowserLocalCollectionDocumentMap, Collection>, amended?: ReadonlySet<string>) => BrowserLocalDataBatchUpdate<Pick<BrowserLocalCollectionDocumentMap, Collection>,
      Readonly<{ [Saved in Collection]: MeasuredLocalDataDocument<BrowserLocalCollectionDocumentMap[Saved]> }>, Result>,
    options: BrowserLocalDataBatchUpdateOptions = {},
  ): Promise<Result> {
    const [provider, definitions] = await Promise.all([activeProvider(), Promise.all(ids.map(collection))]);
    // The provider owns snapshot consistency, retries, validation and commit
    // recovery. This adapter supplies known collection types, not another write path.
    return provider.updateMany(definitions, (current, amended) => {
      const change = updater(Object.fromEntries(current) as Pick<BrowserLocalCollectionDocumentMap, Collection>, amended);
      const documents = new Map(definitions.map(definition => [definition.id, change.documents[definition.id as Collection]]));
      if (!('resultFrom' in change)) return { documents, result: change.result };
      return { documents, resultFrom: saved => change.resultFrom(Object.fromEntries(saved) as Parameters<typeof change.resultFrom>[0]) };
    }, options);
  }

  return Object.freeze({
    state: () => serviceState,
    provider: activeProvider,
    initialize,
    approveUpgrade,
    readUpgradeSource,
    restoreLegacyCopies,
    read,
    readMeasured,
    readMany,
    readManySnapshot,
    readManySnapshotIdentity,
    update,
    edit,
    measure,
    updateMany,
    collection,
    subscribe,
  });
}

const defaultService = createBrowserLocalDataService();

export function subscribeBrowserLocalData(collection: BrowserLocalCollectionId, listener: () => void): () => void {
  return defaultService.subscribe(collection, listener);
}

export async function browserLocalDataProvider(): Promise<BrowserLocalDataProvider> {
  return await defaultService.provider() as BrowserLocalDataProvider;
}

export async function initializeBrowserLocalData(options: BrowserLocalDataInitializationOptions = {}): Promise<BrowserLocalDataServiceState> {
  return defaultService.initialize(options);
}

/** The label of a collection that stays closed while this workspace is open, or null. Neither another read nor a reload opens it. */
export function closedBrowserLocalCollection(id: BrowserLocalCollectionId): string | null {
  const opened = defaultService.state(), readOnly = opened.state === 'ready' ? opened.initialization.readOnly : undefined;
  return [...readOnly?.newer ?? [], ...readOnly?.absent ?? []].find(section => section.id === id)?.label ?? null;
}

export const approveBrowserLocalDataUpgrade = defaultService.approveUpgrade;
export const readBrowserLocalDataUpgradeSource = defaultService.readUpgradeSource;

export async function restoreLegacyBrowserData() {
  return defaultService.restoreLegacyCopies();
}

export async function readBrowserLocalData<Collection extends BrowserLocalCollectionId>(
  collection: Collection,
): Promise<BrowserLocalCollectionDocumentMap[Collection]> {
  return defaultService.read(collection);
}

/** The document with what was measured of it while it was opened. */
export async function readMeasuredBrowserLocalData<Collection extends BrowserLocalCollectionId>(collection: Collection) {
  return defaultService.readMeasured(collection);
}

export async function readBrowserLocalDataCollections<Collection extends BrowserLocalCollectionId>(
  collections: readonly Collection[],
): Promise<Pick<BrowserLocalCollectionDocumentMap, Collection>> {
  return defaultService.readMany(collections);
}

export function readBrowserLocalDataSnapshot<Collection extends BrowserLocalCollectionId>(collections: readonly Collection[]) {
  return defaultService.readManySnapshot(collections);
}

export const readBrowserLocalDataSnapshotIdentity = defaultService.readManySnapshotIdentity;
export const editBrowserLocalData = defaultService.edit;
export const measureBrowserLocalData = defaultService.measure;

export async function updateBrowserLocalData<Collection extends BrowserLocalCollectionId, Result>(
  collection: Collection,
  updater: BrowserLocalDataUpdater<BrowserLocalCollectionDocumentMap[Collection], Result>,
  options: BrowserLocalDataUpdateOptions = {},
): Promise<Result> {
  return defaultService.update(collection, updater, options);
}

export async function browserLocalDataCollection<Collection extends BrowserLocalCollectionId>(
  collection: Collection,
): Promise<LocalDataCollectionDefinition<BrowserLocalCollectionDocumentMap[Collection]>> {
  return defaultService.collection(collection);
}

export const updateBrowserLocalDataCollections = defaultService.updateMany;
