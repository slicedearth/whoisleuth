<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { runBrowserWorkerOperation } from '#lib/browser-worker-operation.ts';
  import type { DetectionRule } from '../../../../packages/workspace/detection-rule-model.mts';
  import type { ReplaySteps, readReplayRules } from '#lib/analysis/incident-replay.ts';
  import {
    validReplaySelection,
    MAX_REPLAY_FILES,
    addAssessment,
    replayScores,
    falsePositiveFixture,
    type ReplayAssessment,
  } from '#lib/analysis/incident-replay-scores.ts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import './decision-review.css';

  let { rules, candidate }: { rules: DetectionRule[]; candidate: DetectionRule } = $props();
  type RuleArchive = Awaited<ReturnType<typeof readReplayRules>>;
  let archive = $state.raw<RuleArchive>();
  let fixed = $state(false);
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
  const baseline = $derived((archive?.rules ?? rules).find((rule) => rule.id === baselineId));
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

  function reset() {
    clear();
    history = [];
    family = '';
  }

  async function load(files: File[], ruleFile?: File) {
    clear();
    if (ruleFile) {
      reset();
      archive = undefined;
      baselineId = '';
    }
    const selected = baseline;
    if (!ruleFile && (!selected || !validReplaySelection(files, fixed))) {
      message = fixed ? 'Choose a rule and one Case export up to 16 MiB.'
        : 'Select a rule and 2 to 8 exports up to 16 MiB together.';
      return;
    }
    const controller = new AbortController();
    request = controller;
    busy = true;
    const at = new Date().toISOString();
    try {
      const result = await runBrowserWorkerOperation(
        ruleFile ? { ruleFile, at } : {
          files,
          baseline: $state.snapshot(selected),
          candidate: $state.snapshot(candidate),
          fixed,
          at,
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
            const data = value as { steps?: ReplaySteps; error?: string; archive?: RuleArchive };
            if (typeof data?.error === 'string' && data.error.length <= 160)
              throw new TypeError(data.error);
            if (ruleFile && data.archive?.rules.length) return data.archive;
            if (!ruleFile && Array.isArray(data?.steps) && data.steps.length === files.length)
              return data.steps;
            throw new TypeError('Could not read the selected files.');
          },
        },
      );
      if (controller.signal.aborted) return;
      if (Array.isArray(result)) {
        steps = result;
        await tick();
        heading?.focus();
      } else {
        archive = result;
      }
    } catch (cause) {
      if (!controller.signal.aborted)
        message = cause instanceof Error ? cause.message : 'Check the selected exports.';
    } finally {
      if (!controller.signal.aborted) busy = false;
    }
  }
  function reveal() {
    if (fixed || !step || !nextAction || recordedAction) return;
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
    <label>Review mode
      <select bind:value={fixed} onchange={reset}>
        <option value={false}>Blind replay over time</option>
        <option value={true}>Compare rules on one frozen Case</option>
      </select>
    </label>
    {#if fixed}
      <p>Hold the evidence fixed. This comparison does not count towards assessment.</p>
    {:else}
      <p>Use separately dated exports of one Case. Keep each template family in either
        practice or assessment. Editing a rule resets the session.</p>
    {/if}
    <label>Historical rule export (optional, 2 MiB)
      <input type="file" accept=".json" disabled={busy}
        onchange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) void load([], file);
          event.currentTarget.value = '';
        }} />
    </label>
    {#if archive}
      <p role="status">Rule export v{archive.version} · {archive.exportedAt} · not imported</p>
      <button class="btn" type="button" onclick={() => {
        reset();
        baselineId = '';
        archive = undefined;
      }}>Remove rule file</button>
    {/if}
    <label>Baseline rule
      <select bind:value={baselineId} onchange={reset} disabled={busy}>
        <option value="">{archive ? 'Choose an exported rule' : 'Choose a saved rule'}</option>
        {#each archive?.rules ?? rules as rule}
          <option value={rule.id}>{rule.name}{rule.enabled ? '' : ' (disabled)'}{archive ? ' · ' + rule.id : ''}</option>
        {/each}
      </select>
    </label>
    {#if baseline && !baseline.enabled}
      <p role="status">This baseline is disabled. Replay shows what it would match if enabled.</p>
    {/if}
    <label>{fixed ? 'Frozen Case export · 1 file' : 'Frozen Case exports · 2 to 8 files'}
      <input disabled={!baseline || busy} type="file" accept=".json" multiple={!fixed}
        onchange={(event) => {
          const files = event.currentTarget.files;
          if (files?.length) void load(files.length > MAX_REPLAY_FILES ? [] : Array.from(files));
          event.currentTarget.value = '';
        }} />
    </label>
    {#if busy || step || history.length}
      <button type="button" class="btn" onclick={reset}>Clear replay session</button>
    {/if}
    {#if message}<p role="alert">{message}</p>{/if}
    {#if step}
      <h4 bind:this={heading} tabindex="-1"
        >Checkpoint {index + 1} of {steps.length} · {step.host}</h4
      >
      <div class="checkpoint-times">
        <span>Capture route: {step.source === 'unknown' ? 'Not recorded' : step.source}</span>
        <span>Observed <time datetime={step.event} title={step.event}>{formatEvidenceDate(step.event)}</time></span>
        <span>Exported <time datetime={step.known} title={step.known}>{formatEvidenceDate(step.known)}</time></span>
      </div>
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
      {#if !fixed && !recordedAction}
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
        <p role="status">{recordedAction || 'Fixed evidence'} · baseline: {step.baseline} · draft: {step.candidate}</p>
        {#if baseline}
          <h4>What explains the result?</h4>
          <p>{step.baseline === step.candidate
            ? 'Both rules give the same result on this evidence.'
            : 'The rule choice changes the result on the same evidence.'}</p>
          {#if index > 0 && step.sameScope}
            {const previous = $derived(steps[index - 1])}
            {#if previous}
              <p>Since the previous checkpoint: baseline {previous.baseline} → {step.baseline};
                draft {previous.candidate} → {step.candidate}.</p>
            {/if}
          {/if}
          {#each step.changes as change}<p>{change}</p>{/each}
          {#if fixed || archive}
            <p class="subtle">Both use the current evaluator, not an earlier software release.</p>
          {/if}
          <div class="review-pair">
            {#each [{ name: 'Baseline', rule: baseline, outcomes: step.conditions.baseline },
              { name: 'Draft', rule: candidate, outcomes: step.conditions.candidate }] as side}
              <article>
                <strong>{side.name}{side.rule.enabled ? '' : ' (if enabled)'} · {side.rule.match} conditions</strong>
                {#each side.rule.conditions as condition, i}
                  <p>{condition.field} {condition.operator.replaceAll('_', ' ')}
                    {condition.operator === 'present' ? '' : String(condition.value)}
                    · {side.outcomes[i]}</p>
                {/each}
              </article>
            {/each}
          </div>
        {/if}
        {#if !fixed && label === 'benign' && (step.baseline === 'match' || step.candidate === 'match')}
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

<style>
  .checkpoint-times {
    display: grid;
    gap: 4px;
    color: var(--muted);
    font-size: var(--text-sm);
  }
</style>
