import { replayPresentation } from '../lib/lookup-replay-presentation.mts';
import { parseLookupEvidenceReplay, type LookupEvidenceReplay } from '../lib/lookup-evidence-replay.mts';
import type { HomepageMetadataDisplay } from '../lib/lookup-homepage-metadata-display.mts';
import { tokenLabel } from '../packages/analysis/display-label.mts';
import { CliUsageError } from './errors.mts';
import { appendSection, safeTerminalValue } from './formatters/terminal-shared.mts';

// Reads one exported evidence file with the same replay validation as browser
// evidence replay, so a browser download and a CLI export read identically in
// both surfaces.

export const CLI_LOOKUP_EVIDENCE_VIEW_SCHEMA = 'whoisleuth.cli.lookup-evidence-view';
export const CLI_LOOKUP_EVIDENCE_VIEW_VERSION = 1;

export type CliLookupEvidenceViewDocument = Readonly<{
  schema: typeof CLI_LOOKUP_EVIDENCE_VIEW_SCHEMA;
  version: typeof CLI_LOOKUP_EVIDENCE_VIEW_VERSION;
  generatedAt: string;
  replay: LookupEvidenceReplay;
}>;

export async function readCliLookupEvidenceReplay(
  raw: string, label: string, options?: Readonly<{ includePublishedNameservers?: true }>,
): Promise<LookupEvidenceReplay> {
  try {
    return await parseLookupEvidenceReplay(raw, options);
  } catch (error) {
    throw new CliUsageError(`${label}: ${error instanceof Error ? error.message : 'the evidence export is invalid.'}`);
  }
}

export async function buildCliLookupEvidenceView(
  raw: string,
  generatedAt = new Date().toISOString(),
): Promise<CliLookupEvidenceViewDocument> {
  const { comparisonKeys: _private, ...replay } = await readCliLookupEvidenceReplay(raw, 'Evidence export');
  return Object.freeze({
    schema: CLI_LOOKUP_EVIDENCE_VIEW_SCHEMA,
    version: CLI_LOOKUP_EVIDENCE_VIEW_VERSION,
    generatedAt,
    replay,
  });
}

function metadataLines(label: string, metadata: HomepageMetadataDisplay | null): string[] {
  if (!metadata) return [];
  return [
    `  ${label} · ${safeTerminalValue(metadata.status)}${metadata.complete ? '' : ' · incomplete'}${metadata.truncated ? ' · truncated' : ''}`,
    ...metadata.rows.map((row) => `    ${safeTerminalValue(row.label)}: ${safeTerminalValue(row.value)}`),
  ];
}

function sourceLines(replay: LookupEvidenceReplay, indent = '') {
  return replay.sources.map(source => {
    const notes = source.limitations.map(note => safeTerminalValue(note)).join('; ');
    return `${indent}${safeTerminalValue(source.label)} · ${safeTerminalValue(tokenLabel(source.state))}${source.complete === false ? ' · incomplete' : ''} · ${source.observedAt ? `observed ${safeTerminalValue(source.observedAt)}` : 'observation time not reported'}${notes ? ' · '+notes : ''}`;
  });
}

function factLines(replay: LookupEvidenceReplay, indent = '') {
  return replayPresentation(replay).facts.map(fact => {
    const time = fact.observedAt ? 'observed '+safeTerminalValue(fact.observedAt) : 'observation time not reported';
    return `${indent}${safeTerminalValue(fact.label)}: ${safeTerminalValue(fact.value)} (${safeTerminalValue(fact.source)} · ${safeTerminalValue(fact.sourceState)}${fact.sourceComplete === false ? ' · incomplete' : ''}) · ${time}${fact.limitationCount ? ' · see source limitations' : ''}`;
  });
}

export function formatCliLookupEvidenceView(document: CliLookupEvidenceViewDocument): string {
  const { replay } = document;
  const exported = [replay.exportedAt, tokenLabel(replay.targetType), `schema ${replay.schemaVersion}`,
    ...(replay.generatorVersion ? [`WHOISleuth ${replay.generatorVersion}`] : [])];
  const lines = [
    'Lookup evidence replay',
    `Target           ${safeTerminalValue(replay.target)}`,
    ...(replay.observationHostname && replay.observationHostname !== replay.target ? [`Observed host    ${safeTerminalValue(replay.observationHostname)}`] : []),
    `Exported         ${exported.map((part) => safeTerminalValue(part)).join(' · ')}`,
    `Availability     ${safeTerminalValue(tokenLabel(replay.availability))} · ${safeTerminalValue(replay.confidence)} confidence`,
    `File SHA-256     ${safeTerminalValue(replay.digestSha256)}`,
    '                 Calculated locally; compare it with a trusted checksum before relying on the file.',
  ];
  if (replay.webObservationMode) lines.push('Web evidence concerns a selected URL, not the homepage.');
  appendSection(lines, 'Sources', sourceLines(replay, '  '));
  appendSection(lines, 'Normalised facts', factLines(replay, '  '));
  appendSection(lines, 'Retained homepage metadata', [
    ...metadataLines('Publication metadata', replay.pagePublicationMetadata),
    ...metadataLines('Delivery and cache metadata', replay.httpDeliveryMetadata),
  ]);
  appendSection(lines, 'Contradictory registration evidence', replay.contradictions.map((item) => `  - ${safeTerminalValue(item)}`));
  appendSection(lines, 'Unknown or incomplete', replay.unknowns.length
    ? replay.unknowns.map((item) => `  - ${safeTerminalValue(item)}`)
    : ['  No incomplete replay source was identified.']);
  appendSection(lines, 'Next manual steps', replay.recommendedSteps.map((step, index) => `  ${index + 1}. ${safeTerminalValue(step)}`));
  appendSection(lines, 'Limitations', replay.limitations.map((item) => `  - ${safeTerminalValue(item)}`));
  return `${lines.join('\n')}\n`;
}

type EvidencePanel = Readonly<{ id: string; label: string; lines: readonly string[] }>;

function panel(id: string, label: string, lines: readonly string[], empty: string): EvidencePanel {
  return Object.freeze({ id, label, lines: Object.freeze(lines.length ? [...lines] : [empty]) });
}

/**
 * Searchable offline panels for one validated evidence export. Export time is
 * custody metadata; each source keeps its own reported observation time.
 */
export function buildCliLookupEvidenceViewPanels(document: CliLookupEvidenceViewDocument): readonly EvidencePanel[] {
  const { replay } = document;
  return Object.freeze([
    panel('overview', 'Overview', [
      'Portable Lookup evidence export (not a private saved Lookup)',
      `Declared target  ${safeTerminalValue(replay.target)}`,
      ...(replay.observationHostname && replay.observationHostname !== replay.target ? [`Observed host    ${safeTerminalValue(replay.observationHostname)}`] : []),
      `Exported         ${safeTerminalValue(replay.exportedAt)} (when the file was made, not when evidence was observed)`,
      `Export format    ${safeTerminalValue(tokenLabel(replay.targetType))} · schema ${replay.schemaVersion}${replay.generatorVersion ? ` · WHOISleuth ${safeTerminalValue(replay.generatorVersion)}` : ''}`,
      `Availability     ${safeTerminalValue(tokenLabel(replay.availability))} · ${safeTerminalValue(replay.confidence)} confidence`,
      `File SHA-256     ${safeTerminalValue(replay.digestSha256)}`,
      'Calculated locally; compare it with a trusted checksum before relying on the file.',
      ...(replay.webObservationMode ? ['Web evidence concerns a selected URL, not the homepage.'] : []),
    ], 'No overview is available.'),
    panel('sources', 'Sources', sourceLines(replay), 'No sources were recorded.'),
    panel('facts', 'Facts', factLines(replay), 'No normalised facts were recorded.'),
    panel('unresolved', 'Unresolved', [
      ...replay.contradictions.map((item) => `Contradictory registration evidence: ${safeTerminalValue(item)}`),
      ...replay.unknowns.map((item) => `Unknown or incomplete: ${safeTerminalValue(item)}`),
    ], 'No incomplete replay source or contradiction was identified.'),
    panel('metadata', 'Homepage metadata', [
      ...metadataLines('Publication metadata', replay.pagePublicationMetadata),
      ...metadataLines('Delivery and cache metadata', replay.httpDeliveryMetadata),
    ].map((line) => line.trimStart()), 'No homepage metadata was retained.'),
    panel('limits', 'Next steps and limits', [
      ...replay.recommendedSteps.map((step, index) => `${index + 1}. ${safeTerminalValue(step)}`),
      ...replay.limitations.map((item) => `Limitation: ${safeTerminalValue(item)}`),
    ], 'No further steps or limitations were recorded.'),
  ]);
}
