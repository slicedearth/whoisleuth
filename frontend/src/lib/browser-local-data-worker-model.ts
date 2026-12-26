import { BROWSER_LOCAL_COLLECTIONS } from './browser-local-data-definitions.ts';
import {
  BrowserLocalDataError,
  MAX_LOCAL_DATA_COLLECTIONS,
  assertLocalDataManifest,
  decodeLocalDataJsonRecord,
  openLocalDataSnapshots,
  packLocalDataDocument,
  plaintextJsonCodec,
  packLocalDataUpdate,
  prepareLocalDataContent,
  readLocalDataRecords,
  reconstructLocalDataDocument,
  type AnyLocalDataCollectionDefinition,
  type BrowserLocalCollectionManifest,
  type CapturedLocalDataCollection,
  type PreparedLocalDataContent,
  type SavedLocalDataDocument,
} from './browser-local-data-content.ts';
import { boundedJsonLimitsForBytes, parseBoundedJson } from './bounded-json.ts';
import { createBrandProfileId, MAX_PROFILE_STORE_BYTES, mergeBrandProfiles, type BrandProfile } from './analysis/brand-profile-model.ts';
import { MAX_PROFILE_IMPORT_BYTES } from '../../../packages/contracts/workspace-portability.mts';

export type LocalDataDecodeRequest = Readonly<{ captured: readonly CapturedLocalDataCollection[] }>;
export type OpenedLocalDataDocument = Readonly<{ collection: string; document: unknown; measurement?: unknown }>;
export type LocalDataDecodeResponse =
  | Readonly<{ kind: 'decoded'; documents: readonly OpenedLocalDataDocument[] }>
  | Readonly<{ kind: 'error'; code: string; detail: string }>;

/** Records that the page authenticated and opened with its own keys, as JSON bytes. The page still confirms each identifier. */
export type OpenedLocalDataCollection = Readonly<{ manifest: BrowserLocalCollectionManifest; records: readonly Uint8Array[] }>;
export type ReadLocalDataCollection = OpenedLocalDataDocument & Readonly<{ ids: readonly string[] }>;
/** Records that the page still has to seal. */
export type PackedLocalDataCollection = Readonly<{ serializedBytes: number; records: readonly Readonly<{ id: string; bytes: Uint8Array<ArrayBuffer> }>[] }> & SavedLocalDataDocument;

export type BrandProfileFileMerge = ReturnType<typeof mergeBrandProfiles>;
export type LocalDataWorkerRequest =
  | Readonly<{ kind: 'decode'; input: LocalDataDecodeRequest }>
  | Readonly<{ kind: 'read'; collections: readonly OpenedLocalDataCollection[] }>
  | Readonly<{ kind: 'pack' | 'prepare'; collection: string; input: unknown; update?: boolean }>
  | Readonly<{ kind: 'import-profiles'; current: readonly BrandProfile[]; file: Blob; nowIso: string }>;
export type LocalDataWorkerResponse = LocalDataDecodeResponse
  | Readonly<{ kind: 'read'; collections: readonly ReadLocalDataCollection[] }>
  | Readonly<{ kind: 'packed'; collection: string; content: PackedLocalDataCollection }>
  | Readonly<{ kind: 'prepared'; collection: string; content: PreparedLocalDataContent }>
  | Readonly<{ kind: 'profiles-merged'; result: BrandProfileFileMerge }>;

function requestedDefinition(collection: unknown): AnyLocalDataCollectionDefinition {
  const definition: AnyLocalDataCollectionDefinition | undefined = BROWSER_LOCAL_COLLECTIONS.find((candidate) => candidate.id === collection);
  if (!definition) throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', 'The workspace collection is unavailable.');
  return definition;
}

async function readOpenedCollections(collections: readonly OpenedLocalDataCollection[]): Promise<ReadLocalDataCollection[]> {
  if (!Array.isArray(collections) || !collections.length || collections.length > MAX_LOCAL_DATA_COLLECTIONS
    || new Set(collections.map((entry) => entry?.manifest?.collection)).size !== collections.length) {
    throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'A browser-local snapshot is incomplete.');
  }
  const decoder = new TextDecoder('utf-8', { fatal: true }), output: ReadLocalDataCollection[] = [];
  for (const { manifest, records } of collections) {
    const definition = requestedDefinition(manifest.collection);
    assertLocalDataManifest(definition, manifest);
    if (!Array.isArray(records) || records.length !== manifest.recordCount) {
      throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', `${definition.label} record count does not match its manifest.`);
    }
    const decoded = await readLocalDataRecords(definition, records, bytes => decodeLocalDataJsonRecord(decoder.decode(bytes), definition.maximumBytes));
    output.push({ ids: decoded.map(({ id }) => id), collection: definition.id, ...reconstructLocalDataDocument(definition, manifest, decoded, true) });
  }
  return output;
}

async function packCollection(definition: AnyLocalDataCollectionDefinition, input: unknown, update = false): Promise<PackedLocalDataCollection> {
  const { content: { records, serializedBytes }, saved } = update ? packLocalDataUpdate(definition, input) : { content: packLocalDataDocument(definition, input), saved: {} };
  const encoder = new TextEncoder();
  if (!Array.isArray(records) || records.length > definition.maximumRecords) throw new BrowserLocalDataError('LOCAL_DATA_RECORD_LIMIT', `${definition.label} exceeds its record limit.`);
  // The JSON text, its bounds and its identifier rules are those of the ordinary codec.
  return { ...saved, serializedBytes, records: await Promise.all(records.map(async ({ id, value }) => {
    const { payload } = await plaintextJsonCodec.encode({ collection: definition.id, id, value, maximumBytes: definition.maximumBytes });
    return { id, bytes: encoder.encode(payload) };
  })) };
}

/** One bounded operation; no storage, network or commit access. */
export async function runLocalDataWorkerRequest(request: LocalDataWorkerRequest): Promise<LocalDataWorkerResponse> {
  try {
    switch (request?.kind) {
      case 'decode': return await decodeLocalDataWorkerRequest(request.input);
      case 'read': return { kind: 'read', collections: await readOpenedCollections(request.collections) };
      case 'pack': {
        const definition = requestedDefinition(request.collection);
        return { kind: 'packed', collection: definition.id, content: await packCollection(definition, request.input, request.update) };
      }
      case 'prepare': {
        const definition = requestedDefinition(request.collection);
        return { kind: 'prepared', collection: definition.id, content: await prepareLocalDataContent(definition, request.input, plaintextJsonCodec, { update: request.update ?? false }) };
      }
      case 'import-profiles': {
        if (!(request.file instanceof Blob)) throw new Error('Choose a Brand Profile JSON file.');
        if (request.file.size > MAX_PROFILE_IMPORT_BYTES) throw new Error(`Profile imports are limited to ${MAX_PROFILE_IMPORT_BYTES / 1024 / 1024} MiB.`);
        if (!Number.isFinite(Date.parse(request.nowIso))) throw new Error('The profile import time is invalid.');
        const value = parseBoundedJson(await request.file.text(), {
          label: 'Profile import', maximumBytes: MAX_PROFILE_IMPORT_BYTES,
          limits: boundedJsonLimitsForBytes(MAX_PROFILE_STORE_BYTES),
        });
        return { kind: 'profiles-merged', result: mergeBrandProfiles(request.current, value, { makeId: createBrandProfileId, nowIso: request.nowIso }) };
      }
      default: throw new BrowserLocalDataError('INVALID_LOCAL_DATA_UPDATE', 'The browser-local operation is unsupported.');
    }
  } catch (cause) {
    return {
      kind: 'error', code: cause instanceof BrowserLocalDataError ? cause.code : 'INVALID_LOCAL_DATA',
      detail: (cause instanceof Error ? cause.message : 'Browser-local preparation failed. Saved records were not changed.')
        .replace(/[\u0000-\u001f\u007f]+/gu, ' ').slice(0, 240),
    };
  }
}

/** Uses the same definitions and integrity checks as the provider, without storage access. */
export async function decodeLocalDataWorkerRequest(request: LocalDataDecodeRequest): Promise<LocalDataDecodeResponse> {
  try {
    if (!Array.isArray(request?.captured) || !request.captured.length
      || request.captured.length > MAX_LOCAL_DATA_COLLECTIONS
      || new Set(request.captured.map((entry) => entry?.manifest?.collection)).size !== request.captured.length) {
      throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'A browser-local snapshot is incomplete.');
    }
    const definitions: AnyLocalDataCollectionDefinition[] = request.captured.map((entry) => {
      const definition = BROWSER_LOCAL_COLLECTIONS.find((candidate) => candidate.id === entry?.manifest?.collection);
      if (!definition || !Array.isArray(entry.records) || entry.records.length > definition.maximumRecords) {
        throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'A browser-local snapshot contains an invalid collection.');
      }
      return definition;
    });
    const documents = await openLocalDataSnapshots(definitions, request.captured, plaintextJsonCodec, true);
    return { kind: 'decoded', documents: documents.map((opened, index) => ({ collection: definitions[index]!.id, ...opened })) };
  } catch (cause) {
    return {
      kind: 'error',
      code: cause instanceof BrowserLocalDataError ? cause.code : 'LOCAL_DATA_INTEGRITY',
      detail: cause instanceof BrowserLocalDataError ? cause.message : 'Browser-local data could not be verified. Saved records were not changed.',
    };
  }
}
