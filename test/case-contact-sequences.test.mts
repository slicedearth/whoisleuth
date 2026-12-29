// Contacts and decisions of one Case, in generated orders, with interrupted writes and an earlier copy that is imported
// again. The Case is read back from its stored text at every step. The expected record is kept here: a contact holds the
// source and time of the answer that it was first recorded from, and its decisions stay in the order they were made.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { fastCheckParameters } from './helpers/fast-check-config.mts';
import { at, collect, SUBJECT, type Published } from './support/evidence-consumers.mts';
import type { ResolvedAbuseRecipient } from '../frontend/src/lib/analysis/abuse-recipient-resolver.ts';
import { buildLookupRouteAnalysis } from '../frontend/src/lib/analysis/lookup-route-analysis.ts';
import { BrowserLocalDataError } from '../frontend/src/lib/browser-local-data.ts';
import {
  LookupCaseController,
  type LookupCaseApi,
} from '../frontend/src/lib/controllers/lookup-case-controller.ts';
import { buildLookupKeyFacts } from '../lib/lookup-key-facts.mts';
import { createLookupViewModel } from '../lib/lookup-response-contract.mts';
import { mergeCases, normalizeCaseStore } from '../packages/cases/case-migration-model.mts';
import type { CaseRecord } from '../packages/cases/case-record-contracts.mts';
import { openOrCreateCase, updateCase } from '../packages/cases/case-record-operations.mts';
import { buildCaseExport, serializeCaseStore } from '../packages/cases/case-storage-model.mts';

type Contact = 'directory desk' | 'registry copy' | 'referral desk' | 'registry office';
/** The role and the source that the publications give each contact, and the second at which its source answered. */
const CONTACTS: Readonly<
  Record<Contact, readonly [type: string, recipient: string, source: string, second: number]>
> = {
  'directory desk': [
    'registrar_report',
    'desk@directory.example',
    'WHOIS registrar abuse fields',
    4,
  ],
  'registry copy': ['registrar_report', 'desk@registry.example', 'Registry RDAP abuse entity', 1],
  'referral desk': ['registrar_report', 'desk@referral.example', 'Registrar RDAP abuse entity', 2],
  'registry office': [
    'registry_report',
    'office@registry.example',
    'Registry RDAP abuse entity',
    1,
  ],
};
const LOOKUPS: readonly Readonly<{ published: Published; offers: readonly Contact[] }>[] = [
  { published: {}, offers: ['directory desk', 'registry copy', 'registry office'] },
  {
    published: { referral: {}, minute: 1 },
    offers: ['directory desk', 'registry copy', 'referral desk', 'registry office'],
  },
  { published: { registry: null, minute: 2 }, offers: ['directory desk'] },
];
const expectedRoute = (lookup: number, contact: Contact) => {
  const [type, recipient, source, second] = CONTACTS[contact];
  return [
    type,
    recipient,
    source,
    at((LOOKUPS[lookup]!.published.minute ?? 0) * 60 + second),
  ] as const;
};

type Draft = 'drafting' | 'ready_for_review' | 'reviewed' | 'authorised';
/** A permitted decision for each state, and one that would leave out a review. */
const NEXT: Readonly<Record<Draft, Draft>> = {
  drafting: 'ready_for_review',
  ready_for_review: 'reviewed',
  reviewed: 'authorised',
  authorised: 'drafting',
};
const SKIPPED = {
  drafting: 'reviewed',
  ready_for_review: 'authorised',
  reviewed: 'submitted',
  authorised: 'acknowledged',
} as const;

/** The first attempt either saves, fails before anything is stored, or stores everything without a confirmation. */
type Write = 'saved' | 'lost' | 'unconfirmed';
/** What the page reports when a new contact is recorded, and when that is tried once more. */
const ATTEMPTS: Readonly<Record<Write, readonly string[]>> = {
  saved: ['committed', 'rejected'],
  lost: ['rejected', 'committed'],
  unconfirmed: ['unknown', 'rejected'],
};
type Step = Readonly<
  | { action: 'record'; lookup: number; contact: Contact; write: Write }
  | { action: 'decide'; contact: Contact; decision: 'next' | 'skipped' | 'backdated'; write: Write }
  | { action: 'export' }
  | { action: 'import'; write: Write }
>;
const describeStep = (step: Step) =>
  [
    step.action,
    ...('contact' in step ? [step.contact] : []),
    ...('lookup' in step ? [`from Lookup ${step.lookup + 1}`] : []),
    ...('decision' in step ? [step.decision] : []),
    ...('write' in step ? [step.write] : []),
  ].join(' ');

/** The contacts that the Lookup page offers for one collection, by their address. */
function routesOf({
  page,
  finishedAt,
}: Awaited<ReturnType<typeof collect>>): ReadonlyMap<string, ResolvedAbuseRecipient> {
  const { recipients } = buildLookupRouteAnalysis({
    now: finishedAt,
    result: page,
    lookupView: createLookupViewModel(page),
    profile: null,
    task: 'general',
    completedLookupDepth: 'deep',
  }).abuseRecipientResolution;
  return new Map(recipients.map((route) => [route.contact, route]));
}

async function offeredRoutes(t: TestContext) {
  const lookups: ReadonlyMap<string, ResolvedAbuseRecipient>[] = [];
  for (const [index, { published, offers }] of LOOKUPS.entries()) {
    const routes = routesOf(await collect(t, published));
    assert.deepEqual(
      [...routes.values()]
        .map(({ actionType, contact, source, observedAt }) => [
          actionType,
          contact,
          source,
          observedAt,
        ])
        .sort(),
      offers.map((contact) => expectedRoute(index, contact)).sort(),
    );
    lookups.push(routes);
  }
  return lookups;
}

class StoredCase {
  #text: string;
  write: Write = 'saved';

  constructor() {
    this.#text = serializeCaseStore(
      openOrCreateCase([], { domain: SUBJECT, source: 'lookup' }, at(180)).cases,
    );
  }

  read(): CaseRecord {
    const [record, ...others] = normalizeCaseStore(JSON.parse(this.#text)).cases;
    assert.ok(record && !others.length);
    return record;
  }

  /** Only the first attempt is interrupted. */
  save(update: (cases: CaseRecord[]) => CaseRecord[]) {
    const write = this.write;
    const text = serializeCaseStore(update([this.read()]));
    this.write = 'saved';
    if (write === 'lost') throw new Error('The write was interrupted.');
    this.#text = text;
    if (write === 'unconfirmed')
      throw new BrowserLocalDataError('LOCAL_DATA_COMMIT_UNKNOWN', 'The write was not confirmed.');
    return this.read();
  }

  /** What a reader sees of each contact, with every decision that counts. */
  contacts() {
    return Object.fromEntries(
      this.read().actions.map(
        ({ type, recipient, contactSource, routeObservedAt, state, history }) => {
          assert.ok(history.every(({ applied }) => applied));
          assert.equal(history.at(-1)!.nextState, state);
          const decisions = history.map(({ nextState, occurredAt }) => [nextState, occurredAt]);
          return [
            recipient,
            { route: [type, recipient, contactSource, routeObservedAt], decisions },
          ];
        },
      ),
    );
  }
}

async function play(
  lookups: readonly ReadonlyMap<string, ResolvedAbuseRecipient>[],
  steps: readonly Step[],
) {
  const stored = new StoredCase();
  const { id } = stored.read();
  const expected = new Map<
    string,
    { route: readonly string[]; decisions: [state: Draft, time: string][] }
  >();
  let copy = JSON.stringify(buildCaseExport([stored.read()], at(180)));
  for (const [index, step] of steps.entries()) {
    const label = `step ${index + 1}: ${describeStep(step)}`;
    const now = at(181 + index);
    if (step.action === 'export') {
      copy = JSON.stringify(buildCaseExport([stored.read()], now));
      continue;
    }
    stored.write = step.write;
    if (step.action === 'record') {
      // Recording a contact only edits the Case, so nothing else of the storage interface is supplied.
      const edit: LookupCaseApi['edit'] = async (caseId, patch) => {
        const saved = stored.save((cases) => updateCase(cases, caseId, patch, now).cases);
        return { record: saved, cases: [saved], pruned: 0 };
      };
      const controller = new LookupCaseController({ edit } as LookupCaseApi);
      const [, recipient] = CONTACTS[step.contact];
      const route = lookups[step.lookup]!.get(recipient)!;
      const record = async () =>
        (await controller.recordRecipient(stored.read(), route)).mutationOutcome;
      const outcomes = [await record(), await record()];
      if (expected.has(recipient)) assert.deepEqual(outcomes, ['rejected', 'rejected'], label);
      else {
        assert.deepEqual(outcomes, ATTEMPTS[step.write], label);
        expected.set(recipient, {
          route: expectedRoute(step.lookup, step.contact),
          decisions: [['drafting', now]],
        });
      }
    } else if (step.action === 'decide') {
      const [, recipient] = CONTACTS[step.contact];
      const action = stored.read().actions.find((item) => item.recipient === recipient);
      const decisions = expected.get(recipient)?.decisions;
      assert.equal(Boolean(action), Boolean(decisions), label);
      if (!action || !decisions) continue;
      const [state, decidedAt] = decisions.at(-1)!;
      const nextState = step.decision === 'skipped' ? SKIPPED[state] : NEXT[state];
      const occurredAt =
        step.decision === 'backdated' ? new Date(Date.parse(decidedAt) - 1).toISOString() : now;
      const decide = () =>
        stored.save(
          (cases) =>
            updateCase(
              cases,
              id,
              {
                actionUpdate: {
                  id: action.id,
                  transition: { nextState, sourceClass: 'analyst', occurredAt },
                },
              },
              now,
            ).cases,
        );
      if (step.decision !== 'next') assert.throws(decide, /not permitted|cannot precede/u, label);
      else {
        if (step.write !== 'saved') assert.throws(decide, /interrupted|not confirmed/u, label);
        // After a write that was not confirmed, the stored Case already shows the decision.
        if (step.write !== 'unconfirmed') decide();
        decisions.push([NEXT[state], now]);
      }
    } else {
      const merge = () => stored.save((cases) => mergeCases(cases, JSON.parse(copy)).cases);
      if (step.write !== 'saved') assert.throws(merge, /interrupted|not confirmed/u, label);
      merge();
    }
    stored.write = 'saved';
    assert.deepEqual(stored.contacts(), Object.fromEntries(expected), label);
  }
  return stored.contacts();
}

const writes = fc.constantFrom<Write[]>('saved', 'lost', 'unconfirmed');
const generatedContact = fc.constantFrom<Contact[]>(
  'directory desk',
  'registry copy',
  'referral desk',
);
const generatedStep: fc.Arbitrary<Step> = fc.oneof(
  fc.record({
    action: fc.constant('decide' as const),
    contact: generatedContact,
    decision: fc.constantFrom('next', 'next', 'skipped', 'backdated'),
    write: writes,
  }),
  generatedContact.chain((contact) =>
    fc.record({
      action: fc.constant('record' as const),
      lookup: fc.constantFrom(
        ...LOOKUPS.flatMap(({ offers }, index) => (offers.includes(contact) ? [index] : [])),
      ),
      contact: fc.constant(contact),
      write: writes,
    }),
  ),
  fc.record({ action: fc.constant('import' as const), write: writes }),
  fc.constant({ action: 'export' as const }),
);

test('Case contacts keep their first answer and every decision through interrupted writes and an earlier copy', async (t) => {
  const lookups = await offeredRoutes(t);
  const opening: readonly Step[] = [
    { action: 'record', lookup: 0, contact: 'directory desk', write: 'saved' },
    { action: 'export' },
    { action: 'decide', contact: 'directory desk', decision: 'next', write: 'saved' },
  ];
  await fc.assert(
    fc.asyncProperty(fc.array(generatedStep, { maxLength: 8 }), writes, async (steps, write) => {
      const contacts = await play(lookups, [
        ...opening,
        ...steps,
        { action: 'import', write },
        // A later Lookup offers the same contact again, and the registry's own contact for the first time.
        { action: 'record', lookup: 2, contact: 'directory desk', write: 'saved' },
        { action: 'record', lookup: 1, contact: 'registry office', write },
        { action: 'decide', contact: 'directory desk', decision: 'next', write },
      ]);
      const decidedAt = at(181 + opening.length + steps.length + 3);
      assert.deepEqual(contacts['desk@directory.example']!.route.slice(2), [
        'WHOIS registrar abuse fields',
        at(4),
      ]);
      assert.equal(contacts['desk@directory.example']!.decisions.at(-1)![1], decidedAt);
      assert.deepEqual(contacts['office@registry.example']!.route, [
        'registry_report',
        'office@registry.example',
        'Registry RDAP abuse entity',
        at(61),
      ]);
    }),
    fastCheckParameters(60, 260902),
  );
});

test('a registry answer dated after its own Lookup offers no contact and dates no fact', async (t) => {
  // The Lookup finished at the ninth second. An answer at that second is still part of it.
  for (const [second, usable] of [
    [1, true],
    [9, true],
    [10, false],
  ] as const) {
    const collected = await collect(t, { whois: null, storedRegistry: { at: at(second) } });
    const offered = [...routesOf(collected).values()].map(({ actionType, contact, observedAt }) => [
      actionType,
      contact,
      observedAt,
    ]);
    const registrar = buildLookupKeyFacts(collected.page).find(
      ({ id }) => id === 'registration.registrar',
    );
    assert.deepEqual(
      [offered.sort(), registrar?.value, registrar?.observedAt ?? null],
      [
        usable
          ? [
              ['registrar_report', 'desk@registry.example', at(second)],
              ['registry_report', 'office@registry.example', at(second)],
            ]
          : [],
        'Registry Registrar',
        usable ? at(second) : null,
      ],
      `answered at second ${second}`,
    );
  }
});
