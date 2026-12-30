import { safeId } from '../../../../packages/cases/case-record-core.mts';
import { MAX_CASES, MAX_WORKSPACE_ARCHIVE_BYTES } from '../../../../packages/contracts/case-portability.mts';
import { sha256ArtifactDigestV2 } from '../../../../packages/evidence/artifact-integrity.mts';
import { MAX_WATCHLISTS, normalizeWatchlistName } from '../../../../packages/workspace/watchlist-store.mts';
import { workspaceOriginalRequirements, type ReviewedWorkspaceArchive } from '../../../../packages/workspace/workspace-recovery.mts';
import { readWorkspaceArchive, type WorkspaceArchiveSection } from './workspace-archive.ts';
import { decryptWorkspaceArchive, isEncryptedWorkspaceArchive } from './workspace-archive-crypto.ts';
import { readWorkspaceBackupFile } from './saved-file-review.ts';

export type BackupInput = Readonly<{ file: Blob; passphrase: string }>;
export type BackupPair = readonly [BackupInput, BackupInput];
export type BackupComparison = Awaited<ReturnType<typeof compareBackupFiles>>;

type RecordsByKey = ReadonlyMap<string, string>;

/** Never repair a missing identity or pick a winner among duplicate identifiers. */
async function recordIndex(section: WorkspaceArchiveSection): Promise<RecordsByKey | null> {
  const { cases, watchlists } = section.data as Record<string, unknown>;
  const index = new Map<string, string>();
  if (section.id === 'cases' && Array.isArray(cases) && cases.length <= MAX_CASES) {
    for (const record of cases) {
      const id = safeId(record?.id);
      if (!id || id !== record.id || index.has(id)) return null;
      index.set(id, await sha256ArtifactDigestV2(record));
    }
  } else if (section.id === 'watchlists' && watchlists && typeof watchlists === 'object' && !Array.isArray(watchlists)) {
    if (Object.keys(watchlists).length > MAX_WATCHLISTS) return null;
    const names = new Set<string>();
    for (const [name, list] of Object.entries(watchlists)) {
      if (!name || normalizeWatchlistName(name) !== name || names.has(name.toLowerCase()) || !list || typeof list !== 'object' || Array.isArray(list)) return null;
      index.set(name, await sha256ArtifactDigestV2(list));
      names.add(name.toLowerCase());
    }
  } else return null;
  return index.size === section.recordCount ? index : null;
}

function originalIndex(archive: ReviewedWorkspaceArchive) {
  try {
    return new Map([...workspaceOriginalRequirements(archive)].map(([key, value]) => [key, value.byteLength]));
  } catch { return null; }
}

/** Read one file at a time. Keep the minimum index needed for the pair, not a second workspace. */
async function indexBackup({ file, passphrase }: BackupInput, side: string) {
  try {
    const { value } = await readWorkspaceBackupFile(file);
    const encrypted = isEncryptedWorkspaceArchive(value);
    if (!encrypted && file.size > MAX_WORKSPACE_ARCHIVE_BYTES) throw new RangeError();
    const archive = await readWorkspaceArchive(encrypted ? await decryptWorkspaceArchive(value, passphrase) : value);
    const sections = [];
    for (const section of archive.sections) {
      // Older readers supply empty sections for some later formats. They are not evidence from the file.
      const present = section.status === 'ready' && !section.reason;
      // Ignore only the section envelope's export clock. Every time inside a record participates.
      const { exportedAt: _export, generatedAt: _generated, ...data } = section.data as Record<string, unknown>;
      sections.push({
        id: section.id, label: section.label, version: section.version,
        count: present ? section.recordCount : null,
        digest: present ? await sha256ArtifactDigestV2(data) : null,
        records: present && (section.id === 'cases' || section.id === 'watchlists') ? await recordIndex(section) : null,
      });
    }
    return {
      file: { created: archive.generatedAt, version: archive.sourceVersion, encrypted },
      sections, originals: originalIndex(archive),
    };
  } catch {
    throw new Error(`Could not check backup ${side}. Check its passphrase, format and integrity, then choose the files again.`);
  }
}

function compareRecords(a: RecordsByKey, b: RecordsByKey) {
  const changes: Array<{ key: string; state: 'Only A' | 'Only B' | 'Changed' }> = [];
  for (const [key, value] of a) {
    if (!b.has(key)) changes.push({ key, state: 'Only A' });
    else if (b.get(key) !== value) changes.push({ key, state: 'Changed' });
  }
  for (const key of b.keys()) if (!a.has(key)) changes.push({ key, state: 'Only B' });
  return changes;
}

function compareOriginals(a: Map<string, number> | null, b: Map<string, number> | null) {
  if (!a || !b) return null;
  let both = 0;
  for (const [key, size] of a) {
    if (!b.has(key)) continue;
    if (b.get(key) !== size) return null;
    both++;
  }
  return { both, onlyA: a.size - both, onlyB: b.size - both };
}

export async function compareBackupFiles([first, second]: BackupPair) {
  const a = await indexBackup(first, 'A');
  const b = await indexBackup(second, 'B');
  const sections = [...new Set([...a.sections, ...b.sections].map(section => section.id))].map(id => {
    const left = a.sections.find(section => section.id === id);
    const right = b.sections.find(section => section.id === id);
    const state = !left?.digest || !right?.digest ? 'Not comparable'
      : left.version !== right.version ? 'Different formats'
      : left.digest === right.digest ? 'Same' : 'Different';
    return {
      id, label: left?.label ?? right!.label, state, a: left?.count ?? null, b: right?.count ?? null,
      changes: state === 'Different' && left?.records && right?.records ? compareRecords(left.records, right.records) : null,
    } as const;
  });
  return { first: a.file, second: b.file, sections, originals: compareOriginals(a.originals, b.originals) };
}
