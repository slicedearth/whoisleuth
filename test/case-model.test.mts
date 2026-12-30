import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import * as model from '../frontend/src/lib/analysis/case-model.ts';
import { MAX_CASE_ACTIONS, MAX_CASE_EVIDENCE_PINS, MAX_CASE_SIGHTINGS } from '../packages/cases/case-response-model.mts';
import { requiredValue } from './value-assertions.mts';

const ISO = '2026-05-01T00:00:00.000Z';
const LATER = '2026-06-01T00:00:00.000Z';
const LATEST = '2026-07-01T00:00:00.000Z';
const NOW = '2026-07-12T00:00:00.000Z';
const SAFE = /^[A-Za-z0-9_-]{1,64}$/;

// A material deep capture (explicit depth + deep-scan signals) used across the
// comparison and dedup suites.
function deepEvidence(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    inputHostname: null,
    scanDepth: 'deep',
    webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
    availability: 'registered',
    riskModelVersion: 1,
    riskScore: 40,
    registrar: 'Example Registrar',
    activityStatus: 'active',
    hasMx: true,
    ...overrides,
  };
}

function caseExport(cases: unknown[]): { version: number; cases: unknown[] } {
  return { version: model.CASE_SCHEMA_VERSION, cases };
}

function normalizedSnapshot(
  raw: unknown,
  options: { source?: string; fallback?: string | null } = {},
): model.CaseEvidenceSnapshot {
  return requiredValue(model.normalizeSnapshot(raw, options));
}

describe('domain normalization', () => {
  test('lowercases, trims, and strips a single terminal root dot', () => {
    assert.equal(model.normalizeDomain('  Example.COM.  '), 'example.com');
    assert.equal(model.normalizeDomain('EXAMPLE.com'), 'example.com');
  });

  test('safely strips scheme, userinfo, port, path, query, and fragment', () => {
    assert.equal(model.normalizeDomain('https://bad.example/login?a=1#x'), 'bad.example');
    assert.equal(model.normalizeDomain('http://bad.example/'), 'bad.example');
    assert.equal(model.normalizeDomain('example.com:443'), 'example.com');
    assert.equal(model.normalizeDomain('user:pass@example.com'), 'example.com');
  });

  test('canonicalizes Unicode and punycode to the same value', () => {
    assert.equal(model.normalizeDomain('café.example'), 'xn--caf-dma.example');
    assert.equal(model.normalizeDomain('xn--caf-dma.example'), 'xn--caf-dma.example');
    assert.equal(model.normalizeDomain('café.example'), model.normalizeDomain('CAFÉ.example'));
  });

  test('preserves syntactically valid .invalid hostnames for offline use', () => {
    assert.equal(model.normalizeDomain('bad-domain-1.invalid'), 'bad-domain-1.invalid');
  });

  test('rejects IPs, ASNs, and non-hostname junk', () => {
    for (const value of ['not a domain', '127.0.0.1', '10.0.0.1', '::1', '[::1]', 'AS123', 'as123', 'localhost']) {
      assert.equal(model.normalizeDomain(value), '', `expected ${value} to be rejected`);
    }
  });

  test('rejects underscores, empty/overlong/hyphen-edged labels, and control characters', () => {
    for (const value of ['foo_bar.com', 'a..b.com', 'example.com..', '-lead.example', 'trail-.example', 'a'.repeat(64) + '.example', 'bad\tdomain.com', 'bad domain.com']) {
      assert.equal(model.normalizeDomain(value), '', `expected ${value} to be rejected`);
    }
  });

  test('rejects empty values and anything over the length bound', () => {
    assert.equal(model.normalizeDomain(''), '');
    assert.equal(model.normalizeDomain('   '), '');
    assert.equal(model.normalizeDomain(null), '');
    assert.equal(model.normalizeDomain('a'.repeat(254) + '.example'), '');
  });
});

describe('status and disposition validation', () => {
  test('accepts every documented machine value', () => {
    for (const { value: status } of model.CASE_STATUSES) {
      assert.equal(model.isValidStatus(status), true);
    }
    for (const { value: disp } of model.CASE_DISPOSITIONS) {
      assert.equal(model.isValidDisposition(disp), true);
    }
  });

  test('rejects unknown or display-label values', () => {
    assert.equal(model.isValidStatus('New'), false);
    assert.equal(model.isValidStatus('archived'), false);
    assert.equal(model.isValidDisposition('Confirmed abuse'), false);
  });

  test('normalizeCase falls back to defaults for invalid status/disposition/source', () => {
    const record = requiredValue(model.normalizeCase(
      { domain: 'bad.example', status: 'archived', disposition: 'nope', source: 'satellite' },
      undefined,
      ISO,
    ));
    assert.equal(record.status, 'new');
    assert.equal(record.disposition, 'unreviewed');
    assert.equal(record.source, 'unknown');
  });
});

describe('case creation and updates', () => {
  test('createCase produces a normalized record with matching timestamps', () => {
    const record = model.createCase(
      { domain: 'HTTPS://New.Example/path', status: 'reviewing', disposition: 'suspicious', source: 'lookup', tags: ['Phish'], note: '  first note  ' },
      ISO,
    );
    assert.equal(record.domain, 'new.example');
    assert.equal(record.status, 'reviewing');
    assert.equal(record.disposition, 'suspicious');
    assert.equal(record.source, 'lookup');
    assert.deepEqual(record.tags, ['Phish']);
    assert.equal(record.notes.length, 1);
    assert.equal(requiredValue(record.notes[0]).body, 'first note');
    assert.equal(record.createdAt, ISO);
    assert.equal(record.updatedAt, ISO);
    assert.deepEqual(record.evidenceHistory, []);
    assert.deepEqual(record.sightings, []);
  });

  test('createCase rejects an invalid domain', () => {
    assert.throws(() => model.createCase({ domain: '   ' }), /valid domain/i);
  });

  test('updateCase changes fields, appends a note, and bumps updatedAt', () => {
    const { cases } = model.openOrCreateCase([], { domain: 'bad.example' }, ISO);
    const { record } = model.updateCase(cases, requiredValue(cases[0]).id, { status: 'escalated', disposition: 'confirmed_abuse', note: 'escalating' }, LATER);
    assert.equal(record.status, 'escalated');
    assert.equal(record.disposition, 'confirmed_abuse');
    assert.equal(requiredValue(record.notes.at(-1)).body, 'escalating');
    assert.equal(record.updatedAt, LATER);
    assert.equal(record.createdAt, ISO);
  });

  test('updateCase rejects an empty note and a missing case', () => {
    const { cases } = model.openOrCreateCase([], { domain: 'bad.example' }, ISO);
    assert.throws(() => model.updateCase(cases, requiredValue(cases[0]).id, { note: '   ' }), /empty/i);
    assert.throws(() => model.updateCase(cases, 'nope', { status: 'resolved' }), /no longer exists/i);
  });

  test('records a reviewed conclusion with retained evidence and explicit counterevidence in one mutation', () => {
    const opened = model.openOrCreateCase([], { domain: 'conclusion.example' }, ISO);
    const concluded = model.recordCaseConclusion(opened.cases, opened.record.id, {
      disposition: 'confirmed_abuse',
      reviewReasonCode: 'confirmed_malware',
      summary: 'Analyst conclusion: confirmed abuse',
      rationale: 'The retained page observation supports the conclusion while registration context remains contradictory.',
      evidence: [
        {
          stance: 'supports',
          pin: {
            field: 'page.password-field',
            label: 'Password field',
            value: 'Observed',
            source: 'Website probe',
            observedAt: ISO,
            completeness: 'complete',
          },
        },
        {
          stance: 'contradicts',
          pin: {
            field: 'registration.age',
            label: 'Creation date',
            value: '2020-01-01',
            source: 'Registry RDAP',
            observedAt: ISO,
            completeness: 'complete',
          },
        },
        {
          stance: 'unresolved',
          pin: {
            field: 'network.registration',
            label: 'Network registration',
            value: 'Example network',
            source: 'IP RDAP',
            observedAt: ISO,
            completeness: 'partial',
          },
        },
      ],
    }, LATER);

    assert.equal(concluded.record.disposition, 'confirmed_abuse');
    assert.equal(concluded.record.reviewReasonCode, 'confirmed_malware');
    assert.equal(concluded.record.evidencePins.length, 3);
    assert.equal(concluded.record.decisions.length, 1);
    assert.equal(concluded.record.decisions[0]?.evidencePinIds.length, 1);
    assert.equal(concluded.record.assertions.length, 2);
    assert.equal(concluded.record.assertions[0]?.kind, 'contradiction');
    assert.deepEqual(concluded.record.assertions[0]?.evidenceRelations?.map((item) => item.stance), ['contradicts']);
    assert.equal(concluded.record.assertions[1]?.kind, 'unknown');
    assert.equal(concluded.record.assertions[1]?.state, 'open');
    assert.deepEqual(concluded.record.assertions[1]?.evidenceRelations?.map((item) => item.stance), ['unresolved']);
    assert.equal(concluded.record.updatedAt, LATER);
  });

  test('conclusions reference retained pins without copying them and reject missing or duplicate identities', () => {
    const opened = model.openOrCreateCase([], { domain: 'conclusion.example', evidencePin: {
      label: 'Retained observation', value: 'Review this observation.', source: 'Supplied record', observedAt: ISO,
    } }, ISO);
    const pin = requiredValue(opened.record.evidencePins[0]);
    const input = { disposition: 'suspicious', reviewReasonCode: 'other_reviewed', summary: 'A reviewed assessment',
      rationale: 'The selected observation needs corroboration.', evidence: [{ pinId: pin.id, stance: 'supports' as const }] };
    const concluded = model.recordCaseConclusion(opened.cases, opened.record.id, input, LATER);
    assert.deepEqual(concluded.record.evidencePins, [pin]);
    assert.deepEqual(concluded.record.decisions[0]?.evidencePinIds, [pin.id]);
    for (const evidence of [[{ pinId: 'missing', stance: 'supports' as const }], [...input.evidence, ...input.evidence]]) {
      assert.throws(() => model.recordCaseConclusion(opened.cases, opened.record.id, { ...input, evidence }, LATER), /retained|once/iu);
    }
    assert.deepEqual(opened.record.decisions, []);
  });

  test('rejects conclusions without a reviewed reason, rationale-compatible decision, or evidence', () => {
    const opened = model.openOrCreateCase([], { domain: 'invalid-conclusion.example' }, ISO);
    const input = {
      disposition: 'suspicious',
      reviewReasonCode: 'insufficient_evidence',
      summary: 'Analyst conclusion: suspicious',
      rationale: 'Further review is required.',
      evidence: [],
    } as const;
    assert.throws(() => model.recordCaseConclusion(opened.cases, opened.record.id, input, LATER), /at least one observed fact/iu);
    assert.throws(() => model.recordCaseConclusion(opened.cases, opened.record.id, {
      ...input,
      disposition: 'unreviewed',
    }, LATER), /reviewed disposition/iu);
    assert.throws(() => model.recordCaseConclusion(opened.cases, opened.record.id, {
      ...input,
      evidence: [{ stance: 'supports', pin: { label: 'Fact', value: 'Observed' } }],
      reviewReasonCode: 'not-a-reason',
    }, LATER), /reviewed reason/iu);
    assert.throws(() => model.recordCaseConclusion(opened.cases, opened.record.id, {
      ...input,
      evidence: [{ stance: 'unresolved', pin: { label: 'Unknown', value: 'Not established' } }],
    }, LATER), /at least one observed fact that supports/iu);
  });

  test('explicit Brand Profile edits replace exact references and fail closed', () => {
    const opened = model.openOrCreateCase([], { domain: 'association.example' }, ISO);
    const associated = model.updateCase(opened.cases, opened.record.id, {
      brandProfileIds: ['Profile_A', 'profile-b'],
    }, LATER);
    assert.deepEqual(associated.record.brandProfileIds, ['Profile_A', 'profile-b']);
    const replaced = model.updateCase(associated.cases, opened.record.id, {
      brandProfileIds: ['profile-c'],
    }, LATEST);
    assert.deepEqual(replaced.record.brandProfileIds, ['profile-c']);
    assert.throws(() => model.updateCase(replaced.cases, opened.record.id, {
      brandProfileIds: [' profile-c'],
    }), /identifier is invalid/iu);
    assert.throws(() => model.updateCase(replaced.cases, opened.record.id, {
      brandProfileIds: ['profile-c', 'profile-c'],
    }), /must be unique/iu);
    assert.throws(() => model.updateCase(replaced.cases, opened.record.id, {
      brandProfileIds: Array.from({ length: 9 }, (_, index) => `profile-${index}`),
    }), /limited to 8 Brand Profile associations/iu);
  });

  test('requires a deliberate typed closure before resolving a current Case', () => {
    const created = model.createCase({ domain: 'closure.example' }, ISO);
    assert.throws(
      () => model.updateCase([created], created.id, { status: 'resolved' }, LATER),
      /deliberate closure review/iu,
    );
    const closed = model.updateCase([created], created.id, {
      closure: {
        reason: 'risk_accepted',
        summary: 'The analyst explicitly accepted the retained risk for this case.',
        limitations: ['This does not establish safety or remediation.'],
      },
    }, LATER).record;
    assert.equal(closed.status, 'resolved');
    assert.equal(closed.closures.records.length, 1);
    assert.equal(closed.closures.records[0]?.reason, 'risk_accepted');
  });
});

describe('Incident URL context', () => {
  test('separates the exact URL from the hostname used for collection', () => {
    const parsed = model.parseIncidentUrlContext('https://login.example.test/sign-in?token=secret#step');
    assert.deepEqual(parsed, {
      exactUrl: 'https://login.example.test/sign-in?token=secret#step',
      hostname: 'login.example.test',
      registrableDomain: 'example.test',
      originUrl: 'https://login.example.test',
      hasPath: true,
      hasQuery: true,
      hasFragment: true,
    });
    assert.equal(model.parseIncidentUrlContext('https://user:secret@login.example.test/path'), null);
    assert.equal(model.parseIncidentUrlContext('file:///tmp/evidence'), null);
  });

  test('retains exact or origin-only typed context without creating assertions', () => {
    const original = model.createCase({ domain: 'example.test' }, ISO);
    const exact = model.recordCaseInvestigationContext([original], original.id, {
      objective: 'Determine whether the page is impersonating the affected service.',
      incidentUrl: 'https://login.example.test/sign-in?token=secret',
      retainExactUrl: true,
    }, LATER);
    assert.deepEqual(model.caseInvestigationContext(exact.record), {
      objective: 'Determine whether the page is impersonating the affected service.',
      incidentUrl: 'https://login.example.test/sign-in?token=secret',
      urlRetention: 'exact',
      id: exact.record.workflowMetadata?.investigationContext?.id,
      updatedAt: LATER,
    });

    const originOnly = model.recordCaseInvestigationContext(exact.cases, original.id, {
      objective: 'Prepare the reviewed evidence needed for a response decision.',
      incidentUrl: 'https://login.example.test/different?identifier=private',
      retainExactUrl: false,
    }, LATEST);
    assert.equal(originOnly.record.assertions.length, 0);
    assert.deepEqual(model.caseInvestigationContext(originOnly.record), {
      objective: 'Prepare the reviewed evidence needed for a response decision.',
      incidentUrl: 'https://login.example.test',
      urlRetention: 'origin_only',
      id: exact.record.workflowMetadata?.investigationContext?.id,
      updatedAt: LATEST,
    });
    assert.doesNotMatch(JSON.stringify(originOnly.record), /identifier=private/u);
  });

  test('rejects context for a different Case domain', () => {
    const record = model.createCase({ domain: 'example.test' }, ISO);
    assert.throws(() => model.recordCaseInvestigationContext([record], record.id, {
      objective: 'Review the observed page.',
      incidentUrl: 'https://other.invalid/path',
      retainExactUrl: true,
    }, LATER), /must belong to the Case domain example\.test/u);
  });
});

describe('reviewed recheck outcome', () => {
  test('preserves declared and independently detected summary truncation through export', () => {
    const original = model.createCase({ domain: 'example.test' }, ISO);
    for (const summary of [{ comparisonSummary: 'Whole entries; [more changes omitted]', comparisonTruncated: true }, { comparisonSummary: 'x'.repeat(1_001) }]) {
      const result = model.recordCaseRecheckOutcome([original], original.id, {
        state: 'changed', observedAt: LATER, completeness: 'complete', source: 'Analyst review', ...summary,
      }, LATER);
      assert.equal(result.record.evidencePins[0]?.truncated, true);
      assert.ok((result.record.evidencePins[0]?.value.length ?? Infinity) <= 1_000);
      assert.equal(model.buildCaseExport(result.cases, LATER).cases[0]?.evidencePins[0]?.truncated, true);
    }
  });

  test('retains a comparison pin and links the independent outcome atomically', () => {
    const original = model.createCase({ domain: 'example.test' }, ISO);
    const result = model.recordCaseRecheckOutcome([original], original.id, {
      state: 'changed',
      observedAt: LATER,
      completeness: 'complete',
      comparisonSummary: 'MX hosts: old.example.test to new.example.test',
      source: 'Analyst-reviewed Lookup recheck',
      followUpAt: LATEST,
      limitations: ['HTTP content was not compared.'],
      collectionDepth: 'deep',
    }, LATER);
    const pin = result.record.evidencePins[0];
    const review = result.record.observedEffects.reviews[0];
    assert.equal(pin?.field, 'case.recheck_comparison');
    assert.equal(pin?.value, 'MX hosts: old.example.test to new.example.test');
    assert.equal(review?.state, 'changed');
    assert.equal(review?.evidencePinId, pin?.id);
    assert.equal(review?.followUpAt, LATEST);
    assert.deepEqual(review?.limitations, ['HTTP content was not compared.']);
  });

  test('does not retain half a recheck when the outcome is invalid', () => {
    const original = model.createCase({ domain: 'example.test' }, ISO);
    assert.throws(() => model.recordCaseRecheckOutcome([original], original.id, {
      state: 'automatic_safe_verdict',
      observedAt: LATER,
      completeness: 'complete',
      comparisonSummary: 'No comparable material field change was found.',
      source: 'Analyst-reviewed Lookup recheck',
      collectionDepth: 'deep',
    }, LATER), /independent observed-effect review requires/u);
    assert.equal(original.evidencePins.length, 0);
  });
});

describe('additive import retention', () => {
  test('full local notes and observations survive newer imports, including duplicate-material reconciliation', () => {
    const local = requiredValue(model.normalizeCase({
      domain: 'retention.example', id: 'retention-case', createdAt: ISO, updatedAt: ISO,
      notes: Array.from({ length: model.MAX_NOTES_PER_CASE }, (_, i) => ({ id: `local-${i}`, body: `Local note ${i}`, createdAt: ISO })),
      evidenceHistory: Array.from({ length: model.MAX_EVIDENCE_SNAPSHOTS_PER_CASE }, (_, i) => ({ ...deepEvidence({ registrar: `Local registrar ${i}` }), capturedAt: ISO })),
    }, undefined, ISO));
    const exported = model.buildCaseExport([{
      ...local, updatedAt: LATER,
      notes: [...local.notes.slice(0, 1), { id: 'imported-note', body: 'New import', createdAt: LATER }],
      evidenceHistory: model.normalizeEvidenceHistory([
        { ...local.evidenceHistory[0], capturedAt: LATER },
        { ...deepEvidence({ registrar: 'Imported registrar' }), capturedAt: LATER },
      ], { fallback: LATER, caseDomain: local.domain }),
    }], LATER);
    const result = model.mergeCases([local], exported);
    const retained = requiredValue(result.cases[0]);
    assert.deepEqual(retained.notes, local.notes);
    assert.deepEqual(new Set(retained.evidenceHistory.map(item => item.registrar)), new Set(local.evidenceHistory.map(item => item.registrar)));
    const duplicate = retained.evidenceHistory.find(item => item.registrar === local.evidenceHistory[0]?.registrar);
    assert.equal(duplicate?.firstCapturedAt, ISO);
    assert.equal(duplicate?.capturedAt, LATER);
    assert.equal(result.authoredHistoryOmitted, 1);
    assert.equal(result.evidenceHistoryOmitted, 1);
    const again = model.mergeCases(result.cases, exported);
    assert.deepEqual(again.cases, result.cases);
    assert.equal(again.evidenceHistoryOmitted, 1);
    const available = model.mergeCases([{ ...local, notes: local.notes.slice(0, -1), evidenceHistory: local.evidenceHistory.slice(0, -1) }], exported);
    assert.equal(available.cases[0]?.notes.some(note => note.id === 'imported-note'), true);
    assert.equal(available.authoredHistoryOmitted, 0);
    assert.equal(available.cases[0]?.evidenceHistory.length, model.MAX_EVIDENCE_SNAPSHOTS_PER_CASE);
    assert.equal(available.evidenceHistoryOmitted, 0, 'One available slot admits the distinct observation without evicting locals.');
  });

  test('unobserved registration scalars are incomparable rather than removed, including fast captures', () => {
    const before = normalizedSnapshot({ scanDepth: 'fast', registrar: 'Observed registrar', createdDate: ISO, expiryDate: LATEST }, { fallback: ISO });
    for (const field of ['registrar', 'createdDate', 'expiryDate'] as const) {
      const missing = normalizedSnapshot({ ...before, [field]: null, capturedAt: LATER });
      for (const [a, b] of [[before, missing], [missing, before]] as const) {
        assert.equal(model.compareCaseEvidence(a, b).some(change => change.field === field), false);
        assert.ok(model.caseEvidenceIncomparableReasons(a, b).includes('collection-quality'));
      }
    }
    const after = normalizedSnapshot({ ...before, registrar: 'Different registrar', expiryDate: '2027-07-01T00:00:00.000Z', capturedAt: LATER });
    assert.deepEqual(model.compareCaseEvidence(before, after).map(change => change.field), []);
    assert.ok(model.caseEvidenceIncomparableReasons(before, after).includes('collection-quality'));
  });

  test('a new landing origin remains an HTTP change without calling its different page a change to the old page', () => {
    const http = { httpSummaryVersion: 1, httpEvidenceStatus: 'success', httpResponseStatus: 200 };
    const before = normalizedSnapshot(deepEvidence({ ...http, httpFinalOrigin: 'https://first.example', pageTitle: 'Old title', hasPasswordField: true }), { fallback: ISO });
    const after = (origin: string) => normalizedSnapshot(deepEvidence({
      ...http, httpFinalOrigin: origin, pageTitle: 'New title', hasPasswordField: false,
    }), { fallback: LATER });
    const redirected = after('https://second.example');
    assert.deepEqual(model.compareCaseEvidence(before, redirected).map(change => change.field), ['httpFinalOrigin']);
    assert.ok(model.caseEvidenceIncomparableReasons(before, redirected).includes('collection-quality'));
    assert.deepEqual(model.compareCaseEvidence(before, after('https://first.example')).map(change => change.field),
      ['pageTitle', 'hasPasswordField']);
  });
});

describe('current Case Brand Profile references', () => {
  test('round trips current opaque references without case-folding or resolution', () => {
    const opened = model.openOrCreateCase([], {
      domain: 'round-trip-reference.example',
      brandProfileIds: ['Profile_A', 'profile_a'],
    }, ISO);
    const exported = model.buildCaseExport(opened.cases, LATER);
    assert.equal(exported.version, model.CASE_SCHEMA_VERSION);
    assert.deepEqual(exported.cases[0]?.brandProfileIds, ['Profile_A', 'profile_a']);
    const imported = model.mergeCases([], exported);
    assert.deepEqual(imported.cases[0]?.brandProfileIds, ['Profile_A', 'profile_a']);
    assert.equal(imported.brandProfileReferencesOmitted, 0);
  });

  test('applies bounded single-reference intents without replacing unrelated associations', () => {
    const initial = ['profile-a', 'profile-b'];
    assert.deepEqual(model.addCaseBrandProfileId(initial, 'Profile_C'), ['profile-a', 'profile-b', 'Profile_C']);
    assert.deepEqual(model.addCaseBrandProfileId(initial, 'profile-a'), initial);
    assert.deepEqual(model.removeCaseBrandProfileId([...initial, 'Profile_C'], 'profile-b'), ['profile-a', 'Profile_C']);
    assert.throws(() => model.addCaseBrandProfileId(initial, ' profile-c'), /identifier is invalid/iu);
    assert.throws(
      () => model.addCaseBrandProfileId(Array.from({ length: 8 }, (_, index) => `profile-${index}`), 'profile-extra'),
      /limited to 8 Brand Profile associations/iu,
    );
  });

  test('unions imports existing-first, reports bounded omissions, and never clears by absence', () => {
    const local = model.openOrCreateCase([], {
      domain: 'union-reference.example',
      brandProfileIds: Array.from({ length: 7 }, (_, index) => `local-${index}`),
    }, ISO).cases;
    const merged = model.mergeCases(local, caseExport([{
      domain: 'union-reference.example',
      brandProfileIds: ['imported-first', 'imported-second'],
      updatedAt: LATER,
    }]));
    assert.deepEqual(merged.cases[0]?.brandProfileIds, [
      'local-0', 'local-1', 'local-2', 'local-3', 'local-4', 'local-5', 'local-6', 'imported-first',
    ]);
    assert.equal(merged.brandProfileReferencesOmitted, 1);

    const absent = model.mergeCases(merged.cases, caseExport([{
      domain: 'union-reference.example',
      updatedAt: LATEST,
    }]));
    assert.deepEqual(absent.cases[0]?.brandProfileIds, merged.cases[0]?.brandProfileIds);

    const overBound = model.mergeCases([], caseExport([{
      domain: 'bounded-reference.example',
      brandProfileIds: Array.from({ length: 40 }, (_, index) => `profile-${index}`),
    }]));
    assert.deepEqual(overBound.cases[0]?.brandProfileIds, Array.from({ length: 8 }, (_, index) => `profile-${index}`));
    assert.equal(overBound.brandProfileReferencesOmitted, 32);
  });
});

describe('bounded authored-history imports', () => {
  test('conflicting immutable IDs cannot redirect decisions or reviews to other retained evidence', () => {
    const pin = { id: 'pin-one', label: 'Registrar', source: 'Registry RDAP', value: 'Original', createdAt: ISO, observedAt: ISO };
    const sighting = { id: 'sighting-one', state: 'analyst_confirmed', source: 'Local observer', observedAt: ISO, createdAt: ISO };
    const decision = { id: 'decision-one', summary: 'Review the registrar', rationale: 'Check the selected source.',
      confidence: 'unknown', confidenceBasis: '', evidencePinIds: [pin.id], createdAt: LATER };
    const review = { id: 'review-one', state: 'still_observed', source: 'Reviewed capture', sourceClass: 'analyst',
      completeness: 'complete', observedAt: LATER, createdAt: LATER, sightingId: sighting.id };
    const source = { domain: 'incident.example', id: 'incident-one', createdAt: ISO, updatedAt: ISO,
      evidencePins: [pin], sightings: [sighting] };
    const local = model.normalizeCaseStore([source]).cases;
    const before = structuredClone(local);
    const incoming = { ...source, decisions: [decision], observedEffects: { reviews: [review] } };
    const accepted = model.prepareCaseImport(local, caseExport([incoming]));
    assert.deepEqual(accepted.cases[0]?.decisions[0]?.evidencePinIds, [pin.id]);
    assert.equal(accepted.cases[0]?.observedEffects.reviews[0]?.sightingId, sighting.id);
    assert.deepEqual(model.prepareCaseImport(accepted.cases, caseExport([incoming])).changes, []);
    for (const patch of [{ evidencePins: [{ ...pin, value: 'Other registrar' }] },
      { evidencePins: [{ ...pin, source: 'Other source' }] }, { sightings: [{ ...sighting, source: 'Other observer' }] }]) {
      assert.throws(() => model.prepareCaseImport(local, caseExport([{ ...incoming, ...patch }])), /different retained/u);
    }
    assert.throws(() => model.mergeCases(accepted.cases, caseExport([{ ...incoming,
      decisions: [{ ...decision, summary: 'Changed decision' }] }])), /different retained decisions/u);
    for (const reverse of [true, false]) {
      const order = <T,>(a: T, b: T) => reverse ? [b, a] : [a, b];
      for (const patch of [{ evidencePins: order(pin, { ...pin, observedAt: LATER }) },
        { sightings: order(sighting, { ...sighting, source: 'Other observer' }) },
        { decisions: order(decision, { ...decision, summary: 'Changed decision' }) }]) {
        assert.throws(() => model.mergeCases([], caseExport([{ ...incoming, ...patch }])), /Conflicting records/u);
      }
    }
    const repeated = model.mergeCases([], caseExport([{ ...incoming, evidencePins: [pin, pin] }]));
    assert.equal(repeated.cases[0]?.evidencePins.length, 1);
    assert.deepEqual(local, before);
  });

  test('preserves full local evidence history and reports an omitted imported record', () => {
    const opened = model.openOrCreateCase([], { domain: 'bounded-history.example' }, ISO);
    let cases = opened.cases;
    for (let index = 0; index < MAX_CASE_EVIDENCE_PINS; index += 1) {
      cases = model.updateCase(cases, opened.record.id, {
        evidencePin: { label: `Local evidence ${index}`, value: `Observed value ${index}` },
      }, new Date(Date.parse(ISO) + index * 1_000).toISOString()).cases;
    }
    const retainedIds = cases[0]?.evidencePins.map((item) => item.id) ?? [];
    const merged = model.mergeCases(cases, {
      version: 14,
      cases: [{
        domain: 'bounded-history.example',
        evidencePins: [{
          id: 'imported-extra-pin',
          label: 'Imported extra evidence',
          value: 'Must not evict local evidence',
          createdAt: LATEST,
        }],
        createdAt: ISO,
        updatedAt: LATEST,
      }],
    });

    assert.deepEqual(merged.cases[0]?.evidencePins.map((item) => item.id), retainedIds);
    assert.equal(merged.authoredHistoryOmitted, 1);
    const linked = caseExport([{ id: opened.record.id, domain: opened.record.domain, updatedAt: LATEST,
      evidencePins: [{ id: 'extra', label: 'Extra', value: 'New observation', createdAt: LATEST }],
      decisions: [{ id: 'decision', summary: 'Check', rationale: 'Check the extra pin.', confidence: 'unknown',
        confidenceBasis: '', createdAt: LATEST, evidencePinIds: ['extra'] }],
      sightings: [{ id: 'sighting', state: 'analyst_confirmed', source: 'Observer', createdAt: LATEST, evidencePinId: 'extra' }],
    }]);
    const first = model.mergeCases(cases, linked);
    assert.equal(first.authoredHistoryOmitted, 1);
    assert.deepEqual(first.cases[0]?.decisions[0]?.evidencePinIds, []);
    assert.equal(first.cases[0]?.sightings[0]?.evidencePinId, null);
    assert.deepEqual(model.mergeCases(first.cases, linked).cases, first.cases);
  });

  test('replays an import unchanged at and past each linked record limit', () => {
    const at = (index: number) => new Date(Date.parse(ISO) + index * 1_000).toISOString();
    const list = <T,>(count: number, item: (index: number) => T) => Array.from({ length: count }, (_, index) => item(index));
    const domain = 'replay.example';
    const review = { id: 'review', state: 'changed', observedAt: LATER, sourceClass: 'analyst', source: 'Later page review',
      completeness: 'complete', limitations: ['One vantage point.'], evidencePinId: 'extra-pin', sightingId: 'extra-sighting', createdAt: LATER };
    const closure = { id: 'closure', reason: 'duplicate', summary: 'Tracked in another Case.', observedEffectReviewId: 'review',
      actionId: 'extra-action', limitations: ['Reviewed once.'], createdAt: LATEST };
    const incoming = (changes: { review?: object; closure?: object } = {}) => caseExport([{ id: 'replayed', domain, updatedAt: LATEST,
      evidencePins: [{ id: 'extra-pin', label: 'Extra', value: 'New observation', createdAt: LATER }],
      sightings: [{ id: 'extra-sighting', state: 'analyst_confirmed', source: 'Observer', createdAt: LATER }],
      actions: [{ id: 'extra-action', recipient: 'review-desk', routeObservedAt: null, routeReviewAfter: null, createdAt: LATER }],
      observedEffects: { reviews: [{ ...review, ...changes.review }] }, closures: { records: [{ ...closure, ...changes.closure }] } }]);
    const local = (free: { pins: number; sightings: number; actions: number }) => model.mergeCases([], caseExport([{ id: 'replayed', domain, createdAt: ISO, updatedAt: LATER,
      evidencePins: list(MAX_CASE_EVIDENCE_PINS - free.pins, (index) => ({ id: `pin-${index}`, label: `Local ${index}`, value: `Value ${index}`, createdAt: at(index) })),
      sightings: list(MAX_CASE_SIGHTINGS - free.sightings, (index) => ({ id: `sighting-${index}`, state: 'analyst_confirmed', source: `Observer ${index}`, createdAt: at(index) })),
      actions: list(MAX_CASE_ACTIONS - free.actions, (index) => ({ id: `action-${index}`, recipient: `desk-${index}`, routeObservedAt: null, routeReviewAfter: null, createdAt: at(index) })) }])).cases;

    for (const free of [
      { pins: 1, sightings: 1, actions: 1 }, { pins: 0, sightings: 1, actions: 1 }, { pins: 1, sightings: 0, actions: 1 },
      { pins: 1, sightings: 1, actions: 0 }, { pins: 0, sightings: 0, actions: 0 },
    ]) {
      const first = model.mergeCases(local(free), incoming());
      const record = requiredValue(first.cases[0]);
      const [retained, closed] = [requiredValue(record.observedEffects.reviews[0]), requiredValue(record.closures.records[0])];
      assert.equal(first.authoredHistoryOmitted, 3 - free.pins - free.sightings - free.actions);
      assert.equal(retained.evidencePinId, free.pins ? 'extra-pin' : null);
      assert.equal(retained.sightingId, free.sightings ? 'extra-sighting' : null);
      assert.equal(closed.actionId, free.actions ? 'extra-action' : null);
      assert.equal(closed.observedEffectReviewId, 'review');
      for (let cases = first.cases, pass = 0; pass < 2; pass += 1) {
        const replay = model.mergeCases(cases, incoming());
        assert.deepEqual(replay.cases, first.cases, JSON.stringify(free));
        assert.equal(replay.authoredHistoryOmitted, first.authoredHistoryOmitted);
        cases = replay.cases;
      }

      // Any other difference under the same identifier is still a conflict.
      for (const changes of [
        { review: { state: 'still_observed' } }, { review: { source: 'Another review' } }, { review: { evidencePinId: null } }, { review: { sightingId: null } },
        { closure: { summary: 'A different decision.' } }, { closure: { reason: 'false_positive' } }, { closure: { actionId: null } }, { closure: { observedEffectReviewId: null } },
      ]) {
        assert.throws(() => model.mergeCases(first.cases, incoming(changes)), /conflicts with a local review or closure/u, JSON.stringify([free, changes]));
      }
    }

    // Space made later admits the evidence, and leaves the review as it was first retained.
    const [full] = model.mergeCases(local({ pins: 0, sightings: 1, actions: 1 }), incoming()).cases;
    const roomier = [{ ...requiredValue(full), evidencePins: requiredValue(full).evidencePins.slice(1) }];
    const after = requiredValue(model.mergeCases(roomier, incoming()).cases[0]);
    assert.ok(after.evidencePins.some((pin) => pin.id === 'extra-pin'));
    assert.deepEqual(after.observedEffects.reviews, requiredValue(full).observedEffects.reviews);
  });
});

describe('named investigation branches', () => {
  test('retains bounded reference-only branches and supports explicit resolution', () => {
    const opened = model.openOrCreateCase([], { domain: 'branch.example' }, ISO);
    const pinned = model.updateCase(opened.cases, opened.record.id, {
      evidencePin: { label: 'Observed route', value: '192.0.2.10', source: 'reviewed evidence' },
    }, LATER);
    const pin = requiredValue(pinned.record.evidencePins[0]);
    const branched = model.updateCase(pinned.cases, opened.record.id, {
      branch: { name: 'Shared infrastructure explanation', evidencePinIds: [pin.id, 'missing'] },
    }, LATEST);
    const branch = requiredValue(branched.record.branches?.[0]);
    assert.equal(branch.name, 'Shared infrastructure explanation');
    assert.deepEqual(branch.evidencePinIds, [pin.id]);
    assert.equal(branch.state, 'active');
    const resolved = model.updateCase(branched.cases, opened.record.id, {
      branchUpdate: { id: branch.id, state: 'resolved' },
    }, NOW);
    assert.equal(resolved.record.branches?.[0]?.state, 'resolved');
    assert.equal(resolved.record.branches?.[0]?.updatedAt, NOW);
  });

  test('rejects empty, dangling, and over-capacity branches', () => {
    const opened = model.openOrCreateCase([], { domain: 'branch-limits.example' }, ISO);
    assert.throws(() => model.updateCase(opened.cases, opened.record.id, {
      branch: { name: 'No valid references', evidencePinIds: ['missing'] },
    }, LATER), /at least one valid case reference/iu);
    const pinned = model.updateCase(opened.cases, opened.record.id, {
      evidencePin: { label: 'Observed route', value: '192.0.2.20', source: 'reviewed evidence' },
    }, LATER);
    let cases = pinned.cases;
    const pinId = requiredValue(pinned.record.evidencePins[0]).id;
    for (let index = 0; index < model.MAX_CASE_INVESTIGATION_BRANCHES; index += 1) {
      cases = model.updateCase(cases, opened.record.id, {
        branch: { name: `Branch ${index}`, evidencePinIds: [pinId] },
      }, LATEST).cases;
    }
    assert.throws(() => model.updateCase(cases, opened.record.id, {
      branch: { name: 'One too many', evidencePinIds: [pinId] },
    }, NOW), /limited to 8 investigation branches/iu);
  });

  test('retains valid current certificate-event metadata without accepting mismatched digests', () => {
    const certificateObservation = {
      eventId: 'b'.repeat(64),
      logId: 'fixture-log',
      certificateSha256: 'a'.repeat(64),
      issuer: 'Fixture issuer',
      notAfter: '2026-12-01T00:00:00.000Z',
      dnsNameCount: 3,
      namesComplete: true,
    };
    const makeCase = (metadata: unknown) => ({
      domain: 'certificate-event.example',
      evidencePins: [{
        id: 'pin-event',
        label: 'Certificate event',
        value: 'a'.repeat(64),
        field: 'certificateSha256',
        category: 'certificate',
        source: 'import',
        sourceSchema: { collection: 'external_observations', schema: 'whoisleuth.certificate-observation-rows', version: 1 },
        certificateObservation: metadata,
        createdAt: ISO,
      }],
      createdAt: ISO,
      updatedAt: ISO,
    });
    const retained = model.mergeCases([], caseExport([makeCase(certificateObservation)]));
    assert.deepEqual(retained.cases[0]?.evidencePins[0]?.certificateObservation, certificateObservation);
    const mismatched = model.mergeCases([], caseExport([makeCase({
      ...certificateObservation,
      certificateSha256: 'c'.repeat(64),
    })]));
    assert.equal(mismatched.cases[0]?.evidencePins[0]?.certificateObservation, null);
  });
});

describe('duplicate-domain handling', () => {
  test('openOrCreateCase opens the existing case instead of duplicating', () => {
    const first = model.openOrCreateCase([], { domain: 'dup.example' }, ISO);
    assert.equal(first.created, true);
    const second = model.openOrCreateCase(first.cases, { domain: 'DUP.example.' }, LATER);
    assert.equal(second.created, false);
    assert.equal(second.cases.length, 1);
    assert.equal(second.record.id, first.record.id);
  });

  test('normalizeCaseStore keeps a single case per domain, most recent wins', () => {
    const store = model.normalizeCaseStore([
      { domain: 'dup.example', status: 'new', updatedAt: ISO },
      { domain: 'DUP.example', status: 'monitoring', updatedAt: LATER },
    ]);
    assert.equal(store.cases.length, 1);
    assert.equal(requiredValue(store.cases[0]).status, 'monitoring');
  });
});

describe('case ids are unique, stable, and safe', () => {
  test('repairs unsafe ids into the safe format', () => {
    const store = model.normalizeCaseStore([
      { domain: 'a.example', id: 'has spaces and !@#', updatedAt: ISO },
      { domain: 'b.example', id: '', updatedAt: ISO },
      { domain: 'c.example', id: 'x'.repeat(200), updatedAt: ISO },
    ]);
    for (const record of store.cases) assert.match(record.id, SAFE);
  });

  test('gives two different domains distinct ids even when the import reused one', () => {
    const store = model.normalizeCaseStore([
      { domain: 'a.example', id: 'dup', updatedAt: ISO },
      { domain: 'b.example', id: 'dup', updatedAt: ISO },
    ]);
    assert.equal(store.cases.length, 2);
    assert.notEqual(requiredValue(store.cases[0]).id, requiredValue(store.cases[1]).id);
    assert.equal(new Set(store.cases.map((c) => c.id)).size, 2);
  });

  test('produces the same repaired ids across repeated normalization', () => {
    const raw = [
      { domain: 'a.example', id: 'dup', updatedAt: ISO },
      { domain: 'b.example', id: 'dup', updatedAt: LATER },
      { domain: 'c.example', id: 'bad id!', updatedAt: ISO },
    ];
    const first = model.normalizeCaseStore(raw).cases;
    const second = model.normalizeCaseStore(first).cases;
    const third = model.normalizeCaseStore(second).cases;
    const ids = (cases: model.CaseRecord[]) => cases.map((c) => `${c.domain}:${c.id}`).sort();
    assert.deepEqual(ids(second), ids(first));
    assert.deepEqual(ids(third), ids(first));
  });

  test('editing and deleting target the intended repaired record', () => {
    const cases = model.normalizeCaseStore([
      { domain: 'a.example', id: 'dup', status: 'new', updatedAt: ISO },
      { domain: 'b.example', id: 'dup', status: 'new', updatedAt: ISO },
    ]).cases;
    const target = requiredValue(cases.find((c) => c.domain === 'b.example'));
    const other = requiredValue(cases.find((c) => c.domain === 'a.example'));
    const updated = model.updateCase(cases, target.id, { status: 'escalated' }, LATER).cases;
    assert.equal(requiredValue(updated.find((c) => c.domain === 'b.example')).status, 'escalated');
    assert.equal(requiredValue(updated.find((c) => c.domain === 'a.example')).status, 'new');

    const afterDelete = updated.filter((c) => c.id !== other.id);
    assert.equal(afterDelete.length, 1);
    assert.equal(requiredValue(afterDelete[0]).domain, 'b.example');
  });
});

describe('imports cannot reset local analyst decisions', () => {
  function localCase() {
    return model.normalizeCaseStore([
      {
        domain: 'shared.example',
        id: 'local-1',
        status: 'escalated',
        disposition: 'confirmed_abuse',
        source: 'bulk',
        evidenceHistory: [{ ...deepEvidence({ riskScore: 90 }), capturedAt: LATER }],
        tags: ['local'],
        notes: [{ id: 'ln', body: 'local note', createdAt: LATER }],
        createdAt: ISO,
        updatedAt: LATER,
      },
    ]).cases;
  }

  test('a minimal import (domain only) cannot reset status, disposition, source, or evidence', () => {
    const result = model.mergeCases(localCase(), caseExport([{ domain: 'shared.example' }]));
    const merged = requiredValue(result.cases[0]);
    assert.equal(merged.status, 'escalated');
    assert.equal(merged.disposition, 'confirmed_abuse');
    assert.equal(merged.source, 'bulk');
    assert.equal(requiredValue(model.latestCaseEvidence(merged)).availability, 'registered');
    assert.equal(merged.evidenceHistory.length, 1);
    assert.equal(result.updated, 1);
  });

  test('a malformed import with junk scalars and no updatedAt cannot reset local fields', () => {
    const result = model.mergeCases(localCase(), caseExport([
      { domain: 'shared.example', status: 'ARCHIVED', disposition: 'nope', source: 'satellite', evidence: 'garbage' },
    ]));
    const merged = requiredValue(result.cases[0]);
    assert.equal(merged.status, 'escalated');
    assert.equal(merged.disposition, 'confirmed_abuse');
    assert.equal(merged.source, 'bulk');
    assert.equal(requiredValue(model.latestCaseEvidence(merged)).availability, 'registered');
    assert.equal(merged.evidenceHistory.length, 1);
  });

  test('a partial import that is newer but omits a field cannot blank that field', () => {
    const result = model.mergeCases(localCase(), caseExport([
      { domain: 'shared.example', disposition: 'false_positive', updatedAt: '2026-07-01T00:00:00.000Z' },
    ]));
    const merged = requiredValue(result.cases[0]);
    assert.equal(merged.status, 'escalated'); // omitted -> unchanged
    assert.equal(merged.disposition, 'false_positive'); // present + newer -> wins
  });

  test('a valid newer exported record still wins per field', () => {
    const result = model.mergeCases(localCase(), caseExport([
      { domain: 'shared.example', status: 'monitoring', disposition: 'closed_no_action', source: 'monitor', updatedAt: '2026-07-01T00:00:00.000Z' },
    ]));
    const merged = requiredValue(result.cases[0]);
    assert.equal(merged.status, 'monitoring');
    assert.equal(merged.disposition, 'closed_no_action');
    assert.equal(merged.source, 'monitor');
  });

  test('an older valid record does not win', () => {
    const result = model.mergeCases(localCase(), caseExport([
      { domain: 'shared.example', status: 'new', disposition: 'unreviewed', source: 'lookup', updatedAt: ISO },
    ]));
    const merged = requiredValue(result.cases[0]);
    assert.equal(merged.status, 'escalated');
    assert.equal(merged.disposition, 'confirmed_abuse');
    assert.equal(merged.source, 'bulk');
  });

  test('tags and notes still merge additively regardless of timestamp', () => {
    const result = model.mergeCases(localCase(), caseExport([
      { domain: 'shared.example', tags: ['imported'], notes: [{ id: 'imp', body: 'imported note', createdAt: ISO }], updatedAt: ISO },
    ]));
    const merged = requiredValue(result.cases[0]);
    assert.deepEqual(new Set(merged.tags), new Set(['local', 'imported']));
    assert.equal(merged.notes.length, 2);
  });
});

describe('note and tag limits', () => {
  test('tags are deduped case-insensitively, length-capped, and count-bounded', () => {
    const tags = Array.from({ length: 40 }, (_, i) => `tag-${i}`);
    const record = requiredValue(model.normalizeCase({ domain: 'bad.example', tags: [...tags, 'TAG-0', 'x'.repeat(80)] }, undefined, ISO));
    assert.equal(record.tags.length, model.MAX_TAGS_PER_CASE);
    assert.equal(record.tags.filter((t) => t.toLowerCase() === 'tag-0').length, 1);
    assert.ok(record.tags.every((t) => t.length <= model.MAX_TAG_LENGTH));
  });

  test('note bodies are trimmed and length-capped', () => {
    const record = model.createCase({ domain: 'bad.example', note: 'a'.repeat(5000) }, ISO);
    assert.equal(requiredValue(record.notes[0]).body.length, model.MAX_NOTE_LENGTH);
  });

  test('updateCase refuses to exceed the per-case note bound', () => {
    let cases = model.openOrCreateCase([], { domain: 'bad.example' }, ISO).cases;
    for (let i = 0; i < model.MAX_NOTES_PER_CASE; i++) {
      cases = model.updateCase(cases, requiredValue(cases[0]).id, { note: `note ${i}` }, ISO).cases;
    }
    assert.throws(() => model.updateCase(cases, requiredValue(cases[0]).id, { note: 'one too many' }, ISO), /limited to/i);
  });

  test('store is bounded to MAX_CASES', () => {
    const many = Array.from({ length: model.MAX_CASES + 25 }, (_, i) => ({ domain: `case-${i}.example`, updatedAt: ISO }));
    const store = model.normalizeCaseStore(many);
    assert.equal(store.cases.length, model.MAX_CASES);
  });

  test('openOrCreateCase refuses to grow past MAX_CASES', () => {
    const full = model.normalizeCaseStore(
      Array.from({ length: model.MAX_CASES }, (_, i) => ({ domain: `case-${i}.example`, updatedAt: ISO })),
    ).cases;
    assert.throws(() => model.openOrCreateCase(full, { domain: 'overflow.example' }, ISO), /limited to/i);
  });
});

describe('snapshot normalization', () => {
  test('bounds scalars, arrays, and factor families', () => {
    const snap = normalizedSnapshot(
      {
        availability: 'registered',
        registrar: 'r'.repeat(500),
        pageTitle: 't'.repeat(500),
        websiteProbeDetail: 'd'.repeat(500),
        nameservers: Array.from({ length: 30 }, (_, i) => `ns${i}.example`),
        mutationTypes: Array.from({ length: 40 }, (_, i) => `mut-${i}`),
        riskFactors: Array.from({ length: 40 }, (_, i) => ({ label: `f${i}`, points: i })),
        opportunityFactors: Array.from({ length: 40 }, (_, i) => ({ label: `o${i}`, delta: -i })),
      },
      { fallback: ISO },
    );
    assert.ok(requiredValue(snap.registrar).length <= model.MAX_EVIDENCE_STRING_LENGTH);
    assert.ok(requiredValue(snap.pageTitle).length <= model.MAX_EVIDENCE_TITLE_LENGTH);
    assert.ok(requiredValue(snap.websiteProbeDetail).length <= model.MAX_EVIDENCE_DETAIL_LENGTH);
    assert.equal(snap.nameservers.length, model.MAX_EVIDENCE_NAMESERVERS);
    assert.equal(snap.mutationTypes.length, model.MAX_EVIDENCE_MUTATIONS);
    assert.equal(snap.riskFactors.length, model.MAX_EVIDENCE_FACTORS);
    assert.equal(snap.opportunityFactors.length, model.MAX_EVIDENCE_FACTORS);
    // The scoring module's `delta` is accepted and stored as `points`.
    assert.equal(requiredValue(snap.opportunityFactors[0]).points, 0);
  });

  test('withholds a score outside 0 to 100 with its model, and keeps the limits themselves', () => {
    const scores = (riskScore: unknown, opportunityScore: unknown) => {
      const snap = normalizedSnapshot({ availability: 'registered', riskScore, riskModelVersion: 1, opportunityScore, opportunityModelVersion: 1,
        riskFactors: [{ label: 'A', points: 40 }], opportunityFactors: [{ label: 'B', points: 10 }] }, { fallback: ISO });
      assert.deepEqual([snap.riskFactors.length, snap.opportunityFactors.length], [1, 1]);
      return [snap.riskScore, snap.riskModelVersion, snap.opportunityScore, snap.opportunityModelVersion];
    };
    assert.deepEqual(scores(5000, 250.7), [null, null, null, null]);
    assert.deepEqual(scores(-20, 0), [null, null, 0, 1]);
    assert.deepEqual(scores(100, -0.1), [100, 1, null, null]);
  });

  test('retains only a bounded risk model version attached to risk evidence', () => {
    const current = normalizedSnapshot({ availability: 'registered', riskModelVersion: 1, riskScore: 42 }, { fallback: ISO });
    assert.equal(current.riskModelVersion, 1);
    const malformed = normalizedSnapshot({ availability: 'registered', riskModelVersion: '1', riskScore: 42 }, { fallback: ISO });
    assert.equal(malformed.riskModelVersion, null);
    const orphaned = normalizedSnapshot({ availability: 'registered', riskModelVersion: 1 }, { fallback: ISO });
    assert.equal(orphaned.riskModelVersion, null);
  });

  test('retains only a bounded Opportunity model version attached to Opportunity evidence', () => {
    const current = normalizedSnapshot({ availability: 'registered', opportunityModelVersion: 2, opportunityScore: 42 }, { fallback: ISO });
    assert.equal(current.opportunityModelVersion, 2);
    const malformed = normalizedSnapshot({ availability: 'registered', opportunityModelVersion: '2', opportunityScore: 42 }, { fallback: ISO });
    assert.equal(malformed.opportunityModelVersion, null);
    const orphaned = normalizedSnapshot({ availability: 'registered', opportunityModelVersion: 2 }, { fallback: ISO });
    assert.equal(orphaned.opportunityModelVersion, null);
  });

  test('preserves null vs false for booleans', () => {
    const snap = normalizedSnapshot({ availability: 'registered', hasMx: false, hasSpf: true }, { fallback: ISO });
    assert.equal(snap.hasMx, false); // an observed "no MX", not missing data
    assert.equal(snap.hasSpf, true);
    assert.equal(snap.hasDmarc, null); // absent -> null, never coerced to false
  });

  test('retains only the bounded compact HTTP summary in deep evidence', () => {
    const snap = normalizedSnapshot({
      scanDepth: 'deep',
      availability: 'registered',
      httpSummaryVersion: 1,
      httpEvidenceStatus: 'success',
      httpFinalOrigin: 'https://login.example.test/private/path?token=secret',
      httpResponseStatus: 200,
      httpTransportSecurity: 'https',
      httpRedirectCount: 2,
      httpCrossOriginRedirect: true,
      httpHttpsDowngrade: false,
      httpContentType: 'text/html; charset=utf-8',
      httpSecurityHeaders: ['hsts', 'hsts', 'unknown', 'frame-protection'],
      redirects: [{ from: 'https://example.test', to: 'https://login.example.test' }],
      rawHeaders: { server: 'secret' },
    }, { fallback: ISO });

    assert.equal(snap.httpFinalOrigin, 'https://login.example.test');
    assert.equal(snap.httpResponseStatus, 200);
    assert.equal(snap.httpRedirectCount, 2);
    assert.equal(snap.httpCrossOriginRedirect, true);
    assert.deepEqual(snap.httpSecurityHeaders, ['frame-protection', 'hsts']);
    assert.equal('redirects' in snap, false);
    assert.equal('rawHeaders' in snap, false);
    assert.equal(JSON.stringify(snap).includes('secret'), false);
  });

  test('fast evidence cannot retain compact HTTP fields as observed values', () => {
    const snap = normalizedSnapshot({
      scanDepth: 'fast', availability: 'registered', httpSummaryVersion: 1, httpEvidenceStatus: 'success', httpResponseStatus: 200,
    }, { fallback: ISO });
    assert.equal(snap.httpEvidenceStatus, null);
    assert.equal(snap.httpResponseStatus, null);
    assert.equal(snap.httpSecurityHeaders, null);
  });

  test('normalizes nameservers case-insensitively, strips terminal dots, dedups, and sorts', () => {
    const snap = normalizedSnapshot({ nameservers: ['B.NS.example.', 'a.ns.example', 'A.NS.example', 'a.ns.example.'] }, { fallback: ISO });
    assert.deepEqual(snap.nameservers, ['a.ns.example', 'b.ns.example']);
  });

  test('drops a snapshot that carries no material evidence', () => {
    assert.equal(model.normalizeSnapshot({}, { fallback: ISO }), null);
    assert.equal(model.normalizeSnapshot({ availability: 'unknown' }, { fallback: ISO }), null);
    assert.equal(model.normalizeSnapshot({ confidence: 'high' }, { fallback: ISO }), null);
    assert.notEqual(model.normalizeSnapshot({ availability: 'registered' }, { fallback: ISO }), null);
    // Material, but no placeable time and no fallback -> skipped.
    assert.equal(model.normalizeSnapshot({ availability: 'registered' }, {}), null);
  });

  test('discards unknown properties', () => {
    const snap = normalizedSnapshot({ availability: 'registered', rawWhois: 'x'.repeat(9999), cookies: 'y', foo: 1 }, { fallback: ISO });
    assert.equal('rawWhois' in snap, false);
    assert.equal('cookies' in snap, false);
    assert.equal('foo' in snap, false);
  });

  test('produces stable, DOM-safe ids and fingerprints', () => {
    const a = normalizedSnapshot(deepEvidence(), { fallback: ISO });
    const b = normalizedSnapshot(deepEvidence(), { fallback: LATER, source: 'bulk' });
    assert.equal(a.fingerprint, b.fingerprint); // identity ignores time and source
    assert.equal(a.id, b.id);
    assert.match(a.id, SAFE);
  });

  test('validates scanDepth as a machine enum and defaults to unknown', () => {
    assert.equal(normalizedSnapshot({ availability: 'registered', scanDepth: 'deep' }, { fallback: ISO }).scanDepth, 'deep');
    assert.equal(normalizedSnapshot({ availability: 'registered', scanDepth: 'fast' }, { fallback: ISO }).scanDepth, 'fast');
    assert.equal(normalizedSnapshot({ availability: 'registered', scanDepth: 'turbo' }, { fallback: ISO }).scanDepth, 'unknown');
    assert.equal(normalizedSnapshot({ availability: 'registered' }, { fallback: ISO }).scanDepth, 'unknown');
  });

  test('a fast capture stores unevaluated deep signals as null, not false', () => {
    // A profile default of `false` for a fast scan is unevaluated, not observed.
    const fast = normalizedSnapshot(
      { scanDepth: 'fast', availability: 'registered', riskScore: 20, faviconMatch: false, hasMx: false, hasPasswordField: false },
      { fallback: ISO },
    );
    assert.equal(fast.faviconMatch, null);
    assert.equal(fast.hasMx, null);
    assert.equal(fast.hasPasswordField, null);
    assert.equal(fast.riskScore, 20); // a fast risk score is still kept
    // An unknown-depth capture is trusted: an observed false stays false.
    const unknown = normalizedSnapshot({ availability: 'registered', hasMx: false }, { fallback: ISO });
    assert.equal(unknown.hasMx, false);
  });

  test('captures of different depth are not confused (distinct fingerprints)', () => {
    const fast = normalizedSnapshot({ scanDepth: 'fast', availability: 'registered' }, { fallback: ISO });
    const deep = normalizedSnapshot({ scanDepth: 'deep', availability: 'registered' }, { fallback: ISO });
    assert.notEqual(fast.fingerprint, deep.fingerprint);
  });

  test('factor pairs are deduplicated and sorted so input order cannot shift the fingerprint', () => {
    const a = normalizedSnapshot({ availability: 'registered', riskFactors: [{ label: 'A', points: 40 }, { label: 'B', points: 30 }, { label: 'A', points: 40 }] }, { fallback: ISO });
    const b = normalizedSnapshot({ availability: 'registered', riskFactors: [{ label: 'B', points: 30 }, { label: 'A', points: 40 }] }, { fallback: ISO });
    assert.deepEqual(a.riskFactors, [{ label: 'A', points: 40 }, { label: 'B', points: 30 }]); // deduped + sorted (points desc)
    assert.equal(a.fingerprint, b.fingerprint); // order-independent
  });
});

describe('snapshot deduplication and timeline advance', () => {
  test('re-capturing identical evidence does not append a new entry', () => {
    let cases = model.openOrCreateCase([], { domain: 'dedup.example', source: 'lookup', evidence: deepEvidence() }, ISO).cases;
    cases = model.updateCase(cases, requiredValue(cases[0]).id, { evidence: deepEvidence() }, LATER).cases;
    assert.equal(requiredValue(cases[0]).evidenceHistory.length, 1);
  });

  test('a later identical capture advances capturedAt but keeps firstCapturedAt', () => {
    let cases = model.openOrCreateCase([], { domain: 'dedup.example', source: 'lookup', evidence: deepEvidence() }, ISO).cases;
    cases = model.updateCase(cases, requiredValue(cases[0]).id, { evidence: deepEvidence() }, LATER).cases;
    const snap = requiredValue(requiredValue(cases[0]).evidenceHistory[0]);
    assert.equal(snap.firstCapturedAt, ISO);
    assert.equal(snap.capturedAt, LATER);
  });

  test('registrar identity keeps distinct scripts and recognises earlier snapshot IDs', () => {
    const first = { registrar: '示例甲 Ltd', capturedAt: '2026-01-01T00:00:00Z' };
    const second = { registrar: '示例乙 Ltd', capturedAt: '2026-01-02T00:00:00Z' };
    const history = model.normalizeEvidenceHistory([first, second]);
    assert.deepEqual(history.map(row => row.registrar), [first.registrar, second.registrar]);
    assert.notEqual(history[0]?.fingerprint, history[1]?.fingerprint);
    // Previously written with the ASCII-only key "ltd".
    const legacy = { ...history[0], fingerprint: '16v4dvo', id: 'ev-16v4dvo' };
    assert.deepEqual(model.normalizeEvidenceHistory([legacy, second]), [legacy, history[1]]);
    assert.deepEqual(model.normalizeEvidenceHistory([first, { ...first, registrar: '示例甲 LTD.' }]), [history[0]]);
  });

  test('an older identical observation cannot move capturedAt backwards', () => {
    const history = model.normalizeEvidenceHistory(
      [
        { ...deepEvidence(), capturedAt: LATER },
        { ...deepEvidence(), capturedAt: ISO },
      ],
      { source: 'lookup' },
    );
    assert.equal(history.length, 1);
    assert.equal(requiredValue(history[0]).firstCapturedAt, ISO);
    assert.equal(requiredValue(history[0]).capturedAt, LATER);
  });

  test('materially different evidence creates a second snapshot', () => {
    let cases = model.openOrCreateCase([], { domain: 'dedup.example', source: 'lookup', evidence: deepEvidence({ riskScore: 40 }) }, ISO).cases;
    cases = model.updateCase(cases, requiredValue(cases[0]).id, { evidence: deepEvidence({ riskScore: 85 }) }, LATER).cases;
    assert.equal(requiredValue(cases[0]).evidenceHistory.length, 2);
  });

  test('dedup compares full material, so a near-identical capture stays distinct', () => {
    const history = model.normalizeEvidenceHistory(
      [
        { ...deepEvidence(), nameservers: ['a.ns.example'], capturedAt: ISO },
        { ...deepEvidence(), nameservers: ['b.ns.example'], capturedAt: LATER },
      ],
      { source: 'lookup' },
    );
    assert.equal(history.length, 2);
    assert.notEqual(requiredValue(history[0]).fingerprint, requiredValue(history[1]).fingerprint);
  });

  test('a more informative source wins when identical evidence is re-seen', () => {
    const history = model.normalizeEvidenceHistory(
      [
        { ...deepEvidence(), capturedAt: ISO, source: 'import' },
        { ...deepEvidence(), capturedAt: LATER, source: 'lookup' },
      ],
      { source: 'unknown' },
    );
    assert.equal(history.length, 1);
    assert.equal(requiredValue(history[0]).source, 'lookup');
  });

  test('a rank tie resolves deterministically regardless of input order', () => {
    // lookup and bulk share a rank; the later observation wins, independent of order.
    const forward = model.normalizeEvidenceHistory(
      [{ ...deepEvidence(), capturedAt: ISO, source: 'bulk' }, { ...deepEvidence(), capturedAt: LATER, source: 'lookup' }],
      { source: 'unknown' },
    );
    const reversed = model.normalizeEvidenceHistory(
      [{ ...deepEvidence(), capturedAt: LATER, source: 'lookup' }, { ...deepEvidence(), capturedAt: ISO, source: 'bulk' }],
      { source: 'unknown' },
    );
    assert.equal(requiredValue(forward[0]).source, 'lookup');
    assert.equal(requiredValue(reversed[0]).source, 'lookup');
    assert.equal(requiredValue(forward[0]).source, requiredValue(reversed[0]).source);
  });

  test('a rank-and-time tie falls back to a stable lexical source', () => {
    const forward = model.normalizeEvidenceHistory(
      [{ ...deepEvidence(), capturedAt: ISO, source: 'lookup' }, { ...deepEvidence(), capturedAt: ISO, source: 'bulk' }],
      { source: 'unknown' },
    );
    const reversed = model.normalizeEvidenceHistory(
      [{ ...deepEvidence(), capturedAt: ISO, source: 'bulk' }, { ...deepEvidence(), capturedAt: ISO, source: 'lookup' }],
      { source: 'unknown' },
    );
    assert.equal(requiredValue(forward[0]).source, 'bulk'); // 'bulk' < 'lookup'
    assert.equal(requiredValue(reversed[0]).source, 'bulk');
  });

  test('identical factor sets in different order deduplicate to one entry', () => {
    const history = model.normalizeEvidenceHistory(
      [
        { ...deepEvidence(), riskFactors: [{ label: 'A', points: 40 }, { label: 'B', points: 30 }], capturedAt: ISO },
        { ...deepEvidence(), riskFactors: [{ label: 'B', points: 30 }, { label: 'A', points: 40 }], capturedAt: LATER },
      ],
      { source: 'lookup' },
    );
    assert.equal(history.length, 1);
  });
});

describe('evidence history retention', () => {
  test('history never exceeds the per-case bound and keeps the newest', () => {
    const raws = Array.from({ length: model.MAX_EVIDENCE_SNAPSHOTS_PER_CASE + 10 }, (_, i) => ({
      availability: 'registered',
      riskScore: i, // distinct material each time
      capturedAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
    }));
    const history = model.normalizeEvidenceHistory(raws, { source: 'lookup' });
    assert.equal(history.length, model.MAX_EVIDENCE_SNAPSHOTS_PER_CASE);
    // Newest survive: the retained window ends at the newest capture.
    assert.equal(requiredValue(history.at(-1)).capturedAt, requiredValue(raws.at(-1)).capturedAt);
    assert.equal(requiredValue(history.at(-1)).riskScore, requiredValue(raws.at(-1)).riskScore);
  });

  test('retention is deterministic across repeated normalization', () => {
    const raws = Array.from({ length: 40 }, (_, i) => ({
      availability: 'registered',
      riskScore: i,
      capturedAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
    }));
    const once = model.normalizeEvidenceHistory(raws, { source: 'lookup' });
    const twice = model.normalizeEvidenceHistory(once, { source: 'lookup' });
    assert.deepEqual(twice, once);
  });
});

describe('importing evidence history', () => {
  test('a current export round-trips its history and re-imports idempotently', () => {
    const source = model.openOrCreateCase([], { domain: 'rt.example', source: 'lookup', evidence: deepEvidence() }, ISO).cases;
    const withSecond = model.updateCase(source, requiredValue(source[0]).id, { evidence: deepEvidence({ riskScore: 90 }) }, LATER).cases;
    const payload = model.buildCaseExport(withSecond, LATEST);
    assert.equal(payload.version, model.CASE_SCHEMA_VERSION);

    const first = model.mergeCases([], payload);
    assert.equal(requiredValue(first.cases[0]).evidenceHistory.length, 2);
    const second = model.mergeCases(first.cases, payload);
    assert.equal(requiredValue(second.cases[0]).evidenceHistory.length, 2);
    assert.deepEqual(requiredValue(second.cases[0]).evidenceHistory, requiredValue(first.cases[0]).evidenceHistory);
  });

  test('the same material with a different snapshot id deduplicates on import', () => {
    const local = model.normalizeCaseStore([
      { domain: 'shared.example', evidenceHistory: [{ ...deepEvidence(), id: 'ev-local', capturedAt: ISO }], updatedAt: ISO },
    ]).cases;
    const imported = caseExport([{ domain: 'shared.example', evidenceHistory: [{ ...deepEvidence(), id: 'ev-imported', capturedAt: LATER }], updatedAt: LATER }]);
    const merged = requiredValue(model.mergeCases(local, imported).cases[0]);
    assert.equal(merged.evidenceHistory.length, 1);
    assert.equal(requiredValue(merged.evidenceHistory[0]).firstCapturedAt, ISO);
    assert.equal(requiredValue(merged.evidenceHistory[0]).capturedAt, LATER);
  });

  test('distinct imported evidence merges additively', () => {
    const local = model.normalizeCaseStore([
      { domain: 'shared.example', evidenceHistory: [{ ...deepEvidence({ riskScore: 20 }), capturedAt: ISO }], updatedAt: ISO },
    ]).cases;
    const imported = caseExport([{ domain: 'shared.example', evidenceHistory: [{ ...deepEvidence({ riskScore: 88 }), capturedAt: LATER }], updatedAt: LATER }]);
    const merged = requiredValue(model.mergeCases(local, imported).cases[0]);
    assert.equal(merged.evidenceHistory.length, 2);
  });

  test('malformed snapshots are skipped and never create empty timeline entries', () => {
    const local = model.normalizeCaseStore([{ domain: 'shared.example', updatedAt: ISO }]).cases;
    const imported = caseExport([{ domain: 'shared.example', evidenceHistory: [null, 'garbage', {}, { availability: 'unknown', inputHostname: null }, { rawWhois: 'x', inputHostname: null }], updatedAt: LATER }]);
    const merged = requiredValue(model.mergeCases(local, imported).cases[0]);
    assert.deepEqual(merged.evidenceHistory, []);
  });

  test('a missing imported timestamp does not become the newest observation', () => {
    const local = model.normalizeCaseStore([
      { domain: 'shared.example', evidenceHistory: [{ ...deepEvidence({ riskScore: 30 }), capturedAt: LATEST }], updatedAt: LATEST },
    ]).cases;
    // Imported snapshot has no capturedAt; the imported record is older (ISO).
    const imported = caseExport([{ domain: 'shared.example', evidenceHistory: [{ ...deepEvidence({ riskScore: 95 }) }], createdAt: ISO, updatedAt: ISO }]);
    const merged = requiredValue(model.mergeCases(local, imported).cases[0]);
    assert.equal(merged.evidenceHistory.length, 2);
    // The local capture (LATEST) is still the latest; the timestamp-less import fell back to ISO.
    assert.equal(requiredValue(model.latestCaseEvidence(merged)).riskScore, 30);
    assert.equal(requiredValue(model.latestCaseEvidence(merged)).capturedAt, LATEST);
  });

  test('re-importing the same payload is idempotent and keeps the local case id', () => {
    const local = model.normalizeCaseStore([
      { domain: 'shared.example', id: 'local-1', evidenceHistory: [{ ...deepEvidence(), capturedAt: ISO }], updatedAt: ISO },
    ]).cases;
    const payload = model.buildCaseExport(local, LATER);
    const once = requiredValue(model.mergeCases(local, payload).cases[0]);
    const twice = requiredValue(model.mergeCases([once], payload).cases[0]);
    assert.equal(once.id, 'local-1');
    assert.equal(twice.id, 'local-1');
    assert.equal(twice.evidenceHistory.length, 1);
  });
});

describe('compareCaseEvidence', () => {
  const snap = (overrides: Record<string, unknown>, at = ISO) => normalizedSnapshot(deepEvidence(overrides), { fallback: at });
  const find = (
    changes: ReturnType<typeof model.compareCaseEvidence>,
    field: string,
  ) => changes.find((change) => change.field === field);

  test('reports a risk-score increase with a danger tone', () => {
    const changes = model.compareCaseEvidence(snap({ riskScore: 40 }), snap({ riskScore: 85 }));
    const change = find(changes, 'riskScore');
    assert.ok(change);
    assert.equal(change.before, 40);
    assert.equal(change.after, 85);
    assert.equal(change.tone, 'danger');
  });

  test('withholds hostname-specific improvements while preserving registration changes', () => {
    const before = requiredValue(model.normalizeSnapshot(deepEvidence({ inputHostname: 'login.example.test', riskScore: 80, hasPasswordField: true, hasMx: true, availability: 'available' }), { fallback: ISO, caseDomain: 'example.test' }));
    const after = requiredValue(model.normalizeSnapshot(deepEvidence({ inputHostname: 'www.example.test', riskScore: 10, hasPasswordField: false, hasMx: false, availability: 'registered' }), { fallback: LATER, caseDomain: 'example.test' }));
    assert.equal(before.inputHostname, 'login.example.test');
    assert.equal(after.inputHostname, 'www.example.test');
    assert.deepEqual(model.compareCaseEvidence(before, after).map((change) => change.field), ['availability']);
    assert.ok(model.caseEvidenceIncomparableReasons(before, after).includes('observation-context'));
    const sameHost = { ...after, inputHostname: before.inputHostname };
    assert.deepEqual(new Set(model.compareCaseEvidence(before, sameHost).map((change) => change.field)), new Set(['riskScore', 'availability', 'hasMx', 'hasPasswordField']));
    assert.deepEqual(model.compareCaseEvidence(before, { ...after, inputHostname: null }).map((change) => change.field), ['availability']);
  });

  test('keeps unversioned or differently-versioned risk scores readable but incomparable', () => {
    const unversioned = normalizedSnapshot({ scanDepth: 'deep', availability: 'registered', riskScore: 90 }, { fallback: ISO });
    const current = normalizedSnapshot({ scanDepth: 'deep', availability: 'registered', riskModelVersion: 1, riskScore: 42 }, { fallback: LATER });
    assert.equal(unversioned.riskScore, 90);
    assert.equal(unversioned.riskModelVersion, null);
    assert.equal(find(model.compareCaseEvidence(unversioned, current), 'riskScore'), undefined);
    assert.deepEqual(model.caseEvidenceIncomparableReasons(unversioned, current), ['risk-model']);

    const future = normalizedSnapshot({ scanDepth: 'deep', availability: 'registered', riskModelVersion: 2, riskScore: 80 }, { fallback: LATER });
    assert.equal(find(model.compareCaseEvidence(current, future), 'riskScore'), undefined);
    assert.deepEqual(model.caseEvidenceIncomparableReasons(current, future), ['risk-model']);
  });

  test('keeps unversioned or differently-versioned Opportunity scores readable but incomparable', () => {
    const unversioned = normalizedSnapshot({ scanDepth: 'deep', availability: 'registered', opportunityScore: 90 }, { fallback: ISO });
    const current = normalizedSnapshot({ scanDepth: 'deep', availability: 'registered', opportunityModelVersion: 2, opportunityScore: 42 }, { fallback: LATER });
    assert.equal(find(model.compareCaseEvidence(unversioned, current), 'opportunityScore'), undefined);
    assert.deepEqual(model.caseEvidenceIncomparableReasons(unversioned, current), ['opportunity-model']);

    const future = normalizedSnapshot({ scanDepth: 'deep', availability: 'registered', opportunityModelVersion: 3, opportunityScore: 80 }, { fallback: LATER });
    assert.equal(find(model.compareCaseEvidence(current, future), 'opportunityScore'), undefined);
    assert.deepEqual(model.caseEvidenceIncomparableReasons(current, future), ['opportunity-model']);
  });

  test('reports ordinary changes while separately disclosing a risk-model mismatch', () => {
    const unversioned = normalizedSnapshot({ scanDepth: 'deep', availability: 'available', riskScore: 90 }, { fallback: ISO });
    const current = normalizedSnapshot({ scanDepth: 'deep', availability: 'registered', riskModelVersion: 1, riskScore: 42 }, { fallback: LATER });
    const changes = model.compareCaseEvidence(unversioned, current);
    assert.ok(find(changes, 'availability'));
    assert.equal(find(changes, 'riskScore'), undefined);
    assert.deepEqual(model.caseEvidenceIncomparableReasons(unversioned, current), ['risk-model']);
  });

  test('reports an availability transition into a registered-like state', () => {
    const changes = model.compareCaseEvidence(snap({ availability: 'available' }), snap({ availability: 'registered' }));
    const change = find(changes, 'availability');
    assert.ok(change);
    assert.equal(change.tone, 'danger');
  });

  test('reports mail and web signal changes', () => {
    const changes = model.compareCaseEvidence(snap({ hasMx: false, hasPasswordField: false }), snap({ hasMx: true, hasPasswordField: true }));
    assert.equal(requiredValue(find(changes, 'hasMx')).tone, 'warn');
    assert.equal(requiredValue(find(changes, 'hasPasswordField')).tone, 'danger');
  });

  test('different compact nameserver sets remain context without publisher attribution', () => {
    const first = snap({ nameservers: ['a.ns.example', 'b.ns.example'] });
    const second = snap({ nameservers: ['c.ns.example', 'b.ns.example'] });
    assert.ok(!find(model.compareCaseEvidence(first, second), 'nameservers'));
    assert.ok(model.caseEvidenceIncomparableReasons(first, second).includes('collection-quality'));
  });

  test('ignores casing-only and order-only differences', () => {
    const changes = model.compareCaseEvidence(
      snap({ registrar: 'Example Registrar', nameservers: ['A.NS.example', 'b.ns.example'] }),
      snap({ registrar: 'example registrar', nameservers: ['b.ns.example.', 'a.ns.example'] }),
    );
    assert.equal(changes.length, 0);
  });

  test('does not report a favicon removal when the newer capture is a fast scan (regression)', () => {
    // Reproduces the exact failure: a deep capture saw an official favicon
    // match; a later FAST capture carries the profile's default `false`. That
    // must not be read as the favicon match being removed.
    const previous = normalizedSnapshot({ scanDepth: 'deep', availability: 'registered', faviconMatch: true, activityStatus: 'active' }, { fallback: ISO });
    const fast = normalizedSnapshot({ scanDepth: 'fast', availability: 'registered', faviconMatch: false }, { fallback: LATER });
    assert.equal(fast.faviconMatch, null); // coerced away as unevaluated
    const changes = model.compareCaseEvidence(previous, fast);
    assert.equal(find(changes, 'faviconMatch'), undefined);
    assert.equal(find(changes, 'hasMx'), undefined);
  });

  test('reports a meaningful fast->fast risk-score change', () => {
    const a = normalizedSnapshot({ scanDepth: 'fast', availability: 'registered', riskModelVersion: 1, riskScore: 20 }, { fallback: ISO });
    const b = normalizedSnapshot({ scanDepth: 'fast', availability: 'registered', riskModelVersion: 1, riskScore: 65 }, { fallback: LATER });
    const change = find(model.compareCaseEvidence(a, b), 'riskScore');
    assert.ok(change);
    assert.equal(change.before, 20);
    assert.equal(change.after, 65);
  });

  test('does not report a risk change caused solely by fast vs deep depth', () => {
    const fast = normalizedSnapshot({ scanDepth: 'fast', availability: 'registered', riskModelVersion: 1, riskScore: 20 }, { fallback: ISO });
    const deep = normalizedSnapshot({ scanDepth: 'deep', availability: 'registered', riskModelVersion: 1, riskScore: 80, activityStatus: 'active', hasMx: true }, { fallback: LATER });
    assert.equal(find(model.compareCaseEvidence(fast, deep), 'riskScore'), undefined);
  });

  test('reports a deep->deep signal removal', () => {
    const before = normalizedSnapshot(deepEvidence({ faviconMatch: true }), { fallback: ISO });
    const after = normalizedSnapshot(deepEvidence({ faviconMatch: false }), { fallback: LATER });
    const change = find(model.compareCaseEvidence(before, after), 'faviconMatch');
    assert.ok(change);
    assert.equal(change.before, true);
    assert.equal(change.after, false);
    assert.equal(change.tone, 'good');
  });

  test('reports compact HTTP changes only across two deep observations', () => {
    const before = normalizedSnapshot({
      scanDepth: 'deep', availability: 'registered',
      httpSummaryVersion: 1,
      httpEvidenceStatus: 'success', httpFinalOrigin: 'https://example.test', httpResponseStatus: 200,
      httpTransportSecurity: 'https', httpRedirectCount: 0, httpCrossOriginRedirect: false,
      httpHttpsDowngrade: false, httpContentType: 'text/html', httpSecurityHeaders: ['hsts'],
    }, { fallback: ISO });
    const after = normalizedSnapshot({
      scanDepth: 'deep', availability: 'registered',
      httpSummaryVersion: 1,
      httpEvidenceStatus: 'partial', httpFinalOrigin: 'http://other.example.test', httpResponseStatus: 403,
      httpTransportSecurity: 'http', httpRedirectCount: 2, httpCrossOriginRedirect: true,
      httpHttpsDowngrade: true, httpContentType: 'text/plain', httpSecurityHeaders: [],
    }, { fallback: LATER });
    const changes = model.compareCaseEvidence(before, after);
    const byField = new Map(changes.map((change) => [change.field, change]));
    assert.equal(requiredValue(byField.get('httpTransportSecurity')).tone, 'danger');
    assert.equal(requiredValue(byField.get('httpHttpsDowngrade')).tone, 'danger');
    assert.equal(requiredValue(byField.get('httpCrossOriginRedirect')).tone, 'warn');
    assert.deepEqual(requiredValue(byField.get('httpSecurityHeaders')).before, ['hsts']);
    assert.deepEqual(requiredValue(byField.get('httpSecurityHeaders')).after, []);

    const fast = normalizedSnapshot({ scanDepth: 'fast', availability: 'registered' }, { fallback: LATER });
    assert.equal(model.compareCaseEvidence(before, fast).some((change) => change.field.startsWith('http')), false);
  });

  test('reports a factor change even when the total score is unchanged', () => {
    const before = normalizedSnapshot(deepEvidence({ riskScore: 70, riskFactors: [{ label: 'A', points: 40 }, { label: 'B', points: 30 }] }), { fallback: ISO });
    const after = normalizedSnapshot(deepEvidence({ riskScore: 70, riskFactors: [{ label: 'A', points: 50 }, { label: 'B', points: 20 }] }), { fallback: LATER });
    const changes = model.compareCaseEvidence(before, after);
    assert.equal(find(changes, 'riskScore'), undefined); // total unchanged
    assert.ok(find(changes, 'riskFactors')); // composition changed -> explainable material change
  });

  test('uses stable field ordering and stays bounded', () => {
    const before = snap({ availability: 'available', riskScore: 10, hasMx: false });
    const after = snap({ availability: 'registered', riskScore: 90, hasMx: true });
    const changes = model.compareCaseEvidence(before, after);
    const order = changes.map((c) => c.field);
    assert.deepEqual(order, [...order].sort((a, b) => order.indexOf(a) - order.indexOf(b))); // already in emission order
    assert.equal(order.indexOf('availability') < order.indexOf('riskScore'), true);
    assert.ok(changes.length <= model.MAX_EVIDENCE_CHANGES);
  });

  test('returns nothing for two null/absent snapshots', () => {
    assert.deepEqual(model.compareCaseEvidence(null, snap({})), []);
    assert.deepEqual(model.compareCaseEvidence(snap({}), null), []);
  });
});

describe('serialized store byte budget', () => {
  function notesCase(index: number, noteCount: number) {
    const bigText = 'x'.repeat(model.MAX_NOTE_LENGTH);
    return {
      domain: `notes-${index}.example`,
      updatedAt: ISO,
      notes: Array.from({ length: noteCount }, (_, n) => ({ id: `n-${index}-${n}`, body: bigText, createdAt: ISO })),
    };
  }

  function fatSnapshot(index: number, position: number) {
    return {
      availability: 'registered',
      riskScore: position, // distinct material per position
      registrar: 'r'.repeat(model.MAX_EVIDENCE_STRING_LENGTH),
      pageTitle: 't'.repeat(model.MAX_EVIDENCE_TITLE_LENGTH),
      websiteProbeDetail: 'd'.repeat(model.MAX_EVIDENCE_DETAIL_LENGTH),
      phishingLanguageMatch: 'p'.repeat(model.MAX_EVIDENCE_STRING_LENGTH),
      nameservers: Array.from({ length: model.MAX_EVIDENCE_NAMESERVERS }, (_, i) => `ns${i}-${'z'.repeat(30)}.example`),
      mutationTypes: Array.from({ length: model.MAX_EVIDENCE_MUTATIONS }, (_, i) => `mutation-${i}-${'m'.repeat(20)}`),
      capturedAt: new Date(Date.UTC(2026, 0, 1, 0, position)).toISOString(),
      hasMx: true,
    };
  }

  test('a normal store is under budget and prunes nothing', () => {
    const cases = model.normalizeCaseStore([{ domain: 'a.example', updatedAt: ISO }]).cases;
    const result = model.enforceStoreBudget(cases);
    assert.equal(result.pruned, 0);
    assert.ok(new TextEncoder().encode(model.serializeCaseStore(result.cases)).length <= model.MAX_CASE_STORE_BYTES);
    // The returned cases are exactly what a persist would serialize.
    assert.deepEqual(result.cases, JSON.parse(model.serializeCaseStore(result.cases)).cases);
  });

  test('fails with a friendly error when analyst notes alone exceed the budget', () => {
    // ~4.4 MB of notes, no evidence to prune.
    const cases = model.normalizeCaseStore(
      Array.from({ length: 44 }, (_, i) => notesCase(i, model.MAX_NOTES_PER_CASE)),
    ).cases;
    assert.throws(() => model.enforceStoreBudget(cases), /storage budget/i);
  });

  test('prunes oldest snapshots to fit and reports the count, without touching notes', () => {
    // A note base safely under budget, plus enough fat evidence to push over it.
    const base = Array.from({ length: 30 }, (_, i) => notesCase(i, 40));
    const withEvidence = Array.from({ length: 40 }, (_, i) => ({
      domain: `ev-${i}.example`,
      updatedAt: ISO,
      notes: [{ id: `keep-${i}`, body: 'analyst decision', createdAt: ISO }],
      evidenceHistory: Array.from({ length: model.MAX_EVIDENCE_SNAPSHOTS_PER_CASE }, (_, p) => fatSnapshot(i, p)),
    }));
    const cases = model.normalizeCaseStore([...base, ...withEvidence]).cases;
    assert.ok(new TextEncoder().encode(model.serializeCaseStore(cases)).length > model.MAX_CASE_STORE_BYTES);

    const snapshotsBefore = cases.reduce((sum, c) => sum + c.evidenceHistory.length, 0);
    const result = model.enforceStoreBudget(cases);
    assert.ok(result.pruned > 0);
    const current = structuredClone(result.cases);
    const before = structuredClone(cases);
    const preview = model.prepareCaseStoreSave(current, cases);
    assert.deepEqual(cases, before, 'preview must not change the proposed or saved records');
    assert.deepEqual(preview.cases, result.cases);
    assert.equal(preview.removed.reduce((sum, item) => sum + item.snapshotIds.length, 0), result.pruned);
    assert.equal(preview.removedBytes, Buffer.byteLength(model.serializeCaseStore(cases)) - Buffer.byteLength(model.serializeCaseStore(result.cases)));
    for (const item of preview.removed) {
      const proposed = requiredValue(cases.find(record => record.id === item.caseId));
      const retained = requiredValue(result.cases.find(record => record.id === item.caseId));
      assert.deepEqual(item.snapshotIds, proposed.evidenceHistory.filter(snapshot => !retained.evidenceHistory.some(kept => kept.id === snapshot.id)).map(snapshot => snapshot.id));
      assert.equal(item.remainingSnapshots, retained.evidenceHistory.length);
    }
    assert.equal(model.caseStoreSavePreviewIsCurrent(current, preview), true);
    const peer = structuredClone(current);
    requiredValue(peer[0]).tags = ['peer-edit'];
    assert.equal(peer[0]?.updatedAt, current[0]?.updatedAt);
    assert.equal(model.caseStoreSavePreviewIsCurrent(peer, preview), false, 'same-clock changes must invalidate confirmation');
    assert.ok(new TextEncoder().encode(model.serializeCaseStore(result.cases)).length <= model.MAX_CASE_STORE_BYTES);
    // Analyst-authored notes are all still present.
    const keptNotes = result.cases.reduce((sum, c) => sum + c.notes.length, 0);
    const originalNotes = cases.reduce((sum, c) => sum + c.notes.length, 0);
    assert.equal(keptNotes, originalNotes);
    // Evidence, not notes, absorbed the pruning: the returned data is post-prune.
    const snapshotsAfter = result.cases.reduce((sum, c) => sum + c.evidenceHistory.length, 0);
    assert.ok(snapshotsAfter < snapshotsBefore);
    assert.equal(snapshotsBefore - snapshotsAfter, result.pruned);
    // At least one evidence case still retains its newest snapshot.
    assert.ok(result.cases.some((c) => c.domain.startsWith('ev-') && c.evidenceHistory.length >= 1));
    // A returned record equals its serialized-persisted form (no pre-prune copy).
    const sample = requiredValue(result.cases.find((c) => c.domain.startsWith('ev-')));
    const persistedCases = model.normalizeCaseStore(JSON.parse(model.serializeCaseStore(result.cases))).cases;
    const persisted = requiredValue(persistedCases.find((c) => c.id === sample.id));
    assert.deepEqual(sample, persisted);
  });
});

describe('rejects unsupported Case contracts', () => {
  function localCases() {
    return model.normalizeCaseStore([{ domain: 'keep.example', status: 'escalated', disposition: 'confirmed_abuse', updatedAt: LATER }]).cases;
  }

  test('a version greater than the supported schema is rejected before merging', () => {
    const local = localCases();
    assert.throws(
      () => model.mergeCases(local, { version: 999, cases: [{ domain: 'new.example' }] }),
      new RegExp(`newer than the supported schema ${model.CASE_SCHEMA_VERSION}.*no data was changed`, 'iu'),
    );
    // Local cases are untouched (nothing merged, nothing reset).
    assert.equal(local.length, 1);
    assert.equal(requiredValue(local[0]).status, 'escalated');
    assert.equal(requiredValue(local[0]).disposition, 'confirmed_abuse');
  });

  test('imports the exact public and current Case envelopes and rejects other inputs without mutation', () => {
    const local = localCases();
    assert.throws(
      () => model.mergeCases(local, [{ domain: 'bare.example', updatedAt: ISO }]),
      new RegExp(`well-formed.*schema ${model.CASE_SCHEMA_VERSION}.*no data was changed`, 'iu'),
    );
    for (const version of [2, 7, 11]) {
      assert.throws(
        () => model.mergeCases(local, { version, cases: [{ domain: `v${version}.example`, updatedAt: ISO }] }),
        new RegExp(`schema ${version} is not part of the supported compatibility boundary.*no data was changed`, 'iu'),
      );
    }
    assert.equal(model.mergeCases(local, { version: 12, cases: [{ domain: 'public.example', updatedAt: ISO }] }).added, 1);
    assert.equal(model.mergeCases(local, { version: 13, cases: [{ domain: 'published-v2.example', updatedAt: ISO }] }).added, 1);
    assert.equal(model.mergeCases(local, { version: model.CASE_SCHEMA_VERSION, cases: [{ domain: 'current.example', updatedAt: ISO }] }).added, 1);
    assert.equal(local.length, 1);
  });
});

describe('imported note normalization is deterministic', () => {
  test('a timestamp-less, id-less imported note uses the record timestamp, not "now", and is idempotent', () => {
    const payload = {
      version: model.CASE_SCHEMA_VERSION,
      cases: [{ domain: 'notes.example', createdAt: ISO, updatedAt: ISO, notes: [{ body: 'a timeless observation' }] }],
    };
    const once = requiredValue(model.mergeCases([], payload).cases[0]);
    assert.equal(once.notes.length, 1);
    assert.equal(requiredValue(once.notes[0]).createdAt, ISO); // record fallback, never the current time

    // Re-importing the same payload must not create a duplicate or a newer note.
    const twice = requiredValue(model.mergeCases([once], payload).cases[0]);
    assert.equal(twice.notes.length, 1);
    assert.deepEqual(twice.notes, once.notes);
  });

  test('an imported note with no placeable timestamp at all is skipped, not stamped', () => {
    const payload = caseExport([{ domain: 'notes.example', notes: [{ body: 'unplaceable' }] }]);
    const merged = requiredValue(model.mergeCases([], payload).cases[0]);
    assert.deepEqual(merged.notes, []);
  });

  test('locally-created notes still use the genuine current time', () => {
    const record = model.createCase({ domain: 'local.example', note: 'fresh note' }, NOW);
    assert.equal(requiredValue(record.notes[0]).createdAt, NOW);
  });
});

describe('store loading and corruption recovery', () => {
  test('rejects accessor-bearing records without invoking the accessor', () => {
    const records = Array.from({ length: model.MAX_CASE_INPUT_RECORDS + 1 }, (_, index) => ({
      domain: `bounded-${index}.example`,
      updatedAt: ISO,
    }));
    let invoked = false;
    Object.defineProperty(records, model.MAX_CASE_INPUT_RECORDS, {
      get() { invoked = true; throw new Error('the accessor was invoked'); },
    });
    assert.throws(() => model.normalizeCaseStore(records), /accessor property/iu);
    assert.equal(invoked, false);
  });

  test('accepts internal arrays and current envelopes while rejecting malformed or unversioned roots', () => {
    for (const value of [null, 'nonsense', 42, { cases: 'not-an-array' }]) {
      assert.throws(() => model.normalizeCaseStore(value), /retired|ordinary JSON|Case store/iu);
    }
    const fromArray = model.normalizeCaseStore([{ domain: 'bad.example' }]);
    const fromEnvelope = model.normalizeCaseStore({ version: model.CASE_SCHEMA_VERSION, cases: [{ domain: 'bad.example' }] });
    assert.equal(fromArray.cases.length, 1);
    assert.equal(fromEnvelope.cases.length, 1);
    assert.equal(fromEnvelope.version, model.CASE_SCHEMA_VERSION);
  });

  test('parseStoreVersion reads the declared version or null', () => {
    assert.equal(model.parseStoreVersion({ version: 2, cases: [] }), 2);
    assert.equal(model.parseStoreVersion({ version: 99 }), 99);
    assert.equal(model.parseStoreVersion([]), null);
    assert.equal(model.parseStoreVersion(null), null);
  });

  test('drops malformed records but keeps valid neighbours', () => {
    const store = model.normalizeCaseStore([
      { domain: 'good.example' },
      { domain: '' },
      null,
      'garbage',
      { nope: true },
    ]);
    assert.equal(store.cases.length, 1);
    assert.equal(requiredValue(store.cases[0]).domain, 'good.example');
  });

  test('malformed timestamps and notes are repaired, not fatal', () => {
    const store = model.normalizeCaseStore([
      { domain: 'bad.example', createdAt: 'not-a-date', updatedAt: 12345, notes: [{ body: 'kept' }, { body: '' }, null, 'x'] },
    ]);
    assert.equal(store.cases.length, 1);
    assert.equal(requiredValue(store.cases[0]).notes.length, 1);
    assert.ok(!Number.isNaN(Date.parse(requiredValue(store.cases[0]).createdAt)));
    assert.ok(!Number.isNaN(Date.parse(requiredValue(store.cases[0]).updatedAt)));
  });
});

describe('import merge', () => {
  test('rejects accessor-bearing import records without invoking the accessor', () => {
    const records = Array.from({ length: model.MAX_CASE_INPUT_RECORDS + 1 }, (_, index) => ({
      domain: `import-bound-${index}.example`,
      updatedAt: ISO,
    }));
    let invoked = false;
    Object.defineProperty(records, model.MAX_CASE_INPUT_RECORDS, {
      get() { invoked = true; throw new Error('the accessor was invoked'); },
    });
    assert.throws(() => model.mergeCases([], caseExport(records)), /accessor property/iu);
    assert.equal(invoked, false);
  });

  test('adds new cases and merges existing ones by domain', () => {
    const local = model.normalizeCaseStore([{ domain: 'shared.example', status: 'new', updatedAt: ISO }]).cases;
    const imported = caseExport([
      { domain: 'shared.example', status: 'escalated', updatedAt: LATER, tags: ['imported'] },
      { domain: 'fresh.example', status: 'reviewing', updatedAt: ISO },
    ]);
    const result = model.mergeCases(local, imported);
    assert.equal(result.added, 1);
    assert.equal(result.updated, 1);
    const shared = requiredValue(result.cases.find((c) => c.domain === 'shared.example'));
    assert.equal(shared.status, 'escalated');
    assert.deepEqual(shared.tags, ['imported']);
  });

  test('never overwrites newer local scalar data with an older import', () => {
    const local = model.normalizeCaseStore([{ domain: 'shared.example', status: 'escalated', disposition: 'confirmed_abuse', updatedAt: LATER }]).cases;
    const imported = caseExport([{ domain: 'shared.example', status: 'new', disposition: 'unreviewed', updatedAt: ISO }]);
    const result = model.mergeCases(local, imported);
    const shared = requiredValue(result.cases[0]);
    assert.equal(shared.status, 'escalated');
    assert.equal(shared.disposition, 'confirmed_abuse');
  });

  test('unions notes and tags across local and imported records', () => {
    const local = model.normalizeCaseStore([
      { domain: 'shared.example', tags: ['local'], notes: [{ id: 'n1', body: 'local note', createdAt: ISO }], updatedAt: ISO },
    ]).cases;
    const imported = caseExport([
      { domain: 'shared.example', tags: ['imported'], notes: [{ id: 'n2', body: 'imported note', createdAt: LATER }], updatedAt: LATER },
    ]);
    const result = model.mergeCases(local, imported);
    const shared = requiredValue(result.cases[0]);
    assert.deepEqual(new Set(shared.tags), new Set(['local', 'imported']));
    assert.equal(shared.notes.length, 2);
  });

  test('merge is idempotent', () => {
    const local = model.normalizeCaseStore([{ domain: 'shared.example', updatedAt: ISO }]).cases;
    const imported = caseExport([{ domain: 'shared.example', tags: ['t'], updatedAt: ISO }]);
    const once = model.mergeCases(local, imported).cases;
    const twice = model.mergeCases(once, imported).cases;
    assert.equal(twice.length, 1);
    assert.deepEqual(requiredValue(twice[0]).tags, requiredValue(once[0]).tags);
  });

  test('skips imported cases that would exceed the store bound', () => {
    const local = model.normalizeCaseStore(
      Array.from({ length: model.MAX_CASES }, (_, i) => ({ domain: `case-${i}.example`, updatedAt: ISO })),
    ).cases;
    const result = model.mergeCases(local, caseExport([{ domain: 'overflow.example', updatedAt: ISO }]));
    assert.equal(result.added, 0);
    assert.equal(result.skipped, 1);
    assert.equal(result.cases.length, model.MAX_CASES);
  });
});

describe('export shape', () => {
  test('includes schema version, export timestamp, and clean cases', () => {
    const cases = model.normalizeCaseStore([{ domain: 'bad.example', updatedAt: ISO }]).cases;
    const payload = model.buildCaseExport(cases, LATER);
    assert.equal(payload.version, model.CASE_SCHEMA_VERSION);
    assert.equal(payload.exportedAt, LATER);
    assert.equal(payload.cases.length, 1);
    assert.equal(requiredValue(payload.cases[0]).domain, 'bad.example');
  });

  test('an exported payload re-imports to an equivalent store', () => {
    const original = model.openOrCreateCase([], { domain: 'roundtrip.example', status: 'monitoring', tags: ['a'], note: 'hi' }, ISO).cases;
    const payload = model.buildCaseExport(original, ISO);
    const reimported = model.mergeCases([], payload).cases;
    assert.equal(reimported.length, 1);
    assert.equal(requiredValue(reimported[0]).domain, 'roundtrip.example');
    assert.equal(requiredValue(reimported[0]).status, 'monitoring');
    assert.equal(requiredValue(reimported[0]).notes.length, 1);
  });
});
