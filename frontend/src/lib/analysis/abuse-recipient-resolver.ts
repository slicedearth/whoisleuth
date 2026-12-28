// Resolves contact routes already present in a completed Lookup response plus
// freshness-valid, officially published provider routes matched to an exact
// current technology identifier and evidence role, plus a reviewed registrar
// reporting route matched to the resolved registrar IANA ID. It makes no requests, does
// not test deliverability, and never treats a provider name as responsibility.

import { resolveProviderReportingRoutes } from './provider-reporting-routes.ts';
import { resolveRegistrarReportingRoute } from '../../../../packages/investigation/registrar-reporting-routes.mts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
import { contactDestinationKey, publishedEmailAddress } from '../../../../packages/evidence/registration-nameservers.mts';
import { isSupportedRegistryInsightsVersion } from '../../../../packages/contracts/registry-insights.mts';
import type { CaseRouteGuidance } from '../../../../packages/cases/case-route-guidance.mts';

export type AbuseRecipientKind =
  | 'application_platform'
  | 'network_hosting'
  | 'observed_edge'
  | 'registrar'
  | 'registry'
  | 'security_txt';
export type AbuseRecipientChannel = 'email' | 'phone' | 'url';
export type AbuseRecipientCoverageState = 'found' | 'not_collected' | 'stale' | 'unavailable';

export type ResolvedAbuseRecipient = Readonly<{
  id: string;
  kind: AbuseRecipientKind;
  channel: AbuseRecipientChannel;
  contact: string;
  source: string;
  observedAt: string | null;
  reviewAfter: string | null;
  limitations: readonly string[];
  officialSourceUrl?: string;
  routeGuidance?: CaseRouteGuidance;
  actionType:
    | 'network_hosting_report'
    | 'registrar_report'
    | 'registry_report'
    | 'security_contact_report';
}>;

export type AbuseRecipientResolution = Readonly<{
  version: 1;
  recipients: readonly ResolvedAbuseRecipient[];
  /** The offered registry and registrar contacts that a registration source published, without catalogue guidance. */
  publishedRoutes: readonly ResolvedAbuseRecipient[];
  coverage: readonly Readonly<{
    kind: AbuseRecipientKind;
    state: AbuseRecipientCoverageState;
    detail: string;
  }>[];
  limitations: readonly string[];
}>;

const MAX_RECIPIENTS = 12;
const MAX_CONTACT_LENGTH = 320;
const CONTROL_REPLACE_RE = /[\u0000-\u001f\u007f]+/gu;
const KINDS = [
  'registrar',
  'registry',
  'security_txt',
  'application_platform',
  'observed_edge',
  'network_hosting',
] as const;

const KIND_LABELS: Readonly<Record<AbuseRecipientKind, string>> = Object.freeze({
  // The role only. Each route names the source that published it.
  registrar: 'Registrar contact',
  registry: 'Registry contact',
  security_txt: 'security.txt contact',
  application_platform: 'Application-platform reporting route',
  observed_edge: 'Observed edge-service reporting route',
  network_hosting: 'Observed endpoint network-registration contact',
});

export function abuseRecipientKindLabel(kind: AbuseRecipientKind): string {
  return KIND_LABELS[kind];
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => (
        item !== null && typeof item === 'object' && !Array.isArray(item)
      ))
    : [];
}

function text(value: unknown, maximum = MAX_CONTACT_LENGTH): string {
  return typeof value === 'string'
    ? value.replace(CONTROL_REPLACE_RE, ' ').trim().slice(0, maximum)
    : '';
}

function channelAndContact(value: unknown, hintedChannel: unknown = ''): {
  channel: AbuseRecipientChannel;
  contact: string;
} | null {
  if (typeof value === 'string' && (value.length > MAX_CONTACT_LENGTH || /[\u0000-\u001f\u007f]/u.test(value))) return null;
  const raw = text(value);
  const hint = text(hintedChannel, 20).toLowerCase();
  if (!raw) return null;
  const address = publishedEmailAddress(raw);
  if (address) return { channel: 'email', contact: address };
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'tel:' && /^[+\d][\d ().-]{4,63}$/u.test(parsed.pathname)) {
      return { channel: 'phone', contact: parsed.pathname };
    }
    if (['http:', 'https:'].includes(parsed.protocol) && parsed.hostname && !parsed.username && !parsed.password) {
      parsed.hash = '';
      const normalized = parsed.toString();
      return normalized.length <= MAX_CONTACT_LENGTH
        ? { channel: 'url', contact: normalized }
        : null;
    }
  } catch {
    if (hint === 'phone' && /^[+\d][\d ().-]{4,63}$/u.test(raw)) {
      return { channel: 'phone', contact: raw };
    }
  }
  return null;
}

function actionType(kind: AbuseRecipientKind): ResolvedAbuseRecipient['actionType'] {
  if (kind === 'registrar') return 'registrar_report';
  if (kind === 'registry') return 'registry_report';
  if (kind === 'network_hosting' || kind === 'application_platform' || kind === 'observed_edge') {
    return 'network_hosting_report';
  }
  return 'security_contact_report';
}

function recipient(
  kind: AbuseRecipientKind,
  contactRaw: unknown,
  sourceRaw: unknown,
  channelRaw: unknown,
  observedAtRaw: unknown,
  limitations: readonly string[],
): ResolvedAbuseRecipient | null {
  const resolved = channelAndContact(contactRaw, channelRaw);
  if (!resolved) return null;
  const source = text(sourceRaw, 120) || 'published lookup evidence';
  // Email is already normalised; URL paths and queries retain their case.
  const id = `${kind}:${resolved.channel}:${resolved.contact}`;
  return {
    id,
    kind,
    channel: resolved.channel,
    contact: resolved.contact,
    source,
    observedAt: normalizeExplicitIsoTimestamp(observedAtRaw),
    reviewAfter: null,
    limitations: [...new Set(limitations.map((item) => text(item, 240)).filter(Boolean))].slice(0, 8),
    actionType: actionType(kind),
  };
}

function registryRecipients(registryInsightsRaw: unknown): ResolvedAbuseRecipient[] {
  return records(record(registryInsightsRaw).abuseRouting).slice(0, MAX_RECIPIENTS).flatMap((route) => {
    const kind = route.kind === 'registry' ? 'registry' : route.kind === 'registrar' ? 'registrar' : null;
    // A route needs a usable time of its own. No other source's time stands in for one that is missing or invalid.
    if (!kind || !normalizeExplicitIsoTimestamp(route.observedAt)) return [];
    const limitations = [
      ...records(route.limitations).map((item) => text(item.detail)),
      ...(Array.isArray(route.limitations) ? route.limitations.map((item) => text(item)) : []),
    ].filter(Boolean);
    const resolved = recipient(
      kind,
      route.contact,
      route.source,
      route.channel,
      route.observedAt,
      limitations.length ? limitations : [
        'Publication does not verify that the destination is monitored or appropriate for this incident.',
      ],
    );
    return resolved ? [resolved] : [];
  });
}

function securityTxtRecipients(securityTxtRaw: unknown): ResolvedAbuseRecipient[] {
  const securityTxt = record(securityTxtRaw);
  if (securityTxt.securityTxtVersion !== 1 || securityTxt.state !== 'present') return [];
  const source = text(securityTxt.finalUrl || securityTxt.endpoint, 320) || 'security.txt';
  const publishedLimitations = Array.isArray(securityTxt.limitations)
    ? securityTxt.limitations.map((item) => text(item, 240))
    : [];
  return (Array.isArray(securityTxt.contacts) ? securityTxt.contacts : [])
    .slice(0, MAX_RECIPIENTS)
    .flatMap((contact) => {
      const resolved = recipient('security_txt', contact, source, '', securityTxt.observedAt, [
        ...publishedLimitations,
        'security.txt expresses a disclosure route, not necessarily the correct destination for an abuse report.',
      ]);
      return resolved ? [{ ...resolved, reviewAfter: normalizeExplicitIsoTimestamp(securityTxt.expiresAt) }] : [];
    });
}

function networkRecipients(networkContextRaw: unknown): ResolvedAbuseRecipient[] {
  const networkContext = record(networkContextRaw);
  if (networkContext.contextVersion !== 1) return [];
  return records(networkContext.abuseRouting).slice(0, MAX_RECIPIENTS).flatMap((route) => {
    const selectedAddress = text(route.selectedAddress, 64);
    const observedAt = text(route.observedAt, 64);
    const endpoint = text(route.rdapEndpoint, 320);
    const routeLimitations = Array.isArray(route.limitations)
      ? route.limitations.map((item) => text(item, 240))
      : [];
    const resolved = recipient(
      'network_hosting',
      route.contact,
      route.source,
      route.channel,
      route.observedAt,
      [
        ...routeLimitations,
        ...(selectedAddress ? [`Selected endpoint address: ${selectedAddress}.`] : []),
        ...(observedAt ? [`IP RDAP observed at ${observedAt}.`] : []),
        ...(endpoint ? [`IP RDAP source endpoint: ${endpoint}.`] : []),
        ...(route.complete === false || route.truncated === true
          ? ['The network observation was incomplete; other published routes may exist.']
          : []),
      ],
    );
    return resolved ? [resolved] : [];
  });
}

function providerRecipients(
  technologyProfile: unknown,
  now: Date,
): Readonly<{
  recipients: ResolvedAbuseRecipient[];
  coverage: ReturnType<typeof resolveProviderReportingRoutes>['coverage'];
}> {
  const resolved = resolveProviderReportingRoutes(technologyProfile, now);
  const recipients = resolved.routes.flatMap((route) => {
    const item = recipient(
      route.role,
      route.contact,
      `${route.providerLabel} official reporting guidance matched to ${route.role.replaceAll('_', ' ')} evidence`,
      route.channel,
      route.observedAt,
      route.limitations,
    );
    return item ? [{
      ...item,
      officialSourceUrl: route.officialSourceUrl,
      reviewAfter: catalogueReviewDeadline(route.reviewAfter),
    }] : [];
  });
  return { recipients, coverage: resolved.coverage };
}

/** Catalogue recheck dates are UTC calendar days; recorded routes need an explicit instant. */
function catalogueReviewDeadline(date: string): string | null {
  return normalizeExplicitIsoTimestamp(`${date}T00:00:00.000Z`);
}

function registrarCatalogueRecipients(
  registrarIanaId: unknown,
  registrationObservedAt: unknown,
  now: Date,
): Readonly<{ recipients: ResolvedAbuseRecipient[]; resolution: ReturnType<typeof resolveRegistrarReportingRoute> }> {
  const resolution = resolveRegistrarReportingRoute(registrarIanaId, now);
  const route = resolution.route;
  // The registration answer that names the registrar needs a usable time, as a published contact does.
  if (!route || !normalizeExplicitIsoTimestamp(registrationObservedAt)) return { recipients: [], resolution };
  const item = recipient(
    'registrar',
    route.contact,
    `${route.registrarLabel} reporting guidance matched to registrar IANA ID ${route.ianaId}`,
    route.channel,
    registrationObservedAt,
    route.limitations,
  );
  const reviewAfter = catalogueReviewDeadline(route.reviewAfter);
  return {
    recipients: item ? [{
      ...item,
      reviewAfter,
      routeGuidance: { sourceUrl: route.officialSourceUrl, notes: route.reportingNotes, ...(reviewAfter ? { reviewAfter } : {}) },
    }] : [],
    resolution,
  };
}

export function resolveAbuseRecipients(input: Readonly<{
  registryInsights?: unknown;
  /** Every address that the registry lists as its own, including one withheld from the routes above. */
  registryContacts?: unknown;
  registrarIanaId?: unknown;
  registrationObservedAt?: unknown;
  securityTxt?: unknown;
  networkContext?: unknown;
  technologyProfile?: unknown;
  now?: Date;
}>): AbuseRecipientResolution {
  const provider = providerRecipients(input.technologyProfile, input.now ?? new Date());
  const registrarCatalogue = registrarCatalogueRecipients(
    input.registrarIanaId,
    input.registrationObservedAt,
    input.now ?? new Date(),
  );
  // One destination for both the registry and the registrar does not establish which one receives a report.
  const published = registryRecipients(input.registryInsights);
  const registration = [...published, ...registrarCatalogue.recipients];
  const destination = (item: ResolvedAbuseRecipient) => contactDestinationKey(item.channel, item.contact);
  const registryHeld = new Set(records(input.registryContacts).map(item => contactDestinationKey(item.channel, text(item.contact))));
  const contested = (item: ResolvedAbuseRecipient) => item.kind === 'registrar' && registryHeld.has(destination(item))
    || registration.some(other => other.kind !== item.kind && destination(other) === destination(item));
  const byId = new Map<string, ResolvedAbuseRecipient>();
  for (const item of [
    ...registration.filter(item => !contested(item)),
    ...securityTxtRecipients(input.securityTxt),
    ...provider.recipients,
    ...networkRecipients(input.networkContext),
  ]) {
    const primary = byId.get(item.id);
    if (!primary) byId.set(item.id, item);
    // A catalogue match can add guidance without changing the primary route's source or freshness.
    else if (item.routeGuidance && !primary.routeGuidance) byId.set(item.id, { ...primary, routeGuidance: item.routeGuidance });
  }
  const candidates = [...byId.values()];
  const recipients: ResolvedAbuseRecipient[] = [];
  for (const kind of KINDS) {
    const item = candidates.find((candidate) => candidate.kind === kind);
    if (item) recipients.push(item);
  }
  for (const item of candidates) {
    if (recipients.some((candidate) => candidate.id === item.id)) continue;
    recipients.push(item);
    if (recipients.length >= MAX_RECIPIENTS) break;
  }
  const registryInsights = record(input.registryInsights);
  const securityTxt = record(input.securityTxt);
  const networkContext = record(input.networkContext);
  const coverage = KINDS.map((kind) => {
    const count = recipients.filter((item) => item.kind === kind).length;
    const catalogueDetail = kind === 'registrar' && ['found', 'stale'].includes(registrarCatalogue.resolution.state)
      ? ` ${registrarCatalogue.resolution.detail}`
      : '';
    if (count) return {
      kind,
      state: 'found' as const,
      detail: `${count} route${count === 1 ? '' : 's'} retained for analyst review.${catalogueDetail}`,
    };
    if (kind === 'network_hosting') return {
      kind,
      state: networkContext.contextVersion === 1 ? 'unavailable' as const : 'not_collected' as const,
      detail: networkContext.contextVersion === 1
        ? networkContext.status === 'partial' || networkContext.truncated === true
          ? 'The IP RDAP observation was incomplete and contained no usable bounded abuse route.'
          : 'No usable published network-registration route was present in the selected endpoint IP RDAP evidence.'
        : 'IP RDAP network contact evidence was not collected for this lookup.',
    };
    if (kind === 'application_platform' || kind === 'observed_edge') {
      const providerCoverage = provider.coverage.find((item) => item.role === kind);
      return {
        kind,
        state: providerCoverage?.state ?? 'not_collected' as const,
        detail: providerCoverage?.detail
          ?? 'Current technology evidence was not available for provider-route matching.',
      };
    }
    if (kind === 'security_txt' && securityTxt.securityTxtVersion !== 1) return {
      kind,
      state: 'not_collected' as const,
      detail: 'security.txt was not requested for this lookup.',
    };
    if (kind === 'security_txt' && securityTxt.state === 'present') return {
      kind,
      state: 'unavailable' as const,
      detail: 'security.txt was fetched, but it contained no usable bounded contact route.',
    };
    if (kind === 'security_txt') return {
      kind,
      state: 'unavailable' as const,
      detail: `security.txt was collected with state ${text(securityTxt.state, 40) || 'unknown'}; no usable route was available.`,
    };
    if ((kind === 'registrar' || kind === 'registry') && !isSupportedRegistryInsightsVersion(registryInsights.version)) return {
      kind,
      state: 'unavailable' as const,
      detail: 'Registry publication routing evidence was unavailable.',
    };
    return {
      kind,
      state: 'unavailable' as const,
      detail: `No usable published route was present in the collected evidence.${catalogueDetail}`,
    };
  });
  return {
    version: 1,
    recipients,
    publishedRoutes: published.filter(item => recipients.some(offered => offered.id === item.id)),
    coverage,
    limitations: [
      'Recipient resolution uses already-collected publication fields and small freshness-gated catalogues of official provider and registrar routes; it performs no contact discovery or reachability check.',
      'A published route does not prove responsibility, ownership, monitoring, policy scope, or that a report should be sent.',
      'An IP RDAP route belongs to the registered network of one observed endpoint and does not establish hosting responsibility or identify an origin server.',
      'Application-platform and observed-edge routes remain separate. Either indicator may coexist with another delivery layer and neither establishes the origin host.',
      'Select and record a route in a case before preparing a human-reviewed response packet.',
    ],
  };
}
