import { CliUsageError } from './errors.mts';
import { projectLookupComparison } from './lookup-diff.mts';
import { parseSavedLookupDocument, type SavedLookupDocument, type UnknownRecord } from './saved-lookup.mts';
import { compareObservationContexts } from '../packages/comparison/capture-context.mts';
import { bulkComparisonFieldCanReconcile } from '../packages/investigation/bulk-domain-comparison.mts';
import { safeTerminalValue } from './formatters/terminal-shared.mts';

const CLI_LOOKUP_RECONCILIATION_SCHEMA = 'whoisleuth.cli.lookup-reconciliation';
const CLI_LOOKUP_RECONCILIATION_VERSION = 1;
const MAX_LOOKUP_RECONCILIATION_INPUT_BYTES = 32 * 1024 * 1024;

type ObservationContext = Readonly<{
  generatedAt: string;
  mode: 'deep' | 'fast';
  observerLabel: string | null;
  vantageLabel: string | null;
}>;

type ReconciledValue = Readonly<{
  observation: number;
  value: string;
  sourceState: string;
  comparable: boolean;
}>;

type ReconciliationField = Readonly<{
  id: string;
  category: string;
  label: string;
  source: string;
  state: 'agreement' | 'disagreement' | 'non_comparable';
  method: string;
  values: readonly ReconciledValue[];
  limitations: readonly string[];
}>;

type CliLookupReconciliationDocument = Readonly<{
  schema: typeof CLI_LOOKUP_RECONCILIATION_SCHEMA;
  version: typeof CLI_LOOKUP_RECONCILIATION_VERSION;
  generatedAt: string;
  domain: string;
  independence: Readonly<{
    state: 'verified_distinct_labels' | 'unverified';
    reason: string;
  }>;
  observations: readonly ObservationContext[];
  fields: readonly ReconciliationField[];
  summary: Readonly<{
    observationCount: number;
    agreement: number;
    disagreement: number;
    nonComparable: number;
  }>;
  privacy: Readonly<{
    filenamesRetained: 0;
    rawRegistryPayloadsCopied: 0;
  }>;
  limitations: readonly string[];
}>;

function object(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as UnknownRecord : {};
}

function label(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/[\u0000-\u001f\u007f]+/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, 80);
  return normalized || null;
}

function observationContext(document: SavedLookupDocument): ObservationContext {
  const context = object(document.collectionContext);
  return {
    generatedAt: document.generatedAt,
    mode: document.mode,
    observerLabel: label(context.observerLabel),
    vantageLabel: label(context.vantageLabel),
  };
}

function buildCliLookupReconciliation(
  inputs: readonly string[],
  generatedAt = new Date().toISOString(),
): CliLookupReconciliationDocument {
  if (inputs.length < 2 || inputs.length > 5) throw new CliUsageError('Lookup reconciliation requires from 2 to 5 observations.');
  const documents = inputs.map((input, index) => parseSavedLookupDocument(input, {
    label: `Lookup reconciliation observation ${index + 1}`,
  }));
  const domain = documents[0]?.registrableDomain;
  if (!domain || documents.some((candidate) => candidate.registrableDomain !== domain)) {
    throw new CliUsageError('Lookup reconciliation requires observations for one domain.');
  }

  const projections = documents.map(projectLookupComparison);
  const fields = projections[0]!.comparison.fields.map((first, fieldIndex) => {
    const observations = projections.map((item) => item.comparison.fields[fieldIndex]!);
    const cohorts = new Map<string, number[]>();
    for (const [index, field] of observations.entries()) {
      if (!bulkComparisonFieldCanReconcile(field)) continue;
      const item = projections[index]!;
      const scoped = field.scope === 'hostname' || field.scope === 'page';
      if (scoped && (!item.hostname || (field.scope === 'page' && item.selectedPage))) continue;
      const key = scoped ? item.hostname! : field.scope === 'registration' ? field.source : domain;
      const cohort = cohorts.get(key) ?? [];
      cohort.push(index);
      cohorts.set(key, cohort);
    }
    // A sole comparable cohort is meaningful. Do not pick between hostnames
    // or registration publications merely because one appeared first.
    const comparableCohorts = [...cohorts.values()].filter(cohort => cohort.length >= 2);
    const comparableIndices = comparableCohorts.length === 1 ? comparableCohorts[0]! : [];
    const values: ReconciledValue[] = observations.map((field, index) => ({
      observation: index, value: field.display, sourceState: field.sourceState,
      comparable: comparableIndices.includes(index),
    }));
    const distinct = new Set(comparableIndices.map(index => JSON.stringify(observations[index]!.value)));
    const state = distinct.size === 0 ? 'non_comparable' : distinct.size === 1 ? 'agreement' : 'disagreement';
    return {
      id: first.id,
      category: first.category,
      label: first.label,
      source: [...new Set(observations.map(field => field.source))].sort().join(' / '),
      state,
      method: first.method,
      values,
      limitations: [...new Set([
        ...first.limitations,
        ...observations.flatMap(field => field.limitation ? [field.limitation] : []),
        ...(comparableCohorts.length > 1 ? ['More than one scope has a comparable cohort; no hostname or publication was selected arbitrarily.'] : []),
        ...(first.scope === 'registration' && observations.some(field => field.source !== first.source)
          ? ['Values from different registration publications are not combined into agreement or disagreement.'] : []),
        ...(first.scope === 'page' && projections.some(item => item.selectedPage)
          ? ['Selected URL observations do not retain complete page identity and are excluded from homepage agreement.'] : []),
      ])],
    } satisfies ReconciliationField;
  });

  const observations = documents.map(observationContext);
  const context = compareObservationContexts(observations.map(observation => ({ ...observation, observedAt: observation.generatedAt })));
  const independence = context.labels === 'distinct'
    ? {
        state: 'verified_distinct_labels' as const,
        reason: 'Every observation carries a distinct analyst-supplied observer/vantage label pair. Actual collection independence is not verified.',
      }
    : {
        state: 'unverified' as const,
        reason: 'Observer and vantage labels are missing or repeated; independent collection cannot be inferred.',
      };
  return {
    schema: CLI_LOOKUP_RECONCILIATION_SCHEMA,
    version: CLI_LOOKUP_RECONCILIATION_VERSION,
    generatedAt,
    domain,
    independence,
    observations,
    fields,
    summary: {
      observationCount: observations.length,
      agreement: fields.filter((field) => field.state === 'agreement').length,
      disagreement: fields.filter((field) => field.state === 'disagreement').length,
      nonComparable: fields.filter((field) => field.state === 'non_comparable').length,
    },
    privacy: { filenamesRetained: 0, rawRegistryPayloadsCopied: 0 },
    limitations: [
      'This report reconciles only bounded normalised values already present in saved Lookup documents and makes no network request.',
      'Observer and vantage labels are analyst-supplied metadata. Distinct labels do not prove independent resolvers, networks, providers, caches, or collection paths.',
      'Agreement can reflect shared upstream data or collection conditions. Disagreement can reflect collection timing, propagation, source health, or a real domain change.',
      'Non-comparable evidence remains separate from agreement and is never interpreted as absence, safety, or a negative finding.',
    ],
  };
}

function formatCliLookupReconciliation(document: CliLookupReconciliationDocument): string {
  const context = compareObservationContexts(document.observations.map(observation => ({ ...observation, observedAt: observation.generatedAt })));
  const output = [
    'Lookup observation reconciliation',
    `Domain             ${safeTerminalValue(document.domain)}`,
    `Observations       ${document.summary.observationCount}`,
    `Declared labels    ${context.labels}; collection independence not verified`,
    `Capture time span  ${context.time.spanMilliseconds === null ? 'unknown' : `${context.time.spanMilliseconds / 1000} seconds`}`,
    `Agreement          ${document.summary.agreement}`,
    `Disagreement       ${document.summary.disagreement}`,
    `Non-comparable     ${document.summary.nonComparable}`,
    '',
    ...document.observations.map((observation, index) => `Observation ${index + 1}: ${safeTerminalValue(observation.generatedAt)} · ${safeTerminalValue(observation.mode)} · observer ${safeTerminalValue(observation.observerLabel, 'not declared')} · vantage ${safeTerminalValue(observation.vantageLabel, 'not declared')}`),
    '',
  ];
  for (const field of document.fields.filter((candidate) => candidate.state !== 'agreement' || candidate.values.some(value => !value.comparable))) {
    output.push(`${safeTerminalValue(field.label)} [${safeTerminalValue(field.state).replaceAll('_', ' ')}]`);
    for (const value of field.values) {
      output.push(`  Observation ${value.observation + 1}: ${safeTerminalValue(value.value)} (${safeTerminalValue(value.sourceState).replaceAll('_', ' ')}${value.comparable ? '' : '; not compared'})`);
    }
  }
  output.push('', 'Limitations:');
  for (const limitation of document.limitations) output.push(`  - ${safeTerminalValue(limitation)}`);
  output.push('  - These selected observations do not establish worldwide availability, removal or takedown.');
  return `${output.join('\n')}\n`;
}

export {
  CLI_LOOKUP_RECONCILIATION_SCHEMA,
  CLI_LOOKUP_RECONCILIATION_VERSION,
  MAX_LOOKUP_RECONCILIATION_INPUT_BYTES,
  buildCliLookupReconciliation,
  formatCliLookupReconciliation,
};
export type { CliLookupReconciliationDocument, ObservationContext, ReconciliationField };
