import type {
  CaseActionRecord,
  CaseAssertionRecord,
  CaseDecisionRecord,
  CaseEvidencePin,
  CaseClosureHistory,
  CaseManualTrailEvent,
  CaseObservedEffectHistory,
  CaseSightingRecord,
} from './case-response-model.mts';
import type { CaseActionTransitionEvent, CaseObservedEffectReview, CaseClosureRecord } from './case-response-records.mts';
import { ANALYST_REVIEW_REASONS } from '../analysis/analyst-taxonomy.mts';
import type { WebCollectionQuality } from '../evidence/collection-quality.mts';
import type { LookupCollectionReceipt } from '../evidence/lookup-collection-receipt.mts';
import type { CaseCheckpointCollectionReceipt } from './case-checkpoint-receipts.mts';
import {
  CASE_IMPORT_VERSIONS,
  CASE_SCHEMA_VERSION,
  PUBLIC_CASE_SCHEMA_VERSION,
  MAX_CASE_BRAND_PROFILE_ID_CANDIDATES,
  MAX_CASE_BRAND_PROFILE_IDS,
  MAX_CASE_IMPORT_BYTES,
  MAX_CASE_STORE_BYTES,
  MAX_CASES,
  MAX_DOMAIN_LENGTH,
  MAX_EVIDENCE_CHANGES,
  MAX_EVIDENCE_DETAIL_LENGTH,
  MAX_EVIDENCE_FACTORS,
  MAX_EVIDENCE_MUTATIONS,
  MAX_EVIDENCE_NAMESERVERS,
  MAX_EVIDENCE_SNAPSHOTS_PER_CASE,
  MAX_EVIDENCE_STRING_LENGTH,
  MAX_EVIDENCE_TITLE_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_NOTES_PER_CASE,
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_CASE,
} from '../contracts/case-portability.mts';
import type { CaseInvestigationBranch } from './case-investigation-branch-model.mts';
import type { CaseAttachment } from './case-attachment-model.mts';
import type { CaseEvidenceLink } from './case-evidence-links.mts';
import type { CaseAnalystContext } from './case-analyst-context.mts';
import type { CaseWorkflowMetadata, CaseTypeId } from './case-workflow-metadata.mts';
import {
  CASE_DISPOSITIONS,
  CASE_STATUSES,
  DEFAULT_DISPOSITION,
  DEFAULT_STATUS,
  type CaseDisposition,
  type CaseDispositionOption,
  type CaseStatus,
  type CaseStatusOption,
} from './case-record-decisions.mts';

export {
  CASE_IMPORT_VERSIONS,
  CASE_SCHEMA_VERSION,
  PUBLIC_CASE_SCHEMA_VERSION,
  MAX_CASE_BRAND_PROFILE_ID_CANDIDATES,
  MAX_CASE_BRAND_PROFILE_IDS,
  MAX_CASE_IMPORT_BYTES,
  MAX_CASE_STORE_BYTES,
  MAX_CASES,
  MAX_DOMAIN_LENGTH,
  MAX_EVIDENCE_CHANGES,
  MAX_EVIDENCE_DETAIL_LENGTH,
  MAX_EVIDENCE_FACTORS,
  MAX_EVIDENCE_MUTATIONS,
  MAX_EVIDENCE_NAMESERVERS,
  MAX_EVIDENCE_SNAPSHOTS_PER_CASE,
  MAX_EVIDENCE_STRING_LENGTH,
  MAX_EVIDENCE_TITLE_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_NOTES_PER_CASE,
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_CASE,
};

export {
  CASE_DISPOSITIONS,
  CASE_STATUSES,
  DEFAULT_DISPOSITION,
  DEFAULT_STATUS,
};
export type {
  CaseDisposition,
  CaseDispositionOption,
  CaseStatus,
  CaseStatusOption,
};

export const CASE_REVIEW_REASONS: Array<{ value: string; label: string }> = ANALYST_REVIEW_REASONS.map((item) => ({ ...item }));

export const CASE_SOURCES = Object.freeze([
  { value: 'lookup', label: 'Lookup' },
  { value: 'bulk', label: 'Bulk' },
  { value: 'monitor', label: 'Monitor' },
  { value: 'manual', label: 'Manual' },
  { value: 'unknown', label: 'Unknown' },
] as const);
export type CaseSource = typeof CASE_SOURCES[number]['value'];

export const EVIDENCE_SOURCES = Object.freeze(['lookup', 'bulk', 'monitor', 'import', 'unknown'] as const);
export const DEFAULT_SOURCE = 'unknown' satisfies CaseSource;

export type CaseNote = { id: string; body: string; createdAt: string };
export type EvidenceFactor = { label: string; points: number };
export type CaseEvidenceSnapshot = {
  id: string;
  fingerprint: string;
  factorOrder?: 'code-unit-v1';
  firstCapturedAt: string;
  capturedAt: string;
  source: string;
  inputHostname: string | null;
  observationHostname?: string | null;
  webObservationMode?: 'selected_url';
  scanDepth: string;
  webCollectionQuality?: WebCollectionQuality;
  collectionReceipt?: LookupCollectionReceipt;
  availability: string | null;
  confidence: string | null;
  riskModelVersion: number | null;
  riskScore: number | null;
  opportunityModelVersion?: number | null;
  opportunityScore: number | null;
  riskFactors: EvidenceFactor[];
  opportunityFactors: EvidenceFactor[];
  registrar: string | null;
  createdDate: string | null;
  expiryDate: string | null;
  nameservers: string[];
  hasMx: boolean | null;
  hasSpf: boolean | null;
  hasDmarc: boolean | null;
  activityStatus: string | null;
  websiteProbeDetail: string | null;
  pageTitle: string | null;
  httpSummaryVersion: number | null;
  httpEvidenceStatus: string | null;
  httpFinalOrigin: string | null;
  httpResponseStatus: number | null;
  httpTransportSecurity: string | null;
  httpRedirectCount: number | null;
  httpCrossOriginRedirect: boolean | null;
  httpHttpsDowngrade: boolean | null;
  httpContentType: string | null;
  httpSecurityHeaders: string[] | null;
  faviconMatch: boolean | null;
  faviconNearMatch: boolean | null;
  reusesOfficialAssets: boolean | null;
  hasPasswordField: boolean | null;
  hasExternalFormAction: boolean | null;
  hasExternalPasswordForm?: boolean | null;
  phishingLanguageMatch: string | null;
  privacyProtected?: boolean | null;
  idnReferenceMatch?: boolean | null;
  pageBaselineMatch?: boolean | null;
  hasActiveBrandProfile?: boolean | null;
  profileContextState?: 'loading' | 'ready' | 'unavailable' | null;
  profileContextLimitation?: string | null;
  mutationTypes: string[];
};

export type CaseEvidenceMaterial = Omit<
  CaseEvidenceSnapshot,
  'id' | 'fingerprint' | 'factorOrder' | 'firstCapturedAt' | 'capturedAt' | 'source'
>;

export type CaseRecord = {
  id: string;
  domain: string;
  title?: string;
  status: CaseStatus;
  disposition: CaseDisposition;
  reviewReasonCode?: string | null;
  brandProfileIds: string[];
  tags: string[];
  workflowMetadata?: CaseWorkflowMetadata;
  notes: CaseNote[];
  source: CaseSource;
  evidenceHistory: CaseEvidenceSnapshot[];
  evidencePins: CaseEvidencePin[];
  checkpointCollectionReceipts?: CaseCheckpointCollectionReceipt[];
  evidenceLinks?: CaseEvidenceLink[];
  decisions: CaseDecisionRecord[];
  actions: CaseActionRecord[];
  assertions: CaseAssertionRecord[];
  manualTrail: CaseManualTrailEvent[];
  sightings: CaseSightingRecord[];
  observedEffects: CaseObservedEffectHistory;
  closures: CaseClosureHistory;
  branches?: CaseInvestigationBranch[];
  attachments?: CaseAttachment[];
  /** Analyst-selected context, such as a selected list's rank; never domain evidence. */
  analystContext?: CaseAnalystContext[];
  createdAt: string;
  updatedAt: string;
};

export type CaseStore = { version: typeof CASE_SCHEMA_VERSION; cases: CaseRecord[] };
export type CaseInput = {
  domain: unknown;
  title?: unknown;
  status?: unknown;
  disposition?: unknown;
  reviewReasonCode?: unknown;
  brandProfileIds?: unknown;
  source?: unknown;
  tags?: unknown;
  caseTypes?: unknown;
  incidentTarget?: unknown;
  incidentTargetResolution?: unknown;
  investigationContext?: unknown;
  evidence?: unknown;
  evidencePin?: unknown;
  evidencePins?: unknown;
  checkpointCollectionReceipts?: unknown;
  evidenceLink?: unknown;
  evidenceLinkWithdrawal?: unknown;
  decision?: unknown;
  action?: unknown;
  actionUpdate?: unknown;
  assertion?: unknown;
  assertionUpdate?: unknown;
  trailEvent?: unknown;
  sighting?: unknown;
  observedEffectReview?: unknown;
  closure?: unknown;
  branch?: unknown;
  branchUpdate?: unknown;
  note?: unknown;
  /** Record the rank a selected popularity list gives the Case domain: { rank, listSha256 }. */
  popularityRank?: unknown;
};
type CaseEditExpectations = {
  expectedTitle?: string;
  expectedStatus?: CaseStatus;
  expectedDisposition?: CaseDisposition;
  expectedReviewReasonCode?: string | null;
  expectedTags?: readonly string[];
  expectedResponseContext?: string;
  expectedCaseTypes?: readonly CaseTypeId[];
};
export type CasePatch = Omit<Partial<CaseInput>, 'domain'> & CaseEditExpectations & {
  /** Recheck open-only selections against the current record at write time. */
  requireOpenCase?: true;
  /** Let bundled evidence refresh without replacing a retained rank when all list slots are occupied. */
  omitPopularityRankAtCapacity?: true;
};

/** Application-authored response values, distinct from hostile import admission.
 * Runtime operations still validate relationships, limits and lifecycle policy. */
type AuthoredFields<T> = Partial<Omit<T, 'id' | 'createdAt' | 'updatedAt'>>;
type ActionMetadata = Pick<CaseActionRecord,
  'type' | 'recipient' | 'contactSource' | 'routeObservedAt' | 'routeReviewAfter'
  | 'contactLimitations' | 'routeGuidance' | 'dueAt' | 'followUpAt' | 'originActionId' | 'amendment' | 'correction' | 'responseObjects'>;
export type CaseResponseMutation = CaseEditExpectations & {
  title?: string;
  status?: CaseStatus;
  disposition?: CaseDisposition;
  reviewReasonCode?: string | null;
  tags?: string[];
  caseTypes?: CaseTypeId[];
  incidentTarget?: string;
  incidentTargetResolution?: string;
  investigationContext?: { objective: string; incidentUrl: string; retainExactUrl: boolean };
  note?: string;
  evidencePin?: AuthoredFields<CaseEvidencePin>;
  evidencePins?: AuthoredFields<CaseEvidencePin>[];
  evidenceLink?: Omit<CaseEvidenceLink, 'id' | 'createdAt' | 'withdrawal'>;
  evidenceLinkWithdrawal?: { id: string; reason: string };
  decision?: AuthoredFields<CaseDecisionRecord>;
  action?: Partial<ActionMetadata>;
  actionUpdate?: Partial<ActionMetadata> & { id: string; transition?: AuthoredFields<CaseActionTransitionEvent> };
  assertion?: AuthoredFields<CaseAssertionRecord>;
  assertionUpdate?: AuthoredFields<CaseAssertionRecord> & { id: string; expectedUpdatedAt?: string };
  trailEvent?: AuthoredFields<CaseManualTrailEvent>;
  sighting?: AuthoredFields<CaseSightingRecord>;
  observedEffectReview?: Omit<CaseObservedEffectReview, 'id' | 'createdAt'>;
  closure?: Omit<CaseClosureRecord, 'id' | 'createdAt'>;
  branch?: AuthoredFields<CaseInvestigationBranch>;
  branchUpdate?: AuthoredFields<CaseInvestigationBranch> & { id: string };
};
export type SnapshotOptions = {
  source?: string;
  fallback?: string | null;
  sourceVersion?: number | null;
  caseDomain?: string | null;
};
export type EvidenceChange = { field: string; label: string; before: unknown; after: unknown; tone: string };
export type CompareFieldSpec = {
  field: keyof CaseEvidenceMaterial;
  scope: 'registration' | 'hostname' | 'web' | 'page';
  label: string;
  type: string;
  depthGate?: 'both-deep' | 'comparable';
  modelGate?: 'opportunity' | 'risk';
  direction?: 'risk';
  emptyGuard?: boolean;
};
