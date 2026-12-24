import { defineSchemaCompatibility } from './schema-compatibility.mts';
import { MAX_CLI_LOOKUP_BYTES } from './cli-artefact-parameters.mts';

export const CLI_LOOKUP_LIFECYCLE_OWNER = 'packages/contracts/cli-lookup-lifecycle.mts';
export const CLI_LOOKUP_SCHEMA = 'whoisleuth.cli.lookup';
export const PUBLIC_CLI_LOOKUP_VERSION = 1;
export const HOMEPAGE_CLI_LOOKUP_VERSION = 2;
export const COLLECTION_RECEIPT_CLI_LOOKUP_VERSION = 3;
export const CLI_LOOKUP_VERSION = COLLECTION_RECEIPT_CLI_LOOKUP_VERSION;
export const SUPPORTED_CLI_LOOKUP_VERSIONS = Object.freeze([
  PUBLIC_CLI_LOOKUP_VERSION,
  HOMEPAGE_CLI_LOOKUP_VERSION,
  CLI_LOOKUP_VERSION,
] as const);
export { MAX_CLI_LOOKUP_BYTES };
export const MAX_CLI_LOOKUP_STRING_LENGTH = 1_024;
export const MAX_CLI_LOOKUP_JSON_DEPTH = 48;
export const MAX_CLI_LOOKUP_JSON_KEYS = 50_000;
export const MAX_CLI_LOOKUP_JSON_VALUES = 100_000;
export const MAX_CLI_LOOKUP_JSON_CONTAINER_ITEMS = 10_000;

export const CLI_LOOKUP_QUERY_TYPES = Object.freeze([
  'domain',
  'ipv4',
  'ipv6',
  'asn',
] as const);
export const CLI_LOOKUP_REQUIRED_ROOT_KEYS = Object.freeze([
  'schema',
  'version',
  'generatedAt',
  'mode',
  'query',
  'type',
  'diagnostics',
] as const);
export const CLI_LOOKUP_OPTIONAL_ROOT_KEYS = Object.freeze([
  'inputHostname',
  'registrableDomain',
  'isSubdomain',
  'rdap',
  'whois',
  'availability',
  'registryInsights',
  'registrarStanding',
  'reverseDns',
  'networkContext',
  'securityTxt',
  'sslbl',
  'threatIntelligence',
  'collectionContext',
  'collectionReceipt',
] as const);
export const CLI_LOOKUP_DIAGNOSTIC_REQUIRED_KEYS = Object.freeze([
  'rdap',
  'whois',
] as const);

export const CLI_LOOKUP_COMPATIBILITY = defineSchemaCompatibility({
  id: 'cli.lookup',
  kind: 'cli_document',
  schema: CLI_LOOKUP_SCHEMA,
  currentVersion: CLI_LOOKUP_VERSION,
  supportedVersions: SUPPORTED_CLI_LOOKUP_VERSIONS,
  acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject',
  migration: 'read_only',
  writeSemantics: 'normalized_rewrite',
  byteBudget: MAX_CLI_LOOKUP_BYTES,
  owner: CLI_LOOKUP_LIFECYCLE_OWNER,
  note: 'Saved Lookup documents preserve versions 1 and 2; version 3 may retain a bounded collection receipt for the completed operation. Homepage metadata and registrar-standing context remain supported from version 2.',
});
