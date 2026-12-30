import { MAX_WORKSPACE_ARCHIVE_BYTES } from '../../../../packages/contracts/case-portability.mts';
import { sha256ArtifactDigestV2 } from '../../../../packages/evidence/artifact-integrity.mts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
import { backupRecordSources, compareRecords, isBackupRecordSection, recordIndex } from './workspace-backup-records.ts';
import { workspaceOriginalRequirements, type ReviewedWorkspaceArchive } from '../../../../packages/workspace/workspace-recovery.mts';
import { buildSavedWorkspaceArchive, readWorkspaceArchive, type SavedWorkspaceArchiveSection } from './workspace-archive.ts';
import { MAX_RECOVERY_CHOICES, type BackupInput, type BackupRecordSection, type RecoverySelection, type BackupCandidates } from './workspace-backup-selection.ts';
import { decryptWorkspaceArchive, isEncryptedWorkspaceArchive } from './workspace-archive-crypto.ts';
import { readWorkspaceBackupFile } from './saved-file-review.ts';

export type { BackupInput };
export type BackupPair = readonly [BackupInput, BackupInput];
export type BackupComparison = Awaited<ReturnType<typeof compareBackupFiles>>;

function originalIndex(archive: ReviewedWorkspaceArchive) {
  try {
    return new Map([...workspaceOriginalRequirements(archive)].map(([key, value]) => [key, {
      bytes: value.byteLength, cases: new Set(value.references.map(ref => ref.caseId)),
    }]));
  } catch { return null; }
}

async function openBackup({ file, passphrase }: BackupInput, nonce: string) {
  const { value, reference } = await readWorkspaceBackupFile(file);
  const encrypted = isEncryptedWorkspaceArchive(value);
  if (!encrypted && file.size > MAX_WORKSPACE_ARCHIVE_BYTES) throw new RangeError();
  // Per-comparison token: a later selection must address these exact bytes. Never expose a reusable file digest.
  const token = (await sha256ArtifactDigestV2([nonce, reference])).slice('sha256:'.length);
  const archive = await readWorkspaceArchive(encrypted ? await decryptWorkspaceArchive(value, passphrase) : value);
  return { archive, encrypted, token };
}

/** Read one file at a time. Keep the minimum index needed for the pair, not a second workspace. */
async function indexBackup(input: BackupInput, side: string) {
  try {
    const nonce = crypto.randomUUID();
    const { archive, encrypted, token } = await openBackup(input, nonce);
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
        records: present && isBackupRecordSection(section.id) ? await recordIndex(section) : null,
      });
    }
    return {
      file: { created: archive.generatedAt, version: archive.sourceVersion, encrypted, nonce, token },
      sections, originals: sections.find(section => section.id === 'cases')?.records ? originalIndex(archive) : null,
    };
  } catch {
    throw new Error(`Could not check backup ${side}. Check its passphrase, format and integrity, then choose the files again.`);
  }
}

type Originals = ReturnType<typeof originalIndex>;
function compareOriginals(a: Originals, b: Originals) {
  if (!a || !b) return null;
  let both = 0;
  const affected = new Map<string, { caseId: string; onlyA: number; onlyB: number }>();
  for (const [left, right, side] of [[a, b, 'onlyA'], [b, a, 'onlyB']] as const) {
    for (const [key, { bytes, cases }] of left) {
      if (right.has(key)) {
        if (right.get(key)?.bytes !== bytes) return null;
        if (side === 'onlyA') both++;
        continue;
      }
      for (const caseId of cases) {
        const item = affected.get(caseId) ?? { caseId, onlyA: 0, onlyB: 0 };
        item[side]++;
        affected.set(caseId, item);
      }
    }
  }
  return { totals: { both, onlyA: a.size - both, onlyB: b.size - both }, cases: [...affected.values()] };
}

export async function compareBackupFiles([first, second]: BackupPair) {
  const a = await indexBackup(first, 'A');
  const b = await indexBackup(second, 'B');
  const sections = [...new Set([...a.sections, ...b.sections].map(section => section.id))].map(id => {
    const left = a.sections.find(section => section.id === id);
    const right = b.sections.find(section => section.id === id);
    const state = !left?.digest || !right?.digest ? 'Not comparable'
      : left.version !== right.version ? 'Different formats'
      : isBackupRecordSection(id) && (!left.records || !right.records) ? 'Not comparable'
      : left.digest === right.digest ? 'Same' : 'Different';
    return {
      id, recordSection: isBackupRecordSection(id) ? id : null, label: left?.label ?? right!.label, state, a: left?.count ?? null, b: right?.count ?? null,
      changes: state === 'Different' && left?.records && right?.records ? compareRecords(left.records, right.records) : null,
    } as const;
  });
  const required = compareOriginals(a.originals, b.originals);
  return { first: a.file, second: b.file, sections, originals: required?.totals ?? null, originalCases: required?.cases ?? null };
}

/** Reopen only the chosen file. Nothing unselected enters a mergeable section, including settings. */
export async function selectBackupCandidates({ source, identity, choices }: RecoverySelection): Promise<BackupCandidates> {
  try {
    if (!Array.isArray(choices) || choices.length < 1 || choices.length > MAX_RECOVERY_CHOICES || identity.nonce.length !== 36) throw new TypeError();
    const selected = new Map<BackupRecordSection, Set<string>>();
    for (const { section, key } of choices) {
      if (!isBackupRecordSection(section) || !key || typeof key !== 'string' || key.length > 128) throw new TypeError();
      const keys = selected.get(section) ?? new Set<string>();
      if (keys.has(key)) throw new TypeError();
      keys.add(key);
      selected.set(section, keys);
    }

    const { archive, encrypted, token } = await openBackup(source, identity.nonce);
    if (token !== identity.token || encrypted !== identity.encrypted || !archive.generatedAt) throw new TypeError();
    const saved: Partial<Record<BackupRecordSection, SavedWorkspaceArchiveSection>> = {};
    const omittedBrands: { id: string; name: string }[] = [];
    for (const section of archive.sections) {
      const id = section.id;
      if (!isBackupRecordSection(id)) continue;
      const keys = selected.get(id);
      if (!keys && id !== 'brandProfiles') continue;
      const records = backupRecordSources(section);
      const entries = [];
      for (const [key, { raw }] of records) {
        if (keys?.has(key)) entries.push([key, raw] as const);
        else if (id === 'brandProfiles' && (selected.size > 1 || !keys)) omittedBrands.push({ id: key, name: raw.name as string });
      }
      if (!keys) continue;
      if (entries.length !== keys.size) throw new TypeError();
      const rows = entries.map(([, row]) => row);
      const { exportedAt } = section.data as Record<string, unknown>;
      if (exportedAt !== undefined && !normalizeExplicitIsoTimestamp(exportedAt)) throw new TypeError();
      saved[id] = { version: section.version, ...(section.schema !== null ? { schema: section.schema } : {}),
        ...(exportedAt === undefined ? {} : { exportedAt }),
        ...(id === 'watchlists' ? { watchlists: Object.fromEntries(entries) }
        : id === 'cases' ? { cases: rows } : id === 'brandProfiles' ? { profiles: rows } : { records: rows }) };
    }
    if (Object.keys(saved).length !== selected.size) throw new TypeError();
    const subset = await buildSavedWorkspaceArchive({}, saved, { generatedAt: archive.generatedAt });
    return { subset, sections: [...selected.keys()], omittedBrands, encrypted };
  } catch {
    throw new Error('Could not reopen the selected records. Check the passphrase and compare the original backups again.');
  }
}
