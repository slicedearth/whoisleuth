import type { buildSavedWorkspaceArchive, OmittedBrandIdentities } from './workspace-archive.ts';
import { ANALYST_REVIEW_DISPOSITION_OPTIONS } from '../../../../packages/contracts/analyst-review-state-contract.mts';
import { mergeAnalystReviewStateStores, normalizeAnalystReviewStateStore } from '../../../../packages/monitoring/analyst-review-state-store.mts';

export const MAX_RECOVERY_CHOICES = 50;
export const BACKUP_RECORD_LABELS = {
  cases: 'Case ID', watchlists: 'Watchlist', brandProfiles: 'Brand Profile ID', analystReviewState: 'Review subject',
};
export type BackupRecordSection = keyof typeof BACKUP_RECORD_LABELS;
export type RecoveryChoice = Readonly<{ section: BackupRecordSection; key: string }>;
export type BackupInput = Readonly<{ file: Blob; passphrase: string }>;
export type RecoverySelection = Readonly<{
  source: BackupInput;
  identity: Readonly<{ nonce: string; token: string; encrypted: boolean }>;
  choices: readonly RecoveryChoice[];
}>;
export type BackupCandidates = Readonly<{
  subset: Awaited<ReturnType<typeof buildSavedWorkspaceArchive>>;
  sections: readonly BackupRecordSection[];
  omittedBrands: OmittedBrandIdentities;
  encrypted: boolean;
}>;

/** Only selected subjects participate in this comparison, including ones that do not exist locally yet. */
export function reviewSelectedDecisions(workspace: string, local: unknown, incoming: unknown) {
  const selected = normalizeAnalystReviewStateStore(incoming);
  if (!selected.records.length || selected.records.length > MAX_RECOVERY_CHOICES) throw new Error('Invalid decision selection.');
  const keys = new Set(selected.records.map(record => record.subjectKey));
  function relevant(input: unknown) {
    const store = normalizeAnalystReviewStateStore(input);
    return { ...store, records: store.records.filter(record => keys.has(record.subjectKey)) };
  }
  const before = relevant(local);
  const previous = new Map(before.records.map(record => [record.subjectKey, record]));
  const expected = JSON.stringify(before.records);
  const result = mergeAnalystReviewStateStores(before, selected).store;
  const label = (value: string) => ANALYST_REVIEW_DISPOSITION_OPTIONS.find(option => option.value === value)?.label ?? 'Unknown';
  return {
    changes: result.records.map(record => {
      const saved = previous.get(record.subjectKey);
      return {
        key: record.subjectKey, before: saved ? label(saved.disposition) : 'Not saved', after: label(record.disposition),
        state: !saved ? 'New' : JSON.stringify(saved) === JSON.stringify(record) ? 'Unchanged' : 'Updated',
      };
    }),
    isCurrent(currentWorkspace: string, current: unknown) {
      return workspace === currentWorkspace && JSON.stringify(relevant(current).records) === expected;
    },
  };
}

/** Before presenting an import, bind the worker's section and record identities to what the person checked. */
export function matchesBackupSelection(candidate: BackupCandidates, choices: readonly RecoveryChoice[]): boolean {
  if (!choices.length || choices.length > MAX_RECOVERY_CHOICES || !Array.isArray(candidate?.sections)) return false;
  const requested = new Set(choices.map(choice => choice.section));
  if (candidate.sections.length !== requested.size) return false;
  const sections = candidate.subset?.sections;
  for (const id of requested) {
    if (!candidate.sections.includes(id)) return false;
    const expected = new Set(choices.filter(choice => choice.section === id).map(choice => choice.key));
    const data = sections?.[id] as Record<string, unknown> | undefined;
    if (!data) return false;
    if (id === 'watchlists') {
      const lists = data.watchlists;
      if (!lists || typeof lists !== 'object' || Array.isArray(lists)) return false;
      for (const name of Object.keys(lists)) if (!expected.delete(name)) return false;
    } else {
      const rows = data[id === 'cases' ? 'cases' : id === 'brandProfiles' ? 'profiles' : 'records'];
      if (!Array.isArray(rows) || rows.length !== expected.size) return false;
      for (const row of rows) if (!expected.delete(id === 'analystReviewState' ? row?.subjectKey : row?.id)) return false;
    }
    if (expected.size) return false;
  }
  return true;
}
