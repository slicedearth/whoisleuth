import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runCli } from '../cli/runner.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { buildCliLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { classifyQuery } from '../lib/classify.mts';
import { buildLookupEvidence } from '../lib/evidence-export.mts';
import { buildBulkSessionExport, normalizeBulkSessionStore } from '../packages/workspace/bulk-session-model.mts';
import { createCase, updateCase } from '../packages/cases/case-record-operations.mts';
import { serializeCaseStore } from '../packages/cases/case-storage-model.mts';
import { richBulkSessionStore } from './bulk-session-fixture.mts';

const NOW = '2026-08-05T00:00:00.000Z', RDAP_AT = '2026-08-01T00:00:00.000Z', WHOIS_AT = '2026-08-01T00:05:00.000Z';
const answer = (domain = 'shop.example') => ({
  type: 'domain', query: domain, inputHostname: domain, registrableDomain: domain,
  rdap: { fetchedAt: RDAP_AT, parsed: { domain, registrar: { name: 'Example Registrar' }, nameservers: ['ns1.host.example'],
    events: [{ action: 'registration', date: '2020-01-01T10:30:00Z' }, { action: 'expiration', date: '2030-01-01T10:30:00Z' }] } },
  whois: { queriedAt: WHOIS_AT, parsed: { domainName: domain, registrar: 'Example Registrar', nameservers: ['ns1.host.example'], createdDate: '2020-01-01', expiryDate: '2031-06-01' }, chain: [] },
  diagnostics: { rdap: { status: 'success', observedAt: RDAP_AT }, whois: { status: 'complete', queriedAt: WHOIS_AT } },
});
const lookup = (domain = 'shop.example') => serializeCliLookupDocument(buildCliLookupDocument(domain, classifyQuery(domain), answer(domain), '2026-08-01T01:00:00.000Z', 'deep'));
const evidence = JSON.stringify(buildLookupEvidence(answer(), { generatedAt: '2026-08-02T01:00:00.000Z' }));
/** Bulk used the WHOIS date. The other rows are for other domains. */
function bulk(): string {
  const store = richBulkSessionStore(3), [session] = store.sessions, [first] = session!.results;
  Object.assign(first!, { domain: 'shop.example', expiryDate: '2031-06-01', registrationSource: 'whois', observedAt: '2026-08-03T00:00:00.000Z', observedAtBasis: 'receipt' });
  session!.domains[0] = 'shop.example';
  return JSON.stringify(buildBulkSessionExport(normalizeBulkSessionStore(store).sessions, NOW));
}
const caseFile = serializeCaseStore([createCase({ domain: 'shop.example', source: 'lookup',
  evidence: { capturedAt: WHOIS_AT, source: 'lookup', registrar: 'Example Registrar', expiryDate: '2030-01-01', createdDate: '2020-01-01' } }, RDAP_AT)]);

async function run(inputs: Readonly<Record<string, string>>, ...options: string[]) {
  let stdout = '', stderr = '', requested = 0;
  const sink = (write: (text: string) => void) => ({ write: (text: string | Uint8Array) => { write(String(text)); return true; } });
  const code = await runCli(['timeline', ...Object.keys(inputs), ...options], {
    stdout: sink(text => { stdout += text; }), stderr: sink(text => { stderr += text; }), now: () => NOW,
    readDiffInput: async (source: string) => inputs[source] ?? '', runUnifiedLookup: async () => { requested++; },
  } as unknown as Parameters<typeof runCli>[1]);
  assert.equal(requested, 0, 'the command never collects');
  return { code, stdout, stderr };
}

test('one command explains why a Case, a Lookup and Bulk show different expiry dates, without a request or a filename', async () => {
  const result = await run({ 'private-lookup.json': lookup(), 'private-evidence.json': evidence, 'private-bulk.json': bulk(), 'private-case.json': caseFile }, '--field', 'expires', '--json');
  assert.equal(result.code, EXIT_CODES.SUCCESS, result.stderr);
  const document = JSON.parse(result.stdout);
  assert.deepEqual([document.schema, document.version, document.domain, document.field], ['whoisleuth.cli.field-history', 1, 'shop.example', 'expires']);
  assert.deepEqual(document.copies.map((copy: { kind: string }) => copy.kind), ['lookup', 'evidence_export', 'bulk_row', 'case_checkpoint']);
  assert.deepEqual(document.copies.map((copy: { comparedWithFirst: { state: string } | null }) => copy.comparedWithFirst?.state ?? null), [null, 'same', 'different', 'same_day']);
  assert.match(document.copies[2].comparedWithFirst.reasons.join(' '), /Copy 1 also holds the same day as Copy 3, from WHOIS/u);
  assert.equal(document.copies[2].selected.observedAt, null, 'a receipt time never dates a value');
  assert.match(document.copies[3].comparedWithFirst.reasons.join(' '), /midnight UTC/u);
  assert.doesNotMatch(result.stdout, /private-(?:lookup|evidence|bulk|case)|item0001/u, 'neither filenames nor other domains are printed');
  const terminal = await run({ 'private-lookup.json': lookup(), 'private-bulk.json': bulk() }, '--field', 'expires', '--no-color');
  assert.match(terminal.stdout, /Against copy 1 +Different value/u);
  assert.doesNotMatch(terminal.stdout, /private-/u);
});

test('copies beyond the limit are counted for the file they came from, in either order', async () => {
  const at = (minute: number) => new Date(Date.parse(RDAP_AT) + minute * 60_000).toISOString();
  let record = createCase({ domain: 'shop.example' }, at(0));
  for (let minute = 1; minute <= 40; minute++) {
    record = updateCase([record], record.id, {
      ...(minute <= 25 ? { evidence: { capturedAt: at(minute), source: 'lookup', registrar: `Saved ${minute}` } } : {}),
      evidencePin: { label: 'Registrar', field: 'registration.registrar', value: `Pinned ${minute}`, source: 'Registry RDAP', sourceState: 'success', completeness: 'complete', observationHostname: 'shop.example', observedAt: at(minute) },
    }, at(minute)).record;
  }
  const full = serializeCaseStore([record]);
  for (const [inputs, crowded] of [[{ 'private-case.json': full, 'private-lookup.json': lookup() }, 1], [{ 'private-lookup.json': lookup(), 'private-case.json': full }, 2]] as const) {
    const result = await run(inputs, '--field', 'registrar', '--json');
    assert.equal(result.code, EXIT_CODES.SUCCESS, result.stderr);
    const document = JSON.parse(result.stdout), files = new Set(document.copies.map((copy: { file: number }) => copy.file));
    assert.deepEqual([document.copies.length, files.size, document.copies[0].file], [60, 2, 1]);
    assert.equal(document.omittedCopies, 6);
    assert.deepEqual(document.omittedByFile, [{ file: crowded, copies: document.omittedCopies }]);
    const terminal = await run(inputs, '--field', 'registrar', '--no-color');
    assert.match(terminal.stdout, new RegExp(`${document.omittedCopies} from input ${crowded}\\b`, 'u'));
    assert.doesNotMatch(terminal.stdout, /private-/u);
  }
});

test('the domain is only assumed when the copies share exactly one', async () => {
  const several = await run({ 'a.json': bulk(), 'b.json': bulk().replaceAll('Retained Bulk workload', 'Second workload') }, '--field', 'registrar');
  assert.equal(several.code, EXIT_CODES.USAGE);
  assert.match(several.stderr, /do not share exactly one domain/u);
  const path = await run({ 'a.json': lookup(), 'b.json': evidence }, '--field', 'registrar', '--domain', 'shop.example/private-value');
  assert.equal(path.code, EXIT_CODES.USAGE);
  assert.equal(path.stdout, '');
  assert.match(path.stderr, /--domain requires one valid domain/u);
  assert.doesNotMatch(path.stderr, /private-value/u);
  assert.equal((await run({ 'a.json': bulk(), 'b.json': bulk().replaceAll('Retained Bulk workload', 'Second workload') }, '--field', 'registrar', '--domain', 'SHOP.example')).code, EXIT_CODES.SUCCESS);
  assert.match((await run({ 'a.json': lookup(), 'b.json': lookup('other.example') }, '--field', 'registrar')).stderr, /do not share exactly one domain/u);
  assert.match((await run({ 'a.json': lookup(), 'b.json': lookup('other.example') }, '--field', 'registrar', '--domain', 'shop.example')).stderr, /Input 2 holds no copy/u);
});

test('a saved Lookup keeps its place in one domain history when the file spells the name another way', async () => {
  const field = async (first: string) => {
    const result = await run({ 'a.json': first, 'b.json': evidence, 'c.json': caseFile }, '--field', 'expires', '--json');
    assert.equal(result.code, EXIT_CODES.SUCCESS, result.stderr);
    return JSON.parse(result.stdout);
  };
  const expected = await field(lookup());
  for (const spelling of ['SHOP.EXAMPLE', 'shop.example.']) {
    assert.deepEqual(await field(JSON.stringify({ ...JSON.parse(lookup()), registrableDomain: spelling })), expected, spelling);
  }
  const other = await run({ 'a.json': JSON.stringify({ ...JSON.parse(lookup('other.example')), registrableDomain: 'OTHER.EXAMPLE' }), 'b.json': evidence }, '--field', 'expires', '--json');
  assert.equal(other.code, EXIT_CODES.USAGE);
  assert.equal(other.stdout, '');
});

test('an unreadable or unsupported input stops the whole comparison', async () => {
  for (const [input, reason] of [['{', /not valid JSON/u], ['{"schema":"whoisleuth.cli.lookup-diff","version":1}', /Input 2 could not be read/u], [lookup().slice(0, -5), /Input 2 could not be read/u]] as const) {
    const result = await run({ 'a.json': lookup(), 'b.json': input }, '--field', 'created');
    assert.equal(result.code, EXIT_CODES.USAGE);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, reason);
  }
  assert.match((await run({ 'a.json': lookup(), 'b.json': evidence }, '--domain', 'shop.example')).stderr, /--domain requires --field/u);
  assert.equal(JSON.parse((await run({ 'a.json': lookup(), 'b.json': lookup().replace('2026-08-01T01:00:00.000Z', '2026-08-02T01:00:00.000Z') }, '--json')).stdout).schema, 'whoisleuth.cli.lookup-timeline');
});
