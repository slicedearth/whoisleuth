import { BrowserLocalDataError, isExpectedBrowserLocalDataFailure } from './browser-local-data-content.ts';
import type { BrowserLocalCollectionId } from './browser-local-data-definitions.ts';
import { closedBrowserLocalCollection } from './browser-local-data-service.ts';

export function unavailableLocalContextLabels(
  results: readonly PromiseSettledResult<unknown>[],
  labels: readonly string[],
): string[] {
  if (results.length !== labels.length) throw new TypeError('Local-context results and labels must have the same length.');
  const unavailable: string[] = [];
  for (const [index, result] of results.entries()) {
    if (result.status === 'fulfilled') continue;
    if (!isExpectedBrowserLocalDataFailure(result.reason)) throw result.reason;
    unavailable.push(labels[index] ?? 'saved context');
  }
  return unavailable;
}

/** Whether a section stays closed in this version. Reading it again or reloading the page never opens it. */
export function isClosedSection(cause: unknown): boolean {
  return cause instanceof BrowserLocalDataError && (cause.code === 'LOCAL_DATA_FUTURE_SCHEMA' || cause.code === 'LOCAL_DATA_READ_ONLY');
}

/** The next step for sections that stay closed, or nothing when there are none. */
export function closedSectionStatus(labels: readonly string[]): string {
  return labels.length ? `This version cannot open some of this workspace (${labels.join(', ')}). Use the version that saved it.` : '';
}

/** The next step for collections that could not be read. `retryStep` suits a read that may succeed later, so it is left out when all of them stay closed. */
export function unavailableNextStep<Collection extends BrowserLocalCollectionId>(
  collections: readonly Collection[],
  retryStep: (failed: readonly Collection[]) => string,
): string {
  const failed = collections.filter(id => closedBrowserLocalCollection(id) === null);
  const closed = collections.flatMap(id => closedBrowserLocalCollection(id) ?? []);
  return [failed.length ? retryStep(failed) : '', closedSectionStatus(closed)].filter(Boolean).join(' ');
}

/** Name what could not be loaded. `failedStatus` describes reads that may succeed later, so it never names a closed section. */
export function localContextLoadStatus(
  results: readonly PromiseSettledResult<unknown>[],
  labels: readonly string[],
  failedStatus: (labels: string) => string,
): string {
  const unavailable = unavailableLocalContextLabels(results, labels);
  const closed = labels.filter((_label, index) => {
    const result = results[index];
    return result?.status === 'rejected' && isClosedSection(result.reason);
  });
  const failed = unavailable.filter(label => !closed.includes(label));
  return [failed.length ? failedStatus(failed.join(', ')) : '', closedSectionStatus(closed)].filter(Boolean).join(' ');
}
