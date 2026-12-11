import assert from 'node:assert/strict';
import test from 'node:test';
import { runCli } from '../cli/runner.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { caseClaimCandidates, MAX_CASE_CLAIM_CHOICES } from '../lib/case-claim-evidence.mts';
import { createClaimPicker } from '../cli/claim-picker.mts';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { addCaseAttachments, readCaseAttachment } from '../packages/cases/case-attachment-model.mts';
import { caseReviewDocument } from '../packages/cases/case-review-package.mts';
import { buildInvestigationPackage } from '../packages/investigation/investigation-package.mts';
import { appendCaseEvidencePin } from '../packages/cases/case-response-model.mts';
import { verifyOfflineInvestigationPackage } from '../cli/investigation-package-review.mts';
import { encryptInvestigationPackage } from '../packages/investigation/investigation-package-crypto.mts';
import { CLAIM_CASE_AT, CLAIM_DOMAIN, claimCaseFixture } from './case-claim-reproduction-fixture.mts';
import { RECHECK_AT } from './dns-change-verification-fixture.mts';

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

test('identical observations in two Cases are told apart by Case context, and the analyst can go back from the originals', async () => {
  const first = await claimCaseFixture();
  const second = await claimCaseFixture();
  const secondRecord = { ...second.record, title: 'Registrar transfer review' };
  const built = await buildInvestigationPackage({ workflow: 'Case review', configurationDigestSha256: null, artifacts: [
    { content: caseReviewDocument(first.record, CLAIM_CASE_AT) },
    { content: caseReviewDocument(secondRecord, CLAIM_CASE_AT) },
    { content: first.original, mediaType: 'application/octet-stream' as const },
  ] }, AT, '0.0.0');
  // Choose the second observation, go back from its originals, then choose the first.
  const picked = await run(built.bytes, ['--pick-claim', '--strict-exit'], ['2', 'b', '1', '1']);
  const explicit = await run(built.bytes, ['--claim-pin', first.pin.id, '--claim-file', first.attachment.id, '--strict-exit']);
  assert.deepEqual(picked.prompts, ['Observation: ', 'Original: ', 'Observation: ', 'Original: ']);
  const rows = picked.stderr.split('\n').filter(line => /^ {2}[12] {2}dns\.mx/u.test(line));
  assert.equal(rows.length, 4, 'the observation list is shown again after going back');
  assert.equal(new Set(rows).size, 2, 'the observation rows alone are identical across the two Cases');
  assert.match(picked.stderr, /Case 1 of 2 · example\.test · “Mail cutover review” · 1 original referenced, 1 in this package/u);
  assert.match(picked.stderr, /Case 2 of 2 · example\.test · “Registrar transfer review” · 1 original referenced, 1 in this package/u);
  assert.match(picked.stderr, /Originals referenced by that Case \(Case 2 of 2 ·/u);
  assert.match(picked.stderr, /b {2}Back to observations/u);
  assert.deepEqual([picked.code, picked.stdout], [explicit.code, explicit.stdout], 'the selection is the first Case, exactly as if named');
  for (const value of ['Mail cutover review', 'Registrar transfer review', 'Case 1 of 2', first.pin.id]) assert.ok(!picked.stdout.includes(value), value);
  // Going back and then cancelling is still a cancellation, with no report.
  const cancelled = await run(built.bytes, ['--pick-claim', '--strict-exit'], ['1', 'b', 'q']);
  assert.deepEqual([cancelled.code, cancelled.stdout], [EXIT_CODES.CANCELLED, '']);
  const invalid = await run(built.bytes, ['--pick-claim'], ['1', 'x', 'b', '2', '1']);
  assert.match(invalid.stderr, /Choose a listed number, b to go back, or q to cancel\./u);
});

test('the interactive cap applies after observations whose Case references no original are set aside', async () => {
  const fixture = await claimCaseFixture();
  const withPins = (title: string, count: number, offset: number, attach: boolean) => {
    let record = createCase({ domain: CLAIM_DOMAIN, title }, CLAIM_CASE_AT);
    for (let index = 0; index < count; index++) {
      record = { ...record, evidencePins: appendCaseEvidencePin(record.evidencePins, {
        field: 'dns.mx', label: 'MX hosts', value: `mx-${offset + index}.example`, source: 'Recursive resolver',
        observationHostname: CLAIM_DOMAIN, observedAt: RECHECK_AT, collectionDepth: 'fast', completeness: 'complete', truncated: false,
      }, CLAIM_CASE_AT) };
    }
    return attach ? addCaseAttachments(record, [fixture.attachment], CLAIM_CASE_AT) : record;
  };
  // The Case without an original comes first, so a cap applied before setting it aside would hide listable observations.
  const unpaired = withPins('No original', 40, 0, false);
  const exact = [unpaired, withPins('A', 40, 100, true), withPins('B', 40, 200, true), withPins('C', 20, 300, true)];
  const atCap = caseClaimCandidates(exact, () => true);
  assert.deepEqual([atCap.candidates.length, atCap.omitted, atCap.withoutOriginal], [MAX_CASE_CLAIM_CHOICES, 0, 40]);
  assert.ok(atCap.candidates.every(candidate => candidate.originals.length === 1 && candidate.caseContext.ordinal > 1));
  const over = caseClaimCandidates([...exact.slice(0, 3), withPins('C', 21, 300, true)], () => true);
  assert.deepEqual([over.candidates.length, over.omitted, over.withoutOriginal], [MAX_CASE_CLAIM_CHOICES, 1, 40]);
  // The picker lists the capped choices and says what it set aside, then the analyst still chooses explicitly.
  let output = '';
  const picker = createClaimPicker({ output: { write(value: string) { output += value; return true; } } as never, question: async prompt => prompt === 'Observation: ' ? '100' : '1' });
  const selection = await picker(over.candidates, over.omitted, over.withoutOriginal);
  assert.deepEqual(selection, { pinId: over.candidates[99]!.pinId, attachmentId: fixture.attachment.id });
  assert.match(output, /^ {2}100 {2}dns\.mx/mu);
  assert.match(output, /1 more eligible observation\(s\) not listed; select them with --claim-pin\./u);
  assert.match(output, /40 eligible observation\(s\) in Cases that reference no original are not listed\./u);
  assert.match(output, /Case 4 of 4 · example\.test · “C” · 1 original referenced, 1 in this package/u);
});

test('each Case\'s original choices are built once and checked for presence once, using only that Case\'s references', () => {
  const pinned = (title: string, count: number) => {
    let record = createCase({ domain: CLAIM_DOMAIN, title }, CLAIM_CASE_AT);
    for (let index = 0; index < count; index++) {
      record = { ...record, evidencePins: appendCaseEvidencePin(record.evidencePins, {
        field: 'dns.mx', label: 'MX hosts', value: `mx-${index}.example`, source: 'Recursive resolver',
        observationHostname: CLAIM_DOMAIN, observedAt: RECHECK_AT, collectionDepth: 'fast', completeness: 'complete', truncated: false,
      }, CLAIM_CASE_AT) };
    }
    return record;
  };
  const originals = (count: number, size: number) => Array.from({ length: count }, (_, index) => readCaseAttachment({ id: `original-${index}`,
    fileName: `lookup-${index}.json`, mediaType: 'application/json', source: 'Saved Lookup evidence', observedAt: RECHECK_AT, retainedAt: CLAIM_CASE_AT,
    byteLength: size + index, digestSha256: `sha256:${(size + index).toString(16).padStart(64, '0')}` })!);
  // 40 eligible pins and 128 referenced originals: 100 choices are listed, so 100 presence checks, not 40 x 100.
  const large = addCaseAttachments(pinned('Same title', 40), originals(128, 100), CLAIM_CASE_AT);
  const checked: unknown[] = [];
  const listed = caseClaimCandidates([large], attachment => { checked.push(attachment); return true; });
  assert.deepEqual([listed.candidates.length, listed.candidates[0]!.originals.length, checked.length], [40, MAX_CASE_CLAIM_CHOICES, MAX_CASE_CLAIM_CHOICES]);
  assert.ok(listed.candidates.every(candidate => candidate.originals === listed.candidates[0]!.originals && Object.isFrozen(candidate.originals)));
  assert.equal(listed.candidates[0]!.caseContext.referencedOriginals, 128);

  // Two Cases that look identical (same domain, title and original IDs) keep their own references and availability.
  const first = addCaseAttachments(pinned('Same title', 2), originals(2, 500), CLAIM_CASE_AT);
  const second = addCaseAttachments(pinned('Same title', 2), originals(2, 900), CLAIM_CASE_AT);
  const presentInSecondOnly = new Set(readCaseAttachmentsOf(second));
  let checks = 0;
  const pair = caseClaimCandidates([first, second], attachment => { checks++; return presentInSecondOnly.has(attachment.digestSha256); });
  assert.equal(checks, 4);
  assert.deepEqual(pair.candidates.map(candidate => [candidate.caseContext.ordinal, candidate.originals.map(original => [original.attachmentId, original.byteLength, original.status])]), [
    [1, [['original-0', 500, 'not_in_copy'], ['original-1', 501, 'not_in_copy']]], [1, [['original-0', 500, 'not_in_copy'], ['original-1', 501, 'not_in_copy']]],
    [2, [['original-0', 900, 'present_within_limit'], ['original-1', 901, 'present_within_limit']]], [2, [['original-0', 900, 'present_within_limit'], ['original-1', 901, 'present_within_limit']]],
  ]);
  // A Case whose pins are not listable never has its choices built or checked.
  let unlisted = 0;
  const partialOnly = addCaseAttachments({ ...pinned('Partial', 0), evidencePins: appendCaseEvidencePin([], { field: 'dns.mx', label: 'MX hosts', value: 'mx.example',
    source: 'Recursive resolver', observationHostname: CLAIM_DOMAIN, observedAt: RECHECK_AT, collectionDepth: 'fast', completeness: 'partial', truncated: false }, CLAIM_CASE_AT) },
  originals(3, 1_000), CLAIM_CASE_AT);
  assert.deepEqual([caseClaimCandidates([partialOnly], () => { unlisted++; return true; }).candidates.length, unlisted], [0, 0]);
});

function readCaseAttachmentsOf(record: { attachments?: readonly { digestSha256: string }[] }) {
  return (record.attachments ?? []).map(attachment => attachment.digestSha256);
}
