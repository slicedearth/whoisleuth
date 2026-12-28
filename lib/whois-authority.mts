// Authority-aware interpretation of WHOIS referral chains. Only the first
// registry response referred by IANA can decide existence; later registrar
// output is diagnostic and cannot replace an inconclusive registry result.

import type { WhoisHop } from './whois-chain.mts';
import { whoisPublicationTime, type WhoisAuthority } from './whois-contracts.mts';
import { normalizeWhoisChain } from './whois-normalization.mts';
import { WHOIS_FIELD_PATTERNS } from './whois-parser-support.mts';
import { MAX_WHOIS_BYTES } from './whois-transport.mts';
import { normalizeEvidenceHostname } from '../packages/evidence/domain-name.mts';
import {
  parseIndentedWhoisValue,
  whoisFieldLimit,
} from './whois-values.mts';

const LINE_NOT_FOUND_PATTERNS = Object.freeze([
  /^[ \t]*(?:%{1,2}[ \t]*)?(?:error(?::\d+)?[ \t:.-]*)?no match(?:[ \t]+for(?:[ \t]+domain)?(?:[ \t]+["']?[a-z0-9.-]{1,253}["']?)?)?[.!]?[ \t]*$/im,
  /^[ \t]*(?:%{1,2}[ \t]*)?(?:error(?::\d+)?[ \t:.-]*)?no entries found(?:[ \t]+(?:for(?:[ \t]+(?:the[ \t]+)?(?:selected source\(s\)|this query|query[ \t]+["']?[a-z0-9.-]{1,253}["']?))|in[ \t]+the[ \t]+\.[a-z0-9-]{1,63}[ \t]+database))?[.!]?[ \t]*$/im,
  /^[ \t]*[a-z0-9.-]{1,253}[ \t]*:[ \t]*no entries found\.?[ \t]*$/im,
  /^[ \t]*(?:%{1,2}[ \t]*)?(?:domain[ \t]+)?not found(?::[ \t]*[a-z0-9.-]{1,253})?[.!]?[ \t]*$/im,
  /^[ \t]*(?:the[ \t]+)?domain[ \t]+["']?[a-z0-9.-]{1,253}["']?[ \t]+(?:was[ \t]+)?not found\.?[ \t]*$/im,
  /^[ \t]*(?:domain[ \t]+status|the queried object does not exist)[ \t]*:[ \t]*(?:domain[ \t]+not found|no object found)[.!]?[ \t]*$/im,
  /^[ \t]*no object found!?[ \t]*$/im,
  /^[ \t]*(?:%{1,2}[ \t]*)?(?:error(?::\d+)?[ \t:.-]*)?(?:the[ \t]+)?domain(?:[ \t]+is|[ \t]+has)?[ \t]+not[ \t]+(?:been[ \t]+)?registered\.?[ \t]*$/im,
  /^[ \t]*(?:domain[ \t]+)?status[ \t]*:[ \t]*(?:available|free)[ \t]*$/im,
  /^[ \t]*registration[ \t]+status[ \t]*:[ \t]*available[ \t]*$/im,
  /^[ \t]*registered[ \t]*:[ \t]*(?:no|false)[ \t]*$/im,
  /^[ \t]*[a-z0-9.-]{1,253}[ \t]+is[ \t]+(?:available[ \t]+for[ \t]+(?:purchase|registration)|free)[.!]?[ \t]*$/im,
  /^[ \t]*%[ \t]*nothing found[ \t]*$/im,
  /^[ \t]*[a-z0-9](?:[a-z0-9.-]{0,252})[ \t]+is free[ \t]*$/im,
  /^[ \t]*el dominio no se encuentra registrado en nic argentina[ \t]*$/im,
  /^[ \t]*the domain has not been registered\.?[ \t]*$/im,
  /^[ \t]*the queried object does not exist:[ \t]*no matching objects found[ \t]*$/im,
  /^[ \t]*no record found for[ \t]+'[a-z0-9.-]{1,253}'\.?[ \t]*$/im,
  /^[ \t]*no data found[ \t]*$/im,
  /^[ \t]*>>[ \t]*no data found for domain[ \t]*:[ \t]*[a-z0-9.-]{1,253}[ \t]*$/im,
  /^[ \t]*domain[ \t]+[a-z0-9.-]{1,253}[ \t]+is available for purchase[ \t]*$/im,
]);

const NZ_NOT_FOUND_RE = /^[ \t]*query_status[ \t]*:[ \t]*220(?:\s|$)/im;
const NZ_POSITIVE_RE = /^[ \t]*query_status[ \t]*:[ \t]*(?:200|210)(?:\s|$)/im;
const NZ_TEMPORARY_FAILURE_RE = /^[ \t]*query_status[ \t]*:[ \t]*4\d{2}(?:\s|$)/im;

// A refusal describes this response; a footer describing permitted query
// frequency does not. Keep explicit refusals ahead of echoed domain fields.
const RATE_LIMIT_LINE_RE = /^[ \t]*(?:[%#*;>-]+[ \t]*)?(?:(?:error|status)[ \t:.-]+)?(?:whois[ \t]+limit[ \t]+exceeded|query[ \t]+(?:rate[ \t-]*)?limit[ \t]+exceeded|(?:request|query)[ \t]+limit[ \t]+(?:exceeded|reached)|rate[ \t-]*limit(?:ed|[ \t]+(?:exceeded|reached))|too[ \t]+many[ \t]+(?:requests|queries)|quota[ \t]+exceeded|number[ \t]+of[^\r\n]{0,120}[ \t]+exceeded|(?:requests?|queries?)[ \t]+(?:are[ \t]+)?throttled|throttled|(?:service[ \t]+)?temporarily[ \t]+unavailable)\b[^\r\n]{0,240}$/im;
const RETRY_LINE_RE = /^[ \t]*(?:[%#*;>-]+[ \t]*)?(?:(?:error|status)[ \t:.-]+)?(?:rate[ \t-]*limit|(?:please[ \t]+)?try[ \t]+again[ \t]+later|please[ \t]+wait(?:[ \t]+\d{1,6}[ \t]+(?:seconds?|minutes?|hours?))?(?:[ \t]+(?:and[ \t]+)?(?:retry|try[ \t]+again)(?:[ \t]+later)?)?)[.!]?[ \t]*$/im;

const POSITIVE_REGISTRATION_RE = /^[ \t*]*(?:Domain(?:[ \t]+Name)?|domainname|Registrar|Registrar WHOIS Server|Creation Date|Created(?: On)?|Registry Expiry Date|Registered(?: On)?|Name Server|nserver|Sponsoring Registrar)[ \t.]*:[ \t]*\S/im;
const POSITIVE_BRACKET_RE = /\[(?:Domain Name|Registrant|Name Server)\][ \t]*\S/i;

// A negative response may repeat the domain name or say "Registered: no".
// Neither is a registration detail. Other object fields can instead mean
// that a bare "Not found" line describes only a contact or another section.
const REGISTRATION_DETAIL_RE = /^[ \t*]*(?:Registry Domain ID|Registrar|Registrar WHOIS Server|Creation Date|Created(?: On)?|Registry Expiry Date|Registered(?: On)?|Name ?Servers?|nserver|Sponsoring Registrar|Registrant(?: Name)?)[ \t.]*:[ \t]*(?!(?:no|false)[ \t]*$)\S/im;
const REGISTERED_STATUS_RE = /^[ \t]*(?:domain[ \t]+|registration[ \t]+)?status[ \t]*:[ \t]*(?:active|busy|registered|ok|(?:client|server)[a-z]+|redemptionPeriod|pendingDelete)\b/im;
const SECTIONED_NAMESERVER_RE = /^[ \t*]*(?:(?:Domain )?Name ?Servers|Domain Servers|DNS Servers|Name Server Information)[ \t.]*(?::[ \t]*)?\r?\n[ \t]*[a-z0-9.-]+\.[a-z]{2,}(?:[ \t]|$)/im;
const CREATED_RECORD_RE = /^[ \t]*Record created(?: on)?(?:[ \t]*:[ \t]*|[ \t]+)\d/im;
const SUBSECTION_ABSENCE_RE = /^[ \t]*(?:(?:administrative|technical|billing|registrant)[ \t]+)?(?:contact|dnssec|nameservers?)[ \t]*:[ \t]*\r?\n[ \t]*(?:not found|no data found|no object found)[.!]?[ \t]*$/im;

function hasSectionedRegistrationEvidence(text: string): boolean {
  if (
    !/^[ \t]*Relevant dates[ \t]*:[ \t]*$/im.test(text)
    || !/^[ \t]*Registration status[ \t]*:[ \t]*$/im.test(text)
  ) {
    return false;
  }
  const domain = parseIndentedWhoisValue(
    text,
    /^[ \t]*Domain(?: name)?[ \t]*:[ \t]*$/im,
    whoisFieldLimit('domainName'),
  );
  const status = parseIndentedWhoisValue(
    text,
    /^[ \t]*Registration status[ \t]*:[ \t]*$/im,
    160,
  );
  return Boolean(domain?.value && status?.value);
}

export function hasNicKgRegistrationEvidence(text: string): boolean {
  return /^% This is the \.kg ccTLD Whois server[ \t]*$/im.test(text)
    && /^[ \t]*Domain[ \t]+[a-z0-9.-]+[ \t]+\([A-Z][A-Z0-9_-]*\)[ \t]*$/im.test(text)
    && /^[ \t]*Record created[ \t]*:[ \t]*\S/im.test(text)
    && /^[ \t]*Name servers in the listed order[ \t]*:[ \t]*$/im.test(text);
}

function canonicalObjectName(value: string): string | null {
  return normalizeEvidenceHostname(value.trim().replace(/^["']|["'.]+$/gu, ''), false) || null;
}

/** Whether a response names the requested domain, names another, or (null) names none. */
function responseNamesDomain(text: string, requestedDomain: string): boolean | null {
  const expected = canonicalObjectName(requestedDomain);
  if (!expected) return false;
  let named: true | null = null;
  const identityPatterns = [
    /^[ \t*]*(?:domain(?:[ \t]+name)?|domain_name|domainname)[ \t.]*:[ \t]*(\S[^\r\n]*)$/gimu,
    /^[ \t]*\[Domain Name\][ \t]*(\S[^\r\n]*)$/gimu,
    /^[ \t]*Domain[ \t]+([^\s()]+)[ \t]+\([A-Z][A-Z0-9_-]*\)[ \t]*$/gmu,
    /^[ \t]*Domain(?: name)?[ \t]*:[ \t]*\r?\n(?:[ \t]*\r?\n)*[ \t]+(?:name:[ \t]*)?(\S[^\r\n]*)$/gimu,
  ];
  for (const pattern of identityPatterns) {
    for (const match of text.matchAll(pattern)) {
      // A few registries publish Unicode plus its parenthesised ASCII form.
      const names = (match[1] ?? '').split(/[ \t()]+/u).filter(Boolean);
      if (!names.length || names.some(name => canonicalObjectName(name) !== expected)) return false;
      named = true;
    }
  }
  for (const pattern of LINE_NOT_FOUND_PATTERNS) {
    for (const match of text.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))) {
      const names = match[0].match(/[a-z0-9-]+(?:\.[a-z0-9-]+)+\.?/giu) ?? [];
      if (names.some(name => canonicalObjectName(name) !== expected)) return false;
    }
  }
  return named;
}

/** An echoed object may qualify this response, never a different query. */
export function whoisResponseMatchesDomain(text: string, requestedDomain: string): boolean {
  // Known complete negative line formats without an echoed name retain their
  // existing meaning only within the exact IANA-referred registry response.
  return responseNamesDomain(text, requestedDomain) !== false;
}

export function whoisHopFailure(hop: WhoisHop): 'error' | 'rate_limited' | null {
  if (hop.error) return 'error';
  const text = hop.response || '';
  return RATE_LIMIT_LINE_RE.test(text) || RETRY_LINE_RE.test(text) || NZ_TEMPORARY_FAILURE_RE.test(text)
    ? 'rate_limited' : null;
}

// Use the parser's aliases, including country-specific lifecycle labels.
// A domain echo or a negative registration flag is not a positive field.
const publicationDetails = [
  ...WHOIS_FIELD_PATTERNS.registrar, ...WHOIS_FIELD_PATTERNS.registrarIanaId,
  ...WHOIS_FIELD_PATTERNS.createdDate, ...WHOIS_FIELD_PATTERNS.expiryDate,
  ...WHOIS_FIELD_PATTERNS.updatedDate,
].map(pattern => new RegExp(pattern.source, 'gim'));

function hasPublicationDetails(text: string): boolean {
  for (const pattern of publicationDetails) {
    for (const match of text.matchAll(pattern)) {
      const value = match[1]!.trim();
      if (value && !/^(?:no|false|available|free)$/iu.test(value)) return true;
    }
  }
  return false;
}

function classifyHopEvidence(hop: WhoisHop, index: number, requestedDomain?: string): string {
  const failure = whoisHopFailure(hop);
  if (failure) return failure;
  const text = hop.response || '';
  if (!text.trim()) return 'inconclusive';
  if (index > 0 && requestedDomain !== undefined && !whoisResponseMatchesDomain(text, requestedDomain)) return 'conflicting';
  if (NZ_NOT_FOUND_RE.test(text) || LINE_NOT_FOUND_PATTERNS.some(pattern => pattern.test(text))) {
    if (index > 0 && (REGISTRATION_DETAIL_RE.test(text) || REGISTERED_STATUS_RE.test(text) || hasPublicationDetails(text)
      || SECTIONED_NAMESERVER_RE.test(text) || CREATED_RECORD_RE.test(text) || SUBSECTION_ABSENCE_RE.test(text)
      || /\[(?:Registrant|Name Server)\][ \t]*\S/i.test(text)
      || NZ_POSITIVE_RE.test(text) || hasSectionedRegistrationEvidence(text) || hasNicKgRegistrationEvidence(text))) {
      return 'conflicting';
    }
    return 'negative';
  }
  if (
    index > 0
    && (
      POSITIVE_REGISTRATION_RE.test(text)
      || POSITIVE_BRACKET_RE.test(text)
      || NZ_POSITIVE_RE.test(text)
      || hasSectionedRegistrationEvidence(text)
      || hasNicKgRegistrationEvidence(text)
    )
  ) {
    return 'positive';
  }
  return 'inconclusive';
}

/** Whether a registry or registrar answer names this domain without failing, denying it or contradicting itself. */
export function whoisHopIdentifiesDomain(hop: WhoisHop, index: number, requestedDomain: string): boolean {
  return index > 0 && responseNamesDomain(hop.response || '', requestedDomain) === true
    && ['positive', 'inconclusive'].includes(classifyHopEvidence(hop, index, requestedDomain));
}

function normalizedWhoisServer(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase().replace(/\.+$/u, '');
  return /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/u.test(normalized) ? normalized : null;
}

function ianaRegistryReferral(hop: WhoisHop | undefined, requestedDomain?: string): string | null {
  if (!hop || normalizedWhoisServer(hop.server) !== 'whois.iana.org' || typeof hop.response !== 'string') return null;
  if (requestedDomain !== undefined) {
    const root = canonicalObjectName(requestedDomain)?.split('.').at(-1);
    if (!root || !whoisResponseMatchesDomain(hop.response, root)) return null;
  }
  for (const pattern of [
    /^[ \t]*refer:[ \t]*([a-zA-Z0-9.\-]+)/mi,
    /^[ \t]*ReferralServer:[ \t]*whois:\/\/([a-zA-Z0-9.\-]+)/mi,
    /^[ \t]*whois:[ \t]*([a-zA-Z0-9.\-]+)/mi,
  ]) {
    const referral = normalizedWhoisServer(hop.response.match(pattern)?.[1]);
    if (referral) return referral;
  }
  return null;
}

/** A complete, target-bound delegation record can establish missing service;
 * merely reaching the end of an unrecognised response cannot. */
function ianaDiscoveryHasNoWhoisService(chain: unknown, hop: WhoisHop, requestedDomain?: string): boolean {
  const expectedRoot = requestedDomain === undefined ? null : canonicalObjectName(requestedDomain)?.split('.').at(-1);
  if (!expectedRoot || normalizedWhoisServer(hop.server) !== 'whois.iana.org') return false;
  if (!Array.isArray(chain) || chain.length !== 1) return false;
  const original = chain[0]?.response;
  // Normalisation bounds imported text. Do not interpret a clipped prefix as
  // an entire discovery record with no referral in its omitted remainder.
  if (typeof original !== 'string' || original.length > MAX_WHOIS_BYTES
    || Buffer.byteLength(original, 'utf8') > MAX_WHOIS_BYTES) return false;
  const text = hop.response ?? '';
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/u.test(text)
    || classifyHopEvidence(hop, 0) !== 'inconclusive') return false;
  const fields = new Map<string, string>();
  const emptyServiceFields = new Set<string>();
  let previousServiceField = false;
  for (const line of text.split('\n')) {
    if (previousServiceField && /^[ \t]+\S/u.test(line)) return false;
    previousServiceField = false;
    if (/^[ \t]*(?:refer|ReferralServer|whois)\b/iu.test(line)) {
      const service = line.match(/^[ \t]*(refer|ReferralServer|whois):[ \t]*$/iu)?.[1]?.toLowerCase();
      if (!service || emptyServiceFields.has(service)) return false;
      emptyServiceFields.add(service);
      previousServiceField = true;
    }
    const field = line.match(/^[ \t]*(domain|organisation|status|source):[ \t]*(.*)$/iu);
    if (!field) continue;
    const key = field[1]!.toLowerCase();
    if (fields.has(key)) return false;
    fields.set(key, field[2]!.trim());
  }
  return emptyServiceFields.size > 0
    && fields.get('domain')?.toLowerCase() === expectedRoot
    && Boolean(fields.get('organisation'))
    && fields.get('status')?.toUpperCase() === 'ACTIVE'
    && fields.get('source')?.toUpperCase() === 'IANA';
}

export function analyzeWhoisChainAuthority(chain: unknown, requestedDomain?: string): WhoisAuthority {
  const source = normalizeWhoisChain(chain);
  const evidence = source.map((hop, index) => ({
    server: hop.server,
    index,
    kind: classifyHopEvidence(hop, index, requestedDomain),
  }));
  const failed = evidence.filter(
    (item) => item.kind === 'error' || item.kind === 'rate_limited',
  );
  const registryReferral = ianaRegistryReferral(source[0], requestedDomain);
  const registryServer = normalizedWhoisServer(source[1]?.server);
  const registryEvidence = registryReferral && registryServer === registryReferral ? evidence[1] : null;
  const authoritative = registryEvidence
    && (registryEvidence.kind === 'positive' || registryEvidence.kind === 'negative')
    ? registryEvidence
    : null;
  const conflict = authoritative
    ? evidence.find(
      (item) => item.index > authoritative.index
        && (item.kind === 'positive' || item.kind === 'negative' || item.kind === 'conflicting')
        && item.kind !== authoritative.kind,
    )
    : null;
  const registrationStatus: WhoisAuthority['registrationStatus'] = !authoritative
    ? 'inconclusive'
    : authoritative.kind === 'positive'
      ? 'registered'
      : 'not_found';
  return {
    registrationStatus,
    notFound: registrationStatus === 'not_found',
    notFoundSource:
      registrationStatus === 'not_found' && authoritative
        ? authoritative.server
        : null,
    authoritativeHop: authoritative?.server ?? null,
    failedHop: failed[0]?.server ?? null,
    conflictingHop: registryEvidence?.kind === 'conflicting' ? registryEvidence.server : conflict?.server ?? null,
    chainStatus:
      authoritative && failed.length === 0 && !conflict
        ? 'complete'
        : 'partial',
  };
}

/** Collection status shared by final and incremental Lookup presentation. */
export function whoisCollectionStatus(
  chain: unknown, requestedDomain?: string, collectedAt = new Date().toISOString(),
): 'error' | 'unsupported' | 'skipped' | 'complete' | 'partial' {
  const source = normalizeWhoisChain(chain);
  if (!source.length || source[0]?.error) return 'error';
  const first = source[0]!;
  if (first.server === 'registry capability policy') {
    if (source.length === 1 && first.queryProfile === 'not-issued' && first.response === undefined
      && first.address === undefined && first.queriedAt === undefined
      && (first.status === 'unsupported' || first.status === 'skipped')) return first.status;
    return 'error';
  }
  if (source.length === 1) return ianaDiscoveryHasNoWhoisService(chain, first, requestedDomain) ? 'unsupported' : 'partial';
  const authority = analyzeWhoisChainAuthority(source, requestedDomain);
  if (authority.chainStatus === 'complete') {
    // Only the collector shares a clock with the registry query. The
    // browser's local time is not a capture boundary for a live response.
    const queriedAt = whoisPublicationTime(chain, authority.authoritativeHop, 'live');
    if (!queriedAt || queriedAt > collectedAt) return 'partial';
  }
  return authority.chainStatus;
}
