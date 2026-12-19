import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recoveryDrill } from '../packages/investigation/recovery-drill.mts';
import { RECOVERY_INPUT_SCHEMA } from '../packages/contracts/release-dependencies.mts';

const now = '2026-02-01T00:00:00.000Z';
const account = (id: string, routes: string[][] = [], state = 'available') => ({
  id, kind: 'mailbox', routes, state, checked: '2026-01-01T00:00:00Z', until: '2026-03-01T00:00:00Z',
});
const drill = (options: unknown[]) => recoveryDrill({ schema: RECOVERY_INPUT_SCHEMA, version: 1, target: 'account', lost: 'lost', accounts: [
  account('account', [['mail']]), account('mail', [['sign-in']]), account('lost'), ...options,
] }, now);

test('a three-hop cycle needs a supported exit and cannot bootstrap from an unknown or expired route', () => {
  const loop = account('sign-in', [['account'], ['external']]);
  assert.equal(drill([account('sign-in', [['account']])]).outcome, 'blocked');
  const independent = drill([loop, account('external')]);
  assert.deepEqual(independent.path, ['account', 'mail', 'sign-in', 'external']);
  assert.equal(independent.outcome, 'available');
  assert.equal(independent.rows.filter(row => row.loop).length, 3);
  assert.equal(drill([loop, account('external', [], 'unknown')]).outcome, 'unknown');
  assert.equal(drill([loop, { ...account('external'), until: now }]).outcome, 'unknown');
});

test('required factors, shared fallbacks and separate aliases do not collapse', () => {
  const both = account('sign-in', [['a', 'lost'], ['b']]);
  const shared = drill([both, account('a'), account('b', [['lost']])]);
  assert.equal(shared.outcome, 'blocked');
  assert.equal(shared.dependsOnLost, true);
  assert.equal(drill([account('b'), both, account('a')]).outcome, 'available');
  assert.throws(() => drill([both]));
  assert.throws(() => drill([account('sign-in'), account('sign-in')]));
  assert.throws(() => drill([account('sign-in'), ...Array.from({ length: 40 }, (_, i) => account('a' + i))]));
});
