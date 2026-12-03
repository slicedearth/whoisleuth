import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import { ctInclusionFixture, PROOF_REVIEW_TIME } from '../fixtures/cryptographic-proofs.mts';
import { reviewStaticCtInclusion } from '../packages/evidence/static-ct-proof.mts';

const hash = (...parts: Uint8Array[]) => createHash('sha256').update(Buffer.concat(parts)).digest();
const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
let rsa: ReturnType<typeof generateKeyPairSync> | undefined;

// Build from the bottom up so this fixture does not reproduce the production
// tile-range algorithm. An unmatched rightmost hash advances to the next level.
function fixtureTree(leaves: Buffer[], index: number) {
  const siblings: Buffer[] = [];
  let row = leaves;
  while (row.length > 1) {
    const sibling = row[index ^ 1];
    if (sibling) siblings.push(sibling);
    row = row.filter((_, i) => i % 2 === 0).map((node, i) => row[i * 2 + 1]
      ? hash(Buffer.of(1), node, row[i * 2 + 1]!) : node);
    index >>= 1;
  }
  return { root: row[0]!, siblings };
}

async function staticCtProofFixture(options: { size?: number; index?: number; precertificate?: boolean; rsa?: boolean } = {}) {
  const size = options.size ?? 3, leafIndex = options.index ?? 2;
  const example = await ctInclusionFixture({ size: 1, index: 0, precertificate: options.precertificate === true });
  const legacy = Buffer.from(example.leafInputBase64, 'base64');
  const leaves = Array.from({ length: size }, (_, index) => {
    const extensions = Buffer.alloc(10);
    extensions.writeUInt16BE(8);
    extensions.writeUInt16BE(5, 3);
    extensions.writeUIntBE(index, 5, 5);
    return Buffer.concat([legacy.subarray(0, -2), extensions]);
  });
  const hashes = leaves.map(leaf => hash(Buffer.of(0), leaf));
  const { root, siblings } = fixtureTree(hashes, leafIndex);
  const keys = options.rsa ? rsa ??= generateKeyPairSync('rsa', { modulusLength: 2048 }) : ec;
  const key = keys.publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const id = hash(key), expectedOrigin = 'ct.example.test/edition-01';
  const signed = Buffer.alloc(50);
  signed[1] = 1;
  signed.writeBigUInt64BE(BigInt(Date.parse(PROOF_REVIEW_TIME)), 2);
  signed.writeBigUInt64BE(BigInt(size), 10);
  root.copy(signed, 18);
  const signature = sign('sha256', signed, keys.privateKey);
  const keyId = hash(Buffer.from(expectedOrigin + '\n'), Buffer.of(5), id).subarray(0, 4);
  const note = Buffer.concat([keyId, signed.subarray(2, 10), Buffer.of(4, options.rsa ? 1 : 3, signature.length >> 8, signature.length & 255), signature]);
  const checkpoint = [expectedOrigin, String(size), root.toString('base64'), '',
    '— ' + expectedOrigin + ' ' + note.toString('base64'), ''].join('\n');
  const tiles = [];
  for (let i = 0; i < hashes.length; i += 256) {
    tiles.push({ level: 0, index: i / 256, hashes: Buffer.concat(hashes.slice(i, i + 256)) });
  }
  if (hashes.length >= 256) {
    tiles.push({ level: 1, index: 0, hashes: Buffer.concat(Array.from({ length: Math.floor(hashes.length / 256) }, (_, i) =>
      fixtureTree(hashes.slice(i * 256, i * 256 + 256), 0).root)) });
  }
  return {
    selection: { expectedOrigin, checkpoint, leafIndex, leafInputBase64: leaves[leafIndex]!.toString('base64'),
      logIdBase64: id.toString('base64'), logKeySpkiBase64: key.toString('base64') },
    auditPath: siblings.map(value => value.toString('base64')), tiles,
  };
}

test('validates a selected checkpoint and constructs equivalent paths from full, partial and higher-level tiles', async () => {
  for (const options of [
    { size: 1, index: 0 }, { size: 7, index: 2 }, { size: 259, index: 258, precertificate: true },
    { size: 259, index: 17, rsa: true },
  ]) {
    const { selection, auditPath, tiles } = await staticCtProofFixture(options);
    const supplied = await reviewStaticCtInclusion({ ...selection, auditPath }, PROOF_REVIEW_TIME);
    const assembled = await reviewStaticCtInclusion({ ...selection, tiles }, PROOF_REVIEW_TIME);
    assert.equal(assembled.proof.state, 'checks_passed');
    assert.equal(assembled.proof.networkRequestsMade, false);
    assert.deepEqual(assembled.proof, supplied.proof);
    assert.equal(assembled.proof.leaf.kind, options.precertificate ? 'precertificate' : 'x509');
    assert.match(assembled.limitation, /signature does not cover/u);
    const serialised = JSON.stringify(assembled);
    assert.ok(!serialised.includes(selection.leafInputBase64));
    assert.ok(!serialised.includes(selection.logKeySpkiBase64));
    assert.ok(!serialised.includes(selection.checkpoint.split('\n')[4]!.split(' ').at(-1)!));
  }
});

test('requires the independently selected origin and an unambiguous matching key note', async () => {
  const { selection, auditPath } = await staticCtProofFixture();
  const [origin, size, root, blank, note] = selection.checkpoint.split('\n');
  const check = (checkpoint: string) => reviewStaticCtInclusion({ ...selection, checkpoint, auditPath }, PROOF_REVIEW_TIME);
  const witness = '— witness.example.test AAAAAAE=';
  assert.equal((await check([origin, size, root, blank, witness, note, ''].join('\n'))).proof.state, 'checks_passed');
  await assert.rejects(check(selection.checkpoint.replace(origin!, 'other.example.test')), /selected submission origin/u);
  await assert.rejects(check([origin, size, root, blank, note, note, ''].join('\n')), /ambiguous/u);
  await assert.rejects(check([origin, size, root, 'extension', blank, note, ''].join('\n')), /framing/u);
  await assert.rejects(check([origin, size, root, blank, witness, ''].join('\n')), /matches the selected log/u);
  const wrongKey = (await ctInclusionFixture({ rsa: true })).logKeySpkiBase64;
  const report = await reviewStaticCtInclusion({ ...selection, auditPath, logKeySpkiBase64: wrongKey }, PROOF_REVIEW_TIME);
  assert.equal(report.proof.state, 'review_required');
  assert.equal(report.proof.checks.find(check => check.id === 'log_key')?.state, 'mismatch');
});

test('rejects missing indices, malformed tile framing and wrong checkpoint evidence', async () => {
  const { selection, auditPath, tiles } = await staticCtProofFixture({ size: 7, index: 2 });
  await assert.rejects(reviewStaticCtInclusion({ ...selection, auditPath, leafIndex: 1 }, PROOF_REVIEW_TIME), /leaf index extension/u);
  await assert.rejects(reviewStaticCtInclusion({ ...selection, tiles: [] }, PROOF_REVIEW_TIME), /Supply the Static CT hash tile/u);
  await assert.rejects(reviewStaticCtInclusion({ ...selection, tiles: [...tiles, tiles[0]!] }, PROOF_REVIEW_TIME), /duplicated/u);
  const wrongWidth = [{ ...tiles[0]!, hashes: tiles[0]!.hashes.subarray(0, 32) }];
  await assert.rejects(reviewStaticCtInclusion({ ...selection, tiles: wrongWidth }, PROOF_REVIEW_TIME), /checkpoint width/u);
  const corrupted = Buffer.from(tiles[0]!.hashes);
  corrupted[0] = corrupted[0]! ^ 1;
  const report = await reviewStaticCtInclusion({ ...selection, tiles: [{ ...tiles[0]!, hashes: corrupted }] }, PROOF_REVIEW_TIME);
  assert.equal(report.proof.checks.find(check => check.id === 'inclusion')?.state, 'mismatch');
  assert.equal(report.proof.checks.find(check => check.id === 'tree_signature')?.state, 'matched');
  const cancellation = new AbortController(); cancellation.abort();
  await assert.rejects(reviewStaticCtInclusion({ ...selection, auditPath }, PROOF_REVIEW_TIME, cancellation.signal), { name: 'AbortError' });
});
