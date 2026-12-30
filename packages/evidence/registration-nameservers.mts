import { isValidAsciiDomainName } from '../contracts/domain-name.mts';
import { sourceEligibility } from './evidence-eligibility.mts';
import { emailRecipient } from './email-recipient.mts';
import { rdapPublicationTime, registrationClockRejected, whoisAnswerTime } from './registry-dates.mts';

// Who a registration publication describes, and what limits it. Every consumer
// reads these decisions here, so a surface cannot qualify the same answer in its
// own way. Showing a value, using it as evidence and preferring one source over
// another remain separate choices for each consumer.

export const PORTABLE_REGISTRATION_NAMESERVER_LIMIT = 200;
export const AMBIGUOUS_REGISTRAR = 'Ambiguous: multiple registrar entities';

type PublishedRecord = Readonly<Record<string, unknown>>;

function record(value: unknown): PublishedRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as PublishedRecord : {};
}

/** A retained first-match name cannot resolve several registrar entities. Their numeric IDs are assessed separately. */
export function hasMultipleRegistrars(publication: PublishedRecord): boolean {
  const registrars = record(publication.entitiesByRole).registrar;
  return publication.registrarAmbiguous === true || Array.isArray(registrars) && registrars.length > 1;
}

/**
 * Whose abuse contact an RDAP answer lists: its own publisher's, its only registrar's, or one that it ties to neither.
 * An older record states none of these, which establishes no holder.
 */
export const ABUSE_CONTACT_HOLDERS = Object.freeze(['publisher', 'registrar', 'unresolved'] as const);
export type AbuseContactHolder = typeof ABUSE_CONTACT_HOLDERS[number];

/** The one address in an email contact that is written as text or as a mail link. */
export function publishedEmailAddress(value: string): string | null {
  const address = emailRecipient(value);
  if (address) return address.toLowerCase();
  try {
    const link = new URL(value);
    return link.protocol === 'mailto:' ? emailRecipient(decodeURIComponent(link.pathname))?.toLowerCase() ?? null : null;
  } catch {
    return null;
  }
}

/**
 * Where a published contact leads, to compare two of them and never to display one. Only the written form is set aside: a
 * link prefix, letter case in an email address and visual separators in a telephone number. A number keeps its `+` and any
 * extension, and no country code is inferred, so an international and a national form stay different.
 */
export function contactDestinationKey(channel: unknown, contact: string): string {
  const destination = channel === 'phone' ? contact.trim().replace(/^tel:/iu, '').replace(/[\s().\p{Pd}]/gu, '')
    : channel === 'email' ? publishedEmailAddress(contact) ?? contact.trim().toLowerCase() : contact;
  return `${String(channel)}\u0000${destination}`;
}

const succeeded = (state: unknown) => sourceEligibility({ state, complete: null }).eligible;
const UNSUCCESSFUL_STATES = new Set<unknown>(['partial', 'error', 'unsupported', 'not_found', 'skipped', 'disabled']);

/** A failure or an absence that an answer records for itself. Content that was left out does not explain either. */
function failedOutcome(answer: PublishedRecord): string | null {
  if (answer.status !== 'partial' && UNSUCCESSFUL_STATES.has(answer.status)) return String(answer.status);
  // A retained answer records the HTTP status as upstreamStatus, and a portable one as httpStatus.
  if (answer.upstreamStatus === 404 || answer.httpStatus === 404) return 'not_found';
  return answer.error != null ? 'error' : null;
}

/** The outcome that an answer records for itself, when it is not a success. */
function unsuccessfulOutcome(answer: PublishedRecord): string | null {
  if (answer.status === 'partial') return 'partial';
  const parsed = record(answer.parsed);
  return failedOutcome(answer) ?? (parsed.chainStatus === 'partial' || recordedResult(parsed) === 'inconclusive' ? 'partial' : null);
}

/**
 * Whether an answer records an outcome that contradicts the values beside it. A source that is already partial keeps that
 * state, so a reader that recovers an intact value from a partial answer must check this as well.
 */
export function contradictsOwnValues(answer: PublishedRecord): boolean {
  return failedOutcome(answer) !== null || recordedResult(record(answer.parsed)) !== null;
}

/** A source's own outcome, unless its diagnostic claims a success that the diagnostic or the answer contradicts. */
function sourceOutcome(diagnostic: PublishedRecord, answer: PublishedRecord): unknown {
  if (!succeeded(diagnostic.status)) return diagnostic.status;
  const outcome = unsuccessfulOutcome(answer) ?? (diagnostic.httpStatus === 404 ? 'not_found' : null);
  if (outcome) return outcome;
  // WHOIS records a not-found result in an answer that is "complete". RDAP is a "success" only when it returned the object,
  // so the same marker there contradicts the answer. It is then neither a complete publication nor evidence of absence.
  return diagnostic.status === 'success' && recordedResult(record(answer.parsed)) === 'not_found' ? 'partial' : diagnostic.status;
}

/**
 * The result a WHOIS answer records when it found no registration or could not establish one. A missing status is an
 * older record, not a contradiction. A registered status beside a not-found flag is one, so it establishes neither.
 */
function recordedResult({ registrationStatus, notFound }: PublishedRecord): 'not_found' | 'inconclusive' | null {
  if (registrationStatus === 'not_found' || registrationStatus == null && notFound === true) return 'not_found';
  return registrationStatus === 'inconclusive' || notFound === true ? 'inconclusive' : null;
}

// All that a not-found answer keeps: its result, the servers that gave it, and the wording that registries use for it.
const NOT_FOUND_FIELDS = new Set(['domain', 'domainName', 'notFound', 'notFoundSource', 'authoritativeHop', 'failedHop',
  'conflictingHop', 'chainStatus', 'contactsExcluded']);
const NOT_FOUND_STATUS = /^(?:220(?:\s+available)?|available|free|no|false|(?:domain\s+)?not\s+(?:found|registered)|no\s+object\s+found)[.!]?$/iu;
// The empty form of the fields that every parsed WHOIS answer carries.
const NO_REGISTRATION: PublishedRecord = {
  nameservers: [], contactsByRole: {}, createdDateIso: null, expiryDateIso: null, updatedDateIso: null,
  lifecycle: { createdDate: null, expiryDate: null, updatedDate: null, createdDateIso: null, expiryDateIso: null, updatedDateIso: null },
};

function notFoundPublication(parsed: PublishedRecord): PublishedRecord {
  const { statuses, fieldsTruncated } = parsed;
  return {
    ...Object.fromEntries(Object.entries(parsed).filter(([key, value]) => NOT_FOUND_FIELDS.has(key) && (value === null || typeof value !== 'object'))),
    ...Object.fromEntries(Object.entries(NO_REGISTRATION).filter(([key]) => Object.hasOwn(parsed, key))),
    registrationStatus: 'not_found',
    ...(Array.isArray(statuses) ? { statuses: statuses.filter(item => typeof item === 'string' && NOT_FOUND_STATUS.test(item.trim())) } : {}),
    ...(Array.isArray(fieldsTruncated) ? { fieldsTruncated } : {}),
  };
}

/** The registration content that an answer publishes. Values left beside a not-found result describe no registration. */
export function publishedRegistration(diagnostic: PublishedRecord, answer: PublishedRecord): PublishedRecord {
  const parsed = record(answer.parsed);
  if (recordedResult(parsed) === 'not_found') return notFoundPublication(parsed);
  if (sourceOutcome(diagnostic, answer) === 'not_found') return {};
  // A bare partial status may only concern a referral. Keep an explicit
  // whole-answer limit with the values when a comparison drops the wrapper.
  return registrationSource(diagnostic, answer).complete === false && Object.keys(parsed).length
    ? { ...parsed, complete: false } : parsed;
}

/** What supplied a compact registration value. `dns` is a live delegation, not a registration publication. */
export type RegistrationSupplier = 'rdap' | 'whois' | 'dns';
const REGISTRATION_SUPPLIERS = ['rdap', 'whois', 'dns'] as const;
export const COMPACT_REGISTRATION_FIELDS = Object.freeze(['registrarName', 'nameservers', 'createdDate', 'expiryDate', 'privacyProtected'] as const);
export type CompactRegistrationField = typeof COMPACT_REGISTRATION_FIELDS[number];
type RegistrationFieldSources = Partial<Record<CompactRegistrationField, RegistrationSupplier | 'not_recorded'>>;

/**
 * The source that supplied a compact record's registration values, with each field that came from another or an
 * unrecorded source. Nothing here means that the source is unknown, as it is for every older record.
 */
export interface RegistrationProvenance {
  registrationSource?: RegistrationSupplier;
  registrationFieldSources?: RegistrationFieldSources;
}

function registrationSupplier(value: unknown): RegistrationSupplier | null {
  return REGISTRATION_SUPPLIERS.find(source => source === value) ?? null;
}

/** Name the supplier once and keep only the fields that differ from it. A field left out follows the supplier. */
export function registrationProvenance(source: unknown, fields: Readonly<Partial<Record<CompactRegistrationField, unknown>>> = {}): RegistrationProvenance {
  const supplier = registrationSupplier(source);
  const exceptions = COMPACT_REGISTRATION_FIELDS.flatMap(field => {
    if (!Object.hasOwn(fields, field)) return [];
    const own = registrationSupplier(fields[field]);
    return own === supplier ? [] : [[field, own ?? 'not_recorded'] as const];
  });
  return {
    ...(supplier ? { registrationSource: supplier } : {}),
    ...(exceptions.length ? { registrationFieldSources: Object.fromEntries(exceptions) as RegistrationFieldSources } : {}),
  };
}

/** Provenance for retained values whose sources are already resolved, naming their most common known source once. */
export function retainedRegistrationProvenance(sources: Readonly<Partial<Record<CompactRegistrationField, RegistrationSupplier | null>>>): RegistrationProvenance {
  const known = Object.values(sources);
  const count = (source: RegistrationSupplier) => known.filter(item => item === source).length;
  const [supplier] = REGISTRATION_SUPPLIERS.filter(source => count(source) > 0).sort((left, right) => count(right) - count(left));
  return registrationProvenance(supplier, sources);
}

/** Read bounded provenance from a retained record. An unrecognised source is unknown and never falls back to another. */
export function readRegistrationProvenance(value: PublishedRecord | RegistrationProvenance): RegistrationProvenance {
  return registrationProvenance(value.registrationSource, record(value.registrationFieldSources));
}

/** The recorded source of one compact value, or null when it is unknown. */
export function registrationFieldSource(provenance: RegistrationProvenance, field: CompactRegistrationField): RegistrationSupplier | null {
  const own = provenance.registrationFieldSources?.[field];
  return own === 'not_recorded' ? null : own ?? provenance.registrationSource ?? null;
}

/**
 * The state of the source that supplied a compact registration value. A limited decision always limits it, and no other
 * source's success stands in for the supplier. A live delegation publishes no registration value.
 */
export function compactRegistrationState<T extends string>(
  coverage: readonly { source: string; state: T }[], supplier: RegistrationSupplier | null,
): T | 'not_recorded' | 'unavailable' {
  const state = (source: string) => coverage.find(item => item.source === source)?.state;
  const decision = state('availability');
  if (decision !== undefined && decision !== 'complete') return decision;
  if (supplier === 'dns') return 'unavailable';
  if (supplier) return state(supplier) ?? 'not_recorded';
  // An older record does not name its supplier. Complete RDAP qualifies the value only if partial WHOIS could not have
  // supplied it. RDAP that was not complete still limits it, whether or not WHOIS answered.
  const rdap = state('rdap'), whois = state('whois');
  if (rdap === 'complete' && whois === 'partial') return 'not_recorded';
  return rdap ?? whois ?? decision ?? 'not_recorded';
}

function canonicalPublishedName(value: unknown): string | null {
  const name = typeof value === 'string' ? value.trim().toLowerCase().replace(/\.$/u, '') : null;
  return isValidAsciiDomainName(name) ? name : null;
}

export function registrationPublicationMatchesDomain(publicationName: unknown, domain: unknown): boolean {
  const published = canonicalPublishedName(publicationName);
  return published !== null && published === canonicalPublishedName(domain);
}

/** Resolver answers are separate from delegation facts repeated by the registration decision. */
export function resolverNameservers(availability: PublishedRecord, domain: unknown) {
  const host = availability.observationHostname;
  if (host != null && !registrationPublicationMatchesDomain(host, domain ?? availability.domain)) return null;
  return record(record(availability.dns).records).ns;
}

/** WHOIS leads only when it names the domain and RDAP does not. */
export function whoisPublicationLeads(domain: unknown, rdapName: unknown, whoisName: unknown): boolean {
  return registrationPublicationMatchesDomain(whoisName, domain) && !registrationPublicationMatchesDomain(rdapName, domain);
}

/** Content with no domain name cannot be tied to this domain. A not-found answer has no publication to name. */
function unnamedPublication(domain: unknown, publication: PublishedRecord, name: unknown): boolean {
  return domain != null && name == null && recordedResult(publication) !== 'not_found' && Object.keys(publication).length > 0;
}

/** A source's state, with any limit on the answer as a whole. It is the same whether the diagnostic or the answer records it. */
export function registrationSource(diagnostic: PublishedRecord, answer: PublishedRecord) {
  const limited = [diagnostic, answer, record(answer.parsed)].some(item => item.complete === false || item.truncated === true);
  return { state: sourceOutcome(diagnostic, answer), complete: limited ? false : null };
}

/** The same decision as a single state, for readers that take no separate completeness. */
export function registrationSourceState(diagnostic: PublishedRecord, answer: PublishedRecord): string | undefined {
  const { state, complete } = registrationSource(diagnostic, answer);
  if (typeof state !== 'string') return undefined;
  return complete === false && succeeded(state) ? 'partial' : state;
}

const PUBLICATION_LABELS = { rdap: 'Registry RDAP', whois: 'WHOIS' } as const;

/** The publication that a labelled fact came from, or null when it names neither. */
export function labelledRegistrationSource(label: unknown): 'rdap' | 'whois' | null {
  return label === PUBLICATION_LABELS.rdap ? 'rdap' : label === PUBLICATION_LABELS.whois ? 'whois' : null;
}

function registrationPublication(id: 'rdap' | 'whois', domain: unknown, diagnostic: PublishedRecord, answer: PublishedRecord) {
  const published = publishedRegistration(diagnostic, answer), source = registrationSource(diagnostic, answer);
  const registrarAmbiguous = id === 'rdap' && hasMultipleRegistrars(published);
  const parsed = registrarAmbiguous && published.registrar != null ? { ...published, registrar: null } : published;
  const name = id === 'rdap' ? parsed.domain : parsed.domainName;
  const identified = registrationPublicationMatchesDomain(name, domain);
  const mismatched = domain != null && name != null && !identified;
  const unnamed = unnamedPublication(domain, parsed, name), unbound = mismatched || unnamed;
  const result = recordedResult(parsed), notFound = source.state === 'not_found' || result === 'not_found';
  return {
    id, label: PUBLICATION_LABELS[id], parsed, name, source, identified, mismatched, unnamed, unbound, notFound,
    registrarAmbiguous, contradicted: contradictsOwnValues(answer),
    /** Whether this source can support a value that the registration decision repeats from it. */
    supportsDecision: !unbound && !notFound && result !== 'inconclusive',
  };
}

export type RegistrationPublication = ReturnType<typeof registrationPublication>;

/**
 * Whether an answer can support an action, not only be read: it is complete, identifies this domain and does not contradict
 * itself. A WHOIS record joins several servers, so a failure or conflict at another one does not limit what this one answered.
 */
export function supportsRegistrationAction(
  { id, parsed, source, identified, supportsDecision, contradicted }: RegistrationPublication, server: unknown = parsed.authoritativeHop,
): boolean {
  if (!identified || !supportsDecision || contradicted || source.complete === false) return false;
  const limited = [parsed.failedHop, parsed.conflictingHop].filter(item => item != null);
  return sourceEligibility(source).eligible
    || id === 'whois' && source.state === 'partial' && server != null && limited.length > 0 && !limited.includes(server);
}

/** When each answer that can support an action was given. A null time offers no contact, which stays readable. */
export type RegistrationContactTimes = Readonly<{
  rdap: string | null;
  registrarRdap: string | null;
  /** One WHOIS record can combine several servers, so each contact has the time of the answer that published it. */
  whois: Readonly<{ email: string | null; phone: string | null }>;
}>;

/** Only the publication identifying this registration can supply an actionable contact.
 * The registrar referral is a separate answer, not part of the registry's identity. */
export function registrationContactScope(lookup: PublishedRecord): { contactTimes: RegistrationContactTimes; decision: boolean } {
  const { rdap, whois, decision } = registrationPublications(lookup);
  const diagnostics = record(lookup.diagnostics), registry = record(diagnostics.rdap), registrar = record(registry.registrar);
  const directory = record(diagnostics.whois);
  const answer = record(lookup.rdap), referredAnswer = record(answer.registrarRdap), chain = record(lookup.whois).chain;
  const referral = registrationPublication('rdap', lookup.registrableDomain ?? record(lookup.availability).domain, registrar, referredAnswer);
  // An entity that was left out could be another registrar, so it limits every contact in the answer.
  const answered = (item: RegistrationPublication, publication: PublishedRecord, diagnostic: PublishedRecord) =>
    supportsRegistrationAction(item) && !publishedValueLimited(item.parsed, 'entities')
      ? rdapPublicationTime(publication, diagnostic, lookup.generatedAt) || null : null;
  const queried = (channel: 'email' | 'phone', field: string) => {
    const hop = record(whois.parsed.abuseContactHops)[channel];
    const server = Array.isArray(chain) && typeof hop === 'number' ? record(chain[hop]).server : null;
    return !supportsRegistrationAction(whois, server) || publishedValueLimited(whois.parsed, field)
      || hop === 1 && registrationClockRejected('whois', directory) ? null : whoisAnswerTime(chain, hop, lookup.generatedAt);
  };
  const usable = (item: RegistrationPublication) => item.identified && item.supportsDecision
    && !item.contradicted && sourceEligibility(item.source).reason !== 'source_failed';
  return {
    contactTimes: {
      rdap: answered(rdap, answer, registry),
      registrarRdap: answered(referral, referredAnswer, registrar),
      whois: { email: queried('email', 'abuseEmail'), phone: queried('phone', 'abusePhone') },
    },
    decision: decision ? usable(decision) : !rdap.unbound && !whois.unbound && (usable(rdap) || usable(whois)),
  };
}

/**
 * Both registration answers in a Lookup, and the one its registration decision names. `unbound` content names
 * another domain or none, so it is not evidence about this one, even where the decision repeats it. An answer
 * without content, such as a compact, decision-only or not-found one, is neither identified nor unbound and
 * keeps its own meaning.
 */
export function registrationPublications(lookup: PublishedRecord) {
  const diagnostics = record(lookup.diagnostics), availability = record(lookup.availability);
  const domain = lookup.registrableDomain ?? availability.domain;
  const rdap = registrationPublication('rdap', domain, record(diagnostics.rdap), record(lookup.rdap));
  const whois = registrationPublication('whois', domain, record(diagnostics.whois), record(lookup.whois));
  return {
    rdap, whois, decision: availability.source === 'rdap' ? rdap : availability.source === 'whois' ? whois : null,
    // Older decisions can repeat an arbitrary first match without naming the source.
    decisionRegistrar: rdap.registrarAmbiguous && (!availability.source || availability.source === 'rdap') ? null : availability.registrar,
    whoisLeads: Object.keys(rdap.parsed).length > 0 && whoisPublicationLeads(domain, rdap.name, whois.name),
  };
}

type PublishedField = 'registrar' | 'dnssec' | 'dsData' | 'nameservers' | 'statuses';

/** Whether an omission can affect this value. Omissions elsewhere in the publication do not count. */
export function publishedValueLimited(publication: PublishedRecord, field: string): boolean {
  const { fieldsTruncated: fields, truncatedEntityRoles: roles } = publication;
  return publication.complete === false || publication.serverTruncated === true || publication.truncated === true || publication[`${field}Truncated`] === true
    || Array.isArray(fields) && (fields.length > 64 || fields.includes(field))
    || field === 'registrar' && Array.isArray(roles) && (roles.length > 11 || roles.includes('registrar'));
}

/** Whether anything limits a published value: who it describes, the answer as a whole, or an omission that affects it. */
export function registrationValueLimited({ parsed, source, unbound, registrarAmbiguous }: RegistrationPublication, field: PublishedField): boolean {
  return unbound || source.complete === false || field === 'registrar' && registrarAmbiguous || publishedValueLimited(parsed, field);
}

/** The distinct names in one written form, or null unless every entry is a usable name and the list is within its limit. */
export function canonicalNameservers(names: readonly unknown[]): string[] | null {
  if (!names.length || names.length >= PORTABLE_REGISTRATION_NAMESERVER_LIMIT) return null;
  const values = new Set<string>();
  for (const item of names) {
    const name = canonicalPublishedName(item);
    if (!name) return null;
    values.add(name);
  }
  return [...values].sort();
}

/** Qualify a published set before a presentation or storage cap can shorten it. */
export function completePublishedNameservers(
  publication: PublishedRecord,
  source: Readonly<{ state: unknown; complete?: boolean | null }>,
  domain: unknown,
  name: unknown,
): string[] | null {
  const { nameservers } = publication;
  if (!registrationPublicationMatchesDomain(name, domain)
    || !sourceEligibility({ state: source.state, complete: source.complete }).eligible
    || publishedValueLimited(publication, 'nameservers') || publication.chainStatus === 'partial'
    || !Array.isArray(nameservers)) return null;
  return canonicalNameservers(nameservers);
}
