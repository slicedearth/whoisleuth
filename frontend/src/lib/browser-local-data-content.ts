import { assertBoundedJsonStructure, boundedJsonLimitsForBytes, scanBoundedJson } from './bounded-json.ts';
import { plaintextLocalBinaryCodec, type BrowserLocalBinaryCodec, type BrowserLocalStoredBinary } from './browser-local-binaries.ts';
import { captureRetainedFiles, readRetainedFileReference, type RetainedFileInput, type RetainedFileReference } from '../../../packages/evidence/retained-file.mts';
import { MAX_SELECTED_FILES } from '../../../packages/contracts/selected-file-limits.mts';
import { BROWSER_LOCAL_COLLECTION_MANIFEST, type NewerFormatScope } from '../../../packages/contracts/browser-local-collection-manifest.mts';
import {
  LocalDataDocumentError,
  localDataRecordContent as canonicalRecordContent,
  rebuildLocalDataDocument,
  type LocalDataStoredRecord as BrowserLocalStoredRecord,
  type LocalDataManifest as BrowserLocalCollectionManifest,
  type LocalDataCapture as CapturedLocalDataCollection,
} from '../../../packages/workspace/local-data-storage.mts';
import type { NewerCollectionFormat, SavedCollectionFormat } from '../../../packages/workspace/workspace-upgrade.mts';
export type {
  LocalDataStoredRecord as BrowserLocalStoredRecord,
  LocalDataManifest as BrowserLocalCollectionManifest,
  LocalDataCapture as CapturedLocalDataCollection,
} from '../../../packages/workspace/local-data-storage.mts';

export const LOCAL_DATA_OPERATION_TIMEOUT_MS = 10_000;
export const MAX_LOCAL_DATA_OPERATION_TIMEOUT_MS = 60_000;
// Each build admits its finite supported catalogue; per-collection byte and
// record limits remain independent of how many collections are supported.
export const MAX_LOCAL_DATA_COLLECTIONS = BROWSER_LOCAL_COLLECTION_MANIFEST.length;
export const MAX_LOCAL_DATA_RECORDS_PER_COLLECTION = 2_000;
export const MAX_LOCAL_DATA_RECORD_ID_LENGTH = 256;
export const MAX_LOCAL_DATA_CODEC_ID_LENGTH = 64;
export const MAX_LOCAL_DATA_UPDATE_ATTEMPTS = 3;
// Scheduling hint only: large verified collections can use the existing worker.
// Both paths apply the same admission, normalisation, integrity and commit checks.
export const LOCAL_DATA_WORKER_MINIMUM_BYTES = 256 * 1024;

const TEXT_ENCODER = new TextEncoder();

export type BrowserStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type LocalDataRecord<Value = unknown> = Readonly<{
  id: string;
  value: Value;
}>;

export type BrowserLocalDataInitializationOptions = Readonly<{
  /** Explicit approval to create only these absent, record-free collections. */
  createMissingCollections?: readonly string[];
  /** The identity of the reviewed conversion that a person approved. It approves no other saved data. */
  reviewedUpgrade?: string;
}>;

/** One collection as it is saved before a conversion. `files` are the original files that its records refer to. */
export type BrowserLocalDataUpgradeCollection = SavedCollectionFormat & Readonly<{
  label: string;
  source: 'workspace' | 'legacy-localstorage';
  files: Readonly<{ count: number; bytes: number }> | null;
}>;

/** What opening this workspace would write. Every saved collection was read and verified, and nothing was written. */
export type BrowserLocalDataUpgradeReview = Readonly<{
  /** Names exactly this saved data, the formats it converts to and the approved creations. */
  identity: string;
  encrypted: boolean;
  createMissingCollections: readonly string[];
  collections: readonly BrowserLocalDataUpgradeCollection[];
  /** Collections that are not saved here yet, whose empty new format already stops a published release from editing the workspace. */
  added: readonly Readonly<{ id: string; label: string; currentVersion: number }>[];
}>;

/** The reviewed data before its conversion: each current document, and each older one exactly as it is saved. */
export type BrowserLocalDataUpgradeSource = Readonly<{
  documents: ReadonlyMap<string, unknown>;
  older: ReadonlyMap<string, Readonly<{ version: number | null; document: unknown }>>;
}>;

type LocalDataCollectionMetadata = Readonly<{
  id: string;
  label: string;
  legacyKey: string;
  legacyRollback?: boolean;
  schemaVersion: number;
  minimumReadableVersion?: number;
  acceptsUnversionedLegacy?: boolean;
  maximumBytes: number;
  maximumRecords: number;
  /** The view reads this collection immediately after a save. Scheduling hint only. */
  verifyReadback?: boolean;
  /** About how many times its stored bytes an opened collection takes. It only decides where work runs. */
  openedSizeFactor?: number;
  /** What a saved format that is newer than `schemaVersion` closes. Without it, the whole workspace. */
  newerFormatCloses?: NewerFormatScope;
}>;

export type LocalDataCollectionDefinition<T> = LocalDataCollectionMetadata & Readonly<{
  empty: () => T;
  acceptLegacyRoot: (raw: unknown) => boolean;
  normalize: (raw: unknown) => T;
  version: (raw: unknown) => number | null;
  serialize: (document: T) => string;
  split: (document: T) => LocalDataRecord[];
  /** Optional compact wire records; split always exposes normalized values. */
  storageRecords?: (document: T) => LocalDataRecord[];
  /**
   * `normalize` and `serialize` in one pass, for records that take long to pack. `open` reads a stored document and can tell
   * its size as `serialize` would write it. `pack` takes what `normalize` just returned. It gives that size, the wire records and
   * the document that they hold, which is another one when it had to be shortened to fit. `measure` is what a view shows about
   * the size of that document. It holds only until the document is handed on, because anyone may change it after that.
   */
  open?: (raw: unknown) => Readonly<{ document: T; serializedBytes: () => number; measure?: () => unknown }>;
  pack?: (document: T) => Readonly<{ serializedBytes: number; records: LocalDataRecord[]; document: T; measure?: () => unknown }>;
  /** The bounds and plain data that `normalize` asks for first. Only a document that passed them is sent to a worker as it came. */
  admit?: (raw: unknown) => void;
  /**
   * Make a change to one record of a document that is locked and is exactly what is stored. `sizes` is what `measure` or an earlier
   * call gave for it, and `record` reads one stored record. Everything else stays as it is stored. Null leaves the change, and
   * the reason for a refusal, to the ordinary update.
   */
  amend?: (change: unknown, document: T, sizes: unknown, record: (id: string) => unknown) => AmendedLocalDataDocument<T> | null;
  /** Immutable content referenced by this collection, separately from provenance. */
  binaryReferences?: (document: T) => readonly RetainedFileReference[];
  join: (records: LocalDataRecord[], schemaVersion: number) => unknown;
}>;

// Heterogeneous batch operations cannot retain each collection's private
// document type in one array. Method syntax keeps those parameters correlated
// at the concrete definition while the provider treats mixed documents as
// unknown until the owning definition normalizes them.
export type AnyLocalDataCollectionDefinition = LocalDataCollectionMetadata & Readonly<{
  empty(): unknown;
  acceptLegacyRoot(raw: unknown): boolean;
  normalize(raw: unknown): unknown;
  version(raw: unknown): number | null;
  serialize(document: unknown): string;
  split(document: unknown): LocalDataRecord[];
  storageRecords?(document: unknown): LocalDataRecord[];
  open?(raw: unknown): Readonly<{ document: unknown; serializedBytes: () => number; measure?: () => unknown }>;
  pack?(document: unknown): Readonly<{ serializedBytes: number; records: LocalDataRecord[]; document: unknown; measure?: () => unknown }>;
  admit?(raw: unknown): void;
  amend?(change: unknown, document: unknown, sizes: unknown, record: (id: string) => unknown): AmendedLocalDataDocument<unknown> | null;
  binaryReferences?(document: unknown): readonly RetainedFileReference[];
  join(records: LocalDataRecord[], schemaVersion: number): unknown;
}>;

export type EncodedLocalDataRecord = Readonly<{
  lookupKey: string;
  payload: string;
}>;

export function localDataStorageRecords<T>(definition: LocalDataCollectionDefinition<T>, document: T): LocalDataRecord[] {
  return definition.pack ? definition.pack(document).records : definition.storageRecords ? definition.storageRecords(document) : definition.split(document);
}

export type DecodedLocalDataRecord = Readonly<{
  id: string;
  value: unknown;
}>;

/**
 * The provider coordinates updates while the codec owns record confidentiality and
 * lookup-key disclosure. The current json-v1 codec stores plaintext records.
 */
export interface BrowserLocalDataCodec {
  readonly id: string;
  /** Optional immutable-file storage; missing support must never use plaintext. */
  readonly binary?: BrowserLocalBinaryCodec;
  /** Encoding overhead only; decoded collection and record bounds are unchanged. */
  encodedBytes?(plaintextBytes: number, records: number): number;
  /** A keyed codec authenticates the ordered collection, not just each record. */
  digestCollection?(input: Readonly<{ collection: string; schemaVersion: number; serializedBytes: number; content: string }>): Promise<string>;
  encode(input: Readonly<{ collection: string; id: string; value: unknown; maximumBytes: number }>): Promise<EncodedLocalDataRecord>;
  decode(input: Readonly<{ collection: string; lookupKey: string; payload: string; maximumBytes: number }>): Promise<DecodedLocalDataRecord>;
  /** `encode` and `decode` in parts, so that a record's JSON can be read and written elsewhere while the keys stay with the codec. */
  readonly sealed?: Readonly<{
    seal(input: Readonly<{ collection: string; id: string; bytes: Uint8Array<ArrayBuffer> }>): Promise<EncodedLocalDataRecord>;
    open(input: Readonly<{ collection: string; lookupKey: string; payload: string; maximumBytes: number }>): Promise<Uint8Array<ArrayBuffer>>;
    /** A record that was opened counts only once its own identifier is known to belong to its lookup key. */
    confirm(input: Readonly<{ collection: string; lookupKey: string; id: string }>): Promise<void>;
  }>;
  /** Aborted as soon as the codec can no longer be used. Opened records and work on them must not outlive it. */
  readonly signal?: AbortSignal;
}

/** What was read or prepared with a codec is not used after that codec was locked. */
export function requireUsableCodec(codec: BrowserLocalDataCodec): void {
  if (codec.signal?.aborted) throw new BrowserLocalDataError('LOCAL_DATA_LOCKED', 'Unlock this encrypted workspace before reading or saving records.');
}

/** Stop a worker when its caller cancels or when its codec is locked. */
export function workerSignal(codec: BrowserLocalDataCodec, signal?: AbortSignal): Readonly<{ signal?: AbortSignal }> {
  if (!codec.signal || !signal) return codec.signal ? { signal: codec.signal } : signal ? { signal } : {};
  return { signal: AbortSignal.any([signal, codec.signal]) };
}

export type PreparedLocalDataContent = Readonly<{
  records: BrowserLocalStoredRecord[];
  serializedBytes: number;
  digest: string;
}> & SavedLocalDataDocument;

/** A document that was just opened or saved, with what its definition measured before anyone else had it. */
export type MeasuredLocalDataDocument<T> = Readonly<{ document: T; measurement?: unknown }>;

/** What an update saves, when that is not exactly the document that its updater returned, and the measurement of what it saves. */
export type SavedLocalDataDocument = Readonly<{ saved?: unknown; measurement?: unknown }>;

export type PreparedCollection = PreparedLocalDataContent & Readonly<{
  definition: AnyLocalDataCollectionDefinition;
  source: BrowserLocalCollectionManifest['source'];
  legacyDigest: string | null;
}>;

/**
 * A pure update may be repeated against a newer revision after a conflict. Storage normalises and bounds the document that it
 * returns, so a caller that shows the outcome reads it with `resultFrom`, which receives the document as it is saved and its
 * measurement, where one was made.
 */
export type BrowserLocalDataUpdate<T, R> = Readonly<{ document: T; result: R }> | Readonly<{ document: T; resultFrom: (saved: T, measurement?: unknown) => R }>;
export const localDataUpdateResult = <T, R>(update: BrowserLocalDataUpdate<T, R>, saved: T, measurement?: unknown): R =>
  'resultFrom' in update ? update.resultFrom(saved, measurement) : update.result;
/** The same for several collections that are saved together. `Saved` holds each document as it is saved, with its measurement. */
export type BrowserLocalDataBatchUpdate<Documents, Saved, R> = Readonly<{ documents: Documents; result: R }> | Readonly<{ documents: Documents; resultFrom: (saved: Saved) => R }>;
export type BrowserLocalDataUpdater<T, R> = (current: T) => BrowserLocalDataUpdate<T, R> | Promise<BrowserLocalDataUpdate<T, R>>;

/**
 * An update that is described by plain data. Larger records are read, changed and packed for it in one worker, so they are not
 * copied to the page and back. `apply` makes the same change here. With `shown`, the document that this page received last, only
 * the changed part is written again as long as that document is still what is stored. The registered collection makes that
 * part from the same `change`, see `amend`.
 */
export type BrowserLocalDataEdit<T, R> = Readonly<{ change: unknown; apply: (current: T) => T; resultFrom: (saved: T, measurement?: unknown) => R; shown?: T | undefined }>;
/**
 * `value` is the changed record, or null when the stored one already holds the edit. `growth` is how much longer the document is
 * as `serialize` writes it, and `sizes` is what the next amendment needs to know. A `measurement` is only given when it is complete.
 */
export type AmendedLocalDataDocument<T> = Readonly<{ document: T; id: string; value: unknown; growth: number; sizes: unknown; measurement?: unknown }>;
/** The document after an edit, and either its records to save or the statement that the saved ones already hold it. */
export type EditedLocalDataContent = Readonly<{ document: unknown; measurement?: unknown }>
  & (Readonly<{ outcome: 'unchanged' }> | Readonly<{ outcome: 'prepared'; content: PreparedLocalDataContent }>);
/** Null when no worker could be started, so nothing was read or changed. */
export type BrowserLocalDataEditor = (
  definition: AnyLocalDataCollectionDefinition, capture: CapturedLocalDataCollection, codec: BrowserLocalDataCodec, change: unknown,
  options?: Readonly<{ signal?: AbortSignal }>,
) => Promise<EditedLocalDataContent | null>;

/** Measures stored records in a worker. Undefined when none could be started. */
export type BrowserLocalDataMeasurer = (
  definition: AnyLocalDataCollectionDefinition, capture: CapturedLocalDataCollection, codec: BrowserLocalDataCodec, options?: Readonly<{ signal?: AbortSignal }>,
) => Promise<unknown>;

export type BrowserLocalDataUpdateOptions = Readonly<{
  preparation?: 'background';
  signal?: AbortSignal;
  files?: readonly RetainedFileInput[];
}>;

export function captureBrowserLocalDataUpdateOptions(options: BrowserLocalDataUpdateOptions): BrowserLocalDataUpdateOptions {
  return Object.freeze({ ...options, ...(options.files ? { files: captureRetainedFiles(options.files) } : {}) });
}

export type PreparedBinaryFiles = ReadonlyMap<string, Readonly<{ reference: RetainedFileReference; record: BrowserLocalStoredBinary }>>;
export type BrowserLocalDataBatchUpdateOptions = Readonly<{
  files?: ReadonlyMap<string, readonly RetainedFileInput[]>;
  /**
   * Edits of collections in this batch that may be made to a part of the document that the page was shown. The updater is told
   * which of them were made. It receives those documents with the edit in them, and has to give them back as they are.
   */
  edits?: ReadonlyMap<string, Readonly<{ shown: unknown; change: unknown }>>;
}>;

export function collectionBinaryReferences(definition: AnyLocalDataCollectionDefinition, document: unknown): Map<string, RetainedFileReference> {
  const references = definition.binaryReferences?.(document) ?? [];
  if (!Array.isArray(references) || references.length > definition.maximumRecords * MAX_SELECTED_FILES) {
    throw new BrowserLocalDataError('INVALID_LOCAL_DATA_UPDATE', `${definition.label} exceeds its bounded file-reference count.`);
  }
  const unique = new Map<string, RetainedFileReference>();
  for (const value of references) {
    const reference = readRetainedFileReference(value);
    const previous = unique.get(reference.digestSha256);
    if (previous && previous.byteLength !== reference.byteLength) throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'One file digest has conflicting byte lengths.');
    unique.set(reference.digestSha256, reference);
  }
  return unique;
}

export type BrowserLocalDataPreparer = (
  definition: AnyLocalDataCollectionDefinition,
  input: unknown,
  codec: BrowserLocalDataCodec,
  /** `update` is for what an updater returned. It is normalised with its own reason for a refusal, and `saved` tells what became of it. */
  options?: Readonly<{ signal?: AbortSignal; update?: boolean }>,
) => Promise<PreparedLocalDataContent>;

export function requirePendingLocalDataUpdate(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Browser-local update was cancelled before saving.', 'AbortError');
}

export type CollectionSnapshot<T> = MeasuredLocalDataDocument<T> & Readonly<{
  capture: CapturedLocalDataCollection;
  manifest: BrowserLocalCollectionManifest;
}>;

export type BrowserLocalDataSnapshotDecoder = <T>(
  definitions: readonly LocalDataCollectionDefinition<T>[],
  captured: readonly CapturedLocalDataCollection[],
  codec: BrowserLocalDataCodec,
) => Promise<T[]>;

export type BrowserLocalCommitState = 'confirmed' | 'recovering' | 'unknown';
export type ExpectedManifest = BrowserLocalCollectionManifest | null;

export function collectionContentMatches(
  prepared: PreparedCollection,
  manifest: BrowserLocalCollectionManifest,
  codec: string,
): boolean {
  return manifest.schemaVersion === prepared.definition.schemaVersion
    && manifest.codec === codec
    && manifest.recordCount === prepared.records.length
    && manifest.serializedBytes === prepared.serializedBytes
    && manifest.digest === prepared.digest;
}

export function proposedManifest(item: PreparedCollection, revision: number, codec: string, updatedAt: string): BrowserLocalCollectionManifest {
  const manifest = Object.freeze({
    collection: item.definition.id, schemaVersion: item.definition.schemaVersion,
    codec, revision: revision + 1, recordCount: item.records.length,
    serializedBytes: item.serializedBytes, digest: item.digest, source: item.source,
    updatedAt, legacyKey: item.definition.legacyKey, legacyDigest: item.legacyDigest,
  });
  assertLocalDataManifest(item.definition, manifest);
  return manifest;
}

/** Why an open workspace cannot be changed. Every collection that is not listed here was read and verified. */
export type BrowserLocalDataReadOnly = Readonly<{
  /** Saved by a newer version. They stay closed, and nothing here states what they hold. */
  newer: readonly NewerCollectionFormat[];
  /** Not saved in this workspace. They are not added while it is read-only, so reading one is refused, not answered as empty. */
  absent: readonly Readonly<{ id: string; label: string }>[];
}>;

export type BrowserLocalDataInitialization = Readonly<{
  state: 'ready';
  databaseName: string;
  migratedCollections: readonly string[];
  retainedLegacyKeys: readonly string[];
  codec: string;
  /** Present only while the workspace is read-only. Nothing was converted or added when it opened. */
  readOnly?: BrowserLocalDataReadOnly;
}>;

export type LegacyRollbackCopyResult = Readonly<{
  collectionCount: number;
  serializedBytes: number;
  keys: readonly string[];
}>;

export class BrowserLocalDataError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options: { cause?: unknown } = {}) {
    super(message, options);
    this.name = 'BrowserLocalDataError';
    this.code = code;
  }
}

/** Opening stopped before it converted saved work. `changed` means that an earlier review no longer describes the saved data. */
export class BrowserLocalDataUpgradeError extends BrowserLocalDataError {
  readonly review: BrowserLocalDataUpgradeReview;
  readonly changed: boolean;

  constructor(review: BrowserLocalDataUpgradeReview, changed: boolean) {
    super('LOCAL_DATA_UPGRADE_REVIEW', changed
      ? 'The saved workspace changed after its conversion was reviewed. Nothing was converted. Review it again.'
      : 'This workspace is saved in an older format. Review its conversion before opening it. Nothing was changed.');
    this.name = 'BrowserLocalDataUpgradeError';
    this.review = review;
    this.changed = changed;
  }
}

export function isExpectedBrowserLocalDataFailure(cause: unknown): boolean {
  return cause instanceof BrowserLocalDataError || cause instanceof DOMException;
}

export function boundedIdentifier(value: unknown, label: string, maximumLength: number): string {
  if (typeof value !== 'string') throw new BrowserLocalDataError('INVALID_LOCAL_DATA_ID', `${label} must be a string.`);
  const normalized = value.trim();
  if (!normalized || normalized.length > maximumLength || /[\u0000-\u001f\u007f]/u.test(normalized)) {
    throw new BrowserLocalDataError('INVALID_LOCAL_DATA_ID', `${label} is invalid or exceeds its bound.`);
  }
  return normalized;
}

export function byteLength(value: string): number {
  return TEXT_ENCODER.encode(value).byteLength;
}

function isDigest(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/u.test(value);
}

export function encodedByteLimit(codec: BrowserLocalDataCodec, plaintextBytes: number, records: number): number {
  const limit = codec.encodedBytes?.(plaintextBytes, records) ?? plaintextBytes;
  if (!Number.isSafeInteger(limit) || limit < plaintextBytes || limit > plaintextBytes * 4 + records * 256) {
    throw new BrowserLocalDataError('INVALID_LOCAL_DATA_CODEC', 'The local-data codec declares an unsupported encoding bound.');
  }
  return limit;
}

async function collectionDigest(codec: BrowserLocalDataCodec, collection: string, schemaVersion: number, serializedBytes: number, records: readonly BrowserLocalStoredRecord[]): Promise<string> {
  const content = canonicalRecordContent(records);
  const digest = codec.digestCollection
    ? await codec.digestCollection({ collection, schemaVersion, serializedBytes, content })
    : await sha256(content);
  if (!isDigest(digest)) throw new BrowserLocalDataError('INVALID_LOCAL_DATA_CODEC', 'The local-data codec returned an invalid integrity value.');
  return digest;
}

function assertByteBound(bytes: number, maximumBytes: number, label: string): number {
  if (bytes > maximumBytes) {
    throw new BrowserLocalDataError('LOCAL_DATA_QUOTA', `${label} exceeds its ${maximumBytes}-byte application limit.`);
  }
  return bytes;
}

export function assertSerializedBound(value: string, maximumBytes: number, label: string): number {
  if (typeof value !== 'string') throw new BrowserLocalDataError('INVALID_LOCAL_DATA', `${label} did not serialise to text.`);
  return assertByteBound(byteLength(value), maximumBytes, label);
}

/** About what stored records take once they are open. */
export function openedLocalDataSize(definition: Pick<AnyLocalDataCollectionDefinition, 'openedSizeFactor'>, storedBytes: number): number {
  return storedBytes * (definition.openedSizeFactor ?? 1);
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/gu, '');
}

export async function sha256(value: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new BrowserLocalDataError('LOCAL_DATA_CRYPTO_UNAVAILABLE', 'Browser cryptography is unavailable, so local-data integrity cannot be verified.');
  return base64Url(new Uint8Array(await subtle.digest('SHA-256', TEXT_ENCODER.encode(value))));
}

export function verifyStoredRecord(
  record: BrowserLocalStoredRecord,
  definition: Pick<AnyLocalDataCollectionDefinition, 'id' | 'label' | 'maximumRecords'>,
  codec: string,
  lookupKeys: Set<string>,
  remainingBytes: number,
): void {
  if (!record || typeof record !== 'object'
    || record.collection !== definition.id
    || !Array.isArray(record.key)
    || record.key.length !== 2
    || record.key[0] !== definition.id
    || record.key[1] !== record.lookupKey
    || typeof record.lookupKey !== 'string'
    || !record.lookupKey
    || record.lookupKey.length > MAX_LOCAL_DATA_RECORD_ID_LENGTH
    || /[\u0000-\u001f\u007f]/u.test(record.lookupKey)
    || lookupKeys.has(record.lookupKey)
    || !Number.isSafeInteger(record.ordinal)
    || record.ordinal < 0
    || record.ordinal >= definition.maximumRecords
    || record.codec !== codec
    || typeof record.payload !== 'string'
    || !Number.isSafeInteger(record.payloadBytes)
    || record.payloadBytes < 0
    || record.payloadBytes > remainingBytes
    || record.payload.length > remainingBytes) {
    throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', `${definition.label} contains an invalid stored record.`);
  }
  const actualBytes = byteLength(record.payload);
  if (record.payloadBytes !== actualBytes || actualBytes > remainingBytes) {
    throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', `${definition.label} contains an invalid stored record.`);
  }
  lookupKeys.add(record.lookupKey);
}

/** Validate the worker transport without repeating domain normalisation or hashing. */
export function assertPreparedLocalDataContent(
  definition: AnyLocalDataCollectionDefinition, input: unknown, codec: string,
): asserts input is PreparedLocalDataContent {
  const content = input as PreparedLocalDataContent | null;
  if (!content || !Number.isSafeInteger(content.serializedBytes) || content.serializedBytes < 0
    || content.serializedBytes > definition.maximumBytes || !isDigest(content.digest)
    || !Array.isArray(content.records) || content.records.length > definition.maximumRecords) {
    throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'Browser-local preparation returned an incomplete or unexpected collection.');
  }
  const keys = new Set<string>();
  let bytes = 0;
  for (const [ordinal, record] of content.records.entries()) {
    verifyStoredRecord(record, definition, codec, keys, Math.min(definition.maximumBytes, definition.maximumBytes * 2 - bytes));
    if (record.ordinal !== ordinal) throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'Prepared browser-local records have an invalid order.');
    bytes += record.payloadBytes;
  }
}

export function normalizeDefinition<T extends AnyLocalDataCollectionDefinition>(definition: T): T {
  boundedIdentifier(definition.id, 'Collection identifier', 64);
  boundedIdentifier(definition.label, 'Collection label', 100);
  boundedIdentifier(definition.legacyKey, 'Legacy storage key', 160);
  if (!Number.isSafeInteger(definition.schemaVersion) || definition.schemaVersion < 1) {
    throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', `${definition.label} has an invalid schema version.`);
  }
  if (definition.minimumReadableVersion !== undefined
    && (!Number.isSafeInteger(definition.minimumReadableVersion)
      || definition.minimumReadableVersion < 1
      || definition.minimumReadableVersion > definition.schemaVersion)) {
    throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', `${definition.label} has an invalid minimum readable schema version.`);
  }
  if (definition.acceptsUnversionedLegacy !== undefined && typeof definition.acceptsUnversionedLegacy !== 'boolean') {
    throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', `${definition.label} has an invalid unversioned-data policy.`);
  }
  if (definition.legacyRollback !== undefined && typeof definition.legacyRollback !== 'boolean') {
    throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', `${definition.label} has an invalid legacy rollback policy.`);
  }
  if (!Number.isSafeInteger(definition.maximumBytes) || definition.maximumBytes < 1) {
    throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', `${definition.label} has an invalid byte bound.`);
  }
  if (!Number.isSafeInteger(definition.maximumRecords) || definition.maximumRecords < 0 || definition.maximumRecords > MAX_LOCAL_DATA_RECORDS_PER_COLLECTION) {
    throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', `${definition.label} has an invalid record bound.`);
  }
  if (definition.openedSizeFactor !== undefined
    && (!Number.isSafeInteger(definition.openedSizeFactor) || definition.openedSizeFactor < 1 || definition.openedSizeFactor > 64)) {
    throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', `${definition.label} has an invalid opened size.`);
  }
  if (typeof definition.acceptLegacyRoot !== 'function') {
    throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', `${definition.label} has no legacy-root validator.`);
  }
  if (definition.binaryReferences !== undefined && typeof definition.binaryReferences !== 'function') {
    throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', `${definition.label} has an invalid file-reference projection.`);
  }
  return definition;
}

export function decodeLocalDataJsonRecord(payload: string, maximumBytes: number): DecodedLocalDataRecord {
  const limits = boundedJsonLimitsForBytes(maximumBytes);
  assertSerializedBound(payload, maximumBytes, 'Browser-local record');
  scanBoundedJson(payload, limits);
  const parsed = JSON.parse(payload) as { id?: unknown; value?: unknown };
  const id = boundedIdentifier(parsed?.id, 'Decoded record identifier', MAX_LOCAL_DATA_RECORD_ID_LENGTH);
  return { id, value: parsed.value };
}

export const plaintextJsonCodec: BrowserLocalDataCodec = Object.freeze<BrowserLocalDataCodec>({
  id: 'json-v1',
  binary: plaintextLocalBinaryCodec,
  async encode(input) {
    const id = boundedIdentifier(input.id, 'Record identifier', MAX_LOCAL_DATA_RECORD_ID_LENGTH);
    const document = { id, value: input.value };
    const limits = boundedJsonLimitsForBytes(input.maximumBytes);
    assertBoundedJsonStructure(document, 'Browser-local record', limits);
    const payload = JSON.stringify(document);
    assertSerializedBound(payload, input.maximumBytes, 'Browser-local record');
    return { lookupKey: id, payload };
  },
  async decode(input) {
    const record = decodeLocalDataJsonRecord(input.payload, input.maximumBytes);
    if (record.id !== input.lookupKey) {
      throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'A browser-local record lookup key does not match its payload.');
    }
    return record;
  },
});

export type BrowserLocalDataCommitListener = (collections: readonly string[]) => void;

/** Check one captured collection against its manifest and digest, and put its records in order. No record is decoded. */
export async function verifyLocalDataCapture(
  definition: AnyLocalDataCollectionDefinition, { manifest, records }: CapturedLocalDataCollection, codec: BrowserLocalDataCodec,
): Promise<void> {
  assertLocalDataManifest(definition, manifest);
  if (manifest.collection !== definition.id || manifest.codec !== codec.id
    || records.length !== manifest.recordCount || records.length > definition.maximumRecords) {
    throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', `${definition.label} record count or identity does not match its manifest.`);
  }
  const lookupKeys = new Set<string>();
  let encodedBytes = 0;
  for (const record of records) {
    verifyStoredRecord(record, definition, codec.id, lookupKeys, Math.min(encodedByteLimit(codec, definition.maximumBytes, 1), encodedByteLimit(codec, definition.maximumBytes * 2, definition.maximumRecords) - encodedBytes));
    encodedBytes += record.payloadBytes;
  }
  records.sort((left, right) => left.ordinal - right.ordinal || left.lookupKey.localeCompare(right.lookupKey));
  for (const [ordinal, record] of records.entries()) {
    if (record.ordinal !== ordinal) {
      throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', `${definition.label} contains an invalid stored record order.`);
    }
  }
  if (await collectionDigest(codec, definition.id, manifest.schemaVersion, manifest.serializedBytes, records) !== manifest.digest) {
    throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', `${definition.label} records do not match their verified manifest.`);
  }
}

/** Read every record of one collection. A locked codec stays a locked one, and any other failure is damaged data. */
export async function readLocalDataRecords<Item, Result>(
  definition: AnyLocalDataCollectionDefinition, items: readonly Item[], read: (item: Item) => Result | Promise<Result>,
): Promise<Result[]> {
  const output: Result[] = [];
  for (const item of items) {
    try { output.push(await read(item)); }
    catch (cause) {
      if (cause instanceof BrowserLocalDataError && cause.code === 'LOCAL_DATA_LOCKED') throw cause;
      throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', `${definition.label} contains a record that could not be verified.`, { cause });
    }
  }
  return output;
}

/** Rebuild a document from its decoded records, and check that saving it again would take the recorded size. */
export function reconstructLocalDataDocument<T>(
  definition: LocalDataCollectionDefinition<T>, manifest: BrowserLocalCollectionManifest, decoded: LocalDataRecord[], measured = false,
): MeasuredLocalDataDocument<T> {
  try {
    const { document, measure } = rebuildLocalDataDocument(definition, manifest, decoded);
    return { document, ...(measured ? measurementOf(measure) : {}) };
  } catch (cause) {
    if (cause instanceof LocalDataDocumentError) throw new BrowserLocalDataError(cause.code, cause.message, { cause: cause.cause });
    throw cause;
  }
}

function measurementOf(measure: (() => unknown) | undefined): Readonly<{ measurement?: unknown }> {
  try {
    const measurement = measure?.();
    return measurement === undefined ? {} : { measurement };
  } catch { return {}; /* A document stays usable when its sizes cannot be shown. */ }
}

/** Carries measurements from a decoder to the provider that called it, which takes them before it hands a document on. */
const measurements = new WeakMap<object, unknown>();
export function attachLocalDataMeasurement(document: object, measurement: unknown): void {
  if (measurement !== undefined) measurements.set(document, measurement);
}
export function takeLocalDataMeasurement(document: unknown): Readonly<{ measurement?: unknown }> {
  if (!document || typeof document !== 'object' || !measurements.has(document)) return {};
  const measurement = measurements.get(document);
  measurements.delete(document);
  return { measurement };
}

/** Pure verification after bounded records and manifests leave their transaction. */
export async function decodeLocalDataSnapshots<T>(
  definitions: readonly LocalDataCollectionDefinition<T>[],
  captured: readonly CapturedLocalDataCollection[],
  codec: BrowserLocalDataCodec,
): Promise<T[]> {
  return (await openLocalDataSnapshots(definitions, captured, codec)).map(({ document }) => document);
}

/** The same verification, also measuring each document when that is asked for. */
export async function openLocalDataSnapshots<T>(
  definitions: readonly LocalDataCollectionDefinition<T>[],
  captured: readonly CapturedLocalDataCollection[],
  codec: BrowserLocalDataCodec,
  measured = false,
): Promise<MeasuredLocalDataDocument<T>[]> {
  if (captured.length !== definitions.length || captured.length > MAX_LOCAL_DATA_COLLECTIONS) {
    throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'A browser-local snapshot is incomplete.');
  }
  return Promise.all(captured.map(async (capture, index) => {
    const definition = definitions[index]!;
    await verifyLocalDataCapture(definition, capture, codec);
    const decoded = await readLocalDataRecords(definition, capture.records,
      record => codec.decode({ collection: definition.id, lookupKey: record.lookupKey, payload: record.payload, maximumBytes: definition.maximumBytes }));
    return reconstructLocalDataDocument(definition, capture.manifest, decoded, measured);
  }));
}

/** Check the metadata itself, in any format. The count and byte limits of a newer format are not known here, so only its own reader applies them. */
export function assertLocalDataManifestShape(
  definition: Pick<AnyLocalDataCollectionDefinition, 'id' | 'label' | 'legacyKey' | 'schemaVersion' | 'maximumRecords' | 'maximumBytes'>,
  manifest: BrowserLocalCollectionManifest,
): void {
  const newer = manifest?.schemaVersion > definition.schemaVersion;
  if (!manifest || typeof manifest !== 'object'
    || manifest.collection !== definition.id
    || !Number.isSafeInteger(manifest.schemaVersion)
    || manifest.schemaVersion < 1
    || typeof manifest.codec !== 'string'
    || !manifest.codec
    || manifest.codec.length > MAX_LOCAL_DATA_CODEC_ID_LENGTH
    || /[\u0000-\u001f\u007f]/u.test(manifest.codec)
    || !Number.isSafeInteger(manifest.revision)
    || manifest.revision < 1
    || !Number.isSafeInteger(manifest.recordCount)
    || manifest.recordCount < 0
    || !newer && manifest.recordCount > definition.maximumRecords
    || !Number.isSafeInteger(manifest.serializedBytes)
    || manifest.serializedBytes < 0
    || !newer && manifest.serializedBytes > definition.maximumBytes
    || !isDigest(manifest.digest)
    || !['empty', 'legacy-localstorage', 'application'].includes(manifest.source)
    || typeof manifest.updatedAt !== 'string'
    || manifest.updatedAt.length > 64
    || !Number.isFinite(Date.parse(manifest.updatedAt))
    || manifest.legacyKey !== definition.legacyKey
    || (manifest.legacyDigest !== null && !isDigest(manifest.legacyDigest))) {
    throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', `${definition.label} has an invalid migration manifest.`);
  }
}

export function assertLocalDataManifest<T>(
  definition: LocalDataCollectionDefinition<T>,
  manifest: BrowserLocalCollectionManifest,
): void {
  assertLocalDataManifestShape(definition, manifest);
  if (manifest.schemaVersion > definition.schemaVersion) {
    throw new BrowserLocalDataError('LOCAL_DATA_FUTURE_SCHEMA', `${definition.label} schema ${manifest.schemaVersion} was created by a newer app version. Update the app before reading it; no data was changed.`);
  }
  if (manifest.schemaVersion < (definition.minimumReadableVersion ?? 1)) {
    throw new BrowserLocalDataError(
      'LOCAL_DATA_RETIRED_SCHEMA',
      `${definition.label} schema ${manifest.schemaVersion} is retired. Restore or export it with the last broad-reader release, or choose an explicit reset; no data was changed.`,
    );
  }
}

/** The bounded records of one document, before a codec writes them. `normalized` is for what `definition.normalize` just returned. */
export function packLocalDataDocument(definition: AnyLocalDataCollectionDefinition, input: unknown, normalized = false): Readonly<{ serializedBytes: number; records: LocalDataRecord[]; document: unknown; measure?: () => unknown }> {
  let document = input;
  if (!normalized || !definition.pack) {
    try { document = definition.normalize(input); }
    catch (cause) {
      throw new BrowserLocalDataError('INVALID_LOCAL_DATA', `${definition.label} could not be normalised.`, { cause });
    }
  }
  if (definition.pack) {
    const packed = definition.pack(document);
    return { ...packed, serializedBytes: assertByteBound(packed.serializedBytes, definition.maximumBytes, definition.label) };
  }
  const serializedBytes = assertSerializedBound(definition.serialize(document), definition.maximumBytes, definition.label);
  return { serializedBytes, records: localDataStorageRecords(definition, document), document };
}

/** Write bounded records through a codec, with their order, sizes and digest. */
export async function encodeLocalDataRecords<Item extends Readonly<{ id: string }>>(
  definition: AnyLocalDataCollectionDefinition,
  { serializedBytes, records }: Readonly<{ serializedBytes: number; records: readonly Item[] }>,
  codec: BrowserLocalDataCodec,
  encode: (record: Item) => Promise<EncodedLocalDataRecord>,
  signal?: AbortSignal,
): Promise<PreparedLocalDataContent> {
  if (!Array.isArray(records) || records.length > definition.maximumRecords || records.length > MAX_LOCAL_DATA_RECORDS_PER_COLLECTION) {
    throw new BrowserLocalDataError('LOCAL_DATA_RECORD_LIMIT', `${definition.label} exceeds its record limit.`);
  }
  const seen = new Set<string>();
  const storedRecords: BrowserLocalStoredRecord[] = [];
  let encodedBytes = 0;
  for (let ordinal = 0; ordinal < records.length; ordinal++) {
    requirePendingLocalDataUpdate(signal);
    const record = records[ordinal] as Item | undefined;
    if (!record) throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', `${definition.label} contains an incomplete record.`);
    const id = boundedIdentifier(record.id, `${definition.label} record identifier`, MAX_LOCAL_DATA_RECORD_ID_LENGTH);
    if (seen.has(id)) throw new BrowserLocalDataError('LOCAL_DATA_DUPLICATE_ID', `${definition.label} contains a duplicate record identifier.`);
    seen.add(id);
    let encoded: EncodedLocalDataRecord;
    try { encoded = await encode({ ...record, id }); }
    catch (cause) {
      throw new BrowserLocalDataError('LOCAL_DATA_ENCODING_FAILED', `${definition.label} could not be encoded for browser storage.`, { cause });
    }
    const lookupKey = boundedIdentifier(encoded.lookupKey, `${definition.label} lookup key`, MAX_LOCAL_DATA_RECORD_ID_LENGTH);
    const payloadBytes = assertSerializedBound(encoded.payload, encodedByteLimit(codec, definition.maximumBytes, 1), `${definition.label} record`);
    encodedBytes += payloadBytes;
    if (encodedBytes > encodedByteLimit(codec, definition.maximumBytes * 2, definition.maximumRecords)) {
      throw new BrowserLocalDataError('LOCAL_DATA_QUOTA', `${definition.label} encoded records exceed their application limit.`);
    }
    storedRecords.push(Object.freeze({
      key: [definition.id, lookupKey] as [string, string], collection: definition.id,
      lookupKey, ordinal, codec: codec.id, payload: encoded.payload, payloadBytes,
    }));
  }
  if (new Set(storedRecords.map((record) => record.lookupKey)).size !== storedRecords.length) {
    throw new BrowserLocalDataError('LOCAL_DATA_DUPLICATE_ID', `${definition.label} codec produced a duplicate lookup key.`);
  }
  const digest = await collectionDigest(codec, definition.id, definition.schemaVersion, serializedBytes, storedRecords);
  requirePendingLocalDataUpdate(signal);
  return Object.freeze({ records: storedRecords, serializedBytes, digest });
}

/** Pure collection preparation shared by foreground and same-origin worker paths. */
export async function prepareLocalDataContent(
  definition: AnyLocalDataCollectionDefinition,
  input: unknown,
  codec: BrowserLocalDataCodec,
  options: Readonly<{ signal?: AbortSignal; normalized?: boolean; update?: boolean }> = {},
): Promise<PreparedLocalDataContent> {
  requirePendingLocalDataUpdate(options.signal);
  const { content: packed, saved } = options.update ? packLocalDataUpdate(definition, input, options.normalized)
    : { content: packLocalDataDocument(definition, input, options.normalized), saved: {} };
  const content = await encodeLocalDataRecords(definition, packed, codec,
    ({ id, value }) => codec.encode({ collection: definition.id, id, value, maximumBytes: definition.maximumBytes }), options.signal);
  return options.update ? Object.freeze({ ...content, ...saved }) : content;
}

/** Pack what an updater returned. `saved` holds the document as it is stored, with its measurement, unless it is the very object that came in. */
export function packLocalDataUpdate(definition: AnyLocalDataCollectionDefinition, input: unknown, normalized = false): Readonly<{ content: Readonly<{ serializedBytes: number; records: LocalDataRecord[] }>; saved: SavedLocalDataDocument }> {
  // An update that cannot be normalised keeps its own reason.
  const { document, measure, ...content } = packLocalDataDocument(definition, normalized ? input : definition.normalize(input), true);
  return { content, saved: { ...(document === input ? {} : { saved: document }), ...measurementOf(measure) } };
}
