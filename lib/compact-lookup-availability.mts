// Checks the compact availability part of a Lookup response. It has no dependency
// on the complete response contract, so a checkpoint reader can use it alone.

import {
  LOOKUP_CONTROL_CHAR_RE as CONTROL_CHAR_RE, FULL_ONLY_AVAILABILITY_FIELDS, type JsonObject, isJsonObject, normalizedDomain,
  validHttpProvenanceUrl, validObservationDiagnostics, validOptionalNullableText, validStringArray,
} from './lookup-contract-primitives.mts';
import { isWebCollectionQuality } from '../packages/evidence/collection-quality.mts';
import { MAX_LOOKUP_DNS_RECORDS_PER_TYPE } from './lookup-network-evidence-bounds.mts';
import { MAX_HTTP_ATTEMPTS, MAX_HTTP_ERROR_LENGTH, MAX_HTTP_EVIDENCE_REDIRECTS } from '../packages/analysis/http-evidence-bounds.mts';
import { validHttpDeliveryMetadata } from './homepage-metadata-contract.mts';
import { MAX_OBSERVATION_LIMITATIONS, MAX_OBSERVATION_LIMITATION_LENGTH } from '../packages/evidence/observation.mts';

export type CompactLookupAvailabilityState =
  | 'available'
  | 'expiring'
  | 'for_sale'
  | 'registered'
  | 'unknown';

export type CompactLookupConfidence = 'high' | 'low' | 'medium';

type CompactBulkComparisonState = 'error' | 'not_found' | 'partial' | 'success' | 'unavailable';

export type CompactBulkComparisonEvidence = {
  readonly version: 1;
  readonly technology: JsonObject & {
    readonly state: CompactBulkComparisonState;
    readonly ids: string[];
    readonly truncated: boolean;
  };
  readonly tls: JsonObject & {
    readonly state: CompactBulkComparisonState;
    readonly issuerLabel: string | null;
    readonly spkiSha256: string | null;
  };
};

export const MAX_LOOKUP_RESPONSE_HOST_LENGTH = 253;
const MAX_LOOKUP_RESPONSE_PAGE_TITLE_LENGTH = 200;
export const MAX_COMPACT_LOOKUP_AVAILABILITY_KEYS = 128;
const MAX_COMPACT_BULK_TECHNOLOGY_IDS = 12;

const COMPACT_AVAILABILITY_STATES = new Set<CompactLookupAvailabilityState>([
  'available',
  'expiring',
  'for_sale',
  'registered',
  'unknown',
]);

const COMPACT_CONFIDENCE_LEVELS = new Set<CompactLookupConfidence>(['high', 'low', 'medium']);

const COMPACT_BULK_COMPARISON_STATES = new Set<CompactBulkComparisonState>([
  'error',
  'not_found',
  'partial',
  'success',
  'unavailable',
]);

const COMPACT_BULK_TECHNOLOGY_ID_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/u;
const SHA256_RE = /^[a-f0-9]{64}$/u;

export function optionalBoundedText(value: unknown, maxLength: number): boolean {
  return value === undefined || (
    typeof value === 'string'
    && value.length <= maxLength
    && !CONTROL_CHAR_RE.test(value)
  );
}

function validCompactBulkComparison(value: unknown): value is CompactBulkComparisonEvidence {
  if (!isJsonObject(value)
    || Object.keys(value).length > 3
    || value.version !== 1
    || !isJsonObject(value.technology)
    || Object.keys(value.technology).length > 3
    || typeof value.technology.state !== 'string'
    || !COMPACT_BULK_COMPARISON_STATES.has(value.technology.state as CompactBulkComparisonState)
    || !Array.isArray(value.technology.ids)
    || value.technology.ids.length > MAX_COMPACT_BULK_TECHNOLOGY_IDS
    || typeof value.technology.truncated !== 'boolean'
    || !isJsonObject(value.tls)
    || Object.keys(value.tls).length > 3
    || typeof value.tls.state !== 'string'
    || !COMPACT_BULK_COMPARISON_STATES.has(value.tls.state as CompactBulkComparisonState)
    || (value.tls.issuerLabel !== null && !optionalBoundedText(value.tls.issuerLabel, 240))
    || (value.tls.spkiSha256 !== null
      && (typeof value.tls.spkiSha256 !== 'string' || !SHA256_RE.test(value.tls.spkiSha256)))) {
    return false;
  }
  const ids = value.technology.ids;
  return ids.every((id) => typeof id === 'string' && COMPACT_BULK_TECHNOLOGY_ID_RE.test(id))
    && new Set(ids).size === ids.length;
}

function validOptionalHttpUrl(value: unknown): boolean {
  return value === undefined || value === null || validHttpProvenanceUrl(value);
}

function validOptionalHttpStatus(value: unknown): boolean {
  return value === undefined || value === null
    || Number.isInteger(value) && Number(value) >= 100 && Number(value) <= 599;
}

function validObservationLimitations(value: unknown): boolean {
  return value === undefined || Array.isArray(value)
    && value.length <= MAX_OBSERVATION_LIMITATIONS
    && value.every((item) => typeof item === 'string'
      && Boolean(item)
      && item.length <= MAX_OBSERVATION_LIMITATION_LENGTH
      && !CONTROL_CHAR_RE.test(item));
}

export function validObservationFields(value: unknown): value is JsonObject {
  if (!isJsonObject(value)) return false;
  return optionalBoundedText(value.status, 40)
    && optionalBoundedText(value.source, 40)
    && (value.observedAt === null || optionalBoundedText(value.observedAt, 64))
    && (value.scanMode === undefined || value.scanMode === null
      || typeof value.scanMode === 'string' && ['fast', 'deep'].includes(value.scanMode))
    && (value.durationMs === undefined || value.durationMs === null
      || Number.isFinite(value.durationMs) && Number(value.durationMs) >= 0
        && Number(value.durationMs) <= 120_000)
    && (value.complete === undefined || typeof value.complete === 'boolean')
    && (value.truncated === undefined || typeof value.truncated === 'boolean')
    && validObservationLimitations(value.limitations)
    && validObservationDiagnostics(value.diagnostics);
}

export function validNormalizedHttpEvidence(value: unknown): boolean {
  if (!validObservationFields(value)
    || !validOptionalHttpUrl(value.requestUrl)
    || !validOptionalHttpUrl(value.finalUrl)
    || !validObservationLimitations(value.limitations)) return false;

  const redirects = value.redirects;
  if (redirects !== undefined && (!Array.isArray(redirects)
    || redirects.length > MAX_HTTP_EVIDENCE_REDIRECTS
    || !redirects.every((item) => isJsonObject(item)
      && validHttpProvenanceUrl(item.from)
      && validHttpProvenanceUrl(item.to)
      && validOptionalHttpStatus(item.status)
      && (item.queryOmitted === undefined || typeof item.queryOmitted === 'boolean')))) return false;

  const attempts = value.attempts;
  if (attempts !== undefined && (!Array.isArray(attempts)
    || attempts.length > MAX_HTTP_ATTEMPTS
    || !attempts.every((item) => isJsonObject(item)
      && validOptionalHttpUrl(item.url)
      && validOptionalHttpStatus(item.httpStatus)
      && (item.queryOmitted === undefined || typeof item.queryOmitted === 'boolean')
      && (item.outcome === undefined || typeof item.outcome === 'string'
        && ['error', 'response', 'unknown'].includes(item.outcome))
      && (item.error === undefined || item.error === null || typeof item.error === 'string'
        && item.error.length <= MAX_HTTP_ERROR_LENGTH && !CONTROL_CHAR_RE.test(item.error))))) return false;

  if (value.redirectCount !== undefined
    && (!Number.isInteger(value.redirectCount)
      || Number(value.redirectCount) < 0
      || Number(value.redirectCount) > MAX_HTTP_EVIDENCE_REDIRECTS)) return false;
  if (Array.isArray(redirects) && value.redirectCount !== undefined
    && value.redirectCount !== redirects.length) return false;
  if (value.response !== undefined && value.response !== null) {
    if (!isJsonObject(value.response)
      || !validOptionalHttpStatus(value.response.status)
      || value.response.deliveryMetadata !== undefined
        && (!['success', 'partial'].includes(String(value.status))
          || !validHttpDeliveryMetadata(value.response.deliveryMetadata))) return false;
  }
  return true;
}

export function validOptionalStringArray(
  value: unknown,
  maximumItems: number,
  maximumLength: number,
): boolean {
  return value === undefined || validStringArray(value, maximumItems, maximumLength);
}

export function validAvailabilityScalars(value: JsonObject): boolean {
  return (value.applicable === undefined || typeof value.applicable === 'boolean')
    && validOptionalNullableText(value.domain, MAX_LOOKUP_RESPONSE_HOST_LENGTH)
    && validOptionalNullableText(value.state, 40)
    && validOptionalNullableText(value.confidence, 40)
    && validOptionalNullableText(value.activityStatus, 40)
    && validOptionalNullableText(value.websiteProbeDetail, 500)
    && validOptionalNullableText(value.pageTitle, MAX_LOOKUP_RESPONSE_PAGE_TITLE_LENGTH)
    && validOptionalNullableText(value.dnssec, 40)
    && (value.deepScanComplete === undefined || typeof value.deepScanComplete === 'boolean')
    && (value.webCollectionQuality === undefined || isWebCollectionQuality(value.webCollectionQuality))
    && (value.hasMx === undefined || value.hasMx === null || typeof value.hasMx === 'boolean')
    && (value.hasNullMx === undefined || value.hasNullMx === null || typeof value.hasNullMx === 'boolean')
    && (value.hasSpf === undefined || value.hasSpf === null || typeof value.hasSpf === 'boolean')
    && (value.hasDmarc === undefined || value.hasDmarc === null || typeof value.hasDmarc === 'boolean')
    && (value.hasExternalPasswordForm === undefined || value.hasExternalPasswordForm === null || typeof value.hasExternalPasswordForm === 'boolean')
    && validOptionalStringArray(value.mxHosts, MAX_LOOKUP_DNS_RECORDS_PER_TYPE, 253);
}

/** Validate the domain portion shared by the HTTP envelope and locally restored Bulk rows. */
export function validCompactLookupAvailability(availability: unknown, expectedRegistrableDomain: string): boolean {
  if (!isJsonObject(availability) || Object.keys(availability).length > MAX_COMPACT_LOOKUP_AVAILABILITY_KEYS
    || FULL_ONLY_AVAILABILITY_FIELDS.some(key => Object.hasOwn(availability, key))
    || availability.applicable !== true || normalizedDomain(availability.domain) !== expectedRegistrableDomain
    || !COMPACT_AVAILABILITY_STATES.has(availability.state as CompactLookupAvailabilityState)
    || !COMPACT_CONFIDENCE_LEVELS.has(availability.confidence as CompactLookupConfidence)
    || !validAvailabilityScalars(availability)
    || availability.bulkComparison !== undefined && !validCompactBulkComparison(availability.bulkComparison)) return false;
  const page = availability.pageIdentity, http = availability.http;
  return !(isJsonObject(page) && Object.hasOwn(page, 'publicationMetadata'))
    && (http === undefined || http === null || validNormalizedHttpEvidence(http))
    && !(isJsonObject(http) && isJsonObject(http.response) && Object.hasOwn(http.response, 'deliveryMetadata'));
}
