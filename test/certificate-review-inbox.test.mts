import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { buildCertificateReviewInbox } from '../frontend/src/lib/analysis/certificate-review-inbox.ts';
import { buildAnalystReviewInbox } from '../frontend/src/lib/analysis/analyst-review-inbox.ts';
import { normalizeBrandProfile } from '../frontend/src/lib/analysis/brand-profile-model.ts';
import { createCase, serializeCaseStore, MAX_CASE_STORE_BYTES } from '../frontend/src/lib/analysis/case-model.ts';
import { requiredValue } from './value-assertions.mts';
import { LOOKUP_EVIDENCE_SCHEMA_VERSION } from '../lib/evidence-export.mts';
import {
  analystReviewLifecycle,
  analystReviewMaterialFingerprint,
  emptyAnalystReviewStateStore,
  setAnalystReviewDecision,
} from '../frontend/src/lib/analysis/analyst-review-state.ts';
import { buildLookupCheckpointFacts, checkpointPinInputs } from '../frontend/src/lib/analysis/case-evidence-checkpoint.ts';
import { appendCaseEvidencePins } from '../packages/cases/case-response-model.mts';
import { normalizeCaseStore } from '../packages/cases/case-migration-model.mts';
import { CASE_SCHEMA_VERSION, PUBLISHED_V2_3_CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { LOOKUP_EVIDENCE_SCHEMA, PUBLISHED_V2_LOOKUP_EVIDENCE_SCHEMA_VERSION } from '../packages/contracts/lookup-evidence.mts';

const NOW = '2026-08-23T00:00:00.000Z';
const CERTIFICATE_DIGEST = 'a'.repeat(64);
const EVENT_ID = 'b'.repeat(64);
const SPKI_DIGEST = 'c'.repeat(64);

function profile() {
  return requiredValue(normalizeBrandProfile({
    id: 'certificate-profile',
    name: 'Certificate profile',
    officialDomains: ['certificate-review.example'],
    desiredPostureBaselines: [{
      domain: 'certificate-review.example',
      caa: ['0 issue fixture-ca.example'],
      tlsIssuer: 'Fixture issuer',
      tlsSanPatterns: ['certificate-review.example'],
      tlsSpkiSha256: SPKI_DIGEST,
      updatedAt: NOW,
    }],
    createdAt: NOW,
    updatedAt: NOW,
  }));
}

function certificateCase(
  issuer = 'Fixture issuer',
  notAfter = '2026-12-01T00:00:00.000Z',
  options: Readonly<{ digest?: string; eventId?: string; observedAt?: string }> = {},
) {
  const digest = options.digest ?? CERTIFICATE_DIGEST;
  const eventId = options.eventId ?? EVENT_ID;
  const observedAt = options.observedAt ?? NOW;
  return createCase({
    domain: 'certificate-review.example',
    source: 'import',
    evidencePin: {
      label: 'Retained certificate publication',
      value: digest,
      field: 'certificateSha256',
      category: 'certificate',
      source: 'Certificate publication import',
      sourceSchema: { collection: 'external_observations', schema: 'whoisleuth.certificate-observation-rows', version: 1 },
      observedAt,
      completeness: 'complete',
      limitations: [],
      certificateObservation: {
        eventId,
        logId: 'fixture-log',
        certificateSha256: digest,
        issuer,
        notAfter,
        dnsNameCount: 1,
        namesComplete: true,
      },
    },
  }, NOW);
}

function retainedFact(field: string, value: string) {
  return createCase({
    domain: 'certificate-review.example',
    source: 'lookup',
    evidencePin: {
      label: field,
      value,
      field,
      category: field.includes('caa') ? 'dns' : 'tls',
      source: 'Retained Deep lookup fact',
      sourceSchema: { collection: 'lookup', schema: 'whoisleuth.lookup-evidence', version: LOOKUP_EVIDENCE_SCHEMA_VERSION },
      observationHostname: 'certificate-review.example',
      observedAt: NOW,
      completeness: 'complete',
      limitations: [],
    },
  }, NOW);
}

describe('central retained certificate review inbox', () => {
  test('does not borrow a baseline edit time when live evidence is missing', () => {
    const inbox = buildCertificateReviewInbox([profile()], [], { now: NOW });
    assert.ok(inbox.findings.length > 0);
    assert.ok(inbox.findings.every((entry) => entry.observedAt === '' && entry.item.age === 'unknown'));
  });

  test('retains equal-time live facts as an order-invariant review instead of choosing a value', () => {
    const first = { ...retainedFact('tls.issuer', 'Fixture issuer'), id: 'issuer-one' };
    const second = { ...retainedFact('tls.issuer', 'Different issuer'), id: 'issuer-two' };
    const single = buildCertificateReviewInbox([profile()], [first], { now: NOW }).findings.find((entry) => entry.label.startsWith('Expected live TLS issuer'))!;
    const select = (records: typeof first[]) => buildCertificateReviewInbox([profile()], records, { now: NOW }).findings.find((entry) => entry.label.startsWith('Review retained TLS issuer'))!;
    const ambiguous = select([first, second]);
    assert.equal(ambiguous.state, 'partial');
    assert.equal(ambiguous.kind, 'ambiguous_observation');
    assert.equal(ambiguous.item.completeness, 'inconclusive');
    assert.equal(ambiguous.item.caseId, null);
    assert.match(ambiguous.detail, /2 retained facts in 2 Cases/u);
    assert.deepEqual(select([second, first]), ambiguous);
    assert.equal(ambiguous.item.subjectKey, single.item.subjectKey);
    assert.notEqual(ambiguous.item.materialFingerprint, single.item.materialFingerprint);
    const older = { ...second, evidencePins: second.evidencePins.map((pin) => ({ ...pin, observedAt: '2026-08-22T00:00:00.000Z' })) };
    assert.equal(buildCertificateReviewInbox([profile()], [first, older], { now: NOW }).findings.find((entry) => entry.label.startsWith('Expected live TLS issuer'))?.item.caseId, first.id);
  });

  test('retains uncertainty for undated, future, unusable and source-incomplete field evidence', () => {
    const first = retainedFact('tls.issuer', 'Fixture issuer');
    for (const observedAt of ['', '2026-02-30T00:00:00Z', '2026-08-24T00:00:00Z']) {
      const record = { ...first, evidencePins: first.evidencePins.map((pin) => ({ ...pin, observedAt })) };
      const result = buildCertificateReviewInbox([profile()], [record], { now: NOW });
      const issuer = result.findings.find((entry) => entry.label.startsWith('Review retained TLS issuer'))!;
      assert.equal(issuer.state, 'partial');
      assert.equal(issuer.item.age, 'unknown');
      assert.ok(!result.findings.some((entry) => entry.label.startsWith('Expected live TLS issuer')));
    }
    const expiry = retainedFact('tls.valid_to', '2026-08-22T00:00:00Z');
    const malformed = { ...expiry, id: 'malformed-expiry', evidencePins: expiry.evidencePins.map((pin) => ({ ...pin, value: '2026-02-30T00:00:00Z', observedAt: '2026-08-23T00:00:00Z' })) };
    const older = { ...expiry, evidencePins: expiry.evidencePins.map((pin) => ({ ...pin, observedAt: '2026-08-22T00:00:00Z' })) };
    const invalid = buildCertificateReviewInbox([profile()], [older, malformed], { now: NOW });
    assert.ok(!invalid.findings.some((entry) => entry.kind === 'expired_acknowledgement'));
    assert.ok(invalid.findings.some((entry) => /unusable value/u.test(entry.detail) && entry.notAfter === null));
    for (const [field, value] of [['tls.issuer', 'Fixture issuer'], ['tls.san_dns_names', 'certificate-review.example'], ['tls.spki_sha256', SPKI_DIGEST], ['dns.caa', '0 issue fixture-ca.example']] as const) {
      const record = retainedFact(field, value);
      record.evidencePins[0]!.sourceState = 'inconclusive';
      const result = buildCertificateReviewInbox([profile()], [record], { now: NOW });
      const incomplete = result.findings.find((entry) => entry.kind === 'incomplete_observation');
      assert.ok(incomplete);
      assert.equal(incomplete.state, 'partial');
      assert.doesNotMatch(incomplete.label, /Expected|Unexpected/u);
    }
  });

  test('does not infer renewals between equal-time or undated publication events', () => {
    const first = certificateCase();
    const second = certificateCase('Fixture issuer', '2026-12-01T00:00:00Z', { digest: 'd'.repeat(64), eventId: 'e'.repeat(64) });
    for (const records of [[first, second], [second, first], [{ ...first, evidencePins: first.evidencePins.map((pin) => ({ ...pin, observedAt: '' })) }, second]]) {
      const result = buildCertificateReviewInbox([profile()], records, { now: NOW });
      const publications = result.findings.filter((entry) => entry.evidenceClass === 'certificate_transparency');
      assert.equal(publications.length, 2);
      assert.ok(publications.every((entry) => entry.kind !== 'renewal' && entry.kind !== 'expected_renewal'));
      assert.ok(publications.some((entry) => entry.limitations.some((limitation) => /do not establish a certificate renewal sequence/u.test(limitation))));
    }
    const future = certificateCase('Fixture issuer', '2026-12-01T00:00:00Z', { observedAt: '2026-08-24T00:00:00Z' });
    const publication = buildCertificateReviewInbox([profile()], [future], { now: NOW }).findings.find((entry) => entry.evidenceClass === 'certificate_transparency')!;
    assert.equal(publication.item.age, 'unknown');
    assert.equal(publication.kind, 'incomplete_observation');
    assert.equal(publication.state, 'partial');
  });

  test('uses protocol-owned CAA comparison without folding case-sensitive payloads', () => {
    const configured = profile();
    configured.desiredPostureBaselines[0]!.caa = ['0 iodef https://report.example/CaseSensitive'];
    const different = buildCertificateReviewInbox([configured], [retainedFact('dns.caa', '0 iodef https://report.example/casesensitive')], { now: NOW });
    assert.equal(different.findings.find((entry) => entry.evidenceClass === 'caa')?.state, 'review');
    const matching = buildCertificateReviewInbox([configured], [retainedFact('dns.caa', '0 IODEF "https://REPORT.EXAMPLE/CaseSensitive"')], { now: NOW });
    assert.equal(matching.findings.find((entry) => entry.evidenceClass === 'caa')?.state, 'expected');
    const malformed = buildCertificateReviewInbox([configured], [retainedFact('dns.caa', 'arbitrary retained text')], { now: NOW });
    assert.equal(malformed.findings.find((entry) => entry.evidenceClass === 'caa')?.kind, 'ambiguous_observation');
  });

  test('fingerprints more than 2,000 ambiguous pins without dropping admitted candidates', () => {
    const template = retainedFact('tls.issuer', 'Fixture issuer');
    const records = Array.from({ length: 51 }, (_, index) => ({
      ...template, id: `cohort-case-${index}`,
      evidencePins: Array.from({ length: 40 }, (_, pinIndex) => ({ ...template.evidencePins[0]!, id: `cohort-pin-${index}-${pinIndex}` })),
    }));
    assert.ok(Buffer.byteLength(serializeCaseStore(records)) < MAX_CASE_STORE_BYTES);
    const selected = (input: typeof records) => buildCertificateReviewInbox([profile()], input, { now: NOW }).findings.find((entry) => entry.kind === 'ambiguous_observation')!;
    const first = selected(records);
    assert.match(first.detail, /2040 retained facts in 51 Cases/u);
    assert.deepEqual(selected([...records].reverse()), first);
    records[50]!.evidencePins[39]!.value = 'Changed retained issuer';
    assert.notEqual(selected(records).item.materialFingerprint, first.item.materialFingerprint);
  });
  test('keeps missing live TLS, CAA, and SPKI evidence explicitly unavailable', () => {
    const inbox = buildCertificateReviewInbox([profile()], [], { now: NOW });
    assert.equal(inbox.profileCount, 1);
    assert.equal(inbox.domainCount, 1);
    assert.ok(inbox.findings.some((finding) => finding.evidenceClass === 'live_tls' && finding.state === 'unavailable'));
    assert.ok(inbox.findings.some((finding) => finding.evidenceClass === 'caa' && finding.state === 'unavailable'));
    assert.ok(inbox.findings.some((finding) => finding.evidenceClass === 'spki' && finding.state === 'unavailable'));
    assert.ok(inbox.findings.every((finding) => finding.item.completeness !== 'complete'));
  });

  test('separates historical publication, certificate digest, SPKI, and CAA context', () => {
    const inbox = buildCertificateReviewInbox([profile()], [
      certificateCase(),
      retainedFact('tls.issuer', 'Fixture issuer'),
      retainedFact('tls.san_dns_names', 'certificate-review.example'),
      retainedFact('tls.certificate_sha256', CERTIFICATE_DIGEST),
      retainedFact('tls.spkiSha256', SPKI_DIGEST),
      retainedFact('dns.caa', '0 issue fixture-ca.example'),
    ], { now: NOW });
    const publication = requiredValue(inbox.findings.find((finding) => finding.evidenceClass === 'certificate_transparency'));
    assert.equal(publication.kind, 'expected_observation');
    assert.equal(publication.state, 'expected');
    assert.equal(publication.certificateSha256, CERTIFICATE_DIGEST);
    assert.equal(publication.spkiSha256, null);
    assert.match(publication.limitations.join(' '), /not proof of live deployment/iu);
    assert.ok(inbox.findings.some((finding) => finding.evidenceClass === 'live_tls' && finding.state === 'expected'));
    const digest = requiredValue(inbox.findings.find((finding) => finding.evidenceClass === 'certificate_digest'));
    assert.equal(digest.kind, 'retained_certificate_digest');
    assert.equal(digest.certificateSha256, CERTIFICATE_DIGEST);
    assert.equal(digest.spkiSha256, null);
    assert.equal(inbox.findings.find((finding) => finding.evidenceClass === 'spki')?.kind, 'expected_observation');
    assert.equal(inbox.findings.find((finding) => finding.evidenceClass === 'spki')?.state, 'expected');
    assert.equal(inbox.findings.find((finding) => finding.evidenceClass === 'caa')?.kind, 'expected_observation');
    assert.equal(inbox.findings.find((finding) => finding.evidenceClass === 'caa')?.state, 'expected');
  });

  test('keeps routine expected observations informational until an explicit review becomes due', () => {
    const records = [certificateCase()];
    const initial = buildCertificateReviewInbox([profile()], records, { now: NOW });
    const expected = requiredValue(initial.findings.find((finding) => (
      finding.evidenceClass === 'certificate_transparency' && finding.state === 'expected'
    )));
    assert.equal(initial.reviewItems.some((item) => item.subjectKey === expected.item.subjectKey), false);

    const currentDecision = setAnalystReviewDecision(emptyAnalystReviewStateStore(), expected.item, {
      disposition: 'expected',
      rationale: 'The exact retained publication matches the reviewed posture.',
      reviewedAt: '2026-08-22T00:00:00.000Z',
      expiresAt: '2026-08-24T00:00:00.000Z',
    });
    const current = buildCertificateReviewInbox([profile()], records, { now: NOW, reviewState: currentDecision });
    assert.equal(current.reviewItems.some((item) => item.subjectKey === expected.item.subjectKey), false);
    assert.ok(current.reviewAdmission.currentSubjectKeys?.includes(expected.item.subjectKey));
    const unified = buildAnalystReviewInbox({
      reviewState: currentDecision,
      projectedItems: current.reviewItems,
      projectedAdmissions: [current.reviewAdmission],
    }, NOW);
    assert.equal(unified.items.some((item) => item.subjectKey === expected.item.subjectKey), false);
    assert.equal(unified.items.some((item) => item.kind === 'orphaned_state'), false);

    const dueDecision = setAnalystReviewDecision(emptyAnalystReviewStateStore(), expected.item, {
      disposition: 'expected',
      rationale: 'The exact retained publication was expected only through the reviewed window.',
      reviewedAt: '2026-08-21T00:00:00.000Z',
      expiresAt: '2026-08-22T00:00:00.000Z',
    });
    const due = buildCertificateReviewInbox([profile()], records, { now: NOW, reviewState: dueDecision });
    assert.ok(due.reviewItems.some((item) => item.subjectKey === expected.item.subjectKey));
  });

  test('keeps live TLS, CT publication, certificate digest, and SPKI comparisons independent', () => {
    const inbox = buildCertificateReviewInbox([profile()], [
      certificateCase('Different CT issuer'),
      retainedFact('tls.issuer', 'Fixture issuer'),
      retainedFact('tls.san_dns_names', 'certificate-review.example · unexpected.example'),
      retainedFact('tls.certificate_sha256', 'd'.repeat(64)),
      retainedFact('tls.spkiSha256', SPKI_DIGEST),
    ], { now: NOW });
    assert.equal(inbox.findings.find((finding) => finding.evidenceClass === 'certificate_transparency')?.state, 'review');
    assert.ok(inbox.findings.some((finding) => finding.evidenceClass === 'live_tls' && finding.kind === 'expected_observation'));
    assert.ok(inbox.findings.some((finding) => finding.evidenceClass === 'live_tls' && finding.kind === 'unexpected_san'));
    assert.equal(inbox.findings.find((finding) => finding.evidenceClass === 'certificate_digest')?.certificateSha256, 'd'.repeat(64));
    assert.equal(inbox.findings.find((finding) => finding.evidenceClass === 'spki')?.spkiSha256, SPKI_DIGEST);
  });

  test('projects issuer differences and expiry without making an issuance claim', () => {
    const issuerInbox = buildCertificateReviewInbox([profile()], [certificateCase('Different issuer')], { now: NOW });
    const issuer = requiredValue(issuerInbox.findings.find((finding) => finding.evidenceClass === 'certificate_transparency'));
    assert.equal(issuer.kind, 'unexpected_issuer');
    assert.equal(issuer.state, 'review');

    const expiredInbox = buildCertificateReviewInbox([profile()], [certificateCase('Fixture issuer', '2026-08-22T00:00:00.000Z')], { now: NOW });
    const expired = requiredValue(expiredInbox.findings.find((finding) => finding.kind === 'expired_acknowledgement'));
    assert.equal(expired.state, 'expired');
    assert.equal(expired.item.dueAt, '2026-08-22T00:00:00.000Z');
    assert.match(expired.detail, /lifecycle/iu);
  });

  test('keeps an unconfigured CT publication as historical context without deployment confirmation', () => {
    const historicalProfile = requiredValue(normalizeBrandProfile({
      id: 'historical-certificate-profile',
      name: 'Historical certificate profile',
      officialDomains: ['certificate-review.example'],
      desiredPostureBaselines: [{
        domain: 'certificate-review.example',
        updatedAt: NOW,
      }],
      createdAt: NOW,
      updatedAt: NOW,
    }));
    const inbox = buildCertificateReviewInbox([historicalProfile], [certificateCase()], { now: NOW });
    const historical = requiredValue(inbox.findings.find((finding) => finding.evidenceClass === 'certificate_transparency'));
    assert.equal(historical.kind, 'historical_ct_no_deployment');
    assert.equal(historical.state, 'review');
    assert.match(historical.detail, /without live deployment confirmation/iu);
  });

  test('keeps an unreviewed certificate renewal open until an analyst records an expectation', () => {
    const inbox = buildCertificateReviewInbox([profile()], [
      certificateCase('Fixture issuer', '2026-12-01T00:00:00.000Z', {
        observedAt: '2026-08-21T00:00:00.000Z',
      }),
      certificateCase('Fixture issuer', '2026-12-01T00:00:00.000Z', {
        digest: 'd'.repeat(64),
        eventId: 'e'.repeat(64),
        observedAt: '2026-08-22T00:00:00.000Z',
      }),
    ], { now: NOW });
    const renewal = requiredValue(inbox.findings.find((finding) => finding.kind === 'renewal'));
    assert.equal(renewal.state, 'review');
    assert.match(renewal.detail, /before treating it as an expected renewal/iu);
  });

  test('recognises a matching renewal inside a reviewed change window without overriding posture differences', () => {
    const reviewedProfile = requiredValue(normalizeBrandProfile({
      ...profile(),
      desiredPostureBaselines: [{
        ...profile().desiredPostureBaselines[0],
        approvedChangeWindows: [{
          startsAt: '2026-08-21T12:00:00.000Z',
          endsAt: '2026-08-22T12:00:00.000Z',
          summary: 'Reviewed certificate rotation',
        }],
      }],
    }));
    const expected = buildCertificateReviewInbox([reviewedProfile], [
      certificateCase('Fixture issuer', '2026-12-01T00:00:00.000Z', {
        observedAt: '2026-08-21T00:00:00.000Z',
      }),
      certificateCase('Fixture issuer', '2026-12-01T00:00:00.000Z', {
        digest: 'd'.repeat(64),
        eventId: 'e'.repeat(64),
        observedAt: '2026-08-22T00:00:00.000Z',
      }),
    ], { now: NOW });
    const expectedRenewal = requiredValue(expected.findings.find((finding) => finding.kind === 'expected_renewal'));
    assert.equal(expectedRenewal.state, 'expected');
    assert.equal(expected.reviewItems.some((item) => item.subjectKey === expectedRenewal.item.subjectKey), false);

    const changedIssuer = buildCertificateReviewInbox([reviewedProfile], [
      certificateCase('Fixture issuer', '2026-12-01T00:00:00.000Z', {
        observedAt: '2026-08-21T00:00:00.000Z',
      }),
      certificateCase('Different issuer', '2026-12-01T00:00:00.000Z', {
        digest: 'd'.repeat(64),
        eventId: 'e'.repeat(64),
        observedAt: '2026-08-22T00:00:00.000Z',
      }),
    ], { now: NOW });
    assert.ok(changedIssuer.findings.some((finding) => finding.kind === 'unexpected_issuer' && finding.state === 'review'));
  });

  test('uses a stable subject key while material retained evidence changes', () => {
    const first = buildCertificateReviewInbox([profile()], [certificateCase('Different issuer')], { now: NOW });
    const second = buildCertificateReviewInbox([profile()], [certificateCase('Another issuer')], { now: NOW });
    const firstItem = requiredValue(first.findings.find((finding) => finding.kind === 'unexpected_issuer')).item;
    const secondItem = requiredValue(second.findings.find((finding) => finding.kind === 'unexpected_issuer')).item;
    assert.equal(firstItem.subjectKey, secondItem.subjectKey);
    assert.notEqual(firstItem.materialFingerprint, secondItem.materialFingerprint);
  });
});

const DOMAIN = 'certificate-review.example';
const CHILD = `shop.${DOMAIN}`;
const CHECKPOINT_FIELDS = ['tls.issuer', 'tls.san_dns_names', 'tls.spki_sha256', 'tls.certificate_sha256', 'tls.valid_to', 'dns.caa'];

/** Save TLS and exact-owner CAA facts for one collection host through the Lookup checkpoint producer. */
function checkpointCase(id: string, hostname: string, observedAt: string, issuer = 'Fixture issuer', caa = 'fixture-ca.example') {
  const response = {
    query: hostname, type: 'domain', inputHostname: hostname, registrableDomain: DOMAIN, isSubdomain: hostname !== DOMAIN,
    rdap: { parsed: {} }, whois: { parsed: {}, chain: [] },
    availability: {
      applicable: true, state: 'registered', confidence: 'high', domain: DOMAIN, observationHostname: hostname,
      dns: { status: 'success', observedAt, records: { caa: [{ critical: 0, tag: 'issue', value: caa }] } },
      tls: { status: 'success', observedAt, certificate: { fingerprintSha256: CERTIFICATE_DIGEST, issuer: { name: issuer },
        publicKey: { fingerprintSha256: SPKI_DIGEST }, subjectAltNames: { dnsNames: [DOMAIN] }, validTo: '2026-09-01T00:00:00.000Z' } },
    },
    diagnostics: { version: 8, rdap: { status: 'success' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
  } as unknown as Parameters<typeof buildLookupCheckpointFacts>[0];
  const facts = buildLookupCheckpointFacts(response, { collectionDepth: 'deep' });
  const base = { ...createCase({ domain: DOMAIN, title: `Checkpoint ${id}` }, NOW), id };
  return { ...base, evidencePins: appendCaseEvidencePins(base.evidencePins, checkpointPinInputs(facts, CHECKPOINT_FIELDS, { checkpointId: `checkpoint-${id}` }), NOW) };
}

/** Admit records through the current Case store reader, as the browser does. */
function admit(...records: ReturnType<typeof checkpointCase>[]) {
  return normalizeCaseStore(JSON.parse(JSON.stringify({ version: CASE_SCHEMA_VERSION, cases: records }))).cases;
}

function liveFinding(records: readonly ReturnType<typeof checkpointCase>[], evidenceClass: string, field: string) {
  const inbox = buildCertificateReviewInbox([profile()], records, { now: NOW });
  return inbox.findings.find((entry) => entry.evidenceClass === evidenceClass && entry.retainedFact?.field === field)!;
}

describe('hostname-scoped retained certificate facts', () => {
  const apexAt = '2026-08-20T00:00:00.000Z';
  const childAt = '2026-08-21T00:00:00.000Z';

  test('a newer child-host TLS observation neither replaces nor decides the older valid apex comparison', () => {
    const apex = checkpointCase('apex-checkpoint', DOMAIN, apexAt);
    const child = checkpointCase('child-checkpoint', CHILD, childAt, 'Child host issuer', 'other-ca.example');
    const records = admit(apex, child);
    assert.ok(records.find((record) => record.id === 'child-checkpoint')!.evidencePins.every((pin) => pin.observationHostname === CHILD), 'the producer records the collection host');
    for (const order of [records, [...records].reverse()]) {
      const inbox = buildCertificateReviewInbox([profile()], order, { now: NOW });
      const issuer = inbox.findings.find((entry) => entry.label === `Expected live TLS issuer retained for ${DOMAIN}`)!;
      assert.equal(issuer.observedAt, apexAt);
      // The finding, its Review Item and its source link all name the observation that was compared.
      assert.equal(issuer.item.caseId, 'apex-checkpoint');
      assert.deepEqual(issuer.retainedFact, {
        pinId: records.find((record) => record.id === 'apex-checkpoint')!.evidencePins.find((pin) => pin.field === 'tls.issuer')!.id,
        field: 'tls.issuer', hostname: DOMAIN, scope: 'recorded_hostname', source: 'TLS certificate', observedAt: apexAt,
        completeness: 'complete', caseId: 'apex-checkpoint', observed: ['Fixture issuer'], configured: ['Fixture issuer'], basis: 'configured',
      });
      assert.ok(!inbox.findings.some((entry) => entry.item.caseId === 'child-checkpoint'), 'no apex finding uses the child observation');
      const expiry = inbox.findings.find((entry) => entry.kind === 'expiry')!;
      assert.deepEqual([expiry.retainedFact?.hostname, expiry.retainedFact?.basis, expiry.retainedFact?.observed], [DOMAIN, 'review_clock', ['2026-09-01T00:00:00.000Z']]);
      assert.equal(inbox.findings.find((entry) => entry.kind === 'retained_certificate_digest')?.retainedFact?.basis, 'not_compared');
    }
    // The child observation alone leaves every apex comparison unavailable instead of reporting a difference.
    const childOnly = buildCertificateReviewInbox([profile()], admit(child), { now: NOW });
    const apexComparisons = childOnly.findings.filter((entry) => entry.evidenceClass !== 'certificate_transparency');
    assert.deepEqual(apexComparisons.map((entry) => entry.kind).sort(), ['live_unavailable', 'live_unavailable', 'live_unavailable', 'live_unavailable']);
    assert.ok(apexComparisons.every((entry) => entry.retainedFact === null && entry.item.caseId === null));
  });

  test('equal-time apex facts stay ambiguous, and an equal-time sibling host never joins the apex cohort', () => {
    const first = checkpointCase('apex-one', DOMAIN, apexAt);
    const second = checkpointCase('apex-two', DOMAIN, apexAt, 'Different issuer');
    const sibling = checkpointCase('sibling', `www.${DOMAIN}`, apexAt, 'Sibling issuer');
    const ambiguous = buildCertificateReviewInbox([profile()], admit(first, second, sibling), { now: NOW })
      .findings.find((entry) => entry.label === `Review retained TLS issuer context for ${DOMAIN}`)!;
    assert.equal(ambiguous.kind, 'ambiguous_observation');
    assert.match(ambiguous.detail, /2 retained facts in 2 Cases/u);
    assert.equal(ambiguous.item.caseId, null);
    assert.equal(ambiguous.retainedFact, null, 'no fact is selected from a tie');
    const single = buildCertificateReviewInbox([profile()], admit(first, sibling), { now: NOW });
    assert.equal(single.findings.find((entry) => entry.label === `Expected live TLS issuer retained for ${DOMAIN}`)?.item.caseId, 'apex-one');
  });

  test('exact-owner CAA at a child name does not decide the apex policy', () => {
    const apex = checkpointCase('apex-caa', DOMAIN, apexAt);
    const child = checkpointCase('child-caa', CHILD, childAt, 'Fixture issuer', 'other-ca.example');
    const caa = (records: ReturnType<typeof checkpointCase>[]) => buildCertificateReviewInbox([profile()], admit(...records), { now: NOW })
      .findings.find((entry) => entry.evidenceClass === 'caa')!;
    const scoped = caa([apex, child]);
    assert.equal(scoped.kind, 'expected_observation');
    assert.deepEqual([scoped.retainedFact?.field, scoped.retainedFact?.hostname, scoped.retainedFact?.observed, scoped.retainedFact?.configured, scoped.item.caseId],
      ['dns.caa', DOMAIN, ['0 issue fixture-ca.example'], ['0 issue fixture-ca.example'], 'apex-caa']);
    const childOnly = caa([child]);
    assert.equal(childOnly.kind, 'live_unavailable');
    assert.equal(childOnly.retainedFact, null);
  });

  test('a reviewed apex decision stays current when child evidence arrives and changes only with apex evidence', () => {
    const apex = checkpointCase('apex-review', DOMAIN, apexAt);
    const reviewed = liveFinding(admit(apex), 'live_tls', 'tls.issuer');
    const state = setAnalystReviewDecision(emptyAnalystReviewStateStore(), reviewed.item, {
      disposition: 'expected', rationale: 'The reviewed apex issuer matches.', reviewedAt: NOW, expiresAt: '2026-09-23T00:00:00.000Z',
    });
    const withChild = liveFinding(admit(apex, checkpointCase('child-review', CHILD, childAt, 'Child host issuer')), 'live_tls', 'tls.issuer');
    assert.equal(withChild.item.subjectKey, reviewed.item.subjectKey);
    assert.equal(withChild.item.materialFingerprint, reviewed.item.materialFingerprint);
    assert.equal(analystReviewLifecycle(withChild.item, state, NOW).invalidated, false);
    const newerApex = liveFinding(admit(apex, checkpointCase('apex-later', DOMAIN, childAt, 'Different issuer')), 'live_tls', 'tls.issuer');
    assert.equal(newerApex.kind, 'unexpected_issuer');
    assert.equal(newerApex.item.subjectKey, reviewed.item.subjectKey);
    assert.equal(analystReviewLifecycle(newerApex.item, state, NOW).invalidated, true);
  });

  test('published Lookup facts from before recorded hostnames keep their registrable-domain comparison and say so', () => {
    const fixture = JSON.parse(readFileSync(new URL('./fixtures/case-lifecycle/browser-case-v15.json', import.meta.url), 'utf8'));
    const legacyPin = (id: string, field: string, value: string, observedAt: string) => ({ id, checkpointId: null, field, category: field.startsWith('dns') ? 'dns' : 'tls', label: field, value,
      source: 'TLS certificate', sourceState: 'success', sourceSchema: { collection: 'lookup_result', schema: LOOKUP_EVIDENCE_SCHEMA, version: PUBLISHED_V2_LOOKUP_EVIDENCE_SCHEMA_VERSION },
      observedAt, collectionDepth: 'deep', completeness: 'complete', truncated: false, transitionExpectation: null, limitations: [], createdAt: observedAt });
    const document = Object.freeze({ ...fixture, version: PUBLISHED_V2_3_CASE_SCHEMA_VERSION, cases: [{ ...fixture.cases[0], domain: DOMAIN, evidencePins: [legacyPin('legacy-issuer', 'tls.issuer', 'Fixture issuer', apexAt)] }] });
    const before = JSON.stringify(document);
    const [legacy] = normalizeCaseStore(document).cases;
    assert.equal(JSON.stringify(document), before, 'the published input is not rewritten');
    assert.equal(legacy!.evidencePins[0]!.observationHostname, undefined);
    const issuer = buildCertificateReviewInbox([profile()], [legacy!], { now: NOW }).findings.find((entry) => entry.label === `Expected live TLS issuer retained for ${DOMAIN}`)!;
    assert.deepEqual([issuer.retainedFact?.hostname, issuer.retainedFact?.scope, issuer.item.caseId], [DOMAIN, 'historical_registrable_domain', legacy!.id]);
    assert.match(issuer.limitations.join(' '), /predates recorded hostnames/u);
    // The Review Item material is the same formula as before, so earlier decisions on this fact stay valid.
    assert.equal(issuer.item.materialFingerprint, analystReviewMaterialFingerprint(['Fixture issuer', 'Fixture issuer', apexAt, 'complete', 'TLS certificate', []]));
    // A historical fact keeps its registrable domain and never reaches a child host's comparison.
    const childProfile = requiredValue(normalizeBrandProfile({ ...profile(), officialDomains: [CHILD],
      desiredPostureBaselines: [{ ...profile().desiredPostureBaselines[0]!, domain: CHILD }] }));
    assert.equal(buildCertificateReviewInbox([childProfile], [legacy!], { now: NOW }).findings.find((entry) => entry.evidenceClass === 'live_tls' && entry.kind !== 'live_unavailable'), undefined);
  });

  test('a current fact without a recorded hostname is unscoped context, never an apex comparison or a newer choice', () => {
    const unscoped = (id: string, field: string, value: string, sourceSchema: Record<string, unknown> | null, observedAt = childAt) => {
      const base = { ...createCase({ domain: DOMAIN, title: `Unscoped ${id}` }, NOW), id };
      return { ...base, evidencePins: appendCaseEvidencePins(base.evidencePins, [{ field, category: field.startsWith('dns') ? 'dns' : 'tls', label: field, value,
        source: 'TLS certificate', sourceState: 'success', ...(sourceSchema ? { sourceSchema } : {}), observedAt, collectionDepth: 'deep', completeness: 'complete', truncated: false, limitations: [] }], NOW) };
    };
    const current = { collection: 'lookup_result', schema: LOOKUP_EVIDENCE_SCHEMA, version: LOOKUP_EVIDENCE_SCHEMA_VERSION };
    const apex = checkpointCase('apex-exact', DOMAIN, apexAt);
    for (const [label, record] of [['current Lookup', unscoped('current', 'tls.issuer', 'Unscoped issuer', current)], ['analyst-authored', unscoped('analyst', 'tls.issuer', 'Unscoped issuer', null)]] as const) {
      const admitted = admit(apex, record);
      assert.equal(admitted.find((item) => item.id === record.id)!.evidencePins[0]!.observationHostname, undefined, `${label} pin survives admission without a host`);
      const issuer = buildCertificateReviewInbox([profile()], admitted, { now: NOW }).findings.find((entry) => entry.evidenceClass === 'live_tls' && entry.retainedFact?.field === 'tls.issuer')!;
      assert.deepEqual([issuer.kind, issuer.observedAt, issuer.item.caseId], ['expected_observation', apexAt, 'apex-exact'], `${label} pin does not displace the older exact apex fact`);
      assert.match(issuer.limitations.join(' '), /1 retained fact of this kind in Cases for this domain does not record where it was observed, so it is not compared/u);
      const alone = buildCertificateReviewInbox([profile()], admit(record), { now: NOW }).findings.find((entry) => entry.label === `Live TLS issuer unavailable for ${DOMAIN}`)!;
      assert.deepEqual([alone.kind, alone.item.completeness, alone.retainedFact], ['live_unavailable', 'inconclusive', null], `${label} pin alone proves no match or mismatch`);
    }
    // Exact-owner CAA and expiry follow the same rule.
    const caa = buildCertificateReviewInbox([profile()], admit(apex, unscoped('caa', 'dns.caa', '0 issue other-ca.example', current)), { now: NOW }).findings.find((entry) => entry.evidenceClass === 'caa')!;
    assert.deepEqual([caa.kind, caa.item.caseId], ['expected_observation', 'apex-exact']);
    const caaOnly = buildCertificateReviewInbox([profile()], admit(unscoped('caa-only', 'dns.caa', '0 issue other-ca.example', current)), { now: NOW }).findings.find((entry) => entry.evidenceClass === 'caa')!;
    assert.deepEqual([caaOnly.kind, caaOnly.retainedFact], ['live_unavailable', null]);
    const expiry = buildCertificateReviewInbox([profile()], admit(unscoped('expiry', 'tls.valid_to', '2026-08-22T00:00:00.000Z', current)), { now: NOW });
    assert.ok(!expiry.findings.some((entry) => entry.kind === 'expiry' || entry.kind === 'expired_acknowledgement'));
  });

  test('only versions a pre-hostname checkpoint producer emitted for that field establish historical scope', () => {
    const pinned = (id: string, field: string, value: string, version: number, observedAt = childAt) => {
      const base = { ...createCase({ domain: DOMAIN, title: `Provenance ${id}` }, NOW), id };
      return { ...base, evidencePins: appendCaseEvidencePins(base.evidencePins, [{ field, category: field.startsWith('dns') ? 'dns' : 'tls', label: field, value, source: 'TLS certificate',
        sourceState: 'success', sourceSchema: { collection: 'lookup_result', schema: LOOKUP_EVIDENCE_SCHEMA, version }, observedAt, collectionDepth: 'deep', completeness: 'complete', truncated: false, limitations: [] }], NOW) };
    };
    const find = (records: ReturnType<typeof checkpointCase>[], evidenceClass: string) => buildCertificateReviewInbox([profile()], admit(...records), { now: NOW })
      .findings.find((entry) => entry.evidenceClass === evidenceClass && (evidenceClass !== 'live_tls' || entry.label.includes('issuer')))!;
    // Version 1 never came from a checkpoint producer: admitted, but neither newer than nor instead of exact apex evidence.
    const v1 = pinned('v1', 'tls.issuer', 'Unscoped issuer', 1);
    assert.equal(admit(v1)[0]!.evidencePins[0]!.sourceSchema?.version, 1);
    assert.deepEqual([find([checkpointCase('apex-v1', DOMAIN, apexAt), v1], 'live_tls').kind, find([checkpointCase('apex-v1', DOMAIN, apexAt), v1], 'live_tls').item.caseId], ['expected_observation', 'apex-v1']);
    assert.deepEqual([find([v1], 'live_tls').kind, find([v1], 'live_tls').retainedFact], ['live_unavailable', null]);
    // The oldest typed producer stamped v21 on the TLS issuer, so that fact still compares for the registrable domain.
    const oldest = find([pinned('v21', 'tls.issuer', 'Unexpected issuer', 21)], 'live_tls');
    assert.deepEqual([oldest.kind, oldest.retainedFact?.scope, oldest.item.caseId], ['unexpected_issuer', 'historical_registrable_domain', 'v21']);
    // CAA was first emitted at v27, so a v21 CAA fact establishes no scope.
    assert.equal(find([pinned('caa-v21', 'dns.caa', '0 issue other-ca.example', 21)], 'caa').kind, 'live_unavailable');
    assert.equal(find([pinned('caa-v27', 'dns.caa', '0 issue other-ca.example', 27)], 'caa').kind, 'unexpected_caa');
  });

  test('an unchanged equal-time tie keeps a decision formed on the parent material; real changes still invalidate it', () => {
    // The parent hashed each candidate's evidence projection, then one digest per Case, then the field list.
    const parentMaterial = (records: readonly ReturnType<typeof checkpointCase>[]) => {
      const byCase = new Map<string, string[]>();
      for (const record of records) for (const pin of record.evidencePins.filter((item) => item.field === 'tls.issuer')) {
        const values = byCase.get(record.id) ?? [];
        values.push(analystReviewMaterialFingerprint([{ pinId: pin.id, field: 'tls.issuer', value: pin.value, observedAt: pin.observedAt, source: pin.source,
          completeness: 'complete', caseId: record.id, limitations: pin.limitations }]));
        byCase.set(record.id, values);
      }
      return analystReviewMaterialFingerprint([['tls.issuer'], [...byCase].map(([id, values]) => analystReviewMaterialFingerprint([id, values.sort()])).sort()]);
    };
    const tie = admit(checkpointCase('tie-one', DOMAIN, apexAt), checkpointCase('tie-two', DOMAIN, apexAt, 'Different issuer'));
    const ambiguous = (records: readonly ReturnType<typeof checkpointCase>[]) => buildCertificateReviewInbox([profile()], records, { now: NOW })
      .findings.find((entry) => entry.kind === 'ambiguous_observation' && entry.label.includes('TLS issuer'))!;
    const decide = (fingerprint: string) => setAnalystReviewDecision(emptyAnalystReviewStateStore(), { ...ambiguous(tie).item, materialFingerprint: fingerprint }, {
      disposition: 'suppressed', rationale: 'The reviewed tie is retained for later source review.', reviewedAt: NOW, expiresAt: '2026-09-23T00:00:00.000Z',
    });
    assert.equal(ambiguous(tie).item.materialFingerprint, parentMaterial(tie));
    const parentDecision = decide(parentMaterial(tie));
    assert.equal(analystReviewLifecycle(ambiguous(tie).item, parentDecision, NOW).invalidated, false);
    assert.equal(analystReviewLifecycle(ambiguous([...tie].reverse()).item, parentDecision, NOW).invalidated, false, 'order does not matter');
    const changed = admit(checkpointCase('tie-one', DOMAIN, apexAt), checkpointCase('tie-two', DOMAIN, apexAt, 'Another issuer'));
    assert.equal(analystReviewLifecycle(ambiguous(changed).item, parentDecision, NOW).invalidated, true, 'a different value invalidates');
    // The parent counted an equal-time child-host fact in the apex tie; excluding it is a real cohort change.
    const withChild = admit(...tie, checkpointCase('tie-child', CHILD, apexAt, 'Child host issuer'));
    const wrongHostDecision = decide(parentMaterial(withChild));
    assert.equal(ambiguous(withChild).item.materialFingerprint, parentMaterial(tie));
    assert.equal(analystReviewLifecycle(ambiguous(withChild).item, wrongHostDecision, NOW).invalidated, true, 'removing the wrong-host fact invalidates');
  });
});
