import type { ManagedIndicatorSet } from '../interchange/managed-indicator-set.mts';
import type { InfrastructureObservation } from './infrastructure-observation.mts';

/** Join already admitted local inputs on the queried name, never an answer or alias. */
export function reviewIndicatorDnsNames(revision: ManagedIndicatorSet, snapshot: InfrastructureObservation) {
  const byDomain = new Map<string, typeof revision.entries>();
  for (const entry of revision.entries) {
    const group = byDomain.get(entry.domain);
    if (group) group.push(entry);
    else byDomain.set(entry.domain, [entry]);
  }
  const sources = new Map(snapshot.sources.map(({ id, name, evidenceClass }) => [id, { id, name, evidenceClass }]));
  const rowsByDomain = new Map<string, typeof snapshot.dns>();
  for (const row of snapshot.dns) {
    if (!byDomain.has(row.queriedName)) continue;
    const group = rowsByDomain.get(row.queriedName);
    if (group) group.push(row);
    else rowsByDomain.set(row.queriedName, [row]);
  }
  const matches = [...rowsByDomain].sort(([left], [right]) => left.localeCompare(right)).map(([domain, rows]) => ({
    domain,
    indicators: byDomain.get(domain)!.map(({ id, createdAt, expiresAt, withdrawal }) => ({ id, createdAt, expiresAt, withdrawnAt: withdrawal?.at ?? null })),
    rows: rows.map(({ sourceId, type, observedAt, outcome, complete, truncated }) => ({
      source: sources.get(sourceId)!, type, observedAt, outcome, complete, truncated,
    })),
  }));
  return {
    snapshot: { id: snapshot.id, observedAt: snapshot.observedAt, state: snapshot.coverage.state, truncated: snapshot.coverage.truncated },
    revision: { number: revision.revision, modifiedAt: revision.modifiedAt, digest: revision.integrity.digestSha256 },
    totalRows: snapshot.dns.length,
    matches,
  };
}
