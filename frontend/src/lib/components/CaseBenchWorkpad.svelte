<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { CaseRecord } from '#lib/cases.ts';
  import type { CaseResponseStage, CaseResponseStageId } from '#lib/analysis/case-response-stage.ts';
  import { caseExcerpt } from '#lib/analysis/case-activity.ts';
  import { caseNumber } from '../../../../packages/cases/case-workflow-metadata.mts';
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';
  import CaseEvidenceFact from './CaseEvidenceFact.svelte';

  let { record, editor, next, openStage, inspectNote, openQuestions }: {
    record: CaseRecord;
    editor: Snippet;
    next: CaseResponseStage | undefined;
    openStage: (stage: CaseResponseStageId) => void;
    inspectNote: (origin: HTMLElement, id: string) => void;
    openQuestions: () => void;
  } = $props();
  const questions = $derived(record.assertions.filter(item => item.state === 'open'));
  const decisions = $derived([...record.decisions].reverse());
  const notes = $derived([...record.notes].reverse());
</script>

<h2>Workpad</h2>
<strong>{record.domain}</strong>
<p>Case …{caseNumber(record.id).slice(-8)}</p>
{#if next}
  <div class="next">
    <h3>{next.status === 'complete' ? 'Review' : 'Next action'} · {next.label}</h3>
    <p>{next.nextRequirement}</p>
    <button class="primary" type="button" onclick={() => openStage(next!.id)}>
      {next.id === 'assessment' ? 'Open decision editor' : 'Review ' + next.label.toLowerCase() + ' stage'}
    </button>
  </div>
{/if}
{@render editor()}
{#if next?.id !== 'assessment'}
  <button class="btn" type="button" onclick={() => openStage('assessment')}>Open decision editor</button>
{/if}
<details>
  <summary class={{ empty: !notes.length }}>Saved notes · {notes.length}</summary>
  {#each notes as item, index}
    <div>
      <small><EvidenceTimestamp value={item.createdAt} copyable={false} /></small>
      <p>Note: {caseExcerpt(item.body)}</p>
      <button class="btn small" type="button" onclick={event => inspectNote(event.currentTarget, item.id)}>Read saved note {index + 1}</button>
    </div>
  {:else}<p>No saved notes.</p>{/each}
</details>
<details>
  <summary class={{ empty: !questions.length }}>Open questions and assertions · {questions.length}</summary>
  {#each questions as item}
    <div>
      <small>{item.provenance ? 'Imported' : 'Analyst'} · {item.kind.replaceAll('_', ' ')}</small>
      <p>{caseExcerpt(item.statement)}</p>
    </div>
  {:else}<p>No open assertions.</p>{/each}
  <button class="btn small" type="button" onclick={openQuestions}>Edit assertions</button>
</details>
<details>
  <summary class={{ empty: !record.evidencePins.length }}>Evidence pins · {record.evidencePins.length}</summary>
  {#each record.evidencePins as pin, index}
    <details><summary>Pin {index + 1}: {caseExcerpt(pin.label)}</summary>
      <CaseEvidenceFact {pin} copyable />
    </details>
  {:else}<p>No retained pins. A conclusion requires at least one.</p>{/each}
  <button class="btn small" type="button" onclick={() => openStage('observation')}>Open observation editor</button>
</details>
<details>
  <summary class={{ empty: !decisions.length }}>Analyst decisions · {decisions.length}</summary>
  {#each decisions as item}
    <div>
      <strong>{caseExcerpt(item.summary)}</strong>
      <p>{caseExcerpt(item.rationale)}</p>
      <small>Confidence: {item.confidence} · {item.evidencePinIds.length} pin references</small>
      <small>Recorded <EvidenceTimestamp value={item.createdAt} copyable={false} /></small>
    </div>
  {:else}<p>No recorded decisions.</p>{/each}
</details>

<style>
  h2, h3, p { margin:0 0 6px; }
  h2 { font-size:var(--text-md); }
  h3 { font-size:var(--text-sm); }
  small, p { display:block; color:var(--muted); }
  small { font-size:var(--text-2xs); }
  div, details { min-width:0; border-top:1px solid var(--border); }
  summary { min-height:44px; align-content:center; font-weight:650; cursor:pointer; padding-block:8px; }
  details details summary { font-weight:500; }
  .empty:not(:hover) { color:var(--muted); font-weight:500; }
  .next { margin-top:12px; padding-bottom:0; }
  .next button { width:100%; }
  div { padding:12px 0; }
  button { max-width:100%; min-height:44px; margin-block:6px; white-space:normal; }
</style>
