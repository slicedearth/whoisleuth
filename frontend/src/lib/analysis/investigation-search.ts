export * from '../../../../packages/investigation/investigation-search.mts';
import type { InvestigationObservationKind, InvestigationStoreName } from './investigation-projection.ts';

export const investigationStoreLabels: Readonly<Record<InvestigationStoreName, string>> = {
  cases: 'Cases', campaigns: 'Campaigns', brandProfiles: 'Brand profiles',
  relationshipRows: 'Scan relationship evidence', relationshipObservations: 'Retained relationship observations',
};

export const investigationObservationLabels: Readonly<Record<InvestigationObservationKind, string>> = {
  case_evidence: 'Case observation', case_external_observation: 'Imported Case observation', case_record: 'Case record update (not a sighting)',
  brand_profile: 'Brand declaration', brand_page_baseline: 'Brand page baseline', campaign_record: 'Campaign record update (not a sighting)',
  scan_relationship_evidence: 'Scan relationship evidence', retained_relationship_observation: 'Retained derived relationship',
};
