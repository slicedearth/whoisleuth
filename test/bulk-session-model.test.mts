import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  BULK_SESSION_SCHEMA,
  BULK_SESSION_SCHEMA_VERSION,
  BULK_PROFILE_CONTEXT_IMPORTED_LIMITATION,
  BULK_PROFILE_CONTEXT_MISMATCH_LIMITATION,
  MAX_BULK_SESSIONS,
  MAX_BULK_SESSION_SOURCES,
  buildBulkSessionExport,
  compareBulkSessions,
  enforceBulkSessionStoreBudget,
  mergeBulkSessions,
  normalizeBulkSession,
  normalizeBulkSessionResult,
  normalizeBulkSessionStore,
  planBulkSessionResume,
  serializeBulkSessionStore,
  serializeNormalizedBulkSessions,
  summarizeBulkProfileContexts,
  type BulkProfileContextProvenance,
  unavailableBulkProfileContext,
  upsertBulkSession,
  prepareBulkSessionSave,
  bulkSessionSavePreviewIsCurrent,
} from '../frontend/src/lib/analysis/bulk-session-model.ts';
import { normalizeCaaCritical } from '../frontend/src/lib/analysis/dns-record-normalization.ts';

const FIRST = '2026-07-28T01:00:00.000Z';
const LATER = '2026-07-29T01:00:00.000Z';
const DIGEST = `sha256:${'a'.repeat(64)}`;
const READY_PROFILE_CONTEXT = Object.freeze({
  sourceState: 'ready' as const,
  activeProfileId: null,
  profileUpdatedAt: null,
  limitation: '',
});
const ACTIVE_PROFILE_CONTEXT = Object.freeze({
  sourceState: 'ready' as const,
  activeProfileId: 'profile-one',
  profileUpdatedAt: FIRST,
  limitation: '',
});

test('every Bulk source reconciles duplicate states and observation times without choosing input order', () => {
  const coverage = (sourceCoverage: unknown[]) => normalizeBulkSessionResult(result('review.example', { sourceCoverage }))?.sourceCoverage;
  for (const source of ['dns', 'http', 'tls', 'availability', 'rdap', 'whois', 'technology', 'other']) {
    const full = { source, state: 'complete', observedAt: FIRST };
    assert.deepEqual(coverage([full, { ...full }]), [full]);
    const unavailable = [{ source, state: 'unavailable', observedAt: null }];
    for (const conflict of [{ ...full, state: 'error' }, { ...full, observedAt: LATER }, { ...full, observedAt: null }]) {
      for (const inputs of [[full, conflict], [conflict, full], [full, conflict, full]]) {
        assert.deepEqual(coverage(inputs), unavailable);
      }
    }
    assert.deepEqual(coverage([...Array(MAX_BULK_SESSION_SOURCES * 4).fill(full), { ...full, state: 'error' }]), unavailable);
  }
});

test('availability changes require conclusive values and the exact source clock', () => {
  const saved = (id: string, availability: string, observedAt: string | null) => session(id, {
    results: [result('priority.invalid', { availability, observedAt: id === 'first' ? FIRST : LATER,
      sourceCoverage: [{ source: 'availability', state: 'complete', observedAt }] })],
  });
  const changes = (before: string | null, after: string | null, value = 'available') =>
    compareBulkSessions(saved('first', 'registered', before), saved('last', value, after))!.rows.flatMap(row => row.changes);
  assert.deepEqual(changes(FIRST, LATER), ['Registration: registered → available']);
  assert.deepEqual(changes(null, null), ['Saved availability values: registered vs available (observation order unknown).']);
  for (const value of ['unknown', 'error', 'other']) assert.deepEqual(changes(FIRST, LATER, value), []);
  for (const [left, right] of [[LATER, FIRST], [FIRST, FIRST], [FIRST, null], [null, LATER]] as const) {
    assert.deepEqual(changes(left, right), []);
  }
});

test('saved-session text keeps conflicting source states apart from observed field changes', () => {
  const sources = ['availability', 'http', 'tls', 'technology'].map(source => ({ source, state: 'complete' }));
  const quality = { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' };
  const baseline = session('first', { results: [result('priority.invalid', { sourceCoverage: sources, webCollectionQuality: quality })] });
  const next = (sourceCoverage: unknown[], truncated = false) => session('last', {
    results: [result('priority.invalid', { sourceCoverage, webCollectionQuality: quality, availability: 'available', activityStatus: 'parked', activity: 'Parked',
      comparisonEvidence: { version: 1, technology: { state: 'success', ids: ['other'], truncated },
        tls: { state: 'success', issuerLabel: 'Other CA', spkiSha256: 'c'.repeat(64) } } })],
  });
  const changes = (coverage: unknown[], truncated = false) => compareBulkSessions(baseline, next(coverage, truncated))!.rows[0]!.changes;
  assert.equal(changes(sources).length, 5);
  assert.equal(changes(sources, true).length, 4);
  const conflicts = [...sources, ...sources.map(row => ({ ...row, state: 'error' }))];
  for (const input of [conflicts, [...conflicts].reverse()]) {
    const rows = changes(input);
    assert.equal(rows.length, 4);
    assert.ok(rows.every(text => text.includes('source: complete → unavailable')));
  }
});

test('clipped coverage preserves partial embedded evidence across a store round trip in either order', () => {
  const quality = { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' };
  const previous = session('previous', { results: [result('priority.invalid', { webCollectionQuality: quality })] });
  for (const size of [MAX_BULK_SESSION_SOURCES, MAX_BULK_SESSION_SOURCES * 4]) {
    const coverage = Array.from({ length: size }, (_, i) => ({ source: `source-${i}`, state: 'complete' }));
    coverage.push({ source: 'tls', state: 'error' }, { source: 'technology', state: 'error' });
    for (const sourceCoverage of [coverage, [...coverage].reverse()]) {
      const next = session('next', { results: [result('priority.invalid', { sourceCoverage, webCollectionQuality: quality,
        comparisonEvidence: { version: 1, technology: { state: 'success', ids: ['other'], truncated: false },
          tls: { state: 'success', issuerLabel: 'Other CA', spkiSha256: 'c'.repeat(64) } } })] });
      const store = normalizeBulkSessionStore([next]);
      const reloaded = normalizeBulkSessionStore(JSON.parse(serializeBulkSessionStore(store)));
      assert.deepEqual(reloaded, store);
      const row = reloaded.sessions[0]!.results[0]!;
      assert.equal(row.comparisonEvidence?.tls.state, 'partial');
      assert.equal(row.comparisonEvidence?.tls.issuerLabel, 'Other CA');
      assert.equal(row.comparisonEvidence?.technology.state, 'partial');
      assert.deepEqual(row.comparisonEvidence?.technology.ids, ['other']);
      for (const value of [next, reloaded.sessions[0]!]) {
        const changes = compareBulkSessions(previous, value)!.rows.flatMap(item => item.changes);
        assert.ok(changes.length);
        assert.ok(!changes.some(change => /^(TLS |Technology IDs:)/u.test(change)));
      }
    }
  }
});

test('session summaries compare eligible website statuses, not mail text, failed rows or missing TLS data', () => {
  const saved = (id: string, overrides: Record<string, unknown>) => session(id, { results: [result('priority.invalid', {
    sourceCoverage: [{ source: 'http', state: 'complete' }],
    webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
    ...overrides,
  })] });
  const earlier = saved('earlier', { activity: 'Active site · MX' });
  const changes = (overrides: Record<string, unknown>) => compareBulkSessions(earlier, saved('later', overrides))!.rows.flatMap(row => row.changes);
  assert.deepEqual(changes({ activity: 'Active site · MX+SPF' }), []);
  assert.deepEqual(changes({ activity: 'Active site · MX', activityStatus: 'parked' }), ['Saved Website: active vs parked (observation order unknown).']);
  assert.deepEqual(changes({ activityStatus: 'parked', webCollectionQuality: undefined }), []);
  assert.deepEqual(changes({ status: 'error', registrar: '—', activityStatus: 'parked', risk: 40 }), ['Lookup status: complete → error']);
  assert.deepEqual(changes({ comparisonEvidence: { ...result().comparisonEvidence,
    tls: { state: 'success', issuerLabel: null, spkiSha256: null } } }), []);
});

test('admitted Bulk storage formatting preserves exact compact bytes while unknown-input serialization retains admission', () => {
  const store = normalizeBulkSessionStore({ schema: BULK_SESSION_SCHEMA, version: BULK_SESSION_SCHEMA_VERSION, sessions: [session('stored-session')] });
  assert.equal(store.sessions.length, 1);
  const expectedSessions = store.sessions.map((saved) => ({ ...saved, results: saved.results.map(({ profileContext: _profileContext, ...row }) => row) }));
  const expected = JSON.stringify({ schema: BULK_SESSION_SCHEMA, version: BULK_SESSION_SCHEMA_VERSION, sessions: expectedSessions });
  assert.equal(serializeNormalizedBulkSessions(store.sessions), expected);
  assert.equal(serializeBulkSessionStore(store), expected);
  assert.deepEqual(JSON.parse(expected).sessions[0].domains, ['priority.invalid']);
  assert.equal(Object.hasOwn(JSON.parse(expected).sessions[0].results[0], 'profileContext'), false);
  let accessed = false;
  const hostile = Object.defineProperty({}, 'sessions', { enumerable: true, get: () => { accessed = true; return store.sessions; } });
  assert.throws(() => serializeBulkSessionStore(hostile));
  assert.equal(accessed, false);
  assert.throws(() => serializeBulkSessionStore({ ...store, version: BULK_SESSION_SCHEMA_VERSION + 1 }), /unsupported/u);
});

function result(domain = 'priority.invalid', overrides: Record<string, unknown> = {}) {
  return {
    domain,
    status: 'complete',
    availability: 'registered',
    confidence: 'high',
    registrar: 'Example Registrar',
    activity: 'Active',
    risk: 70,
    opportunity: 20,
    mutationTypes: ['omission'],
    trusted: null,
    error: '',
    scanDepth: 'deep',
    createdDate: FIRST,
    expiryDate: LATER,
    nameservers: ['ns1.priority.invalid'],
    hasMx: true,
    hasNullMx: false,
    hasSpf: true,
    hasDmarc: false,
    activityStatus: 'active',
    pageTitle: 'Priority',
    faviconHash: null,
    faviconPHash: null,
    faviconMatch: false,
    faviconNearMatch: false,
    reusesOfficialAssets: false,
    hasPasswordField: true,
    hasExternalFormAction: true,
    phishingLanguageMatch: null,
    riskModelVersion: 5,
    opportunityModelVersion: 2,
    riskFactors: [{ label: 'Credential input observed', points: 15 }],
    dns: {
      status: 'success',
      records: { a: ['192.0.2.20'], aaaa: [], cname: [], caa: [] },
    },
    dnssec: 'signed',
    comparisonEvidence: {
      version: 1,
      technology: {
        state: 'success',
        ids: ['shop-platform', 'web-framework'],
        truncated: false,
      },
      tls: {
        state: 'success',
        issuerLabel: 'Example Issuing CA',
        spkiSha256: 'b'.repeat(64),
      },
    },
    relationship: {
      version: 2,
      nameservers: ['ns1.priority.invalid'],
      ipAddresses: ['192.0.2.20'],
      trackingIdentifiers: [],
      officialAssetHosts: [],
      faviconHash: null,
      faviconPHash: null,
      certificateFingerprint: null,
      truncated: false,
    },
    sourceCoverage: [
      { source: 'rdap', state: 'complete' },
      { source: 'whois', state: 'partial' },
    ],
    profileContext: READY_PROFILE_CONTEXT,
    ...overrides,
  };
}

function session(id = 'session-one', overrides: Record<string, unknown> = {}) {
  const value = {
    id,
    name: 'Priority review',
    mode: 'deep',
    state: 'complete',
    inputDigest: DIGEST,
    domains: ['priority.invalid'],
    results: [result()],
    startedAt: FIRST,
    updatedAt: LATER,
    completedAt: LATER,
    ...overrides,
  };
  return {
    ...value,
    profileContext: Object.prototype.hasOwnProperty.call(overrides, 'profileContext')
      ? overrides.profileContext
      : summarizeBulkProfileContexts((value.results as Array<{ profileContext: typeof READY_PROFILE_CONTEXT }>)),
  };
}

describe('saved Bulk sessions', () => {
  test('preserves form attribution only in its declared epoch and leaves old associations unknown', () => {
    const historical = { schema: BULK_SESSION_SCHEMA, version: 6, sessions: [session()] };
    const migrated = normalizeBulkSessionStore(historical);
    assert.equal(migrated.sessions[0]?.results[0]?.hasExternalPasswordForm, null);
    const current = normalizeBulkSessionStore({
      schema: BULK_SESSION_SCHEMA, version: 7,
      sessions: [session('form-evidence', { results: [result('priority.invalid', { hasExternalPasswordForm: true })] })],
    });
    assert.equal(current.sessions[0]?.results[0]?.hasExternalPasswordForm, true);
    assert.deepEqual(normalizeBulkSessionStore(JSON.parse(serializeBulkSessionStore(current))), current);
    const relabelled = JSON.parse(serializeBulkSessionStore(current));
    relabelled.version = 6;
    assert.throws(() => normalizeBulkSessionStore(relabelled), /schema 7/u);
  });

  test('keeps the source of registration values only in its declared epoch and leaves older rows unknown', () => {
    const provenance = { registrationSource: 'whois', registrationFieldSources: { createdDate: 'rdap', nameservers: 'not_recorded' } };
    const store = (version: number, overrides: Record<string, unknown>) => ({ schema: BULK_SESSION_SCHEMA, version,
      sessions: [session('registration-source', { results: [result('priority.invalid', overrides)] })] });
    const read = (raw: unknown) => {
      const row = normalizeBulkSessionStore(raw).sessions[0]!.results[0]!;
      return { registrationSource: row.registrationSource, registrationFieldSources: row.registrationFieldSources };
    };
    const current = normalizeBulkSessionStore(store(BULK_SESSION_SCHEMA_VERSION, provenance));
    assert.deepEqual(read(current), provenance);
    assert.deepEqual(normalizeBulkSessionStore(JSON.parse(serializeBulkSessionStore(current))), current);
    const imported = mergeBulkSessions([], JSON.parse(JSON.stringify(buildBulkSessionExport(current.sessions, LATER))));
    assert.deepEqual(imported.sessions[0]?.results[0]?.registrationFieldSources, provenance.registrationFieldSources);

    const unknown = { registrationSource: undefined, registrationFieldSources: undefined };
    const historical = store(7, {});
    assert.deepEqual(read(historical), unknown);
    assert.deepEqual(read(store(BULK_SESSION_SCHEMA_VERSION, { registrationSource: 'provider', registrationFieldSources: { registrarName: 'x'.repeat(5000), private: 'rdap' } })), unknown);
    for (const field of ['registrationSource', 'registrationFieldSources'] as const) {
      assert.throws(() => normalizeBulkSessionStore(store(7, { [field]: provenance[field] })), /schema 8/u);
      assert.throws(() => mergeBulkSessions([], { ...store(7, { [field]: provenance[field] }), generatedAt: LATER }), /schema 8/u);
    }
  });
  test('keeps a receipt time marked as one through a reload and export, only in its declared epoch', () => {
    const store = (version: number, overrides: Record<string, unknown>) => ({ schema: BULK_SESSION_SCHEMA, version,
      sessions: [session('receipt-time', { results: [result('priority.invalid', overrides)] })] });
    const basis = (raw: unknown) => normalizeBulkSessionStore(raw).sessions[0]!.results[0]!.observedAtBasis;
    const receipt = { observedAt: LATER, observedAtBasis: 'receipt' };
    const current = normalizeBulkSessionStore(store(BULK_SESSION_SCHEMA_VERSION, receipt));
    assert.equal(basis(JSON.parse(serializeBulkSessionStore(current))), 'receipt');
    assert.equal(mergeBulkSessions([], JSON.parse(JSON.stringify(buildBulkSessionExport(current.sessions, LATER)))).sessions[0]?.results[0]?.observedAtBasis, 'receipt');
    const clock = (fields: Record<string, unknown>) => {
      const row = normalizeBulkSessionStore(store(BULK_SESSION_SCHEMA_VERSION, fields)).sessions[0]!.results[0]!;
      return [row.observedAt, row.observedAtBasis];
    };
    assert.deepEqual(clock({ observedAt: LATER }), [LATER, undefined]);
    assert.deepEqual(clock({ ...receipt, observedAt: null }), [null, undefined]);
    for (const observedAtBasis of ['server', '', false, null]) {
      assert.deepEqual(clock({ ...receipt, observedAtBasis }), [null, undefined]);
    }
    assert.throws(() => normalizeBulkSessionStore(store(7, receipt)), /schema 8/u);
  });

  test('round trips independent source clocks without substituting row or session dates', () => {
    const input = session('source-clocks', { results: [result('priority.invalid', { observedAt: LATER, sourceCoverage: [
      { source: 'dns', state: 'complete', observedAt: FIRST },
      { source: 'rdap', state: 'partial', observedAt: null },
      { source: 'http', state: 'complete', observedAt: '2026-07-28T01:00:00' },
    ] })] });
    const normalized = normalizeBulkSessionStore([input]);
    assert.deepEqual(normalized.sessions[0]?.results[0]?.sourceCoverage, [
      { source: 'dns', state: 'complete', observedAt: FIRST },
      { source: 'rdap', state: 'partial', observedAt: null },
      { source: 'http', state: 'complete', observedAt: null },
    ]);
    assert.deepEqual(normalizeBulkSessionStore(JSON.parse(serializeBulkSessionStore(normalized))), normalized);
  });
  test('only current versioned stores inherit identical session context; logical rows and mixed contexts remain explicit', () => {
    const normalized = normalizeBulkSessionStore([session()]);
    const wire = JSON.parse(serializeBulkSessionStore(normalized));
    assert.equal(Object.hasOwn(wire.sessions[0].results[0], 'profileContext'), false);
    assert.deepEqual(normalizeBulkSessionStore(wire), normalized);
    assert.equal(normalizeBulkSession(wire.sessions[0]), null);
    assert.deepEqual(normalizeBulkSessionStore(wire.sessions).sessions, []);
    wire.sessions[0].results[0].relationship.version = 2;
    delete wire.sessions[0].results[0].hasExternalPasswordForm;
    assert.deepEqual(normalizeBulkSessionStore({ ...wire, version: 4 }).sessions, []);
    for (const invalid of [null, {}, { sourceState: 'mixed' }, { sourceState: 'ready', activeProfileId: 'missing-revision' }]) {
      const explicit = structuredClone(wire);
      explicit.sessions[0].results[0].profileContext = invalid;
      assert.deepEqual(normalizeBulkSessionStore(explicit).sessions, []);
    }
    const mixed = normalizeBulkSessionStore([session('mixed', {
      domains: ['one.invalid', 'two.invalid'],
      results: [result('one.invalid'), result('two.invalid', { profileContext: ACTIVE_PROFILE_CONTEXT })],
    })]);
    const mixedWire = JSON.parse(serializeBulkSessionStore(mixed));
    assert.equal(mixedWire.sessions[0].profileContext.sourceState, 'mixed');
    assert.equal(mixedWire.sessions[0].results[0].profileContext.activeProfileId, null);
    assert.equal(mixedWire.sessions[0].results[1].profileContext.activeProfileId, 'profile-one');
    assert.deepEqual(normalizeBulkSessionStore(mixedWire), mixed);
    delete mixedWire.sessions[0].results[0].profileContext;
    assert.deepEqual(normalizeBulkSessionStore(mixedWire).sessions, []);
  });

  test('sanitizes impossible ready-without-profile claims without turning legitimate false values into absence', () => {
    const impossible = normalizeBulkSessionResult(result('forged.invalid', {
      trusted: 'official',
      risk: 91,
      riskModelVersion: 7,
      riskFactors: [{ label: 'Profile-derived', points: 91 }],
      faviconMatch: true,
      faviconNearMatch: true,
      reusesOfficialAssets: true,
      idnReferenceMatch: true,
      pageBaselineMatch: true,
      hasActiveBrandProfile: true,
      relationship: {
        ...result().relationship,
        officialAssetHosts: ['assets.forged.invalid'],
      },
    }));
    assert.ok(impossible);
    assert.equal(impossible.trusted, null);
    assert.equal(impossible.risk, null);
    assert.equal(impossible.riskModelVersion, null);
    assert.deepEqual(impossible.riskFactors, []);
    assert.equal(impossible.faviconMatch, null);
    assert.equal(impossible.faviconNearMatch, null);
    assert.equal(impossible.reusesOfficialAssets, null);
    assert.equal(impossible.idnReferenceMatch, null);
    assert.equal(impossible.pageBaselineMatch, null);
    assert.equal(impossible.hasActiveBrandProfile, null);
    assert.deepEqual(impossible.relationship.officialAssetHosts, []);

    const legitimate = normalizeBulkSessionResult(result('settled.invalid', {
      faviconMatch: false,
      faviconNearMatch: false,
      reusesOfficialAssets: false,
      idnReferenceMatch: false,
      pageBaselineMatch: false,
      hasActiveBrandProfile: false,
      relationship: { ...result().relationship, officialAssetHosts: [] },
    }));
    assert.ok(legitimate);
    assert.equal(legitimate.faviconMatch, false);
    assert.equal(legitimate.faviconNearMatch, false);
    assert.equal(legitimate.reusesOfficialAssets, false);
    assert.equal(legitimate.idnReferenceMatch, false);
    assert.equal(legitimate.pageBaselineMatch, false);
    assert.equal(legitimate.hasActiveBrandProfile, false);
    assert.equal(legitimate.risk, 70);
    assert.equal(legitimate.riskModelVersion, 5);
    assert.deepEqual(legitimate.riskFactors, [{ label: 'Credential input observed', points: 15 }]);

    const saved = normalizeBulkSession(session('settled-no-profile-risk', {
      results: [result('priority.invalid', {
        faviconMatch: false,
        faviconNearMatch: false,
        reusesOfficialAssets: false,
        idnReferenceMatch: false,
        pageBaselineMatch: false,
        hasActiveBrandProfile: false,
      })],
    }));
    assert.equal(saved?.results[0]?.risk, 70);
    assert.equal(saved?.results[0]?.riskModelVersion, 5);
    assert.deepEqual(saved?.results[0]?.riskFactors, [{ label: 'Credential input observed', points: 15 }]);
  });

  test('rejects malformed v4 result sets atomically across direct, bare, envelope, and portable readers', () => {
    const invalidSessions = [
      session('missing-row-context', {
        results: [result('priority.invalid', { profileContext: undefined })],
        profileContext: READY_PROFILE_CONTEXT,
      }),
      session('malformed-row-context', {
        results: [result('priority.invalid', {
          profileContext: {
            sourceState: 'ready',
            activeProfileId: null,
            profileUpdatedAt: FIRST,
            limitation: '',
          },
        })],
        profileContext: READY_PROFILE_CONTEXT,
      }),
      session('missing-session-context', { profileContext: undefined }),
      session('duplicate-row', { results: [result(), result()] }),
      session('out-of-domain-row', {
        results: [result('outside.invalid')],
        profileContext: READY_PROFILE_CONTEXT,
      }),
      session('incomplete-complete-session', {
        domains: ['priority.invalid', 'missing.invalid'],
        results: [result()],
      }),
      session('fully-settled-partial-session', {
        state: 'partial',
        completedAt: null,
      }),
      session('fully-settled-cancelled-session', {
        state: 'cancelled',
        completedAt: null,
      }),
    ];

    for (const candidate of invalidSessions) {
      assert.equal(normalizeBulkSession(candidate), null, String(candidate.id));
      assert.deepEqual(normalizeBulkSessionStore([candidate]).sessions, [], `bare ${candidate.id}`);
      assert.deepEqual(normalizeBulkSessionStore({
        schema: BULK_SESSION_SCHEMA,
        version: BULK_SESSION_SCHEMA_VERSION,
        sessions: [candidate],
      }).sessions, [], `envelope ${candidate.id}`);
      const imported = mergeBulkSessions([], {
        schema: BULK_SESSION_SCHEMA,
        version: BULK_SESSION_SCHEMA_VERSION,
        sessions: [candidate],
      });
      assert.deepEqual(
        { sessions: imported.sessions, added: imported.added, skipped: imported.skipped },
        { sessions: [], added: 0, skipped: 1 },
        `portable ${candidate.id}`,
      );
    }
  });

  test('requires complete v4 coverage while retaining valid partial and cancelled subsets', () => {
    for (const state of ['partial', 'cancelled'] as const) {
      const subset = normalizeBulkSession(session(`${state}-subset`, {
        state,
        domains: ['priority.invalid', 'pending.invalid'],
        results: [result()],
        completedAt: null,
      }));
      assert.ok(subset, state);
      assert.deepEqual(subset.results.map((item) => item.domain), ['priority.invalid']);
      assert.equal(normalizeBulkSessionStore([session(`${state}-bare-subset`, {
        state,
        domains: ['priority.invalid', 'pending.invalid'],
        results: [result()],
        completedAt: null,
      })]).sessions.length, 1, `bare ${state}`);
      assert.equal(normalizeBulkSessionStore({
        schema: BULK_SESSION_SCHEMA,
        version: BULK_SESSION_SCHEMA_VERSION,
        sessions: [session(`${state}-envelope-subset`, {
          state,
          domains: ['priority.invalid', 'pending.invalid'],
          results: [result()],
          completedAt: null,
        })],
      }).sessions.length, 1, `envelope ${state}`);
      const imported = mergeBulkSessions([], {
        schema: BULK_SESSION_SCHEMA,
        version: BULK_SESSION_SCHEMA_VERSION,
        sessions: [session(`${state}-portable-subset`, {
          state,
          domains: ['priority.invalid', 'pending.invalid'],
          results: [result()],
          completedAt: null,
        })],
      });
      assert.equal(imported.added, 1, `portable ${state}`);
      assert.equal(imported.skipped, 0, `portable ${state}`);
    }

    const complete = normalizeBulkSession(session('complete-coverage', {
      domains: ['priority.invalid', 'second.invalid'],
      results: [result(), result('second.invalid')],
    }));
    assert.ok(complete);
    assert.deepEqual(complete.results.map((item) => item.domain), ['priority.invalid', 'second.invalid']);

    assert.throws(
      () => normalizeBulkSessionStore({ schema: BULK_SESSION_SCHEMA, version: 3, sessions: [] }),
      /schema 3 is unsupported.*no data was changed/u,
    );
  });

  test('retains unavailable profile-dependent values as null', () => {
    const profileContext = unavailableBulkProfileContext();
    const unavailableSession = session('profile-unavailable', {
      domains: ['candidate.invalid'],
      results: [result('candidate.invalid', {
        faviconMatch: null,
        faviconNearMatch: null,
        reusesOfficialAssets: null,
        hasActiveBrandProfile: null,
        idnReferenceMatch: false,
        pageBaselineMatch: false,
        risk: 77,
        riskModelVersion: 7,
        riskFactors: [{ label: 'Must be withheld', points: 77 }],
        profileContext,
      })],
    });
    const normalized = normalizeBulkSession(unavailableSession);
    assert.equal(normalized?.results[0]?.faviconMatch, null);
    assert.equal(normalized?.results[0]?.faviconNearMatch, null);
    assert.equal(normalized?.results[0]?.reusesOfficialAssets, null);
    assert.equal(normalized?.results[0]?.hasActiveBrandProfile, null);
    assert.equal(normalized?.results[0]?.idnReferenceMatch, null);
    assert.equal(normalized?.results[0]?.pageBaselineMatch, null);
    assert.equal(normalized?.results[0]?.risk, null);
    assert.equal(normalized?.results[0]?.riskModelVersion, null);
    assert.deepEqual(normalized?.results[0]?.riskFactors, []);
    assert.equal(normalized?.profileContext.limitation, profileContext.limitation);

    const exported = buildBulkSessionExport([unavailableSession]);
    assert.equal(exported.version, BULK_SESSION_SCHEMA_VERSION);
    assert.equal(exported.sessions[0]?.results[0]?.risk, null);
    assert.equal(exported.sessions[0]?.results[0]?.idnReferenceMatch, null);
    assert.equal(exported.sessions[0]?.results[0]?.pageBaselineMatch, null);
    assert.equal(exported.sessions[0]?.profileContext.sourceState, 'unavailable');
    assert.equal(exported.sessions[0]?.profileContext.limitation, profileContext.limitation);
  });

  test('normalizes bounded CAA critical flags and rejects malformed values', () => {
    assert.equal(normalizeCaaCritical(0), 0);
    assert.equal(normalizeCaaCritical('128'), 128);
    assert.equal(normalizeCaaCritical(255), 255);
    for (const value of [-1, 256, 1.5, Number.NaN, '256', '0\rFORMULA', ' 0', '', null]) {
      assert.equal(normalizeCaaCritical(value), null);
    }
    const normalized = normalizeBulkSession(session('caa-session', {
      results: [result('priority.invalid', {
        dns: {
          status: 'success',
          records: {
            a: [], aaaa: [], cname: [],
            caa: [
              { critical: '0', tag: 'issue', value: 'ca.example.test' },
              { critical: '0\rFORMULA', tag: 'issue', value: 'discard.example.test' },
            ],
          },
        },
      })],
    }));
    assert.deepEqual(normalized?.results[0]?.dns?.records.caa, [
      { critical: 0, tag: 'issue', value: 'ca.example.test' },
    ]);
  });

  test('normalizes compact evidence while excluding unknown and contact fields', () => {
    const normalized = normalizeBulkSession(session('session-one', {
      results: [result('priority.invalid', {
        rawWhois: 'must not persist',
        registrant: { email: 'private@priority.invalid' },
        relationship: {
          version: 2,
          nameservers: ['NS1.PRIORITY.INVALID.'],
          ipAddresses: ['192.0.2.20'],
          trackingIdentifiers: ['google-analytics:UA-ABC-1'],
          officialAssetHosts: [],
          faviconHash: null,
          faviconPHash: null,
          certificateFingerprint: null,
          truncated: false,
        },
      })],
    }));
    assert.ok(normalized);
    assert.equal(normalized.results.length, 1);
    assert.deepEqual(normalized.results[0]?.relationship.nameservers, ['ns1.priority.invalid']);
    assert.deepEqual(normalized.results[0]?.relationship.trackingIdentifiers, ['google-analytics:UA-ABC-1']);
    assert.deepEqual(normalized.results[0]?.comparisonEvidence?.technology.ids, [
      'shop-platform',
      'web-framework',
    ]);
    assert.equal(normalized.results[0]?.comparisonEvidence?.tls.issuerLabel, 'Example Issuing CA');
    assert.equal(normalized.results[0]?.opportunity, 20);
    assert.equal(normalized.results[0]?.opportunityModelVersion, 2);
    assert.equal(Object.prototype.hasOwnProperty.call(normalized.results[0] || {}, 'registrant'), false);
    assert.equal(JSON.stringify(normalized).includes('private@priority.invalid'), false);
  });

  test('preserves incomplete domain sets for explicit resume', () => {
    const normalized = normalizeBulkSession(session('partial-session', {
      state: 'partial',
      domains: ['first.invalid', 'second.invalid', 'third.invalid'],
      results: [result('first.invalid')],
      completedAt: null,
    }));
    assert.ok(normalized);
    const before = structuredClone(normalized);
    assert.deepEqual(planBulkSessionResume(normalized), {
      retainedRows: 1,
      pendingDomains: ['second.invalid', 'third.invalid'],
    });
    assert.deepEqual(normalized, before);
  });

  test('resume preserves recorded failures and original queue order without implying recollection', () => {
    const normalized = normalizeBulkSession(session('recorded-failure', {
      state: 'partial',
      domains: ['later.invalid', 'failed.invalid', 'earlier.invalid', 'complete.invalid'],
      results: [result('failed.invalid', { status: 'error', error: 'Recorded failure' }), result('complete.invalid')],
      completedAt: null,
    }));
    assert.ok(normalized);
    const before = structuredClone(normalized);
    assert.deepEqual(planBulkSessionResume(normalized), {
      retainedRows: 2,
      pendingDomains: ['later.invalid', 'earlier.invalid'],
    });
    assert.deepEqual(normalized, before);
    assert.deepEqual(planBulkSessionResume({ domains: ['failed.invalid', 'complete.invalid'], results: normalized.results }), {
      retainedRows: 2,
      pendingDomains: [],
    });
  });

  test('rejects reader-only schemas one to three without partial interpretation', () => {
    for (const version of [1, 2, 3]) {
      const unsupported = {
        schema: BULK_SESSION_SCHEMA,
        version,
        sessions: [session(`legacy-session-${version}`, {
          results: [result('priority.invalid', {
            comparisonEvidence: undefined,
            trusted: 'official',
            faviconMatch: true,
            faviconNearMatch: true,
            reusesOfficialAssets: true,
            idnReferenceMatch: true,
            pageBaselineMatch: true,
            hasActiveBrandProfile: true,
            relationship: {
              ...result().relationship,
              officialAssetHosts: ['assets.priority.invalid'],
            },
          })],
        })],
      };
      const before = structuredClone(unsupported);
      assert.throws(
        () => normalizeBulkSessionStore(unsupported),
        new RegExp(`schema ${version} is unsupported.*no data was changed`, 'u'),
      );
      assert.deepEqual(unsupported, before);
    }
  });

  test('deduplicates, orders, caps, and enforces the serialized store budget', () => {
    let sessions: unknown = [];
    for (let index = 0; index < MAX_BULK_SESSIONS + 3; index += 1) {
      sessions = upsertBulkSession(sessions, session(`session-${index}`, {
        updatedAt: new Date(Date.parse(LATER) + index * 1_000).toISOString(),
      })).sessions;
    }
    const normalized = normalizeBulkSessionStore({
      schema: BULK_SESSION_SCHEMA,
      version: BULK_SESSION_SCHEMA_VERSION,
      sessions,
    });
    assert.equal(normalized.sessions.length, MAX_BULK_SESSIONS);
    assert.equal(normalized.sessions[0]?.id, `session-${MAX_BULK_SESSIONS + 2}`);
    assert.doesNotThrow(() => enforceBulkSessionStoreBudget(normalized));
  });

  test('reports count-based eviction and never evicts local sessions during an import', () => {
    const local = Array.from({ length: MAX_BULK_SESSIONS }, (_, index) => session(`local-${index}`, {
      updatedAt: new Date(Date.parse(FIRST) + index * 1_000).toISOString(),
    }));
    const before = structuredClone(local);
    const candidate = session('incoming', { updatedAt: LATER });
    const saved = upsertBulkSession(local, candidate);
    assert.equal(saved.pruned, 1);
    assert.equal(saved.sessions.length, MAX_BULK_SESSIONS);
    const imported = mergeBulkSessions(local, buildBulkSessionExport([candidate]));
    assert.deepEqual(imported.sessions, normalizeBulkSessionStore(local).sessions);
    assert.deepEqual({ added: imported.added, updated: imported.updated, skipped: imported.skipped, pruned: imported.pruned }, { added: 0, updated: 0, skipped: 1, pruned: 0 });
    assert.deepEqual(local, before);
  });

  test('previews the exact retention consequences without changing saved work and invalidates stale approval', () => {
    const local = normalizeBulkSessionStore(Array.from({ length: MAX_BULK_SESSIONS }, (_, index) => session(`local-${index}`, {
      updatedAt: new Date(Date.parse(FIRST) + index * 1_000).toISOString(),
    }))).sessions;
    const before = structuredClone(local);
    const preview = prepareBulkSessionSave(local, session('new', { updatedAt: LATER }));
    assert.deepEqual(preview.removed.map((value) => value.id), ['local-0']);
    assert.equal(preview.pruned, 1);
    assert.ok(preview.removedBytes > 0);
    assert.deepEqual(local, before);
    assert.equal(bulkSessionSavePreviewIsCurrent(local, preview), true);
    const changed = structuredClone(local);
    changed.find((value) => value.id === 'local-0')!.name = 'Peer change with the same timestamp';
    assert.equal(bulkSessionSavePreviewIsCurrent(changed, preview), false);
    assert.equal(bulkSessionSavePreviewIsCurrent(local.slice(1), preview), false);
    assert.equal(prepareBulkSessionSave([], session('new')).removed.length, 0);
  });

  test('compares qualified saved Deep observations and rejects a newer baseline', () => {
    const saved = (id: string, updatedAt: string, observedAt: string | null, values: Record<string, unknown>) =>
      session(id, { updatedAt, completedAt: updatedAt, results: [result('priority.invalid', {
        registrationSource: 'rdap',
        webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
        sourceCoverage: ['rdap', 'http', 'dns'].map(source => ({ source, state: 'complete', observedAt })),
        ...values,
      })] });
    const next = { nameservers: ['ns2.priority.invalid'], expiryDate: '2027-01-01T00:00:00.000Z',
      hasMx: false, hasSpf: false, hasPasswordField: false };
    const first = saved('first', FIRST, FIRST, {});
    const last = saved('last', LATER, LATER, next);
    for (const hasPasswordField of [undefined, null]) {
      const sparse = normalizeBulkSession(JSON.parse(JSON.stringify(saved('sparse', LATER, LATER, { hasPasswordField }))));
      assert.ok(sparse);
      assert.equal(sparse.results[0]?.hasPasswordField, null);
      const compared = compareBulkSessions(first, sparse)!;
      assert.ok(!compared.rows.some(row => row.changes.some(change => change.includes('Password field'))));
    }
    const comparison = compareBulkSessions(first, last)!;
    assert.equal(comparison.changed, 1);
    assert.equal(comparison.unchanged, 0);
    assert.deepEqual(comparison.rows[0]!.changes.map(change => change.split(':')[0]),
      ['Nameservers', 'Expiry date', 'MX observed', 'SPF observed', 'Password field flag']);
    assert.equal(compareBulkSessions(last, first), null);
    const limited = compareBulkSessions(first, saved('last', LATER, FIRST, next))!;
    assert.equal(limited.changed, 0);
    assert.match(limited.limitations.join(' '), /differed but could not be compared/u);
    const undated = compareBulkSessions(saved('first', FIRST, null, {}), saved('last', LATER, null, next))!;
    assert.equal(undated.rows[0]!.changes.length, 5);
    assert.ok(undated.rows[0]!.changes.every(change => change.includes('observation order unknown')));
  });


  test('compares compact observations without treating missing rows as domain removal', () => {
    const comparison = compareBulkSessions(
      session('baseline', { updatedAt: FIRST }),
      session('current', {
        results: [
          result('priority.invalid', {
            availability: 'available',
            risk: 10,
            sourceCoverage: [
              { source: 'rdap', state: 'not_found' },
              { source: 'whois', state: 'unavailable' },
            ],
          }),
          result('added.invalid'),
        ],
        domains: ['priority.invalid', 'added.invalid'],
      }),
    );
    assert.ok(comparison);
    assert.equal(comparison.added, 1);
    assert.equal(comparison.changed, 1);
    assert.equal(comparison.rows.some((row) => row.changes.some((change) => change.includes('source'))), true);
    assert.match(comparison.limitations.join(' '), /does not establish domain removal/i);
  });

  test('compares Risk only under exact ready profile provenance and the same valid model', () => {
    const withContext = (
      id: string,
      context: BulkProfileContextProvenance,
      risk: number,
      riskModelVersion = 5,
    ) => session(id, {
      updatedAt: id === 'baseline' ? FIRST : LATER,
      results: [result('priority.invalid', {
        profileContext: context,
        webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
        risk,
        riskModelVersion,
        hasActiveBrandProfile: true,
      })],
    });

    const comparable = compareBulkSessions(
      withContext('baseline', ACTIVE_PROFILE_CONTEXT, 80),
      withContext('current', ACTIVE_PROFILE_CONTEXT, 35),
    );
    assert.ok(comparable?.rows[0]?.changes.some((change) => change.startsWith('Risk:')));
    assert.equal(comparable?.limitations.some((limitation) => limitation.startsWith('Risk deltas are omitted')), false);

    const otherProfileContext = {
      ...ACTIVE_PROFILE_CONTEXT,
      activeProfileId: 'profile-two',
    };
    const mismatchedProfile = compareBulkSessions(
      withContext('baseline', ACTIVE_PROFILE_CONTEXT, 80),
      withContext('current', otherProfileContext, 35),
    );
    assert.equal(mismatchedProfile?.rows.some((row) => row.changes.some((change) => change.startsWith('Risk:'))), false);
    assert.match(mismatchedProfile?.limitations.join(' ') ?? '', /Risk deltas are omitted/u);

    const mismatchedModel = compareBulkSessions(
      withContext('baseline', ACTIVE_PROFILE_CONTEXT, 80, 5),
      withContext('current', ACTIVE_PROFILE_CONTEXT, 35, 6),
    );
    assert.equal(mismatchedModel?.rows.some((row) => row.changes.some((change) => change.startsWith('Risk:'))), false);
    assert.match(mismatchedModel?.limitations.join(' ') ?? '', /versioned Risk model/u);

    const differentDepth = compareBulkSessions(
      session('baseline', {
        updatedAt: FIRST,
        mode: 'fast',
        results: [result('priority.invalid', {
          profileContext: ACTIVE_PROFILE_CONTEXT,
          risk: 80,
          riskModelVersion: 5,
          hasActiveBrandProfile: true,
          scanDepth: 'fast',
        })],
      }),
      withContext('current', ACTIVE_PROFILE_CONTEXT, 35),
    );
    assert.equal(differentDepth?.rows.some((row) => row.changes.some((change) => change.startsWith('Risk:'))), false);
    assert.match(differentDepth?.limitations.join(' ') ?? '', /scan depth/u);

    const missingRisk = compareBulkSessions(
      withContext('baseline', ACTIVE_PROFILE_CONTEXT, 80),
      withContext('current', ACTIVE_PROFILE_CONTEXT, Number.NaN),
    );
    assert.equal(missingRisk?.rows.some((row) => row.changes.some((change) => change.startsWith('Risk:'))), false);
    assert.match(missingRisk?.limitations.join(' ') ?? '', /Risk deltas are omitted/u);
  });

  test('round-trips the current contract and rejects reader-only envelopes', () => {
    const exported = buildBulkSessionExport([session()]);
    assert.equal(exported.schema, BULK_SESSION_SCHEMA);
    assert.equal(exported.version, BULK_SESSION_SCHEMA_VERSION);
    assert.equal(exported.sessions[0]?.results[0]?.opportunity, 20);
    assert.equal(exported.sessions[0]?.results[0]?.opportunityModelVersion, 2);
    const merged = mergeBulkSessions([], exported);
    assert.equal(merged.added, 1);
    assert.equal(merged.sessions.length, 1);
    assert.equal(merged.sessions[0]?.results[0]?.opportunity, 20);
    assert.equal(merged.sessions[0]?.results[0]?.opportunityModelVersion, 2);
    for (const version of [1, 2, 3]) {
      const unsupported = { ...exported, version };
      const before = structuredClone(unsupported);
      assert.throws(() => mergeBulkSessions([], unsupported), new RegExp(`Expected Bulk session schema ${BULK_SESSION_SCHEMA_VERSION}`, 'u'));
      assert.deepEqual(unsupported, before);
    }
    assert.throws(
      () => mergeBulkSessions([], { ...exported, version: BULK_SESSION_SCHEMA_VERSION + 1 }),
      /newer schema/i,
    );
  });

  test('quarantines every portable profile-derived claim while retaining separately attributed evidence', () => {
    const importedSession = session('portable-session', {
      results: [result('portable.invalid', {
        pageTitle: 'Observed page title',
        faviconHash: 'b'.repeat(64),
        phishingLanguageMatch: 'Observed generic phrase',
        trusted: 'official',
        risk: 96,
        riskModelVersion: 7,
        riskFactors: [{ label: 'Profile match', points: 96 }],
        faviconMatch: true,
        faviconNearMatch: true,
        reusesOfficialAssets: true,
        idnReferenceMatch: true,
        pageBaselineMatch: true,
        hasActiveBrandProfile: true,
        profileContext: ACTIVE_PROFILE_CONTEXT,
        relationship: {
          ...result().relationship,
          officialAssetHosts: ['assets.portable.invalid'],
        },
      })],
      domains: ['portable.invalid'],
    });
    const merged = mergeBulkSessions([], buildBulkSessionExport([importedSession]));
    assert.equal(merged.added, 1);
    const imported = merged.sessions[0];
    const importedRow = imported?.results[0];
    assert.equal(imported?.profileContext.sourceState, 'unavailable');
    assert.equal(imported?.profileContext.activeProfileId, null);
    assert.equal(imported?.profileContext.profileUpdatedAt, null);
    assert.equal(imported?.profileContext.limitation, BULK_PROFILE_CONTEXT_IMPORTED_LIMITATION);
    assert.equal(importedRow?.profileContext.limitation, BULK_PROFILE_CONTEXT_IMPORTED_LIMITATION);
    assert.equal(importedRow?.trusted, null);
    assert.equal(importedRow?.risk, null);
    assert.equal(importedRow?.riskModelVersion, null);
    assert.deepEqual(importedRow?.riskFactors, []);
    assert.equal(importedRow?.faviconMatch, null);
    assert.equal(importedRow?.faviconNearMatch, null);
    assert.equal(importedRow?.reusesOfficialAssets, null);
    assert.equal(importedRow?.idnReferenceMatch, null);
    assert.equal(importedRow?.pageBaselineMatch, null);
    assert.equal(importedRow?.hasActiveBrandProfile, null);
    assert.deepEqual(importedRow?.relationship.officialAssetHosts, []);
    assert.equal(importedRow?.pageTitle, 'Observed page title');
    assert.equal(importedRow?.faviconHash, 'b'.repeat(64));
    assert.equal(importedRow?.phishingLanguageMatch, 'Observed generic phrase');
    assert.deepEqual(importedRow?.dns, normalizeBulkSessionResult(result())?.dns);
    assert.deepEqual(importedRow?.sourceCoverage, normalizeBulkSessionResult(result())?.sourceCoverage);
  });

  test('never replaces a same-id local session using an imported timestamp', () => {
    const local = normalizeBulkSession(session('collision', {
      name: 'Local evidence',
      updatedAt: FIRST,
    }));
    assert.ok(local);
    const imported = buildBulkSessionExport([session('collision', {
      name: 'Attacker replacement',
      updatedAt: LATER,
    })]);
    const merged = mergeBulkSessions([local], imported);
    assert.equal(merged.added, 0);
    assert.equal(merged.updated, 0);
    assert.equal(merged.skipped, 1);
    assert.deepEqual(merged.sessions, [local]);
  });

  test('requires v4 row and session provenance and rejects mismatched declarations', () => {
    assert.equal(normalizeBulkSessionResult(result('priority.invalid', { profileContext: undefined })), null);
    const missingSession = session('missing-session-context');
    Reflect.deleteProperty(missingSession, 'profileContext');
    assert.equal(normalizeBulkSession(missingSession), null);
    assert.equal(normalizeBulkSession(session('mismatch', {
      profileContext: unavailableBulkProfileContext(BULK_PROFILE_CONTEXT_MISMATCH_LIMITATION),
    })), null);
  });
});
