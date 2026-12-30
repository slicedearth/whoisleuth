import {
  MAX_WORKSPACE_ARCHIVE_BYTES,
  archivedBrandProfiles,
  buildSavedWorkspaceArchive,
  buildWorkspaceArchive,
  mergeReadyWorkspaceArchiveData,
  prepareWorkspaceArchive,
  readWorkspaceArchive,
  summarizeWorkspaceArchivePreview,
  WORKSPACE_ARCHIVE_SECTION_IDS,
} from './analysis/workspace-archive.ts';
import type { OmittedBrandIdentities, WorkspaceArchivePreviewSection } from './analysis/workspace-archive.ts';
import { reviewSelectedDecisions, type BackupCandidates } from './analysis/workspace-backup-selection.ts';
import {
  MAX_ENCRYPTED_WORKSPACE_ARCHIVE_BYTES,
  decryptWorkspaceArchive,
  encryptWorkspaceArchive,
} from './analysis/workspace-archive-crypto.ts';
import { ACTIVE_PROFILE_KEY, activeProfileId, loadProfiles, setActiveProfile } from './brand-profiles.ts';
import { currentBrowserWorkspaceId, workspacePreferenceStorage } from './browser-workspace-context.ts';
import { THEME_CHANGE_EVENT, THEME_STORAGE_KEY, applyThemePreference, normalizeThemePreference, readThemePreference, setThemePreference } from './theme.ts';
import {
  browserLocalDataCollection,
  browserLocalDataProvider,
  readBrowserLocalDataUpgradeSource,
  readBrowserLocalDataSnapshot,
  readBrowserLocalDataSnapshotIdentity,
} from './browser-local-data-service.ts';
import type { AnyLocalDataCollectionDefinition, BrowserLocalDataUpgradeReview } from './browser-local-data-content.ts';
import { guardedWorkspaceRollback, guardedWorkspaceSettingsRollback } from './analysis/workspace-rollback.ts';
import { rethrowUnknownWorkspaceCommit } from './analysis/workspace-import-outcome.ts';
import { isWorkspaceRecordReviewSection, prepareWorkspaceRecordMergeReview, type WorkspaceRecordMergeReview } from './analysis/workspace-record-merge-review.ts';
import { WORKSPACE_ARCHIVE_COLLECTIONS as SECTION_COLLECTIONS } from '../../../packages/contracts/browser-local-collection-manifest.mts';
import { conflictingBrandProfileIds } from '../../../packages/workspace/brand-profile-model.mts';
import { caseStoreSavePreviewIsCurrent, prepareCaseImport, type CaseImportPreview } from '../../../packages/cases/case-storage-model.mts';
import type { CaseRecord } from '../../../packages/cases/case-record-contracts.mts';
import { WATCHLIST_SCHEMA } from '../../../packages/contracts/workspace-portability.mts';
import { backupOpensIn, releaseLeftBehind } from '../../../packages/workspace/workspace-upgrade.mts';

export { MAX_WORKSPACE_ARCHIVE_BYTES } from './analysis/workspace-archive.ts';
export {
  MAX_ENCRYPTED_WORKSPACE_ARCHIVE_BYTES,
  MAX_WORKSPACE_ARCHIVE_PASSPHRASE_BYTES,
  MIN_WORKSPACE_ARCHIVE_PASSPHRASE_CHARACTERS,
  inspectEncryptedWorkspaceArchive,
  isEncryptedWorkspaceArchive,
} from './analysis/workspace-archive-crypto.ts';

export type WorkspaceArchiveSectionId = typeof WORKSPACE_ARCHIVE_SECTION_IDS[number];
type WorkspacePreview = ReturnType<Awaited<ReturnType<typeof prepareWorkspaceArchive>>['preview']>;
export type WorkspaceImportSummary = {
  id: string;
  added: number;
  updated: number;
  skipped: number;
  pruned: number;
  brandProfileReferencesOmitted: number;
  authoredHistoryOmitted: number;
  campaignDomainsOmitted: number;
  rulesKept: number;
  evidenceHistoryOmitted: number;
};

export class WorkspaceCaseReviewChangedError extends Error {
  constructor(pruning = false) {
    super(pruning ? 'This merge would prune Case evidence. Review the exact Case changes before adding the selected data.'
      : 'Saved Cases changed after this review. Refresh the Case change preview before adding the selected data.');
  }
}

export class WorkspaceRecordReviewChangedError extends Error {
  constructor() { super('Saved Brand Profiles or Watchlists changed after this review. Refresh the record change preview before adding the selected data.'); }
}

export class WorkspaceDecisionReviewChangedError extends Error {
  constructor() { super('The selected decisions changed after this review. Refresh the decision preview before adding the selected data.'); }
}
type DecisionReview = ReturnType<typeof reviewSelectedDecisions>;

/** Nothing was written: a section that was ready in the preview cannot be added to the current workspace. */
export class WorkspaceSectionChangedError extends Error {
  constructor() { super('A selected section is no longer ready. Review the backup again before merging.'); }
}

function importSummary(
  id: string,
  result: Pick<WorkspaceImportSummary, 'added' | 'updated' | 'skipped'> & Partial<Omit<WorkspaceImportSummary, 'id'>>,
): WorkspaceImportSummary {
  return {
    id,
    added: result.added ?? 0,
    updated: result.updated ?? 0,
    skipped: result.skipped ?? 0,
    pruned: result.pruned ?? 0,
    brandProfileReferencesOmitted: result.brandProfileReferencesOmitted ?? 0,
    authoredHistoryOmitted: result.authoredHistoryOmitted ?? 0,
    campaignDomainsOmitted: result.campaignDomainsOmitted ?? 0,
    rulesKept: result.rulesKept ?? 0,
    evidenceHistoryOmitted: result.evidenceHistoryOmitted ?? 0,
  };
}

const SETTINGS_KEYS = [ACTIVE_PROFILE_KEY, THEME_STORAGE_KEY];
const ARCHIVE_COLLECTIONS = SECTION_COLLECTIONS.map(([, collection]) => collection);
const reviewSettings = () => ({ activeProfileId: activeProfileId(), theme: readThemePreference() });
const reviewIdentity = (workspace: string, identity: string, settings: ReturnType<typeof reviewSettings>) =>
  JSON.stringify([workspace, identity, settings]);

async function localInput() {
  const workspace = currentBrowserWorkspaceId();
  const { documents, identity } = await readBrowserLocalDataSnapshot(ARCHIVE_COLLECTIONS);
  if (workspace !== currentBrowserWorkspaceId()) throw new Error('The active workspace changed. Retry from the intended workspace.');
  const settings = reviewSettings();
  const input = {
    ...Object.fromEntries(SECTION_COLLECTIONS.map(([section, collection]) => [section, documents[collection]])),
    cases: documents.cases,
    brandProfiles: documents.brand_profiles,
    analystReviewState: documents.analyst_review_state,
    watchlists: documents.watchlists,
    settings,
  };
  return { input, workspace, identity: reviewIdentity(workspace, identity, settings) };
}

export async function createWorkspaceArchive(generatedAt = new Date().toISOString()) {
  const { input } = await localInput();
  return buildWorkspaceArchive(input, { generatedAt });
}

type PackedArchive = Readonly<{ generatedAt: string }>;

function plainDownload<Archive extends PackedArchive>(archive: Archive, name = 'whoisleuth-workspace') {
  const content = `${JSON.stringify(archive)}\n`;
  if (new TextEncoder().encode(content).byteLength > MAX_WORKSPACE_ARCHIVE_BYTES) {
    throw new Error(`Workspace archives are limited to ${MAX_WORKSPACE_ARCHIVE_BYTES / 1024 / 1024} MiB. Export smaller collections separately before trying again.`);
  }
  return {
    archive,
    content,
    filename: `${name}-${archive.generatedAt.slice(0, 10)}.json`,
    mimeType: 'application/json;charset=utf-8',
  };
}

async function encryptedDownload<Archive extends PackedArchive>(archive: Archive, passphrase: string, name = 'whoisleuth-workspace-encrypted') {
  const envelope = await encryptWorkspaceArchive(archive, passphrase);
  const content = `${JSON.stringify(envelope, null, 2)}\n`;
  if (new TextEncoder().encode(content).byteLength > MAX_ENCRYPTED_WORKSPACE_ARCHIVE_BYTES) {
    throw new Error(`The encrypted workspace archive exceeds its ${MAX_ENCRYPTED_WORKSPACE_ARCHIVE_BYTES}-byte envelope limit.`);
  }
  return {
    archive,
    envelope,
    content,
    filename: `${name}-${archive.generatedAt.slice(0, 10)}.json`,
    mimeType: 'application/json;charset=utf-8',
  };
}

export async function createWorkspaceArchiveDownload(generatedAt = new Date().toISOString()) {
  return plainDownload(await createWorkspaceArchive(generatedAt));
}

export async function createEncryptedWorkspaceArchiveDownload(
  passphrase: string,
  generatedAt = new Date().toISOString(),
) {
  return encryptedDownload(await createWorkspaceArchive(generatedAt), passphrase);
}

/**
 * A backup of a workspace that has not been converted, for the release that the conversion leaves behind. Watchlists stay
 * exactly as they are saved. A passphrase of null asks for a plain file, which an encrypted workspace never gives.
 */
export async function createUpgradeBackupDownload(review: BrowserLocalDataUpgradeReview, passphrase: string | null, generatedAt = new Date().toISOString(), readSource = readBrowserLocalDataUpgradeSource) {
  if (review.encrypted && passphrase === null) throw new Error('An encrypted workspace is backed up only into an encrypted file. Set a backup passphrase.');
  const release = releaseLeftBehind([...review.collections, ...review.added]);
  if (!release || !backupOpensIn(release, review.collections)) {
    throw new Error(`${release ? `Version ${release.id}` : 'An earlier version'} could not open a backup of this workspace. Leave it unchanged, and back it up with the version that saved it.`);
  }
  const { documents, older } = await readSource(review);
  const saved = older.get('watchlists'), document = saved?.document;
  const lists = document && typeof document === 'object' && 'watchlists' in document ? document.watchlists : {};
  const archive = await buildSavedWorkspaceArchive({
    ...Object.fromEntries(SECTION_COLLECTIONS.map(([section, collection]) => [section, documents.get(collection)])),
    watchlists: {}, settings: reviewSettings(),
  }, {
    watchlists: { schema: WATCHLIST_SCHEMA, version: saved?.version ?? release.sections.watchlists[1], exportedAt: generatedAt, watchlists: lists },
  }, { generatedAt });
  // Read the file back before it is offered. A section that lost a record, or that cannot be read, is never handed out as a backup.
  const sections = new Map((await readWorkspaceArchive(archive)).sections.map(section => [section.id, section]));
  for (const [section, collection] of SECTION_COLLECTIONS) {
    const kept = sections.get(section), expected = review.collections.find(({ id }) => id === collection)?.records ?? 0;
    if (kept?.status !== 'ready' || kept.recordCount !== expected) {
      throw new Error(`The backup could not keep every saved record of ${kept?.label ?? section}, so no file was prepared. Leave this workspace unchanged, and back it up with the version that saved it.`);
    }
  }
  return passphrase === null ? plainDownload(archive, `whoisleuth-workspace-for-${release.id}`) : encryptedDownload(archive, passphrase, `whoisleuth-workspace-encrypted-for-${release.id}`);
}

export async function decryptLocalWorkspaceArchive(raw: unknown, passphrase: string) {
  return decryptWorkspaceArchive(raw, passphrase);
}

/** Reuse verified estimates on selection while the local collection revisions match. */
export async function prepareLocalWorkspaceArchive(raw: unknown, candidates?: Pick<BackupCandidates, 'sections' | 'omittedBrands'>) {
  const workspace = currentBrowserWorkspaceId();
  const allowed = candidates && new Set<string>(candidates.sections);
  const omittedBrands = candidates?.omittedBrands.map(({ id, name }) => ({ id, name })) ?? [];
  const archive = await prepareWorkspaceArchive(raw);
  const incoming = allowed?.has('analystReviewState')
    ? archive.read().sections.find(section => section.id === 'analystReviewState')?.data : undefined;
  let shownDecisions: DecisionReview | null = null;
  function selection(ids?: readonly string[]) {
    if (!allowed) return ids ? { selectedSectionIds: ids } : {};
    if (!allowed.size || ids?.some(id => !allowed.has(id))) throw new WorkspaceSectionChangedError();
    return { selectedSectionIds: ids ?? [...allowed] };
  }
  function visible(preview: ReturnType<typeof summarizeWorkspaceArchivePreview>, decisions: DecisionReview | null) {
    if (!allowed) return { ...preview, decisionChanges: [] };
    // Synthetic empty sections (particularly settings) are not part of the reviewed source selection.
    const sections = preview.sections.filter(({ id }) => allowed.has(id));
    const readyCount = sections.filter(section => section.status === 'ready').length;
    // A storage refresh at commit time must never stand in for the preview shown to the reader.
    shownDecisions = sections.some(section => section.id === 'analystReviewState' && section.selected) ? decisions : null;
    return { ...preview, sections, readyCount, unsupportedCount: sections.length - readyCount, decisionChanges: shownDecisions?.changes ?? [] };
  }
  let estimates: { identity: string; select: ReturnType<typeof archive.preparePreview>; decisions: DecisionReview | null } | undefined;
  function requireWorkspace() {
    if (workspace !== currentBrowserWorkspaceId()) throw new Error('The active workspace changed. Retry from the intended workspace.');
  }
  async function refresh() {
    requireWorkspace();
    const snapshot = await localInput();
    requireWorkspace();
    if (estimates?.identity !== snapshot.identity) {
      const select = archive.preparePreview(snapshot.input, omittedBrands);
      const ready = incoming && select.summary().sections.some(section => section.id === 'analystReviewState' && section.status === 'ready');
      const decisions = ready ? reviewSelectedDecisions(workspace, snapshot.input.analystReviewState, incoming) : null;
      estimates = { identity: snapshot.identity, select, decisions };
    }
    return { ...snapshot, ...estimates };
  }
  return Object.freeze({
    read: archive.read,
    async preview(selectedSectionIds?: readonly string[]) {
      requireWorkspace();
      let current: typeof estimates;
      if (estimates) {
        const identity = await readBrowserLocalDataSnapshotIdentity(ARCHIVE_COLLECTIONS);
        requireWorkspace();
        if (identity !== null && estimates.identity === reviewIdentity(workspace, identity, reviewSettings())) current = estimates;
      }
      current ??= await refresh();
      return visible(current.select.summary(selection(selectedSectionIds)), current.decisions);
    },
    reviewCases: async (selectedIds: readonly string[]) => {
      const snapshot = await refresh();
      const checked = snapshot.select.full(selection(selectedIds));
      const section = checked.sections.find(item => item.id === 'cases' && item.status === 'ready' && item.selected);
      if (!section) throw new Error('The Cases section is not ready for this selection. Review the backup sections before adding data.');
      const cases = prepareCaseImport(snapshot.input.cases, section.data);
      return { preview: visible(summarizeWorkspaceArchivePreview(checked), snapshot.decisions), cases };
    },
    reviewRecords: async (selectedIds: readonly string[]) => {
      const snapshot = await refresh();
      const checked = snapshot.select.full(selection(selectedIds));
      const records = prepareWorkspaceRecordMergeReview(snapshot.workspace, snapshot.input, checked.sections, checked.generatedAt);
      return { preview: visible(summarizeWorkspaceArchivePreview(checked), snapshot.decisions), records };
    },
    merge: async (selectedIds: string[], reviewedCases: CaseImportPreview | null = null, reviewedRecords: WorkspaceRecordMergeReview | null = null) => {
      const ids = [...selectedIds];
      const check = allowed?.has('analystReviewState') && ids.includes('analystReviewState');
      const decisions = check ? shownDecisions : null;
      if (check && !decisions) throw new WorkspaceDecisionReviewChangedError();
      return mergeWorkspacePreview((await refresh()).select.full(selection(ids)), ids, reviewedCases, reviewedRecords, omittedBrands, decisions);
    },
  });
}

function snapshotSettings() {
  try {
    return new Map(SETTINGS_KEYS.map((key) => [key, (key === ACTIVE_PROFILE_KEY ? workspacePreferenceStorage() : localStorage).getItem(key)]));
  } catch {
    throw new Error('Could not read the browser-local workspace. Browser storage may be unavailable.');
  }
}

function restoreSettings(snapshot: Map<string, string | null>, applied: Map<string, string | null>): boolean {
  const current = snapshotSettings();
  const rollback = guardedWorkspaceSettingsRollback(current, applied, snapshot);
  for (const [key, value] of rollback.settings) {
    if (current.get(key) === value) continue;
    const storage = key === ACTIVE_PROFILE_KEY ? workspacePreferenceStorage() : localStorage;
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  }
  const theme = normalizeThemePreference(rollback.settings.get(THEME_STORAGE_KEY));
  applyThemePreference(theme);
  window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: theme }));
  return rollback.fullyRestored;
}

async function applySettings(
  section: WorkspaceArchivePreviewSection,
  archivedBrands: unknown,
  beforeWrite: (settings: Map<string, string | null>) => void,
): Promise<Omit<WorkspaceImportSummary, 'id'>> {
  const settings = section.normalizedSettings;
  const theme = normalizeThemePreference(settings?.theme);
  const requestedProfileId = settings?.activeProfileId ?? '';
  // A retained value explains the preview. It is not permission to write
  // that value back when the imported preference was skipped.
  const importActiveProfile = section.skipped === 0;
  const profiles = importActiveProfile && requestedProfileId ? await loadProfiles() : [];
  // The ID may have come to name another Brand since the preview. Only this
  // preference is then skipped; the sections already saved are kept.
  const activeProfileAvailable = profiles.some((profile) => profile.id === requestedProfileId)
    && !conflictingBrandProfileIds(profiles, archivedBrands).has(requestedProfileId);
  const clearProfile = importActiveProfile && !requestedProfileId;
  const applied = new Map<string, string | null>([[THEME_STORAGE_KEY, theme]]);
  if (activeProfileAvailable) applied.set(ACTIVE_PROFILE_KEY, requestedProfileId);
  else if (clearProfile) applied.set(ACTIVE_PROFILE_KEY, null);
  beforeWrite(applied);
  if (!setThemePreference(theme)) throw new Error('Could not save the imported theme preference. Browser storage may be full or unavailable.');
  if (activeProfileAvailable || clearProfile) setActiveProfile(requestedProfileId);
  return importSummary(section.id, {
    added: 0, updated: section.updated,
    skipped: importActiveProfile && !activeProfileAvailable && !clearProfile ? 1 : section.skipped,
  });
}

async function mergeWorkspacePreview(
  preview: WorkspacePreview,
  selectedIds: string[],
  reviewedCases: CaseImportPreview | null,
  reviewedRecords: WorkspaceRecordMergeReview | null,
  omittedBrands: OmittedBrandIdentities,
  decisions: DecisionReview | null,
) {
  const selected = new Set(selectedIds);
  const sections = preview.sections.filter((section) => section.status === 'ready' && selected.has(section.id));
  if (!selected.size) throw new Error('Select at least one supported archive section to merge.');
  if (sections.length !== selected.size) throw new WorkspaceSectionChangedError();
  const settingsSnapshot = snapshotSettings();
  const dataSections = sections.filter((section) => section.id !== 'settings');
  if (reviewedCases && !dataSections.some(section => section.id === 'cases')) throw new WorkspaceCaseReviewChangedError();
  if (reviewedRecords && dataSections.filter(section => isWorkspaceRecordReviewSection(section.id)).length !== reviewedRecords.groups.length) {
    throw new WorkspaceRecordReviewChangedError();
  }
  const definitionEntries = await Promise.all(SECTION_COLLECTIONS.map(async ([section, collection]) => [
    section,
    await browserLocalDataCollection(collection),
  ] as const));
  const definitionBySection = new Map<string, AnyLocalDataCollectionDefinition>(definitionEntries);
  const definitions = dataSections
    .map((section) => definitionBySection.get(section.id))
    .filter((definition): definition is AnyLocalDataCollectionDefinition => Boolean(definition));
  // Read profile identities in the same revision check, even when the restore leaves Brands out.
  // Unselected documents stay unchanged and are not rollback targets.
  const archivedBrands = archivedBrandProfiles(preview.sections, omittedBrands);
  const guardedDefinitions = [...definitions];
  if (archivedBrands !== undefined && !selected.has('brandProfiles') && ['cases', 'watchlists', 'analystReviewState'].some(id => selected.has(id))) {
    const profiles = definitionBySection.get('brandProfiles');
    if (!profiles) throw new Error('Cannot check local Brand Profile identities.');
    guardedDefinitions.push(profiles);
  }
  let results: WorkspaceImportSummary[] = [];
  let previousDocuments = new Map<string, unknown>();
  let appliedDocuments = new Map<string, unknown>();
  let appliedSettings = new Map<string, string | null>();
  let dataApplied = false;
  try {
    if (definitions.length) {
      results = await (await browserLocalDataProvider()).updateMany(guardedDefinitions, (documents) => {
        previousDocuments = new Map(documents);
        const next = new Map(documents);
        const summaries: WorkspaceImportSummary[] = [];
        const input = Object.fromEntries(SECTION_COLLECTIONS.map(([section, collection]) => [section, documents.get(collection)]));
        // The provider can retry this callback against another tab's write.
        if (reviewedCases && !caseStoreSavePreviewIsCurrent(input.cases as CaseRecord[], reviewedCases)) {
          throw new WorkspaceCaseReviewChangedError();
        }
        if (reviewedRecords && !reviewedRecords.isCurrent(currentBrowserWorkspaceId(), input, dataSections)) {
          throw new WorkspaceRecordReviewChangedError();
        }
        if (decisions && !decisions.isCurrent(currentBrowserWorkspaceId(), input.analystReviewState)) {
          throw new WorkspaceDecisionReviewChangedError();
        }
        for (const result of mergeReadyWorkspaceArchiveData(input, dataSections, preview.generatedAt, archivedBrands)) {
          if (result.id === 'cases' && result.pruned && !reviewedCases) throw new WorkspaceCaseReviewChangedError(true);
          const definition = definitionBySection.get(result.id);
          if (!definition) throw new Error('The selected workspace section has no storage owner.');
          next.set(definition.id, result.document);
          summaries.push(importSummary(result.id, result));
        }
        appliedDocuments = new Map(next);
        return { documents: next, result: summaries };
      });
      dataApplied = true;
    }
    const settingsSection = sections.find((section) => section.id === 'settings');
    if (settingsSection) {
      const result = await applySettings(settingsSection, archivedBrands, (settings) => { appliedSettings = settings; });
      results.push(importSummary(settingsSection.id, result));
    }
  } catch (cause) {
    if (!dataApplied && (cause instanceof WorkspaceCaseReviewChangedError || cause instanceof WorkspaceRecordReviewChangedError
      || cause instanceof WorkspaceDecisionReviewChangedError)) throw cause;
    rethrowUnknownWorkspaceCommit(cause);
    let fullyRestored = true;
    try {
      if (dataApplied && definitions.length && previousDocuments.size) {
        await (await browserLocalDataProvider()).updateMany(definitions, (documents) => ({
          documents: guardedWorkspaceRollback(definitions, documents, appliedDocuments, previousDocuments),
          result: undefined,
        }));
      }
    } catch {
      fullyRestored = false;
    }
    try {
      if (appliedSettings.size && !restoreSettings(settingsSnapshot, appliedSettings)) fullyRestored = false;
    } catch {
      fullyRestored = false;
    }
    if (!fullyRestored) {
      throw new Error('Workspace import failed and the previous browser-local state could not be fully restored. Reload before making further changes.');
    }
    throw new Error(`Workspace import failed. No archive changes were kept. ${cause instanceof Error ? cause.message : ''}`.trim());
  }
  return { results, preview };
}
