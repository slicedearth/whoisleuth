import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  appendUnavailableCollectionStatus,
  canonicalCaseUrl,
  buildMonitorNavigationUrl,
  createMonitorCollectionLoader,
  monitorRouteKey,
  monitorRouteTarget,
  monitorViewCollections,
  monitorViewFromUrl,
  monitorWorkflowForView,
} from '../frontend/src/lib/controllers/monitor-route-controller.ts';

describe('Monitor route controller', () => {
  it('keeps legacy Case targets and fragments while choosing the dedicated Case destination', () => {
    assert.equal(canonicalCaseUrl(new URL('https://example.test/monitor?view=cases&case=case-1&response=1#case-response-case-1')), '/cases?case=case-1&response=1#case-response-case-1');
    assert.equal(canonicalCaseUrl(new URL('https://example.test/monitor?view=cases&investigation=1&domain=example.test#case-review-queue')), '/cases?investigation=1&domain=example.test#case-review-queue');
  });
  it('normalizes views, workflow ownership and collection requirements', () => {
    assert.equal(monitorViewFromUrl(new URL('https://example.test/monitor')), 'inbox');
    assert.equal(
      monitorViewFromUrl(new URL('https://example.test/monitor?view=rules')),
      'rules',
    );
    assert.equal(
      monitorViewFromUrl(new URL('https://example.test/monitor?view=rules&case=case-1')),
      'cases',
    );
    assert.equal(
      monitorWorkflowForView('campaigns').eyebrow,
      'Respond',
    );
    assert.equal(
      monitorWorkflowForView('certificates').eyebrow,
      'Assure',
    );
    assert.deepEqual(
      monitorViewCollections('timeline'),
      ['analyst-review-state', 'cases', 'watchlists', 'bulk-sessions', 'relationships', 'website-snapshots'],
    );
    assert.deepEqual(monitorViewCollections('cases'), []);
    assert.deepEqual(monitorViewCollections('watchlists'), ['watchlists', 'profiles', 'analyst-review-state']);
    for (const path of ['/monitor?domain=case.example', '/monitor?investigation=1&domain=case.example']) {
      assert.equal(monitorViewFromUrl(new URL(path, 'https://example.test')), 'cases');
    }
  });

  it('builds one canonical navigation URL and clears stale focus state', () => {
    const current = new URL(
      'https://example.test/monitor?view=cases&case=case-1&review=previous&investigation=1&domain=old.example#case-response-case-1',
    );
    assert.equal(
      buildMonitorNavigationUrl(current, 'watchlists'),
      '/monitor?view=watchlists',
    );
    assert.equal(
      buildMonitorNavigationUrl(current, 'cases', {
        parameter: 'case',
        value: 'case-2',
      }),
      '/monitor?view=cases&investigation=1&domain=old.example&case=case-2',
    );
  });

  it('parses bounded case, watchlist and investigation targets', () => {
    const caseUrl = new URL(
      'https://example.test/monitor?case=case-1#case-response-case-1',
    );
    assert.deepEqual(monitorRouteTarget(caseUrl), {
      kind: 'case',
      id: 'case-1',
      responseHash: true,
    });
    assert.deepEqual(monitorRouteTarget(new URL(
      'https://example.test/cases?case=case-1#case-response-case-1',
    )), { kind: 'case', id: 'case-1', responseHash: true });
    assert.deepEqual(
      monitorRouteTarget(new URL('https://example.test/monitor?watchlist=Daily')),
      { kind: 'watchlist', name: 'Daily' },
    );
    assert.deepEqual(
      monitorRouteTarget(new URL('https://example.test/monitor?view=watchlists&watchlist=Daily&domain=changed.example')),
      { kind: 'watchlist', name: 'Daily', domain: 'changed.example' },
    );
    const shared = 'a1b2c3d4e5f6a1b2c3d4e5f6';
    assert.deepEqual(
      monitorRouteTarget(new URL(`https://example.test/monitor?view=watchlists&watchlist=Daily&shared=${shared}`)),
      { kind: 'watchlist', name: 'Daily', shared },
    );
    for (const value of ['', 'short', shared.toUpperCase(), `${shared}0`, `${shared.slice(1)}/`]) assert.deepEqual(
      monitorRouteTarget(new URL(`https://example.test/monitor?view=watchlists&watchlist=Daily&shared=${encodeURIComponent(value)}`)),
      { kind: 'watchlist', name: 'Daily' }, value,
    );
    assert.equal(
      buildMonitorNavigationUrl(new URL(`https://example.test/monitor?view=watchlists&watchlist=Daily&shared=${shared}`), 'inbox'),
      '/monitor?view=inbox',
    );
    assert.equal(
      buildMonitorNavigationUrl(new URL('https://example.test/monitor?view=cases&domain=old.example'), 'watchlists', { parameter: 'watchlist', value: 'Daily' }),
      '/monitor?view=watchlists&watchlist=Daily',
    );
    assert.deepEqual(
      monitorRouteTarget(new URL(
        'https://example.test/monitor?investigation=1&domain=Portal.Example.Test#case-review-queue',
      )),
      {
        kind: 'investigation',
        domain: 'Portal.Example.Test',
        restoreQueue: true,
      },
    );
    assert.equal(monitorRouteKey(caseUrl), '/monitor?case=case-1#case-response-case-1');
  });

  it('deduplicates collection loads and unavailable labels', async () => {
    const controller = createMonitorCollectionLoader();
    let calls = 0;
    const first = controller.load('cases', async () => {
      calls += 1;
    });
    const second = controller.load('cases', async () => {
      calls += 1;
    });
    assert.equal(first, second);
    await Promise.all([first, second]);
    assert.equal(calls, 1);

    const firstStatus = appendUnavailableCollectionStatus('', 'cases');
    assert.match(firstStatus, /^Some saved context could not be loaded \(cases\)/u);
    assert.doesNotMatch(firstStatus, /browser|filesystem/iu);
    assert.equal(
      appendUnavailableCollectionStatus(firstStatus, 'cases'),
      firstStatus,
    );
    assert.match(
      appendUnavailableCollectionStatus(firstStatus, 'watchlists'),
      /cases, watchlists/u,
    );
  });
  it('loads direct Watchlists names through the existing independently fulfilled coordinator', async () => {
    const controller = createMonitorCollectionLoader();
    const calls: string[] = [];
    let watchlistReady = false, profilesUnavailable = false;
    const ensure = (key: Parameters<typeof controller.load>[0]) => controller.load(key, async () => {
      calls.push(key);
      if (key === 'watchlists') watchlistReady = true;
      else if (key === 'profiles') {
        try { throw new Error('Fixture profile read unavailable'); }
        catch { profilesUnavailable = true; }
      }
    });
    const keys = monitorViewCollections('watchlists');
    await Promise.all(keys.map(ensure));
    await Promise.all(keys.map(ensure));
    assert.deepEqual(calls, ['watchlists', 'profiles', 'analyst-review-state']);
    assert.equal(watchlistReady, true);
    assert.equal(profilesUnavailable, true);
  });
});
