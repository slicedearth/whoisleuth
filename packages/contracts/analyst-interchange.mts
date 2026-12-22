import { defineSchemaCompatibility } from './schema-compatibility.mts';
import {
  MANAGED_INDICATOR_SET_SCHEMA,
  MAX_MANAGED_INDICATOR_SET_BYTES,
  MAX_MANAGED_INDICATOR_PLAN_BYTES,
} from './cli-artefact-parameters.mts';

export const ANALYST_INTERCHANGE_LIFECYCLE_OWNER = 'packages/contracts/analyst-interchange-lifecycle.mts';
export const ANALYST_INTERCHANGE_CONTRACT_OWNER = 'packages/contracts/analyst-interchange.mts';
export const INVESTIGATION_CACAO_SPEC_VERSION = 'cacao-2.0';
export const INVESTIGATION_CACAO_PROFILE_VERSION = 3;
export const INVESTIGATION_CACAO_PROFILE_SEMVER = '3.0.0';
export const INVESTIGATION_CACAO_SUPPORTED_PROFILE_VERSIONS = [2, INVESTIGATION_CACAO_PROFILE_VERSION] as const;
export const MAX_INVESTIGATION_CACAO_IMPORT_BYTES = 384 * 1024;
export const BRAND_PROTECTION_OPERATIONS_REPORT_SCHEMA = 'whoisleuth.brand-protection-operations-report';
export const BRAND_PROTECTION_OPERATIONS_REPORT_VERSION = 2;
export const MAX_OPERATIONS_REPORT_BYTES = 64 * 1024;
export const DEFENSIVE_INDICATOR_LIFECYCLE_SCHEMA = 'whoisleuth.internal.defensive-indicators';
export const DEFENSIVE_INDICATOR_EXPORT_VERSION = 2;
export const DEFENSIVE_INDICATOR_MANIFEST_SCHEMA = 'whoisleuth.defensive-indicator-manifest';
export const DEFENSIVE_INDICATOR_ROLLBACK_SCHEMA = 'whoisleuth.defensive-indicator-rollback';
export const STIX_INDICATOR_LIFECYCLE_SCHEMA = 'whoisleuth.internal.stix-indicators';
export const STIX_INDICATOR_EXPORT_VERSION = 2;
export const MISP_INDICATOR_LIFECYCLE_SCHEMA = 'whoisleuth.internal.misp-indicators';
export const MISP_INDICATOR_EXPORT_VERSION = 2;
export { MANAGED_INDICATOR_SET_SCHEMA, MAX_MANAGED_INDICATOR_SET_BYTES, MAX_MANAGED_INDICATOR_PLAN_BYTES };
export const MANAGED_INDICATOR_SET_VERSION = 1;
export const DNS_CHANGE_REHEARSAL_VERSION = 2;
export const DNS_CHANGE_REHEARSAL_EXPORT_SCHEMA = 'whoisleuth.dns-change-rehearsal';
export const MAIL_REPORT_SCHEMA = 'whoisleuth.mail-report-review';
export const MAIL_REPORT_VERSION = 4;
export const MAIL_REPORT_CANONICALIZATION_ROUTES = Object.freeze([
  Object.freeze({ version: 2, canonicalization: 'sorted-json-v1' as const, explicit: false }),
  Object.freeze({ version: 3, canonicalization: 'sorted-json-v2' as const, explicit: true }),
  Object.freeze({ version: MAIL_REPORT_VERSION, canonicalization: 'sorted-json-v2' as const, explicit: true }),
]);
export const REGISTRATION_DISCLOSURE_PLAN_SCHEMA = 'whoisleuth.registration-disclosure-plan';
export const REGISTRATION_DISCLOSURE_PLAN_VERSION = 2;
export const STATIC_PAGE_PATTERN_PACK_SCHEMA = 'whoisleuth.static-page-pattern-pack';
export const STATIC_PAGE_PATTERN_PACK_VERSION = 3;
export const STATIC_PAGE_PATTERN_PACK_SUPPORTED_VERSIONS: readonly number[] = [2, STATIC_PAGE_PATTERN_PACK_VERSION];
export const MAX_STATIC_PAGE_PATTERN_PACK_BYTES = 256 * 1024;
export const WEB_CAPTURE_SUMMARY_SCHEMA = 'whoisleuth.web-capture-summary';
export const WEB_CAPTURE_SUMMARY_VERSION = 1;
export const WEB_CAPTURE_MANIFEST_SCHEMA = 'whoisleuth.web-capture-manifest';
export const WEB_CAPTURE_MANIFEST_VERSION = 4;
export const WEB_CAPTURE_MANIFEST_SUPPORTED_VERSIONS: readonly number[] = [2, 3, WEB_CAPTURE_MANIFEST_VERSION];
export const MAX_WEB_CAPTURE_MANIFEST_BYTES = 1024 * 1024;

export const MANAGED_INDICATOR_SET_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.managed-indicator-set', kind: 'export', schema: MANAGED_INDICATOR_SET_SCHEMA,
  currentVersion: MANAGED_INDICATOR_SET_VERSION, supportedVersions: [MANAGED_INDICATOR_SET_VERSION],
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only',
  writeSemantics: 'read_only', byteBudget: MAX_MANAGED_INDICATOR_SET_BYTES, owner: ANALYST_INTERCHANGE_LIFECYCLE_OWNER,
  note: 'File-backed managed indicator revisions retain original observations, stable identities, explicit renewals and permanent withdrawals. Known predecessors prevent history replacement; content digests do not authenticate authorship or an unavailable earlier chain.',
});

export function serialiseAnalystInterchangeJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
