import { normalizeBrandProfile } from '../packages/workspace/brand-profile-model.mts';
import { requiredValue } from './value-assertions.mts';

export const POPULATED_REVIEW_TIME = '2026-08-23T04:00:00.000Z';

export function populatedReviewProfiles(now = POPULATED_REVIEW_TIME) {
  const elapsed = Date.parse(now);
  const offset = (hours: number) => new Date(elapsed + hours * 3_600_000).toISOString();
  return Array.from({ length: 4 }, (_, group) => {
    const domains = Array.from({ length: 20 }, (_, index) => `domain-${group}-${index}.example`);
    return requiredValue(normalizeBrandProfile({
      id: `profile-${group}`, name: `Profile ${group}`, officialDomains: domains,
      createdAt: now, updatedAt: now,
      desiredPostureBaselines: domains.map(domain => ({
        domain, updatedAt: offset(-24),
        approvedChangeWindows: Array.from({ length: 8 }, (_, index) => ({
          id: `window-${index}`, summary: `Change ${index}`,
          startsAt: offset(-1), endsAt: offset(1),
        })),
      })),
    }));
  });
}
