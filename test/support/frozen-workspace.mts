import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { LocalDataCapture, LocalDataManifest, LocalDataStoredRecord } from '../../packages/workspace/local-data-storage.mts';

type FrozenCollection = Readonly<{ manifest: LocalDataManifest; records: readonly (readonly [key: string, payload: string, bytes: number])[] }>;
export type FrozenWorkspace = Readonly<{ collections: readonly FrozenCollection[]; older: readonly FrozenCollection[]; newer: FrozenCollection }>;
type EncryptedWorkspace = FrozenWorkspace & Readonly<{ workspace: Readonly<{ id: string; encryption: Readonly<{ version: 1; salt: string; verifier: string }>; passphrase: string }> }>;

// Browser specs load this file as well, so its paths start at the repository root, where both runners start.
const fixture = (name: string) => readFileSync(resolve(process.cwd(), 'test/fixtures', name), 'utf8');
const read = (name: string): unknown => JSON.parse(fixture(`workspace-newer-section/${name}.json`));
export const PLAIN = read('plain') as FrozenWorkspace;
export const ENCRYPTED = read('encrypted') as EncryptedWorkspace;

const stored = ({ manifest, records }: FrozenCollection): LocalDataCapture => ({ manifest: { ...manifest }, records: records.map(([lookupKey, payload, payloadBytes], ordinal): LocalDataStoredRecord =>
  ({ key: [manifest.collection, lookupKey], collection: manifest.collection, lookupKey, ordinal, codec: manifest.codec, payload, payloadBytes })) });

/** The fixed rows of one workspace, by collection. Nothing here is written or measured by the code that reads it. */
export function frozenRows(source: FrozenWorkspace, { older = [], newer = false }: Readonly<{ older?: readonly string[]; newer?: boolean }> = {}): Map<string, LocalDataCapture> {
  const rows = new Map(source.collections.map(item => [item.manifest.collection, stored(item)]));
  for (const item of source.older) if (older.includes(item.manifest.collection)) rows.set(item.manifest.collection, stored(item));
  if (newer) rows.set('watchlists', stored(source.newer));
  return rows;
}

/** A local application file with the given rows, made with the first published table layout and plain SQL. */
export function writeFrozenDatabase(filename: string, rows: Map<string, LocalDataCapture>): void {
  const database = new DatabaseSync(filename);
  try {
    database.exec(fixture('local-application/workspace-v1.sql'));
    const collection = database.prepare('INSERT INTO collections VALUES (?,?)'), record = database.prepare('INSERT INTO records VALUES (?,?,?,?,?)');
    for (const [id, { manifest, records }] of rows) {
      if (id === 'evidence_cases') continue; // Only a browser workspace has this collection.
      collection.run(id, JSON.stringify(manifest));
      for (const item of records) record.run(id, item.lookupKey, item.ordinal, String(item.payload), item.payloadBytes);
    }
  } finally { database.close(); }
}
