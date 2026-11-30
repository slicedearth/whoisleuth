// Offline comparison of two exports of one Case or two response packets. It
// reuses the console's admission and comparison, prints fields and record IDs
// by default, and prints values only when asked. Invalid input is a usage
// error; a baseline that does not match a supplied receipt digest is reported
// without comparing, so a mismatch never looks like an ordinary difference.

import { readCaseHandoffCopy, readPackagedResponsePacket, compareCaseHandoffCopies, MAX_CASE_HANDOFF_INPUT_BYTES, type CaseHandoffCopy } from '../packages/cases/case-handoff-comparison.mts';
import { groupCaseHandoffComparison, verifyCaseSentPacket, type CaseHandoffChangeGroup } from '../packages/cases/case-delivery-comparison.mts';
import { hasEncryptedInvestigationPackagePrefix, MAX_ENCRYPTED_INVESTIGATION_PACKAGE_BYTES } from '../packages/contracts/investigation-package-limits.mts';
import { readBoundedRegularFile } from '../lib/bounded-file.mts';
import type { CliArguments } from './arguments.mts';
import type { CliCommandContext } from './runner-types.mts';
import { safeTerminalValue } from './formatters/terminal.mts';
import { boundedCliErrorMessage, boundedCliInputError, CliUsageError } from './errors.mts';
import type { OfflineBrowserDependencies, LookupBrowserPanel } from './lookup-browser.mts';
import EXIT_CODES from './exit-codes.mts';

export const CLI_CASE_COMPARE_SCHEMA = 'whoisleuth.cli.case-compare';
export const CLI_CASE_COMPARE_VERSION = 1;

type CaseArguments = Extract<CliArguments, { action: 'case' }>;

const LIMITATIONS = [
  'Entries only in the baseline are absent from the comparison copy, not deleted from the Case.',
  'A matching receipt digest identifies the packet recorded for a delivery; it does not show that the recipient received or accepted it.',
  'This comparison makes no request and writes no file.',
] as const;

async function readCopy(context: CliCommandContext, source: string, label: string): Promise<CaseHandoffCopy> {
  const text = await context.readInput(source, MAX_CASE_HANDOFF_INPUT_BYTES, label);
  try {
    return await readCaseHandoffCopy(new TextEncoder().encode(text));
  } catch (cause) {
    throw new CliUsageError(`${label}: ${cause instanceof Error ? cause.message : 'the file could not be read.'}`);
  }
}

async function readPackagedBaseline(args: CaseArguments, entryId: string, context: CliCommandContext, signal?: AbortSignal) {
  const { inspectInvestigationPackage } = await import('../packages/investigation/investigation-package.mts');
  let input: Uint8Array;
  try {
    input = await readBoundedRegularFile(args.source!, { maximumBytes: MAX_ENCRYPTED_INVESTIGATION_PACKAGE_BYTES,
      minimumBytes: 22, label: 'Baseline evidence package', ...(signal ? { signal } : {}) });
  } catch (cause) {
    signal?.throwIfAborted();
    throw boundedCliInputError(cause, 'Baseline evidence package');
  }
  let inspected: Awaited<ReturnType<typeof inspectInvestigationPackage>> | undefined;
  let plaintext: Uint8Array | undefined;
  try {
    if (hasEncryptedInvestigationPackagePrefix(input)) {
      if (!args.passphraseSource) throw new CliUsageError('Encrypted baseline packages require --passphrase-file.');
      const { decryptInvestigationPackage } = await import('../packages/investigation/investigation-package-crypto.mts');
      const unlocked = await decryptInvestigationPackage(input, await context.readPassphraseSource(args.passphraseSource));
      plaintext = unlocked.bytes;
      inspected = unlocked.review;
    } else {
      if (args.passphraseSource) throw new CliUsageError('The selected baseline package is not encrypted.');
      inspected = await inspectInvestigationPackage(input);
    }
    signal?.throwIfAborted();
    const copy = await readPackagedResponsePacket(inspected, entryId, id => inspected?.contents.get(id));
    signal?.throwIfAborted();
    return copy;
  } catch (cause) {
    signal?.throwIfAborted();
    if (cause instanceof CliUsageError) throw cause;
    throw new CliUsageError(`Baseline evidence package: ${boundedCliErrorMessage(cause, 'The selected packet could not be verified.')}`);
  } finally {
    input.fill(0); plaintext?.fill(0);
    for (const bytes of inspected?.contents.values() ?? []) bytes.fill(0);
  }
}

function describe(copy: CaseHandoffCopy) {
  return { kind: copy.kind, version: copy.version, exportedAt: copy.exportedAt, fileDigest: copy.digest };
}

export async function runCaseCompareCommand(args: CaseArguments, dependencies: OfflineBrowserDependencies, context: CliCommandContext): Promise<number> {
  const browser = args.browse ? await import('./lookup-browser.mts') : null;
  const browserOptions = browser?.offlineBrowserOptions([args.source, args.inputSource], dependencies, context, args.color);
  const baseline = args.packageEntryId
    ? await readPackagedBaseline(args, args.packageEntryId, context, dependencies.signal)
    : await readCopy(context, args.source!, 'Baseline file');
  const comparison = await readCopy(context, args.inputSource!, 'Comparison file');
  const receipt = args.receiptDigest === null ? null
    : await verifyCaseSentPacket(baseline, { caseId: baseline.caseId, target: baseline.domain, packetDigestSha256: args.receiptDigest, packetVersion: baseline.version });
  let groups: ReturnType<typeof groupCaseHandoffComparison> = [];
  if (receipt?.state !== 'mismatched') {
    let compared: ReturnType<typeof compareCaseHandoffCopies>;
    try { compared = compareCaseHandoffCopies(baseline, comparison); }
    catch (cause) { throw new CliUsageError(cause instanceof Error ? cause.message : 'The files cannot be compared.'); }
    groups = groupCaseHandoffComparison(compared, baseline.kind);
  }
  const document = {
    schema: CLI_CASE_COMPARE_SCHEMA,
    version: CLI_CASE_COMPARE_VERSION,
    generatedAt: context.now(),
    case: { id: baseline.caseId, domain: baseline.domain },
    baseline: describe(baseline),
    comparison: describe(comparison),
    receipt: args.receiptDigest === null ? null : { digestSha256: args.receiptDigest, ...receipt! },
    valuesIncluded: args.showValues,
    groups: groups.map(({ group, label, comparison: grouped }) => ({
      group, label, counts: grouped.counts,
      rows: grouped.rows.filter((row) => row.state !== 'unchanged').map((row) => ({
        field: row.field, recordId: row.recordId, order: row.order, state: row.state,
        ...(args.showValues ? { baseline: row.baseline ?? null, comparison: row.comparison ?? null } : {}),
      })),
    })),
    limitations: LIMITATIONS,
  };
  if (browser && browserOptions) await browser.browseOfflinePanels(document.case.domain, 'offline Case comparison', comparisonPanels(document), browserOptions);
  else if (args.output === 'json') context.writeStdout(`${JSON.stringify(document)}\n`);
  else context.writeStdout(context.terminal(formatComparison(document), args.color));
  return receipt?.state === 'mismatched' ? EXIT_CODES.PARTIAL_FAILURE : EXIT_CODES.SUCCESS;
}

const STATE_LABELS = { changed: 'changed', baseline_only: 'only in baseline', comparison_only: 'only in comparison', unchanged: 'unchanged' } as const;

type ComparisonView = {
  case: { id: string; domain: string };
  baseline: ReturnType<typeof describe>;
  comparison: ReturnType<typeof describe>;
  receipt: { state: string; reason?: string } | null;
  valuesIncluded: boolean;
  groups: { group: CaseHandoffChangeGroup; label: string; rows: { field: string; recordId: string | null; order: boolean; state: keyof typeof STATE_LABELS; baseline?: unknown; comparison?: unknown }[] }[];
};

function comparisonOverview(document: ComparisonView): string[] {
  const kind = (copy: ReturnType<typeof describe>) => `${copy.kind === 'response_packet' ? 'response packet' : 'Case export'} v${copy.version} · ${safeTerminalValue(copy.exportedAt, 'time not recorded')}`;
  const lines = [
    `Case ${safeTerminalValue(document.case.id)} · ${safeTerminalValue(document.case.domain)}`,
    `Baseline: ${kind(document.baseline)}`,
    `Comparison: ${kind(document.comparison)}`,
  ];
  if (document.receipt) {
    lines.push(document.receipt.state === 'matched' ? 'Receipt: the baseline matches the recorded packet digest.'
      : `Receipt: ${safeTerminalValue(document.receipt.reason)} Nothing was compared.`);
  }
  return lines;
}

function comparisonGroupLines(group: ComparisonView['groups'][number], valuesIncluded: boolean): string[] {
  const changes = group.rows.length;
  const lines = [`${group.label}: ${changes ? `${changes} change${changes === 1 ? '' : 's'}` : 'no changes'}`];
  for (const row of group.rows) {
    lines.push(`  ${STATE_LABELS[row.state]} · ${safeTerminalValue(row.field)}${row.order ? ' (record order)' : ''}${row.recordId ? ` · ${safeTerminalValue(row.recordId)}` : ''}`);
    if (valuesIncluded) {
      lines.push(`    baseline: ${safeTerminalValue(JSON.stringify(row.baseline ?? null))}`, `    comparison: ${safeTerminalValue(JSON.stringify(row.comparison ?? null))}`);
    }
  }
  return lines;
}

function comparisonLimitations(document: ComparisonView): string[] {
  return [document.valuesIncluded ? 'Long values are shortened here; use --json for complete values.' : 'Values are omitted; add --show-values to print them.', ...LIMITATIONS];
}

function formatComparison(document: ComparisonView): string {
  return [
    ...comparisonOverview(document),
    ...document.groups.flatMap(group => ['', ...comparisonGroupLines(group, document.valuesIncluded)]),
    '', ...comparisonLimitations(document), '',
  ].join('\n');
}

function comparisonPanels(document: ComparisonView): LookupBrowserPanel[] {
  const tabs = { evidence: 'Evidence', recipient_scope: 'Scope', issuance: 'Issuance' } as const;
  return [{ id: 'overview', label: 'Overview', lines: [...comparisonOverview(document), '', ...comparisonLimitations(document)] },
    ...document.groups.map(group => ({ id: group.group, label: tabs[group.group], lines: comparisonGroupLines(group, document.valuesIncluded) }))];
}
