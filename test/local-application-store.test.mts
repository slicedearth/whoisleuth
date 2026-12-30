import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, link, lstat, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { unzipSync, zipSync } from 'fflate';
import { checkLocalApplicationContents, checkLocalApplicationWorkspace, localApplicationOpening, LocalApplicationStore, LocalWorkspaceError, LOCAL_WORKSPACE_FILE } from '../lib/local-application-store.mts';
import { BrowserLocalDataError, BrowserLocalDataProvider, BrowserLocalDataUpgradeError, type AnyLocalDataCollectionDefinition } from '../frontend/src/lib/browser-local-data.ts';
import { FILESYSTEM_COLLECTIONS, CASES_COLLECTION, CASE_DRAFTS_COLLECTION, SHORTLIST_COLLECTION, WATCHLISTS_COLLECTION } from '../frontend/src/lib/browser-local-data-definitions.ts';
import { encodeLocalApplicationCommit, decodeLocalApplicationCommit, LOCAL_APPLICATION_MAX_TRANSFER_BYTES } from '../packages/workspace/local-application-protocol.mts';
import { localDataRecordContent, type LocalDataManifest, type LocalDataStorage, type LocalDataStorageCommit } from '../packages/workspace/local-data-storage.mts';
import { CURRENT_CASE_TIME, currentCaseFixture } from './support/current-case.mts';
import { frozenRows, PLAIN, writeFrozenDatabase } from './support/frozen-workspace.mts';
import { caseStoreAtCapacity } from './workspace-backup-capacity-fixture.mts';
import { MAX_CASE_STORE_BYTES } from '../packages/contracts/case-portability.mts';
import { serializeCaseStore } from '../packages/cases/case-storage-model.mts';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { parseLookupCollectionReceipt } from '../packages/evidence/lookup-collection-receipt.mts';
import { MAX_SELECTED_FILE_TOTAL_BYTES } from '../packages/contracts/selected-file-limits.mts';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

test('the independent version-one SQL fixture opens without rewriting its identity or schema', async () => withWorkspace(async directory => {
  const filename = path.join(directory, LOCAL_WORKSPACE_FILE);
  await writeFile(filename, '', { mode: 0o600 });
  const database = new DatabaseSync(filename);
  database.exec(await readFile(new URL('./fixtures/local-application/workspace-v1.sql', import.meta.url), 'utf8')); database.close();
  const before = await readFile(filename), store = await LocalApplicationStore.open(directory);
  try { assert.equal(store.workspaceId, '00000000-0000-4000-8000-000000000001'); }
  finally { store.close(); }
  assert.deepEqual(await readFile(filename), before);
}));

test('maximum Case bytes and a maximum retained-file batch survive the filesystem transaction without pruning', async () => withWorkspace(async directory => {
  const store = await LocalApplicationStore.open(directory, { create: true }), data = providerFor(store);
  try {
    await data.initialize(FILESYSTEM_COLLECTIONS);
    const { cases } = caseStoreAtCapacity();
    assert.equal(Buffer.byteLength(serializeCaseStore(cases)), MAX_CASE_STORE_BYTES);
    await data.update(CASES_COLLECTION, () => ({ document: cases, result: null }));
    assert.deepEqual(await data.read(CASES_COLLECTION), cases);
    const bytes = new Uint8Array(MAX_SELECTED_FILE_TOTAL_BYTES).fill(83);
    const reference = { digestSha256: `sha256:${sha(bytes)}`, byteLength: bytes.byteLength };
    const record = currentCaseFixture({ attachments: [{ ...reference, id: 'maximum-file', fileName: 'evidence.bin', mediaType: 'application/octet-stream', source: null, observedAt: null, retainedAt: CURRENT_CASE_TIME }] });
    await data.update(CASES_COLLECTION, () => ({ document: [record], result: null }), { files: [{ reference, file: new Blob([bytes]) }] });
    const restored = await data.readFiles(CASES_COLLECTION, [reference]);
    assert.equal(restored.get(reference.digestSha256)?.size, MAX_SELECTED_FILE_TOTAL_BYTES);
    assert.equal(sha(new Uint8Array(await restored.get(reference.digestSha256)!.arrayBuffer())), sha(bytes));
  } finally { await data.close(); }
}));

async function withWorkspace(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'workspace-store-test-'));
  try { await run(directory); } finally { await rm(directory, { recursive: true, force: true }); }
}

function providerFor(store: LocalApplicationStore, onCommit?: (change: LocalDataStorageCommit, bytes: Uint8Array) => void) {
  const adapter: LocalDataStorage = {
    manifests: ids => store.manifests(ids), capture: ids => store.capture(ids), files: (id, keys) => store.files(id, keys),
    async commit(change) {
      try {
        const bytes = encodeLocalApplicationCommit(change, randomUUID());
        const decoded = await decodeLocalApplicationCommit(bytes);
        onCommit?.(change, bytes);
        await store.commit(decoded, decoded.operationId, sha(bytes));
      } catch (cause) {
        if (cause instanceof LocalWorkspaceError) throw new BrowserLocalDataError(cause.code, cause.message);
        throw cause;
      }
    },
    async close() { store.close(); },
  };
  return new BrowserLocalDataProvider({ storageAdapter: adapter });
}

test('filesystem workspace initialisation, complete collection capture and restart preserve the exact saved records', async () => withWorkspace(async directory => {
  const store = await LocalApplicationStore.open(directory, { create: true });
  const identity = store.workspaceId, provider = providerFor(store);
  try {
    await provider.initialize(FILESYSTEM_COLLECTIONS);
    assert.equal((await store.capture(FILESYSTEM_COLLECTIONS.map(definition => definition.id))).length, FILESYSTEM_COLLECTIONS.length);
    const fixture = currentCaseFixture();
    await provider.update(CASES_COLLECTION, () => ({ document: [fixture], result: null }));
    await provider.close();
    const restored = await LocalApplicationStore.open(directory), next = providerFor(restored);
    try {
      assert.equal(restored.workspaceId, identity);
      await next.initialize(FILESYSTEM_COLLECTIONS);
      assert.deepEqual(await next.read(CASES_COLLECTION), [fixture]);
      const file = await lstat(path.join(directory, LOCAL_WORKSPACE_FILE));
      assert.ok(file.isFile());
      assert.equal(file.nlink, 1);
      if (process.platform !== 'win32') assert.equal(file.mode & 0o077, 0);
    } finally { await next.close(); }
  } finally { store.close(); }
}));

test('a missing workspace is not silently created and initialisation never replaces an existing file', async () => withWorkspace(async directory => {
  await assert.rejects(LocalApplicationStore.open(directory), { code: 'LOCAL_DATA_NOT_FOUND', message: /add --init/u });
  if (process.platform !== 'win32') {
    await chmod(directory, 0o755);
    await assert.rejects(LocalApplicationStore.open(directory), { code: 'LOCAL_DATA_NOT_FOUND' }, 'an ordinary folder without a workspace is not a permission problem');
    await chmod(directory, 0o700);
  }
  await assert.rejects(LocalApplicationStore.open(path.join(directory, 'absent', 'workspace'), { create: true }), { code: 'LOCAL_DATA_NOT_FOUND', message: /create that folder first/u });
  await assert.rejects(checkLocalApplicationWorkspace(directory), { code: 'LOCAL_DATA_NOT_FOUND' });
  assert.deepEqual(await readdir(directory), []);
  const store = await LocalApplicationStore.open(directory, { create: true }); store.close();
  const before = await readFile(path.join(directory, LOCAL_WORKSPACE_FILE));
  await assert.rejects(LocalApplicationStore.open(directory, { create: true }), { code: 'LOCAL_DATA_EXISTS', message: /Omit --init/u });
  assert.deepEqual(await readFile(path.join(directory, LOCAL_WORKSPACE_FILE)), before);
}));

test('preflight leaves a supported database and any transaction journal unchanged', async () => withWorkspace(async directory => {
  const store = await LocalApplicationStore.open(directory, { create: true }); store.close();
  const file = path.join(directory, LOCAL_WORKSPACE_FILE);
  const journal = file + '-journal', pending = Buffer.from('pending transaction fixture');
  const before = await readFile(file), mode = (await lstat(file)).mode;
  await checkLocalApplicationWorkspace(directory);
  assert.deepEqual(await readdir(directory), [LOCAL_WORKSPACE_FILE]);
  await writeFile(journal, pending, { mode: 0o600 });
  await assert.rejects(checkLocalApplicationWorkspace(directory), { code: 'LOCAL_DATA_BUSY' });
  assert.deepEqual(await readFile(file), before);
  assert.deepEqual(await readFile(journal), pending);
  assert.equal((await lstat(file)).mode, mode);
}));

test('workspace identity cannot hide trailing bytes behind a NUL', async () => withWorkspace(async directory => {
  const store = await LocalApplicationStore.open(directory, { create: true });
  const id = store.workspaceId; store.close();
  const database = new DatabaseSync(path.join(directory, LOCAL_WORKSPACE_FILE));
  try { database.prepare('UPDATE metadata SET value=?').run(`${id}\0fixture`); }
  finally { database.close(); }
  await assert.rejects(LocalApplicationStore.open(directory), { code: 'LOCAL_DATA_INTEGRITY' });
}));

test('the database and parent folder reject symbolic links and broad filesystem access', async () => withWorkspace(async directory => {
  const selected = path.join(directory, 'selected');
  await symlink(directory, selected, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(LocalApplicationStore.open(selected, { create: true }), { code: 'LOCAL_DATA_INTEGRITY' });
  const store = await LocalApplicationStore.open(directory, { create: true }); store.close();
  const file = path.join(directory, LOCAL_WORKSPACE_FILE);
  if (process.platform === 'win32') {
    // NTFS permissions are not represented by POSIX mode bits.
    const alias = path.join(directory, 'alias');
    await link(file, alias);
    await assert.rejects(LocalApplicationStore.open(directory), { code: 'LOCAL_DATA_INTEGRITY' });
    await assert.rejects(checkLocalApplicationWorkspace(directory), { code: 'LOCAL_DATA_INTEGRITY' });
    await rm(alias);
    await symlink(directory, `${file}-journal`, 'junction');
  } else {
    await chmod(file, 0o644);
    await assert.rejects(LocalApplicationStore.open(directory), { code: 'LOCAL_DATA_PERMISSIONS' });
    await assert.rejects(checkLocalApplicationWorkspace(directory), { code: 'LOCAL_DATA_PERMISSIONS' });
    await chmod(file, 0o600);
    await symlink(file, `${file}-journal`);
  }
  await assert.rejects(LocalApplicationStore.open(directory), { code: 'LOCAL_DATA_INTEGRITY' });
  await assert.rejects(checkLocalApplicationWorkspace(directory), { code: 'LOCAL_DATA_INTEGRITY' });
}));

test('future workspace versions are rejected before write access and preserve every byte', async () => withWorkspace(async directory => {
  const store = await LocalApplicationStore.open(directory, { create: true }); store.close();
  const file = path.join(directory, LOCAL_WORKSPACE_FILE), db = new DatabaseSync(file);
  db.exec('PRAGMA user_version=99'); db.close();
  const before = await readFile(file);
  await assert.rejects(checkLocalApplicationWorkspace(directory), { code: 'LOCAL_DATA_FUTURE_SCHEMA' });
  await assert.rejects(LocalApplicationStore.open(directory), { code: 'LOCAL_DATA_FUTURE_SCHEMA' });
  assert.deepEqual(await readFile(file), before);
}));

test('unexpected tables, triggers and views cannot be opened as a current workspace', async () => {
  for (const sql of [
    'CREATE TABLE extra (value TEXT)',
    'CREATE VIEW substitute AS SELECT * FROM records',
    'CREATE TRIGGER changed AFTER INSERT ON records BEGIN DELETE FROM collections; END',
  ]) await withWorkspace(async directory => {
    const store = await LocalApplicationStore.open(directory, { create: true }); store.close();
    const db = new DatabaseSync(path.join(directory, LOCAL_WORKSPACE_FILE)); db.exec(sql); db.close();
    await assert.rejects(LocalApplicationStore.open(directory), { code: 'LOCAL_DATA_INTEGRITY' });
  });
});

test('separate instances preserve concurrent Case changes through the existing revision retry', async () => withWorkspace(async directory => {
  const first = await LocalApplicationStore.open(directory, { create: true }), second = await LocalApplicationStore.open(directory);
  const a = providerFor(first), b = providerFor(second);
  try {
    await a.initialize(FILESYSTEM_COLLECTIONS); await b.initialize(FILESYSTEM_COLLECTIONS);
    let resume!: () => void, reached!: () => void;
    const paused = new Promise<void>(resolve => { resume = resolve; }), ready = new Promise<void>(resolve => { reached = resolve; });
    let calls = 0;
    const saving = a.update(CASES_COLLECTION, async current => {
      if (++calls === 1) { reached(); await paused; }
      return { document: [...current, currentCaseFixture({ id: 'first' })], result: null };
    });
    await ready;
    await b.update(CASES_COLLECTION, current => ({ document: [...current, currentCaseFixture({ id: 'second' })], result: null }));
    resume(); await saving;
    assert.equal(calls, 2);
    assert.deepEqual((await a.read(CASES_COLLECTION)).map(record => record.id), ['second', 'first']);
  } finally { await a.close(); await b.close(); }
}));

test('replaying a confirmed transaction is idempotent and changing its content under the same operation ID is rejected', async () => withWorkspace(async directory => {
  const store = await LocalApplicationStore.open(directory, { create: true });
  let packet: Uint8Array | undefined;
  const provider = providerFor(store, (_change, bytes) => { packet = bytes; });
  try {
    await provider.initialize(FILESYSTEM_COLLECTIONS);
    const receipt = parseLookupCollectionReceipt(JSON.parse(await readFile(new URL('./fixtures/cli-lookup-v3.json', import.meta.url), 'utf8')).collectionReceipt)!;
    const record = createCase({domain: 'example.test', evidence: {registrar: 'Example registrar', scanDepth: 'deep', collectionReceipt: receipt},
      evidencePin: {label: 'Selected registrar', value: 'Example registrar', checkpointId: 'retained-checkpoint', collectionDepth: 'deep', observedAt: CURRENT_CASE_TIME},
      checkpointCollectionReceipts: [{checkpointId: 'retained-checkpoint', collectionReceipt: receipt}],
    }, CURRENT_CASE_TIME);
    await provider.update(CASES_COLLECTION, () => ({ document: [record], result: null }));
    const bytes = packet!, decoded = await decodeLocalApplicationCommit(bytes);
    await store.commit(decoded, decoded.operationId, sha(bytes));
    assert.equal(await store.receipt(decoded.operationId), sha(bytes));
    assert.equal((await store.manifests(['cases']))[0]?.revision, 2);
    assert.deepEqual(await provider.read(CASES_COLLECTION), [record]);
    await assert.rejects(store.commit(decoded, decoded.operationId, 'a'.repeat(64)), { code: 'LOCAL_DATA_INTEGRITY' });
    const database = new DatabaseSync(path.join(directory, LOCAL_WORKSPACE_FILE));
    try { database.prepare('UPDATE receipts SET digest=? WHERE id=?').run('a'.repeat(4_096), decoded.operationId); }
    finally { database.close(); }
    await assert.rejects(store.receipt(decoded.operationId), { code: 'LOCAL_DATA_INTEGRITY' });
    await assert.rejects(store.commit(decoded, decoded.operationId, sha(bytes)), { code: 'LOCAL_DATA_INTEGRITY' });
    assert.equal((await store.manifests(['cases']))[0]?.revision, 2);
  } finally { await provider.close(); }
}));

test('collection dependencies and retained files are atomic, content verified and repairable', async () => withWorkspace(async directory => {
  const store = await LocalApplicationStore.open(directory, { create: true });
  let packet!: Uint8Array;
  const provider = providerFor(store, (_change, bytes) => { packet = bytes; });
  const bytes = new TextEncoder().encode('original fixture'), reference = { digestSha256: `sha256:${sha(bytes)}`, byteLength: bytes.byteLength };
  const attachment = { ...reference, id: 'attachment', fileName: 'evidence.txt', mediaType: 'application/octet-stream' as const, source: null, observedAt: null, retainedAt: CURRENT_CASE_TIME };
  const fixture = currentCaseFixture({ attachments: [attachment] });
  try {
    await provider.initialize(FILESYSTEM_COLLECTIONS);
    await provider.updateMany([CASES_COLLECTION, CASE_DRAFTS_COLLECTION], current => ({
      documents: new Map([[CASES_COLLECTION.id, [fixture]], [CASE_DRAFTS_COLLECTION.id, current.get(CASE_DRAFTS_COLLECTION.id)]]), result: null,
    }), { files: new Map([['cases', [{ reference, file: new Blob([bytes]) }]]]) });
    assert.equal(await (await provider.readFiles(CASES_COLLECTION, [reference])).get(reference.digestSha256)?.text(), 'original fixture');
    const db = new DatabaseSync(path.join(directory, LOCAL_WORKSPACE_FILE));
    db.prepare('UPDATE files SET content=?').run(new Uint8Array(bytes.length)); db.close();
    await assert.rejects(provider.readFiles(CASES_COLLECTION, [reference]), { code: 'LOCAL_DATA_BINARY_INTEGRITY' });
    await provider.update(CASES_COLLECTION, document => ({ document, result: null }), { files: [{ reference, file: new Blob([bytes]) }] });
    assert.equal(await (await provider.readFiles(CASES_COLLECTION, [reference])).get(reference.digestSha256)?.text(), 'original fixture');
    const unattached = new TextEncoder().encode('separate recovery bytes'), unattachedKey = `sha256:${sha(unattached)}`;
    const database = new DatabaseSync(path.join(directory, LOCAL_WORKSPACE_FILE));
    try { database.prepare('INSERT INTO files VALUES (?,?)').run(unattachedKey, unattached); }
    finally { database.close(); }
    await provider.update(CASES_COLLECTION, () => ({ document: [], result: null }));
    assert.deepEqual(await store.files('cases', [reference.digestSha256]), [undefined]);
    assert.deepEqual(new Uint8Array((await store.files('cases', [unattachedKey]))[0]!.payload), unattached);

    const removal = await decodeLocalApplicationCommit(packet);
    await store.commit(removal, removal.operationId, sha(packet));
    const [current] = await store.capture(['cases']);
    assert.ok(current);
    const forged = { ...removal, expected: new Map([['cases', current.manifest]]),
      collections: [{ ...current, manifest: { ...current.manifest, revision: current.manifest.revision + 1 } }],
      binaries: [{ collection: 'cases', writes: [], remove: [unattachedKey] }] };
    await assert.rejects(store.commit(forged, randomUUID(), '0'.repeat(64)), { code: 'LOCAL_DATA_INTEGRITY' });
    assert.deepEqual(await store.capture(['cases']), [current]);
    assert.deepEqual(new Uint8Array((await store.files('cases', [unattachedKey]))[0]!.payload), unattached);
  } finally { await provider.close(); }
}));

test('checksum-valid but unreadable Cases cannot replace saved records or remove their originals', async () => withWorkspace(async directory => {
  const store = await LocalApplicationStore.open(directory, { create: true }), provider = providerFor(store);
  const bytes = new TextEncoder().encode('retained original fixture');
  const reference = { digestSha256: `sha256:${sha(bytes)}`, byteLength: bytes.length };
  const original = currentCaseFixture({ attachments: [{ ...reference, id: 'original', fileName: 'original.bin', mediaType: 'application/octet-stream',
    source: null, observedAt: null, retainedAt: CURRENT_CASE_TIME }] });
  try {
    await provider.initialize(FILESYSTEM_COLLECTIONS);
    await provider.update(CASES_COLLECTION, () => ({ document: [original], result: null }), { files: [{ reference, file: new Blob([bytes]) }] });
    const [current] = await store.capture(['cases']);
    assert.ok(current?.records[0]);
    const saved = current.records[0];
    for (const value of [null, { ...original, attachments: [], domain: 'case.123' },
      { ...original, attachments: [], evidenceHistory: [{ observedAt: CURRENT_CASE_TIME }] }]) {
      const payload = JSON.stringify({ id: saved.lookupKey, value });
      const records = [{ ...saved, payload, payloadBytes: Buffer.byteLength(payload) }];
      const manifest = { ...current.manifest, revision: current.manifest.revision + 1,
        digest: createHash('sha256').update(localDataRecordContent(records)).digest('base64url') };
      await assert.rejects(store.commit({ collections: [{ manifest, records }], expected: new Map([['cases', current.manifest]]),
        binaries: [{ collection: 'cases', writes: [], remove: [reference.digestSha256] }], createEmpty: new Set() }, randomUUID(), '0'.repeat(64)), TypeError);
    }
    assert.deepEqual(await store.capture(['cases']), [current]);
    assert.deepEqual(new Uint8Array((await store.files('cases', [reference.digestSha256]))[0]!.payload), bytes);
  } finally { await provider.close(); }
}));

test('locked database writes fail without losing saved data and can be deliberately retried', async () => withWorkspace(async directory => {
  const store = await LocalApplicationStore.open(directory, { create: true }), provider = providerFor(store);
  await provider.initialize(FILESYSTEM_COLLECTIONS);
  const lock = new DatabaseSync(path.join(directory, LOCAL_WORKSPACE_FILE));
  try {
    lock.exec('BEGIN IMMEDIATE');
    await assert.rejects(provider.update(CASES_COLLECTION, () => ({ document: [currentCaseFixture()], result: null })), { code: 'LOCAL_DATA_CONFLICT' });
    lock.exec('ROLLBACK');
    assert.deepEqual(await provider.read(CASES_COLLECTION), []);
    await provider.update(CASES_COLLECTION, () => ({ document: [currentCaseFixture()], result: null }));
    assert.equal((await provider.read(CASES_COLLECTION)).length, 1);
  } finally { lock.close(); await provider.close(); }
}));

test('untrusted transaction structure, future versions, CRC failures and extra files are rejected', async () => withWorkspace(async directory => {
  const store = await LocalApplicationStore.open(directory, { create: true }); let packet!: Uint8Array;
  const provider = providerFor(store, (_change, bytes) => { packet = bytes; });
  try {
    await provider.initialize(FILESYSTEM_COLLECTIONS);
    const files = unzipSync(packet), raw = JSON.parse(new TextDecoder().decode(files['transaction.json']!));
    for (const change of [
      { version: 99 }, { operationId: '../workspace' }, { extra: 'unsupported' },
      { expected: [...raw.expected, raw.expected[0]] },
      { collections: [...raw.collections, raw.collections[0]] },
    ]) {
      const changed = { ...files, 'transaction.json': new TextEncoder().encode(JSON.stringify({ ...raw, ...change })) };
      await assert.rejects(decodeLocalApplicationCommit(zipSync(changed, { level: 0 })));
    }
    await assert.rejects(decodeLocalApplicationCommit(zipSync({ ...files, '../outside': new Uint8Array([1]) }, { level: 0 })));
    await assert.rejects(decodeLocalApplicationCommit(zipSync({ ...files, 'files/1': new Uint8Array([1]) }, { level: 0 })));
    await assert.rejects(decodeLocalApplicationCommit(zipSync(files, { level: 6 })));
    const corrupt = packet.slice(); corrupt[50] = corrupt[50]! ^ 1;
    await assert.rejects(decodeLocalApplicationCommit(corrupt));
    assert.ok(packet.byteLength < LOCAL_APPLICATION_MAX_TRANSFER_BYTES);
    assert.deepEqual(await provider.read(CASES_COLLECTION), []);
  } finally { await provider.close(); }
}));

test('missing collection metadata does not overwrite orphaned records', async () => withWorkspace(async directory => {
  const store = await LocalApplicationStore.open(directory, { create: true }), provider = providerFor(store);
  await provider.initialize(FILESYSTEM_COLLECTIONS);
  await provider.update(CASES_COLLECTION, () => ({ document: [currentCaseFixture()], result: null }));
  await provider.close();
  const db = new DatabaseSync(path.join(directory, LOCAL_WORKSPACE_FILE), { enableForeignKeyConstraints: false });
  db.prepare('DELETE FROM collections WHERE id=?').run('cases'); db.close();
  const reopened = await LocalApplicationStore.open(directory), replacement = providerFor(reopened);
  try { await assert.rejects(replacement.initialize(FILESYSTEM_COLLECTIONS), { code: 'LOCAL_DATA_INTEGRITY' }); }
  finally { await replacement.close(); }
}));

test('an open database cannot be silently replaced before a later write', async () => withWorkspace(async directory => {
  const store = await LocalApplicationStore.open(directory, { create: true }), provider = providerFor(store);
  try {
    await provider.initialize(FILESYSTEM_COLLECTIONS);
    const filename = path.join(directory, LOCAL_WORKSPACE_FILE), retained = await readFile(filename);
    if (process.platform === 'win32') {
      await assert.rejects(rm(filename), { code: 'EBUSY' });
      assert.deepEqual(await readFile(filename), retained);
      assert.deepEqual(await provider.read(CASES_COLLECTION), []);
      return;
    }
    await rm(filename); await writeFile(filename, retained, { mode: 0o600 });
    await assert.rejects(provider.update(CASES_COLLECTION, () => ({ document: [currentCaseFixture()], result: null })), { code: 'LOCAL_DATA_COMMIT_UNKNOWN' });
  } finally { await provider.close(); }
}));

test('a contents check verifies saved collections and originals without changing the workspace', async () => withWorkspace(async directory => {
  const store = await LocalApplicationStore.open(directory, { create: true }), provider = providerFor(store);
  const bytes = new TextEncoder().encode('original fixture'), reference = { digestSha256: `sha256:${sha(bytes)}`, byteLength: bytes.byteLength };
  const item = currentCaseFixture({ attachments: [{ ...reference, id: 'attachment', fileName: 'evidence.txt', mediaType: 'application/octet-stream',
    source: null, observedAt: null, retainedAt: CURRENT_CASE_TIME }] });
  try {
    await provider.initialize(FILESYSTEM_COLLECTIONS);
    await provider.update(CASES_COLLECTION, () => ({ document: [item], result: null }), { files: [{ reference, file: new Blob([bytes]) }] });
  } finally { await provider.close(); }
  const file = path.join(directory, LOCAL_WORKSPACE_FILE), before = await readFile(file);
  const cases = (await checkLocalApplicationContents(directory)).find(({ label }) => label === 'Cases');
  assert.deepEqual(cases && { ...cases, files: { ...cases.files } }, { id: 'cases', label: 'Cases', records: 1,
    savedVersion: CASES_COLLECTION.schemaVersion, currentVersion: CASES_COLLECTION.schemaVersion, files: { checked: 1, missing: 0 } });
  assert.deepEqual(await readFile(file), before);
  assert.deepEqual(await readdir(directory), [LOCAL_WORKSPACE_FILE]);

  const alter = async (sql: string) => {
    const database = new DatabaseSync(file);
    try { database.exec(sql); } finally { database.close(); }
  };
  // An original can be absent after a portable restore. Report it; the Case still opens.
  await alter('DELETE FROM files');
  assert.deepEqual((await checkLocalApplicationContents(directory)).find(({ label }) => label === 'Cases')?.files, { checked: 0, missing: 1 });
  await writeFile(file, before);
  await alter("UPDATE files SET content=zeroblob(length(content))");
  await assert.rejects(checkLocalApplicationContents(directory), { code: 'LOCAL_DATA_INTEGRITY', message: /^Cases: this collection could not be verified/u });
  await writeFile(file, before);
  await alter("UPDATE records SET payload=replace(payload,'evidence.txt','altered.txt') WHERE collection='cases'");
  await assert.rejects(checkLocalApplicationContents(directory), { code: 'LOCAL_DATA_INTEGRITY', message: /^Cases: this collection could not be verified/u });
}));

test('a contents check finds records and files that lost their collection, through the command as well', async () => withWorkspace(async directory => {
  const store = await LocalApplicationStore.open(directory, { create: true }), provider = providerFor(store);
  const bytes = new TextEncoder().encode('original fixture'), reference = { digestSha256: `sha256:${sha(bytes)}`, byteLength: bytes.byteLength };
  const item = currentCaseFixture({ attachments: [{ ...reference, id: 'attachment', fileName: 'evidence.txt', mediaType: 'application/octet-stream',
    source: null, observedAt: null, retainedAt: CURRENT_CASE_TIME }] });
  try {
    await provider.initialize(FILESYSTEM_COLLECTIONS);
    await provider.update(CASES_COLLECTION, () => ({ document: [item], result: null }), { files: [{ reference, file: new Blob([bytes]) }] });
  } finally { await provider.close(); }
  const file = path.join(directory, LOCAL_WORKSPACE_FILE), sound = await readFile(file);
  const alter = async (sql: string) => {
    await writeFile(file, sound);
    const database = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    try { database.exec(sql); } finally { database.close(); }
  };
  const command = () => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', new URL('../tools/browser-server-egress-guard.mts', import.meta.url).href,
      fileURLToPath(new URL('../packages/local-application/bin/whoisleuth-local.mts', import.meta.url)), '--workspace', directory, '--check-contents'], { encoding: 'utf8', timeout: 30_000 });
    return { status, stdout, stderr };
  };
  const rejects = async (sql: string, code: string, message: RegExp) => {
    await alter(sql);
    const before = await readFile(file);
    await assert.rejects(checkLocalApplicationContents(directory), { code, message });
    const result = command();
    assert.deepEqual([result.status, result.stdout], [2, '']);
    assert.match(result.stderr, message.source.startsWith('^') ? new RegExp(message.source.slice(1), 'u') : message);
    for (const secret of [directory, 'evidence.txt', item.domain, reference.digestSha256]) assert.equal(result.stderr.includes(secret), false);
    assert.deepEqual(await readFile(file), before, 'the check wrote nothing');
    assert.deepEqual(await readdir(directory), [LOCAL_WORKSPACE_FILE]);
  };
  await rejects("DELETE FROM collections WHERE id='cases'", 'LOCAL_DATA_INTEGRITY', /^Cases: this collection could not be verified/u);
  await rejects("DELETE FROM collections WHERE id='cases'; DELETE FROM records WHERE collection='cases'", 'LOCAL_DATA_INTEGRITY', /^Cases: this collection could not be verified/u);
  await rejects(`UPDATE collections SET manifest=replace(manifest,'"legacyKey":"${CASES_COLLECTION.legacyKey}"','"legacyKey":"another-key"') WHERE id='cases'`,
    'LOCAL_DATA_INTEGRITY', /^Cases: this collection could not be verified/u);
  await rejects("INSERT INTO records VALUES ('unlisted','key',0,'{}',2)", 'LOCAL_DATA_INTEGRITY', /records that belong to no saved collection/u);
  await rejects("INSERT INTO collections VALUES ('unlisted','{}')", 'LOCAL_DATA_FUTURE_SCHEMA', /collection that this version does not recognise/u);
  // A collection that was never saved and an original that is not here are both ordinary.
  await alter("DELETE FROM collections WHERE id='watchlists'; DELETE FROM records WHERE collection='watchlists'; DELETE FROM files");
  const found = await checkLocalApplicationContents(directory);
  assert.equal(found.some(({ label }) => label === 'Watchlists'), false);
  assert.deepEqual(found.find(({ label }) => label === 'Cases')?.files, { checked: 0, missing: 1 });
  const passed = command();
  assert.deepEqual([passed.status, passed.stderr], [0, '']);
  assert.match(passed.stdout, /contents check passed.*\n(?:.*\n)*Cases: 1 record, 0 of 1 original files/u);
  // The Case still opens in 2.14, which would refuse the empty collection that opening adds.
  assert.deepEqual([localApplicationOpening(found).reviewed, localApplicationOpening(found).added.map(({ id }) => id)], [true, ['watchlists']]);
  assert.match(passed.stdout, /Watchlists: not saved yet.*\n.*review first.*\n.*2\.14.*\n.*copy the whole workspace folder/u);
  await writeFile(file, sound);
  assert.doesNotMatch(command().stdout, /review first|convert/u);
}));

type SavedRecords = readonly Readonly<{ id: string; value: unknown }>[];

/** Leave a collection as another writer could have: any records, with a digest that matches them, and any other metadata. */
function replaceCollection(directory: string, collection: string, records: SavedRecords | null, change: Partial<LocalDataManifest>) {
  const database = new DatabaseSync(path.join(directory, LOCAL_WORKSPACE_FILE));
  try {
    const manifest = JSON.parse(String(database.prepare('SELECT manifest FROM collections WHERE id=?').get(collection)!.manifest)) as LocalDataManifest;
    let content: Partial<LocalDataManifest> = {};
    if (records) {
      const stored = records.map((item, ordinal) => {
        const payload = JSON.stringify(item);
        return { key: [collection, item.id] as [string, string], collection, lookupKey: item.id, ordinal, codec: 'json-v1', payload, payloadBytes: Buffer.byteLength(payload) };
      });
      database.prepare('DELETE FROM records WHERE collection=?').run(collection);
      const insert = database.prepare('INSERT INTO records VALUES (?,?,?,?,?)');
      for (const item of stored) insert.run(collection, item.lookupKey, item.ordinal, item.payload, item.payloadBytes);
      content = { recordCount: stored.length, digest: createHash('sha256').update(localDataRecordContent(stored)).digest('base64url') };
    }
    database.prepare('UPDATE collections SET manifest=? WHERE id=?').run(JSON.stringify({ ...manifest, ...content, ...change }), collection);
  } finally { database.close(); }
}

/** What the application does with one collection: null once it is open, or the reason that it is not. */
/** The failure of opening a workspace, once an older format was reviewed. `reviewed` says whether it was. */
async function openingProblem(directory: string, collection: string, reviewed?: () => void): Promise<string | null> {
  const provider = providerFor(await LocalApplicationStore.open(directory));
  const definitions: readonly AnyLocalDataCollectionDefinition[] = FILESYSTEM_COLLECTIONS;
  try {
    await provider.initialize(definitions).catch((cause: unknown) => {
      if (!reviewed || !(cause instanceof BrowserLocalDataUpgradeError)) throw cause;
      reviewed();
      return provider.initialize(definitions, { reviewedUpgrade: cause.review.identity });
    });
    await provider.readMany(definitions.filter(({ id }) => id === collection));
    return null;
  } catch (cause) { return cause instanceof BrowserLocalDataError ? cause.code : String(cause); }
  finally { await provider.close(); }
}

test('a contents check refuses the same saved metadata and records that the application cannot open', async () => withWorkspace(async directory => {
  const provider = providerFor(await LocalApplicationStore.open(directory, { create: true }));
  try {
    await provider.initialize(FILESYSTEM_COLLECTIONS);
    await provider.update(CASES_COLLECTION, () => ({ document: [currentCaseFixture()], result: null }));
  } finally { await provider.close(); }
  const file = path.join(directory, LOCAL_WORKSPACE_FILE), sound = await readFile(file);
  assert.equal(await openingProblem(directory, 'cases'), null);
  assert.equal((await checkLocalApplicationContents(directory)).length, FILESYSTEM_COLLECTIONS.length);
  await writeFile(file, sound);
  const size = async (id: string) => {
    const store = await LocalApplicationStore.open(directory);
    try { return (await store.manifests([id]))[0]!.serializedBytes; } finally { store.close(); }
  };
  const caseBytes = await size('cases'), watchlistBytes = await size('watchlists');
  const alterations: readonly (readonly [collection: string, label: string, records: SavedRecords | null, change: Partial<LocalDataManifest>])[] = [
    ['cases', 'Cases', null, { serializedBytes: caseBytes + 1 }],
    ['cases', 'Cases', null, { serializedBytes: caseBytes - 1 }],
    ['cases', 'Cases', null, { legacyKey: 'another-key' }],
    ['watchlists', 'Watchlists', null, { serializedBytes: watchlistBytes + 1 }],
    // The digest matches these records. The first cannot be read, and the second would be left out of the opened document.
    ['case_drafts', CASE_DRAFTS_COLLECTION.label, [{ id: 'draft', value: {} }], {}],
    ['watchlists', WATCHLISTS_COLLECTION.label, [{ id: 'Fixture', value: 'not a watchlist' }], { serializedBytes: watchlistBytes + 40 }],
    ['shortlist', SHORTLIST_COLLECTION.label, [{ id: 'example.invalid ', value: { domain: 'example.invalid' } }], {}],
  ];
  for (const [collection, label, records, change] of alterations) {
    await writeFile(file, sound);
    replaceCollection(directory, collection, records, change);
    const altered = await readFile(file);
    await assert.rejects(checkLocalApplicationContents(directory), (cause: unknown) => cause instanceof LocalWorkspaceError
      && cause.code === 'LOCAL_DATA_INTEGRITY' && cause.message.startsWith(`${label}: this collection could not be verified`), `${collection} ${JSON.stringify(change)}`);
    assert.deepEqual(await readFile(file), altered, 'the check wrote nothing');
    assert.equal(await openingProblem(directory, collection), 'LOCAL_DATA_INTEGRITY', `${collection} ${JSON.stringify(change)}`);
  }
}));

test('a contents check compares each original with the length that its Case records, apart from a missing one', async () => withWorkspace(async directory => {
  const provider = providerFor(await LocalApplicationStore.open(directory, { create: true }));
  const bytes = new TextEncoder().encode('original fixture'), reference = { digestSha256: `sha256:${sha(bytes)}`, byteLength: bytes.byteLength };
  const attached = (byteLength: number) => currentCaseFixture({ attachments: [{ ...reference, byteLength, id: 'attachment', fileName: 'evidence.txt',
    mediaType: 'application/octet-stream', source: null, observedAt: null, retainedAt: CURRENT_CASE_TIME }] });
  try {
    await provider.initialize(FILESYSTEM_COLLECTIONS);
    await provider.update(CASES_COLLECTION, () => ({ document: [attached(bytes.byteLength)], result: null }), { files: [{ reference, file: new Blob([bytes]) }] });
  } finally { await provider.close(); }
  const files = async () => (await checkLocalApplicationContents(directory)).find(({ label }) => label === 'Cases')?.files;
  assert.deepEqual(await files(), { checked: 1, missing: 0 });
  for (const length of [bytes.byteLength + 1, bytes.byteLength - 1]) {
    const item = attached(length);
    replaceCollection(directory, 'cases', [{ id: item.id, value: item }], { serializedBytes: Buffer.byteLength(serializeCaseStore([item])) });
    assert.equal(await openingProblem(directory, 'cases'), null, 'only the original differs');
    await assert.rejects(files(), { code: 'LOCAL_DATA_INTEGRITY', message: /^Cases: an original file does not have the length that its Case records/u });
  }
  const database = new DatabaseSync(path.join(directory, LOCAL_WORKSPACE_FILE));
  try { database.exec('DELETE FROM files'); } finally { database.close(); }
  assert.deepEqual(await files(), { checked: 0, missing: 1 });
}));

test('a contents check accepts every earlier format that the application still opens, without migrating it', async () => withWorkspace(async directory => {
  const provider = providerFor(await LocalApplicationStore.open(directory, { create: true }));
  try { await provider.initialize(FILESYSTEM_COLLECTIONS); } finally { await provider.close(); }
  const file = path.join(directory, LOCAL_WORKSPACE_FILE), empty = await readFile(file);
  const fixture = async (name: string) => JSON.parse(await readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
  const identified = (items: readonly { id: string }[]): SavedRecords => items.map(value => ({ id: value.id, value }));
  const earlier: [collection: string, version: number, records: SavedRecords][] = [];
  for (let version = 12; version < CASES_COLLECTION.schemaVersion; version++) {
    earlier.push(['cases', version, identified((await fixture(`case-lifecycle/browser-case-v${version}.json`)).cases)]);
  }
  const populated = (await fixture('workspace-populated-v5-public.json')).sections, sourced = (await fixture('workspace-source-provenance-v8-public.json')).sections;
  const baseline = (await fixture('workspace-html-baseline-v8-public.json')).sections;
  earlier.push(['brand_profiles', populated.brandProfiles.version, identified(populated.brandProfiles.profiles)],
    ['relationship_observations', sourced.relationshipObservations.version, identified(sourced.relationshipObservations.observations)],
    ['bulk_sessions', sourced.bulkSessions.version, identified(sourced.bulkSessions.sessions)],
    ['website_snapshots', baseline.websiteSnapshots.version, identified(baseline.websiteSnapshots.snapshots)],
    ['watchlists', 2, []], ['analyst_review_state', 1, []]);
  for (const [collection, version, records] of earlier) {
    await writeFile(file, empty);
    // The recorded size is what the earlier writer measured, which the current writer cannot repeat.
    replaceCollection(directory, collection, records, { schemaVersion: version, serializedBytes: 1 });
    const saved = await readFile(file), definition = FILESYSTEM_COLLECTIONS.find(({ id }) => id === collection)!;
    const contents = await checkLocalApplicationContents(directory), found = contents.find(({ label }) => label === definition.label);
    assert.deepEqual([found?.records, found?.savedVersion, found?.currentVersion], [records.length, version, definition.schemaVersion], `${collection} ${version}`);
    assert.deepEqual(await readFile(file), saved, 'the check migrated nothing');
    // The check says what opening it does: an older format is reviewed first, unless the workspace holds no record.
    let reviews = 0;
    assert.equal(await openingProblem(directory, collection, () => { reviews++; }), null, `${collection} ${version}`);
    const opening = localApplicationOpening(contents);
    assert.deepEqual([opening.reviewed, opening.converts, reviews], [records.length > 0, true, records.length ? 1 : 0], `${collection} ${version}`);
    // The same records under a version that no reader supports.
    replaceCollection(directory, collection, records, { schemaVersion: definition.schemaVersion + 1 });
    await assert.rejects(checkLocalApplicationContents(directory), { code: 'LOCAL_DATA_FUTURE_SCHEMA' });
  }
}));

test('a damaged database fails the contents check, and opening it says what to do, without rewriting it', async () => withWorkspace(async directory => {
  const store = await LocalApplicationStore.open(directory, { create: true }), provider = providerFor(store);
  try {
    await provider.initialize(FILESYSTEM_COLLECTIONS);
    await provider.update(CASES_COLLECTION, () => ({ document: [currentCaseFixture()], result: null }));
  } finally { await provider.close(); }
  const file = path.join(directory, LOCAL_WORKSPACE_FILE), sound = await readFile(file);
  // The header page stays intact, so only a check of the contents can notice this.
  const damaged = Buffer.from(sound); damaged.fill(0xff, 4_096);
  await writeFile(file, damaged);
  await checkLocalApplicationWorkspace(directory);
  await assert.rejects(checkLocalApplicationContents(directory), { code: 'LOCAL_DATA_DAMAGED', message: /recovery copy/u });
  assert.deepEqual(await readFile(file), damaged);
  // A damaged first page stops the application from opening it at all.
  const unreadable = Buffer.from(sound); unreadable.fill(0xff, 100, 4_096);
  await writeFile(file, unreadable);
  await assert.rejects(LocalApplicationStore.open(directory), { code: 'LOCAL_DATA_DAMAGED', message: /Keep this folder as it is/u });
  assert.deepEqual(await readFile(file), unreadable);
}));

test('a newer Watchlist section stays closed on its own, and the contents check still verifies everything else', async () => withWorkspace(async directory => {
  const file = path.join(directory, LOCAL_WORKSPACE_FILE), rows = frozenRows(PLAIN, { newer: true });
  writeFrozenDatabase(file, rows);
  await chmod(file, 0o600);
  const before = await readFile(file);
  for (let opening = 0; opening < 2; opening++) {
    const provider = providerFor(await LocalApplicationStore.open(directory));
    try {
      const { readOnly } = await provider.initialize(FILESYSTEM_COLLECTIONS);
      assert.deepEqual([readOnly?.newer.map(({ id, records, savedVersion }) => [id, records, savedVersion]), readOnly?.absent], [[['watchlists', 2, 99]], []]);
      assert.equal((await provider.read(CASES_COLLECTION))[0]?.domain, 'response-history.example');
      await assert.rejects(provider.read(WATCHLISTS_COLLECTION), { code: 'LOCAL_DATA_FUTURE_SCHEMA' });
      await assert.rejects(provider.update(SHORTLIST_COLLECTION, document => ({ document, result: null })), { code: 'LOCAL_DATA_READ_ONLY' });
    } finally { await provider.close(); }
  }
  await assert.rejects(checkLocalApplicationContents(directory), (cause: unknown) => cause instanceof LocalWorkspaceError && cause.code === 'LOCAL_DATA_FUTURE_SCHEMA'
    && /^Watchlists: .*newer application.*Every other saved collection was verified.*read-only/su.test(cause.message) && cause.message.length < 500);
  assert.deepEqual(await readFile(file), before);

  // Damage elsewhere is reported as damage, not as a newer format.
  const database = new DatabaseSync(file);
  try { database.prepare("DELETE FROM records WHERE collection='cases'").run(); } finally { database.close(); }
  await assert.rejects(checkLocalApplicationContents(directory), { code: 'LOCAL_DATA_INTEGRITY', message: /^Cases: /u });
  const damaged = providerFor(await LocalApplicationStore.open(directory));
  try { await assert.rejects(damaged.initialize(FILESYSTEM_COLLECTIONS), { code: 'LOCAL_DATA_INTEGRITY' }); } finally { await damaged.close(); }
}));

test('a collection saved by a newer application is named and left unchanged', async () => withWorkspace(async directory => {
  const store = await LocalApplicationStore.open(directory, { create: true }), provider = providerFor(store);
  try { await provider.initialize(FILESYSTEM_COLLECTIONS); } finally { await provider.close(); }
  const file = path.join(directory, LOCAL_WORKSPACE_FILE), database = new DatabaseSync(file);
  try { database.prepare("UPDATE collections SET manifest=json_set(manifest,'$.schemaVersion',?) WHERE id='watchlists'").run(99); }
  finally { database.close(); }
  const before = await readFile(file);
  await assert.rejects(checkLocalApplicationContents(directory), { code: 'LOCAL_DATA_FUTURE_SCHEMA', message: /^Watchlists: this collection was saved by a newer application/u });
  const reopened = await LocalApplicationStore.open(directory);
  try { await assert.rejects(reopened.capture(['watchlists']), { code: 'LOCAL_DATA_FUTURE_SCHEMA', message: /newer application/u }); }
  finally { reopened.close(); }
  assert.deepEqual(await readFile(file), before);
}));
