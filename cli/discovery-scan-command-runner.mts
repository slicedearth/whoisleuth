import { classifyQuery } from '../lib/classify.mts';
import { normalizeSelectedDnsResolvers } from '../lib/dns-resolver-selection.mts';
import { runUnifiedLookup } from '../lib/lookup.mts';
import type { CliArguments } from './arguments.mts';
import { createBulkCheckpointWriter } from './bulk-checkpoint.mts';
import type { BulkCollectionContext, BulkLookupResult } from './bulk.mts';
import {
  buildDiscoveryScanDocument,
  formatDiscoveryScanCsv,
  formatDiscoveryScanDomains,
  formatDiscoveryScanJsonLines,
  formatTerminalDiscoveryScan,
  parseDiscoveryScanAllowlist,
  runDiscoveryScanChunks,
} from './discovery-scan.mts';
import { updateDiscoveryObservationSnapshot } from './discovery-observation-snapshot.mts';
import { generateDiscoveryCandidates } from './discovery-workflow.mts';
import { boundedCliErrorMessage, CliUsageError } from './errors.mts';
import EXIT_CODES from './exit-codes.mts';
import { formatJsonDocument } from '../packages/interchange/json-output.mts';
import { createCliProgressEvents } from './progress-events.mts';
import { buildCollectionPreflight, formatCollectionPreflight } from './collection-preflight.mts';
import { evaluateCliFailPolicies, reportCliFailPolicies } from './fail-policy.mts';
import { readCliRiskProfile } from './risk-policy.mts';
import { preflightPrivateOutput } from './output-file.mts';
import type { CliCommandContext, LookupDependency } from './runner-types.mts';
import type { DiscoveryDependencies } from './discovery-workflow.mts';

export type DiscoveryScanCommandDependencies = DiscoveryDependencies & {
  now?: () => string;
  signal?: AbortSignal;
  readDiscoveryAllowlist?: (source: string) => string | Promise<string>;
  classifyQuery?: typeof classifyQuery;
  runUnifiedLookup?: LookupDependency;
  createBulkCheckpointWriter?: typeof createBulkCheckpointWriter;
};

type DiscoveryScanArguments = Extract<CliArguments, { action: 'discover-scan' }>;

async function readAllowlist(
  source: string | null,
  dependencies: DiscoveryScanCommandDependencies,
  context: CliCommandContext,
  classify: typeof classifyQuery,
): Promise<Set<string>> {
  if (!source) return new Set<string>();
  try {
    const text = dependencies.readDiscoveryAllowlist
      ? await dependencies.readDiscoveryAllowlist(source)
      : await context.readInput(source, 64 * 1024, 'Discovery scan allowlist');
    return parseDiscoveryScanAllowlist(text, classify);
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read discovery scan allowlist: ${boundedCliErrorMessage(error, 'Input could not be read')}`, 'input_unavailable');
  }
}

async function runDiscoveryScanCommand(
  args: DiscoveryScanArguments,
  dependencies: DiscoveryScanCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  const eventProgress = createCliProgressEvents(context.stderr, {
    command: 'discover-scan',
    enabled: args.events,
    ...(dependencies.now ? { now: dependencies.now } : {}),
  });
  context.setEventProgress(eventProgress);
  eventProgress.emit({ event: 'started' });

  let resolverServers: string[] = [];
  if (args.resolverText) {
    try {
      resolverServers = normalizeSelectedDnsResolvers(args.resolverText);
    } catch (error) {
      throw new CliUsageError(boundedCliErrorMessage(error, 'Invalid DNS resolver selection'));
    }
  }

  const { metadata: generationMetadata, result } = await generateDiscoveryCandidates(args, dependencies, context);
  const candidates = result.candidates
    .filter((candidate) => typeof candidate.domain === 'string' && candidate.domain.length > 0)
    .slice(0, args.scanLimit);
  if (!candidates.length) throw new CliUsageError('discover-scan did not generate any valid candidates to collect.');
  const queries = candidates.map((candidate) => String(candidate.domain));
  if (args.plan) {
    const document = buildCollectionPreflight({
      command: 'discover-scan', targetCount: queries.length,
      deep: args.deep, concurrency: args.concurrency, output: args.output, checkpoint: false,
      customResolvers: Boolean(args.resolverText), allowlist: Boolean(args.allowlistSource),
    });
    context.writeStdout(args.output === 'json' ? formatJsonDocument(document) : context.terminal(formatCollectionPreflight(document), args.color));
    return EXIT_CODES.SUCCESS;
  }
  const riskProfile = await readCliRiskProfile(args.brandProfileSource, context.readInput, args.brandProfileId);
  const classify = dependencies.classifyQuery || classifyQuery;
  const allowlist = await readAllowlist(args.allowlistSource, dependencies, context, classify);
  if (args.observationSnapshot) await preflightPrivateOutput(args.observationSnapshot, true);
  const checkpointWriter = dependencies.createBulkCheckpointWriter || createBulkCheckpointWriter;
  const collectionContext: BulkCollectionContext = resolverServers.length
    ? { dnsResolver: 'analyst_selected', resolverServers: [...resolverServers] }
    : { dnsResolver: 'system_default', resolverServers: [] };
  const checkpoint = args.checkpoint
    ? await checkpointWriter({
        path: args.checkpoint,
        queries,
        deep: args.deep,
        resume: args.resume,
        classifyQuery: classify,
        ...(dependencies.now ? { now: dependencies.now } : {}),
      })
    : null;
  for (const item of checkpoint?.initialResults ?? []) {
    const retainedContext = item.collectionContext;
    const contextMatches = retainedContext
      ? retainedContext.dnsResolver === collectionContext.dnsResolver
        && retainedContext.resolverServers.length === collectionContext.resolverServers.length
        && retainedContext.resolverServers.every((server, index) => server === collectionContext.resolverServers[index])
      : collectionContext.dnsResolver === 'system_default';
    if (!contextMatches) {
      await checkpoint?.flush();
      throw new CliUsageError('Bulk checkpoint collection context does not match the current DNS resolver selection.');
    }
    if (item.observedAt === null || item.observedAt === undefined) {
      await checkpoint?.flush();
      throw new CliUsageError('Discovery resume requires an observation time for every retained checkpoint result.', 'missing_input');
    }
  }
  let completed = checkpoint?.initialResults.length || 0;
  const resumedItems = new Map((checkpoint?.initialResults ?? []).map((item) => [item.index, item]));
  const settledItems = new Map<number, BulkLookupResult>();
  let checkpointFailure: unknown = null;
  let items;
  try {
    const indicator = context.beginProgress(`Collecting 0 of ${queries.length} generated candidates`);
    if (completed) indicator.update(`Resumed ${completed} of ${queries.length} generated candidates`);
    items = await runDiscoveryScanChunks(queries, {
      deep: args.deep,
      chunkSize: args.chunkSize,
      concurrency: args.concurrency,
      classifyQuery: classify,
      runUnifiedLookup: dependencies.runUnifiedLookup || runUnifiedLookup,
      ...(resolverServers.length ? { dnsResolverServers: resolverServers } : {}),
      ...(checkpoint ? { initialResults: checkpoint.initialResults } : {}),
      ...(dependencies.signal ? { signal: dependencies.signal } : {}),
      onItemSettled: (item) => {
        const observed = {
          ...item,
          observedAt: context.now(),
          collectionOrigin: 'current_run' as const,
          collectionContext,
        };
        settledItems.set(item.index, observed);
        checkpoint?.record(observed);
        completed += 1;
        indicator.update(`Collected ${completed} of ${queries.length} generated candidates`);
        eventProgress.emit({ event: 'item_settled', index: item.index, ok: item.ok });
      },
    });
    items = items.map((item) => resumedItems.get(item.index) ?? settledItems.get(item.index) ?? {
      ...item,
      observedAt: null,
      collectionOrigin: 'current_run' as const,
      collectionContext,
    });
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

  const snapshot = args.observationSnapshot
    ? await updateDiscoveryObservationSnapshot(
        args.observationSnapshot,
        candidates,
        items,
        { deep: args.deep, resolverServers },
        generationMetadata.generatedAt,
      )
    : null;
  const metadata = {
    generatedAt: generationMetadata.generatedAt,
    seed: generationMetadata.seed,
    preset: generationMetadata.preset,
    keyboardLayout: generationMetadata.keyboardLayout,
    tlds: generationMetadata.tlds,
    mutationFamilies: generationMetadata.mutationFamilies,
    generatedCandidateCount: result.candidates.length,
    selectedCandidateCount: candidates.length,
    scanLimit: args.scanLimit,
    chunkSize: args.chunkSize,
    concurrency: args.concurrency,
    deep: args.deep,
    filter: 'all' as const,
    resolverServers,
  };
  // Policies describe the complete collected run, including restored results,
  // source diagnostics and candidate context, before presentation selection.
  const collectedDocument = buildDiscoveryScanDocument(candidates, items, metadata, allowlist, snapshot);
  const policyFindings = evaluateCliFailPolicies(collectedDocument, args.failOn || [], riskProfile);
  const document = args.filter === 'all' ? collectedDocument
    : buildDiscoveryScanDocument(candidates, items, { ...metadata, filter: args.filter }, allowlist, snapshot);
  if (!args.quiet) {
    if (args.output === 'json') context.writeStdout(formatJsonDocument(document));
    else if (args.output === 'jsonl') context.writeStdout(formatDiscoveryScanJsonLines(document));
    else if (args.output === 'csv') context.writeStdout(formatDiscoveryScanCsv(document));
    else if (args.output === 'csv_metadata') context.writeStdout(formatDiscoveryScanCsv(document, true));
    else if (args.output === 'domains') context.writeStdout(formatDiscoveryScanDomains(document));
    else context.writeStdout(context.terminal(formatTerminalDiscoveryScan(document), args.color));
  }
  reportCliFailPolicies(policyFindings, context.writeStderr, eventProgress);
  const exitCode = checkpointFailure || items.some((item) => !item.ok) || policyFindings.length
    ? EXIT_CODES.PARTIAL_FAILURE
    : EXIT_CODES.SUCCESS;
  eventProgress.emit({ event: 'completed', exitCode });
  return exitCode;
}

export { runDiscoveryScanCommand };
