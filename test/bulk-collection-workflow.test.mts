import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BulkCollectionWorkflow,
  type BulkCollectionContext,
  type BulkCollectionEffects,
} from '../frontend/src/lib/controllers/bulk-collection-workflow.ts';
import { BulkScanController } from '../frontend/src/lib/controllers/bulk-scan-controller.ts';
import { bulkQueryLimit } from '../frontend/src/lib/analysis/bulk-limits.ts';
import type { CompactLookupHttpResponse } from '../frontend/src/lib/analysis/lookup-response.ts';
import { BulkUsageLimitError, fetchCompactBulkLookup } from '../frontend/src/lib/analysis/bulk-lookup-controller.ts';
import { parseDomainInput, previewBulkTargets, retainedListInput } from '../frontend/src/lib/analysis/utils.ts';

function response(domain: string): CompactLookupHttpResponse {
  return {
    query: domain,
    type: 'domain',
    inputHostname: domain,
    registrableDomain: domain,
    isSubdomain: false,
    availability: { applicable: true, domain, state: 'registered', confidence: 'high' },
    diagnostics: {
      version: 7,
      rdap: { status: 'success' },
      whois: { status: 'skipped' },
      availability: { status: 'complete' },
    },
  };
}
function harness(overrides: Partial<BulkCollectionEffects> = {}) {
  let context: BulkCollectionContext = {
    mode: 'fast',
    pacing: 'gentle',
    profile: null,
    profileSourceState: 'ready',
  };
  let admitted = true;
  const effects: string[] = [];
  const statuses: string[] = [];
  const admittedInputs: (readonly string[])[] = [];
  const workspace = {
    state: { busy: false },
    beginScan(replace: boolean, input: { domains: readonly string[] }) {
      admittedInputs.push(input.domains);
      effects.push(`begin:${replace}`);
      return admitted;
    },
  };
  const scan = new BulkScanController(() => {});
  const workflow = new BulkCollectionWorkflow(scan, workspace, {
    context: () => context,
    active: () => true,
    prepareView: () => {
      effects.push('view');
    },
    status: (message) => {
      statuses.push(message);
    },
    provenance: () => undefined,
    fetchLookup: async (domain, mode) => {
      effects.push(`fetch:${domain}:${mode}`);
      return response(domain);
    },
    ...overrides,
  });
  return {
    scan,
    workflow,
    workspace,
    admittedInputs,
    effects,
    statuses,
    context(value: Partial<BulkCollectionContext>) {
      context = { ...context, ...value };
    },
    admit(value: boolean) {
      admitted = value;
    },
  };
}

test('Bulk admission prevents collection during storage/profile work and outside domain limits', async () => {
  for (const blocked of ['storage', 'profile', 'empty', 'limit', 'admission'] as const) {
    const h = harness();
    if (blocked === 'storage') h.workspace.state.busy = true;
    if (blocked === 'profile') h.context({ profileSourceState: 'loading' });
    if (blocked === 'admission') h.admit(false);
    const domains =
      blocked === 'empty'
        ? []
        : blocked === 'limit'
          ? Array.from({ length: bulkQueryLimit('fast') + 1 }, (_, i) => `${i}.example.test`)
          : ['example.test'];
    assert.equal(await h.workflow.run(domains), null);
    assert.deepEqual(h.effects, blocked === 'admission' ? ['begin:true'] : []);
    assert.equal(h.scan.state.running, false);
    h.scan.dispose();
  }
});

test('preview, session input, transport, failed rows and navigation agree on the same minimal targets', async () => {
  const url = 'https://portal.alpha.example:8443/path;hidden.example?refs=base,private.example#fragment';
  for (const [input, expected] of [
    [url, ['alpha.example']],
    ['alpha.example/path;hidden.example\nalpha.example', ['alpha.example']],
    ['one.example,' + url, ['one.example', 'alpha.example']],
    ['"' + url + '","two.example"', ['alpha.example', 'two.example']],
    ['label,domain,notes\nFirst,"' + url + '",another.example', ['alpha.example']],
    ['192.0.2.1\n2001:db8::1\nAS64496\n064496', ['192.0.2.1', '2001:db8::1', 'as64496', '064496']],
  ] as const) {
    const requests: string[] = [];
    const h = harness({ fetchLookup: (domain, mode, signal) => fetchCompactBulkLookup(domain, mode, signal, {
      fetch: async input => {
        requests.push(input);
        return new Response('{"error":"Unavailable"}', { status: 503, headers: { 'content-type': 'application/json' } });
      },
    }) });
    const parsed = parseDomainInput(input);
    assert.deepEqual(previewBulkTargets(parsed.entries), { targets: expected, rejected: 0 });
    assert.deepEqual(await h.workflow.run(parsed.entries), []);
    assert.deepEqual(h.admittedInputs, [expected]);
    assert.deepEqual(requests.map(request => new URL(request, 'https://console.test').searchParams.get('q')), expected);
    assert.deepEqual(h.scan.results.map(row => row.domain), expected);
    assert.deepEqual(h.scan.results.map(row => row.saved.domain), expected);
    assert.ok(h.scan.results.every(row => row.status === 'error'));
    const history = retainedListInput(input, 'bulk');
    assert.deepEqual(previewBulkTargets(parseDomainInput(history).entries).targets, expected);
    assert.doesNotMatch(JSON.stringify([history, requests, h.scan.results, h.statuses]), /8443|path|hidden\.example|private\.example|fragment|refs=/u);
    h.scan.dispose();
  }
});

test('a preceding unquoted CSV field cannot shift URL components into the requested target', async () => {
  for (const separator of [',', ';', '\t']) {
    const make = (label: string) => ['label', 'domain'].join(separator) + '\n' + [label, 'two.example'].join(separator);
    for (const label of ['//intranet/path', '[2001:db8::1]/restricted', 'local?q=x', 'app#fragment', 'host\\share']) {
      const input = make(label);
      const parsed = parseDomainInput(input);
      assert.match(parsed.error!, /list format/u);
      assert.deepEqual(parsed.entries, []);
      for (const source of ['lookup', 'bulk'] as const) assert.equal(retainedListInput(input, source), '');
      const h = harness();
      assert.equal(await h.workflow.run(parsed.entries), null);
      assert.deepEqual(h.effects, []);
      h.scan.dispose();
      assert.deepEqual(parseDomainInput(make('"' + label + '"')).entries, ['two.example']);
    }
  }
});

test('a rejected URL blocks the entire run before changing the admitted snapshot or sending any request', async () => {
  for (const url of ['https://192.0.2.1/', 'https://localhost/', 'https://user@alpha.example/']) {
    const input = 'one.example\n' + url + 'restricted?refs=base,private.example#fragment';
    const { entries } = parseDomainInput(input);
    assert.deepEqual(previewBulkTargets(entries), { targets: ['one.example'], rejected: 1 });
    const h = harness();
    assert.equal(await h.workflow.run(entries), null);
    assert.deepEqual(h.effects, []);
    assert.deepEqual(h.admittedInputs, []);
    assert.deepEqual(h.scan.results, []);
    assert.equal(retainedListInput(input, 'bulk'), '');
    assert.doesNotMatch(h.statuses.join(' '), /restricted|private\.example|fragment/u);
    h.scan.dispose();
  }
});

test('Bulk uses the submitted collection depth and unavailable profile throughout a run', async () => {
  const h = harness({
    fetchLookup: async (domain, mode) => {
      assert.equal(mode, 'deep');
      h.context({ mode: 'fast', profileSourceState: 'ready' });
      return response(domain);
    },
  });
  h.context({ mode: 'deep', profileSourceState: 'unavailable' });
  assert.deepEqual(await h.workflow.run(['one.example', 'two.example']), []);
  assert.equal(h.scan.results.length, 2);
  assert.ok(
    h.scan.results.every(
      (row) =>
        row.saved.scanDepth === 'deep' && row.saved.profileContext.sourceState === 'unavailable',
    ),
  );
  assert.match(h.statuses.at(-1)!, /Completed 2 of 2.*inconclusive/);
  assert.deepEqual(h.effects, ['begin:true', 'view']);
  h.scan.dispose();
});

test('Bulk rejects a concurrent run and cannot announce completion after cancellation or disposal', async () => {
  for (const stop of ['cancel', 'dispose'] as const) {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const h = harness({
      fetchLookup: async (domain) => {
        await held;
        return response(domain);
      },
    });
    const pending = h.workflow.run(['example.test']);
    assert.equal(await h.workflow.run(['other.test']), null);
    h.scan[stop]();
    release();
    assert.equal(await pending, null);
    assert.ok(h.statuses.every((message) => !message.startsWith('Completed')));
    h.scan.dispose();
  }
});

test('a new registration decision supersedes an older Deep row even when optional sources fall away', async () => {
  let dropped = false;
  const h = harness({ fetchLookup: async domain => {
    const original = response(domain);
    return dropped ? {
      ...original,
      availability: { ...original.availability, state: 'available', deepScanComplete: false },
      diagnostics: { ...original.diagnostics, rdap: { status: 'not_found' } },
    } : original;
  } });
  await h.workflow.run(['release.example'], true, false, 'deep');
  assert.equal(h.scan.results[0]?.availability, 'registered');
  dropped = true;
  assert.deepEqual(await h.workflow.run(['release.example'], false, true, 'deep'), []);
  assert.equal(h.scan.results[0]?.availability, 'available');
  assert.equal(h.scan.results[0]?.sourceCoverage.find(row => row.source === 'rdap')?.state, 'not_found');
  h.scan.dispose();
});
test('a failed rescan keeps the earlier row with its own check time, and a completed one takes a new time', async () => {
  let receivedAt = '2026-08-01T00:00:00.000Z', status = 200;
  const h = harness({ fetchLookup: (domain, mode, signal) => fetchCompactBulkLookup(domain, mode, signal, {
    fetch: async () => Response.json(status === 200 ? response(domain) : { error: 'Unavailable' }, { status }),
    now: () => Date.parse(receivedAt),
  }) });
  const checkedAt = async (replace: boolean, preservePrior: boolean) => {
    await h.workflow.run(['one.example'], replace, preservePrior);
    return h.scan.results.map(row => [row.status, row.saved.observedAt]);
  };
  assert.deepEqual(await checkedAt(true, false), [['complete', '2026-08-01T00:00:00.000Z']]);
  receivedAt = '2026-08-02T00:00:00.000Z'; status = 503;
  assert.deepEqual(await checkedAt(false, true), [['complete', '2026-08-01T00:00:00.000Z']]);
  receivedAt = '2026-08-03T00:00:00.000Z'; status = 200;
  assert.deepEqual(await checkedAt(false, true), [['complete', '2026-08-03T00:00:00.000Z']]);
  h.scan.dispose();
});

test('usage exhaustion stops queued Bulk requests without discarding settled rows or retrying', async () => {
  const calls: string[] = [];
  const waits: number[] = [];
  const h = harness({ fetchLookup: (domain, mode, signal) => fetchCompactBulkLookup(domain, mode, signal, {
    fetch: async () => {
      calls.push(domain);
      if (calls.length === 1) return Response.json(response(domain));
      return Response.json({ error: 'The 24-hour network-operation allowance is exhausted.', errorCode: 'NETWORK_USAGE_LIMITED' },
        { status: 429, headers: { 'Retry-After': '900' } });
    },
    wait: async ms => { waits.push(ms); },
  }) });
  const run = await h.workflow.run(['one.example', 'two.example', 'three.example'], true, false, 'deep');
  assert.equal(run, null);
  assert.deepEqual(calls, ['one.example', 'two.example']);
  assert.deepEqual(waits, []);
  assert.equal(h.scan.results[0]?.status, 'complete');
  assert.equal(h.scan.state.running, false);
  assert.match(h.statuses.at(-1)!, /24-hour network-operation allowance/);
  assert.doesNotMatch(h.statuses.at(-1)!, /Cancelled|Completed 3/);
  h.scan.dispose();
});

test('usage exhaustion stops an in-flight sibling before another target can start', async () => {
  const started: string[] = [];
  const h = harness({ fetchLookup: async (domain, _mode, signal) => {
    started.push(domain);
    if (domain === 'two.example') throw new BulkUsageLimitError('Monthly allowance exhausted.');
    return new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  } });
  assert.equal(await h.workflow.run(['one.example', 'two.example', 'three.example']), null);
  assert.deepEqual(started, ['one.example', 'two.example']);
  assert.equal(h.scan.state.completed, 0);
  assert.deepEqual(h.scan.results, []);
  assert.match(h.statuses.at(-1)!, /Monthly allowance exhausted/);
  h.scan.dispose();
});

test('Bulk retry retains stronger prior observations and reports the preservation', async () => {
  let fail = false;
  const h = harness({
    fetchLookup: async (domain) => {
      if (fail) throw new Error('Unavailable');
      return response(domain);
    },
  });
  await h.workflow.run(['example.test']);
  const original = h.scan.results[0];
  fail = true;
  const retained = await h.workflow.run(['example.test'], false, true);
  assert.equal(retained?.length, 1);
  assert.equal(h.scan.results[0]?.availability, original?.availability);
  assert.match(h.statuses.at(-1)!, /Attempted 1 of 1 lookups · 0 returned results · 1 failed/);
  assert.match(h.statuses.at(-1)!, /Retained 1 previous result/);
  assert.ok(h.effects.includes('begin:false'));
  h.scan.dispose();
});

test('a cancelled refresh describes retained coverage separately from completed requests', async () => {
  let hold = false;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const h = harness({ fetchLookup: async domain => {
    if (hold) await held;
    return response(domain);
  } });
  await h.workflow.run(['example.test']);
  const previous = structuredClone(h.scan.results);
  hold = true;
  const refresh = h.workflow.run(['example.test'], false, true);
  h.scan.cancel(); release();
  await refresh;
  assert.deepEqual(h.scan.results, previous);
  assert.match(h.statuses.at(-1)!, /^Cancelled after 0 of 1 lookups in this attempt\. 1 retained result remains available, including earlier evidence/u);
  assert.match(h.statuses.at(-1)!, /not a completed refresh/u);
  h.scan.dispose();
});

test('Bulk projection failure reports stopped work without exposing internal errors', async () => {
  const h = harness({
    provenance: () => {
      throw new Error('private detail');
    },
  });
  assert.equal(await h.workflow.run(['example.test']), null);
  assert.match(h.statuses.at(-1)!, /stopped unexpectedly.*Completed results remain available/);
  assert.doesNotMatch(h.statuses.join('\n'), /private detail/);
  assert.equal(h.scan.state.running, false);
  h.scan.dispose();
});
