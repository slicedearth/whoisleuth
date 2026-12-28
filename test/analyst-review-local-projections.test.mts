import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { buildLocalAnalystReviewProjection } from '../frontend/src/lib/analysis/analyst-review-local-projections.ts';
import { normalizeBrandProfile } from '../frontend/src/lib/analysis/brand-profile-model.ts';
import { requiredValue } from './value-assertions.mts';
import { populatedReviewProfiles } from './populated-review-inbox-fixture.mts';
import { buildAnalystReviewInbox, type AnalystReviewItem } from '../frontend/src/lib/analysis/analyst-review-inbox.ts';
import { candidateReviewItem } from '../packages/monitoring/brand-candidate-review.mts';
import { watchDomainSubjectKey } from '../packages/monitoring/watchlist-context-review.mts';
import { mayDecideForBrand } from '../packages/monitoring/analyst-review-state-store.mts';
import { analystReviewSubjectKey, emptyAnalystReviewStateStore, setAnalystReviewDecision } from '../frontend/src/lib/analysis/analyst-review-state.ts';
import { createCase, updateCase } from '../packages/cases/case-record-operations.mts';
import { buildComparisonLedgerReview, MAX_COMPARISON_LEDGER_INDEX_ITEMS } from '../frontend/src/lib/analysis/comparison-ledger.ts';
import { normalizeWatchlistCollection } from '../packages/workspace/watchlist-store.mts';
import { MAX_WATCHLIST_HISTORY_EVENTS, MAX_WATCHLISTS } from '../packages/contracts/workspace-portability.mts';

const NOW = '2026-08-23T04:00:00.000Z';
const WINDOWS = Object.freeze({
  first: Object.freeze({ id: 'change-window-first', startsAt: '2026-08-23T03:00:00.000Z', endsAt: '2026-08-23T05:00:00.000Z', summary: 'Reviewed DNS maintenance' }),
  second: Object.freeze({ id: 'change-window-second', startsAt: '2026-08-24T03:00:00.000Z', endsAt: '2026-08-24T05:00:00.000Z', summary: 'Reviewed mail maintenance' }),
  inserted: Object.freeze({ id: 'change-window-inserted', startsAt: '2026-08-22T03:00:00.000Z', endsAt: '2026-08-22T05:00:00.000Z', summary: 'Reviewed unrelated maintenance' }),
});

function profile(options: Readonly<{
  reason?: string;
  windows?: readonly Readonly<{ id: string; startsAt: string; endsAt: string; summary: string }>[];
  baselineUpdatedAt?: string;
  note?: string;
}> = {}) {
  return requiredValue(normalizeBrandProfile({
    id: 'projection-profile',
    name: 'Projection profile',
    officialDomains: ['projection.example'],
    desiredPostureBaselines: [{
      domain: 'projection.example',
      approvedChangeWindows: options.windows ?? [WINDOWS.first, WINDOWS.second],
      suppressions: [{
        field: 'nameservers',
        reason: options.reason ?? 'Reviewed maintenance exception',
        expiresAt: '2026-08-23T03:30:00.000Z',
      }],
      note: options.note ?? '',
      updatedAt: options.baselineUpdatedAt ?? '2026-08-22T04:00:00.000Z',
    }],
    createdAt: NOW,
    updatedAt: NOW,
  }));
}

function windowItems(value: ReturnType<typeof profile>) {
  return buildLocalAnalystReviewProjection({ profiles: [value] }, NOW).items
    .filter((item) => item.kind === 'change_window');
}

function itemByTitlePart(items: ReturnType<typeof windowItems>, summary: string) {
  return requiredValue(items.find((item) => item.detail.startsWith(summary)));
}

describe('local analyst Review Item projections', () => {
  test('a saved decision whose subject includes a Brand is recognised as one, and a Case review is not', () => {
    const decided = (item: AnalystReviewItem) => mayDecideForBrand(setAnalystReviewDecision(emptyAnalystReviewStateStore(), item,
      { disposition: 'expected', rationale: 'Reviewed.', reviewedAt: NOW, expiresAt: '2026-09-01T00:00:00.000Z' }));
    const brand = profile(), other = { ...brand, id: 'another-profile' }, domain = 'projection.example';
    const reviews = (value: typeof brand): AnalystReviewItem[] => {
      const items = buildLocalAnalystReviewProjection({ profiles: [value] }, NOW).items;
      return [...items, candidateReviewItem({ domain, matches: [], sources: [] }, value, NOW),
        { ...requiredValue(items[0]), evidenceFamily: 'comparison', subjectKey: watchDomainSubjectKey('Weekly', domain, value.id) }];
    };
    const elsewhere = new Set(reviews(other).map(item => item.subjectKey));
    for (const item of reviews(brand)) assert.deepEqual([elsewhere.has(item.subjectKey), decided(item)], [false, true], item.title);

    // The reviews of a Case are the same whichever Brands it refers to.
    const record = createCase({ domain, evidence: { scanDepth: 'deep', registrar: 'Example registrar' } }, NOW);
    const [linked, unlinked] = [[brand.id], []].map(brandProfileIds => buildAnalystReviewInbox({ cases: [{ ...record, brandProfileIds }] }, NOW).items);
    assert.ok(linked?.length);
    assert.deepEqual(linked.map(item => item.subjectKey), unlinked?.map(item => item.subjectKey));
    for (const item of linked) assert.equal(decided(item), false, item.title);
  });

  test('keeps adjacent Case snapshot reviews distinct and never applies an old ambiguous decision', () => {
    let record = createCase({ domain: 'comparison.example', evidence: { scanDepth: 'deep', registrar: 'Initial registrar' } }, '2026-08-19T00:00:00.000Z');
    for (const day of [20, 21, 22]) record = updateCase([record], record.id, {
      evidence: { scanDepth: 'deep', registrar: `Registrar ${day}` },
    }, `2026-08-${day}T00:00:00.000Z`).record;
    const projection = buildLocalAnalystReviewProjection({ cases: [record] }, NOW);
    const comparisons = projection.items.filter(item => item.kind === 'comparison');
    assert.equal(comparisons.length, 3);
    assert.equal(new Set(comparisons.map(item => item.id)).size, 3);
    assert.equal(new Set(comparisons.map(item => item.subjectKey)).size, 3);
    assert.ok(comparisons.every(item => item.href.includes(record.id)));
    const selected = requiredValue(comparisons[0]);
    const decision = { disposition: 'expected' as const, rationale: 'Reviewed this snapshot pair.', reviewedAt: NOW, expiresAt: '2026-09-01T00:00:00.000Z' };
    const reviewState = setAnalystReviewDecision(emptyAnalystReviewStateStore(), selected, decision);
    const inbox = buildAnalystReviewInbox({ projectedItems: projection.items, projectedAdmissions: [projection.admission], reviewState }, NOW);
    assert.equal(inbox.items.find(item => item.id === selected.id)?.lifecycle.state, 'expected');
    assert.ok(inbox.items.filter(item => item.kind === 'comparison' && item.id !== selected.id).every(item => item.lifecycle.state === 'open'));

    const historical = setAnalystReviewDecision(emptyAnalystReviewStateStore(), {
      ...selected, subjectKey: analystReviewSubjectKey('comparison', ['case', record.id, record.domain, 'temporal']),
    }, decision);
    const reopened = buildAnalystReviewInbox({ projectedItems: projection.items, projectedAdmissions: [projection.admission], reviewState: historical }, NOW);
    assert.equal(reopened.items.filter(item => item.kind === 'orphaned_state').length, 1);
    assert.ok(reopened.items.filter(item => item.kind === 'comparison').every(item => item.lifecycle.state === 'open'));
  });

  test('checks of saved lists never change which other comparisons are shown, below and above the shared limit', () => {
    const history = Array.from({ length: MAX_WATCHLIST_HISTORY_EVENTS }, (_, index) => ({
      checkedAt: new Date(Date.UTC(2026, 7, 20) - index * 86_400_000).toISOString(), mode: 'deep', resultCount: 1, conclusiveCount: 1, changeCount: 1, omittedChanges: 0,
      changes: [{ domain: 'listed.example', field: 'hasMx', before: index % 2 === 0, after: index % 2 === 1 }],
    }));
    const lists = (count: number) => normalizeWatchlistCollection(Object.fromEntries(Array.from({ length: count }, (_, index) =>
      [`List ${index}`, { updatedAt: '2026-08-20T00:00:00.000Z', results: [{ domain: 'listed.example', scanDepth: 'deep' }], baseline: [], history }])));
    let record = createCase({ domain: 'compared.example', evidence: { scanDepth: 'deep', registrar: 'First registrar' } }, '2026-06-01T00:00:00.000Z');
    for (let day = 1; day <= 11; day += 1) record = updateCase([record], record.id, { evidence: { scanDepth: 'deep', registrar: `Registrar ${day}` } }, new Date(Date.UTC(2026, 5, 1 + day)).toISOString()).record;
    const cases = Array.from({ length: 80 }, (_, index) => ({ ...record, id: `case-${index}`, domain: `compared-${index}.example` }));
    // A decision about any comparison makes every saved check be read, as a check with a decision stays in the inbox.
    const elsewhere = requiredValue(buildLocalAnalystReviewProjection({ cases: [{ ...record, id: 'elsewhere' }] }, NOW).items.find(item => item.kind === 'comparison'));
    const reviewState = setAnalystReviewDecision(emptyAnalystReviewStateStore(), elsewhere, { disposition: 'expected', rationale: 'Reviewed elsewhere.', reviewedAt: NOW, expiresAt: '2026-09-01T00:00:00.000Z' });
    const totals = new Set<number>();
    for (const count of [0, 1, 20, MAX_WATCHLISTS]) {
      const watchlists = lists(count), short = buildLocalAnalystReviewProjection({ cases, watchlists }, NOW), whole = buildLocalAnalystReviewProjection({ cases, watchlists, reviewState }, NOW);
      assert.deepEqual(short.items, whole.items, `${count} lists`);
      const { currentSubjectKeys: _short, ...shortAdmission } = short.admission, { currentSubjectKeys: _whole, ...wholeAdmission } = whole.admission;
      assert.deepEqual(shortAdmission, wholeAdmission, `${count} lists`);
      totals.add(Object.values(buildComparisonLedgerReview({ cases, watchlists }).entries).length);
    }
    assert.ok([...totals].some(total => total < MAX_COMPARISON_LEDGER_INDEX_ITEMS) && totals.has(MAX_COMPARISON_LEDGER_INDEX_ITEMS), [...totals].join(', '));
  });

  test('display admission does not orphan a retained decision whose subject still exists', () => {
    const profiles = populatedReviewProfiles();
    const all = profiles.flatMap((entry) => buildLocalAnalystReviewProjection({ profiles: [entry] }, NOW).items);
    assert.equal(all.length, 640);
    const projection = buildLocalAnalystReviewProjection({ profiles }, NOW);
    assert.equal(projection.items.length, 500);
    assert.equal(projection.admission.currentSubjectKeys?.length, 640);
    const visible = new Set(projection.items.map((entry) => entry.subjectKey));
    const omitted = requiredValue(all.find((entry) => !visible.has(entry.subjectKey)));
    const reviewState = setAnalystReviewDecision(emptyAnalystReviewStateStore(), omitted, {
      disposition: 'expected', rationale: 'Reviewed the retained planned change.', reviewedAt: '2026-08-23T00:00:00.000Z', expiresAt: '2026-08-23T01:00:00.000Z',
    });
    const input = { projectedItems: projection.items, reviewState };
    assert.ok(buildAnalystReviewInbox(input, NOW).items.some((entry) => entry.kind === 'orphaned_state'));
    const inbox = buildAnalystReviewInbox({ ...input, projectedAdmissions: [projection.admission] }, NOW);
    assert.ok(!inbox.items.some((entry) => entry.kind === 'orphaned_state'));
  });
  test('projects structured change windows and suppressions with explicit due state', () => {
    const projection = buildLocalAnalystReviewProjection({ profiles: [profile()] }, NOW);
    const window = requiredValue(projection.items.find((item) => (
      item.kind === 'change_window' && item.detail.startsWith(WINDOWS.first.summary)
    )));
    const suppression = requiredValue(projection.items.find((item) => item.kind === 'suppression'));
    assert.equal(window.dueAt, '2026-08-23T03:00:00.000Z');
    assert.equal(suppression.dueAt, '2026-08-23T03:30:00.000Z');
    assert.equal(suppression.completeness, 'complete');
    assert.match(suppression.detail, /changes only analyst triage/iu);
  });

  test('keeps suppression subject identity stable while reviewed material changes', () => {
    const first = requiredValue(buildLocalAnalystReviewProjection({ profiles: [profile({ reason: 'First rationale' })] }, NOW)
      .items.find((item) => item.kind === 'suppression'));
    const changed = requiredValue(buildLocalAnalystReviewProjection({ profiles: [profile({ reason: 'Changed rationale' })] }, NOW)
      .items.find((item) => item.kind === 'suppression'));
    assert.equal(changed.subjectKey, first.subjectKey);
    assert.notEqual(changed.materialFingerprint, first.materialFingerprint);
  });

  test('preserves every unaffected window identity through insertion, deletion and reorder', () => {
    const initial = windowItems(profile());
    const inserted = windowItems(profile({ windows: [WINDOWS.inserted, WINDOWS.first, WINDOWS.second] }));
    const deleted = windowItems(profile({ windows: [WINDOWS.second, WINDOWS.first] }));
    const reordered = windowItems(profile({ windows: [WINDOWS.second, WINDOWS.first] }));
    for (const [summary, expected] of [
      [WINDOWS.first.summary, itemByTitlePart(initial, WINDOWS.first.summary)],
      [WINDOWS.second.summary, itemByTitlePart(initial, WINDOWS.second.summary)],
    ] as const) {
      for (const projection of [inserted, deleted, reordered]) {
        const retained = itemByTitlePart(projection, summary);
        assert.equal(retained.subjectKey, expected.subjectKey);
        assert.equal(retained.materialFingerprint, expected.materialFingerprint);
      }
    }
    assert.notEqual(
      itemByTitlePart(inserted, WINDOWS.inserted.summary).subjectKey,
      itemByTitlePart(inserted, WINDOWS.first.summary).subjectKey,
    );
  });

  test('does not reopen windows or suppressions after an unrelated baseline edit', () => {
    const initial = buildLocalAnalystReviewProjection({ profiles: [profile()] }, NOW).items;
    const edited = buildLocalAnalystReviewProjection({
      profiles: [profile({ baselineUpdatedAt: '2026-08-23T03:59:00.000Z', note: 'Unrelated baseline note.' })],
    }, NOW).items;
    for (const kind of ['change_window', 'suppression'] as const) {
      const expected = initial.filter((item) => item.kind === kind);
      const actual = edited.filter((item) => item.kind === kind);
      assert.deepEqual(actual.map((item) => [item.subjectKey, item.materialFingerprint]).sort(), expected.map((item) => [item.subjectKey, item.materialFingerprint]).sort());
    }
  });

  test('reopens only the materially edited logical row while retaining its durable subject', () => {
    const initial = windowItems(profile());
    const editedFirst = { ...WINDOWS.first, summary: 'Reviewed DNS and DS maintenance' };
    const edited = windowItems(profile({ windows: [editedFirst, WINDOWS.second] }));
    const beforeFirst = itemByTitlePart(initial, WINDOWS.first.summary);
    const afterFirst = itemByTitlePart(edited, editedFirst.summary);
    const beforeSecond = itemByTitlePart(initial, WINDOWS.second.summary);
    const afterSecond = itemByTitlePart(edited, WINDOWS.second.summary);
    assert.equal(afterFirst.subjectKey, beforeFirst.subjectKey);
    assert.notEqual(afterFirst.materialFingerprint, beforeFirst.materialFingerprint);
    assert.equal(afterSecond.subjectKey, beforeSecond.subjectKey);
    assert.equal(afterSecond.materialFingerprint, beforeSecond.materialFingerprint);
  });
});
