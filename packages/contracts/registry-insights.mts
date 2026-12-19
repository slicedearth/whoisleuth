/** Versions 1 and 2 are retained for exact historical evidence verification. */
export const LEGACY_REGISTRY_INSIGHTS_VERSION = 1;
export const AUTHORITY_AWARE_REGISTRY_INSIGHTS_VERSION = 2;
export const RESTORATION_AWARE_REGISTRY_INSIGHTS_VERSION = 3;
export const REGISTRY_INSIGHTS_VERSION = RESTORATION_AWARE_REGISTRY_INSIGHTS_VERSION;
export type RegistryInsightsVersion = typeof LEGACY_REGISTRY_INSIGHTS_VERSION
  | typeof AUTHORITY_AWARE_REGISTRY_INSIGHTS_VERSION | typeof REGISTRY_INSIGHTS_VERSION;

export function isSupportedRegistryInsightsVersion(value: unknown): value is RegistryInsightsVersion {
  return value === LEGACY_REGISTRY_INSIGHTS_VERSION
    || value === AUTHORITY_AWARE_REGISTRY_INSIGHTS_VERSION || value === REGISTRY_INSIGHTS_VERSION;
}

export function registrationGuidanceLabel(stage: unknown, restoreAware: boolean) {
  if (stage === 'pending_delete') return 'For prospective buyers';
  if (restoreAware && (stage === 'redemption' || stage === 'pending_restore' || stage === 'restore_conflict')) {
    return 'For the current registrant';
  }
  return 'Registration guidance';
}
