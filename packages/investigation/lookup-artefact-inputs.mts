export const LOOKUP_GUIDANCE_TASKS = Object.freeze([
  'general',
  'acquisition',
  'brand',
  'incident',
  'owned',
] as const);
export type LookupTaskView = typeof LOOKUP_GUIDANCE_TASKS[number];

export type AcquisitionReviewState = 'authoritative' | 'observed' | 'review' | 'unavailable';

export type AcquisitionReviewItem = Readonly<{
  id: 'availability' | 'contacts' | 'lifecycle' | 'mail' | 'nameservers' | 'operations' | 'policy_eligibility' | 'policy_lifecycle' | 'policy_transfer' | 'tls' | 'transfer' | 'web';
  label: string;
  state: AcquisitionReviewState;
  detail: string;
  provenance: string;
}>;

export type AcquisitionDueDiligence = Readonly<{
  version: 2;
  label: string;
  state: 'incomplete' | 'registered' | 'review_transition' | 'sale_signal' | 'unregistered_observation';
  items: readonly AcquisitionReviewItem[];
  transitionDependencies: readonly AcquisitionReviewItem[];
  policyChecks: readonly AcquisitionReviewItem[];
  nextSteps: readonly string[];
  limitations: readonly string[];
}>;

export type EvidenceCoverageCategory = 'analysis' | 'external' | 'network' | 'registry' | 'web';
export type EvidenceCoverageState =
  | 'complete'
  | 'not_found'
  | 'partial'
  | 'skipped'
  | 'unavailable'
  | 'unknown'
  | 'unsupported';

export type EvidenceCoverageInput = Readonly<{
  id: string;
  label: string;
  category: EvidenceCoverageCategory;
  status?: unknown;
  complete?: unknown;
  truncated?: unknown;
  limitations?: unknown;
}>;

export type EvidenceCoverageEntry = Readonly<{
  id: string;
  label: string;
  category: EvidenceCoverageCategory;
  state: EvidenceCoverageState;
  statusLabel: string;
  truncated: boolean;
  limitations: readonly string[];
  manualReviewSuggested: boolean;
}>;

export type EvidenceCoverageLedger = Readonly<{
  version: 1;
  entries: readonly EvidenceCoverageEntry[];
  counts: Readonly<Record<EvidenceCoverageState, number>>;
  completeCount: number;
  limitedCount: number;
}>;

export type LookupDecisionState = 'conflict' | 'uncertain';
export type LookupDecisionImportance = 'high' | 'medium' | 'low';

export type LookupTaskGuidance = Readonly<{
  task: LookupTaskView;
  label: string;
  summary: string;
  questions: readonly string[];
  prioritySections: readonly string[];
}>;

export type LookupDecisionEntry = Readonly<{
  id: string;
  state: LookupDecisionState;
  importance: LookupDecisionImportance;
  title: string;
  detail: string;
  sources: readonly string[];
  href: `#${string}`;
}>;

export type LookupNextAction = Readonly<{
  id: string;
  label: string;
  reason: string;
  expectedOutcome: string;
  href: `#${string}`;
  priority: LookupDecisionImportance;
}>;

export type LookupDecisionSupport = Readonly<{
  version: 1;
  guidance: LookupTaskGuidance;
  entries: readonly LookupDecisionEntry[];
  actions: readonly LookupNextAction[];
  counts: Readonly<{ conflicts: number; uncertainties: number }>;
  /** View-only omissions; counts above reconcile with the retained entries. */
  omittedCounts?: Readonly<{ conflicts: number; uncertainties: number }>;
}>;

export type LookupFreshnessPolicy = Readonly<{
  version: 1;
  id: 'task-default' | 'analyst-custom';
  task: LookupTaskView;
  thresholdsDays: Readonly<{ registration: number; network: number; web: number }>;
}>;

export type LookupEvidenceQualityEntry = Readonly<{
  id: string;
  label: string;
  category: string;
  endpointClass: string;
  description: string;
  state: EvidenceCoverageState;
  statusLabel: string;
  truncated: boolean;
  observedAt: string | null;
  ageDays: number | null;
  durationMs: number | null;
  timingOutcome: 'fulfilled' | 'rejected' | null;
  refreshAvailable: boolean;
  requestDisclosure: string | null;
  limitations: readonly string[];
  supports: readonly string[];
}>;

export type LookupEvidenceQualityMatrix = Readonly<{
  version: 1;
  observedAt: string | null;
  totalMs: number | null;
  entries: readonly LookupEvidenceQualityEntry[];
  completeCount: number;
  limitedCount: number;
  stale: boolean;
  ageDays: number | null;
  freshnessPolicy: LookupFreshnessPolicy;
}>;
