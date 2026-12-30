// Checks of two Monitor members in generated orders, saved and reopened after every step. What each step should report is
// worked out here from the answers alone: the last registrar that each publisher named for a member, and its last score.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { fastCheckParameters } from './helpers/fast-check-config.mts';
import {
  appendWatchlistScan,
  projectWatchlistDomainHistory,
  watchlistOutstanding,
  type WatchlistChange,
  type WatchlistComparableRecord,
} from '../packages/workspace/watchlist-history.mts';
import { latestOutstandingStep } from '../packages/workspace/watchlist-outstanding.mts';
import { outstandingStatus } from '../packages/workspace/watchlist-outstanding-summary.mts';
import {
  applyReviewedWatchlistUpdate,
  normalizeWatchlistStore,
  planWatchlistUpdate,
  serializeWatchlistStore,
  type WatchlistCollection,
} from '../packages/workspace/watchlist-store.mts';

type Member = 'a.example' | 'b.example';
type Publisher = 'rdap' | 'whois';

interface Check {
  readonly member: Member;
  /** RDAP can answer without a registrar. A partial answer names one, but cannot show what the publisher holds. */
  readonly answer: Publisher | 'unsourced' | 'partial RDAP' | 'no registrar';
  readonly registrar: string;
  readonly model: 1 | 2 | null;
  readonly score: number;
  readonly web: 'complete' | 'partial';
  /** A receipt time only orders a check. It does not say when the member was observed. */
  readonly clock: 'observed' | 'receipt' | 'undated';
  /** An hour in relation to the latest recorded check, or the member's stored check submitted again. */
  readonly when: 'later' | 'level' | 'earlier' | 'again';
}
/** One save. The reviewed save takes any members, and an unattended run always submits both. */
type Step = readonly Check[];
type Route = 'reviewed save' | 'unattended run';

interface Timed extends Check {
  readonly hour: number;
}
interface Known {
  last: Timed;
  readonly registrar: Partial<Record<Publisher, string>>;
  score: Readonly<{ model: number | null; value: number }> | null;
}
interface Change {
  readonly member: Member;
  readonly field: 'registrarName' | 'riskScore';
  /** The publisher that named the registrar, or the version of the model that gave the score. */
  readonly basis: Publisher | number;
  readonly before: string | number;
  readonly after: string | number;
  readonly observedHour: number | null;
  readonly recordedHour: number;
}

const at = (hour: number) => new Date(Date.UTC(2026, 8, 1, hour)).toISOString();
const describeCheck = (check: Check) =>
  [
    `${check.member} ${check.when}`,
    check.answer === 'no registrar' ? check.answer : `${check.answer} ${check.registrar}`,
    `model ${check.model ?? 'unknown'} score ${check.score}`,
    `${check.web} page`,
    check.clock,
  ].join(', ');
const describeStep = (step: Step) => step.map(describeCheck).join(' + ');

/** The publisher that a submitted row records. An unsourced row does not say who gave its registrar. */
const SUPPLIERS: Readonly<Record<Check['answer'], Publisher | null>> = {
  rdap: 'rdap',
  whois: 'whois',
  'partial RDAP': 'rdap',
  'no registrar': 'rdap',
  unsourced: null,
};

function submittedRow(check: Timed): WatchlistComparableRecord {
  const { answer, web, clock } = check;
  const registrationSource = SUPPLIERS[answer];
  return {
    domain: check.member,
    scanDepth: 'deep',
    observedAt: clock === 'undated' ? null : at(check.hour),
    ...(clock === 'receipt' ? { observedAtBasis: 'receipt' } : {}),
    availability: 'registered',
    registrarName: answer === 'no registrar' ? null : check.registrar,
    ...(registrationSource ? { registrationSource } : {}),
    ...(answer === 'partial RDAP'
      ? { sourceCoverage: [{ source: 'rdap', state: 'partial' }] }
      : {}),
    riskScore: check.score,
    riskModelVersion: check.model,
    webCollectionQuality: { version: 1, page: web, favicon: 'complete', combined: web },
    mutationTypes: [],
  };
}

const reopen = (lists: WatchlistCollection): WatchlistCollection =>
  normalizeWatchlistStore(JSON.parse(serializeWatchlistStore(lists))).watchlists;

/** The saved list, without the order of its members, which follows the order they were submitted in. */
function savedList(lists: WatchlistCollection) {
  const { results, baseline, domainMetadata, outstanding, ...entry } = lists.Review!;
  const byDomain = <T extends { domain: string }>(rows: readonly T[]) =>
    Object.fromEntries(rows.map((row) => [row.domain, row]));
  return {
    ...entry,
    ...outstanding,
    results: byDomain(results),
    baseline: byDomain(baseline),
    domainMetadata: byDomain(domainMetadata),
    members: byDomain(outstanding!.members),
  };
}

function save(lists: WatchlistCollection, checks: readonly Timed[], route: Route) {
  const rows = checks.map(submittedRow);
  if (route === 'reviewed save') {
    const plan = planWatchlistUpdate(lists, 'Review', rows, 'deep', 'merge');
    return applyReviewedWatchlistUpdate(lists, plan, at(500));
  }
  const { entry, changes } = appendWatchlistScan(lists.Review ?? null, rows, {
    checkedAt: at(500),
    mode: 'deep',
    unorderedMembers: 'retain',
  });
  return { watchlists: { Review: entry }, changes };
}

const describeChange = (change: Omit<Change, 'recordedHour'>) =>
  `${change.member} ${change.field} (${change.basis}): ${change.before} to ${change.after}, ` +
  (change.observedHour === null ? 'not dated' : at(change.observedHour));
const describeRecorded = (change: WatchlistChange) =>
  `${change.domain} ${change.field} (${change.source ?? change.riskModelVersion}): ${change.before} to ${change.after}, ` +
  (change.observedAt ?? 'not dated');

/** What the member's last check can say about the latest value of a change that waits for a review. */
function conclusion({ last }: Known, change: Change) {
  if (last.clock !== 'observed') return 'unconfirmed';
  if (last.hour === change.observedHour) return 'latest';
  if (last.hour <= change.recordedHour) return 'unconfirmed';
  const answers =
    change.field === 'registrarName' ? last.answer : last.web === 'complete' && last.model;
  if (answers !== change.basis) return 'unconfirmed';
  const value = change.field === 'registrarName' ? last.registrar : last.score;
  return value === change.after ? 'confirmed' : 'different';
}

/** Play the steps on a new list. Every step is compared with the expected outcome before the next one. */
function play(steps: readonly Step[], route: Route) {
  const known = new Map<Member, Known>();
  const recorded: Change[] = [];
  let lists: WatchlistCollection = {};
  let latest = 0;
  const reports: Change[][] = [];
  for (const [index, step] of steps.entries()) {
    const label = `${route}, step ${index + 1}: ${describeStep(step)}`;
    const checks = step.map((check): Timed => {
      const last = known.get(check.member)?.last;
      if (check.when === 'again' && last) return { ...last, when: 'again' };
      const hour =
        latest + (check.when === 'earlier' ? -1 : check.when === 'later' && last ? 1 : 0);
      // The same evidence at the same time would be the stored check again.
      return {
        ...check,
        when: 'later',
        hour,
        score: hour === last?.hour ? last.score + 1 : check.score,
      };
    });
    if (route === 'unattended run') {
      for (const [member, { last }] of known) {
        if (!checks.some((check) => check.member === member))
          checks.push({ ...last, when: 'again' });
      }
    }

    // Only a member's own stored check refuses a new one, but the history of a reviewed save cannot go back either.
    const refused = checks.filter(({ when, member, clock, hour }) => {
      const last = known.get(member)?.last;
      if (when === 'again' || !last) return false;
      return (
        clock === 'undated' || hour <= last.hour || (route === 'reviewed save' && hour < latest)
      );
    });
    if (route === 'reviewed save' && refused.length) {
      const before = serializeWatchlistStore(lists);
      assert.throws(
        () => save(lists, checks, route),
        /newer check|same check time|time is unavailable/u,
        label,
      );
      assert.equal(serializeWatchlistStore(lists), before, label);
      reports.push([]);
      continue;
    }

    const recordedHour = Math.max(
      ...checks.filter((check) => !refused.includes(check)).map(({ hour }) => hour),
    );
    const reported: Change[] = [];
    for (const check of checks) {
      if (check.when === 'again' || refused.includes(check)) continue;
      const { member, answer, registrar, model, score, web } = check;
      const state = known.get(member) ?? { last: check, registrar: {}, score: null };
      const times = { observedHour: check.clock === 'observed' ? check.hour : null, recordedHour };
      if (answer === 'rdap' || answer === 'whois') {
        const before = state.registrar[answer];
        if (before !== undefined && before !== registrar) {
          reported.push({
            member,
            field: 'registrarName',
            basis: answer,
            before,
            after: registrar,
            ...times,
          });
        }
        state.registrar[answer] = registrar;
      }
      if (web === 'complete') {
        const before = state.score;
        if (before && model !== null && before.model === model && before.value !== score) {
          reported.push({
            member,
            field: 'riskScore',
            basis: model,
            before: before.value,
            after: score,
            ...times,
          });
        }
        state.score = { model, value: score };
      }
      state.last = check;
      known.set(member, state);
    }
    reports.push(reported);
    recorded.push(...reported);

    const saved = save(lists, checks, route);
    assert.deepEqual(
      saved.changes.map(describeRecorded).sort(),
      reported.map(describeChange).sort(),
      label,
    );
    const previous = lists;
    lists = reopen(saved.watchlists);
    if (checks.every((check) => check.when === 'again' || refused.includes(check))) {
      assert.deepEqual(savedList(lists), savedList(previous), label);
    }
    latest = Math.max(latest, recordedHour);

    const entry = lists.Review!;
    assert.deepEqual(
      Object.fromEntries(
        entry.results.map((row) => [row.domain, [row.observedAt, row.observedAtBasis]]),
      ),
      Object.fromEntries(
        [...known].map(([member, { last }]) => [
          member,
          [at(last.hour), last.clock === 'receipt' ? 'receipt' : undefined],
        ]),
      ),
      label,
    );
    for (const [member, state] of known) {
      const own = recorded.filter((change) => change.member === member);
      const history = projectWatchlistDomainHistory(entry, member)!.events;
      assert.deepEqual(
        history
          .flatMap(({ groups }) => groups.flatMap(({ changes }) => changes.map(describeRecorded)))
          .sort(),
        own.map(describeChange).sort(),
        label,
      );
      // One waiting change for each publisher and each model, which holds the latest value.
      const waiting = new Map(own.map((change) => [`${change.field} ${change.basis}`, change]));
      const row = entry.results.find(({ domain }) => domain === member);
      const outstanding = watchlistOutstanding(entry).members.find(
        ({ domain }) => domain === member,
      );
      assert.deepEqual(
        Object.fromEntries(
          (outstanding?.changes ?? []).map((change) => [
            `${change.field} ${change.source ?? change.riskModelVersion}`,
            [
              latestOutstandingStep(change).value,
              latestOutstandingStep(change).at,
              outstandingStatus({ changes: [change], shortened: null }, row).state,
            ],
          ]),
        ),
        Object.fromEntries(
          [...waiting].map(([key, change]) => [
            key,
            [
              change.after,
              change.observedHour === null ? null : at(change.observedHour),
              conclusion(state, change),
            ],
          ]),
        ),
        label,
      );
    }
  }
  return { lists, reports };
}

const check = (member: Member, overrides: Partial<Check> = {}): Check => ({
  member,
  answer: 'rdap',
  registrar: 'First Registrar',
  model: 2,
  score: 10,
  web: 'complete',
  clock: 'observed',
  when: 'later',
  ...overrides,
});

const orders = fc.constantFrom<(readonly [Member, Member])[]>(
  ['a.example', 'b.example'],
  ['b.example', 'a.example'],
);
const generatedCheck = (member: Member): fc.Arbitrary<Check> =>
  fc.record({
    member: fc.constant(member),
    answer: fc.constantFrom<Check['answer'][]>(
      'rdap',
      'whois',
      'no registrar',
      'partial RDAP',
      'unsourced',
    ),
    registrar: fc.constantFrom('First Registrar', 'Second Registrar', 'Third Registrar'),
    model: fc.constantFrom<Check['model'][]>(2, 1, null),
    score: fc.constantFrom(10, 40, 70),
    web: fc.constantFrom<Check['web'][]>('complete', 'complete', 'partial'),
    clock: fc.constantFrom<Check['clock'][]>(
      'observed',
      'observed',
      'observed',
      'receipt',
      'undated',
    ),
    when: fc.constantFrom<Check['when'][]>('later', 'later', 'later', 'level', 'earlier', 'again'),
  });
const generatedStep: fc.Arbitrary<Step> = fc.oneof(
  orders.chain(([member]) => fc.tuple(generatedCheck(member))),
  orders.chain(([first, second]) => fc.tuple(generatedCheck(first), generatedCheck(second))),
);
// Every retained list check stays within the bounded history, so the history can be compared in full.
const generatedSteps = fc.array(generatedStep, { maxLength: 5 });
const routes = fc.constantFrom<Route[]>('reviewed save', 'unattended run');

/** Both publishers have named a registrar for the first member, and its last answer named none. */
const opening = ([first, second]: readonly [Member, Member]): Step[] => [
  [check(first), check(second)],
  [check(first, { answer: 'whois', registrar: 'Second Registrar', model: 1, score: 70 })],
  [
    check(second, { answer: 'partial RDAP', registrar: 'Third Registrar', clock: 'receipt' }),
    check(first, { answer: 'no registrar', web: 'partial' }),
  ],
];

test('Monitor members keep their own evidence through any order of checks and reopened lists', async () => {
  await fc.assert(
    fc.property(routes, orders, generatedSteps, (route, [first, second], steps) => {
      const settled = { registrar: 'Final Registrar', score: 20 };
      const changed = { ...settled, score: 90 };
      const { lists, reports } = play(
        [
          ...opening([first, second]),
          ...steps,
          [check(second, settled), check(first, settled)],
          [check(first, { ...changed, answer: 'whois' }), check(second, changed)],
          [check(first, { ...changed, model: 1 }), check(second, { ...changed, web: 'partial' })],
          [
            check(first, { ...changed, score: 30 }),
            check(second, { ...changed, clock: 'receipt' }),
          ],
        ],
        route,
      );
      // Whatever came before, a later answer is compared with what the same publisher or model last gave.
      const [compared, ...later] = reports.slice(-3);
      assert.deepEqual(
        compared!.map(({ member, basis, after }) => [member, basis, after]),
        [
          [first, 'whois', 'Final Registrar'],
          [first, 2, 90],
          [second, 2, 90],
        ],
      );
      // Neither another model nor a limited page can say whether a score is still the same. The first model's next score
      // is not compared with the one before the other model, but it does differ from the change that waits for a review.
      assert.deepEqual(later, [[], []]);
      const states = (member: Member) => {
        const row = lists.Review!.results.find(({ domain }) => domain === member);
        const { changes } = watchlistOutstanding(lists.Review!).members.find(
          ({ domain }) => domain === member,
        )!;
        return ['rdap', 'whois', 2].map((basis) => {
          const change = changes.find((item) => (item.source ?? item.riskModelVersion) === basis);
          return change && outstandingStatus({ changes: [change], shortened: null }, row).state;
        });
      };
      assert.deepEqual(states(first), ['confirmed', 'unconfirmed', 'different']);
      // The second member's last check states the same values again, but not when they were observed.
      assert.deepEqual([states(second)[0], states(second)[2]], ['unconfirmed', 'unconfirmed']);
    }),
    fastCheckParameters(50, 260901),
  );
});

test('a failed Monitor sequence shrinks to one labelled step and replays from its seed and path', async () => {
  const tried: string[] = [];
  // This claim is wrong on purpose. One check that names another registrar is enough to disprove it.
  const claim = fc.property(generatedSteps, (steps) => {
    const label = steps.map(describeStep).join(' then ');
    tried.push(label);
    const start = [check('a.example'), check('b.example')];
    const { reports } = play([start, ...steps], 'reviewed save');
    assert.ok(!reports.flat().some(({ field }) => field === 'registrarName'), label);
  });
  const failure = async (environment: Record<string, string>) => {
    tried.length = 0;
    try {
      await fc.assert(claim, fastCheckParameters(100, 260901, environment));
    } catch (error) {
      assert.ok(
        error instanceof Error && error.cause instanceof Error && 'propertyReplay' in error,
      );
      const { seed, path } = error.propertyReplay as { seed: number; path: string };
      return { label: error.cause.message, seed: String(seed), path };
    }
    return assert.fail('The wrong claim was not disproved.');
  };
  const shrunk = await failure({});
  assert.ok(tried.length > 1);
  assert.match(
    shrunk.label,
    /^[ab]\.example later, rdap (?:Second|Third) Registrar, [\w ]+, complete page, observed$/u,
  );
  const replayed = await failure({
    WHOISLEUTH_FAST_CHECK_SEED: shrunk.seed,
    WHOISLEUTH_FAST_CHECK_PATH: shrunk.path,
  });
  assert.deepEqual(
    [replayed.label, replayed.seed, tried],
    [shrunk.label, shrunk.seed, [shrunk.label]],
  );
});
