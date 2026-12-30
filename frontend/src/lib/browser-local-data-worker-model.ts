import { BROWSER_LOCAL_COLLECTIONS } from './browser-local-data-definitions.ts';
import type { BackupComparison, BackupPair } from './analysis/workspace-backup-comparison.ts';
import type { BackupCandidates, RecoverySelection } from './analysis/workspace-backup-selection.ts';
import {
  BrowserLocalDataError,
  MAX_LOCAL_DATA_COLLECTIONS,
  assertLocalDataManifest,
  decodeLocalDataJsonRecord,
  openLocalDataSnapshots,
  packLocalDataDocument,
  encodeLocalDataRecords,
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
import { LOCAL_DATA_EDITS } from './local-data-edits.ts';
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
/**
 * What an edit leaves to do: nothing, sealing these records, or saving these ones. It is always stated, so a reply that lost
 * its records can never pass for an edit that changed nothing.
 */
export type LocalDataEditOutcome =
  | Readonly<{ kind: 'unchanged' }>
  | Readonly<{ kind: 'packed'; content: PackedLocalDataCollection }>
  | Readonly<{ kind: 'prepared'; content: PreparedLocalDataContent }>;
export type LocalDataWorkerRequest =
  | Readonly<{ kind: 'compare-backups'; files: BackupPair }>
  | Readonly<{ kind: 'select-backup-records'; selection: RecoverySelection }>
  | Readonly<{ kind: 'decode'; input: LocalDataDecodeRequest }>
  | Readonly<{ kind: 'read'; collections: readonly OpenedLocalDataCollection[] }>
  | Readonly<{ kind: 'pack' | 'prepare'; collection: string; input: unknown; update?: boolean }>
  | Readonly<{ kind: 'edit'; collection: string; change: unknown; captured: CapturedLocalDataCollection } | { kind: 'edit'; collection: string; change: unknown; opened: OpenedLocalDataCollection }>
  | Readonly<{ kind: 'measure'; collection: string; captured: CapturedLocalDataCollection } | { kind: 'measure'; collection: string; opened: OpenedLocalDataCollection }>
  | Readonly<{ kind: 'import-profiles'; current: readonly BrandProfile[]; file: Blob; nowIso: string }>;
export type LocalDataWorkerResponse = LocalDataDecodeResponse
  | Readonly<{ kind: 'backups-compared'; result: BackupComparison }>
  | Readonly<{ kind: 'backup-records-selected'; result: BackupCandidates }>
  | Readonly<{ kind: 'read'; collections: readonly ReadLocalDataCollection[] }>
  | Readonly<{ kind: 'packed'; collection: string; content: PackedLocalDataCollection }>
  | Readonly<{ kind: 'prepared'; collection: string; content: PreparedLocalDataContent }>
  | Readonly<{ kind: 'edited'; collection: string; ids: readonly string[]; document: unknown; measurement?: unknown; outcome: LocalDataEditOutcome }>
  | Readonly<{ kind: 'measured'; collection: string; measurement?: unknown }>
  | Readonly<{ kind: 'profiles-merged'; result: BrandProfileFileMerge }>;

function requestedDefinition(collection: unknown): AnyLocalDataCollectionDefinition {
  const definition: AnyLocalDataCollectionDefinition | undefined = BROWSER_LOCAL_COLLECTIONS.find((candidate) => candidate.id === collection);
  if (!definition) throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', 'The workspace collection is unavailable.');
  return definition;
}

async function readOpenedCollections(collections: readonly OpenedLocalDataCollection[], measured = true): Promise<ReadLocalDataCollection[]> {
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
    output.push({ ids: decoded.map(({ id }) => id), collection: definition.id, ...reconstructLocalDataDocument(definition, manifest, decoded, measured) });
  }
  return output;
}

async function packCollection(definition: AnyLocalDataCollectionDefinition, input: unknown, update = false): Promise<PackedLocalDataCollection> {
  const { content, saved } = update ? packLocalDataUpdate(definition, input) : { content: packLocalDataDocument(definition, input), saved: {} };
  return { ...saved, ...await packedRecords(definition, content) };
}

async function packedRecords(definition: AnyLocalDataCollectionDefinition, { records, serializedBytes }: ReturnType<typeof packLocalDataUpdate>['content']): Promise<PackedLocalDataCollection> {
  const encoder = new TextEncoder();
  if (!Array.isArray(records) || records.length > definition.maximumRecords) throw new BrowserLocalDataError('LOCAL_DATA_RECORD_LIMIT', `${definition.label} exceeds its record limit.`);
  // The JSON text, its bounds and its identifier rules are those of the ordinary codec.
  return { serializedBytes, records: await Promise.all(records.map(async ({ id, value }) => {
    const { payload } = await plaintextJsonCodec.encode({ collection: definition.id, id, value, maximumBytes: definition.maximumBytes });
    return { id, bytes: encoder.encode(payload) };
  })) };
}

const sameBytes = (left: Uint8Array, right: Uint8Array) => left.length === right.length && left.every((byte, index) => byte === right[index]);

/** Read one collection, make one known change and pack the result, with every check that reading and saving it apart would make. */
async function editCollection(request: Extract<LocalDataWorkerRequest, { kind: 'edit' }>): Promise<Extract<LocalDataWorkerResponse, { kind: 'edited' }>> {
  const definition = requestedDefinition(request.collection), apply = Object.hasOwn(LOCAL_DATA_EDITS, definition.id) ? LOCAL_DATA_EDITS[definition.id] : undefined;
  if (!apply) throw new BrowserLocalDataError('INVALID_LOCAL_DATA_UPDATE', 'This change to browser-local data is unsupported.');
  const sealed = 'opened' in request, { manifest } = sealed ? request.opened : request.captured;
  if (manifest?.collection !== definition.id) throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'A browser-local snapshot is incomplete.');
  const { document: current, ids } = sealed ? (await readOpenedCollections([request.opened], false))[0]!
    : { ...(await openLocalDataSnapshots([definition], [request.captured], plaintextJsonCodec))[0]!, ids: [] };
  const edited = apply(current as never, request.change as never);
  const { content, saved: { saved: document = edited, ...measured } } = packLocalDataUpdate(definition, edited);
  const output = { kind: 'edited' as const, collection: definition.id, ids, document, ...measured };
  if (!sealed) return { ...output, outcome: { kind: 'prepared', content: await encodeLocalDataRecords(definition, content, plaintextJsonCodec,
    ({ id, value }) => plaintextJsonCodec.encode({ collection: definition.id, id, value, maximumBytes: definition.maximumBytes })) } };
  const packed = await packedRecords(definition, content), { records } = request.opened;
  // Sealing gives equal records other bytes, so an edit that changed nothing is recognised here.
  const unchanged = manifest.schemaVersion === definition.schemaVersion && packed.records.length === records.length
    && packed.records.every(({ bytes }, index) => sameBytes(bytes, records[index]!));
  return { ...output, outcome: unchanged ? { kind: 'unchanged' } : { kind: 'packed', content: packed } };
}

/** Open one collection as for a read, and tell only what it takes. */
async function measureCollection(request: Extract<LocalDataWorkerRequest, { kind: 'measure' }>): Promise<LocalDataWorkerResponse> {
  const definition = requestedDefinition(request.collection), { manifest } = 'opened' in request ? request.opened : request.captured;
  if (manifest?.collection !== definition.id) throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'A browser-local snapshot is incomplete.');
  const { measurement } = 'opened' in request ? (await readOpenedCollections([request.opened]))[0]! : (await openLocalDataSnapshots([definition], [request.captured], plaintextJsonCodec, true))[0]!;
  return { kind: 'measured', collection: definition.id, measurement };
}

/** One bounded operation; no storage, network or commit access. */
export async function runLocalDataWorkerRequest(request: LocalDataWorkerRequest): Promise<LocalDataWorkerResponse> {
  try {
    switch (request?.kind) {
      case 'compare-backups': {
        const { compareBackupFiles } = await import('./analysis/workspace-backup-comparison.ts');
        return { kind: 'backups-compared', result: await compareBackupFiles(request.files) };
      }
      case 'select-backup-records': {
        const { selectBackupCandidates } = await import('./analysis/workspace-backup-comparison.ts');
        return { kind: 'backup-records-selected', result: await selectBackupCandidates(request.selection) };
      }
      case 'decode': return await decodeLocalDataWorkerRequest(request.input);
      case 'read': return { kind: 'read', collections: await readOpenedCollections(request.collections) };
      case 'pack': {
        const definition = requestedDefinition(request.collection);
        return { kind: 'packed', collection: definition.id, content: await packCollection(definition, request.input, request.update) };
      }
      case 'edit': return await editCollection(request);
      case 'measure': return await measureCollection(request);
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
