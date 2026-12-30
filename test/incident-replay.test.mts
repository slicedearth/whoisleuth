import assert from 'node:assert/strict';
import test from 'node:test';
import { createCase, updateCase, buildCaseExport } from '../packages/cases/case-model.mts';
import type { DetectionRule } from '../packages/workspace/detection-rule-model.mts';
import {
  incidentReplay,
  readReplayRules,
  type ReplaySelection,
} from '../frontend/src/lib/analysis/incident-replay.ts';
import {
  addAssessment,
  falsePositiveFixture,
  replayScores,
  type ReplayAssessment,
} from '../frontend/src/lib/analysis/incident-replay-scores.ts';

const first = '2026-02-01T00:00:00Z';
const second = '2026-02-04T00:00:00Z';
const at = '2026-04-01T00:00:00Z';
const initialCase = createCase(
  { domain: 'store.example', evidence: { capturedAt: first, registrar: 'Initial' } },
  first,
);
const updatedCase = updateCase(
  [initialCase],
  initialCase.id,
  { evidence: { capturedAt: second, registrar: 'Replacement' } },
  second,
).record;
const freeze = (item: typeof initialCase, time: string) =>
  new Blob([JSON.stringify(buildCaseExport([item], time))]);
const files = [freeze(initialCase, '2026-02-02T00:00:00Z'), freeze(updatedCase, second)];
const baseline: DetectionRule = {
  id: 'a',
  name: 'First rule',
  enabled: true,
  riskDelta: 1,
  tag: '',
  match: 'all',
  conditions: [{ field: 'registrar', operator: 'equals', value: 'initial' }],
};
const candidate: DetectionRule = {
  ...baseline,
  conditions: [{ field: 'hasPasswordField', operator: 'equals', value: false }],
};

test('a historical rule can be reviewed on one file without importing it or changing its findings', async () => {
  const historical = {
    schema: 'whoisleuth.detection-rules', version: 1, exportedAt: first,
    rules: [{ ...baseline, name: 'Former reviewer' }],
  };
  const load = (record: unknown) => readReplayRules(new Blob([JSON.stringify(record)]), at);
  const archive = await load(historical);
  assert.equal(archive.version, 1);
  const [step] = await incidentReplay({
    files: [files[0]!], at, fixed: true, baseline: archive.rules[0]!, candidate,
  });
  assert.equal(step?.baseline, 'match');
  assert.equal(step?.candidate, 'abstain');
  assert.deepEqual(step?.conditions, { baseline: ['match'], candidate: ['abstain'] });
  assert.deepEqual(step?.changes, []);
  assert.doesNotMatch(JSON.stringify(step), /Former reviewer/u);
  await assert.rejects(incidentReplay({ files, at, fixed: true, baseline, candidate }));
  for (const patch of [
    { version: 99 }, { exportedAt: '2030-01-01T00:00:00Z' },
    { rules: [baseline, baseline] }, { rules: [baseline, { name: 'private material' }] },
    { rules: [{ ...baseline, conditions: [{ field: 'hasExternalPasswordForm', operator: 'present' }] }] },
  ]) {
    await assert.rejects(load({ ...historical, ...patch }), /Choose a dated, supported/u);
  }
  const threshold = (value: unknown) => load({ ...historical, rules: [
    { ...baseline, conditions: [{ field: 'riskScore', operator: 'at_least', value }] },
  ] });
  for (const value of [null, false, true, [], [1], '', '  ']) {
    await assert.rejects(threshold(value), /Choose a dated, supported/u);
  }
  assert.equal((await threshold(0)).rules[0]?.conditions[0]?.value, 0);
  await assert.rejects(readReplayRules(new Blob([new Uint8Array(2 * 1024 * 1024 + 1)]), at));
});

test('replay exposes even the last matching retained value and marks empty lists as incomparable', async () => {
  const nameservers = Array.from(
    { length: 6 },
    (_, index) => 'ns' + index + '-' + 'a'.repeat(42) + '.example',
  );
  const a = createCase(
    { domain: 'store.example', evidence: { capturedAt: first, registrar: 'Initial', nameservers } },
    first,
  );
  const b = updateCase(
    [a],
    a.id,
    { evidence: { capturedAt: second, registrar: 'Later', nameservers: [] } },
    second,
  ).record;
  const [present, missing] = await incidentReplay({
    files: [freeze(a, first), freeze(b, second)],
    at,
    baseline,
    candidate: {
      ...candidate,
      conditions: [{ field: 'nameservers', operator: 'contains', value: 'ns5-' }],
    },
  });
  assert.equal(present?.candidate, 'match');
  assert.equal(
    present?.facts.find((fact) => fact.field === 'nameservers')?.value,
    nameservers.join(', '),
  );
  assert.equal(missing?.candidate, 'abstain');
  assert.deepEqual(missing?.changes, [
    'registrar: different recorded evidence.',
    'nameservers: no longer comparable, not a removal.',
  ]);
  assert.equal(
    missing?.facts.find((fact) => fact.field === 'nameservers')?.value,
    'Not comparable',
  );
});

test('replay uses ordered frozen exports and withholds the future, labels and unobserved web values', async () => {
  const options = { files, at, baseline, candidate };
  const [early, late] = await incidentReplay({ ...options, files: [...files].reverse() });
  assert.equal(early?.baseline, 'match');
  assert.equal(early?.candidate, 'abstain');
  assert.notEqual(early?.known, early?.event);
  assert.doesNotMatch(JSON.stringify(early), /Replacement|disposition|actionHistory/);
  assert.equal(late?.baseline, 'no match');
  await assert.rejects(incidentReplay({ ...options, files: files.slice(1) }));
  await assert.rejects(
    incidentReplay({ ...options, files: [files[0]!, freeze(updatedCase, first)] }),
  );
  await assert.rejects(
    incidentReplay({
      ...options,
      candidate: {
        ...candidate,
        conditions: [{ field: 'disposition', operator: 'present', value: '' }],
      },
    }),
  );
});

test('a selected page keeps each prediction but cannot explain the difference as a same-page change', async () => {
  const evidence = {
    capturedAt: first, scanDepth: 'deep', webObservationMode: 'selected_url', pageTitle: 'First',
    registrar: 'Initial', webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
  };
  const a = createCase({ domain: 'store.example', evidence }, first);
  const b = updateCase([a], a.id, {
    evidence: { ...evidence, capturedAt: second, pageTitle: 'Later', registrar: 'Replacement' },
  }, second).record;
  const steps = await incidentReplay({
    files: [freeze(a, first), freeze(b, second)], at, baseline,
    candidate: { ...candidate, conditions: [{ field: 'pageTitle', operator: 'equals', value: 'first' }] },
  });
  assert.deepEqual(steps.map(step => step.candidate), ['match', 'no match']);
  assert.equal(steps[1]?.sameScope, false);
  assert.match(steps[1]!.changes.join(' '), /same website or page is not established.*registrar: different/u);
  assert.doesNotMatch(steps[1]!.changes.join(' '), /pageTitle: different/u);
});

test('Risk needs one explicit model and depth; unrelated registrar conditions remain usable', async () => {
  const risk: DetectionRule = {
    ...candidate,
    conditions: [{ field: 'riskScore', operator: 'at_least', value: 50 }],
  };
  const run = async (
    firstModel: number | null,
    secondModel: number | null,
    firstDepth = 'fast',
    secondDepth = 'fast',
  ) => {
    const webCollectionQuality = {
      version: 1,
      page: 'complete',
      favicon: 'complete',
      combined: 'complete',
    };
    const firstCase = createCase(
      {
        domain: 'store.example',
        evidence: {
          capturedAt: first,
          registrar: 'Initial',
          riskScore: 60,
          riskModelVersion: firstModel,
          scanDepth: firstDepth,
          webCollectionQuality,
        },
      },
      first,
    );
    const secondCase = updateCase(
      [firstCase],
      firstCase.id,
      {
        evidence: {
          capturedAt: second,
          registrar: 'Replacement',
          riskScore: 40,
          riskModelVersion: secondModel,
          scanDepth: secondDepth,
          webCollectionQuality,
        },
      },
      second,
    ).record;
    return incidentReplay({
      files: [freeze(secondCase, second), freeze(firstCase, first)],
      at,
      baseline,
      candidate: risk,
    });
  };
  for (const steps of await Promise.all([
    run(1, 2),
    run(null, 1),
    run(null, null),
    run(1, 1, 'fast', 'deep'),
    run(1, 1, 'unknown', 'unknown'),
  ])) {
    assert.deepEqual(
      steps.map((step) => step.baseline),
      ['match', 'no match'],
    );
    assert.deepEqual(
      steps.map((step) => step.candidate),
      ['abstain', 'abstain'],
    );
    assert.ok(
      steps.every(
        (step) => step.facts.find((fact) => fact.field === 'riskScore')?.value === 'Not comparable',
      ),
    );
    const history = steps.map(
      (step) => ({ family: 'sample', use: 'assessment', label: 'incident', step }) as const,
    );
    assert.deepEqual(replayScores(history, 'candidate'), {
      known: 2,
      unknown: 0,
      abstained: 2,
      correct: 0,
      falsePositives: 0,
    });
  }
  const changed = await run(1, 2);
  assert.match(changed[1]!.changes.join(' '), /Scoring model changed/u);
  assert.doesNotMatch(changed[1]!.changes.join(' '), /riskScore: different/u);
  const good = await run(1, 1);
  assert.deepEqual(
    good.map((step) => step.candidate),
    ['match', 'no match'],
  );
  const decision: ReplayAssessment = {
    family: 'sample',
    use: 'assessment',
    label: 'incident',
    step: good[0]!,
  };
  for (const steps of [await run(2, 2), await run(1, 1, 'deep', 'deep')]) {
    assert.deepEqual(
      steps.map((step) => step.candidate),
      ['match', 'no match'],
    );
    assert.throws(
      () => addAssessment([decision], { ...decision, step: steps[1]! }),
      /model or collection depth/u,
    );
  }
});

test('separate template families and withhold unknown labels from results', async () => {
  const steps = await incidentReplay({ files, at, baseline, candidate });
  const first: ReplayAssessment = {
    family: 'template',
    use: 'assessment',
    label: 'benign',
    step: steps[0]!,
  };
  const history = addAssessment([], first);
  assert.throws(() => addAssessment(history, { ...first, use: 'practice', step: steps[1]! }));
  assert.throws(() => addAssessment(history, first));
  const next = addAssessment(history, { ...first, label: 'unknown', step: steps[1]! });
  assert.deepEqual(replayScores(next, 'candidate'), {
    known: 1,
    unknown: 1,
    abstained: 1,
    correct: 0,
    falsePositives: 0,
  });
  assert.equal(replayScores(next, 'baseline').falsePositives, 1);
  const sample = falsePositiveFixture(first);
  assert.equal(sample?.originalSha256, steps[0]?.digest);
  assert.doesNotMatch(JSON.stringify(sample), /store\.example|Initial/);
});

test('the replay worker separates order refusals from unreadable private content', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'self');
  const replies: { steps?: unknown; error?: string }[] = [];
  const scope = {
    onmessage: null as null | ((event: { data: ReplaySelection }) => Promise<void>),
    postMessage: (reply: (typeof replies)[number]) => replies.push(reply),
  };
  Object.defineProperty(globalThis, 'self', { configurable: true, value: scope });
  try {
    await import('../frontend/src/lib/workers/incident-replay.worker.ts');
    assert.ok(scope.onmessage);
    for (const selection of [
      files,
      [files[0]!, files[0]!],
      [files[0]!, new Blob(['private material'])],
    ]) {
      await scope.onmessage({ data: { files: selection, at, baseline, candidate } });
    }
    assert.equal(replies.length, 3);
    assert.equal(Array.isArray(replies[0]?.steps) && replies[0].steps.length, 2);
    assert.match(replies[1]?.error ?? '', /advancing/iu);
    assert.ok(replies[2]?.error);
    assert.notEqual(replies[2].error, replies[1]?.error);
    assert.doesNotMatch(
      JSON.stringify(replies.slice(1)),
      /private material|store\.example|registrar|steps/iu,
    );
  } finally {
    if (previous) Object.defineProperty(globalThis, 'self', previous);
    else Reflect.deleteProperty(globalThis, 'self');
  }
});
