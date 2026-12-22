import { defineSchemaCompatibility } from './schema-compatibility.mts';
import { CLI_DOMAIN_CONTROL_MONITOR_SCHEMA } from './cli-artefact-parameters.mts';

export const DOMAIN_CONTROL_MONITOR_LIFECYCLE_OWNER = 'packages/contracts/domain-control-monitor-lifecycle.mts';
export { CLI_DOMAIN_CONTROL_MONITOR_SCHEMA };
export const PUBLIC_CLI_DOMAIN_CONTROL_MONITOR_VERSION = 1;
export const CLI_DOMAIN_CONTROL_MONITOR_VERSION = 3;
export const SUPPORTED_CLI_DOMAIN_CONTROL_MONITOR_VERSIONS = [PUBLIC_CLI_DOMAIN_CONTROL_MONITOR_VERSION, 2, CLI_DOMAIN_CONTROL_MONITOR_VERSION] as const;
export const DOMAIN_CONTROL_MONITOR_EMBEDDED_VERSIONS: Readonly<Record<number, Readonly<{ review: number; flightRecorder: number }>>> = Object.freeze({
  1: Object.freeze({ review: 1, flightRecorder: 1 }),
  2: Object.freeze({ review: 2, flightRecorder: 2 }),
  3: Object.freeze({ review: 3, flightRecorder: 3 }),
});

export const MAX_DOMAIN_CONTROL_MONITOR_INPUT_BYTES = 16 * 1024 * 1024;
export const MAX_DOMAIN_CONTROL_MONITOR_JSON_DEPTH = 48;
export const MAX_DOMAIN_CONTROL_MONITOR_JSON_KEYS = 50_000;
export const MAX_DOMAIN_CONTROL_MONITOR_JSON_VALUES = 100_000;
export const MAX_DOMAIN_CONTROL_MONITOR_JSON_CONTAINER_ITEMS = 10_000;
export const MIN_DOMAIN_CONTROL_MONITOR_DOMAINS = 1;
export const MAX_DOMAIN_CONTROL_MONITOR_DOMAINS = 20;
export const MIN_DOMAIN_CONTROL_MONITOR_CONCURRENCY = 1;
export const MAX_DOMAIN_CONTROL_MONITOR_CONCURRENCY = 3;
export const MAX_DOMAIN_CONTROL_MONITOR_FAILURES = MAX_DOMAIN_CONTROL_MONITOR_DOMAINS;
export const MAX_DOMAIN_CONTROL_MONITOR_ERROR_LENGTH = 300;

export const DOMAIN_CONTROL_MONITOR_ROOT_KEYS = Object.freeze([
  'schema',
  'version',
  'generatedAt',
  'manifest',
  'collection',
  'observations',
  'review',
  'flightRecorder',
  'limitations',
] as const);
export const DOMAIN_CONTROL_MONITOR_MANIFEST_KEYS = Object.freeze([
  'digestSha256',
  'expiresAt',
] as const);
export const DOMAIN_CONTROL_MONITOR_COLLECTION_KEYS = Object.freeze([
  'requested',
  'succeeded',
  'failed',
  'failures',
] as const);
export const DOMAIN_CONTROL_MONITOR_FAILURE_KEYS = Object.freeze([
  'domain',
  'error',
] as const);
export const DOMAIN_CONTROL_MONITOR_FAILURE_CATEGORIES = Object.freeze([
  'Lookup failed',
] as const);
export const DOMAIN_CONTROL_MONITOR_LIMITATIONS = Object.freeze([
  'This is one bounded run, not a daemon. Scheduling and secure checkpoint retention remain operator-controlled.',
  'The output retains compact normalised observations and errors, not raw RDAP, WHOIS, DNS, HTTP, TLS or page payloads.',
  'A failed source or lookup remains incomplete and does not establish that a previously observed value disappeared.',
] as const);

export const DOMAIN_CONTROL_MONITOR_COMPATIBILITY = defineSchemaCompatibility({
  id: 'cli.domain-control-monitor',
  kind: 'cli_document',
  schema: CLI_DOMAIN_CONTROL_MONITOR_SCHEMA,
  currentVersion: CLI_DOMAIN_CONTROL_MONITOR_VERSION,
  supportedVersions: SUPPORTED_CLI_DOMAIN_CONTROL_MONITOR_VERSIONS,
  acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject',
  migration: 'read_only',
  writeSemantics: 'normalized_rewrite',
  byteBudget: null,
  owner: DOMAIN_CONTROL_MONITOR_LIFECYCLE_OWNER,
  note: 'One-shot bounded control review and optional exact monitor checkpoint whose validated observation projection is reused; not a daemon or scheduler.',
});
