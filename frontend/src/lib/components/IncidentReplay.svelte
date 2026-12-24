<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { runBrowserWorkerOperation } from '#lib/browser-worker-operation.ts';
  import type { DetectionRule } from '../../../../packages/workspace/detection-rule-model.mts';
  import type { ReplaySteps } from '#lib/analysis/incident-replay.ts';
  import {
    validReplaySelection,
    MAX_REPLAY_FILES,
    addAssessment,
    replayScores,
    falsePositiveFixture,
    type ReplayAssessment,
  } from '#lib/analysis/incident-replay-scores.ts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import './decision-review.css';

  let { rules, candidate }: { rules: DetectionRule[]; candidate: DetectionRule } = $props();
  let baselineId = $state('');
  let message = $state('');
  let family = $state('');
  let use = $state<ReplayAssessment['use']>('practice');
  let nextAction = $state('');
  let recordedAction = $state('');
  let label = $state<ReplayAssessment['label']>('unknown');
  let steps = $state.raw<ReplaySteps>([]);
  let index = $state(0);
  let history = $state.raw<ReplayAssessment[]>([]);
  let busy = $state(false);
  let heading = $state<HTMLElement>();
  let request: AbortController | undefined;
  const comparisons = $derived([
    { ruleLabel: 'Baseline', score: replayScores(history, 'baseline') },
    { ruleLabel: 'Draft', score: replayScores(history, 'candidate') },
  ]);
  const step = $derived(steps[index]);
  const baseline = $derived(rules.find((rule) => rule.id === baselineId));
  function clearDecision() {
    recordedAction = '';
    nextAction = '';
    label = 'unknown';
  }

  function clear() {
    request?.abort();
    busy = false;
    message = '';
    steps = [];
    index = 0;
    clearDecision();
  }
  onDestroy(clear);

  async function nextCheckpoint() {
    clearDecision();
    index++;
    await tick();
    heading?.focus();
  }

  async function load(files: File[]) {
    clear();
    if (!baseline || !validReplaySelection(files)) {
      message = 'Select a rule and 2 to 8 exports up to 16 MiB together.';
      return;
    }
    const controller = new AbortController();
    request = controller;
    busy = true;
    try {
      const result = await runBrowserWorkerOperation(
        {
          files,
          baseline: $state.snapshot(baseline),
          candidate: $state.snapshot(candidate),
          at: new Date().toISOString(),
        },
        {
          signal: controller.signal,
          createWorker: () =>
            new Worker(new URL('../workers/incident-replay.worker.ts', import.meta.url), {
              type: 'module',
            }),
          messages: {
            cancelled: 'Replay cancelled.',
            unavailable: 'Replay worker unavailable.',
            timeout: 'Replay took too long.',
            unreadable: 'Replay unavailable.',
            send: 'Could not send the files to the local worker.',
          },
          readResponse(value) {
            const data = value as { steps?: ReplaySteps; error?: string };
            if (typeof data?.error === 'string' && data.error.length <= 160)
              throw new TypeError(data.error);
            if (!Array.isArray(data?.steps) || data.steps.length !== files.length)
              throw new TypeError(
                'Use evidence-only rules and distinct, ordered exports of one Case and host.',
              );
            return data.steps;
          },
        },
      );
      if (!controller.signal.aborted) {
        steps = result;
        await tick();
        heading?.focus();
      }
    } catch (cause) {
      if (!controller.signal.aborted)
        message = cause instanceof Error ? cause.message : 'Check the selected exports.';
    } finally {
      if (!controller.signal.aborted) busy = false;
    }
  }
  function reveal() {
    if (!step || !nextAction || recordedAction) return;
    try {
      history = addAssessment(history, { family: family.toLowerCase().trim(), use, label, step });
      recordedAction = nextAction;
      message = '';
    } catch (cause) {
      message = cause instanceof Error ? cause.message : 'Check the session.';
    }
  }
  function saveExample() {
    const data = history.at(-1);
    const fixture = data && falsePositiveFixture(data);
    if (fixture)
      downloadLocalFile(
        new Blob([JSON.stringify(fixture, null, 2)], { type: 'application/json' }),
        'private-regression.json',
      );
  }
</script>

<details>
  <summary>Replay earlier evidence against this draft</summary>
  <div class="decision-review">
    <p
      >Use real snapshots of one Case exported separately at each checkpoint, not a reconstruction.
      Keep each template family in either practice or assessment. Only the selected rule fields are
      shown. Edits to either rule reset the session.</p
    >
    <label
      >Baseline rule<select
        bind:value={baselineId}
        onchange={() => {
          clear();
          history = [];
        }}
      >
        <option value="">Choose a saved rule</option>
        {#each rules as rule}<option value={rule.id}>{rule.name}</option>{/each}
      </select></label
    >
    <label
      >Frozen Case exports · 2 to 8 files<input
        disabled={!baseline || busy}
        type="file"
        accept=".json"
        multiple
        onchange={(event) => {
          const files = event.currentTarget.files;
          if (files?.length) void load(files.length > MAX_REPLAY_FILES ? [] : Array.from(files));
          event.currentTarget.value = '';
        }}
      /></label
    >
    {#if busy || step || history.length}<button
        type="button"
        class="btn"
        onclick={() => {
          clear();
          history = [];
          family = '';
        }}>Clear replay session</button
      >{/if}
    {#if message}<p role="alert">{message}</p>{/if}
    {#if step}
      <h4 bind:this={heading} tabindex="-1"
        >Checkpoint {index + 1} of {steps.length} · {step.host}</h4
      >
      <p>{step.source} · observed {step.event} · known by {step.known}</p>
      {#each step.facts as fact}
        {#if fact.value.length > 256}
          <details>
            <summary>{fact.field} · Show full value</summary>
            <p>{fact.value}</p>
          </details>
        {:else}
          <p>{fact.field} · {fact.value}</p>
        {/if}
      {/each}
      {#if !recordedAction}
        <label>Family alias<input bind:value={family} maxlength="40" disabled={index > 0} /></label>
        <label
          >Use<select bind:value={use} disabled={index > 0}
            ><option value="practice">Practice</option><option value="assessment">Assessment</option
            ></select
          ></label
        >
        <label
          >Next action<select bind:value={nextAction}
            ><option value="">Decide first</option>
            <option>Seek more evidence</option><option>Escalate</option><option>Monitor</option
            ><option>No action</option>
          </select></label
        >
        <label
          >Independent reference label<select bind:value={label}>
            <option value="unknown">Unknown</option><option value="incident"
              >Confirmed incident</option
            ><option value="benign">Confirmed benign</option>
          </select></label
        >
        <button type="button" class="btn" disabled={!nextAction || !family.trim()} onclick={reveal}
          >Reveal rule results</button
        >
      {:else}
        <p role="status">{recordedAction} · baseline: {step.baseline} · draft: {step.candidate}</p>
        {#if label === 'benign' && (step.baseline === 'match' || step.candidate === 'match')}
          <p
            >Keep the private reference with the original export. Retest that file when revising the
            rule. Expected result: no match.</p
          >
          <button type="button" class="btn" onclick={saveExample}
            >Download private false-positive reference</button
          >
        {/if}
        {#if index + 1 < steps.length}
          <button class="btn" type="button" onclick={nextCheckpoint}>Open next checkpoint</button>
        {:else}<p>Replay complete. No Case or rule was changed.</p>{/if}
      {/if}
    {/if}
    {#if history.length}
      <h4>Assessment only</h4>
      {#each comparisons as { ruleLabel, score }}
        <p
          >{ruleLabel} · correct: {score.correct} of {score.known} labelled · abstained on {score.abstained}
          labelled · false positives: {score.falsePositives} · unknown labels excluded: {score.unknown}</p
        >
      {/each}
    {/if}
  </div>
</details>
