import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { buildBrandCertificateEventReplay, MAX_REPLAY_EVENTS, prepareCertificateEventPins } from '../frontend/src/lib/analysis/brand-certificate-event-replay.ts';
import { normalizeBrandProfile } from '../frontend/src/lib/analysis/brand-profile-model.ts';
import { createCase } from '../frontend/src/lib/analysis/case-model.ts';
import { requiredValue } from './value-assertions.mts';

const NOW = '2026-08-06T00:00:00.000Z';
const DIGEST = 'a'.repeat(64);
const EVENT_ID = 'b'.repeat(64);

function profile(expectedIssuer = 'Fixture issuer', patterns = ['official.example', '*.service.example']) {
  return requiredValue(normalizeBrandProfile({
    id: 'profile-fixture',
    name: 'Fixture profile',
    officialDomains: ['official.example'],
    desiredPostureBaselines: [{
      domain: 'official.example',
      tlsIssuer: expectedIssuer,
      tlsSanPatterns: patterns,
      tlsSpkiSha256: 'c'.repeat(64),
      updatedAt: NOW,
    }],
    createdAt: NOW,
    updatedAt: NOW,
  }));
}

function eventCase(domain: string, overrides: Record<string, unknown> = {}) {
  return createCase({
    domain,
    source: 'import',
    evidencePin: {
      label: 'External certificate finding',
      value: DIGEST,
      field: 'certificateSha256',
      category: 'certificate',
      source: 'Deployment observation: Fixture feed',
      sourceSchema: { collection: 'external_observations', schema: 'whoisleuth.certificate-observation-rows', version: 1 },
      observedAt: NOW,
      completeness: 'complete',
      limitations: [],
      certificateObservation: {
        eventId: EVENT_ID,
        logId: 'fixture-log',
        certificateSha256: DIGEST,
        issuer: 'Fixture issuer',
        notAfter: '2026-12-01T00:00:00.000Z',
        dnsNameCount: 2,
        namesComplete: true,
        ...overrides,
      },
    },
  }, NOW);
}

describe('retained certificate expectation replay', () => {
  test('retains certificate observations for official domains beyond the first page', () => {
    const officialDomains = Array.from({ length: 21 }, (_, index) => `d${String(index).padStart(2, '0')}.example`);
    const replay = buildBrandCertificateEventReplay({ ...profile(), officialDomains }, [eventCase('d20.example')]);
    assert.equal(replay.domains.length, 21);
    assert.equal(replay.retainedEventCount, 1);
    assert.equal(replay.domains.find(item => item.domain === 'd20.example')?.events.length, 1);
  });
  test('retains an undated certificate event with its source instead of substituting Case save time', () => {
    const record = eventCase('official.example');
    record.evidencePins[0]!.observedAt = null;
    const replay = buildBrandCertificateEventReplay(profile(), [record]);
    assert.equal(replay.retainedEventCount, 1);
    const event = requiredValue(replay.domains[0]?.events[0]);
    assert.equal(event.observedAt, null);
    assert.equal(event.certificateSha256, DIGEST);
    assert.deepEqual(event.caseReferences, [{ id: record.id, domain: record.domain }]);
    assert.equal(event.sources.length, 1);
  });

  test('reconstructs retained names and reuses one-label wildcard semantics', () => {
    const replay = buildBrandCertificateEventReplay(profile(), [
      eventCase('official.example'),
      eventCase('mail.service.example'),
    ]);
    const event = requiredValue(replay.domains[0]?.events[0]);
    assert.equal(event.state, 'aligned');
    assert.deepEqual(event.names, ['mail.service.example', 'official.example']);
    assert.equal(event.namesComplete, true);
    assert.equal(event.clauses.find((item) => item.id === 'issuer')?.state, 'aligned');
    assert.equal(event.clauses.find((item) => item.id === 'san_patterns')?.state, 'aligned');
    assert.equal(event.clauses.some((item) => item.expected.includes('c'.repeat(64))), false);
  });

  test('keeps partial name sets indeterminate instead of treating omitted SANs as a mismatch', () => {
    const replay = buildBrandCertificateEventReplay(profile('Fixture issuer', ['missing.example']), [
      eventCase('official.example', { namesComplete: false, dnsNameCount: 4 }),
    ]);
    const event = requiredValue(replay.domains[0]?.events[0]);
    assert.equal(event.state, 'indeterminate');
    assert.equal(event.clauses.find((item) => item.id === 'san_patterns')?.state, 'indeterminate');
    assert.match(event.limitations.join(' '), /did not retain every certificate name/iu);
  });

  test('each configured pattern is required, including a wildcard separate from an apex', () => {
    const apex = eventCase('official.example', { dnsNameCount: 1 });
    const clause = (patterns: string[]) => buildBrandCertificateEventReplay(profile('Fixture issuer', patterns), [apex]).domains[0]?.events[0]?.clauses.find(item => item.id === 'san_patterns');
    assert.equal(clause(['official.example'])?.state, 'aligned');
    assert.equal(clause(['official.example', '*.official.example'])?.state, 'review');
    assert.equal(clause(['*.official.example'])?.state, 'review');
  });

  test('marks complete issuer or SAN differences for review without claiming improper issuance', () => {
    const replay = buildBrandCertificateEventReplay(profile('Different issuer', ['missing.example']), [
      eventCase('official.example'),
      eventCase('mail.service.example'),
    ]);
    const event = requiredValue(replay.domains[0]?.events[0]);
    assert.equal(event.state, 'review');
    assert.ok(event.clauses.every((item) => item.state === 'review'));
    assert.match(replay.limitations.join(' '), /not proof/iu);
  });

  test('treats complete names outside the reviewed SAN patterns as review material', () => {
    const replay = buildBrandCertificateEventReplay(profile('Fixture issuer', ['official.example']), [
      eventCase('official.example'),
      eventCase('extra.example'),
    ]);
    const event = requiredValue(replay.domains[0]?.events[0]);
    assert.equal(event.namesComplete, true);
    assert.equal(event.clauses.find((item) => item.id === 'san_patterns')?.state, 'review');
  });

  test('a pin list prepared once gives every profile the same replay and reads each Case once', () => {
    const at = (minute: number) => new Date(Date.parse(NOW) - minute * 60_000).toISOString();
    const event = (domain: string, id: string, observedAt: string | null) => {
      const digest = id.repeat(64).slice(0, 64);
      const record = createCase({ domain, source: 'import', evidencePin: {
        label: 'External certificate finding', value: digest, field: 'certificateSha256', category: 'certificate', source: 'Deployment observation: Fixture feed',
        sourceSchema: { collection: 'external_observations', schema: 'whoisleuth.certificate-observation-rows', version: 1 }, observedAt, completeness: 'complete', limitations: [],
        certificateObservation: { eventId: digest, logId: 'fixture-log', certificateSha256: digest, issuer: 'Fixture issuer', notAfter: '2026-12-01T00:00:00.000Z', dnsNameCount: 2, namesComplete: true },
      } }, NOW);
      assert.ok(record.evidencePins[0]!.certificateObservation, 'the fixture retains a certificate event');
      return { ...record, id: `case-${domain}-${id}-${observedAt ?? 'undated'}` };
    };
    // Shared and overlapping claims: one event retained by Cases for two official domains and an unrelated domain,
    // equal-time and undated events, a Case without certificate pins, and more events than one replay keeps.
    const records = [
      event('official.example', 'd', at(5)), event('second.example', 'd', at(5)), event('unrelated.example', 'd', at(5)),
      event('official.example', 'e', at(4)), event('second.example', 'f', at(4)), event('official.example', '1', null),
      { ...createCase({ domain: 'official.example', title: 'No certificate pins' }, NOW), id: 'case-without-events' },
      ...Array.from({ length: MAX_REPLAY_EVENTS + 1 }, (_, index) => event('bulk.example', index.toString(16).padStart(3, '0'), at(1_000 + index))),
    ];
    const profiles = [
      profile(),
      { ...profile(), id: 'second-profile', officialDomains: ['official.example', 'second.example'] },
      { ...profile('Different issuer'), id: 'bulk-profile', officialDomains: ['bulk.example', 'second.example'] },
    ];
    let reads = 0;
    const counted = records.map((record) => Object.defineProperty({ ...record }, 'evidencePins', { get() { reads += 1; return record.evidencePins; }, enumerable: true }));
    const alone = profiles.map((item) => buildBrandCertificateEventReplay(item, records));
    const prepared = prepareCertificateEventPins(counted);
    assert.equal(reads, counted.length);
    assert.deepEqual(profiles.map((item) => buildBrandCertificateEventReplay(item, counted, prepared)), alone);
    assert.equal(reads, counted.length, 'replays reuse the prepared pins');
    assert.equal(alone[2]!.truncated, true);
    assert.deepEqual(alone[1]!.domains.find((item) => item.domain === 'second.example')!.events.find((item) => item.eventId.startsWith('d'))!.caseReferences.map((item) => item.domain),
      ['official.example', 'second.example', 'unrelated.example']);
    // A list prepared from other Cases is never used for this one.
    assert.deepEqual(buildBrandCertificateEventReplay(profiles[1]!, records, prepareCertificateEventPins(records.slice(0, 2))), alone[1]);
  });

  test('ignores unrelated and malformed certificate pins and keeps missing evidence explicit', () => {
    const unrelated = eventCase('unrelated.example');
    const replay = buildBrandCertificateEventReplay(profile(), [unrelated]);
    assert.equal(replay.retainedEventCount, 0);
    assert.deepEqual(replay.domains[0]?.events, []);
    assert.equal(replay.domains[0]?.baselineConfigured, true);
  });
});
