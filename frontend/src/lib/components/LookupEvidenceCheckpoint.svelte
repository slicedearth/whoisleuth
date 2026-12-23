<script lang="ts">
  import ComparedValue from './ComparedValue.svelte';
  import {
    compareAcquisitionTransitionPins,
    compareCheckpointPins,
    registrationScopeNotices,
    type CheckpointFact,
  } from '#lib/analysis/case-evidence-checkpoint.ts';
  import type {
    CaseEvidencePin,
    CaseTransitionExpectation,
  } from '#lib/cases.ts';
  import { clearsLocalMutationDraft, type LocalMutationOutcome } from '#lib/local-mutation-outcome.ts';
  import CopyButton from './CopyButton.svelte';
  import { evidenceFactCitation } from '#lib/analysis/evidence-copy.ts';
  import { MAX_CASE_CHECKPOINT_FACTS } from '../../../../packages/contracts/case-portability.mts';

  let {
    facts,
    pins,
    onsave,
    actionBusy = false,
    headingId = 'lookup-checkpoint-title',
    title = 'Retain selected normalised facts',
    allowTransition = true,
  }: {
    facts: readonly CheckpointFact[];
    pins: readonly CaseEvidencePin[];
    onsave: (
      selectedFields: string[],
      transitionExpectations?: Readonly<Record<string, CaseTransitionExpectation>>,
    ) => Promise<LocalMutationOutcome>;
    actionBusy?: boolean;
    headingId?: string;
    title?: string;
    allowTransition?: boolean;
  } = $props();

  let selectedFields = $state<string[]>([]);
  let transitionMode = $state(false);
  let transitionExpectations = $state<Record<string, CaseTransitionExpectation>>({});
  const selectable = $derived(facts.filter((fact) => fact.value !== null));
  const checkpointPins = $derived.by(() => {
    const retained = pins.filter((pin) => pin.checkpointId && pin.field);
    const latest = [...retained].sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))[0];
    return latest?.checkpointId
      ? retained.filter((pin) => pin.checkpointId === latest.checkpointId)
      : [];
  });
  const comparison = $derived(compareCheckpointPins(checkpointPins, facts));
  const transitionComparison = $derived(allowTransition ? compareAcquisitionTransitionPins(checkpointPins, facts) : []);

  function toggle(field: string, checked: boolean) {
    selectedFields = checked
      ? [...new Set([...selectedFields, field])].slice(0, MAX_CASE_CHECKPOINT_FACTS)
      : selectedFields.filter((item) => item !== field);
    if (!checked) {
      const { [field]: _removed, ...rest } = transitionExpectations;
      transitionExpectations = rest;
    } else if (transitionMode && !transitionExpectations[field]) {
      transitionExpectations = { ...transitionExpectations, [field]: 'preserve' };
    }
  }

  function setTransitionMode(enabled: boolean) {
    transitionMode = enabled;
    transitionExpectations = enabled
      ? Object.fromEntries(selectedFields.map((field) => [field, transitionExpectations[field] ?? 'preserve']))
      : {};
  }

  function setExpectation(field: string, expectation: CaseTransitionExpectation) {
    transitionExpectations = { ...transitionExpectations, [field]: expectation };
  }

  async function save() {
    if (actionBusy) return;
    const outcome = await onsave(selectedFields, transitionMode ? transitionExpectations : {});
    if (!clearsLocalMutationDraft(outcome)) return;
    selectedFields = [];
    transitionExpectations = {};
    transitionMode = false;
  }
</script>

<section class="checkpoint card" aria-labelledby={headingId}>
  <header>
    <div>
      <p class="eyebrow">Field checkpoint</p>
      <h4 id={headingId}>{title}</h4>
      <p>Choose the facts to keep for later review. Only the selected facts are saved.</p>
    </div>
    <button class="btn" type="button" disabled={actionBusy || !selectedFields.length} onclick={() => void save()}>Save {selectedFields.length || ''} checkpoint fact{selectedFields.length === 1 ? '' : 's'}</button>
  </header>

  {#each registrationScopeNotices(facts) as notice (notice)}<p class="limit">{notice}</p>{/each}
  {#if selectable.length}
    {#if selectedFields.length >= MAX_CASE_CHECKPOINT_FACTS}<p role="status">{MAX_CASE_CHECKPOINT_FACTS} facts selected. Save this checkpoint before selecting more.</p>{/if}
    {#if allowTransition}<label class="transition-toggle">
      <input type="checkbox" disabled={actionBusy} checked={transitionMode} onchange={(event) => setTransitionMode(event.currentTarget.checked)}>
      <span><strong>Plan an acquisition transition</strong><small>Declare whether each selected fact should be preserved, changed, or manually reviewed. A later Lookup verifies only what its sources can observe.</small></span>
    </label>{/if}
    <div class="fact-grid independent-grid">
      {#each selectable as fact (fact.field)}
        <div class="copyable-fact"><label>
          <input type="checkbox" disabled={actionBusy || !fact.observedAt || selectedFields.length >= MAX_CASE_CHECKPOINT_FACTS && !selectedFields.includes(fact.field)} checked={selectedFields.includes(fact.field)} onchange={(event) => toggle(fact.field, event.currentTarget.checked)}>
          <span>
            <strong>{fact.label}</strong>
            <small>{fact.value}</small>
            <small>{fact.source} · {fact.sourceState} · {fact.completeness}{fact.truncated ? ' · truncated' : ''}</small>
            {#if fact.observedAt}<small>Observed <time datetime={fact.observedAt}>{fact.observedAt}</time></small>
            {:else}<small>Observation time unavailable — a dated checkpoint cannot be saved.</small>{/if}
            {#if transitionMode && selectedFields.includes(fact.field)}
              <select disabled={actionBusy} aria-label={`Transition expectation for ${fact.label}`} value={transitionExpectations[fact.field] ?? 'preserve'} onchange={(event) => setExpectation(fact.field, event.currentTarget.value as CaseTransitionExpectation)}>
                <option value="preserve">Preserve this value</option>
                <option value="change">Expect this value to change</option>
                <option value="review">Review manually after transition</option>
              </select>
            {/if}
          </span>
        </label><CopyButton value={evidenceFactCitation(fact)} label="Copy citation" description={`Copy citation for ${fact.label}`} /></div>
      {/each}
    </div>
  {:else}
    <p class="empty">No normalised fact is available to checkpoint yet.</p>
  {/if}

  {#if transitionComparison.length}
    <section class="transition-review" aria-labelledby={`${headingId}-transition-review`}>
      <header>
        <div><p class="eyebrow">Acquisition transition review</p><h5 id={`${headingId}-transition-review`}>Reviewed transition plan</h5></div>
        <span>{transitionComparison.length} planned fact{transitionComparison.length === 1 ? '' : 's'}</span>
      </header>
      <div class="comparison">
        {#each transitionComparison as item (item.field)}
          <article data-state={item.transitionState}>
            <div><strong>{item.label}</strong><span>{item.transitionState.replaceAll('_', ' ')}</span></div>
            <dl>
              <div><dt>Expected</dt><dd>{item.expectation}</dd></div>
              <div><dt>Checkpoint</dt><dd>{item.before}</dd></div>
              <div><dt>Current</dt><dd>{item.after ?? 'Unavailable in this observation'}</dd></div>
            </dl>
            <small>{item.source} · {item.observedAt ?? 'Observation time unavailable'}</small>
            {#each item.limitations as limitation}<small>{limitation}</small>{/each}
          </article>
        {/each}
      </div>
      <p class="limit">Verified means the current observation matches the expectation you declared.</p>
    </section>
  {/if}

  {#if comparison.length}
    <details>
      <summary>Compare with latest saved checkpoint <span>{comparison.length} fact{comparison.length === 1 ? '' : 's'}</span></summary>
      <div class="comparison">
        {#each comparison as item (item.field)}
          <article data-state={item.state}>
            <div><strong>{item.label}</strong><span>{item.state.replaceAll('_', ' ')}</span></div>
            <dl>
              <div><dt>Checkpoint</dt><dd><ComparedValue value={item.before} other={item.after} comparable={item.state === 'changed'} /></dd></div>
              <div><dt>Current</dt><dd><ComparedValue value={item.after ?? (item.state === 'incomparable' ? 'Not established in this observation' : 'Not recorded in this observation')} other={item.before} comparable={item.state === 'changed' && item.after !== null} /></dd></div>
            </dl>
            <small>{item.source} · {item.observedAt ?? 'Observation time unavailable'}</small>
          </article>
        {/each}
      </div>
      <p class="limit">A later Lookup that fails or covers a different scope does not replace this checkpoint.</p>
    </details>
  {/if}
</section>

<style>
  .copyable-fact{display:grid;gap:8px;min-width:0;align-content:start}
  .checkpoint{display:grid;gap:12px;padding:var(--card-pad)}
  header{display:flex;align-items:flex-start;justify-content:space-between;gap:14px}
  h4,header p{margin:0}h4{margin-top:3px;font:700 var(--text-md) var(--mono)}
  header p:not(.eyebrow){max-width:760px;margin-top:6px;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .fact-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
  .fact-grid label{display:flex;gap:9px;min-width:0;padding:9px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel);cursor:pointer}
  .fact-grid input{flex:0 0 auto;margin-top:2px}
  .fact-grid span,.fact-grid strong,.fact-grid small{display:block;min-width:0}
  .fact-grid strong{font-size:var(--text-xs)}.fact-grid small{margin-top:3px;color:var(--muted);font-size:var(--text-2xs);overflow-wrap:anywhere}
  .fact-grid select{width:100%;margin-top:7px}
  .transition-toggle{display:flex;align-items:flex-start;gap:9px;padding:10px;border:1px solid color-mix(in srgb,var(--accent2) 35%,var(--border));border-radius:var(--radius-sm);background:var(--panel);cursor:pointer}
  .transition-toggle input{margin-top:2px}.transition-toggle span,.transition-toggle strong,.transition-toggle small{display:block}.transition-toggle strong{font-size:var(--text-xs)}.transition-toggle small{margin-top:3px;color:var(--muted);font-size:var(--text-2xs);line-height:1.45}
  details{border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
  summary{display:flex;justify-content:space-between;gap:8px;padding:10px;cursor:pointer;font:700 var(--text-xs) var(--font-heading)}
  summary span{color:var(--muted)}
  .comparison{display:grid;gap:7px;padding:0 10px 10px}
  .comparison article{padding:9px;border-left:3px solid var(--border);background:var(--panel-raised)}
  .comparison article[data-state="equal"]{border-color:var(--success)}
  .comparison article[data-state="changed"]{border-color:var(--amber)}
  .comparison article[data-state="conflicting"]{border-color:var(--danger)}
  .comparison article[data-state="unavailable"],.comparison article[data-state="missing"]{border-color:var(--muted);border-left-style:dotted}
  .comparison article[data-state="verified_change"],.comparison article[data-state="verified_preserved"]{border-color:var(--success)}
  .comparison article[data-state="unexpected_change"],.comparison article[data-state="change_not_observed"]{border-color:var(--amber)}
  .comparison article[data-state="indeterminate"]{border-color:var(--amber);border-left-style:dashed}
  .comparison article>div{display:flex;justify-content:space-between;gap:8px}.comparison article>div span{color:var(--muted);font:650 var(--text-2xs) var(--mono);text-transform:capitalize}
  dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin:7px 0}
  dl div{min-width:0}dt{color:var(--muted);font-size:var(--text-2xs)}dd{margin:2px 0 0;font-size:var(--text-xs);overflow-wrap:anywhere}
  article>small,.limit,.empty{color:var(--muted);font-size:var(--text-2xs)}
  .limit{margin:0;padding:0 10px 10px;line-height:1.45}.empty{margin:0}
  .transition-review{display:grid;gap:8px;padding:10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
  .transition-review>header{align-items:center}.transition-review h5{margin:2px 0 0;font:700 var(--text-sm) var(--mono)}.transition-review>header>span{color:var(--muted);font:650 var(--text-2xs) var(--mono)}.transition-review .comparison{padding:0}.transition-review .limit{padding:0}
  @media(max-width:760px){header{align-items:stretch;flex-direction:column}.fact-grid,dl{grid-template-columns:1fr}header .btn{width:100%}}
</style>
