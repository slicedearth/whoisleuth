import { boundedJsonLimitsForBytes, parseBoundedJsonObject } from '../../../../packages/analysis/bounded-json.mts';
import { CASE_EXPORT_COMPATIBILITY, CASE_RESPONSE_PACKET_COMPATIBILITY, ENCRYPTED_WORKSPACE_ARCHIVE_COMPATIBILITY, WORKSPACE_ARCHIVE_COMPATIBILITY, MAX_CASE_IMPORT_BYTES, MAX_ENCRYPTED_WORKSPACE_ARCHIVE_BYTES } from '../../../../packages/contracts/case-portability.mts';
import { CLI_LOOKUP_COMPATIBILITY } from '../../../../packages/contracts/cli-lookup.mts';
import { MAX_DOMAIN_CONTROL_MANIFEST_BYTES } from '../../../../packages/contracts/domain-control-manifest.mts';
import {
  ENCRYPTED_INVESTIGATION_PACKAGE_MAGIC, ENCRYPTED_INVESTIGATION_PACKAGE_VERSION,
  MAX_ENCRYPTED_INVESTIGATION_PACKAGE_BYTES, MAX_INVESTIGATION_PACKAGE_BYTES,
  hasEncryptedInvestigationPackagePrefix,
} from '../../../../packages/contracts/investigation-package-limits.mts';
import { LOOKUP_EVIDENCE_COMPATIBILITY } from '../../../../packages/contracts/lookup-evidence.mts';
import { sha256ArtifactBytes } from '../../../../packages/evidence/artifact-integrity.mts';
import type { RetainedFileReference } from '../../../../packages/evidence/retained-file.mts';

const formats = [
  { id: 'replay', label: 'Lookup replay', contract: LOOKUP_EVIDENCE_COMPATIBILITY, versionField: 'schemaVersion' },
  { id: 'private_lookup', label: 'Private CLI Lookup', contract: CLI_LOOKUP_COMPATIBILITY, versionField: 'version' },
  { id: 'workspace', label: 'Workspace backup', contract: WORKSPACE_ARCHIVE_COMPATIBILITY, versionField: 'version' },
  { id: 'encrypted_workspace', label: 'Encrypted workspace backup', contract: ENCRYPTED_WORKSPACE_ARCHIVE_COMPATIBILITY, versionField: 'version' },
  { id: 'cases', label: 'Ordinary Case export', contract: CASE_EXPORT_COMPATIBILITY, versionField: 'version' },
  { id: 'response_packet', label: 'Case response packet', contract: CASE_RESPONSE_PACKET_COMPATIBILITY, versionField: 'schemaVersion' },
] as const;
type SavedFormat = typeof formats[number];
export type WorkspaceBackupFile = Readonly<{ value: Record<string, unknown>; reference: RetainedFileReference }>;
type SavedFileIdentification = Readonly<{
  id: SavedFormat['id'] | 'package';
  label: string;
  version: number | null;
  supported: boolean;
  openBackup?: () => WorkspaceBackupFile;
}>;

async function readSavedJson<Result>(
  file: Blob, maximumBytes: number,
  accept: (value: Record<string, unknown>, bytes: Uint8Array) => Result | Promise<Result>,
) {
  if (!file.size || file.size > maximumBytes) throw new RangeError('The selected file is empty or exceeds the size limit for this review.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const value = parseBoundedJsonObject(new TextDecoder('utf-8', { fatal: true }).decode(bytes), {
      label: 'Saved file', maximumBytes, limits: boundedJsonLimitsForBytes(file.size),
    });
    return await accept(value, bytes);
  } finally { bytes.fill(0); }
}

async function workspaceBackupFile(value: Record<string, unknown>, bytes: Uint8Array): Promise<WorkspaceBackupFile> {
  return Object.freeze({ value, reference: Object.freeze({ digestSha256: await sha256ArtifactBytes(bytes), byteLength: bytes.byteLength }) });
}

export function readWorkspaceBackupFile(file: Blob) {
  return readSavedJson(file, MAX_ENCRYPTED_WORKSPACE_ARCHIVE_BYTES, workspaceBackupFile);
}

function declaresOrdinaryCaseExport(value: Record<string, unknown>): boolean {
  return !Object.hasOwn(value, 'schema') && !Object.hasOwn(value, 'packet') && !Object.hasOwn(value, 'integrity')
    && Object.hasOwn(value, 'version') && Array.isArray(value.cases);
}

/** Recognition only. The destination still owns structure, integrity and mutation. */
export async function identifySavedFile(file: Blob): Promise<SavedFileIdentification | null> {
  if (!file.size || file.size > Math.max(MAX_ENCRYPTED_WORKSPACE_ARCHIVE_BYTES, MAX_ENCRYPTED_INVESTIGATION_PACKAGE_BYTES)) {
    throw new RangeError('The selected file is empty or exceeds the size limit for this review.');
  }
  const versionOffset = ENCRYPTED_INVESTIGATION_PACKAGE_MAGIC.length;
  const prefix = new Uint8Array(await file.slice(0, versionOffset + 1).arrayBuffer());
  if (hasEncryptedInvestigationPackagePrefix(prefix)) {
    if (file.size > MAX_ENCRYPTED_INVESTIGATION_PACKAGE_BYTES) throw new RangeError('The selected encrypted package exceeds its byte limit.');
    const version = prefix[versionOffset] ?? null;
    return { id: 'package' as const, label: 'Encrypted evidence package', version,
      supported: version === ENCRYPTED_INVESTIGATION_PACKAGE_VERSION };
  }
  // The ZIP local file header identifies a container, not an admitted
  // evidence package. Only the existing package reviewer checks its contents.
  if (prefix.length >= 4 && new DataView(prefix.buffer).getUint32(0, true) === 0x04034b50) {
    if (file.size > MAX_INVESTIGATION_PACKAGE_BYTES) throw new RangeError('The selected ZIP exceeds the evidence package byte limit.');
    return { id: 'package' as const, label: 'ZIP archive', version: null, supported: true };
  }
  return readSavedJson(file, MAX_ENCRYPTED_WORKSPACE_ARCHIVE_BYTES, async (value, bytes) => {
    const format = formats.find((candidate: SavedFormat) => candidate.id === 'cases'
      ? declaresOrdinaryCaseExport(value) : value.schema === candidate.contract.schema);
    if (!format) return null;
    const maximumBytes = format.id === 'response_packet' ? MAX_DOMAIN_CONTROL_MANIFEST_BYTES : format.contract.byteBudget;
    if (maximumBytes !== null && file.size > maximumBytes) {
      throw new RangeError('The selected file exceeds the size limit for its declared format.');
    }
    const declared = value[format.versionField];
    const version = typeof declared === 'number' && Number.isSafeInteger(declared) && declared > 0 ? declared : null;
    const supported = version !== null && format.contract.supportedVersions.includes(version);
    const identified = { id: format.id, label: format.label, version, supported };
    if (!supported || (format.id !== 'workspace' && format.id !== 'encrypted_workspace')) return identified;
    // Only the current selection owns this handoff. It is neither a verified
    // archive nor part of the serialisable format description.
    const backup = await workspaceBackupFile(value, bytes);
    return { ...identified, openBackup: () => backup };
  });
}

/** Decode the chosen Case file. The shared merge admits its exact export form. */
export async function readCaseImportFile(file: Blob) {
  if (file.size > MAX_CASE_IMPORT_BYTES) throw new RangeError(`Case imports are limited to ${MAX_CASE_IMPORT_BYTES} bytes.`);
  return readSavedJson(file, MAX_CASE_IMPORT_BYTES, value => value);
}
