import { buildWebsiteClusterAssertion, type WebsiteProfileCluster } from '../analysis/website-profile-clusters.ts';
import { BrowserLocalDataError } from '../browser-local-data-content.ts';
import type { CaseRecord } from '../cases.ts';
import { CaseSelectionError } from '../../../../packages/cases/case-selection.mts';

type Dependencies = Readonly<{
  api: Pick<typeof import('../cases.ts'), 'openCase' | 'editCase'>;
  /** Read the saved Cases again, so that trying again is a new review of them. */
  reread: () => Promise<unknown>;
  /** Show the Cases as saved when only the first of the two writes succeeded. */
  publish: (cases: CaseRecord[]) => void;
}>;

/**
 * Record a review lead for one domain on the Case that was shown for it. Without one this may only create a Case,
 * because a Case saved since then has not been reviewed here.
 */
export async function recordWebsiteClusterLead({ api, reread, publish }: Dependencies, cluster: WebsiteProfileCluster, domain: string, caseId?: string) {
  let opened: Awaited<ReturnType<typeof api.openCase>>;
  try { opened = await api.openCase({ domain, source: 'website-profile-cluster' }, caseId ? { caseId } : { onlyIfNone: true }); }
  catch (cause) {
    if (cause instanceof CaseSelectionError) {
      try { await reread(); }
      catch { throw new Error(`${cause.message} The current Cases could not be read; reload before trying again.`, { cause }); }
    }
    throw cause;
  }
  const { record } = opened;
  const assertion = buildWebsiteClusterAssertion(cluster, domain);
  if (record.assertions.some(item => item.statement === assertion.statement && item.state === 'open')) {
    throw new Error(`That website-profile review lead is already open for ${domain}.`);
  }
  try { return await api.editCase(record.id, { assertion }); }
  catch (cause) {
    if (cause instanceof BrowserLocalDataError && cause.code === 'LOCAL_DATA_COMMIT_UNKNOWN') throw cause;
    publish(opened.cases);
    throw new Error(`The case for ${record.domain} was saved, but its website-profile review lead was not recorded.`, { cause });
  }
}
