import { defineSchemaCompatibility } from './schema-compatibility.mts';
import { MAX_DOMAIN_NAME_LENGTH } from './domain-name.mts';

export const DOMAIN_CONTROL_MANIFEST_LIFECYCLE_OWNER = 'packages/contracts/domain-control-manifest-lifecycle.mts';
export {
  MAX_DOMAIN_CONTROL_MONITOR_CONCURRENCY,
  MAX_DOMAIN_CONTROL_MONITOR_DOMAINS,
  MIN_DOMAIN_CONTROL_MONITOR_CONCURRENCY,
  MIN_DOMAIN_CONTROL_MONITOR_DOMAINS,
} from './domain-control-monitor.mts';

export const DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA = 'whoisleuth.domain-control-manifest-input';
export const DOMAIN_CONTROL_MANIFEST_SCHEMA = 'whoisleuth.domain-control-manifest';
export const PUBLIC_DOMAIN_CONTROL_MANIFEST_INPUT_VERSION = 1;
export const PUBLIC_DOMAIN_CONTROL_MANIFEST_VERSION = 2;
export const DOMAIN_CONTROL_MANIFEST_INPUT_VERSION = 2;
export const DOMAIN_CONTROL_MANIFEST_VERSION = 3;
export const MAX_DOMAIN_CONTROL_MANIFEST_BYTES = 16 * 1024 * 1024;
export const MIN_DOMAIN_CONTROL_MANIFEST_ENTRIES = 1;
export const MAX_DOMAIN_CONTROL_MANIFEST_ENTRIES = 100;
export const MIN_DOMAIN_CONTROL_RECORDS = 0;
export const MAX_CANONICAL_DOMAIN_CONTROL_RECORDS = 32;
export const MAX_CURRENT_DOMAIN_CONTROL_RECORDS = 64;
export const DOMAIN_CONTROL_RECORD_INPUT_BOUND_FACTOR = 4;
export const MAX_DOMAIN_CONTROL_INPUT_RECORDS = MAX_CANONICAL_DOMAIN_CONTROL_RECORDS
  * DOMAIN_CONTROL_RECORD_INPUT_BOUND_FACTOR;
export const MAX_DOMAIN_CONTROL_JSON_DEPTH = 16;
export const MAX_DOMAIN_CONTROL_JSON_VALUES = 400_000;
export const MAX_DOMAIN_CONTROL_NAME_INPUT_LENGTH = 1_024;
export const MAX_DOMAIN_CONTROL_DOMAIN_LENGTH = MAX_DOMAIN_NAME_LENGTH;
export const MAX_DOMAIN_CONTROL_TEXT_LENGTH = 300;
export const MAX_DOMAIN_CONTROL_NOTE_LENGTH = 500;
export const MAX_DOMAIN_CONTROL_TIMESTAMP_LENGTH = 64;
export const MAX_DOMAIN_CONTROL_RECORD_INTEGER_TEXT_LENGTH = 32;
export const MAX_DOMAIN_CONTROL_MX_TEXT_LENGTH = 500;
export const MAX_DOMAIN_CONTROL_CAA_TAG_LENGTH = 32;
export const MAX_DOMAIN_CONTROL_CAA_VALUE_LENGTH = 500;
export const MAX_DOMAIN_CONTROL_CAA_PRESENTATION_LENGTH = 600;
export const MIN_DOMAIN_CONTROL_DS_DIGEST_LENGTH = 2;
export const MAX_DOMAIN_CONTROL_DS_DIGEST_LENGTH = 1_024;
export const MAX_DOMAIN_CONTROL_DS_PRESENTATION_LENGTH = 1_200;
export const DOMAIN_CONTROL_TEXT_INPUT_BOUND_FACTOR = 4;
export const MAX_DOMAIN_CONTROL_MX_PRIORITY = 65_535;
export const MAX_DOMAIN_CONTROL_CAA_FLAGS = 255;
export const MAX_DOMAIN_CONTROL_DS_KEY_TAG = 65_535;
export const MAX_DOMAIN_CONTROL_DS_ALGORITHM = 255;
export const MAX_DOMAIN_CONTROL_DS_DIGEST_TYPE = 255;
export const DOMAIN_CONTROL_SPKI_SHA256_HEX_LENGTH = 64;
export const DOMAIN_CONTROL_DIGEST_SHA256_HEX_LENGTH = 64;
export const DOMAIN_CONTROL_DIGEST_SHA256_LENGTH = 'sha256:'.length
  + DOMAIN_CONTROL_DIGEST_SHA256_HEX_LENGTH;
export const MAX_DOMAIN_CONTROL_GENERIC_JSON_DEPTH = 48;
export const MAX_DOMAIN_CONTROL_GENERIC_JSON_KEYS = 50_000;
export const MAX_DOMAIN_CONTROL_GENERIC_JSON_VALUES = 100_000;
export const MAX_DOMAIN_CONTROL_JSON_CONTAINER_ITEMS = 10_000;
export const MAX_DOMAIN_CONTROL_BROWSER_PROFILE_ENTRIES = 20;
export const MAX_DOMAIN_CONTROL_CLI_REVIEW_JSON_DEPTH = 50;
export const MAX_DOMAIN_CONTROL_CLI_REVIEW_JSON_KEYS = 5_050_000;
export const MAX_DOMAIN_CONTROL_CLI_REVIEW_JSON_VALUES = 10_100_000;
export const MAX_DOMAIN_CONTROL_PORTABLE_BYTES = MAX_DOMAIN_CONTROL_MANIFEST_BYTES;
export const DOMAIN_CONTROL_MANIFEST_INPUT_KEYS = Object.freeze([
  'schema',
  'version',
  'expiresAt',
  'entries',
] as const);
export const DOMAIN_CONTROL_MANIFEST_ROOT_KEYS = Object.freeze([
  'schema',
  'version',
  'generatedAt',
  'expiresAt',
  'entries',
  'limitations',
  'integrity',
] as const);
export const PUBLIC_DOMAIN_CONTROL_MANIFEST_ENTRY_KEYS = Object.freeze([
  'domain',
  'nameservers',
  'ds',
  'mx',
  'caa',
  'tlsIssuer',
  'tlsSpkiSha256',
  'registrarLock',
  'renewalReviewAt',
  'note',
] as const);
export const DOMAIN_CONTROL_MANIFEST_ENTRY_KEYS = Object.freeze([
  ...PUBLIC_DOMAIN_CONTROL_MANIFEST_ENTRY_KEYS, 'recordModes',
] as const);
export const DOMAIN_CONTROL_MANIFEST_INTEGRITY_KEYS = Object.freeze([
  'algorithm',
  'canonicalization',
  'digestSha256',
] as const);
export const DOMAIN_CONTROL_RECORD_LIST_FIELDS = Object.freeze([
  'nameservers',
  'ds',
  'mx',
  'caa',
] as const);
export type DomainControlRecordField = typeof DOMAIN_CONTROL_RECORD_LIST_FIELDS[number];
export const DOMAIN_CONTROL_RECORD_MODE_OPTIONS = Object.freeze([
  { value: 'unconfigured', label: 'Not configured' },
  { value: 'expect_none', label: 'Expect no records' },
  { value: 'expect_records', label: 'Expect records' },
  { value: 'observe_only', label: 'Observe only' },
] as const);
export type DomainControlRecordMode = typeof DOMAIN_CONTROL_RECORD_MODE_OPTIONS[number]['value'];
export type DomainControlRecordModes = Readonly<Record<DomainControlRecordField, DomainControlRecordMode>>;
export const DOMAIN_CONTROL_MX_RECORD_KEYS = Object.freeze([
  'exchange',
  'host',
  'value',
  'priority',
  'preference',
] as const);
export const DOMAIN_CONTROL_CAA_RECORD_KEYS = Object.freeze([
  'critical',
  'flags',
  'tag',
  'value',
] as const);
export const DOMAIN_CONTROL_DS_RECORD_KEYS = Object.freeze([
  'keyTag',
  'key_tag',
  'algorithm',
  'digestType',
  'digest_type',
  'digest',
] as const);
export const PUBLIC_DOMAIN_CONTROL_MANIFEST_LIMITATIONS = Object.freeze([
  'This analyst-authored manifest records intended domain-control state. It does not collect evidence or change registrar, DNS, mail, or certificate configuration.',
  'Empty desired fields are unconfigured rather than claims that a record should be absent.',
] as const);
export const DOMAIN_CONTROL_MANIFEST_LIMITATIONS = Object.freeze([
  PUBLIC_DOMAIN_CONTROL_MANIFEST_LIMITATIONS[0],
  'Record expectations distinguish unconfigured, expected absence, specified records and observation-only fields. Missing or incomplete observations cannot establish absence.',
] as const);

type DomainControlIntegerInput = number | string;

export type DomainControlMxRecordInput = Readonly<{
  exchange?: string | null;
  host?: string | null;
  value?: string | null;
  priority?: DomainControlIntegerInput | null;
  preference?: DomainControlIntegerInput | null;
}>;

export type DomainControlCaaRecordInput = Readonly<{
  critical?: DomainControlIntegerInput | null;
  flags?: DomainControlIntegerInput | null;
  tag: string;
  value: string;
}>;

export type DomainControlDsRecordInput = Readonly<{
  keyTag?: DomainControlIntegerInput | null;
  key_tag?: DomainControlIntegerInput | null;
  algorithm: DomainControlIntegerInput;
  digestType?: DomainControlIntegerInput | null;
  digest_type?: DomainControlIntegerInput | null;
  digest: string;
}>;

export type DomainControlManifestInputEntry = Readonly<{
  domain: string;
  nameservers?: readonly string[];
  ds?: readonly (string | DomainControlDsRecordInput)[];
  mx?: readonly (string | DomainControlMxRecordInput)[];
  caa?: readonly (string | DomainControlCaaRecordInput)[];
  recordModes?: Partial<DomainControlRecordModes>;
  tlsIssuer?: string | null;
  tlsSpkiSha256?: string | null;
  registrarLock?: 'required' | 'not_required' | null;
  renewalReviewAt?: string | null;
  note?: string | null;
}>;

export type DomainControlManifestInput = Readonly<{
  schema: typeof DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA;
  version: typeof DOMAIN_CONTROL_MANIFEST_INPUT_VERSION;
  expiresAt: string;
  entries: readonly DomainControlManifestInputEntry[];
}>;
export const SUPPORTED_DOMAIN_CONTROL_MANIFEST_VERSIONS = Object.freeze([
  PUBLIC_DOMAIN_CONTROL_MANIFEST_VERSION,
  DOMAIN_CONTROL_MANIFEST_VERSION,
] as const);
export const SUPPORTED_DOMAIN_CONTROL_MANIFEST_INPUT_VERSIONS = Object.freeze([
  PUBLIC_DOMAIN_CONTROL_MANIFEST_INPUT_VERSION, DOMAIN_CONTROL_MANIFEST_INPUT_VERSION,
] as const);
export const DOMAIN_CONTROL_MANIFEST_INPUT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.domain-control-manifest-input',
  kind: 'export',
  schema: DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA,
  currentVersion: DOMAIN_CONTROL_MANIFEST_INPUT_VERSION,
  supportedVersions: SUPPORTED_DOMAIN_CONTROL_MANIFEST_INPUT_VERSIONS,
  acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject',
  migration: 'read_only',
  writeSemantics: 'read_only',
  byteBudget: MAX_DOMAIN_CONTROL_MANIFEST_BYTES,
  owner: DOMAIN_CONTROL_MANIFEST_LIFECYCLE_OWNER,
  note: 'Current input supports explicit record expectations. Public input version 1 remains readable with its original empty-field meaning and record normalisation.',
});

export const DOMAIN_CONTROL_MANIFEST_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.domain-control-manifest',
  kind: 'export',
  schema: DOMAIN_CONTROL_MANIFEST_SCHEMA,
  currentVersion: DOMAIN_CONTROL_MANIFEST_VERSION,
  supportedVersions: SUPPORTED_DOMAIN_CONTROL_MANIFEST_VERSIONS,
  acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject',
  migration: 'read_only',
  writeSemantics: 'non_destructive_merge',
  byteBudget: MAX_DOMAIN_CONTROL_MANIFEST_BYTES,
  owner: DOMAIN_CONTROL_MANIFEST_LIFECYCLE_OWNER,
  note: 'Current version 3 retains explicit record expectations. Public version 2 remains verifiable with its exact canonical bytes and empty-field meaning; browser import is an explicit non-destructive field selection.',
});

// The reader and lifecycle inventory share the exact historical document routes.
export const DOMAIN_CONTROL_MANIFEST_DOCUMENT_CONTRACTS = Object.freeze(
  SUPPORTED_DOMAIN_CONTROL_MANIFEST_VERSIONS.map((version) => Object.freeze({
    compatibilityId: DOMAIN_CONTROL_MANIFEST_COMPATIBILITY.id,
    schema: DOMAIN_CONTROL_MANIFEST_SCHEMA,
    version,
    role: 'document' as const,
    lifecycle: version === DOMAIN_CONTROL_MANIFEST_VERSION ? 'current' as const : 'legacy' as const,
    readable: true,
    emitted: version === DOMAIN_CONTROL_MANIFEST_VERSION,
    exactKeys: true,
    extensionPolicy: 'reject' as const,
    futureVersionBehaviour: 'reject' as const,
    migrationTarget: null,
    canonicalisation: 'sorted-json-v2' as const,
    byteBudget: MAX_DOMAIN_CONTROL_MANIFEST_BYTES,
    fixtureIds: Object.freeze([`domain-control-manifest-v${version}`]),
  })),
);

export type DomainControlManifestCanonicalization = 'sorted-json-v2';
export type DomainControlManifestCanonicalizationRoute = Readonly<{
  version: number;
  canonicalization: DomainControlManifestCanonicalization;
  explicit: true;
}>;

function projectDomainControlManifestOperation(): Readonly<{
  schema: typeof DOMAIN_CONTROL_MANIFEST_SCHEMA;
  readableVersions: readonly number[];
  canonicalizationRoutes: readonly DomainControlManifestCanonicalizationRoute[];
  currentVersion: typeof DOMAIN_CONTROL_MANIFEST_VERSION;
  currentCanonicalization: 'sorted-json-v2';
}> {
  const routes: DomainControlManifestCanonicalizationRoute[] = [];
  let currentRoute: DomainControlManifestCanonicalizationRoute | null = null;
  for (const contract of DOMAIN_CONTROL_MANIFEST_DOCUMENT_CONTRACTS) {
    if (contract.schema !== DOMAIN_CONTROL_MANIFEST_SCHEMA
      || contract.role !== 'document'
      || !contract.readable
      || contract.canonicalisation !== 'sorted-json-v2') {
      throw new TypeError('Domain-control manifest lifecycle routes must be readable canonical documents.');
    }
    const route = Object.freeze({
      version: contract.version,
      canonicalization: contract.canonicalisation,
      explicit: true as const,
    });
    routes.push(route);
    if (contract.lifecycle === 'current' || contract.emitted) {
      if (currentRoute || contract.lifecycle !== 'current' || !contract.emitted) {
        throw new TypeError('Domain-control manifest lifecycle must have exactly one current emitted route.');
      }
      currentRoute = route;
    }
  }
  if (routes.length !== SUPPORTED_DOMAIN_CONTROL_MANIFEST_VERSIONS.length
    || routes.some((route, index) => route.version !== SUPPORTED_DOMAIN_CONTROL_MANIFEST_VERSIONS[index])
    || currentRoute?.version !== DOMAIN_CONTROL_MANIFEST_VERSION
    || currentRoute.canonicalization !== 'sorted-json-v2') {
    throw new TypeError('Domain-control manifest lifecycle routes do not match the supported contract history.');
  }
  return Object.freeze({
    schema: DOMAIN_CONTROL_MANIFEST_SCHEMA,
    readableVersions: Object.freeze(routes.map((route) => route.version)),
    canonicalizationRoutes: Object.freeze(routes),
    currentVersion: DOMAIN_CONTROL_MANIFEST_VERSION,
    currentCanonicalization: currentRoute.canonicalization,
  });
}

export const DOMAIN_CONTROL_MANIFEST_OPERATION = projectDomainControlManifestOperation();
export const DOMAIN_CONTROL_MANIFEST_READABLE_VERSIONS = DOMAIN_CONTROL_MANIFEST_OPERATION.readableVersions;
export const DOMAIN_CONTROL_MANIFEST_CANONICALIZATION_ROUTES = DOMAIN_CONTROL_MANIFEST_OPERATION.canonicalizationRoutes;
export const DOMAIN_CONTROL_MANIFEST_CURRENT_CANONICALIZATION = DOMAIN_CONTROL_MANIFEST_OPERATION.currentCanonicalization;
