import assert from 'node:assert/strict';
import { plaintextJsonCodec, prepareLocalDataContent, type BrowserLocalDataCodec, type LocalDataCollectionDefinition } from '../../frontend/src/lib/browser-local-data-content.ts';
import { WATCHLISTS_COLLECTION } from '../../frontend/src/lib/browser-local-data-definitions.ts';

export type SavedLists = Readonly<Record<string, unknown>>;

const SAVED_AT = '2026-07-19T02:00:00.000Z';
const row = { domain: 'saved.example', scanDepth: 'fast', availability: 'registered', registrarName: 'Example Registrar', nameservers: [], createdDate: null, expiryDate: null,
  privacyProtected: null, hasMx: null, hasSpf: null, hasDmarc: null, activityStatus: null, pageTitle: null, faviconHash: null, faviconMatch: null, faviconNearMatch: null,
  hasPasswordField: null, hasExternalPasswordForm: null, phishingLanguageMatch: null, reusesOfficialAssets: null, riskModelVersion: null, riskScore: null, mutationTypes: [] };

/** Two lists exactly as version 2.14.0 saves them, in format 7. */
export const LISTS_7: SavedLists = {
  Review: { updatedAt: SAVED_AT, results: [row], baseline: [row],
    history: [{ checkedAt: SAVED_AT, mode: 'fast', resultCount: 1, conclusiveCount: 0, changeCount: 1, omittedChanges: 0,
      changes: [{ domain: 'saved.example', field: 'registrarName', before: 'Earlier registrar', after: 'Example Registrar', kind: 'field_changed', tone: 'neutral' }] }],
    domainMetadata: [{ domain: 'saved.example', contexts: [{ brandProfileId: null, priority: 'unassigned', reason: '', changedAt: null, reviewDueAt: null }], candidate: null }] },
  Second: { updatedAt: SAVED_AT, results: [], baseline: [], history: [], domainMetadata: [] },
};

/** Writes lists without reading them, as the version that saved this format did. */
const writer = (schemaVersion: number): LocalDataCollectionDefinition<SavedLists> => {
  const { id, label, legacyKey, maximumBytes, maximumRecords } = WATCHLISTS_COLLECTION;
  return { id, label, legacyKey, maximumBytes, maximumRecords, schemaVersion, empty: () => ({}), acceptLegacyRoot: () => true, version: () => schemaVersion,
    normalize: raw => ({ ...(raw as SavedLists) }), serialize: JSON.stringify, split: lists => Object.entries(lists).map(([name, value]) => ({ id: name, value })),
    join: () => assert.fail('These lists are only written.') };
};

/** What a stored Watchlist collection holds in an earlier format, apart from its revision and time. */
export async function earlierWatchlists(lists: SavedLists = LISTS_7, schemaVersion = 7, codec: BrowserLocalDataCodec = plaintextJsonCodec) {
  const { records, serializedBytes, digest } = await prepareLocalDataContent(writer(schemaVersion), lists, codec, { normalized: true });
  return { manifest: { schemaVersion, recordCount: records.length, serializedBytes, digest }, records: [...records] };
}
