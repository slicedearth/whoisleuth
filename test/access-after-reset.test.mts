import assert from 'node:assert/strict';
import test from 'node:test';
import { resetExample as sample } from '../frontend/src/lib/analysis/access-after-reset-example.ts';
import { reviewAfterReset } from '../frontend/src/lib/analysis/access-after-reset.ts';

const inspect = (value:unknown) => reviewAfterReset(value,'2026-06-01T00:00:00Z');
test('a changed authenticator and a directory-wide grant remain distinct from a requested action', () => {
  const result = inspect(sample);
  const [method,grant] = result.rows;
  assert.equal(method?.added,1);
  assert.equal(method?.missing,1);
  assert.equal(grant?.tenantWide,1);
  assert.equal(grant?.events[0]?.afterInventory,true);
  assert.equal(grant?.events[0]?.action,'requested');
  assert.equal(result.rows.at(-1)?.later,null);
  assert.doesNotMatch(JSON.stringify(result),/member-1|client-object|Mail.Read|key-2/);
});
test('removed grant events do not become current access and cross-directory IDs cannot join', () => {
  const event = sample.events[1]!;
  const input = {...sample,after:{...sample.after,grant:[]},events:['added','removed'].map(action => ({...event,action}))};
  const grant = inspect(input).rows[1]!;
  assert.equal(grant.later,0);
  assert.equal(grant.events.length,2);
  assert.throws(() => inspect({...sample, after:{...sample.after,tenant:'other'}}));
  assert.equal(inspect({...sample,after:{...sample.after,principals:null}}).rows[1]?.later,null);
  assert.equal(inspect({...input,events:[{...event,tenant:'other'}]}).omitted,1);
});

test('repeated separators between scopes do not lose a delegated grant', () => {
  const withScopes = (scope:string) => inspect({...sample,after:{...sample.after,grant:[{...sample.after.grant[0],scope}]}});
  assert.deepEqual(withScopes(' Mail.Read  User.Read '), withScopes('Mail.Read User.Read'));
  assert.equal(withScopes(' Mail.Read  User.Read ').rows[1]!.later, 2);
  assert.throws(() => withScopes('  '));
});
