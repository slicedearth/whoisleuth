import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as display from '../frontend/src/lib/analysis/evidence-display.ts';
import type { CaseEvidenceSnapshot } from '../frontend/src/lib/analysis/case-model.ts';
import { requiredValue } from './value-assertions.mts';
import { capturedWebCollectionQuality } from '../packages/evidence/collection-quality.mts';

const ISO = '2026-05-01T00:00:00.000Z';
const LATER = '2026-06-01T00:00:00.000Z';
const LATEST = '2026-07-01T00:00:00.000Z';

describe('recheck summary', () => {
  test('formats structured factors, security headers and booleans without object coercion', () => {
    const summary = display.recheckComparisonSummary([
      { field: 'riskFactors', label: 'Risk factors', before: [], after: [{ label: 'Example factor', points: 5 }], tone: 'neutral' },
      { field: 'hasMx', label: 'MX', before: false, after: true, tone: 'neutral' },
      { field: 'httpSecurityHeaders', label: 'Headers', before: [], after: ['hsts'], tone: 'neutral' },
    ]);
    assert.equal(summary.comparisonTruncated, false);
    assert.match(summary.comparisonSummary, /Example factor \(\+5\)/u);
    assert.match(summary.comparisonSummary, /Not detected to Detected/u);
    assert.match(summary.comparisonSummary, /HSTS/u);
    assert.doesNotMatch(summary.comparisonSummary, /\[object Object\]/u);
  });

  test('retains only whole comparison entries and identifies omitted details', () => {
    const changes = Array.from({ length: 20 }, (_, index) => ({ field: 'pageTitle', label: `Change ${index}`, before: 'previous', after: 'x'.repeat(100), tone: 'neutral' }));
    const summary = display.recheckComparisonSummary(changes);
    assert.equal(summary.comparisonTruncated, true);
    assert.ok(summary.comparisonSummary.length <= 1_000);
    const retained = (summary.comparisonSummary.match(/Change /gu) ?? []).length;
    assert.ok(retained > 0 && retained < 20);
    assert.ok(summary.comparisonSummary.endsWith(`[${20 - retained} changes omitted from this summary]`));
    assert.deepEqual(display.recheckComparisonSummary([{ ...changes[0]!, after: 'x'.repeat(1_001) }]), {
      comparisonSummary: '[1 change omitted from this summary]', comparisonTruncated: true,
    });
  });
});

function deepSnapshot(overrides: Partial<CaseEvidenceSnapshot> = {}): CaseEvidenceSnapshot {
  return {
    id: 'ev-abc',
    fingerprint: 'abc123',
    firstCapturedAt: overrides.capturedAt ?? ISO,
    capturedAt: ISO,
    source: 'lookup',
    inputHostname: null,
    scanDepth: 'deep',
    webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
    availability: 'registered',
    confidence: null,
    riskModelVersion: 1,
    riskScore: 40,
    opportunityScore: null,
    riskFactors: [],
    opportunityFactors: [],
    registrar: 'Example Registrar',
    createdDate: null,
    expiryDate: null,
    nameservers: [],
    hasMx: null,
    hasSpf: null,
    hasDmarc: null,
    activityStatus: null,
    websiteProbeDetail: null,
    pageTitle: null,
    httpSummaryVersion: null,
    httpEvidenceStatus: null,
    httpFinalOrigin: null,
    httpResponseStatus: null,
    httpTransportSecurity: null,
    httpRedirectCount: null,
    httpCrossOriginRedirect: null,
    httpHttpsDowngrade: null,
    httpContentType: null,
    httpSecurityHeaders: null,
    faviconMatch: null,
    faviconNearMatch: null,
    reusesOfficialAssets: null,
    hasPasswordField: null,
    hasExternalFormAction: null,
    phishingLanguageMatch: null,
    mutationTypes: [],
    ...overrides,
  };
}

function fastSnapshot(overrides: Partial<CaseEvidenceSnapshot> = {}): CaseEvidenceSnapshot {
  return deepSnapshot({ scanDepth: 'fast', ...overrides });
}

describe('scanDepthLabel', () => {
  test('returns human labels for known depths', () => {
    assert.equal(display.scanDepthLabel('fast'), 'Fast scan');
    assert.equal(display.scanDepthLabel('deep'), 'Deep scan');
    assert.equal(display.scanDepthLabel('unknown'), 'Unknown depth');
  });

  test('falls back for unknown values', () => {
    assert.equal(display.scanDepthLabel('turbo'), 'Unknown depth');
    assert.equal(display.scanDepthLabel(''), 'Unknown depth');
  });
});

describe('fieldLabel', () => {
  test('returns labels for known fields', () => {
    assert.equal(display.fieldLabel('availability'), 'Availability');
    assert.equal(display.fieldLabel('riskModelVersion'), 'Risk model version');
    assert.equal(display.fieldLabel('riskScore'), 'Risk score');
    assert.equal(display.fieldLabel('hasMx'), 'MX');
    assert.equal(display.fieldLabel('mutationTypes'), 'Mutation types');
  });

  test('returns the raw field name for unknown fields', () => {
    assert.equal(display.fieldLabel('customField'), 'customField');
  });
});

describe('formatSnapshotValue', () => {
  test('presents selected-page scope without exposing an internal token', () => {
    assert.equal(display.fieldLabel('webObservationMode'), 'Website target');
    assert.equal(display.formatSnapshotValue('webObservationMode', 'selected_url'), 'Selected URL; path and query not retained');
    assert.ok(display.snapshotFieldGroups(deepSnapshot({ webObservationMode: 'selected_url' }))
      .some((group) => group.name === 'Observation context' && group.rows.some((row) => row.field === 'webObservationMode')));
  });
  test('returns "Not observed" for null and undefined', () => {
    assert.equal(display.formatSnapshotValue('availability', null), 'Not observed');
    assert.equal(display.formatSnapshotValue('riskScore', undefined), 'Not observed');
  });

  test('returns "Detected" for true and "Not detected" for false', () => {
    assert.equal(display.formatSnapshotValue('hasMx', true), 'Detected');
    assert.equal(display.formatSnapshotValue('hasMx', false), 'Not detected');
  });

  test('returns string for numbers', () => {
    assert.equal(display.formatSnapshotValue('riskScore', 85), '85');
    assert.equal(display.formatSnapshotValue('riskScore', 0), '0');
    assert.equal(display.formatSnapshotValue('riskModelVersion', 1), 'v1');
  });

  test('returns comma-joined string for string arrays', () => {
    assert.equal(display.formatSnapshotValue('nameservers', ['ns1.example', 'ns2.example']), 'ns1.example, ns2.example');
    assert.equal(display.formatSnapshotValue('httpSecurityHeaders', ['content-security-policy', 'hsts']), 'Content Security Policy, HSTS');
  });

  test('an unobserved nameserver set is distinct from an empty observed set', () => {
    assert.equal(display.formatSnapshotValue('nameservers', []), 'Not observed');
    assert.equal(display.formatSnapshotValue('httpSecurityHeaders', []), 'None');
  });

  test('formats factor arrays with label and signed points', () => {
    const factors = [
      { label: 'Active site', points: 20 },
      { label: 'Recent registration', points: -10 },
      { label: 'No MX', points: 0 },
    ];
    assert.equal(
      display.formatSnapshotValue('riskFactors', factors),
      'Active site (+20), Recent registration (-10), No MX (0)',
    );
  });

  test('returns string for plain strings', () => {
    assert.equal(display.formatSnapshotValue('registrar', 'Example Registrar'), 'Example Registrar');
  });
});

describe('snapshotFieldGroups', () => {
  test('keeps retained web flags qualified when collection cannot establish an absence', () => {
    for (const quality of [undefined, ...(['unavailable', 'partial', 'unknown'] as const)
      .map(state => capturedWebCollectionQuality(state, 'complete'))]) {
      const snapshot = deepSnapshot({ hasPasswordField: false, hasMx: false,
        ...(quality ? { webCollectionQuality: quality } : {}),
      });
      if (!quality) delete snapshot.webCollectionQuality;
      const rows = display.snapshotFieldGroups(snapshot).flatMap(group => group.rows);
      const page = requiredValue(rows.find(row => row.field === 'hasPasswordField'));
      assert.equal(page.value, false);
      assert.equal(page.collectionLimited, true);
      assert.equal(rows.find(row => row.field === 'hasMx')?.collectionLimited, undefined);
    }
    const complete = display.snapshotFieldGroups(deepSnapshot({ hasPasswordField: false }))
      .flatMap(group => group.rows).find(row => row.field === 'hasPasswordField');
    assert.equal(requiredValue(complete).collectionLimited, undefined);
  });

  test('groups fields into sections and excludes empty groups', () => {
    const snap = deepSnapshot({
      availability: 'registered',
      riskScore: 40,
      registrar: 'Example Registrar',
      nameservers: ['ns1.example'],
      hasMx: true,
      activityStatus: 'active',
      faviconMatch: true,
      mutationTypes: ['omission'],
    });
    const groups = display.snapshotFieldGroups(snap);
    const names = groups.map((g) => g.name);
    assert.ok(names.includes('Registration'));
    assert.ok(names.includes('Scoring'));
    assert.ok(names.includes('Mail and web'));
    assert.ok(names.includes('Impersonation'));
  });

  test('excludes groups with no present values', () => {
    const snap = deepSnapshot({ availability: 'registered', registrar: null, riskModelVersion: null, riskScore: null });
    const groups = display.snapshotFieldGroups(snap);
    // Only Registration should have a value (availability).
    assert.equal(groups.length, 1);
    assert.equal(requiredValue(groups[0]).name, 'Registration');
  });

  test('includes boolean false as a present value', () => {
    const snap = deepSnapshot({ availability: 'registered', hasMx: false });
    const groups = display.snapshotFieldGroups(snap);
    const mailGroup = groups.find((g) => g.name === 'Mail and web');
    assert.ok(mailGroup);
    const mxRow = mailGroup.rows.find((r) => r.field === 'hasMx');
    assert.ok(mxRow);
    assert.equal(mxRow.value, false);
  });

  test('groups compact HTTP facts separately from page and mail evidence', () => {
    const snap = deepSnapshot({
      httpSummaryVersion: 1,
      httpEvidenceStatus: 'success',
      httpFinalOrigin: 'https://example.test',
      httpResponseStatus: 200,
      httpTransportSecurity: 'https',
      httpRedirectCount: 0,
      httpCrossOriginRedirect: false,
      httpHttpsDowngrade: false,
      httpContentType: 'text/html',
      httpSecurityHeaders: ['hsts'],
    });
    const group = display.snapshotFieldGroups(snap).find((item) => item.name === 'HTTP');
    assert.ok(group);
    assert.equal(requiredValue(group.rows.find((row) => row.field === 'httpFinalOrigin')).value, 'https://example.test');
    assert.equal(requiredValue(group.rows.find((row) => row.field === 'httpRedirectCount')).value, 0);
  });

  test('shows profile provenance and limitations in a dedicated evidence group', () => {
    const snap = deepSnapshot({
      profileContextState: 'unavailable',
      profileContextLimitation: 'The profile context was not evaluated.',
    });
    const group = display.snapshotFieldGroups(snap).find((item) => item.name === 'Profile provenance and limitations');
    assert.ok(group);
    assert.deepEqual(group.rows.map((row) => ({ field: row.field, label: row.label, value: row.value })), [
      { field: 'profileContextState', label: 'Brand Profile context', value: 'unavailable' },
      { field: 'profileContextLimitation', label: 'Profile-context limitation', value: 'The profile context was not evaluated.' },
    ]);
  });

  test('excludes null, undefined, and empty strings', () => {
    const snap = deepSnapshot({
      availability: 'registered',
      registrar: null,
      pageTitle: '',
      nameservers: [],
    });
    const groups = display.snapshotFieldGroups(snap);
    const regGroup = groups.find((g) => g.name === 'Registration');
    assert.ok(regGroup);
    const fields = regGroup.rows.map((r) => r.field);
    assert.ok(fields.includes('availability'));
    assert.ok(!fields.includes('registrar'));
    assert.ok(!fields.includes('nameservers'));
  });
});

describe('formatChangeEntry', () => {
  test('classifies a newly present value as "added"', () => {
    const change = { field: 'hasMx', label: 'MX', before: null, after: true, tone: 'warn' };
    const formatted = display.formatChangeEntry(change);
    assert.equal(formatted.kind, 'added');
    assert.equal(formatted.beforeText, 'Not observed');
    assert.equal(formatted.afterText, 'Detected');
  });

  test('classifies a removed value as "removed"', () => {
    const change = { field: 'activityStatus', label: 'Website activity', before: 'active', after: null, tone: 'neutral' };
    const formatted = display.formatChangeEntry(change);
    assert.equal(formatted.kind, 'removed');
    assert.equal(formatted.beforeText, 'active');
    assert.equal(formatted.afterText, 'Not observed');
  });

  test('classifies a changed value as "changed"', () => {
    const change = { field: 'riskScore', label: 'Risk score', before: 40, after: 85, tone: 'danger' };
    const formatted = display.formatChangeEntry(change);
    assert.equal(formatted.kind, 'changed');
    assert.equal(formatted.beforeText, '40');
    assert.equal(formatted.afterText, '85');
  });

  test('classifies nameserver changes as "set-change"', () => {
    const change = { field: 'nameservers', label: 'Nameservers', before: ['a.ns'], after: ['b.ns'], tone: 'warn' };
    const formatted = display.formatChangeEntry(change);
    assert.equal(formatted.kind, 'set-change');
  });

  test('classifies factor changes as "factor-change"', () => {
    const change = {
      field: 'riskFactors',
      label: 'Risk factors',
      before: [{ label: 'A', points: 40 }],
      after: [{ label: 'B', points: 30 }],
      tone: 'neutral',
    };
    const formatted = display.formatChangeEntry(change);
    assert.equal(formatted.kind, 'factor-change');
    assert.equal(formatted.beforeText, 'A (+40)');
    assert.equal(formatted.afterText, 'B (+30)');
  });

  test('formats boolean changes correctly', () => {
    const change = { field: 'faviconMatch', label: 'Official favicon match', before: false, after: true, tone: 'danger' };
    const formatted = display.formatChangeEntry(change);
    assert.equal(formatted.beforeText, 'Not detected');
    assert.equal(formatted.afterText, 'Detected');
  });
});

describe('deriveTimeline', () => {
  test('nameserver gaps qualify both directions, including when the registrar changed', () => {
    for (const snapshot of [fastSnapshot, deepSnapshot]) {
      for (const earlier of [true, false]) {
        const nameservers = ['ns.store.example'];
        const before = snapshot({nameservers:earlier ? [] : nameservers});
        const after = snapshot({capturedAt:LATER, fingerprint:'after', registrar:'New registrar', nameservers:earlier ? nameservers : []});
        const item = requiredValue(display.deriveTimeline([before, after])[0]);
        assert.match(item.nameserverLimitation ?? '', earlier ? /Earlier nameserver/u : /Later nameserver/u);
        assert.ok(!item.changes?.length);
        assert.equal(item.publications?.find(row => row.field === 'registrar')?.later, 'New registrar');
        const previousChange = {field:'nameservers', label:'Nameservers', tone:'warn', before:before.nameservers, after:after.nameservers};
        assert.equal(display.formatChangeEntry(previousChange).kind, 'not comparable');
        assert.match(display.recheckComparisonSummary([previousChange]).comparisonSummary, /Not observed/u);
      }
    }
  });
  test('returns empty array for empty or non-array input', () => {
    assert.deepEqual(display.deriveTimeline([]), []);
    assert.deepEqual(display.deriveTimeline(null), []);
    assert.deepEqual(display.deriveTimeline(undefined), []);
  });

  test('returns a single baseline entry for one snapshot', () => {
    const snap = deepSnapshot();
    const timeline = display.deriveTimeline([snap]);
    assert.equal(timeline.length, 1);
    assert.equal(requiredValue(timeline[0]).isBaseline, true);
    assert.equal(requiredValue(timeline[0]).changes, null);
    assert.equal(requiredValue(timeline[0]).displayIndex, 1);
  });

  test('returns newest-first order', () => {
    const older = deepSnapshot({ capturedAt: ISO, firstCapturedAt: ISO, fingerprint: 'older' });
    const newer = deepSnapshot({ capturedAt: LATER, firstCapturedAt: LATER, riskScore: 85, fingerprint: 'newer' });
    const timeline = display.deriveTimeline([older, newer]);
    assert.equal(timeline.length, 2);
    assert.equal(requiredValue(timeline[0]).snapshot.fingerprint, 'newer');
    assert.equal(requiredValue(timeline[0]).displayIndex, 1);
    assert.equal(requiredValue(timeline[1]).snapshot.fingerprint, 'older');
    assert.equal(requiredValue(timeline[1]).displayIndex, 2);
  });

  test('marks baseline correctly (first chronological, not first display)', () => {
    const older = deepSnapshot({ capturedAt: ISO, fingerprint: 'older' });
    const newer = deepSnapshot({ capturedAt: LATER, riskScore: 85, fingerprint: 'newer' });
    const timeline = display.deriveTimeline([older, newer]);
    // Newest-first: newer is index 1, older is index 2.
    assert.equal(requiredValue(timeline[0]).isBaseline, false); // newer
    assert.equal(requiredValue(timeline[1]).isBaseline, true);  // older (first chronological)
  });

  test('detects repeated observation when firstCapturedAt differs from capturedAt', () => {
    const snap = deepSnapshot({ firstCapturedAt: ISO, capturedAt: LATER });
    const timeline = display.deriveTimeline([snap]);
    assert.equal(requiredValue(timeline[0]).hasRepeatedObservation, true);
  });

  test('does not flag repeated observation when timestamps match', () => {
    const snap = deepSnapshot({ firstCapturedAt: ISO, capturedAt: ISO });
    const timeline = display.deriveTimeline([snap]);
    assert.equal(requiredValue(timeline[0]).hasRepeatedObservation, false);
  });

  test('reports changes from compareCaseEvidence for subsequent snapshots', () => {
    const older = deepSnapshot({ capturedAt: ISO, riskScore: 40, fingerprint: 'older' });
    const newer = deepSnapshot({ capturedAt: LATER, riskScore: 85, fingerprint: 'newer' });
    const timeline = display.deriveTimeline([older, newer]);
    // newer is first in display order, and it's not the baseline.
    assert.equal(requiredValue(timeline[0]).isBaseline, false);
    assert.ok(requiredValue(timeline[0]).changes);
    assert.ok(requiredValue(requiredValue(timeline[0]).changes).length > 0);
    const riskChange = requiredValue(requiredValue(timeline[0]).changes).find((c) => c.field === 'riskScore');
    assert.ok(riskChange);
    assert.equal(riskChange.before, 40);
    assert.equal(riskChange.after, 85);
  });

  test('does not render cross-hostname score or page improvements as temporal changes', () => {
    const before = deepSnapshot({ id: 'first', fingerprint: 'first', inputHostname: 'login.example.test', riskScore: 80, hasPasswordField: true, registrar: 'Old registrar' });
    const after = deepSnapshot({ id: 'second', fingerprint: 'second', inputHostname: 'www.example.test', riskScore: 10, hasPasswordField: false, registrar: 'New registrar', capturedAt: LATER });
    const entry = requiredValue(display.deriveTimeline([before, after])[0]);
    assert.ok(!entry.changes?.length);
    assert.equal(entry.publications?.[0]?.earlier, 'Old registrar');
    assert.ok(entry.incomparableReasons.includes('observation-context'));
  });

  test('detects incomparable change when only deep-only evidence differs across depths', () => {
    // A deep snapshot with deep-only signals followed by a fast snapshot
    // where only the deep-only fields differ (nulled out in fast). The
    // fingerprints should differ (scanDepth is part of material identity),
    // but compareCaseEvidence produces no changes because the deep-only
    // fields aren't safely comparable. `hasIncomparableChange` must be true.
    const deep = deepSnapshot({
      capturedAt: ISO,
      fingerprint: 'deep-only',
      availability: 'registered',
      riskScore: 40,
      activityStatus: 'active',
      hasMx: true,
      faviconMatch: true,
    });
    // Fast snapshot: distinct fingerprint (different scanDepth + nulled deep signals).
    // Material identity includes scanDepth, so fingerprint differs even though
    // the only substantive difference is in deep-only fields.
    const fast = fastSnapshot({
      capturedAt: LATER,
      fingerprint: 'fast-incomp',
      availability: 'registered',   // same as deep
      riskScore: 40,                // same as deep
      // deep-only fields are null in a fast capture (unevaluated).
    });
    const timeline = display.deriveTimeline([deep, fast]);

    // Fast entry is newest-first (index 0), not baseline.
    assert.equal(requiredValue(timeline[0]).isBaseline, false);
    // Deep-only signal differences across depths produce no field-level changes.
    assert.equal(requiredValue(timeline[0]).changes, null);
    // But snapshots are materially distinct -> incomparable.
    assert.equal(requiredValue(timeline[0]).hasIncomparableChange, true);
    assert.deepEqual(requiredValue(timeline[0]).incomparableReasons, ['scan-depth']);
    // No false favicon "removal" — changes list is null.
    assert.equal(requiredValue(timeline[0]).changes, null);
    // No risk change reported across different depths.
    assert.equal(requiredValue(timeline[0]).changes, null);
  });

  test('identifies score-model incomparability without hiding other material changes', () => {
    const older = deepSnapshot({ capturedAt: ISO, fingerprint: 'legacy', riskModelVersion: null, riskScore: 90, hasMx: false });
    const newer = deepSnapshot({ capturedAt: LATER, fingerprint: 'current', riskModelVersion: 1, riskScore: 42, hasMx: true });
    const entry = requiredValue(display.deriveTimeline([older, newer])[0]);
    assert.equal(entry.hasIncomparableChange, true);
    assert.deepEqual(entry.incomparableReasons, ['risk-model']);
    const changes = requiredValue(entry.changes);
    assert.equal(changes.some((change) => change.field === 'riskScore'), false);
    assert.equal(changes.some((change) => change.field === 'hasMx'), true);
  });

  test('does not flag incomparable when fingerprints match (identical material)', () => {
    const snap1 = deepSnapshot({ capturedAt: ISO, fingerprint: 'same' });
    const snap2 = deepSnapshot({ capturedAt: LATER, fingerprint: 'same' });
    const timeline = display.deriveTimeline([snap1, snap2]);
    assert.equal(requiredValue(timeline[0]).hasIncomparableChange, false);
    assert.equal(requiredValue(timeline[0]).changes, null);
  });
});

describe('filterChangedOnly', () => {
  test('always retains the baseline snapshot', () => {
    const older = deepSnapshot({ capturedAt: ISO, fingerprint: 'older' });
    const newer = deepSnapshot({ capturedAt: LATER, riskScore: 85, fingerprint: 'newer' });
    const timeline = display.deriveTimeline([older, newer]);
    const filtered = display.filterChangedOnly(timeline);
    const baseline = filtered.find((e) => e.isBaseline);
    assert.ok(baseline);
  });

  test('retains entries with changes', () => {
    const older = deepSnapshot({ capturedAt: ISO, riskScore: 40, fingerprint: 'older' });
    const newer = deepSnapshot({ capturedAt: LATER, riskScore: 85, fingerprint: 'newer' });
    const timeline = display.deriveTimeline([older, newer]);
    const filtered = display.filterChangedOnly(timeline);
    // Both should be retained: baseline + entry with changes.
    assert.equal(filtered.length, 2);
  });

  test('filters out entries with no changes and no incomparable flag', () => {
    const snap1 = deepSnapshot({ capturedAt: ISO, fingerprint: 'same' });
    const snap2 = deepSnapshot({ capturedAt: LATER, fingerprint: 'same' });
    const snap3 = deepSnapshot({ capturedAt: LATEST, riskScore: 90, fingerprint: 'diff' });
    const timeline = display.deriveTimeline([snap1, snap2, snap3]);
    const filtered = display.filterChangedOnly(timeline);
    // snap3 (newest, has changes) + snap1 (baseline) = 2.
    // snap2 (identical to snap1, no changes) is filtered out.
    assert.equal(filtered.length, 2);
  });
});

describe('currentEvidenceSummary', () => {
  test('returns null for empty or missing history', () => {
    assert.equal(display.currentEvidenceSummary([]), null);
    assert.equal(display.currentEvidenceSummary(null), null);
    assert.equal(display.currentEvidenceSummary(undefined), null);
  });

  test('returns the latest snapshot summary fields', () => {
    const older = deepSnapshot({ capturedAt: ISO, availability: 'available', riskScore: 20, registrar: 'OldReg', activityStatus: null });
    const newer = deepSnapshot({ capturedAt: LATER, availability: 'registered', riskScore: 85, registrar: 'NewReg', activityStatus: 'active' });
    const summary = requiredValue(display.currentEvidenceSummary([older, newer]));
    assert.equal(summary.availability, 'registered');
    assert.equal(summary.riskModelVersion, 1);
    assert.equal(summary.riskScore, 85);
    assert.equal(summary.registrar, 'NewReg');
    assert.equal(summary.activityStatus, 'active');
    assert.equal(summary.capturedAt, LATER);
  });

  test('retains profile provenance in the current evidence summary', () => {
    const summary = requiredValue(display.currentEvidenceSummary([deepSnapshot({
      profileContextState: 'unavailable',
      profileContextLimitation: 'Profile context remains unevaluated.',
    })]));
    assert.equal(summary.profileContextState, 'unavailable');
    assert.equal(summary.profileContextLimitation, 'Profile context remains unevaluated.');
  });
});
