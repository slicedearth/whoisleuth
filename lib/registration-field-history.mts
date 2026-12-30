// "Why does the Case show another date than Bulk?" Several retained copies of one domain, read side by side for one
// registration field: what each copy shows, which publication supplied it, what it passed over, and when it was observed
// or only received. A difference is explained only from what the copies hold. Nothing is requested and nothing is merged.

import { registrationReadings, type RegistrationCandidate, type RegistrationFieldReading } from '../packages/evidence/registration-field-candidates.mts';
import { REGISTRATION_HISTORY_FIELDS, type RegistrationHistoryField } from '../packages/evidence/registration-history-fields.mts';
import { canonicalNameservers, registrationFieldSource, registrationPublications, compactRegistrationState, resolverNameservers, type CompactRegistrationField } from '../packages/evidence/registration-nameservers.mts';
import { registrarComparisonKey } from '../packages/evidence/registration-object-scope.mts';
import { registryDateIso } from '../packages/evidence/registry-dates.mts';
import type { CaseEvidenceSnapshot, CaseRecord } from '../packages/cases/case-record-contracts.mts';
import { MAX_EVIDENCE_NAMESERVERS, MAX_EVIDENCE_STRING_LENGTH, MAX_RESPONSE_VALUE_LENGTH } from '../packages/contracts/case-portability.mts';
import { casePinHasCompleteObservation } from '../packages/cases/case-evidence-quality.mts';
import { qualifyObservationTime, retainedCheckTime } from '../packages/evidence/observation.mts';
import { MAX_BULK_NAMESERVERS, MAX_BULK_REGISTRAR_LENGTH, type BulkSession, type BulkSessionResult } from '../packages/workspace/bulk-session-model.mts';
import type { LookupEvidenceReplay } from './lookup-evidence-replay.mts';
import { buildLookupKeyFacts, lookupRegistrationDateFacts } from './lookup-key-facts.mts';
import type { SavedLookupDocument } from './saved-lookup-document.mts';

export { REGISTRATION_HISTORY_FIELDS, type RegistrationHistoryField };
export const REGISTRATION_HISTORY_LABELS: Readonly<Record<RegistrationHistoryField, string>> = Object.freeze({
  registrar: 'Registrar', created: 'Creation date', expires: 'Expiry date', nameservers: 'Nameservers',
});
export const MAX_FIELD_HISTORY_COPIES = 60;
export const FIELD_HISTORY_LIMITATIONS: readonly string[] = Object.freeze([
  'This compares only what the selected copies hold. No source is contacted and no copy is changed.',
  'The time a copy was made or received is not the time a value was observed.',
  'A difference can reflect a changed registration, another publication or changed collection conditions. It does not show which value is right.',
]);
export type RetainedCopyKind = 'lookup' | 'evidence_export' | 'case_checkpoint' | 'case_pin' | 'bulk_row';
export const RETAINED_COPY_LABELS: Readonly<Record<RetainedCopyKind, string>> = Object.freeze({
  lookup: 'Saved Lookup', evidence_export: 'Evidence export', case_checkpoint: 'Case checkpoint', case_pin: 'Case evidence pin', bulk_row: 'Bulk result',
});

export interface RetainedRegistrationCopy {
  /** Stable within one selection. */
  id: string;
  kind: RetainedCopyKind;
  /** Local to this selection. No file path or name is retained. */
  inputFile?: number;
  /** The registration domain that the values describe, and the name that was looked up when that was kept. */
  domain: string;
  requestedHostname: string | null;
  /** When this copy was made, which is not when a value was observed. */
  recordedAt: string | null;
  recordedAs: 'generated' | 'exported' | 'captured' | 'pinned' | 'received' | 'checked';
  /** Null where the copy holds nothing about that field. */
  fields: Readonly<Record<RegistrationHistoryField, RegistrationFieldReading | null>>;
  /** What this format leaves out, so that a missing explanation is not read as an answer. */
  omits: string | null;
}

const EMPTY: RegistrationFieldReading = Object.freeze({ chosen: null, others: Object.freeze([]) });
const alone = (chosen: RegistrationCandidate | null): RegistrationFieldReading => ({ chosen, others: [] });
const SUPPLIERS = { rdap: 'Registry RDAP', whois: 'WHOIS', dns: 'DNS' } as const;

export function lookupRegistrationCopy(document: SavedLookupDocument, id: string): RetainedRegistrationCopy {
  const facts = buildLookupKeyFacts(document), sources = lookupRegistrationDateFacts(document, 'createdDate'), publications = registrationPublications(document);
  const clock = (source: string) => {
    const item = sources.find(fact => fact.source === source);
    return { state: item?.sourceState ?? 'not_collected', complete: item?.sourceState === 'partial' ? false : null, observedAt: item?.observedAt ?? null };
  };
  const availability = document.availability as Readonly<Record<string, unknown>> | undefined;
  return {
    id, kind: 'lookup', domain: document.registrableDomain, requestedHostname: typeof document.inputHostname === 'string' ? document.inputHostname : null,
    recordedAt: document.generatedAt, recordedAs: 'generated', omits: null,
    fields: registrationReadings(publications, { rdap: clock('Registry RDAP'), whois: clock('WHOIS') },
      field => facts.find(fact => fact.id === `registration.${field}`), resolverNameservers(availability ?? {}, document.registrableDomain)),
  };
}

export function evidenceRegistrationCopy(replay: LookupEvidenceReplay, id: string): RetainedRegistrationCopy | null {
  return replay.registrationReadings && replay.caseDomain ? {
    id, kind: 'evidence_export', domain: replay.caseDomain, requestedHostname: replay.target,
    recordedAt: replay.exportedAt, recordedAs: 'exported', fields: replay.registrationReadings, omits: null,
  } : null;
}

function compact(value: string | null | undefined, source: string | null, state: string, observedAt: string | null, complete: boolean | null = null): RegistrationFieldReading {
  return value ? alone({ source, value, state, complete, observedAt }) : EMPTY;
}
function compactNames(names: readonly string[], source: string | null, state: string, observedAt: string | null, complete: boolean | null): RegistrationFieldReading {
  return names.length ? alone({ source, value: names.join(', '), names, state, complete, observedAt }) : EMPTY;
}

function checkpointCopy(record: Pick<CaseRecord, 'id' | 'domain'>, snapshot: CaseEvidenceSnapshot): RetainedRegistrationCopy {
  const state = 'not_recorded';
  return {
    id: `case:${record.id}:${snapshot.id}`, kind: 'case_checkpoint', domain: record.domain, requestedHostname: snapshot.inputHostname,
    recordedAt: snapshot.capturedAt, recordedAs: 'captured',
    omits: 'A Case checkpoint keeps one value for each field and one capture time. It does not name the publication, its own time or the values that were passed over.',
    fields: {
      registrar: compact(snapshot.registrar, null, state, null, snapshot.registrar && snapshot.registrar.length >= MAX_EVIDENCE_STRING_LENGTH ? false : null),
      created: compact(snapshot.createdDate, null, state, null),
      expires: compact(snapshot.expiryDate, null, state, null), nameservers: compactNames(snapshot.nameservers, null, state, null,
        snapshot.nameservers.length >= MAX_EVIDENCE_NAMESERVERS || snapshot.nameservers.some(name => name.length >= MAX_EVIDENCE_STRING_LENGTH) ? false : null),
    },
  };
}

const PIN_FIELDS: Readonly<Record<string, RegistrationHistoryField>> = {
  'registration.registrar': 'registrar', 'registration.created': 'created', 'registration.expires': 'expires', 'registration.nameservers': 'nameservers',
};
function pinCopy(record: Pick<CaseRecord, 'id' | 'domain'>, pin: CaseRecord['evidencePins'][number]): RetainedRegistrationCopy | null {
  const field = pin.field && Object.hasOwn(PIN_FIELDS, pin.field) ? PIN_FIELDS[pin.field] : null;
  if (!field) return null;
  const inScope = pin.observationHostname === record.domain;
  const complete = inScope && casePinHasCompleteObservation(pin) && pin.value.length < MAX_RESPONSE_VALUE_LENGTH;
  const names = field === 'nameservers' ? pin.value.split(/\s*[,·]\s*|\s+/u).filter(Boolean) : [];
  const reading = field === 'nameservers' ? compactNames(names, pin.source, pin.sourceState ?? 'not_recorded', pin.observedAt, complete)
    : compact(pin.value, pin.source, pin.sourceState ?? 'not_recorded', pin.observedAt, complete);
  return {
    id: `pin:${record.id}:${pin.id}`, kind: 'case_pin', domain: record.domain, requestedHostname: pin.observationHostname ?? null,
    recordedAt: pin.createdAt, recordedAs: 'pinned', omits: inScope ? 'An evidence pin keeps one field. It does not record the values that were passed over.'
      : 'This pin does not identify the Case domain as its registration subject. Its value is not compared.',
    fields: { registrar: null, created: null, expires: null, nameservers: null, [field]: reading },
  };
}

/** Every checkpoint and registration pin of one Case, newest first. */
export function caseRegistrationCopies(record: Pick<CaseRecord, 'id' | 'domain' | 'evidenceHistory' | 'evidencePins'>): RetainedRegistrationCopy[] {
  return [
    ...record.evidenceHistory.filter(item => item.registrar || item.createdDate || item.expiryDate || item.nameservers.length).map(item => checkpointCopy(record, item)),
    ...record.evidencePins.flatMap(pin => pinCopy(record, pin) ?? []),
  ].sort((left, right) => String(right.recordedAt).localeCompare(String(left.recordedAt)));
}

const known = (value: string) => value && value !== '—' ? value : null;
export function bulkRegistrationCopy(session: Pick<BulkSession, 'id' | 'updatedAt'>, result: BulkSessionResult): RetainedRegistrationCopy {
  const { observedAt: recordedAt, observedAtBasis } = retainedCheckTime(result);
  const source = (field: CompactRegistrationField) => {
    const supplier = registrationFieldSource(result, field);
    const clock = result.sourceCoverage.find(row => row.source === supplier)?.observedAt;
    const { observedAt, timeStatus } = qualifyObservationTime(clock, recordedAt ?? clock);
    const state = compactRegistrationState(result.sourceCoverage, supplier);
    return { name: supplier ? SUPPLIERS[supplier] : null, state, observedAt, limited: timeStatus === 'rejected' || (state !== 'complete' && state !== 'not_recorded') };
  };
  const value = (text: string | null, field: CompactRegistrationField) => {
    const { name, state, observedAt, limited } = source(field);
    const clipped = field === 'registrarName' && text && text.length >= MAX_BULK_REGISTRAR_LENGTH;
    return compact(text, name, state, observedAt, limited || clipped ? false : null);
  };
  const names = source('nameservers');
  return {
    id: `bulk:${session.id}:${result.domain}`, kind: 'bulk_row', domain: result.domain, requestedHostname: null,
    recordedAt, recordedAs: observedAtBasis === 'receipt' ? 'received' : 'checked',
    omits: 'A Bulk result keeps the value that was used and, in newer results, its source. It does not record the values that were passed over.',
    fields: {
      registrar: value(known(result.registrar), 'registrarName'), created: value(result.createdDate, 'createdDate'), expires: value(result.expiryDate, 'expiryDate'),
      nameservers: compactNames(result.nameservers, names.name, names.state, names.observedAt, names.limited || result.nameservers.length >= MAX_BULK_NAMESERVERS ? false : null),
    },
  };
}

export type DatePrecision = 'time' | 'day' | 'unknown';
/** Whether a retained date still has the clock time that its registry gave. A midnight that a format adds is not one. */
export function datePrecision(item: RegistrationCandidate): DatePrecision {
  if (item.published) return item.published.includes(':') ? 'time' : 'day';
  if (!item.value.includes(':')) return 'day';
  return /T00:00:00(?:\.0+)?Z$/u.test(item.value) || item.published === null ? 'unknown' : 'time';
}

/** The value as this copy can support it. A clock time is left out when it was never recorded. */
export function registrationValueText(field: RegistrationHistoryField, item: RegistrationCandidate): string {
  if (field !== 'created' && field !== 'expires') return item.value;
  const iso = registryDateIso(item.value), precision = datePrecision(item);
  return !iso ? item.value : precision === 'time' ? iso : precision === 'day' ? `${iso.slice(0, 10)}, no time recorded` : `${iso.slice(0, 10)}, midnight UTC or no time recorded`;
}

// Each reader qualifies its own storage bounds. A full publication is not clipped at a compact store's limit.
function comparable(field: RegistrationHistoryField, item: RegistrationCandidate): string | null {
  if (item.complete === false || item.value.endsWith('…')) return null;
  if (field === 'registrar') return registrarComparisonKey(item.value) || null;
  if (field !== 'nameservers') return registryDateIso(item.value);
  if (!item.names) return null;
  return canonicalNameservers(item.names)?.join(' ') ?? null;
}

export type FieldComparisonState = 'same' | 'same_day' | 'different' | 'not_comparable';
export const FIELD_COMPARISON_LABELS: Readonly<Record<FieldComparisonState, string>> = Object.freeze({
  same: 'Same value', same_day: 'Same day, with less detail', different: 'Different value', not_comparable: 'Not compared',
});
export const UNEXPLAINED_DIFFERENCE = 'These copies do not record why the values differ.';
export interface FieldComparison {
  state: FieldComparisonState;
  /** What the two copies themselves show about the result. */
  reasons: readonly string[];
  /** Set for a difference that the copies cannot explain. */
  unexplained: boolean;
}

type Side = Readonly<{ name: string; copy: RetainedRegistrationCopy; reading: RegistrationFieldReading | null }>;
const DAY = 86_400_000;

function precisionReasons(sides: readonly Side[]): string[] {
  return sides.flatMap(({ name, reading }) => {
    const precision = reading?.chosen ? datePrecision(reading.chosen) : null;
    return precision === 'day' ? [`${name} has only the day, without a time or time zone.`]
      : precision === 'unknown' ? [`${name} shows midnight UTC, which this format also writes when only a day was published.`] : [];
  });
}

/** Compares what two copies show for one field. The names, such as "Copy 2", are used in the sentences. */
export function compareRegistrationField(field: RegistrationHistoryField, left: Side, right: Side): FieldComparison {
  const sides = [left, right], a = left.reading?.chosen, b = right.reading?.chosen;
  const result = (state: FieldComparisonState, reasons: readonly string[], unexplained = false): FieldComparison => ({ state, reasons, unexplained });
  if (left.copy.domain !== right.copy.domain) return result('not_comparable', [`They describe different registrations: ${left.copy.domain} and ${right.copy.domain}.`]);
  if (!a || !b) return result('not_comparable', sides.flatMap(({ name, reading }) => reading?.chosen ? [] : [`${name} holds no ${REGISTRATION_HISTORY_LABELS[field].toLowerCase()}. That does not show that none was published.`]));
  const first = comparable(field, a), second = comparable(field, b);
  if (first === null || second === null) return result('not_comparable', sides.flatMap(({ name, reading }) => reading?.chosen && comparable(field, reading.chosen) === null
    ? [field === 'nameservers' ? `The list in ${name} is incomplete or was shortened, so it is not compared as a whole.`
      : field === 'registrar' ? `The name in ${name} is incomplete or may have been shortened.` : `The date in ${name} is incomplete or cannot be read as a day or time.`] : []));
  const date = field === 'created' || field === 'expires', exact = date && sides.every(({ reading }) => datePrecision(reading!.chosen!) === 'time');
  if (first === second && (!date || exact || datePrecision(a) === 'day' && datePrecision(b) === 'day')) return result('same', []);
  if (date && first.slice(0, 10) === second.slice(0, 10) && !exact) return result('same_day', precisionReasons(sides));

  const reasons: string[] = [];
  for (const [shown, other] of [[a, right], [b, left]] as const) {
    const holder = other === right ? left : right, key = comparable(field, shown);
    for (const candidate of other.reading!.others) {
      const value = comparable(field, candidate);
      if (value === null || key === null) continue;
      const lessPrecise = date && (datePrecision(shown) !== 'time' || datePrecision(candidate) !== 'time');
      if (lessPrecise ? value.slice(0, 10) !== key.slice(0, 10) : value !== key) continue;
      const match = lessPrecise ? 'the same day as' : 'the value shown in';
      reasons.push(`${other.name} also holds ${match} ${holder.name}, from ${candidate.source ?? 'an unnamed source'}. ${candidate.reason}`);
    }
  }
  if (a.source && b.source && a.source !== b.source) reasons.push(`They come from different publications: ${a.source} in ${left.name} and ${b.source} in ${right.name}.`);
  else if (a.source && a.source === b.source && a.observedAt && b.observedAt && a.observedAt !== b.observedAt) {
    reasons.push(`Both come from ${a.source}, observed at different times: ${a.observedAt} in ${left.name} and ${b.observedAt} in ${right.name}.`);
  }
  if (date && !exact && Math.abs(Date.parse(first) - Date.parse(second)) < DAY * 1.5) reasons.push(...precisionReasons(sides), 'The dates are close enough for a missing time or time zone to account for the difference.');
  if (reasons.length) return result('different', reasons);
  return result('different', [...new Set(sides.flatMap(({ copy }) => copy.omits ? [copy.omits] : []))], true);
}

export interface RegistrationFieldHistory {
  field: RegistrationHistoryField;
  domain: string;
  /** Against the first copy, in the order given. The first copy has none. */
  rows: readonly Readonly<{ name: string; copy: RetainedRegistrationCopy; reading: RegistrationFieldReading | null; comparison: FieldComparison | null }>[];
  /** How many different values the comparable copies show. */
  distinctValues: number;
  /** Copies beyond the limit. They are counted, not compared. */
  omittedCopies: number;
  /** Only supplied files have a position. In-workspace copies contribute to the total alone. */
  omittedByFile: readonly Readonly<{ file: number; copies: number }>[];
}

/** Keep the requested reference first. When the limit binds, reserve one reading from each selected file
 * before filling the remaining places in the original order. An empty reading is a last resort. */
function boundedSelection(copies: readonly RetainedRegistrationCopy[], field: RegistrationHistoryField) {
  if (copies.length <= MAX_FIELD_HISTORY_COPIES) return { selected: copies, omittedByFile: [] };
  const reserved = new Map<number, number>();
  for (const [index, copy] of copies.entries()) {
    if (copy.inputFile === undefined) continue;
    const prior = reserved.get(copy.inputFile);
    if (prior === undefined || (!copies[prior]!.fields[field]?.chosen && copy.fields[field]?.chosen)) reserved.set(copy.inputFile, index);
  }
  const keep = new Set([0, ...reserved.values()]);
  if (keep.size > MAX_FIELD_HISTORY_COPIES) throw new TypeError('Choose fewer files to compare.');
  for (let index = 0; keep.size < MAX_FIELD_HISTORY_COPIES; index++) keep.add(index);
  const omitted = new Map<number, number>();
  const selected = copies.filter(({ inputFile }, index) => {
    if (keep.has(index)) return true;
    if (inputFile !== undefined) omitted.set(inputFile, (omitted.get(inputFile) ?? 0) + 1);
    return false;
  });
  return { selected, omittedByFile: Array.from(omitted, ([file, copies]) => ({ file, copies })) };
}

export function registrationFieldHistory(copies: readonly RetainedRegistrationCopy[], field: RegistrationHistoryField): RegistrationFieldHistory | null {
  const [first] = copies;
  if (!first) return null;
  const { selected, omittedByFile } = boundedSelection(copies, field);
  const sides = selected.map((copy, index): Side => ({ name: `Copy ${index + 1}`, copy, reading: copy.fields[field] }));
  // Copies that keep only the day cannot be told apart from others of the same day. Exact times on one day can.
  const values = new Map<string, Set<string>>();
  for (const { copy, reading } of sides) {
    const chosen = copy.domain === first.domain ? reading?.chosen : null, key = chosen ? comparable(field, chosen) : null;
    if (!chosen || key === null) continue;
    const date = field === 'created' || field === 'expires', group = date ? key.slice(0, 10) : key, exact = values.get(group) ?? new Set<string>();
    values.set(group, exact);
    if (date && datePrecision(chosen) === 'time') exact.add(key);
  }
  const distinctValues = [...values.values()].reduce((total, exact) => total + Math.max(1, exact.size), 0);
  return { field, domain: first.domain, distinctValues, omittedCopies: copies.length - selected.length, omittedByFile,
    rows: sides.map((side, index) => ({ ...side, comparison: index ? compareRegistrationField(field, sides[0]!, side) : null })) };
}
