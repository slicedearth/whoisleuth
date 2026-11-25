import assert from 'node:assert/strict';
import { test } from 'node:test';

import { caseRecipientHistory, caseRecipientIdentity, medianHours } from '../packages/cases/case-recipient-history.mts';
import type { CaseRecord } from '../packages/cases/case-record-contracts.mts';

const event = (nextState: string, occurredAt: string, extra: Record<string, unknown> = {}) => ({ id: `${nextState}-${occurredAt}`, previousState: null, nextState, occurredAt,
  sourceClass: 'analyst', provenance: 'Fixture', reference: null, evidencePinId: null, limitations: [], providerOutcome: null, outcomeDetail: null,
  originActionId: null, applied: true, ...extra });
const action = (id: string, recipient: string, history: ReturnType<typeof event>[]) => ({ id, type: 'registrar_report', recipient, history });
const record = (id: string, actions: ReturnType<typeof action>[]) => ({ id, actions }) as unknown as CaseRecord;

test('groups sent requests by recipient and route and times only valid pairs', () => {
  const history = caseRecipientHistory([
    record('case-1', [
      action('a', 'abuse@registrar.example.test', [event('submitted', '2026-10-01T00:00:00.000Z'), event('acknowledged', '2026-10-01T06:00:00.000Z')]),
      action('b', 'abuse@Registrar.example.test', [event('submitted', '2026-10-02T00:00:00.000Z')]),
    ]),
    record('case-2', [
      action('c', 'abuse@registrar.example.test', [event('submitted', '2026-10-03T00:00:00.000Z'), event('terminal', '2026-10-04T00:00:00.000Z', { providerOutcome: 'rejected_outside_policy_scope' })]),
      action('d', 'abuse@registrar.example.test', [event('acknowledged', '2026-10-01T00:00:00.000Z'), event('submitted', '2026-10-05T00:00:00.000Z')]),
      action('e', 'abuse@registrar.example.test', [event('drafting', '2026-10-01T00:00:00.000Z')]),
      action('f', '[redacted]', [event('submitted', '2026-10-01T00:00:00.000Z')]),
    ]),
  ]);
  assert.equal(history.groups.length, 1);
  const group = history.groups[0]!;
  assert.equal(group.sent, 4);
  assert.equal(group.acknowledged, 2);
  // A provider outcome counts as a recorded response even without an acknowledgement.
  assert.equal(group.notRecorded, 1);
  assert.deepEqual(group.outcomes, { rejected_outside_policy_scope: 1 });
  // The acknowledgement recorded before its submission is not timed.
  assert.deepEqual(group.elapsedHours, [6]);
  assert.equal(group.caseCount, 2);
});

test('applies the report window and keeps case-sensitive route identity', () => {
  const records = [record('case-1', [
    action('old', 'https://routes.example.test/reports', [event('submitted', '2026-06-01T00:00:00.000Z')]),
    action('upper', 'https://routes.example.test/Reports', [event('submitted', '2026-10-01T00:00:00.000Z')]),
    action('lower', 'https://ROUTES.example.test/reports', [event('submitted', '2026-10-02T00:00:00.000Z')]),
  ])];
  const end = Date.parse('2026-10-03T00:00:00.000Z');
  const recent = caseRecipientHistory(records, { startTime: end - 7 * 86_400_000, endTime: end });
  assert.deepEqual(recent.groups.map((group) => [group.recipient, group.sent]).sort(),
    [['https://ROUTES.example.test/reports', 1], ['https://routes.example.test/Reports', 1]]);
  const all = caseRecipientHistory(records, { startTime: null, endTime: end });
  assert.equal(all.groups.find((group) => group.recipient.endsWith('/reports'))?.sent, 2);
  assert.equal(caseRecipientIdentity('Abuse@Registrar.Example.Test'), 'Abuse@registrar.example.test');
  assert.notEqual(caseRecipientIdentity('https://a.example.test/X'), caseRecipientIdentity('https://a.example.test/x'));
});

test('hash-routed reporting forms with different fragments are separate recipients', () => {
  const records = [record('case-1', [
    action('abuse', 'https://forms.example.test/#/Abuse', [event('submitted', '2026-10-01T00:00:00.000Z')]),
    action('privacy', 'https://forms.example.test/#/Privacy', [event('submitted', '2026-10-02T00:00:00.000Z')]),
  ])];
  const history = caseRecipientHistory(records, { startTime: null, endTime: Date.parse('2026-10-03T00:00:00.000Z') });
  assert.deepEqual(history.groups.map((group) => [group.recipient, group.sent]).sort(),
    [['https://forms.example.test/#/Abuse', 1], ['https://forms.example.test/#/Privacy', 1]]);
  assert.equal(caseRecipientIdentity('https://FORMS.example.test/#/Abuse'), caseRecipientIdentity('https://forms.example.test/#/Abuse'));
});

test('the median uses only recorded pairs', () => {
  assert.equal(medianHours([]), null);
  assert.equal(medianHours([2, 4, 9]), 4);
  assert.equal(medianHours([2, 4]), 3);
});
