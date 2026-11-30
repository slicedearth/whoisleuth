import { boundedJsonLimitsForBytes, parseBoundedJsonObject } from '../../../../packages/analysis/bounded-json.mts';
import { CASE_EXPORT_COMPATIBILITY, ENCRYPTED_WORKSPACE_ARCHIVE_COMPATIBILITY, WORKSPACE_ARCHIVE_COMPATIBILITY, MAX_ENCRYPTED_WORKSPACE_ARCHIVE_BYTES } from '../../../../packages/contracts/case-portability.mts';
import { CLI_LOOKUP_COMPATIBILITY } from '../../../../packages/contracts/cli-lookup.mts';
import { LOOKUP_EVIDENCE_COMPATIBILITY } from '../../../../packages/contracts/lookup-evidence.mts';
import { mergeCases } from '../../../../packages/cases/case-migration-model.mts';

const formats = [
  { id: 'replay', label: 'Lookup replay', contract: LOOKUP_EVIDENCE_COMPATIBILITY, versionField: 'schemaVersion' },
  { id: 'private_lookup', label: 'Private CLI Lookup', contract: CLI_LOOKUP_COMPATIBILITY, versionField: 'version' },
  { id: 'workspace', label: 'Workspace backup', contract: WORKSPACE_ARCHIVE_COMPATIBILITY, versionField: 'version' },
  { id: 'encrypted_workspace', label: 'Encrypted workspace backup', contract: ENCRYPTED_WORKSPACE_ARCHIVE_COMPATIBILITY, versionField: 'version' },
  { id: 'cases', label: 'Ordinary Case export', contract: CASE_EXPORT_COMPATIBILITY, versionField: 'version' },
] as const;
type SavedFormat = typeof formats[number];

async function readSavedFile(file: Blob, maximumBytes: number) {
  if (!file.size || file.size > maximumBytes) throw new RangeError('The selected file is empty or exceeds the size limit for this review.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    return parseBoundedJsonObject(new TextDecoder('utf-8', { fatal: true }).decode(bytes), {
      label: 'Saved file', maximumBytes, limits: boundedJsonLimitsForBytes(file.size),
    });
  } finally { bytes.fill(0); }
}

function declaresOrdinaryCaseExport(value: Record<string, unknown>): boolean {
  return !Object.hasOwn(value, 'schema') && !Object.hasOwn(value, 'packet') && !Object.hasOwn(value, 'integrity')
    && Object.hasOwn(value, 'version') && Array.isArray(value.cases);
}

/** Recognition only. The destination still owns structure, integrity and mutation. */
export async function identifySavedFile(file: Blob) {
  const value = await readSavedFile(file, MAX_ENCRYPTED_WORKSPACE_ARCHIVE_BYTES);
  const format = formats.find((candidate: SavedFormat) => candidate.id === 'cases'
    ? declaresOrdinaryCaseExport(value) : value.schema === candidate.contract.schema);
  if (!format) return null;
  if (format.contract.byteBudget !== null && file.size > format.contract.byteBudget) {
    throw new RangeError('The selected file exceeds the size limit for its declared format.');
  }
  const declared = value[format.versionField];
  const version = typeof declared === 'number' && Number.isSafeInteger(declared) && declared > 0 ? declared : null;
  return { id: format.id, label: format.label, version,
    supported: version !== null && format.contract.supportedVersions.includes(version) };
}

/** A trial import into an empty in-memory collection; never read or write the current workspace. */
export async function previewSavedCaseFile(file: Blob) {
  const value = await readSavedFile(file, CASE_EXPORT_COMPATIBILITY.byteBudget!);
  if (!declaresOrdinaryCaseExport(value)) throw new TypeError('Select an ordinary Case export.');
  const { cases, skipped, brandProfileReferencesOmitted, authoredHistoryOmitted, evidenceHistoryOmitted } = mergeCases([], value);
  return { count: cases.length, skipped, brandProfileReferencesOmitted, authoredHistoryOmitted, evidenceHistoryOmitted };
}
