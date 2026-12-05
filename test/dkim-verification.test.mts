import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectedDkimExample } from '../fixtures/dkim-verification-example.mts';
import { verifyDkimWithSelectedKey } from '../packages/evidence/dkim-verification.mts';
import { runCli } from '../cli/runner.mts';

const relaxed = selectedDkimExample();
const bothParts = (headers = relaxed.headers, body = relaxed.body) => Buffer.from(headers.join('\r\n') + '\r\n\r\n' + body, 'latin1');

test('verifies independent simple and relaxed byte vectors with folded signatures and oversigned names', async () => {
  for (const fixture of [relaxed, selectedDkimExample('simple'), selectedDkimExample('simple', { empty: true }), selectedDkimExample('relaxed', { empty: true })]) {
    const checked = await verifyDkimWithSelectedKey(fixture.message, fixture.key);
    assert.equal(checked.state, 'matches_supplied_key', checked.reason ?? undefined);
    assert.deepEqual(checked.signedHeaders.map(field => [field.name, field.position]), [['from', 2], ['received', 4], ['received', 3], ['subject', 5]]);
    assert.equal(checked.body, 'match');
    assert.doesNotMatch(JSON.stringify(checked), /confidential|local@|report\.example|publicKeySpkiBase64/u);
  }
});

test('detects independent body and covered-header changes despite a reported pass', async () => {
  const modifiedBody = await verifyDkimWithSelectedKey(bothParts(relaxed.headers, relaxed.body.replace('bytes', 'other')), relaxed.key);
  assert.deepEqual([modifiedBody.state, modifiedBody.body, modifiedBody.headers], ['mismatch', 'mismatch', 'match']);
  const oversigned = await verifyDkimWithSelectedKey(bothParts([...relaxed.headers, 'Reply-To: different@reply.example']), relaxed.key);
  assert.deepEqual([oversigned.state, oversigned.body, oversigned.headers], ['mismatch', 'match', 'mismatch']);
  const unsigned = await verifyDkimWithSelectedKey(bothParts([...relaxed.headers, 'To: new@test.example']), relaxed.key);
  assert.equal(unsigned.state, 'matches_supplied_key');
});

test('does not choose among signatures or imply success for unsupported or missing material', async () => {
  const partial = selectedDkimExample('relaxed', { lengthTag: true });
  const multiple = bothParts(['DKIM-Signature: not-parseable', ...relaxed.headers]);
  const wrongScope = JSON.stringify({ ...JSON.parse(relaxed.key), selector: 'different' });
  for (const [message, key, reason] of [
    [partial.message, partial.key, /Partial-body/u],
    [multiple, relaxed.key, /ordinal/u],
    [relaxed.message, wrongScope, /different signing domain or selector/u],
    [bothParts(relaxed.headers.slice(1)), relaxed.key, /No outer DKIM-Signature/u],
    [Buffer.from(relaxed.message.toString('latin1').replaceAll('\r\n', '\n'), 'latin1'), relaxed.key, /CRLF/u],
  ] as const) {
    const checked = await verifyDkimWithSelectedKey(message, key);
    assert.equal(checked.state, 'unavailable');
    assert.equal(checked.body, 'not_checked');
    assert.match(checked.reason!, reason);
  }
  assert.equal((await verifyDkimWithSelectedKey(multiple, relaxed.key, 2)).state, 'matches_supplied_key');
});

test('CLI exposes a minimised offline result and the strict exit works without a transcript', async () => {
  for (const [message, state, exit] of [[relaxed.message, 'matches_supplied_key', 0],
    [bothParts(relaxed.headers, 'different body'), 'mismatch', 4]] as const) {
    let stdout = '', stderr = '';
    const code = await runCli(['verify-dkim', 'message.eml', 'key.json', '--json', '--strict-exit'], {
      stdout: { write: value => { stdout += value; } }, stderr: { write: value => { stderr += value; } },
      readBinaryArtifactInput: path => path === 'message.eml' ? message : Buffer.from(relaxed.key),
    });
    assert.equal(code, exit, stderr);
    assert.equal(JSON.parse(stdout).state, state);
    assert.doesNotMatch(stdout, /confidential|private-key|supplied.*bytes|message\.eml|key\.json/u);
  }
});

test('terminal DKIM review distinguishes a supplied-key match from publication or authorisation', async () => {
  let stdout = '';
  const code = await runCli(['verify-dkim', 'message.eml', 'key.json', '--strict-exit'], {
    stdout: { write: value => { stdout += value; } },
    readBinaryArtifactInput: path => path === 'message.eml' ? relaxed.message : Buffer.from(relaxed.key),
  });
  assert.equal(code, 0);
  assert.match(stdout, /Covered original fields:.*subject/u);
  assert.match(stdout, /does not verify key publication, expiry, sender identity or authorisation/u);
  assert.doesNotMatch(stdout, /confidential|message\.eml|key\.json/u);
});
