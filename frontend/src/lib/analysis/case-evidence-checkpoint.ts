// Pure, bounded projection of an already-collected Lookup result into
// analyst-selectable case facts. It performs no collection and stores only
// the facts the analyst explicitly selects.

import {
  LOOKUP_EVIDENCE_SCHEMA,
  LOOKUP_EVIDENCE_SCHEMA_VERSION,
} from './evidence-export.ts';
import { lookupSourceClocks, sourceClock } from './lookup-source-clock.ts';
import {
  createLookupViewModel,
  isJsonObject,
  type JsonObject,
  type LookupHttpResponse,
} from './lookup-response.ts';
import type {
  CaseEvidencePin,
  CaseTransitionExpectation,
} from './case-response-model.ts';
import type { LookupEvidenceReplay } from './lookup-evidence-replay.ts';
import { isWebCollectionQuality } from '../../../../packages/evidence/collection-quality.mts';
import { lookupEvidenceReplayPageFactComparable, retainedPageFieldEligibility } from '../../../../packages/evidence/evidence-eligibility.mts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
import { lookupInspectedPageOrigin, lookupObservationHostname } from '../../../../packages/evidence/lookup-target.mts';
import { lookupTlsLeafObservation } from '../../../../packages/evidence/tls-leaf-observation.mts';
import { canonicalRegistrableDomain } from '../../../../packages/analysis/registrable-domain.mts';
import {
  AMBIGUOUS_REGISTRAR, canonicalNameservers, completePublishedNameservers, publishedValueLimited,
  registrationPublicationMatchesDomain, registrationPublications,
} from '../../../../packages/evidence/registration-nameservers.mts';
import { DATE_ONLY_ORDER_UNKNOWN, registrationDate, type RegistrationDateField } from '../../../../packages/evidence/registry-dates.mts';
import { lookupTlsScope, tlsPublicKeyDigest } from '../../../../packages/evidence/lookup-tls-observation.mts';
import { dnsAddressFamilyEvidence, dnsAnswerContradicted, dnsQueryLimited, dnsQueryState, lookupMxObservation } from '../../../../packages/evidence/dns-query-outcome.mts';
import { MAX_CASE_CHECKPOINT_FACTS, MAX_RESPONSE_VALUE_LENGTH } from '../../../../packages/contracts/case-portability.mts';
// This bounded selection accommodates separately attributed registration and
// DNS fields; it is not a baseline count of the current projection.
export const MAX_CHECKPOINT_FACTS = 32;
export const MAX_CHECKPOINT_LIMITATIONS = 6;

export type CheckpointComparisonState =
  | 'changed'
  | 'conflicting'
  | 'equal'
  | 'incomparable'
  | 'missing'
  | 'not_recorded'
  | 'unavailable';

export type CheckpointFact = Readonly<{
  version: 1;
  field: string;
  category: 'disclosure' | 'dns' | 'http' | 'network' | 'page_identity' | 'registration' | 'tls';
  label: string;
  value: string | null;
  source: string;
  observationHostname?: string;
  webObservationMode?: 'selected_url';
  sourceState: string;
  observedAt: string | null;
  collectionDepth: 'deep' | 'fast' | 'unknown';
  completeness: 'complete' | 'inconclusive' | 'partial' | 'unknown';
  truncated: boolean | null;
  limitations: string[];
  sourceSchema: {
    collection: 'lookup_result';
    schema: typeof LOOKUP_EVIDENCE_SCHEMA;
    version: number;
  };
}>;

export type CheckpointComparison = Readonly<{
  field: string;
  category: string;
  label: string;
  before: string;
  after: string | null;
  state: CheckpointComparisonState;
  source: string;
  observedAt: string | null;
  limitations: string[];
}>;

export type AcquisitionTransitionState =
  | 'change_not_observed'
  | 'indeterminate'
  | 'manual_review'
  | 'unexpected_change'
  | 'verified_change'
  | 'verified_preserved';

export type AcquisitionTransitionComparison = CheckpointComparison & Readonly<{
  expectation: CaseTransitionExpectation;
  transitionState: AcquisitionTransitionState;
}>;

const UNAVAILABLE_STATES = new Set([
  'disabled',
  'error',
  'failed',
  'rate_limited',
  'skipped',
  'unavailable',
  'unsupported',
]);
const CONFLICT_STATES = new Set(['conflict', 'conflicting']);
const CONTROL_REPLACE_RE = /[\u0000-\u001f\u007f-\u009f]|\p{Default_Ignorable_Code_Point}/gu;

function text(value: unknown, maximum = 300): string {
  if (typeof value !== 'string') return '';
  return value.replace(CONTROL_REPLACE_RE, ' ').replace(/\s+/gu, ' ').trim().slice(0, maximum);
}

function record(value: unknown): JsonObject {
  return isJsonObject(value) ? value : {};
}

const MAX_FACT_MEMBERS = 20;

function listClipped(value: unknown): boolean {
  return Array.isArray(value) && (value.length > MAX_FACT_MEMBERS
    || value.some(item => typeof item !== 'string' || item.length > 300));
}

function normalizedStrings(value: unknown, maximum = MAX_FACT_MEMBERS): string[] {
  return [...new Set((Array.isArray(value) ? value : [])
    .slice(0, maximum * 2)
    .map((item) => text(item, 300))
    .filter(Boolean))]
    .sort((left, right) => left.localeCompare(right))
    .slice(0, maximum);
}

function caaRecords(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .slice(0, 40)
    .flatMap((item) => {
      const candidate = record(item);
      const critical = Number.isInteger(candidate.critical) && Number(candidate.critical) >= 0 && Number(candidate.critical) <= 255
        ? String(candidate.critical)
        : '';
      const tag = text(candidate.tag, 32).toLowerCase();
      const recordValue = text(candidate.value, 300);
      return tag && recordValue ? [[critical, tag, recordValue].filter(Boolean).join(' ')] : [];
    }))]
    .sort((left, right) => left.localeCompare(right))
    .slice(0, 20);
}

function factValue(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return value ? 'Observed' : 'Not observed';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) {
    const values = normalizedStrings(value);
    return values.length ? values.join(' · ') : null;
  }
  return text(value, MAX_RESPONSE_VALUE_LENGTH) || null;
}

function sourceState(value: unknown): string {
  return text(value, 40).toLowerCase().replace(/\s+/gu, '_') || 'unknown';
}

function completeness(state: string): CheckpointFact['completeness'] {
  if (['complete', 'not_found', 'success'].includes(state)) return 'complete';
  if (state === 'partial') return 'partial';
  if (CONFLICT_STATES.has(state)) return 'inconclusive';
  return 'unknown';
}

function sourceLimitations(value: unknown): string[] {
  return [...new Set((Array.isArray(value) ? value : [])
    .slice(0, MAX_CHECKPOINT_LIMITATIONS * 2)
    .map((item) => text(item, 240))
    .filter(Boolean))]
    .slice(0, MAX_CHECKPOINT_LIMITATIONS);
}

function origin(value: unknown): string | null {
  const candidate = text(value, 2_048);
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password
      ? parsed.origin
      : null;
  } catch {
    return null;
  }
}

function entityName(value: unknown): string | null {
  if (typeof value === 'string') return factValue(value);
  const entity = record(value);
  return factValue(entity.name ?? entity.org ?? entity.handle);
}

const isDateField = (field: string): field is RegistrationDateField => field.endsWith('Date');

const unidentifiedPublication = (source: string) => `The ${source} publication does not identify the Lookup registration domain, so it was not used.`;

/** A registration fact has no hostname, and no value, when its publication does not identify the Lookup registration domain. */
export function registrationFactUnidentified(fact: Pick<CheckpointFact, 'category' | 'observationHostname'>): boolean {
  return fact.category === 'registration' && !fact.observationHostname;
}

/** Explain each source whose registration values were withheld. */
export function registrationScopeNotices(facts: readonly CheckpointFact[]): string[] {
  return [...new Set(facts.filter(registrationFactUnidentified).map((fact) => unidentifiedPublication(fact.source)))];
}

export function buildLookupCheckpointFacts(
  response: LookupHttpResponse,
  options: Readonly<{
    collectionDepth?: 'deep' | 'fast' | 'unknown';
  }> = {},
): CheckpointFact[] {
  if (response.type !== 'domain') return [];
  const view = createLookupViewModel(response);
  const depth = options.collectionDepth ?? 'unknown';
  const clocks = lookupSourceClocks(response);
  // Saved Lookups may spell the registration domain with capitals or a trailing dot. A child name is not its parent.
  const registrationRoot = canonicalRegistrableDomain(response.registrableDomain);
  const registrationHostname = registrationPublicationMatchesDomain(response.registrableDomain, registrationRoot) ? registrationRoot : null;
  const publications = registrationPublications({
    registrableDomain: registrationHostname ?? '', diagnostics: view.diagnostics, rdap: view.rdap, whois: view.whois,
  });
  const registrationSources = [
    { ...publications.rdap, clock: clocks.rdapFetchedAt }, { ...publications.whois, clock: clocks.whoisQueriedAt },
  ].map((publication) => {
    const state = sourceState(publication.source.state);
    // An unavailable answer that names no domain has no publication to identify, so it keeps its own meaning.
    const publishes = publication.unbound && !(publication.unnamed && UNAVAILABLE_STATES.has(state));
    return { ...publication, state, publishes, diagnostic: record(view.diagnostics[publication.id]), answer: record(view[publication.id]) };
  });
  function registrationFact(
    field: string, label: string, value: RegistrationDateField | 'registrar' | 'statuses' | 'nameservers', notes: string[] = [],
  ): Omit<CheckpointFact, 'version' | 'sourceSchema'> {
    const candidates = registrationSources.map((source) => {
      const { clock } = source;
      const date = isDateField(value) ? registrationDate(source.parsed, value, clock, clocks.generatedAt) : null;
      const published = value === 'registrar' ? entityName(source.parsed.registrar) : factValue(date ? date.value : source.parsed[value]);
      return { ...source, observedAt: normalizeExplicitIsoTimestamp(clock), date,
        published, value: source.identified ? published : null, unidentified: !source.identified && (source.publishes || published !== null) };
    });
    const selected = candidates.find((source) => source.value !== null)
      ?? candidates.find((source) => source.published !== null)
      ?? candidates.find(source => Object.keys(source.parsed).length > 0) ?? candidates[0]!;
    // Name each source passed over for the selected one, as well as a selected source that cannot be used.
    const unidentified = candidates.slice(0, candidates.indexOf(selected) + 1).filter((source) => source.unidentified);
    const { observedAt, state } = selected;
    const publication = selected.parsed;
    const ambiguous = value === 'registrar' && selected.registrarAmbiguous;
    const nameservers = value === 'nameservers';
    const completeSet = nameservers && completePublishedNameservers(publication, selected.source, response.registrableDomain, selected.name);
    const omitted = isDateField(value)
      ? [publication.serverTruncated, publication.truncated, publication.eventsTruncated].includes(true)
      : publishedValueLimited(publication, value);
    const truncated = omitted || selected.diagnostic.truncated === true || selected.answer.truncated === true
      || listClipped(publication[value]) || (selected.value?.length ?? 0) > MAX_RESPONSE_VALUE_LENGTH;
    return {
      field, label, category: 'registration', value: selected.value, source: selected.label,
      ...(registrationHostname && !selected.unidentified ? { observationHostname: registrationHostname } : {}),
      sourceState: state, observedAt, collectionDepth: depth,
      completeness: !observedAt ? 'unknown' : selected.unidentified || ambiguous || truncated || selected.date?.complete === false
        || selected.source.complete === false || nameservers && !completeSet ? 'partial' : completeness(state),
      truncated: truncated ? true : null,
      limitations: sourceLimitations([
        ...unidentified.map((source) => unidentifiedPublication(source.label)),
        ...(ambiguous ? [AMBIGUOUS_REGISTRAR] : []),
        ...(!observedAt ? ['The source observation time is unavailable; this value cannot form a dated checkpoint.'] : []),
        ...(selected.date?.complete === false ? [selected.date.dateOnlyOrderUnknown ? DATE_ONLY_ORDER_UNKNOWN
          : 'The lifecycle publication is incomplete or its dates do not agree with the observation.'] : []),
        ...(nameservers && (!completeSet || truncated) ? ['A complete nameserver set for this domain could not be retained in the checkpoint.'] : []),
        ...notes, ...sourceLimitations(selected.parsed.limitations), ...sourceLimitations(selected.diagnostic.limitations),
      ]),
    };
  }
  const dns = record(view.availability.dns);
  const dnsRecords = record(dns.records);
  const dnsState = sourceState(dns.status);
  const dnsObservedAt = normalizeExplicitIsoTimestamp(dns.observedAt);
  const tls = record(view.availability.tls);
  const tlsState = sourceState(tls.status);
  const tlsObservedAt = normalizeExplicitIsoTimestamp(tls.observedAt);
  const tlsCertificate = record(tls.certificate);
  const tlsAltNames = record(tlsCertificate.subjectAltNames);
  const spki = tlsPublicKeyDigest(tls);
  const tlsIssuer = record(tlsCertificate.issuer ?? tls.issuer);
  const network = record(view.observedNetworkContext);
  const networkRegistration = record(network.network);
  const networkEndpoint = record(network.endpoint);
  const networkState = sourceState(network.status);
  const networkObservedAt = normalizeExplicitIsoTimestamp(network.observedAt);
  const http = record(view.availability.http);
  const httpResponse = record(http.response);
  const httpState = sourceState(http.status);
  const httpObservedAt = normalizeExplicitIsoTimestamp(http.observedAt);
  const availability = view.availability;
  const pageOrigin = lookupInspectedPageOrigin(http);
  const requestedHost = lookupObservationHostname(availability);
  // The canonical leaf rules decide whether this observation describes one complete leaf for the scoped host.
  const domain = String(response.registrableDomain ?? '');
  const tlsLeaf = lookupTlsLeafObservation(availability, domain);
  const tlsScoped = lookupTlsScope(availability, domain).matches;
  const mx = lookupMxObservation(availability, domain);
  const mxHosts = mx.values?.map(value => value.slice(value.indexOf(' ') + 1)).filter(host => host !== '.');
  const families = (['a', 'aaaa'] as const).map(family => ({ family, evidence: dnsAddressFamilyEvidence(dns, family) }));
  const addresses = families.flatMap(({ family, evidence }) =>
    Array.isArray(dnsRecords[family]) && dnsRecords[family].length && evidence.value ? evidence.value.split(' · ') : [])
    .sort((left, right) => left.localeCompare(right));
  const positiveAddress = families.some(({ evidence }) => evidence.outcome === 'records' && evidence.state !== 'error');
  const caa = caaRecords(dnsRecords.caa);
  const caaClipped = Array.isArray(dnsRecords.caa) && (dnsRecords.caa.length > MAX_FACT_MEMBERS
    || dnsRecords.caa.some(item => {
      const { tag, value } = record(item);
      return typeof tag !== 'string' || tag.length > 32 || typeof value !== 'string' || value.length > 300;
    }) || listClipped(caa));
  const pageQuality = isWebCollectionQuality(availability.webCollectionQuality)
    ? availability.webCollectionQuality.page : undefined;
  const pageTruncated = http.truncated === true || httpResponse.bodyTruncated === true;

  function pageFact(
    field: string, label: string, key: string, source = 'static homepage observation', notes: string[] = [],
  ): Omit<CheckpointFact, 'version' | 'sourceSchema'> {
    const unavailable = pageQuality === 'unavailable' || httpResponse.bodyInspected === false;
    const observed = !unavailable && !pageTruncated && http.complete !== false
      && retainedPageFieldEligibility(key, availability).eligible;
    const state = pageQuality === 'not_collected' ? 'skipped'
      : unavailable ? 'unavailable'
      : observed ? 'complete'
      : pageQuality === 'partial' || pageTruncated || http.complete === false ? 'partial' : 'unknown';
    const value = availability[key];
    return {
      field, category: 'page_identity', label,
      value: state === 'unavailable' || state === 'skipped' || (value === false && !observed) ? null : factValue(value),
      source, sourceState: state, observedAt: httpObservedAt, collectionDepth: depth,
      completeness: completeness(state), truncated: pageTruncated ? true : null,
      limitations: sourceLimitations([
        ...notes,
        ...(!observed && value != null ? ['Page collection was not complete enough to establish absence or change.'] : []),
        ...sourceLimitations(http.limitations),
      ]),
    };
  }
  const securityTxt = record(view.securityTxt);
  const securityTxtState = sourceState(securityTxt.state);
  const securityTxtObservedAt = normalizeExplicitIsoTimestamp(securityTxt.observedAt);

  const specifications: Array<Omit<CheckpointFact, 'version' | 'sourceSchema'>> = [
    registrationFact('registration.registrar', 'Registrar', 'registrar', ['Registrar publication is point-in-time registration context and does not prove present control.']),
    registrationFact('registration.statuses', 'Registration statuses', 'statuses'),
    registrationFact('registration.created', 'Creation date', 'createdDate'),
    registrationFact('registration.updated', 'Updated date', 'updatedDate'),
    registrationFact('registration.expires', 'Expiry date', 'expiryDate'),
    registrationFact('registration.nameservers', 'Published nameservers', 'nameservers'),
    { field: 'dns.nameservers', category: 'dns', label: 'Nameservers', value: factValue(dnsRecords.ns), source: 'DNS', sourceState: dnsState, observedAt: dnsObservedAt, collectionDepth: depth, completeness: completeness(dnsState), truncated: listClipped(dnsRecords.ns) ? true : null, limitations: sourceLimitations(dns.limitations) },
    { field: 'dns.addresses', category: 'dns', label: 'A and AAAA addresses', value: addresses.join(' · ') || null,
      source: 'DNS', sourceState: positiveAddress ? dnsState : 'unknown', observedAt: dnsObservedAt, collectionDepth: depth,
      completeness: families.every(({ evidence }) => evidence.complete) ? completeness(dnsState) : 'partial',
      truncated: families.some(({ evidence }) => evidence.truncated), limitations: sourceLimitations(dns.limitations) },
    ...families.map(({ family, evidence }) => {
      return { field: `dns.${family}`, category: 'dns' as const, label: `${family.toUpperCase()} address result`,
        value: evidence.value, source: 'DNS', sourceState: evidence.state, observedAt: dnsObservedAt,
        collectionDepth: depth, completeness: evidence.complete ? 'complete' as const : 'partial' as const,
        truncated: evidence.truncated, limitations: sourceLimitations(dns.limitations) };
    }),
    { field: 'dns.mx', category: 'dns', label: 'MX hosts', value: factValue(mxHosts), source: 'DNS',
      sourceState: mx.state, observedAt: dnsObservedAt, collectionDepth: depth,
      completeness: mx.hostname && mx.complete ? 'complete' : 'partial', truncated: listClipped(mxHosts) ? true : null,
      limitations: sourceLimitations(mx.conflicting ? ['The recorded MX hosts disagree with the DNS answer.'] : dns.limitations) },
    { field: 'dns.caa', category: 'dns', label: 'CAA records', value: factValue(caa), source: 'DNS', sourceState: dnsState, observedAt: dnsObservedAt, collectionDepth: depth, completeness: completeness(dnsState), truncated: caaClipped || (Array.isArray(dnsRecords.caa) && dnsRecords.caa.length > 20) ? true : null, limitations: sourceLimitations(dns.limitations) },
    { field: 'dns.spf', category: 'dns', label: 'SPF publication', value: factValue(availability.hasSpf), source: 'DNS', sourceState: dnsState, observedAt: dnsObservedAt, collectionDepth: depth, completeness: completeness(dnsState), truncated: dns.truncated === true ? true : null, limitations: sourceLimitations(dns.limitations) },
    { field: 'dns.dmarc', category: 'dns', label: 'DMARC publication', value: factValue(availability.hasDmarc), source: 'DNS', sourceState: dnsState, observedAt: dnsObservedAt, collectionDepth: depth, completeness: completeness(dnsState), truncated: dns.truncated === true ? true : null, limitations: sourceLimitations(dns.limitations) },
    { field: 'tls.protocol', category: 'tls', label: 'TLS protocol', value: factValue(tls.protocol), source: 'TLS', sourceState: tlsState, observedAt: tlsObservedAt, collectionDepth: depth, completeness: completeness(tlsState), truncated: tls.truncated === true ? true : null, limitations: sourceLimitations(tls.limitations) },
    { field: 'tls.certificate_sha256', category: 'tls', label: 'TLS certificate SHA-256', value: factValue(tlsCertificate.fingerprintSha256), source: 'TLS', sourceState: tlsState, observedAt: tlsObservedAt, collectionDepth: depth, completeness: completeness(tlsState), truncated: tls.truncated === true ? true : null, limitations: sourceLimitations(tls.limitations) },
    { field: 'tls.spki_sha256', category: 'tls', label: 'TLS public-key SHA-256', value: spki, source: 'TLS certificate public key', sourceState: tlsState, observedAt: tlsObservedAt, collectionDepth: depth, completeness: completeness(tlsState), truncated: tls.truncated === true ? true : null, limitations: ['A public-key digest is not a certificate digest.', ...sourceLimitations(tls.limitations)].slice(0, MAX_CHECKPOINT_LIMITATIONS) },
    { field: 'tls.issuer', category: 'tls', label: 'TLS issuer', value: entityName(tlsIssuer), source: 'TLS certificate', sourceState: tlsState, observedAt: tlsObservedAt, collectionDepth: depth, completeness: completeness(tlsState), truncated: tls.truncated === true ? true : null, limitations: sourceLimitations(tls.limitations) },
    { field: 'tls.san_dns_names', category: 'tls', label: 'TLS certificate DNS names', value: factValue(tlsAltNames.dnsNames), source: 'TLS certificate', sourceState: tlsState, observedAt: tlsObservedAt, collectionDepth: depth, completeness: completeness(tlsState), truncated: tls.truncated === true || tlsAltNames.truncated === true || (Array.isArray(tlsAltNames.dnsNames) && tlsAltNames.dnsNames.length > 20) ? true : null, limitations: ['Certificate names are bounded and may be incomplete when the source is truncated.', ...sourceLimitations(tls.limitations)].slice(0, MAX_CHECKPOINT_LIMITATIONS) },
    { field: 'tls.valid_to', category: 'tls', label: 'TLS certificate expiry', value: factValue(tlsCertificate.validTo), source: 'TLS certificate', sourceState: tlsState, observedAt: tlsObservedAt, collectionDepth: depth, completeness: completeness(tlsState), truncated: tls.truncated === true ? true : null, limitations: sourceLimitations(tls.limitations) },
    { field: 'tls.valid_from', category: 'tls', label: 'TLS certificate validity start', value: tlsLeaf.complete ? factValue(tlsCertificate.validFrom) : null, source: 'TLS certificate', sourceState: tlsState, observedAt: tlsObservedAt, collectionDepth: depth, completeness: completeness(tlsState), truncated: tls.truncated === true ? true : null, limitations: ['Saved only with the expiry and leaf SHA-256 from the same complete observation, so the certificate lifetime can be read.', ...sourceLimitations(tls.limitations)].slice(0, MAX_CHECKPOINT_LIMITATIONS) },
    { field: 'network.selected_address', category: 'network', label: 'Observed network address', value: factValue(networkEndpoint.address), source: 'IP RDAP context', sourceState: networkState, observedAt: networkObservedAt, collectionDepth: depth, completeness: completeness(networkState), truncated: network.truncated === true ? true : null, limitations: sourceLimitations(network.limitations) },
    { field: 'network.registration', category: 'network', label: 'Observed network registration', value: factValue(networkRegistration.name ?? networkRegistration.handle), source: 'IP RDAP context', sourceState: networkState, observedAt: networkObservedAt, collectionDepth: depth, completeness: completeness(networkState), truncated: network.truncated === true ? true : null, limitations: sourceLimitations(network.limitations) },
    { field: 'network.cidrs', category: 'network', label: 'Observed network CIDRs', value: factValue(networkRegistration.cidrs), source: 'IP RDAP context', sourceState: networkState, observedAt: networkObservedAt, collectionDepth: depth, completeness: completeness(networkState), truncated: network.truncated === true ? true : null, limitations: sourceLimitations(network.limitations) },
    { field: 'http.final_origin', category: 'http', label: 'Final website origin', value: origin(http.finalUrl), source: 'HTTP', sourceState: httpState, observedAt: httpObservedAt, collectionDepth: depth, completeness: completeness(httpState), truncated: http.truncated === true ? true : null, limitations: sourceLimitations(http.limitations) },
    { field: 'http.response_status', category: 'http', label: 'HTTP response status', value: factValue(httpResponse.status), source: 'HTTP', sourceState: httpState, observedAt: httpObservedAt, collectionDepth: depth, completeness: completeness(httpState), truncated: http.truncated === true ? true : null, limitations: sourceLimitations(http.limitations) },
    pageFact('page.title', 'Page title', 'pageTitle'),
    pageFact('page.password_field', 'Password field', 'hasPasswordField', undefined,
      ['Static HTML evidence does not execute JavaScript and may not represent the rendered page.']),
    pageFact('page.external_form_action', 'External form action', 'hasExternalFormAction', undefined,
      ['An external form destination is a review lead. It does not establish collection, intent, or maliciousness.']),
    pageFact('page.phishing_language', 'Phishing-language cue', 'phishingLanguageMatch', 'bounded page-language analysis',
      ['A wording match is a review lead. It does not establish intent or maliciousness.']),
    { field: 'disclosure.security_txt_expires', category: 'disclosure', label: 'security.txt expiry', value: factValue(securityTxt.expiresAt), source: 'security.txt', sourceState: securityTxtState, observedAt: securityTxtObservedAt, collectionDepth: depth, completeness: completeness(securityTxtState), truncated: securityTxt.truncated === true ? true : null, limitations: sourceLimitations(securityTxt.limitations) },
    { field: 'disclosure.security_txt_contacts', category: 'disclosure', label: 'security.txt contacts', value: factValue(securityTxt.contacts), source: 'security.txt', sourceState: securityTxtState, observedAt: securityTxtObservedAt, collectionDepth: depth, completeness: completeness(securityTxtState), truncated: securityTxt.truncated === true ? true : null, limitations: ['Publication does not prove that a contact is monitored, appropriate, responsive, or responsible.', ...sourceLimitations(securityTxt.limitations)].slice(0, MAX_CHECKPOINT_LIMITATIONS) },
  ];

  return specifications.map<CheckpointFact>((fact) => {
    const observedAt = sourceClock(fact.observedAt, clocks.boundary);
    const observation = fact.field === 'dns.a' || fact.field === 'dns.aaaa' ? null
      : fact.category === 'dns' ? dns : fact.category === 'tls' ? tls
      : ['http', 'page_identity'].includes(fact.category) ? http
      : fact.category === 'network' ? network : fact.category === 'disclosure' ? securityTxt : null;
    const query = fact.field === 'dns.nameservers' ? 'ns'
      : ['dns.caa', 'dns.spf', 'dns.dmarc'].includes(fact.field) ? fact.field.slice(4) : null;
    const diagnostic = query && record(dns.diagnostics)[query] != null ? record(record(dns.diagnostics)[query]) : null;
    const state = !diagnostic ? fact.sourceState
      : dnsAnswerContradicted(diagnostic, record(dns.records)[query!]) ? 'error' : dnsQueryState(diagnostic);
    const wrongHost = fact.category === 'tls' && !tlsScoped;
    // A limited answer supports the values it returned. Only a complete empty answer supports an absence.
    const limitedQuery = query !== null && dnsQueryLimited(dns, query);
    const unsupportedAbsence = diagnostic !== null && fact.value === 'Not observed' && (limitedQuery || state !== 'not_found');
    const incomplete = observation?.complete === false || wrongHost || limitedQuery || unsupportedAbsence
      || diagnostic && state === 'not_found' && fact.value !== 'Not observed';
    const truncated = fact.truncated === true || observation?.truncated === true || diagnostic?.truncated === true
      || fact.field === 'tls.san_dns_names' && listClipped(tlsAltNames.dnsNames)
      || fact.field === 'network.cidrs' && listClipped(networkRegistration.cidrs)
      || fact.field === 'disclosure.security_txt_contacts' && listClipped(securityTxt.contacts)
      || fact.category === 'page_identity' && httpResponse.bodyTruncated === true;
    const observationHostname = fact.category === 'registration' ? fact.observationHostname
      : lookupObservationHostname({ domain: fact.category === 'disclosure' ? response.inputHostname
        : fact.category === 'page_identity' ? pageOrigin?.hostname : requestedHost });
    return {
      version: 1,
      ...fact,
      sourceState: state,
      value: wrongHost || unsupportedAbsence ? null : fact.value,
      observedAt,
      ...(observationHostname ? { observationHostname } : {}),
      ...(availability.webObservationMode === 'selected_url' && ['http', 'page_identity'].includes(fact.category)
        ? { webObservationMode: 'selected_url' as const } : {}),
      completeness: !observedAt ? 'unknown' : incomplete || truncated ? 'partial' : fact.completeness,
      truncated: truncated ? true : fact.truncated,
      limitations: sourceLimitations([
        ...(!observedAt ? ['The source observation time is unavailable; this value cannot form a dated checkpoint.'] : []),
        ...(fact.category === 'page_identity' && pageOrigin && pageOrigin.hostname !== requestedHost
          ? [`Page bytes were supplied by ${pageOrigin.origin} after the request for ${requestedHost ?? 'a host not retained in this capture'}.`] : []),
        ...fact.limitations,
      ]),
      sourceSchema: {
        collection: 'lookup_result',
        schema: LOOKUP_EVIDENCE_SCHEMA,
        version: LOOKUP_EVIDENCE_SCHEMA_VERSION,
      },
    };
  }).slice(0, MAX_CHECKPOINT_FACTS);
}

/** The only replay facts that can become checkpoint facts, by replay fact ID. */
export const REPLAY_CHECKPOINT_FIELDS = Object.freeze({
  'dns.a': Object.freeze({ field: 'dns.a', category: 'dns' as const }),
  'dns.aaaa': Object.freeze({ field: 'dns.aaaa', category: 'dns' as const }),
  'registration.registrar': Object.freeze({ field: 'registration.registrar', category: 'registration' as const }),
  'registration.created': Object.freeze({ field: 'registration.created', category: 'registration' as const }),
  'registration.expires': Object.freeze({ field: 'registration.expires', category: 'registration' as const }),
  'registration.nameservers': Object.freeze({ field: 'registration.nameservers', category: 'registration' as const }),
  'website.activity': Object.freeze({ field: 'page.activity', category: 'page_identity' as const }),
  'website.final-url': Object.freeze({ field: 'http.final_origin', category: 'http' as const }),
  'tls.connected-address': Object.freeze({ field: 'network.selected_address', category: 'network' as const }),
  'tls.certificate-fingerprint': Object.freeze({ field: 'tls.certificate_sha256', category: 'tls' as const }),
  'page.title': Object.freeze({ field: 'page.title', category: 'page_identity' as const }),
  'page.password-field': Object.freeze({ field: 'page.password_field', category: 'page_identity' as const }),
  'page.external-form-action': Object.freeze({ field: 'page.external_form_action', category: 'page_identity' as const }),
  'page.phishing-language': Object.freeze({ field: 'page.phishing_language', category: 'page_identity' as const }),
  'technology.detected': Object.freeze({ field: 'page.technology', category: 'page_identity' as const }),
});

function replayCompleteness(
  state: string,
  complete: boolean | null,
): CheckpointFact['completeness'] {
  if (complete === false || state === 'partial') return 'partial';
  if (CONFLICT_STATES.has(state)) return 'inconclusive';
  if (complete === true || ['complete', 'provided', 'success'].includes(state)) return 'complete';
  return 'unknown';
}

export function buildLookupReplayCheckpointFacts(
  replay: LookupEvidenceReplay,
): CheckpointFact[] {
  const sources = new Map(replay.sources.map((item) => [item.id, item]));
  return replay.facts.flatMap((fact) => {
    const specification = REPLAY_CHECKPOINT_FIELDS[fact.id as keyof typeof REPLAY_CHECKPOINT_FIELDS];
    const source = sources.get(fact.sourceId);
    if (!specification || !source?.observedAt || source.observedAt > replay.exportedAt) return [];
    if (specification.category === 'registration' && source.complete === false) return [];
    // The historical DNS fallback is the aggregate nameserver list, not a
    // separately scoped resolver observation. Leave it in replay, not in a pin.
    const nameservers = fact.id === 'registration.nameservers' ? replay.publishedNameservers : undefined;
    if (fact.id === 'registration.nameservers' && !nameservers) return [];
    const normalizedState = sourceState(fact.sourceState);
    const fullNameserverValue = nameservers?.join(', ');
    const nameserverValueClipped = (fullNameserverValue?.length ?? 0) > MAX_RESPONSE_VALUE_LENGTH;
    const value = fact.id === 'website.final-url' ? origin(fact.value) : factValue(fullNameserverValue ?? fact.value);
    if (value === null) return [];
    const pageOrigin = replay.pageResponseOrigin ? new URL(replay.pageResponseOrigin) : null;
    const observationHostname = specification.category === 'registration' ? replay.caseDomain
      : specification.category === 'page_identity' ? pageOrigin?.hostname : replay.observationHostname;
    return [{
      version: 1 as const,
      field: specification.field,
      category: specification.category,
      label: fact.label,
      value,
      source: fact.source,
      sourceState: normalizedState,
      ...(observationHostname ? { observationHostname } : {}),
      observedAt: source.observedAt,
      ...(replay.webObservationMode === 'selected_url' && ['http', 'page_identity'].includes(specification.category)
        ? { webObservationMode: 'selected_url' as const } : {}),
      collectionDepth: 'unknown' as const,
      completeness: replayCompleteness(normalizedState, !nameserverValueClipped
        && lookupEvidenceReplayPageFactComparable(replay, fact.id) ? fact.sourceComplete : false),
      truncated: nameserverValueClipped ? true : null,
      limitations: sourceLimitations([
        ...(nameserverValueClipped ? ['The complete publication does not fit in one pin; this value is a preview.'] : []),
        ...(specification.category === 'page_identity' && pageOrigin && pageOrigin.hostname !== replay.observationHostname
          ? [`Page bytes were supplied by ${pageOrigin.origin} after the request for ${replay.observationHostname ?? 'a host not retained in this capture'}.`] : []),
        ...(specification.category === 'registration' && fact.sourceId === 'whois' && replay.rdapPassedOver
          ? [unidentifiedPublication('Registry RDAP')] : []),
        ...source.limitations,
        'This fact came from a validated historical evidence export and was not refreshed during replay.',
      ]),
      sourceSchema: {
        collection: 'lookup_result' as const,
        schema: LOOKUP_EVIDENCE_SCHEMA as CheckpointFact['sourceSchema']['schema'],
        version: replay.schemaVersion,
      },
    }];
  }).slice(0, MAX_CHECKPOINT_FACTS);
}

function checkpointId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `checkpoint-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** The fields a retained validity start is bound to: one leaf's expiry and SHA-256 from the same observation. */
export const TLS_VALIDITY_START_BOUND_FIELDS = Object.freeze(['tls.valid_to', 'tls.certificate_sha256'] as const);

/**
 * A validity start is retained only as part of one certificate's lifetime: with that leaf's expiry and SHA-256, from
 * the same complete observation of the same host at the same time. Anything less is refused rather than saved alone.
 */
function assertBoundValidityStart(facts: readonly CheckpointFact[], selected: ReadonlySet<string>): void {
  const tuple = ['tls.valid_from', ...TLS_VALIDITY_START_BOUND_FIELDS].map((field) => facts.find((fact) => fact.field === field));
  const [start] = tuple;
  // An undated or unavailable start is dropped like any other fact; only a start that would be saved needs its leaf.
  if (!selected.has('tls.valid_from') || !start || start.value === null || normalizeExplicitIsoTimestamp(start.observedAt) === null) return;
  const bound = TLS_VALIDITY_START_BOUND_FIELDS.every((field) => selected.has(field))
    && tuple.every((fact) => fact && fact.value !== null && fact.completeness === 'complete' && fact.truncated !== true
      && fact.observationHostname !== undefined && fact.observationHostname === start?.observationHostname
      && normalizeExplicitIsoTimestamp(fact.observedAt) !== null && fact.observedAt === start?.observedAt);
  if (!bound) {
    throw new Error('Save the TLS validity start together with the certificate expiry and SHA-256 from the same complete observation. No selection was saved.');
  }
}

export function checkpointPinInputs(
  facts: readonly CheckpointFact[],
  selectedFields: readonly string[],
  options: Readonly<{
    checkpointId?: string;
    transitionExpectations?: Readonly<Record<string, CaseTransitionExpectation>>;
  }> = {},
): Array<Omit<CaseEvidencePin, 'createdAt' | 'id'>> {
  if (selectedFields.length > MAX_CASE_CHECKPOINT_FACTS) {
    throw new Error(`Select at most ${MAX_CASE_CHECKPOINT_FACTS} checkpoint facts. No selection was saved.`);
  }
  const selected = new Set(selectedFields);
  assertBoundValidityStart(facts, selected);
  const id = options.checkpointId && /^[A-Za-z0-9_-]{1,64}$/u.test(options.checkpointId)
    ? options.checkpointId
    : checkpointId();
  return facts
    .filter((fact): fact is CheckpointFact & { observedAt: string } => selected.has(fact.field) && fact.value !== null && normalizeExplicitIsoTimestamp(fact.observedAt) !== null)
    .slice(0, MAX_CHECKPOINT_FACTS)
    .map((fact) => ({
      checkpointId: id,
      field: fact.field,
      category: fact.category,
      label: fact.label,
      value: fact.value ?? '',
      source: fact.source,
      sourceState: fact.sourceState,
      ...(fact.observationHostname ? { observationHostname: fact.observationHostname } : {}),
      ...(fact.webObservationMode ? { webObservationMode: fact.webObservationMode } : {}),
      sourceSchema: fact.sourceSchema,
      observedAt: fact.observedAt,
      collectionDepth: fact.collectionDepth,
      completeness: fact.completeness,
      truncated: fact.truncated,
      transitionExpectation: options.transitionExpectations?.[fact.field] ?? null,
      limitations: [...fact.limitations],
    }));
}

export function compareAcquisitionTransitionPins(
  pins: readonly CaseEvidencePin[],
  currentFacts: readonly CheckpointFact[],
): AcquisitionTransitionComparison[] {
  const currentByField = new Map(currentFacts.map(fact => [fact.field, fact]));
  return pins
    .filter((pin): pin is CaseEvidencePin & { transitionExpectation: CaseTransitionExpectation } =>
      Boolean(pin.field && pin.transitionExpectation))
    .slice(-MAX_CHECKPOINT_FACTS)
    .flatMap((pin) => {
      const comparison = compareCheckpointValue(pin, currentByField.get(pin.field ?? ''));
      const beforeTime = normalizeExplicitIsoTimestamp(pin.observedAt);
      const afterTime = normalizeExplicitIsoTimestamp(comparison.observedAt);
      const laterObservation = beforeTime !== null && afterTime !== null && Date.parse(afterTime) > Date.parse(beforeTime);
      let transitionState: AcquisitionTransitionState = 'indeterminate';
      if (pin.transitionExpectation === 'review') {
        transitionState = 'manual_review';
      } else if (comparison.state === 'unavailable'
        || comparison.state === 'conflicting'
        || comparison.state === 'incomparable'
        || comparison.state === 'missing'
        || comparison.state === 'not_recorded'
        || !laterObservation) {
        transitionState = 'indeterminate';
      } else if (pin.transitionExpectation === 'preserve') {
        transitionState = comparison.state === 'equal' ? 'verified_preserved' : 'unexpected_change';
      } else {
        transitionState = comparison.state === 'changed' ? 'verified_change' : 'change_not_observed';
      }
      return [{
        ...comparison,
        limitations: !laterObservation && pin.transitionExpectation !== 'review'
          ? ['A transition requires a source observation strictly later than the pinned observation.', ...comparison.limitations].slice(0, MAX_CHECKPOINT_LIMITATIONS)
          : comparison.limitations,
        expectation: pin.transitionExpectation,
        transitionState,
      }];
    });
}

/** Compare complete values. The current result and a saved export spell and join the same published nameservers differently,
 * so those compare as sets of names. A list that is not made up only of usable names supports neither equality nor change. */
function compareCompleteValues(field: ComparableCheckpoint['field'], before: string, after: string): 'changed' | 'equal' | null {
  if (field !== 'registration.nameservers') return before === after ? 'equal' : 'changed';
  const [previous, current] = [before, after].map(value => canonicalNameservers(value.split(/ · |, /u))?.join(' '));
  if (!previous || !current) return null;
  return previous === current ? 'equal' : 'changed';
}

type ComparableCheckpoint = Pick<CaseEvidencePin, 'field' | 'category' | 'label' | 'value' | 'source' | 'observationHostname' | 'webObservationMode' | 'sourceSchema' | 'observedAt' | 'collectionDepth' | 'completeness' | 'truncated' | 'limitations'>;

function compareCheckpointValue(pin: ComparableCheckpoint, current: CheckpointFact | undefined): CheckpointComparison {
  let state: CheckpointComparisonState = 'not_recorded';
  let qualificationLimitation = '';
  if (current) {
    if ((pin.observationHostname ?? null) !== (current.observationHostname ?? null)
      || pin.category === 'page_identity' && (!pin.observationHostname || !current.observationHostname)
      || registrationFactUnidentified(current)) {
      state = 'incomparable';
      qualificationLimitation = 'The observations concern different or unknown hostnames; absence or change cannot be inferred across them.';
    }
    else if (pin.webObservationMode === 'selected_url' || current.webObservationMode === 'selected_url') {
      state = 'incomparable';
      qualificationLimitation = 'A selected URL was observed, but compact checkpoints omit its path and query; they cannot establish the same website target.';
    }
    else if (UNAVAILABLE_STATES.has(current.sourceState)) state = 'unavailable';
    else if (CONFLICT_STATES.has(current.sourceState)) state = 'conflicting';
    else if (current.value === null) state = 'missing';
    else {
      const sameSchema = Boolean(pin.sourceSchema
        && pin.sourceSchema.collection === current.sourceSchema.collection
        && pin.sourceSchema.schema === current.sourceSchema.schema
        && pin.sourceSchema.version === current.sourceSchema.version);
      // Older combined lists silently stopped at 20; newer ones record truncation explicitly.
      const atLegacyCap = pin.field === 'dns.addresses' && pin.truncated == null
        && pin.value.split(' · ').length === MAX_FACT_MEMBERS;
      const comparable = !atLegacyCap && pin.completeness === 'complete'
        && current.completeness === 'complete'
        && normalizeExplicitIsoTimestamp(current.observedAt) !== null
        && pin.truncated !== true
        && current.truncated !== true
        && pin.source === current.source
        && pin.category === current.category
        && pin.collectionDepth === current.collectionDepth
        && sameSchema;
      if (!comparable) {
        state = 'incomparable';
        qualificationLimitation = 'Both checkpoint sides must retain the same source, scope, schema, collection depth, and complete untruncated evidence before equality or change is verified.';
      } else {
        const compared = compareCompleteValues(pin.field, pin.value, current.value);
        state = compared ?? 'incomparable';
        if (!compared) qualificationLimitation = 'A saved nameserver list contains an entry that is not a complete name, so neither equality nor change is verified.';
      }
    }
  }
  return {
    field: pin.field ?? '',
    category: pin.category ?? 'other',
    label: pin.label,
    before: pin.value,
    after: current?.value ?? null,
    state,
    source: current?.source ?? pin.source,
    observedAt: current ? current.observedAt : pin.observedAt,
    limitations: [...new Set([
      ...(current ? registrationScopeNotices([current]) : []),
      ...(current?.limitations ?? pin.limitations),
      ...(qualificationLimitation ? [qualificationLimitation] : []),
    ])].slice(0, MAX_CHECKPOINT_LIMITATIONS),
  };

}

export function compareCheckpointPins(
  pins: readonly CaseEvidencePin[], currentFacts: readonly CheckpointFact[],
): CheckpointComparison[] {
  const currentByField = new Map(currentFacts.map(fact => [fact.field, fact]));
  return pins.filter(pin => pin.checkpointId && pin.field).slice(-MAX_CHECKPOINT_FACTS)
    .map(pin => compareCheckpointValue(pin, currentByField.get(pin.field ?? '')));
}

export function compareCheckpointFacts(
  before: readonly CheckpointFact[], after: readonly CheckpointFact[],
): CheckpointComparison[] {
  const beforeByField = new Map(before.map(fact => [fact.field, fact]));
  const afterByField = new Map(after.map(fact => [fact.field, fact]));
  return [...new Set([...beforeByField.keys(), ...afterByField.keys()])].slice(0, MAX_CHECKPOINT_FACTS).map(field => {
    const previous = beforeByField.get(field), current = afterByField.get(field);
    if (!previous || previous.value === null) {
      const notices = previous ? registrationScopeNotices([previous]) : [];
      return {
        field, category: current?.category ?? previous?.category ?? 'other',
        label: current?.label ?? previous?.label ?? field, before: notices.length ? 'Not established for this domain' : 'Not recorded', after: current?.value ?? null,
        state: notices.length ? 'incomparable' : 'not_recorded', source: current?.source ?? previous?.source ?? 'Unknown',
        observedAt: current?.observedAt ?? null, limitations: [...new Set([...notices, ...(current?.limitations ?? [])])].slice(0, MAX_CHECKPOINT_LIMITATIONS),
      };
    }
    const comparison = compareCheckpointValue({ ...previous, value: previous.value }, current);
    if (comparison.state === 'changed' && (!previous.observedAt || !current?.observedAt
      || Date.parse(current.observedAt) <= Date.parse(previous.observedAt))) return {
      ...comparison, state: 'incomparable',
      limitations: ['The later request did not provide a later source observation time.', ...comparison.limitations].slice(0, MAX_CHECKPOINT_LIMITATIONS),
    };
    return comparison;
  });
}
