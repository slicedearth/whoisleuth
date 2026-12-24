import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
import { caseIncidentObjects } from '../../../../packages/cases/case-object-coverage.mts';
import { normalizeDomain } from '../../../../packages/evidence/domain-name.mts';
import { MAX_ZEEK_COHORT_HOSTNAMES } from '../../../../packages/interchange/zeek-dns-preview.mts';

export type ExposureCohortSource = Readonly<{ hostname: string; sources: readonly string[] }>;
type CampaignLike = Readonly<{ id: string; name: string; domains: readonly string[] }>;

const compare = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;

/**
 * Exact hostnames an analyst may select for a replay: the Case domain, its
 * retained exact objects and pinned observation hosts, plus domains of
 * campaigns that already contain this Case. Nothing is resolved or expanded.
 */
export function caseExposureCohortCandidates(record: CaseRecord, campaigns: readonly CampaignLike[] = []): ExposureCohortSource[] {
  const sources = new Map<string, Set<string>>();
  const add = (value: unknown, source: string) => {
    const hostname = normalizeDomain(value);
    if (!hostname) return;
    const entry = sources.get(hostname) ?? new Set<string>();
    entry.add(source);
    sources.set(hostname, entry);
  };
  add(record.domain, 'Case domain');
  for (const { object } of caseIncidentObjects(record)) {
    try {
      add(object.kind === 'domain' || object.kind === 'hostname' ? object.identifier : new URL(object.identifier).hostname, 'Exact Case object');
    } catch { /* A malformed retained object contributes no hostname. */ }
  }
  for (const pin of record.evidencePins) if (pin.observationHostname) add(pin.observationHostname, 'Pinned observation host');
  for (const campaign of campaigns) {
    if (!campaign.domains.includes(record.domain)) continue;
    for (const domain of campaign.domains) add(domain, `Campaign: ${campaign.name}`);
  }
  return [...sources.entries()].sort(([left], [right]) => compare(left, right))
    .map(([hostname, labels]) => ({ hostname, sources: [...labels].sort(compare) }));
}

export { MAX_ZEEK_COHORT_HOSTNAMES };
