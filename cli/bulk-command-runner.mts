import { classifyQuery } from '../lib/classify.mts';
import { runUnifiedLookup } from '../lib/lookup.mts';
import type { CliArguments } from './arguments.mts';
import { createBulkCheckpointWriter } from './bulk-checkpoint.mts';
import {
  MAX_BULK_INPUT_BYTES,
  bulkLookupIdentity,
  parseBulkQueries,
  runBulkLookups,
  type BulkLookupResult,
} from './bulk.mts';
import { formatBulkCsv, formatBulkDomainList, formatBulkQueryList, selectBulkItems } from './bulk-output.mts';
import { boundedCliErrorMessage, CliUsageError } from './errors.mts';
import EXIT_CODES from './exit-codes.mts';
import { buildCliBulkDocument, formatJsonLines } from './formatters/json.mts';
import { formatJsonDocument } from '../packages/interchange/json-output.mts';
import { formatTerminalBulk } from './formatters/terminal.mts';
import { buildCollectionPreflight, formatCollectionPreflight } from './collection-preflight.mts';
import { evaluateCliFailPolicies, reportCliFailPolicies } from './fail-policy.mts';
import { readCliRiskProfile } from './risk-policy.mts';
import { formatCliJunit } from './ci-report.mts';
import { createCliProgressEvents } from './progress-events.mts';
import type { CliCommandContext, LookupDependency } from './runner-types.mts';

export type BulkCommandDependencies = {
  now?: () => string;
  signal?: AbortSignal;
  readBulkInput?: (source?: string | null) => string | Promise<string>;
  classifyQuery?: typeof classifyQuery;
  runUnifiedLookup?: LookupDependency;
  createBulkCheckpointWriter?: typeof createBulkCheckpointWriter;
};

type BulkCommandArguments = Extract<CliArguments, { action: 'bulk' }>;

async function runBulkCommand(
  args: BulkCommandArguments,
  dependencies: BulkCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  const eventProgress = createCliProgressEvents(context.stderr, {
    command: 'bulk',
    enabled: args.events,
    ...(dependencies.now ? { now: dependencies.now } : {}),
  });
  context.setEventProgress(eventProgress);
  eventProgress.emit({ event: 'started' });

  let input: string;
  try {
    input = dependencies.readBulkInput
      ? await dependencies.readBulkInput(args.source)
      : await context.readInput(args.source, MAX_BULK_INPUT_BYTES, 'Bulk input');
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read bulk input: ${boundedCliErrorMessage(error, 'Input could not be read')}`, 'input_unavailable');
  }

  const parsed = parseBulkQueries(input, { deep: args.deep });
  const classify = dependencies.classifyQuery || classifyQuery;
  if (args.plan) {
    const targets = new Set<string>();
    let invalid = 0;
    for (const query of parsed.queries) {
      try { targets.add(bulkLookupIdentity(classify(query))); }
      catch { invalid++; }
    }
    const document = buildCollectionPreflight({
      command: 'bulk', targetCount: targets.size,
      bulkRows: { unique: parsed.queries.length, invalid, duplicates: parsed.duplicates },
      deep: args.deep, concurrency: args.concurrency, output: args.output, checkpoint: false,
    });
    context.writeStdout(args.output === 'json' ? formatJsonDocument(document) : context.terminal(formatCollectionPreflight(document), args.color));
    return EXIT_CODES.SUCCESS;
  }
  const riskProfile = await readCliRiskProfile(args.brandProfileSource, context.readInput, args.brandProfileId);
  const checkpointWriter = dependencies.createBulkCheckpointWriter || createBulkCheckpointWriter;
  const checkpoint = args.checkpoint
    ? await checkpointWriter({
        path: args.checkpoint,
        queries: parsed.queries,
        deep: args.deep,
        resume: args.resume,
        classifyQuery: classify,
        ...(dependencies.now ? { now: dependencies.now } : {}),
      })
    : null;
  // Streaming writes each selected record once, as it settles; buffered output keeps input order.
  const streaming = args.stream === true && args.output === 'jsonl' && !args.quiet;
  const streamMetadata = { deep: args.deep, duplicates: parsed.duplicates, collectedTotal: parsed.queries.length, filter: args.filter };
  const streamed = new Set<number>();
  let streamFailure: Error | null = null;
  const streamItem = (item: BulkLookupResult) => {
    if (!streaming || streamFailure || streamed.has(item.index)) return;
    streamed.add(item.index);
    if (!selectBulkItems([item], args.filter).length) return;
    try { context.writeStdout(formatJsonLines([item], { ...streamMetadata, generatedAt: context.now() })); }
    catch {
      streamFailure = new Error('Bulk result output could not be written.');
      throw streamFailure;
    }
  };
  let completed = checkpoint?.initialResults.length || 0;
  const resumedItems = new Map((checkpoint?.initialResults ?? []).map((item) => [item.index, item]));
  const settledItems = new Map<number, BulkLookupResult>();
  let items: Awaited<ReturnType<typeof runBulkLookups>>;
  let checkpointFailure: unknown = null;
  try {
    for (const item of checkpoint?.initialResults ?? []) streamItem(item);
    const indicator = context.beginProgress(`Collecting 0 of ${parsed.queries.length} targets`);
    if (completed) indicator.update(`Resumed ${completed} of ${parsed.queries.length} targets`);
    items = await runBulkLookups(parsed.queries, {
      deep: args.deep,
      concurrency: args.concurrency,
      classifyQuery: classify,
      runUnifiedLookup: dependencies.runUnifiedLookup || runUnifiedLookup,
      ...(checkpoint ? { initialResults: checkpoint.initialResults } : {}),
      ...(dependencies.signal ? { signal: dependencies.signal } : {}),
      onItemSettled: (item) => {
        const observed = {
          ...item,
          observedAt: context.now(),
          collectionOrigin: 'current_run' as const,
        };
        settledItems.set(item.index, observed);
        checkpoint?.record(observed);
        completed += 1;
        indicator.update(`Collected ${completed} of ${parsed.queries.length} targets`);
        eventProgress.emit({ event: 'item_settled', index: item.index, ok: item.ok });
        streamItem(observed);
      },
    });
    items = items.map((item) => resumedItems.get(item.index) ?? settledItems.get(item.index) ?? {
      ...item,
      observedAt: null,
      collectionOrigin: 'current_run' as const,
    });
    // Records that never reached the settle callback, such as cancelled rows, still close the stream.
    for (const item of items) streamItem(item);
    if (streamFailure) throw streamFailure;
  } finally {
    try {
      context.endProgress();
    } finally {
      try { await checkpoint?.flush(); } catch (error) { checkpointFailure = error; }
    }
    if (checkpointFailure) {
      eventProgress.emit({ event: 'warning', state: 'checkpoint_unavailable' });
      if (!eventProgress.enabled) {
        context.writeStderr(`Checkpoint warning: ${boundedCliErrorMessage(checkpointFailure, 'Checkpoint could not be written')}. The latest progress may not be saved.\n`);
      }
    }
  }

  const metadata = {
    deep: args.deep,
    duplicates: parsed.duplicates,
    generatedAt: context.now(),
    collectedTotal: items.length,
    filter: args.filter,
  };
  const policyFindings = evaluateCliFailPolicies(buildCliBulkDocument(items, { ...metadata, filter: 'all' }), args.failOn || [], riskProfile);
  const selectedItems = selectBulkItems(items, args.filter);
  const selectedDocument = buildCliBulkDocument(selectedItems, metadata);
  if (!args.quiet) {
    if (args.output === 'json') context.writeStdout(formatJsonDocument(selectedDocument));
    else if (args.output === 'junit') context.writeStdout(formatCliJunit(selectedDocument));
    else if (args.output === 'jsonl') { if (!streaming) context.writeStdout(formatJsonLines(selectedItems, metadata)); }
    else if (args.output === 'csv') context.writeStdout(formatBulkCsv(selectedItems));
    else if (args.output === 'csv_metadata') context.writeStdout(formatBulkCsv(selectedItems, selectedDocument));
    else if (args.output === 'domains') context.writeStdout(formatBulkDomainList(selectedItems));
    else if (args.output === 'queries') context.writeStdout(formatBulkQueryList(selectedItems));
    else context.writeStdout(context.terminal(formatTerminalBulk(selectedItems, metadata), args.color));
  }
  reportCliFailPolicies(policyFindings, context.writeStderr, eventProgress);
  const exitCode = checkpointFailure || items.some((item) => !item.ok) || policyFindings.length
    ? EXIT_CODES.PARTIAL_FAILURE
    : EXIT_CODES.SUCCESS;
  eventProgress.emit({ event: 'completed', exitCode });
  return exitCode;
}

export { runBulkCommand };
