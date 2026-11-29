import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { normalizeEvidenceCases, projectEvidenceEmail, readEvidenceCase, serializeEvidenceCases } from '../packages/cases/evidence-case.mts';
import { reviewMessageInput } from '../packages/investigation/message-intake.mts';
import { BROWSER_LOCAL_COLLECTIONS } from '../frontend/src/lib/browser-local-data-definitions.ts';
import { WORKSPACE_ARCHIVE_COLLECTIONS } from '../packages/contracts/browser-local-collection-manifest.mts';
import { normalizeCaseStore } from '../packages/cases/case-migration-model.mts';
import { localApplicationCollection } from '../packages/workspace/local-application-protocol.mts';
import { EVIDENCE_CASE_LIFECYCLE_FAMILY } from '../packages/contracts/evidence-case.mts';
import { prepareEvidenceCase } from '../frontend/src/lib/evidence-cases.ts';
import { regionSearchPng } from '../fixtures/region-search-example.mts';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/extracted-domain-lifecycle/evidence-case-v1.json', import.meta.url), 'utf8'));
const saved = normalizeEvidenceCases(fixture).records[0]!;
test('domainless Case has an exact versioned metadata round-trip independent of domain Cases and their backups', () => {
  // Previously initialised v1 stores check the exact serialised byte count.
  assert.equal(serializeEvidenceCases(fixture), JSON.stringify(fixture));
  assert.equal(EVIDENCE_CASE_LIFECYCLE_FAMILY.metadata?.serialisationProfiles[0]?.indentSpaces, 0);
  assert.equal(EVIDENCE_CASE_LIFECYCLE_FAMILY.metadata?.serialisationProfiles[0]?.terminalLf, false);
  const owner = BROWSER_LOCAL_COLLECTIONS.find(item => item.id === 'evidence_cases')!;
  assert.deepEqual(owner.binaryReferences!(fixture), [saved.screenshot]);
  assert.ok(!WORKSPACE_ARCHIVE_COLLECTIONS.some(([,id]) => String(id) === owner.id));
  assert.throws(() => localApplicationCollection(owner.id), /Workspace collection/u);
  for (const bad of [{ ...fixture, version: 2 }, { ...fixture, records: [saved, saved] },
    { ...fixture, records: [{ ...saved, domain: null }] }, { ...fixture, records: [{ ...saved, screenshot: { ...saved.screenshot, filename:'private.png' } }] }]) {
    assert.throws(() => normalizeEvidenceCases(bad));
  }
  assert.throws(() => normalizeCaseStore(fixture), /not part of the supported compatibility boundary/u);
  const max = { ...saved, screenshot: { ...saved.screenshot, byteLength: 64 * 1024 * 1024 } };
  const second = { ...max, id: '00000000-0000-4000-8000-000000000002' };
  assert.equal(normalizeEvidenceCases({ ...fixture, records: [max, second] }).records.length, 2);
  assert.throws(() => normalizeEvidenceCases({ ...fixture, records: [max, { ...second, screenshot: { digestSha256:'sha256:' + '1'.repeat(64), byteLength:1 } }] }), /64-MiB/u);
});

test('preparing a screenshot-led Case identifies its exact selected bytes, not a caption or filename', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse(saved.createdAt) });
  const bytes = Uint8Array.from(regionSearchPng(64, 48));
  const file = new File([bytes], 'private-fixture.png', { type: 'image/png' });
  const record = await prepareEvidenceCase('  Initial investigation  ', file);
  assert.equal(record.title, 'Initial investigation');
  assert.equal(record.createdAt, saved.createdAt);
  assert.deepEqual(record.screenshot, { digestSha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}`, byteLength: bytes.length });
  assert.doesNotMatch(JSON.stringify(record), /private-fixture\.png/u);
  await assert.rejects(prepareEvidenceCase('Wrong format', new Blob(['not raster data'], { type: 'image/png' })), TypeError);
});
test('repeated hostname claims retain their own MIME part, role and digest without private URL or address text', async () => {
  const email = ['From: First <private-sender@outer.example>', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=part', '',
    '--part','Content-Type: text/plain','','https://lead.example./secret?key=private https://127.0.0.1/',
    '--part','Content-Type: message/rfc822','Content-Disposition: attachment','','From: Nested <private-sender@nested.example>',
    'Content-Type: text/plain','','https://lead.example/secret?key=private','--part--',''].join('\r\n');
  const { report } = await reviewMessageInput(new TextEncoder().encode(email),'email',saved.createdAt);
  const review = projectEvidenceEmail(report);
  const repeated = review.leads.filter(item => item.hostname === 'lead.example');
  assert.deepEqual(repeated.map(item => item.part), [1,2]); assert.notEqual(repeated[0]!.partDigestSha256,repeated[1]!.partDigestSha256);
  assert.deepEqual(review.leads.filter(item => item.role === 'from').map(item => item.hostname), ['outer.example','nested.example']);
  const kept = readEvidenceCase({ ...saved, messages: [{ ...review, leads: [repeated[1]] }] });
  assert.equal(kept.messages[0]!.leads.length, 1);
  assert.doesNotMatch(JSON.stringify(kept), /private|secret|outer\.example|nested\.example|https:/u);
  assert.throws(() => readEvidenceCase({ ...saved, messages: [review, review] }));
  assert.throws(() => readEvidenceCase({ ...saved, messages: [{ ...review, leads: [{ ...repeated[0], partDigestSha256: repeated[1]!.partDigestSha256 }] }] }));
  const ambiguous = projectEvidenceEmail({ ...report, messageParts: [...report.messageParts,
    { ...report.messageParts[1]!, digestSha256: report.source.digestSha256 }] });
  assert.equal(ambiguous.coverage, 'partial');
  assert.ok(ambiguous.leads.some(lead => lead.part === 1));
  assert.ok(ambiguous.leads.every(lead => lead.part !== 2));
});
