import assert from 'node:assert/strict';
import test from 'node:test';
import { readCaseClaimEvidence, reproduceSelectedCaseClaim } from '../lib/case-claim-evidence.mts';
import { runCli } from '../cli/runner.mts';
import { prepareCaseReviewHandoff } from '../frontend/src/lib/case-review-package.ts';
import { runInvestigationPackageOperation } from '../frontend/src/lib/investigation-package-worker-model.ts';
import { sha256ArtifactBytes } from '../packages/evidence/artifact-integrity.mts';
import { reproduceCaseClaim } from '../packages/cases/case-claim-reproduction.mts';
import { dnsChangeMxRecheck, RECHECK_AT } from './dns-change-verification-fixture.mts';
import { CLAIM_DOMAIN, claimCaseFixture, claimLookupEvidence, claimPin } from './case-claim-reproduction-fixture.mts';

const DOMAIN = CLAIM_DOMAIN;
const encoder = new TextEncoder();

async function evidence(bytes: Uint8Array | null, reference?: Uint8Array) {
  const source = reference ?? bytes!;
  return readCaseClaimEvidence(bytes, { digestSha256: await sha256ArtifactBytes(source), byteLength: source.byteLength });
}

test('reproduces one retained MX claim only from the exact host, time and complete answer', async () => {
  const result = reproduceCaseClaim(claimPin(), await evidence(claimLookupEvidence()));
  assert.equal(result.state, 'reproduced');
  assert.equal(result.reason, 'values_match');
  assert.deepEqual(result.claim?.values, ['mx-backup.example', 'mx-intended.example']);
  assert.deepEqual(result.observed, { hostname: DOMAIN, observedAt: RECHECK_AT, values: ['mx-backup.example', 'mx-intended.example'] });
  assert.match(result.limitations.join(' '), /do not establish factual accuracy, currentness, delivery or safe sharing/u);
});

test('a comparable different answer is inconsistent, but other hosts, times and partial answers are not', async () => {
  const contradiction = reproduceCaseClaim(claimPin({ value: 'mx-other.example' }), await evidence(claimLookupEvidence()));
  assert.deepEqual([contradiction.state, contradiction.reason], ['inconsistent', 'values_differ']);
  const laterTime = reproduceCaseClaim(claimPin({ observedAt: '2026-08-22T00:00:00.000Z' }), await evidence(claimLookupEvidence()));
  assert.deepEqual([laterTime.state, laterTime.reason], ['cannot_reproduce', 'different_time']);
  const otherHost = reproduceCaseClaim(claimPin(), await evidence(claimLookupEvidence(dnsChangeMxRecheck(DOMAIN), `mail.${DOMAIN}`)));
  assert.deepEqual([otherHost.state, otherHost.reason], ['cannot_reproduce', 'different_host']);
  const partialSource = dnsChangeMxRecheck(DOMAIN);
  partialSource.dns.diagnostics.mx = { status: 'success', detail: 'records', truncated: true, discarded: 0 };
  const partial = reproduceCaseClaim(claimPin(), await evidence(claimLookupEvidence(partialSource)));
  assert.deepEqual([partial.state, partial.reason], ['cannot_reproduce', 'incomplete_evidence']);
  assert.equal(partial.observed?.values, null);
});

test('omitted, tampered, unrelated and unsupported inputs cannot reproduce and are never contradictions', async () => {
  const bytes = claimLookupEvidence();
  const omitted = reproduceCaseClaim(claimPin(), await evidence(null, bytes));
  assert.deepEqual([omitted.state, omitted.reason], ['cannot_reproduce', 'evidence_omitted']);
  assert.match(omitted.detail, /not a contradiction/u);
  const tampered = new Uint8Array(bytes); tampered[tampered.length - 2] = tampered.at(-2)! ^ 1;
  assert.deepEqual(reproduceCaseClaim(claimPin(), await evidence(tampered, bytes)).reason, 'evidence_unverified');
  const unrelated = encoder.encode(JSON.stringify({ schema: 'example.unrelated', value: 'mx-intended.example' }));
  assert.deepEqual(reproduceCaseClaim(claimPin(), await evidence(unrelated)).reason, 'evidence_unrelated');
  assert.deepEqual(reproduceCaseClaim(claimPin(), await evidence(encoder.encode('not json'))).reason, 'evidence_unrelated');
  assert.deepEqual(reproduceCaseClaim(claimPin({ field: 'dns.caa' }), await evidence(bytes)).reason, 'unsupported_claim');
  for (const overrides of [{ completeness: 'partial' }, { truncated: true }, { observationHostname: undefined }, { value: 'not a hostname!' }]) {
    assert.deepEqual(reproduceCaseClaim(claimPin(overrides), await evidence(bytes)).reason, 'incomplete_claim', JSON.stringify(overrides));
  }
  assert.deepEqual(reproduceCaseClaim(null, await evidence(bytes)).reason, 'claim_not_in_copy');
});

const CLAIM_PACKAGE_AT = '2026-08-23T00:00:00.000Z';
async function claimPackage(fixture: Awaited<ReturnType<typeof claimCaseFixture>>, includeOriginal = true) {
  const ready = await prepareCaseReviewHandoff(fixture.record, [fixture.attachment.id], new AbortController().signal, fixture.read);
  const result = await runInvestigationPackageOperation({ kind: 'build', input: {
    files: includeOriginal ? ready.files : ready.files.slice(0, 1), workflow: 'Case review', generatedAt: CLAIM_PACKAGE_AT, applicationVersion: '2.4.0' } });
  if (result.kind !== 'build') throw new Error('Package failed.');
  return new Uint8Array(await result.result.file.arrayBuffer());
}
async function verifyCommand(bytes: Uint8Array, extra: readonly string[]) {
  let stdout = '', stderr = '';
  const code = await runCli(['verify-artifact', 'review.zip', '--package', ...extra], {
    readBinaryArtifactInput: async () => bytes, now: () => CLAIM_PACKAGE_AT,
    stdout: { write(value: string | Uint8Array) { stdout += String(value); } }, stderr: { write(value: string | Uint8Array) { stderr += String(value); } },
    runUnifiedLookup: async () => { throw new Error('Unexpected collection'); },
  });
  return { code, stdout, stderr };
}

test('offline package review reproduces one selected claim without printing values or changing the exit status', async () => {
  const fixture = await claimCaseFixture();
  const bytes = await claimPackage(fixture);
  const claim = ['--claim-pin', fixture.pin.id, '--claim-file', fixture.attachment.id];
  const baseline = await verifyCommand(bytes, ['--json', '--strict-exit']);
  const checked = await verifyCommand(bytes, [...claim, '--json', '--strict-exit']);
  assert.equal(checked.code, baseline.code);
  const report = JSON.parse(checked.stdout);
  assert.equal(report.state, JSON.parse(baseline.stdout).state);
  assert.equal(JSON.parse(baseline.stdout).claimReproduction, undefined);
  assert.deepEqual([report.claimReproduction.state, report.claimReproduction.reason, report.claimReproduction.field], ['reproduced', 'values_match', 'dns.mx']);
  assert.doesNotMatch(checked.stdout, /example\.test|mx-intended|mx-backup|lookup-evidence\.json|Mail cutover/u);
  const terminal = await verifyCommand(bytes, claim);
  assert.match(terminal.stdout, /Claim check \(pin .+, original original-lookup\): Reproduced from this copy/u);
  assert.match(terminal.stdout, /does not change the package result or exit status/u);
  assert.doesNotMatch(terminal.stdout, /example\.test|mx-intended|mx-backup/u);
});

test('offline package review keeps a comparable contradiction separate from omitted, unrelated and unselected inputs', async () => {
  const contradiction = await claimCaseFixture({ value: 'mx-other.example' });
  const contradictionPackage = await claimPackage(contradiction);
  const differs = await verifyCommand(contradictionPackage, ['--claim-pin', contradiction.pin.id, '--claim-file', contradiction.attachment.id, '--json', '--strict-exit']);
  assert.equal(differs.code, (await verifyCommand(contradictionPackage, ['--json', '--strict-exit'])).code);
  assert.deepEqual([JSON.parse(differs.stdout).claimReproduction.state, JSON.parse(differs.stdout).claimReproduction.reason], ['inconsistent', 'values_differ']);

  const matching = await claimCaseFixture();
  const omittedPackage = await claimPackage(matching, false);
  const omitted = await verifyCommand(omittedPackage, ['--claim-pin', matching.pin.id, '--claim-file', matching.attachment.id, '--json', '--strict-exit']);
  assert.equal(omitted.code, (await verifyCommand(omittedPackage, ['--json', '--strict-exit'])).code);
  const omittedReport = JSON.parse(omitted.stdout);
  assert.equal(omittedReport.state, 'partial');
  assert.deepEqual([omittedReport.claimReproduction.state, omittedReport.claimReproduction.reason], ['cannot_reproduce', 'evidence_omitted']);

  const unrelated = await claimCaseFixture({ original: encoder.encode(JSON.stringify({ schema: 'example.unrelated', value: 'mx-backup.example mx-intended.example' })) });
  const unrelatedReport = JSON.parse((await verifyCommand(await claimPackage(unrelated), ['--claim-pin', unrelated.pin.id, '--claim-file', unrelated.attachment.id, '--json'])).stdout);
  assert.deepEqual([unrelatedReport.claimReproduction.state, unrelatedReport.claimReproduction.reason], ['cannot_reproduce', 'evidence_unrelated']);

  const matchingPackage = await claimPackage(matching);
  const unknownFile = JSON.parse((await verifyCommand(matchingPackage, ['--claim-pin', matching.pin.id, '--claim-file', 'another-original', '--json'])).stdout);
  assert.equal(unknownFile.claimReproduction.reason, 'evidence_not_referenced');
  const unknownPin = JSON.parse((await verifyCommand(matchingPackage, ['--claim-pin', 'pin-not-here', '--claim-file', matching.attachment.id, '--json'])).stdout);
  assert.equal(unknownPin.claimReproduction.reason, 'claim_not_in_copy');
  for (const report of [unknownFile, unknownPin]) assert.equal(report.claimReproduction.state, 'cannot_reproduce');
});

test('claim selection requires both identifiers, an ordinary package and one unambiguous Case pin', async () => {
  const fixture = await claimCaseFixture();
  const bytes = await claimPackage(fixture);
  for (const extra of [['--claim-pin', fixture.pin.id], ['--claim-file', fixture.attachment.id], ['--claim-pin', fixture.pin.id, '--claim-file', fixture.attachment.id, '--bagit']]) {
    const result = await verifyCommand(bytes, extra);
    assert.notEqual(result.code, 0, extra.join(' '));
    assert.equal(result.stdout, '');
  }
  const ambiguous = await reproduceSelectedCaseClaim([fixture.record, { ...fixture.record }], { pinId: fixture.pin.id, attachmentId: fixture.attachment.id },
    async () => fixture.original);
  assert.deepEqual([ambiguous.state, ambiguous.reason], ['cannot_reproduce', 'claim_ambiguous']);
});
