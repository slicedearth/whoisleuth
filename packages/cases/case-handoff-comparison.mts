import { readEditableCaseExport } from './case-export-input.mts';
import { CASE_RESPONSE_PACKET_SCHEMA, MAX_EDITABLE_CASE_INPUT_BYTES } from '../contracts/case-portability.mts';
import { MAX_DOMAIN_CONTROL_MANIFEST_BYTES } from '../contracts/domain-control-manifest.mts';
import { boundedJsonLimitsForBytes, parseBoundedJsonObject } from '../analysis/bounded-json.mts';
import { sha256ArtifactBytes } from '../evidence/artifact-integrity.mts';
import { compareRetainedRecordFields } from '../evidence/retained-record-comparison.mts';
import type { InvestigationPackageEntryReview } from '../investigation/investigation-package.mts';
import { validateCaseResponsePacket } from './case-response-packet-validation.mts';

// The CLI applies its non-workspace artefact byte bound to response packets.
export const MAX_CASE_HANDOFF_INPUT_BYTES = Math.max(MAX_EDITABLE_CASE_INPUT_BYTES, MAX_DOMAIN_CONTROL_MANIFEST_BYTES);

export type CaseHandoffCopy = Readonly<{
  kind: 'case_export' | 'response_packet';
  caseId: string;
  domain: string;
  version: number;
  exportedAt: string | null;
  digest: string;
  record: Readonly<Record<string, unknown>>;
}>;
export type { RetainedRecordChange as CaseHandoffChange } from '../evidence/retained-record-comparison.mts';

/** Each family uses its complete canonical admission. Comparison retains the
 * original wire values: historical missing fields must not become defaults. */
export async function readCaseHandoffCopy(bytes: Uint8Array): Promise<CaseHandoffCopy> {
  if (!bytes.byteLength || bytes.byteLength > MAX_CASE_HANDOFF_INPUT_BYTES) {
    throw new TypeError(`Select a Case export or response packet between 1 and ${MAX_CASE_HANDOFF_INPUT_BYTES} bytes.`);
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const root = parseBoundedJsonObject(text, {
    label: 'Case comparison file', maximumBytes: MAX_CASE_HANDOFF_INPUT_BYTES,
    limits: boundedJsonLimitsForBytes(MAX_CASE_HANDOFF_INPUT_BYTES),
  });
  if (root.schema === CASE_RESPONSE_PACKET_SCHEMA) {
    if (bytes.byteLength > MAX_DOMAIN_CONTROL_MANIFEST_BYTES) throw new TypeError('The selected response packet exceeds the artefact byte limit.');
    await validateCaseResponsePacket(root);
    const identity = root.case as { id: string; domain: string };
    return { kind: 'response_packet', caseId: identity.id, domain: identity.domain, version: root.schemaVersion as number,
      exportedAt: root.generatedAt as string, digest: await sha256ArtifactBytes(bytes), record: root };
  }
  const admitted = readEditableCaseExport(text);
  if (admitted.length !== 1) throw new TypeError('Select an ordinary export containing exactly one Case.');
  return {
    kind: 'case_export', caseId: admitted[0]!.id, domain: admitted[0]!.domain, version: root.version as number,
    exportedAt: (root.exportedAt as string | undefined) ?? null, digest: await sha256ArtifactBytes(bytes),
    record: (root.cases as Record<string, unknown>[])[0]!,
  };
}

type PackageEntries = Readonly<{ identityVerified: boolean; entries: readonly InvestigationPackageEntryReview[] }>;

/** The container check admits bytes, not the response packet's own contract. */
export function verifiedResponsePacketEntries(review: PackageEntries) {
  return review.identityVerified ? review.entries.filter(item => item.state === 'identity_verified'
    && item.entry.schema === CASE_RESPONSE_PACKET_SCHEMA).map(item => item.entry) : [];
}

export async function readPackagedResponsePacket(review: PackageEntries, entryId: string,
  readBytes: (entryId: string) => Uint8Array | undefined | Promise<Uint8Array | undefined>): Promise<CaseHandoffCopy> {
  const selected = verifiedResponsePacketEntries(review).find(entry => entry.id === entryId);
  if (!selected || selected.byteLength > MAX_DOMAIN_CONTROL_MANIFEST_BYTES) throw new TypeError('Select one verified response packet entry within its byte limit.');
  const bytes = await readBytes(entryId);
  if (!bytes || bytes.byteLength !== selected.byteLength) throw new TypeError('The selected packet bytes do not match the package entry.');
  const copy = await readCaseHandoffCopy(bytes);
  if (copy.kind !== 'response_packet' || copy.digest !== selected.contentDigestSha256) {
    throw new TypeError('The selected packet does not match the package entry.');
  }
  return copy;
}

/** No write projection or import permission is produced. All admitted members
 * participate; records align by exact IDs and other values compare as a whole. */
export function compareCaseHandoffCopies(
  baseline: Pick<CaseHandoffCopy, 'kind' | 'caseId' | 'domain' | 'record'> | null,
  comparison: Pick<CaseHandoffCopy, 'kind' | 'caseId' | 'domain' | 'record'> | null,
) {
  if (!baseline || !comparison) return compareRetainedRecordFields(null, null);
  if (baseline.caseId !== comparison.caseId || baseline.domain !== comparison.domain) {
    throw new TypeError('Both selected exports must identify the same Case ID and domain.');
  }
  if (baseline.kind !== comparison.kind) throw new TypeError('Compare two ordinary Case exports or two response packets, not one of each.');
  return compareRetainedRecordFields(baseline.record, comparison.record,
    field => baseline.kind === 'response_packet' && field === 'escalationHistory' ? 'actionId' : 'id');
}
