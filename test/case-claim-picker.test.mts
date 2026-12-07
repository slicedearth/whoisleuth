import assert from 'node:assert/strict';
import test from 'node:test';
import { runCli } from '../cli/runner.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { caseClaimCandidates } from '../lib/case-claim-evidence.mts';
import { caseReviewDocument } from '../packages/cases/case-review-package.mts';
import { buildInvestigationPackage } from '../packages/investigation/investigation-package.mts';
import { appendCaseEvidencePin } from '../packages/cases/case-response-model.mts';
import { verifyOfflineInvestigationPackage } from '../cli/investigation-package-review.mts';
import { encryptInvestigationPackage } from '../packages/investigation/investigation-package-crypto.mts';
import { CLAIM_CASE_AT, claimCaseFixture } from './case-claim-reproduction-fixture.mts';

const AT = '2026-08-23T00:00:00.000Z';
type Fixture = Awaited<ReturnType<typeof claimCaseFixture>>;

async function packageOf(fixture: Fixture, includeOriginal = true) {
  const built = await buildInvestigationPackage({ workflow: 'Case review', configurationDigestSha256: null, artifacts: [
    { content: caseReviewDocument(fixture.record, CLAIM_CASE_AT) },
    ...(includeOriginal ? [{ content: fixture.original, mediaType: 'application/octet-stream' as const }] : []),
  ] }, AT, '0.0.0');
  return built.bytes;
}

/** Run verify-artifact with scripted answers; prompts are captured from stderr and never reach stdout. */
async function run(bytes: Uint8Array, args: readonly string[], answers: readonly string[] = []) {
  let stdout = '', stderr = '', reads = 0;
  const prompts: string[] = [];
  const queue = [...answers];
  const code = await runCli(['verify-artifact', 'review.zip', '--package', ...args], {
    readBinaryArtifactInput: async () => { reads++; return bytes; }, now: () => AT,
    claimQuestion: async (prompt: string) => { prompts.push(prompt); return queue.shift() ?? 'q'; },
    stdout: { write(value: string | Uint8Array) { stdout += String(value); } }, stderr: { write(value: string | Uint8Array) { stderr += String(value); } },
    runUnifiedLookup: async () => { throw new Error('Unexpected collection'); },
  } as Parameters<typeof runCli>[1]);
  return { code, stdout, stderr, prompts, reads };
}

test('the picker lists the eligible observation and its originals, then checks the same bytes as an explicit selection', async () => {
  const fixture = await claimCaseFixture();
  const bytes = await packageOf(fixture);
  const picked = await run(bytes, ['--pick-claim', '--strict-exit'], ['1', '1']);
  const explicit = await run(bytes, ['--claim-pin', fixture.pin.id, '--claim-file', fixture.attachment.id, '--strict-exit']);
  // Both choices are explicit, even with one candidate each, and the package is read once.
  assert.deepEqual([picked.prompts, picked.reads], [['Observation: ', 'Original: '], 1]);
  assert.match(picked.stderr, /1 {2}dns\.mx · example\.test · observed 2026-08-21T00:00:00\.000Z/u);
  assert.match(picked.stderr, /lookup-evidence\.json · application\/json · \d+ bytes · in this package, within the size limit \(support is checked after you choose it\)/u);
  assert.equal(picked.code, explicit.code);
  assert.equal(picked.stdout, explicit.stdout, 'the redacted report is identical to the explicit selection');
  assert.match(picked.stdout, /Claim check: Reproduced from this copy/u);
  for (const value of ['example.test', 'mx-intended', 'lookup-evidence.json', fixture.pin.id, fixture.attachment.id]) assert.ok(!picked.stdout.includes(value), value);
});

test('an original the copy does not carry is listed as absent and selecting it is not a contradiction', async () => {
  const fixture = await claimCaseFixture();
  const bytes = await packageOf(fixture, false);
  const baseline = await run(bytes, ['--strict-exit']);
  const picked = await run(bytes, ['--pick-claim', '--strict-exit'], ['1', '1']);
  assert.match(picked.stderr, /lookup-evidence\.json · application\/json · \d+ bytes · not in this package/u);
  assert.match(picked.stdout, /Claim check: Cannot reproduce from this copy/u);
  assert.match(picked.stdout, /Omission or redaction is not a contradiction/u);
  assert.equal(picked.code, baseline.code, 'the package exit status is unchanged');
});

test('invalid answers ask again, and q or an empty answer cancels without a report', async () => {
  const bytes = await packageOf(await claimCaseFixture());
  const retried = await run(bytes, ['--pick-claim'], ['7', 'one', '1', '1']);
  assert.equal(retried.prompts.length, 4);
  assert.match(retried.stderr, /Choose a listed number, or q to cancel/u);
  assert.match(retried.stdout, /Claim check: Reproduced from this copy/u);
  for (const answers of [['q'], ['1', ''], []]) {
    const cancelled = await run(bytes, ['--pick-claim', '--strict-exit'], answers);
    assert.deepEqual([cancelled.code, cancelled.stdout], [EXIT_CODES.CANCELLED, ''], JSON.stringify(answers));
    assert.match(cancelled.stderr, /Cancelled by analyst/u);
  }
});

test('a copy with nothing to select runs no claim check and keeps the package outcome, which is not a cancellation', async () => {
  const unsupported = await claimCaseFixture({ field: 'dns.caa' });
  const fixture = await claimCaseFixture();
  const noOriginal = { ...fixture, record: { ...fixture.record, attachments: [] } };
  for (const [name, bytes, reason] of [
    ['no eligible observation', await packageOf(unsupported), /No Case observation in this package is eligible/u],
    ['no referenced original', await packageOf(noOriginal as Fixture, false), /reference no original file/u],
  ] as const) {
    const baseline = await run(bytes, ['--strict-exit']);
    const picked = await run(bytes, ['--pick-claim', '--strict-exit'], ['1', '1']);
    assert.deepEqual([picked.code, picked.prompts, picked.stdout], [baseline.code, [], baseline.stdout], name);
    assert.notEqual(picked.code, EXIT_CODES.CANCELLED, name);
    assert.match(picked.stderr, reason);
    assert.match(picked.stderr, /No claim check ran\. The package verification below is unchanged\./u);
    assert.doesNotMatch(picked.stderr, /Cancelled by analyst/u);
  }
});

test('a present opaque original is offered as within the size limit and is reported unsupported only after it is chosen', async () => {
  const opaque = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(64).fill(7)]);
  const fixture = await claimCaseFixture({ original: opaque, fileName: 'capture.bin' });
  const bytes = await packageOf(fixture);
  const baseline = await run(bytes, ['--strict-exit']);
  const picked = await run(bytes, ['--pick-claim', '--strict-exit'], ['1', '1']);
  assert.match(picked.stderr, /capture\.bin · application\/json · 72 bytes · in this package, within the size limit/u);
  assert.doesNotMatch(picked.stderr, /capture\.bin[^\n]*(?:can be checked|supported)/u);
  assert.match(picked.stdout, /Claim check: Cannot reproduce from this copy/u);
  assert.match(picked.stdout, /not a supported Lookup evidence export/u);
  assert.equal(picked.code, baseline.code);
  for (const value of ['capture.bin', fixture.pin.id, fixture.attachment.id, 'example.test']) assert.ok(!picked.stdout.includes(value), value);
});

test('unsupported, incomplete and ambiguous pins are not offered', async () => {

  const fixture = await claimCaseFixture();
  const partial = { ...fixture.record, evidencePins: appendCaseEvidencePin(fixture.record.evidencePins, {
    field: 'dns.mx', label: 'MX hosts', value: 'mx-partial.example', source: 'Recursive resolver', observationHostname: 'example.test',
    observedAt: '2026-08-21T00:00:00.000Z', collectionDepth: 'fast', completeness: 'partial', truncated: false,
  }, CLAIM_CASE_AT) };
  const listed = caseClaimCandidates([partial], () => true);
  assert.deepEqual(listed.candidates.map(item => item.pinId), [fixture.pin.id]);
  // The same pin identifier in two Cases is ambiguous, so it is not offered.
  assert.deepEqual(caseClaimCandidates([fixture.record, { ...fixture.record }], () => true).candidates, []);
});

test('the picker stays out of scripts, JSON, folders, BagIt and encrypted packages', async () => {
  const fixture = await claimCaseFixture();
  const bytes = await packageOf(fixture);
  for (const extra of [['--json'], ['--quiet'], ['--claim-pin', 'a', '--claim-file', 'b'], ['--bagit'], ['--passphrase-file', 'p.txt']]) {
    const refused = await run(bytes, ['--pick-claim', ...extra], ['1', '1']);
    assert.deepEqual([refused.code, refused.prompts, refused.stdout], [EXIT_CODES.USAGE, [], ''], extra.join(' '));
  }
  // Without a terminal, the picker is refused before the package is read.
  let stdout = '', stderr = '', reads = 0;
  const code = await runCli(['verify-artifact', 'review.zip', '--package', '--pick-claim'], {
    readBinaryArtifactInput: async () => { reads++; return bytes; }, now: () => AT,
    stdout: { write(value: string | Uint8Array) { stdout += String(value); } }, stderr: { write(value: string | Uint8Array) { stderr += String(value); } },
    environment: { CI: '1' },
  } as Parameters<typeof runCli>[1]);
  assert.deepEqual([code, reads, stdout], [EXIT_CODES.USAGE, 0, '']);
  assert.match(stderr, /requires terminal input/u);
  const encrypted = await encryptInvestigationPackage(bytes, 'correct horse battery staple example');
  await assert.rejects(verifyOfflineInvestigationPackage(encrypted, undefined, async () => { throw new Error('The chooser must not run.'); }), /ordinary ZIP packages only/u);
});

test('the public claim example package reproduces its one claim through the picker and the explicit flags', async () => {
  const { PUBLIC_EXAMPLE } = await import('../frontend/src/lib/generated/public-example-outputs/claim-check-package.ts');
  const { PUBLIC_CLAIM_EXAMPLE_IDS } = await import('../tools/public-claim-example.mts');
  const bytes = new Uint8Array(Buffer.from(PUBLIC_EXAMPLE.binaryBase64, 'base64'));
  assert.match(PUBLIC_EXAMPLE.content, new RegExp(`${bytes.byteLength} bytes`, 'u'));
  assert.match(PUBLIC_EXAMPLE.content, /Expected outcome: Reproduced from this copy/u);
  const baseline = await run(bytes, ['--strict-exit']);
  const picked = await run(bytes, ['--pick-claim', '--strict-exit'], ['1', '1']);
  const explicit = await run(bytes, ['--claim-pin', PUBLIC_CLAIM_EXAMPLE_IDS.pinId, '--claim-file', PUBLIC_CLAIM_EXAMPLE_IDS.attachmentId, '--strict-exit']);
  assert.deepEqual([baseline.code, picked.code, explicit.code], [0, 0, 0], 'the example package verifies completely');
  assert.match(picked.stdout, /Claim check: Reproduced from this copy/u);
  assert.equal(picked.stdout, explicit.stdout);
  assert.match(picked.stderr, /1 {2}dns\.mx · example\.test/u);
  assert.match(picked.stderr, /lookup-evidence\.json · application\/json · \d+ bytes · in this package, within the size limit/u);
});
