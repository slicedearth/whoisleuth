import {
  DECISION_FACT_PRESENTATION_DESCRIPTORS,
  buildDecisionFacts,
  type DecisionFact,
  type DecisionFactPresentationDescriptor,
} from '../../../../packages/evidence/decision-fact.mts';

export const LOOKUP_AT_A_GLANCE_VERSION = 1 as const;
export const MAX_LOOKUP_AT_A_GLANCE_DISPLAYED_ITEMS = 24;

export type LookupAtAGlanceGroupId = 'complete' | 'limited' | 'disagreements' | 'unresolved';
export type LookupAtAGlanceDestination = `#${string}`;

export type LookupAtAGlanceContributor = Readonly<{
  id: string;
  label: string;
  evidencePresentation: DecisionFactPresentationDescriptor;
  provenancePresentation: DecisionFactPresentationDescriptor;
  observedAt: string | null;
  references: readonly string[];
  limitations: readonly string[];
}>;

export type LookupAtAGlanceItem = Readonly<{
  factId: string;
  label: string;
  detail: string;
  destination: LookupAtAGlanceDestination;
  statePresentation: DecisionFactPresentationDescriptor;
  freshnessPresentation: DecisionFactPresentationDescriptor;
  contributors: readonly LookupAtAGlanceContributor[];
  references: readonly string[];
  contradictions: readonly string[];
  limitations: readonly string[];
}>;

export type LookupAtAGlanceAggregate = Readonly<{
  id: LookupAtAGlanceGroupId;
  count: number;
  contributingFactIds: readonly string[];
  displayedItems: readonly LookupAtAGlanceItem[];
  omittedCount: number;
  presentation: DecisionFactPresentationDescriptor;
  emptyMessage: string;
  destination: LookupAtAGlanceDestination;
}>;

export type LookupAtAGlanceModel = Readonly<{
  version: typeof LOOKUP_AT_A_GLANCE_VERSION;
  groups: readonly LookupAtAGlanceAggregate[];
  items: readonly LookupAtAGlanceItem[];
}>;

type AggregateSpec = Readonly<{
  id: LookupAtAGlanceGroupId;
  matches: (fact: DecisionFact) => boolean;
  label: (count: number) => string;
  explanation: string;
  assistiveText: (count: number) => string;
  presentation: DecisionFactPresentationDescriptor;
  emptyMessage: string;
  destination: LookupAtAGlanceDestination;
  coverageDestination: boolean;
}>;

const SAFE_FRAGMENT = /^#[a-z0-9](?:[a-z0-9._:-]{0,159})$/u;
const SOURCE_QUALITY_DESTINATION = '#source-quality' as const;
const EVIDENCE_PREFIX = 'lookup-evidence:';
const DECISION_PREFIX = 'lookup-decision:';
const INSPECTION_DESTINATION_REFERENCE = 'inspection-destination:';

const AGGREGATE_SPECS: readonly AggregateSpec[] = Object.freeze([
  Object.freeze({
    id: 'complete',
    matches: (fact: DecisionFact) => fact.id.startsWith(EVIDENCE_PREFIX)
      && fact.evidenceState === 'observed',
    label: (count: number) => `complete check${count === 1 ? '' : 's'}`,
    explanation: 'These checks returned usable evidence.',
    assistiveText: (count: number) => `${count} complete check${count === 1 ? '' : 's'}. Usable evidence is available.`,
    presentation: DECISION_FACT_PRESENTATION_DESCRIPTORS.evidenceState.observed,
    emptyMessage: 'No evidence check returned an observed usable result.',
    destination: SOURCE_QUALITY_DESTINATION,
    coverageDestination: true,
  }),
  Object.freeze({
    id: 'limited',
    matches: (fact: DecisionFact) => fact.id.startsWith(EVIDENCE_PREFIX)
      && (fact.evidenceState === 'partial'
        || fact.evidenceState === 'unavailable'
        || fact.evidenceState === 'unknown'),
    label: (count: number) => `limited check${count === 1 ? '' : 's'}`,
    explanation: 'These checks returned partial results or no usable answer. See Source quality for skipped and unsupported checks.',
    assistiveText: (count: number) => `${count} limited check${count === 1 ? '' : 's'}. Some evidence is missing or incomplete.`,
    presentation: DECISION_FACT_PRESENTATION_DESCRIPTORS.evidenceState.partial,
    emptyMessage: 'No evidence check is currently partial, unavailable, or unknown.',
    destination: SOURCE_QUALITY_DESTINATION,
    coverageDestination: true,
  }),
  Object.freeze({
    id: 'disagreements',
    matches: (fact: DecisionFact) => fact.id.startsWith(DECISION_PREFIX)
      && fact.consistency === 'contradictory',
    label: (count: number) => `disagreement${count === 1 ? '' : 's'}`,
    explanation: 'The sources report different values. Compare their scope and dates.',
    assistiveText: (count: number) => `${count} disagreement${count === 1 ? '' : 's'}. Sources report different values.`,
    presentation: DECISION_FACT_PRESENTATION_DESCRIPTORS.consistency.contradictory,
    emptyMessage: 'No retained source comparison currently reports a disagreement.',
    destination: SOURCE_QUALITY_DESTINATION,
    coverageDestination: false,
  }),
  Object.freeze({
    id: 'unresolved',
    matches: (fact: DecisionFact) => fact.id.startsWith(DECISION_PREFIX)
      && fact.consistency === 'unknown',
    label: (count: number) => `unresolved item${count === 1 ? '' : 's'}`,
    explanation: 'These comparisons need more evidence.',
    assistiveText: (count: number) => `${count} unresolved item${count === 1 ? '' : 's'}. More evidence is needed.`,
    presentation: DECISION_FACT_PRESENTATION_DESCRIPTORS.consistency.unknown,
    emptyMessage: 'No retained comparison is currently marked incomplete or indeterminate.',
    destination: SOURCE_QUALITY_DESTINATION,
    coverageDestination: false,
  }),
]);

function isSafeFragment(value: string): value is LookupAtAGlanceDestination {
  return SAFE_FRAGMENT.test(value);
}

function factDestination(fact: DecisionFact): LookupAtAGlanceDestination {
  const inspectionReference = fact.references.find((reference) => (
    reference.startsWith(INSPECTION_DESTINATION_REFERENCE)
      && isSafeFragment(reference.slice(INSPECTION_DESTINATION_REFERENCE.length))
  ));
  if (inspectionReference) {
    return inspectionReference.slice(INSPECTION_DESTINATION_REFERENCE.length) as LookupAtAGlanceDestination;
  }
  const reference = fact.references.find(isSafeFragment);
  if (reference) return reference;
  const action = fact.nextActions.find((candidate) => isSafeFragment(candidate.href));
  return action?.href ?? SOURCE_QUALITY_DESTINATION;
}

function contributorProjection(
  fact: DecisionFact,
): readonly LookupAtAGlanceContributor[] {
  return Object.freeze(fact.contributors.map((contributor) => Object.freeze({
    id: contributor.id,
    label: contributor.label,
    evidencePresentation: DECISION_FACT_PRESENTATION_DESCRIPTORS.evidenceState[contributor.evidenceState],
    provenancePresentation: DECISION_FACT_PRESENTATION_DESCRIPTORS.provenance[contributor.provenance],
    observedAt: contributor.observedAt,
    references: Object.freeze([...contributor.references]),
    limitations: Object.freeze([...contributor.limitations]),
  })));
}

function itemProjection(
  fact: DecisionFact,
): LookupAtAGlanceItem {
  const contributors = contributorProjection(fact);
  const attributedLimitations = new Set(contributors.flatMap((contributor) => contributor.limitations));
  const limitations = Object.freeze(
    fact.limitations.filter((limitation) => !attributedLimitations.has(limitation)),
  );
  const isEvidenceFact = fact.id.startsWith(EVIDENCE_PREFIX);
  return Object.freeze({
    factId: fact.id,
    label: isEvidenceFact && contributors.length === 1
      ? contributors[0]!.label
      : fact.question,
    detail: fact.conclusion,
    destination: factDestination(fact),
    statePresentation: isEvidenceFact
      ? DECISION_FACT_PRESENTATION_DESCRIPTORS.evidenceState[fact.evidenceState]
      : DECISION_FACT_PRESENTATION_DESCRIPTORS.consistency[fact.consistency],
    freshnessPresentation: DECISION_FACT_PRESENTATION_DESCRIPTORS.freshness[fact.freshness],
    contributors,
    references: Object.freeze([...fact.references]),
    contradictions: Object.freeze([...fact.contradictions]),
    limitations,
  });
}

function aggregateDestination(
  facts: readonly DecisionFact[],
  spec: AggregateSpec,
): LookupAtAGlanceDestination {
  if (spec.coverageDestination) return spec.destination;
  const destinations = new Set(facts.map(factDestination));
  return destinations.size === 1
    ? destinations.values().next().value ?? spec.destination
    : spec.destination;
}

function aggregatePresentation(
  spec: AggregateSpec,
  count: number,
): DecisionFactPresentationDescriptor {
  return Object.freeze({
    label: spec.label(count),
    explanation: spec.explanation,
    tone: spec.presentation.tone,
    icon: spec.presentation.icon,
    assistiveText: spec.assistiveText(count),
  });
}

function aggregate(
  facts: readonly DecisionFact[],
  spec: AggregateSpec,
  items: ReadonlyMap<string, LookupAtAGlanceItem>,
): LookupAtAGlanceAggregate {
  const matches = facts.filter(spec.matches);
  const contributingFactIds = Object.freeze(matches.map((fact) => fact.id));
  const displayedItems = Object.freeze(matches
    .slice(0, MAX_LOOKUP_AT_A_GLANCE_DISPLAYED_ITEMS)
    .map((fact) => {
      const item = items.get(fact.id)!;
      return spec.coverageDestination
        ? Object.freeze({ ...item, destination: SOURCE_QUALITY_DESTINATION })
        : item;
    }));
  const count = contributingFactIds.length;
  const omittedCount = count - displayedItems.length;
  if (count !== displayedItems.length + omittedCount) {
    throw new RangeError('Lookup At-a-glance aggregate count did not reconcile.');
  }
  return Object.freeze({
    id: spec.id,
    count,
    contributingFactIds,
    displayedItems,
    omittedCount,
    presentation: aggregatePresentation(spec, count),
    emptyMessage: spec.emptyMessage,
    destination: aggregateDestination(matches, spec),
  });
}

export function buildLookupAtAGlanceModel(
  facts: readonly DecisionFact[],
): LookupAtAGlanceModel {
  const canonicalFacts = buildDecisionFacts(facts);
  const items = Object.freeze(canonicalFacts.map(itemProjection));
  const itemsById = new Map(items.map((item) => [item.factId, item]));
  return Object.freeze({
    version: LOOKUP_AT_A_GLANCE_VERSION,
    groups: Object.freeze(AGGREGATE_SPECS.map((spec) => aggregate(canonicalFacts, spec, itemsById))),
    items,
  });
}
