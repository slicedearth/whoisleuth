// What the evidence in a released file means, whichever version reads it. The files were written once by that release, and
// every expected line was worked out by hand from the answers behind them. Never write one of these files again with a
// current writer, and never change a digest or an expected line to make a test pass: a difference here is a change of
// meaning for evidence that people already hold. A later release adds its own folder beside these.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { buildCliLookupBrief } from '../cli/lookup-brief.mts';
import {
  bulkMonitorRecord,
  fromBulkSessionResult,
  toBulkSessionResult,
} from '../frontend/src/lib/analysis/bulk-result-model.ts';
import { parseLookupEvidenceReplay } from '../lib/lookup-evidence-replay.mts';
import { caseEvidenceTimeline } from '../packages/cases/case-evidence-model.mts';
import {
  compareCaseHandoffCopies,
  readCaseHandoffCopy,
} from '../packages/cases/case-handoff-comparison.mts';
import { mergeCases, normalizeCaseStore } from '../packages/cases/case-migration-model.mts';
import type { CaseRecord } from '../packages/cases/case-record-contracts.mts';
import { updateCase } from '../packages/cases/case-record-operations.mts';
import { buildCaseExport, serializeCaseStore } from '../packages/cases/case-storage-model.mts';
import {
  areBulkRiskScoresComparable,
  buildBulkSessionExport,
  mergeBulkSessions,
  normalizeBulkSessionStore,
  serializeBulkSessionStore,
  type BulkSession,
} from '../packages/workspace/bulk-session-model.mts';
import {
  mergeReadyWorkspaceArchiveData,
  readWorkspaceArchive,
} from '../packages/workspace/workspace-archive.mts';
import {
  appendWatchlistScan,
  projectWatchlistDomainHistory,
  watchlistChangeLabel,
  watchlistOutstanding,
  type WatchlistChange,
  type WatchlistComparableRecord,
} from '../packages/workspace/watchlist-history.mts';
import {
  applyReviewedWatchlistUpdate,
  buildWatchlistExport,
  mergeWatchlistStores,
  normalizeWatchlistStore,
  planWatchlistUpdate,
  serializeWatchlistStore,
  type WatchlistCollection,
} from '../packages/workspace/watchlist-store.mts';
import { recheckFacts } from './support/evidence-consumers.mts';

type Json = Record<string, any>;
type Lines = readonly string[];

const FILES = {
  'lookup-saved.json': {
    digest: '1db9dc42099f6ac2acfdcc0fce7641c08ab6bf2a9086d79f795da2a259ef138f',
    format: ['whoisleuth.cli.lookup', 3],
  },
  'lookup-export.json': {
    digest: 'cf9e3b718a0d0ddcd6888690963a0c910fd1a4aeda825eeb657c181b452be1ab',
    format: ['whoisleuth.lookup-evidence', 33],
  },
  'case-export.json': {
    digest: '25ffccf4fab8fde02761c218e8348f5cd1911aa7b6da4c73680b273d0c86210a',
    format: [undefined, 24],
  },
  'bulk-sessions.json': {
    digest: '599ede55b4352259fa953a04300fd44bb3b762065a809032106d5c5842a8099d',
    format: ['whoisleuth.bulk-sessions', 8],
  },
  'watchlists.json': {
    digest: 'e7df1fdb0bbc9556b015a6ba11e486cd706a4d6e5981c40c9ef02aa4d92a980e',
    format: ['whoisleuth.watchlists', 9],
  },
  'workspace-archive.json': {
    digest: '87c9011e65695b517d671f0f86293ae9edb5e228fced603c4d4def72462dd9b1',
    format: ['whoisleuth.workspace-archive', 10],
  },
} as const;
type File = keyof typeof FILES;
const textOf = (file: File) =>
  readFileSync(new URL(`./fixtures/evidence-release-3.0.0/${file}`, import.meta.url), 'utf8');
const documentOf = (file: File): Json => JSON.parse(textOf(file));

const NOW = '2026-11-01T00:00:00.000Z';
const LIST = 'Release evidence';
/** A day of August 2026, with the hour or second only where it is not midnight. */
const clock = (time: unknown): string =>
  typeof time !== 'string'
    ? 'undated'
    : time
        .replace(/^2026-08-(\d\d)T(?:00:00:00\.000Z$)?/u, 'day $1 ')
        .replace(/\.000Z$/u, '')
        .trim();
/** Found, absent and unknown are three answers. Nothing else may be read as one of them. */
const flag = (value: unknown): string =>
  value === true
    ? 'found'
    : value === false
      ? 'absent'
      : value === null || value === undefined
        ? 'unknown'
        : 'invalid';
const score = (value: unknown, model: unknown): string =>
  value === null || value === undefined
    ? 'no score'
    : `score ${value} by ${model === null || model === undefined ? 'an unknown model' : `model ${model}`}`;

const REGISTRY_VALUES = {
  registrar: 'Registry Registrar',
  created: '2001-01-01T00:00:00.000Z',
  expires: '2031-01-01T00:00:00.000Z',
} as const;

/* Lookup: the registry answered at second 1 and WHOIS at second 4. DNS answered at second 5, without an answer for DMARC. */

const BRIEF: Lines = [
  `registrar: ${REGISTRY_VALUES.registrar}, rdap success, day 02 00:00:01`,
  `created: ${REGISTRY_VALUES.created}, rdap success, day 02 00:00:01`,
  `expires: ${REGISTRY_VALUES.expires}, rdap success, day 02 00:00:01`,
  'name-servers: ns1.registry.example, ns2.registry.example, rdap success, day 02 00:00:01',
  'mail-exchanger: Observed, dns partial, day 02 00:00:05',
  'spf: Not observed in retained DNS evidence, dns partial, day 02 00:00:05',
];
const REPLAY: Lines = [
  'dns.a: 192.0.2.10, dns success, complete, day 02 00:00:05',
  'dns.aaaa: No data for this record type (NODATA), dns not_found, complete, day 02 00:00:05',
  `registration.registrar: ${REGISTRY_VALUES.registrar}, rdap success, unstated, day 02 00:00:01`,
  `registration.created: ${REGISTRY_VALUES.created}, rdap success, unstated, day 02 00:00:01`,
  `registration.expires: ${REGISTRY_VALUES.expires}, rdap success, unstated, day 02 00:00:01`,
  'registration.nameservers: ns1.registry.example, ns2.registry.example, rdap success, unstated, day 02 00:00:01',
];
/** The two sources of the registration keep their own clocks, and neither takes the time of the export. */
const REPLAY_SOURCES: Lines = [
  'rdap: success, day 02 00:00:01',
  'whois: complete, day 02 00:00:04',
  'dns: partial, day 02 00:00:05',
];
const RECHECK_FROM_EXPORT: Lines = [
  'dns.a: 192.0.2.10, DNS complete, day 02 00:00:05',
  'dns.aaaa: No data for this record type (NODATA), DNS complete, day 02 00:00:05',
  `registration.registrar: ${REGISTRY_VALUES.registrar}, Registry RDAP complete, day 02 00:00:01`,
  `registration.created: ${REGISTRY_VALUES.created}, Registry RDAP complete, day 02 00:00:01`,
  `registration.expires: ${REGISTRY_VALUES.expires}, Registry RDAP complete, day 02 00:00:01`,
];
/** A saved Lookup holds more. The mail answers depend on a set of queries, one of which failed, and DMARC stays unknown. */
const RECHECK_FROM_SAVED: Lines = [
  ...RECHECK_FROM_EXPORT,
  'dns.mx: mx.subject.example, DNS partial, day 02 00:00:05',
  'dns.spf: Not observed, DNS partial, day 02 00:00:05',
  'dns.dmarc: unknown, DNS partial, day 02 00:00:05',
];

const readBrief = (saved: string): string[] =>
  buildCliLookupBrief(saved, NOW)
    .facts.filter(({ id }) => BRIEF.some((line) => line.startsWith(`${id}:`)))
    .map(
      ({ id, value, source }) =>
        `${id}: ${value}, ${source.id} ${source.state}, ${clock(source.observedAt)}`,
    );
async function readReplay(exported: string) {
  const { facts, sources } = await parseLookupEvidenceReplay(exported, {
    includePublishedNameservers: true,
  });
  const complete = (value: unknown) =>
    value === true ? 'complete' : value === false ? 'incomplete' : 'unstated';
  return {
    facts: facts
      .filter(({ id }) => REPLAY.some((line) => line.startsWith(`${id}:`)))
      .map(
        ({ id, value, sourceId, sourceState, sourceComplete }) =>
          `${id}: ${value}, ${sourceId} ${sourceState}, ${complete(sourceComplete)}, ${clock(sources.find((source) => source.id === sourceId)?.observedAt)}`,
      ),
    sources: sources
      .filter(({ id }) => ['rdap', 'whois', 'dns'].includes(id))
      .map(({ id, state, observedAt }) => `${id}: ${state}, ${clock(observedAt)}`),
  };
}
const readRecheck = async (text: string): Promise<string[]> =>
  (await recheckFacts(text)).facts
    .filter(({ field }) => RECHECK_FROM_SAVED.some((line) => line.startsWith(`${field}:`)))
    .map(
      ({ field, value, source, completeness, observedAt }) =>
        `${field}: ${value || 'unknown'}, ${source} ${completeness}, ${clock(observedAt)}`,
    );

/* Case: three checks by two risk models, four checkpoints and two decisions. */

const CASE: Lines = [
  'check on day 01: score 80 by model 8, MX absent, SPF absent, DMARC unknown',
  'check on day 02: score 0 by model 9, MX found, SPF absent, DMARC unknown',
  'check on day 03: no score, MX found, SPF unknown, DMARC unknown',
  // The two scores come from different models, and a check without a score or an answer changes neither.
  'day 02 against the check before it: hasMx false to true; not comparable: risk-model',
  'day 03 against the check before it: nothing; not comparable: risk-model',
  'checkpoint pin-registrar: Registry Registrar, Registry RDAP success, complete, day 02, saved day 02 01:00:00',
  'checkpoint pin-other-registrar: Directory Registrar, WHOIS success, unknown, undated, saved day 02 01:00:00',
  'checkpoint pin-aaaa: No data for this record type (NODATA), DNS not_found, complete, day 02, saved day 02 01:00:00',
  'checkpoint pin-mx: mx.subject.example, DNS success, partial, day 02, saved day 02 01:00:00',
  'decision decision-first on day 02 02:00:00: Wait for the next check (low), from pin-mx',
  'decision decision-second on day 03 02:00:00: Report to the registrar (high), from pin-registrar and pin-aaaa',
];

function readCase(record: CaseRecord): string[] {
  const timeline = [...caseEvidenceTimeline(record.evidenceHistory)].sort((left, right) =>
    left.snapshot.capturedAt.localeCompare(right.snapshot.capturedAt),
  );
  return [
    ...timeline.map(
      ({ snapshot }) =>
        `check on ${clock(snapshot.capturedAt)}: ${score(snapshot.riskScore, snapshot.riskModelVersion)}, MX ${flag(snapshot.hasMx)}, SPF ${flag(snapshot.hasSpf)}, DMARC ${flag(snapshot.hasDmarc)}`,
    ),
    ...timeline
      .slice(1)
      .map(
        ({ snapshot, changes, incomparableReasons }) =>
          `${clock(snapshot.capturedAt)} against the check before it: ${(changes ?? []).map(({ field, before, after }) => `${field} ${before} to ${after}`).join(' and ') || 'nothing'}; not comparable: ${incomparableReasons.join(' and ') || 'nothing'}`,
      ),
    ...record.evidencePins.map(
      ({ id, value, source, sourceState, completeness, observedAt, createdAt }) =>
        `checkpoint ${id}: ${value}, ${source} ${sourceState}, ${completeness}, ${clock(observedAt)}, saved ${clock(createdAt)}`,
    ),
    ...record.decisions.map(
      ({ id, createdAt, summary, confidence, evidencePinIds }) =>
        `decision ${id} on ${clock(createdAt)}: ${summary} (${confidence}), from ${evidencePinIds.join(' and ')}`,
    ),
  ];
}
const readCaseFile = (document: unknown): string[] => readCase(mergeCases([], document).cases[0]!);

/* Bulk: one dated row, one that only has a time of receipt, one without any time and one that failed. */

const BULK: Lines = [
  'observed.example: complete, observed day 02, registered by Registry Registrar (rdap), score 80 by model 9, MX found, SPF absent, DMARC unknown, web complete, rdap complete at day 02 and dns complete at day 02',
  'receipt.example: complete, received day 02 01:00:00, registered by Registry Registrar (rdap), score 80 by model 8, MX found, SPF absent, DMARC unknown, web partial, rdap complete at undated and dns partial at undated',
  'undated.example: complete, undated, registered by Directory Registrar (whois), no score, MX unknown, SPF unknown, DMARC unknown, web complete, rdap not_found at undated and whois complete at undated and dns error at undated',
  'failed.example: error, undated, error by — (no source), no score, MX unknown, SPF unknown, DMARC unknown, web unknown, rdap error at undated and dns skipped at undated',
];

const checkTime = ({ observedAt, observedAtBasis }: Json): string =>
  observedAt
    ? `${observedAtBasis === 'receipt' ? 'received' : 'observed'} ${clock(observedAt)}`
    : 'undated';
const readBulk = (sessions: readonly BulkSession[]): string[] =>
  sessions[0]!.results.map((row) =>
    [
      `${row.domain}: ${row.status}`,
      checkTime(row),
      `${row.availability} by ${row.registrar} (${row.registrationSource ?? 'no source'})`,
      score(row.risk, row.riskModelVersion),
      `MX ${flag(row.hasMx)}`,
      `SPF ${flag(row.hasSpf)}`,
      `DMARC ${flag(row.hasDmarc)}`,
      `web ${row.webCollectionQuality?.combined ?? 'unstated'}`,
      row.sourceCoverage
        .map(({ source, state, observedAt }) => `${source} ${state} at ${clock(observedAt)}`)
        .join(' and '),
    ].join(', '),
  );
const readBulkFile = (document: unknown): string[] =>
  readBulk(mergeBulkSessions([], document).sessions);

/* Monitor: two checks. The second gave one member only a time of receipt and another publisher. */

const MONITOR: Lines = [
  'observed.example: observed day 02, Registry Registrar (rdap), score 80 by model 9, MX found, SPF found, DMARC unknown',
  'receipt.example: received day 02, Directory Registrar (whois), score 20 by model 9, MX absent, SPF absent, DMARC unknown',
  'undated.example: undated, no registrar (no source), no score, MX unknown, SPF unknown, DMARC unknown',
  // The registry's last value is kept apart from the value that another publisher gave.
  'last known for observed.example: Registry Registrar (rdap), score 80 by model 9',
  'last known for receipt.example: Registry Registrar (rdap), score 20 by model 9',
  'last known for undated.example: no registrar (no source), no score',
  'change in the check of day 01: observed.example Risk score (model not recorded) 10 to 20, time not recorded',
  'change in the check of day 02: observed.example SPF false to true, day 02',
  'change in the check of day 02: observed.example Risk score (model v9) 20 to 80, day 02',
  // A receipt orders the check, but does not date the change. The scores of two models are not a change at all.
  'change in the check of day 02: receipt.example MX true to false, undated',
  'awaiting review: observed.example hasSpf false to true, seen day 02',
  'awaiting review: observed.example riskScore 20 to 80 by model 9, seen day 02',
  'awaiting review: receipt.example hasMx true to false, undated and recorded by day 02',
];

function readMonitor(lists: WatchlistCollection): string[] {
  const entry = lists[LIST]!;
  const registrar = (row: Json) =>
    `${row.registrarName ?? 'no registrar'} (${row.registrationFieldSources?.registrarName ?? row.registrationSource ?? 'no source'})`;
  return [
    ...entry.results.map(
      (row) =>
        `${row.domain}: ${checkTime(row)}, ${registrar(row)}, ${score(row.riskScore, row.riskModelVersion)}, MX ${flag(row.hasMx)}, SPF ${flag(row.hasSpf)}, DMARC ${flag(row.hasDmarc)}`,
    ),
    ...entry.baseline.map(
      (row) =>
        `last known for ${row.domain}: ${registrar(row)}, ${score(row.riskScore, row.riskModelVersion)}`,
    ),
    ...entry.results.flatMap(({ domain }) =>
      projectWatchlistDomainHistory(entry, domain)!.events.flatMap(({ checkedAt, groups }) =>
        groups.flatMap(({ changes }) =>
          changes.map(
            (change) =>
              `change in the check of ${clock(checkedAt)}: ${domain} ${watchlistChangeLabel(change)} ${change.before} to ${change.after}, ${change.observedAt === undefined ? 'time not recorded' : clock(change.observedAt)}`,
          ),
        ),
      ),
    ),
    ...watchlistOutstanding(entry).members.flatMap(({ domain, changes }) =>
      changes.flatMap(({ field, before, riskModelVersion, steps }) =>
        steps.map(
          ({ value, at, recordedBy }) =>
            `awaiting review: ${domain} ${field} ${before} to ${value}${riskModelVersion ? ` by model ${riskModelVersion}` : ''}, ${at ? `seen ${clock(at)}` : `undated and recorded by ${clock(recordedBy)}`}`,
        ),
      ),
    ),
  ];
}
const readMonitorFile = (document: unknown): string[] =>
  readMonitor(mergeWatchlistStores({}, document).watchlists);

/** An import keeps the evidence of a Bulk session, but not a score that depended on the Brand Profile of its workspace. */
const BULK_IMPORTED: Lines = BULK.map((line) =>
  line.replace(/score 80 by model [89]/u, 'no score'),
);
const sorted = (lines: Lines): string[] => [...lines].sort();
const storedSessions = (document: unknown) => normalizeBulkSessionStore(document).sessions;
const importedCases = (document: unknown): CaseRecord[] => mergeCases([], document).cases;
const importedLists = (document: unknown): WatchlistCollection =>
  mergeWatchlistStores({}, document).watchlists;

const reopenedLists = (lists: unknown): WatchlistCollection =>
  normalizeWatchlistStore(JSON.parse(serializeWatchlistStore(lists))).watchlists;

describe('files written by 3.0.0', () => {
  for (const [file, { digest, format }] of Object.entries(FILES) as [
    File,
    (typeof FILES)[File],
  ][]) {
    test(`${file} is the file that the release wrote`, () => {
      const document = documentOf(file);
      assert.equal(createHash('sha256').update(textOf(file)).digest('hex'), digest);
      assert.deepEqual([document.schema, document.version ?? document.schemaVersion], format);
    });
  }
});

describe('a saved Lookup from 3.0.0', () => {
  test('keeps the source, state and own time of each answer in the command-line brief', () => {
    assert.deepEqual(readBrief(textOf('lookup-saved.json')), BRIEF);
  });
  test('replays from its export with the same sources, states and times', async () => {
    const { facts, sources } = await readReplay(textOf('lookup-export.json'));
    assert.deepEqual(facts, REPLAY);
    assert.deepEqual(sources, REPLAY_SOURCES);
  });
  test('answers a Case recheck from either file, with an unknown answer kept unknown', async () => {
    assert.deepEqual(
      sorted(await readRecheck(textOf('lookup-saved.json'))),
      sorted(RECHECK_FROM_SAVED),
    );
    assert.deepEqual(
      sorted(await readRecheck(textOf('lookup-export.json'))),
      sorted(RECHECK_FROM_EXPORT),
    );
  });
});

describe('a Case from 3.0.0', () => {
  test('keeps its evidence, decisions and models through import, storage and another export', () => {
    const cases = importedCases(documentOf('case-export.json'));
    assert.deepEqual(readCase(cases[0]!), CASE);
    const reopened = normalizeCaseStore(JSON.parse(serializeCaseStore(cases))).cases;
    assert.deepEqual(readCase(reopened[0]!), CASE);
    assert.deepEqual(
      readCaseFile(JSON.parse(JSON.stringify(buildCaseExport(reopened, NOW)))),
      CASE,
    );
  });
  test('compares with its own later export as the same evidence and decisions', async () => {
    const bytes = (value: string) => new TextEncoder().encode(value);
    const file = textOf('case-export.json');
    const later = buildCaseExport(importedCases(JSON.parse(file)), NOW);
    const { rows } = compareCaseHandoffCopies(
      await readCaseHandoffCopy(bytes(file)),
      await readCaseHandoffCopy(bytes(JSON.stringify(later))),
    );
    const held = rows.filter(({ field }) =>
      ['evidenceHistory', 'evidencePins', 'decisions'].includes(field),
    );
    assert.equal(held.length, 3 + 4 + 2);
    assert.deepEqual(
      held.filter(({ state }) => state !== 'unchanged'),
      [],
    );
  });
  test('adds a later decision after the earlier ones, and importing the file again takes none away', () => {
    const cases = importedCases(documentOf('case-export.json'));
    const { cases: decided } = updateCase(
      cases,
      cases[0]!.id,
      {
        decision: {
          summary: 'Close the review',
          rationale: 'The name was removed.',
          confidence: 'medium',
          confidenceBasis: 'A later check.',
          evidencePinIds: ['pin-registrar'],
        },
      },
      '2026-08-05T00:00:00.000Z',
    );
    const again = mergeCases(decided, documentOf('case-export.json')).cases;
    for (const [name, record] of [
      ['decided', decided[0]!],
      ['imported again', again[0]!],
    ] as const) {
      assert.deepEqual(readCase(record).slice(0, CASE.length), CASE, name);
      assert.deepEqual(
        record.decisions
          .slice(2)
          .map(({ summary, createdAt }) => `${summary} on ${clock(createdAt)}`),
        ['Close the review on day 05'],
        name,
      );
    }
  });
});

describe('Bulk sessions from 3.0.0', () => {
  test('keep each time, its basis, the sources and the unknown answers through storage and another export', () => {
    const sessions = storedSessions(documentOf('bulk-sessions.json'));
    assert.deepEqual(readBulk(sessions), BULK);
    assert.deepEqual(
      readBulk(storedSessions(JSON.parse(serializeBulkSessionStore(sessions)))),
      BULK,
    );
    assert.deepEqual(
      readBulk(storedSessions(JSON.parse(JSON.stringify(buildBulkSessionExport(sessions, NOW))))),
      BULK,
    );
    assert.deepEqual(readBulkFile(documentOf('bulk-sessions.json')), BULK_IMPORTED);
  });
  test('compare two scores only when one known model gave both from complete collections', () => {
    const [observed, received, undated] = storedSessions(documentOf('bulk-sessions.json'))[0]!
      .results;
    const scored = (row: typeof observed, change: Json) => ({ ...row!, ...change });
    assert.equal(areBulkRiskScoresComparable(observed!, scored(observed, { risk: 20 })), true);
    for (const [name, row] of [
      ['another model', scored(observed, { risk: 20, riskModelVersion: 8 })],
      ['an unknown model', scored(observed, { risk: 20, riskModelVersion: null })],
      ['an incomplete collection', received!],
      ['no score', undated!],
    ] as const) {
      assert.equal(areBulkRiskScoresComparable(observed!, row), false, name);
    }
  });
  test('go to Monitor with a receipt still a receipt and an undated row still undated', () => {
    const rows = storedSessions(documentOf('bulk-sessions.json'))[0]!
      .results.filter(({ status }) => status === 'complete')
      .map((row) =>
        bulkMonitorRecord(fromBulkSessionResult(toBulkSessionResult(fromBulkSessionResult(row)))),
      );
    const saved = applyReviewedWatchlistUpdate(
      {},
      planWatchlistUpdate({}, LIST, rows, 'deep', 'merge'),
      '2026-08-05T00:00:00.000Z',
    ).watchlists;
    const reopened = reopenedLists(saved);
    assert.deepEqual(readMonitor(reopened), [
      'observed.example: observed day 02, Registry Registrar (rdap), score 80 by model 9, MX found, SPF absent, DMARC unknown',
      // Its DNS answer was incomplete, so Monitor does not take the mail records from it.
      'receipt.example: received day 02 01:00:00, Registry Registrar (rdap), score 80 by model 8, MX unknown, SPF unknown, DMARC unknown',
      'undated.example: undated, Directory Registrar (whois), no score, MX unknown, SPF unknown, DMARC unknown',
      'last known for observed.example: Registry Registrar (rdap), score 80 by model 9',
      'last known for receipt.example: Registry Registrar (rdap), score 80 by model 8',
      'last known for undated.example: Directory Registrar (whois), no score',
    ]);
  });
});

/** The next check of a member, and the changes that it may report. Its other answers repeat the last check. */
const NEXT: readonly (readonly [
  name: string,
  domain: string,
  answer: Partial<WatchlistComparableRecord>,
  changes: Lines,
])[] = [
  [
    'the same model gives another score',
    'observed.example',
    { riskScore: 20 },
    ['Risk score (model v9) 80 to 20, day 06'],
  ],
  [
    'a later model gives another score',
    'observed.example',
    { riskScore: 20, riskModelVersion: 10 },
    [],
  ],
  ['a score names no model', 'observed.example', { riskScore: 20, riskModelVersion: null }, []],
  ['a score is withheld', 'observed.example', { riskScore: null, riskModelVersion: null }, []],
  ['an answer is absent', 'observed.example', { hasSpf: false }, ['SPF true to false, day 06']],
  ['an answer is unknown', 'observed.example', { hasSpf: null }, []],
  ['an unknown answer is found', 'observed.example', { hasDmarc: true }, []],
  [
    'only its receipt is timed',
    'observed.example',
    { hasSpf: false, observedAtBasis: 'receipt' },
    ['SPF true to false, undated'],
  ],
  [
    'the registry names another registrar',
    'observed.example',
    { registrarName: 'Later Registrar' },
    ['Registrar Registry Registrar to Later Registrar, day 06'],
  ],
  [
    'another publisher names another registrar',
    'observed.example',
    { registrarName: 'Later Registrar', registrationSource: 'whois' },
    [],
  ],
  // The last check of this member showed WHOIS, so the registry's answer is compared with the registry's own last one.
  [
    'the registry repeats its own registrar',
    'receipt.example',
    { registrarName: 'Registry Registrar', registrationSource: 'rdap' },
    [],
  ],
  [
    'the registry replaces its own registrar',
    'receipt.example',
    { registrarName: 'Later Registrar', registrationSource: 'rdap' },
    ['Registrar Registry Registrar to Later Registrar, day 06'],
  ],
];

describe('a Watchlist from 3.0.0', () => {
  test('keeps observations, receipts, publishers, models and waiting changes through storage and another export', () => {
    const lists = importedLists(documentOf('watchlists.json'));
    assert.deepEqual(readMonitor(lists), MONITOR);
    const reopened = reopenedLists(lists);
    assert.deepEqual(readMonitor(reopened), MONITOR);
    assert.deepEqual(
      readMonitorFile(JSON.parse(JSON.stringify(buildWatchlistExport(reopened, NOW)))),
      MONITOR,
    );
  });
  for (const [name, domain, answer, expected] of NEXT) {
    test(`reports ${expected.length ? 'the change' : 'no change'} when ${name}`, () => {
      const entry = importedLists(documentOf('watchlists.json'))[LIST]!;
      const { observedAtBasis: _basis, ...last } = entry.results.find(
        (row) => row.domain === domain,
      )!;
      const row = { ...last, observedAt: '2026-08-06T00:00:00.000Z', ...answer };
      const { changes } = appendWatchlistScan(entry, [row], {
        mode: 'deep',
        checkedAt: '2026-08-06T00:00:00.000Z',
      });
      const line = (change: WatchlistChange) =>
        `${watchlistChangeLabel(change)} ${change.before} to ${change.after}, ${clock(change.observedAt)}`;
      assert.deepEqual(changes.map(line), expected);
    });
  }
  test('is not replaced by a check without a time', () => {
    const entry = importedLists(documentOf('watchlists.json'))[LIST]!;
    const { observedAt: _time, ...undated } = entry.results[0]!;
    assert.throws(
      () => appendWatchlistScan(entry, [undated], { mode: 'deep' }),
      /observation time is unavailable/u,
    );
  });
});

describe('a workspace backup from 3.0.0', () => {
  test('restores the Case, Bulk session and Watchlist with the meaning of their own files', async () => {
    const archive = await readWorkspaceArchive(documentOf('workspace-archive.json'));
    const ready = archive.sections.filter(({ id }) =>
      ['cases', 'bulkSessions', 'watchlists'].includes(id),
    );
    assert.deepEqual(
      ready.map(({ status }) => status),
      ['ready', 'ready', 'ready'],
    );
    const held = Object.fromEntries(ready.map(({ id, data }) => [id, data as Json]));
    assert.deepEqual(readBulk(storedSessions(held.bulkSessions)), BULK);
    const restored = Object.fromEntries(
      mergeReadyWorkspaceArchiveData({}, ready, archive.generatedAt).map(({ id, document }) => [
        id,
        JSON.parse(JSON.stringify(document)) as Json,
      ]),
    );
    assert.deepEqual(readCase(normalizeCaseStore(restored.cases).cases[0]!), CASE);
    assert.deepEqual(readBulk(storedSessions(restored.bulkSessions)), BULK_IMPORTED);
    assert.deepEqual(readMonitor(normalizeWatchlistStore(restored.watchlists).watchlists), MONITOR);
  });
});

/** Change one fact in a copy of a file. Its reading must differ in exactly the named lines, so no reading above can pass while it ignores that fact. */
const CONTROLS: readonly (readonly [
  name: string,
  file: File,
  change: (document: Json) => void,
  lines: Lines,
])[] = [
  [
    'the time of a DNS answer',
    'lookup-saved.json',
    (saved) => {
      for (const holder of holders(saved, 'observedAt', '2026-08-02T00:00:05.000Z'))
        holder.observedAt = '2026-08-02T00:00:06.000Z';
    },
    ['dns.a', 'dns.aaaa', 'dns.mx', 'dns.spf', 'dns.dmarc'],
  ],
  [
    'the time of the registry',
    'lookup-export.json',
    (exported) => {
      for (const member of ['observedAt', 'fetchedAt'])
        for (const holder of holders(exported, member, '2026-08-02T00:00:01.000Z'))
          holder[member] = '2026-08-02T00:00:03.000Z';
    },
    ['registration.registrar', 'registration.created', 'registration.expires'],
  ],
  [
    'the model of a Case score',
    'case-export.json',
    ({ cases }) => {
      snapshotOf(cases, '01').riskModelVersion = 9;
    },
    ['check on day 01', 'day 02 against the check before it'],
  ],
  [
    'a withheld Case score',
    'case-export.json',
    ({ cases }) => {
      Object.assign(snapshotOf(cases, '03'), { riskScore: 0, riskModelVersion: 9 });
    },
    ['check on day 03', 'day 03 against the check before it'],
  ],
  [
    'an unknown Case answer',
    'case-export.json',
    ({ cases }) => {
      snapshotOf(cases, '03').hasSpf = false;
    },
    ['check on day 03'],
  ],
  [
    'the source of a checkpoint',
    'case-export.json',
    ({ cases }) => {
      cases[0].evidencePins[0].source = 'WHOIS';
    },
    ['checkpoint pin-registrar'],
  ],
  [
    'the completeness of a checkpoint',
    'case-export.json',
    ({ cases }) => {
      cases[0].evidencePins[3].completeness = 'complete';
    },
    ['checkpoint pin-mx'],
  ],
  [
    'an undated checkpoint',
    'case-export.json',
    ({ cases }) => {
      cases[0].evidencePins[1].observedAt = cases[0].evidencePins[1].createdAt;
    },
    ['checkpoint pin-other-registrar'],
  ],
  [
    'an earlier decision',
    'case-export.json',
    ({ cases }) => {
      cases[0].decisions[0].confidence = 'high';
    },
    ['decision decision-first on day 02 02:00:00'],
  ],
  [
    'the basis of a Bulk time',
    'bulk-sessions.json',
    ({ sessions }) => {
      delete sessions[0].results[1].observedAtBasis;
    },
    ['receipt.example'],
  ],
  [
    'an undated Bulk row',
    'bulk-sessions.json',
    ({ sessions }) => {
      sessions[0].results[2].observedAt = sessions[0].updatedAt;
    },
    ['undated.example'],
  ],
  [
    'the source of a Bulk registration',
    'bulk-sessions.json',
    ({ sessions }) => {
      sessions[0].results[2].registrationSource = 'rdap';
    },
    ['undated.example'],
  ],
  [
    'the coverage of a Bulk source',
    'bulk-sessions.json',
    ({ sessions }) => {
      sessions[0].results[2].sourceCoverage[2].state = 'not_found';
    },
    ['undated.example'],
  ],
  [
    'the model of a Bulk score',
    'bulk-sessions.json',
    ({ sessions }) => {
      sessions[0].results[1].riskModelVersion = 9;
    },
    ['receipt.example'],
  ],
  [
    'an unknown Bulk answer',
    'bulk-sessions.json',
    ({ sessions }) => {
      sessions[0].results[0].hasDmarc = false;
    },
    ['observed.example'],
  ],
  [
    'the basis of a Monitor time',
    'watchlists.json',
    ({ [LIST]: list }) => {
      delete list.results[1].observedAtBasis;
    },
    ['receipt.example'],
  ],
  [
    // The newest check also sets the last known values.
    'the model of a Monitor score',
    'watchlists.json',
    ({ [LIST]: list }) => {
      list.results[0].riskModelVersion = 8;
    },
    ['last known for observed.example', 'observed.example'],
  ],
  [
    'an unknown Monitor answer',
    'watchlists.json',
    ({ [LIST]: list }) => {
      list.results[2].hasSpf = false;
    },
    ['undated.example'],
  ],
  [
    'the publisher of a last known registrar',
    'watchlists.json',
    ({ [LIST]: list }) => {
      list.baseline[1].registrationSource = 'whois';
    },
    ['last known for receipt.example'],
  ],
  [
    'a change without a recorded model',
    'watchlists.json',
    ({ [LIST]: list }) => {
      list.history[0].changes[0].riskModelVersion = 9;
    },
    ['change in the check of day 01'],
  ],
  [
    'an undated change',
    'watchlists.json',
    ({ [LIST]: list }) => {
      list.history[1].changes[2].observedAt = list.history[1].checkedAt;
    },
    ['change in the check of day 02'],
  ],
  [
    'an undated change that awaits review',
    'watchlists.json',
    ({ [LIST]: list }) => {
      const [step] = list.outstanding.members[1].changes[0].steps;
      step.at = step.recordedBy;
      delete step.recordedBy;
    },
    ['awaiting review'],
  ],
];
const snapshotOf = (cases: Json[], day: string): Json =>
  cases[0]!.evidenceHistory.find(
    ({ capturedAt }: Json) => capturedAt === `2026-08-${day}T00:00:00.000Z`,
  );
/** Every object in a document whose member has this value. */
function holders(value: unknown, member: string, held: unknown): Json[] {
  if (typeof value !== 'object' || value === null) return [];
  return [
    ...(Object.hasOwn(value, member) && (value as Json)[member] === held ? [value as Json] : []),
    ...Object.values(value).flatMap((child) => holders(child, member, held)),
  ];
}
/** A Watchlist file is packed, so its controls change the opened list and store it again. */
const editable = (file: File): Json =>
  file === 'watchlists.json' ? structuredClone(importedLists(documentOf(file))) : documentOf(file);
const read = async (file: File, document: Json): Promise<Lines> => {
  if (file === 'case-export.json') return readCaseFile(document);
  if (file === 'bulk-sessions.json') return readBulk(storedSessions(document));
  if (file === 'watchlists.json') return readMonitor(reopenedLists(document));
  return readRecheck(JSON.stringify(document));
};

describe('the readings of 3.0.0 files', () => {
  for (const [name, file, change, lines] of CONTROLS) {
    test(`notice a change to ${name}`, async () => {
      const document = editable(file);
      const before = await read(file, editable(file));
      change(document);
      const after = await read(file, document);
      assert.equal(after.length, before.length);
      assert.deepEqual(
        before
          .filter((line) => !after.includes(line))
          .map((line) => line.split(': ')[0])
          .sort(),
        sorted(lines),
      );
    });
  }
  test('ignore the order of members and the layout of the file', async () => {
    const reversed = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map(reversed)
        : typeof value === 'object' && value !== null
          ? Object.fromEntries(
              Object.entries(value)
                .reverse()
                .map(([key, child]) => [key, reversed(child)]),
            )
          : value;
    for (const file of [
      'lookup-saved.json',
      'lookup-export.json',
      'case-export.json',
      'bulk-sessions.json',
      'watchlists.json',
    ] as const) {
      assert.deepEqual(
        sorted(await read(file, reversed(editable(file)) as Json)),
        sorted(await read(file, editable(file))),
        file,
      );
    }
  });
});
