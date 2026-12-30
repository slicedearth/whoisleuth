import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import {
  bulkMonitorRecord,
  fromBulkSessionResult,
  reconcileBulkResultProfileContext,
} from '../frontend/src/lib/analysis/bulk-result-model.ts';
import { RISK_MODEL_VERSION } from '../packages/analysis/risk-scoring.mts';
import { compareCaseEvidence, normalizeSnapshot } from '../packages/cases/case-evidence-model.mts';
import { mergeCases } from '../packages/cases/case-migration-model.mts';
import { createCase } from '../packages/cases/case-record-model.mts';
import { buildCaseExport, serializeCaseStore } from '../packages/cases/case-storage-model.mts';
import {
  defensiveIndicatorProvenance,
  isDefensiveIndicatorCandidate,
} from '../packages/interchange/defensive-indicator-export.mts';
import {
  normalizeBulkSessionResult,
  normalizeBulkSessionStore,
} from '../packages/workspace/bulk-session-model.mts';
import { normalizeShortlistRecord } from '../packages/workspace/shortlist-model.mts';
import {
  appendWatchlistScan,
  normalizeWatchlistEntry,
  type WatchlistComparableRecord,
} from '../packages/workspace/watchlist-history.mts';
import { packWatchlistEntry } from '../packages/workspace/watchlist-packed.mts';
import {
  applyReviewedWatchlistUpdate,
  buildWatchlistExport,
  mergeWatchlistStores,
  normalizeWatchlistStore,
  planWatchlistUpdate,
  serializeWatchlistStore,
  type WatchlistCollection,
} from '../packages/workspace/watchlist-store.mts';

type Row = Record<string, unknown>;
type Score = Readonly<{ riskScore?: unknown; riskModelVersion?: unknown }>;

const DOMAIN = 'subject.example';
const COMPLETE = {
  version: 1,
  page: 'complete',
  favicon: 'complete',
  combined: 'complete',
} as const;
const day = (value: number) => `2026-08-0${value}T00:00:00.000Z`;

/**
 * Every form in which a saved score can arrive, and what any reader may make of it. `rescored` is a row from before scores
 * and their models were recorded, which still shows a score that is worked out from its own evidence.
 */
const SUPPLIED: readonly Readonly<{
  label: string;
  supplied: Score;
  read: readonly [score: number | null, model: number | null] | 'rescored';
}>[] = [
  { label: 'a true zero', supplied: { riskScore: 0, riskModelVersion: 7 }, read: [0, 7] },
  { label: 'the highest score', supplied: { riskScore: 100, riskModelVersion: 7 }, read: [100, 7] },
  { label: 'a score without its model', supplied: { riskScore: 40 }, read: [40, null] },
  {
    label: 'a score with an unusable model',
    supplied: { riskScore: 40, riskModelVersion: 'v7' },
    read: [40, null],
  },
  {
    label: 'a withheld score',
    supplied: { riskScore: null, riskModelVersion: null },
    read: [null, null],
  },
  {
    label: 'a withheld score that names a model',
    supplied: { riskScore: null, riskModelVersion: 7 },
    read: [null, null],
  },
  { label: 'a model without its score', supplied: { riskModelVersion: 7 }, read: [null, null] },
  { label: 'neither a score nor a model', supplied: {}, read: 'rescored' },
  {
    label: 'a score far above the limit',
    supplied: { riskScore: 10_001, riskModelVersion: 7 },
    read: [null, null],
  },
  {
    label: 'a score just above the limit',
    supplied: { riskScore: 100.4, riskModelVersion: 7 },
    read: [null, null],
  },
  {
    label: 'a negative score',
    supplied: { riskScore: -1, riskModelVersion: 7 },
    read: [null, null],
  },
  {
    label: 'a score just below zero',
    supplied: { riskScore: -0.4, riskModelVersion: 7 },
    read: [null, null],
  },
  {
    label: 'a score written as text',
    supplied: { riskScore: '80', riskModelVersion: 7 },
    read: [null, null],
  },
  {
    label: 'a score that is no number',
    supplied: { riskScore: Number.NaN, riskModelVersion: 7 },
    read: [null, null],
  },
];

/** What a file can hold: an absent property is left out, and a value that is no number becomes null. */
const inFile = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const scoreOf = (row: { riskScore?: unknown; riskModelVersion?: unknown } | undefined) => [
  row?.riskScore ?? null,
  row?.riskModelVersion ?? null,
];
const checked = (second: number, supplied: Row): WatchlistComparableRecord => ({
  domain: DOMAIN,
  scanDepth: 'deep',
  availability: 'registered',
  hasPasswordField: true,
  observedAt: day(second),
  ...supplied,
});
const reopened = (lists: WatchlistCollection) =>
  normalizeWatchlistStore(JSON.parse(serializeWatchlistStore(lists))).watchlists;

describe('a saved score keeps its meaning in Monitor', () => {
  for (const { label, supplied, read } of SUPPLIED) {
    test(`${label} is read the same way from a handoff, an import, a packed file and a reopened list`, () => {
      const row = checked(1, supplied),
        saved = inFile(row);
      const entry = {
        updatedAt: day(1),
        results: [saved],
        baseline: [saved],
        history: [],
        domainMetadata: [],
      };
      const plan = planWatchlistUpdate({}, 'Review', [row], 'deep', 'replace');
      const handedOff = applyReviewedWatchlistUpdate({}, plan, day(1)).watchlists;
      const imported = (version: number, watchlists: Row) =>
        mergeWatchlistStores({}, { schema: 'whoisleuth.watchlists', version, watchlists })
          .watchlists;
      // The packed copy is written from the raw row, as a damaged or foreign file would hold it.
      const packed = packWatchlistEntry(
        { ...normalizeWatchlistEntry(entry), results: [saved], baseline: [saved] } as never,
        { remaining: 1_000_000, cells: 1_000_000 },
      );
      const lists: Record<string, WatchlistCollection> = {
        handoff: handedOff,
        reopened: reopened(handedOff),
        'an earlier file': imported(8, { Review: entry }),
        'a packed file': imported(9, { Review: inFile(packed) }),
        'its own export': imported(9, buildWatchlistExport(handedOff, day(2)).watchlists),
      };
      for (const [path, { Review }] of Object.entries(lists)) {
        const rows = [Review!.results[0], Review!.baseline[0]];
        if (read === 'rescored') {
          assert.equal(typeof rows[0]!.riskScore, 'number', path);
          assert.equal(rows[0]!.riskModelVersion, RISK_MODEL_VERSION, path);
        } else assert.deepEqual(rows.map(scoreOf), [read, read], path);
      }
    });

    test(`${label} never becomes a conclusive change between two complete checks`, () => {
      const complete = { webCollectionQuality: COMPLETE };
      let lists: WatchlistCollection = {};
      const changes: (readonly [before: unknown, after: unknown, model: unknown])[][] = [];
      const check = (second: number, score: Row) => {
        const result = appendWatchlistScan(lists.Review ?? null, [checked(second, score)], {
          mode: 'deep',
          checkedAt: day(second),
        });
        lists = reopened({ Review: result.entry });
        changes.push(
          result.changes
            .filter(({ field }) => field === 'riskScore')
            .map(({ before, after, riskModelVersion }) => [before, after, riskModelVersion]),
        );
      };
      check(1, { ...complete, riskScore: 20, riskModelVersion: 7 });
      check(2, { ...(read === 'rescored' ? {} : complete), ...supplied });
      check(3, { ...complete, riskScore: 90, riskModelVersion: 7 });
      const [score, model] = read === 'rescored' ? [null, null] : read;
      assert.deepEqual(
        changes,
        score !== null && model === 7
          ? [[], [[20, score, 7]], [[score, 90, 7]]]
          : // A score without its model replaces the last known one, so nothing can be compared with it.
            score !== null
            ? [[], [], []]
            : [[], [], [[20, 90, 7]]],
      );
      const stored = lists.Review!;
      assert.equal(
        stored.history
          .flatMap((event) => event.changes)
          .filter(({ field }) => field === 'riskScore').length,
        changes.flat().length,
      );
    });
  }

  test('a stored change with an impossible score is not shown as a change of the score', () => {
    const history = (after: number) => [
      {
        checkedAt: day(2),
        mode: 'deep',
        resultCount: 1,
        conclusiveCount: 1,
        changeCount: 1,
        omittedChanges: 0,
        changes: [
          {
            domain: DOMAIN,
            field: 'riskScore',
            before: 20,
            after,
            kind: 'high_risk',
            tone: 'danger',
            observedAt: day(2),
            riskModelVersion: 7,
          },
        ],
      },
    ];
    const read = (after: number) =>
      normalizeWatchlistEntry({
        updatedAt: day(2),
        results: [checked(2, { riskScore: null, riskModelVersion: null })],
        history: history(after),
      }).history[0]!;
    assert.deepEqual(
      read(90).changes.map(({ before, after }) => [before, after]),
      [[20, 90]],
    );
    for (const after of [10_001, -1]) {
      assert.deepEqual(read(after).changes, []);
      // The record that something changed stays.
      assert.equal(read(after).changeCount, 1);
    }
  });

  test('a score from an incomplete check stays incomparable after a complete check that has none', () => {
    const partial = {
      version: 1,
      page: 'partial',
      favicon: 'complete',
      combined: 'partial',
    } as const;
    const scan = (previous: WatchlistCollection, second: number, row: Row) => {
      const { entry, changes } = appendWatchlistScan(
        previous.Review ?? null,
        [checked(second, row)],
        { mode: 'deep', checkedAt: day(second) },
      );
      return {
        lists: reopened({ Review: entry }),
        scores: changes
          .filter(({ field }) => field === 'riskScore')
          .map(({ before, after }) => [before, after]),
      };
    };
    const first = scan({}, 1, {
      webCollectionQuality: partial,
      riskScore: 40,
      riskModelVersion: 7,
    });
    const withheld = scan(first.lists, 2, {
      webCollectionQuality: COMPLETE,
      riskScore: null,
      riskModelVersion: null,
    });
    const third = scan(withheld.lists, 3, {
      webCollectionQuality: COMPLETE,
      riskScore: 75,
      riskModelVersion: 7,
    });
    assert.deepEqual([withheld.scores, third.scores], [[], []]);
    // From here on, two complete checks compare as usual.
    assert.deepEqual(
      scan(third.lists, 4, { webCollectionQuality: COMPLETE, riskScore: 30, riskModelVersion: 7 })
        .scores,
      [[75, 30]],
    );
  });

  test('a published Bulk session whose scores are missing gains none in Monitor', () => {
    const archive = JSON.parse(
      readFileSync(
        new URL('./fixtures/workspace-source-provenance-v8-public.json', import.meta.url),
        'utf8',
      ),
    ) as { sections: { bulkSessions: unknown } };
    const rows = normalizeBulkSessionStore(archive.sections.bulkSessions).sessions[0]!.results.map(
      (row) =>
        reconcileBulkResultProfileContext(fromBulkSessionResult(row), {
          sourceState: 'ready',
          activeProfileId: null,
          profileUpdatedAt: null,
          limitation: '',
        }),
    );
    assert.deepEqual(
      rows.map(({ risk, availability }) => [risk, availability]),
      [
        [null, 'registered'],
        [null, 'registered'],
      ],
    );
    const plan = planWatchlistUpdate({}, 'Review', rows.map(bulkMonitorRecord), 'deep', 'replace');
    const { Review } = reopened(applyReviewedWatchlistUpdate({}, plan, day(1)).watchlists);
    assert.deepEqual(
      [...Review!.results, ...Review!.baseline].map(scoreOf),
      Array(4).fill([null, null]),
    );
  });
});

describe('a saved score keeps its meaning beside Monitor', () => {
  for (const { label, supplied, read } of SUPPLIED) {
    // Only Monitor holds rows from before scores were recorded. Every other record without a score has none.
    const [score, model] = read === 'rescored' ? [null, null] : read;

    test(`${label} is read the same way by a Case, its export and a comparison`, () => {
      const evidence = (second: number, value: Score) => ({
        capturedAt: day(second),
        scanDepth: 'deep',
        webCollectionQuality: COMPLETE,
        availability: 'registered',
        ...value,
      });
      const earlier = normalizeSnapshot(evidence(1, { riskScore: 20, riskModelVersion: 7 }), {
        caseDomain: DOMAIN,
      })!;
      const record = createCase(
        { domain: DOMAIN, source: 'lookup', evidence: evidence(2, supplied) },
        day(2),
      );
      const stored = JSON.parse(serializeCaseStore([record])) as { cases: Row[] };
      const foreign = structuredClone(stored);
      Object.assign(
        (foreign.cases[0]!.evidenceHistory as Row[])[0]!,
        { riskScore: undefined, riskModelVersion: undefined },
        supplied,
      );
      const portable = buildCaseExport([record], day(3)) as unknown as Row;
      for (const [path, document] of Object.entries({
        stored,
        foreign: inFile(foreign),
        portable,
      })) {
        const { evidenceHistory } = mergeCases([], document).cases[0]!;
        const [snapshot] = evidenceHistory;
        assert.deepEqual(scoreOf(snapshot), [score, model], path);
        assert.deepEqual(
          compareCaseEvidence(earlier, snapshot)
            .filter(({ field }) => field === 'riskScore')
            .map(({ before, after }) => [before, after]),
          score !== null && model === 7 ? [[20, score]] : [],
          path,
        );
      }
    });

    test(`${label} is read the same way by the shortlist, a Bulk session and an indicator`, () => {
      const row = { domain: DOMAIN, scanDepth: 'deep', availability: 'registered' };
      assert.deepEqual(scoreOf(normalizeShortlistRecord({ ...row, ...supplied })!), [score, model]);
      const profileContext = {
        sourceState: 'ready',
        activeProfileId: null,
        profileUpdatedAt: null,
        limitation: '',
      };
      const { riskScore: risk, riskModelVersion } = supplied;
      const session = normalizeBulkSessionResult({
        ...row,
        status: 'complete',
        profileContext,
        risk,
        riskModelVersion,
      })!;
      assert.equal(session.risk, score);
      const indicator = { ...row, profileContext, ...supplied };
      assert.equal(defensiveIndicatorProvenance(indicator).riskScore, score);
      assert.equal(isDefensiveIndicatorCandidate(indicator), score === 100);
    });
  }

  test('an indicator does not replace a withheld risk with another copy of the score', () => {
    const row = {
      domain: DOMAIN,
      availability: 'registered',
      profileContext: { sourceState: 'ready' },
      risk: null,
      riskScore: 90,
    };
    assert.equal(defensiveIndicatorProvenance(row).riskScore, null);
    assert.equal(isDefensiveIndicatorCandidate(row), false);
    assert.equal(isDefensiveIndicatorCandidate({ ...row, risk: 90 }), true);
  });

  test('risk factors stay readable without the score or model that they came with', () => {
    const snapshot = (value: Score) =>
      normalizeSnapshot(
        {
          capturedAt: day(1),
          scanDepth: 'deep',
          webCollectionQuality: COMPLETE,
          availability: 'registered',
          riskFactors: [{ label: 'Base', points: 6 }],
          ...value,
        },
        { caseDomain: DOMAIN },
      )!;
    const valid = snapshot({ riskScore: 80, riskModelVersion: 7 });
    // The model still describes the factors when only the score was withheld. It cannot vouch for an impossible one.
    for (const [value, model] of [
      [null, 7],
      [undefined, 7],
      [10_001, null],
      [-1, null],
    ] as const) {
      const read = snapshot({ riskScore: value, riskModelVersion: 7 });
      assert.deepEqual(
        [read.riskScore, read.riskModelVersion, read.riskFactors.length],
        [null, model, 1],
      );
      assert.deepEqual(compareCaseEvidence(valid, read), []);
      assert.deepEqual(compareCaseEvidence(read, valid), []);
    }
  });
});
