<script lang="ts">
  import { onMount, tick } from 'svelte';
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';
  import type { BrandProfile } from '#lib/brand-profiles.ts';
  import { loadWatchlists } from '#lib/watchlists.ts';
  import { subscribeBrowserLocalData } from '#lib/browser-local-data-service.ts';
  import { captureConsoleReferenceScope, subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import { brandChangeWindows } from '#lib/analysis/brand-posture-calendar.ts';
  import { MAX_DNS_CHANGE_PLAN_BYTES, readDnsChangePlanInputs } from '../../../../packages/investigation/dns-change-verification.mts';
  import { reviewPlannedChange, type PlannedChangeReview, type PlannedChangeRow, type PlannedChangeState } from '../../../../packages/monitoring/planned-change-review.mts';
  import { OUTSTANDING_MODE_LABELS } from '../../../../packages/workspace/watchlist-outstanding-summary.mts';

  let { active, now, requested = '' }: { active: BrandProfile; now: string; requested?: string } = $props();

  const GROUPS: readonly { state: PlannedChangeState; title: string; empty: string }[] = [
    { state: 'differs', title: 'Differs from the plan', empty: 'No planned field shows another value.' },
    { state: 'other', title: 'Changed outside the plan', empty: 'No other field change is recorded.' },
    { state: 'matches', title: 'Equals the plan', empty: 'No observation after the rehearsal equals the plan.' },
    { state: 'not_comparable', title: 'Could not be compared', empty: 'Every planned field could be compared.' },
  ];
  const TIMING = { before: 'Before the window', during: 'During the window', after: 'After the window', unknown: 'No observation time' } as const;
  const WINDOW_STATE = { active: 'In progress', ended: 'Ended', upcoming: 'Upcoming' } as const;

  const windows = $derived(brandChangeWindows(active, now));
  let choice = $state(''), input = $state<HTMLInputElement>(), heading = $state<HTMLHeadingElement>();
  const chosen = $derived(windows.find(item => item.key === choice) ?? windows.find(item => item.key === requested) ?? windows[0]);
  let rehearsal = $state.raw<ReturnType<typeof readDnsChangePlanInputs> | null>(null), fileName = $state('');
  let review = $state.raw<PlannedChangeReview | null>(null), error = $state(''), message = $state(''), busy = $state(false);
  let turn = 0;

  function clearReview(note = '') { turn++; busy = false; message = review ? note : ''; review = null; error = ''; }
  function clearAll() { clearReview(); message = ''; rehearsal = null; fileName = ''; if (input) input.value = ''; }

  onMount(() => {
    let owner = captureConsoleReferenceScope();
    const stopScope = subscribeConsoleReferenceView(() => {
      const next = captureConsoleReferenceScope();
      if (owner.workspaceId !== next.workspaceId || owner.generation !== next.generation) clearAll();
      owner = next;
    });
    const stopLists = subscribeBrowserLocalData('watchlists', () => clearReview('The saved lists changed. Compare again to read them.'));
    return () => { turn++; stopScope(); stopLists(); };
  });

  function chooseWindow(key: string) {
    const domain = chosen?.domain;
    choice = key;
    if (windows.find(item => item.key === key)?.domain === domain) clearReview(); else clearAll();
  }
  async function chooseFile(file: File | undefined) {
    clearReview();
    rehearsal = null; fileName = '';
    const domain = chosen?.domain, own = turn;
    if (!file || !domain) return;
    try {
      if (!file.size || file.size > MAX_DNS_CHANGE_PLAN_BYTES) throw new RangeError('Choose a non-empty rehearsal export of up to 128 KiB.');
      const read = readDnsChangePlanInputs(await file.text());
      if (own !== turn) return;
      if (read.plan.domain !== domain) throw new TypeError(`This rehearsal covers ${read.plan.domain}, not ${domain}.`);
      rehearsal = read; fileName = file.name;
    } catch (cause) {
      if (own === turn) error = cause instanceof Error ? cause.message : 'The rehearsal could not be read.';
    }
  }
  async function compare() {
    const selected = chosen, plan = rehearsal?.plan;
    if (!selected || !plan) return;
    clearReview();
    const own = turn;
    busy = true;
    try {
      const watchlists = await loadWatchlists();
      if (own !== turn) return;
      review = reviewPlannedChange({ window: selected.window, plan, watchlists, now: new Date().toISOString() });
      busy = false; message = '';
      await tick();
      heading?.focus();
    } catch (cause) {
      if (own === turn) { busy = false; error = cause instanceof Error ? cause.message : 'The saved lists could not be read.'; }
    }
  }
  const rowsOf = (result: PlannedChangeReview, state: PlannedChangeState) => result.rows.filter(row => row.state === state);
  const listLink = (row: PlannedChangeRow, domain: string) => `/monitor?${new URLSearchParams({ view: 'watchlists', watchlist: row.list!, ...(row.waiting ? {} : { domain }) })}`;
</script>

<section class="planned card" aria-labelledby="planned-change-title">
  <header>
    <h2 id="planned-change-title">Compare a planned change</h2>
    <p>Put one approved change window and its rehearsal beside the changes that Monitor recorded. Nothing is queried, approved or marked as reviewed.</p>
  </header>
  {#if !windows.length}
    <p>This profile has no approved change window. <a class="text-link" href="/brands?workbench=baselines">Add one to the expected domain settings</a>, then return here.</p>
  {:else}
    <div class="inputs">
      <label class="field">Approved change window
        <select value={chosen?.key} onchange={event => chooseWindow(event.currentTarget.value)}>
          {#each windows as item (item.key)}<option value={item.key}>{item.domain} · {item.window.summary || 'Approved change window'} · {WINDOW_STATE[item.state]}</option>{/each}
        </select>
      </label>
      <label class="field">DNS change rehearsal for {chosen?.domain}
        <input bind:this={input} type="file" accept="application/json,.json" onchange={event => void chooseFile(event.currentTarget.files?.[0])} />
      </label>
    </div>
    {#if chosen}
      <p><strong>{chosen.window.summary || 'Approved change window'}</strong></p>
      <p class="when">{chosen.domain} · {WINDOW_STATE[chosen.state]} · <EvidenceTimestamp value={chosen.window.startsAt} copyable={false} /> to <EvidenceTimestamp value={chosen.window.endsAt} copyable={false} /></p>
    {/if}
    {#if rehearsal}
      <p class="when">{fileName} · rehearsed <EvidenceTimestamp value={rehearsal.plan.generatedAt} copyable={false} /> · intended nameservers <code>{rehearsal.plan.plannedNs.join(', ')}</code></p>
      {#if rehearsal.blocked}<p class="limit">This rehearsal still had a blocking finding when it was exported.</p>{/if}
    {/if}
    <button class="btn primary" type="button" disabled={!rehearsal || busy} onclick={() => void compare()}>{busy ? 'Reading saved lists…' : 'Compare with saved changes'}</button>
  {/if}
  <p class="status" role="status">{message}</p>
  {#if error}<p role="alert">{error}</p>{/if}

  {#if review}
    {const result = $derived(review)}
    <section class="result" aria-labelledby="planned-change-result">
      <h3 id="planned-change-result" bind:this={heading} tabindex="-1">{result.domain} beside its plan</h3>
      <dl class="counts">
        {#each GROUPS as group (group.state)}<div><dt>{group.title}</dt><dd>{rowsOf(result, group.state).length}</dd></div>{/each}
      </dl>
      <p>Each count is a recorded change or a check, not a domain. A time inside the window does not approve a change, and every waiting change stays in Monitor until you review it there.</p>
      {#each GROUPS as group (group.state)}
        {const rows = $derived(rowsOf(result, group.state))}
        <section class="group {group.state}" aria-labelledby="planned-{group.state}">
          <h4 id="planned-{group.state}">{group.title}</h4>
          {#if rows.length}
            <ul>
              {#each rows as row, index (index)}
                <li>
                  <p class="what"><strong>{row.label}{row.source ? ` (${row.source})` : ''}</strong>
                    {#if row.before !== null}<span>{row.before} → <b>{row.after ?? 'Not recorded'}</b></span>{:else if row.after !== null}<span>Saved value <b>{row.after}</b></span>{/if}
                    {#if row.intended !== null && row.state !== 'matches'}<span>Intended <b>{row.intended}</b></span>{/if}</p>
                  <p class="reason">{row.reason}</p>
                  {#if row.list}
                    <p class="where">{TIMING[row.timing]}{#if row.observedAt}, <EvidenceTimestamp value={row.observedAt} copyable={false} />{:else if row.receivedAt}; received <EvidenceTimestamp value={row.receivedAt} copyable={false} />{/if}{row.mode ? ` · ${OUTSTANDING_MODE_LABELS[row.mode]}` : ''} · <a class="text-link" href={listLink(row, result.domain)}>{row.waiting ? `Review in ${row.list}` : `Open history in ${row.list}`}</a></p>
                  {/if}
                </li>
              {/each}
            </ul>
          {:else}<p>{group.empty}</p>{/if}
        </section>
      {/each}
      {#if result.omittedRows}<p class="limit">{result.omittedRows.toLocaleString('en-AU')} more rows are not listed.</p>{/if}
      {#each result.lists.filter(list => list.omittedChanges) as list (list.name)}<p class="limit">{list.name} counted {list.omittedChanges.toLocaleString('en-AU')} {list.omittedChanges === 1 ? 'change' : 'changes'} without detail. Some can belong to this domain.</p>{/each}
    </section>
  {/if}
</section>

<style>
  .planned,.result{display:grid;gap:14px;min-width:0}
  .planned{padding:var(--card-pad)}
  h2,h3,h4,p,dl,dd,ul{margin:0}
  h2{font:700 var(--text-lg) var(--font-heading)}
  h3{font-size:var(--text-md);overflow-wrap:anywhere;scroll-margin-top:76px}
  h4{font-size:var(--text-sm)}
  header{display:grid;gap:6px}
  p{max-width:85ch;font-size:var(--text-xs);line-height:1.55;overflow-wrap:anywhere}
  header p,.when,.reason,.where{color:var(--muted)}
  .inputs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
  select,input{min-width:0;max-width:100%}
  .btn{justify-self:start}
  .result{padding-top:16px;border-top:1px solid var(--border)}
  .counts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border:1px solid var(--border);border-radius:var(--radius-md)}
  .counts div{min-width:0;padding:10px 14px}
  .counts div+div{border-left:1px solid var(--border)}
  .counts dt{color:var(--muted);font-size:var(--text-xs)}
  .counts dd{font-size:var(--text-lg);font-weight:700;font-variant-numeric:tabular-nums}
  .group{display:grid;gap:6px;min-width:0}
  ul{padding:0;list-style:none}
  li{display:grid;gap:4px;min-width:0;padding:10px 0;border-top:1px solid var(--border)}
  .what{display:flex;flex-wrap:wrap;gap:2px 14px;font-size:var(--text-sm)}
  .what span,code{min-width:0;font-family:var(--mono);font-size:var(--text-xs);overflow-wrap:anywhere}
  .differs h4,.limit{color:var(--amber)}
  @media(max-width:640px){.inputs{grid-template-columns:minmax(0,1fr)}.counts{grid-template-columns:repeat(2,minmax(0,1fr))}.counts div:nth-child(3){border-left:0}.counts div:nth-child(n+3){border-top:1px solid var(--border)}}
  .status:empty{position:absolute}
</style>
