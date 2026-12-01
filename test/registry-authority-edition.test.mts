import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { compareSelectedRegistryEditions, inspectRegistryAuthorityEdition, REGISTRY_AUTHORITY_EDITIONS, registryAuthorityRegistrarId,
  reviewSelectedRegistryEdition } from '../packages/investigation/registry-authority-edition.mts';
import { inspectSelectedRegistryFile } from '../frontend/src/lib/registry-authority-edition-worker-model.ts';
import { observedDestinationHostname, registrationObjectScope } from '../packages/evidence/registration-object-scope.mts';

const encode = (value: string) => new TextEncoder().encode(value);
const json = (value: unknown) => encode(JSON.stringify(value));

test('registration, observed host and final host keep separate identities', () => {
  assert.deepEqual(registrationObjectScope('example.test', 'login.example.test'), {
    registrableDomain: 'example.test', observedHostname: 'login.example.test', relation: 'child', tld: 'test',
  });
  assert.equal(registrationObjectScope('example.test', 'example.test')?.relation, 'apex');
  assert.equal(registrationObjectScope('example.test', 'anotherexample.test')?.observedHostname, null);
  assert.equal(registrationObjectScope('example.test', 'https://example.test/')?.observedHostname, null);
  assert.equal(observedDestinationHostname('https://destination.example.test/path?private=keep-local'), 'destination.example.test');
  assert.equal(observedDestinationHostname('https://user@destination.example.test'), null);
});

test('the selected root edition projects the exact suffix, never contacts or a domain verdict', async () => {
  const meta = { specversion: 1, source: 'https://www.iana.org/domains/root/db', generated: '2026-10-04T11:00:00+00:00' };
  const row = { name: 'test', type: 'generic', status: 'delegated', manager: { organisation: 'Not published form', organization: 'Example Registry', email: 'private@example.test' },
    events: { delegation: '2013-01-01', revocation: '2026-02-30' } };
  const bytes = json({ meta, domains: [row, { ...row, name: 'example', manager: { organization: 'Other Registry' } }] });
  const result = await inspectRegistryAuthorityEdition({ kind: 'root', bytes, tld: 'test' });
  assert.equal(result.kind, 'root');
  if (result.kind !== 'root') assert.fail('expected root projection');
  assert.equal(result.digestSha256, `sha256:${createHash('sha256').update(bytes).digest('hex')}`);
  assert.equal(result.generatedAt, '2026-10-04T11:00:00.000Z');
  assert.equal(result.manager, 'Example Registry');
  assert.equal(result.delegationOn, '2013-01-01');
  assert.equal(result.removedOn, null);
  assert.doesNotMatch(JSON.stringify(result), /private@|Other Registry/u);

  const ambiguous = await inspectRegistryAuthorityEdition({ kind: 'root', bytes: json({ meta, domains: [row, row] }), tld: 'test' });
  if (ambiguous.kind !== 'root') assert.fail('expected root projection');
  assert.equal(ambiguous.state, 'multiple');
  assert.equal(ambiguous.manager, null);
});

test('agreement and report dates are separately attributed and stale or wrong-suffix rows do not substitute', async () => {
  const agreement = await inspectRegistryAuthorityEdition({ kind: 'agreements', tld: 'test', bytes: json({ gTLDs: [
    { gTLD: 'test', registryOperator: 'Example Registry', contractTerminated: true, dateOfContractSignature: '2016-02-29', delegationDate: '2017-03-01', removalDate: null },
  ] }) });
  if (agreement.kind !== 'agreements') assert.fail('expected agreement projection');
  assert.equal(agreement.terminated, true);
  assert.equal(agreement.agreementOn, '2016-02-29');
  assert.equal(agreement.delegationOn, '2017-03-01');
  assert.equal(agreement.removedOn, null);
  const row = { date: '2026-03-01', zone_size: 4000, reported_abuse_total: 10, phishing: 8 };
  const bytes = json({ test: [row, { ...row, date: '2026-03-02', phishing: 0 }] });
  const report = await inspectRegistryAuthorityEdition({ kind: 'metrica', bytes, tld: 'test' });
  if (report.kind !== 'metrica') assert.fail('expected aggregate projection');
  assert.deepEqual(report.days[0], { day: '2026-03-02', delegations: 4000, reportedAbuse: 10, reportedPhishing: 0 });
  const outside = await inspectRegistryAuthorityEdition({ kind: 'metrica', bytes, tld: 'example' });
  if (outside.kind !== 'metrica') assert.fail('expected aggregate projection');
  assert.equal(outside.matched, false);
  assert.deepEqual(outside.days, []);
  for (const doc of [{ test: [row, row] }, { test: [{ ...row, phishing: 11 }] }, { accessToken: 'fixture' }]) {
    await assert.rejects(inspectRegistryAuthorityEdition({ kind: 'metrica', bytes: json(doc), tld: 'test' }));
  }
});

test('the bulk notice requires an exact ID pair and skips incomparable rows and raw HTML', async () => {
  const bytes = encode(`<table><tr><th>Terminated Registrar</th><th>Gaining Registrar</th><th>Termination Date</th></tr>
    <tr><td>Old (IANA #123)</td><td><a href="https://private.example.test">New (IANA 456)</a></td><td>4 June 2020</td></tr>
    <tr><td>Old (IANA 123)</td><td>IANA 456 (.test) and IANA 789 (.example)</td><td>4 June 2020</td></tr>
    <tr><td>Old (IANA 123)</td><td><script>New (IANA 456)</script></td><td>4 June 2020</td></tr></table>`);
  const result = await inspectRegistryAuthorityEdition({ kind: 'transfers', bytes, tld: 'test', previousRegistrarId: '123', currentRegistrarId: '456' });
  if (result.kind !== 'transfers') assert.fail('expected registrar-pair projection');
  assert.deepEqual(result.matches, [{ previous: '123', current: '456', terminatedOn: '2020-06-04' }]);
  assert.equal(result.unreviewed, 2);
  assert.equal(registryAuthorityRegistrarId('123456789'), null);
  assert.doesNotMatch(JSON.stringify(result), /private\.example/u);
  await assert.rejects(inspectRegistryAuthorityEdition({ kind: 'transfers', bytes, tld: 'test', previousRegistrarId: '456', currentRegistrarId: '456' }));
});

test('reject unsupported UTF-8, ambiguous JSON and files outside the edition bound', async () => {
  for (const bytes of [new Uint8Array([0xff]), encode('{"gTLDs":[],"gTLDs":[]}'), new Uint8Array(REGISTRY_AUTHORITY_EDITIONS.agreements.maxBytes + 1)]) {
    await assert.rejects(inspectRegistryAuthorityEdition({ kind: 'agreements', bytes, tld: 'test' }));
  }
});

test('a selected zone extract only admits the exact domain delegation under its declared edition date', async () => {
  const bytes = encode('test.\t900\tin\tsoa\tns.example.test. other.example.test. 7 1 2 3 4\n'
    + 'www.example.test.\t900\tin\tns\tignore-subdomain.example.test.\n'
    + 'different.test.\t900\tin\tns\tignore-other.example.test.\n'
    + 'example.test.\t900\tin\tns\tns1.example.test.\n'
    + 'example.test.\t900\tin\tns\trelative-name\n');
  const input = { kind: 'zone' as const, tld: 'test', bytes, domain: 'example.test', declaredDate: '2026-10-01' };
  const result = await inspectRegistryAuthorityEdition(input);
  if (result.kind !== 'zone') assert.fail('expected zone projection');
  assert.deepEqual(result.nameservers, ['ns1.example.test']);
  assert.equal(result.declaredDate, '2026-10-01');
  assert.equal(result.unsupported, 1);
  assert.doesNotMatch(JSON.stringify(result), /ignore-/u);
  const missing = await inspectRegistryAuthorityEdition({ ...input, domain: 'unlisted.test' });
  if (missing.kind !== 'zone') assert.fail('expected zone projection');
  assert.deepEqual(missing.nameservers, []);
  await assert.rejects(inspectRegistryAuthorityEdition({ ...input, declaredDate: '2026-13-10' }));
  await assert.rejects(inspectRegistryAuthorityEdition({ ...input, domain: 'example.other.test' }));
});

test('edition comparison qualifies missing and ambiguous rows instead of calling them removals', async () => {
  const meta = { specversion: 1, source: REGISTRY_AUTHORITY_EDITIONS.root.declaredSource, generated: '2026-10-04T11:00:00Z' };
  const selected = (domains: unknown[], tld = 'test') => reviewSelectedRegistryEdition({ kind: 'root', tld }, json({ meta, domains }));
  const manager = (organization: string) => ({ name: 'test', status: 'delegated', manager: { organization } });
  const first = await selected([manager('First registry')]);
  const second = await selected([manager('Second registry')]);
  const compared = compareSelectedRegistryEditions(first, second);
  assert.equal(first.date, '2026-10-04T11:00:00.000Z');
  assert.equal(compared.sameBytes, false);
  assert.deepEqual(compared.rows[0], { label: 'Delegation manager', left: 'First registry', right: 'Second registry', state: 'different' });
  assert.equal(compared.rows[2]!.state, 'same');
  for (const missing of [await selected([{ name: 'example' }]), await selected([manager('A'), manager('B')])])
    assert.equal(compareSelectedRegistryEditions(first, missing).rows[0]!.state, 'not_comparable');
  assert.throws(() => compareSelectedRegistryEditions(first, { ...second, scope: '.other' }), /exact comparison scope/u);
  assert.equal(compareSelectedRegistryEditions(first, first).sameBytes, true);
});

test('exact zone comparison keeps incomplete and unrelated rows out of the delta', async () => {
  const row = (owner: string, target: string) => `${owner}.\t900\tin\tns\t${target}.\n`;
  const selected = (date: string, ...rows: string[]) => reviewSelectedRegistryEdition({
    kind: 'zone', tld: 'test', domain: 'example.test', declaredDate: date,
  }, encode(rows.join('')));
  const first = await selected('2026-10-04', row('example.test', 'ns1.example'));
  const different = await selected('2026-10-05', row('example.test', 'ns2.example'));
  const missing = await selected('2026-10-06', row('child.example.test', 'ns3.example'));
  const partial = await selected('2026-10-07', row('example.test', 'ns1.example'), 'example.test.\t900\tin\tns\tinvalid?\n');
  assert.equal(first.date, '2026-10-04');
  assert.equal(compareSelectedRegistryEditions(first, different).rows[0]!.state, 'different');
  assert.equal(compareSelectedRegistryEditions(first, missing).rows[0]!.state, 'not_comparable');
  assert.equal(compareSelectedRegistryEditions(first, partial).rows[0]!.state, 'not_comparable');
});

test('aggregate editions line up on the same day without interpreting unmatched dates as zero', async () => {
  const selected = (values: Array<[string, number]>) => reviewSelectedRegistryEdition({ kind: 'metrica', tld: 'test' },
    json({ test: values.map(([date, phishing]) => ({ date, phishing, zone_size: 50, reported_abuse_total: 10 })) }));
  const rows = compareSelectedRegistryEditions(await selected([['2026-11-01', 3], ['2026-11-02', 0]]),
    await selected([['2026-11-02', 1], ['2026-11-03', 2]])).rows;
  assert.deepEqual(rows.map(row => [row.label, row.state]), [
    ['2026-11-03', 'not_comparable'], ['2026-11-02', 'different'], ['2026-11-01', 'not_comparable'],
  ]);
  assert.match(rows[1]!.left!, /^0 reported/u);
});

test('worker reads one bounded file without returning its bytes and rejects oversize before reading it', async () => {
  const file = new Blob([JSON.stringify({ gTLDs: [{ gTLD: 'test', registryOperator: 'Test operator', contact: 'private@example.test' }] })]);
  const result = await inspectSelectedRegistryFile({ file, selection: { kind: 'agreements', tld: 'test' } });
  assert.equal(result.ok, true);
  assert.match(JSON.stringify(result), /Test operator/u);
  assert.doesNotMatch(JSON.stringify(result), /private@example/u);
  const oversized = new Blob([new Uint8Array(REGISTRY_AUTHORITY_EDITIONS.agreements.maxBytes + 1)]);
  let reads = 0;
  oversized.arrayBuffer = async () => { reads++; throw new Error('Must not read'); };
  assert.deepEqual(await inspectSelectedRegistryFile({ file: oversized, selection: { kind: 'agreements', tld: 'test' } }), { ok: false });
  assert.equal(reads, 0);
});
