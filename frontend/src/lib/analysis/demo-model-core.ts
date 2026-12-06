// Pure, bounded typed state, view adapters, and export contract for the public
// synthetic demo. Fixtures use reserved domains and never flow into live
// lookup or production browser-store contracts. The adapters deliberately
// target the same read-only component contracts as the authenticated console so
// presentation changes do not require a second implementation in this route.

import type { BrandProfile } from './brand-profile-model.ts';
import type { CaseEvidenceSnapshot } from './case-model.ts';
import { RISK_MODEL_VERSION } from './scoring.ts';
import { inspectRdapCapabilities } from '../../../../lib/rdap-capabilities.mts';
import { parseBoundedJson } from '../bounded-json.ts';
import { SYNTHETIC_BRAND } from '../synthetic-brand.ts';
import { capturedWebCollectionQuality } from '../../../../packages/evidence/collection-quality.mts';
import { buildLookupHttpDisplay } from './lookup-http-display.ts';
import {
  MAX_SYNTHETIC_DEMO_NOTE_LENGTH,
  MAX_SYNTHETIC_DEMO_SERIALIZED_BYTES,
  SYNTHETIC_DEMO_EXPORT_SCHEMA,
  SYNTHETIC_DEMO_EXPORT_VERSION,
  SYNTHETIC_DEMO_STORAGE_KEY,
  SYNTHETIC_DEMO_VERSION,
} from '../../../../packages/contracts/tab-portability.mts';

export {
  MAX_SYNTHETIC_DEMO_NOTE_LENGTH,
  MAX_SYNTHETIC_DEMO_SERIALIZED_BYTES,
  SYNTHETIC_DEMO_EXPORT_SCHEMA,
  SYNTHETIC_DEMO_EXPORT_VERSION,
  SYNTHETIC_DEMO_STORAGE_KEY,
  SYNTHETIC_DEMO_VERSION,
} from '../../../../packages/contracts/tab-portability.mts';

export const SYNTHETIC_DEMO_STAGES = [
  Object.freeze({ id: 'dashboard', label: '1. Dashboard' }),
  Object.freeze({ id: 'brands', label: '2. Brands' }),
  Object.freeze({ id: 'discover', label: '3. Discover' }),
  Object.freeze({ id: 'bulk', label: '4. Bulk' }),
  Object.freeze({ id: 'lookup', label: '5. Lookup' }),
  Object.freeze({ id: 'monitor', label: '6. Cases' }),
] as const;

export type SyntheticDemoStageId = typeof SYNTHETIC_DEMO_STAGES[number]['id'];
export type SyntheticDemoScenario = 'suspicious-domain' | 'brand-lookalike' | 'reported-change';
export type SyntheticDemoCaseStatus = 'new' | 'reviewing' | 'monitoring';

export interface SyntheticDemoState {
  version: typeof SYNTHETIC_DEMO_VERSION;
  started: boolean;
  profileReady: boolean;
  candidatesReady: boolean;
  selectedCandidateId: string;
  caseReady: boolean;
  caseStatus: SyntheticDemoCaseStatus;
  note: string;
  followUpReady: boolean;
}

interface SyntheticRiskFactor {
  label: string;
  points: number;
}

interface SyntheticProvenance {
  source: string;
  firstObservedAt: string | null;
  lastObservedAt: string | null;
  certificateCount: number;
  hostnames: string[];
}

interface SyntheticRelationship {
  label: string;
  value: string;
  relatedCandidates: number;
}

interface SyntheticRegistryEvidence {
  status: string;
  registrar: string;
  registeredAt: string;
  source: string;
}

interface SyntheticDnsEvidence {
  status: string;
  nameservers: string[];
  mail: string;
  soa: string;
  source: string;
}

interface SyntheticSourceEvidence {
  status: string;
  detail: string;
  source: string;
}

interface SyntheticCandidateInput {
  id: string;
  domain: string;
  mutation: string;
  availability: string;
  risk: number;
  signals: string[];
  riskFactors: SyntheticRiskFactor[];
  provenance: SyntheticProvenance;
  relationship: SyntheticRelationship | null;
  facts: {
    hasMx: boolean | null;
    hasSpf: boolean | null;
    hasDmarc: boolean | null;
    activityStatus: 'active' | 'parked' | null;
    websiteComplete: boolean;
    httpSecurityHeaders: readonly string[] | null;
    hasPasswordField: boolean | null;
    formAction: 'external' | 'same_origin' | null;
    certificateObserved: boolean;
    certificateHostnameMatched: boolean | null;
  };
  evidence: {
    registry: SyntheticRegistryEvidence;
    dns: SyntheticDnsEvidence;
    website: SyntheticSourceEvidence;
    certificate: SyntheticSourceEvidence;
  };
  changeEvidence: Partial<CaseEvidenceSnapshot>;
}

type SyntheticObservation = Omit<CaseEvidenceSnapshot, 'id' | 'fingerprint' | 'firstCapturedAt'>
  & Partial<Pick<CaseEvidenceSnapshot, 'id' | 'fingerprint' | 'firstCapturedAt'>>;

export interface SyntheticDemoCandidate extends Omit<
  SyntheticCandidateInput,
  'changeEvidence' | 'signals' | 'riskFactors' | 'provenance' | 'relationship' | 'facts' | 'evidence'
> {
  signals: readonly string[];
  riskFactors: readonly Readonly<SyntheticRiskFactor>[];
  provenance: Readonly<Omit<SyntheticProvenance, 'hostnames'> & { hostnames: readonly string[] }>;
  relationship: Readonly<SyntheticRelationship> | null;
  facts: Readonly<SyntheticCandidateInput['facts']>;
  evidence: Readonly<{
    registry: Readonly<SyntheticRegistryEvidence>;
    dns: Readonly<Omit<SyntheticDnsEvidence, 'nameservers'> & { nameservers: readonly string[] }>;
    website: Readonly<SyntheticSourceEvidence>;
    certificate: Readonly<SyntheticSourceEvidence>;
  }>;
  observations: SyntheticObservation[];
}

export interface SyntheticRelationshipGroup {
  type: 'nameserver_set';
  label: string;
  method: string;
  value: string;
  normalizedValue: string;
  domains: string[];
  description: string;
}

function deepFreeze<T>(value: T): T {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const item of Object.values(value)) deepFreeze(item);
  return Object.freeze(value);
}

const syntheticProfile: BrandProfile = {
  candidateObservations: [],
  candidateExceptions: [],
  id: 'synthetic-example-shop',
  name: SYNTHETIC_BRAND.name,
  officialDomains: [SYNTHETIC_BRAND.officialDomain],
  productNames: [`${SYNTHETIC_BRAND.name} Vault`, `${SYNTHETIC_BRAND.name} Rewards`],
  tlds: ['example', 'invalid'],
  approvedPartnerDomains: [],
  allowlistedDomains: [],
  allowlistedRegistrars: [],
  officialChannels: [],
  rightsReferences: [],
  dkimSelectors: [],
  retiredDkimSelectors: [],
  mailProtectionProfile: 'standard',
  protectionAttestations: [],
  desiredPostureBaselines: [],
  trademarkOwner: '',
  trademarkRegistration: '',
  officialFaviconHash: '',
  officialFaviconPHash: '',
  pageBaseline: {
    baselineVersion: 1,
    domain: SYNTHETIC_BRAND.officialDomain,
    lookupDomain: SYNTHETIC_BRAND.officialDomain,
    observedAt: '2026-06-20T09:00:00.000Z',
    pageIdentityVersion: 3,
    fingerprintVersion: 1,
    pageTitle: SYNTHETIC_BRAND.name,
    canonicalHost: SYNTHETIC_BRAND.officialDomain,
    faviconHash: null,
    faviconPHash: null,
    normalizedHtml: { algorithm: 'sha256', value: 'a'.repeat(64), tokenCount: 120, truncated: false },
    visibleText: null,
    domStructure: { algorithm: 'sha256', value: 'b'.repeat(64), nodeCount: 42, parser: 'static-tag-sequence-v1', truncated: false },
    formStructure: null,
    resourceHosts: { algorithm: 'set-sha256', value: null, values: [], truncated: false },
    trackingIdentifiers: { algorithm: 'set-sha256', value: null, values: [], truncated: false },
    complete: true,
    truncated: false,
  },
  createdAt: '2026-06-20T09:00:00.000Z',
  updatedAt: '2026-06-20T09:00:00.000Z',
};

export const SYNTHETIC_DEMO_PROFILE = deepFreeze(syntheticProfile);

function frozenCandidate(value: SyntheticCandidateInput): SyntheticDemoCandidate {
  const { changeEvidence, ...candidate } = value;
  const availability = value.availability.toLowerCase();
  const baseline: SyntheticObservation = {
    capturedAt: '2026-06-26T11:15:00.000Z',
    source: 'lookup',
    inputHostname: null,
    scanDepth: 'deep',
    webCollectionQuality: capturedWebCollectionQuality(value.facts.websiteComplete ? 'complete' : 'unavailable', value.facts.websiteComplete ? 'complete' : 'unknown'),
    availability: availability === 'unknown' ? 'unknown' : 'registered',
    confidence: availability === 'unknown' ? 'low' : 'high',
    riskModelVersion: RISK_MODEL_VERSION,
    riskScore: value.risk,
    riskFactors: value.riskFactors,
    opportunityModelVersion: null,
    opportunityScore: null,
    opportunityFactors: [],
    registrar: value.evidence.registry.registrar === 'Not observed' ? null : value.evidence.registry.registrar,
    createdDate: value.evidence.registry.registeredAt === 'Not observed' ? null : value.evidence.registry.registeredAt,
    expiryDate: null,
    nameservers: value.evidence.dns.nameservers,
    hasMx: value.facts.hasMx,
    hasSpf: value.facts.hasSpf,
    hasDmarc: value.facts.hasDmarc,
    activityStatus: value.facts.activityStatus,
    websiteProbeDetail: value.evidence.website.detail,
    pageTitle: value.id === 'credential-lure' ? `${SYNTHETIC_BRAND.name} account access` : null,
    httpSummaryVersion: 1,
    httpEvidenceStatus: value.facts.websiteComplete ? 'success' : 'inconclusive',
    httpFinalOrigin: value.facts.websiteComplete ? `https://${value.domain}` : null,
    httpResponseStatus: value.facts.websiteComplete ? 200 : null,
    httpTransportSecurity: value.facts.websiteComplete ? 'https' : null,
    httpRedirectCount: value.facts.websiteComplete ? 0 : null,
    httpCrossOriginRedirect: value.facts.websiteComplete ? false : null,
    httpHttpsDowngrade: value.facts.websiteComplete ? false : null,
    httpContentType: value.facts.websiteComplete ? 'text/html' : null,
    httpSecurityHeaders: value.facts.httpSecurityHeaders ? [...value.facts.httpSecurityHeaders] : null,
    faviconMatch: false,
    faviconNearMatch: false,
    reusesOfficialAssets: false,
    hasPasswordField: value.facts.hasPasswordField,
    hasExternalFormAction: value.facts.formAction === null ? null : value.facts.formAction === 'external',
    phishingLanguageMatch: value.id === 'credential-lure' ? 'Reviewed English account-verification language' : null,
    privacyProtected: null,
    idnReferenceMatch: false,
    pageBaselineMatch: false,
    hasActiveBrandProfile: true,
    mutationTypes: [value.mutation],
  };
  const observations: SyntheticObservation[] = [
    baseline,
    { ...baseline, capturedAt: '2026-06-27T11:15:00.000Z', source: 'monitor' },
    { ...baseline, ...changeEvidence, capturedAt: '2026-07-01T11:15:00.000Z', source: 'monitor' },
  ];
  return deepFreeze({
    ...candidate,
    signals: Object.freeze([...value.signals]),
    riskFactors: Object.freeze(value.riskFactors.map((factor) => Object.freeze({ ...factor }))),
    provenance: Object.freeze({ ...value.provenance, hostnames: Object.freeze([...value.provenance.hostnames]) }),
    relationship: value.relationship ? Object.freeze({ ...value.relationship }) : null,
    facts: Object.freeze({ ...value.facts, httpSecurityHeaders: value.facts.httpSecurityHeaders ? Object.freeze([...value.facts.httpSecurityHeaders]) : null }),
    evidence: Object.freeze({
      registry: Object.freeze({ ...value.evidence.registry }),
      dns: Object.freeze({ ...value.evidence.dns, nameservers: Object.freeze([...value.evidence.dns.nameservers]) }),
      website: Object.freeze({ ...value.evidence.website }),
      certificate: Object.freeze({ ...value.evidence.certificate }),
    }),
    observations,
  });
}

export const SYNTHETIC_DEMO_CANDIDATES = Object.freeze([
  frozenCandidate({
    id: 'credential-lure', domain: SYNTHETIC_BRAND.loginDomain, mutation: 'Brand + login term', availability: 'Registered', risk: 78,
    signals: ['Recently observed registration', 'Mail exchanger configured', 'Password form present'],
    riskFactors: [
      { label: 'Credential-themed mutation', points: 22 },
      { label: 'Recently observed registration', points: 20 },
      { label: 'Password form present', points: 24 },
      { label: 'Mail configured', points: 12 },
    ],
    provenance: { source: 'Certificate Transparency', firstObservedAt: '2026-06-24T08:30:00.000Z', lastObservedAt: '2026-06-26T11:10:00.000Z', certificateCount: 2, hostnames: [SYNTHETIC_BRAND.loginDomain, `www.${SYNTHETIC_BRAND.loginDomain}`] },
    relationship: { label: 'Shared nameserver', value: 'ns1.shared-example.invalid', relatedCandidates: 2 },
    facts: { hasMx: true, hasSpf: true, hasDmarc: false, activityStatus: 'active', websiteComplete: true, httpSecurityHeaders: [], hasPasswordField: true, formAction: 'external', certificateObserved: true, certificateHostnameMatched: true },
    evidence: {
      registry: { status: 'Registered', registrar: 'Example Registrar (synthetic)', registeredAt: '2026-06-24', source: 'Registry RDAP fixture' },
      dns: {
        status: 'Observed',
        nameservers: ['ns1.shared-example.invalid', 'ns2.shared-example.invalid'],
        mail: 'MX and SPF observed',
        soa: 'ns1.shared-example.invalid · serial 2026072701',
        source: 'DNS fixture',
      },
      website: { status: 'Active synthetic landing page', detail: 'Password form present; page identity differs from the official baseline', source: 'HTTP fixture' },
      certificate: { status: 'Observed', detail: 'Synthetic certificate for the candidate hostname', source: 'TLS fixture' },
    },
    changeEvidence: {
      riskScore: 86,
      riskFactors: [
        { label: 'Credential-themed mutation', points: 22 },
        { label: 'Recently observed registration', points: 20 },
        { label: 'Password form present', points: 24 },
        { label: 'Mail configured', points: 12 },
        { label: 'Synthetic sign-in flow observed', points: 8 },
      ],
      hasDmarc: true,
      websiteProbeDetail: 'Synthetic sign-in flow replaced the earlier landing-page fixture',
      pageTitle: `${SYNTHETIC_BRAND.name} secure sign in`,
    },
  }),
  frozenCandidate({
    id: 'character-edit', domain: SYNTHETIC_BRAND.lookalikeDomain, mutation: 'Character substitution', availability: 'Registered', risk: 34,
    signals: ['Character edit', 'Parked page pattern'],
    riskFactors: [{ label: 'Character mutation', points: 14 }, { label: 'Recent infrastructure relationship', points: 20 }],
    provenance: { source: 'Generated candidate', firstObservedAt: null, lastObservedAt: null, certificateCount: 0, hostnames: [] },
    relationship: { label: 'Shared nameserver', value: 'ns1.shared-example.invalid', relatedCandidates: 2 },
    facts: { hasMx: false, hasSpf: null, hasDmarc: null, activityStatus: 'parked', websiteComplete: true, httpSecurityHeaders: ['content-security-policy'], hasPasswordField: false, formAction: null, certificateObserved: false, certificateHostnameMatched: null },
    evidence: {
      registry: { status: 'Registered', registrar: 'Example Registrar (synthetic)', registeredAt: '2025-11-08', source: 'Registry RDAP fixture' },
      dns: {
        status: 'Observed',
        nameservers: ['ns1.shared-example.invalid'],
        mail: 'No MX observed',
        soa: 'ns1.shared-example.invalid · serial 2026072701',
        source: 'DNS fixture',
      },
      website: { status: 'Synthetic parked page', detail: 'Parking-pattern fixture; no ownership inference', source: 'HTTP fixture' },
      certificate: { status: 'Not observed', detail: 'No certificate fixture retained', source: 'TLS fixture' },
    },
    changeEvidence: {
      activityStatus: 'active',
      websiteProbeDetail: 'The parking-pattern fixture changed to a generic active page fixture',
      pageTitle: `${SYNTHETIC_BRAND.name} resources`,
    },
  }),
  frozenCandidate({
    id: 'alternate-tld', domain: SYNTHETIC_BRAND.alternateDomain, mutation: 'Alternate TLD', availability: 'Unknown', risk: 52,
    signals: ['Official label on alternate TLD', 'Collection intentionally incomplete'],
    riskFactors: [{ label: 'Exact official label', points: 28 }, { label: 'Incomplete deep evidence', points: 24 }],
    provenance: { source: 'Generated candidate', firstObservedAt: null, lastObservedAt: null, certificateCount: 0, hostnames: [] },
    relationship: null,
    facts: { hasMx: null, hasSpf: null, hasDmarc: null, activityStatus: null, websiteComplete: false, httpSecurityHeaders: null, hasPasswordField: null, formAction: null, certificateObserved: false, certificateHostnameMatched: null },
    evidence: {
      registry: { status: 'Inconclusive', registrar: 'Not observed', registeredAt: 'Not observed', source: 'Registry fixture' },
      dns: { status: 'Not evaluated', nameservers: [], mail: 'Not evaluated', soa: '', source: 'DNS fixture' },
      website: { status: 'Probe inconclusive', detail: 'No negative activity finding is inferred', source: 'HTTP fixture' },
      certificate: { status: 'Not evaluated', detail: 'No certificate fixture evaluated', source: 'TLS fixture' },
    },
    changeEvidence: {
      confidence: 'medium',
      websiteProbeDetail: 'A later synthetic probe remained inconclusive after fast signals were repeated',
    },
  }),
]);

const CANDIDATE_IDS = new Set(SYNTHETIC_DEMO_CANDIDATES.map((item) => item.id));
const CASE_STATUSES = new Set<SyntheticDemoCaseStatus>(['new', 'reviewing', 'monitoring']);

function boundedNote(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ' ').trim().slice(0, MAX_SYNTHETIC_DEMO_NOTE_LENGTH);
}

export function createSyntheticDemoState(): SyntheticDemoState {
  return { version: SYNTHETIC_DEMO_VERSION, started: false, profileReady: false, candidatesReady: false, selectedCandidateId: '', caseReady: false, caseStatus: 'new', note: '', followUpReady: false };
}

export function startSyntheticDemoScenario(scenario: SyntheticDemoScenario): SyntheticDemoState {
  const state = createSyntheticDemoState();
  if (scenario === 'brand-lookalike') return { ...state, started: true };
  return {
    ...state, started: true, profileReady: true, candidatesReady: true,
    selectedCandidateId: 'credential-lure', caseReady: scenario === 'reported-change',
    caseStatus: scenario === 'reported-change' ? 'reviewing' : 'new',
  };
}

export function normalizeSyntheticDemoState(value: unknown): SyntheticDemoState {
  const fallback = createSyntheticDemoState();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fallback;
  const record = value as Record<string, unknown>;
  if (record.version !== SYNTHETIC_DEMO_VERSION) return fallback;
  // `started` was added additively: infer it from older valid progress so a
  // tab opened on the earlier five-stage demo is not needlessly reset.
  const started = record.started === true || record.profileReady === true;
  const profileReady = started && record.profileReady === true;
  const candidatesReady = profileReady && record.candidatesReady === true;
  const selectedCandidateId = candidatesReady && typeof record.selectedCandidateId === 'string' && CANDIDATE_IDS.has(record.selectedCandidateId) ? record.selectedCandidateId : '';
  const caseReady = Boolean(selectedCandidateId) && record.caseReady === true;
  return {
    version: SYNTHETIC_DEMO_VERSION,
    started,
    profileReady,
    candidatesReady,
    selectedCandidateId,
    caseReady,
    caseStatus: caseReady && typeof record.caseStatus === 'string' && CASE_STATUSES.has(record.caseStatus as SyntheticDemoCaseStatus)
      ? record.caseStatus as SyntheticDemoCaseStatus
      : 'new',
    note: caseReady ? boundedNote(record.note) : '',
    followUpReady: caseReady && record.followUpReady === true,
  };
}

export function parseSyntheticDemoState(serialized: unknown): SyntheticDemoState | null {
  if (typeof serialized !== 'string' || !serialized) return null;
  if (serialized.length > MAX_SYNTHETIC_DEMO_SERIALIZED_BYTES) return null;
  if (new TextEncoder().encode(serialized).byteLength > MAX_SYNTHETIC_DEMO_SERIALIZED_BYTES) return null;
  try {
    const parsed = parseBoundedJson(serialized, {
      label: 'Synthetic demo state',
      maximumBytes: MAX_SYNTHETIC_DEMO_SERIALIZED_BYTES,
    });
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
      || !('version' in parsed)
      || (parsed as { version?: unknown }).version !== SYNTHETIC_DEMO_VERSION) return null;
    return normalizeSyntheticDemoState(parsed);
  } catch {
    return null;
  }
}

export function syntheticDemoCandidate(id: string): SyntheticDemoCandidate | null {
  return SYNTHETIC_DEMO_CANDIDATES.find((item) => item.id === id) || null;
}

export function syntheticDemoStage(state: unknown): SyntheticDemoStageId {
  const normalized = normalizeSyntheticDemoState(state);
  if (normalized.caseReady) return 'monitor';
  if (normalized.selectedCandidateId) return 'lookup';
  if (normalized.candidatesReady) return 'bulk';
  if (normalized.profileReady) return 'discover';
  if (normalized.started) return 'brands';
  return 'dashboard';
}

export function syntheticDemoRelationshipGroups(): SyntheticRelationshipGroup[] {
  const groups = new Map<string, SyntheticRelationshipGroup>();
  for (const candidate of SYNTHETIC_DEMO_CANDIDATES) {
    if (!candidate.relationship) continue;
    const key = `${candidate.relationship.label}\u0000${candidate.relationship.value}`;
    const existing = groups.get(key) || {
      type: 'nameserver_set',
      label: candidate.relationship.label,
      method: 'Exact normalised infrastructure value',
      value: candidate.relationship.value,
      normalizedValue: candidate.relationship.value.toLowerCase(),
      domains: [],
      description: 'This shared synthetic observation is an investigation pivot, not proof of ownership, coordination, or maliciousness.',
    };
    existing.domains.push(candidate.domain);
    groups.set(key, existing);
  }
  return [...groups.values()].map((group) => ({ ...group, domains: [...group.domains].sort() }));
}

export function syntheticDemoLookupView(id: string) {
  const candidate = syntheticDemoCandidate(id);
  if (!candidate) return null;
  const registry = candidate.evidence.registry;
  const dns = candidate.evidence.dns;
  const website = candidate.evidence.website;
  const certificate = candidate.evidence.certificate;
  const conclusive = candidate.availability !== 'Unknown';
  const registrationState = conclusive ? 'complete' as const : 'unavailable' as const;
  const whoisParsed = { domainName: conclusive ? candidate.domain : null };
  const observedAt = candidate.provenance.lastObservedAt || '2026-06-26T11:15:00.000Z';
  const active = candidate.facts.activityStatus === 'active';
  const baseline = candidate.observations[0];
  // The synthetic snapshots retain an origin, not full request/final URLs or
  // connection attempts. Do not reconstruct those from the candidate hostname.
  const http = buildLookupHttpDisplay({
    httpEvidence: {
      requestUrl: null, finalUrl: null,
      transportSecurity: baseline?.httpTransportSecurity ?? null,
      redirectCount: baseline?.httpRedirectCount ?? null,
    },
    httpResponse: {
      status: baseline?.httpResponseStatus ?? null,
      contentType: baseline?.httpContentType ?? null,
    },
    httpSecurityHeaders: {},
  });
  const postureFindings = conclusive ? [
    ...(candidate.facts.websiteComplete ? [{ id: 'https-transport', category: 'Transport', state: 'observed', tone: 'configured', label: 'HTTPS transport observed', detail: 'The fixed homepage fixture uses HTTPS.', evidence: ['HTTP fixture'] }] : []),
    ...(candidate.facts.certificateHostnameMatched === true ? [{ id: 'certificate-hostname', category: 'Certificate', state: 'observed', tone: 'configured', label: 'Certificate hostname matched', detail: 'The fixed certificate fixture includes the candidate hostname.', evidence: ['TLS fixture'] }] : []),
    ...(candidate.facts.websiteComplete && !(candidate.facts.httpSecurityHeaders ?? []).includes('content-security-policy') ? [
      { id: 'csp-header', category: 'Browser policy', state: 'observed_absence', tone: 'review', label: 'Content Security Policy not observed', detail: 'The fixed response-header fixture does not contain this policy.', evidence: ['HTTP fixture'] },
    ] : []),
    ...(active ? [
      { id: 'password-form', category: 'Page behaviour', state: 'potential_exposure', tone: 'review', label: 'Password form observed', detail: 'A password field appears in the fixed static page fixture.', evidence: ['Page fixture'] },
    ] : []),
  ] : [
    { id: 'collection-unavailable', category: 'Collection', state: 'unavailable', tone: 'neutral', label: 'Posture evidence unavailable', detail: 'The synthetic deep collection is intentionally inconclusive.', evidence: [] },
  ];
  const fixtureAddress = candidate.id === 'character-edit' ? '203.0.113.45' : '203.0.113.44';
  return {
    assessment: {
      detail: candidate.availability,
      confidence: conclusive ? 'High' : 'Low',
      risk: {
        synthetic: true as const,
        modelVersion: null,
        score: candidate.risk,
        rawScore: candidate.risk,
        capped: false as const,
        factors: candidate.riskFactors.map((factor) => ({ label: factor.label, delta: factor.points })),
      },
      opportunity: null,
      signals: candidate.signals.map((label) => ({ label, tone: candidate.risk >= 70 ? 'danger' : 'warn' })),
      trusted: '',
    },
    registry: {
      comparisonSummary: conclusive ? 'Synthetic RDAP and WHOIS fields are equivalent' : 'Synthetic comparison unavailable',
      comparisonRows: conclusive ? [
        { label: 'Registrar', rdapValue: registry.registrar, whoisValue: registry.registrar, status: 'equivalent', rdapState: 'value', whoisState: 'value', rdapMatrixTone: 'equal', whoisMatrixTone: 'equal', assessment: 'Equivalent', tone: 'good' },
        { label: 'Created', rdapValue: registry.registeredAt, whoisValue: registry.registeredAt, status: 'equivalent', rdapState: 'value', whoisState: 'value', rdapMatrixTone: 'equal', whoisMatrixTone: 'equal', assessment: 'Equivalent', tone: 'good' },
        { label: 'Nameservers', rdapValue: dns.nameservers.join(', '), whoisValue: dns.nameservers.join(', '), status: 'equivalent', rdapState: 'value', whoisState: 'value', rdapMatrixTone: 'equal', whoisMatrixTone: 'equal', assessment: 'Equivalent', tone: 'good' },
      ] : [],
      comparisonHasConflicts: false,
      rdapError: conclusive ? '' : 'The synthetic registry fixture is inconclusive; no absence finding is inferred.',
      resultType: 'domain',
      rdapParsed: {
        domain: candidate.domain,
        unicodeDomain: null,
        handle: `SYNTHETIC-${candidate.id.toUpperCase()}`,
        registrar: registry.registrar === 'Not observed' ? null : registry.registrar,
        registrarIanaId: null,
        dnssec: 'Unsigned synthetic fixture',
        dsData: [],
        statuses: [registry.status],
        nameservers: [...dns.nameservers],
        nameserverDetails: [],
        variants: [],
        objectClassName: 'domain',
        language: null,
        conformance: ['rdap_level_0'],
        events: registry.registeredAt === 'Not observed' ? [] : [{ action: 'registration', date: registry.registeredAt }],
        lifecycle: { databaseUpdatedDateIso: observedAt },
        links: [],
        notices: [{ title: 'Synthetic fixture', descriptions: ['No registry request was performed.'] }],
        remarks: [],
        entitiesByRole: {},
      },
      rdapPartialDetail: '',
      rdapRows: [],
      whoisError: conclusive ? '' : 'The synthetic WHOIS fixture is inconclusive; no absence finding is inferred.',
      whoisParsed,
      whoisRows: conclusive ? [
        { label: 'Domain', value: whoisParsed.domainName! },
        { label: 'Registrar', value: registry.registrar },
        { label: 'Created', value: registry.registeredAt },
        { label: 'Nameservers', value: dns.nameservers.join(', ') || 'Not observed' },
      ] : [],
      whoisContactRoles: [],
      whoisTruncatedFields: [],
      registrationTrace: { registry: registrationState, whois: registrationState },
      insights: {
        version: 1,
        contactDisclosure: {
          registryRdap: {
            source: 'registry_rdap',
            state: conclusive ? 'redacted' : 'unavailable',
            detail: conclusive
              ? 'The synthetic publication explicitly marks the registrant fields as redacted.'
              : 'The synthetic source is inconclusive.',
          },
          whois: {
            source: 'whois',
            state: conclusive ? 'redacted' : 'unavailable',
            detail: conclusive
              ? 'The synthetic publication explicitly marks the registrant fields as redacted.'
              : 'The synthetic source is inconclusive.',
          },
          limitation: 'Synthetic disclosure states demonstrate interpretation only and do not describe a live registrant.',
        },
        lifecycle: {
          stage: conclusive ? 'registered' : 'unavailable',
          label: conclusive ? 'Registered' : 'Unavailable',
          rawStatuses: conclusive ? ['clientTransferProhibited'] : [],
          redemption: false,
          pendingDelete: false,
          pendingTransfer: false,
          hold: { client: false, server: false },
          locks: {
            client: conclusive,
            server: false,
            clientStatuses: conclusive ? ['clienttransferprohibited'] : [],
            serverStatuses: [],
          },
          acquisitionPath: conclusive
            ? ['Continue monitoring registry status and expiry.']
            : ['Repeat collection before interpreting lifecycle state.'],
          limitation: 'The fixed status does not promise deletion, release timing, eligibility, price, or acquisition success.',
        },
        reconciliation: {
          state: conclusive ? 'consistent' : 'partial',
          conflictCount: 0,
          equivalentCount: conclusive ? 4 : 0,
          sourceOnlyCount: 0,
          redactedCount: conclusive ? 2 : 0,
          unavailableCount: conclusive ? 0 : 2,
          summary: conclusive
            ? 'The comparable synthetic fields are normalised as equivalent.'
            : 'The synthetic comparison is partial because its registry sources are inconclusive.',
        },
        publications: [
          { source: 'registry_rdap', state: registrationState, observedAt: conclusive ? observedAt : null, conformance: conclusive ? ['rdap_level_0'] : [], redactionCount: conclusive ? 1 : 0, issueCount: conclusive ? 0 : 1, issues: conclusive ? [] : ['No usable synthetic publication was available.'] },
          { source: 'whois', state: registrationState, observedAt: null, conformance: [], redactionCount: 0, issueCount: conclusive ? 0 : 1, issues: conclusive ? [] : ['No usable synthetic publication was available.'] },
          { source: 'registrar_rdap', state: 'unavailable', observedAt: null, conformance: [], redactionCount: 0, issueCount: 1, issues: ['No registrar publication is included in this fixture.'] },
        ],
        rdapCapabilities: {
          registry: inspectRdapCapabilities(
            conclusive ? { conformance: ['rdap_level_0', 'redacted'] } : undefined,
            conclusive ? 'success' : 'unavailable',
          ),
          registrar: inspectRdapCapabilities(undefined, 'unavailable'),
        },
        abuseRouting: [],
      },
      registrar: { visible: false, label: '', endpoint: '', detail: '', stateDetail: '', error: false, success: false, parsed: {} },
    },
    dns: {
      status: conclusive ? 'Success' : 'Partial',
      complete: conclusive,
      rows: [
        { label: 'Nameservers', value: dns.nameservers.join(', ') || 'Not evaluated' },
        { label: 'Mail posture', value: dns.mail },
        ...(dns.soa ? [{ label: 'SOA', value: dns.soa }] : []),
        ...(conclusive ? [{ label: 'HTTPS service binding', value: 'Service priority 1 → owner · ALPN h2, h3 · port 443 · fixture only' }] : []),
        { label: 'Observed records', value: dns.nameservers.length ? `${dns.nameservers.length} nameserver${dns.nameservers.length === 1 ? '' : 's'}` : 'None evaluated' },
      ],
      failureDetail: conclusive ? '' : 'the synthetic DNS collection was not evaluated',
      truncated: false,
      delegation: conclusive ? {
        status: 'Success',
        complete: true,
        detail: 'The bounded synthetic delegation-health collection completed.',
        parentNameservers: dns.nameservers,
        registryNameservers: dns.nameservers,
        findings: [
          { id: 'parent_registry_ns', label: 'Recursive and registry nameservers', state: 'healthy', summary: 'Recursive observation and registry publication agree', detail: 'The fixed nameserver sets are equivalent.', remediation: '' },
          { id: 'authority_reachability', label: 'Direct nameserver reachability', state: 'healthy', summary: 'Selected nameservers answered direct NS and SOA queries', detail: 'Synthetic fixture only; no DNS query occurred.', remediation: '' },
        ],
        authorities: dns.nameservers.slice(0, 2).map((nameserver) => ({
          nameserver,
          state: 'success',
          addressSource: 'Registry glue',
          addresses: ['192.0.2.53'],
          nameservers: dns.nameservers,
          soaPrimary: dns.nameservers[0] || '',
        })),
        recordMatrix: [
          {
            type: 'A',
            state: 'aligned',
            observations: dns.nameservers.slice(0, 2).map((nameserver) => ({
              nameserver,
              state: 'success',
              values: ['192.0.2.80'],
              error: '',
              truncated: false,
              discarded: 0,
            })),
          },
          {
            type: 'MX',
            state: 'aligned',
            observations: dns.nameservers.slice(0, 2).map((nameserver) => ({
              nameserver,
              state: 'success',
              values: candidate.facts.hasMx === true ? ['10 mail.example.test'] : [],
              error: '',
              truncated: false,
              discarded: 0,
            })),
          },
        ],
        limitations: ['Synthetic delegation evidence demonstrates the layout only and is not a live DNS-health finding.'],
      } : null,
    },
    http: {
      status: candidate.facts.websiteComplete ? 'Success' : 'Partial',
      complete: candidate.facts.websiteComplete,
      rows: [
        { label: 'Observation', value: website.detail },
        ...http.httpRows,
        { label: 'Final origin', value: baseline?.httpFinalOrigin ?? 'Not retained' },
      ],
      crossOriginRedirect: false,
      httpsDowngrade: false,
      redirects: http.httpRedirects,
      attempts: http.httpAttempts,
      metadata: [],
      limitations: [
        'This is fixed demonstration evidence, not a live website observation.',
        'Full requested and final URLs and connection attempts are not retained in this fixture. A final origin does not recover a page path.',
      ],
    },
    securityTxt: {
      state: active ? 'present' : conclusive ? 'not_found' : 'skipped',
      detail: active ? 'A fixed disclosure-contact fixture was selected for this demonstration.' : conclusive ? 'The fixed fixture contains no published disclosure file.' : 'The disclosure-contact action was not represented for this inconclusive fixture.',
      endpoint: active ? `https://${candidate.domain}/.well-known/security.txt` : '',
      httpStatus: active ? '200' : conclusive ? '404' : '',
      observedAt: active ? observedAt : '',
      expiresAt: active ? '2026-12-31T00:00:00.000Z' : '',
      contacts: active ? [`mailto:security@${candidate.domain}`] : [],
      policies: active ? [`https://${candidate.domain}/security-policy`] : [],
      encryption: [],
      languages: active ? ['en'] : [],
      limitations: ['Fixed synthetic disclosure fixture; no request was performed and no testing is authorised.'],
    },
    structuredIdentity: {
      status: conclusive ? 'Success' : 'Partial',
      complete: conclusive,
      entities: active ? [{
        types: 'Organization, WebSite',
        name: `${SYNTHETIC_BRAND.name} account service`,
        declaredOrigin: `https://${candidate.domain}`,
        sameAsHosts: SYNTHETIC_BRAND.officialDomain,
      }] : [],
      limitations: ['Fixed publisher-declared JSON-LD fixture; it does not verify identity, ownership, control, safety, or maliciousness.'],
    },
    credentialSurface: {
      status: conclusive ? 'Success' : 'Partial',
      complete: conclusive,
      formCount: active ? 1 : 0,
      inputCount: active ? 3 : 0,
      classifiedCount: active ? 3 : 0,
      categories: { password: active ? 1 : 0, email: active ? 1 : 0, username: active ? 1 : 0, oneTimeCode: 0, payment: 0 },
      methods: { missing: 0, get: 0, post: active ? 1 : 0, dialog: 0, other: 0 },
      actions: { sameOrigin: candidate.facts.formAction === 'same_origin' ? 1 : 0, external: candidate.facts.formAction === 'external' ? 1 : 0, missing: 0, cleartext: 0, unclassified: 0 },
      limitations: ['Fixed semantic-input fixture; no field values or complete form destinations are retained.'],
    },
    securityPosture: {
      status: conclusive ? 'Success' : 'Partial',
      complete: conclusive,
      summary: {
        observed: postureFindings.filter((finding) => finding.state === 'observed').length,
        potentialExposure: postureFindings.filter((finding) => finding.state === 'potential_exposure').length,
        observedAbsence: postureFindings.filter((finding) => finding.state === 'observed_absence').length,
        unavailable: postureFindings.filter((finding) => finding.state === 'unavailable').length,
      },
      findings: postureFindings,
      limitations: ['Fixed derived findings for demonstration only; no active vulnerability test was performed.'],
    },
    technology: {
      status: conclusive ? 'Success' : 'Partial',
      complete: conclusive,
      findings: active ? [
        { id: 'synthetic-example-cms', name: 'Example CMS', category: 'content management', confidence: 'high', evidence: [{ source: 'Generator metadata', description: 'A fixed generator fixture identifies the example CMS.' }] },
        { id: 'synthetic-example-commerce', name: 'Example Commerce', category: 'commerce', confidence: 'medium', evidence: [{ source: 'Resource origin', description: 'A fixed resource-origin fixture resembles a commerce delivery service.' }] },
        { id: 'synthetic-example-edge', name: 'Example Edge', category: 'delivery platform', confidence: 'high', roles: ['observed_edge'], evidence: [{ source: 'HTTP server header', role: 'observed_edge', description: 'A fixed response-header fixture indicates the example edge service.' }] },
      ] : [],
      limitations: ['Fixed technology indicators for demonstration only; no additional request was performed.'],
      libraryAvailable: conclusive,
      libraryStatus: conclusive ? 'Success' : 'Partial',
      libraryComplete: conclusive,
      libraryCatalog: 'Synthetic catalogue fixture',
      libraries: active ? [
        {
          id: 'synthetic-example-library',
          name: 'Example UI Library',
          version: '1.2.3',
          detection: 'Script filename',
          advisoryCount: 1,
          severity: 'medium',
          identifiers: 'SYNTHETIC-ADVISORY-001',
          knownExploitedCount: 0,
          knownExploitedIdentifiers: '',
          weaknesses: 'Synthetic weakness class',
        },
      ] : [],
      libraryLimitations: ['Fixed synthetic component and advisory context for presentation only; it does not describe a live library or vulnerability.'],
    },
    network: {
      status: conclusive ? 'Success' : 'Unsupported',
      detail: conclusive ? 'A fixed reserved-address fixture demonstrates separately attributed network registration.' : 'No observed network fixture is represented for this inconclusive candidate.',
      address: conclusive ? fixtureAddress : '',
      addressSource: conclusive ? 'TLS connection fixture' : '',
      rdapEndpoint: conclusive ? `https://rdap.example.invalid/ip/${fixtureAddress}` : '',
      httpStatus: conclusive ? '200' : '',
      fetchedAt: conclusive ? observedAt : '',
      rows: conclusive ? [
        { label: 'Registered network', value: 'Documentation network (synthetic)' },
        { label: 'Country', value: 'ZZ' },
        { label: 'CIDR', value: '203.0.113.0/24' },
      ] : [],
      limitations: ['203.0.113.0/24 is reserved for documentation and does not identify a live host or network operator.'],
      provenance: 'This fixed reserved-address fixture demonstrates the network-context presentation only. It is not a public endpoint observation and does not identify hosting, ownership, control, intent, or maliciousness.',
    },
    tls: {
      status: candidate.facts.certificateObserved ? 'Success' : 'Partial',
      complete: candidate.facts.certificateObserved,
      rows: [
        { label: 'Observation', value: certificate.detail },
        { label: 'Hostname', value: candidate.domain },
        { label: 'Collection time', value: observedAt.slice(0, 10) },
      ],
      findings: [],
      leafCertificate: [],
      alternativeNames: candidate.provenance.hostnames.map((value) => ({ type: 'DNS', value })),
      alternativeNamesTruncated: false,
      chain: [],
      chainTruncated: false,
      validFrom: candidate.facts.certificateObserved ? '2026-06-01T00:00:00.000Z' : null,
      validTo: candidate.facts.certificateObserved ? '2026-10-01T00:00:00.000Z' : null,
      observedAt,
      validationDetails: [{ label: 'Source', value: certificate.source }],
      limitations: ['This is a fixed certificate fixture; certificate presence does not establish site activity or intent.'],
    },
  };
}
