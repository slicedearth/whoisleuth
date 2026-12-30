import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { link, lstat, open, rename, unlink, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { CliUsageError, parseCliArguments } from '../cli/arguments.mts';
import { writeSourceCache } from '../cli/source-cache.mts';
import { createBulkCheckpointWriter, parseBulkCheckpoint } from '../cli/bulk-checkpoint.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { dnsChangeMxRecheck } from './dns-change-verification-fixture.mts';
import { buildCliLookupDocument } from '../cli/formatters/json.mts';
import { buildCliLookupDiff, formatCliLookupDiff } from '../cli/lookup-diff.mts';
import { buildLookupDiffBrowserPanels } from '../cli/lookup-browser-view.mts';
import { buildCliLookupReconciliation, formatCliLookupReconciliation } from '../cli/lookup-reconcile.mts';
import { buildCliLookupTimeline, formatCliLookupTimeline } from '../cli/lookup-timeline.mts';
import { parseSavedLookupDocument } from '../cli/saved-lookup.mts';
import { capturedWebCollectionQuality } from '../packages/evidence/collection-quality.mts';
import { MAX_INVESTIGATION_MANIFEST_TOTAL_BYTES } from '../cli/investigation-manifest.mts';
import { CLI_PROGRESS_EVENT_SCHEMA, CLI_PROGRESS_EVENT_VERSION, createCliProgressEvents } from '../cli/progress-events.mts';
import { runCli } from '../cli/runner.mts';
import { writePrivateFile } from '../cli/output-file.mts';
import { lookupStrictExitFindings } from '../cli/strict-exit.mts';
import type { BulkLookupResult } from '../cli/bulk.mts';
import { classifyQuery, type ClassifiedQuery } from '../lib/classify.mts';
import { networkFeaturePolicy } from '../lib/feature-policy.mts';
import { runUnifiedLookup, type LookupOptions } from '../lib/lookup.mts';
import { deferred } from './deferred.mts';

const NOW = '2026-08-01T00:00:00.000Z';

test('comparison terminal projections remove display controls without mutating JSON evidence', () => {
  const hostile = 'Visible\u009b31m\u202eLabel\u202c\u200b';
  const left = savedLookup('terminal.example', '2026-07-01T00:00:00.000Z');
  const right = savedLookup('terminal.example', NOW);
  const base = buildCliLookupDiff(left, right, NOW, { domainMode: 'same' });
  const comparison = { ...base.comparison, rows: base.comparison.rows.map(row => ({
    ...row, state: 'different' as const, label: hostile, left: hostile, right: hostile, source: hostile,
  })) };
  const diff = { ...base, comparison, limitations: [hostile] };
  const timeline = { ...buildCliLookupTimeline([left, right], NOW),
    transitions: [{ index: 0, fromObservation: 0, toObservation: 1, kind: 'adjacent' as const, comparison }], limitations: [hostile] };
  const original = buildCliLookupReconciliation([left, right], NOW);
  const reconciliation = { ...original,
    observations: original.observations.map(item => ({ ...item, observerLabel: hostile, vantageLabel: hostile })),
    fields: original.fields.map(field => ({ ...field, state: 'disagreement' as const, label: hostile,
      values: field.values.map(value => ({ ...value, value: hostile, sourceState: hostile })) })), limitations: [hostile] };
  const before = JSON.stringify([diff, timeline, reconciliation]);
  for (const output of [formatCliLookupDiff(diff), formatCliLookupTimeline(timeline), formatCliLookupReconciliation(reconciliation)]) {
    assert.match(output, /Visible 31mLabel/u);
    assert.doesNotMatch(output, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\p{Default_Ignorable_Code_Point}]/u);
  }
  assert.equal(JSON.stringify([diff, timeline, reconciliation]), before);
  assert.ok(before.includes(hostile));
});

test('same-domain timeline and reconciliation cannot compare selected-page values as the homepage', () => {
  const make = (at: string, selected: boolean, pageTitle: string) => JSON.stringify(buildCliLookupDocument('example.test', classifiedDomain('example.test'), {
    ...lookupResult('example.test'), availability: {
      ...lookupResult('example.test').availability, observationHostname: 'example.test',
      ...(selected ? { webObservationMode: 'selected_url' } : {}),
      pageTitle, http: { status: 'success', requestUrl: 'https://example.test/selected', finalUrl: 'https://example.test/selected' },
    },
  }, at, 'deep'));
  const left = make(NOW, false, 'Earlier page');
  const right = make('2026-08-02T00:00:00.000Z', true, 'Different page');
  const diff = buildCliLookupDiff(left, right, NOW, { domainMode: 'same' });
  const title = diff.comparison.rows.find((row) => row.id === 'page-title');
  assert.ok(title);
  assert.equal(title.state, 'not_recorded');
  assert.match(title.limitations.join(' '), /selected URL/);
  assert.equal(buildCliLookupTimeline([left, right]).summary.transitionsWithObservedChanges, 0);
  const reconciliation = buildCliLookupReconciliation([left, right]);
  assert.equal(reconciliation.fields.find((field) => field.id === 'page-title')?.state, 'non_comparable');
});

function capture() {
  let value = '';
  return {
    stream: new Writable({
      write(chunk, _encoding, callback) {
        value += chunk.toString();
        callback();
      },
    }),
    value: () => value,
  };
}

test('saved Lookup comparisons qualify mail per query and compare complete MX priorities and exchanges', () => {
  const domain = 'mail.example';
  const mx = { priority: 10, exchange: 'mx.example' };
  const save = (records: typeof mx[], at: string, variant = '') => {
    const base = lookupResult(domain);
    const { dns } = dnsChangeMxRecheck(domain, records);
    const hasNullMx = records.some(item => item.exchange === '.');
    // The late variant keeps an answer dated after its own file.
    dns.observedAt = variant === 'late' ? '2026-08-22T00:00:00.000Z' : at;
    if (variant === 'omitted') {
      Reflect.deleteProperty(dns.diagnostics, 'mx');
      Reflect.deleteProperty(dns.records, 'mx');
    }
    if (variant === 'clipped') dns.diagnostics.mx.truncated = true;
    Object.assign(dns.diagnostics, {
      spf: { status: 'success', detail: 'records', truncated: false, discarded: 0 },
      dmarc: { status: variant === 'failed-policy' ? 'error' : 'success', detail: 'records', truncated: false, discarded: 0 },
    });
    Object.assign(dns.records, { spf: ['v=spf1 -all'], dmarc: ['v=DMARC1; p=none'] });
    return JSON.stringify(buildCliLookupDocument(domain, classifiedDomain(domain), {
      ...base, availability: { ...base.availability, dns, hasSpf: true, hasDmarc: true, hasMx: variant === 'conflict' ? false : dns.hasMx, hasNullMx },
    }, at, 'deep'));
  };
  const later = '2026-08-21T00:00:00.000Z';
  const left = save([mx], NOW);
  for (const right of [save([], later, 'omitted'), save([mx], later, 'conflict'),
    save([{ priority: 0, exchange: '.' }], later, 'clipped'), save([], later, 'late')]) {
    const diff = buildCliLookupDiff(left, right, later, { domainMode: 'same' });
    const comparison = buildCliLookupTimeline([left, right], later).transitions[0]!.comparison;
    const reconciliation = buildCliLookupReconciliation([left, right], later);
    for (const id of ['mail', 'null-mx', 'dns-mx']) {
      for (const view of [diff.comparison, comparison]) assert.equal(view.rows.find(row => row.id === id)?.state, 'unavailable');
      assert.equal(reconciliation.fields.find(row => row.id === id)?.state, 'non_comparable');
    }
  }
  for (const records of [[{ ...mx, priority: 20 }], [{ ...mx, exchange: 'backup.example' }], []]) {
    const right = save(records, later);
    const rows = buildCliLookupTimeline([left, right], later).transitions[0]!.comparison.rows;
    assert.equal(rows.find(row => row.id === 'dns-mx')?.state, 'different');
    assert.equal(rows.find(row => row.id === 'mail')?.state, records.length ? 'equal' : 'different');
    assert.equal(buildCliLookupReconciliation([left, right], later).fields.find(row => row.id === 'dns-mx')?.state, 'disagreement');
  }
  const policies = buildCliLookupDiff(left, save([mx], later, 'failed-policy'), later, { domainMode: 'same' }).comparison.rows;
  assert.equal(policies.find(row => row.id === 'spf')?.state, 'equal');
  assert.equal(policies.find(row => row.id === 'dmarc')?.state, 'unavailable');
  assert.equal(policies.find(row => row.id === 'dns-mx')?.state, 'equal');
  const same = save([mx, { ...mx, exchange: 'MX.EXAMPLE.' }], later);
  assert.equal(buildCliLookupDiff(left, same, later, { domainMode: 'same' }).comparison.rows.find(row => row.id === 'dns-mx')?.state, 'equal');
});

test('aggregate DNS success alone never establishes a CNAME or CAA change', () => {
  const domain = 'alias.example';
  const save = (name: string, at: string, diagnostics: boolean) => {
    const base = lookupResult(domain);
    const { dns } = base.availability;
    Object.assign(dns, { source: 'dns', observedAt: at });
    Object.assign(dns.records, { cname: [name], caa: [{ critical: 0, tag: 'issue', value: name }] });
    if (diagnostics) {
      const outcome = { status: 'success', detail: 'records', truncated: false, discarded: 0 };
      Object.assign(dns.diagnostics, { cname: outcome, caa: outcome });
    } else Reflect.deleteProperty(dns, 'diagnostics');
    return JSON.stringify(buildCliLookupDocument(domain, classifiedDomain(domain), base, at, 'deep'));
  };
  const later = '2026-08-21T00:00:00.000Z';
  for (const complete of [false, true]) {
    const inputs = [save('before.example', NOW, complete), save('after.example', later, complete)] as const;
    const diff = buildCliLookupDiff(...inputs, later, { domainMode: 'same' });
    const timeline = buildCliLookupTimeline([...inputs], later);
    const reconciliation = buildCliLookupReconciliation([...inputs], later);
    for (const id of ['dns-cname', 'dns-caa']) {
      for (const view of [diff.comparison, timeline.transitions[0]!.comparison]) {
        assert.equal(view.rows.find(row => row.id === id)?.state, complete ? 'different' : 'unavailable');
      }
      assert.equal(reconciliation.fields.find(row => row.id === id)?.state, complete ? 'disagreement' : 'non_comparable');
    }
  }
});

function classifiedDomain(domain: string): ClassifiedQuery {
  return {
    type: 'domain',
    value: domain,
    inputHostname: domain,
    registrableDomain: domain,
    isSubdomain: false,
  };
}

function lookupResult(domain: string, status = 'success', address?: string) {
  return {
    rdap: {
      parsed: {
        domain: domain.toUpperCase(),
        registrar: { name: domain.startsWith('left') ? 'Registrar One' : 'Registrar Two' },
        lifecycle: { createdDateIso: domain.startsWith('left') ? '2025-01-01T00:00:00.000Z' : '2025-02-01T00:00:00.000Z' },
        nameservers: [`ns1.${domain}`],
      },
    },
    whois: { skipped: true, detail: 'WHOIS is omitted in fast mode.' },
    availability: {
      applicable: true,
      domain,
      state: 'registered',
      confidence: 'high',
      dns: { status: 'success', diagnostics: { a: { status: 'success', detail: 'records' }, aaaa: { status: 'not_found', detail: 'no_data' } }, records: {
        a: [address ?? (domain.startsWith('left') ? '192.0.2.10' : '192.0.2.20')], aaaa: [], cname: [], caa: [],
      } },
    },
    diagnostics: {
      version: 8,
      rdap: { status },
      whois: { status: 'skipped' },
      availability: { status: 'complete' },
    },
  };
}

function savedLookup(
  domain: string,
  generatedAt = NOW,
  address?: string,
  collectionContext: Readonly<{ observerLabel?: string; vantageLabel?: string }> = {},
): string {
  return JSON.stringify(buildCliLookupDocument(
    domain,
    classifiedDomain(domain),
    lookupResult(domain, 'success', address),
    generatedAt,
    'fast',
    collectionContext,
  ));
}

function scopedLookup(
  hostname: string, timestamp: string, address: string,
  options: { dnssec?: string; nameserver?: string; nameserversTruncated?: boolean; publisher?: 'whois'; registration?: string;
    assessment?: 'rdap' | 'whois' | 'dns' | null;
    dns?: Record<string, unknown>; technology?: { status: string; ids: string[] } } = {},
) {
  const domain = 'example.test';
  const source = lookupResult(domain, 'success', address);
  const publication = { ...source.rdap.parsed, dnssec: options.dnssec ?? 'signed', nameservers: [options.nameserver ?? 'registry.example'],
    ...(options.nameserversTruncated ? { nameserversTruncated: true } : {}) };
  return JSON.stringify(buildCliLookupDocument(hostname, classifyQuery(hostname), {
    ...source,
    ...(options.publisher === 'whois' ? { rdap: null, whois: { parsed: { ...publication, domainName: domain } }, diagnostics: {
      ...source.diagnostics, rdap: { status: 'error' }, whois: { status: 'success' },
    } } : { rdap: { parsed: publication } }),
    availability: {
      ...source.availability, observationHostname: hostname,
      ...(options.assessment === null ? {} : { source: options.assessment ?? options.publisher ?? 'rdap' }),
      state: options.registration ?? 'registered',
      dns: options.dns ?? { status: 'success', records: { a: [address], ns: ['resolver.example'] },
        diagnostics: { a: { status: 'success', detail: 'records' } } },
      webCollectionQuality: capturedWebCollectionQuality('complete', 'complete'),
      ...(options.technology ? { technologyProfile: {
        status: options.technology.status, findings: options.technology.ids.map(id => ({ id })),
      } } : {}),
    },
  }, timestamp, 'deep'));
}

test('saved date comparisons withhold unqualified dates without losing unrelated expiry evidence', () => {
  const capture = '2026-08-02T00:00:00.000Z';
  const earlier = JSON.parse(savedLookup('example.test', NOW));
  earlier.rdap.parsed.lifecycle.expiryDateIso = '2030-01-01T00:00:00.000Z';
  const left = JSON.stringify(earlier);
  for (const condition of ['complete', 'clipped', 'future', 'partial', 'error', 'post-capture', 'future-expiry']) {
    const later = structuredClone(earlier);
    later.generatedAt = capture;
    const parsed = later.rdap.parsed;
    parsed.lifecycle.createdDateIso = '2020-01-01T00:00:00.000Z';
    if (condition === 'future') parsed.lifecycle.createdDateIso = '2099-01-01T00:00:00.000Z';
    if (condition === 'clipped') parsed.eventsTruncated = true;
    if (condition === 'partial' || condition === 'error') later.diagnostics.rdap.status = condition;
    if (condition === 'post-capture') later.rdap.fetchedAt = '2026-09-01T00:00:00.000Z';
    if (condition === 'future-expiry') parsed.lifecycle.expiryDateIso = '2031-01-01T00:00:00.000Z';
    const right = JSON.stringify(later);
    const changed = condition === 'complete' || condition === 'future-expiry';
    for (const [a, b] of [[left, right], [right, left]] as const) {
      const diff = buildCliLookupDiff(a, b, capture, { domainMode: 'same' }).comparison;
      const timeline = buildCliLookupTimeline([a, b], capture);
      for (const { rows } of [diff, timeline.transitions[0]!.comparison]) {
        assert.equal(rows.find(row => row.id === 'created')?.state, changed ? 'different' : 'unavailable', condition);
        assert.equal(rows.find(row => row.id === 'expires')?.state, condition === 'future-expiry' ? 'different'
          : changed || condition === 'future' ? 'equal' : 'unavailable', condition);
      }
      const row = buildCliLookupReconciliation([a, b], capture).fields.find(row => row.id === 'created');
      assert.equal(row?.state, changed ? 'disagreement' : 'non_comparable', condition);
      assert.ok(row?.values.every(value => value.comparable === changed));
    }
  }
});

test('keeps registry publication separate from service scope and resolver nameservers', () => {
  const left = scopedLookup('example.test', NOW, '192.0.2.1');
  const right = scopedLookup('child.example.test', '2026-08-02T00:00:00.000Z', '192.0.2.2', {
    dnssec: 'unsigned', nameserver: 'new-registry.example',
  });
  const { rows } = buildCliLookupDiff(left, right, NOW, { domainMode: 'same' }).comparison;
  const publication = rows.find(row => row.id === 'dnssec');
  assert.equal(publication?.state, 'different');
  assert.equal(publication?.category, 'registration');
  assert.deepEqual([publication?.leftSourceState, publication?.rightSourceState], ['complete', 'complete']);
  assert.deepEqual(rows.filter(row => row.id === 'nameservers').map(row => [row.state, row.left, row.right]),
    [['different', 'registry.example', 'new-registry.example']]);
  assert.equal(rows.find(row => row.id === 'dns-a')?.state, 'not_recorded');
});

test('timeline retains chronology and reports a change at the same host across an intervening child observation', () => {
  const first = scopedLookup('example.test', NOW, '192.0.2.1');
  const child = scopedLookup('child.example.test', '2026-08-02T00:00:00Z', '192.0.2.8');
  const last = scopedLookup('example.test', '2026-08-03T00:00:00Z', '192.0.2.2');
  const result = buildCliLookupTimeline([last, child, first], NOW);
  assert.deepEqual(result.observations.map(item => item.observationHostname), ['example.test', 'child.example.test', 'example.test']);
  assert.equal(result.summary.transitionsWithObservedChanges, 1);
  const continued = result.transitions.find(item => item.kind === 'scope_continuation')!;
  assert.deepEqual([continued.fromObservation, continued.toObservation], [0, 2]);
  assert.deepEqual(continued.comparison.rows.filter(row => row.id === 'dns-a').map(row => [row.state, row.left, row.right]),
    [['different', '192.0.2.1', '192.0.2.2']]);
  assert.ok(!continued.comparison.rows.some(row => row.id === 'nameservers'));
  assert.deepEqual(result.transitions.filter(item => item.kind === 'adjacent').map(item => item.comparison.rows.find(row => row.id === 'dns-a')?.state),
    ['not_recorded', 'not_recorded']);
});

test('reconciles an eligible hostname cohort regardless of file order and never chooses between two cohorts', () => {
  const apex = scopedLookup('example.test', NOW, '192.0.2.1');
  const child = scopedLookup('child.example.test', '2026-08-02T00:00:00.000Z', '192.0.2.2');
  const nextApex = scopedLookup('example.test', '2026-08-03T00:00:00.000Z', '192.0.2.1');
  for (const inputs of [[apex, child, nextApex], [child, nextApex, apex], [nextApex, apex, child]]) {
    const field = buildCliLookupReconciliation(inputs, NOW).fields.find(row => row.id === 'dns-a');
    assert.equal(field?.state, 'agreement');
    assert.deepEqual(field?.values.filter(value => value.comparable).map(value => value.value), ['192.0.2.1', '192.0.2.1']);
    const excluded = field?.values.find(value => !value.comparable);
    assert.deepEqual([excluded?.value, excluded?.sourceState], ['192.0.2.2', 'complete']);
  }
  const secondChild = scopedLookup('child.example.test', '2026-08-04T00:00:00.000Z', '192.0.2.2');
  const ambiguous = buildCliLookupReconciliation([apex, child, nextApex, secondChild], NOW).fields.find(row => row.id === 'dns-a');
  assert.equal(ambiguous?.state, 'non_comparable');
  assert.ok(ambiguous?.values.every(value => !value.comparable));
});

test('does not count persistent conflicts or incomplete technology sets as temporal changes', () => {
  const earlier = scopedLookup('example.test', NOW, '192.0.2.1', {
    registration: 'conflict', technology: { status: 'success', ids: ['platform', 'framework'] },
  });
  const later = scopedLookup('example.test', '2026-08-02T00:00:00.000Z', '192.0.2.1', {
    registration: 'conflict', technology: { status: 'partial', ids: ['platform'] },
  });
  const timeline = buildCliLookupTimeline([earlier, later], NOW);
  assert.equal(timeline.summary.transitionsWithObservedChanges, 0);
  assert.equal(timeline.summary.fields.conflicting, 1);
  assert.equal(timeline.transitions[0]?.comparison.rows.find(row => row.id === 'technology')?.state, 'unavailable');
  assert.match(formatCliLookupTimeline(timeline), /Registration \[conflicting\]/u);
});

test('only complete DNS families and determinate registration participate in temporal comparison', () => {
  const next = '2026-08-02T00:00:00.000Z';
  const make = (at: string, partial: boolean, registration: string, dnssec: string) => scopedLookup('example.test', at, '192.0.2.1', {
    registration, dnssec,
    dns: {
      status: partial ? 'partial' : 'success',
      records: { a: partial ? ['192.0.2.1'] : ['192.0.2.1', '192.0.2.2'], aaaa: [partial ? '2001:db8::2' : '2001:db8::1'] },
      diagnostics: { a: { status: 'success', detail: 'records', truncated: partial, discarded: 0 },
        aaaa: { status: 'success', detail: 'records', truncated: false, discarded: 0 } },
    },
  });
  const earlier = make(NOW, false, 'for_sale', 'signed');
  const later = make(next, true, 'registered', 'unknown');
  const timeline = buildCliLookupTimeline([earlier, later], next);
  const rows = new Map(timeline.transitions[0]?.comparison.rows.map(row => [row.id, row]));
  assert.deepEqual([rows.get('dns-a')?.state, rows.get('dns-a')?.right, rows.get('dns-a')?.rightSourceState],
    ['unavailable', '192.0.2.1', 'partial']);
  assert.deepEqual([rows.get('dns-aaaa')?.state, rows.get('dns-aaaa')?.rightSourceState], ['different', 'complete']);
  assert.equal(rows.get('source-health')?.state, 'different');
  assert.equal(rows.get('registration')?.state, 'equal');
  assert.equal(rows.get('dnssec')?.state, 'unavailable');
  const unknown = make(NOW, false, 'unknown', 'unknown');
  assert.equal(buildCliLookupReconciliation([unknown, make(next, false, 'unknown', 'unknown')], next)
    .fields.find(field => field.id === 'registration')?.state, 'non_comparable');
  assert.equal(buildCliLookupDiff(unknown, later, next, { domainMode: 'same' }).comparison.rows
    .find(field => field.id === 'registration')?.state, 'unavailable');
});

test('saved Lookup comparison does not mistake omitted or capped answers for a complete set', () => {
  const next = '2026-08-02T00:00:00.000Z';
  const retained = Array.from({ length: 101 }, (_, index) => `192.0.2.${index + 1}`);
  const make = (at: string, records: Record<string, unknown>, detail = 'records') => scopedLookup('example.test', at, '192.0.2.1', {
    dns: { status: 'success', records, diagnostics: { a: { status: detail === 'records' ? 'success' : 'not_found', detail },
      aaaa: { status: 'success', detail: 'records' } } },
  });
  const earlier = make(NOW, { a: ['192.0.2.1'], aaaa: ['2001:db8::1'] });
  const omitted = make(next, { aaaa: ['2001:db8::2'] });
  const absent = make(next, { a: [], aaaa: ['2001:db8::2'] }, 'no_data');
  const compare = (left: string, right: string) => buildCliLookupDiff(left, right, next, { domainMode: 'same' }).comparison.rows;
  assert.equal(compare(earlier, omitted).find(row => row.id === 'dns-a')?.state, 'unavailable');
  assert.equal(compare(earlier, omitted).find(row => row.id === 'dns-aaaa')?.state, 'different');
  assert.equal(compare(earlier, absent).find(row => row.id === 'dns-a')?.state, 'missing');
  const failed = JSON.parse(make(next, { a: ['192.0.2.2'], aaaa: ['2001:db8::2'] }));
  failed.availability.dns.status = 'error';
  for (const family of ['dns-a', 'dns-aaaa']) {
    assert.equal(compare(earlier, JSON.stringify(failed)).find(row => row.id === family)?.state, 'unavailable');
  }
  const cappedLeft = make(NOW, { a: retained, aaaa: ['2001:db8::1'] });
  const cappedRight = make(next, { a: [...retained.slice(0, -1), '192.0.2.200'], aaaa: ['2001:db8::1'] });
  const capped = compare(cappedLeft, cappedRight).find(row => row.id === 'dns-a');
  assert.deepEqual([capped?.state, capped?.leftSourceState, capped?.rightSourceState], ['unavailable', 'partial', 'partial']);
});

test('saved Lookup comparison keeps historical address values without inferring a family outcome', () => {
  const next = '2026-08-02T00:00:00.000Z';
  const historical = scopedLookup('example.test', NOW, '192.0.2.1', {
    dns: { status: 'success', records: { a: ['192.0.2.1'], aaaa: [] } },
  });
  const current = scopedLookup('example.test', next, '192.0.2.2');
  const rows = buildCliLookupDiff(historical, current, next, { domainMode: 'same' }).comparison.rows;
  const address = rows.find(row => row.id === 'dns-a');
  assert.deepEqual([address?.state, address?.left, address?.right], ['unavailable', '192.0.2.1', '192.0.2.2']);
  assert.equal(rows.find(row => row.id === 'dns-aaaa')?.state, 'unavailable');
});

test('registration publication changes and partial nameserver sets do not establish same-source drift', () => {
  const next = '2026-08-02T00:00:00.000Z';
  const last = '2026-08-03T00:00:00.000Z';
  const first = scopedLookup('example.test', NOW, '192.0.2.1');
  const fallback = scopedLookup('example.test', next, '192.0.2.1', { publisher: 'whois', nameserver: 'different.example' });
  const agreement = scopedLookup('example.test', last, '192.0.2.1');
  const changed = buildCliLookupTimeline([first, fallback], last).transitions[0]?.comparison.rows.find(row => row.id === 'nameservers');
  assert.deepEqual([changed?.state, changed?.left, changed?.right], ['unavailable', 'registry.example', 'different.example']);
  const field = buildCliLookupReconciliation([fallback, agreement, first], last).fields.find(row => row.id === 'nameservers');
  assert.equal(field?.state, 'agreement');
  assert.deepEqual(field?.values.map(value => value.comparable), [false, true, true]);
  const limited = scopedLookup('example.test', last, '192.0.2.1', { nameserver: 'retained.example', nameserversTruncated: true });
  assert.equal(buildCliLookupDiff(first, limited, last, { domainMode: 'same' }).comparison.rows
    .find(row => row.id === 'nameservers')?.state, 'unavailable');
});

test('saved Lookup comparisons qualify each nameserver publication before using its set', () => {
  const next = '2026-08-02T00:00:00.000Z';
  for (const source of ['rdap', 'whois'] as const) {
    const make = (at: string, nameserver: string) => scopedLookup('example.test', at, '192.0.2.1',
      source === 'whois' ? { nameserver, publisher: source } : { nameserver });
    const first = make(NOW, 'ns1.example');
    const change = make(next, 'ns2.example');
    const row = (left: string, right: string) => buildCliLookupDiff(left, right, next, { domainMode: 'same' })
      .comparison.rows.find(field => field.id === 'nameservers');
    assert.equal(row(first, change)?.state, 'different');
    const gaps = source === 'rdap' ? [{ domain: 'other.example' }, { serverTruncated: true }]
      : [{ domainName: 'other.example' }, { fieldsTruncated: ['nameservers'] }, { chainStatus: 'partial' }];
    for (const gap of gaps) {
      const later = JSON.parse(change);
      Object.assign(later[source].parsed, gap);
      const incomplete = JSON.stringify(later);
      for (const pair of [[first, incomplete], [incomplete, first]] as const) {
        assert.equal(row(...pair)?.state, 'unavailable');
        assert.equal(buildCliLookupTimeline([...pair], next).transitions[0]?.comparison.rows.find(item => item.id === 'nameservers')?.state, 'unavailable');
        assert.equal(buildCliLookupReconciliation([...pair], next).fields.find(item => item.id === 'nameservers')?.state, 'non_comparable');
      }
    }
  }
});

describe('saved Lookup comparisons use only a registration publication for the domain', () => {
  const next = '2026-08-02T00:00:00.000Z', last = '2026-08-03T00:00:00.000Z';
  const FIELDS = ['registrar', 'dnssec', 'created', 'expires', 'nameservers'];
  const BEFORE = { registrar: 'First Registrar', dnssec: 'signed', nameservers: ['ns.first.example'], createdDateIso: '2020-01-01T00:00:00.000Z', expiryDateIso: '2030-01-01T00:00:00.000Z' };
  const AFTER = { registrar: 'Next Registrar', dnssec: 'unsigned', nameservers: ['ns.next.example'], createdDateIso: '2021-01-01T00:00:00.000Z', expiryDateIso: '2031-01-01T00:00:00.000Z' };
  const OWN = { domainName: 'example.test', registrar: 'WHOIS Registrar', dnssec: 'signed', nameservers: ['ns.whois.example'], createdDateIso: '2020-01-01T00:00:00.000Z', expiryDateIso: '2030-01-01T00:00:00.000Z' };
  const save = (at: string, rdap: Record<string, unknown> | null, whois: Record<string, unknown> | null = null, availability: Record<string, unknown> = {}, rdapStatus = 'success') => {
    const base = lookupResult('example.test');
    return JSON.stringify(buildCliLookupDocument('example.test', classifiedDomain('example.test'), {
      ...base,
      rdap: rdap ? { fetchedAt: at, parsed: { ...rdap, registrar: { name: rdap.registrar } } } : null,
      whois: whois ? { queriedAt: at, parsed: whois } : null,
      availability: { ...base.availability, source: rdap ? 'rdap' : 'whois', ...availability },
      diagnostics: { ...base.diagnostics, rdap: rdap ? { status: rdapStatus, fetchedAt: at } : { status: 'error' }, whois: whois ? { status: 'complete', queriedAt: at } : { status: 'skipped' } },
    }, at, 'deep'));
  };
  /** Field states in both input orders, from diff, timeline and reconciliation. */
  const compare = (left: string, right: string) => {
    const states = new Map<string, Set<string | undefined>>(['registration', ...FIELDS].map(id => [id, new Set()]));
    for (const pair of [[left, right], [right, left]] as const) {
      const diff = buildCliLookupDiff(...pair, last, { domainMode: 'same' }).comparison.rows;
      const timeline = buildCliLookupTimeline([...pair], last).transitions[0]!.comparison.rows;
      const reconciliation = buildCliLookupReconciliation([...pair], last).fields;
      for (const [id, found] of states) {
        for (const rows of [diff, timeline, reconciliation]) found.add(rows.find(row => row.id === id)?.state);
      }
    }
    return Object.fromEntries([...states].map(([id, found]) => [id, [...found].sort().join(' ')]));
  };
  const all = (state: string) => Object.fromEntries(FIELDS.map(id => [id, state]));
  const CHANGED = 'different disagreement', SAME = 'agreement equal', WITHHELD = 'non_comparable unavailable';

  test('a complete change in the same source is still found', () => {
    for (const name of ['example.test', 'EXAMPLE.TEST.']) {
      assert.deepEqual(compare(save(NOW, { domain: 'example.test', ...BEFORE }, OWN), save(next, { domain: name, ...AFTER }, OWN)), { registration: SAME, ...all(CHANGED) });
    }
    assert.deepEqual(compare(save(NOW, null, { domainName: 'example.test', ...BEFORE }), save(next, null, { domainName: 'example.test', ...AFTER })), { registration: SAME, ...all(CHANGED) });
  });

  test('RDAP for another or unnamed domain cannot change the result of matching WHOIS', () => {
    for (const domain of ['other.test', null]) {
      const [left, right] = [save(NOW, { domain, ...BEFORE }, OWN), save(next, { domain, ...AFTER }, OWN)];
      // The registration state came from the RDAP answer, so it is withheld with it.
      assert.deepEqual(compare(left, right), { registration: WITHHELD, ...all(SAME) }, String(domain));
      const row = buildCliLookupDiff(left, right, last, { domainMode: 'same' }).comparison.rows.find(item => item.id === 'registrar');
      assert.deepEqual([row?.source, row?.left, row?.right], ['WHOIS publication', 'WHOIS Registrar', 'WHOIS Registrar']);
      // A change WHOIS itself reports for the domain is still found.
      assert.deepEqual(compare(left, save(next, { domain, ...BEFORE }, { ...OWN, ...AFTER })), { registration: WITHHELD, ...all(CHANGED) }, String(domain));
      assert.equal(compare(save(NOW, { domain, ...BEFORE }, OWN, { source: 'whois' }), save(next, { domain, ...AFTER }, OWN, { source: 'whois' })).registration, SAME);
    }
  });

  test('no value is compared when neither publication names the domain', () => {
    for (const domain of ['other.test', null]) {
      for (const domainName of ['third.test', null]) {
        const [left, right] = [save(NOW, { domain, ...BEFORE }, { ...OWN, domainName }), save(next, { domain, ...AFTER }, { ...OWN, domainName }, { state: 'available' })];
        assert.deepEqual(compare(left, right), { registration: WITHHELD, ...all(WITHHELD) }, `${domain} ${domainName}`);
        const row = buildCliLookupDiff(left, right, last, { domainMode: 'same' }).comparison.rows.find(item => item.id === 'registrar');
        assert.deepEqual([row?.left, row?.right], ['First Registrar', 'Next Registrar']);
        assert.match(row?.limitations.join(' ') ?? '', /does not identify this domain/u);
      }
      assert.deepEqual(compare(save(NOW, null, { ...BEFORE, domainName: domain }), save(next, null, { ...AFTER, domainName: domain })), { registration: WITHHELD, ...all(WITHHELD) });
    }
  });

  test('values repeated by the decision are not compared without a publication that states them', () => {
    const { registrar: _, ...first } = BEFORE, { registrar: __, ...second } = AFTER;
    const repeated = (at: string, source: 'rdap' | 'whois', parsed: object, decision: Record<string, unknown>) => {
      const document = JSON.parse(source === 'rdap' ? save(at, { registrar: null }, null, decision) : save(at, null, {}, decision));
      document[source].parsed = parsed;
      return JSON.stringify(document);
    };
    for (const [source, name] of [['rdap', 'domain'], ['whois', 'domainName']] as const) {
      const states = (parsed: object) => compare(repeated(NOW, source, parsed, first), repeated(next, source, parsed, second));
      assert.deepEqual(states({}), { registration: WITHHELD, ...all(WITHHELD) }, source);
      assert.deepEqual(states({ [name]: 'example.test' }), { registration: SAME, ...all(WITHHELD) }, source);
    }
  });

  test('a change of publisher is not a change of registration', () => {
    const complete = save(NOW, { domain: 'example.test', ...BEFORE }, OWN);
    for (const other of [save(next, { domain: 'other.test', ...AFTER }, OWN), save(next, null, OWN)]) {
      assert.deepEqual(compare(complete, other), { registration: WITHHELD, ...all(WITHHELD) });
    }
  });

  test('an omission withholds the values it can affect, without falling back to WHOIS', () => {
    const complete = save(NOW, { domain: 'example.test', ...BEFORE }, OWN);
    const after = (gap: object, status?: string) => save(next, { domain: 'example.test', ...AFTER, ...gap }, OWN, {}, status);
    assert.deepEqual(compare(complete, after({ serverTruncated: true })), { registration: SAME, ...all(WITHHELD) });
    assert.deepEqual(compare(complete, after({}, 'partial')), { registration: SAME, ...all(WITHHELD) });
    assert.deepEqual(compare(complete, after({ entitiesTruncated: true, truncatedEntityRoles: ['registrar'] })), { registration: SAME, ...all(CHANGED), registrar: WITHHELD });
    assert.deepEqual(compare(complete, after({ entitiesTruncated: true, truncatedEntityRoles: ['technical'] })), { registration: SAME, ...all(CHANGED) });
    assert.deepEqual(compare(complete, after({ eventsTruncated: true })), { registration: SAME, ...all(CHANGED), created: WITHHELD, expires: WITHHELD });
    const whois = (at: string, value: object) => save(at, null, { domainName: 'example.test', ...value });
    assert.deepEqual(compare(whois(NOW, BEFORE), whois(next, { ...AFTER, fieldsTruncated: ['dnssec', 'registrar'] })),
      { registration: SAME, ...all(CHANGED), registrar: WITHHELD, dnssec: WITHHELD });
  });

  test('a not-found answer has no publication to identify, so a registration can still end', () => {
    const missing = buildCliLookupDocument('example.test', classifiedDomain('example.test'), { ...lookupResult('example.test'),
      rdap: { fetchedAt: next, upstreamStatus: 404, parsed: null }, availability: { ...lookupResult('example.test').availability, source: 'rdap', state: 'available' },
      diagnostics: { ...lookupResult('example.test').diagnostics, rdap: { status: 'not_found', fetchedAt: next } } }, next, 'deep');
    assert.equal(compare(save(NOW, { domain: 'example.test', ...BEFORE }), JSON.stringify(missing)).registration, CHANGED);
  });

  test('a timeline finds a change across a middle capture that cannot be compared', () => {
    const first = save(NOW, { domain: 'example.test', ...BEFORE }, OWN), after = save(last, { domain: 'example.test', ...AFTER }, OWN);
    for (const middle of [{ domain: 'example.test', serverTruncated: true }, { domain: 'other.test' }]) {
      const transitions = buildCliLookupTimeline([first, save(next, { ...AFTER, ...middle }, OWN), after], last).transitions;
      const states = (index: number) => FIELDS.map(id => transitions[index]?.comparison.rows.find(row => row.id === id)?.state);
      assert.deepEqual(transitions.map(item => [item.fromObservation, item.toObservation, item.kind]), [[0, 1, 'adjacent'], [1, 2, 'adjacent'], [0, 2, 'scope_continuation']]);
      assert.deepEqual([states(0), states(1), states(2)], [FIELDS.map(() => 'unavailable'), FIELDS.map(() => 'unavailable'), FIELDS.map(() => 'different')], JSON.stringify(middle));
    }
  });

  test('a timeline finds a change across a middle capture whose source failed, but not across an answer without the value', () => {
    const rdap = (at: string, value: Record<string, unknown>) => save(at, { domain: 'example.test', ...value });
    const whois = (at: string, value: Record<string, unknown>) => save(at, null, { domainName: 'example.test', ...value });
    const continued = (first: string, middle: string, after: string) => buildCliLookupTimeline([first, middle, after], last).transitions
      .filter(item => item.kind === 'scope_continuation').flatMap(item => item.comparison.rows.map(row => [row.id, row.state]));
    for (const [source, capture] of Object.entries({ rdap, whois })) {
      const [first, after] = [capture(NOW, BEFORE), capture(last, AFTER)];
      const rows = Object.fromEntries(continued(first, save(next, null, null, { source }), after));
      assert.deepEqual(FIELDS.map(id => rows[id]), FIELDS.map(() => 'different'), source);
      // A source that answered without a registrar is an observation of its own.
      assert.deepEqual(continued(first, capture(next, { ...BEFORE, registrar: null }), after), [], source);
    }
    const missing = JSON.parse(save(next, null, null, { source: 'rdap', state: 'available' }));
    missing.diagnostics.rdap = { status: 'not_found', fetchedAt: next };
    const ended = continued(rdap(NOW, BEFORE), JSON.stringify(missing), rdap(last, AFTER)).map(([id]) => id);
    assert.ok(!ended.includes('registrar') && !ended.includes('registration'));
  });
});

test('joins only comparable registration assessments across intervening fallback evidence', () => {
  const between = '2026-08-02T00:00:00.000Z', last = '2026-08-03T00:00:00.000Z';
  const first = scopedLookup('example.test', NOW, '192.0.2.1', { registration: 'available' });
  const fallback = scopedLookup('example.test', between, '192.0.2.1', { assessment: 'dns' });
  const after = scopedLookup('example.test', last, '192.0.2.1');
  const timeline = buildCliLookupTimeline([after, fallback, first], last);
  const state = (rows: typeof timeline.transitions[number]['comparison']['rows']) => rows.find(row => row.id === 'registration')?.state;
  assert.deepEqual(timeline.transitions.map(item => [item.fromObservation, item.toObservation, state(item.comparison.rows)]), [
    [0, 1, 'unavailable'], [1, 2, 'unavailable'], [0, 2, 'different'],
  ]);
  const field = buildCliLookupReconciliation([first, fallback, after], last).fields.find(row => row.id === 'registration');
  assert.equal(field?.state, 'disagreement');
  assert.deepEqual(field?.values.map(value => value.comparable), [true, false, true]);
  const historical = scopedLookup('example.test', NOW, '192.0.2.1', { assessment: null });
  assert.equal(state(buildCliLookupDiff(historical, after, last, { domainMode: 'same' }).comparison.rows), 'unavailable');
});

describe('CLI automation arguments', () => {
  test('parses opt-in output, strict-exit, event, diff, manual, and checkpoint controls', () => {
    assert.deepEqual(parseCliArguments(['manual']), { action: 'manual' });
    assert.deepEqual(parseCliArguments([
      'manifest', 'lookup.json', 'comparison.json', '--workflow', 'domain review',
      '--configuration-digest', `sha256:${'a'.repeat(64)}`, '--json',
    ]), {
      action: 'manifest', sources: ['lookup.json', 'comparison.json'], workflow: 'domain review',
      configurationDigestSha256: `sha256:${'a'.repeat(64)}`, output: 'json', quiet: false, color: true,
    });
    assert.deepEqual(parseCliArguments(['diff', 'left.json', 'right.json', '--json']), {
      action: 'diff', leftSource: 'left.json', rightSource: 'right.json', leftSessionId: null, rightSessionId: null, output: 'json', quiet: false, color: true,
    });
    assert.deepEqual(parseCliArguments(['diff', 'left.json', 'right.json', '--left-session', 'earlier', '--right-session', 'later']), {
      action: 'diff', leftSource: 'left.json', rightSource: 'right.json', leftSessionId: 'earlier', rightSessionId: 'later', output: 'terminal', quiet: false, color: true,
    });
    assert.deepEqual(parseCliArguments(['timeline', 'first.json', 'second.json', 'latest.json', '--json']), {
      action: 'timeline', sources: ['first.json', 'second.json', 'latest.json'], output: 'json', quiet: false, color: true,
    });
    assert.deepEqual(parseCliArguments(['reconcile', 'office.json', 'mobile.json', '--json']), {
      action: 'reconcile', sources: ['office.json', 'mobile.json'], output: 'json', quiet: false, color: true,
    });
    assert.deepEqual(parseCliArguments(['assurance', 'plan.json', '--json']), {
      action: 'assurance', source: 'plan.json', output: 'json', quiet: false, color: true,
    });
    assert.deepEqual(parseCliArguments(['change-packet', 'change.json', '--json']), {
      action: 'change-packet', source: 'change.json', output: 'json', quiet: false, color: true,
    });
    assert.deepEqual(parseCliArguments(['ct-intake', 'events.json', '--json']), {
      action: 'ct-intake', source: 'events.json', output: 'json', quiet: false, color: true,
    });
    assert.deepEqual(parseCliArguments(['map-observations', 'mapping.json', '--json']), {
      action: 'map-observations', source: 'mapping.json', output: 'json', quiet: false, color: true,
    });
    assert.deepEqual(parseCliArguments(['oam-export', 'findings.json', '--json']), {
      action: 'oam-export', source: 'findings.json', output: 'json', quiet: false, color: true,
    });
    assert.deepEqual(parseCliArguments([
      'sharing-review', 'packet.json', '--marking', 'amber', '--recipient-scope', 'organization',
      '--purpose', 'Reviewed handoff', '--human-reviewed', '--personal-data-reviewed', '--redactions-confirmed', '--json',
    ]), {
      action: 'sharing-review', source: 'packet.json', output: 'json', marking: 'amber', recipientScope: 'organization',
      purpose: 'Reviewed handoff', humanReviewed: true, personalDataReviewed: true, redactionsConfirmed: true,
      quiet: false, color: true,
    });
    assert.deepEqual(parseCliArguments(['lookup', 'example.test', '--strict-exit', '--output', 'result.json', '--force']), {
      action: 'lookup', query: 'example.test', output: 'terminal', deep: false, detail: 'standard', strictExit: true,
      events: false, plan: false, includeAttribution: true, observerLabel: null, vantageLabel: null, quiet: false, color: true, destination: 'result.json', force: true,
    });
    assert.deepEqual(parseCliArguments(['bulk', '--checkpoint', 'bulk.json', '--resume', '--events']), {
      action: 'bulk', source: null, output: 'terminal', deep: false, quiet: false, color: true, concurrency: 4,
      checkpoint: 'bulk.json', resume: true, events: true, plan: false, filter: 'all',
    });
    assert.throws(() => parseCliArguments(['lookup', 'example.test', '--events', '--output', 'result.json']), CliUsageError);
    assert.throws(() => parseCliArguments(['lookup', 'example.test', '--force']), CliUsageError);
    assert.throws(() => parseCliArguments(['lookup', 'example.test', '--recover-output']), CliUsageError);
    assert.throws(() => parseCliArguments(['case', 'open', '--domain', 'example.test', '--output', 'case.json', '--recover-output']), CliUsageError);
    for (const command of ['bulk', 'discover-scan', 'manual']) {
      assert.equal(parseCliArguments([command, '--output', 'report', '--recover-output']).recoverOutput, true);
    }
    assert.throws(() => parseCliArguments(['bulk', '--resume']), CliUsageError);
    assert.throws(() => parseCliArguments(['diff', 'same.json', 'same.json']), CliUsageError);
    assert.throws(() => parseCliArguments(['timeline', 'one.json']), CliUsageError);
    assert.throws(() => parseCliArguments(['timeline', 'same.json', 'same.json']), CliUsageError);
    assert.throws(() => parseCliArguments(['reconcile', 'one.json']), CliUsageError);
    assert.throws(() => parseCliArguments(['manifest', 'one.json']), CliUsageError);
    assert.throws(() => parseCliArguments(['manifest', 'one.json', 'one.json', '--workflow', 'review']), CliUsageError);
  });
});

describe('offline domain assurance', () => {
  test('normalises assurance-family read failures through one usage boundary', async () => {
    const cases = [
      { argv: ['manifest', 'artefact.json', '--workflow', 'review'], label: 'manifest artefact' },
      { argv: ['map-observations', 'mapping.json'], label: 'observation mapping' },
      { argv: ['oam-export', 'bridge.json'], label: 'asset bridge' },
      { argv: ['domain-control', 'control.json'], label: 'domain control' },
      { argv: ['assurance', 'assurance.json'], label: 'domain assurance' },
      { argv: ['change-packet', 'change.json'], label: 'domain change packet' },
      {
        argv: [
          'sharing-review', 'packet.json', '--marking', 'amber', '--recipient-scope', 'organization',
          '--purpose', 'Reviewed handoff', '--human-reviewed', '--personal-data-reviewed', '--redactions-confirmed',
        ],
        label: 'sharing review',
      },
      { argv: ['ct-intake', 'events.json'], label: 'certificate event' },
    ] as const;
    for (const { argv, label } of cases) {
      const stdout = capture();
      const stderr = capture();
      const failRead = async () => {
        throw new Error('Input failed\n/private/source-detail');
      };
      const code = await runCli([...argv], {
        stdout: stdout.stream,
        stderr: stderr.stream,
        readDiffInput: failRead,
        readArtifactInput: failRead,
      });
      assert.equal(code, EXIT_CODES.USAGE, label);
      assert.equal(stdout.value(), '', label);
      assert.match(stderr.value(), new RegExp(`Could not read ${label}`, 'iu'), label);
      assert.doesNotMatch(stderr.value(), /[\r\n].*[\r\n]/u, label);
    }
  });

  test('rejects empty and malformed assurance-family documents before processing', async () => {
    const cases = [
      ['map-observations', 'mapping.json'],
      ['oam-export', 'bridge.json'],
      ['domain-control', 'control.json'],
      ['assurance', 'assurance.json'],
      ['change-packet', 'change.json'],
      ['ct-intake', 'events.json'],
    ] as const;
    for (const argv of cases) {
      for (const input of ['', '{"schema":"first","schema":"second"}']) {
        const stdout = capture();
        const stderr = capture();
        const code = await runCli([...argv], {
          stdout: stdout.stream,
          stderr: stderr.stream,
          readArtifactInput: async () => input,
        });
        assert.equal(code, EXIT_CODES.USAGE, `${argv[0]} ${input ? 'malformed' : 'empty'}`);
        assert.equal(stdout.value(), '', argv[0]);
        assert.match(stderr.value(), /Usage error:/u, argv[0]);
      }
    }
  });

  test('reviews a bounded retirement input without network collection', async () => {
    const stdout = capture();
    let lookupCalled = false;
    const code = await runCli(['assurance', 'retirement.json', '--json'], {
      stdout: stdout.stream,
      stderr: capture().stream,
      now: () => NOW,
      readArtifactInput: async () => JSON.stringify({
        schema: 'whoisleuth.domain-assurance.input',
        version: 2,
        kind: 'retirement',
        domain: 'retired.example',
        checks: { autoRenewDisabled: true, registrarLockMaintained: true },
      }),
      runUnifiedLookup: async () => { lookupCalled = true; },
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.equal(lookupCalled, false);
    assert.equal(JSON.parse(stdout.value()).schema, 'whoisleuth.domain-assurance');
  });

  test('returns partial failure when a pre-sharing review is blocked', async () => {
    const stdout = capture();
    const code = await runCli([
      'sharing-review', 'lookup.json', '--marking', 'clear', '--recipient-scope', 'public',
      '--purpose', 'External handoff', '--json',
    ], {
      stdout: stdout.stream,
      stderr: capture().stream,
      now: () => NOW,
      readArtifactInput: async () => savedLookup('share.example'),
    });
    assert.equal(code, EXIT_CODES.PARTIAL_FAILURE);
    assert.equal(JSON.parse(stdout.value()).summary.status, 'blocked');
  });

  test('assembles a bounded change packet without network collection', async () => {
    const stdout = capture();
    let lookupCalled = false;
    const change = (address: string) => ({
      schema: 'whoisleuth.domain-change.input', version: 1, domain: 'example.test',
      authoritySnapshots: [
        { label: 'Authority A', source: 'fixture', state: 'observed', observedAt: NOW, records: [{ owner: 'example.test', type: 'A', value: address }] },
        { label: 'Authority B', source: 'fixture', state: 'observed', observedAt: NOW, records: [{ owner: 'example.test', type: 'A', value: address }] },
      ],
      resolverSnapshots: [], acmeDependencies: [], certificate: null, hsts: null,
    });
    const code = await runCli(['change-packet', 'change.json', '--json'], {
      stdout: stdout.stream,
      stderr: capture().stream,
      now: () => NOW,
      readArtifactInput: async () => JSON.stringify({
        schema: 'whoisleuth.domain-change-packet.input', version: 1, domain: 'example.test', reference: 'CHG-42',
        preChange: change('192.0.2.10'), postChange: change('192.0.2.20'),
        assurance: {
          schema: 'whoisleuth.domain-assurance.input', version: 2, kind: 'planned-change', domain: 'example.test',
          change: {
            reference: 'CHG-42', startsAt: '2026-08-05T00:00:00Z', endsAt: '2026-08-05T02:00:00Z',
            milestones: [{ id: 'dns', label: 'DNS published', expectedBy: NOW, evidenceSource: 'fixture', state: 'observed', observedAt: NOW, evidenceReference: 'post:dns' }],
            rollbackCriteria: [{ id: 'rollback-dns', condition: 'DNS is unavailable', owner: 'Change lead', state: 'not_met' }],
            postChangeChecks: [{ id: 'post-dns', label: 'DNS agrees', expectedState: 'aligned', evidenceSource: 'fixture', state: 'matched', evidenceReference: 'post:dns' }],
          },
        },
      }),
      runUnifiedLookup: async () => { lookupCalled = true; },
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.equal(lookupCalled, false);
    assert.equal(JSON.parse(stdout.value()).schema, 'whoisleuth.domain-change-packet');
  });
});

describe('local certificate event intake', () => {
  test('emits an import-compatible document without network collection', async () => {
    const stdout = capture();
    let lookupCalled = false;
    const code = await runCli(['ct-intake', 'events.json', '--json'], {
      stdout: stdout.stream,
      stderr: capture().stream,
      now: () => NOW,
      readArtifactInput: async () => JSON.stringify({
        schema: 'whoisleuth.ct-event-batch', version: 1,
        source: { name: 'Fixture source', reference: null, collectedAt: NOW },
        events: [{
          logId: 'fixture:1', observedAt: NOW, certificateSha256: 'a'.repeat(64),
          dnsNames: ['event.example.test'], issuer: null, notAfter: null,
          completeness: 'complete', limitations: [],
        }],
      }),
      runUnifiedLookup: async () => { lookupCalled = true; },
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.equal(lookupCalled, false);
    assert.equal(JSON.parse(stdout.value()).schema, 'whoisleuth.external-findings');
  });

  test('maps source observations and projects them without collection', async () => {
    const mappingStdout = capture();
    const mappedCode = await runCli(['map-observations', 'mapping.json', '--json'], {
      stdout: mappingStdout.stream,
      stderr: capture().stream,
      now: () => NOW,
      readArtifactInput: async () => JSON.stringify({
        schema: 'whoisleuth.external-observation-mapping', version: 1,
        source: { name: 'Fixture source', reference: null, collectedAt: NOW },
        profile: {
          id: 'fixture', version: 1, domainField: 'domain', summaryField: 'summary', observedAtField: 'observedAt',
          referenceField: null, completenessField: null, category: 'other', evidenceClass: 'deployment_observation', limitations: [],
        },
        records: [{ domain: 'mapped.example.test', summary: 'Mapped fixture observation', observedAt: NOW }],
      }),
    });
    assert.equal(mappedCode, EXIT_CODES.SUCCESS);
    const bridgeStdout = capture();
    const bridgeCode = await runCli(['oam-export', 'findings.json', '--json'], {
      stdout: bridgeStdout.stream,
      stderr: capture().stream,
      now: () => NOW,
      readArtifactInput: async () => mappingStdout.value(),
    });
    assert.equal(bridgeCode, EXIT_CODES.SUCCESS);
    assert.equal(JSON.parse(bridgeStdout.value()).assets[0]?.type, 'FQDN');
  });
});

describe('reproducible investigation manifest', () => {
  test('reads ordered local artefacts and emits no source paths', async () => {
    const stdout = capture();
    let lookupCalled = false;
    const code = await runCli(['manifest', '/private/lookup.json', '/private/brief.json', '--workflow', 'domain review', '--json'], {
      stdout: stdout.stream,
      stderr: capture().stream,
      now: () => NOW,
      readDiffInput: async (source) => source.endsWith('lookup.json')
        ? '{"schema":"whoisleuth.cli.lookup","version":1}'
        : '{"schema":"whoisleuth.cli.lookup-brief","version":3}',
      runUnifiedLookup: async () => { lookupCalled = true; },
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.equal(lookupCalled, false);
    const document = JSON.parse(stdout.value());
    assert.equal(document.schema, 'whoisleuth.investigation-manifest');
    assert.doesNotMatch(stdout.value(), /\/private\/|lookup\.json|brief\.json/iu);
  });

  test('stops reading manifest sources when their cumulative bytes exceed the bound', async () => {
    const stderr = capture();
    const large = JSON.stringify({ data: 'x'.repeat(Math.floor(MAX_INVESTIGATION_MANIFEST_TOTAL_BYTES / 3) + 1) });
    let reads = 0;
    const code = await runCli([
      'manifest', 'one.json', 'two.json', 'three.json', 'four.json', '--workflow', 'domain review', '--json',
    ], {
      stdout: capture().stream,
      stderr: stderr.stream,
      now: () => NOW,
      readDiffInput: async () => { reads += 1; return large; },
    });
    assert.equal(code, EXIT_CODES.USAGE);
    assert.equal(reads, 3);
    assert.match(stderr.value(), /combined limit/iu);
  });
});

async function assertPublishedFile(path: string) {
  const file = await lstat(path);
  assert.ok(file.isFile());
  assert.equal(file.nlink, 1);
  if (process.platform === 'win32') {
    // Mode bits do not describe Windows ACLs. Check real access without truncating the file.
    const handle = await open(path, 'r+');
    await handle.close();
  } else {
    assert.equal(file.mode & 0o777, 0o600);
  }
}

describe('safe local output', () => {
  test('rejects report, input and retained-state aliases without collecting or changing files', async t => {
    const root = await mkdtemp(join(tmpdir(), 'cli-file-roles-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const queries = join(root, 'targets.txt');
    const checkpoint = join(root, 'scan.json');
    const alias = join(root, 'alias.txt');
    await writeFile(queries, 'example.test\n');
    await link(queries, alias);
    const discovery = ['discover-scan', 'example.test', '--scan-limit', '1', '--json'];
    let requests = 0;
    const stderr = capture();
    const deps = { now: () => NOW, stdout: capture().stream, stderr: stderr.stream,
      async runUnifiedLookup(classified: ClassifiedQuery) {
        requests++;
        const { availability, diagnostics } = lookupResult(classified.value);
        return { availability, diagnostics };
      },
    };
    const input = ['bulk', queries, '--json'];
    for (const argv of [
      [...input, '--output', alias, '--force'],
      [...input, '--checkpoint', alias],
      [...input, '--checkpoint', checkpoint, '--output', checkpoint, '--force'],
      [...discovery, '--checkpoint', checkpoint, '--output', checkpoint, '--force'],
      [...discovery, '--observation-snapshot', checkpoint, '--output', checkpoint, '--force'],
      [...discovery, '--checkpoint', checkpoint, '--observation-snapshot', checkpoint],
      ['diff', queries, alias, '--json', '--output', alias, '--force'],
    ]) {
      const offset = stderr.value().length;
      assert.equal(await runCli(argv, deps), EXIT_CODES.USAGE);
      assert.match(stderr.value().slice(offset), /must use different paths/u);
      assert.equal(requests, 0);
      assert.deepEqual((await readdir(root)).sort(), ['alias.txt', 'targets.txt']);
      assert.equal(await readFile(queries, 'utf8'), 'example.test\n');
    }
    const machine = capture();
    assert.equal(await runCli([...input, '--checkpoint', alias, '--events'], { ...deps, stderr: machine.stream }), EXIT_CODES.USAGE);
    const events = machine.value().trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(events.map(event => event.event), ['started', 'failed']);
    assert.equal(events.at(-1).reason, 'conflicting_options');
    assert.equal(requests, 0);
    const output = join(root, 'report.json');
    assert.equal(await runCli([...input, '--checkpoint', checkpoint, '--output', output], deps), EXIT_CODES.SUCCESS);
    const saved = await readFile(checkpoint, 'utf8');
    assert.equal(JSON.parse(saved).schema, 'whoisleuth.cli.bulk-checkpoint');
    assert.equal(JSON.parse(await readFile(output, 'utf8')).schema, 'whoisleuth.cli.bulk');
    assert.equal(await runCli([...input, '--checkpoint', checkpoint, '--resume', '--output', checkpoint, '--force'], deps), EXIT_CODES.USAGE);
    assert.equal(await readFile(checkpoint, 'utf8'), saved);
    assert.equal(await runCli([...input, '--checkpoint', checkpoint, '--resume'], deps), EXIT_CODES.SUCCESS);
    assert.equal(requests, 1);
    assert.equal(await runCli(['bulk', queries, '--checkpoint', checkpoint, '--resume', '--jsonl', '--stream'], {
      ...deps, stdout: { write() { throw new Error('Fixture consumer stopped reading'); } },
    }), EXIT_CODES.LOOKUP_FAILED);
    assert.equal(await readFile(checkpoint, 'utf8'), saved);
    assert.equal(await runCli([...input, '--checkpoint', checkpoint, '--resume'], deps), EXIT_CODES.SUCCESS);
    assert.deepEqual((await readdir(root)).sort(), ['alias.txt', 'report.json', 'scan.json', 'targets.txt']);
  });

  test('rejects a blocked output before work and does not replace bytes changed during collection', async t => {
    const root = await mkdtemp(join(tmpdir(), 'cli-output-preflight-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const report = join(root, 'report.json');
    await writeFile(report, 'prior');
    const argv = ['lookup', 'example.test', '--json', '--output'];
    let requests = 0;
    const deps = { stdout: capture().stream, stderr: capture().stream, now: () => NOW,
      async runUnifiedLookup() { requests++; await writeFile(report, 'updated by another writer'); return lookupResult('example.test'); },
    };
    assert.equal(await runCli([...argv, report], deps), EXIT_CODES.USAGE);
    assert.equal(await runCli([...argv, join(root, 'missing', 'report.json')], deps), EXIT_CODES.LOOKUP_FAILED);
    assert.equal(requests, 0);
    assert.equal(await runCli([...argv, report, '--force'], deps), EXIT_CODES.USAGE);
    assert.equal(requests, 1);
    assert.equal(await readFile(report, 'utf8'), 'updated by another writer');
    assert.deepEqual(await readdir(root), ['report.json']);
  });

  test('a closed CLI output pipe leaves a completed Bulk checkpoint immediately resumable', async t => {
    const root = await mkdtemp(join(tmpdir(), 'cli-output-pipe-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const input = join(root, 'targets.txt'), checkpoint = join(root, 'scan.json');
    await writeFile(input, 'example.test\n');
    const argv = ['bulk', input, '--checkpoint', checkpoint, '--jsonl', '--stream'];
    const { availability, diagnostics } = lookupResult('example.test');
    const deps = { now: () => NOW, stdout: capture().stream, stderr: capture().stream,
      runUnifiedLookup: async () => ({ availability, diagnostics }) };
    assert.equal(await runCli(argv, deps), EXIT_CODES.SUCCESS);
    const original = await readFile(checkpoint, 'utf8');

    const guard = new URL('../tools/browser-server-egress-guard.mts', import.meta.url).href;
    const executable = fileURLToPath(new URL('../bin/whoisleuth.mts', import.meta.url));
    const child = spawn(process.execPath, ['--import', guard, executable, ...argv, '--resume'], {
      cwd: root, env: { ...process.env, XDG_CONFIG_HOME: root, NODE_V8_COVERAGE: '' },
      stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000,
    });
    child.stderr.resume();
    child.stdout.destroy();
    assert.deepEqual(await once(child, 'close'), [0, null]);
    assert.equal(await readFile(checkpoint, 'utf8'), original);
    assert.deepEqual((await readdir(root)).sort(), ['scan.json', 'targets.txt']);
    assert.equal(await runCli([...argv, '--resume'], {
      ...deps, runUnifiedLookup: async () => assert.fail('A completed resume must not collect'),
    }), EXIT_CODES.SUCCESS);
  });

  test('only an opted-in terminal recovers the completed Lookup without recollection or a changed policy exit', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'cli-recovery-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const original = join(directory, 'original');
    await writeFile(original, 'keep');
    for (const scenario of ['ci', 'pipe', 'default', 'cancel', 'retry', 'alternate', 'browse', 'invalid']) {
      let requests = 0, attempts = 0;
      const alternate = join(directory, scenario + ' copy');
      const saveAs = scenario === 'alternate' || scenario === 'browse';
      const answers = saveAs ? ['not an action', 'save', alternate]
        : scenario === 'retry' ? ['retry'] : scenario === 'invalid' ? ['x', 'x', 'x'] : [''];
      const stdin = Object.assign(new EventEmitter(), {
        isTTY: true, setRawMode() {}, pause() {},
        resume() { queueMicrotask(() => stdin.emit('data', (answers.shift() ?? '') + '\r')); },
      });
      const stdout = capture(), stderr = capture();
      const browseTarget = join(directory, 'browse target');
      const output = scenario === 'browse' ? ['--browse', '--save-lookup', browseTarget] : ['--json', '--output', original, '--force'];
      const code = await runCli(['lookup', 'example.test', '--strict-exit', ...output,
        ...(scenario === 'default' ? [] : ['--recover-output'])], {
        stdin, stdout: Object.assign(stdout.stream, { isTTY: scenario !== 'pipe' }),
        stderr: Object.assign(stderr.stream, { isTTY: true }),
        environment: scenario === 'ci' ? { CI: '1' } : {}, now: () => NOW,
        runUnifiedLookup: async () => { requests++; return lookupResult('example.test', 'partial'); },
        browseLookupOperation: async options => {
          const result = await options.collect!({ signal: new AbortController().signal, onSourceSettled() {} });
          await writeFile(browseTarget, 'concurrent file');
          return result;
        },
        writePrivateFile: (path, content, options) => writePrivateFile(path, content, options, {
          randomUUID, open, link, unlink,
          async rename(from, to) {
            if (++attempts === 1) throw Object.assign(new Error('private detail'), { code: 'EPERM' });
            await rename(from, to);
          },
        }),
      });
      const unattended = scenario === 'ci' || scenario === 'pipe';
      assert.equal(requests, unattended ? 0 : 1);
      assert.equal(code, unattended ? EXIT_CODES.USAGE : scenario === 'default' ? EXIT_CODES.LOOKUP_FAILED
        : scenario === 'cancel' ? EXIT_CODES.CANCELLED : scenario === 'invalid' ? EXIT_CODES.USAGE : EXIT_CODES.PARTIAL_FAILURE);
      assert.equal(stdout.value(), '');
      assert.doesNotMatch(stderr.value(), /private detail|\.tmp/u);
      assert.equal(stdin.listenerCount('data'), 0);
      if (unattended || scenario === 'default') assert.deepEqual(answers, ['']);
      if (scenario === 'retry' || saveAs) {
        const saved = await readFile(scenario === 'retry' ? original : alternate, 'utf8');
        assert.equal(JSON.parse(saved).query, 'example.test');
        assert.equal(JSON.parse(saved).diagnostics.rdap.status, 'partial');
      }
      if (scenario === 'retry') await writeFile(original, 'keep');
      assert.equal(await readFile(original, 'utf8'), 'keep');
    }
    assert.equal(await readFile(join(directory, 'browse target'), 'utf8'), 'concurrent file');
    assert.deepEqual((await readdir(directory)).sort(), ['alternate copy', 'browse copy', 'browse target', 'original']);
  });

  test('writes privately, refuses replacement by default, and replaces only with --force', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'whoisleuth-cli-output-'));
    const destination = join(directory, 'manual.1');
    try {
      const firstStdout = capture();
      assert.equal(await runCli(['manual', '--output', destination], { stdout: firstStdout.stream, stderr: capture().stream }), EXIT_CODES.SUCCESS);
      assert.equal(firstStdout.value(), '');
      assert.match(await readFile(destination, 'utf8'), /^\.TH WHOISLEUTH 1/mu);
      await assertPublishedFile(destination);

      const refused = capture();
      assert.equal(await runCli(['manual', '--output', destination], { stderr: refused.stream }), EXIT_CODES.USAGE);
      assert.match(refused.value(), /already exists/u);

      await writeFile(destination, 'stale\n', { mode: 0o600 });
      const replacement = capture();
      const code = await runCli(['manual', '--output', destination, '--force'], { stderr: replacement.stream });
      assert.equal(code, EXIT_CODES.SUCCESS, replacement.value().replaceAll(directory, '<fixture>'));
      assert.match(await readFile(destination, 'utf8'), /^\.TH WHOISLEUTH 1/mu);
      await assertPublishedFile(destination);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('does not publish an output file when command execution fails', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'whoisleuth-cli-failed-output-'));
    const destination = join(directory, 'lookup.json');
    try {
      const code = await runCli(['lookup', 'example.test', '--json', '--output', destination], {
        stderr: capture().stream,
        classifyQuery: () => classifiedDomain('example.test'),
        runUnifiedLookup: async () => { throw new Error('bounded upstream failure'); },
      });
      assert.equal(code, EXIT_CODES.LOOKUP_FAILED);
      await assert.rejects(readFile(destination, 'utf8'), (error: unknown) => (
        Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')
      ));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('saves one exact completed browser document privately and never overwrites it', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'whoisleuth-cli-browser-save-'));
    const destination = join(directory, 'lookup.json');
    try {
      const code = await runCli(['lookup', 'example.test', '--browse', '--save-lookup', destination], {
        stdout: capture().stream,
        stderr: capture().stream,
        canBrowseLookup: () => true,
        classifyQuery: () => classifiedDomain('example.test'),
        runUnifiedLookup: async () => lookupResult('example.test'),
        browseLookupOperation: async (options) => options.collect!({
          signal: new AbortController().signal,
          onSourceSettled: () => undefined,
        }),
      });
      assert.equal(code, EXIT_CODES.SUCCESS);
      const saved = JSON.parse(await readFile(destination, 'utf8'));
      assert.equal(saved.schema, 'whoisleuth.cli.lookup');
      assert.equal(saved.query, 'example.test');
      await assertPublishedFile(destination);

      const refused = capture();
      assert.equal(await runCli(['lookup', 'example.test', '--browse', '--save-lookup', destination], {
        stdout: capture().stream,
        stderr: refused.stream,
        canBrowseLookup: () => true,
        classifyQuery: () => classifiedDomain('example.test'),
        runUnifiedLookup: async () => lookupResult('example.test'),
        browseLookupOperation: async (options) => options.collect!({
          signal: new AbortController().signal,
          onSourceSettled: () => undefined,
        }),
      }), EXIT_CODES.USAGE);
      assert.match(refused.value(), /already exists/u);
      assert.equal(JSON.parse(await readFile(destination, 'utf8')).generatedAt, saved.generatedAt);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('does not save a partial document when collection or browser review fails', async () => {
    for (const failure of ['collection', 'browser'] as const) {
      const directory = await mkdtemp(join(tmpdir(), `whoisleuth-cli-browser-${failure}-`));
      const destination = join(directory, 'lookup.json');
      try {
        const code = await runCli(['lookup', 'example.test', '--browse', '--save-lookup', destination], {
          stdout: capture().stream,
          stderr: capture().stream,
          canBrowseLookup: () => true,
          classifyQuery: () => classifiedDomain('example.test'),
          runUnifiedLookup: async () => {
            if (failure === 'collection') throw new Error('fixture collection failure');
            return lookupResult('example.test');
          },
          browseLookupOperation: async (options) => {
            await options.collect!({
              signal: new AbortController().signal,
              onSourceSettled: () => undefined,
            });
            throw new Error('fixture browser failure');
          },
        });
        assert.equal(code, EXIT_CODES.LOOKUP_FAILED);
        await assert.rejects(readFile(destination, 'utf8'), (error: unknown) => (
          Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')
        ));
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
  });

  test('does not begin a local save after cancellation wins the post-browser boundary', async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'whoisleuth-lookup-cancelled-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const destination = join(directory, 'fixture-review.json');
    const controller = new AbortController();
    let saveCalls = 0;
    const code = await runCli(['lookup', 'example.test', '--browse', '--save-lookup', destination], {
      stdout: capture().stream,
      stderr: capture().stream,
      signal: controller.signal,
      canBrowseLookup: () => true,
      classifyQuery: () => classifiedDomain('example.test'),
      runUnifiedLookup: async () => lookupResult('example.test'),
      browseLookupOperation: async (options) => {
        const document = await options.collect!({
          signal: controller.signal,
          onSourceSettled: () => undefined,
        });
        controller.abort(new DOMException('Aborted', 'AbortError'));
        return document;
      },
      writePrivateFile: async () => {
        saveCalls += 1;
        return destination;
      },
    });
    assert.equal(code, EXIT_CODES.CANCELLED);
    assert.equal(saveCalls, 0);
  });

  for (const phase of ['before-publication', 'after-publication', 'not-cancelled'] as const) {
    test(`browser Lookup save honours the publication boundary (${phase})`, async () => {
      const directory = await mkdtemp(join(tmpdir(), 'whoisleuth-lookup-publication-'));
      const destination = join(directory, 'lookup.json');
      const controller = new AbortController(), entered = deferred<void>(), release = deferred<void>();
      const stderr = capture();
      let publications = 0;
      try {
        const pending = runCli(['lookup', 'example.test', '--browse', '--save-lookup', destination], {
          stdout: capture().stream, stderr: stderr.stream, signal: controller.signal, canBrowseLookup: () => true,
          classifyQuery: () => classifiedDomain('example.test'), runUnifiedLookup: async () => lookupResult('example.test'),
          browseLookupOperation: async options => options.collect!({ signal: controller.signal, onSourceSettled: () => {} }),
          writePrivateFile: (path, content, options) => writePrivateFile(path, content, options, {
            randomUUID, rename, unlink,
            open: async (...args) => {
              const handle = await open(...args);
              return { writeFile: async (...writeArgs) => { await handle.writeFile(...writeArgs); entered.resolve(); await release.promise; },
                sync: () => handle.sync(), close: () => handle.close() };
            },
            link: async (...args) => { await link(...args); publications++; if (phase === 'after-publication') controller.abort(); },
          }),
        });
        await entered.promise;
        if (phase === 'before-publication') controller.abort();
        release.resolve();
        assert.equal(await pending, phase === 'before-publication' ? EXIT_CODES.CANCELLED : EXIT_CODES.SUCCESS);
        assert.equal(publications, phase === 'before-publication' ? 0 : 1);
        assert.deepEqual(await readdir(directory), phase === 'before-publication' ? [] : ['lookup.json']);
        if (phase === 'before-publication') assert.equal(stderr.value(), 'Cancelled by analyst.\n');
        else {
          assert.match(stderr.value(), /Saved the completed private Lookup JSON/u);
          await assertPublishedFile(destination);
        }
      } finally { release.resolve(); await rm(directory, { recursive: true, force: true }); }
    });
  }
});

describe('strict exit and machine progress events', () => {
  test('treats requested source health as strict while keeping skipped and attempt history neutral', () => {
    assert.deepEqual(lookupStrictExitFindings({
      diagnostics: {
        rdap: { status: 'success', attempts: [{ outcome: 'rate_limited' }] },
        whois: { status: 'skipped' },
        registrar: { status: 'partial' },
      },
    }), [{ path: 'diagnostics.registrar.status', state: 'partial' }]);
  });

  test('the documented monitoring examples keep file output separate from progress events', async () => {
    const guide = await readFile(new URL('../docs/cli-specialist.md', import.meta.url), 'utf8');
    const commands = [...guide.matchAll(/\x60(monitor-tick plan\.json --state monitor-state\.json --approve-network[^\x60]*)\x60/gu)]
      .map(match => match[1]!.trim().split(/\s+/u));
    assert.ok(commands.some(argv => argv.includes('--output')));
    assert.ok(commands.some(argv => argv.includes('--events')));
    for (const argv of commands) assert.doesNotThrow(() => parseCliArguments(argv));
  });

  test('an empty source cache warns without breaking the progress stream or disclosing paths', async t => {
    const root = await mkdtemp(join(tmpdir(), 'source-cache-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const path = join(root, 'unaccepted-cache.json');
    await writeFile(path, writeSourceCache({ source: 'kev', current: null, lastAttemptAt: NOW }));
    for (const events of [false, true]) {
      const stdout = capture(), stderr = capture();
      const code = await runCli(['lookup', 'example.test', '--deep', '--json', '--source-cache', path, ...(events ? ['--events'] : [])], {
        stdout: stdout.stream, stderr: stderr.stream, now: () => NOW,
        runUnifiedLookup: async () => lookupResult('example.test'),
      });
      assert.equal(code, 0, stderr.value());
      assert.equal(JSON.parse(stdout.value()).schema, 'whoisleuth.cli.lookup');
      assert.match(stderr.value(), /using bundled data/u);
      assert.doesNotMatch(stderr.value(), /unaccepted-cache|example\.test/u);
      if (!events) continue;
      const records = stderr.value().trim().split('\n').map(line => JSON.parse(line));
      assert.deepEqual(records.map(row => row.event), ['started', 'warning', 'completed']);
      assert.ok(records.every((row, index) => row.schema === CLI_PROGRESS_EVENT_SCHEMA
        && row.version === CLI_PROGRESS_EVENT_VERSION && row.sequence === index));
    }
  });

  test('keeps the final JSON document on stdout and emits only versioned JSONL on stderr', async () => {
    const stdout = capture();
    const stderr = capture();
    const code = await runCli(['lookup', 'example.test', '--deep', '--json', '--strict-exit', '--events'], {
      stdout: stdout.stream,
      stderr: stderr.stream,
      now: () => NOW,
      classifyQuery: () => classifiedDomain('example.test'),
      runUnifiedLookup: async (_classified, options) => {
        options?.onSourceSettled?.({
          source: 'rdap', state: 'partial', complete: false, truncated: false,
          fragment: { status: 'partial', limitation: 'This source returned incomplete evidence; missing fields remain unknown.' },
        });
        return lookupResult('example.test', 'partial');
      },
    });
    assert.equal(code, EXIT_CODES.PARTIAL_FAILURE);
    assert.equal(JSON.parse(stdout.value()).schema, 'whoisleuth.cli.lookup');
    const events = stderr.value().trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(events.map((event) => event.event), ['started', 'source_settled', 'completed']);
    assert.ok(events.every((event, index) => event.schema === CLI_PROGRESS_EVENT_SCHEMA
      && event.version === CLI_PROGRESS_EVENT_VERSION
      && event.sequence === index));
    assert.equal(events.at(-1).exitCode, EXIT_CODES.PARTIAL_FAILURE);
    assert.doesNotMatch(stderr.value(), /example\.test/u);
  });

  test('represents usage failure as a terminal event without mixing human text into JSONL', async () => {
    const stderr = capture();
    const code = await runCli(['lookup', '--events'], {
      stdout: capture().stream,
      stderr: stderr.stream,
      readStdin: async () => '',
      now: () => NOW,
    });
    assert.equal(code, EXIT_CODES.USAGE);
    const events = stderr.value().trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(events.map((event) => event.event), ['started', 'failed']);
    assert.deepEqual(events.at(-1), {
      schema: CLI_PROGRESS_EVENT_SCHEMA,
      version: CLI_PROGRESS_EVENT_VERSION,
      sequence: 1,
      generatedAt: NOW,
      command: 'lookup',
      event: 'failed',
      state: 'usage',
      reason: 'missing_input',
      exitCode: EXIT_CODES.USAGE,
    });
  });

  test('escapes terminal-unsafe Unicode in machine progress events without changing parsed values', () => {
    const stderr = capture();
    const events = createCliProgressEvents(stderr.stream, {
      command: 'lookup', enabled: true, now: () => NOW,
    });
    events.emit({
      event: 'warning',
      source: 'fixture\u009bsource',
      state: 'partial\u202e',
      reason: 'line\u2028break\u00admarker',
    });

    assert.doesNotMatch(stderr.value(), /[\u007f-\u009f\u2028\u2029]|\p{Default_Ignorable_Code_Point}/u);
    const parsed = JSON.parse(stderr.value());
    assert.equal(parsed.source, 'fixture\u009bsource');
    assert.equal(parsed.state, 'partial\u202e');
    assert.equal(parsed.reason, 'line break\u00admarker');
  });

  test('keeps usage reasons independent of human wording and omits the diagnostic from events', async () => {
    for (const reason of ['input_unavailable', 'conflicting_options', 'missing_input', 'invalid_input'] as const) {
      const stderr = capture();
      const code = await runCli(['lookup', '--events'], {
        stdout: capture().stream,
        stderr: stderr.stream,
        readStdin: async () => { throw new CliUsageError('private diagnostic requires different wording', reason); },
        runUnifiedLookup: async () => { throw new Error('must not collect'); },
        now: () => NOW,
      });
      assert.equal(code, EXIT_CODES.USAGE);
      const events = stderr.value().trim().split('\n').map(line => JSON.parse(line));
      assert.deepEqual(events.map(event => event.event), ['started', 'failed']);
      assert.equal(events.at(-1).reason, reason);
      assert.doesNotMatch(stderr.value(), /private diagnostic|different wording/u);
    }
    assert.equal(new CliUsageError('could not read; requires; mutually exclusive').reason, 'invalid_input');
  });

  test('classifies unreadable checkpoints and conflicting discovery options at their owners', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cli-event-input-'));
    try {
      const scenarios = [
        { argv: ['bulk', '--checkpoint', directory, '--resume', '--events'], reason: 'input_unavailable' },
        { argv: ['discover-scan', 'example.test', '--families', 'pluralization', '--dictionary', 'terms.txt', '--events'], reason: 'conflicting_options' },
      ];
      for (const { argv, reason } of scenarios) {
        const stderr = capture();
        const code = await runCli(argv, {
          stdout: capture().stream,
          stderr: stderr.stream,
          readBulkInput: async () => 'example.test',
          readDiscoveryDictionary: async () => { throw new Error('must not read'); },
          runUnifiedLookup: async () => { throw new Error('must not collect'); },
          now: () => NOW,
        });
        assert.equal(code, EXIT_CODES.USAGE);
        const events = stderr.value().trim().split('\n').map(line => JSON.parse(line));
        assert.deepEqual(events.map(event => event.event), ['started', 'failed']);
        assert.equal(events.at(-1).reason, reason);
        assert.ok(!stderr.value().includes(directory));
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe('direct reports and saved Lookup diff', () => {
  test('qualifies saved web evidence in diff and timeline while retaining actual source-health changes', async () => {
    const domain = 'history.example';
    const states = [
      { page: 'complete', http: 'success', password: true },
      { page: 'unavailable', http: 'unavailable', password: false },
      { page: 'partial', http: 'success', password: false },
      { page: undefined, http: 'success', password: false },
      { page: 'complete', http: 'success', password: false },
      { page: 'complete', http: 'success', password: true },
    ] as const;
    const inputs = states.map((state, index) => {
      const quality = state.page ? capturedWebCollectionQuality(state.page, 'complete') : undefined;
      const document = buildCliLookupDocument(domain, classifiedDomain(domain), {
        ...lookupResult(domain), availability: { ...lookupResult(domain).availability,
          activityStatus: 'active', pageTitle: 'Example account', http: { status: state.http },
          ...(quality ? { webCollectionQuality: quality } : {}),
          hasPasswordField: state.password,
        },
      }, `2026-07-0${index + 1}T00:00:00.000Z`, 'deep');
      const saved = parseSavedLookupDocument(JSON.stringify(document));
      assert.deepEqual((saved.availability as Record<string, unknown>).webCollectionQuality, quality);
      return JSON.stringify(saved);
    });
    const timeline = buildCliLookupTimeline(inputs, NOW);
    assert.equal(timeline.summary.transitionCount, 5);
    for (const [index, transition] of timeline.transitions.entries()) {
      const password = transition.comparison.rows.find(row => row.id === 'password-field');
      assert.equal(password?.state, index === 4 ? 'different' : 'unavailable');
      assert.equal(password?.left, index === 0 ? 'Observed' : 'Not observed');
      assert.equal(password?.right, index === 4 ? 'Observed' : 'Not observed');
      assert.equal(transition.comparison.rows.find(row => row.id === 'source-health')?.state, index < 2 ? 'different' : 'equal');
      assert.equal(transition.comparison.counts.different, index < 2 || index === 4 ? 1 : 0);
    }
    assert.equal(timeline.summary.transitionsWithObservedChanges, 3);
    assert.equal(timeline.summary.fields.different, 3);
    const diff = buildCliLookupDiff(inputs[0]!, inputs[1]!, NOW, { domainMode: 'same' });
    assert.deepEqual(diff.comparison, timeline.transitions[0]!.comparison);
    const absence = buildCliLookupDiff(inputs[4]!, inputs[4]!, NOW, { domainMode: 'same' });
    assert.equal(absence.comparison.rows.find(row => row.id === 'password-field')?.state, 'equal');
    let requests = 0;
    for (const command of ['diff', 'timeline']) {
      const stdout = capture();
      assert.equal(await runCli([command, 'before.json', 'after.json', '--json'], {
        stdout: stdout.stream, stderr: capture().stream, now: () => NOW,
        readDiffInput: async source => source === 'before.json' ? inputs[0]! : inputs[1]!,
        runUnifiedLookup: async () => { requests++; throw new Error('Unexpected collection'); },
      }), EXIT_CODES.SUCCESS);
      const output = JSON.parse(stdout.value());
      assert.equal((command === 'diff' ? output.comparison : output.transitions[0].comparison)
        .rows.find((row: { id: string }) => row.id === 'password-field').state, 'unavailable');
    }
    assert.equal(requests, 0);
  });

  test('retains analyst-supplied observation labels without changing collection', async () => {
    const stdout = capture();
    const code = await runCli([
      'lookup', 'example.test', '--json', '--observer', 'Office resolver', '--vantage', 'Melbourne fibre',
    ], {
      stdout: stdout.stream,
      stderr: capture().stream,
      now: () => NOW,
      classifyQuery: () => classifiedDomain('example.test'),
      runUnifiedLookup: async () => lookupResult('example.test'),
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.deepEqual(JSON.parse(stdout.value()).collectionContext, {
      observerLabel: 'Office resolver',
      vantageLabel: 'Melbourne fibre',
    });
  });

  test('renders Markdown and HTML directly from one completed domain lookup', async () => {
    for (const [flag, marker] of [['--markdown', '# Lookup evidence report'], ['--html', '<!doctype html>']] as const) {
      const stdout = capture();
      const code = await runCli(['lookup', 'example.test', flag], {
        stdout: stdout.stream,
        stderr: capture().stream,
        now: () => NOW,
        classifyQuery: () => classifiedDomain('example.test'),
        runUnifiedLookup: async () => lookupResult('example.test'),
      });
      assert.equal(code, EXIT_CODES.SUCCESS);
      assert.match(stdout.value(), new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
      assert.match(stdout.value(), /Generated with WHOISleuth/u);
      assert.doesNotMatch(stdout.value(), /raw response|authorization header/iu);
    }
  });

  test('can omit only the direct report generator footer', async () => {
    const stdout = capture();
    const code = await runCli(['lookup', 'example.test', '--markdown', '--no-attribution'], {
      stdout: stdout.stream,
      stderr: capture().stream,
      now: () => NOW,
      classifyQuery: () => classifiedDomain('example.test'),
      runUnifiedLookup: async () => lookupResult('example.test'),
    });

    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.match(stdout.value(), /\*\*Generator:\*\* WHOISleuth/u);
    assert.doesNotMatch(stdout.value(), /Generated with WHOISleuth/u);
  });

  test('rejects a direct report for non-domain input before collection starts', async () => {
    let lookupCalled = false;
    const stderr = capture();
    const code = await runCli(['lookup', 'AS64500', '--markdown'], {
      stdout: capture().stream,
      stderr: stderr.stream,
      classifyQuery: () => ({ type: 'asn', value: 'AS64500' }),
      runUnifiedLookup: async () => { lookupCalled = true; },
    });
    assert.equal(code, EXIT_CODES.USAGE);
    assert.equal(lookupCalled, false);
    assert.match(stderr.value(), /domain lookups only/u);
  });

  test('compares two bounded saved observations without making a network request', async () => {
    const left = savedLookup('left.example');
    const right = savedLookup('right.example');
    const direct = buildCliLookupDiff(left, right, NOW);
    assert.equal(direct.schema, 'whoisleuth.cli.lookup-diff');
    assert.equal(direct.freshnessReference, undefined);
    assert.equal(direct.comparison.freshness.state, 'unknown');
    assert.ok(direct.comparison.counts.different + direct.comparison.counts.conflicting > 0);
    assert.equal(direct.comparison.rows.find((row) => row.id === 'official-assets')?.state, 'unavailable');
    assert.equal(direct.comparison.rows.find((row) => row.id === 'official-assets')?.left, 'Not observed');
    assert.equal(direct.comparison.rows.find((row) => row.id === 'official-assets')?.right, 'Not observed');
    assert.equal(direct.comparison.rows.find((row) => row.id === 'ip-addresses')?.state, 'different');

    const stdout = capture();
    let lookupCalled = false;
    const code = await runCli(['diff', 'left.json', 'right.json', '--json'], {
      stdout: stdout.stream,
      stderr: capture().stream,
      now: () => NOW,
      readDiffInput: async (source) => source === 'left.json' ? left : right,
      runUnifiedLookup: async () => { lookupCalled = true; },
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.equal(lookupCalled, false);
    assert.equal(JSON.parse(stdout.value()).schema, 'whoisleuth.cli.lookup-diff');
    assert.doesNotMatch(stdout.value(), /response|contact/iu);
  });

  test('pairs only source observations and leaves document generation and JSON independent', async () => {
    const stamp = (observedAt: string) => scopedLookup('example.test', '2026-02-08T00:00:00.000Z', '192.0.2.1', {
      dns: { status: 'partial', complete: false, observedAt },
    });
    for (const flag of ['--plain', '--linear', '--json']) {
      const stdout = capture();
      assert.equal(await runCli(['diff', 'left.json', 'right.json', flag], {
        stdout: stdout.stream, stderr: capture().stream, now: () => NOW,
        readDiffInput: source => stamp(source === 'left.json' ? '2026-02-05T00:00:00.000Z' : '2026-02-02T00:00:00.000Z'),
        runUnifiedLookup: () => assert.fail('An offline diff must not collect.'),
      }), EXIT_CODES.SUCCESS);
      if (flag === '--json') {
        assert.deepEqual(Object.keys(JSON.parse(stdout.value()).left).sort(), ['domain', 'generatedAt', 'mode']);
        assert.doesNotMatch(stdout.value(), /elapsed 3d|DNS coverage:/u);
      } else {
        assert.match(stdout.value(), /DNS coverage: left partial \(incomplete\) · right partial \(incomplete\)/u);
        assert.match(stdout.value(), /Observed: left 2026-02-05.*right 2026-02-02.*elapsed 3d \(right earlier\)/u);
        assert.doesNotMatch(stdout.value(), /observed.*2026-02-08|\u001b/iu);
      }
    }
  });

  test('labels the saved freshness clock and distinguishes unchanged DNS from unavailable evidence', async () => {
    const captured = '2026-02-02T00:00:00.000Z';
    const addressOutcomes = { a: { status: 'success', detail: 'records' }, aaaa: { status: 'success', detail: 'records' } };
    const left = scopedLookup('example.test', '2026-02-01T00:00:00.000Z', '192.0.2.1', {
      dns: { status: 'success', diagnostics: addressOutcomes, records: { a: ['192.0.2.1'], aaaa: ['2001:db8::1'] } },
    });
    const right = scopedLookup('example.test', captured, '192.0.2.2', {
      dns: { status: 'success', diagnostics: addressOutcomes, records: { a: ['192.0.2.2'], aaaa: ['2001:db8::1'] } },
    });
    async function diff(args: string[]) {
      const stdout = capture();
      assert.equal(await runCli(['diff', 'left.json', 'right.json', ...args], {
        stdout: stdout.stream, stderr: capture().stream, now: () => NOW,
        readDiffInput: async source => source === 'left.json' ? left : right,
        runUnifiedLookup: () => assert.fail('An offline diff must not collect.'),
      }), EXIT_CODES.SUCCESS);
      return stdout.value();
    }
    const terminal = await diff([]);
    assert.match(terminal, /^Right generated\s+2026-02-02T00:00:00\.000Z[\s\S]*Source observation times not reported or invalid; elapsed unknown\.\nFreshness clock\s+current · 0 days as of right-hand capture \(offline\)\nChanged/mu);
    const browse = buildLookupDiffBrowserPanels(buildCliLookupDiff(left, right, NOW, { domainMode: 'same' }));
    assert.ok(browse[0]?.lines.includes('Freshness clock: current · 0 days as of right-hand capture (offline)'));
    assert.match(terminal, /^Unchanged fields: .*AAAA records/mu);
    assert.match(terminal, /A records \[different\][\s\S]+\[unavailable\]/u);
    assert.match(terminal, /freshness is relative to the right-hand saved Lookup \(2026-02-02T00:00:00\.000Z\), not the time/u);
    const output = JSON.parse(await diff(['--json']));
    assert.equal(output.generatedAt, NOW);
    assert.deepEqual(output.freshnessReference, { basis: 'right_saved_lookup', at: captured });
    assert.equal(output.comparison.observedAt, captured);
    assert.equal(output.comparison.freshness.ageDays, 0);
    assert.equal(output.comparison.freshness.state, 'current');
    assert.ok(output.limitations.some((text: string) => text.includes(captured) && text.includes('freshness')));
  });

  test('reads historical and current saved Lookups from files and stdin without relaxing admission', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'saved-lookup-review-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const legacy = await readFile(new URL('./fixtures/cli-lookup-v1.json', import.meta.url), 'utf8');
    const current = await readFile(new URL('./fixtures/cli-lookup-v3.json', import.meta.url), 'utf8');
    const leftFilename = join(directory, 'earlier.json');
    const filename = join(directory, 'current.json');
    await writeFile(leftFilename, legacy);
    await writeFile(filename, current);
    const execute = async (args: string[], input = '') => {
      const [stdout, stderr] = [capture(), capture()];
      const code = await runCli(args, {
        stdin: Readable.from([Buffer.from(input)]), stdout: stdout.stream, stderr: stderr.stream,
        now: () => NOW, runUnifiedLookup: () => assert.fail('Saved Lookup review must not collect.'),
      });
      return { code, stdout: stdout.value(), stderr: stderr.value() };
    };
    const diffArgs = ['diff', leftFilename, filename, '--json'];
    const viewArgs = ['view', '--json'];
    const diff = await execute(diffArgs);
    assert.equal(diff.code, EXIT_CODES.SUCCESS, diff.stderr);
    assert.deepEqual(JSON.parse(diff.stdout), buildCliLookupDiff(legacy, current, NOW, { domainMode: 'auto' }));
    const marked = '\uFEFF' + legacy;
    const view = await execute(viewArgs, marked);
    assert.equal(view.code, EXIT_CODES.SUCCESS, view.stderr);
    assert.deepEqual(JSON.parse(view.stdout), parseSavedLookupDocument(legacy));
    await writeFile(leftFilename, marked);
    assert.equal((await execute(diffArgs)).code, EXIT_CODES.USAGE);

    const duplicate = legacy.trimEnd().slice(0, -1) + ',"\\u0071uery":"example.test"}';
    await writeFile(leftFilename, duplicate);
    for (const args of [viewArgs, diffArgs]) {
      const invalid = await execute(args, duplicate);
      assert.equal(invalid.code, EXIT_CODES.USAGE);
      assert.equal(invalid.stdout, '');
      assert.match(invalid.stderr, /duplicate object key/u);
    }
  });

  test('orders and compares a bounded same-domain observation history offline', async () => {
    const oldest = savedLookup('history.example', '2026-06-01T00:00:00.000Z', '192.0.2.10');
    const middle = savedLookup('history.example', '2026-07-01T00:00:00.000Z', '192.0.2.20');
    const latest = savedLookup('history.example', '2026-08-01T00:00:00.000Z', '192.0.2.30');
    const direct = buildCliLookupTimeline([latest, oldest, middle], NOW);
    assert.equal(direct.schema, 'whoisleuth.cli.lookup-timeline');
    assert.deepEqual(direct.observations.map((item) => item.generatedAt), [
      '2026-06-01T00:00:00.000Z',
      '2026-07-01T00:00:00.000Z',
      '2026-08-01T00:00:00.000Z',
    ]);
    assert.equal(direct.summary.transitionCount, 2);
    assert.equal(direct.summary.transitionsWithObservedChanges, 2);
    assert.ok(direct.transitions.every((item) => item.comparison.leftDomain === 'history.example'
      && item.comparison.rightDomain === 'history.example'));

    const stdout = capture();
    let lookupCalled = false;
    const inputs: Record<string, string> = { 'first.json': oldest, 'second.json': middle, 'latest.json': latest };
    const code = await runCli(['timeline', 'latest.json', 'first.json', 'second.json', '--json'], {
      stdout: stdout.stream,
      stderr: capture().stream,
      now: () => NOW,
      readDiffInput: async (source) => inputs[source] || '',
      runUnifiedLookup: async () => { lookupCalled = true; },
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.equal(lookupCalled, false);
    assert.equal(JSON.parse(stdout.value()).schema, 'whoisleuth.cli.lookup-timeline');
    assert.doesNotMatch(stdout.value(), /first\.json|second\.json|latest\.json/iu);
    assert.equal(JSON.parse(stdout.value()).privacy.rawRegistryPayloadsCopied, 0);

    assert.throws(
      () => buildCliLookupTimeline([oldest, savedLookup('other.example', '2026-07-01T00:00:00.000Z')], NOW),
      /exactly one domain/u,
    );
    assert.throws(() => buildCliLookupTimeline([oldest, oldest], NOW), /observation times must be unique/u);

    const legacyZoneLess = JSON.parse(savedLookup('history.example')) as Record<string, unknown>;
    legacyZoneLess.version = 1;
    legacyZoneLess.generatedAt = '2026-01-15T12:00:00';
    const legacyExplicit = JSON.parse(savedLookup('history.example')) as Record<string, unknown>;
    legacyExplicit.version = 1;
    legacyExplicit.generatedAt = '2026-01-15T01:30:00.000Z';
    const before = structuredClone(legacyZoneLess);
    assert.throws(
      () => buildCliLookupTimeline([JSON.stringify(legacyZoneLess), JSON.stringify(legacyExplicit)], NOW),
      /explicit timezone/u,
    );
    assert.deepEqual(legacyZoneLess, before);
    assert.deepEqual(
      buildCliLookupTimeline([JSON.stringify(legacyExplicit), oldest], NOW)
        .observations.map((item) => item.generatedAt),
      ['2026-01-15T01:30:00.000Z', '2026-06-01T00:00:00.000Z'],
    );
  });

  test('reconciles labelled same-domain observations without retaining filenames or voting on truth', async () => {
    const office = savedLookup('reconcile.example', '2026-06-01T00:00:00.000Z', '192.0.2.10', {
      observerLabel: 'Office', vantageLabel: 'Resolver A',
    });
    const mobile = savedLookup('reconcile.example', '2026-06-01T00:01:00.000Z', '192.0.2.20', {
      observerLabel: 'Mobile', vantageLabel: 'Resolver B',
    });
    const direct = buildCliLookupReconciliation([office, mobile], NOW);
    assert.equal(direct.schema, 'whoisleuth.cli.lookup-reconciliation');
    assert.equal(direct.independence.state, 'verified_distinct_labels');
    assert.ok(direct.summary.disagreement > 0);
    assert.equal(direct.privacy.filenamesRetained, 0);
    const terminal = formatCliLookupReconciliation(direct);
    assert.match(terminal, /Capture time span\s+60 seconds/u);
    assert.match(terminal, /2026-06-01T00:00:00.000Z.*observer Office.*vantage Resolver A/u);
    assert.match(terminal, /2026-06-01T00:01:00.000Z.*observer Mobile.*vantage Resolver B/u);
    assert.match(terminal, /Declared labels\s+distinct; collection independence not verified/u);
    assert.doesNotMatch(terminal, /Independence\s+verified/u);

    const stdout = capture();
    const inputs: Record<string, string> = { 'office.json': office, 'mobile.json': mobile };
    const code = await runCli(['reconcile', 'office.json', 'mobile.json', '--json'], {
      stdout: stdout.stream,
      stderr: capture().stream,
      now: () => NOW,
      readDiffInput: async (source) => inputs[source] || '',
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.equal(JSON.parse(stdout.value()).schema, 'whoisleuth.cli.lookup-reconciliation');
    assert.doesNotMatch(stdout.value(), /office\.json|mobile\.json/iu);

    const unlabelled = buildCliLookupReconciliation([
      savedLookup('reconcile.example', '2026-06-01T00:02:00.000Z'),
      savedLookup('reconcile.example', '2026-06-01T00:03:00.000Z'),
    ], NOW);
    assert.equal(unlabelled.independence.state, 'unverified');
  });

  test('reads two admitted spellings of one domain as one subject without joining other names', async () => {
    const respell = (document: string, domain: string) => {
      const value = JSON.parse(document) as { registrableDomain: string; availability: { domain: string } };
      value.registrableDomain = domain;
      value.availability.domain = domain;
      return JSON.stringify(value);
    };
    const earlier = savedLookup('history.example', '2026-06-01T00:00:00.000Z', '192.0.2.10');
    const later = savedLookup('history.example', '2026-07-01T00:00:00.000Z', '192.0.2.20');
    const execute = async (command: string, right: string) => {
      const [stdout, stderr] = [capture(), capture()];
      const code = await runCli([command, ...(command === 'view' ? [] : ['earlier.json']), 'later.json', '--json'], {
        stdout: stdout.stream, stderr: stderr.stream, now: () => NOW,
        readDiffInput: async source => source === 'earlier.json' ? earlier : right,
        runUnifiedLookup: () => assert.fail('An offline history command must not collect.'),
      });
      return { code, stdout: stdout.value(), stderr: stderr.value() };
    };
    const spellings = ['HISTORY.EXAMPLE', 'history.example.', 'History.Example.'];
    for (const command of ['diff', 'timeline', 'reconcile']) {
      const expected = await execute(command, later);
      assert.equal(expected.code, EXIT_CODES.SUCCESS, expected.stderr);
      for (const spelling of spellings) {
        const actual = await execute(command, respell(later, spelling));
        assert.equal(actual.code, EXIT_CODES.SUCCESS, `${command} ${spelling}: ${actual.stderr}`);
        const document = JSON.parse(actual.stdout), canonical = JSON.parse(expected.stdout);
        // Only the diff names each file, and it repeats the spelling that the file holds.
        if (command === 'diff') canonical.right.domain = spelling;
        assert.deepEqual(document, canonical, `${command} ${spelling}`);
      }
    }
    for (const spelling of spellings) {
      const viewed = await execute('view', respell(later, spelling));
      assert.equal(JSON.parse(viewed.stdout).registrableDomain, spelling);
    }

    const other = savedLookup('other.example', '2026-07-01T00:00:00.000Z');
    for (const right of [other, respell(other, 'OTHER.EXAMPLE.')]) {
      for (const command of ['timeline', 'reconcile']) {
        const refused = await execute(command, right);
        assert.equal(refused.code, EXIT_CODES.USAGE, command);
        assert.equal(refused.stdout, '');
        assert.match(refused.stderr, /one domain/u);
      }
      const { comparison, freshnessReference } = JSON.parse((await execute('diff', right)).stdout);
      assert.deepEqual([comparison.leftDomain, comparison.rightDomain], ['history.example', 'other.example']);
      assert.equal(freshnessReference, undefined, 'two domains have no shared history');
    }

    // One registration can cover several hostnames. Under either spelling, only two
    // collections from the same hostname can show that its address changed.
    const apex = scopedLookup('example.test', '2026-06-01T00:00:00.000Z', '192.0.2.10');
    const earlierChild = scopedLookup('www.example.test', '2026-06-01T00:00:00.000Z', '192.0.2.10');
    const child = scopedLookup('www.example.test', '2026-07-01T00:00:00.000Z', '192.0.2.20');
    const rows = (left: string, right: string) => buildCliLookupDiff(left, right, NOW, { domainMode: 'same' }).comparison.rows;
    assert.deepEqual(rows(apex, respell(child, 'EXAMPLE.TEST.')), rows(apex, child));
    for (const right of [child, respell(child, 'EXAMPLE.TEST.')]) {
      for (const [left, state, otherHostname] of [[apex, 'not_recorded', true], [earlierChild, 'different', false]] as const) {
        const address = rows(left, right).find(row => row.id === 'dns-a');
        assert.ok(address);
        assert.deepEqual([address.state, address.left, address.right], [state, '192.0.2.10', '192.0.2.20']);
        assert.equal(address.limitations.some(reason => reason.startsWith('The retained collection hostname differs')), otherHostname, state);
      }
    }
  });
});

describe('resumable Bulk checkpoints', () => {
  test('Deep Bulk checkpoints and resumes after a partial RDAP record with usable WHOIS dates', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(NOW) });
    const root = await mkdtemp(join(tmpdir(), 'cli-deep-checkpoint-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const path = join(root, 'state.json');
    const queries = ['one.example', 'two.example'];
    const argv = ['bulk', '--deep', '--concurrency', '1', '--checkpoint', path, '--json'];
    const stdout = capture(), stderr = capture();
    const deps = {
      now: () => NOW, readBulkInput: async () => queries.join('\n'),
      stdout: stdout.stream, stderr: stderr.stream, classifyQuery: classifiedDomain,
    };
    const code = await runCli(argv, {
      ...deps,
      runUnifiedLookup: (query, options) => runUnifiedLookup(query, {
        ...options,
        featurePolicy: { ...networkFeaturePolicy({}), dns_intelligence: false, website_probe: false, tls_intelligence: false },
        fetchRdapRecord: async () => ({
          upstreamStatus: 200, fetchedAt: '2099-01-01T00:00:00Z', data: {}, parsed: { domain: query.value },
        }),
        buildWhoisChain: async () => [
          { server: 'whois.iana.org', queriedAt: NOW, response: 'refer: whois.registry.example' },
          { server: 'whois.registry.example', queriedAt: NOW, response: 'Domain Name: ' + query.value + '\nCreation Date: 2020-01-01T00:00:00Z' },
        ],
      } as unknown as LookupOptions),
    });
    assert.equal(code, EXIT_CODES.SUCCESS, stderr.value());
    assert.doesNotMatch(stdout.value(), /whoisDates/u);
    const options = { queries, deep: true, classifyQuery: classifiedDomain };
    const bytes = await readFile(path, 'utf8');
    const checkpoint = parseBulkCheckpoint(bytes, options);
    assert.deepEqual(checkpoint.results.map(row => row.query), queries);
    for (const row of checkpoint.results) {
      assert.ok(row.ok);
      const result = row.result as Record<string, unknown>;
      assert.deepEqual(Object.keys(result).sort(), ['availability', 'diagnostics']);
      const { rdap, whois } = result.diagnostics as Record<string, { status: string }>;
      assert.equal(rdap?.status, 'partial');
      assert.equal(whois?.status, 'complete');
    }
    const altered = JSON.parse(bytes);
    altered.results[0].result.whoisDates = { domainName: queries[0] };
    assert.throws(() => parseBulkCheckpoint(JSON.stringify(altered), options), /invalid or duplicate result/u);
    const resumed = capture();
    assert.equal(await runCli([...argv, '--resume'], {
      ...deps, stdout: resumed.stream, runUnifiedLookup: async () => assert.fail('Completed rows must not be recollected'),
    }), EXIT_CODES.SUCCESS);
    assert.deepEqual(JSON.parse(resumed.value()).results.map((row: { collectionOrigin: string }) => row.collectionOrigin),
      ['resumed_checkpoint', 'resumed_checkpoint']);
  });

  test('an overlapping resume cannot start collection and an external edit is preserved after settlement', async t => {
    const root = await mkdtemp(join(tmpdir(), 'cli-checkpoint-ownership-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const path = join(root, 'state.json');
    const argv = ['bulk', '--checkpoint', path, '--resume', '--json'];
    const queries = ['one.example'];
    const create = await createBulkCheckpointWriter({ path, queries, deep: false, resume: false, classifyQuery: classifiedDomain, now: () => NOW });
    await create.flush();
    const started = deferred<void>(), finish = deferred<void>();
    const collect = async () => {
      const { availability, diagnostics } = lookupResult('one.example');
      return { availability, diagnostics };
    };
    const deps = {
      now: () => NOW, readBulkInput: async () => queries.join('\n'),
      stdout: capture().stream, stderr: capture().stream, classifyQuery: classifiedDomain,
    };
    const first = runCli(argv, { ...deps, async runUnifiedLookup() {
      started.resolve();
      await finish.promise;
      return collect();
    } });
    try {
      assert.equal(await Promise.race([started.promise.then(() => 'started'), first]), 'started');
      let secondRequests = 0;
      assert.equal(await runCli(argv, { ...deps, async runUnifiedLookup() {
        secondRequests++;
        return collect();
      } }), EXIT_CODES.USAGE);
      assert.equal(secondRequests, 0);
      const edited = JSON.parse(await readFile(path, 'utf8'));
      edited.updatedAt = '2026-09-09T11:23:03.000Z';
      const current = JSON.stringify(edited);
      await writeFile(path, current);
      finish.resolve();
      assert.equal(await first, EXIT_CODES.PARTIAL_FAILURE);
      assert.equal(await readFile(path, 'utf8'), current);
      assert.deepEqual(await readdir(root), ['state.json']);
      assert.equal(await runCli(argv, { ...deps, runUnifiedLookup: collect }), EXIT_CODES.SUCCESS);
      assert.equal(JSON.parse(await readFile(path, 'utf8')).results[0]?.query, 'one.example');
    } finally { finish.resolve(); await first; }
  });

  test('creates a private compact checkpoint and validates matching resume input', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'whoisleuth-cli-checkpoint-'));
    const path = join(directory, 'bulk.json');
    const queries = ['one.example', 'two.example'];
    const first: BulkLookupResult = {
      index: 0,
      query: queries[0]!,
      ok: true,
      classified: classifiedDomain(queries[0]!),
      result: {
        availability: lookupResult(queries[0]!).availability,
        diagnostics: lookupResult(queries[0]!).diagnostics,
      },
      collectionContext: { dnsResolver: 'analyst_selected', resolverServers: ['8.8.8.8'] },
    };
    try {
      const writer = await createBulkCheckpointWriter({ path, queries, deep: false, resume: false, classifyQuery: classifiedDomain, now: () => NOW });
      writer.record(first);
      await writer.flush();
      await assertPublishedFile(path);
      const checkpointText = await readFile(path, 'utf8');
      const checkpoint = parseBulkCheckpoint(checkpointText, { queries, deep: false, classifyQuery: classifiedDomain });
      assert.deepEqual(checkpoint.results.map((item) => item.query), ['one.example']);
      assert.equal(checkpoint.version, 2);
      assert.equal(checkpoint.results[0]?.observedAt, NOW);
      assert.deepEqual(checkpoint.results[0]?.collectionContext, {
        dnsResolver: 'analyst_selected', resolverServers: ['8.8.8.8'],
      });

      const zoneLess = JSON.parse(checkpointText);
      zoneLess.startedAt = '2026-08-01T00:00:00';
      assert.throws(
        () => parseBulkCheckpoint(JSON.stringify(zoneLess), { queries, deep: false, classifyQuery: classifiedDomain }),
        /metadata is invalid/u,
      );

      const fullResponse = JSON.parse(checkpointText);
      fullResponse.results[0].result.rdap = { raw: 'not compact evidence' };
      assert.throws(
        () => parseBulkCheckpoint(JSON.stringify(fullResponse), { queries, deep: false, classifyQuery: classifiedDomain }),
        /invalid or duplicate result/u,
      );
      for (const changes of [
        { domain: 'another.example' },
        { structuredDataIdentity: { status: 'success' } },
        { pageIdentity: { publicationMetadata: { source: 'fixture' } } },
        { http: { response: { deliveryMetadata: { source: 'fixture' } } } },
        { http: { finalUrl: 'https://one.example/?reference=fixture' } },
      ]) {
        const changed = JSON.parse(checkpointText);
        Object.assign(changed.results[0].result.availability, changes);
        assert.throws(
          () => parseBulkCheckpoint(JSON.stringify(changed), { queries, deep: false, classifyQuery: classifiedDomain }),
          /invalid or duplicate result/u,
        );
      }
      for (const inject of [
        (data: Record<string, unknown>) => { data.registryAccess = { detail: 'Full Lookup only' }; },
        (data: { rdap: Record<string, unknown> }) => { data.rdap.registrar = { status: 'success' }; },
      ]) {
        const changed = JSON.parse(checkpointText);
        inject(changed.results[0].result.diagnostics);
        assert.throws(() => parseBulkCheckpoint(JSON.stringify(changed), { queries, deep: false, classifyQuery: classifiedDomain }), /invalid or duplicate result/u);
      }

      const malformedContext = JSON.parse(checkpointText);
      malformedContext.results[0].collectionContext.resolverServers = [''];
      assert.throws(
        () => parseBulkCheckpoint(JSON.stringify(malformedContext), { queries, deep: false, classifyQuery: classifiedDomain }),
        /invalid or duplicate result/u,
      );

      const tooDeep = JSON.parse(checkpointText);
      let nested = tooDeep.results[0].result.availability;
      for (let depth = 0; depth < 14; depth++) {
        nested.next = {};
        nested = nested.next;
      }
      assert.throws(
        () => parseBulkCheckpoint(JSON.stringify(tooDeep), { queries, deep: false, classifyQuery: classifiedDomain }),
        /invalid or duplicate result/u,
      );

      // Another version saved something that this one does not know. Resuming would drop it at the next save.
      const later = join(directory, 'later.json');
      for (const extend of [
        (document: Record<string, unknown>) => { document.collectionPolicy = 'fixture'; },
        (document: { results: Record<string, unknown>[] }) => { document.results[0]!.settled = false; },
        (document: { results: { classified: Record<string, unknown> }[] }) => { document.results[0]!.classified.scope = 'fixture'; },
      ]) {
        const changed = JSON.parse(checkpointText);
        extend(changed);
        const saved = JSON.stringify(changed);
        await writeFile(later, saved, { mode: 0o600 });
        for (let attempt = 0; attempt < 2; attempt++) await assert.rejects(
          createBulkCheckpointWriter({ path: later, queries, deep: false, resume: true, classifyQuery: classifiedDomain, now: () => NOW }),
          /does not support.*not changed/u,
        );
        assert.equal(await readFile(later, 'utf8'), saved);
      }

      const resumed = await createBulkCheckpointWriter({ path, queries, deep: false, resume: true, classifyQuery: classifiedDomain, now: () => NOW });
      assert.deepEqual(resumed.initialResults.map((item) => item.query), ['one.example']);
      assert.equal(resumed.initialResults[0]?.collectionOrigin, 'resumed_checkpoint');
      assert.deepEqual(resumed.initialResults[0]?.collectionContext, first.collectionContext);
      await resumed.flush();
      await assert.rejects(
        createBulkCheckpointWriter({ path, queries: ['changed.example'], deep: false, resume: true, classifyQuery: classifiedDomain }),
        /does not match/u,
      );

      const malformedPath = join(directory, 'malformed.json');
      const malformed = await createBulkCheckpointWriter({
        path: malformedPath,
        queries: ['one.example'],
        deep: false,
        resume: false,
        classifyQuery: classifiedDomain,
        now: () => NOW,
      });
      malformed.record({
        index: 0,
        query: 'one.example',
        ok: true,
        classified: classifiedDomain('one.example'),
        result: lookupResult('one.example'),
      });
      await assert.rejects(malformed.flush(), /not a bounded compact lookup result/u);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('rejects a reader-only checkpoint without inventing observation time', () => {
    const queries = ['legacy.example'];
    const legacy = {
      schema: 'whoisleuth.cli.bulk-checkpoint',
      version: 1,
      mode: 'fast',
      inputDigestSha256: createHash('sha256').update('fast\n').update(queries.join('\n')).digest('hex'),
      queryCount: 1,
      startedAt: '2026-08-01T00:00:00.000',
      updatedAt: '2026-08-01T00:01:00.000',
      results: [{
        index: 0,
        query: queries[0],
        ok: true,
        classified: classifiedDomain(queries[0]!),
        result: {
          availability: lookupResult(queries[0]!).availability,
          diagnostics: lookupResult(queries[0]!).diagnostics,
        },
      }],
    };
    const before = structuredClone(legacy);
    assert.throws(() => parseBulkCheckpoint(JSON.stringify(legacy), {
      queries,
      deep: false,
      classifyQuery: classifiedDomain,
    }), /version 2/u);
    assert.deepEqual(legacy, before);
  });

  test('coalesces settlement bursts into one active write and one follow-up', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'whoisleuth-cli-checkpoint-coalesce-'));
    const path = join(directory, 'bulk.json');
    const queries = Array.from({ length: 100 }, (_, index) => `item-${index}.example`);
    let releaseFirstWrite: (() => void) | undefined;
    let writes = 0;
    try {
      const writer = await createBulkCheckpointWriter({
        path,
        queries,
        deep: false,
        resume: false,
        classifyQuery: classifiedDomain,
        now: () => NOW,
        writeFile: async (destination, content, options) => {
          writes += 1;
          if (writes === 1) await new Promise<void>((resolve) => { releaseFirstWrite = resolve; });
          return writePrivateFile(destination, content, options);
        },
      });
      await new Promise<void>((resolve) => { setImmediate(resolve); });
      for (let index = 0; index < queries.length; index += 1) {
        const query = queries[index]!;
        writer.record({
          index,
          query,
          ok: true,
          classified: classifiedDomain(query),
          result: {
            availability: lookupResult(query).availability,
            diagnostics: lookupResult(query).diagnostics,
          },
        });
      }
      releaseFirstWrite?.();
      await writer.flush();
      assert.equal(writes, 2);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('rejects flush promptly after a saved write failure even when later results arrive', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'whoisleuth-cli-checkpoint-failure-'));
    const path = join(directory, 'bulk.json');
    const queries = ['one.example', 'two.example'];
    let releaseWrite: (() => void) | undefined;
    try {
      const writer = await createBulkCheckpointWriter({
        path,
        queries,
        deep: false,
        resume: false,
        classifyQuery: classifiedDomain,
        now: () => NOW,
        writeFile: async () => {
          await new Promise<void>((resolve) => { releaseWrite = resolve; });
          throw new Error('checkpoint storage unavailable');
        },
      });
      await new Promise<void>((resolve) => { setImmediate(resolve); });
      writer.record({
        index: 0,
        query: queries[0]!,
        ok: true,
        classified: classifiedDomain(queries[0]!),
        result: { availability: lookupResult(queries[0]!).availability, diagnostics: lookupResult(queries[0]!).diagnostics },
      });
      releaseWrite?.();
      await assert.rejects(writer.flush(), /checkpoint storage unavailable/u);
      writer.record({
        index: 1,
        query: queries[1]!,
        ok: true,
        classified: classifiedDomain(queries[1]!),
        result: { availability: lookupResult(queries[1]!).availability, diagnostics: lookupResult(queries[1]!).diagnostics },
      });
      await assert.rejects(writer.flush(), /checkpoint storage unavailable/u);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('rejects a checkpoint byte-bound failure without rescheduling forever', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'whoisleuth-cli-checkpoint-bound-'));
    const path = join(directory, 'bulk.json');
    const queries = Array.from({ length: 520 }, (_, index) => `item-${index}.example`);
    let releaseWrite: (() => void) | undefined;
    try {
      const writer = await createBulkCheckpointWriter({
        path,
        queries,
        deep: false,
        resume: false,
        classifyQuery: classifiedDomain,
        now: () => NOW,
        writeFile: async (destination, content, options) => {
          await new Promise<void>((resolve) => { releaseWrite = resolve; });
          return writePrivateFile(destination, content, options);
        },
      });
      await new Promise<void>((resolve) => { setImmediate(resolve); });
      for (const [index, query] of queries.entries()) {
        writer.record({
          index,
          query,
          ok: true,
          classified: classifiedDomain(query),
          result: {
            availability: { ...lookupResult(query).availability, retainedDetail: 'x'.repeat(32_000) },
            diagnostics: lookupResult(query).diagnostics,
          },
        });
      }
      releaseWrite?.();
      await assert.rejects(writer.flush(), /limited to 16777216 bytes/u);
      await assert.rejects(writer.flush(), /limited to 16777216 bytes/u);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('keeps completed output when the final checkpoint write fails', async () => {
    const stdout = capture();
    const stderr = capture();
    const recorded: BulkLookupResult[] = [];
    const code = await runCli(['bulk', '--json', '--checkpoint', 'fixture-checkpoint.json'], {
      stdout: stdout.stream,
      stderr: stderr.stream,
      now: () => NOW,
      readBulkInput: async () => 'one.example\ntwo.example\n',
      classifyQuery: classifiedDomain,
      runUnifiedLookup: async (classified) => lookupResult(classified.value),
      createBulkCheckpointWriter: async () => ({
        initialResults: [],
        record(result) { recorded.push(result); },
        async flush() { throw new Error('fixture checkpoint destination unavailable'); },
      }),
    });
    assert.equal(code, EXIT_CODES.PARTIAL_FAILURE);
    assert.equal(recorded.length, 2);
    const document = JSON.parse(stdout.value());
    assert.equal(document.schema, 'whoisleuth.cli.bulk');
    assert.equal(document.results.length, 2);
    assert.match(stderr.value(), /Checkpoint warning: fixture checkpoint destination unavailable/u);
    assert.doesNotMatch(stderr.value(), /one\.example|two\.example/u);
  });

  test('uses checkpoint-specific guidance if creation loses an existence race', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'whoisleuth-cli-checkpoint-race-'));
    const path = join(directory, 'bulk.json');
    try {
      const writer = await createBulkCheckpointWriter({
        path,
        queries: ['one.example'],
        deep: false,
        resume: false,
        classifyQuery: classifiedDomain,
        now: () => NOW,
        async writeFile(destination, content, options) {
          await writeFile(path, 'racing writer\n', { mode: 0o600 });
          return writePrivateFile(destination, content, options);
        },
      });
      await assert.rejects(writer.flush(), /changed during execution/u);
      assert.equal(await readFile(path, 'utf8'), 'racing writer\n');
      assert.deepEqual(await readdir(directory), ['bulk.json']);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('keeps checkpoint failure target-free in machine progress events', async () => {
    const stdout = capture();
    const stderr = capture();
    const code = await runCli(['bulk', '--json', '--events', '--checkpoint', 'fixture-checkpoint.json'], {
      stdout: stdout.stream,
      stderr: stderr.stream,
      now: () => NOW,
      readBulkInput: async () => 'one.example\n',
      classifyQuery: classifiedDomain,
      runUnifiedLookup: async (classified) => lookupResult(classified.value),
      createBulkCheckpointWriter: async () => ({
        initialResults: [],
        record() {},
        async flush() { throw new Error('one.example must not be emitted'); },
      }),
    });
    assert.equal(code, EXIT_CODES.PARTIAL_FAILURE);
    assert.equal(JSON.parse(stdout.value()).results.length, 1);
    const events = stderr.value().trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(events.map((event) => event.event), ['started', 'item_settled', 'warning', 'completed']);
    assert.equal(events.at(-2).state, 'checkpoint_unavailable');
    assert.equal(events.at(-1).exitCode, EXIT_CODES.PARTIAL_FAILURE);
    assert.doesNotMatch(stderr.value(), /one\.example/u);
  });
});

describe('analyst cancellation', () => {
  for (const command of ['bulk', 'discover-scan'] as const) {
    for (const machine of [false, true]) {
      test(`${command} reports failed checkpoint flush before cancellation (${machine ? 'events' : 'terminal'})`, async () => {
        const controller = new AbortController(), started = deferred<void>();
        const stdout = capture(), stderr = capture();
        let calls = 0, recorded = 0;
        const args = command === 'bulk' ? ['bulk'] : ['discover-scan', 'brand.example', '--scan-limit', '2'];
        const result = runCli([...args, '--json', '--concurrency', '1', '--checkpoint', 'fixture.json', ...(machine ? ['--events'] : [])], {
          signal: controller.signal, stdout: stdout.stream, stderr: stderr.stream, now: () => NOW,
          readBulkInput: async () => 'one.example\ntwo.example', classifyQuery: classifiedDomain,
          loadTyposquatGenerator: async () => ({ MAX_GENERATION_TLDS: 20, MUTATION_FAMILY_IDS: ['character_omission'],
            MUTATION_LABELS: { character_omission: 'Character omission' }, normalizeMutationFamilyIds: () => [],
            normalizeCustomDictionaryTerms: () => ({ values: [], rejectedCount: 0 }),
            generateTyposquatCandidateSet: () => ({ inputValid: true, version: 1, candidates: ['one.example', 'two.example'].map(domain => ({
              domain, source: 'brand.example', tld: 'example', mutationTypes: ['character_omission'],
            })) }),
          }),
          runUnifiedLookup: async classified => {
            if (++calls === 1) return lookupResult(classified.value);
            started.resolve();
            return new Promise((_resolve, reject) => controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true }));
          },
          createBulkCheckpointWriter: async () => ({ initialResults: [], record() { recorded += 1; },
            async flush() { throw new Error('one.example fixture checkpoint failed'); } }),
        });
        await started.promise;
        controller.abort(new Error('fixture cancellation'));
        assert.equal(await result, EXIT_CODES.CANCELLED);
        assert.equal(recorded, 1);
        assert.equal(stdout.value(), '');
        assert.doesNotMatch(stderr.value(), /Completed output is still available/);
        if (machine) {
          const events = stderr.value().trim().split('\n').map(line => JSON.parse(line));
          assert.deepEqual(events.map(event => event.event), ['started', 'item_settled', 'warning', 'cancelled']);
          assert.equal(events[2].state, 'checkpoint_unavailable');
          assert.doesNotMatch(stderr.value(), /one\.example|two\.example|fixture checkpoint failed/);
        } else {
          assert.match(stderr.value(), /Checkpoint warning:.*latest progress may not be saved\.[\s\S]*Cancelled by analyst\./);
        }
      });
    }
  }

  test('returns 130 and emits no partial result when an in-flight lookup is cancelled', async () => {
    const controller = new AbortController();
    const stdout = capture();
    const stderr = capture();
    const command = runCli(['lookup', 'example.test'], {
      stdout: stdout.stream,
      stderr: stderr.stream,
      signal: controller.signal,
      classifyQuery: () => classifiedDomain('example.test'),
      runUnifiedLookup: async () => new Promise(() => {}),
    });
    setImmediate(() => controller.abort());
    assert.equal(await command, EXIT_CODES.CANCELLED);
    assert.equal(stdout.value(), '');
    assert.equal(stderr.value(), 'Cancelled by analyst.\n');
  });
});
