import { utf8ByteLength } from '../analysis/bounded-text.mts';

/** Stored representations shared by the browser coordinator and local adapters. */
export type LocalDataStoredRecord = Readonly<{
  key: [string, string];
  collection: string;
  lookupKey: string;
  ordinal: number;
  codec: string;
  payload: string;
  payloadBytes: number;
}>;

export type LocalDataManifest = Readonly<{
  collection: string;
  schemaVersion: number;
  codec: string;
  revision: number;
  recordCount: number;
  serializedBytes: number;
  digest: string;
  source: 'empty' | 'legacy-localstorage' | 'application';
  updatedAt: string;
  legacyKey: string;
  legacyDigest: string | null;
}>;

export type LocalDataStoredBinary = Readonly<{
  key: [string, string]; collection: string; lookupKey: string; codec: string; payload: ArrayBuffer;
}>;

export type LocalDataCapture = Readonly<{ manifest: LocalDataManifest; records: LocalDataStoredRecord[] }>;
export type LocalDataBinaryChanges = Readonly<{
  collection: string; writes: readonly LocalDataStoredBinary[]; remove: readonly string[];
}>;
export type LocalDataStorageCommit = Readonly<{
  /** A null expectation requires absent metadata AND no retained records/files, checked atomically before writing. */
  expected: ReadonlyMap<string, LocalDataManifest | null>;
  collections: readonly LocalDataCapture[];
  binaries: readonly LocalDataBinaryChanges[];
  createEmpty: ReadonlySet<string>;
}>;

/**
 * Transaction I/O only. Domain normalisation, draft coordination, migration,
 * codecs and conflict retries remain with the existing local-data provider.
 * A rejected commit must distinguish a confirmed non-write from an unknown
 * outcome; an adapter must never make an uncertain write retryable.
 */
export interface LocalDataStorage {
  manifests(collections: readonly string[]): Promise<(LocalDataManifest | undefined)[]>;
  capture(collections: readonly string[]): Promise<LocalDataCapture[]>;
  files(collection: string, keys: readonly string[]): Promise<(LocalDataStoredBinary | undefined)[]>;
  commit(change: LocalDataStorageCommit): Promise<void>;
  close(): Promise<void>;
}

export type LocalDataSavedRecord = Readonly<{ id: string; value: unknown }>;

/** Method syntax keeps mixed documents unknown until their own reader has normalised them. */
export type LocalDataDocumentReader<T = unknown> = Readonly<{
  legacyKey: string;
  normalize(raw: unknown): T;
  serialize(document: T): string;
  /** `normalize` in one pass with the size that `serialize` would write, for records that take long to pack. */
  open?(raw: unknown): Readonly<{ document: T; serializedBytes: () => number; measure?: () => unknown }>;
  join(records: readonly LocalDataSavedRecord[], schemaVersion: number): unknown;
}>;

export class LocalDataDocumentError extends Error {
  readonly code: 'INVALID_LOCAL_DATA' | 'LOCAL_DATA_INTEGRITY' | 'LOCAL_DATA_QUOTA';

  constructor(code: LocalDataDocumentError['code'], message: string, options: { cause?: unknown } = {}) {
    super(message, options);
    this.name = 'LocalDataDocumentError';
    this.code = code;
  }
}

/**
 * Rebuild a document from its verified records, and check that saving it again would take the recorded size. A document of an
 * older schema only has to fit the current limit, because opening the workspace writes the current schema.
 */
export function rebuildLocalDataDocument<T>(
  definition: LocalDataDocumentReader<T> & Readonly<{ label: string; schemaVersion: number; maximumBytes: number }>,
  manifest: Pick<LocalDataManifest, 'schemaVersion' | 'serializedBytes'>, records: LocalDataSavedRecord[],
): Readonly<{ document: T; measure?: () => unknown }> {
  let opened: Readonly<{ document: T; serializedBytes?: () => number; measure?: () => unknown }>;
  try {
    const raw = definition.join(records, manifest.schemaVersion);
    opened = definition.open ? definition.open(raw) : { document: definition.normalize(raw) };
  } catch (cause) {
    throw new LocalDataDocumentError('LOCAL_DATA_INTEGRITY', `${definition.label} could not be reconstructed.`, { cause });
  }
  const current = manifest.schemaVersion === definition.schemaVersion;
  if (!(current && opened.serializedBytes?.() === manifest.serializedBytes)) {
    const serialized: unknown = definition.serialize(opened.document);
    if (typeof serialized !== 'string') throw new LocalDataDocumentError('INVALID_LOCAL_DATA', `${definition.label} did not serialise to text.`);
    const bytes = utf8ByteLength(serialized, definition.maximumBytes);
    if (bytes > definition.maximumBytes) {
      throw new LocalDataDocumentError('LOCAL_DATA_QUOTA', `${definition.label} exceeds its ${definition.maximumBytes}-byte application limit.`);
    }
    if (current && bytes !== manifest.serializedBytes) {
      throw new LocalDataDocumentError('LOCAL_DATA_INTEGRITY', `${definition.label} byte count does not match its verified manifest.`);
    }
  }
  return opened;
}

export function localDataRecordContent(records: readonly LocalDataStoredRecord[]): string {
  return JSON.stringify(records.map(record => [record.lookupKey, record.ordinal, record.codec, record.payload, record.payloadBytes]));
}

export function localDataManifestMatches(manifest: LocalDataManifest | undefined, expected: LocalDataManifest | null): boolean {
  if (expected === null) return manifest === undefined;
  return manifest?.collection === expected.collection
    && manifest.schemaVersion === expected.schemaVersion
    && manifest.codec === expected.codec
    && manifest.revision === expected.revision
    && manifest.recordCount === expected.recordCount
    && manifest.serializedBytes === expected.serializedBytes
    && manifest.digest === expected.digest
    && manifest.source === expected.source
    && manifest.updatedAt === expected.updatedAt
    && manifest.legacyKey === expected.legacyKey
    && manifest.legacyDigest === expected.legacyDigest;
}
