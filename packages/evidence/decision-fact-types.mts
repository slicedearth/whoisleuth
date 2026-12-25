// The shape of projected decision facts, for readers that never build them.

import type {
  DECISION_FACT_PROJECTION_VERSION, DECISION_FACT_VERSION, DecisionFactCompleteness, DecisionFactConsistency,
  DecisionFactEvidenceState, DecisionFactFreshness, DecisionFactProvenance,
} from './decision-fact-contract.mts';

export type DecisionFactImportance = 'high' | 'medium' | 'low';

export type DecisionFactContributor = Readonly<{
  id: string;
  label: string;
  provenance: DecisionFactProvenance;
  evidenceState: DecisionFactEvidenceState;
  references: readonly string[];
  observedAt: string | null;
  limitations: readonly string[];
}>;

export type DecisionFactNextAction = Readonly<{
  id: string;
  label: string;
  reason: string;
  expectedOutcome: string;
  href: `#${string}`;
  importance: DecisionFactImportance;
}>;

export type DecisionFact = Readonly<{
  version: typeof DECISION_FACT_VERSION;
  id: string;
  question: string;
  conclusion: string;
  importance: DecisionFactImportance;
  evidenceState: DecisionFactEvidenceState;
  freshness: DecisionFactFreshness;
  consistency: DecisionFactConsistency;
  contributors: readonly DecisionFactContributor[];
  contributorCount: number;
  references: readonly string[];
  contradictions: readonly string[];
  limitations: readonly string[];
  nextActions: readonly DecisionFactNextAction[];
}>;

export type DecisionFactProjectionCollection<Value> = Readonly<{
  total: number;
  displayed: number;
  omitted: number;
  items: readonly Value[];
}>;

export type DecisionFactSourceProjection = Readonly<{
  id: string;
  label: string;
  provenance: DecisionFactProvenance;
  evidenceState: DecisionFactEvidenceState;
  observedAt: string | null;
  references: DecisionFactProjectionCollection<string>;
  limitations: DecisionFactProjectionCollection<string>;
}>;

export type DecisionFactProjection = Readonly<{
  version: typeof DECISION_FACT_VERSION;
  id: string;
  question: string;
  conclusion: string;
  importance: DecisionFactImportance;
  evidenceState: DecisionFactEvidenceState;
  completeness: DecisionFactCompleteness;
  freshness: DecisionFactFreshness;
  consistency: DecisionFactConsistency;
  dependencies: DecisionFactProjectionCollection<string>;
  sourceReferences: DecisionFactProjectionCollection<string>;
  sources: DecisionFactProjectionCollection<DecisionFactSourceProjection>;
  contradictions: DecisionFactProjectionCollection<string>;
  limitations: DecisionFactProjectionCollection<string>;
  safeNextActions: DecisionFactProjectionCollection<DecisionFactNextAction>;
}>;

export type DecisionFactProjectionSet = Readonly<{
  version: typeof DECISION_FACT_PROJECTION_VERSION;
  total: number;
  displayed: number;
  omitted: number;
  contradictory: number;
  unresolved: number;
  facts: readonly DecisionFactProjection[];
}>;
