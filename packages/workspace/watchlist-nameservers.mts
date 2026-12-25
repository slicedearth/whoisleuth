import { normalizeEvidenceDomain } from '../evidence/domain-name.mts';
import { MAX_WATCHLIST_NAMESERVERS } from '../contracts/workspace-portability.mts';

/** A sorted set of distinct names, or an empty set when any of them is not a hostname. */
export function normalizeWatchNameservers(value: unknown): string[] {
  const limit = MAX_WATCHLIST_NAMESERVERS * 4;
  const values = typeof value === 'string' && value.length <= 4096 ? value.split(';', limit + 1) : value;
  if (!Array.isArray(values) || values.length > limit) return [];
  const normalized = new Set<string>();
  for (const item of values) {
    if (typeof item !== 'string' || item.length > 4096) return [];
    const nameserver = normalizeEvidenceDomain(typeof value === 'string' ? item.trim() : item);
    if (!nameserver) return [];
    normalized.add(nameserver);
  }
  return [...normalized].sort().slice(0, MAX_WATCHLIST_NAMESERVERS);
}
