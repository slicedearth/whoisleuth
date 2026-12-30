// Pure, bounded summary of the values an analyst usually reads first in a
// domain Lookup. Browser Lookup and the CLI terminal view both render it, so
// each value carries the same source, source state and observation time in
// either surface. Registration values follow registry RDAP before WHOIS, and a
// missing value keeps its source state instead of becoming an absence.

import { normalizeExplicitIsoTimestamp, qualifyObservationTime } from '../packages/evidence/observation.mts';
import { DATE_ONLY_ORDER_UNKNOWN, rdapPublicationTime, registrationClockRejected, registrationDate, registrationTime, type RegistrationDateField } from '../packages/evidence/registry-dates.mts';
import {
  AMBIGUOUS_REGISTRAR, contradictsOwnValues, registrationPublicationMatchesDomain, registrationPublications, registrationSource, registrationValueLimited,
  resolverNameservers, type RegistrationPublication,
} from '../packages/evidence/registration-nameservers.mts';
import { sourceEligibility } from '../packages/evidence/evidence-eligibility.mts';
import { dnsQueryLimited } from '../packages/evidence/dns-query-outcome.mts';
import { scopedLookupTls } from '../packages/evidence/lookup-tls-observation.mts';
import { tlsIssuerLabel } from './bulk-comparison-evidence.mts';
import { lookupSourceTruncated } from './lookup-progress.mts';
import { hasFailedWhoisReferral, whoisPublicationTime } from './whois-contracts.mts';

export type LookupKeyFactSection = 'registry' | 'web-evidence';

export type LookupKeyFact = Readonly<{
  id: string;
  label: string;
  value: string | null;
  /** Compact display only. Reusing the value must never copy a count as evidence. */
  preview?: string;
  source: string;
  sourceState: string;
  complete: boolean | null;
  dateUnusable?: true;
  dateOnlyOrderUnknown?: true;
  registrarAmbiguous?: true;
  /** Nothing limits this date except that its publication names no domain. It can be shown, but is not evidence. */
  unidentified?: true;
  observedAt: string | null;
  section: LookupKeyFactSection;
}>;

type JsonRecord = Record<string, unknown>;
type Observation = Readonly<{ source: string; state: string; complete: boolean | null; observedAt: string | null }>;

const PREVIEW_ITEMS = 8;
const MAX_LIST_ITEMS = 200;
const MAX_VALUE_LENGTH = 240;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]|\p{Default_Ignorable_Code_Point}/gu;
const POSITIVE_STATES = new Set(['success', 'complete', 'not_found']);

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {};
}

function text(value: unknown, maximum = MAX_VALUE_LENGTH): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const normalized = String(value).replace(CONTROL_CHARACTERS, ' ').replace(/\s+/gu, ' ').trim();
  return normalized.length > maximum ? `${normalized.slice(0, maximum - 1)}…` : normalized;
}

type FactValue = string | null | { value: string | null; preview?: string; limited?: boolean };

function listValue(value: unknown): FactValue {
  if (!Array.isArray(value)) return text(value) || null;
  if (value.length > MAX_LIST_ITEMS) return { value: null, limited: true };
  const items = [...new Set(value.map((item) => text(item, 255)).filter(Boolean))];
  if (!items.length) return null;
  if (items.some(item => item.length > 254)) return { value: null, limited: true };
  const full = items.join(', ');
  if (items.length <= PREVIEW_ITEMS && full.length <= MAX_VALUE_LENGTH) return full;
  // Count whole omitted entries before the terminal applies its scalar bound.
  for (let count = Math.min(PREVIEW_ITEMS, items.length); count > 0; count--) {
    const prefix = items.slice(0, count).join(', ');
    const suffix = count < items.length ? ` +${items.length - count} more` : '';
    const budget = MAX_VALUE_LENGTH - suffix.length;
    if (prefix.length <= budget || count === 1) return { value: full, preview: text(prefix, budget) + suffix };
  }
  return full;
}

function entityName(value: unknown): string | null {
  if (typeof value === 'string') return text(value) || null;
  const entity = record(value);
  return text(entity.name ?? entity.org ?? entity.handle) || null;
}

function websiteOrigin(value: unknown): string | null {
  const candidate = text(value, 2_048);
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? parsed.origin : null;
  } catch {
    return null;
  }
}

function observation(source: string, value: unknown, boundary?: unknown, withheld = false): Observation {
  const item = record(value);
  if (!Object.keys(item).length) return { source, state: 'not_collected', complete: null, observedAt: null };
  const state = text(item.status, 40).toLowerCase().replace(/\s+/gu, '_') || 'unknown';
  const supplied = item.observedAt ?? item.fetchedAt ?? item.queriedAt;
  const clock = qualifyObservationTime(supplied, boundary === undefined ? supplied : boundary);
  return {
    source,
    state,
    complete: withheld || clock.timeStatus === 'rejected' ? false : typeof item.complete === 'boolean' ? item.complete : null,
    observedAt: withheld ? null : clock.observedAt,
  };
}

function fact(id: string, label: string, input: FactValue, observed: Observation, section: LookupKeyFactSection): LookupKeyFact {
  const { value, preview, limited } = typeof input === 'object' && input !== null ? input : { value: input };
  return Object.freeze({ id, label, value, ...(preview ? { preview } : {}), source: observed.source, sourceState: observed.state,
    complete: limited ? false : observed.complete, observedAt: observed.observedAt, section });
}

/** Preserve invalid clocks: normalising them to null would remove a limit. */
export function registrationObservationClocks(document: unknown) {
  const lookup = record(document), diagnostics = record(lookup.diagnostics);
  const rdap = record(lookup.rdap), whois = record(lookup.whois);
  const registry = record(diagnostics.rdap), directory = record(diagnostics.whois);
  // Older diagnostics record discovery, not the registry query. Prefer the
  // retained chain when available; compact results have only diagnostics.
  const authority = lookup.type === 'domain' ? record(whois.parsed).authoritativeHop : null;
  // A collector can reject the clock before the final response is assembled.
  // Do not resurrect it from a raw record or discovery hop. Older documents
  // without this diagnostic can still use the original publication time.
  // A lookup-wide observation can precede individual answers. Use the
  // completed document to bound their display, but retain the older
  // observation limit for lifecycle decisions in compact records.
  const generatedAt = lookup.generatedAt;
  const withinCapture = (clock: unknown) => {
    if (clock == null || generatedAt == null) return clock;
    return registrationTime(clock, generatedAt).observedAt ?? '';
  };
  const fetched = (data: JsonRecord, status: JsonRecord) =>
    rdapPublicationTime(data, status, generatedAt) ?? withinCapture(status.observedAt ?? data.observedAt);
  function queried() {
    if (registrationClockRejected('whois', directory)) return '';
    if (directory.timeStatus === 'accepted') return withinCapture(directory.queriedAt);
    const chainTime = whoisPublicationTime(whois.chain, authority, 'retained');
    if (whois.queriedAt != null && chainTime != null
      && normalizeExplicitIsoTimestamp(whois.queriedAt) !== chainTime) return '';
    return withinCapture(chainTime ?? whois.queriedAt ?? directory.queriedAt ?? directory.observedAt ?? whois.observedAt);
  }
  return {
    rdapFetchedAt: fetched(rdap, registry),
    registrarFetchedAt: fetched(record(rdap.registrarRdap), record(registry.registrar)),
    whoisQueriedAt: queried(),
    generatedAt: generatedAt ?? lookup.observedAt,
  };
}

/**
 * Registration sources in attribution order: registry RDAP, WHOIS, then the
 * registration decision's repeated values under the source it names, never as
 * unattributed values. Uncollected sources are left out.
 */
function registrationSources(lookup: JsonRecord) {
  const clocks = registrationObservationClocks(lookup);
  const diagnostics = record(lookup.diagnostics);
  const availability = record(lookup.availability);
  const decisionSource = text(availability.source).toLowerCase();
  const target = lookup.registrableDomain;
  const decisionScoped = target == null || availability.domain == null
    || registrationPublicationMatchesDomain(availability.domain, target);
  const read = (publication: RegistrationPublication) => {
    const { id, label, parsed, source } = publication;
    const clock = id === 'rdap' ? clocks.rdapFetchedAt : clocks.whoisQueriedAt;
    const observed = observation(label, { ...record(lookup[id]), ...record(diagnostics[id]),
      ...(source.state == null ? {} : { status: source.state }), ...(clock == null ? {} : { observedAt: clock }) });
    return { publication, parsed, clock, observed: source.complete === false ? { ...observed, complete: false } : observed,
      fallback: id === decisionSource && !publication.mismatched && !publication.notFound && decisionScoped ? availability : undefined };
  };
  const { rdap, whois, whoisLeads } = registrationPublications(lookup);
  return { whoisLeads, sources: [read(rdap), read(whois)].filter(item => item.observed.state !== 'not_collected') };
}

/**
 * Each registration source's own lifecycle value. Inferences use these to
 * qualify the source, rather than reading the displayed key fact, which may
 * come from a failed or incomplete source.
 *
 * Display, history and comparison all read this one order: attribution order,
 * except that a usable published date ranks before one that its source does
 * not state and only the registration decision repeats. A limited published
 * date does not displace the decision's.
 */
export function lookupRegistrationDateFacts(document: unknown, field: RegistrationDateField): readonly LookupKeyFact[] {
  const lookup = record(document);
  if (lookup.type !== 'domain') return Object.freeze([]);
  const label = field === 'createdDate' ? 'Created' : field === 'expiryDate' ? 'Expires' : 'Updated';
  const { sources, whoisLeads } = registrationSources(lookup);
  const dates = sources.map(({ publication, observed, ...item }) => {
    const { id, unbound, unnamed, mismatched } = publication;
    const read = (fallback?: JsonRecord) => registrationDate(item.parsed, field, item.clock, lookup.generatedAt ?? lookup.observedAt, fallback);
    const date = read(item.fallback);
    // A compact response leaves the publication out, so there the decision's date stands for the published one.
    const published = read().value !== null || lookup[id] === undefined;
    const result: LookupKeyFact = fact('registration.' + label.toLowerCase(), label, text(date.value) || null,
      date.complete && !unbound ? observed : { ...observed, complete: false }, 'registry');
    const qualified = (limit: Pick<LookupKeyFact, 'dateUnusable' | 'dateOnlyOrderUnknown' | 'unidentified'> = {}) => ({ published, date: Object.freeze({ ...result, ...limit }) });
    if (!result.value || !sourceEligibility(observed).eligible) return qualified();
    if (date.dateOnlyOrderUnknown && !unbound) return qualified({ dateOnlyOrderUnknown: true });
    // Keep the inference gate closed, but do not blame a complete source
    // for publishing an approximate date that cannot be compared. That holds
    // whether or not the publication names the domain, and supports no value.
    if (!mismatched && !date.iso && date.sourceComplete) return qualified({ dateUnusable: true });
    if (unnamed && date.complete && !(whoisLeads && id === 'rdap')) return qualified({ unidentified: true });
    return qualified();
  });
  const [leading, other] = dates;
  if (leading && other && !leading.published && other.published
    && sourceEligibility({ state: other.date.sourceState, complete: other.date.complete }).eligible) dates.reverse();
  return Object.freeze(dates.map(item => item.date));
}

export function lookupRegistrationCreatedObservations(document: unknown): readonly LookupKeyFact[] {
  return lookupRegistrationDateFacts(document, 'createdDate');
}

// A partial response can still contain an intact event. Require an actual
// omission elsewhere, not merely a partial status or a plausible timestamp.
function partialRdapDate(lookup: JsonRecord, field: RegistrationDateField, item: LookupKeyFact): string | null {
  const rdap = record(record(lookup.diagnostics).rdap);
  const fetchedAt = normalizeExplicitIsoTimestamp(rdap.fetchedAt);
  if (item.source !== 'Registry RDAP' || !fetchedAt || rdap.status !== 'partial' || rdap.httpStatus !== 200
    || rdap.truncated === true || rdap.complete === false || item.complete === false) return null;
  // Compact responses repeat only the creation and expiry decision fields.
  if (lookup.rdap === undefined) return field === 'updatedDate' ? null : item.value;
  const data = record(lookup.rdap), publication = record(data.parsed);
  if (data.upstreamStatus !== 200 || normalizeExplicitIsoTimestamp(data.fetchedAt) !== fetchedAt
    || !lookupSourceTruncated(data) || !registrationPublicationMatchesDomain(publication.domain, lookup.registrableDomain)) return null;
  const date = registrationDate(publication, field, fetchedAt, lookup.generatedAt ?? lookup.observedAt);
  return date.complete ? date.iso : null;
}

// Last changed is context from the publication, not a registration decision.
// Creation and expiry must additionally agree with that decision. No field
// here qualifies the whole source for prior-registration comparisons.
// An omission elsewhere excuses a partial answer, but not one that also
// records its own failure or an inconclusive or not-found result.
function matchesRegistryDate(lookup: JsonRecord, field: RegistrationDateField, item: LookupKeyFact): boolean {
  if (contradictsOwnValues(record(item.source === 'WHOIS' ? lookup.whois : lookup.rdap))) return false;
  if (field === 'updatedDate') return partialRdapDate(lookup, field, item) !== null;
  const availability = record(lookup.availability);
  const diagnostics = record(lookup.diagnostics);
  const decisionSource = record(diagnostics.availability);
  const source = availability.source;
  if ((source !== 'rdap' && source !== 'whois')
    || item.source !== (source === 'rdap' ? 'Registry RDAP' : 'WHOIS')
    || !registrationPublicationMatchesDomain(availability.domain, lookup.registrableDomain)
    || (availability.state !== 'registered' && availability.state !== 'expiring' && availability.state !== 'for_sale')
    || decisionSource.status !== 'complete' || decisionSource.truncated === true || decisionSource.complete === false) return false;

  const { rdapFetchedAt, whoisQueriedAt, generatedAt } = registrationObservationClocks(lookup);
  const decision = registrationDate(availability, field, source === 'rdap' ? rdapFetchedAt : whoisQueriedAt, generatedAt);
  if (!decision.complete || !decision.iso || decision.iso !== availability[field + 'Iso']) return false;

  if (source === 'rdap') return partialRdapDate(lookup, field, item) === decision.iso;
  const whois = record(diagnostics.whois), data = record(lookup.whois);
  // The failed referral explains the partial state, not an explicit limit on
  // the source, whether the diagnostic or the answer records that limit.
  if (whois.status !== 'partial' || registrationSource(whois, data).complete === false) return false;
  if (lookup.whois === undefined) return hasFailedWhoisReferral(whois) && item.value === decision.iso;
  const { chainStatus, ...publication } = record(data.parsed);
  if (chainStatus !== 'partial'
    || publication.registrationStatus !== 'registered' || !hasFailedWhoisReferral(publication)
    || !registrationPublicationMatchesDomain(publication.domainName, lookup.registrableDomain)) return false;
  for (const key of ['authoritativeHop', 'failedHop', 'conflictingHop']) {
    if (Object.hasOwn(whois, key) && whois[key] !== publication[key]) return false;
  }
  const registry = Array.isArray(data.chain) ? record(data.chain[1]) : {};
  if (registry.error != null || (registry.server != null && registry.server !== publication.authoritativeHop)) return false;
  const date = registrationDate(publication, field, registry.queriedAt ?? whoisQueriedAt, generatedAt);
  return date.complete && date.iso === decision.iso;
}

/** The date that this Lookup supports, for display and for comparison with other observations. */
export function eligibleLookupDate(document: unknown, field: RegistrationDateField) {
  return lookupRegistrationDateFacts(document, field).find(item => item.value !== null && (
    sourceEligibility({ state: item.sourceState, complete: item.complete }).eligible
    || item.sourceState === 'partial' && matchesRegistryDate(record(document), field, item)
  ));
}

/** Key facts for a domain Lookup document. Other target types return none. */
export function buildLookupKeyFacts(document: unknown): readonly LookupKeyFact[] {
  const lookup = record(document);
  if (lookup.type !== 'domain') return Object.freeze([]);
  const availability = record(lookup.availability);
  const { sources, whoisLeads } = registrationSources(lookup);
  // A publication for another domain supplies no value here, and nor does unnamed RDAP beside WHOIS that names the domain.
  // Where no publication names the domain, an unnamed one still shows its values, marked as incomplete.
  const registration = sources.map(item => {
    const excluded = item.publication.mismatched || whoisLeads && item.publication.id === 'rdap';
    return { ...item, excluded, parsed: excluded ? {} : item.parsed, fallback: excluded ? undefined : item.fallback };
  });
  const excluded = new Set(registration.filter(item => item.excluded).map(item => item.observed.source));
  if (whoisLeads) registration.reverse();
  const repeated = registration.find(item => item.fallback);
  // Older summaries mixed resolver NS with published NS. Only the publication can attribute that field.
  if (repeated) registration.push({ ...repeated, parsed: { ...availability, nameservers: undefined } });
  const registrationFact = (id: string, label: string, read: (parsed: JsonRecord) => FactValue,
    field?: 'registrar' | 'statuses' | 'nameservers'): LookupKeyFact => {
    const candidates = registration.map(item => ({
      ...item, value: field === 'registrar' && item.publication.registrarAmbiguous ? null : read(item.parsed),
    }));
    const selected = candidates.find((item) => item.value !== null) ?? candidates[0];
    const observed = selected?.observed ?? { source: 'Registry RDAP', state: 'not_collected', complete: null, observedAt: null };
    const limited = selected && field && registrationValueLimited(selected.publication, field);
    const result = fact(id, label, selected?.value ?? null, limited ? { ...observed, complete: false } : observed, 'registry');
    return field === 'registrar' && selected?.publication.registrarAmbiguous && !selected.excluded
      ? Object.freeze({ ...result, registrarAmbiguous: true as const }) : result;
  };
  const dateFact = (field: RegistrationDateField, id: string, label: string) => {
    const dates = lookupRegistrationDateFacts(lookup, field)
      .map(item => excluded.has(item.source) ? Object.freeze({ ...item, value: null }) : item);
    if (whoisLeads) dates.reverse();
    return dates.find(item => item.value !== null) ?? dates[0] ?? registrationFact(id, label, () => null);
  };

  const issues = record(record(lookup.diagnostics).clockIssues);
  const dns = observation('DNS', availability.dns, lookup.generatedAt, !!issues.dns);
  const dnsRecords = record(record(availability.dns).records);
  const published = registrationFact('registration.nameservers', 'Nameservers', (parsed) => listValue(parsed.nameservers), 'nameservers');
  const resolver = listValue(resolverNameservers(availability, lookup.registrableDomain));
  const limitedAddresses = ['a', 'aaaa'].some(family => dnsQueryLimited(availability.dns, family));
  const http = observation('HTTP', availability.http, lookup.generatedAt, !!issues.http);
  const httpEvidence = record(availability.http);
  const handshake = scopedLookupTls(availability, String(lookup.registrableDomain ?? availability.domain ?? ''));
  const tls = observation('TLS', handshake, lookup.generatedAt, !!issues.tls);
  const certificate = record(handshake.certificate);
  const addresses = [...(Array.isArray(dnsRecords.a) ? dnsRecords.a : []), ...(Array.isArray(dnsRecords.aaaa) ? dnsRecords.aaaa : [])];
  const status = record(httpEvidence.response).status;

  return Object.freeze([
    registrationFact('registration.registrar', 'Registrar', (parsed) => entityName(parsed.registrar), 'registrar'),
    dateFact('createdDate', 'registration.created', 'Created'),
    dateFact('expiryDate', 'registration.expires', 'Expires'),
    registrationFact('registration.statuses', 'Statuses', (parsed) => listValue(parsed.statuses), 'statuses'),
    published.value !== null || !resolver ? published : fact('registration.nameservers', 'Nameservers', resolver,
      dnsQueryLimited(availability.dns, 'ns') ? { ...dns, complete: false } : dns, 'web-evidence'),
    fact('dns.addresses', 'IP addresses', listValue(addresses), limitedAddresses ? { ...dns, complete: false } : dns, 'web-evidence'),
    fact('http.final_origin', 'Final origin', websiteOrigin(httpEvidence.finalUrl), http, 'web-evidence'),
    fact('http.response_status', 'HTTP status', Number.isSafeInteger(status) ? String(status) : null, http, 'web-evidence'),
    fact('tls.issuer', 'TLS issuer', tlsIssuerLabel(certificate.issuer), tls, 'web-evidence'),
    fact('tls.valid_to', 'TLS expiry', text(certificate.validTo) || null, tls, 'web-evidence'),
  ]);
}

/** The displayed value, or a state-preserving description when none was reported. */
export function lookupKeyFactValueText(item: LookupKeyFact): string {
  if (item.registrarAmbiguous) return AMBIGUOUS_REGISTRAR;
  if (item.value !== null) return item.value;
  if (item.sourceState === 'not_collected') return 'Not collected';
  if (POSITIVE_STATES.has(item.sourceState) && item.complete !== false) return 'None reported';
  if (item.sourceState === 'partial' || item.complete === false) return 'Not reported; source incomplete';
  return 'Unavailable';
}

/**
 * Source and state, for example "Registry RDAP · success"; an uncollected source is named alone.
 * A list that explains date-only values once can ask for the short form beside each of them.
 */
export function lookupKeyFactProvenance(item: LookupKeyFact, explained = false): string {
  const qualification = item.dateOnlyOrderUnknown ? ` · ${explained ? 'date only' : DATE_ONLY_ORDER_UNKNOWN}`
    : item.dateUnusable ? ' · unusable date'
    : item.complete === false && !item.registrarAmbiguous && POSITIVE_STATES.has(item.sourceState) ? ' · incomplete field' : '';
  return item.sourceState === 'not_collected' ? item.source : `${item.source} · ${item.sourceState.replaceAll('_', ' ')}${qualification}`;
}
