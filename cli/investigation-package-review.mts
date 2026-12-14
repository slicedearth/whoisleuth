import { sha256ArtifactBytes } from '../packages/evidence/artifact-integrity.mts';
import type { ImageDerivationDeclaration } from '../packages/evidence/image-regions.mts';
import { MAX_INVESTIGATION_PACKAGE_BYTES, encodeInvestigationPackageEntries, inspectInvestigationPackage, type InvestigationPackageSourceLink, type InvestigationPackageCaptureReview } from '../packages/investigation/investigation-package.mts';
import { INVESTIGATION_MANIFEST_SCHEMA } from '../packages/investigation/investigation-manifest.mts';
import { hasEncryptedInvestigationPackagePrefix, MAX_ENCRYPTED_INVESTIGATION_PACKAGE_BYTES } from '../packages/contracts/investigation-package-limits.mts';
import { decryptInvestigationPackage } from '../packages/investigation/investigation-package-crypto.mts';
import { readEditableCaseExport } from '../packages/cases/case-export-input.mts';
import { matchCaseReviewFiles } from '../packages/cases/case-review-package.mts';
import { compareCaseDeliveryOriginals } from '../packages/cases/case-delivery-comparison.mts';
import type { CaseRecord } from '../packages/cases/case-record-contracts.mts';
import type { CaseAttachment } from '../packages/cases/case-attachment-model.mts';
import { redactCaseClaimReproduction } from '../packages/cases/case-claim-reproduction.mts';
import { CliUsageError } from './errors.mts';
import { caseClaimCandidates, reproduceCaseClaimGroup, reproduceSelectedCaseClaim, type CaseClaimGroupSelection, type CaseClaimChooser, type CaseClaimSelection } from '../lib/case-claim-evidence.mts';
import {
  OFFLINE_ARTIFACT_VERIFICATION_SCHEMA, OFFLINE_ARTIFACT_VERIFICATION_VERSION,
  UnsupportedOfflineArtifactError, isCompleteOfflineArtifactVerification, verifyOfflineArtifact,
  type OfflineArtifactVerificationReport,
} from './artifact-verify.mts';

type EntryState = 'admitted' | 'opaque' | 'unsupported' | 'rejected' | 'review_required';
type PacketFileComparison = ReturnType<typeof compareCaseDeliveryOriginals>;
type PacketFileReview = Readonly<{
  entryId: string;
  comparison: Readonly<{
    rows: readonly Readonly<Pick<PacketFileComparison['rows'][number], 'state' | 'matchingIds'>>[];
    unreferencedIds: readonly string[];
  }> | null;
}>;

export async function verifyOfflineInvestigationFolder(files: ReadonlyMap<string, Uint8Array>, claim?: CaseClaimSelection | CaseClaimGroupSelection): Promise<OfflineArtifactVerificationReport> {
  const report = await verifyOfflineInvestigationPackage(encodeInvestigationPackageEntries(files), undefined, claim);
  return Object.freeze({ ...report, limitations: Object.freeze([
    'Folder input was converted in memory to the canonical stored-ZIP representation. Package digest and input byte count identify that representation, not filesystem metadata. No ZIP was written.',
    ...report.limitations,
  ]) });
}
export type OfflineInvestigationPackageDetails = Readonly<{
  digestSha256: string;
  audience: 'private';
  storageEffect: 'none';
  signatureTrust: 'not_checked';
  timestampAssurance: 'not_checked';
  factualAccuracy: 'not_established';
  entries: readonly Readonly<{
    id: string;
    byteLength: number;
    mediaType: string;
    imageDerivation: ImageDerivationDeclaration | null;
    state: EntryState;
    identity: 'verified' | 'failed';
    verification: Pick<OfflineArtifactVerificationReport, 'artifact' | 'state' | 'checks' | 'summary'> | null;
    issue: string | null;
  }>[];
  links: readonly InvestigationPackageSourceLink[];
  captureManifests: readonly InvestigationPackageCaptureReview[];
  caseFiles: readonly Readonly<{ entryId: string; caseCount: number; references: number; matched: number; missing: number }>[];
  packetFiles?: readonly PacketFileReview[];
}>;

/**
 * `claim` is either an explicit selection or, for an ordinary ZIP only, a chooser that is shown the eligible pins and
 * referenced originals of this same inspected copy and returns one explicit selection, or null when there is nothing to
 * select, in which case the package report is returned without a claim result.
 */
export async function verifyOfflineInvestigationPackage(input: Uint8Array, passphrase?: string, claim?: CaseClaimSelection | CaseClaimGroupSelection | CaseClaimChooser): Promise<OfflineArtifactVerificationReport> {
  if (!(input instanceof Uint8Array) || input.byteLength > MAX_ENCRYPTED_INVESTIGATION_PACKAGE_BYTES) throw new TypeError('Investigation package exceeds its input limit.');
  if (hasEncryptedInvestigationPackagePrefix(input)) {
    if (typeof claim === 'function') throw new TypeError('Interactive claim selection supports ordinary ZIP packages only. Use --claim-pin and --claim-file with an encrypted package.');
    if (typeof passphrase !== 'string') throw new TypeError('Encrypted evidence packages require --passphrase-file. No content was decrypted.');
    const decrypted = await decryptInvestigationPackage(input, passphrase);
    try {
      const report = await reportInspectedInvestigationPackage(decrypted.bytes, decrypted.review, claim);
      return Object.freeze({ ...report,
        checks: Object.freeze({ ...report.checks, authenticatedEncryption: 'verified' }),
        summary: Object.freeze({ ...report.summary, inputBytes: input.byteLength, ciphertextBytes: decrypted.ciphertextBytes }),
        limitations: Object.freeze(['The complete encrypted container authenticated. Its package digest identifies the decrypted ZIP, not the encrypted file. Encryption does not establish source identity or factual accuracy.', ...report.limitations]),
      });
    } finally { decrypted.bytes.fill(0); }
  }
  if (passphrase !== undefined) throw new TypeError('A passphrase was supplied for an unencrypted evidence package. No encrypted-container assurance can be given.');
  if (!(input instanceof Uint8Array) || input.byteLength > MAX_INVESTIGATION_PACKAGE_BYTES) throw new TypeError('Investigation package exceeds its input limit.');
  const bytes = new Uint8Array(input);
  return reportInspectedInvestigationPackage(bytes, await inspectInvestigationPackage(bytes), claim);
}

async function reportInspectedInvestigationPackage(
  bytes: Uint8Array,
  inspected: Awaited<ReturnType<typeof inspectInvestigationPackage>>,
  claim?: CaseClaimSelection | CaseClaimGroupSelection | CaseClaimChooser,
): Promise<OfflineArtifactVerificationReport> {
  const entries: Array<OfflineInvestigationPackageDetails['entries'][number]> = [];
  const caseFiles: Array<OfflineInvestigationPackageDetails['caseFiles'][number]> = [];
  const packetFiles: PacketFileReview[] = [];
  const caseRecords: CaseRecord[] = [];
  const verifiedEntries = inspected.entries.filter(item => item.state === 'identity_verified').map(item => item.entry);
  for (const reviewed of inspected.entries) {
    let state: EntryState = reviewed.state === 'rejected' ? 'rejected' : reviewed.interpretation === 'opaque' ? 'opaque' : 'unsupported';
    let verification: OfflineInvestigationPackageDetails['entries'][number]['verification'] = null;
    let issue = reviewed.issue ?? (reviewed.interpretation === 'unsupported_json_value'
      ? 'JSON content identity is verified, but this value has no supported offline source-format reader.' : null);
    if (reviewed.state === 'identity_verified' && reviewed.interpretation === 'not_checked') {
      try {
        const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(inspected.contents.get(reviewed.entry.id)!);
        const result = await verifyOfflineArtifact(raw, {
          onVerifiedPacketReferences(references) {
            const entryId = reviewed.entry.id;
            const comparison = references === null ? null
              : compareCaseDeliveryOriginals(references, verifiedEntries.filter(entry => entry.id !== entryId));
            // Use reference order and generated entry IDs; labels and digests can be private.
            packetFiles.push({ entryId, comparison: comparison && {
              rows: comparison.rows.map(({ state, matchingIds }) => ({ state, matchingIds })),
              unreferencedIds: comparison.unreferencedIds,
            } });
          },
        });
        verification = { artifact: result.artifact, state: result.state, checks: result.checks, summary: result.summary };
        state = isCompleteOfflineArtifactVerification(result) ? 'admitted' : 'review_required';
        if (state === 'review_required') issue = 'The supported reader requires additional verification before complete assurance.';
        if (result.artifact.kind === 'case_export') {
          const candidates = verifiedEntries.filter(entry => entry.id !== reviewed.entry.id)
            .map(entry => ({ id: entry.id, digestSha256: entry.contentDigestSha256, byteLength: entry.byteLength }));
          const cases = readEditableCaseExport(raw);
          if (claim) caseRecords.push(...cases);
          let references = 0, missing = 0;
          for (const record of cases) {
            const matched = matchCaseReviewFiles(record, candidates);
            references += matched.length;
            missing += matched.filter(item => !item.entries.length).length;
          }
          // Keep incident identifiers and filenames out of redacted reports.
          caseFiles.push({ entryId: reviewed.entry.id, caseCount: cases.length, references, matched: references - missing, missing });
        }
      } catch (cause) {
        state = cause instanceof UnsupportedOfflineArtifactError ? 'unsupported' : 'rejected';
        issue = state === 'unsupported' ? 'No supported offline reader accepts this declared source format.' : 'The source file failed its independent format or integrity checks.';
      }
    }
    entries.push({ id: reviewed.entry.id, byteLength: reviewed.entry.byteLength,
      mediaType: 'mediaType' in reviewed.entry ? reviewed.entry.mediaType : 'application/json',
      imageDerivation: 'imageDerivation' in reviewed.entry ? reviewed.entry.imageDerivation : null,
      state, identity: reviewed.state === 'identity_verified' ? 'verified' : 'failed', verification, issue });
  }
  const complete = entries.every((entry) => entry.state === 'admitted' || entry.state === 'opaque')
    && inspected.links.every((link) => link.state === 'linked')
    && inspected.captureManifests.every(capture => capture.state === 'matched')
    && caseFiles.every(item => item.missing === 0);
  // A claim check is reported beside, never inside, package completeness and exit status.
  const originalBytes = (attachment: Pick<CaseAttachment, 'digestSha256' | 'byteLength'>) => {
    const entry = verifiedEntries.find(item => item.contentDigestSha256 === attachment.digestSha256 && item.byteLength === attachment.byteLength);
    return entry ? inspected.contents.get(entry.id) ?? null : null;
  };
  // An interactive chooser sees only this inspected copy, so the selection and the comparison use the same bytes.
  let selection: CaseClaimSelection | CaseClaimGroupSelection | null | undefined;
  if (typeof claim === 'function') {
    const listed = caseClaimCandidates(caseRecords, attachment => originalBytes(attachment) !== null);
    selection = await claim(listed.candidates, listed.omitted, listed.withoutOriginal);
  } else selection = claim;
  const readOriginal = async (attachment: CaseAttachment) => originalBytes(attachment);
  const present = (attachment: CaseAttachment) => originalBytes(attachment) !== null;
  let claimResults: Pick<OfflineArtifactVerificationReport, 'claimReproduction' | 'claimReproductions'> = {};
  if (selection && 'pinIds' in selection) {
    const { pinIds, attachmentId } = selection;
    const owners = caseRecords.filter(record => record.evidencePins.some(pin => pinIds.includes(pin.id)));
    const owner = owners[0];
    if (owners.length !== 1 || !owner || !pinIds.every(id => owner.evidencePins.some(pin => pin.id === id)))
      throw new CliUsageError('The selected pins must all identify observations in one unambiguous Case.');
    const results = await reproduceCaseClaimGroup(owner, pinIds, attachmentId, readOriginal, present);
    claimResults = { claimReproductions: results.map(redactCaseClaimReproduction) };
  } else if (selection) {
    claimResults = { claimReproduction: redactCaseClaimReproduction(
      await reproduceSelectedCaseClaim(caseRecords, selection, readOriginal, present),
    ) };
  }
  return Object.freeze({
    schema: OFFLINE_ARTIFACT_VERIFICATION_SCHEMA, version: OFFLINE_ARTIFACT_VERIFICATION_VERSION,
    artifact: Object.freeze({ kind: 'investigation_package' as const, schema: INVESTIGATION_MANIFEST_SCHEMA, version: inspected.manifest.version }),
    state: complete ? 'verified' : 'partial',
    checks: Object.freeze({ structure: 'verified', contentIntegrity: inspected.identityVerified ? 'verified' : 'failed',
      contentIntegrityScope: 'manifest_and_files', authenticatedEncryption: 'not_applicable' }),
    summary: Object.freeze({ inputBytes: bytes.byteLength, sectionCount: entries.length, recordCount: null, ciphertextBytes: null }),
    manifestIdentity: null,
    package: Object.freeze({ digestSha256: await sha256ArtifactBytes(bytes), audience: 'private', storageEffect: 'none',
      signatureTrust: 'not_checked', timestampAssurance: 'not_checked', factualAccuracy: 'not_established',
      entries: Object.freeze(entries), links: inspected.links, captureManifests: inspected.captureManifests, caseFiles: Object.freeze(caseFiles),
      ...(packetFiles.length ? { packetFiles: Object.freeze(packetFiles) } : {}) }),
    ...claimResults,
    limitations: Object.freeze([
      'The manifest and selected file bytes are checked independently. Re-compressing the ZIP can change its archive digest without changing its verified file content.',
      'Opaque files are retained byte-for-byte, not rendered, executed or validated as images or documents. Unsupported JSON remains separate from admitted source formats.',
      'Capture attachment checks bind selected bytes to the capture manifest declaration, not to a trusted publisher or real website observation.',
      'Case-file checks match original references to other verified package bytes by length and digest, not by filename or claimed source. Missing originals make the package partial; no file is fetched or imported.',
      ...(packetFiles.length ? ['Response packet file matches describe this copy only. They do not change the package verification state or exit status, and do not establish delivery.'] : []),
      'Source declarations and packaging times are not authenticated. Signatures and timestamp tokens require their own verification and trust decisions.',
      'Image derivation declares the immediate parent fingerprint and editing operations, not proof of transformation or complete redaction. Parent bytes are optional; missing declarations leave editing history unknown.',
      'This command does not import, overwrite or collect evidence. Unchanged bytes and valid source structure do not establish factual accuracy, currentness or safe sharing.',
    ]),
  });
}
