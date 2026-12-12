import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ctInclusionFixture, PROOF_REVIEW_TIME, staticCtProofFixture } from '../fixtures/cryptographic-proofs.mts';
import { reviewStaticCtInclusion } from '../packages/evidence/static-ct-proof.mts';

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

test('a full tile can supply a signed older checkpoint prefix but cannot change its committed hashes', async () => {
  const { selection, tiles } = await staticCtProofFixture({ size: 7, index: 2 });
  const full = Buffer.concat([Buffer.from(tiles[0]!.hashes), Buffer.alloc(8192 - tiles[0]!.hashes.length, 9)]);
  const verify = (hashes: Uint8Array) => reviewStaticCtInclusion({ ...selection, tiles: [{ ...tiles[0]!, hashes }] }, PROOF_REVIEW_TIME);
  assert.equal((await verify(full)).proof.state, 'checks_passed');
  assert.deepEqual((await verify(full)).proof, (await verify(tiles[0]!.hashes)).proof);
  await assert.rejects(verify(full.subarray(0, 8191)), /checkpoint width/u);
  full[0] = full[0]! ^ 1;
  assert.equal((await verify(full)).proof.checks.find(check => check.id === 'inclusion')?.state, 'mismatch');
});

test('the Static CT input variant reviews tiles or a path through the canonical verifier and rejects other shapes', async () => {
  const { reviewStaticCtInclusionInput } = await import('../packages/evidence/static-ct-proof.mts');
  const { selection, auditPath, tiles } = await staticCtProofFixture({ size: 259, index: 258 });
  const base = { schema: 'whoisleuth.ct-inclusion-proof.input', version: 1, protocol: 'c2sp-static-ct-v1', ...selection };
  const viaTiles = await reviewStaticCtInclusionInput({ ...base, tiles: tiles.map(tile => ({ level: tile.level, index: tile.index, hashesBase64: Buffer.from(tile.hashes).toString('base64') })) }, PROOF_REVIEW_TIME);
  const viaPath = await reviewStaticCtInclusionInput({ ...base, auditPath }, PROOF_REVIEW_TIME);
  assert.equal(viaTiles.proof.state, 'checks_passed');
  assert.deepEqual(viaTiles.proof, viaPath.proof);
  await assert.rejects(reviewStaticCtInclusionInput({ ...base }, PROOF_REVIEW_TIME), /either an inclusion path or/u);
  await assert.rejects(reviewStaticCtInclusionInput({ ...base, auditPath, tiles: [] }, PROOF_REVIEW_TIME), /either an inclusion path or/u);
  await assert.rejects(reviewStaticCtInclusionInput({ ...base, auditPath, extra: true }, PROOF_REVIEW_TIME), /Static CT inclusion input/u);
  await assert.rejects(reviewStaticCtInclusionInput({ ...base, protocol: 'rfc6962-v1', auditPath }, PROOF_REVIEW_TIME), /unsupported/u);
  await assert.rejects(reviewStaticCtInclusionInput({ ...base, tiles: Array.from({ length: 33 }, () => ({ level: 0, index: 0, hashesBase64: '' })) }, PROOF_REVIEW_TIME), /at most 32/u);
  await assert.rejects(reviewStaticCtInclusionInput({ ...base, auditPath, checkpoint: 'x'.repeat(600 * 1024) }, PROOF_REVIEW_TIME), /byte budget/u);
});

test('the production offline CLI reviews a Static CT selection without collecting', async () => {
  const { runCli } = await import('../cli/runner.mts');
  const { selection, tiles } = await staticCtProofFixture({ size: 7, index: 2 });
  const input = { schema: 'whoisleuth.ct-inclusion-proof.input', version: 1, protocol: 'c2sp-static-ct-v1', ...selection,
    tiles: tiles.map(tile => ({ level: tile.level, index: tile.index, hashesBase64: Buffer.from(tile.hashes).toString('base64') })) };
  let output = '', calls = 0;
  const dependencies = { readArtifactInput: () => JSON.stringify(input), now: () => PROOF_REVIEW_TIME,
    stdout: { write(value: string) { output += value; } }, stderr: { write() {} },
    runUnifiedLookup: async () => { calls++; throw new Error('No collection permitted'); } };
  assert.equal(await runCli(['review-evidence', 'static-proof.json', '--json', '--strict-exit'], dependencies), 0);
  const report = JSON.parse(output);
  assert.equal(report.kind, 'ct_inclusion');
  assert.equal(report.result.state, 'checks_passed');
  assert.equal(report.result.networkRequestsMade, false);
  assert.ok(report.limitations.some((item: string) => /not certificate trust, hostname control/u.test(item)));
  assert.equal(calls, 0);
});

test('the console proof form assembles Static CT tiles or a path into the CLI input and the worker gives the same review', async () => {
  const { assembleSelectedProofInput } = await import('../packages/evidence/selected-proof-input.mts');
  const { runSelectedProofOperation } = await import('../frontend/src/lib/retained-review-worker-model.ts');
  const { reviewStaticCtInclusionInput } = await import('../packages/evidence/static-ct-proof.mts');
  const { selection, auditPath, tiles } = await staticCtProofFixture({ size: 259, index: 258, precertificate: true });
  const file = (value: string | Uint8Array, name = 'selected.txt') => {
    const bytes = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value);
    return { size: bytes.length, name, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer };
  };
  const base = { leaf: [file(selection.leafInputBase64)], checkpoint: [file(selection.checkpoint)], key: [file(selection.logKeySpkiBase64)], logId: [file(selection.logIdBase64)] };
  const fields = { origin: selection.expectedOrigin, leafIndex: String(selection.leafIndex) };
  const tileFiles = tiles.map(tile => file(tile.hashes, `${tile.level}-${tile.index}`));
  const viaTiles = await assembleSelectedProofInput('static_ct', { ...base, tiles: tileFiles }, fields);
  const viaPath = await assembleSelectedProofInput('static_ct', { ...base, path: [file(JSON.stringify({ audit_path: auditPath }))] }, fields);
  assert.equal(viaTiles.protocol, 'c2sp-static-ct-v1');
  const cli = await reviewStaticCtInclusionInput(viaTiles, PROOF_REVIEW_TIME);
  assert.equal(cli.proof.state, 'checks_passed');
  assert.equal(cli.proof.leaf.kind, 'precertificate');
  assert.deepEqual((await reviewStaticCtInclusionInput(viaPath, PROOF_REVIEW_TIME)).proof, cli.proof);
  const worker = await runSelectedProofOperation({ kind: 'proof', proofKind: 'static_ct', files: { ...base, tiles: tileFiles }, fields, evaluatedAt: PROOF_REVIEW_TIME });
  assert.equal(worker.kind, 'proof');
  if (worker.kind === 'proof') {
    assert.equal(worker.result.state, 'checks_passed');
    assert.ok(worker.result.limitations.some(item => /signature does not cover/u.test(item)));
    assert.ok(worker.result.limitations.some(item => /not certificate trust/u.test(item)));
  }
  await assert.rejects(assembleSelectedProofInput('static_ct', base, fields), /either an inclusion path or the hash tiles/u);
  await assert.rejects(assembleSelectedProofInput('static_ct', { ...base, path: [file('[]')], tiles: tileFiles }, fields), /either an inclusion path/u);
  await assert.rejects(assembleSelectedProofInput('static_ct', { ...base, tiles: [file(tiles[0]!.hashes, 'tile.bin')] }, fields), /level and index/u);
  await assert.rejects(assembleSelectedProofInput('static_ct', { ...base, tiles: [tileFiles[0]!, tileFiles[0]!] }, fields), /selected twice/u);
  await assert.rejects(assembleSelectedProofInput('static_ct', { ...base, tiles: tileFiles }, { ...fields, leafIndex: '-1' }), /whole number/u);
  await assert.rejects(assembleSelectedProofInput('static_ct', { ...base, tiles: tileFiles }, { ...fields, origin: '' }), /origin/u);
  // The older RFC 6962 form still assembles and reviews unchanged.
  const legacy = await ctInclusionFixture();
  const assembled = await assembleSelectedProofInput('ct', {
    leaf: [file(legacy.leafInputBase64)], proof: [file(JSON.stringify({ leaf_index: legacy.leafIndex, audit_path: legacy.auditPath }))],
    head: [file(JSON.stringify(legacy.signedTreeHead))], key: [file(legacy.logKeySpkiBase64)], logId: [file(legacy.logIdBase64)],
  });
  assert.equal(assembled.protocol, 'rfc6962-v1');
});
