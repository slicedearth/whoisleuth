// The fixed identifiers of Lookup claims and of their requirements.

export const LOOKUP_CLAIM_IDS = [
  'registration-state',
  'current-web-observation',
  'brand-resemblance',
  'controlled-change',
  'incident-response',
  'network-context',
] as const;

export const LOOKUP_CLAIM_REQUIREMENT_IDS = [
  'authority-aware-availability',
  'registry-rdap',
  'registry-whois',
  'registry-control-selection',
  'dns-observation',
  'http-observation',
  'tls-observation',
  'page-identity-observation',
  'reviewed-brand-profile',
  'reviewed-case-recipient',
  'authoritative-rdap',
] as const;
