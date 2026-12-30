// The files in fixtures/scheduled-monitor-protocol are fixed exchanges of protocol version 2, with every field that it has.
// Do not write them again from current code. A reply that no longer matches them needs a new protocol version.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { STANDARD_JSON_RESPONSE_BYTES } from '../lib/bounded-json-response.mts';
import { ENABLE_ENV, KEY_ENV, NAMESPACE_ENV } from '../lib/scheduled-monitor-configuration.mts';
import {
  decryptScheduledMonitorState,
  encryptScheduledMonitorState,
} from '../lib/scheduled-monitor-crypto.mts';
import { executeScheduledMonitorManagement } from '../lib/scheduled-monitor-management-http.mts';
import type { VersionedTextStore } from '../lib/versioned-text-store.mts';
import {
  mutateScheduledMonitoring,
  normalizeScheduledMonitoringResponse,
} from '../frontend/src/lib/scheduled-monitoring.ts';
import {
  SCHEDULED_MONITOR_PROTOCOL_VERSION,
  wrapScheduledMonitorCommand,
} from '../packages/monitoring/scheduled-monitor-command.mts';
import {
  createScheduledWatchlist,
  normalizeScheduledMonitorState,
  type ScheduledMonitorState,
} from '../packages/monitoring/scheduled-monitor-model.mts';
import {
  hostedWatchlistCommandEntry,
  MAX_SCHEDULED_MONITOR_REPLY_BYTES,
  publicHostedWatchlist,
  publicScheduledMonitorRecovery,
  readHostedMonitorState,
  SCHEDULED_MONITOR_PROTOCOL_SCHEMA,
  ScheduledMonitorProtocolError,
  scheduledMonitorPublicState,
  scheduledWatchlistContentPrecondition,
} from '../packages/monitoring/scheduled-monitor-protocol.mts';
import { planHostedWatchlistReplacement } from '../packages/monitoring/scheduled-watchlist-replacement.mts';
import {
  outstandingForReview,
  outstandingReviewToken,
} from '../packages/workspace/watchlist-outstanding.mts';
import { requiredValue } from './value-assertions.mts';

type Json = Record<string, any>;
const FIXTURES = new URL('./fixtures/scheduled-monitor-protocol/', import.meta.url);
const fixture = (name: string): Json => JSON.parse(readFileSync(new URL(name, FIXTURES), 'utf8'));
const releasedState = (): Json =>
  JSON.parse(
    readFileSync(
      new URL('./fixtures/cli-release-2.14.0/monitor-state-v1.json', import.meta.url),
      'utf8',
    ),
  ).scheduler;
const TOKENS = fixture('content-tokens-v1.json');
const [ALPHA, PAUSED, RUNNING] = [
  'watchlist-00000001',
  'watchlist-00000002',
  'watchlist-00000003',
] as const;
const NOW = '2026-07-11T12:00:00.000Z';
const KEY = Buffer.alloc(32, 7).toString('base64'),
  NAMESPACE = 'whoisleuth:scheduled-monitor:protocol-test';
const ENV = { [ENABLE_ENV]: '1', [KEY_ENV]: KEY, [NAMESPACE_ENV]: NAMESPACE };

/** The fixed reply with the token that each list must carry. Only the token was added after the reply was recorded. */
const withTokens = (reply: Json, tokens: Json): Json => ({
  ...reply,
  state: {
    ...reply.state,
    watchlists: reply.state.watchlists.map((item: Json) => ({
      ...item,
      contentToken: tokens[item.id],
    })),
  },
});

/** One deployment: the real command, storage and encryption path over a store in memory. */
function host(plaintext: Json) {
  let value = encryptScheduledMonitorState(plaintext, KEY, NAMESPACE),
    version = 1,
    opened = 0,
    writes = 0;
  const store: VersionedTextStore = {
    read: async () => ({ value, version: String(version) }),
    compareAndSet: async (_key, expected, next) => {
      if (expected !== String(version)) return false;
      value = next;
      version += 1;
      writes += 1;
      return true;
    },
  };
  const request = async (method: 'GET' | 'POST', body: string) => {
    const response = await executeScheduledMonitorManagement(method, body, {
      env: ENV,
      openStore: () => {
        opened += 1;
        return store;
      },
      now: () => Date.parse(NOW),
      randomUUID: () => 'generated-00000001',
    });
    return { status: response.statusCode, body: JSON.parse(response.body ?? '') as Json };
  };
  return {
    read: () => request('GET', ''),
    send: (body: unknown) => request('POST', JSON.stringify(body)),
    change: (command: object) => request('POST', JSON.stringify({ stateVersion: 2, command })),
    stored: () => value,
    plaintext: () => decryptScheduledMonitorState(value, KEY, NAMESPACE) as Json,
    counts: () => ({ opened, writes }),
  };
}

/** Adds a field that only storage knows to every object, and counts them. The model refuses any addition to a closed record. */
function withStorageFields(
  value: unknown,
  closed: readonly string[] = [],
): { value: any; count: number } {
  const added = { count: 0 };
  const visit = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(visit);
    if (!item || typeof item !== 'object') return item;
    added.count += 1;
    return {
      storageOnly: 'internal',
      ...Object.fromEntries(
        Object.entries(item).map(([key, child]) => [
          key,
          closed.includes(key) ? child : visit(child),
        ]),
      ),
    };
  };
  return { value: visit(value), count: added.count };
}

const storedState = (): ScheduledMonitorState =>
  normalizeScheduledMonitorState(fixture('stored-state-v2.json'));
const listOf = (reply: Json, id: string): Json =>
  requiredValue(reply.state.watchlists.find((item: Json) => item.id === id));

describe('the public form of hosted monitoring', () => {
  test('is protocol version 2 whatever version the stored state has', async () => {
    assert.equal(SCHEDULED_MONITOR_PROTOCOL_VERSION, 2);
    assert.equal(SCHEDULED_MONITOR_PROTOCOL_SCHEMA, 'whoisleuth.scheduled-monitor');
    assert.deepEqual(wrapScheduledMonitorCommand({ action: 'delete' }), {
      stateVersion: 2,
      command: { action: 'delete' },
    });
    // A state from 2.14 is stored version 1 and is read without being rewritten.
    for (const [stored, reply, tokens] of [
      [fixture('stored-state-v2.json'), fixture('read-response-v2.json'), TOKENS.read],
      [releasedState(), fixture('read-response-from-2.14.json'), TOKENS.released],
    ] as const) {
      const deployment = host(stored),
        before = deployment.stored();
      const read = await deployment.read();
      assert.equal(read.status, 200);
      assert.deepEqual(read.body, withTokens(reply, tokens));
      assert.equal(read.body.state.version, 2);
      assert.equal(deployment.stored(), before);
    }
  });

  test('names the shown content with a digest that anyone can check', () => {
    const canonical = (value: any): string =>
      Array.isArray(value)
        ? `[${value.map(canonical).join(',')}]`
        : value && typeof value === 'object'
          ? `{${Object.keys(value)
              .sort()
              .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
              .join(',')}}`
          : JSON.stringify(value);
    for (const [reply, tokens] of [
      [fixture('read-response-v2.json'), TOKENS.read],
      [fixture('replace-response-v2.json'), TOKENS.replaced],
      [fixture('read-response-from-2.14.json'), TOKENS.released],
    ] as const) {
      for (const item of reply.state.watchlists) {
        assert.equal(
          tokens[item.id],
          `watchlist-content-v1:${createHash('sha256').update(canonical(item)).digest('hex')}`,
        );
        // An earlier version 2 page calculates the same value from the reply.
        assert.equal(scheduledWatchlistContentPrecondition(item as never), tokens[item.id]);
      }
    }
  });

  test('a fixed replacement is accepted, answered and read back in the same form', async () => {
    const deployment = host(fixture('stored-state-v2.json'));
    const replaced = await deployment.send(fixture('replace-command-v2.json'));
    const expected = withTokens(fixture('replace-response-v2.json'), TOKENS.replaced);
    assert.equal(replaced.status, 200);
    assert.deepEqual(replaced.body, expected);
    assert.deepEqual(deployment.counts(), { opened: 1, writes: 1 });
    // What was saved is what was confirmed, for the host and for the page.
    const { action, id, ...read } = expected;
    const current = await deployment.read();
    assert.deepEqual([action, id, current.body], ['updated', PAUSED, read]);
    const page = requiredValue(normalizeScheduledMonitoringResponse(current.body));
    assert.deepEqual(JSON.parse(JSON.stringify(page.state)), expected.state);
    // The copy that was reviewed is gone, so the same command cannot replace the new one.
    const repeated = await deployment.send(fixture('replace-command-v2.json'));
    assert.deepEqual(
      [repeated.status, repeated.body.errorCode],
      [409, 'SCHEDULED_MONITOR_PRECONDITION_FAILED'],
    );
    assert.equal(deployment.counts().writes, 1);
  });

  test('keeps the fixed keys of changes awaiting review', async () => {
    const waiting = (reply: Json) =>
      Object.fromEntries(
        reply.state.watchlists.flatMap((item: Json) =>
          (item.entry.outstanding?.members ?? []).flatMap((member: any) => {
            const view = outstandingForReview(member, null);
            return view ? [[member.domain, outstandingReviewToken(view)]] : [];
          }),
        ),
      );
    assert.deepEqual(waiting(fixture('read-response-v2.json')), TOKENS.reviews);
    const deployment = host(fixture('stored-state-v2.json'));
    const reviewed = await deployment.change({
      action: 'review',
      id: ALPHA,
      reviews: [{ domain: 'beta.invalid', token: TOKENS.reviews['beta.invalid'] }],
    });
    assert.deepEqual([reviewed.status, reviewed.body.action], [200, 'reviewed']);
    assert.deepEqual(Object.keys(waiting((await deployment.read()).body)), ['alpha.invalid']);
  });

  test('refuses other envelope versions before storage is opened', async () => {
    const deployment = host(fixture('stored-state-v2.json')),
      before = deployment.stored();
    const command = { action: 'update', id: PAUSED, enabled: true };
    for (const stateVersion of [1, 3, '2', null, undefined]) {
      const refused = await deployment.send({ stateVersion, command });
      assert.deepEqual(
        [refused.status, refused.body.errorCode],
        [409, 'SCHEDULED_MONITOR_VERSION_MISMATCH'],
      );
    }
    assert.deepEqual(deployment.counts(), { opened: 0, writes: 0 });
    assert.equal(deployment.stored(), before);
    assert.equal((await deployment.send({ stateVersion: 2, command })).status, 200);
  });
});

describe('what limits a value is read before any field is left out', () => {
  const CHECKED = '2026-07-10T01:02:03.000Z';
  const row = (qualification: Json = {}): Json => ({
    domain: 'test.example',
    scanDepth: 'fast',
    availability: 'registered',
    observedAt: CHECKED,
    registrationSource: 'rdap',
    registrarName: 'One',
    ...qualification,
  });
  const deep = (qualification: Json = {}): Json =>
    row({ scanDepth: 'deep', hasMx: true, hasSpf: true, hasDmarc: false, ...qualification });
  const coverage = (...rows: [string, string][]) => ({
    sourceCoverage: rows.map(([source, state]) => ({ source, state })),
  });
  const entryOf = (...results: Json[]): Json => ({
    updatedAt: CHECKED,
    results,
    baseline: [],
    history: [],
  });
  const cases: readonly (readonly [string, Json, Json])[] = [
    // The unlimited rows show that the checks below can fail.
    ['no limit', row(), { observedAt: CHECKED, registrarName: 'One' }],
    [
      'a complete source',
      row(coverage(['rdap', 'complete'])),
      { observedAt: CHECKED, registrarName: 'One' },
    ],
    [
      'mail from complete DNS',
      deep(coverage(['rdap', 'complete'], ['dns', 'complete'])),
      { registrarName: 'One', hasMx: true, hasSpf: true, hasDmarc: false },
    ],
    [
      'a time of receipt',
      row({ observedAtBasis: 'receipt' }),
      { observedAt: undefined, registrarName: 'One' },
    ],
    [
      'an unknown kind of time',
      row({ observedAtBasis: 'bad' }),
      { observedAt: undefined, registrarName: 'One' },
    ],
    [
      'an empty kind of time',
      row({ observedAtBasis: null }),
      { observedAt: undefined, registrarName: 'One' },
    ],
    ['no time', row({ observedAt: undefined }), { observedAt: undefined, registrarName: 'One' }],
    [
      'a partial source',
      row(coverage(['rdap', 'partial'])),
      { observedAt: CHECKED, registrarName: null },
    ],
    [
      'a partial decision',
      row(coverage(['rdap', 'complete'], ['availability', 'partial'])),
      { registrarName: null },
    ],
    [
      'another supplier than the complete source',
      row({
        registrationFieldSources: { registrarName: 'whois' },
        ...coverage(['rdap', 'complete'], ['whois', 'partial']),
      }),
      { registrarName: null },
    ],
    [
      'mail from partial DNS',
      deep(coverage(['rdap', 'complete'], ['dns', 'partial'])),
      { registrarName: 'One', hasMx: null, hasSpf: null, hasDmarc: null },
    ],
    [
      'mail that only its own row calls settled',
      deep({ qualifiedMailFlags: ['hasMx'], ...coverage(['dns', 'partial']) }),
      { registrarName: null, hasMx: null },
    ],
  ];
  const picked = (record: Json, expected: Json) =>
    Object.fromEntries(Object.keys(expected).map((key) => [key, record[key]]));

  test('in a create and a replace command, and nothing about the limit is stored', async () => {
    for (const [label, result, expected] of cases) {
      const entry = entryOf(result),
        deployment = host(fixture('stored-state-v2.json'));
      const replaced = await deployment.change({
        action: 'update',
        id: PAUSED,
        entry,
        expectedContent: TOKENS.read[PAUSED],
      });
      const created = await deployment.change({
        action: 'create',
        name: 'New list',
        entry,
        intervalHours: 24,
      });
      assert.deepEqual([replaced.status, created.status], [200, 200], label);
      // The storage model alone decides what a row supports. The protocol only adds its own limits.
      const model = JSON.parse(
        JSON.stringify(
          createScheduledWatchlist({
            id: 'generated-00000001',
            name: 'New list',
            entry,
            intervalHours: 24,
            now: NOW,
          }),
        ),
      );
      const stored = deployment.plaintext();
      assert.deepEqual(
        stored.watchlists.find((item: Json) => item.id === 'generated-00000001'),
        model,
        label,
      );
      for (const id of [PAUSED, 'generated-00000001']) {
        const saved = stored.watchlists.find((item: Json) => item.id === id).entry,
          sent = listOf(created.body, id).entry;
        for (const record of [
          saved.results[0],
          sent.results[0],
          { observedAt: expected.observedAt, ...saved.baseline[0] },
        ]) {
          assert.deepEqual(picked(record, expected), expected, label);
        }
      }
      assert.doesNotMatch(
        JSON.stringify([stored, replaced.body, created.body]),
        /observedAtBasis|sourceCoverage|qualified/u,
        label,
      );
    }
  });

  test('in a reply, and in the content that a page calculates for a host without tokens', () => {
    const reply = (qualification: Json) => {
      const next = fixture('read-response-v2.json'),
        list = listOf(next, PAUSED);
      Object.assign(list.entry.results[0], { observedAt: CHECKED, ...qualification });
      return listOf(requiredValue(normalizeScheduledMonitoringResponse(next)) as Json, PAUSED);
    };
    const dated = reply({}),
      received = reply({ observedAtBasis: 'receipt' }),
      undated = reply({ observedAt: undefined }),
      partial = reply(coverage(['rdap', 'partial']));
    assert.deepEqual(
      [dated, received, undated].map((item) => item.entry.results[0].observedAt),
      [CHECKED, undefined, undefined],
    );
    assert.deepEqual(
      [dated, partial].map((item) => item.entry.results[0].registrarName),
      ['Example Registrar', null],
    );
    assert.equal(received.contentToken, undated.contentToken);
    assert.equal(new Set([dated, received, partial].map((item) => item.contentToken)).size, 3);
  });

  test('a stored limit that version 2 cannot name stops the reply', () => {
    const state = storedState(),
      list = requiredValue(state.watchlists[1]);
    for (const limit of [
      { observedAtBasis: 'receipt' },
      { observedAtBasis: 'bad' },
      coverage(['rdap', 'partial']),
    ]) {
      for (const part of ['results', 'baseline'] as const) {
        const limited = structuredClone(list) as any;
        Object.assign(limited.entry[part][0], limit);
        assert.throws(() => publicHostedWatchlist(state, limited), ScheduledMonitorProtocolError);
      }
    }
    assert.throws(
      () =>
        publicHostedWatchlist(state, {
          ...list,
          entry: { ...list.entry, membershipRecovery: 'legacy_overflow' },
        } as never),
      ScheduledMonitorProtocolError,
    );
  });

  test('a paused older list and an over-long list are refused, and extra rows are not read', async () => {
    const deployment = host(fixture('stored-state-v2.json')),
      before = deployment.stored();
    const many = Array.from({ length: 101 }, (_, index) =>
      row({ domain: `item-${index}.example` }),
    );
    for (const entry of [
      { ...entryOf(row()), membershipRecovery: 'legacy_overflow' },
      entryOf(...many),
      entryOf(row(), row()),
      entryOf(row({ domain: 'invalid' })),
      entryOf(),
      null,
    ]) {
      for (const command of [
        { action: 'create', name: 'New list', entry, intervalHours: 24 },
        { action: 'update', id: PAUSED, entry, expectedContent: TOKENS.read[PAUSED] },
      ]) {
        const refused = await deployment.change(command);
        assert.deepEqual(
          [refused.status, refused.body.errorCode],
          [400, 'SCHEDULED_MONITOR_INVALID_REQUEST'],
        );
      }
    }
    assert.equal(deployment.stored(), before);
    const unread = Array.from({ length: 101 }, () => ({
      get domain(): string {
        throw new Error('An extra row was read.');
      },
    }));
    assert.throws(() => hostedWatchlistCommandEntry(entryOf(...unread)), /limited to 100 domains/u);
    const state = storedState(),
      list = requiredValue(state.watchlists[1]);
    assert.throws(
      () =>
        publicHostedWatchlist(state, {
          ...list,
          entry: { ...list.entry, results: unread },
        } as never),
      ScheduledMonitorProtocolError,
    );
  });
});

describe('stored data stays out of the public form', () => {
  test('a field that only storage knows is never sent, at any level', () => {
    const state = storedState(),
      expected = withTokens(fixture('read-response-v2.json'), TOKENS.read);
    let count = 0;
    for (const watchlist of state.watchlists) {
      const changed = withStorageFields(watchlist);
      count += changed.count;
      const sent = JSON.parse(JSON.stringify(publicHostedWatchlist(state, changed.value)));
      assert.deepEqual(sent, listOf(expected, watchlist.id));
    }
    assert.ok(count >= 40, `Only ${count} objects had a storage field`);
  });

  test('a field that version 2 does not define is not saved from a command', async () => {
    const plain = host(fixture('stored-state-v2.json')),
      extended = host(fixture('stored-state-v2.json'));
    const command = fixture('replace-command-v2.json').command,
      changed = withStorageFields(command.entry, ['webCollectionQuality']);
    assert.ok(changed.count >= 10, `Only ${changed.count} objects had a storage field`);
    changed.value.outstanding = fixture('stored-state-v2.json').watchlists[0].entry.outstanding;
    const replies = [
      await plain.change(command),
      await extended.change({ ...command, entry: changed.value }),
    ];
    assert.deepEqual(replies[1], replies[0]);
    assert.deepEqual(extended.plaintext(), plain.plaintext());
    assert.doesNotMatch(JSON.stringify(extended.plaintext()), /storageOnly/u);
  });

  test('a value that version 2 does not define stops the reply instead of being left out', () => {
    const state = storedState(),
      alpha = requiredValue(state.watchlists[0]);
    const refuses = (label: string, edit: (list: any) => void) => {
      const list = structuredClone(alpha) as any;
      edit(list);
      assert.throws(() => publicHostedWatchlist(state, list), ScheduledMonitorProtocolError, label);
    };
    const change = (list: any) => list.entry.history[1].changes[0];
    const member = (list: any) => list.entry.outstanding.members[0];
    const cases: Record<string, (list: any) => void> = {
      'changed field': (list) => {
        change(list).field = 'certificateIssuer';
      },
      'change kind': (list) => {
        change(list).kind = 'certificate_changed';
      },
      'change source': (list) => {
        change(list).source = 'registry';
      },
      'change time': (list) => {
        change(list).observedAt = '2026-07-09T12:00:00Z';
      },
      'check mode': (list) => {
        list.entry.history[1].mode = 'scheduled';
      },
      'missing count': (list) => {
        delete list.entry.history[1].conclusiveCount;
      },
      'too many checks': (list) => {
        list.entry.history = Array(7).fill(list.entry.history[0]);
      },
      'too many domains': (list) => {
        list.entry.results = Array(101).fill(list.entry.results[0]);
      },
      'score type': (list) => {
        list.entry.results[0].riskScore = '61';
      },
      'scan depth': (list) => {
        list.entry.results[0].scanDepth = 'full';
      },
      'missing availability': (list) => {
        delete list.entry.baseline[0].availability;
      },
      'page summary version': (list) => {
        list.entry.results[0].httpSummaryVersion = 2;
      },
      'collection quality version': (list) => {
        list.entry.results[0].webCollectionQuality.version = 2;
      },
      'earlier changes': (list) => {
        list.entry.outstanding.earlier = 'partial';
      },
      'waiting field': (list) => {
        member(list).changes[0].field = 'certificateIssuer';
      },
      'shortened field': (list) => {
        member(list).shortened[0].fields.push('certificateIssuer');
      },
      'waiting value': (list) => {
        member(list).changes[0].steps[0].value = { name: 'Registrar' };
      },
      'too many values': (list) => {
        member(list).changes[0].steps = Array(5).fill(member(list).changes[0].steps[0]);
      },
      'private Brand': (list) => {
        member(list).reviews[0].brandProfileId = 'example-brand';
      },
      status: (list) => {
        list.status = 'waiting';
      },
      interval: (list) => {
        list.intervalHours = 48;
      },
    };
    for (const [label, edit] of Object.entries(cases)) refuses(label, edit);
    assert.doesNotThrow(() => publicHostedWatchlist(state, structuredClone(alpha)));
  });

  test('recovery counts keep the eight kinds that version 2 names', () => {
    const categories = {
      invalidWatchlists: 1,
      duplicateIdentifiers: 0,
      duplicateNames: 2,
      truncatedInputs: 0,
      normalisedWatchlists: 0,
      invalidActiveRuns: 0,
      releasedMalformedLeases: 0,
      resetInconsistentStatuses: 0,
    };
    const report = { version: 1 as const, recoveredItems: 3, categories };
    assert.deepEqual(publicScheduledMonitorRecovery(report), report);
    assert.deepEqual(
      publicScheduledMonitorRecovery({
        ...report,
        recoveredItems: 7,
        categories: { ...categories, rebuiltIndexes: 4 },
      } as never),
      report,
    );
    assert.equal(publicScheduledMonitorRecovery(null), null);
  });
});

describe('the content token', () => {
  const tokenOf = (state: ScheduledMonitorState, id: string) =>
    requiredValue(scheduledMonitorPublicState(state).watchlists.find((item) => item.id === id))
      .contentToken;

  test('changes with anything that the reply shows, and with nothing else', () => {
    const base = storedState(),
      before = tokenOf(base, RUNNING);
    const edited = (edit: (state: any) => void) => {
      const next = structuredClone(base);
      edit(next);
      return tokenOf(next, RUNNING);
    };
    const shown: ((state: any) => void)[] = [
      (state) => {
        state.activeRun = null;
      },
      (state) => {
        state.activeRun.cursor = 0;
        state.activeRun.results = [];
        state.activeRun.lease.cursor = 0;
      },
      (state) => {
        state.activeRun.lease = null;
      },
      (state) => {
        state.watchlists[2].lastRunAt = NOW;
      },
      (state) => {
        state.watchlists[2].prunedHistoryEvents = 1;
      },
      (state) => {
        state.watchlists[2].entry.history[0].conclusiveCount = 1;
      },
      (state) => {
        state.watchlists[2].entry.results[1].registrarName = 'Another Registrar';
      },
      (state) => {
        state.watchlists[2].entry.outstanding = { from: null, earlier: 'unknown', members: [] };
      },
    ];
    const tokens = shown.map(edited);
    assert.equal(new Set([before, ...tokens]).size, shown.length + 1);
    // A renewed lease, another list and a stored creation time are not part of what was reviewed.
    for (const edit of [
      (state: any) => {
        state.activeRun.lease.expiresAt = '2026-07-10T13:00:00.000Z';
      },
      (state: any) => {
        state.activeRun.updatedAt = NOW;
      },
      (state: any) => {
        state.watchlists[0].name = 'Renamed';
      },
      (state: any) => {
        state.watchlists[2].createdAt = NOW;
      },
    ])
      assert.equal(edited(edit), before);
  });

  test('is required for every replacement and deletion, and is checked before anything is written', async () => {
    const deployment = host(fixture('stored-state-v2.json')),
      before = deployment.stored();
    const { entry } = fixture('replace-command-v2.json').command,
      token = TOKENS.read[PAUSED];
    const replacement = { action: 'update', id: PAUSED, entry };
    const refused = async (command: object, status: number, code: string) => {
      const reply = await deployment.change(command);
      assert.deepEqual(
        [reply.status, reply.body.errorCode],
        [status, `SCHEDULED_MONITOR_${code}`],
        JSON.stringify({ ...command, entry: undefined }),
      );
      if (status === 409) assert.match(reply.body.error, /nothing was (?:changed|deleted)/iu);
      assert.ok(reply.body.error.length <= 300);
    };
    for (const command of [
      replacement,
      { ...replacement, enabled: true },
      { ...replacement, name: 'Renamed', intervalHours: 12 },
      { action: 'delete', id: PAUSED },
    ]) {
      await refused(command, 409, 'PRECONDITION_FAILED');
      // Another list's token, an earlier copy's, and one from a release that names content in another way.
      for (const expectedContent of [
        TOKENS.read[ALPHA],
        TOKENS.replaced[PAUSED],
        token.replace('-v1:', '-v2:'),
      ]) {
        await refused({ ...command, expectedContent }, 409, 'PRECONDITION_FAILED');
      }
      for (const expectedContent of [
        null,
        '',
        1,
        {},
        [token],
        `${token}0`,
        token.toUpperCase(),
        'revision:1',
      ]) {
        await refused({ ...command, expectedContent }, 400, 'INVALID_REQUEST');
      }
    }
    assert.equal(deployment.stored(), before);
    assert.equal(deployment.counts().writes, 0);

    // A change of settings alone may leave it out. When it is there, it is checked in the same way.
    await refused(
      { action: 'update', id: PAUSED, enabled: true, expectedContent: TOKENS.read[ALPHA] },
      409,
      'PRECONDITION_FAILED',
    );
    const renamed = await deployment.change({ action: 'update', id: PAUSED, name: 'Renamed' });
    assert.equal(renamed.status, 200);
    const next = listOf(renamed.body, PAUSED).contentToken;
    assert.notEqual(next, token);
    await refused({ ...replacement, expectedContent: token }, 409, 'PRECONDITION_FAILED');
    assert.equal((await deployment.change({ ...replacement, expectedContent: next })).status, 200);
    const current = listOf((await deployment.read()).body, PAUSED).contentToken;
    assert.equal(
      (await deployment.change({ action: 'delete', id: PAUSED, expectedContent: current })).body
        .action,
      'deleted',
    );
  });

  test('is returned unread by the page, and calculated only for a host that sends none', async () => {
    const reply = withTokens(fixture('read-response-v2.json'), TOKENS.read);
    const read = (tokens: (id: string, index: number) => unknown) =>
      normalizeScheduledMonitoringResponse({
        ...reply,
        state: {
          ...reply.state,
          watchlists: reply.state.watchlists.map((item: Json, index: number) => ({
            ...item,
            contentToken: tokens(item.id, index),
          })),
        },
      });
    // The page does not depend on the form of the token.
    const later = requiredValue(read((id) => `another-form/${id}`)),
      hosted = requiredValue(later.state.watchlists[0]);
    const plan = planHostedWatchlistReplacement({
      hosted,
      localEntry: { ...hosted.entry, domainMetadata: [] },
      now: NOW,
    });
    assert.equal(plan.expectedContent, `another-form/${ALPHA}`);
    const sent: Json[] = [];
    await assert.rejects(
      mutateScheduledMonitoring(
        { action: 'update', id: plan.id, entry: plan.entry, expectedContent: plan.expectedContent },
        async (_input, options) => {
          sent.push(JSON.parse(String(options?.body)));
          return new Response('{}', { status: 503 });
        },
      ),
    );
    assert.deepEqual(
      sent.map((body) => [body.stateVersion, body.command.expectedContent]),
      [[2, plan.expectedContent]],
    );

    // An earlier version 2 host sends no token and compares the digest of its reply.
    const earlier = requiredValue(
      normalizeScheduledMonitoringResponse(fixture('read-response-v2.json')),
    );
    assert.deepEqual(
      Object.fromEntries(earlier.state.watchlists.map((item) => [item.id, item.contentToken])),
      TOKENS.read,
    );
    for (const damaged of [null, '', 7, {}, 'two words', 'x'.repeat(129), 'control\u0007'])
      assert.equal(
        read(() => damaged),
        null,
      );
    assert.equal(
      read((id, index) => (index ? TOKENS.read[id] : undefined)),
      null,
    );
  });
});

describe('a page that reads a reply', () => {
  test('never hides a list that it cannot read', () => {
    const { state } = withTokens(fixture('read-response-v2.json'), TOKENS.read);
    const read = (edit: (lists: Json[]) => void) => {
      const next = structuredClone(state);
      edit(next.watchlists);
      return readHostedMonitorState(next);
    };
    assert.equal(read(() => {})?.watchlists.length, 3);
    for (const edit of [
      (lists: Json[]) => {
        lists[1]!.status = 'waiting';
      },
      (lists: Json[]) => {
        lists[1]!.domainCount = 2;
      },
      (lists: Json[]) => {
        lists[1]!.intervalHours = 48;
      },
      (lists: Json[]) => {
        delete lists[1]!.entry.results;
      },
      (lists: Json[]) => {
        lists[0]!.entry.outstanding.earlier = 'partial';
      },
      (lists: Json[]) => {
        lists.push(
          ...Array.from({ length: 18 }, (_, index) => ({
            ...lists[1]!,
            id: `watchlist-1${String(index).padStart(7, '0')}`,
            name: `List ${index}`,
          })),
        );
      },
    ])
      assert.equal(read(edit), null);
  });

  test('has room for the largest state that a host can store', () => {
    assert.equal(MAX_SCHEDULED_MONITOR_REPLY_BYTES, STANDARD_JSON_RESPONSE_BYTES);
    assert.equal(MAX_SCHEDULED_MONITOR_REPLY_BYTES, 2 * 1024 * 1024);
  });
});

/**
 * Runs a host whose own modules were edited while they loaded, as a later release might change them. The probe is a separate
 * process, so neither the edited modules nor their coverage reach this one.
 */
function editedHost(
  edits: Readonly<Record<string, readonly (readonly [string, string])[]>>,
  body: string,
): Json {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const hooks = `import { registerHooks } from 'node:module';
    const edits = ${JSON.stringify(edits)};
    registerHooks({ load(url, context, next) {
      const loaded = next(url, context), name = Object.keys(edits).find(path => url.endsWith('/' + path));
      if (!name) return loaded;
      let source = Buffer.from(loaded.source).toString('utf8');
      for (const [from, to] of edits[name]) {
        if (source.split(from).length !== 2) throw new Error('Expected one place to edit in ' + name + ': ' + from);
        source = source.replace(from, () => to);
      }
      delete edits[name];
      return { ...loaded, source };
    } });
    process.on('exit', () => { if (Object.keys(edits).length) process.exitCode = 97; });`;
  const probe = `
    import { readFileSync } from 'node:fs';
    import { decryptScheduledMonitorState, encryptScheduledMonitorState } from './lib/scheduled-monitor-crypto.mts';
    import { executeScheduledMonitorManagement } from './lib/scheduled-monitor-management-http.mts';
    const fixture = name => JSON.parse(readFileSync('./test/fixtures/scheduled-monitor-protocol/' + name, 'utf8'));
    const env = ${JSON.stringify(ENV)}, key = ${JSON.stringify(KEY)}, namespace = ${JSON.stringify(NAMESPACE)};
    let value, writes = 0;
    const save = state => { value = encryptScheduledMonitorState(state, key, namespace); };
    const plaintext = () => decryptScheduledMonitorState(value, key, namespace);
    const openStore = () => ({ read: async () => ({ value, version: String(writes) }), compareAndSet: async (_key, _version, next) => { value = next; writes += 1; return true; } });
    const request = async (method, body) => {
      const response = await executeScheduledMonitorManagement(method, body, { env, openStore, now: () => ${Date.parse(NOW)} });
      return { status: response.statusCode, body: JSON.parse(response.body) };
    };
    const read = () => request('GET', ''), send = body => request('POST', JSON.stringify(body));
    ${body}`;
  const { NODE_V8_COVERAGE: _coverage, ...env } = process.env;
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      `data:text/javascript,${encodeURIComponent(hooks)}`,
      '--input-type=module',
      '--eval',
      probe,
    ],
    {
      cwd: root,
      encoding: 'utf8',
      timeout: 30_000,
      maxBuffer: 4 * 1024 * 1024,
      env,
    },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

describe('a later change to storage alone', () => {
  const MODEL = 'packages/monitoring/scheduled-monitor-model.mts',
    CONTRACT = 'packages/contracts/monitoring-portability.mts';

  test('leaves the fixed exchange as it is, and admits no setting that version 2 lacks', () => {
    const result = editedHost(
      {
        [CONTRACT]: [
          ['SCHEDULED_MONITOR_SCHEMA_VERSION = 2;', 'SCHEDULED_MONITOR_SCHEMA_VERSION = 3;'],
          [
            'Object.freeze([1, SCHEDULED_MONITOR_SCHEMA_VERSION])',
            'Object.freeze([1, 2, SCHEDULED_MONITOR_SCHEMA_VERSION])',
          ],
        ],
        [MODEL]: [
          ['Object.freeze([6, 12, 24, 168])', 'Object.freeze([6, 12, 24, 48, 168])'],
          ['  return result as T;', '  return { ...result, storageOnly: true } as T;'],
          [
            '    updatedAt: normalized.updatedAt,',
            '    storageOnly: true, updatedAt: normalized.updatedAt,',
          ],
          [
            '    sources: scheduledSources(entry.results),',
            '    storageOnly: true, sources: scheduledSources(entry.results),',
          ],
        ],
      },
      `
      const { hostedWatchlistCommandEntry } = await import('./packages/monitoring/scheduled-monitor-protocol.mts');
      save(fixture('stored-state-v2.json'));
      const first = await read(), command = fixture('replace-command-v2.json');
      const original = value;
      const refused = [
        await send({ ...command, stateVersion: 3 }),
        await send({ stateVersion: 2, command: { action: 'update', id: ${JSON.stringify(PAUSED)}, intervalHours: 48 } }),
        await send({ stateVersion: 2, command: { ...command.command, intervalHours: 48 } }),
      ];
      const unchanged = value === original && writes === 0;
      const replaced = await send(command);
      console.log(JSON.stringify({ first, refused, unchanged, replaced, second: await read(), stored: plaintext(), sent: hostedWatchlistCommandEntry(command.command.entry) }));
    `,
    );
    // The edits took effect in storage.
    assert.equal(result.stored.version, 3);
    assert.ok(
      result.stored.watchlists.every(
        (item: Json) =>
          item.storageOnly &&
          item.entry.storageOnly &&
          item.entry.results.every((row: Json) => row.storageOnly),
      ),
    );
    // None of them reached a reply, a token, a refusal or a page's own command.
    const read = withTokens(fixture('read-response-v2.json'), TOKENS.read),
      replaced = withTokens(fixture('replace-response-v2.json'), TOKENS.replaced);
    assert.deepEqual(result.first.body.state, read.state);
    assert.deepEqual(
      [result.replaced.status, result.replaced.body.action, result.replaced.body.state],
      [200, 'updated', replaced.state],
    );
    assert.deepEqual(result.second.body.state, replaced.state);
    assert.deepEqual(
      result.refused.map((item: Json) => [item.status, item.body.errorCode]),
      Array(3).fill([409, 'SCHEDULED_MONITOR_VERSION_MISMATCH']),
    );
    assert.equal(result.unchanged, true);
    assert.deepEqual(
      result.sent,
      JSON.parse(
        JSON.stringify(
          hostedWatchlistCommandEntry(fixture('replace-command-v2.json').command.entry),
        ),
      ),
    );
  });

  test('stops at evidence that version 2 has no word for, before anything is saved', () => {
    const result = editedHost(
      {
        'packages/workspace/watchlist-history.mts': [
          [
            "  riskScore: 'Risk score',\n};",
            "  riskScore: 'Risk score', hasCertificate: 'Certificate',\n};",
          ],
        ],
      },
      `
      const state = fixture('stored-state-v2.json'), [alpha] = state.watchlists;
      alpha.entry.history[1].changes.push({ domain: 'alpha.invalid', field: 'hasCertificate', before: false, after: true, kind: 'field_changed', tone: 'neutral' });
      save(state);
      const original = value, tokens = fixture('content-tokens-v1.json').read;
      const replies = [await read(), ...await Promise.all([
        { action: 'update', id: ${JSON.stringify(PAUSED)}, enabled: true },
        { action: 'delete', id: ${JSON.stringify(PAUSED)}, expectedContent: tokens[${JSON.stringify(PAUSED)}] },
        { action: 'delete', id: ${JSON.stringify(ALPHA)}, expectedContent: tokens[${JSON.stringify(ALPHA)}] },
      ].map(command => send({ stateVersion: 2, command })))];
      const { normalizeScheduledMonitorState } = await import('./packages/monitoring/scheduled-monitor-model.mts');
      const kept = normalizeScheduledMonitorState(plaintext()).watchlists[0].entry.history[1].changes.at(-1).field;
      console.log(JSON.stringify({ replies, unchanged: value === original && writes === 0, kept }));
    `,
    );
    assert.equal(result.kept, 'hasCertificate');
    for (const reply of result.replies) {
      assert.deepEqual(
        [reply.status, reply.body.errorCode],
        [409, 'SCHEDULED_MONITOR_VERSION_MISMATCH'],
      );
      assert.match(reply.body.error, /nothing was changed.*reload the page/iu);
      assert.ok(reply.body.error.length <= 300);
    }
    assert.equal(result.unchanged, true);
  });

  test('refuses a change whose confirmation would be too large to read', () => {
    const result = editedHost(
      {
        'packages/monitoring/scheduled-monitor-protocol.mts': [
          [
            'MAX_SCHEDULED_MONITOR_REPLY_BYTES = 2 * 1024 * 1024;',
            'MAX_SCHEDULED_MONITOR_REPLY_BYTES = 11 * 1024;',
          ],
        ],
      },
      `
      save(fixture('stored-state-v2.json'));
      const original = value, paused = await send({ stateVersion: 2, command: { action: 'update', id: ${JSON.stringify(PAUSED)}, enabled: true } });
      const unchanged = value === original && writes === 0;
      const smaller = await send({ stateVersion: 2, command: { action: 'delete', id: ${JSON.stringify(ALPHA)}, expectedContent: fixture('content-tokens-v1.json').read[${JSON.stringify(ALPHA)}] } });
      console.log(JSON.stringify({ paused, unchanged, smaller: smaller.status }));
    `,
    );
    assert.deepEqual(
      [result.paused.status, result.paused.body.errorCode, result.unchanged],
      [409, 'SCHEDULED_MONITOR_LIMIT_REACHED', true],
    );
    assert.match(result.paused.body.error, /nothing was changed/iu);
    // Removing the large list is how a person recovers, so it stays possible.
    assert.equal(result.smaller, 200);
  });
});
