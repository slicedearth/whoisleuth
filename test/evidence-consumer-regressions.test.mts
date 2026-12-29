import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { buildCliLookupBrief } from '../cli/lookup-brief.mts';
import {
  buildLookupCheckpointFacts,
  compareCheckpointPins,
} from '../frontend/src/lib/analysis/case-evidence-checkpoint.ts';
import { retainedRecheckCandidate } from '../frontend/src/lib/analysis/case-recheck-retained-evidence.ts';
import { parseLookupEvidenceReplay } from '../lib/lookup-evidence-replay.mts';
import { compareCaseEvidence } from '../packages/cases/case-model.mts';
import type { CaseRecheckAnswerContext } from '../packages/cases/case-recheck-model.mts';
import type { WatchlistCollection } from '../packages/workspace/watchlist-store.mts';
import {
  at,
  bulkRow,
  collect,
  consumerReadings,
  monitorBulk,
  monitorLookup,
  reading,
  recheckFacts,
  saveCase,
  SUBJECT,
  type Consumer,
  type Field,
  type Published,
  type Readings,
} from './support/evidence-consumers.mts';
import {
  CONSUMERS,
  CUT,
  expectedReadings,
  SCENARIOS,
  type Scenario,
} from './support/evidence-scenarios.mts';

/** Names the scenario, the consumer, the field and the two readings. A reading never holds the evidence itself. */
function differences(scenario: Scenario, actual: Readonly<Record<Consumer, Readings>>): string[] {
  return (Object.keys(CONSUMERS) as Consumer[])
    .filter((consumer) => scenario.only?.includes(consumer) ?? true)
    .flatMap((consumer) =>
      (Object.entries(expectedReadings(consumer, scenario)) as [Field, string][]).flatMap(
        ([field, expected]) => {
          const read =
            actual[consumer][field] ??
            (['registrar', 'created', 'expires', 'nameservers'].includes(field)
              ? 'none'
              : 'unknown');
          return read === expected
            ? []
            : [`${scenario.label} | ${consumer} | ${field}: expected ${expected}, read ${read}`];
        },
      ),
    );
}

describe('one collection, in every consumer', () => {
  for (const scenario of SCENARIOS)
    test(scenario.label, async (t) => {
      assert.deepEqual(
        differences(scenario, await consumerReadings(await collect(t, scenario.published))),
        [],
      );
    });

  test('scenario labels are unique, so that a failure names one scenario', () => {
    assert.equal(new Set(SCENARIOS.map(({ label }) => label)).size, SCENARIOS.length);
  });

  test('a consumer that borrows, loses or invents a detail is named, without the evidence', async (t) => {
    const [control] = SCENARIOS;
    assert.ok(control);
    // The registry answer takes the time of the WHOIS answer, which only a consumer that keeps source times can show.
    const borrowed = differences(
      control,
      await consumerReadings(await collect(t, { ...control.published, registry: { at: at(4) } })),
    );
    assert.deepEqual(
      [...new Set(borrowed.map((line) => line.split(' | ')[1]))].sort(),
      [
        'Case checkpoints',
        'Case recheck from a saved Lookup',
        'Case recheck from an export',
        'Lookup page',
        'command-line brief',
        'export replay',
      ].sort(),
    );
    assert.ok(
      borrowed.includes(
        `${control.label} | export replay | registrar: expected registry@1, read registry@4`,
      ),
    );

    const value = 'Registry Registrar',
      source = 'rdap',
      time = at(1),
      state = 'success';
    for (const [provenance, expected] of [
      [{ source, at: time, state }, 'registry@1'],
      [{ source: 'whois', at: time, state }, 'registry from whois@1'],
      [{ source: undefined, at: time, state }, 'registry from no source@1'],
      [{ source, at: null, state }, 'registry@undated'],
      [{ source, at: undefined, state }, 'registry@unstated'],
      [{ source, at: time, state: 'partial' }, 'registry@1, limited'],
      [{ source, at: time, state: undefined }, 'registry@1, limit unstated'],
      // A consumer that is not meant to record a detail does not declare it.
      [{}, 'registry'],
    ] as const)
      assert.equal(reading('registrar', value, provenance), expected);
    assert.equal(
      reading('spf', true, { source: undefined, at: time, state }),
      'found from no source@1',
    );
    assert.equal(
      reading('registrar', 'Unexpected Registrar', { source, at: time, state }),
      'another value from registry@1',
    );
    assert.equal(
      borrowed.some((line) => /Registrar|\.example|192\.0\.2/u.test(line)),
      false,
    );
  });
});

type SavedCase = Awaited<ReturnType<typeof saveCase>>;
type Monitored = ReturnType<typeof monitorLookup>;

/** One subject over time. A change of publisher, a limit, a failure or a missing time is never a change of the domain. */
const HISTORY: readonly Readonly<{
  label: string;
  published: Published;
  /** How the registrar checkpoint of the first check compares with this one, and whether this check can answer its recheck. */
  checkpoint: string;
  answers: boolean;
  monitored?: readonly string[];
  snapshot?: readonly string[];
}>[] = [
  { label: 'the first check', published: { referral: {} }, checkpoint: 'equal', answers: false },
  {
    label: 'a registry answer without a time',
    published: { registry: { at: null } },
    checkpoint: 'incomparable',
    answers: false,
  },
  {
    label: 'a registry answer that was cut short',
    published: { registry: { notice: CUT } },
    checkpoint: 'incomparable',
    answers: false,
  },
  {
    label: 'a WHOIS answer alone',
    published: { registry: null },
    checkpoint: 'incomparable',
    answers: false,
  },
  {
    label: 'failed DNS queries',
    published: { dns: { a: 'ETIMEOUT', mx: 'ETIMEOUT', spf: 'ETIMEOUT', dmarc: 'ETIMEOUT' } },
    checkpoint: 'equal',
    answers: true,
  },
  {
    label: 'the first evidence again',
    published: { referral: {} },
    checkpoint: 'equal',
    answers: true,
  },
  {
    label: 'another registrar and no SPF record',
    published: {
      registry: { registrar: 'Successor Registrar' },
      dns: {
        a: ['192.0.2.10'],
        mx: [{ priority: 10, exchange: 'mx.subject.example' }],
        dmarc: [['v=DMARC1; p=reject']],
      },
    },
    checkpoint: 'changed',
    answers: true,
    monitored: ['registrarName from rdap', 'hasSpf'],
    // A snapshot does not record the publisher of its registrar, so only a checkpoint can show that it changed.
    snapshot: ['hasSpf'],
  },
];

describe('one subject over time', () => {
  for (const [name, path] of [
    ['Lookup', 'L'],
    ['Bulk', 'B'],
    ['Lookup and Bulk in turn', 'LB'],
    ['Bulk and Lookup in turn', 'BL'],
  ] as const) {
    test(`Monitor reports only the real changes from ${name}, and dates none by its receipt`, async (t) => {
      let lists: WatchlistCollection = {};
      for (const [minute, { label, published, monitored = [] }] of HISTORY.entries()) {
        const collected = await collect(t, { ...published, minute }),
          fromLookup = path[minute % path.length] === 'L';
        const saved: Monitored = fromLookup
          ? monitorLookup(collected, lists)
          : monitorBulk(bulkRow(collected), lists);
        lists = saved.lists;
        assert.deepEqual(
          saved.changes
            .map(({ field, source }) => `${field}${source ? ` from ${source}` : ''}`)
            .sort(),
          [...monitored].sort(),
          label,
        );
        assert.ok(
          saved.changes.every(
            ({ observedAt }) => observedAt === (fromLookup ? at(minute * 60 + 9) : null),
          ),
          label,
        );
      }
    });
  }

  test('a Case compares each check with its first checkpoint, and a retained original answers a recheck only when it can', async (t) => {
    let text: string | null = null,
      first: SavedCase['record'] | undefined;
    for (const [
      minute,
      { label, published, checkpoint, answers, snapshot = [] },
    ] of HISTORY.entries()) {
      const collected = await collect(t, { ...published, minute }),
        saved: SavedCase = await saveCase(collected, text),
        { evidenceHistory } = saved.record;
      text = saved.text;
      first ??= saved.record;
      const pin = first.evidencePins.find(({ field }) => field === 'registration.registrar');
      assert.ok(pin);
      const [compared] = compareCheckpointPins(
        [pin],
        buildLookupCheckpointFacts(collected.page, { collectionDepth: 'deep' }),
      );
      assert.equal(compared?.state, checkpoint, label);
      for (const [format, original] of [
        ['saved Lookup', collected.saved],
        ['export', collected.portable],
      ] as const) {
        const question: CaseRecheckAnswerContext = {
          targetHostname: SUBJECT,
          baselinePinId: pin.id,
          conditions: 'The same registry.',
          questionId: 'question',
          question: 'Is the registrar the same?',
          conditionsMatch: 'unknown',
        };
        assert.equal(
          retainedRecheckCandidate(
            question,
            [pin],
            await recheckFacts(original),
            collected.finishedAt,
          ).eligible,
          answers,
          `${label}, ${format}`,
        );
      }
      // Evidence that was seen before moves its own snapshot to the end, so the last one is always the current check.
      assert.equal(evidenceHistory.at(-1)?.capturedAt, collected.finishedAt, label);
      assert.deepEqual(
        minute
          ? compareCaseEvidence(evidenceHistory.at(-2), evidenceHistory.at(-1))
              .map(({ field }) => field)
              .sort()
          : [],
        [...snapshot].sort(),
        label,
      );
    }
  });

  test('a score is compared only with one from the same model, in Monitor and in a Case', async (t) => {
    const webCollectionQuality = {
      version: 1,
      page: 'complete',
      favicon: 'complete',
      combined: 'complete',
    };
    const seen: Record<'Monitor' | 'Case', string[][]> = { Monitor: [], Case: [] };
    let lists: WatchlistCollection = {},
      text: string | null = null;
    // Only the first score comes from an earlier model. The harness collects no page, so each check states that its page was complete.
    for (const [minute, [riskModelVersion, riskScore]] of (
      [
        [7, 80],
        [8, 40],
        [8, 90],
      ] as const
    ).entries()) {
      const collected = await collect(t, { minute }),
        alter = { webCollectionQuality, riskModelVersion, riskScore };
      const monitored: Monitored = monitorLookup(collected, lists, alter),
        saved: SavedCase = await saveCase(collected, text, alter),
        { evidenceHistory } = saved.record;
      ({ lists } = monitored);
      ({ text } = saved);
      seen.Monitor.push(monitored.changes.map(({ field }) => field));
      seen.Case.push(
        minute
          ? compareCaseEvidence(evidenceHistory.at(-2), evidenceHistory.at(-1)).map(
              ({ field }) => field,
            )
          : [],
      );
    }
    assert.deepEqual(seen, { Monitor: [[], [], ['riskScore']], Case: [[], [], ['riskScore']] });
  });
});

/** One answer can publish contacts for more than one role, so the role of a contact and its publisher are separate facts. */
const CONTACTS: Readonly<Record<string, string>> = {
  'desk@registry.example': 'registrar contact in the registry answer',
  'office@registry.example': 'registry contact in the registry answer',
  'desk@referral.example': 'registrar contact in the referral answer',
  'desk@directory.example': 'registrar contact in the WHOIS answer',
};
const REGISTRY_ANSWER = [
  'registrar contact in the registry answer: registrar_report, Registry RDAP@1',
  'registry contact in the registry answer: registry_report, Registry RDAP@1',
];
const REFERRAL_ANSWER = [
  'registrar contact in the referral answer: registrar_report, Registrar RDAP@2',
];
const WHOIS_ANSWER = ['registrar contact in the WHOIS answer: registrar_report, WHOIS@4'];

describe('contacts', () => {
  for (const [label, published, expected] of [
    [
      'every source answers',
      { referral: {} },
      [...REGISTRY_ANSWER, ...REFERRAL_ANSWER, ...WHOIS_ANSWER],
    ],
    [
      'the registry answers for another domain',
      { registry: { domain: 'other.example' } },
      WHOIS_ANSWER,
    ],
    [
      'the registry answer has no time',
      { registry: { at: null }, referral: {} },
      [...REFERRAL_ANSWER, ...WHOIS_ANSWER],
    ],
    // Whatever was cut could name another registrar, so it limits every contact in that answer.
    ['the registry cuts its answer short', { registry: { notice: CUT } }, WHOIS_ANSWER],
    [
      'the referral answer has no time',
      { referral: { at: null } },
      [...REGISTRY_ANSWER, ...WHOIS_ANSWER],
    ],
    [
      'the WHOIS answer is dated after the collection ended',
      { whois: { at: at(20) } },
      REGISTRY_ANSWER,
    ],
    ['WHOIS answers for another domain', { whois: { domain: 'other.example' } }, REGISTRY_ANSWER],
  ] as const satisfies readonly (readonly [string, Published, readonly string[]])[]) {
    test(`a saved Case keeps the role, publisher and time of each contact when ${label}`, async (t) => {
      const { record } = await saveCase(await collect(t, published));
      assert.deepEqual(
        record.actions
          .map(({ type, recipient, contactSource, routeObservedAt }) => {
            const publisher =
              /^(?:Registry RDAP|Registrar RDAP|WHOIS)\b/u.exec(contactSource ?? '')?.[0] ??
              'no source';
            return `${CONTACTS[recipient ?? ''] ?? 'another contact'}: ${type}, ${publisher}@${routeObservedAt ? (Date.parse(routeObservedAt) - Date.parse(at(0))) / 1000 : 'undated'}`;
          })
          .sort(),
        [...expected].sort(),
      );
    });
  }

  test('contacts stay out of the export, the Monitor lists and the Case snapshot', async (t) => {
    const collected = await collect(t, { referral: {} }),
      row = bulkRow(collected),
      { record } = await saveCase(collected);
    const held = (copy: unknown) =>
      Object.keys(CONTACTS)
        .filter((contact) => JSON.stringify(copy).includes(contact))
        .map((contact) => CONTACTS[contact]);
    assert.deepEqual(held(collected.saved), Object.values(CONTACTS), 'the private saved Lookup');
    // Bulk shows the registrar contact of the leading publication, and saves it nowhere else.
    assert.deepEqual(
      held(collected.compact),
      ['registrar contact in the registry answer'],
      'the compact response',
    );
    for (const [name, copy] of [
      ['export', collected.portable],
      ['Monitor from Lookup', monitorLookup(collected).lists],
      ['Monitor from Bulk', monitorBulk(row).lists],
      ['Case snapshot', record.evidenceHistory],
    ] as const)
      assert.deepEqual(held(copy), [], name);
  });
});

/** Later than every stored file, so that a file never looks newer than its review. */
const REVIEWED_AT = '2026-11-01T00:00:00.000Z';

/**
 * Files that earlier releases wrote, read by today's readers. Each one is the published fixture itself, held to its digest.
 * Never write one with a current writer, and never update a digest to make this table pass. Add the new file beside them.
 */
const STORED_FILES: readonly Readonly<{
  label: string;
  file: string;
  digest: string;
  reads: readonly string[];
  rechecks: readonly string[];
}>[] = [
  {
    label: 'a saved Lookup from before source times were stored',
    file: 'cli-lookup-v1.json',
    digest: '0e6601693e384b29285ead97b20947c3a464baf2521277901ff86ad5a6e3a59e',
    reads: ['registrar from rdap, success, undated', 'name-servers from rdap, success, undated'],
    rechecks: [],
  },
  {
    label: 'a later saved Lookup, still without source times',
    file: 'cli-lookup-v3.json',
    digest: 'ee06201deb99ef1cdc5e79dc026a733fb14494593ee7ffdff3035b1fbc19d61e',
    reads: ['registrar from rdap, success, undated', 'name-servers from rdap, success, undated'],
    rechecks: [],
  },
  {
    label: 'an export whose two publications share one time',
    file: 'lookup-evidence-v28.json',
    digest: '2f00727f88b28c83d23e69426a351c47dfd7580c563c7ddf5439cddca438398b',
    reads: [
      'registration.registrar from rdap, success, 2026-08-26T03:11:31.000Z',
      'registration.created from rdap, success, 2026-08-26T03:11:31.000Z',
    ],
    rechecks: [
      'registration.registrar from Registry RDAP, complete, 2026-08-26T03:11:31.000Z',
      'registration.created from Registry RDAP, complete, 2026-08-26T03:11:31.000Z',
    ],
  },
  {
    label: 'an export of a negative WHOIS answer',
    file: 'lookup-evidence-v30-negative-whois.json',
    digest: 'cf80c5a301c27c14c25ac44e566ea55cdde21fe15ddac13ee32d8690b95f3542',
    reads: [],
    rechecks: [],
  },
  {
    label: 'an export that gives a partial publication two different times',
    file: 'lookup-evidence-v32-partial.json',
    digest: '6f1200930d419790c124631d33084d1f1e7d234ddc4f908ff1b5f48581bb0316',
    reads: ['registration.registrar from rdap, partial, undated'],
    rechecks: [],
  },
];

describe('files from earlier releases', () => {
  for (const { label, file, digest, reads, rechecks } of STORED_FILES)
    test(`${label} gains no value, time or completeness`, async () => {
      const text = readFileSync(new URL(`./fixtures/${file}`, import.meta.url), 'utf8');
      assert.equal(
        createHash('sha256').update(text).digest('hex'),
        digest,
        'The stored file changed.',
      );
      let shown: string[];
      if (file.startsWith('cli-')) {
        shown = buildCliLookupBrief(text, REVIEWED_AT)
          .facts.filter(
            ({ id, value }) =>
              value !== null && ['registrar', 'created', 'expires', 'name-servers'].includes(id),
          )
          .map(
            ({ id, source }) =>
              `${id} from ${source.id}, ${source.state}, ${source.observedAt ?? 'undated'}`,
          );
      } else {
        const replay = await parseLookupEvidenceReplay(text, { includePublishedNameservers: true }),
          times = new Map(replay.sources.map(({ id, observedAt }) => [id, observedAt]));
        shown = replay.facts
          .filter(({ id }) =>
            [
              'registration.registrar',
              'registration.created',
              'registration.expires',
              'registration.nameservers',
            ].includes(id),
          )
          .map(
            ({ id, sourceId, sourceState }) =>
              `${id} from ${sourceId}, ${sourceState}, ${times.get(sourceId) ?? 'undated'}`,
          );
      }
      assert.deepEqual(shown.sort(), [...reads].sort());
      assert.deepEqual(
        (await recheckFacts(text)).facts
          .filter(({ category }) => category === 'registration')
          .map(
            ({ field, source, completeness, observedAt }) =>
              `${field} from ${source}, ${completeness}, ${observedAt ?? 'undated'}`,
          )
          .sort(),
        [...rechecks].sort(),
      );
    });
});
