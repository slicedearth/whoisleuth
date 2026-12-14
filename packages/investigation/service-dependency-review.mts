import { MAX_LOOKUP_DNS_RECORDS_PER_TYPE } from '../analysis/lookup-network-evidence-bounds.mts';

export const SERVICE_DEPENDENCY_REVIEW_VERSION = 4;

export type ServiceDependencyReviewState = 'candidate' | 'review' | 'observed' | 'not_observed' | 'unavailable';
export type ServiceDependencyScope = 'authorized' | 'outside' | 'unspecified';
export type ServiceDependencyState = 'candidate' | 'unresolved' | 'active' | 'unsupported' | 'false_positive';
export type ServiceDependencyQualification =
  | 'known_deprovision_pattern'
  | 'shared_platform'
  | 'unsupported_provider'
  | 'stale_evidence'
  | 'catalogue_stale'
  | 'inconclusive'
  | 'not_applicable';
export type ServiceDependencyCatalogueFreshness = 'current' | 'stale' | 'unknown';
/** Whose wording a matched page title is: shared generic error wording, or a phrase a signature attributes to its provider. */
export type ServiceDependencyTitleCueScope = 'generic_page_error' | 'provider_phrase';

export type ServiceDependencySignature = Readonly<{
  id: string;
  label: string;
  targetSuffixes: readonly string[];
  evidenceTypes?: readonly ('dns_target_suffix' | 'passive_page_title')[];
  source?: string;
  license?: string;
  sourceDate?: string;
  reviewedAt?: string;
  provenance?: string;
  deprovisionPageTitles?: readonly string[];
  /** Whether the titles are generic error wording shared across services or a phrase sourced to this provider. */
  pageTitleScope?: 'generic' | 'provider';
  /** Publisher documentation the entry was reviewed against; shown as links, never fetched. */
  guidanceUrls?: readonly string[];
}>;

export type ServiceDependencyTitleCue = Readonly<{
  scope: ServiceDependencyTitleCueScope;
  title: string;
  /** The exact final HTTP host whose page carried the title. */
  finalHost: string;
}>;

export type ServiceDependency = Readonly<{
  id: string;
  recordType: 'CNAME' | 'HTTPS' | 'NS' | 'MX' | 'HTTP';
  target: string;
  relation: 'external' | 'in_domain';
  scope: ServiceDependencyScope;
  signatureId?: string;
  serviceFamily?: string;
  signatureEvidenceTypes?: readonly string[];
  signatureSource?: string;
  signatureLicense?: string;
  signatureSourceDate?: string;
  signatureCatalogDigestSha256?: string;
  /** Whole days since the catalogue entry's source date, by the same rule as the signature audit. */
  signatureSourceAgeDays?: number;
  signatureReviewedAt?: string;
  signatureProvenance?: string;
  signatureGuidanceUrls?: readonly string[];
  catalogueFreshness?: ServiceDependencyCatalogueFreshness;
  titleCue?: ServiceDependencyTitleCue;
  state: ServiceDependencyState;
  qualification: ServiceDependencyQualification;
  qualificationDetail: string;
  detail: string;
  provenance: string;
}>;

export type ServiceDependencyReview = Readonly<{
  version: 4;
  state: ServiceDependencyReviewState;
  /** When the DNS and HTTP evidence was observed; separate from catalogue age. */
  observedAt: string | null;
  observationAgeDays: number | null;
  label: string;
  dependencies: readonly ServiceDependency[];
  complete: boolean;
  unreviewedRecords: Readonly<Record<'CNAME' | 'HTTPS' | 'NS' | 'MX', number>>;
  authorizedScope: readonly string[];
  nextSteps: readonly string[];
  limitations: readonly string[];
}>;

type UnknownRecord = Record<string, unknown>;
type NormalizedServiceDependencySignature = ServiceDependencySignature & Readonly<{
  catalogDigestSha256?: string;
  sourceAgeDays?: number;
  freshness: ServiceDependencyCatalogueFreshness;
}>;

const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const MAX_SCOPE_NAMES = 20;
const MAX_SIGNATURES = 32;
const MAX_SIGNATURE_SUFFIXES = 12;
const MAX_DEPROVISION_TITLES = 8;
const MAX_GUIDANCE_URLS = 4;
const STALE_OBSERVATION_MS = 30 * 24 * 60 * 60 * 1_000;
export const SERVICE_DEPENDENCY_SIGNATURE_MAX_AGE_DAYS = 180;
const REVIEWED_SERVICE_PROVENANCE = 'Reviewed exact target-suffix catalogue with generic page-error wording';
// Re-reviewed against each provider's published custom-domain documentation, accessed on this date.
const REVIEWED_SERVICE_DATE = '2026-12-11';
export const SERVICE_DEPENDENCY_SIGNATURE_SOURCE = 'Reviewed factual service-routing identifiers';
export const SERVICE_DEPENDENCY_SIGNATURE_LICENSE = 'Factual interoperability identifiers; no source-page content redistributed';
export const SERVICE_DEPENDENCY_SIGNATURE_CATALOG_DIGEST_SHA256 = 'f3b54fcaf5296357cf2a0967eb2db41fc910cdd95957e84f4a8fc23284ae6fd8';
// Generic error wording seen across hosted services. No provider publishes these as its own page text, so a
// match never identifies a provider.
const GENERIC_DEPROVISION_TITLES = Object.freeze([
  'domain not configured',
  'no such app',
  'site not found',
]);

export const SERVICE_DEPENDENCY_SIGNATURES: readonly ServiceDependencySignature[] = Object.freeze([
  family('static-site-service', 'Hosted static-site service',
    ['github.io', 'netlify.app', 'pages.dev', 'readthedocs.io', 'vercel.app'], [
      'https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/verifying-your-custom-domain-for-github-pages',
      'https://docs.netlify.com/manage/domains/configure-domains/configure-external-dns/',
      'https://developers.cloudflare.com/pages/platform/custom-domains/',
      'https://vercel.com/docs/domains/set-up-custom-domain',
    ]),
  family('application-platform', 'Hosted application platform',
    ['azurewebsites.net', 'appserviceenvironment.net', 'herokudns.com', 'herokuspace.com', 'herokuapp.com', 'herokussl.com', 'onrender.com'], [
      'https://learn.microsoft.com/azure/app-service/reference-dangling-subdomain-prevention',
      'https://help.heroku.com/VKRNVVF5/what-is-the-correct-dns-cname-target-for-my-custom-domains',
      'https://render.com/docs/custom-domains',
    ]),
  family('commerce-platform', 'Hosted commerce platform',
    ['mybigcommerce.com', 'myshopify.com'], [
      'https://support.bigcommerce.com/articles/en_US/Knowledge/Changing-Domains',
      'https://help.shopify.com/en/manual/domains/add-a-domain/connecting-domains/connect-subdomain',
    ]),
  family('content-platform', 'Hosted content platform',
    ['pantheonsite.io', 'webflow.io', 'cdn.webflow.com', 'proxy-ssl.webflow.com'], [
      'https://docs.pantheon.io/guides/domains/custom-domains',
      'https://help.webflow.com/hc/en-us/articles/42394305646611',
    ]),
  family('delivery-platform', 'Content delivery service',
    ['cloudfront.net', 'fastly.net'], [
      'https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/CNAMEs.html',
      'https://www.fastly.com/documentation/guides/getting-started/domains/working-with-domains/working-with-cname-records-and-your-dns-provider/',
    ]),
  family('object-storage', 'Hosted object storage',
    ['storage.googleapis.com'], [
      'https://cloud.google.com/storage/docs/request-endpoints',
    ]),
]);

function family(id: string, label: string, targetSuffixes: readonly string[], guidanceUrls: readonly string[]): ServiceDependencySignature {
  return Object.freeze({
    id,
    label,
    targetSuffixes: Object.freeze([...targetSuffixes]),
    evidenceTypes: Object.freeze(['dns_target_suffix', 'passive_page_title'] as const),
    source: SERVICE_DEPENDENCY_SIGNATURE_SOURCE,
    license: SERVICE_DEPENDENCY_SIGNATURE_LICENSE,
    sourceDate: REVIEWED_SERVICE_DATE,
    reviewedAt: REVIEWED_SERVICE_DATE,
    provenance: REVIEWED_SERVICE_PROVENANCE,
    deprovisionPageTitles: GENERIC_DEPROVISION_TITLES,
    pageTitleScope: 'generic',
    guidanceUrls: Object.freeze([...guidanceUrls]),
  });
}

/**
 * Catalogue freshness, shared by the runtime review and the signature audit: whole days since the source date,
 * current through the maximum age and stale from the next day. A fresh observation never makes an old entry current.
 */
export function serviceDependencyCatalogueFreshness(sourceDate: unknown, now: number): Readonly<{
  freshness: ServiceDependencyCatalogueFreshness;
  ageDays: number | null;
}> {
  const parsed = typeof sourceDate === 'string' ? Date.parse(sourceDate) : Number.NaN;
  if (!Number.isFinite(parsed) || !Number.isFinite(now)) return { freshness: 'unknown', ageDays: null };
  const ageDays = Math.max(0, Math.floor((now - parsed) / 86_400_000));
  return { freshness: ageDays > SERVICE_DEPENDENCY_SIGNATURE_MAX_AGE_DAYS ? 'stale' : 'current', ageDays };
}

function guidanceUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 300) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash ? url.href : '';
  } catch {
    return '';
  }
}

function record(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : {};
}

function normalizedHostname(value: unknown): string {
  if (typeof value !== 'string') return '';
  const normalized = value.trim().toLowerCase().replace(/\.$/u, '');
  return HOSTNAME.test(normalized) ? normalized : '';
}

export function parseAuthorizedServiceScope(value: unknown): string[] {
  const candidates = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[\s,]+/u)
      : [];
  const normalized = new Set<string>();
  for (const candidate of candidates.slice(0, MAX_SCOPE_NAMES * 2)) {
    const hostname = normalizedHostname(candidate);
    if (!hostname || !hostname.includes('.')) continue;
    normalized.add(hostname);
    if (normalized.size >= MAX_SCOPE_NAMES) break;
  }
  return [...normalized];
}

function diagnosticStatus(diagnostics: UnknownRecord, name: string): string {
  const diagnostic = record(diagnostics[name]);
  return typeof diagnostic.status === 'string' ? diagnostic.status.toLowerCase() : '';
}

function relation(target: string, domain: string): ServiceDependency['relation'] {
  return target === domain || target.endsWith(`.${domain}`) ? 'in_domain' : 'external';
}

function targetMatchesSuffix(target: string, suffix: string): boolean {
  return target === suffix || target.endsWith(`.${suffix}`);
}

function dependencyScope(target: string, authorizedScope: readonly string[]): ServiceDependencyScope {
  if (!authorizedScope.length) return 'unspecified';
  return authorizedScope.some((suffix) => targetMatchesSuffix(target, suffix))
    ? 'authorized'
    : 'outside';
}

function normalizedSignatures(
  value: readonly ServiceDependencySignature[],
  now: number,
  catalogDigestSha256 = '',
): NormalizedServiceDependencySignature[] {
  const signatures: NormalizedServiceDependencySignature[] = [];
  for (const candidate of value.slice(0, MAX_SIGNATURES)) {
    const id = typeof candidate.id === 'string' ? candidate.id.trim().slice(0, 80) : '';
    const label = typeof candidate.label === 'string' ? candidate.label.trim().slice(0, 120) : '';
    const targetSuffixes = parseAuthorizedServiceScope(candidate.targetSuffixes)
      .slice(0, MAX_SIGNATURE_SUFFIXES);
    const reviewedAt = typeof candidate.reviewedAt === 'string' && Number.isFinite(Date.parse(candidate.reviewedAt))
      ? new Date(candidate.reviewedAt).toISOString().slice(0, 10)
      : '';
    const sourceDate = typeof candidate.sourceDate === 'string' && Number.isFinite(Date.parse(candidate.sourceDate))
      ? new Date(candidate.sourceDate).toISOString().slice(0, 10)
      : reviewedAt;
    const evidenceTypes = [...new Set(
      (Array.isArray(candidate.evidenceTypes) ? candidate.evidenceTypes : [])
        .filter((item): item is 'dns_target_suffix' | 'passive_page_title' => (
          item === 'dns_target_suffix' || item === 'passive_page_title'
        )),
    )];
    const source = typeof candidate.source === 'string'
      ? candidate.source.replace(/\s+/gu, ' ').trim().slice(0, 240)
      : '';
    const license = typeof candidate.license === 'string'
      ? candidate.license.replace(/\s+/gu, ' ').trim().slice(0, 240)
      : '';
    const provenance = typeof candidate.provenance === 'string'
      ? candidate.provenance.replace(/\s+/gu, ' ').trim().slice(0, 240)
      : '';
    const guidanceUrls = [...new Set(
      (Array.isArray(candidate.guidanceUrls) ? candidate.guidanceUrls : []).slice(0, MAX_GUIDANCE_URLS * 2).map(guidanceUrl).filter(Boolean),
    )].slice(0, MAX_GUIDANCE_URLS);
    // An undeclared scope makes the weaker claim: generic wording, never provider identification.
    const pageTitleScope = candidate.pageTitleScope === 'provider' ? 'provider' as const : 'generic' as const;
    const deprovisionPageTitles = [...new Set(
      (Array.isArray(candidate.deprovisionPageTitles) ? candidate.deprovisionPageTitles : [])
        .slice(0, MAX_DEPROVISION_TITLES * 2)
        .map((item) => typeof item === 'string' ? item.replace(/\s+/gu, ' ').trim().toLowerCase().slice(0, 120) : '')
        .filter(Boolean),
    )].slice(0, MAX_DEPROVISION_TITLES);
    if (!id || !label || !targetSuffixes.length) continue;
    const { freshness, ageDays } = serviceDependencyCatalogueFreshness(sourceDate || undefined, now);
    signatures.push({
      freshness,
      id,
      label,
      targetSuffixes,
      ...(catalogDigestSha256 ? { catalogDigestSha256 } : {}),
      ...(evidenceTypes.length ? { evidenceTypes } : {}),
      ...(source ? { source } : {}),
      ...(license ? { license } : {}),
      ...(sourceDate ? { sourceDate, ...(ageDays !== null ? { sourceAgeDays: ageDays } : {}) } : {}),
      ...(reviewedAt ? { reviewedAt } : {}),
      ...(provenance ? { provenance } : {}),
      ...(deprovisionPageTitles.length ? { deprovisionPageTitles, pageTitleScope } : {}),
      ...(guidanceUrls.length ? { guidanceUrls } : {}),
    });
  }
  return signatures;
}

function serviceSignature(
  target: string,
  signatures: readonly NormalizedServiceDependencySignature[],
): NormalizedServiceDependencySignature | null {
  return signatures.find((candidate) => candidate.targetSuffixes.some(
    (suffix) => targetMatchesSuffix(target, suffix),
  )) ?? null;
}

function dependency(
  recordType: ServiceDependency['recordType'],
  target: string,
  domain: string,
  authorizedScope: readonly string[],
  signatures: readonly NormalizedServiceDependencySignature[],
  activeTargets: ReadonlySet<string>,
  falsePositiveTargets: ReadonlySet<string>,
  pageTitle: string,
  stale: boolean,
  complete: boolean,
): ServiceDependency {
  const targetRelation = relation(target, domain);
  const scope = dependencyScope(target, authorizedScope);
  const signature = serviceSignature(target, signatures);
  const state: ServiceDependencyState = falsePositiveTargets.has(target)
    ? 'false_positive'
    : targetRelation === 'in_domain' || recordType === 'NS' || recordType === 'MX' || !signature
      ? 'unsupported'
      : scope === 'authorized' && activeTargets.has(target)
        ? 'active'
        : scope === 'authorized'
          ? 'candidate'
          : 'unresolved';
  // An in-place page can inform its own DNS alias review. After navigation to another hostname, only that exact
  // final target owns the title. A stale or undated catalogue entry supplies no cue.
  const finalHost = activeTargets.has(target) ? target : activeTargets.has(domain) ? domain : '';
  const titleCue: ServiceDependencyTitleCue | null = finalHost && signature?.freshness === 'current'
    && signature.deprovisionPageTitles?.some((title) => title === pageTitle)
    ? { scope: signature.pageTitleScope === 'generic' ? 'generic_page_error' : 'provider_phrase', title: pageTitle, finalHost }
    : null;
  const qualification: ServiceDependencyQualification = state === 'false_positive'
    || targetRelation === 'in_domain'
    || recordType === 'NS'
    || recordType === 'MX'
    ? 'not_applicable'
    : !complete
      ? 'inconclusive'
      : stale
        ? 'stale_evidence'
        : !signature
          ? 'unsupported_provider'
          : signature.freshness !== 'current'
            ? 'catalogue_stale'
            : titleCue
              ? 'known_deprovision_pattern'
              : 'shared_platform';
  const qualificationDetail = qualification === 'known_deprovision_pattern'
    ? titleCue?.scope === 'generic_page_error'
      ? `The page title observed at ${titleCue.finalHost} matched generic error-page wording used across hosted services. It does not identify the provider or show that the resource is unassigned; use it as a manual verification cue only.`
      : `The page title observed at ${titleCue?.finalHost ?? 'the final host'} exactly matched a phrase this catalogue attributes to ${signature?.label ?? 'this service family'}. This is a manual verification cue, not proof of deprovisioning or claimability.`
    : qualification === 'catalogue_stale'
      ? signature?.freshness === 'stale'
        ? `The reviewed catalogue entry for ${signature.label} is ${signature.sourceAgeDays} days old, beyond the ${SERVICE_DEPENDENCY_SIGNATURE_MAX_AGE_DAYS}-day review window, so its family label is marked overdue and its page-title cue is withheld. The observed target is unchanged; a fresh lookup does not renew the catalogue.`
        : `The catalogue entry for ${signature?.label ?? 'this service family'} has no usable source date, so its family label is not current and its page-title cue is withheld. The observed target is unchanged.`
    : qualification === 'shared_platform'
      ? 'The target matches a shared hosted-service suffix. Shared platform use is common and does not establish assignment, abandonment, or control.'
      : qualification === 'unsupported_provider'
        ? 'The target does not match the bounded reviewed provider catalogue.'
        : qualification === 'stale_evidence'
          ? 'The retained observation is older than the fixed 30-day review threshold and requires a fresh explicit lookup.'
          : qualification === 'inconclusive'
            ? 'The retained DNS observation is incomplete, so dependency classification remains inconclusive.'
            : 'The hosted-service deprovisioning catalogue does not qualify this in-domain, analyst-excluded, nameserver, or mail target.';
  return {
    id: `${recordType.toLowerCase()}:${target}`,
    recordType,
    target,
    relation: targetRelation,
    scope,
    ...(signature ? {
      signatureId: signature.id,
      serviceFamily: signature.label,
      ...(signature.evidenceTypes?.length ? { signatureEvidenceTypes: signature.evidenceTypes } : {}),
      ...(signature.source ? { signatureSource: signature.source } : {}),
      ...(signature.license ? { signatureLicense: signature.license } : {}),
      ...(signature.sourceDate ? { signatureSourceDate: signature.sourceDate } : {}),
      ...(signature.catalogDigestSha256 ? {
        signatureCatalogDigestSha256: signature.catalogDigestSha256,
      } : {}),
      ...(signature.sourceAgeDays !== undefined ? { signatureSourceAgeDays: signature.sourceAgeDays } : {}),
      ...(signature.reviewedAt ? { signatureReviewedAt: signature.reviewedAt } : {}),
      ...(signature.provenance ? { signatureProvenance: signature.provenance } : {}),
      ...(signature.guidanceUrls?.length ? { signatureGuidanceUrls: signature.guidanceUrls } : {}),
      catalogueFreshness: signature.freshness,
    } : {}),
    ...(titleCue && qualification === 'known_deprovision_pattern' ? { titleCue } : {}),
    state,
    qualification,
    qualificationDetail,
    detail: state === 'false_positive'
      ? 'The analyst excluded this exact observed target from the current review view. The underlying observation remains unchanged.'
      : state === 'active'
        ? 'The target is within the reviewed scope and also appears in the already-observed final HTTP navigation chain. Confirm the provider assignment independently.'
        : state === 'candidate'
          ? 'The target matches a reviewed service-family signature and is within the analyst-declared authorised scope. Confirm resolution and provider assignment manually.'
          : state === 'unresolved'
            ? 'The external target matches a reviewed service-family signature, but its authorised scope or active assignment has not been established.'
            : targetRelation === 'in_domain'
              ? 'The target remains inside the domain namespace. The external-service catalogue does not classify it.'
              : 'The external target does not match the bounded reviewed service-family catalogue. Manual classification is required.',
    provenance: recordType === 'HTTP'
      ? 'Point-in-time final HTTP navigation origin'
      : recordType === 'HTTPS'
        ? 'Point-in-time HTTPS service-binding publication'
        : `Point-in-time DNS ${recordType} observation`,
  };
}

function cnameDependencies(
  raw: unknown,
  domain: string,
  authorizedScope: readonly string[],
  signatures: readonly NormalizedServiceDependencySignature[],
  activeTargets: ReadonlySet<string>,
  falsePositiveTargets: ReadonlySet<string>,
  pageTitle: string,
  stale: boolean,
  complete: boolean,
): ServiceDependency[] {
  if (!Array.isArray(raw)) return [];
  const unique = new Set<string>();
  const dependencies: ServiceDependency[] = [];
  for (const value of raw.slice(0, MAX_LOOKUP_DNS_RECORDS_PER_TYPE)) {
    const target = normalizedHostname(value);
    if (!target || unique.has(target)) continue;
    unique.add(target);
    dependencies.push(dependency('CNAME', target, domain, authorizedScope, signatures, activeTargets, falsePositiveTargets, pageTitle, stale, complete));
  }
  return dependencies;
}

function httpsDependencies(
  raw: unknown,
  domain: string,
  authorizedScope: readonly string[],
  signatures: readonly NormalizedServiceDependencySignature[],
  activeTargets: ReadonlySet<string>,
  falsePositiveTargets: ReadonlySet<string>,
  pageTitle: string,
  stale: boolean,
  complete: boolean,
): ServiceDependency[] {
  if (!Array.isArray(raw)) return [];
  const unique = new Set<string>();
  const dependencies: ServiceDependency[] = [];
  for (const value of raw.slice(0, MAX_LOOKUP_DNS_RECORDS_PER_TYPE)) {
    const item = record(value);
    if (item.mode !== 'alias' || item.serviceUnavailable === true) continue;
    const target = normalizedHostname(item.target);
    if (!target || unique.has(target)) continue;
    unique.add(target);
    dependencies.push(dependency('HTTPS', target, domain, authorizedScope, signatures, activeTargets, falsePositiveTargets, pageTitle, stale, complete));
  }
  return dependencies;
}

function hostnameDependencies(
  raw: unknown,
  recordType: 'NS' | 'MX',
  domain: string,
  authorizedScope: readonly string[],
  signatures: readonly NormalizedServiceDependencySignature[],
  activeTargets: ReadonlySet<string>,
  falsePositiveTargets: ReadonlySet<string>,
  pageTitle: string,
  stale: boolean,
  complete: boolean,
): ServiceDependency[] {
  if (!Array.isArray(raw)) return [];
  const unique = new Set<string>();
  const dependencies: ServiceDependency[] = [];
  for (const value of raw.slice(0, MAX_LOOKUP_DNS_RECORDS_PER_TYPE)) {
    const target = normalizedHostname(recordType === 'MX' ? record(value).exchange : value);
    if (!target || unique.has(target)) continue;
    unique.add(target);
    dependencies.push(dependency(recordType, target, domain, authorizedScope, signatures, activeTargets, falsePositiveTargets, pageTitle, stale, complete));
  }
  return dependencies;
}

function urlHostname(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048) return '';
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      ? normalizedHostname(url.hostname)
      : '';
  } catch {
    return '';
  }
}

function httpDependency(
  httpEvidence: UnknownRecord,
  domain: string,
  authorizedScope: readonly string[],
  signatures: readonly NormalizedServiceDependencySignature[],
  activeTargets: ReadonlySet<string>,
  falsePositiveTargets: ReadonlySet<string>,
  pageTitle: string,
  stale: boolean,
  complete: boolean,
): ServiceDependency[] {
  if (httpEvidence.source !== 'http') return [];
  const target = urlHostname(httpEvidence.finalUrl);
  if (!target || target === domain) return [];
  return [dependency('HTTP', target, domain, authorizedScope, signatures, activeTargets, falsePositiveTargets, pageTitle, stale, complete)];
}

/**
 * Surfaces already-observed alias dependencies for a manual dangling-service
 * check. Targets are never followed and the model never labels a dependency
 * dangling, vulnerable, claimable, safe, or controlled.
 */
export function buildServiceDependencyReview(input: Readonly<{
  domain?: unknown;
  dnsEvidence?: unknown;
  dnsRecords?: unknown;
  httpEvidence?: unknown;
  authorizedScope?: unknown;
  falsePositiveTargets?: unknown;
  pageTitle?: unknown;
  observedAt?: unknown;
  now?: unknown;
  signatures?: readonly ServiceDependencySignature[];
}>): ServiceDependencyReview | null {
  const domain = normalizedHostname(input.domain);
  if (!domain) return null;
  const dnsEvidence = record(input.dnsEvidence);
  const dnsRecords = record(input.dnsRecords);
  const diagnostics = record(dnsEvidence.diagnostics);
  const authorizedScope = parseAuthorizedServiceScope(input.authorizedScope);
  const falsePositiveTargets = new Set(parseAuthorizedServiceScope(input.falsePositiveTargets));
  const httpEvidence = record(input.httpEvidence);
  const pageTitle = typeof input.pageTitle === 'string'
    ? input.pageTitle.replace(/\s+/gu, ' ').trim().toLowerCase().slice(0, 120)
    : '';
  const observedAt = typeof input.observedAt === 'string' && Number.isFinite(Date.parse(input.observedAt))
    ? Date.parse(input.observedAt)
    : Number.NaN;
  const now = typeof input.now === 'string' && Number.isFinite(Date.parse(input.now))
    ? Date.parse(input.now)
    : Date.now();
  const signatures = normalizedSignatures(
    input.signatures ?? SERVICE_DEPENDENCY_SIGNATURES,
    now,
    input.signatures ? '' : SERVICE_DEPENDENCY_SIGNATURE_CATALOG_DIGEST_SHA256,
  );
  const stale = Number.isFinite(observedAt) && Math.max(0, now - observedAt) > STALE_OBSERVATION_MS;
  const observationAgeDays = Number.isFinite(observedAt) ? Math.max(0, Math.floor((now - observedAt) / 86_400_000)) : null;
  const activeTargets = new Set<string>();
  const finalHttpTarget = httpEvidence.source === 'http' ? urlHostname(httpEvidence.finalUrl) : '';
  if (finalHttpTarget) activeTargets.add(finalHttpTarget);
  const unreviewedCount = (value: unknown) => Array.isArray(value) ? Math.max(0, value.length - MAX_LOOKUP_DNS_RECORDS_PER_TYPE) : 0;
  const unreviewedRecords = {
    CNAME: unreviewedCount(dnsRecords.cname), HTTPS: unreviewedCount(dnsRecords.https),
    NS: unreviewedCount(dnsRecords.ns), MX: unreviewedCount(dnsRecords.mx),
  };
  const unreviewedTotal = Object.values(unreviewedRecords).reduce((sum, count) => sum + count, 0);
  const complete = dnsEvidence.source === 'dns'
    && dnsEvidence.complete === true
    && dnsEvidence.truncated !== true
    && unreviewedTotal === 0
    && ['success', 'not_found'].includes(diagnosticStatus(diagnostics, 'cname'))
    && ['success', 'not_found'].includes(diagnosticStatus(diagnostics, 'https'))
    && ['success', 'not_found'].includes(diagnosticStatus(diagnostics, 'ns'))
    && ['success', 'not_found'].includes(diagnosticStatus(diagnostics, 'mx'));
  const cname = cnameDependencies(dnsRecords.cname, domain, authorizedScope, signatures, activeTargets, falsePositiveTargets, pageTitle, stale, complete);
  const https = httpsDependencies(
    dnsRecords.https,
    domain,
    authorizedScope,
    signatures,
    activeTargets,
    falsePositiveTargets,
    pageTitle,
    stale,
    complete,
  );
  const ns = hostnameDependencies(
    dnsRecords.ns,
    'NS',
    domain,
    authorizedScope,
    signatures,
    activeTargets,
    falsePositiveTargets,
    pageTitle,
    stale,
    complete,
  );
  const mx = hostnameDependencies(
    dnsRecords.mx,
    'MX',
    domain,
    authorizedScope,
    signatures,
    activeTargets,
    falsePositiveTargets,
    pageTitle,
    stale,
    complete,
  );
  const http = httpDependency(
    httpEvidence,
    domain,
    authorizedScope,
    signatures,
    activeTargets,
    falsePositiveTargets,
    pageTitle,
    stale,
    complete,
  );
  const dependencies = [...cname, ...https, ...ns, ...mx, ...http];
  const actionable = dependencies.filter((item) => item.state === 'candidate').length;
  const unresolved = dependencies.filter((item) => item.state === 'unresolved').length;
  const active = dependencies.filter((item) => item.state === 'active').length;
  const catalogues = dependencies
    .filter((item) => item.signatureId)
    .map((item) => signatures.find((signature) => signature.id === item.signatureId))
    .filter((item): item is NormalizedServiceDependencySignature => Boolean(item));
  const staleCatalogue = catalogues.some((item) => item.freshness !== 'current');

  let state: ServiceDependencyReviewState;
  let label: string;
  if (actionable) {
    state = 'candidate';
    label = `${actionable} scoped service candidate${actionable === 1 ? '' : 's'} require review`;
  } else if (unresolved || active) {
    state = 'review';
    label = `${unresolved + active} service dependenc${unresolved + active === 1 ? 'y requires' : 'ies require'} review`;
  } else if (dependencies.length) {
    state = 'observed';
    label = `${dependencies.length} dependency observation${dependencies.length === 1 ? '' : 's'} retained`;
  } else if (complete) {
    state = 'not_observed';
    label = 'No alias dependency observed in this capture';
  } else {
    state = 'unavailable';
    label = 'Alias dependency review incomplete';
  }

  return {
    version: SERVICE_DEPENDENCY_REVIEW_VERSION,
    state,
    observedAt: Number.isFinite(observedAt) ? new Date(observedAt).toISOString() : null,
    observationAgeDays,
    label: dependencies.length && !complete ? `${label} · review incomplete` : label,
    dependencies,
    complete,
    unreviewedRecords,
    authorizedScope,
    nextSteps: dependencies.length
      ? [
          'Compare each target with your own reviewed inventory of provider accounts, projects and custom-domain settings. A catalogue match does not show who holds the resource.',
          'Resolve each observed dependency target independently immediately before changing DNS or hosting.',
          'Confirm the target is assigned in the expected provider account or service control plane.',
          'Where the provider documents domain verification, such as a TXT record, use it so other accounts cannot attach your name.',
          'When retiring a service, remove or change the DNS record before deleting the provider resource or its custom-domain setting, and preserve evidence first.',
          'Repeat the check after DNS changes because resolver evidence is point in time and may be cached.',
          'Treat analyst-reviewed false positives as view controls only; the source observation remains part of the lookup.',
        ]
      : [
          complete
            ? 'Recheck after future DNS or hosting changes; this capture observed no CNAME or HTTPS alias dependency.'
            : 'Refresh complete DNS evidence before concluding whether alias dependencies exist.',
        ],
    limitations: [
      'WHOISleuth does not follow dependency targets, query provider accounts, test claimability, or attempt service registration.',
      'Service-family signatures and analyst-entered scope are local comparison aids only; neither establishes provider configuration, account ownership, authorisation, abandonment, or claimability.',
      `The fixed service catalogue contains ${signatures.length} reviewed families. ${catalogues.length ? 'Matching rows show their family and qualification.' : 'No observed target matched it.'}`,
      ...(staleCatalogue ? [`A matched catalogue entry is older than its ${SERVICE_DEPENDENCY_SIGNATURE_MAX_AGE_DAYS}-day review window or undated, so its family label is marked overdue and its page-title cue is withheld until the catalogue is re-reviewed.`] : []),
      'Exact passive page-title matches are collision-prone review cues and never prove deprovisioning, claimability, or service state. Generic error wording does not identify a provider.',
      'Candidate, unresolved, active, not-classified, and false-positive labels organise manual review only. None establishes dangling status, vulnerability, claimability, ownership, control, safety, or maliciousness.',
      'No observed dependency in complete point-in-time evidence is not a general security finding and does not cover uncollected provider account state.',
      ...(dnsEvidence.truncated === true ? ['The DNS observation was capped, so additional dependencies may not be represented.'] : []),
      ...(unreviewedTotal ? [`${unreviewedTotal} input records exceeded the per-type DNS review bound and were not examined; their validity and dependencies are unknown.`] : []),
    ],
  };
}
