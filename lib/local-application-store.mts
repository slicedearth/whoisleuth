import { createHash, randomUUID } from 'node:crypto';
import { constants as fsConstants, type BigIntStats } from 'node:fs';
import { access, lstat, mkdir, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { constants as sqlConstants, DatabaseSync } from 'node:sqlite';
import { MAX_SELECTED_FILES, MAX_SELECTED_FILE_BYTES, MAX_SELECTED_FILE_TOTAL_BYTES } from '../packages/contracts/selected-file-limits.mts';
import { normalizeCaseStore } from '../packages/cases/case-migration-model.mts';
import { exact, array, digest, record } from '../packages/evidence/artifact-structure.mts';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import {
  LOCAL_APPLICATION_MAX_FILES, LOCAL_APPLICATION_MAX_MANIFEST_BYTES,
  localApplicationCollection, localApplicationCollections, localApplicationOperationId,
  localApplicationCaptureValue, parseLocalApplicationJson, readLocalApplicationCapture,
  readLocalApplicationManifest,
} from '../packages/workspace/local-application-protocol.mts';
import { localDataManifestMatches, rebuildLocalDataDocument, type LocalDataCapture, type LocalDataDocumentReader, type LocalDataManifest, type LocalDataStorageCommit, type LocalDataStoredBinary } from '../packages/workspace/local-data-storage.mts';
import { convertsOnOpening, isNewerSection, narrowsWhenAdded, openingNeedsReview, releaseLeftBehind, wayBack } from '../packages/workspace/workspace-upgrade.mts';
import { FILESYSTEM_COLLECTION_MANIFEST } from '../packages/contracts/browser-local-collection-manifest.mts';
import { boundedJsonLimitsForBytes, parseBoundedJson } from '../packages/analysis/bounded-json.mts';
import { LocalWorkspaceError } from './local-application-errors.mts';
import { LOCAL_WORKSPACE_FILE, LOCAL_WORKSPACE_FORMAT_VERSION, LOCAL_WORKSPACE_APPLICATION_ID as APPLICATION_ID, LOCAL_WORKSPACE_MAX_DATABASE_BYTES as MAX_DATABASE_BYTES, LOCAL_WORKSPACE_MAX_DIRECTORY_CHARACTERS } from '../packages/contracts/local-application.mts';
export { LocalWorkspaceError } from './local-application-errors.mts';
export { LOCAL_WORKSPACE_FILE, LOCAL_WORKSPACE_FORMAT_VERSION } from '../packages/contracts/local-application.mts';

const MAX_RECEIPTS = 1_024;
const TABLE_DEFINITIONS = [
  'CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT',
  'CREATE TABLE collections (id TEXT PRIMARY KEY, manifest TEXT NOT NULL) STRICT',
  'CREATE TABLE records (collection TEXT NOT NULL REFERENCES collections(id), key TEXT NOT NULL, ordinal INTEGER NOT NULL, payload TEXT NOT NULL, bytes INTEGER NOT NULL, PRIMARY KEY(collection,key), UNIQUE(collection,ordinal)) STRICT',
  'CREATE TABLE files (key TEXT PRIMARY KEY, content BLOB NOT NULL) STRICT',
  'CREATE TABLE receipts (id TEXT PRIMARY KEY, digest TEXT NOT NULL, sequence INTEGER NOT NULL UNIQUE) STRICT',
] as const;
const TABLES = ['metadata', 'collections', 'records', 'files', 'receipts'];

type FileIdentity = Readonly<{ dev: bigint; ino: bigint }>;

export type LocalWorkspaceContent = Readonly<{
  id: string; label: string; records: number; savedVersion: number; currentVersion: number;
  /** Originals that Cases refer to. Only Cases keep files. */
  files: Readonly<{ checked: number; missing: number }> | null;
}>;

function errorCode(cause: unknown): unknown {
  return cause instanceof Error && 'code' in cause ? cause.code : null;
}

/** Primary SQLite result code, without its extended detail. */
function sqliteCode(cause: unknown): number | null {
  return cause instanceof Error && 'errcode' in cause ? Number(cause.errcode) & 0xff : null;
}

/** Say which failure happened and what to do next. Native errors can hold the selected path, so none is passed on. */
function openingFailure(cause: unknown): unknown {
  if (cause instanceof LocalWorkspaceError) return cause;
  if (errorCode(cause) === 'ENOENT') return new LocalWorkspaceError('LOCAL_DATA_NOT_FOUND', 'No workspace was found in the selected folder. Check the path, or add --init to create a new workspace. Nothing was created.');
  if (errorCode(cause) === 'EEXIST') return new LocalWorkspaceError('LOCAL_DATA_EXISTS', 'The selected folder already holds a workspace. Omit --init to open it. Nothing was changed.');
  const sqlite = sqliteCode(cause);
  if (sqlite === 5 || sqlite === 6) return new LocalWorkspaceError('LOCAL_DATA_BUSY', 'Another program is using this workspace. Stop every instance, then try again.');
  if (sqlite === 11 || sqlite === 26) return new LocalWorkspaceError('LOCAL_DATA_DAMAGED', 'The workspace database is damaged. Keep this folder as it is, then open a recovery copy or restore a workspace backup into a new folder.');
  return cause;
}

function savedRecords(capture: LocalDataCapture): { id: string; value: unknown }[] {
  const maximumBytes = localApplicationCollection(capture.manifest.collection).maximumBytes;
  const options = { maximumBytes, limits: boundedJsonLimitsForBytes(maximumBytes) };
  return capture.records.map(({ lookupKey, payload }) => {
    const { id, value } = exact(parseBoundedJson(payload, options), ['id', 'value'], 'Saved record');
    if (id !== lookupKey) throw new TypeError('Invalid saved record identity.');
    return { id: lookupKey, value };
  });
}

/** Digest and declared length of every original that the saved Cases refer to. */
function caseFileReferences(capture: LocalDataCapture): Map<string, number> {
  const originals = savedRecords(capture).map(saved => {
    const value = record(saved.value, 'Case');
    if (value.id !== saved.id) throw new TypeError('Invalid saved Case identity.');
    return value;
  });
  const { cases } = normalizeCaseStore({ version: capture.manifest.schemaVersion, cases: originals });
  if (capture.manifest.schemaVersion === CASE_SCHEMA_VERSION) {
    const identities = new Map(originals.map(value => [value.id, value.domain]));
    if (cases.length !== originals.length || cases.some(({ id, domain }) => identities.get(id) !== domain)) throw new TypeError('Invalid saved Case identity.');
  }
  const references = new Map<string, number>();
  for (const item of cases) for (const attachment of item.attachments ?? []) {
    const previous = references.get(attachment.digestSha256);
    if (previous !== undefined && previous !== attachment.byteLength) throw new TypeError('Conflicting retained file lengths.');
    references.set(attachment.digestSha256, attachment.byteLength);
  }
  return references;
}

function requirePrivateFile(stat: BigIntStats, directory: boolean): void {
  if (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1n || stat.size > MAX_DATABASE_BYTES) {
    throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', 'The workspace must contain private regular files, not symbolic links or special files.');
  }
  if (process.platform !== 'win32' && ((stat.mode & 0o077n) !== 0n || process.getuid && stat.uid !== BigInt(process.getuid()))) {
    throw new LocalWorkspaceError('LOCAL_DATA_PERMISSIONS', 'The workspace folder and files must be private to the current operating-system user. No permissions were changed.');
  }
}

async function inspectWorkspaceFiles(directory: string, expected?: Readonly<{ directory: FileIdentity; file: FileIdentity }>) {
  const folder = await lstat(directory, { bigint: true }), file = await lstat(path.join(directory, LOCAL_WORKSPACE_FILE), { bigint: true });
  requirePrivateFile(folder, true); requirePrivateFile(file, false);
  if (expected && (folder.dev !== expected.directory.dev || folder.ino !== expected.directory.ino || file.dev !== expected.file.dev || file.ino !== expected.file.ino)) {
    throw new LocalWorkspaceError('LOCAL_DATA_COMMIT_UNKNOWN', 'The workspace file or directory was replaced while open. Stop this instance and inspect the selected folder before continuing.');
  }
  let hasJournal = false;
  for (const suffix of ['-journal', '-wal', '-shm']) {
    try {
      const stat = await lstat(path.join(directory, `${LOCAL_WORKSPACE_FILE}${suffix}`), { bigint: true });
      requirePrivateFile(stat, false);
      if (suffix !== '-journal') throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', 'Unexpected workspace journal mode. Use the application version that created this workspace.');
      hasJournal = true;
    } catch (cause) { if (errorCode(cause) !== 'ENOENT') throw cause; }
  }
  return { directory: { dev: folder.dev, ino: folder.ino }, file: { dev: file.dev, ino: file.ino }, hasJournal };
}

async function inspectWorkspaceHeader(file: string, expected?: FileIdentity): Promise<void> {
  const handle = await open(file, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
  try {
    const stat = await handle.stat({ bigint: true });
    requirePrivateFile(stat, false);
    if (expected && (stat.dev !== expected.dev || stat.ino !== expected.ino)) {
      throw new LocalWorkspaceError('LOCAL_DATA_COMMIT_UNKNOWN', 'The workspace changed during inspection. Recheck the selected folder before continuing.');
    }
    const header = Buffer.alloc(100);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (bytesRead !== 100 || header.subarray(0, 16).toString('binary') !== 'SQLite format 3\0'
      || header.readUInt32BE(68) !== APPLICATION_ID) throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', 'The selected file is not a local application workspace.');
    if (header.readUInt32BE(60) !== LOCAL_WORKSPACE_FORMAT_VERSION) throw new LocalWorkspaceError('LOCAL_DATA_FUTURE_SCHEMA', 'Unsupported workspace file version. Open it with a compatible application; the file was not changed.');
    // SQLite header read/write format 1 denotes rollback-journal mode.
    if (header[18] !== 1 || header[19] !== 1) throw new LocalWorkspaceError('LOCAL_DATA_FUTURE_SCHEMA', 'Unsupported workspace journal mode. Use the application version that created this workspace.');
  } finally { await handle.close(); }
}

async function resolveWorkspaceDirectory(selected: string): Promise<string> {
  if (typeof selected !== 'string' || !selected.trim() || selected.length > LOCAL_WORKSPACE_MAX_DIRECTORY_CHARACTERS || /[\u0000-\u001f\u007f]/u.test(selected)) throw new LocalWorkspaceError('INVALID_LOCAL_DATA_PATH', 'Choose a valid workspace directory explicitly.');
  const requested = path.resolve(selected);
  const parent = await realpath(path.dirname(requested)).catch(cause => {
    if (errorCode(cause) === 'ENOENT') throw new LocalWorkspaceError('LOCAL_DATA_NOT_FOUND', 'The folder that would hold the workspace does not exist. Check the path, or create that folder first. Nothing was created.');
    throw cause;
  });
  return path.join(parent, path.basename(requested));
}

/** Filesystem preflight only: do not open SQLite, which could recover a journal. */
export async function checkLocalApplicationWorkspace(selected: string): Promise<void> {
  try {
    const directory = await resolveWorkspaceDirectory(selected);
    const filename = path.join(directory, LOCAL_WORKSPACE_FILE);
    const files = await inspectWorkspaceFiles(directory);
    if (!files.hasJournal) {
      await inspectWorkspaceHeader(filename, files.file);
      await access(directory, fsConstants.R_OK | fsConstants.W_OK | fsConstants.X_OK);
      await access(filename, fsConstants.R_OK | fsConstants.W_OK);
      if (!(await inspectWorkspaceFiles(directory, files)).hasJournal) return;
    }
    throw new LocalWorkspaceError('LOCAL_DATA_BUSY',
      'A workspace journal is present. Stop all instances using the workspace. If the journal remains, review recovery before opening it; nothing was changed.');
  } catch (cause) {
    if (cause instanceof LocalWorkspaceError) throw cause;
    if (errorCode(cause) === 'ENOENT') {
      throw new LocalWorkspaceError('LOCAL_DATA_NOT_FOUND', 'No workspace database was found in the selected folder. Nothing was created.');
    }
    throw new LocalWorkspaceError('LOCAL_DATA_CHECK_FAILED', 'The workspace could not be checked. Verify the selected folder and filesystem access.');
  }
}

/**
 * Read every saved collection and original file in a stopped workspace, without starting the application. The database is
 * opened read-only after the preflight has found no journal, so nothing can be recovered, migrated or rewritten here.
 */
export async function checkLocalApplicationContents(selected: string): Promise<readonly LocalWorkspaceContent[]> {
  await checkLocalApplicationWorkspace(selected);
  const store = await LocalApplicationStore.open(selected, { readOnly: true });
  try { return await store.contents(); }
  finally { store.close(); }
}

/** What opening these checked collections in the application would do. The application follows the same rule, and asks first. */
export function localApplicationOpening(saved: readonly LocalWorkspaceContent[]) {
  const added = FILESYSTEM_COLLECTION_MANIFEST.filter(({ id }) => !saved.some(item => item.id === id))
    .map(({ id, label, schemaVersion: currentVersion }) => ({ id, label, currentVersion })).filter(narrowsWhenAdded);
  const earlier = releaseLeftBehind([...saved, ...added]);
  return { reviewed: openingNeedsReview(saved, added), converts: saved.some(convertsOnOpening), added, earlier: earlier?.id ?? null, wayBack: wayBack(earlier, saved, added) };
}

/** One explicit folder; database paths and SQL never come from HTTP input. */
export class LocalApplicationStore {
  readonly directory: string;
  readonly workspaceId: string;
  #database: DatabaseSync;
  #identity: Readonly<{ directory: FileIdentity; file: FileIdentity }>;
  #closed = false;

  private constructor(directory: string, database: DatabaseSync, identity: Readonly<{ directory: FileIdentity; file: FileIdentity }>, workspaceId: string) {
    this.directory = directory; this.#database = database; this.#identity = identity; this.workspaceId = workspaceId;
  }

  static async open(selected: string, options: Readonly<{ create?: boolean } | { readOnly: true }> = {}): Promise<LocalApplicationStore> {
    try { return await LocalApplicationStore.#open(selected, { create: 'create' in options && options.create === true, readOnly: 'readOnly' in options }); }
    catch (cause) { throw openingFailure(cause); }
  }

  static async #open(selected: string, options: Readonly<{ create: boolean; readOnly: boolean }>): Promise<LocalApplicationStore> {
    const directory = await resolveWorkspaceDirectory(selected);
    if (options.create) {
      try { await mkdir(directory, { mode: 0o700 }); }
      catch (cause) { if (errorCode(cause) !== 'EEXIST') throw cause; }
    }
    const filename = path.join(directory, LOCAL_WORKSPACE_FILE);
    // An ordinary folder without a workspace is a wrong path, not a permission problem.
    if (!options.create) await lstat(filename);
    requirePrivateFile(await lstat(directory, { bigint: true }), true);
    if (options.create) {
      // Exclusive creation never replaces an existing workspace, including a
      // newer, damaged or empty file left for explicit recovery.
      const handle = await open(filename, fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_RDWR | fsConstants.O_NOFOLLOW, 0o600);
      await handle.close();
    } else await inspectWorkspaceHeader(filename);
    const identity = await inspectWorkspaceFiles(directory);
    const database = new DatabaseSync(filename, { allowExtension: false, defensive: true, timeout: 0, readOnly: options.readOnly });
    try {
      database.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA cache_size=-8192; PRAGMA temp_store=MEMORY;');
      if (options.create) {
        database.exec(`PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA application_id=${APPLICATION_ID}; PRAGMA user_version=${LOCAL_WORKSPACE_FORMAT_VERSION}; BEGIN IMMEDIATE;`);
        for (const statement of TABLE_DEFINITIONS) database.exec(statement);
        database.prepare('INSERT INTO metadata VALUES (?,?)').run('workspaceId', randomUUID());
        database.exec('COMMIT');
      }
      if (options.readOnly && database.prepare('PRAGMA integrity_check(1)').get()?.integrity_check !== 'ok') {
        throw new LocalWorkspaceError('LOCAL_DATA_DAMAGED', 'The workspace database failed its integrity check. Keep this folder as it is, then open a recovery copy or restore a workspace backup into a new folder.');
      }
      // Reject triggers, views, rewritten tables and extra schema before any
      // application query or write can invoke a changed database structure.
      const counts = database.prepare('SELECT length(CAST(name AS BLOB)) AS nameBytes, length(CAST(sql AS BLOB)) AS sqlBytes FROM sqlite_schema LIMIT 17').all();
      if (counts.length > 16 || counts.some(row => Number(row.nameBytes) > 128 || Number(row.sqlBytes ?? 0) > 1_024)) throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', 'Unexpected workspace database structure.');
      const entries = database.prepare('SELECT type,name,sql FROM sqlite_schema').all();
      const tables = entries.filter(entry => entry.type === 'table');
      if (tables.length !== TABLE_DEFINITIONS.length || TABLE_DEFINITIONS.some((sql, index) => !tables.some(entry => entry.name === TABLES[index] && entry.sql === sql))
        || entries.some(entry => entry.type !== 'table' && (entry.type !== 'index' || entry.sql !== null || !/^sqlite_autoindex_(metadata|collections|records|files|receipts)_[12]$/u.test(String(entry.name))))) {
        throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', 'Unexpected workspace database structure.');
      }
      if (database.prepare('PRAGMA user_version').get()?.user_version !== LOCAL_WORKSPACE_FORMAT_VERSION
        || database.prepare('PRAGMA application_id').get()?.application_id !== APPLICATION_ID
        || database.prepare('PRAGMA journal_mode').get()?.journal_mode !== 'delete') throw new LocalWorkspaceError('LOCAL_DATA_FUTURE_SCHEMA', 'Unsupported workspace file version or journal mode.');
      if (!options.readOnly) database.exec('PRAGMA synchronous=FULL;');
      const identityRow = database.prepare('SELECT key = ? AS matches, length(CAST(value AS BLOB)) AS bytes FROM metadata LIMIT 2').all('workspaceId');
      if (identityRow.length !== 1 || identityRow[0]?.matches !== 1 || identityRow[0]?.bytes !== 36) throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', 'Invalid workspace identity.');
      const workspaceId = localApplicationOperationId(database.prepare('SELECT value FROM metadata WHERE key=?').get('workspaceId')?.value);
      database.setAuthorizer((action, arg1, arg2, dbName, source) => {
        if (source || dbName && dbName !== 'main') return sqlConstants.SQLITE_DENY;
        if ([sqlConstants.SQLITE_ATTACH, sqlConstants.SQLITE_DETACH, sqlConstants.SQLITE_PRAGMA].includes(action)) return sqlConstants.SQLITE_DENY;
        if (action === sqlConstants.SQLITE_FUNCTION && !['length', 'sum', 'count', 'max', 'coalesce'].includes(arg2 ?? '')) return sqlConstants.SQLITE_DENY;
        if ([sqlConstants.SQLITE_READ, sqlConstants.SQLITE_INSERT, sqlConstants.SQLITE_UPDATE, sqlConstants.SQLITE_DELETE].includes(action)
          && !TABLES.includes(arg1 ?? '')) return sqlConstants.SQLITE_DENY;
        return [sqlConstants.SQLITE_SELECT, sqlConstants.SQLITE_READ, sqlConstants.SQLITE_INSERT, sqlConstants.SQLITE_UPDATE,
          sqlConstants.SQLITE_DELETE, sqlConstants.SQLITE_TRANSACTION, sqlConstants.SQLITE_FUNCTION].includes(action) ? sqlConstants.SQLITE_OK : sqlConstants.SQLITE_DENY;
      });
      await inspectWorkspaceFiles(directory, identity);
      return new LocalApplicationStore(directory, database, identity, workspaceId);
    } catch (cause) { database.close(); throw cause; }
  }

  async #check(): Promise<void> {
    if (this.#closed) throw new LocalWorkspaceError('LOCAL_DATA_CLOSED', 'The local workspace is closed.');
    await inspectWorkspaceFiles(this.directory, this.#identity);
  }

  /** Only `manifests` asks for the metadata of a newer section. Reading its records and writing are refused in every case. */
  #manifest(id: string, newerSection = false): LocalDataManifest | undefined {
    const size = this.#database.prepare('SELECT length(CAST(manifest AS BLOB)) AS bytes FROM collections WHERE id=?').get(id);
    if (!size) return undefined;
    if (!Number.isSafeInteger(size.bytes) || Number(size.bytes) > LOCAL_APPLICATION_MAX_MANIFEST_BYTES) throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', 'Stored workspace manifest exceeds its bounds.');
    const raw = this.#database.prepare('SELECT manifest FROM collections WHERE id=?').get(id)?.manifest;
    if (typeof raw !== 'string') throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', 'Stored workspace manifest is missing.');
    const saved = parseLocalApplicationJson(Buffer.from(raw), LOCAL_APPLICATION_MAX_MANIFEST_BYTES);
    const definition = localApplicationCollection(id), version = record(saved, 'Workspace manifest').schemaVersion;
    if (Number.isSafeInteger(version) && Number(version) > definition.schemaVersion && !(newerSection && isNewerSection(definition, version))) {
      throw new LocalWorkspaceError('LOCAL_DATA_FUTURE_SCHEMA', `${definition.label}: this collection was saved by a newer application. Open the workspace with that version, or use a recovery copy from before the upgrade. Nothing was changed.`);
    }
    const manifest = readLocalApplicationManifest(saved, newerSection);
    if (manifest.collection !== id) throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', 'Stored workspace manifest identity does not match.');
    return manifest;
  }

  async manifests(ids: readonly string[]): Promise<(LocalDataManifest | undefined)[]> {
    localApplicationCollections(ids); await this.#check();
    this.#database.exec('BEGIN');
    try {
      const result = ids.map(id => {
        const manifest = this.#manifest(id, true);
        if (!manifest) this.#requireUnused(id);
        return manifest;
      });
      this.#database.exec('COMMIT');
      return result;
    }
    catch (cause) { this.#database.exec('ROLLBACK'); throw cause; }
  }

  async capture(ids: readonly string[]): Promise<LocalDataCapture[]> {
    localApplicationCollections(ids); await this.#check();
    this.#database.exec('BEGIN');
    let values: unknown[];
    try {
      values = ids.map(id => {
        const definition = localApplicationCollection(id), manifest = this.#manifest(id);
        if (!manifest) throw new LocalWorkspaceError('LOCAL_DATA_MISSING', 'A workspace collection is missing.');
        const sizes = this.#database.prepare('SELECT count(*) AS count, sum(length(CAST(payload AS BLOB))) AS bytes, max(length(CAST(key AS BLOB))) AS keyBytes FROM records WHERE collection=?').get(id)!;
        // The transport caps keys at 256 UTF-16 code units (up to three UTF-8 bytes each).
        if (Number(sizes.count) !== manifest.recordCount || Number(sizes.bytes ?? 0) > definition.maximumBytes * 2 || Number(sizes.keyBytes ?? 0) > 256 * 3) throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', 'Stored workspace records exceed their bounds.');
        const records = this.#database.prepare('SELECT key,ordinal,payload,bytes FROM records WHERE collection=? ORDER BY ordinal').all(id);
        if (records.some((record, index) => record.ordinal !== index)) throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', 'Stored workspace record order is invalid.');
        return { manifest, records: records.map(record => [record.key, record.payload, record.bytes]) };
      });
      this.#database.exec('COMMIT');
    } catch (cause) { this.#database.exec('ROLLBACK'); throw cause; }
    return Promise.all(values.map(readLocalApplicationCapture));
  }

  /**
   * Verify each collection and each original file in turn, with the readers that open them in the application. Counts and
   * formats only; no record content is returned.
   */
  async contents(): Promise<readonly LocalWorkspaceContent[]> {
    // Starting the application does not need these readers here, because its own pages load them.
    const { LOCAL_DATA_DOCUMENT_READERS } = await import('../packages/workspace/local-data-documents.mts');
    const readers: Readonly<Record<string, LocalDataDocumentReader | undefined>> = LOCAL_DATA_DOCUMENT_READERS;
    const found: LocalWorkspaceContent[] = [], newer: string[] = [];
    let known = 0;
    for (const definition of FILESYSTEM_COLLECTION_MANIFEST) {
      const { id, label, schemaVersion } = definition;
      let problem = 'this collection could not be verified';
      try {
        // A collection that was never saved has nothing here. One that only lost its metadata is refused.
        const saved = (await this.manifests([id]))[0];
        if (!saved) continue;
        known += this.#count('records', id);
        if (isNewerSection(definition, saved.schemaVersion)) { newer.push(label); continue; }
        const capture = (await this.capture([id]))[0]!, { manifest } = capture, reader = readers[id];
        if (!reader || manifest.legacyKey !== reader.legacyKey || capture.records.some(({ lookupKey }) => lookupKey.trim() !== lookupKey)) {
          throw new TypeError('Unexpected saved collection metadata.');
        }
        rebuildLocalDataDocument({ ...definition, ...reader }, manifest, savedRecords(capture));
        let files: { checked: number; missing: number } | null = null;
        if (id === 'cases') {
          files = { checked: 0, missing: 0 };
          for (const [key, declaredBytes] of caseFileReferences(capture)) {
            const [original] = await this.files('cases', [key]);
            if (original && original.payload.byteLength !== declaredBytes) {
              problem = 'an original file does not have the length that its Case records';
              throw new TypeError('Retained file length does not match its Case.');
            }
            files[original ? 'checked' : 'missing'] += 1;
          }
        }
        found.push(Object.freeze({ id, label, records: manifest.recordCount, savedVersion: manifest.schemaVersion, currentVersion: schemaVersion, files }));
      } catch (cause) {
        if (cause instanceof LocalWorkspaceError && cause.code !== 'LOCAL_DATA_INTEGRITY' && cause.code !== 'LOCAL_DATA_BINARY_INTEGRITY') throw cause;
        throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', `${label}: ${problem}. Keep this folder as it is, then open a recovery copy or restore a workspace backup into a new folder.`, { cause });
      }
    }
    // The database can hold a collection that is not in this version's list. It was not verified, so the check cannot pass.
    if (this.#count('collections') !== found.length + newer.length) {
      throw new LocalWorkspaceError('LOCAL_DATA_FUTURE_SCHEMA', 'This workspace holds a collection that this version does not recognise. Check it with the application version that saved it.');
    }
    if (this.#count('records') !== known) {
      throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', 'This workspace holds records that belong to no saved collection. Keep this folder as it is, then open a recovery copy or restore a workspace backup into a new folder.');
    }
    // Everything else was verified first, so other damage is never reported as only a newer format. The check still cannot pass.
    if (newer.length) throw new LocalWorkspaceError('LOCAL_DATA_FUTURE_SCHEMA', `${newer.join(', ')}: this collection was saved by a newer application, so it was not checked. ${found.length
      ? 'Every other saved collection was verified, and this version opens them read-only. ' : ''}Use the version that saved it to change this workspace. Nothing was changed.`);
    return Object.freeze(found);
  }

  /** An absent collection holds nothing. Records or files without their metadata are damage, not an empty collection. */
  #requireUnused(id: string): void {
    if (this.#count('records', id) || id === 'cases' && this.#count('files')) {
      throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', 'An absent collection still has retained records or files. Nothing was replaced.');
    }
  }

  #count(table: 'records' | 'files' | 'collections', collection?: string): number {
    const row = collection === undefined ? this.#database.prepare(`SELECT count(*) AS count FROM ${table}`).get()
      : this.#database.prepare('SELECT count(*) AS count FROM records WHERE collection=?').get(collection);
    return Number(row?.count ?? 0);
  }

  async files(collection: string, keys: readonly string[]): Promise<(LocalDataStoredBinary | undefined)[]> {
    if (collection !== 'cases') throw new LocalWorkspaceError('LOCAL_DATA_BINARY_UNSUPPORTED', 'Only Cases retain original files.');
    array(keys, 'Selected retained files', MAX_SELECTED_FILES); for (const key of keys) digest(key, 'Retained file key');
    if (new Set(keys).size !== keys.length) throw new TypeError('Select distinct retained files.');
    await this.#check(); this.#database.exec('BEGIN');
    try {
      let bytes = 0;
      const sizes = keys.map(key => this.#database.prepare('SELECT length(content) AS bytes FROM files WHERE key=?').get(key)?.bytes);
      if (sizes.some(size => size !== undefined && (!Number.isSafeInteger(size) || Number(size) < 1 || Number(size) > MAX_SELECTED_FILE_BYTES || (bytes += Number(size)) > MAX_SELECTED_FILE_TOTAL_BYTES))) throw new LocalWorkspaceError('LOCAL_DATA_QUOTA', 'Selected file bytes exceed the operation limit.');
      const result = keys.map((key, index) => {
        if (sizes[index] === undefined) return undefined;
        const content = this.#database.prepare('SELECT content FROM files WHERE key=?').get(key)?.content;
        if (!(content instanceof Uint8Array) || content.byteLength !== sizes[index] || `sha256:${createHash('sha256').update(content).digest('hex')}` !== key) throw new LocalWorkspaceError('LOCAL_DATA_BINARY_INTEGRITY', 'Retained file bytes failed integrity verification.');
        return { key: [collection, key] as [string, string], collection, lookupKey: key, codec: 'json-v1', payload: content.slice().buffer };
      });
      this.#database.exec('COMMIT'); return result;
    } catch (cause) { this.#database.exec('ROLLBACK'); throw cause; }
  }

  async receipt(id: string): Promise<string | null> {
    localApplicationOperationId(id); await this.#check();
    return this.#receipt(id);
  }

  #receipt(id: string): string | null {
    const row = this.#database.prepare('SELECT length(CAST(digest AS BLOB)) AS bytes FROM receipts WHERE id=?').get(id);
    if (!row) return null;
    if (row.bytes !== 64) throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', 'Invalid workspace commit acknowledgement.');
    const value = this.#database.prepare('SELECT digest FROM receipts WHERE id=?').get(id)?.digest;
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/u.test(value)) throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', 'Invalid workspace commit acknowledgement.');
    return value;
  }

  /** Input has already passed the bounded transaction decoder; recheck captures before writing. */
  async commit(change: LocalDataStorageCommit, operationId: string, requestDigest: string): Promise<void> {
    localApplicationOperationId(operationId);
    if (!/^[a-f0-9]{64}$/u.test(requestDigest)) throw new TypeError('Invalid transaction digest.');
    const captures = await Promise.all(change.collections.map(capture => readLocalApplicationCapture(localApplicationCaptureValue(capture))));
    const cases = captures.find(capture => capture.manifest.collection === 'cases');
    const references = cases ? caseFileReferences(cases) : new Map<string, number>();
    const removals = new Set<string>();
    let fileBytes = 0, fileCount = 0;
    for (const group of change.binaries) {
      if (!cases || group.collection !== 'cases') throw new TypeError('Files require an atomic Case change.');
      for (const key of group.remove) {
        if (references.has(key)) throw new TypeError('A retained file is still referenced by a Case.');
        digest(key, 'Retained file key');
        removals.add(key);
      }
      for (const record of group.writes) {
        if (record.collection !== 'cases' || record.codec !== 'json-v1' || references.get(record.lookupKey) !== record.payload.byteLength
          || ++fileCount > MAX_SELECTED_FILES || (fileBytes += record.payload.byteLength) > MAX_SELECTED_FILE_TOTAL_BYTES
          || `sha256:${createHash('sha256').update(new Uint8Array(record.payload)).digest('hex')}` !== record.lookupKey) throw new TypeError('Retained file bytes have no matching verified Case reference.');
      }
    }
    await this.#check();
    // Read and verify prior references only for an explicit removal. The
    // expected manifest and idempotency receipt are checked again under lock.
    const expectedCases = change.expected.get('cases');
    let beforeCases: LocalDataCapture | undefined;
    if (removals.size && expectedCases && !this.#receipt(operationId)) {
      try { [beforeCases] = await this.capture(['cases']); }
      catch (cause) { if (!this.#receipt(operationId)) throw cause; }
    }
    let committed = false, commitAttempted = false;
    try {
      this.#database.exec('BEGIN IMMEDIATE');
      const previousReceipt = this.#receipt(operationId);
      if (previousReceipt) {
        if (previousReceipt !== requestDigest) throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', 'A workspace operation identity was reused with different content.');
        this.#database.exec('ROLLBACK'); committed = true; return;
      }
      for (const [id, expected] of change.expected) {
        localApplicationCollection(id);
        if (!localDataManifestMatches(this.#manifest(id), expected)) throw new LocalWorkspaceError('LOCAL_DATA_CONFLICT', 'The workspace changed in another tab or instance.');
        if (expected === null) this.#requireUnused(id);
      }
      if (removals.size) {
        if (!expectedCases || !beforeCases || !localDataManifestMatches(beforeCases.manifest, expectedCases)) {
          throw new LocalWorkspaceError('LOCAL_DATA_CONFLICT', 'The prior Case file references could not be verified against the expected workspace revision.');
        }
        const prior = caseFileReferences(beforeCases);
        if ([...removals].some(key => !prior.has(key))) throw new LocalWorkspaceError('LOCAL_DATA_INTEGRITY', 'A file removal has no reference in the prior Case revision.');
      }
      for (const capture of captures) {
        const expected = change.expected.get(capture.manifest.collection);
        if (expected === undefined || capture.manifest.revision !== (expected?.revision ?? 0) + 1) throw new TypeError('A workspace write has an invalid expected revision.');
        const serialized = JSON.stringify(capture.manifest);
        if (Buffer.byteLength(serialized) > LOCAL_APPLICATION_MAX_MANIFEST_BYTES) throw new TypeError('Workspace manifest exceeds its bounds.');
        this.#database.prepare('INSERT INTO collections VALUES (?,?) ON CONFLICT(id) DO UPDATE SET manifest=excluded.manifest').run(capture.manifest.collection, serialized);
        this.#database.prepare('DELETE FROM records WHERE collection=?').run(capture.manifest.collection);
        const insert = this.#database.prepare('INSERT INTO records VALUES (?,?,?,?,?)');
        for (const record of capture.records) insert.run(record.collection, record.lookupKey, record.ordinal, record.payload, record.payloadBytes);
      }
      if (removals.size) {
        const remove = this.#database.prepare('DELETE FROM files WHERE key=?');
        for (const key of removals) remove.run(key);
      }
      const write = this.#database.prepare('INSERT INTO files VALUES (?,?) ON CONFLICT(key) DO UPDATE SET content=excluded.content');
      for (const group of change.binaries) for (const record of group.writes) write.run(record.lookupKey, new Uint8Array(record.payload));
      if (Number(this.#database.prepare('SELECT count(*) AS count FROM files').get()?.count) > LOCAL_APPLICATION_MAX_FILES) throw new TypeError('Workspace file inventory exceeds its bounds.');
      const sequence = Number(this.#database.prepare('SELECT coalesce(max(sequence),0) AS value FROM receipts').get()?.value) + 1;
      if (!Number.isSafeInteger(sequence)) throw new TypeError('Workspace acknowledgement sequence is exhausted.');
      this.#database.prepare('INSERT INTO receipts VALUES (?,?,?)').run(operationId, requestDigest, sequence);
      this.#database.prepare('DELETE FROM receipts WHERE sequence<=?').run(sequence - MAX_RECEIPTS);
      commitAttempted = true;
      this.#database.exec('COMMIT'); committed = true;
      await this.#check();
    } catch (cause) {
      if (committed || commitAttempted && !this.#database.isTransaction) throw new LocalWorkspaceError('LOCAL_DATA_COMMIT_UNKNOWN', 'The workspace write may have committed, but its outcome could not be reverified. Reload and inspect the saved record before changing it again.', { cause });
      if (this.#database.isTransaction) {
        try { this.#database.exec('ROLLBACK'); }
        catch { throw new LocalWorkspaceError('LOCAL_DATA_COMMIT_UNKNOWN', 'The workspace transaction outcome could not be confirmed.', { cause }); }
      }
      if (cause instanceof LocalWorkspaceError) throw cause;
      const code = cause instanceof Error && 'errcode' in cause ? cause.errcode : null;
      if (code === 5 || code === 6) throw new LocalWorkspaceError('LOCAL_DATA_CONFLICT', 'Another instance is writing this workspace. Retry after it finishes.');
      throw new LocalWorkspaceError('LOCAL_DATA_WRITE_FAILED', 'The workspace transaction was not saved. Check available disk space and access to the selected folder.', { cause });
    }
  }

  close(): void { if (!this.#closed) { this.#database.close(); this.#closed = true; } }
}
