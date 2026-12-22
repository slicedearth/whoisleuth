import { defineSchemaCompatibility } from './schema-compatibility.mts';
import {
  MAX_DOMAIN_CONTROL_MANIFEST_BYTES,
  MAX_CURRENT_DOMAIN_CONTROL_RECORDS,
  MAX_DOMAIN_CONTROL_DS_PRESENTATION_LENGTH,
} from './domain-control-manifest.mts';

export const DOMAIN_CONTROL_FLIGHT_RECORDER_LIFECYCLE_OWNER = 'packages/contracts/domain-control-flight-recorder-lifecycle.mts';
export const DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA = 'whoisleuth.domain-control-flight-recorder.input';
export const DOMAIN_CONTROL_FLIGHT_RECORDER_SCHEMA = 'whoisleuth.domain-control-flight-recorder';
export const PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION = 1;
export const DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION = 3;
export const SUPPORTED_DOMAIN_CONTROL_FLIGHT_RECORDER_VERSIONS = [PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION, 2, DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION] as const;

export const MIN_FLIGHT_RECORDER_OBSERVATIONS = 1;
export const MAX_FLIGHT_RECORDER_OBSERVATIONS = 200;
export const MAX_FLIGHT_RECORDER_WINDOWS = 40;
export const MAX_FLIGHT_RECORDER_FIELDS = 24;
export const PUBLIC_MAX_FLIGHT_RECORDER_VALUES = 32;
export const MAX_FLIGHT_RECORDER_VALUES = MAX_CURRENT_DOMAIN_CONTROL_RECORDS;
export const DOMAIN_CONTROL_FLIGHT_RECORDER_VALUE_INPUT_FACTOR = 2;
export const MAX_FLIGHT_RECORDER_INPUT_VALUES = MAX_FLIGHT_RECORDER_VALUES
  * DOMAIN_CONTROL_FLIGHT_RECORDER_VALUE_INPUT_FACTOR;
export const PUBLIC_MAX_FLIGHT_RECORDER_INPUT_VALUES = PUBLIC_MAX_FLIGHT_RECORDER_VALUES * DOMAIN_CONTROL_FLIGHT_RECORDER_VALUE_INPUT_FACTOR;
export const MAX_FLIGHT_RECORDER_SOURCE_LENGTH = 120;
export const PUBLIC_MAX_FLIGHT_RECORDER_VALUE_LENGTH = 500;
export const MAX_FLIGHT_RECORDER_VALUE_LENGTH = MAX_DOMAIN_CONTROL_DS_PRESENTATION_LENGTH;
export const MAX_FLIGHT_RECORDER_WINDOW_ID_LENGTH = 64;
export const MAX_FLIGHT_RECORDER_WINDOW_REASON_LENGTH = 400;
export const MAX_FLIGHT_RECORDER_JSON_DEPTH = 8;
export const MAX_FLIGHT_RECORDER_JSON_VALUES = 400_000;
export const MAX_FLIGHT_RECORDER_EVENTS = MAX_FLIGHT_RECORDER_OBSERVATIONS
  * MAX_FLIGHT_RECORDER_FIELDS;
export const MAX_DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_BYTES = MAX_DOMAIN_CONTROL_MANIFEST_BYTES;
export const MAX_DOMAIN_CONTROL_FLIGHT_RECORDER_OUTPUT_BYTES = 32 * 1024 * 1024;

export const DOMAIN_CONTROL_FLIGHT_RECORDER_FIELDS = Object.freeze([
  'registrar',
  'registrar_lock',
  'registry_dnssec',
  'registry_nameservers',
  'whois_nameservers',
  'delegated_nameservers',
  'delegation_ds',
  'mail_exchangers',
  'caa_policy',
  'tls_certificate',
  'tls_public_key',
  'http_origin',
  'page_identity',
] as const);
export const MAX_FLIGHT_RECORDER_UNIQUE_FIELDS = DOMAIN_CONTROL_FLIGHT_RECORDER_FIELDS.length;

export const DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_KEYS = Object.freeze([
  'schema',
  'version',
  'observations',
  'approvedWindows',
] as const);
export const PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_OBSERVATION_KEYS = Object.freeze([
  'domain',
  'observedAt',
  'collectionDepth',
  'fields',
] as const);
export const DOMAIN_CONTROL_FLIGHT_RECORDER_OBSERVATION_KEYS = Object.freeze(['domain', 'capturedAt', 'collectionDepth', 'fields'] as const);
export const PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_FIELD_KEYS = Object.freeze([
  'id',
  'source',
  'state',
  'values',
] as const);
export const DOMAIN_CONTROL_FLIGHT_RECORDER_FIELD_KEYS = Object.freeze([...PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_FIELD_KEYS, 'observedAt'] as const);
export const DOMAIN_CONTROL_FLIGHT_RECORDER_WINDOW_KEYS = Object.freeze([
  'id',
  'domain',
  'startsAt',
  'endsAt',
  'fields',
  'reason',
] as const);
export const DOMAIN_CONTROL_FLIGHT_RECORDER_ROOT_KEYS = Object.freeze([
  'schema',
  'version',
  'generatedAt',
  'domains',
  'observationCount',
  'events',
  'summary',
  'limitations',
] as const);
export const PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_EVENT_KEYS = Object.freeze([
  'id',
  'domain',
  'field',
  'observedAt',
  'kind',
  'state',
  'before',
  'after',
  'source',
  'approvedWindow',
  'explanation',
] as const);
export const SOURCE_TIMED_FLIGHT_RECORDER_EVENT_KEYS = Object.freeze([...PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_EVENT_KEYS, 'capturedAt'] as const);
export const DOMAIN_CONTROL_FLIGHT_RECORDER_EVENT_KEYS = Object.freeze([...SOURCE_TIMED_FLIGHT_RECORDER_EVENT_KEYS, 'collectionDepth', 'changeInterval'] as const);
export const FLIGHT_RECORDER_CHANGE_INTERVAL_KEYS = Object.freeze(['after', 'by', 'incompleteObservations'] as const);
export const HISTORICAL_FLIGHT_RECORDER_APPROVED_WINDOW_KEYS = Object.freeze([
  'id',
  'reason',
] as const);
export const DOMAIN_CONTROL_FLIGHT_RECORDER_APPROVED_WINDOW_KEYS = Object.freeze([...HISTORICAL_FLIGHT_RECORDER_APPROVED_WINDOW_KEYS, 'startsAt', 'endsAt'] as const);
export const PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_SUMMARY_KEYS = Object.freeze([
  'firstObservations',
  'observedChanges',
  'approvedChanges',
  'unexpectedChanges',
  'collectionChanges',
  'recoveredSources',
] as const);
export const DOMAIN_CONTROL_FLIGHT_RECORDER_SUMMARY_KEYS = Object.freeze([...PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_SUMMARY_KEYS, 'incompleteFields'] as const);
export const PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_LIMITATIONS = Object.freeze([
  'The flight recorder compares only supplied bounded observations and performs no collection or configuration change.',
  'Source fields remain separate. A collection failure, partial result, unsupported source, or missing field never becomes evidence that a prior value disappeared.',
  'Approved windows label expected timing but do not delete evidence or establish that a change was authorised, successful, safe, or complete.',
  'Observed changes can reflect publication lag or different collection conditions and require analyst review.',
] as const);

export type DomainControlFlightRecorderField = typeof DOMAIN_CONTROL_FLIGHT_RECORDER_FIELDS[number];
export const SOURCE_TIMED_FLIGHT_RECORDER_LIMITATIONS = Object.freeze([
  ...PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_LIMITATIONS,
  'Capture time and source observation time remain separate. Unknown, conflicting or non-increasing source times cannot establish an observed change.',
] as const);
export const DOMAIN_CONTROL_FLIGHT_RECORDER_LIMITATIONS = Object.freeze([
  ...SOURCE_TIMED_FLIGHT_RECORDER_LIMITATIONS,
  'A change interval is bounded by comparable complete source observations, not an exact change time. Incomplete observations inside it remain explicit. An approved window must contain the whole interval.',
] as const);
export type DomainControlObservationState = 'observed' | 'partial' | 'unavailable' | 'unsupported';

export type DomainControlFlightRecorderObservation = Readonly<{
  domain: string;
  capturedAt: string;
  collectionDepth: 'deep' | 'fast' | 'unknown';
  fields: readonly Readonly<{
    id: DomainControlFlightRecorderField;
    source: string;
    state: DomainControlObservationState;
    values: readonly string[];
    observedAt: string | null;
  }>[];
}>;

export const DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'cli.domain-control-flight-recorder-input',
  kind: 'cli_document',
  schema: DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA,
  currentVersion: DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION,
  supportedVersions: SUPPORTED_DOMAIN_CONTROL_FLIGHT_RECORDER_VERSIONS,
  acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject',
  migration: 'read_only',
  writeSemantics: 'read_only',
  byteBudget: MAX_DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_BYTES,
  owner: DOMAIN_CONTROL_FLIGHT_RECORDER_LIFECYCLE_OWNER,
  note: 'Bounded source-qualified control observations and approved change windows.',
});

export const DOMAIN_CONTROL_FLIGHT_RECORDER_COMPATIBILITY = defineSchemaCompatibility({
  id: 'cli.domain-control-flight-recorder',
  kind: 'cli_document',
  schema: DOMAIN_CONTROL_FLIGHT_RECORDER_SCHEMA,
  currentVersion: DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION,
  supportedVersions: SUPPORTED_DOMAIN_CONTROL_FLIGHT_RECORDER_VERSIONS,
  acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject',
  migration: 'read_only',
  writeSemantics: 'read_only',
  byteBudget: MAX_DOMAIN_CONTROL_FLIGHT_RECORDER_OUTPUT_BYTES,
  owner: DOMAIN_CONTROL_FLIGHT_RECORDER_LIFECYCLE_OWNER,
  note: 'Offline first and last observed control history that preserves expected and unexpected changes.',
});
