// Versions, limits and shared field checks of the profiles inside a Lookup
// response. Collectors and saved-evidence checks read them without the sanitisers.

import {
  type JsonObject, isJsonObject, validBoundedString, validObservationDiagnostics, validUint,
} from './lookup-contract-primitives.mts';
import {
  CREDENTIAL_CATEGORY_NAMES, MAX_CREDENTIAL_FORMS, MAX_CREDENTIAL_INPUTS, validCredentialFormAttribution,
} from '../packages/evidence/credential-form-attribution.mts';
import {
  MAX_OBSERVATION_LIMITATIONS, MAX_OBSERVATION_LIMITATION_LENGTH, OBSERVATION_VERSION, normalizeExplicitIsoTimestamp,
} from '../packages/evidence/observation.mts';

export const TECHNOLOGY_PROFILE_VERSION = 12;
export const MAX_TECHNOLOGY_FINDINGS = 24;
export const MAX_EVIDENCE_PER_TECHNOLOGY = 4;
export const MAX_TECHNOLOGY_EVIDENCE_DESCRIPTION_LENGTH = 180;
export const BROWSER_LIBRARY_PROFILE_VERSION = 2;
export const MAX_LIBRARY_FINDINGS = 16;
export const WEBSITE_SECURITY_POSTURE_VERSION = 3;
export const MAX_SECURITY_POSTURE_FINDINGS = 32;
export const CREDENTIAL_SURFACE_PROFILE_VERSION = 2;
export const STRUCTURED_DATA_IDENTITY_VERSION = 1;
export const MAX_STRUCTURED_DATA_ENTITIES = 16;
export const MAX_STRUCTURED_DATA_SAME_AS_HOSTS = 12;
export const PAGE_ROLE_PROFILE_VERSION = 1;
export const MAX_PAGE_ROLE_FINDINGS = 4;
export const MAX_PAGE_ROLE_EVIDENCE = 4;
export const CLIENT_BEHAVIOR_PROFILE_VERSION = 1;
export const MAX_CLIENT_BEHAVIOR_INDICATORS = 12;

export type ChildContractState = 'supported' | 'unsupported' | 'invalid';

export const OBSERVATION_FIELDS = Object.freeze([
  'version', 'status', 'observedAt', 'scanMode', 'source', 'durationMs',
  'complete', 'truncated', 'limitations', 'diagnostics',
]);

const CREDENTIAL_METHOD_KEYS = Object.freeze(['missing', 'get', 'post', 'dialog', 'other']);
const CREDENTIAL_ACTION_KEYS = Object.freeze(['sameOrigin', 'external', 'missing', 'cleartext', 'unclassified']);
const CREDENTIAL_CATEGORY_KEYS = CREDENTIAL_CATEGORY_NAMES;

export function hasOnlyKeys(value: JsonObject, allowed: readonly string[]): boolean {
  const keys = Object.keys(value);
  const allowedKeys = new Set(allowed);
  return keys.length <= allowed.length && keys.every((key) => allowedKeys.has(key));
}

export function childVersionState(
  value: unknown,
  field: string,
  supportedVersions: readonly number[],
): ChildContractState {
  if (!isJsonObject(value)) return 'invalid';
  const version = value[field];
  if (Number.isSafeInteger(version) && supportedVersions.includes(Number(version))) return 'supported';
  return Number.isSafeInteger(version) && Number(version) > Math.max(...supportedVersions)
    ? 'unsupported'
    : 'invalid';
}

export function validExactStringArray(
  value: unknown,
  maximumItems: number,
  maximumLength: number,
  allowed?: ReadonlySet<string>,
): boolean {
  return Array.isArray(value)
    && value.length <= maximumItems
    && value.every((item) => validBoundedString(item, maximumLength)
      && (!allowed || allowed.has(String(item))))
    && new Set(value).size === value.length;
}

export function validProfileObservation(
  value: JsonObject,
  statuses: ReadonlySet<string>,
  sources: ReadonlySet<string>,
): boolean {
  if (value.version !== OBSERVATION_VERSION
    || typeof value.status !== 'string'
    || !statuses.has(value.status)
    || typeof value.source !== 'string'
    || !sources.has(value.source)
    || normalizeExplicitIsoTimestamp(value.observedAt) !== value.observedAt
    || value.scanMode !== 'deep'
    || !(value.durationMs === null
      || Number.isSafeInteger(value.durationMs)
        && Number(value.durationMs) >= 0
        && Number(value.durationMs) <= 120_000)
    || typeof value.complete !== 'boolean'
    || typeof value.truncated !== 'boolean'
    || !validExactStringArray(
      value.limitations,
      MAX_OBSERVATION_LIMITATIONS,
      MAX_OBSERVATION_LIMITATION_LENGTH,
    )
    || !isJsonObject(value.diagnostics)
    || !validObservationDiagnostics(value.diagnostics)) return false;
  if (value.status === 'success' && value.complete !== true) return false;
  if (value.status !== 'success' && value.complete !== false) return false;
  if (value.complete === true && value.truncated === true) return false;
  return true;
}

export function hasExactKeys(value: JsonObject, expected: readonly string[]): boolean {
  return Object.keys(value).length === expected.length && hasOnlyKeys(value, expected);
}

export function validExactUintRecord(value: unknown, keys: readonly string[], maximum: number): boolean {
  return isJsonObject(value)
    && hasExactKeys(value, keys)
    && keys.every((key) => validUint(value[key], maximum));
}

function validCredentialCountRecord(
  value: unknown,
  keys: readonly string[],
  maximum: number,
): value is JsonObject {
  return validExactUintRecord(value, keys, maximum);
}

export function credentialSurfaceContractState(value: unknown): ChildContractState {
  const versionState = childVersionState(value, 'credentialSurfaceVersion', [1, CREDENTIAL_SURFACE_PROFILE_VERSION]);
  if (versionState !== 'supported') return versionState;
  const profile = value as JsonObject;
  const forms = profile.forms;
  const inputs = profile.inputs;
  if (!hasExactKeys(profile, [...OBSERVATION_FIELDS, 'credentialSurfaceVersion', 'forms', 'inputs', ...(profile.credentialSurfaceVersion === 2 ? ['formAttribution'] : [])])
    || !validProfileObservation(profile, new Set(['success', 'partial']), new Set(['html']))
    || !isJsonObject(forms)
    || !hasExactKeys(forms, ['count', 'methods', 'actions'])
    || !validUint(forms.count, MAX_CREDENTIAL_FORMS)
    || !validCredentialCountRecord(forms.methods, CREDENTIAL_METHOD_KEYS, MAX_CREDENTIAL_FORMS)
    || !validCredentialCountRecord(forms.actions, CREDENTIAL_ACTION_KEYS, MAX_CREDENTIAL_FORMS)
    || CREDENTIAL_METHOD_KEYS.reduce((sum, key) => sum + Number((forms.methods as JsonObject)[key]), 0) !== forms.count
    || CREDENTIAL_ACTION_KEYS.reduce((sum, key) => sum + Number((forms.actions as JsonObject)[key]), 0) !== forms.count
    || !isJsonObject(inputs)
    || !hasExactKeys(inputs, ['count', 'classifiedCount', 'categories'])
    || !validUint(inputs.count, MAX_CREDENTIAL_INPUTS)
    || !validUint(inputs.classifiedCount, MAX_CREDENTIAL_INPUTS)
    || Number(inputs.classifiedCount) > Number(inputs.count)
    || !validCredentialCountRecord(inputs.categories, CREDENTIAL_CATEGORY_KEYS, MAX_CREDENTIAL_INPUTS)) return 'invalid';
  if (profile.credentialSurfaceVersion === 2 && (!validCredentialFormAttribution(profile.formAttribution)
    || profile.formAttribution.forms.length !== forms.count
    || (profile.complete === true && !profile.formAttribution.complete))) return 'invalid';
  if (profile.credentialSurfaceVersion === 2 && validCredentialFormAttribution(profile.formAttribution)) {
    const attribution = profile.formAttribution;
    if (CREDENTIAL_CATEGORY_KEYS.some(key => attribution.forms.reduce((sum, form) => sum + form.categories[key], 0) > Number((inputs.categories as JsonObject)[key]))) return 'invalid';
  }
  return 'supported';
}
