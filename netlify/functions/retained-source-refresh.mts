import { getStore } from '@netlify/blobs';
import type { EditionCycle } from '../../lib/retained-source-channel.mts';
import { readAutomaticPublisher } from '../../lib/retained-source-refresh.mts';
import { observeReviewCandidate } from '../../lib/retained-source-candidates.mts';
import { runRetainedSourceRefreshCycle } from '../../lib/retained-source-refresh-runtime.mts';
import { retainedSourceStoreFactory, retainedSourcesEnabled } from '../../lib/retained-source-netlify.mts';

export const config = { schedule: '17 3 * * *' };
type DeployContext = { deploy?: { context?: unknown } };
const openRetainedSourceStore = retainedSourceStoreFactory(getStore);

export async function runRetainedSourceRefresh(context?: DeployContext, {
  enabled = process.env.RETAINED_SOURCE_EDITIONS,
  openStore = openRetainedSourceStore,
  readPublisher = readAutomaticPublisher,
  readCandidate = observeReviewCandidate,
  now = new Date(),
} = {}): Promise<EditionCycle[]> {
  if (!retainedSourcesEnabled(context, enabled)) return [];
  return runRetainedSourceRefreshCycle({ openStore, readPublisher, readCandidate, now });
}

export default async function retainedSourceRefresh(_request: Request, context?: DeployContext) {
  for (const cycle of await runRetainedSourceRefresh(context)) {
    const summaries = {
      publisher_removals: cycle.review?.removed === undefined
        ? 'Publisher entries were removed. Review the change before replacing the serving edition.'
        : `${cycle.review.removed} removed entries require review. The serving edition was not changed.`,
      publisher_revision: 'The publisher revision did not qualify for automatic promotion.',
      publisher_data_rejected: 'The publisher data could not be validated.',
      stored_edition_unverified: 'The stored active edition could not be verified. Review it before promoting new data.',
      candidate_not_current: 'The candidate edition is outside its current review window.',
      unsupported_source_action: 'This source action could not be processed automatically.',
    } as const;
    console.info(JSON.stringify({ ...cycle,
      ...(cycle.review ? { summary: summaries[cycle.review.reason] } : {}),
      checkedAt: new Date().toISOString(),
    }));
  }
}
