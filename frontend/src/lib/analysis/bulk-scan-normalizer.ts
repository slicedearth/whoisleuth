import {
  type ActiveBrandProfileSourceState,
  type BrandProfile,
} from '../brand-profiles.ts';
import { prepareProfileSignals } from './brand-profile-signals.ts';
import type { Candidate } from '../candidate-handoff-core.ts';
import { canonicalRegistrableDomain } from '../../../../packages/analysis/registrable-domain.mts';
import { registryDateIso } from '../../../../packages/evidence/registry-dates.mts';
import { selectRegistrationCreation } from '../../../../packages/evidence/prior-registration.mts';
import { eligibleLookupDate, lookupRegistrationCreatedObservations } from '../../../../lib/lookup-key-facts.mts';
import { labelledRegistrationSource, registrationProvenance } from '../../../../packages/evidence/registration-nameservers.mts';
import { datedDnsMailFlags, mailScoreWithheld } from '../../../../packages/evidence/dns-query-outcome.mts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
import { analyzeDomainIdn } from './idn-confusables.ts';
import { compactHttpObservation } from './http-summary.ts';
import { webCollectionQualityForCapture } from '../../../../packages/evidence/collection-quality.mts';
import { createPageBaseline } from './page-baseline.ts';
import { comparePageBaselines, hasStrongPageIdentityReviewMatch } from './page-similarity.ts';
import { bulkLookupTarget, entityDisplayName, previewBulkTargets } from './utils.ts';
import { explainOpportunityScore, explainRiskScore, formatActivityCell } from './scoring.ts';
import { relationshipObservation } from './relationship-evidence.ts';
import { lookupRecord, type CompactLookupHttpResponse } from './lookup-response.ts';
import { projectBulkDnsQueryStates, type BulkDnsQueryStates } from './bulk-domain-comparison.ts';
import {
  bulkProfileContextProvenance,
  normalizeBulkComparisonEvidence,
  normalizeBulkDnsEvidence,
} from './bulk-session-model.ts';
import {
  boundedStrings,
  boundedText,
  compactContact,
  compactSourceCoverage,
  nullableBoolean,
  plainRecord,
  type SavedScanRecord,
  type ScanMode,
  type ScanResult,
} from './bulk-result-model.ts';

export type BulkScanNormalizationContext = Readonly<{
  targetDomain: string;
  signals?: ReturnType<typeof prepareProfileSignals>;
  mode: ScanMode;
  profile: BrandProfile | null;
  profileSourceState?: ActiveBrandProfileSourceState;
  candidate: Candidate | null;
}>;

/**
 * Bulk registration, DNS, website, and TLS evidence is collected for the
 * registrable domain. Canonicalise and de-duplicate that identity before any
 * request so equivalent Unicode, trailing-dot, and subdomain inputs cannot
 * create duplicate rows whose evidence all belongs to one target.
 */
export function canonicalBulkTargets(values: readonly string[]): string[] {
  return previewBulkTargets(values).targets;
}

/** The failed row has the same evidence boundary as a successful projection;
 * unavailable profile context cannot become a negative match or favourable score. */
export function failedBulkScanResult(
  message: string,
  context: BulkScanNormalizationContext,
): ScanResult {
  const ready = (context.profileSourceState ?? 'ready') === 'ready';
  const officialDomains = ready ? (context.profile?.officialDomains ?? []) : [];
  const domain = bulkLookupTarget(context.targetDomain);
  if (!domain) throw new TypeError('Bulk failure has no admitted target.');
  const idn = analyzeDomainIdn(domain, officialDomains);
  const mutationTypes = context.candidate?.mutationTypes ?? [];
  return {
    domain,
    status: 'error',
    availability: 'error',
    confidence: 'unknown',
    registrar: '—',
    activity: '—',
    risk: null,
    opportunity: null,
    mutationTypes,
    trusted: null,
    error: message,
    saved: {
      domain,
      scanDepth: context.mode,
      availability: 'error',
      registrarName: '—',
      nameservers: [],
      faviconHash: null,
      faviconPHash: null,
      faviconMatch: null,
      faviconNearMatch: null,
      reusesOfficialAssets: null,
      idnReferenceMatch: idn?.referenceMatch ?? null,
      pageBaselineMatch: null,
      hasActiveBrandProfile: ready ? Boolean(context.profile) : null,
      riskFactors: [],
      mutationTypes,
      profileContext: bulkProfileContextProvenance(
        context.profileSourceState ?? 'ready',
        context.profile,
      ),
      error: message,
    },
    nameservers: [],
    faviconHash: null,
    faviconPHash: null,
    faviconMatch: null,
    faviconNearMatch: null,
    reusesOfficialAssets: null,
    hasPasswordField: null,
    hasExternalFormAction: null,
    hasExternalPasswordForm: null,
    phishingLanguageMatch: null,
    registrant: null,
    abuseEvidence: null,
    ct: context.candidate?.certificateTransparency ?? null,
    popularity: context.candidate?.popularityRank ?? null,
    registrationCreation: null,
    idn,
    dns: null,
    dnssec: null,
    comparisonEvidence: null,
    relationship: relationshipObservation({}, officialDomains),
    sourceCoverage: [{ source: 'lookup', state: 'error' }],
  };
}

/**
 * Converts the compact HTTP lookup contract into the bounded result retained by
 * Bulk. Raw registration payloads and expanded contacts never cross this
 * boundary; every optional source keeps its own explicit value or null state.
 */
export function normalizeBulkScanResult(
  body: CompactLookupHttpResponse,
  context: BulkScanNormalizationContext,
): ScanResult {
  const availability = lookupRecord(body.availability);
  const targetDomain = bulkLookupTarget(context.targetDomain);
  const evidenceDomain = canonicalRegistrableDomain(body.availability.domain);
  if (!targetDomain || !evidenceDomain || targetDomain !== evidenceDomain) {
    throw new TypeError('Bulk result target does not match its registrable-domain evidence.');
  }
  const domain = evidenceDomain;
  const mutationTypes = context.candidate?.mutationTypes ?? [];
  const profileContextReady = (context.profileSourceState ?? 'ready') === 'ready';
  const profileContext = bulkProfileContextProvenance(
    context.profileSourceState ?? 'ready',
    context.profile,
  );
  const officialDomains = profileContextReady ? (context.profile?.officialDomains ?? []) : [];
  const hasActiveBrandProfile = profileContextReady ? Boolean(context.profile) : null;
  const matched = profileContextReady
    ? (context.signals ?? prepareProfileSignals(context.profile))(domain, availability)
    : { trusted: null, faviconMatch: null, faviconNearMatch: null, reusesOfficialAssets: null };
  const idn = analyzeDomainIdn(domain, officialDomains);
  const registrant = compactContact(availability.registrant);
  const sourceCoverage = compactSourceCoverage(body, availability);
  const pageComparison = profileContextReady
    ? comparePageBaselines(context.profile?.pageBaseline, createPageBaseline(domain, availability))
    : null;
  const pageBaselineMatch = pageComparison && !pageComparison.partial
    ? hasStrongPageIdentityReviewMatch(pageComparison)
    : null;
  const idnReferenceMatch = idn?.referenceMatch ?? null;
  // The row does not keep the per-query results, so only what they support reaches its flags and its score.
  const mail = datedDnsMailFlags(availability.dns, availability);
  const { hasMx, hasNullMx, hasSpf, hasDmarc } = mail;
  const scoring = {
    ...availability,
    ...matched,
    ...mail,
    availability: body.availability.state,
    mutationTypes,
    idnReferenceMatch,
    pageBaselineMatch,
    hasActiveBrandProfile,
    hasPublicRegistrantContact: Boolean(registrant?.email),
    scanDepth: context.mode,
    observedAt: body.observedAt,
    sourceCoverage,
  };
  // A later comparison cannot tell that a refused or contradictory answer left mail out of a saved score, so the row holds none.
  const riskExplanation = profileContextReady && !mailScoreWithheld(availability.dns, availability) ? explainRiskScore(scoring) : null;
  const risk = riskExplanation?.score ?? null;
  const opportunityExplanation = explainOpportunityScore(scoring);
  const opportunity = opportunityExplanation?.score ?? null;
  const nameservers = boundedStrings(availability.nameservers);
  const abuse = plainRecord(availability.abuse);
  const abuseEmail = boundedText(abuse?.email, 320);
  const activityStatus = boundedText(availability.activityStatus, 40);
  const privacyProtected = nullableBoolean(availability.privacyProtected);
  const httpSummary = compactHttpObservation(availability.http) ?? {};
  const hasExternalFormAction = nullableBoolean(availability.hasExternalFormAction);
  const comparisonEvidence = normalizeBulkComparisonEvidence(availability.bulkComparison);
  const relationship = relationshipObservation(availability, officialDomains);
  let dnsQueryStates: BulkDnsQueryStates | undefined;
  const dns = normalizeBulkDnsEvidence(availability.dns, retention => {
    dnsQueryStates = projectBulkDnsQueryStates(availability, domain, retention.incompleteRecords);
  });
  const registration = {
    type: 'domain', registrableDomain: domain, observedAt: body.observedAt,
    availability: body.availability, diagnostics: body.diagnostics,
    ...(context.mode === 'deep' && body.whoisDates ? { whois: { parsed: body.whoisDates } } : {}),
  };
  // The earlier-registration comparison still requires a complete source.
  const registrationCreation = selectRegistrationCreation(lookupRegistrationCreatedObservations(registration));
  const created = eligibleLookupDate(registration, 'createdDate');
  const expiry = eligibleLookupDate(registration, 'expiryDate');
  const receivedAt = body.observedAt === undefined ? normalizeExplicitIsoTimestamp(body.receivedAt) : null;
  const saved: SavedScanRecord = {
    domain,
    scanDepth: context.mode,
    observedAt: receivedAt ?? normalizeExplicitIsoTimestamp(body.observedAt),
    ...(receivedAt ? { observedAtBasis: 'receipt' as const } : {}),
    availability: body.availability.state,
    registrarName: entityDisplayName(availability.registrar) || '—',
    nameservers,
    createdDate: registryDateIso(created?.value),
    expiryDate: registryDateIso(expiry?.value),
    privacyProtected,
    // The decision supplies every value except the dates, which either publication can support on its own.
    ...registrationProvenance(availability.source, {
      ...(created ? { createdDate: labelledRegistrationSource(created.source) } : {}),
      ...(expiry ? { expiryDate: labelledRegistrationSource(expiry.source) } : {}),
    }),
    hasMx,
    hasNullMx,
    hasSpf,
    hasDmarc,
    activityStatus,
    pageTitle: boundedText(availability.pageTitle, 300),
    ...httpSummary,
    webCollectionQuality: webCollectionQualityForCapture(
      availability.webCollectionQuality,
      context.mode,
    ),
    faviconHash: boundedText(availability.faviconHash, 64),
    faviconPHash: boundedText(availability.faviconPHash, 64),
    faviconMatch: matched.faviconMatch,
    faviconNearMatch: matched.faviconNearMatch,
    reusesOfficialAssets: matched.reusesOfficialAssets,
    hasPasswordField: nullableBoolean(availability.hasPasswordField),
    hasExternalFormAction,
    hasExternalPasswordForm: nullableBoolean(availability.hasExternalPasswordForm),
    phishingLanguageMatch: boundedText(availability.phishingLanguageMatch, 300),
    idnReferenceMatch,
    pageBaselineMatch,
    hasActiveBrandProfile,
    riskModelVersion: riskExplanation?.modelVersion ?? null,
    opportunityModelVersion: opportunityExplanation?.modelVersion ?? null,
    riskScore: risk,
    riskFactors:
      riskExplanation?.factors.map((factor) => ({
        label: factor.label,
        points: factor.delta,
      })) ?? [],
    mutationTypes,
    profileContext,
  };

  return {
    domain,
    status: 'complete',
    availability: saved.availability,
    confidence: body.availability.confidence,
    registrar: saved.registrarName,
    activity: formatActivityCell(activityStatus, hasMx, hasSpf, hasDmarc),
    risk,
    opportunity,
    mutationTypes,
    trusted: matched.trusted,
    error: '',
    saved,
    nameservers,
    faviconHash: saved.faviconHash,
    faviconPHash: saved.faviconPHash,
    faviconMatch: matched.faviconMatch,
    faviconNearMatch: matched.faviconNearMatch,
    reusesOfficialAssets: matched.reusesOfficialAssets,
    hasPasswordField: saved.hasPasswordField ?? null,
    hasExternalFormAction,
    hasExternalPasswordForm: nullableBoolean(availability.hasExternalPasswordForm),
    phishingLanguageMatch: saved.phishingLanguageMatch ?? null,
    registrant,
    abuseEvidence: abuseEmail ? { abuseEmail } : null,
    ct: context.candidate?.certificateTransparency ?? null,
    popularity: context.candidate?.popularityRank ?? null,
    // The condensed response keeps the registration decision's source and each
    // source's diagnostic state, so the shared rule qualifies the creation date
    // exactly as Lookup does. It stays in page memory, not in a saved session.
    registrationCreation,
    idn,
    dns,
    dnsQueryStates,
    dnssec: boundedText(availability.dnssec, 40),
    comparisonEvidence,
    relationship,
    sourceCoverage,
  };
}
