import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBrandPostureCalendar } from '../frontend/src/lib/analysis/brand-posture-calendar.ts';

const NOW = '2026-07-01T00:00:00.000Z';
const baseline = (domain: string, extra: Record<string, unknown> = {}) => ({
  version: 1, domain, nameservers: [], ds: [], mx: [], caa: [], tlsIssuer: '', tlsSanPatterns: [], tlsSpkiSha256: '',
  registrarLock: 'unconfigured', renewalReviewAt: null, zoneIntent: 'unconfigured', lifecycle: 'active', recoveryDependency: '',
  approvedChangeWindows: [], suppressions: [], note: '', previousObservation: null, ...extra,
}) as never;

test('projects retained dates in order and classifies their state without requests', () => {
  const calendar = buildBrandPostureCalendar({
    desiredPostureBaselines: [
      baseline('b.example', { renewalReviewAt: '2026-06-01T00:00:00.000Z' }),
      baseline('a.example', {
        renewalReviewAt: '2027-06-01T00:00:00.000Z',
        approvedChangeWindows: [
          { id: 'w1', startsAt: '2026-06-30T00:00:00.000Z', endsAt: '2026-07-02T00:00:00.000Z', summary: '' },
          { id: 'w2', startsAt: '2026-05-01T00:00:00.000Z', endsAt: '2026-05-02T00:00:00.000Z', summary: '' },
        ],
      }),
    ],
    protectionAttestations: [{ control: 'registrar_mfa', state: 'observed', assertedAt: '2026-01-01T00:00:00.000Z', expiresAt: '2026-07-20T00:00:00.000Z', note: '' }] as never,
  }, NOW);
  assert.deepEqual(calendar.events.map(({ kind, domain, state }) => ({ kind, domain, state })), [
    { kind: 'renewal_review', domain: 'b.example', state: 'overdue' },
    { kind: 'change_window', domain: 'a.example', state: 'active' },
    { kind: 'attestation_expiry', domain: null, state: 'upcoming' },
  ], 'ended windows and dates beyond the window are omitted');
});

test('reports each domain’s latest observed controls and keeps missing or ambiguous observations explicit', () => {
  const observation = (observedAt: string, status: string) => ({ observedAt, checks: [{ id: 'dnssec', status, records: [] }, { id: 'registration_lock', status: 'warning', records: [] }] });
  const calendar = buildBrandPostureCalendar({
    desiredPostureBaselines: [
      baseline('observed.example', { observationHistory: [observation('2026-06-01T00:00:00.000Z', 'pass')] }),
      baseline('ambiguous.example', { observationHistory: [observation('2026-06-01T00:00:00.000Z', 'pass'), observation('2026-06-01T00:00:00.000Z', 'warning')] }),
      baseline('unseen.example'),
    ],
    officialDomains: ['observed.example', 'no-baseline.example'],
    protectionAttestations: [],
  }, NOW);
  const rows = Object.fromEntries(calendar.domains.map(row => [row.domain, row]));
  assert.deepEqual(rows['observed.example']!.controls, { registration_lock: 'review', dnssec: 'pass', caa: 'not_observed' });
  assert.equal(rows['ambiguous.example']!.observation, 'ambiguous');
  assert.equal(rows['ambiguous.example']!.controls.dnssec, 'not_observed');
  assert.equal(rows['unseen.example']!.observation, 'none');
  assert.equal(rows['no-baseline.example']!.observation, 'none', 'official domains without saved settings still appear');
  assert.equal(calendar.domains.length, 4);
  assert.throws(() => buildBrandPostureCalendar({ desiredPostureBaselines: [], protectionAttestations: [] }, 'later'));
});
