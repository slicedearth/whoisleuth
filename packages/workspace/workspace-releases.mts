import type { BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID, WORKSPACE_ARCHIVE_COLLECTIONS } from '../contracts/browser-local-collection-manifest.mts';

type CollectionId = keyof typeof BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID;
type SectionId = typeof WORKSPACE_ARCHIVE_COLLECTIONS[number][0];

/** The oldest and newest format of one kind of data that a release reads. It writes the newest. */
export type FormatRange = readonly [oldest: number, newest: number];

/** What one release does with saved workspaces and with workspace backups. */
export type WorkspaceRelease = Readonly<{
  /** The release as a person knows it, without its patch number. */
  id: string;
  /** Collections as they are saved in a browser or in a workspace folder. */
  collections: Readonly<Record<CollectionId, FormatRange>>;
  /** Collections that stay closed on their own in a newer format, beside a workspace that this release then opens read-only. */
  closesAlone: readonly CollectionId[];
  /** The workspace archive itself, and each of its sections. A section can use another format number than its saved collection. */
  archive: FormatRange;
  sections: Readonly<Record<SectionId, FormatRange>>;
}>;

const COLLECTIONS_2_14 = {
  evidence_cases: [1, 1], review_session: [1, 2], case_drafts: [1, 1], case_views: [1, 1], cases: [12, 24], campaigns: [1, 1],
  brand_profiles: [6, 12], watchlists: [2, 7], shortlist: [3, 3], ct_history: [3, 3], detection_rules: [1, 2],
  relationship_observations: [1, 2], bulk_sessions: [4, 8], website_snapshots: [4, 6], investigation_templates: [2, 3],
  bulk_review: [1, 2], analyst_review_state: [1, 2],
} as const satisfies WorkspaceRelease['collections'];
const SECTIONS_2_14 = {
  cases: [12, 24], campaigns: [1, 1], brandProfiles: [6, 12], watchlists: [2, 7], shortlist: [3, 3], detectionRules: [1, 2],
  relationshipObservations: [1, 2], bulkSessions: [4, 8], websiteSnapshots: [4, 6], investigationTemplates: [2, 3],
  bulkReview: [1, 2], analystReviewState: [1, 1], caseViews: [1, 1],
} as const satisfies WorkspaceRelease['sections'];

/**
 * Published releases, oldest first. An entry records what a release does, so a later format never changes it: a release that
 * reads or writes another format gets its own entry. A release that is not listed, and data that an entry does not name, is
 * never assumed to be compatible.
 */
export const WORKSPACE_RELEASES: readonly WorkspaceRelease[] = Object.freeze([
  // Any newer collection makes 2.14 refuse the whole workspace, even without a record.
  Object.freeze<WorkspaceRelease>({ id: '2.14', collections: COLLECTIONS_2_14, closesAlone: [], archive: [5, 10], sections: SECTIONS_2_14 }),
  Object.freeze<WorkspaceRelease>({
    id: '3.0', collections: { ...COLLECTIONS_2_14, watchlists: [2, 9] }, closesAlone: ['watchlists', 'case_views', 'investigation_templates'],
    archive: [5, 10], sections: { ...SECTIONS_2_14, watchlists: [2, 9] },
  }),
] as const satisfies readonly WorkspaceRelease[]);

/** The entry of a release, or null for one that is not listed. */
export function workspaceRelease(id: unknown): WorkspaceRelease | null {
  return WORKSPACE_RELEASES.find(release => release.id === id) ?? null;
}

/** The formats that an entry names for this data. A name that it does not list, such as an inherited one, has none. */
export function releaseFormats(formats: Readonly<Record<string, FormatRange>>, id: string): FormatRange | null {
  return Object.hasOwn(formats, id) ? formats[id]! : null;
}
