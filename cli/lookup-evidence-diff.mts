import type { LookupEvidenceReplay } from '../lib/lookup-evidence-replay.mts';
import {
  buildLookupEvidenceReplayDiff,
  lookupEvidenceReplayDiffLabel,
  LOOKUP_EVIDENCE_REPLAY_DIFF_NO_CHANGES,
} from '../lib/lookup-evidence-replay-diff.mts';
import { CliUsageError } from './errors.mts';
import { readCliLookupEvidenceReplay } from './lookup-evidence-replay.mts';
import { safeTerminalValue } from './formatters/terminal-shared.mts';
import { fieldPair } from './terminal-presentation.mts';
import { observationRows, replayStamps } from './formatters/lookup-reading.mts';
import type { LookupBrowserPanel } from './lookup-browser-view.mts';

// Compares two exported evidence files with the same replay validation and
// difference classification used by browser evidence replay, so a browser
// download and a CLI export read identically in both surfaces. Export time is
// custody metadata, not observation time, so the sides keep the order given.

export const CLI_LOOKUP_EVIDENCE_DIFF_SCHEMA = 'whoisleuth.cli.lookup-evidence-diff';
export const CLI_LOOKUP_EVIDENCE_DIFF_VERSION = 1;

type ReplaySide = Readonly<{
  exportedAt: string;
  digestSha256: string;
  schemaVersion: number;
  generatorVersion: string | null;
}>;

export type CliLookupEvidenceDiffDocument = Readonly<{
  schema: typeof CLI_LOOKUP_EVIDENCE_DIFF_SCHEMA;
  version: typeof CLI_LOOKUP_EVIDENCE_DIFF_VERSION;
  generatedAt: string;
  target: string;
  left: ReplaySide;
  right: ReplaySide;
  comparison: Omit<ReturnType<typeof buildLookupEvidenceReplayDiff>, 'target' | 'left' | 'right' | 'limitations'>;
  limitations: readonly string[];
}>;

function side(value: LookupEvidenceReplay): ReplaySide {
  return Object.freeze({
    exportedAt: value.exportedAt,
    digestSha256: value.digestSha256,
    schemaVersion: value.schemaVersion,
    generatorVersion: value.generatorVersion,
  });
}

export async function buildCliLookupEvidenceDiff(
  leftRaw: string,
  rightRaw: string,
  generatedAt = new Date().toISOString(),
): Promise<CliLookupEvidenceDiffDocument> {
  return (await reviewCliLookupEvidenceDiff(leftRaw, rightRaw, generatedAt)).document;
}

export async function reviewCliLookupEvidenceDiff(
  leftRaw: string, rightRaw: string, generatedAt: string,
): Promise<{ document: CliLookupEvidenceDiffDocument; observations: readonly string[] }> {
  const [left, right] = await Promise.all([
    readCliLookupEvidenceReplay(leftRaw, 'Left evidence export', { includePublishedNameservers: true }),
    readCliLookupEvidenceReplay(rightRaw, 'Right evidence export', { includePublishedNameservers: true }),
  ]);
  let comparison: ReturnType<typeof buildLookupEvidenceReplayDiff>;
  try {
    comparison = buildLookupEvidenceReplayDiff(left, right);
  } catch (error) {
    throw new CliUsageError(error instanceof Error ? error.message : 'The evidence exports cannot be compared.');
  }
  const { target, left: _left, right: _right, limitations, ...rest } = comparison;
  const document = Object.freeze({
    schema: CLI_LOOKUP_EVIDENCE_DIFF_SCHEMA,
    version: CLI_LOOKUP_EVIDENCE_DIFF_VERSION,
    generatedAt,
    target,
    left: side(left),
    right: side(right),
    comparison: rest,
    limitations,
  });
  return { document, observations: observationRows(replayStamps(left), replayStamps(right)) };
}

export function formatCliLookupEvidenceDiff(
  document: CliLookupEvidenceDiffDocument, observations: readonly string[] = [], plain = false, width: number | null = null,
): string {
  const { counts } = document.comparison;
  if (plain) return [
    `target: ${safeTerminalValue(document.target)}`,
    `left exported: ${safeTerminalValue(document.left.exportedAt)}`,
    `right exported: ${safeTerminalValue(document.right.exportedAt)}`,
    ...observations,
    ...Object.entries(counts).map(([label, count]) => `${label}: ${count}`),
    `truncated: ${document.comparison.truncated}`,
  ].join('\n') + '\n';
  const rows = document.comparison.rows.filter((row) => row.kind !== 'unchanged');
  const output = [
    'Lookup evidence comparison',
    `Target           ${safeTerminalValue(document.target)}`,
    `Left export      exported ${safeTerminalValue(document.left.exportedAt)} · sha256:${safeTerminalValue(document.left.digestSha256.slice(0, 12))}`,
    `Right export     exported ${safeTerminalValue(document.right.exportedAt)} · sha256:${safeTerminalValue(document.right.digestSha256.slice(0, 12))}`,
    ...observations,
    `Observed         ${counts.observedChanges}`,
    `Collection limits  ${counts.collectionDifferences}`,
    `Interpretation   ${counts.interpretationDifferences}`,
    `Unchanged        ${counts.unchanged}`,
    '',
  ];
  if (!rows.length) output.push(LOOKUP_EVIDENCE_REPLAY_DIFF_NO_CHANGES);
  for (const row of rows) {
    output.push(`${safeTerminalValue(row.label)} [${lookupEvidenceReplayDiffLabel(row)}]`);
    output.push(...fieldPair(`  Left:  ${safeTerminalValue(row.left)}`, `  Right: ${safeTerminalValue(row.right)}`,
      row.kind === 'observed_change' ? width : null).flat());
    output.push(`  ${safeTerminalValue(row.explanation)}`);
  }
  if (document.comparison.truncated) output.push('', 'The comparison reached its row limit; further rows are not listed.');
  output.push('', 'Limitations:');
  for (const limitation of document.limitations) output.push(`  - ${safeTerminalValue(limitation)}`);
  return `${output.join('\n')}\n`;
}

type DiffRow = CliLookupEvidenceDiffDocument['comparison']['rows'][number];

function rowPanel(id: string, label: string, rows: readonly DiffRow[], empty: string): LookupBrowserPanel {
  const lines: string[] = [];
  const pairStarts = new Set<number>();
  const differenceStarts = new Set<number>();
  for (const row of rows) {
    lines.push(`${safeTerminalValue(row.label)} [${lookupEvidenceReplayDiffLabel(row)}]`);
    pairStarts.add(lines.length);
    if (row.kind === 'observed_change') differenceStarts.add(lines.length);
    lines.push(
      `  Left:  ${safeTerminalValue(row.left)}`,
      `  Right: ${safeTerminalValue(row.right)}`,
      `  ${safeTerminalValue(row.explanation)}`,
    );
  }
  return Object.freeze({ id, label, lines: Object.freeze(lines.length ? lines : [empty]), pairStarts, differenceStarts });
}

/**
 * Searchable offline panels for two validated evidence exports, separated by
 * the existing observed, collection and interpretation classes. Rows the
 * classification marks not comparable stay apart from collection differences.
 */
export function buildCliLookupEvidenceDiffPanels(document: CliLookupEvidenceDiffDocument, observations: readonly string[] = []): readonly LookupBrowserPanel[] {
  const rows = document.comparison.rows.filter((row) => row.kind !== 'unchanged');
  const notComparable = rows.filter((row) => lookupEvidenceReplayDiffLabel(row) === 'not comparable');
  const of = (kind: DiffRow['kind']) => rows.filter((row) => row.kind === kind && !notComparable.includes(row));
  const observed = of('observed_change'), collection = of('collection_quality_difference'), interpretation = of('interpretation_difference');
  const { counts, truncated } = document.comparison;
  const panel = (id: string, label: string, lines: readonly string[], empty: string): LookupBrowserPanel =>
    Object.freeze({ id, label, lines: Object.freeze(lines.length ? [...lines] : [empty]) });
  return Object.freeze([
    panel('summary', 'Summary', [
      'Two portable Lookup evidence exports (not private saved Lookups)',
      `Declared target  ${safeTerminalValue(document.target)}`,
      `Left export      exported ${safeTerminalValue(document.left.exportedAt)} · sha256:${safeTerminalValue(document.left.digestSha256.slice(0, 12))}`,
      `Right export     exported ${safeTerminalValue(document.right.exportedAt)} · sha256:${safeTerminalValue(document.right.digestSha256.slice(0, 12))}`,
      'Export times show when each file was made, not when evidence was observed; the sides keep the order given.',
      ...observations,
      // Totals come from the same disjoint rows the panels list, so a not-comparable
      // row is never also counted as a collection difference.
      `${truncated ? 'Listed: o' : 'O'}bserved changes ${observed.length} · collection differences ${collection.length} · interpretation differences ${interpretation.length} · not comparable ${notComparable.length}`,
      `Unchanged        ${counts.unchanged}`,
      ...(truncated ? ['The comparison reached its row limit; further rows are not listed or counted above.'] : []),
      ...(rows.length ? [] : [LOOKUP_EVIDENCE_REPLAY_DIFF_NO_CHANGES]),
    ], LOOKUP_EVIDENCE_REPLAY_DIFF_NO_CHANGES),
    rowPanel('observed', 'Observed changes', observed, 'No observed changes.'),
    rowPanel('collection', 'Collection differences', collection, 'No collection differences.'),
    rowPanel('interpretation', 'Interpretation differences', interpretation, 'No interpretation differences.'),
    rowPanel('unresolved', 'Not comparable', notComparable, 'Every listed difference had comparable coverage.'),
    panel('limits', 'Limitations', document.limitations.map((item) => `- ${safeTerminalValue(item)}`), 'No limitations were recorded.'),
  ]);
}
