import { sha256ArtifactBytes } from '../../../packages/evidence/artifact-integrity.mts';
import { endpointSightings } from './analysis/brand-continuity.ts';
import { recoveryPublication, type RecoveryPublication } from '../../../lib/registration-recovery.mts';
import { LOOKUP_EVIDENCE_REPLAY_MAX_BYTES, lookupDeploymentSample, parseLookupEvidenceReplay, type LookupEvidenceReplay } from './analysis/lookup-evidence-replay.ts';
import { buildLookupEvidenceReplayDiff } from './analysis/lookup-evidence-replay-diff.ts';
import { lookupEvidenceRenewalSelectionFits } from './lookup-evidence-renewal-selection.ts';
import { MAX_ZEEK_DNS_BYTES, previewZeekDns, replayZeekDnsCohort, type DnsExposureReplay, type ZeekDnsCohortSelection, type ZeekDnsPreview, type ZeekDnsSelection } from '../../../packages/interchange/zeek-dns-preview.mts';
import { projectSavedLookupDnsChangeObservation, type DnsChangeObservation, type DnsChangeRecheckObservation } from '../../../packages/investigation/dns-change-verification.mts';
import { earlierRecheckObservation } from '../../../packages/investigation/dns-change-recheck-comparison.mts';
import { lookupServiceAddresses } from '../../../packages/evidence/dns-query-outcome.mts';
import { lookupTlsPublicKeyObservation, type LookupTlsPublicKeyObservation } from '../../../packages/evidence/lookup-tls-observation.mts';
import { decodeBoundedUtf8 } from '../../../packages/analysis/bounded-text.mts';
import { MAX_CLI_LOOKUP_BYTES } from '../../../packages/contracts/cli-lookup.mts';
import { MAX_SELECTED_FILES } from '../../../packages/contracts/selected-file-limits.mts';
import { DOMAIN_SAVED_LOOKUP_ADMISSION, selectSavedLookupReviewInput } from '../../../lib/saved-lookup-document.mts';
import type { RetainedRecheckRead } from './analysis/case-recheck-retained-evidence.ts';
import type { RetainedRegistrationCopy } from '../../../lib/registration-field-history.mts';

export type LookupEvidenceReplayComparison = ReturnType<typeof buildLookupEvidenceReplayDiff>;
export type LookupEvidenceRenewalRow = NonNullable<LookupEvidenceReplay['registrationExpiry']> & Readonly<{ digest: string; exportedAt: string }>;
export type LookupEvidenceRenewalBatch = Readonly<{ rows: readonly LookupEvidenceRenewalRow[]; withoutExpiry: number; unreadable: number }>;
export type RetainedDeployment = ReturnType<typeof lookupDeploymentSample> & { fileDigest: string };
export type EndpointSightings = Awaited<ReturnType<typeof endpointSightings>>;
export type LookupEvidenceReplayRequest =
  | Readonly<{ kind: 'deployment'; file: Blob }>
  | Readonly<{ kind: 'endpoint_sightings'; file: Blob; source: 'har' | 'dns'; hostname: string; at: string }>
  | Readonly<{ kind: 'read'; file: Blob; expectedSha256: string }>
  | Readonly<{ kind: 'compare'; file: Blob; left: LookupEvidenceReplay }>
  | Readonly<{ kind: 'zeek'; file: Blob; selection: ZeekDnsSelection }>
  | Readonly<{ kind: 'zeek_cohort'; file: Blob; selection: ZeekDnsCohortSelection }>
  | Readonly<{ kind: 'recovery'; file: Blob }>
  | Readonly<{ kind: 'renewal'; files: readonly Blob[] }>
  | Readonly<{ kind: 'recheck_facts'; originals: readonly Readonly<{ file: Blob | null; reference: Readonly<{ byteLength: number; digestSha256: string }> }>[] }>
  | Readonly<{ kind: 'registration_copies'; file: Blob; position: number; domain: string }>
  | Readonly<{ kind: 'dns_change'; file: Blob; includeMx?: boolean; includeMigrationContext?: boolean }>;
/** Only the NS and DS fields an earlier recheck is compared on leave the worker; the rest of the selected file stays there. */
export type LookupEvidenceDnsChangeRead = Readonly<{ observation: DnsChangeRecheckObservation | DnsChangeObservation | null;
  /** Present only on request: the exact observed hostname's complete A and AAAA answers and TLS public-key digest, never other fields. */
  serviceAddresses?: LookupServiceAddresses | null;
  tlsPublicKey?: LookupTlsPublicKeyObservation & Readonly<{ exportedAt: string }> | null }>;
export type LookupServiceAddresses = Readonly<{ hostname: string; observedAt: string | null; exportedAt: string; a: readonly string[] | null; aaaa: readonly string[] | null }>;
export type LookupEvidenceReplayResponse =
  | { kind: 'deployment'; result: RetainedDeployment }
  | { kind: 'endpoint_sightings'; result: EndpointSightings }
  | { kind: 'read'; result: LookupEvidenceReplay }
  | { kind: 'compare'; result: LookupEvidenceReplayComparison }
  | { kind: 'zeek'; result: ZeekDnsPreview }
  | { kind: 'zeek_cohort'; result: DnsExposureReplay }
  | { kind: 'recovery'; result: RecoveryPublication }
  | { kind: 'renewal'; result: LookupEvidenceRenewalBatch }
  | { kind: 'recheck_facts'; result: RetainedRecheckRead[] }
  | { kind: 'registration_copies'; result: RetainedRegistrationCopy[] }
  | { kind: 'dns_change'; result: LookupEvidenceDnsChangeRead }
  | { kind: 'error'; detail: string };

async function readEvidenceFile(file: Blob, options?: Parameters<typeof parseLookupEvidenceReplay>[1]) {
  if (file.size > LOOKUP_EVIDENCE_REPLAY_MAX_BYTES) throw new Error('Lookup evidence replay files are limited to 5 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    return await parseLookupEvidenceReplay(bytes, options);
  } finally {
    bytes.fill(0);
  }
}

const DNS_CHANGE_FILE_LABEL = 'Selected Lookup file';

/**
 * Read one explicitly selected private saved domain Lookup or portable Lookup
 * evidence file with the same strict selection as the CLI. Each format keeps
 * its own byte and structure limits, and a saved Lookup that fails admission
 * is rejected rather than read another way.
 */
async function readDnsChangeFile(file: Blob, includeMx = false, includeMigrationContext = false): Promise<LookupEvidenceDnsChangeRead> {
  if (!file.size) throw new TypeError('The selected Lookup file is empty.');
  if (file.size > MAX_CLI_LOOKUP_BYTES) throw new TypeError(`${DNS_CHANGE_FILE_LABEL} is limited to ${MAX_CLI_LOOKUP_BYTES} bytes.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const selection = selectSavedLookupReviewInput(decodeBoundedUtf8(bytes, DNS_CHANGE_FILE_LABEL), DOMAIN_SAVED_LOOKUP_ADMISSION, DNS_CHANGE_FILE_LABEL);
    const observation = selection.kind === 'saved_lookup'
      ? projectSavedLookupDnsChangeObservation(selection.document)
      : (await parseLookupEvidenceReplay(bytes, { includeDnsChangeObservation: true })).dnsChangeObservation;
    const result = { observation: observation ? (includeMx ? observation : earlierRecheckObservation(observation)) : null };
    if (!includeMigrationContext) return result;
    let serviceAddresses: LookupServiceAddresses | null = null, tlsPublicKey: LookupEvidenceDnsChangeRead['tlsPublicKey'] = null;
    if (selection.kind === 'saved_lookup' && selection.document.type === 'domain' && typeof selection.document.registrableDomain === 'string') {
      const addresses = lookupServiceAddresses(selection.document.availability, selection.document.registrableDomain);
      if (addresses) serviceAddresses = { ...addresses, exportedAt: selection.document.generatedAt };
      const tls = lookupTlsPublicKeyObservation(selection.document.availability, selection.document.registrableDomain);
      if (tls.hostname) tlsPublicKey = { ...tls, exportedAt: selection.document.generatedAt };
    }
    return { ...result, serviceAddresses, tlsPublicKey };
  } finally {
    bytes.fill(0);
  }
}

async function readDeployment(file: Blob): Promise<RetainedDeployment> {
  if (!file.size || file.size > MAX_CLI_LOOKUP_BYTES) throw new TypeError('Select one bounded saved Lookup.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const selected = selectSavedLookupReviewInput(decodeBoundedUtf8(bytes, 'TLS sample'), DOMAIN_SAVED_LOOKUP_ADMISSION, 'TLS sample');
    if (selected.kind === 'saved_lookup') {
      const { availability, registrableDomain, generatedAt } = selected.document;
      if (typeof registrableDomain !== 'string') throw new TypeError('A domain Lookup is required.');
      return { ...lookupDeploymentSample(availability, registrableDomain, generatedAt),
        fileDigest: (await sha256ArtifactBytes(bytes)).slice('sha256:'.length) };
    }
    const replay = await parseLookupEvidenceReplay(bytes, { includeDeployment: true });
    if (!replay.deploymentSample) throw new TypeError('A domain Lookup is required.');
    return { ...replay.deploymentSample, fileDigest: replay.digestSha256 };
  } finally { bytes.fill(0); }
}

async function readRecoveryFile(file: Blob) {
  if (!file.size || file.size > MAX_CLI_LOOKUP_BYTES) throw new TypeError('Select a bounded saved Lookup.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const input = selectSavedLookupReviewInput(decodeBoundedUtf8(bytes, DNS_CHANGE_FILE_LABEL), DOMAIN_SAVED_LOOKUP_ADMISSION, DNS_CHANGE_FILE_LABEL);
    const publication = input.kind === 'saved_lookup'
      ? recoveryPublication(typeof input.document.registrableDomain === 'string' ? input.document.registrableDomain : '', input.document.rdap, input.document.diagnostics.rdap, input.document.generatedAt)
      : (await parseLookupEvidenceReplay(bytes, { includeRecovery: true })).recoveryPublication;
    if (!publication) throw new TypeError('A dated registry publication for this domain is required.');
    return publication;
  } finally { bytes.fill(0); }
}

/** One original at a time, each against its own reference. Only scoped facts leave the worker. */
async function readRecheckOriginals(originals: Extract<LookupEvidenceReplayRequest, { kind: 'recheck_facts' }>['originals']): Promise<RetainedRecheckRead[]> {
  if (!originals.length || originals.length > MAX_SELECTED_FILES) throw new TypeError(`Read between 1 and ${MAX_SELECTED_FILES} originals at a time.`);
  const { readRetainedRecheckFacts } = await import('./analysis/case-recheck-retained-evidence.ts'), reads: RetainedRecheckRead[] = [];
  for (const { file, reference } of originals) reads.push(await readRetainedRecheckFacts(file, reference));
  return reads;
}

/** Only the copies of the requested domain leave the worker. */
async function readRegistrationFile(file: Blob, position: number, domain: string): Promise<RetainedRegistrationCopy[]> {
  const { MAX_REGISTRATION_FILE_BYTES, readRegistrationCopies } = await import('../../../lib/registration-field-files.mts');
  if (!file.size) throw new TypeError('This file is empty.');
  if (file.size > MAX_REGISTRATION_FILE_BYTES) throw new TypeError(`This file is larger than ${MAX_REGISTRATION_FILE_BYTES / 1024 ** 2} MiB.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const copies = (await readRegistrationCopies(decodeBoundedUtf8(bytes, 'The selected file'), position, DOMAIN_SAVED_LOOKUP_ADMISSION)).filter(copy => copy.domain === domain);
    if (!copies.length) throw new TypeError(`This file holds no registration values for ${domain}.`);
    return copies;
  } finally { bytes.fill(0); }
}

async function reviewRenewalBatch(files: readonly Blob[]): Promise<LookupEvidenceRenewalBatch> {
  if (!Array.isArray(files) || !files.length || !lookupEvidenceRenewalSelectionFits(files)) {
    throw new Error('The selection does not fit the renewal evidence limits.');
  }
  const rows: LookupEvidenceRenewalRow[] = [];
  let withoutExpiry = 0, unreadable = 0;
  for (const file of files) {
    try {
      const replay = await readEvidenceFile(file, { includeRegistrationExpiry: true });
      if (replay.registrationExpiry) rows.push({ ...replay.registrationExpiry, digest: replay.digestSha256, exportedAt: replay.exportedAt });
      else withoutExpiry++;
    } catch { unreadable++; }
  }
  return { rows, withoutExpiry, unreadable };
}

export async function runLookupEvidenceReplayOperation(request: LookupEvidenceReplayRequest): Promise<LookupEvidenceReplayResponse> {
  try {
    if (request.kind === 'deployment') return { kind: request.kind, result: await readDeployment(request.file) };
    if (request.kind === 'endpoint_sightings') {
      const {file, source, hostname, at} = request;
      const limit = source === 'har' ? 1024 * 1024 : MAX_ZEEK_DNS_BYTES;
      if (!file.size || file.size > limit) throw new TypeError('Check the excerpt size.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      try { return { kind: request.kind, result: await endpointSightings(bytes, source, hostname, at) }; }
      finally { bytes.fill(0); }
    }
    if (request.kind === 'recovery') return { kind: 'recovery', result: await readRecoveryFile(request.file) };
    if (request.kind === 'recheck_facts') return { kind: request.kind, result: await readRecheckOriginals(request.originals) };
    if (request.kind === 'registration_copies') return { kind: request.kind, result: await readRegistrationFile(request.file, request.position, request.domain) };
    if (request.kind === 'renewal') return { kind: 'renewal', result: await reviewRenewalBatch(request.files) };
    if (request.kind === 'dns_change') return { kind: 'dns_change', result: await readDnsChangeFile(request.file, request.includeMx === true, request.includeMigrationContext === true) };
    if (request.kind === 'zeek' || request.kind === 'zeek_cohort') {
      if (request.file.size === 0 || request.file.size > MAX_ZEEK_DNS_BYTES) throw new TypeError('Choose a non-empty Zeek DNS JSONL excerpt of at most 384 KiB.');
      const bytes = new Uint8Array(await request.file.arrayBuffer());
      try {
        return request.kind === 'zeek' ? { kind: 'zeek', result: previewZeekDns(bytes, request.selection) }
          : { kind: 'zeek_cohort', result: replayZeekDnsCohort(bytes, request.selection) };
      } finally { bytes.fill(0); }
    }
    if (request.kind !== 'read' && request.kind !== 'compare') throw new TypeError('The evidence replay operation is unsupported.');
    const replay = await readEvidenceFile(request.file, request.kind === 'read'
      ? { expectedSha256: request.expectedSha256, includeCasePageContext: true } : { includePublishedNameservers: true });
    return request.kind === 'read' ? { kind: 'read', result: replay }
      : { kind: 'compare', result: buildLookupEvidenceReplayDiff(request.left, replay) };
  } catch (error) {
    return { kind: 'error', detail: error instanceof Error ? error.message : 'The selected evidence could not be replayed.' };
  }
}
