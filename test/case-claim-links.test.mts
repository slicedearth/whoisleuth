import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { prepareCaseReviewHandoff, readPackagedCaseReview } from '../frontend/src/lib/case-review-package.ts';
import { runInvestigationPackageOperation } from '../frontend/src/lib/investigation-package-worker-model.ts';
import { reproduceLinkedCaseClaims } from '../lib/case-linked-claims.mts';
import { readCaseClaimLinks, serializeCaseClaimLinks } from '../packages/cases/case-claim-links.mts';
import { MAX_CASE_EVIDENCE_PINS } from '../packages/contracts/case-portability.mts';
import { MAX_CASE_CLAIM_LINKS_BYTES } from '../packages/contracts/case-claim-links.mts';
import { claimCaseFixture, CLAIM_CASE_AT, CLAIM_MX_VALUE } from './case-claim-reproduction-fixture.mts';

const fixtureDigest = `sha256:${'a'.repeat(64)}`;
const frozenFile = 'test/fixtures/extracted-domain-lifecycle/case-claim-links-v1.json';
const choices = [{ pin: 1, original: 2 }, { pin: 6, original: 1 }];
async function manyClaims() {
  const fixture = await claimCaseFixture();
  const second = await claimCaseFixture({ original: Buffer.from('{"other":true}') });
  const record = {
    ...fixture.record,
    evidencePins: Array.from({ length: MAX_CASE_EVIDENCE_PINS }, (_, index) => ({
      ...fixture.pin, id: `pin-${index}`, value: index === 1 ? 'other.example' : CLAIM_MX_VALUE,
    })),
    attachments: [fixture.attachment, { ...second.attachment, id: 'second' }],
  };
  return { record, fixture, second };
}

test('version 1 reads a fixed independent binding and the writer excludes all private identifiers, values and results', async () => {
  const { record } = await manyClaims();
  const frozen = await readFile(frozenFile);
  assert.deepEqual(await readCaseClaimLinks(frozen, record, fixtureDigest), choices);
  assert.equal(await serializeCaseClaimLinks(record, choices, fixtureDigest), frozen.toString());
  assert.doesNotMatch(frozen.toString(), /example|pin-|original-lookup|json|private|reproduced|other|second/iu);
  const all = record.evidencePins.map((_, index) => ({ pin: index + 1, original: index % 2 + 1 }));
  const complete = Buffer.from(await serializeCaseClaimLinks(record, all, fixtureDigest));
  assert.ok(complete.length <= MAX_CASE_CLAIM_LINKS_BYTES);
  assert.deepEqual(await readCaseClaimLinks(complete, record, fixtureDigest), all);
});

test('links refuse changed selections, unbounded, duplicate, extended and future documents before original reads', async () => {
  const { record } = await manyClaims();
  const input = await readFile(frozenFile, 'utf8');
  const parsed = JSON.parse(input);
  for (const raw of [
    input.replace('"version": 1', '"version": 1, "version": 1'),
    JSON.stringify({ ...parsed, version: 2 }), JSON.stringify({ ...parsed, extra: true }),
    JSON.stringify({ ...parsed, links: [choices[0], choices[0]] }),
    JSON.stringify({ ...parsed, links: [{ ...choices[0], extra: 'private' }] }),
    JSON.stringify({ ...parsed, links: [] }), JSON.stringify({ ...parsed, links: [...choices].reverse() }),
    JSON.stringify({ ...parsed, links: [{ pin: 1, original: 1 }, choices[1]] }),
    JSON.stringify({ ...parsed, links: [{ pin: 0.5, original: 1 }] }),
    ' '.repeat(MAX_CASE_CLAIM_LINKS_BYTES + 1), Buffer.from([255, 128, 0]),
  ]) await assert.rejects(readCaseClaimLinks(Buffer.from(raw), record, fixtureDigest));
  let reads = 0;
  const read = async () => { reads++; return null; };
  for (const invalid of [[{ pin: 1, original: 3 }], [{ pin: 41, original: 1 }], [choices[0]!, { pin: 1, original: 1 }]]) {
    await assert.rejects(reproduceLinkedCaseClaims(record, invalid, read, () => true));
  }
  record.evidencePins[5]!.field = 'dns.caa';
  await assert.rejects(reproduceLinkedCaseClaims(record, choices, read, () => true), /no supported/u);
  record.evidencePins[2]!.id = record.evidencePins[0]!.id;
  await assert.rejects(reproduceLinkedCaseClaims(record, choices, read, () => true), /ambiguous/u);
  assert.equal(reads, 0);
});

test('all forty explicit choices retain order, partial results, omitted references and separate sources without repeated body reads', async () => {
  const { record, fixture, second } = await manyClaims();
  record.evidencePins[2]!.completeness = 'partial';
  record.attachments.push({ ...fixture.attachment, id: 'another-source', source: 'Different declaration' },
    { ...second.attachment, id: 'missing', digestSha256: fixtureDigest });
  const before = structuredClone(record);
  const reads: string[] = [];
  const links = record.evidencePins.map((_, index) => ({ pin: index + 1, original: [1, 1, 1, 2, 3, 4][index] ?? 1 }));
  const checked = await reproduceLinkedCaseClaims(record, links, async attachment => {
    reads.push(attachment.id); return attachment.id === 'second' ? second.original : fixture.original;
  }, attachment => attachment.id !== 'missing');
  assert.deepEqual(reads, [fixture.attachment.id, 'second']);
  assert.deepEqual(checked.map(result => result.claim?.pinId), record.evidencePins.map(pin => pin.id));
  assert.deepEqual(checked.map(result => result.reason), ['values_match', 'values_differ', 'incomplete_claim', 'evidence_unrelated',
    'values_match', 'evidence_omitted', ...Array(34).fill('values_match')]);
  assert.deepEqual(record, before);
});

test('a repeated digest cannot carry a successful check across conflicting declared lengths', async () => {
  const { record, fixture } = await manyClaims();
  record.attachments.push({ ...fixture.attachment, id: 'wrong-length', byteLength: fixture.original.length + 1 });
  let reads = 0;
  await assert.rejects(reproduceLinkedCaseClaims(record, [{ pin: 1, original: 1 }, { pin: 5, original: 3 }],
    async () => { reads++; return fixture.original; }, () => true), /conflicting byte lengths/u);
  assert.equal(reads, 0);
});

test('failed reads stay unverified and cancellation stops the next original', async () => {
  const { record, fixture } = await manyClaims();
  const outcomes = await reproduceLinkedCaseClaims(record, choices, async file => {
    if (file.id === 'second') throw new Error('private details');
    return fixture.original;
  }, () => true);
  assert.deepEqual(outcomes.map(item => item.reason), ['evidence_unverified', 'values_match']);
  assert.doesNotMatch(JSON.stringify(outcomes), /private details/u);
  const controller = new AbortController();
  let reads = 0;
  await assert.rejects(reproduceLinkedCaseClaims(record, choices, async () => {
    reads++; controller.abort(); return null;
  }, () => true, controller.signal), /abort/iu);
  assert.equal(reads, 1);
});

test('only the same verified encrypted file accepts the links, even with an identical Case and identical original bytes', async () => {
  const { record, attachment, read } = await claimCaseFixture();
  const ready = await prepareCaseReviewHandoff(record, [attachment.id], new AbortController().signal, read);
  async function copy() {
    const passphrase = 'Private handoff fixture phrase';
    const built = await runInvestigationPackageOperation({ kind: 'build', input: {
      files: ready.files, workflow: 'Case review', generatedAt: CLAIM_CASE_AT, applicationVersion: '2.4.0', passphrase,
    } });
    if (built.kind !== 'build') throw new Error('Could not prepare fixture');
    const file = built.result.file;
    const review = await runInvestigationPackageOperation({ kind: 'inspect', input: { file, passphrase } });
    if (review.kind !== 'inspect') throw new Error('Could not review fixture');
    const received = await readPackagedCaseReview(review.result);
    const expected = 'sha256:' + createHash('sha256').update(new Uint8Array(await file.arrayBuffer())).digest('hex');
    assert.equal(received.handoffSha256, expected);
    assert.deepEqual(received.record, record);
    return received;
  }
  const first = await copy(), second = await copy();
  const selected = [{ pin: 1, original: 1 }];
  const file = Buffer.from(await serializeCaseClaimLinks(ready.record, selected, first.handoffSha256!));
  assert.deepEqual(await readCaseClaimLinks(file, first.record, first.handoffSha256!), selected);
  await assert.rejects(readCaseClaimLinks(file, second.record, second.handoffSha256!), /exact encrypted handoff/u);
});
