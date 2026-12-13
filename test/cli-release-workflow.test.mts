import { requiredValue } from './value-assertions.mts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { parse } from 'yaml';

const WORKFLOW = readFileSync(new URL('../.github/workflows/cli-release.yml', import.meta.url), 'utf8');
type Step = { id?: string; run?: string; uses?: string; env?: Record<string, string>; if?: string; 'continue-on-error'?: boolean; with?: Record<string, unknown> };
const DOCUMENT = parse(WORKFLOW) as {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  jobs: Record<'prepare' | 'windows' | 'publish', { outputs?: Record<string, string>; 'runs-on': string; permissions?: Record<string, string>; environment?: string; needs?: string | string[]; if?: string; steps: Step[] }>;
};
const prepare = DOCUMENT.jobs.prepare.steps;
const publish = DOCUMENT.jobs.publish.steps;
const windows = DOCUMENT.jobs.windows.steps;
function commandIndex(steps: Step[], command: string): number {
  const matches = steps.flatMap((step, index) => step.run?.includes(command) ? [index] : []);
  assert.equal(matches.length, 1, `Expected one ${command} execution`);
  return requiredValue(matches[0]);
}

describe('scoped CLI release workflow', () => {
  test('can run only through an explicit tagged release dispatch', () => {
    assert.deepEqual(Object.keys(DOCUMENT.on), ['workflow_dispatch']);
    const provenance = requiredValue(prepare[commandIndex(prepare, 'node tools/release-provenance.mts')]);
    assert.equal(provenance.env?.EXPECTED_VERSION, '${{ inputs.version }}');
    assert.equal(provenance.env?.GITHUB_TOKEN, '${{ github.token }}');
    assert.equal(provenance.if, undefined);
    assert.equal(provenance['continue-on-error'], undefined);
    assert.equal(DOCUMENT.jobs.prepare.if, undefined);
    assert.ok(prepare.indexOf(provenance) < prepare.findIndex(step => step.run === 'npm run dependencies:audit'));
    assert.doesNotMatch(WORKFLOW, /publication_mode|initial-publish/u);
  });

  test('keeps preparation read-only and grants OIDC only to protected publication', () => {
    assert.deepEqual(DOCUMENT.permissions, { contents: 'read', actions: 'read' });
    assert.equal(DOCUMENT.jobs.prepare.permissions, undefined);
    assert.equal(DOCUMENT.jobs.publish.environment, 'npm-release');
    assert.deepEqual(new Set(DOCUMENT.jobs.publish.needs), new Set(['prepare', 'windows']));
    assert.deepEqual(DOCUMENT.jobs.publish.permissions, { contents: 'read', 'id-token': 'write' });
    assert.equal(Object.values(DOCUMENT.jobs).filter(job => job.permissions?.['id-token'] === 'write').length, 1);
    assert.doesNotMatch(WORKFLOW, /\b(?:contents|issues|pull-requests|actions|packages): write\b/u);
    const actions = [...prepare, ...windows, ...publish].flatMap(step => step.uses
      ? [{ action: step.uses.split('@')[0], revision: step.uses.split('@')[1] }] : []);
    // Required capabilities and immutable pins are the contract, not the full
    // action inventory or the order of unrelated preparation steps.
    for (const action of ['actions/checkout', 'actions/setup-node', 'actions/upload-artifact']) {
      assert.ok(prepare.some(step => step.uses?.startsWith(`${action}@`)), `Preparation requires ${action}`);
    }
    for (const action of ['actions/setup-node', 'actions/download-artifact']) {
      assert.ok(publish.some(step => step.uses?.startsWith(`${action}@`)), `Publication requires ${action}`);
    }
    for (const step of [...prepare, ...windows, ...publish].filter(step => step.uses?.startsWith('actions/checkout@'))) {
      assert.equal(step.with?.['persist-credentials'], false);
    }
    for (const { revision } of actions) assert.match(requiredValue(revision), /^[a-f0-9]{40}$/u);
  });

  test('requires native installation of the same producer archive before protected staging', () => {
    const job = DOCUMENT.jobs.windows;
    assert.equal(job.needs, 'prepare');
    assert.match(job['runs-on'], /^windows-/u);
    assert.deepEqual(job.permissions, { contents: 'read' });
    assert.equal(job.environment, undefined);
    assert.equal(job.if, undefined);
    const upload = requiredValue(prepare.find(step => step.uses?.startsWith('actions/upload-artifact@')));
    const digest = requiredValue(prepare[commandIndex(prepare, 'sha256sum --check')]);
    const outputs = DOCUMENT.jobs.prepare.outputs;
    assert.equal(outputs?.['candidate-id'], `\${{ steps.${upload.id}.outputs.artifact-id }}`);
    assert.equal(outputs?.['archive-sha'], `\${{ steps.${digest.id}.outputs.sha256 }}`);
    for (const steps of [windows, publish]) {
      const download = requiredValue(steps.find(step => step.uses?.startsWith('actions/download-artifact@')));
      assert.equal(download.with?.['artifact-ids'], "${{ needs.prepare.outputs.candidate-id || 'rerun-prepare' }}");
      const check = requiredValue(steps[commandIndex(steps, steps === windows ? '--verify-reviewed' : 'sha256sum --check')]);
      assert.ok(steps.indexOf(check) > steps.indexOf(download));
      assert.equal(check.env?.EXPECTED_SHA256, '${{ needs.prepare.outputs.archive-sha }}');
      assert.match(requiredValue(check.run), /EXPECTED_SHA256/u);
      assert.equal(check.if, undefined);
      assert.equal(check['continue-on-error'], undefined);
    }
  });

  test('can select the reviewed preparation attempt for published read-back', () => {
    const workflow = parse(readFileSync(new URL('../.github/workflows/cli-published-check.yml', import.meta.url), 'utf8'));
    const steps: Step[] = workflow.jobs.verify.steps;
    const download = requiredValue(steps.find(step => step.uses?.startsWith('actions/download-artifact@')));
    const upload = requiredValue(prepare.find(step => step.uses?.startsWith('actions/upload-artifact@')));
    const prefix = 'whoisleuth-cli-release-candidate';
    assert.equal(upload.with?.name, prefix + '-${{ github.run_attempt }}');
    assert.equal(workflow.on.workflow_dispatch.inputs.prepare_attempt.default, 0);
    assert.equal(download.with?.name, prefix + "${{ inputs.prepare_attempt && format('-{0}', inputs.prepare_attempt) || '' }}");
  });

  test('reviews one digest-bound archive before the stage-only registry action', () => {
    const uploadIndex = prepare.findIndex(step => step.uses?.startsWith('actions/upload-artifact@'));
    const stageIndex = commandIndex(publish, 'npm stage publish');
    assert.ok(uploadIndex > 0 && stageIndex > commandIndex(publish, 'sha256sum --check'));
    assert.match(WORKFLOW, /test "\$\{#archives\[@\]\}" -eq 1/gu);
    assert.equal((WORKFLOW.match(/sha256sum --check/gu) ?? []).length, 2);
    assert.doesNotMatch(WORKFLOW, /NODE_AUTH_TOKEN|NPM_FIRST_PUBLISH_TOKEN|\$\{\{ secrets\./u);
    assert.doesNotMatch(WORKFLOW, /(^|[^\w])npm publish(?:\s|$)/mu);
    assert.equal((WORKFLOW.match(/npm stage publish/gu) ?? []).length, 1);
    assert.match(WORKFLOW, /npm stage publish[^\n]+--access public --provenance/u);
    assert.ok(prepare.every(step => !/\bnpm (?:publish|stage publish)\b/u.test(step.run ?? '')));
    const auditIndex = prepare.findIndex(step => step.run === 'npm run dependencies:audit');
    const installIndex = commandIndex(prepare, 'npm ci --include=optional --ignore-scripts --audit=false');
    assert.ok(auditIndex > 0 && installIndex > auditIndex && installIndex < uploadIndex);
    const installedAuditIndex = commandIndex(prepare, 'npm run dependencies:audit -- --installed-candidate');
    const assemblyIndex = commandIndex(prepare, 'npm run cli:package:release');
    const releaseIndex = commandIndex(prepare, 'npm run release:check');
    const releaseStep = requiredValue(prepare[releaseIndex]);
    assert.ok(releaseIndex < assemblyIndex);
    assert.equal(releaseStep.if, undefined);
    assert.equal(releaseStep['continue-on-error'], undefined);
    assert.match(requiredValue(releaseStep.run), /^npm run release:check\s*$/mu);
    assert.doesNotMatch(requiredValue(releaseStep.run), /--contribution|version:check|\|\||continue-on-error/u);
    assert.ok(assemblyIndex > installIndex && installedAuditIndex > assemblyIndex && installedAuditIndex < uploadIndex);
    assert.match(requiredValue(prepare[installedAuditIndex]?.run), /"\$RELEASE_DIRECTORY\/installed-dependencies\.json"/u);
    assert.equal((WORKFLOW.match(/npm run dependencies:audit/gu) ?? []).length, 2);
    assert.equal(prepare[uploadIndex]?.with?.['retention-days'], 90);
    const bindingIndex = commandIndex(prepare, '--installed-dependencies');
    assert.ok(bindingIndex > installedAuditIndex && bindingIndex < uploadIndex);
    const downloadedBindingIndex = commandIndex(publish, '--installed-dependencies');
    assert.ok(downloadedBindingIndex > commandIndex(publish, 'sha256sum --check') && downloadedBindingIndex < stageIndex);
    for (const step of [prepare[bindingIndex], publish[downloadedBindingIndex]]) assert.match(requiredValue(step?.run), /--offline$/u);
    const validatorCheckout = publish.find(step => step.uses?.startsWith('actions/checkout@'));
    assert.equal(validatorCheckout?.with?.ref, '${{ needs.prepare.outputs.source-sha }}');
  });
});
