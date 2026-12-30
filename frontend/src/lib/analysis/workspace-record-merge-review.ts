import { canonicalArtifactJsonV2 } from '../../../../packages/evidence/artifact-integrity.mts';
import { compareRetainedRecordFields } from '../../../../packages/evidence/retained-record-comparison.mts';
import { normalizeBrandProfileStore, type BrandProfile } from '../../../../packages/workspace/brand-profile-model.mts';
import { watchlistActiveDomains, type WatchlistEntry } from '../../../../packages/workspace/watchlist-history.mts';
import { normalizeWatchlistCollection, normalizeWatchlistStore, type WatchlistCollection } from '../../../../packages/workspace/watchlist-store.mts';
import { mergeReadyWorkspaceArchiveData, type WorkspaceArchivePreviewSection } from './workspace-archive.ts';

export function isWorkspaceRecordReviewSection(id: string): id is 'brandProfiles' | 'watchlists' {
  return id === 'brandProfiles' || id === 'watchlists';
}

type SectionId = 'brandProfiles' | 'watchlists';
type Input = Readonly<Partial<Record<SectionId, unknown>>>;
type Fields = Readonly<Record<string, unknown>>;
type RecordChange = Readonly<{
  key: string;
  name: string;
  state: 'new' | 'changed' | 'kept' | 'skipped';
  before: Fields | null;
  after: Fields | null;
}>;

function records(id: SectionId, local: unknown, incoming: unknown, merged: unknown): RecordChange[] {
  const profiles = (items: BrandProfile[]) => new Map(items.map(profile => [profile.name.toLowerCase(), { name: profile.name, fields: { ...profile } }]));
  const lists = (items: WatchlistCollection) => new Map(Object.entries(items).map(([name, { outstanding, ...entry }]: [string, WatchlistEntry]) => [name, {
    name,
    // Each domain's changes awaiting review are compared on their own, like its other saved records.
    fields: { ...(entry.membershipRecovery ? {} : { activeDomains: watchlistActiveDomains(entry).map(domain => ({ domain })) }), ...entry,
      ...(outstanding ? { changesAwaitingReview: outstanding.members, changeCoverage: { from: outstanding.from, earlier: outstanding.earlier } } : {}) },
  }]));
  const [before, proposed, after] = id === 'brandProfiles'
    ? [profiles(normalizeBrandProfileStore(local).profiles), profiles(normalizeBrandProfileStore(incoming).profiles), profiles(merged as BrandProfile[])]
    : [lists(normalizeWatchlistCollection(local)), lists(normalizeWatchlistStore(incoming).watchlists), lists(merged as WatchlistCollection)];

  const changes: RecordChange[] = [];
  for (const key of new Set([...proposed.keys(), ...after.keys()])) {
    const previous = before.get(key), next = after.get(key), candidate = proposed.get(key);
    const left = previous?.fields ?? null, right = next?.fields ?? null;
    const same = left && right && canonicalArtifactJsonV2(left) === canonicalArtifactJsonV2(right);
    if (same && !candidate) continue; // Unrelated saved records are not listed.
    changes.push({ key, name: (next ?? previous ?? candidate)!.name, before: left, after: right,
      state: !right ? 'skipped' : !left ? 'new' : same ? 'kept' : 'changed' });
  }
  return changes;
}

/** Inspect only selected sections, using the archive's actual merge results. */
export function prepareWorkspaceRecordMergeReview(
  workspace: string,
  input: Input,
  sections: readonly WorkspaceArchivePreviewSection[],
  generatedAt: string | null,
) {
  const eligible = sections.filter(section => section.selected && section.status === 'ready' && isWorkspaceRecordReviewSection(section.id));
  const merged = mergeReadyWorkspaceArchiveData(input, eligible, generatedAt);
  const groups = eligible.map((section, index) => {
    const id = section.id as SectionId;
    return { id, label: section.label, records: records(id, input[id], section.data, merged[index]!.document) };
  });
  const fingerprints = groups.map(({ id }) => [id, canonicalArtifactJsonV2(input[id])] as const);
  return {
    groups,
    isCurrent(currentWorkspace: string, current: Input, selected: readonly { id: string }[]) {
      const reviewable = selected.filter(section => isWorkspaceRecordReviewSection(section.id));
      return workspace === currentWorkspace && reviewable.length === fingerprints.length && fingerprints.every(([id, snapshot]) =>
        reviewable.some(section => section.id === id) && canonicalArtifactJsonV2(current[id]) === snapshot);
    },
  };
}

export type WorkspaceRecordMergeReview = ReturnType<typeof prepareWorkspaceRecordMergeReview>;

export function compareWorkspaceMergeRecord(record: RecordChange) {
  return compareRetainedRecordFields(record.before, record.after, field =>
    ['activeDomains', 'changesAwaitingReview', 'domainMetadata', 'baseline', 'results', 'candidateObservations'].includes(field) ? 'domain' : 'id');
}
