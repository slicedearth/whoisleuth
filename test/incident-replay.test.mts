import assert from 'node:assert/strict';
import test from 'node:test';
import { createCase, updateCase, buildCaseExport } from '../packages/cases/case-model.mts';
import type { DetectionRule } from '../packages/workspace/detection-rule-model.mts';
import { incidentReplay, type ReplaySelection } from '../frontend/src/lib/analysis/incident-replay.ts';
import { addAssessment, falsePositiveFixture, replayScores, type ReplayAssessment } from '../frontend/src/lib/analysis/incident-replay-scores.ts';

const first = '2026-02-01T00:00:00Z', second = '2026-02-04T00:00:00Z', at = '2026-04-01T00:00:00Z';
const old = createCase({domain:'store.example',evidence:{capturedAt:first,registrar:'Initial'}},first);
const later = updateCase([old],old.id,{evidence:{capturedAt:second,registrar:'Replacement'}},second).record;
const freeze = (item:typeof old, time:string) => new Blob([JSON.stringify(buildCaseExport([item],time))]);
const files = [freeze(old,'2026-02-02T00:00:00Z'),freeze(later,second)];
const baseline:DetectionRule = {id:'a',name:'First rule',enabled:true,riskDelta:1,tag:'',match:'all',
  conditions:[{field:'registrar',operator:'equals',value:'initial'}]};
const candidate:DetectionRule = {...baseline,conditions:[{field:'hasPasswordField',operator:'equals',value:false}]};

test('replay uses ordered frozen exports and withholds the future, labels and unobserved web values',async () => {
  const options = {files,at,baseline,candidate};
  const [early,late] = await incidentReplay({...options,files:[...files].reverse()});
  assert.equal(early?.baseline,'match');
  assert.equal(early?.candidate,'abstain');
  assert.notEqual(early?.known,early?.event);
  assert.doesNotMatch(JSON.stringify(early),/Replacement|disposition|actionHistory/);
  assert.equal(late?.baseline,'no match');
  await assert.rejects(incidentReplay({...options,files:files.slice(1)}));
  await assert.rejects(incidentReplay({...options,files:[files[0]!,freeze(later,first)]}));
  await assert.rejects(incidentReplay({...options,candidate:{...candidate,conditions:[{field:'disposition',operator:'present',value:''}]}}));
});

test('separate template families and withhold unknown labels from results', async () => {
  const steps = await incidentReplay({files,at,baseline,candidate});
  const first:ReplayAssessment = {family:'template',use:'assessment',label:'benign',step:steps[0]!};
  const history = addAssessment([],first);
  assert.throws(() => addAssessment(history,{...first,use:'practice',step:steps[1]!}));
  assert.throws(() => addAssessment(history,first));
  const next = addAssessment(history,{...first,label:'unknown',step:steps[1]!});
  assert.deepEqual(replayScores(next,'candidate'),{known:1,unknown:1,abstained:1,correct:0,falsePositives:0});
  assert.equal(replayScores(next,'baseline').falsePositives,1);
  const sample = falsePositiveFixture(first);
  assert.equal(sample?.originalSha256,steps[0]?.digest);
  assert.doesNotMatch(JSON.stringify(sample),/store\.example|Initial/);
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
    for (const selection of [files, [files[0]!, files[0]!], [files[0]!, new Blob(['private material'])]]) {
      await scope.onmessage({ data: { files: selection, at, baseline, candidate } });
    }
    assert.equal(replies.length, 3);
    assert.equal(Array.isArray(replies[0]?.steps) && replies[0].steps.length, 2);
    assert.match(replies[1]?.error ?? '', /advancing/iu);
    assert.ok(replies[2]?.error);
    assert.notEqual(replies[2].error, replies[1]?.error);
    assert.doesNotMatch(JSON.stringify(replies.slice(1)), /private material|store\.example|registrar|steps/iu);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'self', previous);
    else Reflect.deleteProperty(globalThis, 'self');
  }
});
