import type { BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID, NewerFormatScope } from '../contracts/browser-local-collection-manifest.mts';

type CollectionId = keyof typeof BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID;

/**
 * The oldest and newest saved formats that WHOISleuth 2.14 reads. This records a published version, so a new format never
 * changes it. A collection above its newest format makes that version refuse the whole workspace, even without a record.
 */
export const VERSION_2_14_FORMATS = Object.freeze({
  evidence_cases: [1, 1], review_session: [1, 2], case_drafts: [1, 1], case_views: [1, 1], cases: [12, 24], campaigns: [1, 1],
  brand_profiles: [6, 12], watchlists: [2, 7], shortlist: [3, 3], ct_history: [3, 3], detection_rules: [1, 2],
  relationship_observations: [1, 2], bulk_sessions: [4, 8], website_snapshots: [4, 6], investigation_templates: [2, 3],
  bulk_review: [1, 2], analyst_review_state: [1, 2],
} as const satisfies Readonly<Record<CollectionId, readonly [oldest: number, newest: number]>>);

/** One saved collection. The saved version is null for an old browser copy that names none. */
export type SavedCollectionFormat = Readonly<{ id: string; records: number; savedVersion: number | null; currentVersion: number }>;
/** A collection that is not saved yet. Opening the workspace adds it without records, in the current format. */
export type AbsentCollectionFormat = Readonly<{ id: string; currentVersion: number }>;

/** A collection that a newer version saved. It was not read, so the count is only what its metadata states. */
export type NewerCollectionFormat = Readonly<{ id: string; label: string; records: number; savedVersion: number; currentVersion: number }>;

/** This collection stays closed on its own, because a newer version saved it. A collection that states no scope closes the workspace. */
export function isNewerSection({ schemaVersion, newerFormatCloses }: Readonly<{ schemaVersion: number; newerFormatCloses?: NewerFormatScope }>, savedVersion: unknown): boolean {
  return newerFormatCloses === 'section' && Number.isSafeInteger(savedVersion) && Number(savedVersion) > schemaVersion;
}

function formats214(id: string): readonly [oldest: number, newest: number] | null {
  return Object.hasOwn(VERSION_2_14_FORMATS, id) ? VERSION_2_14_FORMATS[id as CollectionId] : null;
}

/** Opening the workspace writes this collection again in the current format. */
export function convertsOnOpening({ savedVersion, currentVersion }: SavedCollectionFormat): boolean {
  return savedVersion === null || savedVersion < currentVersion;
}

/** Adding this empty collection is enough to make 2.14 refuse a workspace that it can open now. */
export function blocks214WhenAdded({ id, currentVersion }: AbsentCollectionFormat): boolean {
  const formats = formats214(id);
  return formats !== null && currentVersion > formats[1];
}

/**
 * Whether a person reviews the opening first. One newer collection affects the whole workspace, so the records can be in any
 * other collection. A workspace without a record has nothing to lose, and opens as before.
 */
export function openingNeedsReview(saved: readonly SavedCollectionFormat[], absent: readonly AbsentCollectionFormat[]): boolean {
  return saved.some(({ records }) => records > 0) && (saved.some(convertsOnOpening) || absent.some(blocks214WhenAdded));
}

/** A collection that 2.14 does not know, or a copy that names no format, is never assumed to be readable. */
export function opensIn214(collections: readonly Readonly<{ id: string; version: number | null }>[]): boolean {
  return collections.every(({ id, version }) => {
    const formats = formats214(id);
    return formats !== null && version !== null && version >= formats[0] && version <= formats[1];
  });
}

/** 2.14 can open the workspace as it is saved, and cannot once this version has opened it. */
export function closesTo214(saved: readonly SavedCollectionFormat[], absent: readonly AbsentCollectionFormat[]): boolean {
  return opensIn214(saved.map(({ id, savedVersion: version }) => ({ id, version })))
    && !opensIn214([...saved, ...absent].map(({ id, currentVersion: version }) => ({ id, version })));
}

/**
 * Whether 2.14 can open a backup of these collections. Watchlists are kept as they are saved, and every other section is
 * written in its current format. Without a saved list, the file holds an empty section in the format of 2.14.
 */
export function backupOpensIn214(saved: readonly SavedCollectionFormat[]): boolean {
  return opensIn214(saved.map(({ id, records, savedVersion, currentVersion }) => ({
    id, version: id !== 'watchlists' ? currentVersion : records ? savedVersion : VERSION_2_14_FORMATS.watchlists[1],
  })));
}
