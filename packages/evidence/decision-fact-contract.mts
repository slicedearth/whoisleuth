// Decision fact states, versions and limits, separate from the projection that
// builds the facts, so that a saved artefact can be checked on its own.

export const DECISION_FACT_VERSION = 1 as const;
export const MAX_DECISION_FACTS = 40;
export const MAX_DECISION_FACT_CONTRIBUTORS = 24;
export const MAX_DECISION_FACT_REFERENCES = 24;
export const MAX_DECISION_FACT_CONTRADICTIONS = 16;
export const MAX_DECISION_FACT_LIMITATIONS = 8;
export const MAX_DECISION_FACT_NEXT_ACTIONS = 6;
export const DECISION_FACT_PROJECTION_VERSION = 1 as const;
export const MAX_DECISION_FACT_PROJECTION_FACTS = 12;
export const MAX_DECISION_FACT_PROJECTION_SOURCES = 8;
export const MAX_DECISION_FACT_PROJECTION_REFERENCES = 12;
export const MAX_DECISION_FACT_PROJECTION_SOURCE_REFERENCES = 6;
export const MAX_DECISION_FACT_PROJECTION_SOURCE_LIMITATIONS = 4;
export const MAX_DECISION_FACT_PROJECTION_CONTRADICTIONS = 8;
export const MAX_DECISION_FACT_PROJECTION_LIMITATIONS = 8;
export const MAX_DECISION_FACT_PROJECTION_NEXT_ACTIONS = 4;
export const MAX_DECISION_FACT_PROJECTION_BYTES = 48 * 1024;

export type DecisionFactEvidenceState =
  | 'observed'
  | 'not_observed_in_bounded_evidence'
  | 'not_collected'
  | 'partial'
  | 'unsupported'
  | 'unavailable'
  | 'unknown';

export type DecisionFactFreshness = 'current' | 'stale' | 'unknown' | 'not_applicable';

export type DecisionFactConsistency = 'consistent' | 'contradictory' | 'unknown' | 'not_applicable';

export type DecisionFactProvenance = 'direct_observation' | 'provider_reported' | 'analyst_supplied' | 'derived';

export type DecisionFactCompleteness =
  | 'complete'
  | 'partial'
  | 'not_collected'
  | 'unsupported'
  | 'unavailable'
  | 'unknown';

export const DECISION_FACT_EVIDENCE_STATES = Object.freeze([
  'observed',
  'not_observed_in_bounded_evidence',
  'not_collected',
  'partial',
  'unsupported',
  'unavailable',
  'unknown',
] as const satisfies readonly DecisionFactEvidenceState[]);

export const DECISION_FACT_FRESHNESS_STATES = Object.freeze([
  'current',
  'stale',
  'unknown',
  'not_applicable',
] as const satisfies readonly DecisionFactFreshness[]);

export const DECISION_FACT_CONSISTENCY_STATES = Object.freeze([
  'consistent',
  'contradictory',
  'unknown',
  'not_applicable',
] as const satisfies readonly DecisionFactConsistency[]);

export const DECISION_FACT_PROVENANCE_STATES = Object.freeze([
  'direct_observation',
  'provider_reported',
  'analyst_supplied',
  'derived',
] as const satisfies readonly DecisionFactProvenance[]);

export function decisionFactCompleteness(
  state: DecisionFactEvidenceState,
): DecisionFactCompleteness {
  if (state === 'observed' || state === 'not_observed_in_bounded_evidence') return 'complete';
  if (state === 'partial') return 'partial';
  if (state === 'not_collected') return 'not_collected';
  if (state === 'unsupported') return 'unsupported';
  if (state === 'unavailable') return 'unavailable';
  return 'unknown';
}
