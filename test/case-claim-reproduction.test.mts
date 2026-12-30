import assert from 'node:assert/strict';
import test from 'node:test';
import { readCaseClaimEvidence, reproduceSelectedCaseClaim } from '../lib/case-claim-evidence.mts';
import { runCli } from '../cli/runner.mts';
import { buildLookupEvidence } from '../lib/evidence-export.mts';
import { prepareCaseReviewHandoff } from '../frontend/src/lib/case-review-package.ts';
import { runInvestigationPackageOperation } from '../frontend/src/lib/investigation-package-worker-model.ts';
import { sha256ArtifactBytes } from '../packages/evidence/artifact-integrity.mts';
import { lookupTlsLeafObservation } from '../packages/evidence/tls-leaf-observation.mts';
import { reproduceCaseClaim, redactCaseClaimReproduction } from '../packages/cases/case-claim-reproduction.mts';
import { MAX_CASE_CLAIM_GROUP } from '../packages/cases/case-claim-reproduction.mts';
import { reproduceCaseClaimGroup } from '../lib/case-claim-evidence.mts';
import { appendCaseEvidencePin } from '../packages/cases/case-response-model.mts';
import { dnsChangeMxRecheck, RECHECK_AT } from './dns-change-verification-fixture.mts';
import { CLAIM_CASE_AT, CLAIM_DOMAIN, claimCaseFixture, claimLookupEvidence, claimLookupResponse, claimPin } from './case-claim-reproduction-fixture.mts';
import { buildLookupCheckpointFacts, checkpointPinInputs } from '../frontend/src/lib/analysis/case-evidence-checkpoint.ts';
import { appendCaseEvidencePins } from '../packages/cases/case-response-model.mts';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { addCaseAttachments, readCaseAttachment } from '../packages/cases/case-attachment-model.mts';
import { MAX_RESPONSE_VALUE_LENGTH } from '../packages/contracts/case-portability.mts';
import { LOOKUP_EVIDENCE_REPLAY_MAX_BYTES } from '../lib/lookup-evidence-replay.mts';
import { isValidAsciiHostname } from '../packages/contracts/domain-name.mts';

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
  assert.match(terminal.stdout, /Claim check: Reproduced from this copy/u);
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

test('the redacted claim report never repeats either selector, including a path-like one, in JSON or terminal output', async () => {
  const fixture = await claimCaseFixture();
  const bytes = await claimPackage(fixture);
  const pathLike = './private-notes/example-original.json';
  const baseline = await verifyCommand(bytes, ['--json', '--strict-exit']);
  const baselineTerminal = await verifyCommand(bytes, ['--strict-exit']);
  const selections = [
    { claim: ['--claim-pin', fixture.pin.id, '--claim-file', fixture.attachment.id], result: ['reproduced', 'values_match'] },
    { claim: ['--claim-pin', fixture.pin.id, '--claim-file', pathLike], result: ['cannot_reproduce', 'evidence_not_referenced'] },
  ] as const;
  for (const { claim, result } of selections) {
    const json = await verifyCommand(bytes, [...claim, '--json', '--strict-exit']);
    const terminal = await verifyCommand(bytes, [...claim, '--strict-exit']);
    const report = JSON.parse(json.stdout);
    // The package result and exit status match the run without a claim selection, in both formats.
    assert.deepEqual([json.code, report.state, report.checks, report.package], [baseline.code, JSON.parse(baseline.stdout).state, JSON.parse(baseline.stdout).checks, JSON.parse(baseline.stdout).package]);
    assert.equal(terminal.code, baselineTerminal.code);
    assert.deepEqual([report.claimReproduction.state, report.claimReproduction.reason, report.claimReproduction.field], [...result, 'dns.mx']);
    assert.deepEqual(Object.keys(report.claimReproduction).sort(), ['detail', 'field', 'limitations', 'reason', 'state']);
    assert.ok(report.claimReproduction.detail.length > 0);
    assert.match(terminal.stdout, new RegExp(`Claim check: ${result[0] === 'reproduced' ? 'Reproduced from this copy' : 'Cannot reproduce from this copy'}`, 'u'));
    assert.ok(terminal.stdout.includes(report.claimReproduction.detail), 'the terminal output keeps the explanation');
    for (const output of [json.stdout, terminal.stdout, json.stderr, terminal.stderr]) {
      for (const selector of [claim[1], claim[3], 'private-notes', 'example-original']) assert.ok(!output.includes(selector), `${selector} was repeated`);
    }
  }
});

test('an unsupported imported pin field is never copied into the redacted report', async () => {
  const privateField = 'private-label for example.test analyst';
  const fixture = await claimCaseFixture({ field: privateField });
  assert.equal(fixture.pin.field, privateField);
  const bytes = await claimPackage(fixture);
  const claim = ['--claim-pin', fixture.pin.id, '--claim-file', fixture.attachment.id];
  const baseline = await verifyCommand(bytes, ['--json', '--strict-exit']);
  const json = await verifyCommand(bytes, [...claim, '--json', '--strict-exit']);
  const terminal = await verifyCommand(bytes, [...claim, '--strict-exit']);
  const [before, report] = [JSON.parse(baseline.stdout), JSON.parse(json.stdout)];
  assert.deepEqual([json.code, report.state, report.checks], [baseline.code, before.state, before.checks]);
  assert.deepEqual([report.claimReproduction.state, report.claimReproduction.reason, report.claimReproduction.field], ['cannot_reproduce', 'unsupported_claim', null]);
  for (const output of [json.stdout, terminal.stdout]) assert.ok(!output.includes('private-label'), 'the imported field text was copied');
  assert.match(terminal.stdout, /Claim check: Cannot reproduce from this copy/u);
});

test('the original selector is compared exactly with stored Case IDs, including one that contains a slash', async () => {
  const fixture = await claimCaseFixture();
  const slashed = { ...fixture.attachment, id: 'case-a/original-lookup' };
  const records = [{ ...fixture.record, attachments: [slashed] }];
  const read = async () => fixture.original;
  assert.equal((await reproduceSelectedCaseClaim(records, { pinId: fixture.pin.id, attachmentId: slashed.id }, read)).reason, 'values_match');
  for (const attachmentId of ['original-lookup', './case-a/original-lookup', 'case-a/original-lookup/']) {
    let reads = 0;
    const result = await reproduceSelectedCaseClaim(records, { pinId: fixture.pin.id, attachmentId }, async () => { reads++; return fixture.original; });
    assert.deepEqual([result.reason, reads], ['evidence_not_referenced', 0], attachmentId);
  }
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

/** Ten distinct MX hosts whose joined fact is longer than the 1,000-character stored pin value. */
const LONG_MX = Array.from({ length: 10 }, (_, index) => ({
  priority: 10 + index, exchange: `mx-${String(index).padStart(2, '0')}.${'a'.repeat(50)}.${'b'.repeat(40)}.example`,
}));

/** Save the MX fact through the Lookup checkpoint producer, then pair it with one original in an ordinary Case. */
async function checkpointClaimCase(pinned: ReturnType<typeof dnsChangeMxRecheck>, original: Uint8Array | null, field = 'dns.mx') {
  const facts = buildLookupCheckpointFacts(claimLookupResponse(pinned) as unknown as Parameters<typeof buildLookupCheckpointFacts>[0], { collectionDepth: 'fast' });
  const base = createCase({ domain: DOMAIN, title: 'Mail cutover review' }, CLAIM_CASE_AT);
  const withPin = { ...base, evidencePins: appendCaseEvidencePins(base.evidencePins, checkpointPinInputs(facts, [field], { checkpointId: 'dns-checkpoint' }), CLAIM_CASE_AT) };
  const bytes = original ?? claimLookupEvidence(pinned);
  const attachment = readCaseAttachment({ id: 'original-lookup', fileName: 'lookup-evidence.json', mediaType: 'application/json', source: 'Saved Lookup evidence',
    observedAt: RECHECK_AT, retainedAt: CLAIM_CASE_AT, byteLength: bytes.byteLength, digestSha256: await sha256ArtifactBytes(bytes) })!;
  const record = addCaseAttachments(withPin, [attachment], CLAIM_CASE_AT);
  return { record, pin: record.evidencePins.at(-1)!, attachment, original: bytes, read: async () => [{ attachment, file: new Blob([new Uint8Array(bytes)]) }] };
}

async function claimReport(fixture: Awaited<ReturnType<typeof checkpointClaimCase>>, includeOriginal = true, privateValues: readonly string[] = []) {
  const bytes = await claimPackage(fixture as unknown as Awaited<ReturnType<typeof claimCaseFixture>>, includeOriginal);
  const claim = ['--claim-pin', fixture.pin.id, '--claim-file', fixture.attachment.id];
  const baseline = await verifyCommand(bytes, ['--json', '--strict-exit']);
  const checked = await verifyCommand(bytes, [...claim, '--json', '--strict-exit']);
  const terminal = await verifyCommand(bytes, claim);
  for (const value of privateValues) assert.ok(!checked.stdout.includes(value) && !terminal.stdout.includes(value), `${value} was printed`);
  assert.equal(checked.code, baseline.code, 'the claim never changes the strict exit status');
  const { state, reason } = JSON.parse(checked.stdout).claimReproduction as { state: string; reason: string };
  return [state, reason];
}

test('a checkpoint MX pin shortened to the stored value limit cannot contradict its own complete original', async () => {
  const long = dnsChangeMxRecheck(DOMAIN, LONG_MX);
  const fact = buildLookupCheckpointFacts(claimLookupResponse(long) as unknown as Parameters<typeof buildLookupCheckpointFacts>[0]).find(item => item.field === 'dns.mx')!;
  assert.ok(fact.value!.length > MAX_RESPONSE_VALUE_LENGTH && fact.completeness === 'complete', 'the producer emits a complete fact longer than the stored limit');
  const shortened = await checkpointClaimCase(long, null);
  assert.equal(shortened.pin.value.length, MAX_RESPONSE_VALUE_LENGTH);
  // The cut leaves a well-formed but shortened final hostname, so only the clipping record prevents a false contradiction.
  assert.ok(isValidAsciiHostname(shortened.pin.value.split(' · ').at(-1)!) && !LONG_MX.some(item => item.exchange === shortened.pin.value.split(' · ').at(-1)));
  assert.equal(shortened.pin.truncated, true, 'a newly clipped pin records that it was shortened');
  assert.deepEqual(await claimReport(shortened), ['cannot_reproduce', 'incomplete_claim']);

  // A pin retained before clipping was recorded keeps its declared complete status, so its length alone is conservative.
  const older = await claimCaseFixture({ value: shortened.pin.value, original: shortened.original });
  assert.equal(older.pin.truncated, false);
  assert.deepEqual([reproduceCaseClaim(older.pin, await evidence(older.original)).reason], ['incomplete_claim']);
  assert.deepEqual([reproduceCaseClaim({ ...older.pin, value: shortened.pin.value.slice(0, MAX_RESPONSE_VALUE_LENGTH - 2) }, await evidence(older.original)).reason], ['incomplete_claim']);

  // The same producer path still reproduces a short pin, reports a genuine contradiction and treats omission separately.
  const short = dnsChangeMxRecheck(DOMAIN);
  const matching = await checkpointClaimCase(short, null);
  assert.equal(matching.pin.truncated, null);
  assert.deepEqual(await claimReport(matching), ['reproduced', 'values_match']);
  const contradicted = await checkpointClaimCase(short, claimLookupEvidence(dnsChangeMxRecheck(DOMAIN, [{ priority: 10, exchange: 'mx-other.example' }])));
  assert.deepEqual(await claimReport(contradicted), ['inconsistent', 'values_differ']);
  assert.deepEqual(await claimReport(matching, false), ['cannot_reproduce', 'evidence_omitted']);
});

test('an original recorded above the Lookup evidence limit is refused before it is read or hashed', async () => {
  const fixture = await claimCaseFixture();
  const oversized = { ...fixture.attachment, byteLength: LOOKUP_EVIDENCE_REPLAY_MAX_BYTES + 1 };
  const record = { ...fixture.record, attachments: [oversized] };
  let reads = 0;
  const result = await reproduceSelectedCaseClaim([record], { pinId: fixture.pin.id, attachmentId: oversized.id }, async () => { reads++; return fixture.original; });
  assert.deepEqual([result.state, result.reason, reads], ['cannot_reproduce', 'evidence_too_large', 0]);
  assert.match(result.detail, /5 MiB/u);
  // The reader also refuses a known-oversize reference before comparing or hashing the supplied bytes.
  assert.deepEqual(await readCaseClaimEvidence(fixture.original, { digestSha256: fixture.attachment.digestSha256, byteLength: oversized.byteLength }), { state: 'oversize' });
  const atLimit = await readCaseClaimEvidence(fixture.original, { digestSha256: fixture.attachment.digestSha256, byteLength: LOOKUP_EVIDENCE_REPLAY_MAX_BYTES });
  assert.equal(atLimit.state, 'unverified', 'a reference at the limit is still read and checked');
});

test('a package that verifies can still carry an original too large for claim comparison', async () => {
  const large = encoder.encode(JSON.stringify({ padding: 'x'.repeat(LOOKUP_EVIDENCE_REPLAY_MAX_BYTES) }));
  assert.ok(large.byteLength > LOOKUP_EVIDENCE_REPLAY_MAX_BYTES);
  const fixture = await claimCaseFixture({ original: large });
  const bytes = await claimPackage(fixture);
  const claim = ['--claim-pin', fixture.pin.id, '--claim-file', fixture.attachment.id];
  const baseline = await verifyCommand(bytes, ['--json', '--strict-exit']);
  const checked = await verifyCommand(bytes, [...claim, '--json', '--strict-exit']);
  const [before, report] = [JSON.parse(baseline.stdout), JSON.parse(checked.stdout)];
  // Package integrity is checked as before; only the claim comparison declines the file.
  assert.deepEqual([before.state, before.checks.contentIntegrity, baseline.code], ['verified', 'verified', 0]);
  assert.deepEqual([report.state, report.checks, checked.code], [before.state, before.checks, baseline.code]);
  assert.deepEqual([report.claimReproduction.state, report.claimReproduction.reason], ['cannot_reproduce', 'evidence_too_large']);
  assert.match(report.claimReproduction.detail, /too large for claim comparison/u);
  assert.match(report.claimReproduction.detail, /verification of the file is separate/u);
  assert.doesNotMatch(report.claimReproduction.detail, /hashed/u);
});

/** A later Lookup whose resolver kept separate A and AAAA results; a family without a diagnostic was not recorded. */
function addressRecheck(families: Readonly<{ a?: readonly string[] | 'no_data'; aaaa?: readonly string[] | 'no_data' | 'failed' }>) {
  const base = dnsChangeMxRecheck(DOMAIN);
  const records: Record<string, unknown> = { ...base.dns.records }, diagnostics: Record<string, unknown> = { ...base.dns.diagnostics };
  for (const family of ['a', 'aaaa'] as const) {
    const value = families[family];
    if (value === undefined) continue;
    records[family] = Array.isArray(value) ? [...value] : [];
    diagnostics[family] = Array.isArray(value) ? { status: 'success', detail: 'records', truncated: false, discarded: 0 }
      : value === 'no_data' ? { status: 'not_found', detail: 'no_data', truncated: false, discarded: 0 } : { status: 'error', detail: 'timeout', truncated: false, discarded: 0 };
  }
  return { ...base, dns: { ...base.dns, records, diagnostics } } as unknown as ReturnType<typeof dnsChangeMxRecheck>;
}

test('a checkpoint A or AAAA pin is reproduced from the same family only, and a missing AAAA answer does not affect A', async () => {
  const pinned = addressRecheck({ a: ['192.0.2.10', '192.0.2.9'] });
  const a = await checkpointClaimCase(pinned, null, 'dns.a');
  assert.deepEqual([a.pin.field, a.pin.completeness, a.pin.value], ['dns.a', 'complete', '192.0.2.10 · 192.0.2.9']);
  const ips = ['192.0.2.10', '192.0.2.9', '192.0.2.11', '2001:db8::1', '2001:db8::2'];
  assert.deepEqual(await claimReport(a, true, ips), ['reproduced', 'values_match']);
  // An unrecorded AAAA result yields no AAAA pin at all; a failed one yields a partial pin, never a comparable claim.
  await assert.rejects(checkpointClaimCase(pinned, null, 'dns.aaaa'), /at least one selected fact/u);
  const failed = addressRecheck({ a: ['192.0.2.10', '192.0.2.9'], aaaa: 'failed' });
  const aaaa = await checkpointClaimCase(failed, null, 'dns.aaaa');
  assert.equal(aaaa.pin.completeness, 'partial');
  assert.deepEqual(await claimReport(aaaa, true, ips), ['cannot_reproduce', 'incomplete_claim']);
  assert.deepEqual(await claimReport(await checkpointClaimCase(failed, null, 'dns.a'), true, ips), ['reproduced', 'values_match']);

  // The same A claim against a complete different answer is inconsistent; an AAAA answer is never substituted for it.
  assert.deepEqual(await claimReport(await checkpointClaimCase(pinned, claimLookupEvidence(addressRecheck({ a: ['192.0.2.11'] })), 'dns.a'), true, ips), ['inconsistent', 'values_differ']);
  assert.deepEqual(await claimReport(await checkpointClaimCase(pinned, claimLookupEvidence(addressRecheck({ aaaa: ['2001:db8::1'] })), 'dns.a'), true, ips), ['cannot_reproduce', 'incomplete_evidence']);
  // A negative or failed later answer is not an observed absence, so it cannot contradict a positive claim.
  assert.deepEqual(await claimReport(await checkpointClaimCase(pinned, claimLookupEvidence(addressRecheck({ a: 'no_data' })), 'dns.a'), true, ips),
    ['cannot_reproduce', 'incomplete_evidence']);
  // A failed AAAA query in the original does not affect the A comparison.
  assert.deepEqual(await claimReport(await checkpointClaimCase(pinned, claimLookupEvidence(addressRecheck({ a: ['192.0.2.9', '192.0.2.10'], aaaa: 'failed' })), 'dns.a'), true, ips),
    ['reproduced', 'values_match']);
});

test('address claims use canonical IP normalisation, keep families separate and ignore legacy free text', async () => {
  const v6 = addressRecheck({ aaaa: ['2001:DB8:0:0::1', '2001:db8::2'] });
  const evidence = await readCaseClaimEvidence(claimLookupEvidence(v6), { digestSha256: await sha256ArtifactBytes(claimLookupEvidence(v6)), byteLength: claimLookupEvidence(v6).byteLength });
  const aaaa = (value: string) => reproduceCaseClaim(claimPin({ field: 'dns.aaaa', label: 'AAAA address result', value }), evidence);
  assert.deepEqual([aaaa('2001:db8::2 · 2001:0db8:0000::1').reason, aaaa('2001:db8::2 · 2001:db8::1').observed?.values], ['values_match', ['2001:db8::1', '2001:db8::2']]);
  assert.equal(aaaa('2001:db8::3').reason, 'values_differ');
  // An IPv4 value in an AAAA pin, an outcome label and comma-joined free text are not comparable claims.
  for (const value of ['192.0.2.10', 'No data', '2001:db8::1, 2001:db8::2', '']) assert.equal(aaaa(value).reason, 'incomplete_claim', value);
  const a = reproduceCaseClaim(claimPin({ field: 'dns.a', label: 'A address result', value: '192.0.2.10' }), evidence);
  assert.equal(a.reason, 'incomplete_evidence', 'an unrecorded A family is never compared with AAAA');
  assert.equal(reproduceCaseClaim(claimPin({ field: 'dns.addresses', value: '192.0.2.10 · 2001:db8::1' }), evidence).reason, 'unsupported_claim');
  assert.match(a.detail, /A answer is partial, failed, negative/u);
  assert.match(aaaa('2001:db8::3').detail, /different AAAA addresses/u);
});

/** A later Lookup with one TLS observation; the leaf digest and the public-key digest are deliberately different. */
/** A later Lookup with one TLS observation in the collector's shape; an undefined override removes that field. */
function tlsRecheck(tls: Record<string, unknown>) {
  const base = dnsChangeMxRecheck(DOMAIN);
  const merged: Record<string, unknown> = { source: 'tls', scanMode: 'deep', status: 'success', observedAt: RECHECK_AT, complete: true, truncated: false,
    sniHost: DOMAIN, hostname: { matches: true, error: null },
    certificate: { fingerprintSha256: 'a'.repeat(64), publicKey: { fingerprintSha256: 'b'.repeat(64) } }, ...tls };
  for (const key of Object.keys(merged)) if (merged[key] === undefined) delete merged[key];
  return { ...base, tls: merged } as unknown as ReturnType<typeof dnsChangeMxRecheck>;
}
async function tlsClaimCase(pinned: ReturnType<typeof dnsChangeMxRecheck>, original: Uint8Array | null, exportedAt = RECHECK_AT) {
  const facts = buildLookupCheckpointFacts({ ...claimLookupResponse(pinned), availability: { ...claimLookupResponse(pinned).availability, tls: (pinned as unknown as { tls: unknown }).tls } } as unknown as Parameters<typeof buildLookupCheckpointFacts>[0], { collectionDepth: 'fast' });
  const base = createCase({ domain: DOMAIN, title: 'Certificate review' }, CLAIM_CASE_AT);
  const withPin = { ...base, evidencePins: appendCaseEvidencePins(base.evidencePins, checkpointPinInputs(facts, ['tls.certificate_sha256'], { checkpointId: 'tls-checkpoint' }), CLAIM_CASE_AT) };
  const evidenceFor = (value: ReturnType<typeof dnsChangeMxRecheck>, availability: Record<string, unknown> = {}) => encoder.encode(JSON.stringify(buildLookupEvidence(
    { ...claimLookupResponse(value), availability: { ...claimLookupResponse(value).availability, tls: (value as unknown as { tls: unknown }).tls, ...availability } } as never, { generatedAt: exportedAt })));
  const bytes = original ?? evidenceFor(pinned);
  const attachment = readCaseAttachment({ id: 'original-lookup', fileName: 'lookup-evidence.json', mediaType: 'application/json', source: 'Saved Lookup evidence',
    observedAt: RECHECK_AT, retainedAt: CLAIM_CASE_AT, byteLength: bytes.byteLength, digestSha256: await sha256ArtifactBytes(bytes) })!;
  const record = addCaseAttachments(withPin, [attachment], CLAIM_CASE_AT);
  return { record, pin: record.evidencePins.at(-1)!, attachment, original: bytes, evidenceFor, read: async () => [{ attachment, file: new Blob([new Uint8Array(bytes)]) }] };
}

test('a TLS leaf certificate SHA-256 claim is reproduced only from the same leaf digest at the exact hostname and time', async () => {
  const pinned = tlsRecheck({});
  const matching = await tlsClaimCase(pinned, null);
  assert.deepEqual([matching.pin.field, matching.pin.value, matching.pin.completeness], ['tls.certificate_sha256', 'a'.repeat(64), 'complete']);
  const secret = ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64), 'other.example'];
  assert.deepEqual(await claimReport(matching, true, secret), ['reproduced', 'values_match']);
  const bytes = await claimPackage(matching as unknown as Awaited<ReturnType<typeof claimCaseFixture>>);
  const json = JSON.parse((await verifyCommand(bytes, ['--claim-pin', matching.pin.id, '--claim-file', matching.attachment.id, '--json'])).stdout);
  assert.equal(json.claimReproduction.field, 'tls.certificate_sha256');
  assert.match(json.claimReproduction.limitations.join(' '), /does not verify certificate trust/u);

  const against = async (later: Record<string, unknown>) => claimReport(await tlsClaimCase(pinned, matching.evidenceFor(tlsRecheck(later))), true, secret);
  assert.deepEqual(await against({ certificate: { fingerprintSha256: 'c'.repeat(64), publicKey: { fingerprintSha256: 'b'.repeat(64) } } }), ['inconsistent', 'values_differ']);
  // The public-key digest never stands in for a missing leaf digest, even when it equals the claimed value.
  assert.deepEqual(await against({ certificate: { publicKey: { fingerprintSha256: 'a'.repeat(64) } } }), ['cannot_reproduce', 'incomplete_evidence']);
  assert.deepEqual(await against({ status: 'error' }), ['cannot_reproduce', 'incomplete_evidence']);
  assert.deepEqual(await against({ status: 'partial' }), ['cannot_reproduce', 'incomplete_evidence']);
  assert.deepEqual(await against({ truncated: true }), ['cannot_reproduce', 'incomplete_evidence']);
  // Quality must be stated: an omitted complete or truncated flag is not read as a favourable one.
  for (const omitted of [{ complete: undefined }, { truncated: undefined }, { complete: undefined, truncated: undefined }]) {
    assert.deepEqual(await against(omitted), ['cannot_reproduce', 'incomplete_evidence'], JSON.stringify(Object.keys(omitted)));
  }
  // The handshake host is the collector's sniHost; a sibling host is a different observation, and none is not complete.
  assert.deepEqual(await against({ sniHost: 'www.example.test' }), ['cannot_reproduce', 'different_host']);
  assert.deepEqual(await against({ sniHost: undefined }), ['cannot_reproduce', 'incomplete_evidence']);
  assert.deepEqual(await against({ observedAt: '2026-08-20T23:00:00.000Z' }), ['cannot_reproduce', 'different_time']);
  assert.deepEqual(await against({ observedAt: '2026-08-21T01:00:00.000Z' }), ['cannot_reproduce', 'incomplete_evidence']);
  const invalidSource = await tlsClaimCase(pinned, matching.evidenceFor(tlsRecheck({ source: 'unknown' })));
  assert.notEqual((await claimReport(invalidSource, true, secret))[0], 'reproduced');
  const later = await tlsClaimCase(tlsRecheck({ observedAt: '2026-08-21T01:00:00.000Z' }), null);
  assert.deepEqual(await claimReport(later, true, secret), ['cannot_reproduce', 'incomplete_evidence']);
});

test('a TLS sniHost never restores an observation scope that the Lookup envelope does not establish', async () => {
  const pinned = tlsRecheck({});
  const matching = await tlsClaimCase(pinned, null);
  // One retained export. Only its availability domain varies; the TLS host always names the claimed host.
  const retained = (domain: string | null) => {
    const document = JSON.parse(new TextDecoder().decode(matching.original));
    document.analysis.availability.domain = domain;
    return { bytes: encoder.encode(JSON.stringify(document)), leaf: lookupTlsLeafObservation(document.analysis.availability, DOMAIN) };
  };
  const scope = (tls: ReturnType<typeof lookupTlsLeafObservation> | null) => [tls?.hostname, tls?.complete, tls?.fingerprintSha256];
  const report = async (bytes: Uint8Array) => claimReport(await tlsClaimCase(pinned, bytes), true, ['a'.repeat(64), 'other.test']);

  const control = retained(DOMAIN);
  assert.deepEqual(control.bytes, matching.original);
  assert.deepEqual(scope(control.leaf), [DOMAIN, true, 'a'.repeat(64)]);
  assert.deepEqual(await report(control.bytes), ['reproduced', 'values_match']);

  // An availability domain that contradicts the query is refused by the writer, and by the reader of a file that already holds one.
  const contradictory = retained('other.test');
  assert.throws(() => matching.evidenceFor(pinned, { domain: 'other.test' }), /observation hostname must match its submitted registration context/u);
  assert.deepEqual(await evidence(contradictory.bytes), { state: 'unrelated' });
  assert.deepEqual(scope(contradictory.leaf), [null, false, null]);
  assert.deepEqual(await report(contradictory.bytes), ['cannot_reproduce', 'evidence_unrelated']);

  // An unrecorded domain contradicts nothing, so both accept it, but it establishes no scope for the TLS host to restore.
  const unrecorded = retained(null);
  assert.deepEqual(unrecorded.bytes, matching.evidenceFor(pinned, { domain: null }));
  const read = await evidence(unrecorded.bytes);
  assert.equal(read.state, 'lookup_evidence');
  assert.deepEqual(read.state === 'lookup_evidence' && scope(read.tls ?? null), [null, false, null]);
  assert.deepEqual(scope(unrecorded.leaf), [null, false, null]);
  assert.deepEqual(await report(unrecorded.bytes), ['cannot_reproduce', 'different_host']);
});

test('a TLS claim must hold one leaf SHA-256, never a SHA-1 or a value from the wrong field', async () => {
  const fixture = await tlsClaimCase(tlsRecheck({}), null);
  const evidence = await readCaseClaimEvidence(fixture.original, fixture.attachment);
  const tls = (value: string) => reproduceCaseClaim(claimPin({ field: 'tls.certificate_sha256', label: 'TLS certificate SHA-256', value }), evidence);
  assert.equal(tls('A'.repeat(64)).reason, 'values_match', 'hex case is normalised');
  assert.equal(tls(Array.from({ length: 32 }, () => 'aa').join(':')).reason, 'values_match', 'a colon-separated digest is the same value');
  for (const value of ['a'.repeat(40), 'a'.repeat(63), `${'a'.repeat(64)} · ${'a'.repeat(64)}`, 'not a digest']) assert.equal(tls(value).reason, 'incomplete_claim', value);
  assert.equal(reproduceCaseClaim(claimPin({ field: 'tls.spki_sha256', value: 'b'.repeat(64) }), evidence).reason, 'unsupported_claim');
});

/** Add one more retained pin to a Case, as the checkpoint flow stores it. */
function withPin(record: Awaited<ReturnType<typeof claimCaseFixture>>['record'], pin: Record<string, unknown>) {
  const next = { ...record, evidencePins: appendCaseEvidencePin(record.evidencePins, {
    field: 'dns.mx', label: 'MX hosts', value: 'mx-backup.example · mx-intended.example', source: 'Recursive resolver',
    observationHostname: DOMAIN, observedAt: RECHECK_AT, collectionDepth: 'fast', completeness: 'complete', truncated: false, ...pin,
  } as Parameters<typeof appendCaseEvidencePin>[1], CLAIM_CASE_AT) };
  return { record: next, pin: next.evidencePins.at(-1)! };
}
const countingReader = (bytes: Uint8Array | null) => {
  const reader = Object.assign(async () => { reader.reads++; return bytes; }, { reads: 0 });
  return reader;
};
const failingReader = () => Object.assign(async (): Promise<Uint8Array | null> => { failing.reads++; throw new Error('read failed'); }, { reads: 0 });
const failing = { reads: 0 };

test('a claim that cannot be compared on its own is answered without reading the original, with the same result', async () => {
  const fixture = await claimCaseFixture();
  for (const [overrides, reason] of [[{ completeness: 'partial' }, 'incomplete_claim'], [{ truncated: true }, 'incomplete_claim'],
    [{ field: 'dns.caa' }, 'unsupported_claim'], [{ value: 'not a host list' }, 'incomplete_claim']] as const) {
    const { record, pin } = withPin(fixture.record, overrides);
    failing.reads = 0;
    const result = await reproduceSelectedCaseClaim([record], { pinId: pin.id, attachmentId: fixture.attachment.id }, failingReader());
    assert.equal(failing.reads, 0, JSON.stringify(overrides));
    // Identical to the result the same pin receives after a successful read, including its redacted report form.
    const afterRead = reproduceCaseClaim(pin, await evidence(fixture.original));
    assert.deepEqual(result, afterRead, JSON.stringify(overrides));
    assert.deepEqual(redactCaseClaimReproduction(result), redactCaseClaimReproduction(afterRead));
    assert.equal(result.reason, reason);
  }
  // An eligible claim still needs the read, and a read failure is never relabelled as a comparison outcome.
  failing.reads = 0;
  await assert.rejects(reproduceSelectedCaseClaim([fixture.record], { pinId: fixture.pin.id, attachmentId: fixture.attachment.id }, failingReader()), /read failed/u);
  assert.equal(failing.reads, 1);
});

test('explicit literal IDs and grouped checks use one package without echoing selectors or changing its exit', async () => {
  const fixture = await claimCaseFixture();
  const attachment = { ...fixture.attachment, id: '--config' };
  const pin = { ...fixture.pin, id: '--help' };
  const other = withPin({ ...fixture.record, attachments: [attachment], evidencePins: [pin] }, { value: 'other.example' });
  const bytes = await claimPackage({ ...fixture, attachment, pin, record: other.record,
    read: async () => [{ attachment, file: new Blob([new Uint8Array(fixture.original)]) }] });
  const one = ['--claim-pin=--help', '--claim-file=--config'];
  const baseline = await verifyCommand(bytes, ['--strict-exit', '--json']);
  const single = await verifyCommand(bytes, [...one, '--strict-exit', '--json']);
  assert.equal(single.code, baseline.code);
  assert.equal(JSON.parse(single.stdout).claimReproduction.state, 'reproduced');
  const args = ['--claim-pin', other.pin.id, ...one, '--strict-exit'];
  for (const output of [[], ['--json']]) {
    const result = await verifyCommand(bytes, [...args, ...output]);
    assert.equal(result.code, baseline.code);
    for (const id of [other.pin.id, '--config', '--help', 'other.example']) assert.ok(!result.stdout.includes(id));
    if (output.length) {
      const report = JSON.parse(result.stdout);
      assert.equal(report.state, JSON.parse(baseline.stdout).state);
      assert.equal(report.claimReproduction, undefined);
      assert.deepEqual(report.claimReproductions.map((item: { state: string }) => item.state), ['inconsistent', 'reproduced']);
    } else assert.match(result.stdout, /Claim 1 of 2[\s\S]*Claim 2 of 2/u);
  }
  for (const invalid of [[...one, '--claim-pin=--help'], ['--claim-pin', '--claim-file', 'missing'],
    [...one, ...Array.from({ length: 5 }, (_, i) => `--claim-pin=${i}`)]]) {
    assert.equal((await verifyCommand(bytes, invalid)).code, 2);
  }
});

test('a group of claims from one Case reads its one original at most once and keeps every outcome separate', async () => {
  const fixture = await claimCaseFixture();
  const partial = withPin(fixture.record, { completeness: 'partial' });
  const unsupported = withPin(partial.record, { field: 'dns.caa' });
  const differs = withPin(unsupported.record, { value: 'mx-other.example' });
  const otherHost = withPin(differs.record, { observationHostname: `mail.${DOMAIN}` });
  const record = otherHost.record;
  const ids = [fixture.pin.id, partial.pin.id, unsupported.pin.id, differs.pin.id, otherHost.pin.id];
  assert.equal(ids.length, MAX_CASE_CLAIM_GROUP);
  const reader = countingReader(fixture.original);
  const results = await reproduceCaseClaimGroup(record, ids, fixture.attachment.id, reader);
  assert.equal(reader.reads, 1);
  assert.deepEqual(results.map(result => [result.state, result.reason]), [
    ['reproduced', 'values_match'], ['cannot_reproduce', 'incomplete_claim'], ['cannot_reproduce', 'unsupported_claim'],
    ['inconsistent', 'values_differ'], ['cannot_reproduce', 'different_host'],
  ]);
  // Each result equals the single-claim result for the same selection.
  for (const [index, pinId] of ids.entries()) {
    assert.deepEqual(results[index], await reproduceSelectedCaseClaim([record], { pinId, attachmentId: fixture.attachment.id }, async () => fixture.original));
  }
  // A group with no comparable claim reads nothing, even with a failing reader.
  failing.reads = 0;
  const none = await reproduceCaseClaimGroup(record, [partial.pin.id, unsupported.pin.id], fixture.attachment.id, failingReader());
  assert.deepEqual([failing.reads, none.map(result => result.reason)], [0, ['incomplete_claim', 'unsupported_claim']]);
  // The group is bounded, needs distinct observations and never guesses one.
  for (const bad of [[], [...ids, partial.pin.id].slice(0, MAX_CASE_CLAIM_GROUP + 1), [fixture.pin.id, fixture.pin.id]]) {
    await assert.rejects(reproduceCaseClaimGroup(record, bad, fixture.attachment.id, countingReader(fixture.original)), RangeError);
  }
});

test('a claim group fails closed for omitted, unverified, oversized and unrelated originals, and a read failure is not an outcome', async () => {
  const fixture = await claimCaseFixture();
  const partial = withPin(fixture.record, { completeness: 'partial' });
  const ids = [fixture.pin.id, partial.pin.id];
  const omitted = countingReader(null);
  assert.deepEqual((await reproduceCaseClaimGroup(partial.record, ids, fixture.attachment.id, omitted)).map(result => result.reason), ['evidence_omitted', 'incomplete_claim']);
  assert.equal(omitted.reads, 1);
  const tampered = new Uint8Array(fixture.original); tampered[10] = tampered[10]! ^ 1;
  assert.deepEqual((await reproduceCaseClaimGroup(partial.record, ids, fixture.attachment.id, countingReader(tampered))).map(result => result.reason), ['evidence_unverified', 'incomplete_claim']);
  const unrelatedBytes = encoder.encode('not json');
  const unrelated = await claimCaseFixture({ original: unrelatedBytes });
  assert.deepEqual((await reproduceCaseClaimGroup(unrelated.record, [unrelated.pin.id], unrelated.attachment.id, countingReader(unrelatedBytes))).map(result => result.reason), ['evidence_unrelated']);
  const large = { ...partial.record, attachments: (partial.record.attachments ?? []).map(item => ({ ...item, byteLength: LOOKUP_EVIDENCE_REPLAY_MAX_BYTES + 1 })) };
  const oversize = countingReader(fixture.original);
  assert.deepEqual([(await reproduceCaseClaimGroup(large, ids, fixture.attachment.id, oversize)).map(result => result.reason), oversize.reads],
    [['evidence_too_large', 'incomplete_claim'], 0]);
  failing.reads = 0;
  await assert.rejects(reproduceCaseClaimGroup(partial.record, ids, fixture.attachment.id, failingReader()), /read failed/u);
  assert.equal(failing.reads, 1);
});

test('one read serves DNS and TLS claims with their own clocks, so an exact time mismatch stays separate', async () => {
  const TLS_AT = '2026-08-21T01:00:00.000Z';
  const tls = await tlsClaimCase(tlsRecheck({ observedAt: TLS_AT }), null, TLS_AT);
  assert.equal(tls.pin.observedAt, TLS_AT);
  const mx = withPin(tls.record, {});
  const wrongClock = withPin(mx.record, { field: 'tls.certificate_sha256', label: 'TLS leaf certificate SHA-256', value: 'a'.repeat(64), source: 'TLS handshake', observedAt: RECHECK_AT });
  const reader = countingReader(tls.original);
  const results = await reproduceCaseClaimGroup(wrongClock.record, [tls.pin.id, mx.pin.id, wrongClock.pin.id], tls.attachment.id, reader);
  assert.equal(reader.reads, 1);
  assert.deepEqual(results.map(result => [result.state, result.reason, result.claim?.observedAt]), [
    ['reproduced', 'values_match', TLS_AT], ['reproduced', 'values_match', RECHECK_AT], ['cannot_reproduce', 'different_time', RECHECK_AT],
  ]);
});
