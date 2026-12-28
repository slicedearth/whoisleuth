import { Buffer } from 'node:buffer';

import type { CliArguments } from './arguments.mts';
import { boundedCliErrorMessage, CliUsageError } from './errors.mts';
import EXIT_CODES from './exit-codes.mts';
import { formatJsonDocument } from '../packages/interchange/json-output.mts';
import type { CliCommandContext } from './runner-types.mts';
import { formatReopenableJson } from './output-file.mts';
import { MAX_SAVED_LOOKUP_INPUT_BYTES, parseCliLookupDocument } from './saved-lookup.mts';
import type { BoundedTextStream } from './bulk.mts';
import type { TerminalEnvironment } from './terminal-presentation.mts';
import { HISTORY_INLINE_COMMANDS } from './inline-command-families.mts';
import { MAX_MCP_TOTAL_BYTES } from '../packages/contracts/local-tool-adapter.mts';
import { readCliLookupReviewInput } from './lookup-evidence-format.mts';

import { runDiscriminatedCommandHandler, type DiscriminatedCommandHandlerMap } from './discriminated-command-handlers.mts';

export type HistoryCommandDependencies = {
  stdin?: BoundedTextStream;
  environment?: TerminalEnvironment;
  signal?: AbortSignal;
  readDiffInput?: (source: string) => string | Promise<string>;
  readExportInput?: (source?: string | null) => string | Promise<string>;
  loadEvidenceExport?: () => Promise<typeof import('../lib/evidence-export.mts')>;
};

type HistoryInlineCommand = typeof HISTORY_INLINE_COMMANDS[number];
type HistoryCommandArguments = Extract<CliArguments, { action: HistoryInlineCommand }>;

async function runMcpCommand(
  args: Extract<HistoryCommandArguments, { action: 'mcp' }>, dependencies: HistoryCommandDependencies, context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Local evidence MCP');
  const inputs: string[] = [];
  let total = 0;
  for (const source of args.sources) {
    if (total >= MAX_MCP_TOTAL_BYTES) throw new CliUsageError('Selected evidence exceeds the combined MCP byte limit.');
    const input = dependencies.readDiffInput ? await dependencies.readDiffInput(source)
      : await context.readInput(source, Math.min(MAX_SAVED_LOOKUP_INPUT_BYTES, MAX_MCP_TOTAL_BYTES - total), 'Selected MCP evidence');
    total += Buffer.byteLength(input, 'utf8');
    if (total > MAX_MCP_TOTAL_BYTES) throw new CliUsageError('Selected evidence exceeds the combined MCP byte limit.');
    inputs.push(input);
  }
  if (args.mode !== 'stdio') {
    const { prepareMcpEvidence, previewMcpEvidence, formatMcpEvidencePreviewSummary } = await import('./mcp-evidence.mts');
    const selected = await prepareMcpEvidence(inputs);
    if (args.mode === 'summary') {
      context.writeStdout(formatMcpEvidencePreviewSummary(selected));
      return EXIT_CODES.SUCCESS;
    }
    const reviewedAt = context.now();
    for (const line of previewMcpEvidence(selected, () => reviewedAt)) context.writeStdout(`${line}\n`);
    return EXIT_CODES.SUCCESS;
  }
  const { serveReadOnlyMcp } = await import('./mcp-server.mts');
  context.writeStderr('Read-only local evidence session. Selected results may be sent to the connected client’s model provider. No live collection or writes are available.\n');
  await serveReadOnlyMcp({ inputs, input: dependencies.stdin || process.stdin, output: context.stdout,
    version: context.packageVersion, now: context.now, diagnostic: context.writeStderr,
    ...(dependencies.signal ? { signal: dependencies.signal } : {}) });
  return EXIT_CODES.SUCCESS;
}

async function runViewCommand(
  args: Extract<HistoryCommandArguments, { action: 'view' }>, dependencies: HistoryCommandDependencies, context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Saved Lookup');
  const browsing = args.browse ? await import('./lookup-browser.mts') : null;
  const browser = browsing && browsing.offlineBrowserOptions([args.source], dependencies, context, args.color);
  const input = dependencies.readDiffInput
    ? await dependencies.readDiffInput(args.source || '-')
    : await context.readInput(args.source, MAX_SAVED_LOOKUP_INPUT_BYTES, 'Saved Lookup');
  const selected = readCliLookupReviewInput(input);
  if (selected.kind === 'lookup_evidence') {
    context.setFailureLabel('Lookup evidence export');
    if (args.edition) throw new CliUsageError('Certificate edition review requires a private saved Deep domain Lookup, not an evidence export.');
    const { buildCliLookupEvidenceView, buildCliLookupEvidenceViewPanels, formatCliLookupEvidenceView } = await import('./lookup-evidence-replay.mts');
    const evidence = await buildCliLookupEvidenceView(input, context.now());
    if (browsing && browser) {
      await browsing.browseOfflinePanels(evidence.replay.target, 'offline evidence export', buildCliLookupEvidenceViewPanels(evidence), browser);
      return EXIT_CODES.SUCCESS;
    }
    if (!args.quiet) context.writeStdout(args.output === 'json'
      ? formatJsonDocument(evidence) : context.terminal(args.reading === 'plain'
        ? (await import('./formatters/lookup-reading.mts')).plainReplay(evidence.replay) : formatCliLookupEvidenceView(evidence), args.color));
    return EXIT_CODES.SUCCESS;
  }
  const { document } = selected;
  if (args.edition) {
    const { reviewCertificateEdition, formatCertificateEditionReview } = await import('./certificate-edition-review.mts');
    const review = await reviewCertificateEdition(document, args.edition, args.previousCache, context.readInput, context.now());
    if (!args.quiet) context.writeStdout(args.output === 'json' ? formatJsonDocument(review) : context.terminal(formatCertificateEditionReview(review), args.color));
  } else if (browsing && browser) await browsing.browseLookupDocument(document, browser);
  else if (!args.quiet) context.writeStdout(args.output === 'json'
    ? formatReopenableJson(document, MAX_SAVED_LOOKUP_INPUT_BYTES, 'The saved Lookup as JSON') : context.terminal(args.reading === 'plain'
      ? (await import('./formatters/lookup-reading.mts')).plainSavedLookup(document)
      : (await import('./formatters/terminal.mts')).formatTerminalLookup(document, { detail: 'verbose' }), args.color));
  return EXIT_CODES.SUCCESS;
}

async function runCertificateEditionsCommand(
  args: Extract<HistoryCommandArguments, { action: 'certificate-editions' }>, dependencies: HistoryCommandDependencies, context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Certificate edition batch review');
  const { MAX_CERTIFICATE_EDITION_BATCH_BYTES, boundedReadFailure, reviewCertificateEditionBatch, formatCertificateEditionBatch } = await import('./certificate-edition-review.mts');
  const documents = [];
  let remaining = MAX_CERTIFICATE_EDITION_BATCH_BYTES;
  for (const [index, source] of args.sources.entries()) {
    // Each read is bounded by the per-file limit and the remaining batch allowance before it accumulates.
    const limit = Math.min(MAX_SAVED_LOOKUP_INPUT_BYTES, remaining);
    if (limit <= 0) throw new CliUsageError(`Selected saved Lookups are limited to ${MAX_CERTIFICATE_EDITION_BATCH_BYTES} bytes in total.`);
    let input: string;
    try { input = dependencies.readDiffInput ? await dependencies.readDiffInput(source) : await context.readInput(source, limit, 'Saved Lookup'); }
    catch (error) { throw new CliUsageError(`Saved Lookup ${index + 1} could not be read: ${boundedReadFailure(error)}.`); }
    remaining -= Buffer.byteLength(input, 'utf8');
    if (remaining < 0) throw new CliUsageError(`Selected saved Lookups are limited to ${MAX_CERTIFICATE_EDITION_BATCH_BYTES} bytes in total.`);
    let selected: ReturnType<typeof readCliLookupReviewInput>;
    try { selected = readCliLookupReviewInput(input); }
    catch { throw new CliUsageError(`Saved Lookup ${index + 1} is not a valid saved Lookup.`); }
    if (selected.kind !== 'saved_lookup') throw new CliUsageError(`Saved Lookup ${index + 1} is an evidence export; select private saved Deep domain Lookups.`);
    documents.push(selected.document);
  }
  const review = await reviewCertificateEditionBatch(documents, args.edition, args.previousCache, context.readInput, context.now(),
    { includeIdentifiers: args.includeIdentifiers });
  if (!args.quiet) context.writeStdout(args.output === 'json' ? formatJsonDocument(review) : context.terminal(formatCertificateEditionBatch(review), args.color));
  return EXIT_CODES.SUCCESS;
}

async function runRetainedDiffCommand(
  args: Extract<HistoryCommandArguments, { action: 'diff' }>,
  dependencies: HistoryCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Retained artefact diff');
  const { MAX_RETAINED_ARTIFACT_DIFF_BYTES, prepareCliRetainedArtifactDiff, formatCliRetainedArtifactDiff } =
    await import('./retained-artifact-diff.mts');
  const browsing = args.browse ? await import('./lookup-browser.mts') : null;
  const browser = browsing && browsing.offlineBrowserOptions([args.leftSource, args.rightSource], dependencies, context, args.color);
  const readDiffInput = dependencies.readDiffInput
    || ((source: string) => context.readInput(source, MAX_RETAINED_ARTIFACT_DIFF_BYTES, 'Retained diff input'));
  let leftInput: string;
  let rightInput: string;
  try {
    [leftInput, rightInput] = await Promise.all([
      readDiffInput(args.leftSource),
      readDiffInput(args.rightSource),
    ]);
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read retained diff input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  const selected = prepareCliRetainedArtifactDiff(
    leftInput, rightInput, { leftSessionId: args.leftSessionId, rightSessionId: args.rightSessionId }, true,
  );
  const width = args.reading ? null : context.presentation(args.color).width;
  if (selected.kind === 'lookup_evidence') {
    const { reviewCliLookupEvidenceDiff, buildCliLookupEvidenceDiffPanels, formatCliLookupEvidenceDiff } = await import('./lookup-evidence-diff.mts');
    const { document: evidenceDiff, observations } = await reviewCliLookupEvidenceDiff(leftInput, rightInput, context.now());
    if (browsing && browser) {
      await browsing.browseOfflinePanels(evidenceDiff.target, 'offline evidence comparison', buildCliLookupEvidenceDiffPanels(evidenceDiff, observations), browser);
      return EXIT_CODES.SUCCESS;
    }
    if (!args.quiet) {
      context.writeStdout(args.output === 'json'
        ? formatJsonDocument(evidenceDiff)
        : context.terminal(formatCliLookupEvidenceDiff(evidenceDiff, observations, args.reading === 'plain', width), args.color));
    }
    return EXIT_CODES.SUCCESS;
  }
  const { document, observations } = selected.review(context.now());
  if (browsing && browser) {
    const { CLI_LOOKUP_DIFF_SCHEMA } = await import('./lookup-diff.mts');
    if (document.schema !== CLI_LOOKUP_DIFF_SCHEMA) throw new CliUsageError('--browse supports two saved Lookups or two Lookup evidence exports. Omit it for other retained artefacts.');
    await browsing.browseLookupComparison(document, browser, observations);
  } else if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? formatJsonDocument(document)
      : context.terminal(formatCliRetainedArtifactDiff(document, observations, args.reading === 'plain', width), args.color));
  }
  return EXIT_CODES.SUCCESS;
}

async function runReconciliationCommand(
  args: Extract<HistoryCommandArguments, { action: 'reconcile' }>,
  dependencies: HistoryCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Lookup observation reconciliation');
  const { MAX_LOOKUP_RECONCILIATION_INPUT_BYTES, buildCliLookupReconciliation, formatCliLookupReconciliation } =
    await import('./lookup-reconcile.mts');
  const readReconciliationInput = dependencies.readDiffInput
    || ((source: string) => context.readInput(source, MAX_SAVED_LOOKUP_INPUT_BYTES, 'Lookup reconciliation input'));
  const inputs: string[] = [];
  let totalBytes = 0;
  try {
    for (const source of args.sources) {
      const input = await readReconciliationInput(source);
      totalBytes += Buffer.byteLength(input, 'utf8');
      if (totalBytes > MAX_LOOKUP_RECONCILIATION_INPUT_BYTES) {
        throw new CliUsageError(`Lookup reconciliation input is limited to ${MAX_LOOKUP_RECONCILIATION_INPUT_BYTES} bytes in total.`);
      }
      inputs.push(input);
    }
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read Lookup reconciliation input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  const document = buildCliLookupReconciliation(inputs, context.now());
  if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? formatJsonDocument(document)
      : context.terminal(formatCliLookupReconciliation(document), args.color));
  }
  return EXIT_CODES.SUCCESS;
}

async function runTimelineCommand(
  args: Extract<HistoryCommandArguments, { action: 'timeline' }>,
  dependencies: HistoryCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Lookup observation timeline');
  if (args.field) context.setFailureLabel('Registration field history');
  const { MAX_LOOKUP_TIMELINE_INPUT_BYTES, buildCliLookupTimeline, formatCliLookupTimeline } = await import('./lookup-timeline.mts');
  const readTimelineInput = dependencies.readDiffInput
    || ((source: string) => context.readInput(source, MAX_SAVED_LOOKUP_INPUT_BYTES, 'Lookup timeline input'));
  const inputs: string[] = [];
  let totalBytes = 0;
  try {
    for (const source of args.sources) {
      const input = await readTimelineInput(source);
      totalBytes += Buffer.byteLength(input, 'utf8');
      if (totalBytes > MAX_LOOKUP_TIMELINE_INPUT_BYTES) {
        throw new CliUsageError(`Lookup timeline input is limited to ${MAX_LOOKUP_TIMELINE_INPUT_BYTES} bytes in total.`);
      }
      inputs.push(input);
    }
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read Lookup timeline input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  if (args.field) {
    const { buildCliFieldHistory, formatCliFieldHistory } = await import('./field-history.mts');
    const history = await buildCliFieldHistory(inputs, { field: args.field, domain: args.domain ?? null, generatedAt: context.now() });
    if (!args.quiet) context.writeStdout(args.output === 'json' ? formatJsonDocument(history) : context.terminal(formatCliFieldHistory(history), args.color));
    return EXIT_CODES.SUCCESS;
  }
  const document = buildCliLookupTimeline(inputs, context.now());
  if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? formatJsonDocument(document)
      : context.terminal(formatCliLookupTimeline(document), args.color));
  }
  return EXIT_CODES.SUCCESS;
}

async function runExportCommand(
  args: Extract<HistoryCommandArguments, { action: 'export' }>,
  dependencies: HistoryCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Evidence export');
  let input: string;
  try {
    input = dependencies.readExportInput
      ? await dependencies.readExportInput(args.source)
      : await context.readInput(args.source, MAX_SAVED_LOOKUP_INPUT_BYTES, 'Evidence export input');
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read evidence export input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  if (!input.trim()) throw new CliUsageError('export requires one lookup JSON file or a lookup document on stdin.');
  const { buildCliEvidenceExport, formatCliEvidenceExport } = await import('./export-evidence.mts');
  const loadEvidence = dependencies.loadEvidenceExport || (() => import('../lib/evidence-export.mts'));
  const evidenceModule = await loadEvidence();
  const document = buildCliEvidenceExport(input, evidenceModule, context.now());
  const output = args.format === 'markdown'
    ? (await import('./formatters/markdown.mts')).formatLookupEvidenceMarkdown(document, { includeAttribution: args.includeAttribution })
    : args.format === 'html'
      ? (await import('./formatters/html.mts')).formatLookupEvidenceHtml(document, { includeAttribution: args.includeAttribution })
      : formatCliEvidenceExport(document, args.compact);
  context.writeStdout(output);
  return EXIT_CODES.SUCCESS;
}

async function runPriorRegistrationCommand(
  args: Extract<HistoryCommandArguments, { action: 'prior-registration' }>,
  _dependencies: HistoryCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Prior registration review');
  const { buildCliPriorRegistration, formatCliPriorRegistration, MAX_PRIOR_REGISTRATION_SUPPORTING_BYTES } = await import('./prior-registration.mts');
  if (!args.certificateResults && !args.archiveHistory) throw new CliUsageError('prior-registration needs --ct-results, --archive-history or both.');
  const supporting = (path: string | null, label: string) => path
    ? context.readInput(path, MAX_PRIOR_REGISTRATION_SUPPORTING_BYTES, label) : Promise.resolve(null);
  const [registration, certificateResults, archiveHistory] = await Promise.all([
    context.readInput(args.source, MAX_SAVED_LOOKUP_INPUT_BYTES, 'Saved Lookup'),
    supporting(args.certificateResults, 'Certificate search result'),
    supporting(args.archiveHistory, 'Web archive history'),
  ]);
  const document = await buildCliPriorRegistration({ registration, certificateResults, archiveHistory }, context.now());
  if (!args.quiet) context.writeStdout(args.output === 'json'
    ? formatJsonDocument(document) : context.terminal(formatCliPriorRegistration(document), args.color));
  return EXIT_CODES.SUCCESS;
}

// Each handler loads its own reader, so opening one saved Lookup does not start the comparison and export modules.
const HISTORY_COMMAND_HANDLERS = Object.freeze({
  'mcp': runMcpCommand,
  'view': runViewCommand,
  'certificate-editions': runCertificateEditionsCommand,
  'diff': runRetainedDiffCommand,
  'reconcile': runReconciliationCommand,
  'timeline': runTimelineCommand,
  'prior-registration': runPriorRegistrationCommand,
  'export': runExportCommand,
} satisfies DiscriminatedCommandHandlerMap<
  HistoryCommandArguments,
  [HistoryCommandDependencies, CliCommandContext],
  number
>);

function runHistoryCommand(
  args: HistoryCommandArguments,
  dependencies: HistoryCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  return runDiscriminatedCommandHandler(HISTORY_COMMAND_HANDLERS, args, dependencies, context);
}

export { HISTORY_COMMAND_HANDLERS, runHistoryCommand };
