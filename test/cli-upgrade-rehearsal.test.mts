import assert from 'node:assert/strict';
import test from 'node:test';
import { rehearsalVersions, replaceOnce } from '../tools/cli-upgrade-rehearsal.mts';

test('the two upgrades always follow the current minor, including patch releases', () => {
  assert.deepEqual(rehearsalVersions('3.0.0'), ['3.0.0', '3.1.0', '3.2.0']);
  assert.deepEqual(rehearsalVersions('3.9.4'), ['3.9.4', '3.10.0', '3.11.0']);
  for (const version of ['4.0.0', '3.4.0-rc.1', '3.0', '3.9007199254740991.1']) {
    assert.throws(() => rehearsalVersions(version), /3\.x/);
  }
});

test('simulation refuses changed or ambiguous input rather than altering another declaration', () => {
  assert.equal(replaceOnce('left declaration right', 'declaration', 'new'), 'left new right');
  for (const text of ['not present', 'key key']) assert.throws(() => replaceOnce(text, 'key', 'new'));
});
