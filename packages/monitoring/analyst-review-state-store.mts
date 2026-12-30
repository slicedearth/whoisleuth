// Reads, merges and exports saved review decisions. Deciding what a decision means
// for the current evidence stays in analyst-review-state.

import {
  ANALYST_REVIEW_DISPOSITIONS, ANALYST_REVIEW_EVIDENCE_FAMILIES, ANALYST_REVIEW_STATE_SCHEMA, ANALYST_REVIEW_STATE_SCHEMA_VERSION,
  type AnalystReviewDecisionSnapshot, type AnalystReviewDisposition, type AnalystReviewEvidenceFamily,
  type AnalystReviewStateRecord, type AnalystReviewStateStore, MAX_ANALYST_REVIEW_ASSOCIATIONS, MAX_ANALYST_REVIEW_HISTORY,
  MAX_ANALYST_REVIEW_RATIONALE_LENGTH, MAX_ANALYST_REVIEW_STATE_BYTES, MAX_ANALYST_REVIEW_STATE_RECORDS,
} from '../contracts/analyst-review-state-contract.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';

export type UnknownRecord = Record<string, unknown>;

const CONTROL_RE = /[\u0000-\u001f\u007f]/u;
const RATIONALE_INPUT_CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const SAFE_REFERENCE_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
export const SAFE_SUBJECT_RE = /^review:[a-z0-9_]{1,40}:[a-f0-9]{64}$/u;
export const SAFE_FINGERPRINT_RE = /^material:[a-f0-9]{64}$/u;
export const FAMILY_VALUES = new Set<string>(ANALYST_REVIEW_EVIDENCE_FAMILIES);
export const DISPOSITION_VALUES = new Set<string>(ANALYST_REVIEW_DISPOSITIONS);

export const RECORD_KEYS = Object.freeze([
  'subjectKey', 'reviewedFingerprint', 'evidenceFamily', 'disposition', 'rationale',
  'reviewedAt', 'reviewDueAt', 'expiresAt', 'caseIds', 'campaignIds', 'history', 'historyOmitted',
]);

export const SNAPSHOT_KEYS = Object.freeze([
  'reviewedFingerprint', 'disposition', 'rationale', 'reviewedAt', 'reviewDueAt', 'expiresAt',
]);

export const STORE_KEYS = Object.freeze(['schema', 'version', 'records']);

export function inputError(detail: string): TypeError {
  return new TypeError(`Analyst review state must be bounded ordinary JSON data; ${detail}.`);
}

export function ordinaryRecord(value: unknown, label: string): UnknownRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw inputError(`${label} must be an object`);
  }
  let prototype: object | null;
  let keys: readonly PropertyKey[];
  try {
    prototype = Object.getPrototypeOf(value);
    keys = Reflect.ownKeys(value);
  } catch {
    throw inputError(`${label} could not be inspected safely`);
  }
  if (prototype !== Object.prototype && prototype !== null) {
    throw inputError(`${label} has a custom prototype`);
  }
  if (keys.some((key) => typeof key !== 'string')) {
    throw inputError(`${label} has symbol keys`);
  }
  for (const key of keys as string[]) {
    let descriptor: PropertyDescriptor | undefined;
    try { descriptor = Object.getOwnPropertyDescriptor(value, key); }
    catch { throw inputError(`${label} has an unreadable property`); }
    if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) {
      throw inputError(`${label} has accessor or non-enumerable properties`);
    }
  }
  return value as UnknownRecord;
}

export function assertExactKeys(value: UnknownRecord, expected: readonly string[], label: string): void {
  const keys = Object.keys(value);
  if (keys.length !== expected.length || keys.some((key) => !expected.includes(key))) {
    throw inputError(`${label} has missing or undeclared fields`);
  }
}

export function assertAnalystReviewInputGraph(value: unknown): void {
  const pending: Array<{ value: unknown; depth: number; label: string }> = [{ value, depth: 0, label: 'root' }];
  const seen = new WeakSet<object>();
  let nodes = 0;
  let textUnits = 0;
  while (pending.length) {
    const current = pending.pop()!;
    const candidate = current.value;
    if (typeof candidate === 'string') {
      textUnits += candidate.length;
      if (textUnits > MAX_ANALYST_REVIEW_STATE_BYTES * 2) throw inputError('aggregate text exceeds its ceiling');
      continue;
    }
    if (candidate === null || candidate === undefined || typeof candidate === 'boolean') continue;
    if (typeof candidate === 'number') {
      if (!Number.isFinite(candidate)) throw inputError(`${current.label} contains a non-finite number`);
      continue;
    }
    if (typeof candidate !== 'object') throw inputError(`${current.label} contains a non-JSON value`);
    if (current.depth > 8) throw inputError('nesting exceeds its ceiling');
    nodes += 1;
    if (nodes > 8_000) throw inputError('the graph exceeds its node ceiling');
    if (seen.has(candidate)) throw inputError('cycles and shared object references are not supported');
    seen.add(candidate);
    if (Array.isArray(candidate)) {
      if (Object.getPrototypeOf(candidate) !== Array.prototype || candidate.length > 2_000) {
        throw inputError(`${current.label} exceeds its array bound or has a custom prototype`);
      }
      const keys = Reflect.ownKeys(candidate);
      if (keys.some((key) => typeof key === 'symbol') || keys.length !== candidate.length + 1) {
        throw inputError(`${current.label} is sparse or has custom fields`);
      }
      for (let index = 0; index < candidate.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(candidate, String(index));
        if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) {
          throw inputError(`${current.label} contains an accessor or sparse entry`);
        }
        pending.push({ value: descriptor.value, depth: current.depth + 1, label: `${current.label}[${index}]` });
      }
      continue;
    }
    const item = ordinaryRecord(candidate, current.label);
    if (Object.keys(item).length > 16) throw inputError(`${current.label} exceeds its key ceiling`);
    for (const [key, child] of Object.entries(item)) {
      pending.push({ value: child, depth: current.depth + 1, label: `${current.label}.${key}` });
    }
  }
}

export function boundedRationale(value: unknown, label: string, formInput = false): string {
  const maximum = MAX_ANALYST_REVIEW_RATIONALE_LENGTH;
  const controls = formInput ? RATIONALE_INPUT_CONTROL_RE : CONTROL_RE;
  if (typeof value !== 'string' || value.length > maximum * 4 || controls.test(value)) {
    throw inputError(`${label} is invalid`);
  }
  // Forms may contain ordinary line breaks; stored rationale remains single-line.
  const normalized = value.replace(/\s+/gu, ' ').trim();
  if (!normalized || normalized.length > maximum) throw inputError(`${label} is invalid`);
  return normalized;
}

export function timestamp(value: unknown, label: string, nullable = false): string | null {
  if (nullable && (value === null || value === undefined || value === '')) return null;
  const normalized = normalizeExplicitIsoTimestamp(value);
  if (!normalized) throw inputError(`${label} must use an explicit valid date, time and timezone`);
  return normalized;
}

export function referenceList(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.length > MAX_ANALYST_REVIEW_ASSOCIATIONS) {
    throw inputError(`${label} exceeds its association ceiling`);
  }
  const normalized = value.map((entry) => {
    if (typeof entry !== 'string' || !SAFE_REFERENCE_RE.test(entry)) throw inputError(`${label} contains an invalid identifier`);
    return entry;
  });
  if (new Set(normalized).size !== normalized.length) throw inputError(`${label} contains duplicate identifiers`);
  return normalized.sort();
}

function fingerprint(value: unknown, label: string): string {
  if (typeof value !== 'string' || !SAFE_FINGERPRINT_RE.test(value)) throw inputError(`${label} is invalid`);
  return value;
}

export function disposition(value: unknown, label: string): AnalystReviewDisposition {
  if (typeof value !== 'string' || !DISPOSITION_VALUES.has(value)) throw inputError(`${label} is invalid`);
  return value as AnalystReviewDisposition;
}

export function family(value: unknown, label: string): AnalystReviewEvidenceFamily {
  if (typeof value !== 'string' || !FAMILY_VALUES.has(value)) throw inputError(`${label} is invalid`);
  return value as AnalystReviewEvidenceFamily;
}

function normalizeSnapshot(raw: unknown, label: string): AnalystReviewDecisionSnapshot {
  const value = ordinaryRecord(raw, label);
  assertExactKeys(value, SNAPSHOT_KEYS, label);
  const normalizedDisposition = disposition(value.disposition, `${label}.disposition`);
  const normalized: AnalystReviewDecisionSnapshot = {
    reviewedFingerprint: fingerprint(value.reviewedFingerprint, `${label}.reviewedFingerprint`),
    disposition: normalizedDisposition,
    rationale: boundedRationale(value.rationale, `${label}.rationale`),
    reviewedAt: timestamp(value.reviewedAt, `${label}.reviewedAt`)!,
    reviewDueAt: timestamp(value.reviewDueAt, `${label}.reviewDueAt`, true),
    expiresAt: timestamp(value.expiresAt, `${label}.expiresAt`, true),
  };
  if ((normalizedDisposition === 'expected' || normalizedDisposition === 'suppressed') && !normalized.expiresAt) {
    throw inputError(`${label}.expiresAt is required for a time-bounded disposition`);
  }
  if (normalized.expiresAt && Date.parse(normalized.expiresAt) <= Date.parse(normalized.reviewedAt)) {
    throw inputError(`${label}.expiresAt must be later than reviewedAt`);
  }
  if (normalized.reviewDueAt && Date.parse(normalized.reviewDueAt) <= Date.parse(normalized.reviewedAt)) {
    throw inputError(`${label}.reviewDueAt must be later than reviewedAt`);
  }
  return normalized;
}

function historyOmitted(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0) throw inputError(`${label} is invalid`);
  return Number(value);
}

function normalizeStateRecord(raw: unknown, label: string): AnalystReviewStateRecord {
  const value = ordinaryRecord(raw, label);
  assertExactKeys(value, RECORD_KEYS, label);
  if (typeof value.subjectKey !== 'string' || !SAFE_SUBJECT_RE.test(value.subjectKey)) {
    throw inputError(`${label}.subjectKey is invalid`);
  }
  if (!Array.isArray(value.history) || value.history.length > MAX_ANALYST_REVIEW_HISTORY) {
    throw inputError(`${label}.history exceeds its ceiling`);
  }
  const decision = normalizeSnapshot({
    reviewedFingerprint: value.reviewedFingerprint,
    disposition: value.disposition,
    rationale: value.rationale,
    reviewedAt: value.reviewedAt,
    reviewDueAt: value.reviewDueAt,
    expiresAt: value.expiresAt,
  }, `${label}.decision`);
  const history = value.history.map((entry, index) => normalizeSnapshot(entry, `${label}.history[${index}]`));
  return {
    subjectKey: value.subjectKey,
    evidenceFamily: family(value.evidenceFamily, `${label}.evidenceFamily`),
    ...decision,
    caseIds: referenceList(value.caseIds, `${label}.caseIds`),
    campaignIds: referenceList(value.campaignIds, `${label}.campaignIds`),
    history,
    historyOmitted: historyOmitted(value.historyOmitted, `${label}.historyOmitted`),
  };
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

export function emptyAnalystReviewStateStore(): AnalystReviewStateStore {
  return { schema: ANALYST_REVIEW_STATE_SCHEMA, version: ANALYST_REVIEW_STATE_SCHEMA_VERSION, records: [] };
}

export function normalizeAnalystReviewStateStore(raw: unknown): AnalystReviewStateStore {
  if (raw === null || raw === undefined) return emptyAnalystReviewStateStore();
  assertAnalystReviewInputGraph(raw);
  const value = ordinaryRecord(raw, 'root');
  assertExactKeys(value, STORE_KEYS, 'root');
  if (value.schema !== ANALYST_REVIEW_STATE_SCHEMA) throw new Error('This data is not a WHOISleuth analyst review-state document.');
  if (value.version !== ANALYST_REVIEW_STATE_SCHEMA_VERSION) {
    if (typeof value.version === 'number' && Number.isSafeInteger(value.version) && value.version > ANALYST_REVIEW_STATE_SCHEMA_VERSION) {
      throw new Error(`Analyst review state uses newer schema ${value.version}. Update the app before reading or changing it.`);
    }
    throw new Error(`Expected analyst review-state schema ${ANALYST_REVIEW_STATE_SCHEMA_VERSION}.`);
  }
  if (!Array.isArray(value.records) || value.records.length > MAX_ANALYST_REVIEW_STATE_RECORDS) {
    throw inputError('records exceed the collection ceiling');
  }
  const records = value.records.map((entry, index) => normalizeStateRecord(entry, `records[${index}]`));
  if (new Set(records.map((entry) => entry.subjectKey)).size !== records.length) {
    throw inputError('records contain duplicate subject keys');
  }
  records.sort((left, right) => left.subjectKey.localeCompare(right.subjectKey, 'en'));
  const store: AnalystReviewStateStore = {
    schema: ANALYST_REVIEW_STATE_SCHEMA,
    version: ANALYST_REVIEW_STATE_SCHEMA_VERSION,
    records,
  };
  if (byteLength(JSON.stringify(store)) > MAX_ANALYST_REVIEW_STATE_BYTES) {
    throw new Error('Analyst review state exceeds the 512 KiB workspace storage limit.');
  }
  return store;
}

export function currentSnapshot(record: AnalystReviewStateRecord): AnalystReviewDecisionSnapshot {
  return {
    reviewedFingerprint: record.reviewedFingerprint,
    disposition: record.disposition,
    rationale: record.rationale,
    reviewedAt: record.reviewedAt,
    reviewDueAt: record.reviewDueAt,
    expiresAt: record.expiresAt,
  };
}

export function snapshotIdentity(snapshot: AnalystReviewDecisionSnapshot): string {
  return JSON.stringify([
    snapshot.reviewedFingerprint,
    snapshot.disposition,
    snapshot.rationale,
    snapshot.reviewedAt,
    snapshot.reviewDueAt,
    snapshot.expiresAt,
  ]);
}

function mergedReviewHistory(
  current: AnalystReviewStateRecord,
  other: AnalystReviewStateRecord,
): Pick<AnalystReviewStateRecord, 'history' | 'historyOmitted'> {
  const currentIdentity = snapshotIdentity(currentSnapshot(current));
  const byIdentity = new Map<string, AnalystReviewDecisionSnapshot>();
  for (const snapshot of [...current.history, currentSnapshot(other), ...other.history]) {
    const identity = snapshotIdentity(snapshot);
    if (identity !== currentIdentity && !byIdentity.has(identity)) byIdentity.set(identity, snapshot);
  }
  const ordered = [...byIdentity.entries()]
    .sort(([leftIdentity, left], [rightIdentity, right]) => (
      right.reviewedAt.localeCompare(left.reviewedAt)
      || leftIdentity.localeCompare(rightIdentity)
    ));
  const history = ordered.slice(0, MAX_ANALYST_REVIEW_HISTORY).map(([, snapshot]) => snapshot);
  // Missing identities may overlap each other or the visible union. Each
  // source and the union establish a lower bound, not additive losses.
  const knownPrior = Math.max(ordered.length,
    current.history.length + current.historyOmitted,
    other.history.length + other.historyOmitted);
  return { history, historyOmitted: knownPrior - history.length };
}

export function buildAnalystReviewStateExport(raw: unknown): AnalystReviewStateStore {
  return normalizeAnalystReviewStateStore(raw);
}

/** The subjects of these families never include a Brand. */
const FAMILIES_WITHOUT_BRAND: ReadonlySet<string> = new Set<AnalystReviewEvidenceFamily>(['case', 'bulk', 'packet']);

/** A saved decision keeps only a digest of its subject, so its family is all that can rule a Brand out. */
export function mayDecideForBrand(raw: unknown): boolean {
  return normalizeAnalystReviewStateStore(raw).records.some(({ subjectKey }) => !FAMILIES_WITHOUT_BRAND.has(subjectKey.split(':')[1] ?? ''));
}

export function mergeAnalystReviewStateStores(
  localRaw: unknown,
  importedRaw: unknown,
): { store: AnalystReviewStateStore; added: number; updated: number; skipped: number } {
  const local = normalizeAnalystReviewStateStore(localRaw);
  const imported = normalizeAnalystReviewStateStore(importedRaw);
  const records = new Map(local.records.map((record) => [record.subjectKey, record]));
  let added = 0;
  let updated = 0;
  let skipped = 0;
  for (const candidate of imported.records) {
    const existing = records.get(candidate.subjectKey);
    if (!existing) {
      records.set(candidate.subjectKey, candidate);
      added += 1;
    } else {
      const current = candidate.reviewedAt > existing.reviewedAt ? candidate : existing;
      const other = current === candidate ? existing : candidate;
      const merged = { ...current, ...mergedReviewHistory(current, other) };
      if (JSON.stringify(merged) === JSON.stringify(existing)) {
        skipped += 1;
      } else {
        records.set(candidate.subjectKey, merged);
        updated += 1;
      }
    }
  }
  return {
    store: normalizeAnalystReviewStateStore({
      schema: ANALYST_REVIEW_STATE_SCHEMA,
      version: ANALYST_REVIEW_STATE_SCHEMA_VERSION,
      records: [...records.values()],
    }),
    added,
    updated,
    skipped,
  };
}
