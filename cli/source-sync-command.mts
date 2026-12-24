import type { CliArguments } from './arguments.mts';
import type { CliCommandContext } from './runner-types.mts';
import EXIT_CODES from './exit-codes.mts';
import { CliUsageError } from './errors.mts';
import { readSourceCache, writeSourceCache } from './source-cache.mts';
import { prepareLocalDocumentWrite } from './local-document-checkpoint.mts';
import { isAutomaticSourceId, MAX_CLI_SOURCE_CACHE_BYTES, MAX_RETAINED_SOURCE_EDITION_BYTES, MIN_SOURCE_CHECK_INTERVAL_MS } from '../packages/contracts/retained-source-edition.mts';
import { admitRetainedSourceData, type EditionFile } from '../lib/retained-source-data.mts';
import { digestSourceEdition } from '../packages/evidence/retained-source-edition.mts';
import { assessAutomaticSourceEdition, readAutomaticPublisher, SourcePublisherUnavailable } from '../lib/retained-source-refresh.mts';
import { observeReviewCandidate } from '../lib/retained-source-candidates.mts';
import type { safeFetchDetailed } from '../lib/safe-fetch.mts';

export type SourceSyncDependencies = Readonly<{ sourcePublisherFetch?: typeof safeFetchDetailed; signal?: AbortSignal }>;

export async function runSourceSync(
  args: Extract<CliArguments, { action: 'sources' }>, dependencies: SourceSyncDependencies, context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Source sync');
  const { source, destinationFile } = args;
  if (source === 'sslbl') {
    context.writeStderr('SSLBL is historical only. No request was made and no file was changed. Use view with an existing cache for offline review.\n');
    return EXIT_CODES.PARTIAL_FAILURE;
  }
  if (!destinationFile || destinationFile === '-') throw new CliUsageError('Select one local source edition output file, not standard input.');
  const now = new Date(context.now());
  const parent = dependencies.signal;
  const fetcher = dependencies.sourcePublisherFetch;
  const automatic = isAutomaticSourceId(source);
  const bound = automatic ? MAX_CLI_SOURCE_CACHE_BYTES : MAX_RETAINED_SOURCE_EDITION_BYTES;
  const selected = await prepareLocalDocumentWrite({ destination: destinationFile, source: null, force: true, label: 'Source edition',
    maximumInputBytes: bound, maximumOutputBytes: bound, ...(parent ? { signal: parent } : {}) });
  function success(state: 'not due' | 'unchanged' | 'updated' | 'staged for review', file: EditionFile | null): number {
    if (!args.quiet) context.writeStdout(`${source}: ${state}${file ? ` · ${file.digest}` : ''}\n`);
    return EXIT_CODES.SUCCESS;
  }
  function held(reason: string): number {
    context.writeStderr(`${source}: ${reason}; no edition was replaced.\n`);
    return EXIT_CODES.PARTIAL_FAILURE;
  }
  try {
    const existing = selected.destinationInput;
    let prior: EditionFile | null = null;
    try {
      if (existing !== null && automatic) {
        const { cache, attempt } = await readSourceCache(existing, now, source);
        prior = cache.current;
        if (now.getTime() - attempt < MIN_SOURCE_CHECK_INTERVAL_MS) return success('not due', prior);
      } else if (existing !== null) {
        prior = { text: existing, digest: await digestSourceEdition(existing) };
        await admitRetainedSourceData(prior, source, now);
      }
    } catch {
      parent?.throwIfAborted();
      throw new CliUsageError('The existing file is not a valid source cache or edition for this publisher. It was not changed.');
    }
    parent?.throwIfAborted();
    const signal = parent ? AbortSignal.any([parent, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000);
    let result;
    if (automatic) {
      const cache = { source, lastAttemptAt: now.toISOString(), current: prior };
      // Record admission before downloading so a failed or skipped update cannot
      // trigger repeated publisher requests on immediate scheduler reruns.
      await selected.checkpoint(writeSourceCache(cache));
      try {
        const download = AbortSignal.any([signal, AbortSignal.timeout(8_000)]);
        result = await assessAutomaticSourceEdition(source, await readAutomaticPublisher(source, download, fetcher), prior, now);
      } catch (error) {
        parent?.throwIfAborted();
        return held(error instanceof SourcePublisherUnavailable || signal.aborted || (error instanceof Error && error.name === 'TimeoutError')
          ? 'publisher unavailable' : 'publisher response could not be verified');
      }
      if (result === 'unchanged') return success('unchanged', prior);
      if ('reason' in result) return held(`review required (${result.reason.replaceAll('_', ' ')})`);
      await selected.publish(writeSourceCache({ ...cache, current: result }));
      return success('updated', result);
    }
    try {
      result = await observeReviewCandidate(source, prior, { now, signal, ...(fetcher ? { fetcher } : {}) });
    } catch (error) {
      parent?.throwIfAborted();
      if (signal.aborted) return held('publisher unavailable');
      throw error;
    }
    if (result === 'unavailable') return held('publisher unavailable');
    if (result === 'unchanged') return success('unchanged', prior);
    if ('reason' in result) return held(`review required (${result.reason.replaceAll('_', ' ')})`);
    await selected.publish(result.text);
    return success('staged for review', result);
  } finally {
    const unresolved = await selected.release();
    if (unresolved) context.writeStderr('Source edition: file lock cleanup could not be verified; inspect the selected directory before rerunning.\n');
  }
}
