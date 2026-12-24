import { defineSchemaCompatibility } from './schema-compatibility.mts';
import { DOMAIN_CONTROL_REVIEW_SCHEMA } from './cli-artefact-parameters.mts';
import {
  type DomainControlRecordMode,
  DOMAIN_CONTROL_SPKI_SHA256_HEX_LENGTH,
  DOMAIN_CONTROL_TEXT_INPUT_BOUND_FACTOR,
  MAX_DOMAIN_CONTROL_CLI_REVIEW_JSON_DEPTH,
  MAX_DOMAIN_CONTROL_CLI_REVIEW_JSON_KEYS,
  MAX_DOMAIN_CONTROL_CLI_REVIEW_JSON_VALUES,
  MAX_DOMAIN_CONTROL_DOMAIN_LENGTH,
  MAX_DOMAIN_CONTROL_INPUT_RECORDS,
  MAX_DOMAIN_CONTROL_MANIFEST_BYTES,
  MAX_DOMAIN_CONTROL_MANIFEST_ENTRIES,
} from './domain-control-manifest.mts';
import {
  DOMAIN_CONTROL_FLIGHT_RECORDER_OBSERVATION_KEYS,
  PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_OBSERVATION_KEYS,
  DOMAIN_CONTROL_FLIGHT_RECORDER_FIELD_KEYS,
  PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_FIELD_KEYS,
} from './domain-control-flight-recorder.mts';

export const DOMAIN_CONTROL_REVIEW_LIFECYCLE_OWNER = 'packages/contracts/domain-control-review-lifecycle.mts';
export const DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA = 'whoisleuth.domain-control-review-input';
export { DOMAIN_CONTROL_REVIEW_SCHEMA };
export const CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA = 'whoisleuth.cli.domain-control-review-input';
export const CLI_DOMAIN_CONTROL_REVIEW_SCHEMA = 'whoisleuth.cli.domain-control-review';
export const PUBLIC_DOMAIN_CONTROL_REVIEW_VERSION = 1;
export const PUBLIC_CLI_DOMAIN_CONTROL_REVIEW_VERSION = 1;
export const DOMAIN_CONTROL_REVIEW_VERSION = 3;
export const CLI_DOMAIN_CONTROL_REVIEW_VERSION = 3;
export const SUPPORTED_DOMAIN_CONTROL_REVIEW_VERSIONS = [PUBLIC_DOMAIN_CONTROL_REVIEW_VERSION, 2, DOMAIN_CONTROL_REVIEW_VERSION] as const;
export const SUPPORTED_CLI_DOMAIN_CONTROL_REVIEW_VERSIONS = [PUBLIC_CLI_DOMAIN_CONTROL_REVIEW_VERSION, 2, CLI_DOMAIN_CONTROL_REVIEW_VERSION] as const;

export const DOMAIN_CONTROL_REVIEW_OBSERVATION_FACTOR = 2;
export const MAX_DOMAIN_CONTROL_REVIEW_OBSERVATIONS = MAX_DOMAIN_CONTROL_MANIFEST_ENTRIES
  * DOMAIN_CONTROL_REVIEW_OBSERVATION_FACTOR;
export const MAX_DOMAIN_CONTROL_REVIEW_SOURCE_LENGTH = 120;
export const MAX_DOMAIN_CONTROL_REVIEW_TEXT_LENGTH = 500;
export const MAX_DOMAIN_CONTROL_REVIEW_INPUT_BYTES = 32 * 1024 * 1024;
export const MAX_DOMAIN_CONTROL_REVIEW_COMMAND_BYTES = MAX_DOMAIN_CONTROL_MANIFEST_BYTES;
export const MIN_DOMAIN_CONTROL_REVIEW_LOOKUPS = 1;
export const MAX_DOMAIN_CONTROL_REVIEW_LOOKUPS = MAX_DOMAIN_CONTROL_MANIFEST_ENTRIES;
export const MAX_DOMAIN_CONTROL_REVIEW_JSON_DEPTH = MAX_DOMAIN_CONTROL_CLI_REVIEW_JSON_DEPTH;
export const MAX_DOMAIN_CONTROL_REVIEW_JSON_KEYS = MAX_DOMAIN_CONTROL_CLI_REVIEW_JSON_KEYS;
export const MAX_DOMAIN_CONTROL_REVIEW_JSON_VALUES = MAX_DOMAIN_CONTROL_CLI_REVIEW_JSON_VALUES;

export const DOMAIN_CONTROL_REVIEW_INPUT_KEYS = Object.freeze([
  'schema',
  'version',
  'manifest',
  'observations',
] as const);
export const DOMAIN_CONTROL_REVIEW_OBSERVATION_KEYS = Object.freeze([
  'domain',
  'fields',
] as const);
export const DOMAIN_CONTROL_REVIEW_FIELDS = Object.freeze([
  'nameservers',
  'ds',
  'mx',
  'caa',
  'tlsIssuer',
  'tlsSpkiSha256',
  'registrarLock',
] as const);
export const MAX_DOMAIN_CONTROL_REVIEW_FIELDS = DOMAIN_CONTROL_REVIEW_FIELDS.length;
export const MAX_DOMAIN_CONTROL_REVIEW_FIELD_INPUT_VALUES = MAX_DOMAIN_CONTROL_INPUT_RECORDS;
export const MAX_DOMAIN_CONTROL_REVIEW_SOURCE_INPUT_LENGTH = MAX_DOMAIN_CONTROL_REVIEW_SOURCE_LENGTH
  * DOMAIN_CONTROL_TEXT_INPUT_BOUND_FACTOR;
export const MAX_DOMAIN_CONTROL_REVIEW_TEXT_INPUT_LENGTH = MAX_DOMAIN_CONTROL_REVIEW_TEXT_LENGTH
  * DOMAIN_CONTROL_TEXT_INPUT_BOUND_FACTOR;
export const MAX_DOMAIN_CONTROL_REVIEW_DOMAIN_INPUT_LENGTH = MAX_DOMAIN_CONTROL_DOMAIN_LENGTH
  * DOMAIN_CONTROL_TEXT_INPUT_BOUND_FACTOR;
export const MAX_DOMAIN_CONTROL_REVIEW_SPKI_INPUT_LENGTH = DOMAIN_CONTROL_SPKI_SHA256_HEX_LENGTH
  * DOMAIN_CONTROL_TEXT_INPUT_BOUND_FACTOR;
export const DOMAIN_CONTROL_REVIEW_OBSERVATION_FIELD_KEYS = Object.freeze([
  'state',
  'values',
  'source',
  'observedAt',
] as const);
export const DOMAIN_CONTROL_REVIEW_ROOT_KEYS = Object.freeze([
  'schema',
  'version',
  'generatedAt',
  'state',
  'manifest',
  'counts',
  'domains',
  'ignoredObservationCount',
  'limitations',
] as const);
export const DOMAIN_CONTROL_REVIEW_MANIFEST_SUMMARY_KEYS = Object.freeze([
  'generatedAt',
  'expiresAt',
  'digestSha256',
  'expired',
] as const);
export const PUBLIC_DOMAIN_CONTROL_REVIEW_COUNT_KEYS = Object.freeze([
  'aligned',
  'drift',
  'partial',
  'unavailable',
  'unsupported',
  'not_configured',
  'due',
] as const);
export const DOMAIN_CONTROL_REVIEW_V2_COUNT_KEYS = Object.freeze([...PUBLIC_DOMAIN_CONTROL_REVIEW_COUNT_KEYS, 'observed'] as const);
export const DOMAIN_CONTROL_REVIEW_COUNT_KEYS = Object.freeze([...DOMAIN_CONTROL_REVIEW_V2_COUNT_KEYS, 'not_due'] as const);
export const DOMAIN_CONTROL_REVIEW_DOMAIN_KEYS = Object.freeze([
  'domain',
  'state',
  'comparisons',
] as const);
export const PUBLIC_DOMAIN_CONTROL_REVIEW_COMPARISON_KEYS = Object.freeze([
  'field',
  'state',
  'desired',
  'observed',
  'source',
  'observedAt',
  'explanation',
] as const);
export const DOMAIN_CONTROL_REVIEW_COMPARISON_KEYS = Object.freeze([...PUBLIC_DOMAIN_CONTROL_REVIEW_COMPARISON_KEYS, 'expectation'] as const);
export const PUBLIC_DOMAIN_CONTROL_REVIEW_LIMITATIONS = Object.freeze([
  'This local review compares analyst-authored desired state with separately supplied observations and performs no collection or configuration change.',
  'Only complete observations can produce drift. Partial, unavailable, unsupported, or missing evidence remains inconclusive.',
  'A valid manifest digest or signature establishes file integrity, not the correctness of the desired state or supplied observations.',
] as const);

export const DOMAIN_CONTROL_REVIEW_V2_LIMITATIONS = Object.freeze([
  PUBLIC_DOMAIN_CONTROL_REVIEW_LIMITATIONS[0],
  'Only complete observations with valid source times within the current review-age window can establish alignment, drift or expected absence. Observation-only fields do not establish alignment.',
  PUBLIC_DOMAIN_CONTROL_REVIEW_LIMITATIONS[2],
] as const);

export const DOMAIN_CONTROL_REVIEW_LIMITATIONS = Object.freeze([
  ...DOMAIN_CONTROL_REVIEW_V2_LIMITATIONS,
  'Renewal dates are analyst-authored reminders, not observations of configuration.',
] as const);

export function domainControlReviewCountKeys(version: number) {
  return version === 1 ? PUBLIC_DOMAIN_CONTROL_REVIEW_COUNT_KEYS : version === 2 ? DOMAIN_CONTROL_REVIEW_V2_COUNT_KEYS : DOMAIN_CONTROL_REVIEW_COUNT_KEYS;
}

export function domainControlReviewLimitations(version: number) {
  return version === 1 ? PUBLIC_DOMAIN_CONTROL_REVIEW_LIMITATIONS : version === 2 ? DOMAIN_CONTROL_REVIEW_V2_LIMITATIONS : DOMAIN_CONTROL_REVIEW_LIMITATIONS;
}

export const CLI_DOMAIN_CONTROL_REVIEW_INPUT_KEYS = Object.freeze([
  'schema',
  'version',
  'manifest',
  'lookups',
] as const);
export const CLI_DOMAIN_CONTROL_REVIEW_ROOT_KEYS = Object.freeze([
  'schema',
  'version',
  'generatedAt',
  'review',
  'observations',
  'input',
  'limitations',
] as const);
export const PUBLIC_CLI_DOMAIN_CONTROL_REVIEW_OBSERVATION_KEYS = PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_OBSERVATION_KEYS;
export const CLI_DOMAIN_CONTROL_REVIEW_OBSERVATION_KEYS = DOMAIN_CONTROL_FLIGHT_RECORDER_OBSERVATION_KEYS;
export const PUBLIC_CLI_DOMAIN_CONTROL_REVIEW_FIELD_KEYS = PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_FIELD_KEYS;
export const CLI_DOMAIN_CONTROL_REVIEW_FIELD_KEYS = DOMAIN_CONTROL_FLIGHT_RECORDER_FIELD_KEYS;
export const CLI_DOMAIN_CONTROL_REVIEW_INPUT_SUMMARY_KEYS = Object.freeze([
  'lookupsReceived',
  'latestDomainObservations',
  'ignoredHistoricalLookups',
] as const);
export const PUBLIC_CLI_DOMAIN_CONTROL_REVIEW_LIMITATIONS = Object.freeze([
  'The review uses only supplied saved Lookup documents and performs no request.',
  'The newest supplied observation per domain is used for desired-state comparison; all supplied observations remain available to a separate flight-recorder review.',
  'Raw RDAP, WHOIS, HTTP, TLS, and page payloads are not copied into this output.',
] as const);
export const CLI_DOMAIN_CONTROL_REVIEW_LIMITATIONS = Object.freeze([
  PUBLIC_CLI_DOMAIN_CONTROL_REVIEW_LIMITATIONS[0],
  'The newest supplied capture per domain is reviewed using each field’s retained source time. Missing or conflicting source times remain inconclusive.',
  PUBLIC_CLI_DOMAIN_CONTROL_REVIEW_LIMITATIONS[2],
] as const);

export type DomainControlReviewField = typeof DOMAIN_CONTROL_REVIEW_FIELDS[number] | 'renewalReviewAt';
export type DomainControlReviewObservationState = 'observed' | 'partial' | 'unavailable' | 'unsupported';
export type DomainControlReviewComparisonState =
  | 'aligned'
  | 'drift'
  | 'partial'
  | 'unavailable'
  | 'unsupported'
  | 'not_configured'
  | 'observed'
  | 'not_due'
  | 'due';

export type DomainControlReviewObservationField = Readonly<{
  state: DomainControlReviewObservationState;
  values: readonly unknown[];
  source: string;
  observedAt: string | null;
}>;

export type DomainControlReviewComparison = Readonly<{
  field: DomainControlReviewField;
  state: DomainControlReviewComparisonState;
  desired: readonly string[];
  observed: readonly string[];
  source: string | null;
  observedAt: string | null;
  explanation: string;
  expectation?: DomainControlRecordMode;
}>;

export const DOMAIN_CONTROL_REVIEW_INPUT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'cli.domain-control-review-core-input',
  kind: 'cli_document',
  schema: DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA,
  currentVersion: DOMAIN_CONTROL_REVIEW_VERSION,
  supportedVersions: SUPPORTED_DOMAIN_CONTROL_REVIEW_VERSIONS,
  acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject',
  migration: 'read_only',
  writeSemantics: 'read_only',
  byteBudget: null,
  owner: DOMAIN_CONTROL_REVIEW_LIFECYCLE_OWNER,
  note: 'Exact-current bounded desired-state manifest and separately attributed observation input for the offline core comparison.',
});

export const DOMAIN_CONTROL_REVIEW_COMPATIBILITY = defineSchemaCompatibility({
  id: 'cli.domain-control-review',
  kind: 'cli_document',
  schema: DOMAIN_CONTROL_REVIEW_SCHEMA,
  currentVersion: DOMAIN_CONTROL_REVIEW_VERSION,
  supportedVersions: SUPPORTED_DOMAIN_CONTROL_REVIEW_VERSIONS,
  acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject',
  migration: 'read_only',
  writeSemantics: 'read_only',
  byteBudget: null,
  owner: DOMAIN_CONTROL_REVIEW_LIFECYCLE_OWNER,
  note: 'Offline desired-state comparison. Only complete separately attributed observations can produce drift.',
});

export const CLI_DOMAIN_CONTROL_REVIEW_INPUT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'cli.domain-control-review-input',
  kind: 'cli_document',
  schema: CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA,
  currentVersion: CLI_DOMAIN_CONTROL_REVIEW_VERSION,
  supportedVersions: SUPPORTED_CLI_DOMAIN_CONTROL_REVIEW_VERSIONS,
  acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject',
  migration: 'read_only',
  writeSemantics: 'read_only',
  byteBudget: MAX_DOMAIN_CONTROL_REVIEW_INPUT_BYTES,
  owner: DOMAIN_CONTROL_REVIEW_LIFECYCLE_OWNER,
  note: 'Bounded desired-state manifest plus saved Lookups converted without new collection.',
});

export const CLI_DOMAIN_CONTROL_REVIEW_COMPATIBILITY = defineSchemaCompatibility({
  id: 'cli.domain-control-observation-review',
  kind: 'cli_document',
  schema: CLI_DOMAIN_CONTROL_REVIEW_SCHEMA,
  currentVersion: CLI_DOMAIN_CONTROL_REVIEW_VERSION,
  supportedVersions: SUPPORTED_CLI_DOMAIN_CONTROL_REVIEW_VERSIONS,
  acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'not_applicable',
  migration: 'read_only',
  writeSemantics: 'read_only',
  byteBudget: null,
  owner: DOMAIN_CONTROL_REVIEW_LIFECYCLE_OWNER,
  note: 'Compact source-qualified control observations and desired-state comparison.',
});
