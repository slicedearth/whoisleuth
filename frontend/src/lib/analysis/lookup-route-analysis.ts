import { profileSignals as matchProfileSignals, type ActiveBrandProfileSourceState, type BrandProfile } from '../brand-profiles.ts';
import { outreachAction, type Contact } from '../drafts.ts';
import { buildActivationContext } from './activation-context.ts';
import { buildAcquisitionDueDiligence } from './acquisition-due-diligence.ts';
import { resolveAbuseRecipients } from './abuse-recipient-resolver.ts';
import { scopedRegistrarIanaId } from '../../../../lib/registrar-standing-contract.mts';
import { registrationResellers } from '../../../../packages/investigation/registration-resellers.mts';
import { buildAnalystEvidencePivots } from './analyst-evidence-pivots.ts';
import { buildBrandMimicryReview } from './brand-mimicry-review.ts';
import { buildLookupCheckpointFacts } from './case-evidence-checkpoint.ts';
import { buildCertificatePolicyReview } from './certificate-policy-review.ts';
import { buildLookupEvidenceTopologyNodes } from './evidence-topology.ts';
import { buildLookupEvidenceCoverageLedger } from './evidence-coverage-ledger.ts';
import { calibrateExternalIntelligenceRisk } from './external-intelligence-risk.ts';
import { compactHttpObservation } from './http-summary.ts';
import { webCollectionQualityForCapture } from '../../../../packages/evidence/collection-quality.mts';
import { parseLookupCollectionReceipt } from '../../../../packages/evidence/lookup-collection-receipt.mts';
import { analyzeDomainIdn } from './idn-confusables.ts';
import { buildLookupAssetGraph } from './lookup-asset-graph.ts';
import { buildLookupClaimReadiness } from './lookup-claim-readiness.ts';
import { buildLookupDecisionFacts } from './lookup-decision-facts.ts';
import { buildLookupEvidenceImpactPlan } from './lookup-evidence-impact.ts';
import { buildLookupReviewActionModel } from './lookup-review-action-model.ts';
import {
  buildLookupDecisionSupport,
  buildLookupEvidenceQualityMatrix,
} from './lookup-decision-support.ts';
import {
  projectLookupLifecycle,
  buildLookupNetworkDisplay,
  buildLookupPageDisplay,
  buildLookupRegistryDisplay,
  boundedTechnologyText,
  rec,
  records,
  show,
} from './lookup-display-model.ts';
import { buildLookupInvestigationBrief } from './lookup-investigation-brief.ts';
import type { LookupDepth, LookupTaskView } from './lookup-presentation.ts';
import {
  buildLookupDnsRehearsalEvidence,
  buildLookupObservationProjection,
  buildLookupTaskEvidence,
  hasLookupWebEvidence,
  lookupPageComparisonState,
  lookupReviewTime,
  latestLookupTimestamp,
  supportsRegistrationValue,
} from './lookup-route-projections.ts';
import type { LookupHttpResponse, LookupViewModel } from './lookup-response.ts';
import { buildLookupSourceRefreshPlan, type LookupFreshnessPolicyInput } from './lookup-source-refresh.ts';
import { buildLookupSummaryModel } from './lookup-summary-model.ts';
import { createPageBaseline } from './page-baseline.ts';
import { comparePageBaselines, hasStrongPageIdentityReviewMatch } from './page-similarity.ts';
import { compareRdapPublications, compareRegistrySources } from './registry-comparison.ts';
import {
  explainOpportunityScore,
  explainRiskWithSensitivity,
  type OpportunityExplanation,
} from './scoring.ts';
import { entityDisplayName } from './utils.ts';
import { lookupObservationHostname } from '../../../../packages/evidence/lookup-target.mts';
import { sourceEligibility } from '../../../../packages/evidence/evidence-eligibility.mts';
import { datedDnsMailFlags, dnsMailFlags, mailScoreWithheld, settledMailFlags } from '../../../../packages/evidence/dns-query-outcome.mts';
import {
  completePublishedNameservers, labelledRegistrationSource, publishedRegistration, registrationProvenance, registrationPublications, registrationSourceState,
  supportsRegistrationAction,
} from '../../../../packages/evidence/registration-nameservers.mts';
import { eligibleLookupDate } from '../../../../lib/lookup-key-facts.mts';
import { decisionWithLifecycleDates } from './lookup-lifecycle-display.ts';
import { caseCaptureTime, caseNameserverSet } from '../../../../packages/cases/case-evidence-quality.mts';

export { latestLookupTimestamp };

export interface LookupRouteAnalysisInput {
  now: string;
  receivedAtMs?: number | null;
  result: LookupHttpResponse | null;
  lookupView: LookupViewModel;
  profile: BrandProfile | null;
  profileSourceState?: ActiveBrandProfileSourceState;
  task: LookupTaskView;
  hasReviewedCaseRecipient?: boolean;
  completedLookupDepth: LookupDepth | null;
  freshnessPolicy?: LookupFreshnessPolicyInput;
}

function hasPublicRegistrantContact(value: unknown): boolean {
  const contact = rec(value);
  return ['email', 'url'].some((key) => typeof contact[key] === 'string' && String(contact[key]).trim().length > 0);
}

type ObservationInput = Pick<LookupRouteAnalysisInput, 'result' | 'lookupView' | 'completedLookupDepth'>;
type ProfileInput = Pick<LookupRouteAnalysisInput, 'profile' | 'profileSourceState'>;
type DecisionInput = Omit<LookupRouteAnalysisInput, keyof ObservationInput | keyof ProfileInput>;

// These derivations belong to one view. No retained source or profile is
// shared across workspaces, or kept alive by a module-level cache.
export function projectLookupSources(input: ObservationInput) {
  const { result, lookupView } = input;
  const {
    availability,
    rdap,
    registrarRdap,
    registrarStanding,
    registrarRdapParsed,
    rdapParsed,
    whoisParsed,
    diagnostics,
    registryInsights,
    reverseDns,
    reverseDnsRecords,
    observedNetworkContext,
    observedNetworkEndpoint,
    observedNetwork,
    securityTxt,
    sslbl,
    threatIntelligence,
    threatIntelligenceProviders,
    threatIntelligenceWithheld,
    dnsEvidence,
    dnsRecords,
    httpEvidence,
    httpResponse,
    tlsEvidence,
    tlsCertificate,
    tlsIssuer,
    tlsAltNames,
    tlsPublicKey,
    tlsAuthorization,
    tlsHostname,
    pageIdentity,
    pageCanonical,
    pageOpenGraphUrl,
    pageForms,
    pageResources,
    structuredDataIdentity,
    technologyProfile,
    pageRoleProfile,
    clientBehaviorProfile,
    securityPosture,
    securityPostureSummary,
  } = lookupView;
  const browserLibraryProfile = rec(technologyProfile.browserLibraryProfile);
  const compactHttpSummary = compactHttpObservation(availability.http) || {};
  const whoisRoleOrder = ['registrant', 'administrative', 'technical', 'billing', 'abuse'];
  const whoisContactsByRole = rec(whoisParsed.contactsByRole);
  const rdapDiagnostic = rec(diagnostics.rdap);
  const whoisDiagnostic = rec(diagnostics.whois);
  // Results are labelled and scored from the exact request that completed.
  // Null is possible only before a result exists or for an old ambiguous
  // in-memory workflow, where the conservative Fast contract is used.
  const lookupEvidenceDepth: LookupDepth = input.completedLookupDepth ?? 'fast';
  const { clocks, capturedAt, lookupObservedAt, evidenceObservedAtById, libraryObservedAt, serviceObservedAt,
    websiteObservedAt } = buildLookupObservationProjection(result, lookupView);
  const populatedWhoisRoles = whoisRoleOrder.filter((role) => records(whoisContactsByRole[role]).length > 0);
  const publications = registrationPublications({ ...lookupView, registrableDomain: result?.registrableDomain });
  // Status with any limit on the answer itself, for readers that take no separate completeness.
  const rdapStatus = registrationSourceState(rdapDiagnostic, lookupView.rdap);
  const whoisStatus = registrationSourceState(whoisDiagnostic, lookupView.whois);
  const comparison = result?.type === 'domain'
    ? compareRegistrySources(publications.rdap.parsed, publications.whois.parsed, {
        rdapFetchedAt: clocks.rdapFetchedAt, whoisQueriedAt: clocks.whoisQueriedAt, generatedAt: clocks.generatedAt,
        rdapStatus, whoisStatus,
      })
    : {
        fields: [],
        counts: {
          equivalent: 0,
          conflict: 0,
          rdap_only: 0,
          whois_only: 0,
          rdap_redacted: 0,
          whois_redacted: 0,
          rdap_unavailable: 0,
          whois_unavailable: 0,
          rdap_incomplete: 0,
          whois_incomplete: 0,
        },
      };
  const registrarPublicationComparison = result?.type === 'domain'
    ? compareRdapPublications(publications.rdap.parsed, publishedRegistration(rec(rdapDiagnostic.registrar), registrarRdap), {
        registryFetchedAt: clocks.rdapFetchedAt, registrarFetchedAt: clocks.registrarFetchedAt, generatedAt: clocks.generatedAt,
        registryStatus: rdapStatus,
        registrarStatus: registrationSourceState({ ...rec(rdapDiagnostic.registrar), status: registrarRdap.status }, registrarRdap),
      })
    : {
        fields: [],
        counts: {
          equivalent: 0,
          conflict: 0,
          registry_only: 0,
          registrar_only: 0,
          registry_redacted: 0,
          registrar_redacted: 0,
          registry_unavailable: 0,
          registrar_unavailable: 0,
          registry_incomplete: 0,
          registrar_incomplete: 0,
        },
      };
  const { dates: lifecycleDates, facts: lifecycleFacts, withheldExpirySources } = projectLookupLifecycle(result);
  const networkDisplay = buildLookupNetworkDisplay(lookupView);
  const dnsRehearsalEvidence = buildLookupDnsRehearsalEvidence(result, lookupView);
  const registryDisplay = buildLookupRegistryDisplay({
    result,
    rdapParsed,
    whoisParsed,
    whoisContactsByRole,
    populatedWhoisRoles,
    comparison,
    registrarRdap,
    registrarRdapParsed,
    registrarPublicationComparison,
    rdapDiagnostic: { ...rdapDiagnostic, status: rdapStatus },
    whoisDiagnostic: { ...whoisDiagnostic, status: whoisStatus },
  });
  const caseDomain = String(availability.domain || result?.registrableDomain || '').trim().toLowerCase();
  const externalRiskContext = calibrateExternalIntelligenceRisk(threatIntelligence, caseDomain);
  const outreach = outreachAction(
    String(availability.domain || result?.registrableDomain || ''),
    (availability.registrant || null) as Contact | null,
  );
  const resellers = registrationResellers(result);
  const sourceOnlyCount = comparison.counts.rdap_only + comparison.counts.whois_only;
  const redactedComparisonCount = comparison.counts.rdap_redacted + comparison.counts.whois_redacted;
  const limitedComparisonCount = comparison.counts.rdap_unavailable
    + comparison.counts.whois_unavailable
    + comparison.counts.rdap_incomplete
    + comparison.counts.whois_incomplete;
  const observedPageBaseline = createPageBaseline(lookupObservationHostname(availability) ?? caseDomain, availability);
  const lookupTaskEvidence = buildLookupTaskEvidence(result, lookupView);
  const evidenceTopologyNodes = buildLookupEvidenceTopologyNodes({
    targetType: result?.type,
    availability,
    diagnostics,
    registrarRdap,
    observedNetworkContext,
    observedNetworkEndpoint,
    dnsEvidence,
    reverseDns,
    reverseDnsRecords,
    httpEvidence,
    httpResponse,
    tlsEvidence,
    tlsAuthorization,
    pageIdentity,
    structuredDataIdentity,
    securityTxt,
    technologyProfile,
    securityPosture,
    securityPostureSummary,
  });
  const analystEvidencePivots = buildAnalystEvidencePivots({
    type: result?.type,
    query: result?.query,
    registrableDomain: result?.registrableDomain,
    observedAddress: observedNetworkEndpoint.address,
    observedCidrs: observedNetwork.cidrs,
    startAutnum: rdapParsed.startAutnum,
    endAutnum: rdapParsed.endAutnum,
  });
  const activationContext = buildActivationContext({
    registryCreated: lifecycleDates.created,
    registryUpdated: lifecycleDates.updated,
    registryExpires: lifecycleDates.expires,
    tlsValidFrom: tlsCertificate.validFrom,
    tlsValidTo: tlsCertificate.validTo,
    observedAt: lookupObservedAt,
    dnsStatus: dnsEvidence.status,
    dnsComplete: dnsEvidence.complete,
    ...dnsMailFlags(dnsEvidence, availability),
    httpStatus: httpResponse.status,
    pageObserved: pageIdentity.source === 'html'
      && ['success', 'partial'].includes(String(pageIdentity.status)),
    tlsObserved: tlsEvidence.source === 'tls'
      && ['success', 'partial'].includes(String(tlsEvidence.status))
      && (Boolean(boundedTechnologyText(tlsEvidence.protocol, 40))
        || Boolean(boundedTechnologyText(tlsEvidence.connectedAddress, 80))
        || Object.keys(tlsCertificate).length > 0),
  });
  const evidenceCoverage = buildLookupEvidenceCoverageLedger({
    targetType: result?.type,
    availability,
    diagnostics,
    registrarRdap,
    registrarStanding,
    reverseDns,
    observedNetworkContext,
    dnsEvidence,
    httpEvidence,
    httpResponse,
    tlsEvidence,
    pageIdentity,
    pageRoleProfile,
    clientBehaviorProfile,
    technologyProfile,
    securityPosture,
    securityTxt,
    sslbl,
    rdapParsed,
    whoisParsed,
    threatIntelligenceProviders,
    threatIntelligenceWithheld,
  });
  const scoreCoverage = evidenceCoverage.entries
    .filter((entry) => ['rdap', 'whois', 'availability', 'registrar-rdap', 'dns', 'http', 'page-identity'].includes(entry.id)
      || entry.id.startsWith('external-'))
    .map((entry) => ({ source: entry.id, state: entry.state }));
  const evidenceTopologyTarget = {
    label: show(result?.registrableDomain || result?.query),
    detail: `${show(result?.type)} · ${lookupEvidenceDepth} lookup`,
    status: show(availability.state),
  };
  const collectionReceipt = parseLookupCollectionReceipt(result?.collectionReceipt);
  // RDAP leads when its answer names the domain and lists nameservers, even if that list is incomplete.
  const rdapListsNameservers = sourceEligibility(publications.rdap.source).reason !== 'source_failed' && publications.rdap.identified
    && Array.isArray(publications.rdap.parsed.nameservers) && publications.rdap.parsed.nameservers.length > 0;
  const { id: caseNameserverSource, parsed, source, name } = rdapListsNameservers ? publications.rdap : publications.whois;
  const caseNameservers = completePublishedNameservers(parsed, source, result?.registrableDomain, name);
  const checkpointFacts = result?.type === 'domain'
    ? buildLookupCheckpointFacts(result, { collectionDepth: lookupEvidenceDepth })
    : [];
  // The route catalogue identifies the registrar by number. Only a complete matching
  // publication can support and date that match, not a later DNS, TLS or website reply.
  const registrarId = registrarStanding.ianaId;
  const registrarIdObservedAt = registrarId ? latestLookupTimestamp(
    supportsRegistrationAction(publications.rdap) && scopedRegistrarIanaId(caseDomain, publications.rdap.parsed, null) === registrarId
      ? evidenceObservedAtById.rdap : null,
    supportsRegistrationAction(publications.whois) && scopedRegistrarIanaId(caseDomain, null, publications.whois.parsed) === registrarId
      ? evidenceObservedAtById.whois : null,
  ) : null;
  const sources = {
    libraryObservedAt, serviceObservedAt, websiteObservedAt, registrarIdObservedAt,
    lookupEvidenceDepth, lookupObservedAt, evidenceObservedAtById, populatedWhoisRoles, comparison,
    registrarPublicationComparison, lifecycleDates, withheldExpirySources, networkDisplay, dnsRehearsalEvidence, registryDisplay,
    externalRiskContext, outreach, resellers, sourceOnlyCount, redactedComparisonCount, limitedComparisonCount,
    caseDomain, observedPageBaseline, evidenceTopologyNodes, analystEvidencePivots, activationContext,
    evidenceCoverage, evidenceTopologyTarget, checkpointFacts,
  };
  return { sources, result, capturedAt, lifecycleFacts, lookupView, browserLibraryProfile, compactHttpSummary, rdapDiagnostic,
    whoisDiagnostic, lookupTaskEvidence, collectionReceipt, caseNameservers, caseNameserverSource, scoreCoverage };
}

/** A Case keeps registration values only from a publication that names its domain, and a registrar only from a complete source where no omission affects it. */
function caseRegistrationValues(result: LookupHttpResponse | null, lookupView: LookupViewModel, caseDomain: string) {
  const { availability } = lookupView;
  const { rdap, whois, decisionRegistrar } = registrationPublications({ ...lookupView, registrableDomain: result?.registrableDomain ?? caseDomain });
  const publications = [rdap, whois].map(publication => {
    const { id, parsed, source, unbound, supportsDecision } = publication;
    return { id, unbound, supportsDecision, registrar: entityDisplayName(parsed.registrar), complete: sourceEligibility(source).eligible,
      failed: sourceEligibility(source).reason === 'source_failed', limited: !supportsRegistrationValue(publication, 'registrar') };
  });
  // The decision repeats values from the source it names. Older decisions may
  // name none, so the same registrar identifies the publication it came from.
  const repeated = entityDisplayName(decisionRegistrar);
  const origins = publications.some(item => item.id === availability.source)
    ? publications.filter(item => item.id === availability.source)
    : publications.filter(item => repeated !== null && item.registrar === repeated);
  const decisionUnsupported = origins.length > 0 && origins.every(item => !item.supportsDecision);
  const decisionLimited = origins.length > 0 && origins.every(item => item.limited);
  // The first publication with a registrar supplies it, as in checkpoints and replay. If it is limited, the other source
  // does not stand in for it, so a change of publisher cannot look like a change of registrar. Only a decision that came
  // from neither publication still can.
  const published = publications.find(item => !item.unbound && !item.failed && item.registrar);
  const decisionStands = published ? origins.length === 0 : !decisionLimited;
  const supplied = published && !published.limited ? published : null;
  const registrar = supplied ? supplied.registrar : decisionStands ? repeated : null;
  const created = eligibleLookupDate(result, 'createdDate'), expiry = eligibleLookupDate(result, 'expiryDate');
  // A value recovered from a partial publication stays usable in a Case, but only a complete one can replace a Monitor baseline.
  const completeDate = (fact: typeof created) => fact !== undefined && labelledRegistrationSource(fact.source) !== null
    && sourceEligibility({ state: fact.sourceState, complete: fact.complete }).eligible;
  return {
    registrar,
    createdDate: created?.value ?? null,
    expiryDate: expiry?.value ?? null,
    privacyProtected: decisionUnsupported ? null : availability.privacyProtected ?? null,
    // Two publications that repeat the same registrar do not show which one the decision used.
    sources: {
      ...(registrar ? { registrarName: supplied?.id ?? (origins.length === 1 ? origins[0]!.id : null) } : {}),
      ...(created ? { createdDate: labelledRegistrationSource(created.source) } : {}),
      ...(expiry ? { expiryDate: labelledRegistrationSource(expiry.source) } : {}),
    },
    qualified: [
      ...(supplied?.complete ? ['registrarName' as const] : []),
      ...(completeDate(created) ? ['createdDate' as const] : []),
      ...(completeDate(expiry) ? ['expiryDate' as const] : []),
    ],
  };
}

export function projectLookupProfile(observation: ReturnType<typeof projectLookupSources>, input: ProfileInput) {
  const { profile } = input;
  const { result, lookupView, sources, browserLibraryProfile, compactHttpSummary, rdapDiagnostic,
    whoisDiagnostic, collectionReceipt, caseNameservers, caseNameserverSource, scoreCoverage } = observation;
  const { caseDomain, lookupEvidenceDepth, lookupObservedAt, evidenceObservedAtById,
    observedPageBaseline, comparison, registrarPublicationComparison } = sources;
  const { availability, rdap, rdapParsed, whoisParsed, registrarRdap, registrarStanding, diagnostics,
    threatIntelligence, dnsEvidence, dnsRecords, observedNetworkContext, observedNetworkEndpoint, observedNetwork,
    httpEvidence, tlsEvidence, tlsCertificate, tlsAuthorization, tlsHostname, tlsAltNames, tlsPublicKey, tlsIssuer,
    pageCanonical, pageOpenGraphUrl, pageForms, pageResources, pageIdentity, structuredDataIdentity } = lookupView;
  const profileSourceState = input.profileSourceState ?? 'ready';
  const profileContextReady = profileSourceState === 'ready';
  const hasActiveBrandProfile = profileContextReady ? Boolean(profile) : null;
  const profileContextLimitation = profileSourceState === 'ready'
    ? null
    : profileSourceState === 'loading'
      ? 'Browser-local Brand Profile context is still loading. Profile-derived trust, allowlist, resemblance, and official-reference conclusions remain unevaluated.'
      : 'Browser-local Brand Profile context was unavailable. Profile-derived trust, allowlist, resemblance, and official-reference conclusions remain inconclusive.';
  const idnAnalysis = result?.type === 'domain'
    ? analyzeDomainIdn(
        String(result.registrableDomain || availability.domain || ''),
        profileContextReady ? profile?.officialDomains || [] : [],
      )
    : null;
  const profileSignals = profileContextReady
    ? matchProfileSignals(String(availability.domain || result?.registrableDomain || ''), availability, profile)
    : { trusted: null, faviconMatch: null, faviconNearMatch: null, reusesOfficialAssets: null };
  const pageComparison = comparePageBaselines(profileContextReady ? profile?.pageBaseline : null, observedPageBaseline);
  const pageComparisonState = lookupPageComparisonState(result, profile, pageComparison);
  const pageDisplay = buildLookupPageDisplay({
    ...lookupView,
    browserLibraryProfile,
    pageComparison,
  });
  const brandMimicryReview = buildBrandMimicryReview({
    hasActiveProfile: hasActiveBrandProfile,
    trustedDomainKind: profileSignals.trusted,
    profileSignals,
    pageComparison,
    hasPasswordField: availability.hasPasswordField,
    phishingLanguageMatch: availability.phishingLanguageMatch,
  });
  const hasWebEvidence = hasLookupWebEvidence(lookupView, pageComparisonState);
  const desiredCertificateBaseline = profile?.desiredPostureBaselines.find((item) => item.domain === (lookupObservationHostname(availability) ?? caseDomain)) ?? null;
  const certificatePolicyReview = buildCertificatePolicyReview({
    observedAt: lookupObservedAt,
    dnsEvidence,
    dnsRecords,
    tlsEvidence,
    tlsIssuer,
    tlsPublicKey,
    tlsAltNames,
    baseline: desiredCertificateBaseline,
    queriedName: lookupObservationHostname(availability) ?? caseDomain,
  });
  const lookupAssetGraph = buildLookupAssetGraph({
    target: lookupObservationHostname(availability) ?? caseDomain,
    registrationDomain: caseDomain,
    observedAt: lookupObservedAt,
    rdapEvidence: {
      observedAt: evidenceObservedAtById.rdap,
      status: rdap.status,
      complete: rdapDiagnostic.status === 'partial' ? false : rdap.complete,
      truncated: rdap.truncated,
      limitations: rdap.limitations,
    },
    rdapDiagnostic,
    rdapParsed,
    dnsEvidence,
    dnsRecords,
    observedNetworkContext,
    observedNetworkEndpoint,
    observedNetwork,
    httpEvidence,
    tlsEvidence,
    tlsCertificate,
    tlsAuthorization,
    tlsHostname,
    tlsAltNames,
    tlsPublicKey,
    tlsIssuer,
    pageCanonical,
    pageOpenGraphUrl,
    pageForms,
    pageResources,
    pageIdentity,
    structuredDataIdentity,
    certificatePolicyReview,
    profileDomains: {
      official: profile?.officialDomains ?? [],
      partner: profile?.approvedPartnerDomains ?? [],
      allowlisted: profile?.allowlistedDomains ?? [],
    },
  });
  const pageBaselineMatch = pageComparison && !pageComparison.partial ? hasStrongPageIdentityReviewMatch(pageComparison) : null;
  const idnReferenceMatch = idnAnalysis?.referenceMatch ?? null;
  const mail = datedDnsMailFlags(dnsEvidence, availability);
  const scoredAvailability = {
    ...availability,
    ...profileSignals,
    ...mail,
    domain: caseDomain,
    threatIntelligence,
    mutationTypes: [],
    idnReferenceMatch,
    pageBaselineMatch,
    hasActiveBrandProfile,
    hasPublicRegistrantContact: hasPublicRegistrantContact(availability.registrant),
    scanDepth: lookupEvidenceDepth,
    observedAt: lookupObservedAt,
    sourceCoverage: scoreCoverage,
  };
  const opportunity: OpportunityExplanation | null = explainOpportunityScore(scoredAvailability);
  const { risk, riskSensitivity } = profileContextReady
    ? explainRiskWithSensitivity(scoredAvailability)
    : { risk: null, riskSensitivity: null };
  const lookupSummary = buildLookupSummaryModel({
    availability: { ...availability, ...mail },
    domain: result?.registrableDomain,
    rdap: lookupView.rdap,
    rdapParsed,
    whois: lookupView.whois,
    whoisParsed,
    registrarRdap,
    registrarStanding,
    registryComparison: comparison,
    registrarPublicationComparison,
    diagnostics,
    profileSignals,
    idnAnalysis,
    observationTimes: evidenceObservedAtById,
    lifecycle: observation.lifecycleFacts,
  });
  const caseRegistration = caseRegistrationValues(result, lookupView, caseDomain);
  // The page shows the score beside its limits. A Case or Monitor cannot tell that a refused or contradictory answer left mail out of it.
  const savedRisk = mailScoreWithheld(dnsEvidence, availability) ? null : risk;
  const caseEvidence = {
    ...(collectionReceipt ? { collectionReceipt } : {}),
    capturedAt: caseCaptureTime(observation.capturedAt, [
      { state: rdapDiagnostic.status, observedAt: evidenceObservedAtById.rdap },
      { state: whoisDiagnostic.status, observedAt: evidenceObservedAtById.whois },
      { state: rec(diagnostics.availability).status, observedAt: evidenceObservedAtById.availability },
      { state: dnsEvidence.status, observedAt: evidenceObservedAtById.dns },
      { state: httpEvidence.status, observedAt: evidenceObservedAtById.http },
      { state: tlsEvidence.status, observedAt: evidenceObservedAtById.tls },
      { state: pageIdentity.status, observedAt: evidenceObservedAtById['page-identity'] },
    ]),
    inputHostname: typeof result?.inputHostname === 'string' ? result.inputHostname : null,
    ...(typeof availability.observationHostname === 'string' ? { observationHostname: availability.observationHostname } : {}),
    ...(availability.webObservationMode === 'selected_url' ? { webObservationMode: 'selected_url' as const } : {}),
    availability: boundedTechnologyText(availability.state, 40),
    confidence: boundedTechnologyText(availability.confidence, 40) || null,
    riskModelVersion: savedRisk?.modelVersion ?? null,
    riskScore: savedRisk?.score ?? null,
    opportunityModelVersion: opportunity?.modelVersion ?? null,
    opportunityScore: opportunity?.score ?? null,
    riskFactors: savedRisk?.factors.map((factor) => ({ label: factor.label, points: factor.delta })) ?? [],
    opportunityFactors: opportunity?.factors.map((factor) => ({ label: factor.label, points: factor.delta })) ?? [],
    registrar: caseRegistration.registrar,
    createdDate: caseRegistration.createdDate,
    expiryDate: caseRegistration.expiryDate,
    nameservers: caseNameserverSet(caseNameservers),
    ...mail,
    activityStatus: boundedTechnologyText(availability.activityStatus, 40) || null,
    websiteProbeDetail: boundedTechnologyText(availability.websiteProbeDetail, 500) || null,
    webCollectionQuality: webCollectionQualityForCapture(availability.webCollectionQuality, lookupEvidenceDepth),
    pageTitle: availability.pageTitle ?? null,
    faviconMatch: profileSignals.faviconMatch ?? null,
    faviconNearMatch: profileSignals.faviconNearMatch ?? null,
    reusesOfficialAssets: profileSignals.reusesOfficialAssets ?? null,
    hasPasswordField: availability.hasPasswordField ?? null,
    hasExternalFormAction: availability.hasExternalFormAction ?? null,
    hasExternalPasswordForm: availability.hasExternalPasswordForm ?? null,
    phishingLanguageMatch: availability.phishingLanguageMatch ?? null,
    privacyProtected: caseRegistration.privacyProtected,
    idnReferenceMatch,
    pageBaselineMatch,
    hasActiveBrandProfile,
    profileContextState: profileSourceState,
    profileContextLimitation,
    ...compactHttpSummary,
    mutationTypes: [],
  };
  return { observation, hasActiveBrandProfile, analysis: {
    ...sources, idnAnalysis, profileSignals, profileSourceState, profileContextLimitation, opportunity, risk, riskSensitivity,
    pageComparison, pageComparisonState, pageDisplay, brandMimicryReview, hasWebEvidence, certificatePolicyReview,
    lookupAssetGraph, lookupSummary, caseEvidence,
    watchlistEvidence: {
      ...caseEvidence,
      ...registrationProvenance(availability.source, {
        ...caseRegistration.sources, ...(caseNameservers ? { nameservers: caseNameserverSource } : {}),
      }),
      qualifiedRegistrationFields: [...caseRegistration.qualified, ...(caseNameservers ? ['nameservers' as const] : [])],
      qualifiedMailFlags: settledMailFlags({ ...availability, dns: dnsEvidence }, caseDomain),
      sourceCoverage: scoreCoverage,
    },
  } };
}

export function projectLookupDecision(context: ReturnType<typeof projectLookupProfile>, input: DecisionInput) {
  const { task } = input;
  const { observation, analysis, hasActiveBrandProfile } = context;
  const { result, lookupView, lookupTaskEvidence } = observation;
  const { availability, registrarStanding, registryInsights, contactRoutes, registryContacts, dnsEvidence, dnsRecords, tlsEvidence,
    httpEvidence, pageCanonical, pageOpenGraphUrl, tlsAuthorization, securityTxt, observedNetworkContext,
    technologyProfile, timing: lookupTiming } = lookupView;
  const { caseDomain, outreach, lookupObservedAt, evidenceCoverage, evidenceObservedAtById, comparison,
    registrarPublicationComparison, certificatePolicyReview, activationContext, profileSourceState, lookupAssetGraph } = analysis;
  const reviewTime = lookupReviewTime(result?.generatedAt, input.receivedAtMs, input.now);
  const publications = registrationPublications({ ...lookupView, registrableDomain: result?.registrableDomain });
  const { rdap, whois, decision: origin } = publications;
  const scopedId = scopedRegistrarIanaId(caseDomain, rdap.parsed, whois.parsed);
  // Fast Lookup carries no insights, and offers only the contacts listed for reporting abuse.
  const interpreted = Array.isArray(registryInsights.abuseRouting);
  const contactInsights = interpreted ? registryInsights : { abuseRouting: contactRoutes.filter(route => route.role === 'abuse') };
  const abuseRecipientResolution = resolveAbuseRecipients({
    registryInsights: contactInsights,
    registryContacts,
    registrarIanaId: scopedId === registrarStanding.ianaId ? scopedId : null,
    registrationObservedAt: analysis.registrarIdObservedAt,
    securityTxt,
    networkContext: observedNetworkContext,
    technologyProfile,
    ...(Number.isFinite(Date.parse(reviewTime)) ? { now: new Date(reviewTime) } : {}),
  });
  const hasCaseSection = Boolean(caseDomain) || Boolean(outreach) || abuseRecipientResolution.recipients.length > 0;
  // An expiry date that a source or the decision states, but that is not used, leaves the timing unknown.
  // One from another domain's publication, or left beside a not-found result, says nothing about this domain.
  const expiryWithheld = analysis.lifecycleDates.expires === null
    && ([rdap, whois].some(item => !item.mismatched && analysis.withheldExpirySources.includes(item.label))
      || !origin?.mismatched && !origin?.notFound && Boolean(availability.expiryDateIso || availability.expiryDate));
  const acquisitionDueDiligence = task === 'acquisition' && result?.type === 'domain' ? buildAcquisitionDueDiligence({
    availability: decisionWithLifecycleDates(availability, publications, analysis.lifecycleDates),
    expiryWithheld,
    registryInsights: { ...registryInsights, publications: records(registryInsights.publications).map(item => {
      const publication = item.source === 'registry_rdap' ? rdap : item.source === 'whois' ? whois : null;
      // A publication that does not identify the domain, or whose source failed or is incomplete, is not a complete one here.
      const limited = publication && publication.source.state !== undefined && !sourceEligibility(publication.source).eligible;
      return publication?.unbound || limited && item.state === 'complete' ? { ...item, state: 'partial' } : item;
    }),
    // Count only the destinations that are offered, not one that was withheld or cannot be used.
    ...(interpreted ? { abuseRouting: abuseRecipientResolution.publishedRoutes } : {}) },
    activationContext,
    dnsEvidence,
    dnsRecords,
    tlsEvidence,
  }) : null;
  const lookupSourceRefreshPlan = buildLookupSourceRefreshPlan(
    evidenceCoverage,
    lookupObservedAt,
    reviewTime,
    {
      task,
      observedAtByEvidence: evidenceObservedAtById,
      ...(input.freshnessPolicy ? { freshnessPolicy: input.freshnessPolicy } : {}),
    },
  );
  const lookupDecisionSupport = buildLookupDecisionSupport({
    task,
    coverage: evidenceCoverage,
    refreshPlan: lookupSourceRefreshPlan,
    registryComparison: comparison,
    registrarPublicationComparison,
    requestedHost: lookupObservationHostname(availability) || result?.inputHostname || result?.registrableDomain || result?.query,
    registrableDomain: result?.registrableDomain,
    finalUrl: httpEvidence.finalUrl,
    canonicalUrl: pageCanonical.url,
    openGraphUrl: pageOpenGraphUrl.url,
    tlsAuthorization,
    certificatePolicyReview,
    targetType: result?.type,
    availableEvidence: lookupTaskEvidence,
    hasCaseSection,
  });
  const lookupClaimReadiness = buildLookupClaimReadiness({
    targetType: result?.type,
    task,
    coverage: evidenceCoverage,
    decisionSupport: lookupDecisionSupport,
    availabilityState: availability.state,
    availabilitySource: availability.source,
    hasActiveProfile: hasActiveBrandProfile === true,
    profileSourceState,
    hasCaseSection,
    ...(input.hasReviewedCaseRecipient === undefined ? {} : { hasReviewedCaseRecipient: input.hasReviewedCaseRecipient }),
    responseRecipientCount: abuseRecipientResolution.recipients.length,
    registryComparison: comparison,
    registrarPublicationComparison,
    observedAt: {
      registry: evidenceObservedAtById.rdap,
      whois: evidenceObservedAtById.whois,
      registrar: evidenceObservedAtById['registrar-rdap'],
    },
  });
  const evidenceQualityMatrix = buildLookupEvidenceQualityMatrix({
    now: reviewTime,
    coverage: evidenceCoverage,
    refreshPlan: lookupSourceRefreshPlan,
    timing: lookupTiming,
    observedAt: lookupObservedAt,
    observedAtByEvidence: evidenceObservedAtById,
  });
  const lookupDecisionFacts = buildLookupDecisionFacts({
    decisionSupport: lookupDecisionSupport,
    coverage: evidenceCoverage,
    quality: evidenceQualityMatrix,
  });
  const lookupEvidenceImpactPlan = buildLookupEvidenceImpactPlan({
    readiness: lookupClaimReadiness,
    quality: evidenceQualityMatrix,
    facts: lookupDecisionFacts,
  });
  const lookupReviewActionModel = buildLookupReviewActionModel({
    support: lookupDecisionSupport,
    facts: lookupDecisionFacts,
    evidenceImpact: lookupEvidenceImpactPlan,
  });
  const lookupInvestigationBrief = buildLookupInvestigationBrief({
    generatedAt: reviewTime,
    target: result?.registrableDomain || result?.query,
    targetType: result?.type,
    task,
    decisionSupport: lookupDecisionSupport,
    decisionFacts: lookupDecisionFacts,
    quality: evidenceQualityMatrix,
    graph: lookupAssetGraph,
  });
  return { ...analysis, reviewTime, hasCaseSection, abuseRecipientResolution, acquisitionDueDiligence, lookupSourceRefreshPlan,
    lookupDecisionSupport, lookupDecisionFacts, lookupClaimReadiness, lookupEvidenceImpactPlan, lookupReviewActionModel,
    evidenceQualityMatrix, lookupInvestigationBrief };
}

export function buildLookupRouteAnalysis(input: LookupRouteAnalysisInput) {
  return projectLookupDecision(projectLookupProfile(projectLookupSources(input), input), input);
}
