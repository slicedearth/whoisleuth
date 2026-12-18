import type { BrandProfile } from './brand-profile-model.ts';
import { brandPostureObservationContext, currentDesiredPostureObservation } from './brand-profile-model.ts';
import { buildDesiredPostureComparisonsFromObservation } from './owned-domain-posture-review.ts';
import type { BrandAssetRegisterProjection } from './brand-asset-register.ts';
import type { MigrationDomainEvidence, MigrationSubject } from '../../../../packages/investigation/dns-migration-assurance.mts';

/** Official domains with the register's own classification and provenance; nothing is discovered. */
export function migrationDomainChoices(profile: Pick<BrandProfile, 'officialDomains'>, register: BrandAssetRegisterProjection | null) {
  return [...profile.officialDomains].sort().map(domain => {
    const row = register?.rows.find(item => item.domain === domain) ?? null;
    return { domain, classification: row?.primaryClassification ?? null, provenance: row ? [...row.provenanceLabels] : ['Brand Profile official domain'] };
  });
}

export function migrationSubject(choice: ReturnType<typeof migrationDomainChoices>[number], hostname = choice.domain): MigrationSubject {
  return { hostname, role: hostname === choice.domain ? 'domain' : 'service_hostname', parent: choice.domain,
    register: { classification: hostname === choice.domain ? choice.classification : null,
      provenance: hostname === choice.domain ? choice.provenance : [`Analyst-selected service hostname under ${choice.domain}`] } };
}

/** Project the existing expected-settings review for one domain; the retained source time is preserved. */
export function migrationDesiredEvidence(profile: BrandProfile, domain: string, now: string): MigrationDomainEvidence['desired'] {
  const baseline = profile.desiredPostureBaselines.find(item => item.domain === domain) ?? null;
  if (!baseline) return { configured: false, nameservers: [], tlsSpkiSha256: null, updatedAt: null, rows: [] };
  const latest = currentDesiredPostureObservation(baseline);
  const rows = buildDesiredPostureComparisonsFromObservation(baseline, latest.observation, now, {
    context: brandPostureObservationContext(profile, domain), limitation: latest.limitation,
  }).filter(row => row.field === 'nameservers' || row.field === 'ds' || row.field === 'mx' || row.field === 'tlsSpkiSha256')
    .map(row => ({ field: row.field, state: row.state, desired: row.desired, observed: row.observed,
      source: latest.observation ? 'Retained Brand settings observation' : null, observedAt: latest.observation?.observedAt ?? null }));
  return { configured: true, nameservers: [...baseline.nameservers], tlsSpkiSha256: baseline.tlsSpkiSha256 || null, updatedAt: baseline.updatedAt, rows };
}
