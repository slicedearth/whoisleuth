import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as history from '../frontend/src/lib/analysis/watchlist-history.ts';
import { watchlistActiveDomains as openedActiveDomains } from '../frontend/src/lib/watchlists.ts';
import { recordValue, requiredValue, stringValue } from './value-assertions.mts';

function firstBaseline(entry: history.WatchlistEntry) {
  return requiredValue(entry.baseline[0]);
}

function firstEvent(entry: history.WatchlistEntry) {
  return requiredValue(entry.history[0]);
}

function changeByField(changes: history.WatchlistChange[], field: string) {
  return requiredValue(changes.find((change) => change.field === field));
}

describe('watchlist history', () => {
  test('explicitly invalid collection clocks stay unknown rather than becoming the current time', () => {
    for (const checkedAt of [null, 'invalid', '2026-01-01T12:00:00']) {
      const appended = history.appendWatchlistScan(null, [{ domain: 'example.test' }], { checkedAt });
      assert.equal(appended.entry.updatedAt, null);
      assert.equal(appended.entry.history[0]?.checkedAt, null);
    }
    assert.ok(history.appendWatchlistScan(null, []).entry.updatedAt);
  });
  test('only a check that is handed over now can say which of its mail queries settled', () => {
    const row = { domain: 'example.test', scanDepth: 'deep', hasMx: true, hasNullMx: false, hasSpf: false, hasDmarc: false,
      sourceCoverage: [{ source: 'dns', state: 'partial' }], qualifiedMailFlags: ['hasMx', 'hasSpf'] };
    const mail = ({ hasMx, hasNullMx, hasSpf, hasDmarc }: history.WatchlistComparableRecord) => [hasMx, hasNullMx ?? null, hasSpf, hasDmarc];
    const { entry } = history.appendWatchlistScan(null, [row], { checkedAt: '2026-01-01T00:00:00.000Z' });
    assert.deepEqual(mail(requiredValue(entry.results[0])), [true, null, false, null]);
    assert.doesNotMatch(JSON.stringify(entry), /qualifiedMailFlags|sourceCoverage/u);
    // The same markers in a stored or imported row, and in rows that no check supplied, settle nothing.
    const imported = history.normalizeWatchlistEntry({ ...entry, results: [row], baseline: [row] });
    for (const stored of [imported.results[0], imported.baseline[0], history.compactWatchlistResults([row])[0]]) {
      assert.deepEqual(mail(requiredValue(stored)), [null, null, null, null]);
    }
  });
  test('upgrades the old latest-snapshot schema without losing results', () => {
    const oldEntry = {
      updatedAt: '2026-01-01T00:00:00.000Z',
      results: [{ domain: 'brand.example', availability: 'available', registrarName: 'Example Registrar' }],
    };
    const normalized = history.normalizeWatchlistEntry(oldEntry);
    assert.equal(normalized.results.length, 1);
    assert.equal(firstBaseline(normalized).domain, 'brand.example');
    assert.equal(normalized.history.length, 1);
    assert.equal(firstEvent(normalized).changeCount, 0);
  });

  test('non-Latin registrar names remain distinct even with a shared company suffix', () => {
    for (const suffix of ['', ' Ltd']) {
      const row = { domain: 'brand.example', registrationSource: 'rdap', registrarName: '示例甲' + suffix };
      const { entry } = history.appendWatchlistScan(null, [row], { checkedAt: '2026-08-01T00:00:00Z' });
      const next = history.appendWatchlistScan(entry, [{ ...row, registrarName: '示例乙' + suffix }],
        { checkedAt: '2026-08-02T00:00:00Z' });
      assert.equal(changeByField(next.changes, 'registrarName').before, row.registrarName);
    }
  });

  test('limited registration answers and placeholder registrars never replace the comparable baseline', () => {
    const domain = 'brand.example';
    const good = { domain, registrationSource: 'rdap', registrarName: 'First registrar', nameservers: ['a.example', 'b.example'] };
    const first = history.appendWatchlistScan(null, [good], { checkedAt: '2026-08-01T00:00:00Z' });
    for (const registrarName of ['—', 'Partial registrar']) {
      const partial = history.appendWatchlistScan(first.entry, [{ domain, registrarName, nameservers: ['a.example'],
        sourceCoverage: [{ source: 'rdap', state: 'partial' }, { source: 'availability', state: 'complete' }],
      }], { checkedAt: '2026-08-02T00:00:00Z' });
      assert.deepEqual(partial.changes, []);
      assert.deepEqual(partial.entry.baseline, first.entry.baseline);
      const next = history.appendWatchlistScan(partial.entry, [{ ...good, registrarName: 'Later registrar' }],
        { checkedAt: '2026-08-03T00:00:00Z' });
      assert.equal(changeByField(next.changes, 'registrarName').before, good.registrarName);
    }
  });

  test('records material registration, infrastructure, and risk-signal changes', () => {
    const first = history.appendWatchlistScan(null, [{
      domain: 'brand.example', availability: 'available', registrationSource: 'whois', registrarName: 'Old Registrar',
      nameservers: 'NS1.OLD.EXAMPLE; NS2.OLD.EXAMPLE', scanDepth: 'deep',
      webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
      hasMx: false, hasSpf: false, hasDmarc: false, activityStatus: 'no_site',
      pageTitle: null, faviconHash: null, faviconMatch: false, hasPasswordField: false,
      phishingLanguageMatch: null, reusesOfficialAssets: false,
    }], { checkedAt: '2026-01-01T00:00:00.000Z', mode: 'deep' }).entry;

    const second = history.appendWatchlistScan(first, [{
      domain: 'brand.example', availability: 'registered', registrationSource: 'whois', registrarName: 'New Registrar',
      nameservers: 'ns1.new.example;ns2.new.example', scanDepth: 'deep',
      webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
      hasMx: true, hasSpf: true, hasDmarc: false, activityStatus: 'active',
      pageTitle: 'Brand secure login', faviconHash: 'abc123', faviconMatch: true, hasPasswordField: true,
      phishingLanguageMatch: 'verify your account', reusesOfficialAssets: true,
    }], { checkedAt: '2026-01-02T00:00:00.000Z', mode: 'deep' });

    const fields = new Set(second.changes.map((change) => change.field));
    assert.equal(changeByField(second.changes, 'availability').kind, 'new_registration');
    assert.equal(changeByField(second.changes, 'hasPasswordField').kind, 'risk_signal_added');
    assert.equal(changeByField(second.changes, 'faviconMatch').kind, 'risk_signal_added');
    assert.ok(fields.has('registrarName'));
    assert.ok(fields.has('nameservers'));
    assert.ok(fields.has('hasMx'));
    assert.ok(fields.has('pageTitle'));
    assert.equal(second.entry.history.length, 2);
  });

  test('nameserver retention is order independent across storage and inspection limits', () => {
    const cap = history.MAX_WATCHLIST_NAMESERVERS;
    const servers = Array.from({ length: cap * 4 + 1 }, (_, index) => 'ns' + String(index).padStart(2, '0') + '.example');
    const scan = (previous: unknown, nameservers: unknown) => history.appendWatchlistScan(previous,
      [{ domain: 'brand.example', availability: 'registered', nameservers }], { mode: 'fast', checkedAt: previous ? '2026-08-02T00:00:00Z' : '2026-08-01T00:00:00Z' });
    for (const count of [cap - 1, cap, cap + 1, cap * 4, cap * 4 + 1]) {
      const set = servers.slice(0, count);
      const retained = count > cap * 4 ? [] : set.slice(0, cap);
      for (const names of [set, [...set].reverse()]) {
        const first = scan(null, names);
        const second = scan(JSON.parse(JSON.stringify(first.entry)), [...names].reverse());
        assert.deepEqual(first.entry.results[0]?.nameservers, retained);
        assert.deepEqual(second.entry.results[0]?.nameservers, retained);
        assert.deepEqual(second.changes, []);
      }
    }

    const duplicates = Array<string>(cap * 4).fill('NS1.EXAMPLE.');
    const complete = scan(null, duplicates);
    assert.deepEqual(firstBaseline(complete.entry).nameservers, ['ns1.example']);
    for (const names of [[...duplicates, 'ns2.example'], ['ns2.example', ...duplicates],
      'ns1.example;ns2.example'.padEnd(4097), ['ns1.example', 'invalid name'],
      ['ns2.example/path'], ['ns1.example', 'ns2.%65xample'], 'ns1.example; ns2.example?private']) {
      const partial = scan(JSON.parse(JSON.stringify(complete.entry)), names);
      assert.deepEqual(partial.entry.results[0]?.nameservers, []);
      assert.deepEqual(firstBaseline(partial.entry).nameservers, ['ns1.example']);
      assert.deepEqual(partial.changes, []);
    }
  });

  test('legacy capped sets remain visible but never displace or compare against a usable baseline', () => {
    const domain = 'brand.example';
    const capped = Array.from({ length: history.MAX_WATCHLIST_NAMESERVERS }, (_, i) => 'ns-' + i + '.example').sort();
    const usable = capped.slice(1);
    const legacy = history.normalizeWatchlistEntry({
      results: [{ domain, nameservers: capped }],
      history: [{ changes: [{ domain, field: 'nameservers', before: usable, after: capped }] }],
    });
    assert.deepEqual(firstBaseline(legacy).nameservers, capped);
    assert.equal(history.formatWatchlistValue('nameservers', firstEvent(legacy).changes[0]?.after), capped.join(', '));
    let day = 1;
    const scan = (entry: history.WatchlistEntry, nameservers: string[]) => history.appendWatchlistScan(
      JSON.parse(JSON.stringify(entry)), [{ domain, nameservers, registrationSource: 'rdap' }], { mode: 'fast', checkedAt: new Date(Date.UTC(2026, 8, day++)).toISOString() });
    const first = scan(legacy, usable);
    assert.deepEqual(first.changes, []);
    const partial = scan(first.entry, capped);
    assert.deepEqual(partial.changes, []);
    assert.deepEqual(partial.entry.results[0]?.nameservers, capped);
    assert.deepEqual(firstBaseline(partial.entry).nameservers, usable);
    const changed = [...usable.slice(1), 'replacement.example'];
    const last = scan(partial.entry, changed);
    assert.deepEqual(last.changes, [{ domain, field: 'nameservers', before: usable, after: changed,
      kind: 'infrastructure_changed', tone: 'warn', observedAt: null, source: 'rdap' }]);
  });

  test('fast scans retain the previous deep baseline and do not invent removed signals', () => {
    const deep = history.appendWatchlistScan(null, [{
      webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
      domain: 'brand.example', availability: 'registered', scanDepth: 'deep',
      hasMx: false, hasSpf: false, hasDmarc: false, activityStatus: 'active',
      pageTitle: 'Original title', faviconHash: null, hasPasswordField: false,
      phishingLanguageMatch: null, reusesOfficialAssets: false,
    }], { mode: 'deep', checkedAt: '2026-08-03T00:00:00Z' }).entry;
    const fast = history.appendWatchlistScan(deep, [{
      domain: 'brand.example', availability: 'registered', scanDepth: 'fast',
      hasMx: null, pageTitle: null, hasPasswordField: null,
    }], { mode: 'fast', checkedAt: '2026-08-04T00:00:00Z' });
    assert.equal(fast.changes.length, 0);
    assert.equal(requiredValue(fast.entry.baseline[0]).pageTitle, 'Original title');

    const nextDeep = history.appendWatchlistScan(fast.entry, [{
      webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
      domain: 'brand.example', availability: 'registered', scanDepth: 'deep',
      hasMx: true, hasSpf: false, hasDmarc: false, activityStatus: 'active',
      pageTitle: 'Changed title', faviconHash: null, hasPasswordField: false,
      phishingLanguageMatch: null, reusesOfficialAssets: false,
    }], { mode: 'deep', checkedAt: '2026-08-05T00:00:00Z' });
    assert.ok(nextDeep.changes.some((change) => change.field === 'hasMx'));
    assert.ok(nextDeep.changes.some((change) => change.field === 'pageTitle'));
  });

  test('retains legacy risk scores but compares only matching explicit model versions', () => {
    const legacy = history.appendWatchlistScan(null, [{
      domain: 'brand.example', availability: 'registered', scanDepth: 'deep', riskScore: 95,
    }], { mode: 'deep', checkedAt: '2026-08-06T00:00:00Z' }).entry;
    assert.equal(requiredValue(legacy.baseline[0]).riskScore, 95);
    assert.equal(requiredValue(legacy.baseline[0]).riskModelVersion, null);

    const current = history.appendWatchlistScan(legacy, [{
      webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
      domain: 'brand.example', availability: 'registered', scanDepth: 'deep', riskModelVersion: 1, riskScore: 42,
    }], { mode: 'deep', checkedAt: '2026-08-07T00:00:00Z' });
    assert.equal(current.changes.some((change) => change.field === 'riskScore'), false);
    assert.equal(requiredValue(current.entry.baseline[0]).riskModelVersion, 1);
    assert.equal(requiredValue(current.entry.baseline[0]).riskScore, 42);

    const comparable = history.appendWatchlistScan(current.entry, [{
      webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
      domain: 'brand.example', availability: 'registered', scanDepth: 'deep', riskModelVersion: 1, riskScore: 80,
    }], { mode: 'deep', checkedAt: '2026-08-08T00:00:00Z' });
    const riskChange = comparable.changes.find((change) => change.field === 'riskScore');
    assert.ok(riskChange);
    assert.equal(riskChange.kind, 'high_risk');
    // Every view of the saved history can name the model, and an older record says that it is not known.
    const labels = (entry: unknown) => requiredValue(history.projectWatchlistDomainHistory(entry, 'brand.example')).events
      .flatMap(event => event.groups.flatMap(group => group.changes)).filter(change => change.field === 'riskScore').map(history.watchlistChangeLabel);
    assert.deepEqual(labels(comparable.entry), ['Risk score (model v1)']);
    const older = structuredClone(comparable.entry);
    for (const change of older.history.flatMap(event => event.changes)) delete change.riskModelVersion;
    assert.deepEqual(labels(older), ['Risk score (model not recorded)']);
  });

  test('stores and compares compact HTTP facts without retaining rich response material', () => {
    const first = history.appendWatchlistScan(null, [{
      domain: 'brand.example', availability: 'registered', scanDepth: 'deep',
      httpSummaryVersion: 1,
      httpEvidenceStatus: 'success', httpFinalOrigin: 'https://brand.example/private/path', httpResponseStatus: 200,
      httpTransportSecurity: 'https', httpRedirectCount: 0, httpCrossOriginRedirect: false,
      httpHttpsDowngrade: false, httpContentType: 'text/html', httpSecurityHeaders: ['hsts'],
      rawHeaders: { server: 'secret' }, redirects: [{ to: 'https://brand.example/private/path' }],
    }], { mode: 'deep', checkedAt: '2026-08-09T00:00:00Z' }).entry;

    assert.equal(requiredValue(first.baseline[0]).httpFinalOrigin, 'https://brand.example');
    assert.equal('rawHeaders' in requiredValue(first.baseline[0]), false);
    assert.equal('redirects' in requiredValue(first.baseline[0]), false);

    const second = history.appendWatchlistScan(first, [{
      domain: 'brand.example', availability: 'registered', scanDepth: 'deep',
      httpSummaryVersion: 1,
      httpEvidenceStatus: 'success', httpFinalOrigin: 'http://other.example', httpResponseStatus: 403,
      httpTransportSecurity: 'http', httpRedirectCount: 1, httpCrossOriginRedirect: true,
      httpHttpsDowngrade: true, httpContentType: 'text/plain', httpSecurityHeaders: [],
    }], { mode: 'deep', checkedAt: '2026-08-10T00:00:00Z' });
    const byField = new Map(second.changes.map((change) => [change.field, change]));
    assert.equal(requiredValue(byField.get('httpFinalOrigin')).kind, 'infrastructure_changed');
    assert.equal(requiredValue(byField.get('httpTransportSecurity')).tone, 'danger');
    assert.equal(requiredValue(byField.get('httpHttpsDowngrade')).kind, 'risk_signal_added');
    assert.deepEqual(requiredValue(byField.get('httpSecurityHeaders')).after, []);

    const fast = history.appendWatchlistScan(second.entry, [{
      domain: 'brand.example', availability: 'registered', scanDepth: 'fast',
    }], { mode: 'fast', checkedAt: '2026-08-11T00:00:00Z' });
    assert.equal(fast.changes.some((change) => change.field.startsWith('http')), false);
    assert.equal(requiredValue(fast.entry.baseline[0]).httpFinalOrigin, 'http://other.example');
  });

  test('prunes domains absent from a replacement snapshot (no unbounded baseline growth)', () => {
    const first = history.appendWatchlistScan(null, [
      { domain: 'a.example', availability: 'registered', scanDepth: 'fast' },
      { domain: 'b.example', availability: 'registered', scanDepth: 'fast' },
    ], { mode: 'fast', checkedAt: '2026-08-12T00:00:00Z' }).entry;
    // Reuse the same watchlist with a different candidate set {b, c}.
    const second = history.appendWatchlistScan(first, [
      { domain: 'b.example', availability: 'registered', scanDepth: 'fast' },
      { domain: 'c.example', availability: 'registered', scanDepth: 'fast' },
    ], { mode: 'fast', checkedAt: '2026-08-13T00:00:00Z' }).entry;
    assert.deepEqual(second.baseline.map((r) => r.domain).sort(), ['b.example', 'c.example']);
  });

  test('bounds retained events while keeping the latest checks', () => {
    let entry: history.WatchlistEntry | null = null;
    for (let index = 0; index < history.MAX_WATCHLIST_HISTORY_EVENTS + 3; index += 1) {
      entry = history.appendWatchlistScan(entry, [{
        domain: 'brand.example', availability: index % 2 ? 'registered' : 'available', scanDepth: 'fast',
      }], { checkedAt: `2026-01-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`, mode: 'fast' }).entry;
    }
    const retained = requiredValue(entry);
    assert.equal(retained.history.length, history.MAX_WATCHLIST_HISTORY_EVENTS);
    assert.equal(requiredValue(retained.history.at(-1)).checkedAt, '2026-01-15T00:00:00.000Z');
  });

  test('stored results retain only bounded known evidence and rescan provenance', () => {
    const nameservers = Array.from({ length: history.MAX_WATCHLIST_NAMESERVERS + 5 }, (_, index) => `ns-${index}.example`);
    const mutationTypes = Array.from({ length: history.MAX_WATCHLIST_MUTATION_TYPES + 5 }, (_, index) => `TYPE-${index}`);
    const stored = requiredValue(history.compactWatchlistResults([{
      domain: 'HTTPS://Brand.Example/private',
      availability: 'registered',
      scanDepth: 'deep',
      registrarName: 'R'.repeat(500),
      nameservers,
      pageTitle: 'T'.repeat(500),
      mutationTypes,
      unknown: { secret: true },
      rawHeaders: { authorization: 'secret' },
    }])[0]);
    assert.equal(stored.domain, 'brand.example');
    assert.equal(requiredValue(stored.registrarName).length, 300);
    assert.equal(stringValue(stored.pageTitle).length, 200);
    assert.equal(stored.nameservers.length, history.MAX_WATCHLIST_NAMESERVERS);
    assert.equal(stored.mutationTypes.length, history.MAX_WATCHLIST_MUTATION_TYPES);
    assert.equal(stored.unknown, undefined);
    assert.equal(stored.rawHeaders, undefined);
  });

  test('result normalization bounds hostile input before retaining valid records', () => {
    const values = Array.from({ length: history.MAX_WATCHLIST_INPUT_RECORDS + 1 }, (_, index) => ({
      domain: index < history.MAX_WATCHLIST_INPUT_RECORDS ? 'not valid' : 'late.example',
    }));
    assert.deepEqual(history.compactWatchlistResults(values), []);
  });

  test('stored results deduplicate canonical domains without mutating input', () => {
    const values = [
      { domain: 'DUPLICATE.EXAMPLE.', availability: 'registered' },
      { domain: 'duplicate.example', availability: 'available' },
    ];
    const before = structuredClone(values);
    const result = history.compactWatchlistResults(values);
    assert.equal(result.length, 1);
    assert.equal(requiredValue(result[0]).domain, 'duplicate.example');
    assert.equal(requiredValue(result[0]).availability, 'registered');
    assert.deepEqual(values, before);
  });

  test('imported history values are revalidated and bounded at the display boundary', () => {
    const changes = Array.from({ length: history.MAX_WATCHLIST_CHANGES_PER_EVENT + 5 }, (_, index) => ({
      domain: `item-${index}.example`,
      field: 'pageTitle',
      before: 'Old',
      after: 'N'.repeat(500),
      kind: index === 0 ? 'risk_signal_added' : 'invented-kind',
      tone: index === 0 ? 'danger' : 'invented-tone',
      secret: 'drop me',
    }));
    const entry = history.normalizeWatchlistEntry({
      updatedAt: 'not a date',
      results: [{ domain: 'brand.example', availability: 'registered' }],
      history: [{
        checkedAt: 'not a date', mode: 'invalid', resultCount: -1,
        conclusiveCount: 999999, changeCount: 999999, omittedChanges: -1, changes,
      }],
    });
    assert.equal(entry.updatedAt, null);
    const event = firstEvent(entry);
    assert.equal(event.checkedAt, null);
    assert.equal(event.mode, 'saved');
    assert.equal(event.resultCount, 1);
    assert.equal(event.conclusiveCount, 0);
    assert.equal(event.changeCount, history.MAX_WATCHLIST_CHANGES_PER_EVENT);
    assert.equal(event.changes.length, history.MAX_WATCHLIST_CHANGES_PER_EVENT);
    assert.equal(stringValue(requiredValue(event.changes[0]).after).length, 200);
    assert.equal(requiredValue(event.changes[1]).kind, 'field_changed');
    assert.equal(requiredValue(event.changes[1]).tone, 'neutral');
    assert.equal(recordValue(requiredValue(event.changes[0])).secret, undefined);
  });

  test('append stores the compact snapshot rather than caller-owned raw objects', () => {
    const raw = [{ domain: 'brand.example', availability: 'registered', mutationTypes: ['omission'], rawHtml: '<secret>' }];
    const result = history.appendWatchlistScan(null, raw, { checkedAt: '2026-07-14T00:00:00.000Z', mode: 'fast' });
    assert.equal(requiredValue(result.entry.results[0]).rawHtml, undefined);
    assert.deepEqual(requiredValue(result.entry.results[0]).mutationTypes, ['omission']);
    assert.equal(requiredValue(raw[0]).rawHtml, '<secret>');
  });

  test('groups retained fields into stable domain-history categories', () => {
    assert.equal(history.watchlistHistoryCategory('availability'), 'registration');
    assert.equal(history.watchlistHistoryCategory('nameservers'), 'delegation');
    assert.equal(history.watchlistHistoryCategory('hasMx'), 'mail');
    assert.equal(history.watchlistHistoryCategory('httpFinalOrigin'), 'web');
    assert.equal(history.watchlistHistoryCategory('faviconHash'), 'identity');
    assert.equal(history.watchlistHistoryCategory('riskScore'), 'risk');
    assert.equal(history.watchlistHistoryCategory('unknown'), null);
  });

  test('projects one domain without merging unrelated watchlist changes', () => {
    const entry = history.normalizeWatchlistEntry({
      updatedAt: '2026-07-03T00:00:00.000Z',
      results: [{ domain: 'focus.example', availability: 'registered', scanDepth: 'deep' }],
      history: [
        { checkedAt: '2026-07-01T00:00:00.000Z', mode: 'saved', resultCount: 2, conclusiveCount: 2, changeCount: 0, omittedChanges: 0, changes: [] },
        {
          checkedAt: '2026-07-02T00:00:00.000Z', mode: 'fast', resultCount: 2, conclusiveCount: 2,
          changeCount: 2, omittedChanges: 0, changes: [
            { domain: 'focus.example', field: 'nameservers', before: ['ns1.old.example'], after: ['ns1.new.example'], kind: 'infrastructure_changed', tone: 'warn' },
            { domain: 'other.example', field: 'availability', before: 'available', after: 'registered', kind: 'new_registration', tone: 'danger' },
          ],
        },
        {
          checkedAt: '2026-07-03T00:00:00.000Z', mode: 'deep', resultCount: 2, conclusiveCount: 2,
          changeCount: 2, omittedChanges: 4, changes: [
            { domain: 'focus.example', field: 'hasMx', before: false, after: true, kind: 'mail_activated', tone: 'warn' },
            { domain: 'focus.example', field: 'riskScore', before: 20, after: 80, kind: 'high_risk', tone: 'danger' },
          ],
        },
      ],
    });
    const before = structuredClone(entry);
    const projected = requiredValue(history.projectWatchlistDomainHistory(entry, 'FOCUS.EXAMPLE.'));

    assert.equal(projected.domain, 'focus.example');
    assert.equal(projected.retainedWatchlistChecks, 3);
    assert.equal(projected.watchlistFirstCheckedAt, '2026-07-01T00:00:00.000Z');
    assert.equal(projected.watchlistLastCheckedAt, '2026-07-03T00:00:00.000Z');
    assert.deepEqual(projected.scanModes, ['saved', 'fast', 'deep']);
    assert.equal(projected.materialChangeCount, 3);
    assert.equal(projected.omittedChanges, 4);
    assert.equal(projected.events.length, 2);
    assert.deepEqual(requiredValue(projected.events[0]).groups.map((group) => group.key), ['delegation']);
    assert.deepEqual(requiredValue(projected.events[1]).groups.map((group) => group.key), ['mail', 'risk']);
    assert.equal(projected.events.some((event) => event.groups.some((group) => group.changes.some((change) => change.domain === 'other.example'))), false);
    assert.deepEqual(entry, before);
  });

  test('domain history keeps watchlist-wide omissions neutral', () => {
    const projected = requiredValue(history.projectWatchlistDomainHistory({
      updatedAt: '2026-07-02T00:00:00.000Z',
      results: [{ domain: 'quiet.example', availability: 'registered' }],
      history: [{
        checkedAt: '2026-07-02T00:00:00.000Z', mode: 'fast', resultCount: 1,
        conclusiveCount: 1, changeCount: 7, omittedChanges: 7, changes: [],
      }],
    }, 'quiet.example'));
    assert.equal(projected.materialChangeCount, 0);
    assert.equal(projected.events.length, 0);
    assert.equal(projected.omittedChanges, 7);
  });

  test('domain options prioritise current domains and retain bounded historical domains', () => {
    const current = Array.from({ length: history.MAX_WATCHLIST_HISTORY_DOMAIN_OPTIONS }, (_, index) => ({
      domain: `current-${String(index).padStart(4, '0')}.example`, availability: 'registered',
    }));
    const result = history.watchlistHistoryDomains({
      updatedAt: '2026-07-02T00:00:00.000Z',
      results: current,
      history: [{
        checkedAt: '2026-07-02T00:00:00.000Z', mode: 'fast', resultCount: current.length,
        conclusiveCount: current.length, changeCount: 1, omittedChanges: 0,
        changes: [{ domain: 'historical.example', field: 'availability', before: 'available', after: 'registered', kind: 'new_registration', tone: 'danger' }],
      }],
    });
    assert.equal(result.domains.length, history.MAX_WATCHLIST_HISTORY_DOMAIN_OPTIONS);
    assert.equal(result.domains.includes('historical.example'), false);
    assert.equal(result.omittedDomains, 1);
  });

  test('an entry that storage opened gives the same domains and histories without being read again', () => {
    const change = (domain: string) => ({ domain, field: 'availability', before: 'available', after: 'registered', kind: 'new_registration', tone: 'danger' });
    const raw = {
      updatedAt: '2026-07-03T00:00:00.000Z',
      results: [{ domain: 'B.EXAMPLE.', availability: 'registered' }, { domain: 'a.example', availability: 'registered', hasMx: true }],
      domainMetadata: [{ domain: 'planned.example', contexts: [] }, { domain: 'a.example', contexts: [] }],
      history: [
        { checkedAt: '2026-07-02T00:00:00.000Z', mode: 'fast', resultCount: 2, conclusiveCount: 2, changeCount: 2, omittedChanges: 0, changes: [change('a.example'), change('former.example')] },
        { checkedAt: '2026-07-03T00:00:00.000Z', mode: 'deep', resultCount: 2, conclusiveCount: 1, changeCount: 3, omittedChanges: 2, changes: [change('b.example')] },
      ],
    };
    const entry = history.normalizeWatchlistEntry(raw), before = structuredClone(entry), choices = history.openedHistoryDomains(entry);
    assert.deepEqual(choices, history.watchlistHistoryDomains(raw));
    assert.deepEqual(choices.domains, ['a.example', 'b.example', 'planned.example', 'former.example']);
    for (const domain of [...choices.domains, 'A.EXAMPLE.', 'planned.example', 'unknown.example', 'not a domain']) {
      assert.deepEqual(history.projectOpenedDomainHistory(entry, domain), history.projectWatchlistDomainHistory(raw, domain), domain);
    }
    assert.deepEqual(openedActiveDomains(entry), history.watchlistActiveDomains(entry));
    assert.deepEqual(openedActiveDomains(entry), ['planned.example', 'a.example', 'b.example']);
    assert.deepEqual(entry, before);
  });

  test('rejects an invalid domain history focus', () => {
    assert.equal(history.projectWatchlistDomainHistory({}, 'not a domain'), null);
  });
});
