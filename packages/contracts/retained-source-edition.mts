import { defineSchemaCompatibility } from './schema-compatibility.mts';

export const RETAINED_SOURCE_EDITION_SCHEMA = 'whoisleuth.retained-source-edition';
export const RETAINED_SOURCE_EDITION_VERSION = 1;
export const MAX_RETAINED_SOURCE_EDITION_BYTES = 3 * 1024 * 1024;
export const MIN_SOURCE_CHECK_INTERVAL_MS = 5 * 60_000;
// Cache and edition readers also accept the retired certificate source.
// Being readable does not authorise a new request or promotion.
export const AUTOMATIC_SOURCE_IDS = ['kev'] as const;
export const CACHE_SOURCE_IDS = ['sslbl', ...AUTOMATIC_SOURCE_IDS] as const;
export type CacheSourceId = typeof CACHE_SOURCE_IDS[number];
export function isCacheSourceId(source: unknown): source is CacheSourceId {
  return CACHE_SOURCE_IDS.some(id => id === source);
}
export type AutomaticSourceId = typeof AUTOMATIC_SOURCE_IDS[number];
export function isAutomaticSourceId(source: unknown): source is AutomaticSourceId {
  return AUTOMATIC_SOURCE_IDS.some(id => id === source);
}
export const LOOKUP_SOURCE_IDS = [...AUTOMATIC_SOURCE_IDS, 'registrar'] as const;
export type LookupSourceId = typeof LOOKUP_SOURCE_IDS[number];
export const REVIEW_SOURCE_IDS = ['registrar', 'infrastructure'] as const;
export type ReviewSourceId = typeof REVIEW_SOURCE_IDS[number];
export const REFRESH_SOURCE_IDS = [...AUTOMATIC_SOURCE_IDS, ...REVIEW_SOURCE_IDS] as const;
export const HOSTED_SOURCE_IDS = [...CACHE_SOURCE_IDS, ...REVIEW_SOURCE_IDS] as const;
export type HostedSourceId = typeof HOSTED_SOURCE_IDS[number];
export const RETAINED_SOURCE_IDS = HOSTED_SOURCE_IDS;
export type RetainedSourceId = typeof RETAINED_SOURCE_IDS[number];

export type EditionReview = Readonly<{
  reason: 'publisher_removals' | 'publisher_revision' | 'publisher_data_rejected'
    | 'stored_edition_unverified' | 'candidate_not_current' | 'unsupported_source_action';
  added?: number;
  removed?: number;
}>;

export const HOSTED_INFRASTRUCTURE_EDITION_PATH = '/api/infrastructure-edition';
export const SOURCE_EDITION_DIGEST_HEADER = 'X-WHOISleuth-Edition-Digest';

export const CLI_SOURCE_CACHE_SCHEMA = 'whoisleuth.cli.source-cache';
export const CLI_SOURCE_CACHE_VERSION = 1;
export const MAX_CLI_SOURCE_CACHE_BYTES = 2 * MAX_RETAINED_SOURCE_EDITION_BYTES + 1024;

export const RETAINED_SOURCE_EDITION_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.retained-source-edition',
  kind: 'export',
  schema: RETAINED_SOURCE_EDITION_SCHEMA,
  currentVersion: RETAINED_SOURCE_EDITION_VERSION,
  supportedVersions: [RETAINED_SOURCE_EDITION_VERSION],
  acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject',
  migration: 'exact_current_only',
  writeSemantics: 'normalized_rewrite',
  byteBudget: MAX_RETAINED_SOURCE_EDITION_BYTES,
  owner: 'packages/contracts/retained-source-edition.mts',
  note: 'One bounded data-only edition bound to a separately supplied exact byte digest. Each source retains its existing projection validator.',
});

export const CLI_SOURCE_CACHE_COMPATIBILITY = defineSchemaCompatibility({
  id: 'filesystem.cli-source-cache', kind: 'filesystem_store', tier: 'internal',
  schema: CLI_SOURCE_CACHE_SCHEMA, currentVersion: CLI_SOURCE_CACHE_VERSION, supportedVersions: [CLI_SOURCE_CACHE_VERSION],
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'preserve_without_write', migration: 'exact_current_only',
  writeSemantics: 'optimistic_replace', byteBudget: MAX_CLI_SOURCE_CACHE_BYTES,
  owner: 'cli/source-cache.mts', note: 'Rebuildable explicit local public source cache, not an evidence or backup format.',
});
