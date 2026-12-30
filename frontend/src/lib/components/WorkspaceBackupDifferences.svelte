<script lang="ts">
  import type { BackupComparison } from '#lib/analysis/workspace-backup-comparison.ts';
  import { BACKUP_RECORD_LABELS as labels, MAX_RECOVERY_CHOICES as batchSize, type RecoveryChoice } from '#lib/analysis/workspace-backup-selection.ts';
  import { MAX_WORKSPACE_ARCHIVE_PASSPHRASE_BYTES } from '#lib/workspace-archive.ts';
  import Pagination from './Pagination.svelte';

  type Side = 'A' | 'B';
  type Change = NonNullable<BackupComparison['sections'][number]['changes']>[number];
  let { result, disabled, onpreview }: {
    result: BackupComparison;
    disabled: boolean;
    onpreview: (side: Side, choices: readonly RecoveryChoice[], passphrase: string) => Promise<void>;
  } = $props();
  const pageSize = 15;
  let side = $state<Side>('A');
  let page = $state(1);
  let query = $state('');
  let filter = $state('');
  let passphrase = $state('');
  let choices = $state.raw<readonly RecoveryChoice[]>([]);
  const encrypted = $derived((side === 'A' ? result.first : result.second).encrypted);
  const changes = $derived(result.sections.flatMap(({ recordSection, changes }) =>
    recordSection && changes ? changes.map(change => ({ ...change, section: recordSection })) : []));
  const matches = $derived.by(() => {
    const text = query.trim().toLowerCase();
    return changes.filter(item => (!text || item.key.toLowerCase().includes(text))
      && (!filter || item.section === filter || (filter === 'chosen' && chosen(item))
        || (filter === 'decisions' && (item.section === 'analystReviewState' || item.decisions?.length
          || item.fields?.some(field => ['Status', 'Disposition', 'Review reason', 'Decisions'].includes(field.label))))));
  });
  const pageCount = $derived(Math.max(1, Math.ceil(matches.length / pageSize)));
  const current = $derived(Math.min(page, pageCount));
  function chosen(item: RecoveryChoice) {
    return choices.some(choice => choice.section === item.section && choice.key === item.key);
  }
  function toggle({ section, key }: RecoveryChoice, checked: boolean) {
    choices = checked ? [...choices, { section, key }] : choices.filter(item => item.section !== section || item.key !== key);
    if (!choices.length) passphrase = '';
  }
  function reset() {
    passphrase = '';
    choices = [];
    if (filter === 'chosen') filter = '';
    page = 1;
  }
  function preview() {
    void onpreview(side, choices, passphrase);
    passphrase = '';
  }
</script>

{#snippet fields(item: Change)}
  {#each item.fields ?? [] as field}
    <p><strong>{field.label}</strong> · {field.a === field.b
      ? (field.a === 'Recorded' ? 'Content differs' : `Content differs (${field.a} in each)`)
      : `A: ${field.a} · B: ${field.b}`}</p>
  {/each}
{/snippet}

{#if changes.length}
  <section aria-label="Record differences">
    <h4>Record differences ({changes.length})</h4>
    <p>Matched by exact ID, list name or review subject. A renamed list appears under each name. Only A or Only B does not mean deleted. Private field text stays hidden.</p>
    <div class="controls">
      <label>Show records
        <select bind:value={filter} onchange={() => page = 1}>
          <option value="">All differences</option>
          <option value="decisions">Analyst decisions and status</option>
          {#each result.sections as section}
            {#if section.changes?.length}<option value={section.id}>{section.label}</option>{/if}
          {/each}
          <option value="chosen">Selected for preview</option>
        </select>
      </label>
      <label>Find ID, list name or review subject
        <input type="search" bind:value={query} maxlength="128" autocomplete="off" spellcheck="false" oninput={() => page = 1}>
      </label>
      <label>Recovery source
        <select bind:value={side} onchange={reset} {disabled}>
          <option value="A">Backup A</option>
          <option value="B">Backup B</option>
        </select>
      </label>
    </div>
    <p>Select up to {batchSize} whole records from one backup. Switching source clears the selection. Linked records and original files are not automatically included.</p>
    <p role="status">{matches.length} matching · {choices.length} selected from {side} across all pages</p>
    <ul aria-label="Changed records">
      {#each matches.slice((current - 1) * pageSize, current * pageSize) as change (JSON.stringify([change.section, change.key]))}
        <li>
          <div class="record">
            <strong>{labels[change.section]}</strong><code>{change.key}</code><span>{change.state}</span>
            {#if change.state === 'Identity conflict'}
              <span>Same Case ID, different domains. Review separately.</span>
            {:else if change.state === 'Changed' || change.state === 'Only ' + side}
              <label class="pick">
                <input type="checkbox" checked={chosen(change)} disabled={disabled || (!chosen(change) && choices.length >= batchSize)}
                  onchange={event => toggle(change, event.currentTarget.checked)}>
                <span>Select from {side}<span class="sr-only">: {labels[change.section]} {change.key}</span></span>
              </label>
            {:else}<span>Not in {side}</span>{/if}
          </div>
          {#if change.fields?.length || change.decisions?.length}
            <details>
              <summary>{change.fields?.length ? `Changed fields (${change.fields.length})` : `Saved decisions (${change.decisions?.length})`}<span class="sr-only"> for {labels[change.section]} {change.key}</span></summary>
              {@render fields(change)}
              {#each change.decisions ?? [] as decision}
                <div class="decision">
                  <strong>Decision <code>{decision.key}</code> · {decision.state}</strong>
                  {@render fields(decision)}
                </div>
              {/each}
            </details>
          {:else if change.state === 'Changed'}
            <p>The stored record differs. Individual fields could not be distinguished.</p>
          {/if}
        </li>
      {/each}
    </ul>
    {#if !matches.length}<p>No records match this filter.</p>{/if}
    <Pagination currentPage={current} {pageCount} setPage={value => page = value} ariaLabel="Changed record pages" />
    {#if choices.length}
      {#if encrypted}
        <label>Re-enter passphrase for backup {side}
          <input type="password" autocomplete="off" maxlength={MAX_WORKSPACE_ARCHIVE_PASSPHRASE_BYTES} bind:value={passphrase} {disabled}>
        </label>
      {/if}
      <div class="toolbar">
        <button class="primary" type="button" disabled={disabled || (encrypted && !passphrase)} onclick={preview}>Preview selected records from {side}</button>
        <button class="btn" type="button" {disabled} onclick={reset}>Clear selection</button>
      </div>
      <p>Preview checks the proposed merge in this workspace without writing anything. Adding data requires separate confirmation.</p>
    {/if}
  </section>
{/if}

<style>
  section, label, li { display: grid; gap: .55rem; min-width: 0; }
  section { overflow-wrap: anywhere; font-size: var(--text-sm); }
  .controls, .record { display: grid; align-items: end; gap: .5rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); }
  .record { grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr)); align-items: center; }
  .pick { display: flex; align-items: center; cursor: pointer; min-height: var(--control-h); }
  input:not([type='checkbox']), select { width: 100%; min-width: 0; }
  ul, p, h4 { margin: 0; }
  ul { padding: 0; list-style: none; }
  li { border-top: 1px solid var(--border); padding: .6rem 0; }
  code { white-space: normal; overflow-wrap: anywhere; }
  summary { cursor: pointer; font-weight: 700; }
  details p, .decision { margin-top: .4rem; }
  .decision { padding-inline-start: .8rem; }
  button { max-width: 100%; white-space: normal; }
</style>
