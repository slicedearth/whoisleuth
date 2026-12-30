// Bounded interpretation of already-collected registry and WHOIS evidence.
//
// This module performs no network work. It keeps raw source statuses alongside
// conservative lifecycle, disclosure, reconciliation, publication-quality,
// and abuse-routing summaries so a missing field never becomes a claim that
// contact data or a registration condition is absent.

import { compareRegistrySources } from './registry-comparison.mts';
import { contactDestinationKey, hasMultipleRegistrars, type RegistrationContactTimes } from '../packages/evidence/registration-nameservers.mts';
import { inspectRdapCapabilities } from './rdap-capabilities.mts';
import { isRecord, recordOrEmpty } from './json-record.mts';
import { MAX_RDAP_REDACTIONS, MAX_RDAP_STATUSES } from './rdap-types.mts';
import { MAX_WHOIS_STATUSES } from './whois-contracts.mts';
import {
  LEGACY_REGISTRY_INSIGHTS_VERSION, REGISTRY_INSIGHTS_VERSION, RESTORATION_AWARE_REGISTRY_INSIGHTS_VERSION,
  isSupportedRegistryInsightsVersion, type RegistryInsightsVersion,
} from '../packages/contracts/registry-insights.mts';
export { REGISTRY_INSIGHTS_VERSION } from '../packages/contracts/registry-insights.mts';

type UnknownRecord = Record<string, unknown>;
type ContactDisclosureState =
  | 'public'
  | 'privacy_proxy'
  | 'redacted'
  | 'withheld'
  | 'absent'
  | 'unavailable';
type PublicationState = 'complete' | 'partial' | 'unavailable';

export const MAX_REGISTRY_INSIGHT_STATUSES = 40;
export const MAX_REGISTRY_INSIGHT_ISSUES = 12;
export const MAX_REGISTRY_ABUSE_ROUTES = 8;

const CONTROL_RE = /[\u0000-\u001f\u007f]/u;
const PRIVACY_PROXY_RE = /(?:privacy|proxy|whoisguard|data protected|identity protect|private registration)/iu;
const REDACTED_RE = /(?:redacted|masked|not published)/iu;
const WITHHELD_RE = /(?:withheld|not disclosed|restricted disclosure)/iu;

const record = recordOrEmpty;

function text(value: unknown, maximum = 320): string {
  return typeof value === 'string' && !CONTROL_RE.test(value)
    ? value.trim().slice(0, maximum)
    : '';
}

function strings(value: unknown, maximum = MAX_REGISTRY_INSIGHT_STATUSES): string[] {
  if (!Array.isArray(value)) return [];
  const unique = new Set<string>();
  for (const item of value.slice(0, maximum * 2)) {
    const normalized = text(item, 160);
    if (normalized) unique.add(normalized);
    if (unique.size >= maximum) break;
  }
  return [...unique];
}

function normalizedStatus(value: unknown): string {
  return text(value, 160).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function statusInventory(value: unknown, maximum: number) {
  if (!Array.isArray(value)) return { values: [], partial: value !== undefined };
  const unique = new Set<string>();
  let partial = value.length > maximum;
  for (const item of value.slice(0, maximum)) {
    if (typeof item !== 'string' || item.length > 160 || CONTROL_RE.test(item) || !item.trim()) {
      partial = true;
      continue;
    }
    unique.add(item.trim());
  }
  return { values: [...unique], partial };
}

function sourceState(status: unknown, partial: boolean): PublicationState {
  if (partial || status === 'partial') return 'partial';
  return typeof status === 'string'
    && ['success', 'complete'].includes(status)
    ? 'complete'
    : 'unavailable';
}

function registrantRedactionBlob(parsed: UnknownRecord): string {
  const redactions = Array.isArray(parsed.redactions) ? parsed.redactions.slice(0, MAX_RDAP_REDACTIONS) : [];
  return redactions.filter((item) => {
    // A path or reason can mention a role without selecting it. Do not infer
    // registrant scope from arbitrary JSONPath expressions or other prose.
    return /^(?:registry )?registrant(?:\b|$)/iu.test(text(record(item).name, 240));
  }).map((item) => {
    const value = record(item);
    return [
      value.name,
      value.reason,
      value.method,
      value.prePath,
      value.postPath,
      value.replacementPath,
    ].map((part) => text(part, 240)).join(' ');
  }).join(' ');
}

function contactBlob(contact: unknown): string {
  const value = record(contact);
  return [
    value.name,
    value.org,
    value.email,
    value.phone,
    value.address,
    ...(Array.isArray(value.names) ? value.names.slice(0, 10) : []),
    ...(Array.isArray(value.organizations) ? value.organizations.slice(0, 10) : []),
    ...(Array.isArray(value.emails) ? value.emails.slice(0, 10) : []),
  ].map((part) => text(part, 320)).filter(Boolean).join(' ');
}

function disclosure(
  source: 'registry_rdap' | 'whois',
  parsedValue: unknown,
  status: unknown,
): { source: string; state: ContactDisclosureState; detail: string } {
  if (!isRecord(parsedValue)) {
    return {
      source,
      state: 'unavailable',
      detail: 'The source did not provide a usable normalised publication.',
    };
  }
  const parsed = record(parsedValue);
  if (parsed.contactsExcluded === true) {
    return {
      source,
      state: 'unavailable',
      detail: 'Contact fields are deliberately excluded from this portable projection, so publication disclosure remains unavailable.',
    };
  }
  const partial = source === 'whois'
    ? parsed.chainStatus === 'partial' || strings(parsed.fieldsTruncated, 20).length > 0
    : parsed.serverTruncated === true
      || parsed.entitiesTruncated === true
      || parsed.statusesTruncated === true
      || parsed.redactionsTruncated === true;
  const publicationState = sourceState(status, partial);
  if (publicationState === 'unavailable') {
    return {
      source,
      state: 'unavailable',
      detail: 'The source was unavailable, skipped, unsupported, or did not return a usable publication.',
    };
  }
  const registrant = source === 'registry_rdap'
    ? contactBlob(parsed.registrant)
    : [
        parsed.registrantName,
        parsed.registrantOrg,
        parsed.registrantEmail,
        parsed.registrantPhone,
        parsed.registrantAddress,
      ].map((part) => text(part, 320)).filter(Boolean).join(' ');
  const redactions = registrantRedactionBlob(parsed);
  const combined = `${registrant} ${redactions}`.trim();
  if (WITHHELD_RE.test(combined)) {
    return { source, state: 'withheld', detail: 'The publication indicates that registrant data was withheld or not disclosed.' };
  }
  if (REDACTED_RE.test(combined) || redactions) {
    return { source, state: 'redacted', detail: 'The publication explicitly marks registrant data as redacted or removed.' };
  }
  if (PRIVACY_PROXY_RE.test(registrant)) {
    return { source, state: 'privacy_proxy', detail: 'The published registrant fields appear to identify a privacy or proxy service.' };
  }
  if (registrant) {
    return { source, state: 'public', detail: 'The source published at least one usable registrant contact field.' };
  }
  if (Array.isArray(parsed.redactions) && parsed.redactions.length > 0) {
    return {
      source,
      state: 'unavailable',
      detail: 'Redaction declarations do not establish registrant scope, so missing registrant fields remain unclassified.',
    };
  }
  if (publicationState === 'partial') {
    return {
      source,
      state: 'unavailable',
      detail: 'The publication was partial, so missing registrant fields are not treated as evidence of absence.',
    };
  }
  return {
    source,
    state: 'absent',
    detail: 'The source completed without a usable registrant contact or an explicit disclosure marker.',
  };
}

function lifecycle(statuses: readonly string[], evidenceState: PublicationState,
  version: RegistryInsightsVersion, source: string | null) {
  const rawStatuses = statuses.slice(0, MAX_REGISTRY_INSIGHT_STATUSES);
  const normalized = statuses.map(normalizedStatus);
  const has = (value: string) => normalized.includes(value);
  const observedState = (value: string): boolean | null => has(value) ? true : evidenceState === 'complete' ? false : null;
  const pendingDelete = observedState('pendingdelete');
  const redemption = observedState('redemptionperiod');
  const pendingRestore = observedState('pendingrestore');
  const restorationAware = version >= RESTORATION_AWARE_REGISTRY_INSIGHTS_VERSION;
  const pendingTransfer = observedState('pendingtransfer');
  const serverHold = observedState('serverhold');
  const clientHold = observedState('clienthold');
  const serverLocks = normalized.filter((value) => /^server(?:delete|renew|transfer|update)prohibited$/u.test(value));
  const clientLocks = normalized.filter((value) => /^client(?:delete|renew|transfer|update)prohibited$/u.test(value));

  let stage = 'unknown';
  let label = 'Lifecycle unavailable';
  let acquisitionPath = ['Obtain a qualifying registry or WHOIS publication before interpreting lifecycle or lock state.'];
  // A registry may publish pendingDelete alongside a grace period or restore request.
  // Earlier evidence formats must continue to verify with the original precedence.
  if (restorationAware && redemption && pendingRestore) {
    stage = 'restore_conflict';
    label = 'Conflicting restoration statuses';
    acquisitionPath = ['Ask the sponsoring registrar whether the restore request is still pending or the registration has returned to redemption.'];
  } else if (restorationAware && pendingRestore) {
    stage = 'pending_restore';
    label = 'Restoration pending';
    acquisitionPath = [
      'Confirm with the sponsoring registrar whether any supporting information is still required.',
      'Recheck the registry record. A request can return to redemption before restoration is complete.',
    ];
  } else if (restorationAware && redemption) {
    stage = 'redemption';
    label = 'Redemption period';
    acquisitionPath = [
      'Contact the sponsoring registrar promptly about restoration options and deadlines.',
      'Recheck for a pending restoration or a change to pending delete alone.',
    ];
  } else if (restorationAware && pendingDelete && evidenceState !== 'complete') {
    stage = 'delete_unqualified';
    label = 'Pending delete · partial publication';
    acquisitionPath = ['Check the full registry status list for redemption or a pending restoration before acting.'];
  } else if (pendingDelete === true) {
    stage = 'pending_delete';
    label = 'Pending delete';
    acquisitionPath = [
      'Confirm the status from the authoritative registry publication.',
      'Monitor for deletion without assuming a release time or successful registration.',
      'Use a registrar or registry-supported acquisition path when policy permits.',
    ];
  } else if (redemption === true) {
    stage = 'redemption';
    label = 'Redemption period';
    acquisitionPath = [
      'The current registrant may still be able to restore the registration.',
      'Monitor for restoration or a later pending-delete transition.',
      'Do not treat the domain as available or guaranteed to drop.',
    ];
  } else if (pendingTransfer === true) {
    stage = 'pending_transfer';
    label = 'Pending transfer';
    acquisitionPath = ['A registrar transfer is pending; this is not an availability signal.'];
  } else if (serverHold === true || clientHold === true) {
    stage = 'hold';
    label = 'Registration hold';
    acquisitionPath = ['A hold affects delegation or publication; it does not mean the registration is available.'];
  } else if (evidenceState === 'complete' || rawStatuses.length > 0) {
    stage = 'registered';
    label = 'Registered';
    acquisitionPath = ['Continue monitoring registry status and expiry.'];
  }

  return {
    stage,
    label,
    rawStatuses,
    ...(restorationAware ? { source, pendingRestore } : {}),
    redemption,
    pendingDelete,
    pendingTransfer,
    hold: { client: clientHold, server: serverHold },
    locks: {
      client: clientLocks.length > 0 ? true : evidenceState === 'complete' ? false : null,
      server: serverLocks.length > 0 ? true : evidenceState === 'complete' ? false : null,
      clientStatuses: clientLocks,
      serverStatuses: serverLocks,
    },
    acquisitionPath,
    limitation: 'EPP statuses describe the current registry lifecycle. They do not guarantee deletion, release timing, transfer completion, eligibility, price, or acquisition success.'
      + (statuses.length > rawStatuses.length ? ` The display lists ${rawStatuses.length} of ${statuses.length} distinct statuses; lifecycle decisions use the full admitted inventory.` : ''),
  };
}

function publicationDiagnostic(
  source: 'registry_rdap' | 'whois' | 'registrar_rdap',
  parsedValue: unknown,
  status: unknown,
  observedAt: unknown,
  statuses: ReturnType<typeof statusInventory>,
) {
  const usablePublication = isRecord(parsedValue);
  const parsed = record(parsedValue);
  const partial = parsed.serverTruncated === true
    || parsed.chainStatus === 'partial'
    || parsed.entitiesTruncated === true
    || parsed.statusesTruncated === true
    || statuses.partial
    || parsed.eventsTruncated === true
    || parsed.redactionsTruncated === true
    || strings(parsed.fieldsTruncated, 20).length > 0;
  const state = usablePublication ? sourceState(status, partial) : 'unavailable';
  const issues: string[] = [];
  if (state === 'unavailable') issues.push('No usable publication was available from this source.');
  if (parsed.serverTruncated === true) issues.push('The RDAP server declared a truncated response.');
  if (parsed.entitiesTruncated === true) issues.push('The normalised entity inventory was capped.');
  if (parsed.statusesTruncated === true || statuses.partial) issues.push('The normalised status inventory contains omitted or rejected values.');
  if (parsed.eventsTruncated === true) issues.push('The normalised event inventory contains omitted or rejected fields.');
  if (parsed.redactionsTruncated === true) issues.push('The normalised redaction inventory contains omitted or rejected declarations.');
  if (strings(parsed.fieldsTruncated, 20).length) issues.push('One or more normalised WHOIS fields were capped.');
  if (parsed.chainStatus === 'partial') issues.push('The WHOIS referral chain was incomplete or conflicting.');
  const conformance = strings(parsed.conformance, 30);
  const redactions = Array.isArray(parsed.redactions) ? parsed.redactions.slice(0, MAX_RDAP_REDACTIONS) : [];
  return {
    source,
    state,
    observedAt: text(observedAt, 64) || null,
    conformance,
    redactionCount: redactions.length,
    issueCount: Math.min(issues.length, MAX_REGISTRY_INSIGHT_ISSUES),
    issues: issues.slice(0, MAX_REGISTRY_INSIGHT_ISSUES),
  };
}

function contactRoute(
  kind: 'registry' | 'registrar',
  contact: unknown,
  source: string,
): Array<{ kind: string; contact: string; channel: 'email' | 'phone'; source: string; limitations: string[] }> {
  const value = record(contact);
  return [
    { channel: 'email' as const, contact: text(value.email, 320) },
    { channel: 'phone' as const, contact: text(value.phone, 80) },
  ].filter((item) => item.contact).map((item) => ({
    kind,
    contact: item.contact,
    channel: item.channel,
    source,
    limitations: [
      'A published contact does not prove that the destination is monitored, appropriate for the incident, or responsible for the observed content.',
    ],
  }));
}

type ContactRoute = ReturnType<typeof contactRoute>[number];

/** A route with the RDAP role that lists it, and the time of its own answer when that was qualified. Never stored. */
export type PublishedContactRoute = ContactRoute & Readonly<{ role: 'abuse' | 'registrar'; observedAt?: string }>;

function distinctRoutes<Route extends ContactRoute>(routes: readonly Route[]): Route[] {
  const unique = new Map<string, Route>();
  for (const route of routes) {
    const key = `${route.kind}\u0000${route.channel}\u0000${route.contact.toLowerCase()}`;
    if (!unique.has(key)) unique.set(key, route);
    if (unique.size >= MAX_REGISTRY_ABUSE_ROUTES) break;
  }
  return [...unique.values()];
}

type ContactDestination = Pick<ContactRoute, 'channel' | 'contact'>;

/** A contact in one answer. A null kind marks one that the answer ties to neither its publisher nor its only registrar. */
type ListedContact = Readonly<{ kind: 'registry' | 'registrar' | null; role: PublishedContactRoute['role']; source: string; contact: UnknownRecord }>;

/** Every address that a contact lists, not only the first of each. */
function contactDestinations({ email, emails, phone, phones }: UnknownRecord): ContactDestination[] {
  const listed = (channel: ContactRoute['channel'], maximum: number, first: unknown, rest: unknown) =>
    [first, ...(Array.isArray(rest) ? rest : [])].map(value => ({ channel, contact: text(value, maximum) })).filter(item => item.contact);
  return [...listed('email', 320, email, emails), ...listed('phone', 80, phone, phones)];
}

function rdapContacts(publication: UnknownRecord, publisher: 'registry' | 'registrar', service: string): ListedContact[] {
  const abuse = record(publication.entitiesByRole).abuse;
  const registrar: 'registrar' | null = hasMultipleRegistrars(publication) ? null : 'registrar';
  return [
    ...(Array.isArray(abuse) && abuse.length ? abuse : [publication.abuse]).map(record).map((contact): ListedContact => ({
      kind: contact.abuseContactOf === 'publisher' ? publisher : contact.abuseContactOf === 'registrar' ? registrar : null,
      role: 'abuse', source: `${service} abuse entity`, contact,
    })),
    ...(registrar ? [{ kind: registrar, role: 'registrar' as const, source: `${service} registrar entity`, contact: record(publication.registrar) }] : []),
  ];
}

/**
 * The contacts that each registration answer ties to a recipient role, attributed to the answer that published them. The
 * publisher does not decide the role: a registry can list its registrar's abuse desk, and either answer can list one that
 * belongs to neither. Given the contact times, an answer without one is left out first, so it can neither hide nor contest
 * a valid contact. WHOIS joins several servers' answers, so its contacts always need one.
 *
 * An address listed for both the registry and the registrar, or in the same answer for another party, does not establish who
 * receives a report. It is withheld for each of them, without limiting the other addresses of the same contact.
 */
export function publishedContactRoutes(
  publications: Readonly<{ rdap?: unknown; registrarRdap?: unknown; whois?: unknown }>,
  times?: RegistrationContactTimes,
): Readonly<{ routes: PublishedContactRoute[]; registryContacts: ContactDestination[] }> {
  const whois = record(publications.whois);
  const registry = times?.rdap === null ? [] : rdapContacts(record(publications.rdap), 'registry', 'Registry RDAP');
  const referral = times?.registrarRdap === null ? [] : rdapContacts(record(publications.registrarRdap), 'registrar', 'Registrar RDAP');
  const directory = (contact: UnknownRecord, observedAt: string | null | undefined): ListedContact[] =>
    observedAt ? [{ kind: 'registrar', role: 'abuse', source: 'WHOIS registrar abuse fields', contact }] : [];
  const email = directory({ email: whois.abuseEmail }, times?.whois.email), phone = directory({ phone: whois.abusePhone }, times?.whois.phone);
  const listedFor = (kind: ListedContact['kind'], contacts: readonly ListedContact[]) =>
    contacts.filter(item => item.kind === kind).flatMap(({ contact }) => contactDestinations(contact));
  const answers = [...registry, ...referral, ...email, ...phone];
  const held = { registry: listedFor('registry', answers), registrar: listedFor('registrar', answers) };
  // The first contact for this recipient that has an address of its own.
  const offered = (answer: readonly ListedContact[], kind: 'registry' | 'registrar', role: ListedContact['role'], observedAt?: string | null) => {
    const contested = new Set([...held[kind === 'registry' ? 'registrar' : 'registry'], ...listedFor(null, answer)]
      .map(item => contactDestinationKey(item.channel, item.contact)));
    for (const item of answer) {
      if (item.kind !== kind || item.role !== role) continue;
      const routes = contactRoute(kind, item.contact, item.source).filter(route => !contested.has(contactDestinationKey(route.channel, route.contact)));
      if (routes.length) return routes.map((route): PublishedContactRoute => ({ ...route, role, ...(observedAt ? { observedAt } : {}) }));
    }
    return [];
  };
  return {
    routes: distinctRoutes([
      ...offered(registry, 'registry', 'abuse', times?.rdap),
      ...offered(registry, 'registrar', 'registrar', times?.rdap),
      ...offered(referral, 'registrar', 'abuse', times?.registrarRdap),
      ...offered(referral, 'registrar', 'registrar', times?.registrarRdap),
      ...offered(email, 'registrar', 'abuse', times?.whois.email),
      ...offered(phone, 'registrar', 'abuse', times?.whois.phone),
      // The registrar's own answers lead. The registry's copy still names the registrar's desk when they supply none.
      ...offered(registry, 'registrar', 'abuse', times?.rdap),
    ]),
    registryContacts: held.registry,
  };
}

/** Routes as earlier versions derived them, by publisher alone. Used only to verify a historical export. */
function historicalContactRoutes(rdap: UnknownRecord, registrarRdap: UnknownRecord, whois: UnknownRecord): ContactRoute[] {
  return distinctRoutes([
    ...contactRoute('registry', rdap.abuse, 'Registry RDAP abuse entity'),
    ...contactRoute('registrar', hasMultipleRegistrars(rdap) ? null : rdap.registrar, 'Registry RDAP registrar entity'),
    ...contactRoute('registrar', registrarRdap.abuse, 'Registrar RDAP abuse entity'),
    ...contactRoute('registrar', hasMultipleRegistrars(registrarRdap) ? null : registrarRdap.registrar, 'Registrar RDAP registrar entity'),
    ...contactRoute('registrar', { email: whois.abuseEmail, phone: whois.abusePhone }, 'WHOIS registrar abuse fields'),
  ]);
}

export function buildRegistryInsights(input: {
  generatedAt?: unknown;
  rdapParsed?: unknown;
  rdapStatus?: unknown;
  rdapFetchedAt?: unknown;
  whoisParsed?: unknown;
  whoisStatus?: unknown;
  whoisQueriedAt?: unknown;
  registrarRdapParsed?: unknown;
  registrarRdapStatus?: unknown;
  registrarRdapFetchedAt?: unknown;
  contactTimes?: RegistrationContactTimes;
}, options: Readonly<{ rdapCapabilityCatalogReviewedAt?: string; version?: RegistryInsightsVersion; legacyComparison?: boolean }> = {}) {
  const version = options.version ?? REGISTRY_INSIGHTS_VERSION;
  if (!isSupportedRegistryInsightsVersion(version)) throw new TypeError('Unsupported registry insight version.');
  const rdap = record(input.rdapParsed);
  const whois = record(input.whoisParsed);
  const registrarRdap = record(input.registrarRdapParsed);
  const comparison = compareRegistrySources(rdap, whois, {
    legacyComparison: options.legacyComparison === true,
    rdapFetchedAt: input.rdapFetchedAt,
    whoisQueriedAt: input.whoisQueriedAt,
    generatedAt: input.generatedAt,
    rdapStatus: input.rdapStatus,
    whoisStatus: input.whoisStatus,
  });
  const counts = comparison.counts;
  const conflictCount = counts.conflict;
  const sourceOnlyCount = counts.rdap_only + counts.whois_only;
  const redactedCount = counts.rdap_redacted + counts.whois_redacted;
  const unavailableCount = counts.rdap_unavailable
    + counts.whois_unavailable
    + counts.rdap_incomplete
    + counts.whois_incomplete;
  const reconciliationState = conflictCount
    ? 'conflict'
    : unavailableCount
      ? 'partial'
      : sourceOnlyCount || redactedCount
        ? 'source_specific'
        : counts.equivalent
          ? 'consistent'
          : 'unavailable';
  const rdapStatuses = statusInventory(rdap.statuses, MAX_RDAP_STATUSES);
  const whoisStatuses = statusInventory(whois.statuses, MAX_WHOIS_STATUSES);
  const publications = [
    publicationDiagnostic('registry_rdap', input.rdapParsed, input.rdapStatus, input.rdapFetchedAt, rdapStatuses),
    publicationDiagnostic('whois', input.whoisParsed, input.whoisStatus, input.whoisQueriedAt, whoisStatuses),
    publicationDiagnostic('registrar_rdap', input.registrarRdapParsed, input.registrarRdapStatus, input.registrarRdapFetchedAt,
      statusInventory(registrarRdap.statuses, MAX_RDAP_STATUSES)),
  ];
  const lifecycleCandidates = [
    { source: 'registry_rdap', statuses: rdapStatuses.values, state: publications[0]!.state },
    {
      source: 'whois', statuses: whoisStatuses.values,
      // A completed response describes collection, not positive registration.
      // Preserve the old derivation only when verifying a historical export.
      state: version === LEGACY_REGISTRY_INSIGHTS_VERSION || whois.registrationStatus === 'registered'
        ? publications[1]!.state
        : 'unavailable' as const,
    },
  ].filter((candidate) => candidate.state !== 'unavailable');
  const lifecycleSource = lifecycleCandidates.find((candidate) => candidate.statuses.length)
    ?? lifecycleCandidates[0]
    ?? { source: null, statuses: [], state: 'unavailable' as const };

  return {
    version,
    contactDisclosure: {
      registryRdap: disclosure('registry_rdap', input.rdapParsed, input.rdapStatus),
      whois: disclosure('whois', input.whoisParsed, input.whoisStatus),
      limitation: 'Disclosure state describes what each point-in-time source published. It does not infer the identity, intent, reachability, or legal status of a registrant.',
    },
    lifecycle: lifecycle(lifecycleSource.statuses, lifecycleSource.state, version, lifecycleSource.source),
    reconciliation: {
      state: reconciliationState,
      conflictCount,
      equivalentCount: counts.equivalent,
      sourceOnlyCount,
      redactedCount,
      unavailableCount,
      summary: conflictCount
        ? `${conflictCount} normalised registry ${conflictCount === 1 ? 'conflict' : 'conflicts'} require${conflictCount === 1 && !options.legacyComparison ? 's' : ''} source review.`
        : unavailableCount
          ? 'The comparison is partial because at least one publication was unavailable or incomplete.'
          : sourceOnlyCount || redactedCount
            ? 'The sources differ in publication or disclosure without a normalised conflict.'
            : counts.equivalent
              ? 'The comparable fields are normalised as equivalent.'
              : 'No comparable fields were available.',
    },
    publications,
    rdapCapabilities: {
      registry: inspectRdapCapabilities(input.rdapParsed, input.rdapStatus, options.rdapCapabilityCatalogReviewedAt),
      registrar: inspectRdapCapabilities(input.registrarRdapParsed, input.registrarRdapStatus, options.rdapCapabilityCatalogReviewedAt),
    },
    abuseRouting: version === REGISTRY_INSIGHTS_VERSION
      ? publishedContactRoutes({ rdap, registrarRdap, whois }, input.contactTimes).routes
        .map(({ kind, contact, channel, source, limitations }) => ({ kind, contact, channel, source, limitations }))
      : historicalContactRoutes(rdap, registrarRdap, whois),
  };
}
