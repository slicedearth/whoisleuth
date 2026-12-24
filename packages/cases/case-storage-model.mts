import { CASE_SCHEMA_VERSION, MAX_CASE_STORE_BYTES } from '../contracts/case-portability.mts';
import type { CaseEvidenceSnapshot, CaseRecord } from './case-record-model.mts';
import { mergeCases, normalizeCaseStore } from './case-migration-model.mts';
import { projectCaseForDurableWrite, serializeDurableCaseStore } from './case-record-projection.mts';

/** The exact versioned string persisted by the browser storage adapter. */
export function serializeCaseStore(cases: CaseRecord[]): string {
  return serializeDurableCaseStore(cases);
}

function byteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return unescape(encodeURIComponent(text)).length;
}

function collectPrunableSnapshots(
  cases: CaseRecord[],
  allowLast: boolean,
): Array<{ index: number; snapshot: CaseEvidenceSnapshot; key: string }> {
  const items: Array<{
    index: number;
    snapshot: CaseEvidenceSnapshot;
    key: string;
  }> = [];
  for (let index = 0; index < cases.length; index++) {
    const record = cases[index];
    if (!record) continue;
    const history = record.evidenceHistory;
    const limit = history.length - (allowLast ? 0 : 1);
    for (let position = 0; position < limit; position++) {
      const snapshot = history[position];
      if (!snapshot) continue;
      items.push({
        index,
        snapshot,
        key: `${snapshot.capturedAt}|${record.domain}|${snapshot.fingerprint}`,
      });
    }
  }
  items.sort((left, right) =>
    left.key < right.key ? -1 : left.key > right.key ? 1 : 0,
  );
  return items;
}

function pruneOldestSnapshots(
  cases: CaseRecord[],
  allowLast: boolean,
): number {
  let total = byteLength(serializeCaseStore(cases));
  if (total <= MAX_CASE_STORE_BYTES) return 0;
  let removed = 0;
  for (const item of collectPrunableSnapshots(cases, allowLast)) {
    if (total <= MAX_CASE_STORE_BYTES) break;
    const record = cases[item.index];
    if (!record) continue;
    cases[item.index] = {
      ...record,
      evidenceHistory: record.evidenceHistory.filter(
        (snapshot) => snapshot !== item.snapshot,
      ),
    };
    total -= byteLength(JSON.stringify(item.snapshot)) + 1;
    removed += 1;
  }
  while (byteLength(serializeCaseStore(cases)) > MAX_CASE_STORE_BYTES) {
    const item = collectPrunableSnapshots(cases, allowLast)[0];
    if (!item) break;
    const record = cases[item.index];
    if (!record) continue;
    cases[item.index] = {
      ...record,
      evidenceHistory: record.evidenceHistory.filter(
        (snapshot) => snapshot !== item.snapshot,
      ),
    };
    removed += 1;
  }
  return removed;
}

/**
 * Normalize the store and prune only evidence history until its serialized
 * representation fits. Analyst-authored notes, tags, and decisions are never
 * discarded to satisfy the byte budget.
 */
export function enforceStoreBudget(
  cases: CaseRecord[],
): { cases: CaseRecord[]; pruned: number } {
  const working = normalizeCaseStore(cases).cases;
  if (byteLength(serializeCaseStore(working)) <= MAX_CASE_STORE_BYTES) {
    return { cases: working, pruned: 0 };
  }
  let pruned = pruneOldestSnapshots(working, false);
  if (byteLength(serializeCaseStore(working)) > MAX_CASE_STORE_BYTES) {
    pruned += pruneOldestSnapshots(working, true);
  }
  if (byteLength(serializeCaseStore(working)) > MAX_CASE_STORE_BYTES) {
    throw new Error(
      'Could not save cases: your notes and tags exceed the browser storage budget. Export and remove some cases to free space.',
    );
  }
  return { cases: working, pruned };
}

/** A read-only, ephemeral preview of the exact existing byte-budget policy. */
export function prepareCaseStoreSave(current: CaseRecord[], proposed: CaseRecord[]) {
  const result = enforceStoreBudget(proposed);
  const retainedById = new Map(result.cases.map(record => [record.id, record]));
  const removed = proposed.flatMap(record => {
    const retained = retainedById.get(record.id);
    const ids = new Set(retained?.evidenceHistory.map(snapshot => snapshot.id));
    const snapshots = record.evidenceHistory.filter(snapshot => !ids.has(snapshot.id));
    return snapshots.length ? [{
      caseId: record.id, domain: record.domain,
      snapshotIds: snapshots.map(snapshot => snapshot.id),
      remainingSnapshots: retained?.evidenceHistory.length ?? 0,
    }] : [];
  });
  return {
    ...result,
    current: normalizeCaseStore(current).cases,
    removed,
    removedBytes: Math.max(0, byteLength(serializeCaseStore(proposed)) - byteLength(serializeCaseStore(result.cases))),
  };
}

export type CaseStoreSavePreview = ReturnType<typeof prepareCaseStoreSave>;

/** Same-clock peer edits invalidate confirmation, including changes to other Cases. */
export function caseStoreSavePreviewIsCurrent(current: CaseRecord[], preview: CaseStoreSavePreview): boolean {
  return serializeCaseStore(current) === serializeCaseStore(preview.current);
}

/** Review the exact durable merge, including any storage-budget trimming, before committing it. */
export function prepareCaseImport(current: CaseRecord[], value: unknown) {
  const merged = mergeCases(current, value);
  const save = prepareCaseStoreSave(current, merged.cases);
  const existing = new Map(save.current.map(record => [record.id, record]));
  const changes = save.cases.flatMap(record => {
    const previous = existing.get(record.id);
    if (previous && serializeCaseStore([previous]) === serializeCaseStore([record])) return [];
    return [{ id: record.id, domain: record.domain, kind: previous ? 'update' as const : 'add' as const }];
  });
  return { ...save, changes, added: changes.filter(change => change.kind === 'add').length,
    updated: changes.filter(change => change.kind === 'update').length,
    skipped: merged.skipped, brandProfileReferencesOmitted: merged.brandProfileReferencesOmitted,
    actionsOmitted: merged.actionsOmitted, branchesOmitted: merged.branchesOmitted,
    authoredHistoryOmitted: merged.authoredHistoryOmitted, evidenceHistoryOmitted: merged.evidenceHistoryOmitted };
}

export type CaseImportPreview = ReturnType<typeof prepareCaseImport>;

export function buildCaseExport(
  cases: CaseRecord[],
  nowIso?: string,
): {
  version: typeof CASE_SCHEMA_VERSION;
  exportedAt: string;
  cases: CaseRecord[];
} {
  return {
    version: CASE_SCHEMA_VERSION,
    exportedAt: nowIso || new Date().toISOString(),
    cases: normalizeCaseStore(cases).cases.map(projectCaseForDurableWrite),
  };
}
