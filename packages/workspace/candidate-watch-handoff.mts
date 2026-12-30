import { normalizeDomain } from '../evidence/domain-name.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { type WatchlistCollection, fitProducedWatchlists, normalizeWatchlistCollection } from './watchlist-store.mts';
import { MAX_WATCHLIST_DOMAINS } from '../contracts/workspace-portability.mts';
import { assertWatchlistEditable } from './watchlist-history.mts';
import { conditionEvidence, confirmableWatchConditions } from './watch-condition-review.mts';
import { normalizeWatchConditions } from './watch-conditions.mts';
import type { WatchDomainContext } from './brand-candidate-workflow.mts';
import { admitInput } from './candidate-watch-plan.mts';
export {
  type CandidateWatchInput, type CandidateWatchOutcome, type CandidateWatchPlan, applyCandidateWatchHandoff,
  planCandidateWatchHandoff,
} from './candidate-watch-plan.mts';

export type WatchDomainContextEdit = Readonly<{
  domain: string;
  input: WatchDomainContext;
  expected: WatchDomainContext | null;
}>;
export function setWatchDomainContexts(
  localRaw: unknown,
  name: string,
  edits: readonly WatchDomainContextEdit[],
): WatchlistCollection {
  if (!Array.isArray(edits) || edits.length > MAX_WATCHLIST_DOMAINS)
    throw new RangeError('The reviewed metadata edit exceeds its domain bound.');
  const local = normalizeWatchlistCollection(localRaw),
    entry = local[name];
  if (!entry) throw new Error('The selected watchlist was deleted; nothing was overwritten.');
  assertWatchlistEditable(entry);
  const metadata = new Map(entry.domainMetadata.map((record) => [record.domain, record])),
    evidence = conditionEvidence(entry),
    seen = new Set<string>();
  for (const edit of edits) {
    const domain = normalizeDomain(edit.domain),
      record = domain ? metadata.get(domain) : null;
    const key = `${domain}\0${edit.input.brandProfileId ?? ''}`,
      old =
        record?.contexts.find((context) => context.brandProfileId === edit.input.brandProfileId) ??
        null;
    if (
      !domain ||
      !record ||
      seen.has(key) ||
      JSON.stringify(old) !== JSON.stringify(edit.expected)
    )
      throw new Error(
        'A reviewed domain context changed, was repeated or was deleted. Reopen the selection; nothing was overwritten.',
      );
    const input = admitInput({ name, candidates: [], ...edit.input });
    const changedAt = normalizeExplicitIsoTimestamp(edit.input.changedAt);
    if (
      !changedAt ||
      (old?.changedAt && changedAt <= old.changedAt) ||
      (input.reviewDueAt && input.reviewDueAt <= changedAt)
    )
      throw new TypeError('Use a current change time and a later optional review time.');
    // Each condition keeps its saved confirmation or is confirmed again by the evidence that is stored now.
    const conditions = normalizeWatchConditions(edit.input.conditions), current = conditions.length ? confirmableWatchConditions(evidence(domain)) : [];
    const accepted = new Set([...old?.conditions ?? [], ...current.map((item) => item.condition)].map((item) => JSON.stringify(item)));
    if (conditions.length !== (edit.input.conditions?.length ?? 0) || conditions.some((item) => !accepted.has(JSON.stringify(item))))
      throw new Error('The saved evidence for a watch condition changed. Reopen the selection; nothing was overwritten.');
    seen.add(key);
    metadata.set(domain, {
      ...record,
      contexts: [
        ...record.contexts.filter(
          (context) => context.brandProfileId !== edit.input.brandProfileId,
        ),
        { brandProfileId: edit.input.brandProfileId, priority: input.priority, reason: input.reason, changedAt, reviewDueAt: input.reviewDueAt ?? null,
          ...(conditions.length ? { conditions } : {}) },
      ],
    });
  }
  local[name] = { ...entry, domainMetadata: [...metadata.values()] };
  return fitProducedWatchlists(local).watchlists;
}
