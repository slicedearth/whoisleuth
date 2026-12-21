import { abortable } from '../lib/abort.mts';
import type { ClassifiedQuery } from '../lib/classify.mts';
import { runUnifiedLookup, type LookupOptions } from '../lib/lookup.mts';
import { plannedLookupProgressSources } from '../lib/lookup-source-progress.mts';
import { admitRetainedSourceData, type LookupSourceEditions } from '../lib/retained-source-data.mts';
import { MAX_CLI_SOURCE_CACHE_BYTES, MAX_RETAINED_SOURCE_EDITION_BYTES } from '../packages/contracts/retained-source-edition.mts';
import type { LookupCollectionReceipt } from '../packages/evidence/lookup-collection-receipt.mts';
import { SOURCE_EDITION_DIGEST } from '../packages/evidence/retained-source-edition.mts';
import { formatCliJunit } from './ci-report.mts';
import { CliUsageError } from './errors.mts';
import EXIT_CODES from './exit-codes.mts';
import { buildCliEvidenceExport } from './export-evidence.mts';
import { evaluateCliFailPolicies, reportCliFailPolicies } from './fail-policy.mts';
import { formatLookupEvidenceHtml } from './formatters/html.mts';
import { buildCliLookupDocument } from './formatters/json.mts';
import { formatLookupEvidenceMarkdown } from './formatters/markdown.mts';
import { formatTerminalLookup } from './formatters/terminal.mts';
import { plainSavedLookup } from './formatters/lookup-reading.mts';
import { browseLookupOperation } from './lookup-browser.mts';
import type { LookupCommandArguments, LookupCommandDependencies } from './lookup-command-runner.mts';
import { writePrivateFile } from './output-file.mts';
import type { CliProgressEvents } from './progress-events.mts';
import { lookupStage } from './progress.mts';
import { readCliRiskProfile } from './risk-policy.mts';
import type { CliCommandContext } from './runner-types.mts';
import { serializeCliLookupDocument, type UnknownRecord } from './saved-lookup.mts';
import { lookupStrictExitFindings } from './strict-exit.mts';

export async function runLookupCollection(
  args: LookupCommandArguments,
  dependencies: LookupCommandDependencies,
  context: CliCommandContext,
  target: Readonly<{ query: string; classified: ClassifiedQuery; selectedUrl: string | undefined }>,
  eventProgress: CliProgressEvents,
): Promise<number> {
  const { query, classified, selectedUrl } = target;
  const executeLookup = dependencies.runUnifiedLookup || runUnifiedLookup;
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
      if (!admitted) {
        const reason = 'No edition has been accepted in this cache; using bundled data.';
        if (eventProgress.enabled) eventProgress.emit({ event: 'warning', reason });
        else context.writeStderr(`${reason}\n`);
      } else if (!admitted.current) throw new TypeError();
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
      input: dependencies.stdin || process.stdin,
      output: context.stdout,
      environment: dependencies.environment || process.env,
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
    const pending = new Set(args.deep ? plannedLookupProgressSources(classified) : []);
    const indicator = context.beginProgress(args.deep
      ? `Collecting deep Lookup evidence · ${pending.size} pending`
      : 'Collecting registration evidence');
    let result: Awaited<ReturnType<typeof collect>>;
    try {
      result = await collect(dependencies.signal, settlement => {
        if (!pending.delete(settlement.source)) return;
        indicator.update(
          `${settlement.source.replaceAll('_', ' ')} ${lookupStage(settlement)} · ${settlement.state} · ${pending.size} pending`,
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
      const report = args.reading === 'plain' ? plainSavedLookup(document)
        : formatTerminalLookup(document, { detail: args.reading === 'linear' ? 'verbose' : args.detail });
      context.writeStdout(context.terminal(report, args.color));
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
