import { ANALYST_REVIEW_STATE_COMPATIBILITY } from '../contracts/analyst-review-state.mts';
import type { NewerFormatScope } from '../contracts/browser-local-collection-manifest.mts';
import { WORKSPACE_ARCHIVE_CASE_SECTION, WORKSPACE_ARCHIVE_VERSION } from '../contracts/case-portability.mts';
import { CASE_VIEWS_COMPATIBILITY } from '../contracts/case-views.mts';
import { WORKSPACE_PORTABILITY_ARCHIVE_SECTION_REFERENCES } from '../contracts/workspace-portability.mts';
import { releaseFormats, WORKSPACE_RELEASES, type WorkspaceRelease } from './workspace-releases.mts';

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

/** Opening the workspace writes this collection again in the current format. */
export function convertsOnOpening({ savedVersion, currentVersion }: SavedCollectionFormat): boolean {
  return savedVersion === null || savedVersion < currentVersion;
}

/**
 * What a release does with a workspace in these formats:
 * - `edit` opens it as it is, and can change it without converting anything.
 * - `convert` opens it, and writes its older collections again in that release's own formats first.
 * - `read` opens it read-only, because a newer version saved a collection that this release can keep closed on its own.
 * - `refused` opens none of it.
 */
export type WorkspaceAccess = 'edit' | 'convert' | 'read' | 'refused';

/** A release or collection that is not listed, or a copy that names no format, is never assumed to be readable. */
export function workspaceAccess(release: WorkspaceRelease | null, collections: readonly Readonly<{ id: string; version: number | null }>[]): WorkspaceAccess {
  if (!release) return 'refused';
  let older = 0, newer = 0;
  for (const { id, version } of collections) {
    const formats = releaseFormats(release.collections, id);
    if (!formats || version === null || !Number.isSafeInteger(version) || version < formats[0]) return 'refused';
    if (version > formats[1]) {
      if (!release.closesAlone.some(item => item === id)) return 'refused';
      newer += 1;
    } else if (version < formats[1]) older += 1;
  }
  // Without any other collection beside the closed ones, there is nothing to open.
  if (newer) return newer < collections.length ? 'read' : 'refused';
  return older ? 'convert' : 'edit';
}

const canEdit = (access: WorkspaceAccess) => access === 'edit' || access === 'convert';
const inCurrentFormats = (collections: readonly AbsentCollectionFormat[]) => collections.map(({ id, currentVersion: version }) => ({ id, version }));

/** Adding this empty collection is enough to stop a published release from editing a workspace that it can edit now. */
export function narrowsWhenAdded(collection: AbsentCollectionFormat): boolean {
  return WORKSPACE_RELEASES.some(release => !canEdit(workspaceAccess(release, inCurrentFormats([collection]))));
}

/**
 * Whether a person reviews the opening first. One newer collection affects the whole workspace, so the records can be in any
 * other collection. A workspace without a record has nothing to lose, and opens as before.
 */
export function openingNeedsReview(saved: readonly SavedCollectionFormat[], absent: readonly AbsentCollectionFormat[]): boolean {
  return saved.some(({ records }) => records > 0) && (saved.some(convertsOnOpening) || absent.some(narrowsWhenAdded));
}

/** The newest published release that could not edit a workspace in these current formats. A way back is described for this one. */
export function releaseLeftBehind(collections: readonly AbsentCollectionFormat[]): WorkspaceRelease | null {
  const current = inCurrentFormats(collections);
  return [...WORKSPACE_RELEASES].reverse().find(release => !canEdit(workspaceAccess(release, current))) ?? null;
}

/**
 * What a release loses once this version has opened the workspace. `closed` and `read` are what remains of a workspace that it
 * can open as it is saved. `kept` takes nothing away. `unknown` is a workspace that it is not known to open now either.
 */
export type WayBack = 'closed' | 'read' | 'kept' | 'unknown';

export function wayBack(release: WorkspaceRelease | null, saved: readonly SavedCollectionFormat[], absent: readonly AbsentCollectionFormat[]): WayBack {
  const before = workspaceAccess(release, saved.map(({ id, savedVersion: version }) => ({ id, version })));
  if (before === 'refused') return 'unknown';
  const after = workspaceAccess(release, inCurrentFormats([...saved, ...absent]));
  return after === 'refused' ? 'closed' : after === 'read' && before !== 'read' ? 'read' : 'kept';
}

/** The format that this version writes for each section of a workspace archive. */
const WRITTEN_SECTIONS: Readonly<Record<string, number>> = Object.freeze({
  cases: WORKSPACE_ARCHIVE_CASE_SECTION.currentVersion,
  ...Object.fromEntries(WORKSPACE_PORTABILITY_ARCHIVE_SECTION_REFERENCES.map(({ sectionId, version }) => [sectionId, version])),
  analystReviewState: ANALYST_REVIEW_STATE_COMPATIBILITY.currentVersion,
  caseViews: CASE_VIEWS_COMPATIBILITY.currentVersion,
});

/**
 * Whether a release can import a backup of these collections. Watchlists are kept as they are saved, and every other section is
 * written in its current format. Without a saved list, the file holds an empty section in the newest format of that release.
 */
export function backupOpensIn(release: WorkspaceRelease | null, saved: readonly SavedCollectionFormat[], written = WRITTEN_SECTIONS): boolean {
  if (!release || WORKSPACE_ARCHIVE_VERSION < release.archive[0] || WORKSPACE_ARCHIVE_VERSION > release.archive[1]
    || saved.some(({ id }) => !releaseFormats(release.collections, id)) || Object.keys(release.sections).some(id => !Object.hasOwn(written, id))) return false;
  const lists = saved.find(({ id }) => id === 'watchlists');
  return Object.entries({ ...written, watchlists: lists?.records ? lists.savedVersion : release.sections.watchlists[1] }).every(([id, version]) => {
    const formats = releaseFormats(release.sections, id);
    return formats !== null && version !== null && version >= formats[0] && version <= formats[1];
  });
}
