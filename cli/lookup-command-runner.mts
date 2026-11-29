import { abortable } from '../lib/abort.mts';
import { classifyQuery } from '../lib/classify.mts';
import { runUnifiedLookup, type LookupOptions } from '../lib/lookup.mts';
import { plannedLookupProgressSources } from '../lib/lookup-source-progress.mts';
import type { CliArguments } from './arguments.mts';
import { CliUsageError } from './errors.mts';
import EXIT_CODES from './exit-codes.mts';
import { buildCliEvidenceExport } from './export-evidence.mts';
import { formatLookupEvidenceHtml } from './formatters/html.mts';
import { buildCliLookupDocument, formatJsonDocument } from './formatters/json.mts';
import { formatLookupEvidenceMarkdown } from './formatters/markdown.mts';
import { formatTerminalLookup } from './formatters/terminal.mts';
import { buildCliLookupPlan, formatCliLookupPlan } from './lookup-plan.mts';
import { createCliProgressEvents } from './progress-events.mts';
import type { CliCommandContext, LookupDependency } from './runner-types.mts';
import type { BoundedTextStream } from './bulk.mts';
import type { TerminalEnvironment } from './terminal-presentation.mts';
import { serializeCliLookupDocument, type UnknownRecord } from './saved-lookup.mts';
import { lookupStrictExitFindings } from './strict-exit.mts';
import { evaluateCliFailPolicies, reportCliFailPolicies } from './fail-policy.mts';
import { readCliRiskProfile } from './risk-policy.mts';
import { formatCliJunit } from './ci-report.mts';
import { browseLookupOperation, canBrowseLookup } from './lookup-browser.mts';
import { writePrivateFile } from './output-file.mts';
import { prepareLookupCollectionTarget, prepareSelectedLookupUrl } from '../packages/evidence/lookup-target.mts';
import type { LookupCollectionReceipt } from '../packages/evidence/lookup-collection-receipt.mts';
import { MAX_CLI_SOURCE_CACHE_BYTES, MAX_RETAINED_SOURCE_EDITION_BYTES } from '../packages/contracts/retained-source-edition.mts';
import { admitRetainedSourceData, type LookupSourceEditions } from '../lib/retained-source-data.mts';
import { SOURCE_EDITION_DIGEST } from '../packages/evidence/retained-source-edition.mts';

export type LookupCommandDependencies = {
  stdin?: BoundedTextStream;
  environment?: TerminalEnvironment;
  now?: () => string;
  signal?: AbortSignal;
  classifyQuery?: typeof classifyQuery;
  runUnifiedLookup?: LookupDependency;
  canBrowseLookup?: typeof canBrowseLookup;
  browseLookupOperation?: typeof browseLookupOperation;
  writePrivateFile?: typeof writePrivateFile;
  loadEvidenceExport?: () => Promise<typeof import('../lib/evidence-export.mts')>;
};

type LookupCommandArguments = Extract<CliArguments, { action: 'lookup' }>;

async function runLookupCommand(
  args: LookupCommandArguments,
  dependencies: LookupCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  const browserInput = dependencies.stdin || process.stdin;
  const browserEnvironment = dependencies.environment || process.env;
  if (args.browse === true) {
    if (!args.query) throw new CliUsageError('--browse requires a positional target because interactive stdin is reserved for navigation.');
    const supportsBrowser = dependencies.canBrowseLookup || canBrowseLookup;
    if (!supportsBrowser(browserInput, context.stdout, browserEnvironment)) {
      throw new CliUsageError('--browse requires interactive terminal input and output. Use ordinary terminal output or --json when redirecting.');
    }
  }
  const eventProgress = createCliProgressEvents(context.stderr, {
    command: 'lookup',
    enabled: args.events,
    ...(dependencies.now ? { now: dependencies.now } : {}),
  });
  context.setEventProgress(eventProgress);
  eventProgress.emit({ event: 'started' });
  const input = args.query || await context.readSingleInput();
  if (!input) throw new CliUsageError('lookup requires one domain, IP address, or ASN as an argument or on stdin.', 'missing_input');
  const classify = dependencies.classifyQuery || classifyQuery;
  const executeLookup = dependencies.runUnifiedLookup || runUnifiedLookup;
  let classified;
  let query: string;
  let selectedUrl: string | undefined;
  try {
    query = prepareLookupCollectionTarget(input);
    classified = classify(query);
    if (args.exactUrl) {
      if (!args.deep || classified.type !== 'domain') throw new TypeError();
      selectedUrl = prepareSelectedLookupUrl(input, classified.inputHostname);
    }
  } catch {
    throw new CliUsageError(args.exactUrl ? '--exact-url requires --deep and an HTTP(S) domain URL without credentials or a custom port.' : 'Invalid domain, IP address, ASN or credential-free HTTP(S) URL.');
  }
  if ((args.output === 'markdown' || args.output === 'html') && classified.type !== 'domain') {
    throw new CliUsageError('Markdown and HTML reports support domain lookups only.');
  }

  if (args.plan) {
    const plan = buildCliLookupPlan(query, classified, args.deep, Boolean(selectedUrl));
    context.writeStdout(args.output === 'json'
      ? formatJsonDocument(plan)
      : context.terminal(formatCliLookupPlan(plan), args.color));
    return EXIT_CODES.SUCCESS;
  }
  const riskProfile = await readCliRiskProfile(args.brandProfileSource, context.readInput, args.brandProfileId);
  let sourceEditions: LookupSourceEditions | undefined;
  if (args.sourceEdition) {
    if (classified.type !== 'domain' || args.sourceEdition.path === '-' || !SOURCE_EDITION_DIGEST.test(args.sourceEdition.digest)) {
      throw new CliUsageError('--source-edition requires a local file, its sha256: digest and a Deep domain Lookup.');
    }
    try {
      const text = await context.readInput(args.sourceEdition.path, MAX_RETAINED_SOURCE_EDITION_BYTES, 'Source edition');
      const edition = await admitRetainedSourceData({ text, digest: args.sourceEdition.digest }, undefined, new Date(context.now()));
      dependencies.signal?.throwIfAborted();
      if (!edition.current || edition.source === 'infrastructure') throw new TypeError();
      sourceEditions = edition.source === 'sslbl' ? { sslbl: edition.data }
        : edition.source === 'kev' ? { kev: edition.data } : { registrar: edition.data };
    } catch {
      dependencies.signal?.throwIfAborted();
      throw new CliUsageError('Could not verify a current Lookup edition from that file and digest. No collection was started.');
    }
  }
  if (args.sourceCache) {
    if (classified.type !== 'domain' || args.sourceCache === '-') {
      throw new CliUsageError('--source-cache requires a local cache file and a Deep domain Lookup.');
    }
    try {
      const { readSourceCache } = await import('./source-cache.mts');
      const text = await context.readInput(args.sourceCache, MAX_CLI_SOURCE_CACHE_BYTES, 'Source edition cache');
      const { admitted } = await readSourceCache(text, new Date(context.now()));
      dependencies.signal?.throwIfAborted();
      if (!admitted) context.writeStderr('No edition has been accepted in this cache; using bundled data.\n');
      else if (!admitted.current) throw new TypeError();
      else sourceEditions = admitted.source === 'sslbl' ? { sslbl: admitted.data } : { kev: admitted.data };
    } catch {
      dependencies.signal?.throwIfAborted();
      throw new CliUsageError('Could not verify a current Lookup edition from that cache. No collection was started.');
    }
  }

  let documentGeneratedAt = '';
  const buildDocument = ({ result, collectionReceipt }: Readonly<{ result: unknown; collectionReceipt: LookupCollectionReceipt | undefined }>) => {
    documentGeneratedAt = context.now();
    return buildCliLookupDocument(
      query,
      classified,
      result as UnknownRecord,
      documentGeneratedAt,
      args.deep ? 'deep' : 'fast',
      {
        collectionReceipt,
        ...(args.observerLabel ? { observerLabel: args.observerLabel } : {}),
        ...(args.vantageLabel ? { vantageLabel: args.vantageLabel } : {}),
      },
    );
  };
  const collect = (
    signal: AbortSignal | undefined,
    onSourceSettled: NonNullable<LookupOptions['onSourceSettled']>,
  ) => abortable(async () => {
    let collectionReceipt: LookupCollectionReceipt | undefined;
    const result = await executeLookup(classified, {
      fast: !args.deep,
      compact: false,
      ...(sourceEditions ? { sourceEditions } : {}),
      onCollectionReceipt: value => { collectionReceipt = value; },
      ...(signal ? { signal } : {}),
      ...(args.deep ? {
        ...(selectedUrl ? { selectedUrl } : {}),
        onSourceSettled: settlement => {
          onSourceSettled(settlement);
          eventProgress.emit({ event: 'source_settled', source: settlement.source, state: settlement.state });
        },
      } : {}),
    });
    signal?.throwIfAborted();
    return { result, collectionReceipt };
  }, signal);
  let document: UnknownRecord;
  if (args.browse === true) {
    const browse = dependencies.browseLookupOperation || browseLookupOperation;
    document = await browse({
      input: browserInput,
      output: context.stdout,
      environment: browserEnvironment,
      color: args.color,
      ...(args.palette ? { palette: args.palette } : {}),
      query,
      mode: args.deep ? 'deep' : 'fast',
      plannedSources: args.deep ? plannedLookupProgressSources(classified) : [],
      ...(dependencies.signal ? { signal: dependencies.signal } : {}),
      collect: async ({ signal, onSourceSettled }) => {
        return buildDocument(await collect(signal, onSourceSettled));
      },
    });
    if (args.saveLookup) {
      if (dependencies.signal?.aborted) {
        throw dependencies.signal.reason || new DOMException('Aborted', 'AbortError');
      }
      const save = dependencies.writePrivateFile || writePrivateFile;
      await save(args.saveLookup, serializeCliLookupDocument(document), {
        existingFileMessage: 'Saved Lookup file already exists. Choose a new --save-lookup path or remove the existing file explicitly.',
        beforePublish: async () => { dependencies.signal?.throwIfAborted(); },
      });
      context.writeStderr('Saved the completed private Lookup JSON. It can contain raw public registry and WHOIS responses plus target and collection context; review it before sharing.\n');
    }
  } else {
    const indicator = context.beginProgress(args.deep
      ? 'Collecting deep Lookup evidence'
      : 'Collecting registration evidence');
    let settledSources = 0;
    let result: Awaited<ReturnType<typeof collect>>;
    try {
      result = await collect(dependencies.signal, settlement => {
        settledSources += 1;
        indicator.update(
          `Collected ${settledSources} source${settledSources === 1 ? '' : 's'} · ${settlement.source.replaceAll('_', ' ')} ${settlement.state}`,
        );
      });
    } finally {
      context.endProgress();
    }
    document = buildDocument(result);
  }
  const strictFindings = args.strictExit ? lookupStrictExitFindings(document) : [];
  const policyFindings = evaluateCliFailPolicies(document, args.failOn || [], riskProfile);
  if (!args.quiet) {
    if (args.output === 'json') context.writeStdout(serializeCliLookupDocument(document));
    else if (args.output === 'junit') context.writeStdout(formatCliJunit(document));
    else if (args.output === 'markdown' || args.output === 'html') {
      const loadEvidence = dependencies.loadEvidenceExport || (() => import('../lib/evidence-export.mts'));
      const evidenceModule = await loadEvidence();
      const report = buildCliEvidenceExport(JSON.stringify(document), evidenceModule, documentGeneratedAt);
      context.writeStdout(args.output === 'markdown'
        ? formatLookupEvidenceMarkdown(report, { includeAttribution: args.includeAttribution })
        : formatLookupEvidenceHtml(report, { includeAttribution: args.includeAttribution }));
    } else if (args.browse !== true) {
      context.writeStdout(context.terminal(formatTerminalLookup(document, { detail: args.detail }), args.color));
    }
  }

  const exitCode = strictFindings.length || policyFindings.length ? EXIT_CODES.PARTIAL_FAILURE : EXIT_CODES.SUCCESS;
  if (strictFindings.length && !args.events) {
    context.writeStderr(`Strict exit: ${strictFindings.length} requested source state${strictFindings.length === 1 ? '' : 's'} were incomplete.\n`);
  }
  reportCliFailPolicies(policyFindings, context.writeStderr, eventProgress);
  eventProgress.emit({ event: 'completed', exitCode });
  return exitCode;
}

export { runLookupCommand };
