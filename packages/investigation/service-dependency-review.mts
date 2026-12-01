import { MAX_LOOKUP_DNS_RECORDS_PER_TYPE } from '../analysis/lookup-network-evidence-bounds.mts';

export const SERVICE_DEPENDENCY_REVIEW_VERSION = 3;

export type ServiceDependencyReviewState = 'candidate' | 'review' | 'observed' | 'not_observed' | 'unavailable';
export type ServiceDependencyScope = 'authorized' | 'outside' | 'unspecified';
export type ServiceDependencyState = 'candidate' | 'unresolved' | 'active' | 'unsupported' | 'false_positive';
export type ServiceDependencyQualification =
  | 'known_deprovision_pattern'
  | 'shared_platform'
  | 'unsupported_provider'
  | 'stale_evidence'
  | 'inconclusive'
  | 'not_applicable';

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
  signatureReviewAgeDays?: number;
  signatureReviewedAt?: string;
  signatureProvenance?: string;
  state: ServiceDependencyState;
  qualification: ServiceDependencyQualification;
  qualificationDetail: string;
  detail: string;
  provenance: string;
}>;

export type ServiceDependencyReview = Readonly<{
  version: 3;
  state: ServiceDependencyReviewState;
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
  reviewAgeDays?: number;
}>;

const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const MAX_SCOPE_NAMES = 20;
const MAX_SIGNATURES = 32;
const MAX_SIGNATURE_SUFFIXES = 12;
const MAX_DEPROVISION_TITLES = 8;
const STALE_OBSERVATION_MS = 30 * 24 * 60 * 60 * 1_000;
export const SERVICE_DEPENDENCY_SIGNATURE_MAX_AGE_DAYS = 180;
const REVIEWED_SERVICE_PROVENANCE = 'Reviewed exact target-suffix and passive page-title catalogue';
const REVIEWED_SERVICE_DATE = '2026-07-30';
export const SERVICE_DEPENDENCY_SIGNATURE_SOURCE = 'Reviewed factual service-routing identifiers';
export const SERVICE_DEPENDENCY_SIGNATURE_LICENSE = 'Factual interoperability identifiers; no source-page content redistributed';
export const SERVICE_DEPENDENCY_SIGNATURE_CATALOG_DIGEST_SHA256 = 'c15282f1aef3f2a0422dd49dd592b8f8c91988aec47bbc2167dc0bd560f3c913';
const GENERIC_DEPROVISION_TITLES = Object.freeze([
  'domain not configured',
  'no such app',
  'site not found',
]);

export const SERVICE_DEPENDENCY_SIGNATURES: readonly ServiceDependencySignature[] = Object.freeze([
  Object.freeze({
    id: 'static-site-service',
    label: 'Hosted static-site service',
    targetSuffixes: Object.freeze(['github.io', 'netlify.app', 'pages.dev', 'readthedocs.io', 'vercel.app']),
    evidenceTypes: Object.freeze(['dns_target_suffix', 'passive_page_title'] as const),
    source: SERVICE_DEPENDENCY_SIGNATURE_SOURCE,
    license: SERVICE_DEPENDENCY_SIGNATURE_LICENSE,
    sourceDate: REVIEWED_SERVICE_DATE,
    reviewedAt: REVIEWED_SERVICE_DATE,
    provenance: REVIEWED_SERVICE_PROVENANCE,
    deprovisionPageTitles: GENERIC_DEPROVISION_TITLES,
  }),
  Object.freeze({
    id: 'application-platform',
    label: 'Hosted application platform',
    targetSuffixes: Object.freeze(['azurewebsites.net', 'herokudns.com', 'herokussl.com', 'onrender.com']),
    evidenceTypes: Object.freeze(['dns_target_suffix', 'passive_page_title'] as const),
    source: SERVICE_DEPENDENCY_SIGNATURE_SOURCE,
    license: SERVICE_DEPENDENCY_SIGNATURE_LICENSE,
    sourceDate: REVIEWED_SERVICE_DATE,
    reviewedAt: REVIEWED_SERVICE_DATE,
    provenance: REVIEWED_SERVICE_PROVENANCE,
    deprovisionPageTitles: GENERIC_DEPROVISION_TITLES,
  }),
  Object.freeze({
    id: 'commerce-platform',
    label: 'Hosted commerce platform',
    targetSuffixes: Object.freeze(['bigcommerce.com', 'myshopify.com']),
    evidenceTypes: Object.freeze(['dns_target_suffix', 'passive_page_title'] as const),
    source: SERVICE_DEPENDENCY_SIGNATURE_SOURCE,
    license: SERVICE_DEPENDENCY_SIGNATURE_LICENSE,
    sourceDate: REVIEWED_SERVICE_DATE,
    reviewedAt: REVIEWED_SERVICE_DATE,
    provenance: REVIEWED_SERVICE_PROVENANCE,
    deprovisionPageTitles: GENERIC_DEPROVISION_TITLES,
  }),
  Object.freeze({
    id: 'content-platform',
    label: 'Hosted content platform',
    targetSuffixes: Object.freeze(['pantheonsite.io', 'webflow.io']),
    evidenceTypes: Object.freeze(['dns_target_suffix', 'passive_page_title'] as const),
    source: SERVICE_DEPENDENCY_SIGNATURE_SOURCE,
    license: SERVICE_DEPENDENCY_SIGNATURE_LICENSE,
    sourceDate: REVIEWED_SERVICE_DATE,
    reviewedAt: REVIEWED_SERVICE_DATE,
    provenance: REVIEWED_SERVICE_PROVENANCE,
    deprovisionPageTitles: GENERIC_DEPROVISION_TITLES,
  }),
  Object.freeze({
    id: 'delivery-platform',
    label: 'Content delivery service',
    targetSuffixes: Object.freeze(['cloudfront.net', 'fastly.net']),
    evidenceTypes: Object.freeze(['dns_target_suffix', 'passive_page_title'] as const),
    source: SERVICE_DEPENDENCY_SIGNATURE_SOURCE,
    license: SERVICE_DEPENDENCY_SIGNATURE_LICENSE,
    sourceDate: REVIEWED_SERVICE_DATE,
    reviewedAt: REVIEWED_SERVICE_DATE,
    provenance: REVIEWED_SERVICE_PROVENANCE,
    deprovisionPageTitles: GENERIC_DEPROVISION_TITLES,
  }),
  Object.freeze({
    id: 'object-storage',
    label: 'Hosted object storage',
    targetSuffixes: Object.freeze(['storage.googleapis.com']),
    evidenceTypes: Object.freeze(['dns_target_suffix', 'passive_page_title'] as const),
    source: SERVICE_DEPENDENCY_SIGNATURE_SOURCE,
    license: SERVICE_DEPENDENCY_SIGNATURE_LICENSE,
    sourceDate: REVIEWED_SERVICE_DATE,
    reviewedAt: REVIEWED_SERVICE_DATE,
    provenance: REVIEWED_SERVICE_PROVENANCE,
    deprovisionPageTitles: GENERIC_DEPROVISION_TITLES,
  }),
]);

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
    const deprovisionPageTitles = [...new Set(
      (Array.isArray(candidate.deprovisionPageTitles) ? candidate.deprovisionPageTitles : [])
        .slice(0, MAX_DEPROVISION_TITLES * 2)
        .map((item) => typeof item === 'string' ? item.replace(/\s+/gu, ' ').trim().toLowerCase().slice(0, 120) : '')
        .filter(Boolean),
    )].slice(0, MAX_DEPROVISION_TITLES);
    if (!id || !label || !targetSuffixes.length) continue;
    signatures.push({
      id,
      label,
      targetSuffixes,
      ...(catalogDigestSha256 ? { catalogDigestSha256 } : {}),
      ...(evidenceTypes.length ? { evidenceTypes } : {}),
      ...(source ? { source } : {}),
      ...(license ? { license } : {}),
      ...(sourceDate ? {
        sourceDate,
        reviewAgeDays: Math.max(0, Math.floor((now - Date.parse(sourceDate)) / 86_400_000)),
      } : {}),
      ...(reviewedAt ? { reviewedAt } : {}),
      ...(provenance ? { provenance } : {}),
      ...(deprovisionPageTitles.length ? { deprovisionPageTitles } : {}),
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
  const matchesDeprovisionTitle = Boolean(
    // An in-place page can inform its own DNS alias review. After navigation
    // to another hostname, only that exact final target owns the title.
    (activeTargets.has(domain) || activeTargets.has(target))
      && signature?.deprovisionPageTitles?.some((title) => title === pageTitle),
  );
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
          : matchesDeprovisionTitle
            ? 'known_deprovision_pattern'
            : 'shared_platform';
  const qualificationDetail = qualification === 'known_deprovision_pattern'
    ? `The already-observed page title exactly matched a reviewed catalogue phrase for ${signature?.label ?? 'this service family'}. This is a manual verification cue, not proof of deprovisioning or claimability.`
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
      ...(signature.reviewAgeDays !== undefined ? { signatureReviewAgeDays: signature.reviewAgeDays } : {}),
      ...(signature.reviewedAt ? { signatureReviewedAt: signature.reviewedAt } : {}),
      ...(signature.provenance ? { signatureProvenance: signature.provenance } : {}),
    } : {}),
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
    .filter((item): item is ServiceDependencySignature => Boolean(item));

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
    label: dependencies.length && !complete ? `${label} · review incomplete` : label,
    dependencies,
    complete,
    unreviewedRecords,
    authorizedScope,
    nextSteps: dependencies.length
      ? [
          'Resolve each observed dependency target independently immediately before changing DNS or hosting.',
          'Confirm the target is assigned in the expected provider account or service control plane.',
          'Remove or replace stale aliases only after preserving evidence and validating the intended service owner.',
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
      'Exact passive page-title matches are collision-prone review cues and never prove deprovisioning, claimability, or service state.',
      'Candidate, unresolved, active, not-classified, and false-positive labels organise manual review only. None establishes dangling status, vulnerability, claimability, ownership, control, safety, or maliciousness.',
      'No observed dependency in complete point-in-time evidence is not a general security finding and does not cover uncollected provider account state.',
      ...(dnsEvidence.truncated === true ? ['The DNS observation was capped, so additional dependencies may not be represented.'] : []),
      ...(unreviewedTotal ? [`${unreviewedTotal} input records exceeded the per-type DNS review bound and were not examined; their validity and dependencies are unknown.`] : []),
    ],
  };
}
