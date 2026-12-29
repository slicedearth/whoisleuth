import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BulkCaseActions, bulkCaseInput, type BulkCaseContext } from '../frontend/src/lib/controllers/bulk-case-actions.ts';
import { BulkMonitorActions } from '../frontend/src/lib/controllers/bulk-monitor-actions.ts';
import { appendWatchlistScan } from '../packages/workspace/watchlist-history.mts';
import { reviewWatchlistUpdate } from '../packages/workspace/watchlist-storage-review.mts';
import { BrowserLocalDataError } from '../frontend/src/lib/browser-local-data-content.ts';
import { createCase, openOrCreateCase, updateCase, type CaseRecord } from '../packages/cases/case-model.mts';
import { MAX_CASE_ANALYST_CONTEXT } from '../packages/cases/case-analyst-context.mts';
import { relationshipObservation } from '../packages/comparison/relationship-evidence.mts';
import type { ScanResult } from '../frontend/src/lib/analysis/bulk-result-model.ts';
import { buildBulkResultsCsv } from '../frontend/src/lib/analysis/bulk-export.ts';
import { casePruningNotice } from '../frontend/src/lib/analysis/case-mutation-feedback.ts';

function row(domain = 'candidate.example'): ScanResult {
  return {
    domain, status: 'complete', availability: 'registered', confidence: 'high', registrar: 'Example registrar',
    activity: 'Active site', risk: null, opportunity: null, mutationTypes: [], trusted: null, error: '',
    saved: { domain, scanDepth: 'fast', observedAt: '2026-01-01T00:00:00.000Z', availability: 'registered', registrarName: 'Example registrar',
      nameservers: [], faviconHash: null, faviconPHash: null, riskFactors: [], mutationTypes: [],
      profileContext: { sourceState: 'ready', activeProfileId: null, profileUpdatedAt: null, limitation: '' } },
    nameservers: [], faviconHash: null, faviconPHash: null, faviconMatch: false, faviconNearMatch: false,
    reusesOfficialAssets: false, hasPasswordField: false, hasExternalFormAction: null, hasExternalPasswordForm: null, phishingLanguageMatch: null,
    registrant: null, abuseEvidence: null, ct: null, idn: null, dns: null, dnssec: null,
    relationship: relationshipObservation({}), sourceCoverage: [],
  };
}

function harness(overrides: Partial<BulkCaseContext['api']> = {}, record = createCase({ domain: 'candidate.example' }, '2026-01-01T00:00:00.000Z')) {
  let published: CaseRecord[] = [];
  const unexpected = async (): Promise<never> => { throw new Error('Unexpected operation'); };
  const api: BulkCaseContext['api'] = {
    openCase: unexpected, editCase: unexpected, setCaseDispositions: unexpected,
    loadCases: async () => [record], dispositionLabel: value => String(value), MAX_CASE_BATCH_MUTATIONS: 2,
    ...overrides,
  };
  const context: BulkCaseContext = { api };
  const actions = new BulkCaseActions({ context: async () => context,
    publish: records => { published = records; }, changed: () => {}, confirm: () => true });
  return { actions, context, record, shown: new Map([[record.domain, record]]), published: () => published };
}

test('Bulk Case projection retains unknown evidence and excludes contacts', () => {
  const input = row();
  input.registrant = { name: 'Private person', org: null, email: 'private@example.test' };
  input.abuseEvidence = { abuseEmail: 'private@example.test' };
  input.saved.profileContext = { sourceState: 'unavailable', activeProfileId: null, profileUpdatedAt: null, limitation: 'Unavailable context' };
  const projected = bulkCaseInput(input);
  assert.equal(projected.source, 'bulk');
  assert.equal(projected.evidence?.riskScore, null);
  assert.equal(projected.evidence?.profileContextState, 'unavailable');
  assert.equal(projected.evidence?.profileContextLimitation, 'Unavailable context');
  assert.doesNotMatch(JSON.stringify(projected), /Private person|private@example|registrant|abuseEmail/u);
  assert.equal(Object.hasOwn(projected, 'popularityRank'), false);
  // A Discover popularity rank travels as analyst context beside the evidence, never inside it.
  const ranked = bulkCaseInput({ ...row(), popularity: { rank: 42, listSha256: 'd'.repeat(64) } });
  assert.deepEqual(ranked.popularityRank, { rank: 42, listSha256: 'd'.repeat(64) });
  assert.doesNotMatch(JSON.stringify(ranked.evidence), /listSha256|popularity/u);
});

test('a restored Bulk row does not get a fresh timestamp or promote reported DNS to a registry set', () => {
  const input = row();
  input.saved.nameservers = ['ns.fallback.example'];
  input.saved.observedAt = '2026-01-02T00:00:00.000Z';
  const record = createCase(bulkCaseInput(input), '2026-02-01T00:00:00.000Z');
  assert.equal(record.evidenceHistory[0]?.capturedAt, input.saved.observedAt);
  assert.deepEqual(record.evidenceHistory[0]?.nameservers, []);
  input.saved.observedAt = null;
  input.sourceCoverage = [
    { source: 'rdap', state: 'unsupported', observedAt: '2026-01-20T00:00:00.000Z' },
    { source: 'http', state: 'error', observedAt: '2026-01-21T00:00:00.000Z' },
    { source: 'retained-intelligence', state: 'complete', observedAt: '2026-01-22T00:00:00.000Z' },
  ];
  assert.deepEqual(createCase(bulkCaseInput(input), '2026-02-01T00:00:00.000Z').evidenceHistory, []);
});

test('committed pruning receipts survive aggregate summaries, later rejection and refresh failure', async () => {
  assert.equal(casePruningNotice(0), '');
  assert.equal(casePruningNotice(1), ' Removed 1 older evidence snapshot to fit workspace storage.');
  const h = harness({ loadCases: async () => { throw new Error('Unavailable'); } });
  let writes = 0;
  h.context.api.openCase = async () => {
    writes++;
    if (writes === 3) throw new Error('Rejected');
    return { cases: [h.record], record: h.record, created: true, pruned: writes };
  };
  await h.actions.createSelected([row(), row('two.example'), row('three.example')], h.shown);
  assert.match(h.actions.state.status, /2 committed, 1 rejected/u);
  assert.match(h.actions.state.status, /Removed 3 older evidence snapshots/u);
  assert.match(h.actions.state.status, /change was saved, but cases could not be reread/u);
  h.context.api.openCase = async () => ({ cases: [h.record], record: h.record, created: true, pruned: 0 });
  await h.actions.open(row(), h.record);
  assert.doesNotMatch(h.actions.state.status, /Removed/u);
});

test('Case actions preserve the selected incident and publish the committed snapshot if rereading fails', async () => {
  const h = harness({ loadCases: async () => { throw new Error('read unavailable'); } });
  let writes = 0;
  h.context.api.openCase = async (input, selection) => {
    assert.equal(input.domain, h.record.domain);
    assert.equal(selection?.caseId, h.record.id);
    return { cases: [h.record], record: h.record, created: false, pruned: 0 };
  };
  h.context.api.editCase = async (id, input) => {
    writes++;
    assert.equal(id, h.record.id);
    assert.deepEqual(input, { source: 'bulk', evidence: bulkCaseInput(row()).evidence });
    return { cases: [h.record], record: h.record, pruned: 0 };
  };
  await h.actions.open(row(), h.record);
  assert.equal(writes, 1);
  assert.deepEqual(h.published(), [h.record]);
  assert.match(h.actions.state.status, /change was saved, but cases could not be reread/u);
  assert.equal(h.actions.state.busy, false);
});

test('Bulk commits evidence for a full Case and reports the omitted rank in individual and batch feedback', async () => {
  const earlier = '2026-01-01T00:00:00.000Z', observed = '2026-01-02T00:00:00.000Z';
  let full = createCase({ domain: 'candidate.example' }, earlier);
  for (let index = 0; index < MAX_CASE_ANALYST_CONTEXT; index++) {
    full = updateCase([full], full.id, {
      popularityRank: { rank: index + 1, listSha256: index.toString(16).padStart(64, '0') },
    }, earlier).record;
  }
  let stored = [full];
  const h = harness({
    openCase: async (input, selection) => {
      const opened = openOrCreateCase(stored, input, observed, selection);
      stored = opened.cases;
      return { ...opened, pruned: 0 };
    },
    editCase: async (id, patch) => {
      const edited = updateCase(stored, id, patch, observed);
      stored = edited.cases;
      return { ...edited, pruned: 0 };
    },
    loadCases: async () => stored,
  }, full);
  const ranked = { ...row(), popularity: { rank: 42, listSha256: 'f'.repeat(64) } };
  await h.actions.open(ranked, full);
  const saved = h.published().find(record => record.id === full.id);
  assert.equal(saved?.evidenceHistory.length, 1);
  assert.deepEqual(saved?.analystContext, full.analystContext);
  assert.match(h.actions.state.status, /refreshed.*rank was not saved/iu);

  await h.actions.createSelected([ranked, row('another.example')], h.shown);
  assert.match(h.actions.state.status, /2 committed.*rank was not saved/iu);
  assert.equal(stored.length, 2);
  assert.deepEqual(stored.find(record => record.id === full.id)?.analystContext, full.analystContext);
});

test('single-row and batch Case actions cannot overlap', async () => {
  const h = harness();
  let finish!: () => void, writes = 0;
  h.context.api.openCase = async () => {
    writes++;
    await new Promise<void>(resolve => { finish = resolve; });
    return { cases: [h.record], record: h.record, created: true, pruned: 0 };
  };
  const first = h.actions.open(row(), h.record);
  await Promise.resolve();
  await h.actions.createSelected([row()], h.shown);
  await h.actions.setDisposition(row(), h.record, 'suspicious');
  assert.equal(writes, 1);
  assert.equal(h.actions.state.busy, true);
  finish(); await first;
  assert.equal(h.actions.state.busy, false);
});

test('a creation batch stops after uncertain commit state and never reports unattempted rows as rejected', async () => {
  let writes = 0;
  const h = harness({ openCase: async () => {
    writes++;
    throw new BrowserLocalDataError('LOCAL_DATA_COMMIT_UNKNOWN', 'Commit acknowledgement unavailable');
  } });
  await h.actions.createSelected([row(), row('second.example'), row('third.example')], h.shown);
  assert.equal(writes, 1);
  assert.match(h.actions.state.status, /0 committed, 0 rejected, 1 with unknown commit state/u);
  assert.match(h.actions.state.status, /2 not attempted/u);
});

test('Case disposition batches follow the service bound and preserve explicit incident membership', async () => {
  const rows = [row(), row('second.example'), row('third.example')];
  const h = harness();
  const records = rows.map(item => createCase({ domain: item.domain }, '2026-01-01T00:00:00.000Z'));
  const selected = new Map(records.map(record => [record.domain, record]));
  let submitted: readonly Pick<CaseRecord, 'id' | 'disposition'>[] = [];
  h.context.api.setCaseDispositions = async (shown, disposition) => {
    submitted = shown; assert.equal(disposition, 'suspicious');
    return { cases: records, changed: shown.length, pruned: 0 };
  };
  await h.actions.setSelectedDisposition(rows, selected, 'suspicious');
  assert.deepEqual(submitted.map(record => record.id), records.slice(0, 2).map(record => record.id));
  assert.match(h.actions.state.status, /1 target was not changed.*2-Case batch limit/u);
});

test('unavailable Case context and cancelled confirmation perform no mutation', async () => {
  const unavailable = new BulkCaseActions({ context: async () => null, publish: () => assert.fail(), changed: () => {}, confirm: () => assert.fail() });
  await unavailable.open(row(), undefined);
  assert.match(unavailable.state.status, /Cases are unavailable/u);
  const h = harness();
  const cancelled = new BulkCaseActions({ context: async () => h.context, publish: () => assert.fail(), changed: () => {}, confirm: () => false });
  await cancelled.createSelected([row()], h.shown);
  assert.equal(cancelled.state.busy, false);
});

for (const scope of ['all', 'selected', 'row'] as const) test(`Monitor ${scope} saves apply the same admission and exclusion rules`, async () => {
  let writes = 0;
  const actions = new BulkMonitorActions({
    previewSnapshot: async (name, rows, mode, operation) => reviewWatchlistUpdate({}, name, rows, mode, operation),
    saveSnapshot: async reviewed => {
      assert.notEqual(scope, 'row');
      writes++; assert.equal(reviewed.plan.input.length, 1); assert.equal(reviewed.plan.mode, 'fast'); return { changes: [], shortened: [1, 2, 3].map(values => ({ list: 'Review', domain: `d${values}.example`, values })) };
    },
    saveSingle: async (name, result, mode, observedAt) => {
      assert.equal(scope, 'row');
      assert.equal(observedAt, '2026-01-01T00:00:00.000Z');
      writes++; assert.equal(result.domain, 'candidate.example'); assert.equal(mode, 'fast');
      return { changes: [], created: true, name, shortened: [{ list: 'Review', domain: 'candidate.example', values: 0 }] };
    },
  });
  const candidate = row();
  const request = { name: ' Review ', mode: 'fast' as const, profileReady: true, scope, rows: [candidate] };
  assert.equal((await actions.submit({ ...request, profileReady: false }))?.clearName, false);
  candidate.saved.profileContext.sourceState = 'unavailable';
  assert.match((await actions.submit(request))!.status, /Nothing was saved/u);
  candidate.saved.profileContext.sourceState = 'ready';
  candidate.trusted = 'official';
  assert.equal((await actions.submit(request))?.clearName, false);
  assert.equal(writes, 0);
  candidate.trusted = null;
  let saved = await actions.submit(request);
  if (scope !== 'row') {
    assert.equal(writes, 0);
    assert.equal(actions.state.review?.plan.operation, scope === 'selected' ? 'merge' : 'replace');
    saved = await actions.confirm();
  }
  assert.equal(writes, 1);
  assert.match(saved!.status, /to Review/u);
  assert.match(saved!.status, scope === 'row' ? /1 domain keeps only the changed fields/u : /3 domains keep the latest value/u);
  assert.equal(saved?.clearName, scope !== 'row');
});

for (const scope of ['all', 'selected', 'row'] as const) test(`Monitor ${scope} saves keep each mail answer that its own query settled`, async () => {
  const answers = { a: 'complete', aaaa: 'complete', cname: 'complete', caa: 'complete', mx: 'complete', spf: 'not_found', dmarc: 'unavailable' } as const;
  const candidate = row();
  Object.assign(candidate.saved, { hasMx: true, hasSpf: false, hasDmarc: false });
  candidate.sourceCoverage = [{ source: 'dns', state: 'partial', observedAt: null }];
  for (const [dnsQueryStates, expected] of [
    [answers, [true, false, null]],
    // A reopened session keeps no state for a query, so one limit covers every answer.
    [undefined, [null, null, null]],
  ] as const) {
    const saved: unknown[] = [];
    const keep = (rows: readonly Readonly<Record<string, unknown>>[]) => {
      for (const { hasMx, hasSpf, hasDmarc } of rows) saved.push([hasMx, hasSpf, hasDmarc]);
    };
    const actions = new BulkMonitorActions({
      previewSnapshot: async (name, rows, mode, operation) => reviewWatchlistUpdate({}, name, rows, mode, operation),
      saveSnapshot: async reviewed => { keep(reviewed.plan.input); return { changes: [], shortened: [] }; },
      saveSingle: async (name, result, mode, checkedAt) => {
        keep(appendWatchlistScan(null, [result], { mode, ...(checkedAt ? { checkedAt } : {}) }).entry.results);
        return { changes: [], created: true, name, shortened: [] };
      },
    });
    await actions.submit({ name: 'Review', mode: 'fast', profileReady: true, scope, rows: [{ ...candidate, ...(dnsQueryStates ? { dnsQueryStates } : {}) }] });
    if (scope !== 'row') await actions.confirm();
    assert.deepEqual(saved, [expected]);
  }
});

test('Monitor writes reject overlap and retain the draft after a failed write', async () => {
  let finish!: () => void, writes = 0;
  const actions = new BulkMonitorActions({
    previewSnapshot: async (name, rows, mode, operation) => reviewWatchlistUpdate({}, name, rows, mode, operation),
    saveSnapshot: async () => {
      writes++; await new Promise<void>(resolve => { finish = resolve; }); throw new Error('Storage unavailable');
    },
    saveSingle: async () => assert.fail('A selected snapshot must not use the single-domain operation'),
  });
  const request = { rows: [row()], name: 'Review', mode: 'fast' as const, profileReady: true, scope: 'selected' as const };
  await actions.submit(request);
  const first = actions.confirm();
  assert.equal(await actions.submit(request), null);
  finish();
  assert.deepEqual(await first, { status: 'Storage unavailable', clearName: false });
  assert.equal(writes, 1);
});

test('cancelled or disposed Monitor reviews cannot publish after a held read', async () => {
  for (const outcome of ['cancel', 'dispose'] as const) {
    let finish!: (value: ReturnType<typeof reviewWatchlistUpdate>) => void;
    let publications = 0, writes = 0;
    const actions = new BulkMonitorActions({
      previewSnapshot: () => new Promise(resolve => { finish = resolve; }),
      saveSnapshot: async () => { writes++; return { changes: [], shortened: [] }; },
      saveSingle: async () => assert.fail('A review must not write'),
    }, () => { publications++; });
    const request = { rows: [row()], name: 'Review', mode: 'fast' as const, profileReady: true, scope: 'selected' as const };
    const pending = actions.submit(request);
    actions[outcome]();
    const before = publications;
    finish(reviewWatchlistUpdate({}, request.name, request.rows.map(item => item.saved), request.mode, 'merge'));
    assert.equal(await pending, null);
    assert.equal(actions.state.review, null);
    assert.equal(await actions.confirm(), null);
    assert.equal(writes, 0);
    if (outcome === 'dispose') assert.equal(publications, before);
  }
});

test('a committed Monitor write cannot clear a newer draft after cancellation', async () => {
  let finish!: () => void;
  const actions = new BulkMonitorActions({
    previewSnapshot: async (name, rows, mode, operation) => reviewWatchlistUpdate({}, name, rows, mode, operation),
    saveSnapshot: async () => { await new Promise<void>(resolve => { finish = resolve; }); return { changes: [], shortened: [] }; },
    saveSingle: async () => assert.fail('Unexpected single-domain write'),
  });
  await actions.submit({ rows: [row()], name: 'Review', mode: 'fast', profileReady: true, scope: 'all' });
  const pending = actions.confirm();
  actions.cancel();
  finish();
  assert.equal(await pending, null);
  assert.equal(actions.state.review, null);
});

test('complete Bulk CSV preserves the independent column contract, unknowns and formula safety', () => {
  const candidate = row();
  candidate.registrar = '=formula';
  candidate.trusted = 'official';
  candidate.saved.profileContext.sourceState = 'unavailable';
  const csv = buildBulkResultsCsv([candidate]);
  const [header, values] = csv.split('\n').map(line => line.split(','));
  assert.deepEqual(header, ['domain', 'unicode_domain', 'idn_scripts', 'idn_mixed_script', 'idn_official_skeleton_matches',
    'availability', 'confidence', 'profile_context_state', 'profile_context_limitation', 'profile_status', 'registrar', 'activity',
    'risk', 'risk_model_version', 'risk_factors', 'opportunity', 'opportunity_model_version', 'mutations', 'error',
    'dns_status', 'dnssec', 'dns_a', 'dns_aaaa', 'dns_cname', 'dns_caa', 'technology_ids', 'tls_issuer', 'tls_spki_sha256',
    'ct_first_observed', 'ct_last_observed', 'ct_certificate_count', 'ct_hostnames']);
  assert.equal(values?.length, header?.length);
  assert.equal(values?.[9], '');
  assert.equal(values?.[10], "'=formula");
  assert.equal(values?.[12], '');
  assert.equal(buildBulkResultsCsv([]), header!.join(','));
});
