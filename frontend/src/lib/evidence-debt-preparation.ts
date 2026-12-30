import { buildEvidenceDebtReview, type EvidenceDebtReview } from './analysis/evidence-debt-review.ts';
import type { RetainedReviewInputs } from './retained-review-worker-model.ts';
import { runRetainedReviewWorker } from './retained-review-worker.ts';

/**
 * Reviewing this many Cases, pins, rows and source observations takes about two milliseconds. A worker takes tens of
 * milliseconds to start, and one that starts with the page is cut off in the middle of its scripts whenever the page is left at once.
 */
export const MAX_EVIDENCE_DEBT_RECORDS_IN_PAGE = 200;

/** Counts everything that the review reads, and stops as soon as there is too much of it. */
function fitsInPage({ cases, bulkSessions }: RetainedReviewInputs['debt']): boolean {
  let left = MAX_EVIDENCE_DEBT_RECORDS_IN_PAGE;
  const takes = (records: number) => (left -= records) >= 0;
  return takes((cases?.length ?? 0) + (bulkSessions?.length ?? 0))
    && (cases ?? []).every(({ evidencePins }) => takes(evidencePins.length))
    && (bulkSessions ?? []).every(({ results }) => takes(results.length) && results.every(({ sourceCoverage }) => takes(sourceCoverage?.length ?? 0)));
}

/** The review inbox's evidence gaps: a small workspace is reviewed here and a larger one in the local worker. */
export async function runEvidenceDebtReview(
  _kind: 'debt', input: RetainedReviewInputs['debt'], evaluatedAt: string,
  options: Readonly<{ signal?: AbortSignal; createWorker?: () => Worker }> = {},
): Promise<EvidenceDebtReview> {
  try { if (fitsInPage(input)) return buildEvidenceDebtReview(input, evaluatedAt); }
  catch { throw new Error('Retained review could not be prepared. Saved records were not changed.'); }
  return runRetainedReviewWorker('debt', input, evaluatedAt, options);
}
