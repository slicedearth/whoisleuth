import { recoveryPublication, type RecoveryPublication } from './registration-recovery.mts';
import { compareRegistrySources } from './registry-comparison.mts';
import {
  assertLookupEvidencePortableTree,
  LOOKUP_EVIDENCE_PORTABLE_MAX_BYTES,
  LOOKUP_EVIDENCE_PORTABLE_MAX_ARRAY_ITEMS,
  LOOKUP_EVIDENCE_PORTABLE_MAX_DEPTH,
  LOOKUP_EVIDENCE_PORTABLE_MAX_ENTRIES,
  LOOKUP_EVIDENCE_SCHEMA,
  lookupEvidenceRegistryInsightsVersion,
  HOSTNAME_SCOPED_LOOKUP_EVIDENCE_SCHEMA_VERSION,
  PRIVACY_MINIMIZED_LOOKUP_EVIDENCE_SCHEMA_VERSION,
  REGISTRAR_STANDING_LOOKUP_EVIDENCE_SCHEMA_VERSION,
  projectLookupEvidenceAvailability,
  projectLookupEvidenceRdapPublication,
  projectLookupEvidenceRdapSourcePublication,
  projectLookupEvidenceRegistryInsights,
  projectLookupEvidenceWhoisPublication,
  projectLookupEvidenceWhoisSourcePublication,
  SUPPORTED_LOOKUP_EVIDENCE_SCHEMA_VERSIONS,
} from './evidence-export.mts';
import { lookupInspectedPageOrigin, lookupObservationHostname } from '../packages/evidence/lookup-target.mts';
import {
  registrarStandingObservedBy,
  scopedRegistrarIanaId,
  retainedRegistrarIanaId,
  validRegistrarStanding,
} from './registrar-standing-contract.mts';
import { scanBoundedJson } from '../packages/analysis/bounded-json.mts';
import {
  buildLookupAssetGraph,
  type LookupAssetGraph,
} from '../packages/investigation/lookup-asset-graph.mts';
import {
  deliveryMetadataDisplay,
  publicationMetadataDisplay,
  type HomepageMetadataDisplay,
} from './lookup-homepage-metadata-display.mts';
import {
  validHttpDeliveryMetadata,
  validPagePublicationMetadata,
} from './homepage-metadata-contract.mts';
import { normalizeExplicitIsoTimestamp } from '../packages/evidence/observation.mts';
import { LOOKUP_TLS_PORT } from '../packages/analysis/lookup-network-evidence-bounds.mts';
import { scopedLookupTls } from '../packages/evidence/lookup-tls-observation.mts';
import { lookupTlsLeafObservation, type LookupTlsLeafObservation } from '../packages/evidence/tls-leaf-observation.mts';
import { dnsAddressFamilyEvidence, dnsQueryLimited, lookupAddressObservation, lookupMxObservation, type LookupAddressObservation, type LookupMxObservation } from '../packages/evidence/dns-query-outcome.mts';
import { CLI_LOOKUP_SCHEMA } from '../packages/contracts/cli-lookup.mts';
import { compactHttpObservation, type CompactHttpSummary } from '../packages/cases/http-summary.mts';
import { lookupEvidenceJsonText, RESTORATION_AWARE_LOOKUP_EVIDENCE_SCHEMA_VERSION } from '../packages/contracts/lookup-evidence.mts';
import { MAX_TECHNOLOGY_FINDINGS } from './lookup-child-profile-fields.mts';
import { registrationReadings, type RegistrationReadings } from '../packages/evidence/registration-field-candidates.mts';
import { selectRegistrationCreation } from '../packages/evidence/prior-registration.mts';
import { DATE_ONLY_ORDER_UNKNOWN, registrationDate, type RegistrationDateField } from '../packages/evidence/registry-dates.mts';
import { replayRegistrationTime, validPortableRegistrationTimes } from './lookup-registration-times.mts';
import { lookupEvidenceScope, UNRELATED_DECISION_NOTE } from './lookup-evidence-scope.mts';
import { clockIssueSummary, portableLookupObservations } from './lookup-observation-times.mts';
import { describeRegistryExpiryEvents } from '../packages/evidence/registry-expiry-events.mts';
import { normalizeDomain, normalizeEvidenceDomain } from '../packages/evidence/domain-name.mts';
import { sha256ArtifactBytes } from '../packages/evidence/artifact-integrity.mts';
import { normalizeWebCollectionQuality, type WebCollectionQuality } from '../packages/evidence/collection-quality.mts';
import { lookupEvidenceReplayPageFactComparable, sourceEligibility } from '../packages/evidence/evidence-eligibility.mts';
import {
  completePublishedNameservers, hasMultipleRegistrars, publishedValueLimited, publishedRegistration, registrationPublicationMatchesDomain, registrationPublications, registrationSourceState, resolverNameservers, whoisPublicationLeads,
} from '../packages/evidence/registration-nameservers.mts';
import { caseNameserverSet } from '../packages/cases/case-evidence-quality.mts';
import { createPageBaseline } from '../packages/workspace/page-baseline.mts';
import type { DnsChangeObservation } from '../packages/investigation/dns-change-verification.mts';
export { LOOKUP_EVIDENCE_REPLAY_PAGE_FACT_FIELDS, lookupEvidenceReplayPageFactComparable } from '../packages/evidence/evidence-eligibility.mts';

export const LOOKUP_EVIDENCE_REPLAY_MAX_BYTES = LOOKUP_EVIDENCE_PORTABLE_MAX_BYTES;
export const LOOKUP_EVIDENCE_REPLAY_MAX_ENTRIES = LOOKUP_EVIDENCE_PORTABLE_MAX_ENTRIES;

export type LookupEvidenceReplaySource = Readonly<{
  id: string;
  label: string;
  state: string;
  complete: boolean | null;
  observedAt: string | null;
  limitations: readonly string[];
}>;

export type LookupEvidenceReplayFact = Readonly<{
  id: string;
  label: string;
  value: string;
  sourceId: string;
  source: string;
  sourceState: string;
  sourceComplete: boolean | null;
}>;

export type LookupEvidenceReplay = Readonly<{
  version: 1;
  schemaVersion: number;
  digestSha256: string;
  digestVerified: boolean;
  exportedAt: string;
  generatorVersion: string | null;
  target: string;
  observationHostname?: string | null;
  /** Response origin only when the selected export retained evidence that page bytes were inspected there. */
  pageResponseOrigin?: string;
  pageResponseSummary?: Readonly<Pick<CompactHttpSummary, 'httpSummaryVersion' | 'httpEvidenceStatus' | 'httpResponseStatus' | 'httpFinalOrigin'>>;
  webObservationMode?: 'selected_url';
  /** Retained web collection quality; absent from exports that predate it. */
  webCollection?: WebCollectionQuality;
  /**
   * Creation date from a successful, complete registration source, for
   * inferences. The displayed Created fact may come from a less complete source.
   */
  registrationCreation?: Readonly<{ createdAt: string; source: string }>;
  /** Requested only by the temporary Brand portfolio review, never an export field. */
  recoveryPublication?: RecoveryPublication;
  registrationExpiry?: Readonly<{ domain: string; observedAt: string | null; sourceState: string;
    events: ReturnType<typeof describeRegistryExpiryEvents> }>;
  /** Requested only by offline DNS change verification, never an export field. */
  dnsChangeObservation?: DnsChangeObservation;
  /** Requested explicitly for a selected claim check; the resolver MX answer for the observed hostname. */
  mxObservation?: LookupMxObservation;
  /** Requested with the MX answer for a selected claim check; each address family stays separate. */
  addressObservations?: Readonly<{ a: LookupAddressObservation; aaaa: LookupAddressObservation }>;
  /** Requested for a selected claim check; the leaf certificate SHA-256 with its hostname and source time. */
  tlsLeafObservation?: LookupTlsLeafObservation;
  deploymentSample?: ReturnType<typeof lookupDeploymentSample>;
  /**
   * Requested by the selected-reference page comparison: the validated page fingerprints for the observed host and
   * the external-form cue, which is null when an incomplete page collection cannot establish its absence.
   */
  pageComparisonMaterial?: Readonly<{ hostname: string | null; baseline: ReturnType<typeof createPageBaseline>; hasExternalFormAction: boolean | null }>;
  caseDomain: string | null;
  targetType: string;
  availability: string;
  confidence: string;
  /** Complete registry publication from the source selected for the nameserver fact; not a display value. */
  publishedNameservers?: readonly string[];
  /** Requested with the nameserver set: RDAP did not name this domain, so WHOIS supplied the registration facts. */
  rdapPassedOver?: true;
  /** Requested by the field history: what each retained publication states for a field, and which one this export shows. */
  registrationReadings?: RegistrationReadings;
  /** Local comparison only. Never return the unclipped text or put these keys in the CLI view. */
  comparisonKeys?: Readonly<Record<string, string>>;
  /** Requested by the browser Case handoff; contains only facts with the snapshot's source time. */
  caseEvidence?: Readonly<Record<string, unknown>>;
  sources: readonly LookupEvidenceReplaySource[];
  facts: readonly LookupEvidenceReplayFact[];
  contradictions: readonly string[];
  unknowns: readonly string[];
  recommendedSteps: readonly string[];
  pagePublicationMetadata: HomepageMetadataDisplay | null;
  httpDeliveryMetadata: HomepageMetadataDisplay | null;
  graph: LookupAssetGraph;
  limitations: readonly string[];
}>;

type JsonRecord = Record<string, unknown>;
type SourceDescriptor = Readonly<{
  id: string;
  label: string;
  value: unknown;
  fallbackObservedAt?: unknown;
}>;

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]|\p{Default_Ignorable_Code_Point}/gu;
const MAX_SOURCES = 16;
const MAX_FACTS = 20;
export const REPLAY_FACT_PREVIEW = 300;
const MAX_COMPARISON_TEXT = 8_192;
const MAX_LIMITATIONS = 24;
const SHA256_RE = /^[a-f0-9]{64}$/u;
const RDAP_STATES = new Set(['success', 'partial', 'error', 'unsupported', 'not_found', 'skipped', 'disabled']);
const WHOIS_STATES = new Set(['complete', 'partial', 'error', 'unsupported', 'not_found', 'skipped', 'disabled']);

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : {};
}

function sameJsonValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left)
      && Array.isArray(right)
      && left.length === right.length
      && left.every((item, index) => sameJsonValue(item, right[index]));
  }
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  const leftRecord = left as JsonRecord;
  const rightRecord = right as JsonRecord;
  const leftKeys = Object.keys(leftRecord).sort();
  const rightKeys = Object.keys(rightRecord).sort();
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key, index) => key === rightKeys[index]
      && sameJsonValue(leftRecord[key], rightRecord[key]));
}

function validateCurrentPrivacyBoundary(
  schemaVersion: number,
  rdap: JsonRecord,
  whois: JsonRecord,
  availability: unknown,
  registryInsights: unknown,
): void {
  try {
    if (!sameJsonValue(rdap, projectLookupEvidenceRdapSourcePublication(rdap))
      || !sameJsonValue(whois, projectLookupEvidenceWhoisSourcePublication(whois, schemaVersion))
      || (rdap.status !== 'error'
        && !sameJsonValue(rdap.parsed, projectLookupEvidenceRdapPublication(rdap.parsed)))
      || (whois.status !== 'error'
        && !sameJsonValue(whois.parsed, projectLookupEvidenceWhoisPublication(whois.parsed, schemaVersion)))
      || !sameJsonValue(availability, projectLookupEvidenceAvailability(availability))
      || !sameJsonValue(registryInsights, projectLookupEvidenceRegistryInsights(registryInsights))) {
      throw new Error('invalid current projection');
    }
  } catch {
    throw new Error(`Lookup evidence schema ${schemaVersion} violates its privacy-minimised publication boundary.`);
  }
}

function text(value: unknown, maximum = 320): string {
  return String(value ?? '')
    .replace(CONTROL_CHARACTERS, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, maximum);
}

function timestamp(value: unknown): string | null {
  return normalizeExplicitIsoTimestamp(value);
}

/** A destination alias is supplied separately; never infer a port or SNI from the plan. */
export function lookupDeploymentSample(input: unknown, domain: string, saved: string) {
  const availability = record(input);
  const tls = record(availability.tls);
  const subject = availability.domain === undefined || availability.domain === domain
    ? lookupObservationHostname({ ...availability, domain: availability.domain ?? domain }) : null;
  const leaf = claimObservationAtExport(lookupTlsLeafObservation(availability, domain), saved);
  return {
    hostname: subject,
    sni: typeof tls.sniHost === 'string' && tls.sniHost.length <= 253 ? tls.sniHost : null,
    port: tls.port === LOOKUP_TLS_PORT ? tls.port : null,
    observedAt: leaf.source === 'tls' ? leaf.observedAt : null,
    fingerprint: leaf.complete ? leaf.fingerprintSha256 : null,
  };
}

function claimObservationAtExport<T extends Readonly<{ observedAt: string | null; complete: boolean }>>(observation: T, exportedAt: string): T {
  return observation.observedAt && Date.parse(observation.observedAt) <= Date.parse(exportedAt)
    ? observation : { ...observation, observedAt: null, complete: false };
}

function stringList(value: unknown, count = 8, maximum = 300): string[] {
  if (!Array.isArray(value)) return [];
  const output: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const normalized = text(item, maximum);
    if (!normalized || seen.has(normalized)) continue;
    output.push(normalized);
    seen.add(normalized);
    if (output.length >= count) break;
  }
  return output;
}

function unique(values: readonly string[], maximum: number): string[] {
  return [...new Set(values.filter(Boolean))].slice(0, maximum);
}

function humanList(values: readonly number[]): string {
  if (values.length <= 1) return String(values[0] ?? '');
  return `${values.slice(0, -1).join(', ')} or ${values.at(-1)}`;
}

function sourceState(value: JsonRecord): string {
  return text(
    value.state
      ?? value.status
      ?? value.outcome
      ?? (Object.keys(value).length ? 'reported' : 'unavailable'),
    64,
  ).replaceAll('_', ' ');
}

function source(descriptor: SourceDescriptor): LookupEvidenceReplaySource {
  const value = record(descriptor.value);
  const state = sourceState(value);
  const rawObservedAt = value.observedAt
    ?? value.fetchedAt
    ?? value.queriedAt
    ?? descriptor.fallbackObservedAt;
  const observedAt = timestamp(rawObservedAt);
  if (rawObservedAt !== undefined && rawObservedAt !== null && !observedAt) {
    throw new Error(`Lookup evidence ${descriptor.label} timestamp is invalid or lacks an explicit timezone.`);
  }
  return {
    id: descriptor.id,
    label: descriptor.label,
    state,
    complete: value.truncated === true ? false : typeof value.complete === 'boolean' ? value.complete : null,
    observedAt,
    limitations: stringList(value.limitations),
  };
}

function replayFact(
  replay: LookupEvidenceReplay,
  id: string,
): LookupEvidenceReplayFact | undefined {
  return replay.facts.find((item) => item.id === id);
}

function replayBoolean(value: string | undefined): boolean | null {
  if (value === 'true' || value === 'Observed') return true;
  if (value === 'false' || value === 'Not observed') return false;
  return null;
}

function replayOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password
      ? parsed.origin
      : null;
  } catch {
    return null;
  }
}

function buildLookupReplayCaseEvidence(
  replay: LookupEvidenceReplay,
  registrationNames: Readonly<Record<string, unknown>>,
  availability: Record<string, unknown>,
): Record<string, unknown> | null {
  const observedAt = (id: string) => {
    const source = replay.sources.find(item => item.id === id);
    if (!source?.observedAt || source.observedAt > replay.exportedAt || !sourceEligibility(source).eligible) return null;
    if (id === 'rdap' || id === 'whois') {
      if (!registrationPublicationMatchesDomain(registrationNames[id], replay.caseDomain)) return null;
    }
    return source.observedAt;
  };
  // One Case snapshot has one observation clock. Prefer the registry observation,
  // then use a dated web observation when no registry observation can be retained.
  // Other times are still available in replay and on independently dated pins.
  const capturedAt = observedAt('rdap') ?? observedAt('whois')
    ?? (replayFact(replay, 'website.final-url') || replayFact(replay, 'website.activity') ? observedAt('http') : null)
    ?? (replay.pageResponseOrigin ? observedAt('page-identity') : null);
  if (!capturedAt) return null;
  const value = (id: string) => {
    const fact = replayFact(replay, id);
    return fact && fact.sourceComplete !== false && observedAt(fact.sourceId) === capturedAt ? fact.value : undefined;
  };
  const pageValue = (id: string) => replay.pageResponseOrigin ? value(id) : undefined;
  const { source, state } = availability;
  // A sale assessment can depend on the subsequent page fetch. Do not backdate it to the registry answer.
  const availabilityAt = (source === 'rdap' || source === 'whois') && observedAt(source) === capturedAt
    && (state !== 'for_sale' || observedAt('http') === capturedAt);
  const snapshot = {
    source: 'import',
    capturedAt,
    inputHostname: replay.target,
    ...(replay.schemaVersion >= HOSTNAME_SCOPED_LOOKUP_EVIDENCE_SCHEMA_VERSION && replay.observationHostname
      ? { observationHostname: replay.observationHostname } : {}),
    ...(replay.webObservationMode ? { webObservationMode: replay.webObservationMode } : {}),
    scanDepth: 'unknown',
    availability: availabilityAt ? text(state, 64) || null : null,
    confidence: availabilityAt ? text(availability.confidence, 64) || null : null,
    registrar: value('registration.registrar') ?? null,
    createdDate: value('registration.created') ?? null,
    expiryDate: value('registration.expires') ?? null,
    nameservers: caseNameserverSet(value('registration.nameservers') === undefined ? null : replay.publishedNameservers),
    activityStatus: value('website.activity') ?? null,
    httpFinalOrigin: replayOrigin(value('website.final-url')),
    pageTitle: pageValue('page.title') ?? null,
    hasPasswordField: replayBoolean(pageValue('page.password-field')),
    hasExternalFormAction: replayBoolean(pageValue('page.external-form-action')),
    hasExternalPasswordForm: replayBoolean(pageValue('page.external-password-form')),
    phishingLanguageMatch: pageValue('page.phishing-language') ?? null,
    ...(observedAt('http') === capturedAt ? replay.pageResponseSummary : {}),
  };
  // A timestamp and a target alone do not constitute a dated assessment.
  return snapshot.availability && snapshot.availability !== 'unknown'
    || snapshot.registrar || snapshot.createdDate || snapshot.expiryDate || snapshot.nameservers.length
    || snapshot.activityStatus || snapshot.httpFinalOrigin || snapshot.pageTitle
    || snapshot.hasPasswordField !== null || snapshot.hasExternalFormAction !== null
    || snapshot.hasExternalPasswordForm !== null || snapshot.phishingLanguageMatch
    || snapshot.httpEvidenceStatus ? snapshot : null;
}

function comparisonContradictions(value: unknown, label: string, current?: ReturnType<typeof compareRegistrySources>) {
  const comparison = record(value);
  const fields = Array.isArray(comparison.fields) ? comparison.fields.slice(0, 24) : [];
  return fields.flatMap((item) => {
    const field = record(item);
    if (text(field.status, 64) !== 'conflict') return [];
    const fieldLabel = text(field.label, 120) || 'Registration field';
    if (current && ['Created', 'Expires', 'Last updated'].includes(fieldLabel)
      && !current.fields.some(item => item.label === fieldLabel && item.status === 'conflict')) return [];
    return [`${label}: ${fieldLabel} differs between the compared publications.`];
  });
}

function validateDocumentShape(value: unknown): void {
  try {
    assertLookupEvidencePortableTree(value);
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'The evidence file exceeds the portable structure limits.';
    throw new Error(detail.replace(/^Lookup evidence/u, 'Lookup evidence replay'));
  }
}

export async function parseLookupEvidenceReplay(
  input: string | Uint8Array,
  options: Readonly<{ expectedSha256?: string; includeRegistrationExpiry?: true; includeRecovery?: true; includeDnsChangeObservation?: true; includeMxObservation?: true; includeAddressObservations?: true; includeTlsLeafObservation?: true; includeDeployment?: true; includePageComparison?: true; includeCasePageContext?: true; includePublishedNameservers?: true; includeRegistrationReadings?: true }> = {},
): Promise<LookupEvidenceReplay> {
  if (input.length > LOOKUP_EVIDENCE_REPLAY_MAX_BYTES) throw new Error('Lookup evidence replay files are limited to 5 MB.');
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  if (!bytes.byteLength) throw new Error('The evidence file is empty.');
  if (bytes.byteLength > LOOKUP_EVIDENCE_REPLAY_MAX_BYTES) {
    throw new Error('Lookup evidence replay files are limited to 5 MB.');
  }
  let serialized: string;
  try {
    serialized = lookupEvidenceJsonText(typeof input === 'string' ? input
      : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    throw new Error('The evidence file is not valid UTF-8.');
  }
  let parsed: unknown;
  try {
    scanBoundedJson(serialized, {
      maximumDepth: LOOKUP_EVIDENCE_PORTABLE_MAX_DEPTH,
      maximumKeys: LOOKUP_EVIDENCE_PORTABLE_MAX_ENTRIES,
      maximumValues: LOOKUP_EVIDENCE_PORTABLE_MAX_ENTRIES,
      maximumContainerItems: LOOKUP_EVIDENCE_PORTABLE_MAX_ARRAY_ITEMS,
    });
    parsed = JSON.parse(serialized);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : '';
    if (detail.startsWith('Artefact JSON ')) {
      throw new Error(detail.replace(/^Artefact JSON/u, 'Lookup evidence replay'));
    }
    throw new Error('The selected file is not valid JSON.');
  }
  validateDocumentShape(parsed);
  const expectedSha256 = options.expectedSha256?.trim().toLowerCase() ?? '';
  if (expectedSha256 && !SHA256_RE.test(expectedSha256)) {
    throw new Error('The expected SHA-256 checksum must contain exactly 64 hexadecimal characters.');
  }
  // The leading UTF-8 marker is still part of the file identity.
  const digestSha256 = (await sha256ArtifactBytes(bytes)).slice('sha256:'.length);
  if (expectedSha256 && expectedSha256 !== digestSha256) {
    throw new Error('The evidence file does not match the expected SHA-256 checksum.');
  }
  const document = record(parsed);
  if (document.schema === CLI_LOOKUP_SCHEMA) {
    throw new Error('This is a private CLI Lookup, not a browser replay. Keep the original and create evidence.json with: whoisleuth export lookup.json --output evidence.json');
  }
  if (document.schema !== LOOKUP_EVIDENCE_SCHEMA) {
    throw new Error('The selected file is not a WHOISleuth Lookup evidence export.');
  }
  if (!SUPPORTED_LOOKUP_EVIDENCE_SCHEMA_VERSIONS.some((version) => version === document.schemaVersion)) {
    throw new Error(`Only Lookup evidence schemas ${humanList(SUPPORTED_LOOKUP_EVIDENCE_SCHEMA_VERSIONS)} can be replayed by this build.`);
  }
  const schemaVersion = Number(document.schemaVersion);
  const exportedAt = timestamp(document.generatedAt);
  if (!exportedAt) throw new Error('The evidence export timestamp is missing or invalid.');
  const application = record(document.application);
  const generatorVersion = text(application.version, 128) || null;

  const query = record(document.query);
  const diagnostics = record(document.diagnostics);
  const analysis = record(document.analysis);
  if (record(analysis.registryInsights).version !== lookupEvidenceRegistryInsightsVersion(schemaVersion)) {
    throw new Error('Lookup evidence registry interpretation does not match its schema version.');
  }
  const clocks = portableLookupObservations(schemaVersion, {
    sources: record(document.sources), diagnostics, availability: record(analysis.availability),
  }, analysis.registrarStanding, exportedAt);
  if (!clocks) throw new Error('Lookup evidence observation times contradict the export or its diagnostics.');
  const { sources, issues } = clocks;
  const retained = record(clocks.availability);
  const scope = lookupEvidenceScope(schemaVersion, query, retained, sources);
  if (scope === 'refused') {
    throw new Error('Lookup evidence observation hostname does not match its collection contract.');
  }
  // Every later projection reads this record. An unrecorded domain establishes no scope.
  const decisionWithheld = scope === 'withheld';
  const availability: JsonRecord = decisionWithheld ? { domain: null } : retained;
  const rdap = record(sources.rdap);
  const whois = record(sources.whois);
  const rdapDiagnosticState = text(record(diagnostics.rdap).status, 40);
  const whoisDiagnosticState = text(record(diagnostics.whois).status, 40);
  const rdapSourceState = text(rdap.status, 40);
  const whoisSourceState = text(whois.status, 40);
  if (!RDAP_STATES.has(rdapDiagnosticState) || !WHOIS_STATES.has(whoisDiagnosticState)) {
    throw new Error('Lookup evidence source states contradict their retained diagnostics.');
  }
  if (rdapSourceState !== rdapDiagnosticState || whoisSourceState !== whoisDiagnosticState) {
    throw new Error('Lookup evidence source states contradict their retained diagnostics.');
  }
  const rdapPublicationAvailable = ['success', 'partial'].includes(rdapDiagnosticState);
  const whoisPublicationAvailable = ['complete', 'partial'].includes(whoisDiagnosticState);
  const retainedRdapParsed = record(rdap.parsed);
  const retainedWhoisParsed = record(whois.parsed);
  const rdapParsed = rdapPublicationAvailable ? publishedRegistration(record(diagnostics.rdap), rdap) : {};
  const whoisParsed = whoisPublicationAvailable ? publishedRegistration(record(diagnostics.whois), whois) : {};
  if ((rdapDiagnosticState === 'success' && Object.keys(retainedRdapParsed).length === 0)
    || (!rdapPublicationAvailable && Object.keys(retainedRdapParsed).length > 0)) {
    throw new Error('Lookup evidence RDAP publication state is inconsistent with its retained data.');
  }
  if ((whoisDiagnosticState === 'complete' && Object.keys(retainedWhoisParsed).length === 0)
    || (!whoisPublicationAvailable && Object.keys(retainedWhoisParsed).length > 0)) {
    throw new Error('Lookup evidence WHOIS publication state is inconsistent with its retained data.');
  }
  for (const clock of [rdap.fetchedAt, whois.queriedAt]) {
    if (clock != null && !timestamp(clock)) throw new Error('Registration timestamp is invalid or lacks an explicit timezone.');
  }
  if (!validPortableRegistrationTimes(schemaVersion, diagnostics, sources, exportedAt)) {
    throw new Error('Lookup evidence registration observation times contradict their diagnostics.');
  }
  const times = {
    rdap: replayRegistrationTime('rdap', rdap, record(diagnostics.rdap), exportedAt),
    whois: replayRegistrationTime('whois', whois, record(diagnostics.whois), exportedAt),
  };
  const replayRdap = schemaVersion >= PRIVACY_MINIMIZED_LOOKUP_EVIDENCE_SCHEMA_VERSION
    ? rdapSourceState === 'error'
      ? { status: rdapDiagnosticState, error: rdap.error, attempts: rdap.attempts }
      : {
          status: rdapDiagnosticState,
          endpoint: rdap.endpoint,
          transportSecurity: rdap.transportSecurity,
          httpStatus: rdap.httpStatus,
          fetchedAt: times.rdap.observedAt,
          attempts: rdap.attempts,
          parsed: rdapPublicationAvailable ? rdap.parsed ?? null : null,
        }
    : {
        ...rdap,
        fetchedAt: times.rdap.observedAt,
        status: rdapDiagnosticState,
        parsed: rdapPublicationAvailable ? rdap.parsed ?? null : null,
        raw: rdapPublicationAvailable ? rdap.raw ?? null : null,
      };
  const replayWhois = schemaVersion >= PRIVACY_MINIMIZED_LOOKUP_EVIDENCE_SCHEMA_VERSION
    ? whoisSourceState === 'error'
      ? { status: whoisDiagnosticState, error: whois.error }
      : {
          status: whoisDiagnosticState,
          queriedAt: times.whois.observedAt,
          authoritativeHop: whois.authoritativeHop,
          failedHop: whois.failedHop,
          conflictingHop: whois.conflictingHop,
          parsed: whoisPublicationAvailable ? whois.parsed ?? null : null,
          chain: whoisPublicationAvailable && Array.isArray(whois.chain) ? whois.chain : [],
        }
    : {
        ...whois,
        queriedAt: times.whois.observedAt,
        status: whoisDiagnosticState,
        parsed: whoisPublicationAvailable ? whois.parsed ?? null : null,
        chain: whoisPublicationAvailable && Array.isArray(whois.chain) ? whois.chain : [],
      };
  const registrationStates = {
    rdap: registrationSourceState(record(diagnostics.rdap), replayRdap),
    whois: registrationSourceState(record(diagnostics.whois), replayWhois),
  };
  const dns = record(availability.dns);
  const http = record(availability.http);
  const handshake = record(availability.tls);
  const tls: JsonRecord = query.type === 'domain' ? record(scopedLookupTls(availability, String(query.registrableDomain))) : handshake;
  const pageIdentity = record(availability.pageIdentity);
  const httpResponse = record(http.response);
  const pagePublicationValue = pageIdentity.publicationMetadata;
  const httpDeliveryValue = httpResponse.deliveryMetadata;
  if (schemaVersion < PRIVACY_MINIMIZED_LOOKUP_EVIDENCE_SCHEMA_VERSION
    && (pagePublicationValue !== undefined || httpDeliveryValue !== undefined)) {
    throw new Error('Legacy Lookup evidence cannot contain homepage metadata introduced by a newer schema.');
  }
  if (pagePublicationValue !== undefined && !validPagePublicationMetadata(pagePublicationValue)) {
    throw new Error('Lookup evidence publication metadata is malformed or unsupported.');
  }
  if (pagePublicationValue !== undefined && !['success', 'partial'].includes(String(pageIdentity.status))) {
    throw new Error('Lookup evidence publication metadata contradicts its parent source state.');
  }
  if (httpDeliveryValue !== undefined && !validHttpDeliveryMetadata(httpDeliveryValue)) {
    throw new Error('Lookup evidence delivery metadata is malformed or unsupported.');
  }
  if (httpDeliveryValue !== undefined && !['success', 'partial'].includes(String(http.status))) {
    throw new Error('Lookup evidence delivery metadata contradicts its parent source state.');
  }
  const pagePublicationMetadata = publicationMetadataDisplay(pagePublicationValue);
  const httpDeliveryMetadata = deliveryMetadataDisplay(httpDeliveryValue);
  const technology = record(availability.technologyProfile);
  const securityPosture = record(availability.securityPosture);
  const structuredDataIdentity = record(availability.structuredDataIdentity);
  const registrarStandingValue = analysis.registrarStanding;
  if (schemaVersion < REGISTRAR_STANDING_LOOKUP_EVIDENCE_SCHEMA_VERSION
    && registrarStandingValue !== undefined) {
    throw new Error('Legacy Lookup evidence cannot contain registrar standing introduced by a newer schema.');
  }
  if (schemaVersion >= REGISTRAR_STANDING_LOOKUP_EVIDENCE_SCHEMA_VERSION
    && registrarStandingValue !== null
    && !validRegistrarStanding(registrarStandingValue)) {
    throw new Error('Lookup evidence registrar standing is malformed or unsupported.');
  }
  let registrarStanding = validRegistrarStanding(registrarStandingValue) ? registrarStandingValue : null;
  if (registrarStanding && !registrarStandingObservedBy(registrarStanding, exportedAt)) {
    throw new Error('Lookup evidence registrar standing was observed after the export time.');
  }
  if (registrarStanding
    && registrarStanding.ianaId !== retainedRegistrarIanaId(rdapParsed, whoisParsed)) {
    throw new Error('Lookup evidence registrar standing does not match its retained registration sources.');
  }
  if (registrarStanding && registrarStanding.ianaId !== scopedRegistrarIanaId(query.registrableDomain, rdapParsed, whoisParsed)) registrarStanding = null;
  const registrarAccreditation = registrarStanding ? registrarStanding.accreditation : null;
  const registrarCompliance = registrarStanding ? registrarStanding.compliance : null;
  const sourceDescriptors: SourceDescriptor[] = [
    { id: 'submitted-query', label: 'Submitted query', value: { state: 'provided', complete: true, observedAt: exportedAt } },
    { id: 'rdap', label: 'Registry RDAP', value: replayRdap, fallbackObservedAt: times.rdap.observedAt },
    { id: 'whois', label: 'WHOIS', value: replayWhois, fallbackObservedAt: times.whois.observedAt },
    { id: 'reverse-dns', label: 'Reverse DNS', value: sources.reverseDns },
    { id: 'network-context', label: 'Observed network context', value: sources.network },
    { id: 'dns', label: 'DNS', value: dns },
    { id: 'http', label: 'HTTP', value: http },
    { id: 'tls', label: 'TLS', value: tls },
    { id: 'page-identity', label: 'Page identity', value: pageIdentity },
    { id: 'technology', label: 'Technology profile', value: technology },
    { id: 'security-posture', label: 'Passive security posture', value: securityPosture },
    { id: 'security-txt', label: 'security.txt', value: sources.securityTxt },
    { id: 'sslbl', label: 'SSLBL snapshot comparison', value: sources.sslbl },
    ...(registrarAccreditation ? [{
      id: 'registrar-accreditation',
      label: 'IANA registrar accreditation',
      value: {
        state: registrarAccreditation.sourceHealth === 'current' && registrarAccreditation.state !== 'unknown'
          ? 'success'
          : registrarAccreditation.sourceHealth,
        observedAt: registrarAccreditation.observedAt,
        complete: registrarAccreditation.sourceHealth === 'current',
        limitations: registrarStanding?.limitations ?? [],
      },
    }] : []),
    ...(registrarCompliance ? [{
      id: 'registrar-compliance',
      label: 'ICANN registrar compliance notices',
      value: {
        state: registrarCompliance.sourceHealth === 'current'
          ? 'success'
          : registrarCompliance.sourceHealth,
        observedAt: registrarCompliance.reviewedAt,
        complete: registrarCompliance.sourceHealth === 'current',
        limitations: registrarStanding?.limitations ?? [],
      },
    }] : []),
  ];
  const registryNames = { rdap: rdapParsed.domain, whois: whoisParsed.domainName };
  // An unmatched publication stays visible as incomplete when WHOIS cannot lead instead.
  const namesDomain = (id: keyof typeof registryNames) => registrationPublicationMatchesDomain(registryNames[id], query.registrableDomain);
  const registrationIds: readonly (keyof typeof registryNames)[] = query.type === 'domain'
    && whoisPublicationLeads(query.registrableDomain, registryNames.rdap, registryNames.whois)
    ? ['whois', 'rdap'] : ['rdap', 'whois'];
  // Source context only. A name that is unreadable, or another spelling of this domain, is not repeated.
  const identityNotes = (id: string, label: string, state: string) => {
    if (query.type !== 'domain' || (id !== 'rdap' && id !== 'whois')
      || !['success', 'complete', 'partial'].includes(state) || namesDomain(id)) return [];
    const named = normalizeEvidenceDomain(registryNames[id]);
    const different = named && named !== normalizeEvidenceDomain(query.registrableDomain);
    return [`The retained ${label} publication does not identify the Lookup registration domain.${different ? ` It names ${named}.` : ''}`];
  };
  const replaySources = sourceDescriptors
    .map(source)
    .map((item) => {
      if (Object.hasOwn(issues, item.id)) {
        return { ...item, complete: false, observedAt: null, limitations: [
          ...clockIssueSummary({ [item.id]: issues[item.id as keyof typeof issues] }), ...item.limitations,
        ].slice(0, 8) };
      }
      const unmatched = identityNotes(item.id, item.label, item.state);
      const clock = item.id === 'rdap' || item.id === 'whois' ? times[item.id] : null;
      if (clock?.ambiguous || clock?.afterExport) {
        return { ...item, complete: false, observedAt: null, limitations: [
          clock.afterExport
            ? 'The reported time is later than the export. It cannot date the publication.'
            : 'This earlier export does not establish a consistent observation time. It cannot date the publication.',
          ...unmatched, ...item.limitations,
        ].slice(0, 8) };
      }
      const limited = item.id === 'rdap' && registrationStates.rdap !== rdapDiagnosticState
        || item.id === 'whois' && registrationStates.whois !== whoisDiagnosticState;
      return unmatched.length || limited ? { ...item, complete: false, limitations: [...unmatched, ...item.limitations].slice(0, 8) } : item;
    })
    .slice(0, MAX_SOURCES);
  if (schemaVersion >= PRIVACY_MINIMIZED_LOOKUP_EVIDENCE_SCHEMA_VERSION) {
    validateCurrentPrivacyBoundary(
      schemaVersion,
      rdap,
      whois,
      analysis.availability,
      analysis.registryInsights,
    );
  }
  const replaySourcesById = new Map(replaySources.map((item) => [item.id, item]));
  const registrationNotes: string[] = [];
  const dateCandidates = (field: RegistrationDateField) => registrationIds.map((id) => {
    const item = replaySourcesById.get(id);
    const date = registrationDate(id === 'rdap' ? rdapParsed : whoisParsed, field, item?.observedAt, exportedAt);
    if (field === 'createdDate' && date.dateOnlyOrderUnknown && item && namesDomain(id)) {
      registrationNotes.push(`${item.label} creation date ${date.value}: ${DATE_ONLY_ORDER_UNKNOWN}`);
    }
    return [id, date.value, date.complete] as const;
  });
  const created = dateCandidates('createdDate');
  const registrationCreation = selectRegistrationCreation(created.flatMap(([id, value, complete]) => {
    const item = replaySourcesById.get(id);
    return item && complete ? [{ source: item.label, value, sourceState: item.state, complete: item.complete }] : [];
  }));
  const webCollection = normalizeWebCollectionQuality(availability.webCollectionQuality);
  const pageComparable = (factId: string) => lookupEvidenceReplayPageFactComparable(
    { ...(webCollection ? { webCollection } : {}), sources: replaySources }, factId);
  // A negative page cue from an incomplete page collection is a fallback, not an
  // observed absence, so it is left out as the Case evidence model does.
  const pageCue = (factId: string, value: unknown) => (value === false && !pageComparable(factId) ? null : value);

  const facts: LookupEvidenceReplayFact[] = [];
  const comparisonKeys: Record<string, string> = {};
  const fullValues = new Map<string, string>();
  function addFact(id: string, label: string, ...candidates: (readonly [sourceId: string, value: unknown, complete?: boolean])[]) {
    if (facts.length >= MAX_FACTS) return;
    for (const [sourceId, raw, complete] of candidates) {
      const source = replaySourcesById.get(sourceId);
      if (!source) continue;
      const item = record(raw);
      const scalar = raw && typeof raw === 'object' ? item.name ?? item.org ?? item.handle ?? item.value : raw;
      const value = Array.isArray(raw) ? stringList(raw, 12, 160).join(', ') : text(scalar, REPLAY_FACT_PREVIEW);
      if (!value) continue;
      if ((id === 'website.final-url' || value.length === REPLAY_FACT_PREVIEW)
        && typeof scalar === 'string' && scalar.length <= MAX_COMPARISON_TEXT) {
        const full = text(scalar, MAX_COMPARISON_TEXT);
        if (id === 'website.final-url') {
          try { fullValues.set(id, new URL(full).href); } catch { /* Incomplete comparison. */ }
        } else fullValues.set(id, full);
      }
      facts.push({ id, label, value, sourceId, source: source.label, sourceState: source.state,
        sourceComplete: complete === false ? false : source.complete });
      return;
    }
  }
  for (const family of ['a', 'aaaa'] as const) {
    const evidence = dnsAddressFamilyEvidence(dns, family);
    if (evidence.value) facts.push({
      id: `dns.${family}`, label: `${family.toUpperCase()} address result`, value: evidence.value,
      sourceId: 'dns', source: 'DNS', sourceState: evidence.state, sourceComplete: !issues.dns && evidence.complete,
    });
  }
  const registrationCandidates = (rdapValue: unknown, whoisValue: unknown) => registrationIds
    .map((id) => [id, id === 'rdap' ? rdapValue : whoisValue] as const);
  addFact('registration.domain', 'Domain',
    ...registrationCandidates(rdapParsed.domain, whoisParsed.domainName),
    // Earlier exports may carry only this key, which never qualifies the publication.
    ['whois', whoisParsed.domain, false],
    ['submitted-query', query.registrableDomain ?? query.submitted]);
  addFact('registration.registrar', 'Registrar', ...registrationIds.map((id) => {
    const publication = id === 'rdap' ? rdapParsed : whoisParsed;
    return [id, hasMultipleRegistrars(publication) ? null : publication.registrar, !publishedValueLimited(publication, 'registrar')] as const;
  }));
  addFact('registration.created', 'Created', ...created);
  addFact('registration.expires', 'Expires', ...dateCandidates('expiryDate'));
  const resolverNames = resolverNameservers(availability, query.registrableDomain);
  addFact('registration.nameservers', 'Nameservers',
    ...registrationCandidates(rdapParsed.nameservers, whoisParsed.nameservers),
    ['dns', resolverNames, !dnsQueryLimited(dns, 'ns')]);
  const nameserverFact = facts.find(fact => fact.id === 'registration.nameservers');
  const nameserverSource = nameserverFact?.sourceId;
  const nameserverPublication = nameserverSource === 'rdap' ? rdapParsed : nameserverSource === 'whois' ? whoisParsed : null;
  const nameserverHealth = nameserverSource ? replaySourcesById.get(nameserverSource) : undefined;
  const includePinContext = options.includePublishedNameservers || options.includeCasePageContext;
  const rdapPassedOver = includePinContext && registrationIds[0] === 'whois' && Object.keys(rdapParsed).length > 0;
  const publishedNameservers = includePinContext
    && query.type === 'domain' && nameserverPublication && nameserverHealth
    ? completePublishedNameservers(nameserverPublication, nameserverHealth, query.registrableDomain,
        nameserverSource === 'rdap' ? rdapParsed.domain : whoisParsed.domainName) : null;
  const readingClock = (id: 'rdap' | 'whois') => {
    const item = replaySourcesById.get(id);
    return { state: item?.state ?? 'not_collected', complete: item?.complete ?? null, observedAt: item?.observedAt ?? null };
  };
  const readings = options.includeRegistrationReadings && query.type === 'domain' ? registrationReadings(
    registrationPublications({ registrableDomain: query.registrableDomain, diagnostics, rdap: { ...replayRdap, parsed: rdapParsed }, whois: { ...replayWhois, parsed: whoisParsed } }),
    { rdap: readingClock('rdap'), whois: readingClock('whois') },
    field => {
      const shown = facts.find(fact => fact.id === `registration.${field}`);
      return shown && { source: shown.source, value: shown.value, sourceState: shown.sourceState, complete: shown.sourceComplete, observedAt: replaySourcesById.get(shown.sourceId)?.observedAt ?? null };
    }, resolverNames) : null;
  if (registrarStanding && registrarAccreditation && registrarCompliance) {
    addFact('registration.registrar-accreditation', 'Registrar accreditation', ['registrar-accreditation', registrarAccreditation.state]);
    addFact('registration.registrar-compliance', 'Registrar compliance context', ['registrar-compliance', registrarStanding.assessment.label]);
  }
  addFact('website.activity', 'Website activity', ['http', availability.activityStatus]);
  addFact('website.final-url', 'Final website URL', ['http', http.finalUrl ?? record(http.response).finalUrl]);
  addFact('tls.connected-address', 'Connected address', ['tls', tls.connectedAddress]);
  addFact('tls.certificate-fingerprint', 'Certificate fingerprint', ['tls', record(tls.certificate).fingerprintSha256]);
  addFact('page.title', 'Page title', ['page-identity', pageIdentity.title ?? availability.pageTitle]);
  addFact('page.password-field', 'Password field', ['page-identity', pageCue('page.password-field', availability.hasPasswordField)]);
  addFact('page.external-form-action', 'External form action', ['page-identity', pageCue('page.external-form-action', availability.hasExternalFormAction)]);
  addFact('page.external-password-form', 'Password form declares external destination', ['page-identity', pageCue('page.external-password-form', availability.hasExternalPasswordForm)]);
  addFact('page.phishing-language', 'Phishing-language cue', ['page-identity', availability.phishingLanguageMatch]);
  const technologyFindings = Array.isArray(technology.findings)
    ? technology.findings.slice(0, MAX_TECHNOLOGY_FINDINGS).map((item) => record(item).name)
    : [];
  addFact('technology.detected', 'Detected technology', ['technology', technologyFindings]);
  if (technologyFindings.length && Array.isArray(technology.findings)
    && technology.findings.length <= MAX_TECHNOLOGY_FINDINGS
    && technologyFindings.every(name => typeof name === 'string' && name.length <= 160 && name.trim())) {
    fullValues.set('technology.detected', JSON.stringify(technologyFindings.map(name => text(name, 160)).sort()));
  }
  for (const [id, full] of fullValues) comparisonKeys[id] = await sha256ArtifactBytes(new TextEncoder().encode(full));

  // Derive current conflicts from the publications, not supplied conclusions.
  // Earlier exports retain their original interpretation except for unsupported date conflicts.
  const current = compareRegistrySources(rdapPublicationAvailable ? rdapParsed : null, whoisPublicationAvailable ? whoisParsed : null, {
    rdapStatus: registrationStates.rdap, whoisStatus: registrationStates.whois,
    rdapFetchedAt: times.rdap.observedAt, whoisQueriedAt: times.whois.observedAt, generatedAt: document.generatedAt,
  });
  const comparison = schemaVersion >= RESTORATION_AWARE_LOOKUP_EVIDENCE_SCHEMA_VERSION ? current : analysis.registryComparison;
  const contradictions = unique([
    ...comparisonContradictions(comparison, 'Registry RDAP and WHOIS', current),
    ...comparisonContradictions(analysis.registrarPublicationComparison, 'Registry and registrar RDAP'),
  ], 16);
  const unknowns = unique(replaySources.flatMap((item) => (
    ['success', 'complete', 'provided'].includes(item.state) && item.complete !== false
      ? []
      : [`${item.label}: ${item.state}${item.complete === false ? ' and incomplete' : ''}.`]
  )), 12);
  const recommendedSteps = unique([
    ...(contradictions.length ? ['Review each contradictory registration field against its separately attributed source evidence.'] : []),
    ...(unknowns.length ? ['Refresh incomplete or unavailable sources in a deliberate live Lookup if current evidence is required.'] : []),
    'Use the retained observation time and file digest when citing this historical evidence.',
    'Record analyst assertions separately from the replayed observations.',
  ], 6);
  const retainedNetworkContext = record(sources.network);
  const networkState = text(retainedNetworkContext.status, 40);
  const networkContext = ['success', 'partial'].includes(networkState) ? retainedNetworkContext : {};
  const graph = buildLookupAssetGraph({
    target: lookupObservationHostname({ ...availability, domain: availability.domain ?? query.registrableDomain }) ?? query.registrableDomain ?? query.submitted,
    registrationDomain: query.registrableDomain,
    observedAt: exportedAt,
    rdapEvidence: replayRdap,
    rdapDiagnostic: diagnostics.rdap,
    rdapParsed,
    dnsEvidence: dns,
    dnsRecords: dns.records,
    observedNetworkContext: networkContext,
    observedNetworkEndpoint: networkContext.endpoint,
    observedNetwork: networkContext.network,
    httpEvidence: http,
    tlsEvidence: tls,
    tlsCertificate: tls.certificate,
    tlsAuthorization: tls.authorization,
    tlsHostname: tls.hostname,
    tlsAltNames: record(tls.certificate).subjectAltNames,
    tlsPublicKey: record(tls.certificate).publicKey,
    tlsIssuer: record(tls.certificate).issuer,
    pageCanonical: pageIdentity.canonical,
    pageOpenGraphUrl: pageIdentity.openGraph,
    pageForms: pageIdentity.forms,
    pageResources: pageIdentity.resources,
    pageIdentity,
    structuredDataIdentity,
  });
  const limitations = unique([
    ...(decisionWithheld ? [UNRELATED_DECISION_NOTE] : []),
    ...clockIssueSummary(issues),
    ...registrationNotes,
    ...replaySources.flatMap((item) => item.limitations),
    ...stringList(availability.limitations, 12),
    ...(pageComparable('page.password-field') ? [] : [webCollection
      ? `Page collection was ${webCollection.page.replaceAll('_', ' ')}, so page results not found are not shown as observed absence.`
      : 'Page collection was not recorded as complete, so page results not found are not shown as observed absence.']),
    'This is a local replay of a deliberate evidence export. It does not refresh any source or establish the target state at import time.',
    'Only bounded normalised facts are shown here. Raw source payloads in the export are not rendered.',
    'Missing or unsupported evidence remains unavailable and is not evidence of absence, safety, or equivalence.',
  ], MAX_LIMITATIONS);

  const registryDiagnostic = {
    ...record(diagnostics.rdap),
    fetchedAt: times.rdap.observedAt,
  };
  const recovery = options.includeRecovery && query.type === 'domain' && typeof query.registrableDomain === 'string'
    ? recoveryPublication(query.registrableDomain, replayRdap, registryDiagnostic, exportedAt) : null;
  const expiryDomain = options.includeRegistrationExpiry && query.type === 'domain' ? normalizeDomain(query.registrableDomain) : null;
  const matchingExpiryPublication = expiryDomain && registrationPublicationMatchesDomain(rdapParsed.domain, expiryDomain);
  const registrationExpiry = expiryDomain ? {
    domain: expiryDomain, sourceState: rdapSourceState,
    observedAt: matchingExpiryPublication ? times.rdap.observedAt : null,
    events: describeRegistryExpiryEvents(matchingExpiryPublication ? rdapParsed : null,
      registrationStates.rdap === 'success' && Boolean(matchingExpiryPublication)),
  } : null;
  const dnsChangeObservation = options.includeDnsChangeObservation && query.type === 'domain'
    ? (await import('../packages/investigation/dns-change-verification.mts')).projectDnsChangeObservation({
        domain: query.registrableDomain, availability, rdap: replayRdap, rdapDiagnostic: registryDiagnostic, exportedAt,
      })
    : null;

  const mxObservation = options.includeMxObservation && query.type === 'domain' && typeof query.registrableDomain === 'string'
    ? claimObservationAtExport(lookupMxObservation(availability, query.registrableDomain), exportedAt) : null;
  const addressObservations = options.includeAddressObservations && query.type === 'domain' && typeof query.registrableDomain === 'string'
    ? Object.freeze({
        a: claimObservationAtExport(lookupAddressObservation(availability, query.registrableDomain, 'a'), exportedAt),
        aaaa: claimObservationAtExport(lookupAddressObservation(availability, query.registrableDomain, 'aaaa'), exportedAt),
      })
    : null;
  const tlsLeafObservation = options.includeTlsLeafObservation && query.type === 'domain' && typeof query.registrableDomain === 'string'
    ? claimObservationAtExport(lookupTlsLeafObservation(availability, query.registrableDomain), exportedAt) : null;
  const pageHostname = availability.domain === undefined || availability.domain === query.registrableDomain
    ? lookupObservationHostname({ ...availability, domain: availability.domain ?? query.registrableDomain }) : null;
  const pageResponseOrigin = pageHostname && (options.includePageComparison || options.includeCasePageContext)
    ? lookupInspectedPageOrigin(http)?.origin : undefined;
  const pageHttp = options.includeCasePageContext && pageResponseOrigin ? compactHttpObservation(http) : null;
  const pageComparisonMaterial = options.includePageComparison && query.type === 'domain' ? Object.freeze({
    hostname: pageHostname,
    baseline: pageHostname ? createPageBaseline(pageHostname, availability) : null,
    hasExternalFormAction: pageHostname && pageComparable('page.external-form-action') && typeof availability.hasExternalFormAction === 'boolean'
      ? availability.hasExternalFormAction : null,
  }) : null;

  const replay: LookupEvidenceReplay = {
    version: 1,
    schemaVersion,
    digestSha256,
    digestVerified: Boolean(expectedSha256),
    exportedAt,
    generatorVersion,
    target: text(query.inputHostname ?? query.submitted ?? query.registrableDomain, 253) || 'Unknown target',
    ...(availability.webObservationMode === 'selected_url' ? { webObservationMode: 'selected_url' as const } : {}),
    ...(webCollection ? { webCollection } : {}),
    ...(registrationCreation ? { registrationCreation } : {}),
    ...(recovery ? { recoveryPublication: recovery } : {}),
    ...(registrationExpiry ? { registrationExpiry } : {}),
    ...(dnsChangeObservation ? { dnsChangeObservation } : {}),
    ...(mxObservation ? { mxObservation } : {}),
    ...(addressObservations ? { addressObservations } : {}),
    ...(tlsLeafObservation ? { tlsLeafObservation } : {}),
    ...(options.includeDeployment && query.type === 'domain' && typeof query.registrableDomain === 'string'
      ? { deploymentSample: lookupDeploymentSample(availability, query.registrableDomain, exportedAt) } : {}),
    ...(pageComparisonMaterial ? { pageComparisonMaterial } : {}),
    ...(pageResponseOrigin ? { pageResponseOrigin } : {}),
    ...(pageHttp ? { pageResponseSummary: {
      httpSummaryVersion: pageHttp.httpSummaryVersion, httpEvidenceStatus: pageHttp.httpEvidenceStatus,
      httpResponseStatus: pageHttp.httpResponseStatus, httpFinalOrigin: pageHttp.httpFinalOrigin,
    } } : {}),
    observationHostname: decisionWithheld ? null : lookupObservationHostname({
      ...availability, domain: availability.domain ?? query.registrableDomain,
    }),
    caseDomain: text(query.type, 40) === 'domain'
      ? text(query.registrableDomain ?? query.submitted, 253) || null
      : null,
    targetType: text(query.type, 40) || 'unknown',
    availability: text(availability.state, 64).replaceAll('_', ' ') || 'unknown',
    confidence: text(availability.confidence, 64).replaceAll('_', ' ') || 'not reported',
    ...(publishedNameservers ? { publishedNameservers } : {}),
    ...(rdapPassedOver ? { rdapPassedOver } : {}),
    ...(readings ? { registrationReadings: readings } : {}),
    ...(fullValues.size ? { comparisonKeys } : {}),
    sources: replaySources,
    facts,
    contradictions,
    unknowns,
    recommendedSteps,
    pagePublicationMetadata,
    httpDeliveryMetadata,
    graph,
    limitations,
  };
  const caseEvidence = options.includeCasePageContext && replay.caseDomain
    ? buildLookupReplayCaseEvidence(replay, registryNames, availability) : null;
  return caseEvidence ? { ...replay, caseEvidence } : replay;
}
