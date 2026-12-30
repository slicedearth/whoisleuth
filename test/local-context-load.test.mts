import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BrowserLocalDataError } from '../frontend/src/lib/browser-local-data.ts';
import { closedSectionStatus, localContextLoadStatus, unavailableLocalContextLabels } from '../frontend/src/lib/local-context-load.ts';

test('local-context load classification preserves fulfilled collections and names expected failures', () => {
  const results: PromiseSettledResult<unknown>[] = [
    { status: 'fulfilled', value: ['retained'] },
    { status: 'rejected', reason: new BrowserLocalDataError('LOCAL_DATA_READ_FAILED', 'Unavailable.') },
  ];
  assert.deepEqual(unavailableLocalContextLabels(results, ['cases', 'profiles']), ['profiles']);
  assert.deepEqual((results[0] as PromiseFulfilledResult<unknown>).value, ['retained']);
});

test('local-context load classification does not hide programming failures', () => {
  const failure = new TypeError('Unexpected contract failure');
  assert.throws(
    () => unavailableLocalContextLabels([{ status: 'rejected', reason: failure }], ['profiles']),
    (cause) => cause === failure,
  );
  assert.throws(
    () => unavailableLocalContextLabels([], ['profiles']),
    /same length/iu,
  );
});

test('a section that stays closed is named with its own next step, apart from reads that may succeed later', () => {
  const results: PromiseSettledResult<unknown>[] = [
    { status: 'fulfilled', value: [] },
    { status: 'rejected', reason: new BrowserLocalDataError('LOCAL_DATA_READ_FAILED', 'Unavailable.') },
    { status: 'rejected', reason: new BrowserLocalDataError('LOCAL_DATA_FUTURE_SCHEMA', 'Newer.') },
    { status: 'rejected', reason: new BrowserLocalDataError('LOCAL_DATA_READ_ONLY', 'Not saved.') },
  ];
  const labels = ['cases', 'profiles', 'watchlists', 'history'], named: string[] = [];
  const failed = (value: string) => { named.push(value); return `Reload to retry ${value}.`; };
  assert.equal(localContextLoadStatus(results, labels, failed), `Reload to retry profiles. ${closedSectionStatus(['watchlists', 'history'])}`);
  assert.doesNotMatch(localContextLoadStatus(results.slice(2), labels.slice(2), failed), /reload/iu);
  assert.equal(localContextLoadStatus(results.slice(0, 1), labels.slice(0, 1), failed), '');
  assert.deepEqual(named, ['profiles'], 'only a failed read is described as one');
});
