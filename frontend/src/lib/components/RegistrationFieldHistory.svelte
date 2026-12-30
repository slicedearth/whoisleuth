<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import type { CaseRecord } from '#lib/cases.ts';
  import type { BulkSession } from '#lib/bulk-sessions.ts';
  import { loadBulkSessions } from '#lib/bulk-sessions.ts';
  import { subscribeBrowserLocalData } from '#lib/browser-local-data-service.ts';
  import { captureConsoleReferenceScope, subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import { runLookupEvidenceReplayWorker } from '#lib/lookup-evidence-replay-worker.ts';
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';
  import {
    bulkRegistrationCopy, caseRegistrationCopies, FIELD_COMPARISON_LABELS, FIELD_HISTORY_LIMITATIONS, REGISTRATION_HISTORY_FIELDS, REGISTRATION_HISTORY_LABELS,
    registrationFieldHistory, registrationValueText, RETAINED_COPY_LABELS, UNEXPLAINED_DIFFERENCE, type RegistrationHistoryField, type RetainedRegistrationCopy,
  } from '../../../../lib/registration-field-history.mts';
  import type { RegistrationCandidate } from '../../../../packages/evidence/registration-field-candidates.mts';

  let { record }: { record: CaseRecord } = $props();

  const MAX_FILES = 8;
  const id = $props.id();
  type Held = Readonly<{ copy: RetainedRegistrationCopy; where: string }>;
  let sessions = $state.raw<readonly BulkSession[]>([]), bulkState = $state<'loading' | 'ready' | 'unavailable'>('loading');
  let files = $state.raw<readonly Readonly<{ name: string; copies: readonly RetainedRegistrationCopy[] }>[]>([]);
  let field = $state<RegistrationHistoryField>('expires'), first = $state(''), excluded = $state.raw<ReadonlySet<string>>(new Set());
  let busy = $state(false), error = $state(''), message = $state('');
  let input = $state<HTMLInputElement>(), heading = $state<HTMLHeadingElement>();
  let active: AbortController | null = null, position = 0, generation = 0;

  const held = $derived<Held[]>([
    ...caseRegistrationCopies(record).map(copy => ({ copy, where: 'This Case' })),
    ...sessions.flatMap(session => session.results.filter(result => result.domain === record.domain).map(result => ({ copy: bulkRegistrationCopy(session, result), where: session.name }))),
    ...files.flatMap(file => file.copies.map(copy => ({ copy, where: file.name }))),
  ]);
  /** A copy without this field stays out. One that could hold it, but does not, is shown as holding nothing. */
  const available = $derived(held.filter(({ copy }) => copy.fields[field]));
  const chosen = $derived(available.filter(({ copy }) => !excluded.has(copy.id)));
  const ordered = $derived([...chosen.filter(({ copy }) => copy.id === first), ...chosen.filter(({ copy }) => copy.id !== first)]);
  const selectedById = $derived(new Map(chosen.map(item => [item.copy.id, item])));
  const history = $derived(registrationFieldHistory(ordered.map(item => item.copy), field));
  const omitted = $derived.by(() => {
    if (!history?.omittedCopies) return [];
    let local = history.omittedCopies;
    const breakdown = history.omittedByFile.map(({ file, copies }) => {
      local -= copies;
      const index = files.findIndex(item => item.copies[0]?.inputFile === file);
      return index < 0 ? `${copies} from an added file` : `${copies} from file ${index + 1} (${files[index]!.name})`;
    });
    if (local) breakdown.unshift(`${local} from this workspace`);
    return breakdown;
  });
  const describe = (item: Held) => `${RETAINED_COPY_LABELS[item.copy.kind]} · ${item.where}`;

  async function loadBulk() {
    const own = ++generation;
    try { const next = await loadBulkSessions(); if (own === generation) { sessions = next; bulkState = 'ready'; } }
    catch { if (own === generation) { sessions = []; bulkState = 'unavailable'; } }
  }
  function discardFiles() { active?.abort(); active = null; busy = false; files = []; error = ''; message = ''; if (input) input.value = ''; }
  onMount(() => {
    void loadBulk();
    let owner = captureConsoleReferenceScope();
    const unsubscribe = [subscribeBrowserLocalData('bulk_sessions', () => void loadBulk()),
      // Added files belong to the workspace that was open when they were chosen. Locking it or signing out ends that too.
      subscribeConsoleReferenceView(() => {
        const next = captureConsoleReferenceScope();
        if (owner.workspaceId !== next.workspaceId || owner.generation !== next.generation) discardFiles();
        if (owner.workspaceId !== next.workspaceId) { sessions = []; generation++; }
        owner = next;
      })];
    return () => unsubscribe.forEach(stop => stop());
  });
  onDestroy(() => { active?.abort(); generation++; });

  async function addFiles() {
    const selected = Array.from(input?.files ?? []);
    if (input) input.value = '';
    if (!selected.length || busy) return;
    error = ''; message = '';
    if (files.length + selected.length > MAX_FILES) { error = `Add up to ${MAX_FILES} files. No file was added.`; return; }
    const controller = new AbortController(), added: { name: string; copies: readonly RetainedRegistrationCopy[] }[] = [];
    active = controller; busy = true;
    try {
      for (const file of selected) {
        try { added.push({ name: file.name, copies: await runLookupEvidenceReplayWorker({ kind: 'registration_copies', file, position: ++position, domain: record.domain }, controller.signal) }); }
        catch (cause) { throw new Error(`${file.name}: ${cause instanceof Error ? cause.message : 'It could not be read.'} No file was added.`); }
      }
      if (active !== controller) return;
      files = [...files, ...added];
      const count = added.reduce((total, item) => total + item.copies.length, 0);
      message = `Read ${count} ${count === 1 ? 'copy' : 'copies'} for ${record.domain}. The files are not kept.`;
    } catch (cause) { if (active === controller) error = cause instanceof Error ? cause.message : 'The files could not be read. No file was added.'; }
    finally { if (active === controller) { active = null; busy = false; } }
  }
  function toggle(copyId: string, include: boolean) {
    const next = new Set(excluded);
    if (include) next.delete(copyId); else next.add(copyId);
    excluded = next;
  }
  async function compareWith(copyId: string) { first = copyId; await tick(); heading?.focus(); }
  const detail = (item: RegistrationCandidate) => [item.state === 'not_recorded' ? '' : item.state.replaceAll('_', ' '), item.complete === false ? 'incomplete' : ''].filter(Boolean).join(', ');
</script>

<svelte:window onpagehide={discardFiles} />

{#snippet origin(item: RegistrationCandidate)}
  <span>{[item.source ?? 'Publication not recorded', detail(item)].filter(Boolean).join(' · ')}</span>
  <span>{#if item.observedAt}Observed <EvidenceTimestamp value={item.observedAt} copyable={false} />{:else}Observation time not recorded{/if}</span>
{/snippet}

<section class="field-history" aria-label="Field history">
  <p>See what each retained copy of {record.domain} shows for one field, which publication supplied it and what it passed over. Nothing is requested or saved.</p>
  <fieldset class="fields"><legend>Field</legend>
    {#each REGISTRATION_HISTORY_FIELDS as value}<label><input type="radio" name="{id}-field" {value} bind:group={field}>{REGISTRATION_HISTORY_LABELS[value]}</label>{/each}
  </fieldset>
  <div class="add">
    <label class="btn file-btn" for="{id}-files">Add saved files<input id="{id}-files" type="file" multiple accept=".json,application/json" disabled={busy} bind:this={input} onchange={() => void addFiles()}></label>
    {#if files.length}<button class="btn" type="button" onclick={discardFiles}>Remove added files</button>{/if}
    <p>Saved Lookups, evidence exports, Case exports and Bulk session exports.</p>
  </div>
  {#if busy}<p role="status">Reading the selected files…</p>{:else if message}<p role="status">{message}</p>{/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if bulkState === 'unavailable'}<p class="warning">Saved Bulk sessions could not be read, so their copies are missing here.</p>{/if}

  {#if available.length}
    <details class="copies"><summary>{chosen.length} of {available.length} {available.length === 1 ? 'copy' : 'copies'} included</summary>
      <ul>{#each available as item (item.copy.id)}<li><label><input type="checkbox" checked={!excluded.has(item.copy.id)} onchange={event => toggle(item.copy.id, event.currentTarget.checked)}><span>{describe(item)}{#if item.copy.recordedAt}, {item.copy.recordedAs} <EvidenceTimestamp value={item.copy.recordedAt} copyable={false} />{/if}</span></label></li>{/each}</ul>
    </details>
  {/if}

  {#if history}
    <h3 tabindex="-1" bind:this={heading}>{REGISTRATION_HISTORY_LABELS[field]}: {history.distinctValues} different {history.distinctValues === 1 ? 'value' : 'values'} in {history.rows.length} {history.rows.length === 1 ? 'copy' : 'copies'}</h3>
    {#if history.rows.length === 1}<p>Add another copy to compare it with.</p>{/if}
    <ol>
      {#each history.rows as row, index (row.copy.id)}
        {const item = $derived(selectedById.get(row.copy.id)!)}
        <li class={{ different: row.comparison?.state === 'different' }}>
          <header>
            <div><strong>{row.name}: {describe(item)}</strong>
              <small>{#if row.copy.recordedAt}{row.copy.recordedAs[0]!.toUpperCase()}{row.copy.recordedAs.slice(1)} <EvidenceTimestamp value={row.copy.recordedAt} copyable={false} />{:else}Time not recorded{/if}{row.copy.requestedHostname && row.copy.requestedHostname !== record.domain ? ` · requested as ${row.copy.requestedHostname}` : ''}</small></div>
            {#if index}<button class="btn small" type="button" aria-label="Compare with this copy: {row.name}" onclick={() => void compareWith(row.copy.id)}>Compare with this copy</button>{/if}
          </header>
          <dl>
            <div><dt>Shown value</dt><dd>{#if row.reading?.chosen}<b>{registrationValueText(field, row.reading.chosen)}</b>{@render origin(row.reading.chosen)}{:else}Not held by this copy{/if}</dd></div>
            {#each row.reading?.others ?? [] as other}
              <div><dt>Passed over</dt><dd><b>{registrationValueText(field, other)}</b>{@render origin(other)}<span>{other.reason}</span></dd></div>
            {/each}
            {#if row.comparison}
              <div class="comparison"><dt>Against copy 1</dt><dd><b>{FIELD_COMPARISON_LABELS[row.comparison.state]}</b>{#if row.comparison.unexplained}<span>{UNEXPLAINED_DIFFERENCE}</span>{/if}{#each row.comparison.reasons as reason}<span>{reason}</span>{/each}</dd></div>
            {/if}
          </dl>
          {#if row.copy.omits && !row.comparison?.reasons.includes(row.copy.omits)}<p>{row.copy.omits}</p>{/if}
        </li>
      {/each}
    </ol>
    {#if history.omittedCopies}<p class="warning">{history.omittedCopies} more {history.omittedCopies === 1 ? 'copy is' : 'copies are'} not compared: {omitted.join(', ')}. Each selected file with this field has a place. Leave out some copies to compare the rest.</p>{/if}
    <ul class="limits">{#each FIELD_HISTORY_LIMITATIONS as limitation}<li>{limitation}</li>{/each}</ul>
  {:else if available.length}
    <p>Include at least one copy.</p>
  {:else}
    <p>{bulkState === 'loading' ? 'Reading saved Bulk sessions…' : 'No retained copy in this Case or in saved Bulk sessions holds this field. Add a saved file to read it.'}</p>
  {/if}
</section>

<style>
  .field-history{display:grid;gap:12px;min-width:0;padding-block:8px;overflow-wrap:anywhere}
  p,small,.limits{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .fields{display:flex;flex-wrap:wrap;gap:4px 18px;min-width:0;margin:0;padding:0;border:0}
  .fields legend{padding:0;font-size:var(--text-xs);color:var(--muted)}
  .fields label,.copies label{display:flex;align-items:center;gap:8px;min-height:32px;font-size:var(--text-sm)}
  .copies label{align-items:flex-start;padding-block:4px;font-size:var(--text-xs)}
  .add{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}
  .add p{flex:1 1 14rem;min-width:0}
  .file-btn input{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  .copies summary{cursor:pointer;min-height:32px;align-content:center;font-size:var(--text-xs)}
  .copies ul{display:grid;margin:0;padding:0;list-style:none}
  h3{margin:4px 0 0;font-size:var(--text-md);scroll-margin-top:76px}
  ol{display:grid;margin:0;padding:0;list-style:none}
  ol>li{display:grid;gap:8px;min-width:0;padding:12px;border-top:1px solid var(--border)}
  ol>li.different{box-shadow:inset 3px 0 var(--amber)}
  header{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:8px 16px}
  header>div{display:grid;gap:2px;flex:1 1 14rem;min-width:0;font-size:var(--text-sm)}
  dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:10px 24px;margin:0;font-size:var(--text-xs)}
  dl>div{min-width:0}
  dt{color:var(--muted)}
  dd{display:grid;gap:2px;margin:2px 0 0;line-height:1.5}
  dd b{font-size:var(--text-sm);font-weight:650}
  dd span{color:var(--muted)}
  .limits{padding-left:18px}
  .error{color:var(--danger)}
  .warning{color:var(--amber)}
</style>
