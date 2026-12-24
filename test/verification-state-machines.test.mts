import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';

import * as fc from 'fast-check';

import {
  buildInvestigationPlan,
  RUNNABLE_INVESTIGATION_PLAN_RECIPES,
} from '../cli/investigation-plan.mts';
import { runInvestigationRecipe } from '../cli/investigation-run.mts';
import { runCli } from '../cli/runner.mts';
import { buildCliLookupDocument } from '../cli/saved-lookup.mts';
import { CLI_CT_SEARCH_SCHEMA_VERSION, CLI_DISCOVER_SCHEMA_VERSION, CLI_POSTURE_SCHEMA_VERSION } from '../cli/formatters/json.mts';
import { CLI_DISCOVERY_SCAN_VERSION } from '../cli/discovery-scan.mts';
import { requestLookup, type LookupRequestOptions } from '../lib/lookup-request.mts';
import { buildBulkSessionExport, mergeBulkSessions, normalizeBulkSessionStore, serializeBulkSessionStore } from '../packages/workspace/bulk-session-model.mts';
import { richBulkSessionStore } from './bulk-session-fixture.mts';
import { requiredValue } from './value-assertions.mts';
import {
  BRAND_PROFILE_SCHEMA,
  BRAND_PROFILE_SCHEMA_VERSION,
  mergeBrandProfiles,
  normalizeBrandProfileStore,
} from '../packages/workspace/brand-profile-model.mts';
import { CASE_STATUSES } from '../packages/cases/case-record-contracts.mts';
import {
  caseStatusRequiresClosure,
  createCase,
  updateCase,
} from '../packages/cases/case-record-operations.mts';
import {
  appendCaseDecision,
  CASE_ACTION_STATES,
  CASE_ACTION_EVENT_SOURCE_CLASSES,
  isLegalCaseActionTransition,
  type CaseActionEventSourceClass,
} from '../packages/cases/case-response-model.mts';
import { fastCheckParameters } from './helpers/fast-check-config.mts';

const NOW = '2026-08-22T00:00:00.000Z';
const PROPERTY_PARAMETERS = fastCheckParameters(80, 0x0051_a7e);

function profile(index: number) {
  return {
    id: `profile-${index}`,
    name: `Example Profile ${index}`,
    officialDomains: [`profile-${index}.example`],
    productNames: [],
    tlds: ['example'],
    approvedPartnerDomains: [],
    allowlistedDomains: [],
    allowlistedRegistrars: [],
    dkimSelectors: [],
    retiredDkimSelectors: [],
    mailProtectionProfile: 'standard',
    protectionAttestations: [],
    desiredPostureBaselines: [],
    trademarkOwner: '',
    trademarkRegistration: '',
    officialFaviconHash: '',
    officialFaviconPHash: '',
    pageBaseline: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

describe('bounded verification state machines', () => {
  test('preserves exactly the settled Bulk records across interruptions, resume and refused output', async () => {
    const targets = ['one.example', 'two.example', 'three.example', 'four.example'];
    await fc.assert(fc.property(
      fc.array(fc.integer({ min: 0, max: targets.length }), { minLength: 1, maxLength: 5 }),
      async limits => {
        const directory = await mkdtemp(join(tmpdir(), 'bulk-resume-model-'));
        const file = join(directory, 'retained.json');
        const retained = new Map<string, string>();
        try {
          for (const [index, limit] of [...limits, targets.length].entries()) {
            const clock = new Date(Date.parse(NOW) + index * 1000).toISOString();
            const pending = targets.filter(target => !retained.has(target));
            const abort = new AbortController();
            const called: string[] = [];
            const args = ['bulk', '--json', '--concurrency', '1', '--checkpoint', file, ...(index ? ['--resume'] : [])];
            const dependencies = {
              now: () => clock, signal: abort.signal, readBulkInput: async () => targets.join('\n'),
              stdout: { write() {} }, stderr: { write() {} },
              runUnifiedLookup: async (query: { value: string }) => {
                called.push(query.value);
                if (called.length > limit) abort.abort();
                return {
                  availability: { applicable: true, domain: query.value, state: 'registered', confidence: 'high' },
                  diagnostics: { version: 8, rdap: { status: 'success' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
                };
              },
            };
            assert.equal(await runCli([...args, '--output', file, '--force'], dependencies), 2);
            assert.deepEqual(called, []);
            const code = await runCli(args, dependencies);
            assert.equal(code, pending.length > limit ? 130 : 0);
            assert.deepEqual(called, pending.slice(0, limit + 1));
            for (const target of pending.slice(0, limit)) retained.set(target, clock);
            const saved = JSON.parse(await readFile(file, 'utf8'));
            assert.deepEqual(saved.results.map((row: { query: string; observedAt: string }) => [row.query, row.observedAt]), [...retained]);
            assert.deepEqual(await readdir(directory), ['retained.json']);
          }
          assert.equal(retained.size, targets.length);
        } finally { await rm(directory, { recursive: true, force: true }); }
      },
    ), fastCheckParameters(16, 0x7887));
  });

  test('migrates browser-local profiles while refusing every future import without mutation', async () => {
    await fc.assert(fc.property(
      fc.array(fc.constantFrom('load_legacy', 'merge_current', 'reject_future'), { minLength: 1, maxLength: 24 }),
      (actions) => {
        let store = normalizeBrandProfileStore([]);
        actions.forEach((action, index) => {
          if (action === 'load_legacy') {
            store = normalizeBrandProfileStore([profile(index)]);
          } else if (action === 'merge_current') {
            store = {
              version: BRAND_PROFILE_SCHEMA_VERSION,
              profiles: mergeBrandProfiles(store, {
                schema: BRAND_PROFILE_SCHEMA,
                version: BRAND_PROFILE_SCHEMA_VERSION,
                profiles: [profile(index)],
              }, { nowIso: NOW, makeId: () => `generated-${index}` }).profiles,
            };
          } else {
            const before = structuredClone(store);
            assert.throws(() => mergeBrandProfiles(store, {
              schema: BRAND_PROFILE_SCHEMA,
              version: BRAND_PROFILE_SCHEMA_VERSION + 1,
              profiles: [profile(index)],
            }, { nowIso: NOW }), /newer schema/u);
            assert.deepEqual(store, before);
          }
          assert.equal(store.version, BRAND_PROFILE_SCHEMA_VERSION);
          assert.deepEqual(normalizeBrandProfileStore(store), store);
          assert.equal(new Set(store.profiles.map((item) => item.id)).size, store.profiles.length);
        });
      },
    ), PROPERTY_PARAMETERS);
  });

  test('keeps Case status and decisions legal and append-only', async () => {
    const statuses = CASE_STATUSES.map((item) => item.value);
    const validRationale = fc.string({ maxLength: 39 }).map((suffix) => `R${suffix}`);
    const invalidRationale = fc.oneof(
      fc.constant(''),
      fc.array(fc.constantFrom(' ', '\t', '\n', '\r'), { minLength: 1, maxLength: 40 })
        .map((characters) => characters.join('')),
    );
    await fc.assert(fc.property(
      fc.array(fc.constantFrom(...statuses), { minLength: 1, maxLength: 16 }),
      fc.array(validRationale, { maxLength: 12 }),
      fc.array(invalidRationale, { minLength: 1, maxLength: 12 }),
      (statusSequence, rationales, invalidRationales) => {
        let record = createCase({ domain: 'case-state.example', source: 'manual' }, NOW);
        let cases = [record];
        for (const status of statusSequence) {
          if (caseStatusRequiresClosure(status)) {
            assert.throws(() => updateCase(cases, record.id, { status }, NOW), /deliberate closure review/u);
          } else {
            ({ cases, record } = updateCase(cases, record.id, { status }, NOW));
            assert.equal(record.status, status);
          }
        }
        let decisions = record.decisions;
        rationales.forEach((rationale, index) => {
          const before = [...decisions];
          decisions = appendCaseDecision(decisions, {
            summary: `Decision ${index}`,
            rationale,
          }, new Date(Date.parse(NOW) + index * 1_000).toISOString());
          assert.deepEqual(decisions.slice(0, before.length), before);
          assert.equal(decisions.length, before.length + 1);
        });
        invalidRationales.forEach((rationale, index) => {
          const before = structuredClone(decisions);
          assert.throws(() => appendCaseDecision(decisions, {
            summary: `Rejected decision ${index}`,
            rationale,
          }, new Date(Date.parse(NOW) + (rationales.length + index) * 1_000).toISOString()), /summary and rationale/u);
          assert.deepEqual(decisions, before);
        });
      },
    ), PROPERTY_PARAMETERS);
  });

  test('checks every response transition against independently enumerated source permissions', () => {
    // These expected permissions deliberately do not import the transition map
    // or copy its branching algorithm. Missing tuples are refusals.
    const allowed: Readonly<Record<CaseActionEventSourceClass, readonly string[]>> = {
      analyst: [
        'new>drafting', 'drafting>ready_for_review', 'drafting>terminal',
        'ready_for_review>drafting', 'ready_for_review>reviewed', 'ready_for_review>terminal',
        'reviewed>drafting', 'reviewed>authorised', 'reviewed>terminal',
        'authorised>drafting', 'authorised>submitted', 'authorised>terminal',
        'submitted>submitted', 'submitted>acknowledged', 'submitted>terminal',
        'acknowledged>acknowledged', 'acknowledged>terminal',
      ],
      provider: ['submitted>submitted', 'submitted>acknowledged', 'submitted>terminal', 'acknowledged>acknowledged', 'acknowledged>terminal'],
      import: ['submitted>submitted', 'submitted>acknowledged', 'submitted>terminal', 'acknowledged>acknowledged', 'acknowledged>terminal'],
      browser_local: ['new>drafting', 'ready_for_review>drafting', 'reviewed>drafting', 'authorised>drafting'],
      migration: ['new>drafting', 'new>ready_for_review', 'new>reviewed', 'new>authorised', 'new>submitted', 'new>acknowledged', 'new>terminal'],
    };
    for (const source of CASE_ACTION_EVENT_SOURCE_CLASSES) {
      for (const previous of [null, ...CASE_ACTION_STATES]) {
        for (const next of CASE_ACTION_STATES) {
          const tuple = `${previous ?? 'new'}>${next}`;
          assert.equal(isLegalCaseActionTransition(previous, next, source), allowed[source].includes(tuple), `${source}: ${tuple}`);
        }
      }
    }
  });

  test('distinguishes completed requests, analyst cancellation, and timeouts', async () => {
    type FetchImplementation = NonNullable<LookupRequestOptions['fetchImpl']>;
    const pendingFetch: FetchImplementation = (_input, init) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      assert.ok(signal);
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
    await fc.assert(fc.property(
      fc.array(fc.constantFrom('complete', 'cancel', 'timeout'), { minLength: 1, maxLength: 12 }),
      async (actions) => {
        for (const action of actions) {
          if (action === 'complete') {
            const outcome = await requestLookup('/api/lookup?q=request-state.example', {
              fetchImpl: async () => Response.json({
                query: 'request-state.example',
                type: 'domain',
                registrableDomain: 'request-state.example',
                rdap: {}, whois: {}, availability: { applicable: true, state: 'unknown' },
                diagnostics: { version: 8, rdap: { status: 'unsupported' }, whois: { status: 'partial' }, availability: { status: 'complete' } },
              }),
            });
            assert.equal(outcome.ok, true);
          } else if (action === 'cancel') {
            const controller = new AbortController();
            controller.abort('analyst_cancelled');
            const outcome = await requestLookup('/api/lookup?q=request-state.example', { fetchImpl: pendingFetch, signal: controller.signal });
            assert.deepEqual(outcome.ok ? 'unexpected' : outcome.kind, 'cancelled');
          } else {
            const outcome = await requestLookup('/api/lookup?q=request-state.example', { fetchImpl: pendingFetch, timeoutMs: 1 });
            assert.deepEqual(outcome.ok ? 'unexpected' : outcome.kind, 'timeout');
          }
        }
      },
    ), { ...PROPERTY_PARAMETERS, numRuns: Math.min(PROPERTY_PARAMETERS.numRuns, 30) });
  });

  test('preserves admitted limited source identities through storage, export and import', async () => {
    const requiredStates = ['partial', 'unavailable', 'unsupported', 'skipped', 'error', 'not_found'] as const;
    await fc.assert(fc.property(
      fc.array(fc.constantFrom(...requiredStates), { minLength: 1, maxLength: 10 }),
      (sequence) => {
        const raw = richBulkSessionStore(1);
        const expected = sequence.map((state, index) => ({ source: `source-${index}`, state, observedAt: index % 2 ? NOW : null }));
        const row = requiredValue(requiredValue(raw.sessions[0]).results[0]);
        row.sourceCoverage = expected.map((item) => ({ ...item, rawSource: 'Private fixture source payload' }));
        Object.assign(row, { rawWhois: 'Private fixture WHOIS body', notes: 'Private fixture analyst note' });
        const before = structuredClone(raw);
        const retained = normalizeBulkSessionStore(raw);
        const restored = normalizeBulkSessionStore(JSON.parse(serializeBulkSessionStore(retained)));
        const exported = buildBulkSessionExport(restored, NOW);
        const imported = mergeBulkSessions([], JSON.parse(JSON.stringify(exported)));
        for (const sessions of [retained.sessions, restored.sessions, exported.sessions, imported.sessions]) {
          const actual = requiredValue(requiredValue(sessions[0]).results[0]);
          assert.deepEqual(actual.sourceCoverage, expected);
          assert.doesNotMatch(JSON.stringify(sessions), /Private fixture/u);
        }
        assert.deepEqual(raw, before);
      },
    ), { ...PROPERTY_PARAMETERS, examples: [[requiredStates.slice()]] });
  });

  test('runs only fixed workflow prefixes and pauses at network or analyst approval boundaries', async () => {
    await fc.assert(fc.property(
      fc.constantFrom(...RUNNABLE_INVESTIGATION_PLAN_RECIPES),
      fc.boolean(),
      async (recipe, approveNetwork) => {
        const subject = recipe === 'lookalike-review' ? 'Example Organisation' : 'workflow-state.example';
        const plan = buildInvestigationPlan(recipe, subject, NOW);
        const calls: Array<{ command: string; arguments: readonly string[]; mode: string }> = [];
        const outputs: string[] = [];
        const result = await runInvestigationRecipe(recipe, subject, {
          approveNetwork,
          resumeInput: null,
          generatedAt: NOW,
          execute: async (command, args, inputs) => {
            const step = plan.steps[calls.length];
            assert.ok(step);
            assert.equal(command, step.command);
            assert.equal(args.length, step.arguments.length);
            step.arguments.forEach((argument, index) => {
              if (/^<[^>]+>$/u.test(argument)) {
                const reused = inputs.get(args[index]!);
                assert.ok(reused !== undefined && outputs.includes(reused), 'Substituted inputs must be exact earlier outputs.');
              } else assert.equal(args[index], argument);
            });
            for (const reference of inputs.keys()) assert.ok(args.includes(reference), 'No undeclared input may enter a command.');
            assert.ok(step.mode !== 'network' || approveNetwork, 'Network steps require this invocation to approve them.');
            calls.push({ command, arguments: args, mode: step.mode });
            if (step.mode === 'offline' && command !== 'discover') {
              let stdout = '', stderr = '';
              const read = (name?: string | null) => {
                assert.ok(name && inputs.has(name), 'Offline workflow steps may read only their supplied evidence.');
                return inputs.get(name)!;
              };
              const exitCode = await runCli([command, ...args], {
                now: () => NOW, stdout: { write(value) { stdout += value; } }, stderr: { write(value) { stderr += value; } },
                readArtifactInput: read, readExportInput: read, readCompareInput: read, readSourceReliabilityInput: read, readDiffInput: read,
              });
              assert.equal(stderr, '');
              outputs.push(JSON.stringify(JSON.parse(stdout)));
              return { exitCode, stdout };
            }
            assert.ok(['lookup', 'discover', 'posture', 'discover-scan', 'ct-search'].includes(command), 'New collection seams need an explicit fixture.');
            const output = command === 'lookup' ? buildCliLookupDocument(subject, {
              type: 'domain', value: subject, inputHostname: subject, registrableDomain: subject, isSubdomain: false,
            }, { diagnostics: { rdap: { status: 'unsupported' }, whois: { status: 'skipped' } }, availability: {} }, NOW, 'deep') : {
              schema: step.produces,
              version: command === 'discover' ? CLI_DISCOVER_SCHEMA_VERSION
                : command === 'posture' ? CLI_POSTURE_SCHEMA_VERSION
                  : command === 'ct-search' ? CLI_CT_SEARCH_SCHEMA_VERSION : CLI_DISCOVERY_SCAN_VERSION,
            };
            const stdout = JSON.stringify(output); outputs.push(stdout);
            return { exitCode: 0, stdout };
          },
        });
        assert.deepEqual(result.completedSteps.map((item) => item.id), plan.steps.slice(0, result.completedSteps.length).map((item) => item.id));
        assert.equal(result.currentStep?.id, plan.steps[result.completedSteps.length]?.id);
        assert.ok(result.state === 'complete' || result.state === 'awaiting_network_approval' || result.state === 'awaiting_analyst_selection');
        assert.equal(calls.some((call) => call.mode === 'network') && !approveNetwork, false);
        assert.equal(result.networkApprovedForThisRun, approveNetwork);
        if (result.state === 'awaiting_network_approval') assert.equal(result.currentStep?.mode, 'network');
        else if (result.state === 'awaiting_analyst_selection') assert.ok(result.currentStep?.arguments.some((argument) => /^<[^>]+>$/u.test(argument)));
        else { assert.equal(result.currentStep, null); assert.equal(result.completedSteps.length, plan.steps.length); }
      },
    ), { ...PROPERTY_PARAMETERS, examples: RUNNABLE_INVESTIGATION_PLAN_RECIPES.flatMap(recipe =>
      [false, true].map(approval => [recipe, approval] as [typeof recipe, boolean])) });
  });
});
