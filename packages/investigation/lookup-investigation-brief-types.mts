// The shape of a saved investigation brief, for readers that never build one.

import type { LOOKUP_INVESTIGATION_BRIEF_SCHEMA, LOOKUP_INVESTIGATION_BRIEF_VERSION } from '../contracts/investigation-portability.mts';
import type { LookupEvidenceQualityMatrix, LookupTaskView } from './lookup-artefact-inputs.mts';
import type { DecisionFactProjectionSet } from '../evidence/decision-fact-types.mts';

export type LookupInvestigationBrief = Readonly<{
  schema: typeof LOOKUP_INVESTIGATION_BRIEF_SCHEMA;
  schemaVersion: typeof LOOKUP_INVESTIGATION_BRIEF_VERSION;
  generatedAt: string;
  target: string;
  targetType: string;
  task: LookupTaskView;
  taskLabel: string;
  question: string;
  summary: string;
  observation: Readonly<{
    observedAt: string | null;
    evidenceAgeDays: number | null;
    completeSources: number;
    limitedSources: number;
    freshnessPolicy: LookupEvidenceQualityMatrix['freshnessPolicy'];
  }>;
  decisionFacts: DecisionFactProjectionSet;
  relationships: Readonly<{
    nodes: number;
    edges: number;
    truncated: boolean;
    kinds: readonly string[];
  }>;
  limitations: readonly string[];
}>;
