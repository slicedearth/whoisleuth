import assert from 'node:assert/strict';
import test from 'node:test';
import { preflightCustomerAction as review } from '../frontend/src/lib/analysis/customer-preflight.ts';
import { preflightExample as sample } from '../frontend/src/lib/analysis/customer-preflight-example.ts';

test('a regional callback exception does not authorise a changed target in a received copy', () => {
  const { rows, calls } = review(sample, sample.deliveredAt);
  assert.deepEqual(calls, ['Same','Same','Different']);
  assert.equal(rows.find(item => item.field === 'Call target')?.draft,'Same');
  assert.equal(rows.find(item => item.field === 'Call target')?.transit,'Different');
  assert.equal(rows.find(item => item.field === 'Sender label')?.result,'Same');
  assert.equal(rows.find(item => item.field === 'Support domain')?.result,'Unresolved');
});

test('neither a different market nor a national number is accepted in place of an approved callback', () => {
  for (const scope of [{ market:'GB' }, { deliveredAt: sample.exception.until }]) {
    const report = review({...sample, ...scope, delivered: {...sample.draft, callback:'03 5550 0111'}}, sample.exception.until);
    assert.equal(report.calls[2], 'Unresolved');
    assert.equal(report.rows.find(item => item.field === 'Call target')?.draft,'Different');
  }
  assert.throws(() => review({...sample, draft: {...sample.draft, destination:'https://help.example/?t=1'}},sample.deliveredAt));
});
