import { Buffer } from 'node:buffer';

import { CliUsageError } from './errors.mts';
import { compareLookupProjections, lookupFieldScopeKey, projectLookupComparison, type CliLookupDiffDocument } from './lookup-diff.mts';
import { bulkComparisonFieldUnavailable } from '../packages/investigation/bulk-domain-comparison.mts';
import { parseSavedLookupDocument } from './saved-lookup.mts';
import { safeTerminalValue } from './formatters/terminal-shared.mts';

export const CLI_LOOKUP_TIMELINE_SCHEMA = 'whoisleuth.cli.lookup-timeline';
export const CLI_LOOKUP_TIMELINE_VERSION = 2;
export const MAX_LOOKUP_TIMELINE_OBSERVATIONS = 20;
export const MAX_LOOKUP_TIMELINE_INPUT_BYTES = 32 * 1024 * 1024;

type TimelineObservation = Readonly<{
  index: number;
  generatedAt: string;
  mode: 'fast' | 'deep';
  observationHostname: string | null;
}>;

type TimelineTransition = Readonly<{
  index: number;
  fromObservation: number;
  toObservation: number;
  kind: 'adjacent' | 'scope_continuation';
  comparison: CliLookupDiffDocument['comparison'];
}>;

type LookupTimelineDocument = Readonly<{
  schema: typeof CLI_LOOKUP_TIMELINE_SCHEMA;
  version: typeof CLI_LOOKUP_TIMELINE_VERSION;
  generatedAt: string;
  domain: string;
  observations: readonly TimelineObservation[];
  transitions: readonly TimelineTransition[];
  summary: Readonly<{
    observationCount: number;
    transitionCount: number;
    transitionsWithObservedChanges: number;
    fields: Readonly<{
      conflicting: number;
      different: number;
      equal: number;
      missing: number;
      notRecorded: number;
      unavailable: number;
    }>;
  }>;
  privacy: Readonly<{
    filenamesRetained: 0;
    rawRegistryPayloadsCopied: 0;
  }>;
  limitations: readonly string[];
}>;

function buildCliLookupTimeline(
  inputs: readonly string[],
  generatedAt = new Date().toISOString(),
): LookupTimelineDocument {
  if (inputs.length < 2 || inputs.length > MAX_LOOKUP_TIMELINE_OBSERVATIONS) {
    throw new CliUsageError(`Lookup timeline requires from 2 to ${MAX_LOOKUP_TIMELINE_OBSERVATIONS} saved Lookup documents.`);
  }
  const totalBytes = inputs.reduce((total, input) => total + Buffer.byteLength(input, 'utf8'), 0);
  if (totalBytes > MAX_LOOKUP_TIMELINE_INPUT_BYTES) {
    throw new CliUsageError(`Lookup timeline input is limited to ${MAX_LOOKUP_TIMELINE_INPUT_BYTES} bytes in total.`);
  }

  const normalized = inputs.map((input, index) => ({
    document: projectLookupComparison(parseSavedLookupDocument(input, { label: `Lookup timeline input ${index + 1}` })),
    inputIndex: index,
  }));
  const domain = normalized[0]?.document.domain;
  if (!domain || normalized.some((item) => item.document.domain !== domain)) {
    throw new CliUsageError('Lookup timeline requires observations for exactly one domain.');
  }
  normalized.sort((left, right) => (
    Date.parse(left.document.generatedAt) - Date.parse(right.document.generatedAt)
      || left.inputIndex - right.inputIndex
  ));
  for (let index = 1; index < normalized.length; index++) {
    if (Date.parse(normalized[index - 1]!.document.generatedAt) === Date.parse(normalized[index]!.document.generatedAt)) {
      throw new CliUsageError('Lookup timeline observation times must be unique.');
    }
  }

  const observations = normalized.map((item, index): TimelineObservation => ({
    index,
    generatedAt: item.document.generatedAt,
    mode: item.document.mode,
    observationHostname: item.document.hostname,
  }));
  const transitions: TimelineTransition[] = [];
  const lastByField = new Map<string, Map<string, number>>();
  normalized.forEach(({ document }, to) => {
    const pairs = new Map<number, Set<string>>();
    if (to > 0) pairs.set(to - 1, new Set()); // Always retain the complete chronological comparison.
    for (const field of document.comparison.fields) {
      const key = lookupFieldScopeKey(document, field);
      // An unqualified or uncollected registration value cannot end the interval between two complete ones.
      if (key === null || field.scope === 'registration' && bulkComparisonFieldUnavailable(field)) continue;
      const last = lastByField.get(field.id) ?? new Map<string, number>();
      const from = last.get(key);
      if (from !== undefined && from < to - 1) {
        const ids = pairs.get(from) ?? new Set<string>();
        ids.add(field.id);
        pairs.set(from, ids);
      }
      last.set(key, to);
      lastByField.set(field.id, last);
    }
    for (const [from, ids] of pairs) {
      const select = (item: typeof document) => ids.size ? {
        ...item, comparison: { ...item.comparison, fields: item.comparison.fields.filter(field => ids.has(field.id)) },
      } : item;
      const { comparison } = compareLookupProjections(select(normalized[from]!.document), select(document), generatedAt, { domainMode: 'same' });
      transitions.push({ index: transitions.length, fromObservation: from, toObservation: to,
        kind: ids.size ? 'scope_continuation' : 'adjacent', comparison });
    }
  });

  const fields = {
    conflicting: 0,
    different: 0,
    equal: 0,
    missing: 0,
    notRecorded: 0,
    unavailable: 0,
  };
  let transitionsWithObservedChanges = 0;
  for (const transition of transitions) {
    const counts = transition.comparison.counts;
    fields.conflicting += counts.conflicting;
    fields.different += counts.different;
    fields.equal += counts.equal;
    fields.missing += counts.missing;
    fields.notRecorded += counts.not_recorded;
    fields.unavailable += counts.unavailable;
    if (counts.different > 0) transitionsWithObservedChanges += 1;
  }

  return {
    schema: CLI_LOOKUP_TIMELINE_SCHEMA,
    version: CLI_LOOKUP_TIMELINE_VERSION,
    generatedAt,
    domain,
    observations,
    transitions,
    summary: {
      observationCount: observations.length,
      transitionCount: transitions.length,
      transitionsWithObservedChanges,
      fields,
    },
    privacy: {
      filenamesRetained: 0,
      rawRegistryPayloadsCopied: 0,
    },
    limitations: [
      'The timeline compares only bounded normalised fields already present in the selected saved Lookup documents and makes no network request.',
      'Input filenames and raw registry payloads are not copied into the timeline output.',
      'Missing, unavailable, and not-recorded evidence remain separate from an observed difference.',
      'A difference can reflect a domain change or changed collection conditions and does not by itself establish current state, ownership, intent, safety, or maliciousness.',
    ],
  };
}

function formatCliLookupTimeline(document: LookupTimelineDocument): string {
  const output = [
    'Same-domain observation timeline',
    `Domain             ${safeTerminalValue(document.domain)}`,
    `Observations       ${document.summary.observationCount}`,
    `First observed     ${safeTerminalValue(document.observations[0]?.generatedAt, 'Unavailable')}`,
    `Last observed      ${safeTerminalValue(document.observations.at(-1)?.generatedAt, 'Unavailable')}`,
    `Changed transitions ${document.summary.transitionsWithObservedChanges}`,
  ];
  for (const transition of document.transitions) {
    const from = document.observations[transition.fromObservation];
    const to = document.observations[transition.toObservation];
    const counts = transition.comparison.counts;
    const changedRows = transition.comparison.rows.filter((row) => (
      row.state === 'conflicting' || row.state === 'different' || row.state === 'missing'
    ));
    output.push(
      '',
      `${safeTerminalValue(from?.generatedAt, 'Unavailable')} (${safeTerminalValue(from?.observationHostname, 'unknown host')}) to ${safeTerminalValue(to?.generatedAt, 'Unavailable')} (${safeTerminalValue(to?.observationHostname, 'unknown host')})`,
      ...(transition.kind === 'scope_continuation' ? ['  Previous observation of the same scope; intervening captures remain in the timeline.'] : []),
      `  Observed changes ${counts.different}`,
      `  Conflicting      ${counts.conflicting}`,
      `  One-sided fields ${counts.missing}`,
      `  Unavailable      ${counts.unavailable + counts.not_recorded}`,
    );
    if (!counts.different) output.push('  No observed changes in comparable fields between these captures.');
    for (const row of transition.comparison.rows) {
      if (row.state !== 'unavailable' || !row.limitations.length || !['registrar', 'created', 'expires'].includes(row.id)) continue;
      output.push(`  ${safeTerminalValue(row.label)} [unavailable]: ${safeTerminalValue(row.left)} -> ${safeTerminalValue(row.right)}`);
    }
    for (const row of changedRows.slice(0, 10)) {
      output.push(`  ${safeTerminalValue(row.label)} [${safeTerminalValue(row.state).replaceAll('_', ' ')}]: ${safeTerminalValue(row.left)} -> ${safeTerminalValue(row.right)}`);
    }
    if (changedRows.length > 10) output.push(`  ${changedRows.length - 10} additional comparison rows omitted; use --json for the complete bounded comparison.`);
  }
  output.push('', 'Limitations:');
  for (const limitation of document.limitations) output.push(`  - ${safeTerminalValue(limitation)}`);
  return `${output.join('\n')}\n`;
}

export { buildCliLookupTimeline, formatCliLookupTimeline };
export type { LookupTimelineDocument, TimelineObservation, TimelineTransition };
