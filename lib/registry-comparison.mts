// Normalized comparison of the domain fields published by RDAP and WHOIS.
// Registries routinely express the same value with different punctuation,
// casing, ordering, or timestamp precision, so comparisons happen on a
// canonical form while consumers retain the original source values.

import { isRedactionMarker } from '../packages/evidence/redaction-markers.mts';
import { AMBIGUOUS_REGISTRAR, hasMultipleRegistrars, publishedValueLimited } from '../packages/evidence/registration-nameservers.mts';
import { isValidAsciiDomainName } from '../packages/contracts/domain-name.mts';
import { registrationDate, registryDateIso, type RegistrationDateField } from '../packages/evidence/registry-dates.mts';

type UnknownRecord = Record<string, unknown>;
type PublishedState = 'absent' | 'redacted' | 'value';
type SourceCondition = 'complete' | 'incomplete' | 'unavailable';
type FieldState = PublishedState | Exclude<SourceCondition, 'complete'>;
type FieldStatus =
  | 'equivalent' | 'conflict' | 'rdap_only' | 'whois_only'
  | 'rdap_redacted' | 'whois_redacted'
  | 'rdap_unavailable' | 'whois_unavailable'
  | 'rdap_incomplete' | 'whois_incomplete';
type RegistryComparisonOptions = {
  rdapStatus?: unknown;
  whoisStatus?: unknown;
  statusNormalizer?: (value: unknown) => string | null;
  rdapPair?: boolean;
  legacyComparison?: boolean;
  rdapFetchedAt?: unknown;
  whoisQueriedAt?: unknown;
  generatedAt?: unknown;
};
type RdapPublicationComparisonOptions = {
  registryStatus?: unknown; registrarStatus?: unknown;
  registryFetchedAt?: unknown; registrarFetchedAt?: unknown; generatedAt?: unknown;
};
type SourceHealth = {
  rdap: UnknownRecord;
  whois: UnknownRecord;
  legacy: boolean;
  rdapStatus: unknown;
  whoisStatus: unknown;
  rdapCondition: SourceCondition;
  whoisCondition: SourceCondition;
};

function isRedacted(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return isRedactionMarker(value);
}

function publishedState(value: unknown): PublishedState {
  if (value === null || value === undefined || value === '') return 'absent';
  if (Array.isArray(value) && value.length === 0) return 'absent';
  if (isRedacted(value)) return 'redacted';
  return 'value';
}

function sourceCondition(status: unknown, legacy: boolean): SourceCondition {
  if (status === 'partial') return 'incomplete';
  if (!legacy && status !== undefined && status !== 'success' && status !== 'complete') return 'unavailable';
  if (typeof status === 'string' && ['error', 'unsupported', 'not_found', 'skipped', 'disabled'].includes(status)) return 'unavailable';
  return 'complete';
}

function fieldState(value: unknown, condition: SourceCondition, source: UnknownRecord, key: string, legacy: boolean, companion?: unknown, eligible?: boolean): FieldState {
  const state = publishedState(value);
  if (!legacy) {
    if (condition === 'unavailable') return condition;
    if (eligible !== undefined && (condition === 'incomplete' || !eligible)) return 'incomplete';
    // A partial chain may still publish a complete scalar. A retained set
    // cannot establish equality (or a difference) when members may be missing.
    if (publishedValueLimited(source, key)
      || key.endsWith('Date') && source.eventsTruncated === true
      || key === 'dnssec' && state === 'value' && !normalizeDnssec(value)) return 'incomplete';
    if (key.endsWith('Date') && state === 'value') {
      // A missing ISO companion can mean that the original failed calendar
      // validation. Never recover it by comparing an unchecked date prefix.
      const iso = registryDateIso(value);
      if (!iso || companion != null && registryDateIso(companion) !== iso) return 'incomplete';
    }
    if (key === 'nameservers' || key === 'statuses') {
      if (condition !== 'complete' || source.chainStatus === 'partial') return 'incomplete';
      if (state === 'value' && (!Array.isArray(value) || value.length > (key === 'statuses' ? 100 : 200)
        || value.some(item => key === 'statuses' ? !normalizeStatus(item)
          : typeof item !== 'string' || !isValidAsciiDomainName(item.trim().replace(/\.$/u, ''))))) return 'incomplete';
    }
  }
  return state === 'absent' && condition !== 'complete' ? condition : state;
}

function registrarValue(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value || null;
  const record = value as UnknownRecord;
  return record.name || record.org || record.handle || null;
}

function record(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : {};
}

function normalizeText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized || null;
}

function normalizeDomain(value: unknown): string | null {
  return typeof value === 'string' ? value.trim().toLowerCase().replace(/\.+$/, '') : null;
}

// Only exact historical evidence verification may replay the former
// permissive date and substring derivations.
function legacyDate(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const trimmed = value.trim();
  const ymd = trimmed.match(/^(\d{4})[-/.](\d{2})[-/.](\d{2})/);
  if (ymd) return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return normalizeText(trimmed);
}

function legacyDnssec(value: unknown): string | null {
  const normalized = normalizeText(value);
  if (!normalized) return null;
  if (/unsigned|not signed|insecure/.test(normalized)) return 'unsigned';
  if (/signed|secure/.test(normalized)) return 'signed';
  return normalized;
}

function normalizeDnssec(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const state = value.trim().toLowerCase();
  if (['signed', 'signeddelegation', 'signed delegation', 'secure', 'yes', 'true', 'active'].includes(state)) return 'signed';
  if (['unsigned', 'not signed', 'insecure', 'no', 'false', 'inactive'].includes(state)) return 'unsigned';
  return null;
}

function normalizeStatus(value: unknown): string | null {
  return typeof value === 'string'
    ? value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
    : null;
}

// RFC 8056: the EPP status "ok" is published as "active" by RDAP.
function registrationStatus(value: unknown): string | null {
  const status = normalizeStatus(value);
  return status === 'ok' ? 'active' : status;
}

// Some registrar RDAP services publish the portable RDAP status vocabulary
// (for example "transfer prohibited") while the registry publishes the
// corresponding client-set EPP status ("client transfer prohibited"). Treat
// those client-set forms as equivalent across RDAP publications, but retain
// the server prefix because a registry-set lock is materially different.
function normalizeRdapPublicationStatus(value: unknown): string | null {
  const normalized = registrationStatus(value);
  if (!normalized) return null;
  return normalized.replace(/^client(?=(?:delete|renew|transfer|update)prohibited$)/, '');
}

function normalizeNameserver(value: unknown): string | null {
  return normalizeDomain(value);
}

function normalizeSet(
  values: unknown,
  normalizeItem: (value: unknown) => string | null,
  maximum = 200,
): string[] {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.slice(0, maximum).map(normalizeItem)
    .filter((value): value is string => Boolean(value)))].sort();
}

function sameNormalizedValue(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((value, index) => value === right[index]);
  }
  return left === right;
}

function displayValue(value: unknown, state: FieldState, status: unknown): string {
  if (state === 'absent') return 'Not published';
  if (state === 'redacted') return 'Redacted by source';
  if (state === 'incomplete' && publishedState(value) !== 'value') return 'Not observed (partial source)';
  if (state === 'unavailable') {
    if (status === 'unsupported') return 'Unsupported by source';
    if (status === 'not_found') return 'No matching registry object';
    if (status === 'skipped') return 'Source skipped';
    if (status === 'disabled') return 'Disabled by deployment policy';
    return 'Source unavailable';
  }
  if (Array.isArray(value)) {
    return value.slice(0, 200)
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.slice(0, 253))
      .join(', ');
  }
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value).slice(0, 1_024)
    : 'Not published';
}

function findRdapEvent(rdap: UnknownRecord, action: string): unknown {
  if (!Array.isArray(rdap.events)) return null;
  const event = rdap.events.slice(0, 100).map(record).find((item) => item.action === action);
  return event?.date || null;
}

function rdapLifecycleDate(rdap: UnknownRecord, field: string, fallbackAction: string): unknown {
  const value = record(rdap.lifecycle)[field];
  return typeof value === 'string' && value ? value : findRdapEvent(rdap, fallbackAction);
}

// Conflict and equivalence require values from both sources. Missing fields
// in a failed, unsupported, skipped, not-found, or partial source are not
// publication differences: preserving that source health prevents a lookup
// failure from being presented as an RDAP/WHOIS disagreement.
function classifyFieldStatus(
  rdapState: FieldState,
  whoisState: FieldState,
  rdapValue: unknown,
  whoisValue: unknown,
  normalize: (value: unknown) => unknown,
): FieldStatus {
  if (rdapState === 'value' && whoisState === 'value') {
    return sameNormalizedValue(normalize(rdapValue), normalize(whoisValue)) ? 'equivalent' : 'conflict';
  }
  if (rdapState === 'redacted' && whoisState === 'redacted') return 'equivalent';
  if (rdapState === 'unavailable') return 'rdap_unavailable';
  if (whoisState === 'unavailable') return 'whois_unavailable';
  if (rdapState === 'incomplete') return 'rdap_incomplete';
  if (whoisState === 'incomplete') return 'whois_incomplete';
  if (rdapState === 'value' && whoisState === 'absent') return 'rdap_only';
  if (whoisState === 'value' && rdapState === 'absent') return 'whois_only';
  if (rdapState === 'redacted') return 'rdap_redacted';
  return 'whois_redacted';
}

function compareField(
  label: string,
  key: string,
  rdapValue: unknown,
  whoisValue: unknown,
  normalize: (value: unknown) => unknown,
  sourceHealth: SourceHealth,
  comparisonValues: { rdap?: unknown; whois?: unknown; rdapEligible?: boolean; whoisEligible?: boolean } = {},
) {
  const rdapPublishedState = publishedState(rdapValue);
  const whoisPublishedState = publishedState(whoisValue);
  if (rdapPublishedState === 'absent' && whoisPublishedState === 'absent') return null;

  const whoisKey = key === 'domain' ? 'domainName' : key === 'handle' ? 'registryDomainId' : key;
  const rdapState = fieldState(rdapValue, sourceHealth.rdapCondition, sourceHealth.rdap, key, sourceHealth.legacy, comparisonValues.rdap, comparisonValues.rdapEligible);
  const whoisState = fieldState(whoisValue, sourceHealth.whoisCondition, sourceHealth.whois, whoisKey, sourceHealth.legacy, comparisonValues.whois, comparisonValues.whoisEligible);

  return {
    label,
    status: classifyFieldStatus(
      rdapState,
      whoisState,
      comparisonValues.rdap ?? rdapValue,
      comparisonValues.whois ?? whoisValue,
      normalize
    ),
    rdapState,
    whoisState,
    rdapDisplay: displayValue(rdapValue, rdapState, sourceHealth.rdapStatus),
    whoisDisplay: displayValue(whoisValue, whoisState, sourceHealth.whoisStatus),
  };
}

export function compareRegistrySources(
  rdapParsed: unknown,
  whoisParsed: unknown,
  options: RegistryComparisonOptions = {},
) {
  const rdap = record(rdapParsed);
  const whois = record(whoisParsed);
  const legacy = options.legacyComparison === true;
  const sourceHealth = {
    rdap, whois, legacy,
    rdapStatus: options.rdapStatus || null,
    whoisStatus: options.whoisStatus || null,
    rdapCondition: sourceCondition(options.rdapStatus, legacy),
    whoisCondition: sourceCondition(options.whoisStatus, legacy),
  };
  const statusNormalizer = options.statusNormalizer ?? (legacy ? normalizeStatus : registrationStatus);
  const normalizeDate = legacy ? legacyDate : (value: unknown) => registryDateIso(value)?.slice(0, 10);
  const dateField = (label: string, field: RegistrationDateField, fallbackAction: string) => {
    if (!legacy) {
      const left = registrationDate(rdap, field, options.rdapFetchedAt, options.generatedAt);
      const right = registrationDate(whois, field, options.whoisQueriedAt, options.generatedAt);
      return compareField(label, field, left.raw ?? left.value ?? rdapLifecycleDate(rdap, field, fallbackAction),
        right.raw ?? right.value ?? rdapLifecycleDate(whois, field, fallbackAction), normalizeDate, sourceHealth,
        { rdap: left.iso, whois: right.iso, rdapEligible: left.complete, whoisEligible: right.complete });
    }
    // Earlier files compared the first event when a summary was absent.
    const rdapLifecycle = record(rdap.lifecycle);
    const whoisLifecycle = record(whois.lifecycle);
    const rdapValue = rdapLifecycleDate(rdap, field, fallbackAction);
    const whoisValue = whois[field] || whoisLifecycle[field] || null;
    return compareField(label, field, rdapValue, whoisValue, normalizeDate, sourceHealth, {
      rdap: rdapLifecycle[`${field}Iso`] || undefined,
      whois: whois[`${field}Iso`] || whoisLifecycle[`${field}Iso`] || undefined,
    });
  };
  // The bounded CLI projection retains ambiguity without copying the contact inventory.
  const ambiguous = (source: UnknownRecord) => !legacy && hasMultipleRegistrars(source);
  const ambiguousLeft = ambiguous(rdap), ambiguousRight = options.rdapPair && ambiguous(whois);
  const fields = [
    compareField('Domain', 'domain', rdap.domain, options.rdapPair ? whois.domain : whois.domainName, normalizeDomain, sourceHealth),
    options.rdapPair ? null : compareField('Registry object ID', 'handle', rdap.handle, whois.registryDomainId, normalizeText, sourceHealth),
    compareField('Registrar', 'registrar', ambiguousLeft ? AMBIGUOUS_REGISTRAR : registrarValue(rdap.registrar),
      ambiguousRight ? AMBIGUOUS_REGISTRAR : options.rdapPair ? registrarValue(whois.registrar) : whois.registrar,
      normalizeText, sourceHealth, { ...(ambiguousLeft && { rdapEligible: false }), ...(ambiguousRight && { whoisEligible: false }) }),
    compareField('Registrar IANA ID', 'registrarIanaId', rdap.registrarIanaId, whois.registrarIanaId, normalizeText, sourceHealth),
    dateField('Created', 'createdDate', 'registration'),
    dateField('Expires', 'expiryDate', 'expiration'),
    dateField('Last updated', 'updatedDate', 'last changed'),
    compareField('DNSSEC', 'dnssec', rdap.dnssec, whois.dnssec, legacy ? legacyDnssec : normalizeDnssec, sourceHealth),
    compareField('Statuses', 'statuses', rdap.statuses, whois.statuses, (values) => normalizeSet(values, statusNormalizer, 100), sourceHealth),
    compareField('Name servers', 'nameservers', rdap.nameservers, whois.nameservers, (values) => normalizeSet(values, normalizeNameserver, 200), sourceHealth),
  ].filter((field) => field !== null);

  const counts: Record<FieldStatus, number> = {
    equivalent: 0, conflict: 0, rdap_only: 0, whois_only: 0,
    rdap_redacted: 0, whois_redacted: 0,
    rdap_unavailable: 0, whois_unavailable: 0,
    rdap_incomplete: 0, whois_incomplete: 0,
  };
  for (const field of fields) counts[field.status] += 1;
  return {
    fields,
    counts,
    sourceHealth: {
      rdap: { status: sourceHealth.rdapStatus, condition: sourceHealth.rdapCondition },
      whois: { status: sourceHealth.whoisStatus, condition: sourceHealth.whoisCondition },
    },
  };
}

const RDAP_PUBLICATION_STATUS = {
  equivalent: 'equivalent',
  conflict: 'conflict',
  rdap_only: 'registry_only',
  whois_only: 'registrar_only',
  rdap_redacted: 'registry_redacted',
  whois_redacted: 'registrar_redacted',
  rdap_unavailable: 'registry_unavailable',
  whois_unavailable: 'registrar_unavailable',
  rdap_incomplete: 'registry_incomplete',
  whois_incomplete: 'registrar_incomplete',
} as const;

type RdapPublicationStatus = typeof RDAP_PUBLICATION_STATUS[keyof typeof RDAP_PUBLICATION_STATUS];

// Registrar RDAP is a separately attributed publication, not a replacement
// for the registry object. Reuse the established pairwise normalization while
// adapting only fields with portable semantics across both RDAP publishers.
// Source-specific object handles and contact inventories stay out of conflict
// classification because different identifiers and disclosure policies are
// expected at each layer.
export function compareRdapPublications(
  registryParsed: unknown,
  registrarParsed: unknown,
  options: RdapPublicationComparisonOptions = {},
) {
  const comparison = compareRegistrySources(
    registryParsed,
    registrarParsed,
    {
      rdapPair: true,
      rdapStatus: options.registryStatus,
      whoisStatus: options.registrarStatus,
      rdapFetchedAt: options.registryFetchedAt,
      whoisQueriedAt: options.registrarFetchedAt,
      generatedAt: options.generatedAt,
      statusNormalizer: normalizeRdapPublicationStatus,
    },
  );

  const counts: Record<RdapPublicationStatus, number> = {
    equivalent: 0,
    conflict: 0,
    registry_only: 0,
    registrar_only: 0,
    registry_redacted: 0,
    registrar_redacted: 0,
    registry_unavailable: 0,
    registrar_unavailable: 0,
    registry_incomplete: 0,
    registrar_incomplete: 0,
  };
  const fields = comparison.fields.map((field) => {
    const status = RDAP_PUBLICATION_STATUS[field.status];
    counts[status] += 1;
    return {
      label: field.label,
      status,
      registryState: field.rdapState,
      registrarState: field.whoisState,
      registryDisplay: field.rdapDisplay,
      registrarDisplay: field.whoisDisplay,
    };
  });

  return {
    fields,
    counts,
    sourceHealth: {
      registry: comparison.sourceHealth.rdap,
      registrar: comparison.sourceHealth.whois,
    },
  };
}
