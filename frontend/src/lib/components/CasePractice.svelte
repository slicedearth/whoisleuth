<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { CASE_PRACTICE_SCENARIOS, type CasePracticeScenario } from '#lib/analysis/case-practice.ts';
  import CasePracticeSession from './CasePracticeSession.svelte';
  import PracticeCompanion from './PracticeCompanion.svelte';
  let { onreset, visible = true, requestedScenario = null }: {
    onreset: (scenario: CasePracticeScenario) => void; visible?: boolean; requestedScenario?: string | null;
  } = $props();
  const knownScenario = (value: string | null) => CASE_PRACTICE_SCENARIOS.find(scenario => scenario.id === value)?.id;
  const initialScenario = untrack(() => knownScenario(requestedScenario)) ?? 'credential-form';
  let active = $state<CasePracticeScenario>(initialScenario);
  let selected = $state<CasePracticeScenario>(initialScenario);
  let previousRequest = untrack(() => requestedScenario);
  type PracticeStep = 'evidence' | 'assessment' | 'recheck';
  // The step and opening control of the change being proposed; every new proposal replaces both.
  let pendingStep = $state<PracticeStep>('evidence');
  let changeOrigin: HTMLElement | null = null;
  const unavailableRequest = $derived(requestedScenario !== null && !knownScenario(requestedScenario));
  $effect.pre(() => {
    if (requestedScenario === previousRequest) return;
    previousRequest = requestedScenario;
    const next = knownScenario(requestedScenario);
    // Later tour links propose a choice; only the existing confirmation replaces drafts.
    // A new proposal supersedes any task step or focus origin from an earlier one.
    if (next) { selected = next; pendingStep = 'evidence'; changeOrigin = null; }
  });
  let presentation = $state(false), companion = $state(false);
  // Three task-first entries into existing scenarios, each opening on the step it practises.
  const TASKS: readonly Readonly<{ scenario: CasePracticeScenario; step: PracticeStep; label: string; detail: string }>[] = [
    { scenario: 'credential-form', step: 'evidence', label: 'Review a reported link', detail: 'Pin what the reported page shows, with its source.' },
    { scenario: 'unobserved-lookalike', step: 'assessment', label: 'Decide what the evidence supports', detail: 'Record a conclusion that stays within the evidence.' },
    { scenario: 'provider-resolved', step: 'recheck', label: 'Check what changed after a report', detail: 'Compare a later check and a provider’s reply.' },
  ];
  let activeStep = $state<PracticeStep>('evidence');
  let stepRequest = $state.raw<Readonly<{ step: PracticeStep; nonce: number }> | null>(null);
  const titleOf = (id: CasePracticeScenario) => CASE_PRACTICE_SCENARIOS.find(scenario => scenario.id === id)?.title ?? '';
  async function focusStep(step: PracticeStep) {
    await tick();
    document.getElementById(`practice-${step}`)?.focus();
  }
  async function chooseTask(task: (typeof TASKS)[number], origin: HTMLElement) {
    if (task.scenario === active) {
      // Same practice: show the step without discarding drafts, withdrawing any pending proposal.
      selected = active; pendingStep = 'evidence'; changeOrigin = null;
      stepRequest = { step: task.step, nonce: (stepRequest?.nonce ?? 0) + 1 };
      return;
    }
    selected = task.scenario;
    pendingStep = task.step;
    changeOrigin = origin;
    await tick();
    document.getElementById('practice-change-confirmation')?.focus();
  }
  async function changeScenario() {
    activeStep = pendingStep;
    stepRequest = null;
    active = selected;
    pendingStep = 'evidence';
    if (activeStep === 'evidence') { await tick(); document.getElementById('case-practice-title')?.focus(); }
    else await focusStep(activeStep);
  }
  async function keepCurrent() {
    const origin = changeOrigin;
    selected = active; pendingStep = 'evidence'; changeOrigin = null;
    await tick();
    (origin?.isConnected ? origin : document.getElementById('practice-scenario-choice'))?.focus();
  }
</script>

<div class={['practice-reading', { presentation }]}>
{#if unavailableRequest}<p role="status">That exercise isn’t available. Choose another below.</p>{/if}
<div class="practice-tasks" role="group" aria-labelledby="practice-tasks-title">
  <h3 id="practice-tasks-title">Start with a task</h3>
  <ul>
    {#each TASKS as task (task.scenario)}
      <li><button class="btn" type="button" aria-describedby={`practice-task-${task.scenario}`} onclick={(event) => void chooseTask(task, event.currentTarget)}>{task.label}</button>
        <span id={`practice-task-${task.scenario}`}>{task.detail}</span></li>
    {/each}
  </ul>
</div>
  <div class="practice-settings">
  <div class="scenario-choice"><label>Practice scenario<select id="practice-scenario-choice" bind:value={selected} onchange={() => { pendingStep = 'evidence'; changeOrigin = null; }}>{#each CASE_PRACTICE_SCENARIOS as scenario}<option value={scenario.id}>{scenario.title}</option>{/each}</select></label>
    {#if selected !== active}<div role="group" aria-label="Confirm scenario change"><p id="practice-change-confirmation" tabindex="-1">Changing to <strong>{titleOf(selected)}</strong> discards this practice case and its drafts.</p><button class="btn" type="button" onclick={() => void changeScenario()}>Discard practice and change scenario</button><button class="btn" type="button" onclick={() => void keepCurrent()}>Keep current practice</button></div>{/if}
  </div>
    <details class="reading-options">
      <summary>Reading options</summary>
    <div class="practice-options" role="group" aria-label="Optional fictional presentation">
      <label><input type="checkbox" bind:checked={presentation}> Larger practice reading</label>
      <label><input type="checkbox" bind:checked={companion}> Show practice companion</label>
    </div>
    </details>
  </div>
{#if companion}<PracticeCompanion />{/if}
{#key active}<CasePracticeSession scenario={active} onreset={() => onreset(active)} {visible} startStep={activeStep} {stepRequest} />{/key}
</div>

<style>
  .practice-reading{min-width:0}.presentation{--text-xs:.95rem;--text-sm:1.0625rem;--text-md:1.1875rem;--text-lg:1.4rem}.practice-options{display:flex;flex-wrap:wrap;gap:8px 20px;margin-bottom:16px}.practice-options label{display:flex;align-items:center;gap:8px;min-height:44px;font-size:var(--text-sm)}.practice-options input{width:18px;height:18px;flex:none}@media print{.practice-options{display:none}}
  .practice-settings{display:flex;align-items:baseline;gap:8px 24px;flex-wrap:wrap;padding-block:14px;border-block:1px solid var(--border);margin-bottom:20px}
  .practice-settings .scenario-choice{flex:1 1 23rem;min-width:0;margin:0}
  .reading-options{min-width:0}
  .reading-options summary{min-height:44px;align-content:center;cursor:pointer;font-weight:600;font-size:var(--text-sm)}
  .practice-tasks{margin-bottom:18px}.practice-tasks h3{margin:0 0 10px;font-size:var(--text-md)}
  .practice-tasks ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr));gap:10px;margin:0;padding:0;list-style:none}
  .practice-tasks li{display:grid;gap:6px;min-width:0}.practice-tasks button{width:100%;min-height:44px;text-align:left}
  .practice-tasks span{color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .scenario-choice{display:grid;gap:12px;margin-bottom:20px;max-width:50rem}.scenario-choice label{display:grid;gap:8px;font-size:var(--text-sm)}select{min-width:0;max-width:100%;min-height:44px}.scenario-choice button{margin:0 8px 8px 0}.scenario-choice p{line-height:1.5}
</style>
