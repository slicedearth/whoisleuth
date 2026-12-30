import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  createBrowserWorkspaceEncryption,
  unlockBrowserWorkspaceEncryption,
} from '../frontend/src/lib/browser-workspace-encryption.ts';
import { clearConsoleWorkflowState } from '../frontend/src/lib/console-workflow-state.ts';
import {
  clearMonitorChoiceKey,
  createMonitorChoiceKey,
  MONITOR_CHOICE_LIFETIME_MS,
  monitorChoiceKeyExpiry,
  readMonitorChoiceKey,
} from '../frontend/src/lib/monitor-choice-key.ts';
import {
  compareMonitorChoice,
  createMonitorChoiceNote,
  monitorChoiceDelivery,
  readMonitorChoiceNote,
  type MonitorChoice,
} from '../frontend/src/lib/monitor-choice-note.ts';
import type { ScheduledWatchlist } from '../frontend/src/lib/scheduled-monitoring.ts';
import { MAX_MONITOR_CHOICE_NOTE_BYTES } from '../packages/contracts/monitoring-portability.mts';
import { scheduledWatchlistContentPrecondition } from '../packages/monitoring/scheduled-monitor-protocol.mts';
import {
  normalizeWatchlistEntry,
  type WatchlistEntry,
} from '../packages/workspace/watchlist-history.mts';

const CHECKED = '2026-07-16T12:00:00.000Z';
const NOW = Date.parse(CHECKED);
const HOUR = 3_600_000;
const LATER = '2026-07-16T13:00:00.000Z';
const FIRST = '00000000-0000-4000-8000-000000000001';
const SECOND = '00000000-0000-4000-8000-000000000002';
const PASSPHRASE = 'reserved example passphrase';
const UNSEALED = Promise.resolve(null);

function entry(domains: string[], updatedAt = CHECKED): WatchlistEntry {
  return normalizeWatchlistEntry({
    updatedAt,
    baseline: [],
    history: [],
    results: domains.map((domain) => ({
      domain,
      scanDepth: 'fast',
      availability: 'registered',
      mutationTypes: [],
    })),
  });
}

function hostedCopy(
  domains: string[],
  overrides: Partial<ScheduledWatchlist> = {},
): ScheduledWatchlist {
  const { domainMetadata: _local, ...evidence } = entry(domains);
  return {
    id: 'hosted-watchlist01',
    name: 'Priority domains',
    enabled: true,
    intervalHours: 24,
    revision: 1,
    domainCount: domains.length,
    updatedAt: CHECKED,
    nextRunAt: null,
    lastRunAt: null,
    status: 'idle',
    lastError: null,
    prunedHistoryEvents: 0,
    entry: evidence,
    progress: null,
    contentToken: 'reviewed-copy/1',
    ...overrides,
  };
}

function tabStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
}

async function withSessionStorage(descriptor: PropertyDescriptor, use: () => Promise<void>) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', descriptor);
  try {
    await use();
  } finally {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
}

const newKey = () => createMonitorChoiceKey('default', UNSEALED, NOW, tabStorage());
const saved = entry(['alpha.invalid', 'gamma.invalid']);
const replacement: MonitorChoice = {
  localName: 'Priority domains',
  entry: saved,
  hosted: hostedCopy(['alpha.invalid', 'beta.invalid']),
  intervalHours: 168,
  delivery: 'not_accepted',
};
const schedule: MonitorChoice = { ...replacement, hosted: null };

async function compared(
  choice: MonitorChoice,
  hosted: ScheduledWatchlist[],
  lists: Record<string, WatchlistEntry> = { 'Priority domains': saved },
  at = NOW,
) {
  const kept = await newKey();
  const note = await readMonitorChoiceNote(
    kept.key,
    await createMonitorChoiceNote(kept, choice, NOW),
    NOW,
  );
  return compareMonitorChoice(kept.key, note, hosted, lists, at);
}

describe('the tab key for comparison notes', () => {
  test('opens the latest note after a reload, only in its workspace', async () => {
    const storage = tabStorage();
    assert.equal(monitorChoiceKeyExpiry(FIRST, NOW, storage), null);
    assert.equal(await readMonitorChoiceKey(FIRST, UNSEALED, NOW, storage), null);
    const earlier = await createMonitorChoiceNote(
      await createMonitorChoiceKey(FIRST, UNSEALED, NOW, storage),
      replacement,
      NOW,
    );
    const text = await createMonitorChoiceNote(
      await createMonitorChoiceKey(FIRST, UNSEALED, NOW, storage),
      replacement,
      NOW,
    );
    assert.equal(storage.values.size, 1);
    const reloaded = await readMonitorChoiceKey(FIRST, UNSEALED, NOW, storage);
    assert.ok(reloaded);
    assert.equal(reloaded.extractable, false);
    assert.equal((await readMonitorChoiceNote(reloaded, text, NOW)).action, 'replace');
    // Each note has its own key, so an earlier key is never used again.
    await assert.rejects(readMonitorChoiceNote(reloaded, earlier, NOW), /replaced by a later one/u);
    assert.equal(monitorChoiceKeyExpiry(SECOND, NOW, storage), null);
    assert.equal(await readMonitorChoiceKey(SECOND, UNSEALED, NOW, storage), null);
    assert.equal(monitorChoiceKeyExpiry(FIRST, NOW, storage), NOW + HOUR);
    clearMonitorChoiceKey(storage);
    assert.equal(storage.values.size, 0);
    assert.equal(await readMonitorChoiceKey(FIRST, UNSEALED, NOW, storage), null);
  });

  test('ends after one hour, is removed when that is found, and cannot be extended by the clock', async () => {
    const storage = tabStorage();
    const keep = () => createMonitorChoiceKey(FIRST, UNSEALED, NOW, storage);
    assert.equal((await keep()).expiresAt, NOW + HOUR);
    assert.ok(await readMonitorChoiceKey(FIRST, UNSEALED, NOW + HOUR - 1, storage));
    for (const at of [NOW + HOUR, NOW - HOUR]) {
      await keep();
      assert.equal(await readMonitorChoiceKey(FIRST, UNSEALED, at, storage), null);
      assert.equal(storage.values.size, 0);
      await keep();
      assert.equal(monitorChoiceKeyExpiry(FIRST, at, storage), at);
      assert.equal(storage.values.size, 0);
      // A key left by another workspace is removed too, without saying that it existed.
      await keep();
      assert.equal(monitorChoiceKeyExpiry(SECOND, at, storage), null);
      assert.equal(storage.values.size, 0);
    }
  });

  test('removes damaged or oversized tab storage without using it', async () => {
    const storage = tabStorage();
    await createMonitorChoiceKey(FIRST, UNSEALED, NOW, storage);
    const [[name, valid]] = [...storage.values] as [[string, string]];
    for (const value of [
      '',
      'null',
      '[]',
      '{',
      JSON.stringify({ ...JSON.parse(valid), expiresAt: undefined }),
      JSON.stringify({ ...JSON.parse(valid), expiresAt: '2026' }),
      `${valid}${' '.repeat(1024)}`,
    ]) {
      storage.values.set(name, value);
      assert.equal(await readMonitorChoiceKey(FIRST, UNSEALED, NOW, storage), null, value);
      assert.equal(storage.values.size, 0, value);
    }
    for (const key of [undefined, 'short', 7]) {
      storage.values.set(name, JSON.stringify({ ...JSON.parse(valid), key }));
      assert.equal(await readMonitorChoiceKey(FIRST, UNSEALED, NOW, storage), null);
    }
  });

  test('needs the passphrase of an encrypted workspace', async () => {
    const storage = tabStorage();
    const encryption = await createBrowserWorkspaceEncryption(FIRST, PASSPHRASE);
    const before = await unlockBrowserWorkspaceEncryption(FIRST, encryption, PASSPHRASE);
    const sealed = Promise.resolve(before.codec.sealed!);
    const text = await createMonitorChoiceNote(
      await createMonitorChoiceKey(FIRST, sealed, NOW, storage),
      replacement,
      NOW,
    );
    assert.deepEqual(Object.keys(JSON.parse([...storage.values.values()][0]!)).sort(), [
      'expiresAt',
      'lookupKey',
      'payload',
      'workspace',
    ]);
    before.lock();
    assert.equal(await readMonitorChoiceKey(FIRST, sealed, NOW, storage), null);
    assert.equal(await readMonitorChoiceKey(FIRST, UNSEALED, NOW, storage), null);
    const after = await unlockBrowserWorkspaceEncryption(FIRST, encryption, PASSPHRASE);
    const key = await readMonitorChoiceKey(
      FIRST,
      Promise.resolve(after.codec.sealed!),
      NOW,
      storage,
    );
    assert.ok(key);
    assert.equal((await readMonitorChoiceNote(key, text, NOW)).action, 'replace');
    // A locked workspace keeps nothing, and in particular no unsealed key.
    clearMonitorChoiceKey(storage);
    await assert.rejects(createMonitorChoiceKey(FIRST, sealed, NOW, storage));
    await assert.rejects(
      createMonitorChoiceKey(FIRST, Promise.reject(new Error('Locked')), NOW, storage),
      /Locked/u,
    );
    assert.equal(storage.values.size, 0);
  });

  test('is removed at sign-out, including one that is still being prepared', async () => {
    const storage = tabStorage();
    await withSessionStorage({ configurable: true, value: storage }, async () => {
      await createMonitorChoiceKey(FIRST, UNSEALED);
      assert.ok(monitorChoiceKeyExpiry(FIRST));
      clearConsoleWorkflowState();
      assert.equal(storage.values.size, 0);
      // The page signs out while it still waits for the workspace, before any key exists.
      let ready = (_: null) => {};
      const pending = createMonitorChoiceKey(
        FIRST,
        new Promise<null>((resolve) => {
          ready = resolve;
        }),
      );
      clearConsoleWorkflowState();
      ready(null);
      await assert.rejects(pending, /no longer keeps comparison notes/u);
      assert.equal(storage.values.size, 0);
    });
  });

  test('is refused without tab storage, and nothing else fails', async () => {
    const refuse = () => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    };
    const full = {
      ...tabStorage(),
      setItem: () => {
        throw new DOMException('Full', 'QuotaExceededError');
      },
    };
    await assert.rejects(createMonitorChoiceKey(FIRST, UNSEALED, NOW, full), /Full/u);
    await withSessionStorage({ configurable: true, get: refuse }, async () => {
      assert.equal(monitorChoiceKeyExpiry(FIRST), null);
      assert.equal(await readMonitorChoiceKey(FIRST, UNSEALED), null);
      await assert.rejects(createMonitorChoiceKey(FIRST, UNSEALED), /insecure/u);
      assert.doesNotThrow(() => clearConsoleWorkflowState());
    });
  });
});

describe('a comparison note', () => {
  test('holds the action, interval and times, and nothing that names a list or could repeat a change', async () => {
    const key = await newKey(),
      text = await createMonitorChoiceNote(key, replacement, NOW);
    const { saved: savedMark, hosted: hostedMark, signature, ...plain } = JSON.parse(text);
    assert.deepEqual(plain, {
      schema: 'whoisleuth.monitor-choice-note',
      version: 1,
      createdAt: CHECKED,
      expiresAt: '2026-07-16T13:00:00.000Z',
      action: 'replace',
      interval: { from: 24, to: 168 },
      delivery: 'not_accepted',
    });
    for (const mark of [...Object.values(savedMark), ...Object.values(hostedMark), signature])
      assert.match(String(mark), /^[A-Za-z0-9_-]{43}$/u);
    for (const secret of [
      'Priority',
      '.invalid',
      'hosted-watchlist01',
      'expectedContent',
      'contentToken',
      'reviewed-copy',
      'watchlist-content',
      scheduledWatchlistContentPrecondition(replacement.hosted!).split(':')[1]!,
    ])
      assert.equal(text.includes(secret), false, secret);
    assert.ok(Buffer.byteLength(text) < MAX_MONITOR_CHOICE_NOTE_BYTES);
    // The same list gives other marks under another key, so two notes cannot be linked and a guess cannot be checked.
    const other = JSON.parse(await createMonitorChoiceNote(await newKey(), replacement, NOW));
    for (const part of ['list', 'domains', 'state'])
      assert.notEqual(other.saved[part], savedMark[part]);
    const { hosted: _none, interval } = JSON.parse(
      await createMonitorChoiceNote(key, { ...schedule, intervalHours: 6 }, NOW),
    );
    assert.equal(_none, null);
    assert.deepEqual(interval, { from: null, to: 6 });
    assert.equal(
      JSON.parse(await createMonitorChoiceNote(key, { ...replacement, intervalHours: null }, NOW))
        .interval,
      null,
    );
  });

  test('opens only unchanged, for one hour, with the key that made it', async () => {
    assert.equal(MONITOR_CHOICE_LIFETIME_MS, HOUR);
    const kept = await newKey(),
      text = await createMonitorChoiceNote(kept, replacement, NOW);
    const open = (value: string, at = NOW, using = kept.key) =>
      readMonitorChoiceNote(using, value, at);
    const changed = (change: Record<string, unknown>) =>
      JSON.stringify({ ...JSON.parse(text), ...change });
    assert.equal((await open(text, NOW + HOUR - 1)).interval?.to, 168);
    for (const at of [NOW + HOUR, NOW - HOUR]) await assert.rejects(open(text, at), /expired/u);
    await assert.rejects(open(text, NOW, (await newKey()).key), /changed or replaced/u);
    for (const change of [
      { delivery: 'unknown' },
      { interval: { from: 24, to: 6 } },
      { interval: null },
      { expiresAt: '2026-07-16T12:30:00.000Z' },
      { signature: null },
    ])
      await assert.rejects(open(changed(change)), /changed or replaced/u, JSON.stringify(change));
    await assert.rejects(open(changed({ version: 2 })), /another version/u);
    for (const value of [
      '',
      'null',
      '[]',
      '{',
      '{"schema":"whoisleuth.watchlists"}',
      `${' '.repeat(MAX_MONITOR_CHOICE_NOTE_BYTES)}${text}`,
    ])
      await assert.rejects(open(value), /not a comparison note/u);
  });
});

describe('a note whose structure is wrong', () => {
  /** Signs any fields as this tab would, because an edited tab or file could do the same. */
  async function signed(key: CryptoKey, note: Record<string, unknown>) {
    const parts = new TextEncoder().encode(JSON.stringify(['note', JSON.stringify(note)]));
    const signature = Buffer.from(await crypto.subtle.sign('HMAC', key, parts)).toString(
      'base64url',
    );
    return JSON.stringify({ ...note, signature });
  }

  test('is refused even when its signature is right', async () => {
    const kept = await newKey();
    const { signature: _original, ...note } = JSON.parse(
      await createMonitorChoiceNote(kept, replacement, NOW),
    );
    const first = JSON.parse(await createMonitorChoiceNote(kept, schedule, NOW));
    const open = async (fields: Record<string, unknown>) =>
      readMonitorChoiceNote(kept.key, await signed(kept.key, fields), NOW);
    // The same signing accepts both valid shapes, so each refusal below is for the one changed field.
    assert.deepEqual(await open(note), note);
    assert.deepEqual(await open({ ...note, interval: null }), { ...note, interval: null });
    const { signature: _schedule, ...scheduled } = first;
    assert.deepEqual(await open(scheduled), scheduled);

    const { interval: _interval, ...withoutInterval } = note;
    const wrong: Record<string, unknown>[] = [
      withoutInterval,
      { ...note, command: { action: 'update' } },
      { ...note, action: 'delete' },
      { ...note, action: 'schedule' },
      { ...note, hosted: null },
      { ...note, hosted: 'copy' },
      { ...note, saved: null },
      { ...note, saved: { ...note.saved, list: 'Priority domains' } },
      { ...note, saved: { ...note.saved, name: 'Priority domains' } },
      { ...note, saved: { list: note.saved.list, domains: note.saved.domains } },
      { ...note, delivery: 'saved' },
      { ...note, delivery: true },
      { ...note, interval: 168 },
      { ...note, interval: { from: 24 } },
      { ...note, interval: { from: 24, to: 1 } },
      { ...note, interval: { from: 24, to: '168' } },
      { ...note, interval: { from: null, to: 168 } },
      { ...note, interval: { from: 24, to: 168, every: 1 } },
      { ...scheduled, interval: null },
      { ...scheduled, interval: { from: 24, to: 168 } },
      { ...note, createdAt: NOW },
      { ...note, createdAt: '2026-07-16' },
      { ...note, createdAt: '2026-02-30T12:00:00.000Z' },
      { ...note, createdAt: '2026-07-16T13:00:00.000Z' },
      { ...note, expiresAt: '2026-07-16T13:00:00.001Z' },
      { ...note, expiresAt: '9999-12-31T23:59:59.999Z' },
    ];
    for (const fields of wrong)
      await assert.rejects(open(fields), /damaged or incomplete/u, JSON.stringify(fields));
    // A well-formed note from the future would last longer than one hour from now.
    await assert.rejects(open({ ...note, createdAt: '2026-07-16T12:30:00.000Z' }), /has expired/u);
  });
});

describe('what is known about sending a choice', () => {
  const sent = { entry: saved, hostedId: 'hosted-watchlist01', intervalHours: 168 };

  test('names only the same content, copy and interval as the change that was sent', () => {
    assert.equal(monitorChoiceDelivery(sent, undefined), 'not_accepted');
    assert.equal(monitorChoiceDelivery(sent, sent), 'unknown');
    assert.equal(
      monitorChoiceDelivery({ ...sent, entry: structuredClone(saved) }, sent),
      'unknown',
    );
    for (const edited of [
      { intervalHours: 6 },
      { intervalHours: null },
      { hostedId: null },
      { entry: entry(['alpha.invalid', 'gamma.invalid', 'delta.invalid']) },
      { entry: { ...saved, updatedAt: LATER } },
    ])
      assert.equal(
        monitorChoiceDelivery({ ...sent, ...edited }, sent),
        'earlier_unknown',
        JSON.stringify(edited),
      );
    // After a reload, a note can say that there was an unconfirmed change, but not what was in it.
    assert.equal(monitorChoiceDelivery(sent, null), 'earlier_unknown');
  });
});

describe('comparing a noted choice with the current lists', () => {
  const original = replacement.hosted!;

  test('finds the same sources, and does not read a field added by a new version as a change', async () => {
    const result = await compared(
      replacement,
      [{ ...original, added: true } as ScheduledWatchlist],
      {
        Other: entry(['delta.invalid']),
        'Priority domains': { ...saved, added: true } as WatchlistEntry,
      },
    );
    assert.deepEqual(
      { ...result, item: result.item?.id },
      {
        localName: 'Priority domains',
        saved: 'same',
        item: original.id,
        hosted: 'same',
        matchesChoice: false,
      },
    );
    assert.deepEqual(await compared(schedule, []), {
      localName: 'Priority domains',
      saved: 'same',
      item: null,
      hosted: 'unscheduled',
      matchesChoice: false,
    });
  });

  test('tells different domains from a later check or save on either side', async () => {
    const lists = (value: WatchlistEntry) => ({ 'Priority domains': value });
    assert.equal(
      (await compared(replacement, [original], lists(entry(['alpha.invalid'])))).saved,
      'domains',
    );
    assert.equal(
      (
        await compared(
          replacement,
          [original],
          lists(entry(['gamma.invalid', 'alpha.invalid'], LATER)),
        )
      ).saved,
      'updated',
    );
    assert.equal((await compared(replacement, [hostedCopy(['alpha.invalid'])])).hosted, 'domains');
    for (const change of [
      { revision: 2 },
      { enabled: false },
      { intervalHours: 6 },
      { lastRunAt: LATER },
      { updatedAt: LATER },
    ])
      assert.equal(
        (await compared(replacement, [{ ...original, ...change }])).hosted,
        'updated',
        JSON.stringify(change),
      );
  });

  test('stops at the expiry, also for a note that is already open', async () => {
    assert.equal(
      (await compared(replacement, [original], undefined, NOW + HOUR - 1)).hosted,
      'same',
    );
    await assert.rejects(compared(replacement, [original], undefined, NOW + HOUR), /expired/u);
  });

  test('leaves nothing to review when a source is missing or now belongs to another name', async () => {
    const gone = await compared(replacement, [original], { Renamed: saved });
    assert.deepEqual([gone.localName, gone.saved], [null, 'missing']);
    const renamed = await compared(replacement, [{ ...original, name: 'Other list' }]);
    assert.deepEqual([renamed.hosted, renamed.item], ['renamed', null]);
    const deleted = await compared(replacement, []);
    assert.deepEqual(
      [deleted.localName, deleted.hosted, deleted.item],
      ['Priority domains', 'missing', null],
    );
  });

  test('names a copy that appeared since, and says when a hosted copy has what was chosen', async () => {
    const chosen = hostedCopy(['gamma.invalid', 'alpha.invalid'], {
      id: 'hosted-watchlist02',
      name: 'PRIORITY domains',
      intervalHours: 168,
    });
    for (const choice of [schedule, replacement]) {
      const result = await compared({ ...choice, delivery: 'unknown' }, [chosen]);
      assert.deepEqual(
        [result.hosted, result.item?.id, result.matchesChoice],
        ['appeared', chosen.id, true],
      );
    }
    assert.equal(
      (await compared(schedule, [{ ...chosen, intervalHours: 24 }])).matchesChoice,
      false,
    );
    assert.equal(
      (
        await compared({ ...replacement, intervalHours: null }, [
          { ...chosen, id: original.id, intervalHours: 24 },
        ])
      ).matchesChoice,
      true,
    );
  });
});
