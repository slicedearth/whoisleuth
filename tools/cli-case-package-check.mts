import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBoundedRegularFile } from '../lib/bounded-file.mts';
import { CASE_SCHEMA_VERSION, MAX_EDITABLE_CASE_OUTPUT_BYTES } from '../packages/contracts/case-portability.mts';
import { MAX_DOMAIN_CONTROL_MANIFEST_BYTES } from '../packages/contracts/domain-control-manifest.mts';

import type { RunInstalledCli } from './installed-cli-check.mts';

/** Exercise the installed command against ordinary private files, not source imports. */
export async function checkInstalledCaseFiles(temporaryRoot: string, run: RunInstalledCli): Promise<void> {
  const file = join(temporaryRoot, 'working-cases.json');
  const inputFile = join(temporaryRoot, 'case-operation.json');
  const bytes = () => readBoundedRegularFile(file, { maximumBytes: MAX_EDITABLE_CASE_OUTPUT_BYTES, label: 'Installed Case output' });
  const create = await run(['case', 'open', '--domain', 'example.test', '--title', 'Selected observation review', '--output', file], 'offline Case creation');
  if (create !== '') throw new TypeError('Installed Case file creation emitted a second copy to stdout.');
  const opened = JSON.parse((await bytes()).toString('utf8'));
  const id = opened.cases?.[0]?.id;
  if (opened.version !== CASE_SCHEMA_VERSION || opened.cases?.length !== 1 || typeof id !== 'string' || !id) {
    throw new TypeError('Installed Case creation did not produce one current identified Case.');
  }
  const note = 'Selected source still needs review.';
  const mutate = async (operation: string, options: readonly string[]) => {
    const output = await run(['case', operation, file, ...options, '--output', file, '--force'], `offline Case ${operation}`);
    if (output !== '') throw new TypeError('Installed Case mutation emitted a second copy to stdout.');
  };
  await mutate('note', ['--case-id', id, '--text', note]);
  await writeFile(inputFile, JSON.stringify({ label: 'Supplied observation', value: 'A form was retained.', source: 'Supplied capture',
    observedAt: '2026-09-01T12:00:00.000Z', completeness: 'complete', sourceState: 'complete' }), { flag: 'wx', mode: 0o600 });
  await mutate('pin', ['--input', inputFile]);
  const pinId = JSON.parse((await bytes()).toString('utf8')).cases?.[0]?.evidencePins?.[0]?.id;
  await writeFile(inputFile, JSON.stringify({ disposition: 'suspicious', reviewReasonCode: 'other_reviewed', summary: 'Review the selected form',
    rationale: 'The observation needs corroboration.', evidence: [{ pinId, stance: 'supports' }] }));
  await mutate('assess', ['--input', inputFile]);
  await writeFile(inputFile, JSON.stringify({ state: 'unavailable', observedAt: '2026-09-02T12:00:00.000Z', completeness: 'partial',
    source: 'Supplied capture', comparisonSummary: 'The later capture could not complete.' }));
  await mutate('recheck', ['--input', inputFile]);
  const original = await bytes();
  const shown = await run(['case', 'show', file, '--json'], 'offline Case JSON review');
  const record = JSON.parse(shown).cases?.[0];
  if (record?.id !== id || record.notes?.[0]?.body !== note || record.evidencePins?.length !== 2
    || record.decisions?.[0]?.evidencePinIds?.[0] !== pinId || record.observedEffects?.reviews?.[0]?.state !== 'unavailable'
    || record.observedEffects?.reviews?.[0]?.completeness !== 'partial' || record.observedEffects?.reviews?.[0]?.sourceClass !== 'analyst'
    || record.actions?.length !== 0 || record.disposition !== 'suspicious') {
    throw new TypeError('Installed Case journey lost retained evidence or changed its authority.');
  }
  const terminal = await run(['case', 'show', file, '--no-color'], 'offline Case terminal review');
  if (!terminal.includes(note) || !terminal.includes(`sha256:${createHash('sha256').update(original).digest('hex')}`)) {
    throw new TypeError('Installed Case review omitted the note or exact file digest.');
  }
  await run(['case', 'note', file, '--text', 'Refuse a stale review', '--expect-file-digest', `sha256:${'0'.repeat(64)}`,
    '--output', file, '--force'], 'offline Case stale-file refusal', 2, /reviewed file digest/u);
  await writeFile(inputFile, JSON.stringify({ label: 'New pin', value: 'Observation', unexpected: true }));
  await run(['case', 'pin', file, '--input', inputFile, '--output', file, '--force'], 'offline Case lossy-input refusal', 2, /Pin field unexpected/u);
  if (!(await bytes()).equals(original)) throw new TypeError('Installed Case refusal modified its source.');
  await writeFile(inputFile, JSON.stringify(opened));
  const comparison = JSON.parse(await run(['case', 'compare', inputFile, '--input', file, '--json'], 'offline Case comparison'));
  const changes = comparison.groups?.find((group: { group: string }) => group.group === 'evidence')?.rows;
  if (comparison.valuesIncluded !== false || !changes?.some((row: { field: string; state: string }) => row.field === 'notes' && row.state === 'comparison_only')
    || JSON.stringify(comparison).includes(note)) {
    throw new TypeError('Installed Case comparison did not report the added note without revealing its text.');
  }
  await run(['case', 'compare', inputFile, '--input', file, '--browse'], 'offline Case browser non-terminal refusal', 2, /interactive terminal input and output/u);
  const verifiedCase = JSON.parse(await run(['verify-artifact', file, '--json', '--strict-exit'], 'offline ordinary Case verification'));
  if (verifiedCase.artifact?.kind !== 'case_export' || verifiedCase.state !== 'structure_valid' || verifiedCase.checks?.contentIntegrity !== 'not_checked') {
    throw new TypeError('Installed ordinary Case verification confused structure and byte integrity.');
  }
  const handoff = join(temporaryRoot, 'handoff-case.json'), originalFile = join(temporaryRoot, 'handoff-original.bin');
  const packageFile = join(temporaryRoot, 'case-handoff.wlep'), partialFile = join(temporaryRoot, 'case-without-original.zip');
  const passphraseFile = join(temporaryRoot, 'case-handoff-passphrase.txt');
  const body = Buffer.from('Selected original file bytes.');
  const exported = JSON.parse(original.toString('utf8'));
  exported.cases[0].attachments = [{ id: 'handoff-original', fileName: 'original.bin', mediaType: 'application/octet-stream', source: 'Supplied file', observedAt: null,
    retainedAt: '2026-09-13T00:00:00.000Z', digestSha256: `sha256:${createHash('sha256').update(body).digest('hex')}`, byteLength: body.length }];
  await writeFile(handoff, JSON.stringify(exported), { flag: 'wx', mode: 0o600 });
  await writeFile(originalFile, body, { flag: 'wx', mode: 0o600 });
  await writeFile(passphraseFile, 'Installed handoff fixture phrase', { flag: 'wx', mode: 0o600 });
  await run(['manifest', handoff, originalFile, '--workflow', 'Case review', '--package', '--output', packageFile, '--passphrase-file', passphraseFile], 'offline encrypted Case handoff creation');
  const complete = JSON.parse(await run(['verify-artifact', '--package', packageFile, '--passphrase-file', passphraseFile, '--json', '--strict-exit'], 'offline encrypted Case handoff verification'));
  if (complete.state !== 'verified' || complete.checks?.authenticatedEncryption !== 'verified' || complete.package?.caseFiles?.length !== 1
    || complete.package.caseFiles[0].references !== 1 || complete.package.caseFiles[0].matched !== 1 || complete.package.caseFiles[0].missing !== 0) {
    throw new TypeError('Installed encrypted Case handoff verification did not match its original bytes.');
  }
  await run(['manifest', handoff, '--workflow', 'Case review', '--package', '--output', partialFile], 'offline partial Case handoff creation');
  const incomplete = JSON.parse(await run(['verify-artifact', '--package', partialFile, '--json', '--strict-exit'], 'offline missing Case original refusal', 4));
  if (incomplete.state !== 'partial' || incomplete.checks?.contentIntegrity !== 'verified' || incomplete.package?.caseFiles?.[0]?.missing !== 1) {
    throw new TypeError('Installed package verification treated a missing Case original as complete.');
  }

  const response = join(temporaryRoot, 'saved-response.json'), sentPackage = join(temporaryRoot, 'sent-response.wlep');
  const fixture = await readBoundedRegularFile(fileURLToPath(new URL('../test/fixtures/case-lifecycle/case-response-packet-v14.json', import.meta.url)), {
    maximumBytes: MAX_DOMAIN_CONTROL_MANIFEST_BYTES, minimumBytes: 1, label: 'Synthetic response packet fixture',
  });
  await writeFile(response, fixture, { flag: 'wx', mode: 0o600 });
  await run(['manifest', originalFile, response, '--workflow', 'Response review', '--package', '--output', sentPackage,
    '--passphrase-file', passphraseFile], 'offline packaged response preparation');
  const sent = JSON.parse(fixture.toString('utf8'));
  const receiptDigest = sent.integrity.digestSha256;
  const packaged = JSON.parse(await run(['case', 'compare', sentPackage, '--input', response, '--manifest-entry', 'artifact-2',
    '--receipt-digest', receiptDigest, '--passphrase-file', passphraseFile, '--json'], 'offline packaged delivery comparison'));
  if (packaged.receipt?.state !== 'matched' || packaged.baseline?.fileDigest !== `sha256:${createHash('sha256').update(fixture).digest('hex')}`
    || packaged.groups?.some((group: { rows: unknown[] }) => group.rows.length) || packaged.valuesIncluded !== false) {
    throw new TypeError('Installed packaged delivery comparison lost the exact packet entry or removed its disclosure boundary.');
  }
  const compared = JSON.parse(await run(['case', 'compare', response, '--receipt-digest', receiptDigest,
    '--input', sentPackage, '--comparison-manifest-entry', 'artifact-2', '--comparison-passphrase-file', passphraseFile,
    '--comparison-receipt-digest', receiptDigest, '--json'], 'offline comparison package receipt binding'));
  if (compared.receipt?.state !== 'matched' || compared.comparisonReceipt?.state !== 'matched'
    || compared.comparison?.fileDigest !== packaged.baseline.fileDigest || compared.valuesIncluded !== false) {
    throw new TypeError('Installed comparison did not verify the selected second package entry against its receipt.');
  }
}
