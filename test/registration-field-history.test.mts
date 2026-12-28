import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCliLookupDocument, parseSavedLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { classifyQuery } from '../lib/classify.mts';
import { normalizeSnapshot } from '../packages/cases/case-evidence-model.mts';
import { MAX_EVIDENCE_NAMESERVERS, MAX_EVIDENCE_STRING_LENGTH } from '../packages/contracts/case-portability.mts';
import { buildLookupEvidence } from '../lib/evidence-export.mts';
import { parseLookupEvidenceReplay } from '../lib/lookup-evidence-replay.mts';
import {
  MAX_FIELD_HISTORY_COPIES, bulkRegistrationCopy, caseRegistrationCopies, compareRegistrationField, datePrecision, evidenceRegistrationCopy, lookupRegistrationCopy, registrationFieldHistory,
  type RegistrationHistoryField, type RetainedRegistrationCopy,
} from '../lib/registration-field-history.mts';

const RDAP_AT = '2026-08-01T00:00:00.000Z', WHOIS_AT = '2026-08-01T00:05:00.000Z', SAVED = '2026-08-01T01:00:00.000Z';
type Data = Record<string, unknown>;
const rdap = (more: Data = {}, events: readonly (readonly [string, string])[] = [['registration', '2020-01-01T10:30:00Z'], ['expiration', '2030-01-01T10:30:00Z']]) => ({
  domain: 'shop.example', registrar: { name: 'Example Registrar Pty Ltd' }, nameservers: ['ns1.host.example', 'ns2.host.example'],
  events: events.map(([action, date]) => ({ action, date })), ...more,
});
const whois = (more: Data = {}) => ({
  domainName: 'SHOP.EXAMPLE', registrar: 'Example Registrar', nameservers: ['NS2.HOST.EXAMPLE', 'ns1.host.example.'], createdDate: '2020-01-01', expiryDate: '2031-06-01', ...more,
});
/** One Lookup answer that both publications can fill. */
function answer(first: Data | null, second: Data | null, more: Data = {}): Data {
  return {
    type: 'domain', query: 'www.shop.example', inputHostname: 'www.shop.example', registrableDomain: 'shop.example',
    ...(first ? { rdap: { fetchedAt: RDAP_AT, parsed: first } } : {}), ...(second ? { whois: { queriedAt: WHOIS_AT, parsed: second, chain: [] } } : {}),
    diagnostics: { rdap: first ? { status: 'success', observedAt: RDAP_AT } : { status: 'error' }, whois: second ? { status: 'complete', queriedAt: WHOIS_AT } : { status: 'skipped' } }, ...more,
  };
}
const saved = (result: Data, id = 'lookup') =>
  lookupRegistrationCopy(parseSavedLookupDocument(serializeCliLookupDocument(buildCliLookupDocument('www.shop.example', classifyQuery('www.shop.example'), result, SAVED, 'deep'))), id);
async function exported(result: Data, id = 'evidence') {
  const copy = evidenceRegistrationCopy(await parseLookupEvidenceReplay(JSON.stringify(buildLookupEvidence(result, { generatedAt: SAVED })), { includeRegistrationReadings: true }), id);
  assert.ok(copy);
  return copy;
}
/** A copy of a compact format, with only the values that matter for one test. */
function copy(field: RegistrationHistoryField, value: string | null, more: Data = {}, outer: Partial<RetainedRegistrationCopy> = {}): RetainedRegistrationCopy {
  const empty = { chosen: null, others: [] };
  return { id: 'copy', kind: 'lookup', domain: 'shop.example', requestedHostname: null, recordedAt: SAVED, recordedAs: 'generated', omits: null, ...outer,
    fields: { registrar: empty, created: empty, expires: empty, nameservers: empty, [field]: { others: [],
      chosen: value === null ? null : { source: 'Registry RDAP', value, state: 'success', complete: null, observedAt: RDAP_AT, ...field === 'nameservers' ? { names: value.split(', ') } : {}, ...more } } } };
}
const compare = (field: RegistrationHistoryField, left: RetainedRegistrationCopy, right: RetainedRegistrationCopy) =>
  compareRegistrationField(field, { name: 'Copy 1', copy: left, reading: left.fields[field] }, { name: 'Copy 2', copy: right, reading: right.fields[field] });

test('a saved Lookup and its evidence export name the same publication, times and passed-over values', async () => {
  const result = answer(rdap(), whois());
  for (const item of [saved(result), await exported(result)]) {
    assert.equal(item.domain, 'shop.example', item.kind);
    const { registrar, created, expires, nameservers } = item.fields;
    assert.deepEqual([registrar!.chosen!.source, registrar!.chosen!.value, registrar!.chosen!.observedAt], ['Registry RDAP', 'Example Registrar Pty Ltd', RDAP_AT], item.kind);
    assert.deepEqual(registrar!.others.map(other => [other.source, other.value, other.observedAt, other.reason]), [['WHOIS', 'Example Registrar', WHOIS_AT, 'Registry RDAP is read before WHOIS.']], item.kind);
    assert.deepEqual([created!.chosen!.source, datePrecision(created!.chosen!)], ['Registry RDAP', 'time'], item.kind);
    assert.deepEqual(created!.others.map(other => [other.source, datePrecision(other)]), [['WHOIS', 'day']], item.kind);
    assert.deepEqual([expires!.chosen!.source, expires!.others.length], ['Registry RDAP', 1], item.kind);
    assert.equal(nameservers!.chosen!.names?.length, 2, item.kind);
  }
});

test('DNS history uses the actual resolver answer rather than the registration summary', async () => {
  const raw = answer(rdap({ nameservers: [] }), null, {
    availability: { domain: 'shop.example', nameservers: ['ns.unknown.example'],
      dns: { status: 'success', complete: true, observedAt: RDAP_AT, records: { ns: ['ns.resolver.example'] } } },
  });
  for (const item of [saved(raw), await exported(raw)]) {
    const choice = item.fields.nameservers?.chosen;
    assert.equal(choice?.source, 'DNS');
    assert.deepEqual(choice?.names, ['ns.resolver.example']);
    assert.equal(choice?.observedAt, RDAP_AT);
  }
});

test('a publication that names another domain is passed over for that reason, not for its place in the order', async () => {
  const result = answer(rdap({ domain: 'other.example' }), whois());
  for (const item of [saved(result), await exported(result)]) {
    assert.equal(item.fields.registrar!.chosen!.source, 'WHOIS', item.kind);
    assert.deepEqual(item.fields.registrar!.others.map(other => [other.source, other.reason]), [['Registry RDAP', 'Its publication names another domain.']], item.kind);
  }
});

test('a Case date differs from Bulk because each used another publication, and the Lookup shows both', () => {
  const lookup = saved(answer(rdap(), whois()));
  const bulk = copy('expires', '2031-06-01T00:00:00.000Z', { source: 'WHOIS', observedAt: null }, { kind: 'bulk_row' });
  const result = compare('expires', lookup, bulk);
  assert.deepEqual([result.state, result.unexplained], ['different', false]);
  assert.match(result.reasons.join(' '), /Copy 1 also holds the same day as Copy 2, from WHOIS\. Registry RDAP is read before WHOIS\./u);
  assert.match(result.reasons.join(' '), /different publications: Registry RDAP in Copy 1 and WHOIS in Copy 2/u);
});

test('a lost time of day is stated and is never called equal or changed', () => {
  const exact = copy('created', '2020-01-01T10:30:00.000Z', { published: '2020-01-01T10:30:00Z' });
  const day = copy('created', '2020-01-01T00:00:00.000Z', { published: '2020-01-01' });
  const midnight = copy('created', '2020-01-01T00:00:00.000Z', { source: null, observedAt: null }, { kind: 'case_checkpoint' });
  assert.deepEqual([compare('created', exact, exact).state, compare('created', exact, day).state, compare('created', exact, midnight).state], ['same', 'same_day', 'same_day']);
  assert.match(compare('created', exact, day).reasons.join(' '), /Copy 2 has only the day/u);
  assert.match(compare('created', exact, midnight).reasons.join(' '), /Copy 2 shows midnight UTC/u);
  const next = copy('created', '2020-01-02T00:00:00.000Z', { published: '2020-01-02' });
  const near = compare('created', exact, next);
  assert.equal(near.state, 'different');
  assert.match(near.reasons.join(' '), /time zone to account for the difference/u);
});

test('the same publication read at two times is explained by those times only', () => {
  const later = compare('registrar', copy('registrar', 'Example Registrar'), copy('registrar', 'Second Registrar', { observedAt: WHOIS_AT }));
  assert.deepEqual([later.state, later.unexplained, later.reasons.length], ['different', false, 1]);
  assert.match(later.reasons[0]!, new RegExp(`Both come from Registry RDAP, observed at different times: ${RDAP_AT} in Copy 1 and ${WHOIS_AT} in Copy 2`, 'u'));
  assert.equal(compare('registrar', copy('registrar', 'Example Registrar'), copy('registrar', 'EXAMPLE REGISTRAR')).state, 'same');
});

test('a format that names no source or time leaves the difference unexplained and says what it omits', () => {
  const omits = 'This format does not name the publication.';
  const result = compare('registrar', copy('registrar', 'Example Registrar'), copy('registrar', 'Second Registrar', { source: null, observedAt: null }, { omits }));
  assert.deepEqual(result, { state: 'different', reasons: [omits], unexplained: true });
});

test('missing, shortened and other-domain values are not compared', () => {
  const names = (count: number) => Array.from({ length: count }, (_, index) => `ns${index}.host.example`).join(', ');
  const cases: [RegistrationHistoryField, RetainedRegistrationCopy, RetainedRegistrationCopy, RegExp][] = [
    ['registrar', copy('registrar', 'Example Registrar'), copy('registrar', null), /Copy 2 holds no registrar\. That does not show that none was published/u],
    ['nameservers', copy('nameservers', names(20), { complete: false }), copy('nameservers', names(20)), /The list in Copy 1 is incomplete or was shortened/u],
    ['nameservers', copy('nameservers', names(2)), copy('nameservers', names(2), { complete: false }), /The list in Copy 2 is incomplete/u],
    ['registrar', copy('registrar', 'Short…'), copy('registrar', 'Short…'), /shortened/u],
    ['created', copy('created', 'soon'), copy('created', '2020-01-01'), /cannot be read as a day or time/u],
    ['created', copy('created', '2020-01-01'), copy('created', '2020-01-01', {}, { domain: 'other.example' }), /different registrations: shop\.example and other\.example/u],
  ];
  for (const [field, left, right, reason] of cases) {
    const result = compare(field, left, right);
    assert.deepEqual([result.state, result.unexplained], ['not_comparable', false], reason.source);
    assert.match(result.reasons.join(' '), reason);
  }
});

test('the order of nameservers and their spelling do not make a difference', () => {
  const lookup = saved(answer(rdap(), null)), other = saved(answer(null, whois()));
  assert.equal(compare('nameservers', lookup, other).state, 'same');
  const nameservers = Array.from({ length: 20 }, (_, i) => `ns${i}.host.example`);
  const full = saved(answer(rdap({ nameservers }), null));
  assert.equal(compare('nameservers', full, full).state, 'same');
});

test('a Case checkpoint, a pin and a received Bulk row say what they cannot show', () => {
  const copies = caseRegistrationCopies({ id: 'case-1', domain: 'shop.example', evidenceHistory: [
    { id: 'snapshot-1', capturedAt: SAVED, inputHostname: null, registrar: 'Example Registrar', createdDate: '2020-01-01T00:00:00.000Z', expiryDate: null, nameservers: [] },
    { id: 'snapshot-2', capturedAt: SAVED, inputHostname: null, registrar: null, createdDate: null, expiryDate: null, nameservers: [] },
  ], evidencePins: [
    { id: 'pin-1', field: 'registration.expires', observationHostname: 'shop.example', value: '2030-01-01T10:30:00.000Z', source: 'Registry RDAP', sourceState: 'success', observedAt: RDAP_AT, completeness: 'complete', truncated: false, createdAt: RDAP_AT },
    { id: 'pin-2', field: 'page.title', value: 'Shop', source: 'Page', observedAt: RDAP_AT, completeness: 'complete', truncated: false, createdAt: RDAP_AT },
  ] } as unknown as Parameters<typeof caseRegistrationCopies>[0]);
  assert.deepEqual(copies.map(item => [item.kind, item.recordedAs]), [['case_checkpoint', 'captured'], ['case_pin', 'pinned']]);
  const [checkpoint, pin] = copies as [RetainedRegistrationCopy, RetainedRegistrationCopy];
  assert.deepEqual([checkpoint.fields.created!.chosen!.source, checkpoint.fields.created!.chosen!.observedAt], [null, null]);
  assert.match(checkpoint.omits!, /does not name the publication/u);
  assert.deepEqual([pin.fields.expires!.chosen!.source, pin.fields.expires!.chosen!.complete, pin.fields.registrar], ['Registry RDAP', true, null]);
  const valid = { field: 'registration.registrar', source: 'Registry RDAP', observationHostname: 'shop.example',
    completeness: 'complete', sourceState: 'success', value: 'Example Registrar', createdAt: SAVED, observedAt: RDAP_AT };
  for (const patch of [{ truncated: true }, { observationHostname: 'wrong.example' }, { sourceState: 'timeout' }]) {
    const pins = caseRegistrationCopies({ id: 'case-2', domain: 'shop.example', evidenceHistory: [],
      evidencePins: [{ id: 'a', ...valid }, { id: 'b', ...valid, ...patch }] } as unknown as Parameters<typeof caseRegistrationCopies>[0]);
    assert.equal(compare('registrar', pins[0]!, pins[1]!).state, 'not_comparable');
  }
  const row = { domain: 'shop.example', registrar: 'Example Registrar', createdDate: '2020-01-01', expiryDate: null, nameservers: [], observedAt: WHOIS_AT, observedAtBasis: 'receipt',
    registrationSource: 'whois', registrationFieldSources: { registrarName: 'rdap' }, sourceCoverage: [{ source: 'rdap', state: 'complete' }, { source: 'whois', state: 'partial' }] };
  const bulk = bulkRegistrationCopy({ id: 'session-1', updatedAt: SAVED }, row as unknown as Parameters<typeof bulkRegistrationCopy>[1]);
  assert.deepEqual([bulk.recordedAt, bulk.recordedAs], [WHOIS_AT, 'received']);
  assert.deepEqual([bulk.fields.registrar!.chosen!.source, bulk.fields.registrar!.chosen!.observedAt], ['Registry RDAP', null], 'a receipt time does not date a value');
  assert.deepEqual([bulk.fields.created!.chosen!.source, bulk.fields.created!.chosen!.state], ['WHOIS', 'partial']);
});

test('a history compares every copy with the first and counts only comparable values', () => {
  const copies = [copy('created', '2020-01-01T10:30:00.000Z', { published: '2020-01-01T10:30:00Z' }), copy('created', '2020-01-01', { published: '2020-01-01' }),
    copy('created', '2021-05-05', { published: '2021-05-05' }), copy('created', null), copy('created', '2022-01-01', {}, { domain: 'other.example' })];
  const history = registrationFieldHistory(copies, 'created')!;
  assert.deepEqual(history.rows.map(item => item.comparison?.state ?? null), [null, 'same_day', 'different', 'not_comparable', 'not_comparable']);
  assert.equal(history.distinctValues, 2);
  // Two exact times on one day are two values. A copy with only the day cannot add a third.
  const exact = (time: string) => copy('created', `2020-01-01T${time}.000Z`, { published: `2020-01-01T${time}Z` });
  const sameDay = registrationFieldHistory([exact('10:30:00'), exact('18:45:00'), copies[1]!], 'created')!;
  assert.deepEqual(sameDay.rows.map(item => item.comparison?.state ?? null), [null, 'different', 'same_day']);
  assert.equal(sameDay.distinctValues, 2);
  assert.equal(registrationFieldHistory([], 'created'), null);
});

test('other-domain publishers stay available for diagnosis, not comparison, in both formats', async () => {
  const raw = answer(rdap({ domain: 'wrong.example' }), whois({ domainName: 'other.example' }));
  for (const item of [saved(raw), await exported(raw)]) {
    for (const reading of Object.values(item.fields)) {
      assert.equal(reading?.chosen, null);
      assert.equal(reading?.others.length, 2);
      for (const alternative of reading!.others) assert.match(alternative.reason, /another domain/u);
    }
  }
});

test('fields keep their own clocks; a session edit is not a receipt and a receipt need not erase earlier source clocks', () => {
  const data = {
    domain: 'shop.example', registrar: 'Example Registrar', registrationSource: 'rdap', nameservers: ['ns.example'],
    registrationFieldSources: { nameservers: 'whois' },
    sourceCoverage: [{ source: 'rdap', state: 'complete', observedAt: RDAP_AT }, { source: 'whois', state: 'complete', observedAt: WHOIS_AT }],
  };
  for (const time of [{ observedAt: SAVED, observedAtBasis: 'receipt' }, { observedAt: null }]) {
    const item = bulkRegistrationCopy({ id: 'session', updatedAt: SAVED }, { ...data, ...time } as unknown as Parameters<typeof bulkRegistrationCopy>[1]);
    assert.deepEqual([item.recordedAt, item.fields.registrar?.chosen?.observedAt, item.fields.nameservers?.chosen?.observedAt],
      [time.observedAt, RDAP_AT, WHOIS_AT]);
  }
});

test('a full Case cannot displace the only reading from the second file', () => {
  const full = copy('registrar', 'One', {}, { inputFile: 1 });
  const another = copy('registrar', 'Two', {}, { inputFile: 2 });
  const many = Array.from({ length: MAX_FIELD_HISTORY_COPIES + 5 }, (_, index) => ({ ...full, id: String(index) }));
  for (const input of [[...many, another], [another, ...many]]) {
    const result = registrationFieldHistory(input, 'registrar')!;
    assert.equal(result.rows.length, MAX_FIELD_HISTORY_COPIES);
    assert.equal(result.rows[0]!.copy, input[0]);
    assert.deepEqual([result.omittedCopies, result.distinctValues], [6, 2]);
    assert.deepEqual(result.omittedByFile, [{ file: 1, copies: 6 }]);
  }
});

test('the same retained prefix is not proof of equality in Case snapshots', () => {
  const domain = 'shop.example';
  const common = Array.from({ length: MAX_EVIDENCE_NAMESERVERS }, (_, i) => `ns${i}.example`);
  const evidenceHistory = ['a', 'b'].map((suffix, index) => normalizeSnapshot({
    capturedAt: index ? WHOIS_AT : RDAP_AT, source: 'lookup', domain, inputHostname: domain, hasMx: Boolean(index),
    registrar: 'X'.repeat(MAX_EVIDENCE_STRING_LENGTH) + suffix, nameservers: [...common, `zz-${suffix}.example`],
  }, { caseDomain: domain })!);
  const copies = caseRegistrationCopies({ id: 'one', domain, evidenceHistory, evidencePins: [] });
  for (const field of ['registrar', 'nameservers'] as const) {
    assert.ok(copies[0]!.fields[field]?.chosen?.value);
    assert.equal(copies[0]!.fields[field]?.chosen?.value, copies[1]!.fields[field]?.chosen?.value);
    assert.equal(compare(field, copies[0]!, copies[1]!).state, 'not_comparable');
  }
});

test('an alternative published on the same day at another exact time cannot explain a match', () => {
  const earlier = saved(answer(rdap(), whois({ createdDate: '2020-01-01T09:00:00Z' })));
  const later = saved(answer(rdap({}, [['registration', '2020-01-01T12:00:00Z']]), null));
  const result = compare('created', earlier, later);
  assert.equal(result.state, 'different');
  assert.doesNotMatch(result.reasons.join(' '), /also holds/u);
});
