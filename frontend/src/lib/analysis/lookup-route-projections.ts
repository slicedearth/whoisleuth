import type { BrandProfile } from '../brand-profiles.ts';
import {
  boundedTechnologyText,
  rec,
  records,
  stringList,
} from './lookup-display-shared.ts';
import type { LookupTaskEvidenceKind } from './lookup-decision-support.ts';
import type { JsonObject, LookupHttpResponse, LookupViewModel } from './lookup-response.ts';
import { lookupSourceClocks, sourceClock } from './lookup-source-clock.ts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
import { lookupObservationHostname } from '../../../../packages/evidence/lookup-target.mts';
import { lookupTlsPublicKeyObservation } from '../../../../packages/evidence/lookup-tls-observation.mts';
import { dnsQueryLimited, lookupServiceAddresses } from '../../../../packages/evidence/dns-query-outcome.mts';
import { sourceEligibility } from '../../../../packages/evidence/evidence-eligibility.mts';
import {
  registrationPublicationMatchesDomain, registrationPublications, registrationValueLimited, type RegistrationPublication,
} from '../../../../packages/evidence/registration-nameservers.mts';
import { hasFailedWhoisReferral } from '../../../../lib/whois-contracts.mts';
import { projectDnsChangeObservation } from '../../../../packages/investigation/dns-change-verification.mts';

export function latestLookupTimestamp(...values: unknown[]): string | null {
  const timestamps = values
    .map((value) => {
      const timestamp = normalizeExplicitIsoTimestamp(value);
      return timestamp ? Date.parse(timestamp) : Number.NaN;
    })
    .filter(Number.isFinite);
  return timestamps.length ? new Date(Math.max(...timestamps)).toISOString() : null;
}

/** A live response supplies the clock origin; the device measures only elapsed time.
 * Without a receipt, let older results age but never predate the server response. */
export function lookupReviewTime(generatedAt: unknown, receivedAtMs: number | null | undefined, now: string): string {
  const serverTime = normalizeExplicitIsoTimestamp(generatedAt);
  if (!serverTime) return now;
  const serverMs = Date.parse(serverTime);
  const elapsed = Date.parse(now) - (receivedAtMs ?? serverMs);
  if (!Number.isFinite(elapsed)) return now;
  return new Date(serverMs + Math.max(0, elapsed)).toISOString();
}

export function buildLookupObservationProjection(
  result: LookupHttpResponse | null,
  lookupView: LookupViewModel,
) {
  const {
    registrarStanding,
    reverseDns,
    observedNetworkContext,
    observedNetworkRdap,
    dnsEvidence,
    httpEvidence,
    tlsEvidence,
    pageIdentity,
    technologyProfile,
    pageRoleProfile,
    clientBehaviorProfile,
    securityPosture,
    securityTxt,
    sslbl,
    threatIntelligenceProviders,
  } = lookupView;
  const clocks = lookupSourceClocks(result);
  const bounded = (value: unknown) => sourceClock(value, clocks.boundary);
  const evidenceObservedAtById: Record<string, unknown> = {
    rdap: bounded(clocks.rdapFetchedAt),
    whois: bounded(clocks.whoisQueriedAt),
    availability: lookupView.availability.observedAt,
    'registrar-rdap': bounded(clocks.registrarFetchedAt),
    'registrar-standing': registrarStanding.observedAt,
    'reverse-dns': reverseDns.observedAt,
    'network-context': observedNetworkContext.observedAt,
    dns: dnsEvidence.observedAt,
    http: httpEvidence.observedAt,
    tls: tlsEvidence.observedAt,
    'page-identity': pageIdentity.observedAt,
    technology: technologyProfile.observedAt,
    'page-role': pageRoleProfile.observedAt,
    'client-behavior': clientBehaviorProfile.observedAt,
    'security-posture': securityPosture.observedAt,
    'security-txt': securityTxt.observedAt,
    'sslbl-certificate': sslbl.observedAt,
  };
  for (const providerValue of threatIntelligenceProviders) {
    const provider = rec(providerValue);
    const identity = rec(provider.provider);
    const id = String(identity.id || '').trim();
    if (id) evidenceObservedAtById[`external-${id}`] = rec(provider.observation).observedAt;
  }
  if (lookupView.threatIntelligenceWithheld.length) evidenceObservedAtById['external-withheld'] = null;
  if (clocks.boundary !== undefined) {
    for (const id of Object.keys(evidenceObservedAtById)) {
      evidenceObservedAtById[id] = bounded(evidenceObservedAtById[id]);
    }
  }
  const times = evidenceObservedAtById;
  const capturedAt = bounded(result?.observedAt);
  const libraryObservedAt = bounded(rec(technologyProfile.browserLibraryProfile).observedAt);
  // A later registry or external response cannot date a website snapshot.
  const serviceObservedAt = latestLookupTimestamp(times.dns, times.http);
  const websiteObservedAt = latestLookupTimestamp(serviceObservedAt, times.tls, times['page-identity'],
    times.technology, times['security-posture']);
  const lookupObservedAt = latestLookupTimestamp(
    capturedAt, bounded(result?.fetchedAt), times.rdap, times.whois, times['registrar-rdap'],
    times['reverse-dns'], times['network-context'], bounded(observedNetworkRdap.fetchedAt),
    websiteObservedAt, times['page-role'], times['client-behavior'], times['security-txt'], times['sslbl-certificate'],
    ...threatIntelligenceProviders.slice(0, 10).map(provider => bounded(rec(rec(provider).observation).observedAt)),
  );
  return { clocks, capturedAt, lookupObservedAt, evidenceObservedAtById, libraryObservedAt, serviceObservedAt, websiteObservedAt };
}

/** RDAP evidence for a disclosure request. Each publication is used only if it names the domain. */
export function registrationDisclosureEvidence(view: LookupViewModel, observedAtById: Readonly<Record<string, unknown>> = {}) {
  const names = (parsed: JsonObject) => registrationPublicationMatchesDomain(parsed.domain, view.registrableDomain);
  const registry = names(view.rdapParsed);
  // A registrar query that failed without a publication still belongs to this domain.
  const registrar = registry && (names(view.registrarRdapParsed)
    || view.registrarRdap.status === 'error' && !Object.keys(view.registrarRdapParsed).length);
  return {
    observedAt: latestLookupTimestamp(registry && observedAtById.rdap, registrar && observedAtById['registrar-rdap']),
    registryRdapEndpoint: registry ? boundedTechnologyText(view.rdap.endpoint, 2_048) : '',
    rdapParsed: registry ? view.rdapParsed : {},
    registrar: {
      endpoint: registrar ? boundedTechnologyText(view.registrarRdap.endpoint, 2_048) : '',
      parsed: registrar ? view.registrarRdapParsed : {},
    },
  };
}

/** Whether a publication can support one of its values as evidence, not only show it. */
export function supportsRegistrationValue(publication: RegistrationPublication, field: Parameters<typeof registrationValueLimited>[1]): boolean {
  const { id, parsed, source, supportsDecision, contradicted } = publication;
  // A failed onward referral does not limit what the registry's own WHOIS answer published.
  const recovered = id === 'whois' && source.state === 'partial' && !contradicted && hasFailedWhoisReferral(parsed);
  return supportsDecision && !registrationValueLimited(publication, field) && (recovered || sourceEligibility(source).eligible);
}

export function buildLookupDnsRehearsalEvidence(
  result: LookupHttpResponse | null,
  lookupView: LookupViewModel,
) {
  const { availability, rdapParsed, dnsEvidence, dnsRecords } = lookupView;
  const { rdap, whois } = registrationPublications({ ...lookupView, registrableDomain: result?.registrableDomain });
  const sameRegistrationScope = lookupObservationHostname(availability) === (availability.domain ?? result?.registrableDomain);
  const verification = result?.type === 'domain' ? projectDnsChangeObservation({
    domain: result.registrableDomain ?? availability.domain, availability, rdap: lookupView.rdap, rdapDiagnostic: lookupView.diagnostics.rdap,
  }) : null;
  const addressSets = verification && lookupServiceAddresses(availability, verification.domain);
  // The delegation check takes its registry nameservers and glue from the same RDAP publication as the DS set.
  const registry = rec(rec(dnsEvidence.delegation).registry);
  const usesDs = supportsRegistrationValue(rdap, 'dsData'), usesNameservers = supportsRegistrationValue(rdap, 'nameservers');
  const currentDs = usesDs ? records(rdap.parsed.dsData) : [];
  // A withheld set is unknown, not empty, so it leaves the baseline incomplete.
  const withheld = !usesDs && Object.keys(rdapParsed).length > 0
    || !usesNameservers && stringList(registry.nameservers, 16, 253).length > 0;
  return {
    evidenceComplete: sameRegistrationScope && dnsEvidence.complete === true && !withheld
      && !['a', 'aaaa', 'mx', 'caa'].some(family => dnsQueryLimited(dnsEvidence, family, dnsRecords))
      && (!currentDs.length || verification?.registryDs.complete === true)
      && (!records(dnsRecords.mx).length || verification?.mx.complete === true),
    verification: verification && { ...verification, addressSets },
    registryNameservers: usesNameservers ? stringList(registry.nameservers, 16, 253) : [],
    currentGlue: usesNameservers ? records(registry.nameserverDetails) : [],
    currentDs,
    currentMx: sameRegistrationScope ? records(dnsRecords.mx) : [],
    currentCaa: sameRegistrationScope ? records(dnsRecords.caa) : [],
    currentCriticalAddresses: [{
      hostname: lookupObservationHostname(availability) ?? '',
      addresses: [
        ...stringList(dnsRecords.a, 16, 64),
        ...stringList(dnsRecords.aaaa, 16, 64),
      ],
    }],
    currentRegistrationStatuses: [rdap, whois].flatMap(item => supportsRegistrationValue(item, 'statuses')
      ? stringList(item.parsed.statuses, 100, 160) : []),
    currentTlsSpkiSha256: sameRegistrationScope && result?.registrableDomain ? lookupTlsPublicKeyObservation(availability, result.registrableDomain).spkiSha256 : null,
  };
}

const OBSERVED_TASK_SOURCE_STATES = new Set(['success', 'partial']);

function retainsTaskEvidence(source: unknown, expected: string, state: unknown): boolean {
  if (source !== expected) return false;
  const normalizedState = boundedTechnologyText(state, 40)
    .toLowerCase()
    .replace(/[\s-]+/gu, '_');
  return OBSERVED_TASK_SOURCE_STATES.has(normalizedState);
}

export function buildLookupTaskEvidence(
  result: LookupHttpResponse | null,
  lookupView: LookupViewModel,
): LookupTaskEvidenceKind[] {
  const {
    reverseDns,
    dnsEvidence,
    httpEvidence,
    tlsEvidence,
    pageIdentity,
    credentialSurfaceProfile,
    pageResources,
    securityPosture,
  } = lookupView;
  const evidence: LookupTaskEvidenceKind[] = [];
  if (retainsTaskEvidence(reverseDns.source, 'reverse_dns', reverseDns.status)) evidence.push('ptr');
  if (result?.type !== 'domain') return evidence;
  const hasDns = retainsTaskEvidence(dnsEvidence.source, 'dns', dnsEvidence.status);
  const hasHttp = retainsTaskEvidence(httpEvidence.source, 'http', httpEvidence.status);
  const hasPage = retainsTaskEvidence(pageIdentity.source, 'html', pageIdentity.status);
  if (hasDns) evidence.push('dns', 'delegation', 'mail', 'dependency');
  if (hasHttp) evidence.push('http', 'dependency');
  if (retainsTaskEvidence(tlsEvidence.source, 'tls', tlsEvidence.status)) evidence.push('tls');
  if (hasPage) evidence.push('page', 'identity', 'dependency');
  if (retainsTaskEvidence(credentialSurfaceProfile.source, 'html', credentialSurfaceProfile.status)) evidence.push('form');
  if (hasHttp && records(httpEvidence.redirects).length) evidence.push('redirect');
  if (hasPage && (records(pageResources.externalOrigins).length || Number(pageResources.count) > 0)) {
    evidence.push('dependency');
  }
  if (retainsTaskEvidence(securityPosture.source, 'derived', securityPosture.status)) evidence.push('posture');
  return evidence;
}

/** Source presence is shared by the family gate and its individual surfaces.
 * It deliberately includes partial/unsupported records, not just successful ones. */
export function lookupWebEvidenceSources(view: LookupViewModel) {
  return {
    network: view.observedNetworkContext.contextVersion === 1,
    reverseDns: view.reverseDns.source === 'reverse_dns',
    dns: view.dnsEvidence.source === 'dns',
    http: view.httpEvidence.source === 'http',
    tls: view.tlsEvidence.source === 'tls',
    sslbl: view.sslbl.sslblVersion === 1,
    page: view.pageIdentity.source === 'html',
    credentials: view.credentialSurfaceProfile.source === 'html',
    structuredIdentity: view.structuredDataIdentity.source === 'html',
    technology: view.technologyProfile.source === 'derived',
    pageRole: view.pageRoleProfile.source === 'derived',
    clientBehaviour: view.clientBehaviorProfile.source === 'derived',
    posture: view.securityPosture.source === 'derived',
    disclosure: view.securityTxt.securityTxtVersion === 1,
  };
}

export function lookupPageComparisonState(
  result: Pick<LookupHttpResponse, 'type'> | null,
  profile: Pick<BrandProfile, 'pageBaseline'> | null,
  pageComparison: unknown,
): 'available' | 'unavailable' | 'hidden' {
  if (pageComparison) return 'available';
  return profile?.pageBaseline && result?.type === 'domain' ? 'unavailable' : 'hidden';
}

export function hasLookupWebEvidence(
  lookupView: LookupViewModel,
  pageComparisonState: ReturnType<typeof lookupPageComparisonState>,
): boolean {
  return Object.values(lookupWebEvidenceSources(lookupView)).some(Boolean)
    || pageComparisonState !== 'hidden';
}
