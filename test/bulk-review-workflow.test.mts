import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { relationshipObservation } from '../packages/comparison/relationship-evidence.mts';
import {
  BULK_DOMAIN_COMPARISON_FOCUSES,
  bulkComparisonStateInFocus,
  unresolvedBulkComparisonCount,
  buildBulkDomainComparison,
  buildBulkDomainComparisonExport,
} from '../frontend/src/lib/analysis/bulk-domain-comparison.ts';
import { nextBulkReviewIndex, type BulkReviewCockpitRow } from '../frontend/src/lib/analysis/bulk-review-cockpit.ts';
import { buildBulkReviewManifest } from '../frontend/src/lib/analysis/bulk-review-export.ts';
import { sha256ArtifactDigestV2 } from '../frontend/src/lib/analysis/artifact-integrity.ts';
import { buildBulkRetryPlan, preservePriorBulkResult } from '../frontend/src/lib/analysis/bulk-retry-plan.ts';
import type { BulkSessionResult } from '../frontend/src/lib/analysis/bulk-session-model.ts';
import { MAX_BULK_SESSION_ROWS, MAX_BULK_SESSION_SOURCES } from '../packages/contracts/workspace-portability.mts';
import { verifyOfflineArtifact } from '../cli/artifact-verify.mts';
import { capturedWebCollectionQuality } from '../packages/evidence/collection-quality.mts';

const OBSERVED_AT = '2026-07-20T00:00:00.000Z';
const GENERATED_AT = '2026-07-28T00:00:00.000Z';

function manifestInput(rows: readonly unknown[]): Parameters<typeof buildBulkReviewManifest>[0] {
  return {
    rows, reviewStates: [], lookupProfile: 'deep', generatedAt: GENERATED_AT,
    view: {
      primaryFilter: 'all', mutationFilter: '', signalFilters: [], sourceFilter: '', lifecycleFilter: '',
      ageFilter: '', mailFilter: '', registrarFilter: '', caseDispositionFilter: '', reviewStateFilter: '',
      groupBy: '', sortKey: 'risk', sortDirection: -1,
    },
  };
}

test('saved column choices cannot remove evidence from the independently versioned review manifest', async () => {
  const input = manifestInput([result('columns.example')]);
  const all = await buildBulkReviewManifest(input);
  const hidden = await buildBulkReviewManifest({ ...input, view: { ...input.view, columns: [] } });
  assert.deepEqual(hidden.document, all.document);
  assert.equal(hidden.document.selection.count, 1);
  assert.equal(Object.hasOwn(hidden.document.view, 'columns'), false);
  assert.equal((await verifyOfflineArtifact(hidden.content)).checks.contentIntegrity, 'verified');
});

test('selected review manifests preserve separate unknown, offset and future source times without export-clock fallback', async () => {
  const samples: Array<[unknown, string | null]> = [
    [undefined, null], [null, null], ['', null], [0, null], ['2026-07-20', null],
    ['2026-07-20T00:00:00', null], ['2026-02-30T00:00:00Z', null],
    ['2026-07-20T10:00:00+10:00', OBSERVED_AT], ['2030-01-01T00:00:00Z', '2030-01-01T00:00:00.000Z'],
  ];
  for (const [clock, expected] of samples) {
    const input = manifestInput([{
      ...result('source-clock.example'), observedAt: clock,
      sourceCoverage: [{ source: 'rdap', state: 'partial', observedAt: clock }, { source: 'whois', state: 'unavailable', observedAt: null }],
    }]);
    const exported = await buildBulkReviewManifest({ ...input, observedAt: clock });
    assert.equal(exported.document.generatedAt, GENERATED_AT);
    assert.equal(exported.document.observedAt, expected);
    assert.equal(exported.document.rows[0]!.observedAt, expected);
    assert.deepEqual(exported.document.rows[0]!.sourceCoverage, [
      { source: 'rdap', state: 'partial', observedAt: expected },
      { source: 'whois', state: 'unavailable', observedAt: null },
    ]);
    assert.equal((await verifyOfflineArtifact(exported.content)).checks.contentIntegrity, 'verified');
  }
  const input = manifestInput([result('independent-clock.example', {
    observedAt: null, sourceCoverage: [{ source: 'rdap', state: 'complete', observedAt: OBSERVED_AT }],
  })]);
  const exported = await buildBulkReviewManifest({ ...input, observedAt: '2026-07-21T00:00:00.000Z' });
  assert.equal(exported.document.observedAt, '2026-07-21T00:00:00.000Z');
  assert.equal(exported.document.rows[0]!.observedAt, null);
  assert.equal(exported.document.rows[0]!.sourceCoverage[0]!.observedAt, OBSERVED_AT);
});

test('the manifest verifier rejects missing or malformed current clocks and future formats even after redigesting', async () => {
  const original = (await buildBulkReviewManifest(manifestInput([result('clock-shape.example')]))).document;
  const changes: Array<(value: typeof original) => void> = [
    (value) => { Reflect.set(value, 'observedAt', '2026-07-20T00:00:00'); },
    (value) => { Reflect.set(value.rows[0]!, 'observedAt', '2026-02-30T00:00:00.000Z'); },
    (value) => { Reflect.deleteProperty(value.rows[0]!, 'observedAt'); },
    (value) => { Reflect.deleteProperty(value.rows[0]!.sourceCoverage[0]!, 'observedAt'); },
    (value) => { Reflect.set(value.rows[0]!.sourceCoverage[0]!, 'observedAt', GENERATED_AT.slice(0, 10)); },
    (value) => { Reflect.set(value.rows[0]!.sourceCoverage[0]!, 'observedAt', '0000-01-01T00:00:00.000Z'); },
    (value) => { Reflect.set(value.rows[0]!.sourceCoverage[0]!, 'raw', 'private-extra-source'); },
    (value) => { Reflect.set(value, 'version', original.version + 1); },
    (value) => { Reflect.set(value.view, 'sortKey', 'unknown-sort'); },
  ];
  for (const change of changes) {
    const changed = structuredClone(original);
    change(changed);
    await assert.rejects(verifyOfflineArtifact(JSON.stringify(await redigest(changed))), /unsupported|malformed|not supported/u);
  }
  const input = manifestInput([result('confidence-order.example')]);
  const confidence = await buildBulkReviewManifest({ ...input, view: { ...input.view, sortKey: 'confidence' } });
  assert.equal(confidence.document.view.sortKey, 'confidence');
  assert.equal((await verifyOfflineArtifact(confidence.content)).checks.contentIntegrity, 'verified');
});

test('manifest selection retains every admitted row and rejects excess or invalid input before producing a shorter export', async () => {
  const rows = Array.from({ length: MAX_BULK_SESSION_ROWS }, (_, index) => result(`selected-${index}.example`, { observedAt: OBSERVED_AT }));
  const exported = await buildBulkReviewManifest(manifestInput(rows));
  assert.equal(exported.document.rows.length, MAX_BULK_SESSION_ROWS);
  assert.deepEqual(exported.document.selection.domains, rows.map((row) => row.domain));
  assert.equal(exported.document.rows.at(-1)!.observedAt, OBSERVED_AT);
  assert.equal((await verifyOfflineArtifact(exported.content)).checks.contentIntegrity, 'verified');
  let accessed = false;
  const excess = Array(MAX_BULK_SESSION_ROWS + 1).fill(null);
  Object.defineProperty(excess, '0', { get: () => { accessed = true; throw new Error('Must reject count before rows.'); } });
  await assert.rejects(buildBulkReviewManifest(manifestInput(excess)), /capacity/u);
  assert.equal(accessed, false);
  await assert.rejects(buildBulkReviewManifest(manifestInput([rows[0], null])), /selected Bulk row could not be verified/u);
});

async function redigest<T extends Record<string, unknown>>(value: T): Promise<T> {
  const { integrity, ...unsigned } = value;
  return {
    ...unsigned,
    integrity: { ...(integrity as Record<string, unknown>), digestSha256: await sha256ArtifactDigestV2(unsigned) },
  } as unknown as T;
}

function result(
  domain: string,
  overrides: Partial<BulkSessionResult> = {},
): BulkSessionResult {
  return {
    domain,
    status: 'complete',
    availability: 'registered',
    confidence: 'high',
    registrar: 'Example Registrar',
    activity: 'Active',
    risk: 60,
    opportunity: 10,
    mutationTypes: ['omission'],
    trusted: null,
    error: '',
    scanDepth: 'deep',
    observedAt: null,
    createdDate: '2026-07-01T00:00:00.000Z',
    expiryDate: '2027-07-01T00:00:00.000Z',
    nameservers: ['ns1.example.test'],
    hasMx: true,
    hasNullMx: false,
    hasSpf: true,
    hasDmarc: false,
    activityStatus: 'active',
    pageTitle: 'Example service',
    faviconHash: null,
    faviconPHash: null,
    faviconMatch: false,
    faviconNearMatch: false,
    reusesOfficialAssets: false,
    hasPasswordField: false,
    hasExternalFormAction: null,
    hasExternalPasswordForm: null,
    phishingLanguageMatch: null,
    riskModelVersion: 5,
    riskFactors: [],
    dns: null,
    dnssec: null,
    comparisonEvidence: null,
    relationship: relationshipObservation({ nameservers: ['ns1.example.test'], dns: { records: { a: ['192.0.2.10'] } } }),
    sourceCoverage: [
      { source: 'rdap', state: 'complete' },
      { source: 'whois', state: 'complete' },
    ],
    profileContext: {
      sourceState: 'ready',
      activeProfileId: null,
      profileUpdatedAt: null,
      limitation: '',
    },
    ...overrides,
  };
}

function cockpitRow(domain: string, reviewState: string): BulkReviewCockpitRow {
  return {
    resultIndex: 0,
    domain,
    availability: 'registered',
    confidence: 'high',
    risk: 60,
    riskPresentation: {
      state: 'comparable',
      band: 'review',
      label: 'Review',
      summary: 'Review priority.',
      exactScore: 60,
      modelVersion: 8,
      modelLabel: 'Risk model v8',
      scanDepth: 'fast',
      coverageLabel: 'lookup complete',
      provenanceLabel: 'Ready Brand Profile provenance',
      factors: [],
      limitations: [],
    },
    opportunity: 10,
    activity: 'Active',
    registrar: 'Example Registrar',
    reviewState,
    shortlisted: false,
    trusted: false,
    profileContextReady: true,
    profileContextLimitation: '',
    sourceCoverage: [],
    error: '',
    caseRecord: null,
  };
}

describe('Bulk evidence review workflow', () => {
  test('qualifies retained web values by collection quality without hiding independent evidence', () => {
    const complete = capturedWebCollectionQuality('complete', 'complete');
    const left = result('left.example', { webCollectionQuality: complete, hasPasswordField: true,
      faviconHash: 'a'.repeat(64), sourceCoverage: [{ source: 'rdap', state: 'complete' }, { source: 'http', state: 'complete' }] });
    const right = result('right.example', { ...left, domain: 'right.example', hasPasswordField: false });
    const observed = buildBulkDomainComparison(left, right, OBSERVED_AT, { now: Date.parse(GENERATED_AT) });
    assert.ok(observed);
    assert.equal(observed.rows.find(row => row.id === 'password-field')?.state, 'different');
    assert.equal(observed.counts.different, 1);
    for (const quality of [capturedWebCollectionQuality('unavailable', 'complete'),
      capturedWebCollectionQuality('partial', 'complete'), capturedWebCollectionQuality('unknown', 'complete'),
      capturedWebCollectionQuality('not_collected', 'complete'), undefined]) {
      const comparison = buildBulkDomainComparison(left, { ...right, webCollectionQuality: quality }, OBSERVED_AT,
        { now: Date.parse(GENERATED_AT), leftEvidenceHref: '#bulk-result-0', rightEvidenceHref: '#bulk-result-1' });
      assert.ok(comparison);
      const password = comparison.rows.find(row => row.id === 'password-field');
      assert.equal(password?.state, 'unavailable');
      assert.equal(password.left, 'Observed');
      assert.equal(password.right, 'Not observed');
      assert.equal(password.leftSourceState, 'complete');
      assert.equal(password.rightSourceState, 'complete');
      assert.equal(password.rightEvidenceHref, '#bulk-result-1');
      assert.ok(password.limitations.length > 0);
      assert.equal(comparison.rows.find(row => row.id === 'page-title')?.state, 'unavailable');
      assert.equal(comparison.rows.find(row => row.id === 'registration')?.state, 'equal');
      assert.equal(comparison.rows.find(row => row.id === 'source-health')?.state, 'equal');
      assert.equal(comparison.rows.find(row => row.id === 'favicon')?.state, quality ? 'equal' : 'unavailable');
      assert.equal(comparison.counts.different, 0);
      assert.ok(comparison.counts.unavailable > observed.counts.unavailable);
      assert.equal(buildBulkDomainComparison({ ...left, webCollectionQuality: quality }, right, OBSERVED_AT,
        { now: Date.parse(GENERATED_AT) })?.rows.find(row => row.id === 'password-field')?.state, 'unavailable');
    }
  });

  test('distinguishes complete observed absence from two unknown false defaults and qualifies favicon independently', () => {
    const complete = capturedWebCollectionQuality('complete', 'complete');
    const left = result('left.example', { hasPasswordField: false, webCollectionQuality: complete });
    const right = result('right.example', { hasPasswordField: false, webCollectionQuality: complete });
    const compare = (first: unknown, second: unknown) => {
      const comparison = buildBulkDomainComparison(first, second, OBSERVED_AT, { now: Date.parse(GENERATED_AT) });
      assert.ok(comparison);
      return comparison;
    };
    assert.equal(compare(left, right).rows.find(row => row.id === 'password-field')?.state, 'equal');
    const unknown = compare({ ...left, webCollectionQuality: undefined }, { ...right, webCollectionQuality: undefined });
    assert.equal(unknown.rows.find(row => row.id === 'password-field')?.state, 'unavailable');
    assert.equal(unknown.counts.different, 0);
    const pageOnly = compare({ ...left, hasPasswordField: true, faviconHash: 'a'.repeat(64) },
      { ...right, faviconHash: 'b'.repeat(64), webCollectionQuality: capturedWebCollectionQuality('complete', 'unavailable') });
    assert.equal(pageOnly.rows.find(row => row.id === 'password-field')?.state, 'different');
    assert.equal(pageOnly.rows.find(row => row.id === 'favicon')?.state, 'unavailable');
    assert.equal(pageOnly.counts.different, 1);
  });

  test('compares two compact results without collapsing missing evidence into a difference', async () => {
    const comparison = buildBulkDomainComparison(
      result('left.example', { hasDmarc: null, pageTitle: null }),
      result('right.example', {
        registrar: 'Other Registrar',
        hasDmarc: true,
        pageTitle: null,
      }),
      OBSERVED_AT,
      {
        leftEvidenceHref: '#bulk-result-0',
        rightEvidenceHref: '#bulk-result-1',
        now: Date.parse(GENERATED_AT),
      },
    );
    assert.ok(comparison);
    assert.equal(comparison.version, 3);
    assert.equal(comparison.rows.find((row) => row.id === 'registrar')?.state, 'different');
    assert.equal(comparison.rows.find((row) => row.id === 'dmarc')?.state, 'not_recorded');
    assert.equal(comparison.rows.find((row) => row.id === 'page-title')?.state, 'unavailable');
    assert.equal(comparison.rows.find((row) => row.id === 'technology')?.state, 'not_recorded');
    assert.equal(comparison.rows.find((row) => row.id === 'registrar')?.leftEvidenceHref, '#bulk-result-0');
    assert.equal(comparison.freshness.state, 'stale');
    assert.match(comparison.limitations.join(' '), /does not establish common ownership/i);

    const exported = await buildBulkDomainComparisonExport(comparison, GENERATED_AT);
    assert.match(exported.document.integrity.digestSha256, /^sha256:[a-f0-9]{64}$/u);
    const repeated = await buildBulkDomainComparisonExport(comparison, GENERATED_AT);
    assert.equal(repeated.content, exported.content);
    const verification = await verifyOfflineArtifact(exported.content);
    assert.equal(verification.artifact.schema, 'whoisleuth.domain-comparison');
    assert.equal(verification.state, 'verified');
  });

  test('the display focus selects rows by canonical state and leaves rows, counts and the export complete', async () => {
    const comparison = buildBulkDomainComparison(
      result('left.example', { hasDmarc: null, pageTitle: null }),
      result('right.example', { registrar: 'Other Registrar', hasDmarc: true, pageTitle: null }),
      OBSERVED_AT, { now: Date.parse(GENERATED_AT) },
    );
    assert.ok(comparison);
    const before = await buildBulkDomainComparisonExport(comparison, GENERATED_AT);
    const shown = (focus: (typeof BULK_DOMAIN_COMPARISON_FOCUSES)[number]) => comparison.rows.filter(row => bulkComparisonStateInFocus(row.state, focus));
    assert.deepEqual(BULK_DOMAIN_COMPARISON_FOCUSES, ['all', 'differences', 'unresolved']);
    assert.equal(shown('all').length, comparison.rows.length);
    assert.ok(shown('differences').some(row => row.id === 'registrar'));
    assert.ok(shown('differences').every(row => row.state === 'different'));
    // Unresolved keeps each subtype with its own source states, limitations and evidence links.
    const unresolved = shown('unresolved');
    assert.deepEqual(new Set(unresolved.map(row => row.state)), new Set(comparison.rows.map(row => row.state).filter(state => !['equal', 'different'].includes(state))));
    assert.ok(unresolved.some(row => row.id === 'dmarc' && row.state === 'not_recorded'));
    assert.ok(unresolved.some(row => row.id === 'page-title' && row.state === 'unavailable'));
    assert.equal(unresolved.length, unresolvedBulkComparisonCount(comparison.counts));
    // Equal rows appear only under All; every row is in exactly one of equal, Differences or Unresolved.
    assert.ok(comparison.counts.equal > 0);
    assert.equal(comparison.counts.equal + shown('differences').length + unresolved.length, comparison.rows.length);
    // Focus is display-only: the comparison and its export digest are unchanged.
    const after = await buildBulkDomainComparisonExport(comparison, GENERATED_AT);
    assert.equal(after.content, before.content);
    assert.equal(after.document.comparison.rows.length, comparison.rows.length);

    // With no recorded difference, Differences is empty while unresolved rows remain, which is not equivalence.
    const same = buildBulkDomainComparison(result('left.example', { pageTitle: null }), result('right.example', { pageTitle: null }), OBSERVED_AT,
      { now: Date.parse(GENERATED_AT) });
    assert.ok(same);
    assert.equal(same.counts.different, 0);
    assert.equal(same.rows.filter(row => bulkComparisonStateInFocus(row.state, 'differences')).length, 0);
    assert.ok(unresolvedBulkComparisonCount(same.counts) > 0);
  });

  test('retains incomplete compact DNS sets and keeps source-health changes separate', () => {
    const compact = (domain: string, status: 'success' | 'partial', a: string[]) => result(domain, {
      sourceCoverage: [{ source: 'dns', state: status === 'success' ? 'complete' : 'partial', observedAt: OBSERVED_AT }],
      dns: { status, records: { a, aaaa: [], cname: [], caa: [] } },
    });
    const complete = compact('left.example', 'success', ['192.0.2.10', '192.0.2.20']);
    const partial = compact('right.example', 'partial', ['192.0.2.10']);
    const rows = buildBulkDomainComparison(complete, partial, OBSERVED_AT, { now: Date.parse(GENERATED_AT) })?.rows;
    const addresses = rows?.find(row => row.id === 'dns-a');
    assert.deepEqual([addresses?.state, addresses?.right, addresses?.rightSourceState], ['unavailable', '192.0.2.10', 'partial']);
    assert.equal(rows?.find(row => row.id === 'source-health')?.state, 'different');
    const inconsistent = buildBulkDomainComparison(complete, { ...partial, sourceCoverage: complete.sourceCoverage })
      ?.rows.find(row => row.id === 'dns-a');
    assert.deepEqual([inconsistent?.state, inconsistent?.rightSourceState], ['unavailable', 'partial']);
    assert.equal(buildBulkDomainComparison(complete, compact('right.example', 'success', ['192.0.2.10']))?.rows
      .find(row => row.id === 'dns-a')?.state, 'different');
  });

  test('conflicting DNS summaries never pick the first source or manufacture exact equality', () => {
    const prefix = `issuer.example; account=${'a'.repeat(280)}`;
    const retained = (domain: string, suffix: string) => result(domain, {
      dns: { status: 'success', records: {
        a: ['192.0.2.10'], aaaa: [], cname: [], caa: [{ critical: 0, tag: 'issue', value: prefix + suffix }],
      } },
      sourceCoverage: [{ source: 'dns', state: 'complete' }],
    });
    const left = retained('left.example', 'one');
    const right = retained('right.example', 'two');
    const coverage = [right.sourceCoverage[0]!, { source: 'dns', state: 'partial' as const }];
    const overflowing = [...Array.from({ length: MAX_BULK_SESSION_SOURCES * 4 }, () => coverage[0]!), coverage[1]!];
    const hiddenDns = [...Array.from({ length: MAX_BULK_SESSION_SOURCES }, (_, index) => ({
      source: `source-${index}`, state: 'complete' as const,
    })), coverage[1]!];
    for (const sourceCoverage of [coverage, [...coverage].reverse(), overflowing, [...overflowing].reverse(), hiddenDns]) {
      const comparison = buildBulkDomainComparison(left, { ...right, sourceCoverage })?.rows.find(row => row.id === 'dns-a');
      assert.deepEqual([comparison?.state, comparison?.rightSourceState], ['unavailable', 'unavailable']);
    }
    assert.equal(buildBulkDomainComparison(left, right)?.rows.find(row => row.id === 'dns-caa')?.state, 'different');
  });

  test('compares bounded technology, issuer, and public-key evidence when retained', () => {
    const shared = {
      version: 1 as const,
      technology: { state: 'success' as const, ids: ['shop-platform'], truncated: false },
      tls: {
        state: 'success' as const,
        issuerLabel: 'Example Issuing CA',
        spkiSha256: 'a'.repeat(64),
      },
    };
    const quality = capturedWebCollectionQuality('complete', 'complete');
    const comparison = buildBulkDomainComparison(
      result('left.example', { comparisonEvidence: shared, webCollectionQuality: quality }),
      result('right.example', {
        webCollectionQuality: quality,
        comparisonEvidence: {
          ...shared,
          technology: { ...shared.technology, ids: ['web-framework'] },
          tls: { ...shared.tls, spkiSha256: 'b'.repeat(64) },
        },
      }),
      OBSERVED_AT,
    );

    assert.equal(comparison?.rows.find((row) => row.id === 'technology')?.state, 'different');
    assert.equal(comparison?.rows.find((row) => row.id === 'tls-issuer')?.state, 'equal');
    assert.equal(comparison?.rows.find((row) => row.id === 'tls-spki')?.state, 'different');
    for (const technology of [
      { ...shared.technology, ids: ['shop-platform'], state: 'partial' as const },
      { ...shared.technology, ids: ['shop-platform'], truncated: true },
    ]) {
      const limited = buildBulkDomainComparison(
        result('left.example', { comparisonEvidence: shared, webCollectionQuality: quality }),
        result('right.example', { comparisonEvidence: { ...shared, technology }, webCollectionQuality: quality }),
        OBSERVED_AT,
      )?.rows.find(row => row.id === 'technology');
      assert.equal(limited?.state, 'unavailable');
      assert.equal(limited?.right, 'shop-platform');
    }
  });

  test('rejects re-digested comparison row omissions, reordering, and observation-time divergence', async () => {
    const comparison = buildBulkDomainComparison(
      result('left.example'),
      result('right.example'),
      OBSERVED_AT,
      { now: Date.parse(GENERATED_AT) },
    );
    assert.ok(comparison);
    const exported = await buildBulkDomainComparisonExport(comparison, GENERATED_AT);

    const omitted = structuredClone(exported.document) as unknown as Record<string, unknown>;
    const omittedComparison = omitted.comparison as Record<string, unknown>;
    const omittedRows = omittedComparison.rows as Array<Record<string, unknown>>;
    const [removed] = omittedRows.splice(5, 1);
    assert.ok(removed);
    const omittedCounts = omittedComparison.counts as Record<string, number>;
    const removedState = String(removed.state);
    omittedCounts[removedState] = (omittedCounts[removedState] ?? 0) - 1;
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(await redigest(omitted))),
      /domain comparison rows.*unsupported or malformed structure/iu,
    );

    const reordered = structuredClone(exported.document) as unknown as Record<string, unknown>;
    const reorderedRows = ((reordered.comparison as Record<string, unknown>).rows as unknown[]);
    [reorderedRows[0], reorderedRows[1]] = [reorderedRows[1], reorderedRows[0]];
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(await redigest(reordered))),
      /domain comparison row order.*unsupported or malformed structure/iu,
    );

    const divergent = structuredClone(exported.document) as unknown as Record<string, unknown>;
    const firstRow = (((divergent.comparison as Record<string, unknown>).rows as Array<Record<string, unknown>>)[0]!);
    firstRow.observedAt = '2026-07-20T00:00:01.000Z';
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(await redigest(divergent))),
      /domain comparison row observedAt.*unsupported or malformed structure/iu,
    );
  });

  test('withholds official-asset comparison when row profile provenance is not ready and identical', () => {
    const comparison = buildBulkDomainComparison(
      result('left.example', { reusesOfficialAssets: false }),
      result('right.example', {
        reusesOfficialAssets: true,
        profileContext: {
          sourceState: 'unavailable',
          activeProfileId: null,
          profileUpdatedAt: null,
          limitation: 'Imported profile-derived conclusions require a local rescan.',
        },
      }),
      OBSERVED_AT,
    );
    const officialAssets = comparison?.rows.find((row) => row.id === 'official-assets');
    assert.equal(officialAssets?.state, 'unavailable');
    assert.equal(officialAssets?.left, 'Not observed');
    assert.equal(officialAssets?.right, 'Not observed');
    assert.match(officialAssets?.limitations.join(' ') ?? '', /withheld unless both rows retain the same ready Brand Profile provenance/u);
    assert.match(comparison?.limitations.join(' ') ?? '', /Profile-derived identity comparison is unavailable/u);
  });

  test('keeps conflicting, unavailable, and explicitly absent evidence distinct', () => {
    const comparison = buildBulkDomainComparison(
      result('left.example', {
        availability: 'conflict',
        hasMx: false,
        sourceCoverage: [
          { source: 'availability', state: 'complete' },
          { source: 'dns', state: 'complete' },
          { source: 'tls', state: 'unavailable' },
        ],
      }),
      result('right.example', {
        availability: 'registered',
        hasMx: true,
        sourceCoverage: [
          { source: 'availability', state: 'complete' },
          { source: 'dns', state: 'complete' },
          { source: 'tls', state: 'error' },
        ],
      }),
      OBSERVED_AT,
      { now: Date.parse(OBSERVED_AT) },
    );
    assert.ok(comparison);
    assert.equal(comparison.rows.find((row) => row.id === 'registration')?.state, 'conflicting');
    assert.equal(comparison.rows.find((row) => row.id === 'mail')?.state, 'different');
    assert.equal(comparison.rows.find((row) => row.id === 'certificate')?.state, 'unavailable');
    assert.equal(comparison.freshness.state, 'current');
  });

  test('moves only between unresolved review rows and leaves a settled queue stable', () => {
    const rows = [
      cockpitRow('first.example', 'reviewed'),
      cockpitRow('second.example', 'reviewing'),
      cockpitRow('third.example', 'deferred'),
      cockpitRow('fourth.example', 'unreviewed'),
    ];
    assert.equal(nextBulkReviewIndex(rows, 0, 1), 1);
    assert.equal(nextBulkReviewIndex(rows, 1, 1), 3);
    assert.equal(nextBulkReviewIndex(rows, 3, 1), 1);
    assert.equal(nextBulkReviewIndex(rows.slice(0, 1), 0, 1), 0);
  });

  test('previews source-attributed and stale retries before collection', () => {
    const plan = buildBulkRetryPlan([
      result('limited.example', {
        observedAt: OBSERVED_AT,
        sourceCoverage: [
          { source: 'rdap', state: 'partial' },
          { source: 'whois', state: 'unavailable' },
        ],
      }),
      result('complete.example', { observedAt: OBSERVED_AT }),
      result('refreshed.example', { observedAt: GENERATED_AT }),
      result('future.example', { observedAt: '2030-01-01T00:00:00Z' }),
      result('undated.example'),
    ], 'deep', Date.parse(GENERATED_AT));
    assert.deepEqual(plan.freshness, { current: 1, stale: 2, unknown: 2 });
    assert.equal(plan.lookupRequests, 2);
    assert.deepEqual(plan.rows[0]?.reasons, ['limited_source', 'stale']);
    assert.deepEqual(plan.rows[1]?.reasons, ['stale']);
    assert.match(plan.destinations.join(' '), /target HTTP\(S\)/u);
  });

  test('a retry plan never exceeds the selected collection profile', () => {
    const failed = Array.from({ length: 201 }, (_, i) => result(`error${i}.example`, { status: 'error' }));
    for (const [mode, count] of [['fast', 200], ['deep', 50]] as const) {
      const plan = buildBulkRetryPlan(failed, mode, Date.parse(GENERATED_AT));
      assert.equal(plan.capped, true);
      assert.equal(plan.lookupRequests, count);
      assert.deepEqual(plan.rows.map(row => row.domain), failed.slice(0, count).map(row => row.domain));
    }
  });

  test('does not retry a registry protocol that is authoritatively not published', () => {
    const plan = buildBulkRetryPlan([
      result('example.dev', {
        sourceCoverage: [
          { source: 'rdap', state: 'complete' },
          { source: 'whois', state: 'unsupported' },
        ],
      }),
      result('example.com', {
        sourceCoverage: [
          { source: 'rdap', state: 'complete' },
          { source: 'whois', state: 'unsupported' },
        ],
      }),
    ], 'deep', Date.parse(GENERATED_AT));
    assert.equal(plan.lookupRequests, 1);
    assert.equal(plan.rows[0]?.domain, 'example.com');
    assert.deepEqual(plan.rows[0]?.limitedSources, ['whois']);
  });

  test('does not retry a row solely because a source was deliberately skipped', () => {
    const plan = buildBulkRetryPlan([
      result('fast.example', {
        scanDepth: 'fast',
        sourceCoverage: [
          { source: 'rdap', state: 'complete' },
          { source: 'whois', state: 'skipped' },
        ],
      }),
    ], 'fast', Date.parse(GENERATED_AT));
    assert.equal(plan.lookupRequests, 0);
    assert.deepEqual(plan.rows, []);
    assert.match(plan.limitations.join(' '), /deliberately skipped/i);
  });

  test('a completed negative replaces a registered row without treating source failures as a new verdict', () => {
    const previous = result('change.example');
    const available = result('change.example', {
      availability: 'available', sourceCoverage: [{ source: 'rdap', state: 'not_found' }],
    });
    assert.equal(preservePriorBulkResult(previous, available).preserve, false);
    assert.equal(preservePriorBulkResult(available, previous).preserve, false);
    const inconclusive = result('change.example', {
      availability: 'unknown', sourceCoverage: [{ source: 'rdap', state: 'partial' }],
    });
    assert.equal(preservePriorBulkResult(available, inconclusive).preserve, true);
    assert.equal(preservePriorBulkResult(previous, inconclusive).preserve, true);
  });

  test('losing a website signal is not a registration change, but a newly registered listing still replaces an available row', () => {
    const listing = result('sale.example', { availability: 'for_sale', confidence: 'medium',
      sourceCoverage: [{ source: 'http', state: 'complete' }] });
    const fast = result('sale.example', { scanDepth: 'fast' });
    assert.equal(preservePriorBulkResult(listing, fast).preserve, true);
    const partial = result('sale.example', { sourceCoverage: [{ source: 'http', state: 'partial' }] });
    assert.equal(preservePriorBulkResult(listing, partial).preserve, true);
    const released = result('sale.example', { availability: 'available',
      sourceCoverage: [{ source: 'rdap', state: 'not_found' }] });
    assert.equal(preservePriorBulkResult(released, listing).preserve, false);
  });

  test('retains stronger settled evidence when a retry fails or loses source coverage', () => {
    const previous = result('retain.example');
    assert.equal(
      preservePriorBulkResult(previous, result('retain.example', {
        status: 'error',
        availability: 'error',
        error: 'Temporary failure',
      })).preserve,
      true,
    );
    const regression = preservePriorBulkResult(previous, result('retain.example', {
      sourceCoverage: [
        { source: 'rdap', state: 'complete' },
        { source: 'whois', state: 'partial' },
      ],
    }));
    assert.equal(regression.preserve, true);
    assert.match(regression.reason, /whois/u);
    assert.equal(preservePriorBulkResult(previous, result('retain.example')).preserve, false);
  });

  test('exports selected review context without raw records or contact data', async () => {
    const manifest = await buildBulkReviewManifest({
      rows: [{
        ...result('review.example'),
        registrant: { email: 'private@example.test' },
        rawWhois: 'excluded raw record',
      }],
      reviewStates: [{ domain: 'review.example', state: 'reviewing' }],
      view: {
        primaryFilter: 'all',
        mutationFilter: '',
        signalFilters: [],
        sourceFilter: '',
        lifecycleFilter: '',
        ageFilter: '',
        mailFilter: '',
        registrarFilter: '',
        caseDispositionFilter: '',
        reviewStateFilter: '',
        groupBy: '',
        sortKey: 'risk',
        sortDirection: -1,
      },
      lookupProfile: 'deep',
      observedAt: OBSERVED_AT,
      generatedAt: GENERATED_AT,
    });
    assert.equal(manifest.document.rows[0]?.reviewState, 'reviewing');
    assert.deepEqual(manifest.document.rows[0]?.profileContext, {
      sourceState: 'ready',
      activeProfileId: null,
      profileUpdatedAt: null,
      limitation: '',
    });
    assert.match(manifest.document.integrity.digestSha256, /^sha256:[a-f0-9]{64}$/u);
    assert.equal(manifest.content.includes('private@example.test'), false);
    assert.equal(manifest.content.includes('excluded raw record'), false);
    const verification = await verifyOfflineArtifact(manifest.content);
    assert.equal(verification.artifact.schema, 'whoisleuth.bulk-review-manifest');
    assert.equal(verification.state, 'verified');
  });
});
