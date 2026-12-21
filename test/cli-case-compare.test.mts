import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test, type TestContext } from 'node:test';

import { parseCliArguments } from '../cli/arguments.mts';
import { runCli } from '../cli/runner.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { cliInvocationNetworkEffect } from '../cli/command-reference.mts';
import { CLI_CASE_COMPARE_SCHEMA } from '../cli/case-compare.mts';
import type { CaseResponsePacket } from '../packages/cases/case-response-packet-types.mts';
import { buildCaseResponsePacket } from '../packages/cases/case-response-packet.mts';
import { mergeCases } from '../packages/cases/case-migration-model.mts';
import { sha256ArtifactBytes } from '../packages/evidence/artifact-integrity.mts';
import { encodeInvestigationPackageEntries, investigationPackageEntryPath, prepareInvestigationPackageEntries } from '../packages/investigation/investigation-package.mts';
import { encryptInvestigationPackage } from '../packages/investigation/investigation-package-crypto.mts';

const NOW = '2026-09-13T12:00:00.000Z';
const FIXTURES = new URL('./fixtures/case-lifecycle/', import.meta.url);
const sentText = readFileSync(new URL('case-response-packet-v14.json', FIXTURES), 'utf8');
const sent = JSON.parse(sentText) as CaseResponsePacket;

async function directory(context: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'whoisleuth-case-compare-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function invoke(args: string[], keys?: string) {
  let stdout = '', stderr = '';
  const stdin = Object.assign(new PassThrough(), { isTTY: true, isRaw: false, setRawMode(value: boolean) { this.isRaw = value; } });
  stdin.pause();
  let started = false;
  const denied = () => { throw new Error('Offline comparison attempted collection.'); };
  const code = await runCli(args, { stdout: { isTTY: keys !== undefined, columns: 100, write(value) {
    stdout += value;
    if (keys && !started && value.includes('\u001b[?1049h')) {
      started = true;
      queueMicrotask(() => stdin.write(keys));
    }
  } }, stderr: { write(value) { stderr += value; } },
    stdin, ...(keys ? { environment: { TERM: 'xterm' }, signal: AbortSignal.timeout(5_000) } : {}),
    now: () => NOW, runUnifiedLookup: denied, safeFetch: denied, resolvePublicAddresses: denied,
    whoisQuery: denied, fetchHomepage: denied, collectTlsIntelligence: denied });
  return { code, stdout, stderr, raw: stdin.isRaw };
}

function packetInput(actionId: string) {
  return {
    profile: 'registrar', category: 'Reserved fixture review', affectedParty: 'Example service',
    abusiveUrls: ['https://history.example.test/review'], observedHarm: 'A reserved fixture condition was retained for review.',
    observedAt: '2026-08-22T00:00:00.000Z', actionId,
    readiness: Object.fromEntries(['infrastructureResponsibility', 'authorityReview', 'contradictionsReview', 'sourceLimitations']
      .map((key) => [key, { state: 'complete', detail: 'Reserved fixture review was completed.', limitations: [] }])),
  };
}

/** The same Case's packet prepared again later, through the real packet builder. */
async function laterPacket(): Promise<string> {
  const cases = mergeCases([], JSON.parse(readFileSync(new URL('case-export-v15.json', FIXTURES), 'utf8'))).cases;
  const record = cases[0]!;
  const built = await buildCaseResponsePacket(record, packetInput(record.actions[0]!.id), '2026-09-01T00:00:00.000Z');
  return JSON.stringify(built.json);
}

test('case compare is offline, read-only and requires an explicit comparison file', () => {
  assert.equal(cliInvocationNetworkEffect('case', ['compare', 'a.json', '--input', 'b.json']), 'offline');
  assert.equal(cliInvocationNetworkEffect('case', ['compare', 'a.json', '--input', 'b.json', '--browse']), 'offline');
  assert.equal(parseCliArguments(['case', 'compare', 'a.json', '--input', 'b.json']).action, 'case');
  for (const argv of [
    ['case', 'compare', 'a.json'],
    ['case', 'compare', 'a.json', '--input', 'b.json', '--output', 'c.json'],
    ['case', 'compare', 'a.json', '--input', 'b.json', '--receipt-digest', 'sha256:abc'],
    ['case', 'compare', 'a.json', '--input', 'b.json', '--case-id', 'x'],
    ['case', 'show', 'a.json', '--show-values'],
    ['case', 'show', 'a.json', '--browse'],
    ['case', 'compare', 'a.json', '--input', 'b.json', '--browse', '--json'],
    ['case', 'compare', '-', '--input', 'b.json', '--browse'],
    ['case', 'compare', 'source.zip', '--input', 'b.json', '--manifest-entry', 'artifact-2'],
    ['case', 'compare', 'a.json', '--input', 'b.json', '--passphrase-file', 'secret.txt'],
    ['case', 'compare', 'source.wlep', '--input', 'b.json', '--manifest-entry', 'artifact-2', '--receipt-digest', sent.integrity.digestSha256, '--passphrase-file', '-'],
    ['case', 'show', 'source.zip', '--manifest-entry', 'artifact-2', '--receipt-digest', sent.integrity.digestSha256],
    ['case', 'compare', 'a.json', '--input', 'b.json', '--comparison-receipt-digest', sent.integrity.digestSha256],
    ['case', 'compare', 'a.json', '--input', 'b.zip', '--comparison-manifest-entry', 'artifact-2', '--receipt-digest', sent.integrity.digestSha256],
    ['case', 'compare', 'a.json', '--input', 'b.json', '--comparison-passphrase-file', 'passphrase.txt'],
  ]) assert.throws(() => parseCliArguments(argv), { message: /.+/u }, argv.join(' '));
});

test('case compare admits only the explicitly selected packet in a verified ZIP or encrypted baseline', async context => {
  const root = await directory(context);
  const comparison = await laterPacket();
  const prepared = await prepareInvestigationPackageEntries({ workflow: 'Selected response review', configurationDigestSha256: null,
    artifacts: [{ content: comparison }, { content: sentText }, { content: new Uint8Array([1, 2, 3]), mediaType: 'application/octet-stream' }],
  }, NOW, '2.11.0');
  const zip = encodeInvestigationPackageEntries(prepared.files);
  const phrase = 'Synthetic package comparison fixture';
  const locked = await encryptInvestigationPackage(zip, phrase);
  const altered = new Map(prepared.files);
  altered.set(investigationPackageEntryPath('artifact-3'), new Uint8Array([3, 2, 1]));
  const file = (name: string) => join(root, name);
  const after = file('comparison.json'), key = file('passphrase.txt');
  await writeFile(after, comparison); await writeFile(key, `${phrase}\n`, { mode: 0o600 });
  await writeFile(file('sent.zip'), zip); await writeFile(file('sent.wlep'), locked);
  await writeFile(file('altered.zip'), encodeInvestigationPackageEntries(altered));
  const files = (await readdir(root)).sort();
  const args = (name: string, id = 'artifact-2') => ['case', 'compare', file(name), '--input', after,
    '--manifest-entry', id, '--receipt-digest', sent.integrity.digestSha256, '--json'];
  assert.equal(cliInvocationNetworkEffect('case', args('sent.zip').slice(1)), 'offline');
  const result = await invoke(args('sent.zip'));
  assert.equal(result.code, EXIT_CODES.SUCCESS, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.baseline.fileDigest, await sha256ArtifactBytes(new TextEncoder().encode(sentText)));
  assert.equal(report.receipt.state, 'matched');
  assert.equal(Object.hasOwn(report, 'comparisonReceipt'), false);
  assert.equal(report.valuesIncluded, false);
  assert.ok(report.groups.some((group: { rows: unknown[] }) => group.rows.length));
  const encrypted = await invoke([...args('sent.wlep'), '--passphrase-file', key]);
  assert.equal(encrypted.code, EXIT_CODES.SUCCESS, encrypted.stderr);
  assert.deepEqual(JSON.parse(encrypted.stdout), report);
  assert.doesNotMatch(encrypted.stdout + encrypted.stderr, /Synthetic package comparison fixture/u);
  const unrelated = await invoke(args('sent.zip', 'artifact-1'));
  assert.equal(unrelated.code, EXIT_CODES.PARTIAL_FAILURE);
  assert.deepEqual(JSON.parse(unrelated.stdout).groups, []);
  for (const argv of [args('sent.zip', 'artifact-3'), args('altered.zip'), args('sent.wlep'), [...args('sent.zip'), '--passphrase-file', key]]) {
    const refused = await invoke(argv);
    assert.equal(refused.code, EXIT_CODES.USAGE, refused.stderr);
    assert.equal(refused.stdout, '');
  }
  assert.deepEqual((await readdir(root)).sort(), files);
});

test('case compare binds two recorded packets to independent receipts without extracting packages', async context => {
  const root = await directory(context);
  const later = await laterPacket(), laterDigest = JSON.parse(later).integrity.digestSha256;
  assert.notEqual(laterDigest, sent.integrity.digestSha256);
  const prepared = await prepareInvestigationPackageEntries({ workflow: 'Selected response copies', configurationDigestSha256: null,
    artifacts: [{ content: sentText }, { content: later }],
  }, NOW, '2.11.0');
  const zip = encodeInvestigationPackageEntries(prepared.files);
  const phrase = 'Synthetic second-copy comparison fixture';
  const [first, second, key] = ['first.zip', 'second.wlep', 'comparison-key.txt'].map(name => join(root, name)) as [string, string, string];
  await writeFile(first, zip);
  await writeFile(second, await encryptInvestigationPackage(zip, phrase));
  await writeFile(key, `${phrase}\n`, { mode: 0o600 });
  const argv = ['case', 'compare', first, '--manifest-entry', 'artifact-1', '--receipt-digest', sent.integrity.digestSha256,
    '--input', second, '--comparison-manifest-entry', 'artifact-2', '--comparison-passphrase-file', key, '--json'];
  const run = await invoke([...argv, '--comparison-receipt-digest', laterDigest]);
  assert.equal(run.code, EXIT_CODES.SUCCESS, run.stderr);
  const report = JSON.parse(run.stdout);
  assert.equal(report.receipt.state, 'matched');
  assert.deepEqual(report.comparisonReceipt, { digestSha256: laterDigest, state: 'matched' });
  assert.equal(report.comparison.fileDigest, await sha256ArtifactBytes(new TextEncoder().encode(later)));
  assert.ok(report.groups[2].rows.some((row: { field: string }) => row.field === 'generatedAt'));
  assert.doesNotMatch(run.stdout + run.stderr, /Synthetic second-copy comparison fixture|"baseline":"/u);

  const mismatch = await invoke([...argv, '--comparison-receipt-digest', sent.integrity.digestSha256]);
  const withheld = JSON.parse(mismatch.stdout);
  assert.equal(mismatch.code, EXIT_CODES.PARTIAL_FAILURE);
  assert.equal(withheld.receipt.state, 'matched');
  assert.equal(withheld.comparisonReceipt.state, 'mismatched');
  assert.deepEqual(withheld.groups, []);
  const locked = await invoke([...argv.filter(flag => flag !== '--comparison-passphrase-file' && flag !== key), '--comparison-receipt-digest', laterDigest]);
  assert.equal(locked.code, EXIT_CODES.USAGE);
  assert.equal(locked.stdout, '');
  assert.deepEqual((await readdir(root)).sort(), ['comparison-key.txt', 'first.zip', 'second.wlep']);
});

test('case compare browses the same grouped changes offline, without values unless requested', async (context) => {
  const root = await directory(context);
  const before = join(root, 'sent.json'), after = join(root, 'current.json');
  await writeFile(before, sentText);
  await writeFile(after, await laterPacket());
  const argv = ['case', 'compare', before, '--input', after, '--browse'];
  const redirected = await invoke(argv);
  assert.equal(redirected.code, EXIT_CODES.USAGE);
  assert.match(redirected.stderr, /interactive terminal input and output/u);
  assert.equal(redirected.stdout, '');

  const masked = await invoke([...argv, '--receipt-digest', sent.integrity.digestSha256], '234q');
  assert.equal(masked.code, EXIT_CODES.SUCCESS, masked.stderr);
  assert.match(masked.stdout, /Receipt: the baseline matches/u);
  assert.match(masked.stdout, /Claims and evidence:/u);
  assert.match(masked.stdout, /Recipient and disclosure scope:/u);
  assert.match(masked.stdout, /Issuance details:/u);
  assert.match(masked.stdout, /changed · generatedAt/u);
  assert.doesNotMatch(masked.stdout, /baseline: "|comparison: "/u);
  assert.doesNotMatch(masked.stdout, /\^/u);
  assert.ok(masked.stdout.endsWith('\u001b[?25h\u001b[?1049l'));
  assert.equal(masked.raw, false);
  const revealed = await invoke([...argv, '--show-values'], '4q');
  assert.equal(revealed.code, EXIT_CODES.SUCCESS, revealed.stderr);
  assert.match(revealed.stdout, /baseline: "2026-08-22T00:00:00\.000Z"/u);
  assert.match(revealed.stdout, /baseline: .* │ .*comparison:/u);
  assert.match(revealed.stdout, /\^+.* │ .*\^+/u);
  const mismatch = await invoke([...argv, '--receipt-digest', 'f'.repeat(64)], 'q');
  assert.equal(mismatch.code, EXIT_CODES.PARTIAL_FAILURE);
  assert.match(mismatch.stdout, /canonical digest\s+differs\. Nothing was compared/u);
  assert.doesNotMatch(mismatch.stdout, /changed · generatedAt/u);
});

test('a matching receipt digest compares the packets and keeps values opt-in', async (context) => {
  const root = await directory(context);
  const before = join(root, 'sent.json'), after = join(root, 'current.json');
  await writeFile(before, sentText);
  await writeFile(after, await laterPacket());
  const result = await invoke(['case', 'compare', before, '--input', after, '--receipt-digest', sent.integrity.digestSha256, '--json']);
  assert.equal(result.code, EXIT_CODES.SUCCESS, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.schema, CLI_CASE_COMPARE_SCHEMA);
  assert.equal(report.receipt.state, 'matched');
  assert.deepEqual(report.groups.map((group: { group: string }) => group.group), ['evidence', 'recipient_scope', 'issuance']);
  const issuance = report.groups.find((group: { group: string }) => group.group === 'issuance');
  assert.ok(issuance.rows.some((row: { field: string }) => row.field === 'generatedAt'));
  assert.equal(report.valuesIncluded, false);
  assert.ok(issuance.rows.every((row: Record<string, unknown>) => !Object.hasOwn(row, 'baseline')));

  const revealed = await invoke(['case', 'compare', before, '--input', after, '--show-values']);
  assert.equal(revealed.code, EXIT_CODES.SUCCESS, revealed.stderr);
  assert.match(revealed.stdout, /baseline: "2026-08-22T00:00:00\.000Z"/u);
  const concise = await invoke(['case', 'compare', before, '--input', after]);
  assert.match(concise.stdout, /Values are omitted/u);
  assert.doesNotMatch(concise.stdout, /baseline: "/u);
});

test('a receipt mismatch is reported without comparing, and invalid files are usage errors', async (context) => {
  const root = await directory(context);
  const before = join(root, 'sent.json'), after = join(root, 'current.json'), broken = join(root, 'broken.json');
  await writeFile(before, sentText);
  await writeFile(after, await laterPacket());
  await writeFile(broken, '{"schema":"whoisleuth.case-response-packet"}');
  const mismatch = await invoke(['case', 'compare', before, '--input', after, '--receipt-digest', 'f'.repeat(64), '--json']);
  assert.equal(mismatch.code, EXIT_CODES.PARTIAL_FAILURE);
  const report = JSON.parse(mismatch.stdout);
  assert.equal(report.receipt.state, 'mismatched');
  assert.deepEqual(report.groups, []);
  const invalid = await invoke(['case', 'compare', before, '--input', broken]);
  assert.equal(invalid.code, EXIT_CODES.USAGE);
  assert.match(invalid.stderr, /Comparison file/u);
});
