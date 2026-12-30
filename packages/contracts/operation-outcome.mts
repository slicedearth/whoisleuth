/** Internal decision only. Conflicts, stale reviews and recovery instructions belong to the caller. */
export type OperationOutcome = 'committed' | 'rejected' | 'unknown';

type OperationEvidence =
  | { acknowledged: boolean | null; verification?: 'exact' | 'different' | 'unavailable' }
  | { acknowledged: null; verification: 'not_written' };

/**
 * A null acknowledgement means the reply is missing or cannot be trusted. Omit verification
 * only when the reply is sufficient. The owner checks the complete intended result or receipt;
 * a refused resend can still match. Only a settled transaction can prove it did not write.
 * A different or unreadable value alone cannot: another writer may have replaced the result.
 */
export function operationOutcome({ acknowledged, verification }: OperationEvidence): OperationOutcome {
  if (verification === 'exact') return 'committed';
  if (verification === 'not_written') return 'rejected';
  if (verification === 'unavailable') return 'unknown';
  if (acknowledged === false) return 'rejected';
  return acknowledged === true && verification === undefined ? 'committed' : 'unknown';
}
