<script lang="ts">
  import { afterNavigate, goto } from '$app/navigation';
  import { tick } from 'svelte';
  import {
    study,
    desk,
    panel,
    inspect,
    pinCurrent,
    observationText,
    relativeDate,
    notify,
    collect,
    copyValue,
    addBrief,
    syncStudy,
    type Report,
    type Reading,
    type Observation,
    type DeskPage,
  } from '#lib/investigation.svelte.ts';
  import { writeLookupWorkflowState } from '#lib/console-workflow-state.ts';
  import { caseWorkspaceHref } from '#lib/analysis/case-response-stage.ts';
  import { evidenceDate } from '#lib/analysis/evidence-time.ts';
  import { tokenLabel } from '../../../../packages/analysis/display-label.mts';
  import { loadCases } from '#lib/cases.ts';
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  let {
    selectedCaseId,
    openReferences,
    close,
  }: { selectedCaseId: string | null; openReferences: () => void; close: () => void } = $props();
  const pages: DeskPage[] = [
    'Work',
    'Compare',
    'Inspect',
    'Exceptions',
    'Find',
    'Collected',
    'Notes',
    'Brief',
    'Trail',
  ];
  let heading = $state<HTMLElement>(),
    search = $state<HTMLInputElement>(),
    present: HTMLDialogElement;
  let query = $state(''),
    searchMessage = $state(''),
    matrix = $state(false),
    step = $state(0);
  let tableArea = $state<HTMLDivElement>();
  let lastCell = $state<{ top: number; index: number } | null>(null);
  let failures = $state(false);
  type Hit = { item: Reading; caseId?: string; report?: Report };
  let hits = $state.raw<Hit[]>([]);
  let request = 0;
  const current = $derived(desk.current?.report);
  const all = $derived([
    ...desk.work,
    ...desk.bulk,
    ...(current && !desk.work.some((w) => w.id === current.id) ? [current] : []),
  ]);
  const chosen = $derived(all.filter((r) => desk.selected.includes(r.id)));
  const shown = $derived(chosen.length ? chosen : current ? [current] : []);
  const sources = $derived([...new Set(shown.flatMap((r) => Object.keys(r.coverage)))]);
  const coverageRows = $derived(
    failures ? sources.filter((k) => shown.some((r) => hasGap(r.coverage[k]))) : sources,
  );
  const issues = $derived(current?.issues ?? []);
  const question = $derived(issues[step]);
  const briefText = $derived(desk.brief.map(observationText).join('\n\n'));
  $effect(() => {
    desk.revision;
    const page = desk.page;
    if (page !== 'Inspect' && page !== 'Compare') lastCell = null;
    if (page === 'Exceptions') step = 0;
    void tick().then(() => {
      if (page === 'Compare' && tableArea && lastCell) {
        tableArea.scrollTop = lastCell.top;
        const cell = tableArea.querySelectorAll<HTMLButtonElement>('td button')[lastCell.index];
        lastCell = null;
        if (cell) {
          cell.focus({ preventScroll: true });
          return;
        }
      }
      (page === 'Find' ? search : heading)?.focus({ preventScroll: true });
      if (heading?.parentElement) heading.parentElement.scrollTop = 0;
    });
  });
  $effect(() => {
    current?.id;
    step = 0;
  });
  $effect(() => {
    const text = query;
    request++;
    hits = [];
    searchMessage = '';
    if (!text.trim()) return;
  });
  afterNavigate(({ from }) => {
    if (from && innerWidth <= 1000 && desk.open) desk.open = false;
  });
  function inspectCell(item: Reading, button: HTMLButtonElement) {
    if (!tableArea) return;
    lastCell = {
      top: tableArea.scrollTop,
      index: Array.from(tableArea.querySelectorAll('td button')).indexOf(button),
    };
    inspect(item);
  }

  function comparisonTime(value: string) {
    return evidenceDate(value)?.readable ?? value;
  }
  function readingValue(fact: Reading) {
    if (fact.id === 'availability' || fact.id === 'registration.status') return tokenLabel(fact.value);
    if (['registration.created', 'registration.updated', 'registration.expires', 'tls.valid_from', 'tls.valid_to', 'disclosure.security_txt_expires'].includes(fact.id)) {
      return comparisonTime(fact.value);
    }
    return fact.value;
  }
  function hasGap(value: string | undefined) {
    return !value || !['complete', 'success', 'observed'].includes(value.toLowerCase());
  }
  function choose(r: Report) {
    if (desk.selected.includes(r.id)) desk.selected = desk.selected.filter((x) => x !== r.id);
    else if (chosen.length >= 4) notify('Choose up to four results.');
    else desk.selected = [...chosen.map((c) => c.id), r.id];
  }
  async function show(r: Report, item?: Reading) {
    if (current?.id !== r.id) {
      const pinned = desk.work.find((p) => p.id === r.id);
      if (!pinned || !syncStudy()) return notify('This result is no longer in the working set.');
      if (desk.resume) await desk.resume(pinned);
      else {
        writeLookupWorkflowState(pinned.state);
        await goto('/lookup');
      }
      await tick();
    }
    if (item && desk.current?.report.id === r.id) {
      desk.current.jump(item.id, item.href);
    }
  }
  function remove(id: string) {
    desk.selected = desk.selected.filter((x) => x !== id);
    desk.work = desk.work.filter((w) => w.id !== id);
    desk.bulk = desk.bulk.filter((w) => w.id !== id);
    hits = hits.filter((h) => h.report?.id !== id);
  }
  async function find() {
    if (!syncStudy()) return;
    const seq = ++request,
      needle = query.trim().toLowerCase();
    if (!needle) return;
    const found: Hit[] = [];
    function include(hit: Hit) {
      const { item } = hit;
      if (
        found.length < 80 &&
        [item.subject, item.source, item.field, item.value].some((s) =>
          s.toLowerCase().includes(needle),
        )
      )
        found.push(hit);
    }
    for (const r of all) for (const item of r.facts) include({ item, report: r });
    for (const t of study.tray)
      include({ item: { ...t, href: '', id: '', limited: true, state: 'Collected' } });
    searchMessage = 'Reading saved Case pins…';
    let problem = '';
    try {
      const cases = await loadCases();
      outer: for (const c of cases)
        for (const pin of c.evidencePins) {
          if (found.length >= 80) break outer;
          include({
            caseId: c.id,
            item: {
              id: pin.id,
              href: caseWorkspaceHref(c.id, 'evidence'),
              subject: c.domain,
              source: pin.source,
              tool: 'Case',
              field: pin.label,
              value: pin.value ?? 'No value recorded',
              time: pin.observedAt ?? null,
              state: pin.completeness,
              limited: pin.completeness !== 'complete',
              note: [pin.completeness, pin.truncated ? 'Truncated' : '', ...pin.limitations]
                .filter(Boolean)
                .join(' · '),
            },
          });
        }
    } catch {
      problem = ' Saved Cases unavailable.';
    }
    if (seq !== request || !syncStudy()) return;
    hits = found;
    searchMessage =
      (found.length === 80 ? 'First 80 matches' : found.length + ' matching observations') +
      problem;
  }
  function send(item: Observation) {
    if (!selectedCaseId) return;
    desk.noteTransfer = { caseId: selectedCaseId, item };
    void goto(caseWorkspaceHref(selectedCaseId, 'history'));
  }
  function startNote(item?: Observation) {
    if (desk.draft.trim()) return panel('Notes');
    desk.draftSubject = item?.subject || current?.subject || '';
    desk.draft = item ? observationText(item) + '\n' : '';
    panel('Notes');
  }
  function note() {
    if (!desk.draft.trim() || desk.notes.length >= 24) return;
    desk.notes.push({
      subject: desk.draftSubject.trim() || current?.subject || 'Workpad',
      tool: 'Case',
      source: 'Analyst · draft',
      field: desk.kind,
      value: desk.draft.trim(),
      time: new Date().toISOString(),
      note: 'Written in this tab',
    });
    desk.draft = '';
  }
  function move(i: number, by: number) {
    const [r] = desk.brief.splice(i, 1);
    if (r) desk.brief.splice(i + by, 0, r);
  }
  function resize(e: PointerEvent) {
    const x = e.clientX,
      w = desk.width;
    const change = (ev: PointerEvent) =>
      (desk.width = Math.min(690, Math.max(310, w + x - ev.clientX)));
    window.addEventListener('pointermove', change);
    const done = () => {
      window.removeEventListener('pointermove', change);
      window.removeEventListener('pointerup', done);
      window.removeEventListener('pointercancel', done);
    };
    window.addEventListener('pointerup', done);
    window.addEventListener('pointercancel', done);
  }
</script>
{#snippet value(r: Observation, tools = true)}
  <strong>{r.field}</strong><p class="numeric">{r.value}</p>
  <small>{r.subject} · {r.source}</small><small
    >{r.time ? comparisonTime(r.time) : 'Time unknown'} {relativeDate(r.time)}</small
  >
  {#if r.note}<small>{r.note}</small>{/if}
  {#if tools}<div class="lines">
      <button type="button" onclick={() => addBrief(r)}>Add to brief</button>
      <button type="button" onclick={async () => notify(await copyValue(r.value))}
        >Copy value</button
      >
      <button type="button" onclick={() => startNote(r)}>Annotate</button>
      {#if selectedCaseId}<button type="button" onclick={() => send(r)}>Review in Case</button>{/if}
    </div>{/if}
{/snippet}

{#snippet compare()}
  <div class="compare-title">
    <h2 tabindex="-1" bind:this={heading}>Compare<span>{' results'}</span></h2>
    <button type="button" onclick={() => panel('Work')}>Edit selection</button>
    <button type="button" class="close-compare" aria-label="Close comparison" onclick={close}>
      <span>Close comparison</span><i><IntelligenceIcon name="close" size={20} /></i>
    </button>
  </div>
  {#if shown.length}
    <div class="compare-tools">
      <button type="button" aria-pressed={!matrix} onclick={() => (matrix = false)}>Values</button>
      <button type="button" aria-pressed={matrix} onclick={() => (matrix = true)}
        >Source coverage</button
      >
      {#if matrix}<label><input type="checkbox" bind:checked={failures} /> Only gaps</label>{/if}
    </div>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard scrolling of the result rows.) -->
    <div
      class="cross"
      bind:this={tableArea}
      role="region"
      tabindex="0"
      aria-label="Comparison table"
    >
      <table
        aria-label={matrix ? 'Source coverage' : 'Observed values'}
        class={{ many: shown.length > 2, single: shown.length === 1 }}
      >
        <colgroup><col class="label-column" /><col span={shown.length} /></colgroup>
        <thead
          ><tr>
            <th scope="col">{matrix ? 'Source' : 'Observation'}</th>
            {#each shown as r}
              <th scope="col"
                >{r.subject}<small
                  >{tokenLabel(r.depth)} · {r.time ? comparisonTime(r.time) : 'Time unknown'}</small
                ></th
              >
            {/each}
          </tr></thead
        >
        <tbody>
          {#if matrix}
            {#each coverageRows as k}
              <tr
                ><th scope="row">{k}</th>
                {#each shown as r}
                  <td class={{ gap: hasGap(r.coverage[k]) }}>
                    {@render identity(r)}{r.coverage[k] || 'Not recorded'}
                  </td>
                {/each}
              </tr>
            {/each}
          {:else}
            {#each [...new Set(shown.flatMap((r) => r.facts.map((f) => f.id)))] as k}
              {const facts = $derived(shown.map((r) => r.facts.find((f) => f.id === k)))}
              <tr
                ><th scope="row">{facts.find(Boolean)?.field}</th>
                {#each shown as r, i}
                  {const f = $derived(facts[i])}
                  <td>
                    {@render identity(r)}
                    {#if f}
                      <button type="button" onclick={(e) => inspectCell(f, e.currentTarget)}
                        >{readingValue(f)}</button
                      >
                      <small
                        >{f.source}{f.time === r.time
                          ? ''
                          : ' · ' + (f.time ? comparisonTime(f.time) : 'Time unknown')}</small
                      >
                      {#if f.note}<small>{f.note}</small>{/if}
                    {:else}Not recorded{/if}
                  </td>
                {/each}
              </tr>
            {/each}
          {/if}
        </tbody>
      </table>
      {#if matrix && !coverageRows.length}
        <p class="no-rows" role="status"
          >{failures && sources.length
            ? 'No gaps in the listed sources.'
            : 'No source coverage recorded.'}</p
        >
      {:else if !matrix && !shown.some((r) => r.facts.length)}
        <p class="no-rows" role="status">No values recorded for this selection.</p>
      {/if}
    </div>
  {:else}
    <p>Keep a Lookup result or select rows in Bulk to compare.</p>
  {/if}
{/snippet}

{#snippet identity(r: Report)}
  {#if shown.length > 2}<div class="cell-name" aria-hidden="true"
      >{r.subject}<small>{tokenLabel(r.depth)} · {r.time ? comparisonTime(r.time) : 'Time unknown'}</small></div
    >{/if}
{/snippet}
<aside class={['desk-panel', { comparing: desk.page === 'Compare' }]} aria-label="Investigation">
  {#if desk.page !== 'Compare'}
    <button
      class="handle"
      type="button"
      aria-label="Adjust panel width"
      title="Drag to resize or press to cycle widths"
      onpointerdown={resize}
      onclick={(e) => {
        if (!e.detail) desk.width = desk.width >= 600 ? 320 : desk.width + 100;
      }}
    ></button>
    <div class="dockbar"
      ><strong>Investigation</strong><span>This tab</span><button type="button" onclick={close}
        >Minimise</button
      ></div
    >
    <nav aria-label="Investigation tools"
      >{#each desk.page === 'Selection' ? [...pages, 'Selection' as const] : pages as page}
        <button type="button" aria-pressed={page === desk.page} onclick={() => panel(page)}
          >{page === 'Notes' ? 'Workpad' : page}{page === 'Collected'
            ? ' ' + study.tray.length
            : page === 'Brief'
              ? ' ' + desk.brief.length
              : ''}</button
        >
      {/each}<button type="button" onclick={openReferences}>Tab references</button></nav
    >
  {/if}
  <div class="sheet">
    {#if desk.page !== 'Compare'}
      <h2 bind:this={heading} tabindex="-1"
        >{desk.page === 'Work'
          ? 'Working set'
          : desk.page === 'Notes'
            ? 'Workpad'
            : desk.page === 'Find'
              ? 'Find evidence'
              : desk.page === 'Exceptions'
                ? 'Review queue'
                : desk.page}</h2
      >
    {/if}
    {#if desk.page === 'Work'}
      {#if desk.current && !desk.work.some((r) => r.id === current?.id)}
        <button class="btn" type="button" onclick={() => desk.current && pinCurrent(desk.current)}
          >Keep {current?.subject}</button
        >{/if}
      <p>{desk.work.length}/6 Lookups kept. Select up to four results to compare.</p>
      {#each [...desk.work, ...desk.bulk] as r}
        <article>
          <label
            ><input
              type="checkbox"
              checked={desk.selected.includes(r.id)}
              onchange={() => choose(r)}
            />
            {r.subject}</label
          >
          <small>{tokenLabel(r.depth)} · {r.time ? comparisonTime(r.time) : 'Time unknown'}</small>
          <div class="lines">
            {#if desk.work.some((w) => w.id === r.id)}{#if current?.id === r.id}<span>Open</span
                >{:else}<button type="button" onclick={() => show(r)}>Resume</button>{/if}{/if}
            <button type="button" onclick={() => remove(r.id)}>Remove</button>
          </div></article
        >
      {/each}
      <button
        class="btn primary"
        type="button"
        disabled={!chosen.length}
        onclick={() => panel('Compare')}>Compare ({chosen.length})</button
      >
      {#if selectedCaseId}<p><a href={caseWorkspaceHref(selectedCaseId)}>Open selected Case</a></p
        >{/if}
    {:else if desk.page === 'Selection'}
      <section id="selection-panel">
        {#each desk.current?.selection() ?? [] as f (f.id)}
          <article
            >{@render value(f)}
            <button
              id={'selected-fact-' + f.id}
              type="button"
              onclick={() => desk.current?.jump(f.id, f.href)}>Show {f.field}</button
            >
            <button type="button" onclick={() => desk.current?.remove(f.id)}
              >Remove {f.field}</button
            >
          </article>
        {:else}<p>No facts selected in the current Lookup.</p>{/each}
      </section>
    {:else if desk.page === 'Compare'}
      {@render compare()}
    {:else if desk.page === 'Find'}
      <form
        onsubmit={(e) => {
          e.preventDefault();
          void find();
        }}
        ><label
          >Value, subject, field or source
          <input type="search" maxlength="250" bind:this={search} bind:value={query} /></label
        >
        <button class="btn" disabled={!query.trim()}>Search</button></form
      >
      <small>Lookup, kept results, selected Bulk rows, tray and saved Case pins.</small>
      <p role="status">{searchMessage}</p>
      {#each hits as h}
        <article
          >{@render value(h.item, false)}<div class="lines">
            {#if h.caseId}<button
                type="button"
                onclick={() => {
                  desk.highlight = { caseId: h.caseId!, pinId: h.item.id, value: h.item.value };
                  void goto(h.item.href);
                }}>Show pin</button
              >
            {:else if h.report && !desk.bulk.some((b) => b.id === h.report?.id)}<button
                type="button"
                onclick={() => show(h.report!, h.item)}>Show in Lookup</button
              >{/if}
            <button type="button" onclick={() => inspect(h.item)}>Inspect</button></div
          ></article
        >
      {/each}
    {:else if desk.page === 'Inspect'}
      {#if lastCell}<button type="button" onclick={() => panel('Compare')}
          >Back to comparison</button
        >{/if}
      {#if desk.inspect}
        {const item = $derived(desk.inspect)}
        <article
          >{@render value(item)}
          {#if item.tool !== 'Case'}<button type="button" onclick={() => collect(item)}
              >Collect</button
            >{/if}
          {#if item.id.startsWith('dns.') || item.id.endsWith('nameservers')}
            {#each item.value.split(/,\s*|\s+·\s+/).slice(0, 36) as part}
              {#if part !== item.value}<div class="lines"
                  ><code>{part}</code><button
                    type="button"
                    aria-label={'Copy ' + part}
                    onclick={async () => notify(await copyValue(part))}>Copy</button
                  ></div
                >{/if}
            {/each}{/if}
        </article>
        {#each all.filter( (r) => r.facts.some((f) => f.id === item.id && f.source === item.source && f.value === item.value && f.time === item.time && f.subject === item.subject) ) as r}
          {#if !desk.bulk.includes(r)}<button type="button" onclick={() => show(r, item)}
              >Show in Lookup</button
            >{/if}
          <h3>Same result</h3>
          {#each r.facts.filter((f) => f.id !== item.id && (f.id.split('.')[0] === item.id.split('.')[0] || f.source === item.source)) as other}
            <article
              ><button type="button" onclick={() => inspect(other)}>{other.field}</button>
              <p>{other.value}</p></article
            >
          {/each}{/each}
      {:else}<p>Choose Inspect on an observation to see its source and related values.</p>{/if}
    {:else if desk.page === 'Exceptions'}
      <p>{current?.subject ?? 'Open a Lookup first.'}</p>
      {#if question}
        <div class="lines"
          ><button type="button" disabled={!step} onclick={() => step--}>Previous</button>
          <span>{step + 1} / {issues.length}</span><button
            type="button"
            disabled={step >= issues.length - 1}
            onclick={() => step++}>Next</button
          ></div
        >
        <article
          >{@render value(question)}<button
            type="button"
            onclick={() => desk.current?.jump(question.id, question.href)}>Show source</button
          ></article
        >
        {#each issues as issue, i}<button
            class="row"
            type="button"
            aria-pressed={i === step}
            onclick={() => {
              step = i;
              if (heading?.parentElement) heading.parentElement.scrollTop = 0;
            }}>{issue.field} · {issue.value}</button
          >{/each}
      {:else if current}<p>No review items recorded.</p>{/if}
    {:else if desk.page === 'Collected'}
      {#each study.tray as item, i}
        <article
          >{@render value(item)}<button type="button" onclick={() => study.tray.splice(i, 1)}
            >Remove</button
          ></article
        >
      {:else}<p>Use Collect on an observation to bring it here.</p>{/each}
    {:else if desk.page === 'Notes'}
      <form
        onsubmit={(e) => {
          e.preventDefault();
          note();
        }}
      >
        <label
          >Subject<input
            placeholder={current?.subject || 'Optional'}
            maxlength="255"
            bind:value={desk.draftSubject}
          /></label
        >
        <label
          >Entry<select bind:value={desk.kind}
            >{#each ['Note', 'Question', 'Decision'] as kind}<option>{kind}</option>{/each}</select
          ></label
        >
        <label
          >Working text<textarea rows="5" maxlength="4000" bind:value={desk.draft}
          ></textarea></label
        >
        <button class="btn" disabled={!desk.draft.trim() || desk.notes.length >= 24}
          >Keep in tab ({desk.notes.length}/24)</button
        >
      </form>
      {#each desk.notes as r, i}<article
          >{@render value(r)}<button type="button" onclick={() => desk.notes.splice(i, 1)}
            >Remove</button
          ></article
        >{/each}
    {:else if desk.page === 'Brief'}
      {#if desk.brief.length}
        <div class="lines"
          ><button type="button" onclick={() => present.showModal()}>Present brief</button>
          <button type="button" onclick={async () => notify(await copyValue(briefText))}
            >Copy brief</button
          ></div
        >
        {#each desk.brief as r, i}
          <article
            >{@render value(r, false)}<div class="lines">
              <button type="button" disabled={!i} onclick={() => move(i, -1)}>Up</button>
              <button
                type="button"
                disabled={i === desk.brief.length - 1}
                onclick={() => move(i, 1)}>Down</button
              >
              <button type="button" onclick={() => desk.brief.splice(i, 1)}>Remove</button>
            </div></article
          >{/each}
      {:else}<p
          >Add selected observations, decisions and questions from the inspector, tray or workpad.</p
        >{/if}
    {:else}
      <button type="button" onclick={() => (desk.trail = [])}>Clear trail</button>
      {#each [...desk.trail].reverse() as t}
        {const entry = $derived(desk.work.find((w) => w.id === t.id))}
        <article
          >{#if entry}<button type="button" onclick={() => show(entry)}>{t.label}</button>
          {:else if t.id}<strong>{t.label}</strong> · {current?.id === t.id
              ? 'Current'
              : 'Not kept'}
          {:else}<a href={t.href}>{t.label}</a>{/if}<small>{t.when}</small></article
        >
      {/each}
    {/if}
  </div>
  <dialog bind:this={present} aria-label="Present investigation brief" onclose={() => {}}>
    <form method="dialog"><button>Close</button></form><h2>Investigation brief</h2>
    {#each desk.brief as r}<article>{@render value(r, false)}</article>{/each}
  </dialog>
</aside>
<style>
  .desk-panel {
    position: sticky;
    top: calc(var(--console-toolbar-height, 66px) + 8px);
    align-self: start;
    height: calc(100dvh - var(--console-toolbar-height, 66px) - 24px);
    min-height: 220px;
    background: var(--panel);
    color: var(--text);
    grid-row: 1;
    grid-column: 2;
    min-width: 0;
    display: grid;
    grid-template-rows: auto auto minmax(0, 1fr);
    border: 1px solid var(--border);
    border-radius: 10px;
    font: 400 0.91rem/1.48 var(--font-sans);
    overflow-wrap: anywhere;
    z-index: 12;
  }
  .handle {
    position: absolute;
    top: 0;
    bottom: 0;
    left: -16px;
    width: 24px;
    cursor: ew-resize;
    touch-action: none;
    border-radius: 3px;
  }
  .handle:hover,
  .handle:focus {
    background: linear-gradient(
      to right,
      transparent 10px,
      var(--interface-accent) 10px 12px,
      transparent 12px
    );
  }
  .dockbar,
  .lines,
  nav {
    display: flex;
    align-items: center;
    gap: 4px 10px;
    flex-wrap: wrap;
  }
  .dockbar,
  nav,
  .sheet,
  article {
    padding: 10px 14px;
  }
  .dockbar {
    background: var(--panel-raised);
    border-radius: 10px 10px 0 0;
  }
  .dockbar span {
    color: var(--muted);
    font-size: 0.82rem;
    margin-right: auto;
  }
  nav {
    gap: 1px 2px;
    padding: 6px 8px;
    border-block: 1px solid var(--border);
  }
  .sheet {
    overflow: auto;
    overscroll-behavior: contain;
    scroll-padding-block: 12px;
  }
  h2,
  h3 {
    margin: 6px 0 12px;
    font: 590 1.06rem/1.35 var(--font-sans);
  }
  article {
    padding-inline: 0;
    border-top: 1px solid var(--border);
  }
  .lines {
    margin-top: 6px;
  }
  p {
    margin: 6px 0 10px;
    white-space: pre-wrap;
  }
  .numeric {
    font-variant-numeric: tabular-nums;
  }
  small {
    display: block;
    color: var(--muted);
    font: 0.82rem/1.5 var(--font-sans);
  }
  button:not(.btn) {
    font: 540 0.86rem/1.4 var(--font-sans);
    border: none;
    min-height: 32px;
    background: none;
    color: var(--interface-accent);
    padding: 3px;
    cursor: pointer;
    text-align: left;
    overflow-wrap: anywhere;
  }
  nav button:not(.btn),
  button.row:not(.btn) {
    color: var(--muted);
    padding: 5px;
  }
  nav button:not(.btn) {
    font-size: 0.81rem;
  }
  button:not(.btn):hover {
    color: var(--text);
    background: var(--panel-raised);
  }
  button:not(.btn)[aria-pressed='true'] {
    color: var(--interface-accent);
    background: var(--selection-surface);
    border-radius: 5px;
  }
  button.row {
    width: 100%;
  }
  button:disabled {
    opacity: 0.55;
  }
  form label,
  input:not([type='checkbox']),
  select,
  textarea {
    display: block;
    width: 100%;
    margin: 4px 0 9px;
  }
  dialog {
    background: var(--panel);
    color: var(--text);
    width: min(95vw, 80rem);
    max-height: 88dvh;
    border: 1px solid var(--border);
    border-radius: 12px;
  }
  dialog:first-of-type {
    width: min(92vw, 48rem);
  }
  dialog::backdrop {
    background: #02091290;
  }

  @media (max-width: 1000px) {
    .desk-panel {
      position: fixed;
      inset: auto 8px calc(var(--dock-height, 0px) + 6px) auto;
      width: min(94vw, 420px);
      height: 74dvh;
      box-shadow: 0 8px 36px #01051133;
      z-index: 80;
    }
    .handle {
      display: none;
    }
  }
  .desk-panel.comparing {
    position: fixed;
    inset: var(--console-toolbar-height) 0 0 var(--rail-width, 232px);
    z-index: 20;
    display: block;
    min-height: 0;
    height: calc(100dvh - var(--console-toolbar-height) - var(--dock-height, 0px));
    align-self: stretch;
    width: auto;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    background: var(--bg);
  }
  .comparing .sheet {
    height: 100%;
    max-width: 100rem;
    margin: auto;
    display: flex;
    flex-direction: column;
    padding: clamp(12px, 2vw, 32px);
    gap: 14px;
  }
  .compare-title,
  .compare-tools {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 14px;
  }
  .compare-title h2 {
    font-size: clamp(1.15rem, 1rem + 0.55vw, 1.5rem);
    margin: 0 auto 0 0;
  }
  .compare-title .close-compare {
    border: 1px solid var(--border-strong);
    color: var(--text);
    padding: 6px 10px;
    border-radius: var(--radius-sm);
  }
  .close-compare i {
    display: none;
  }
  .compare-tools {
    gap: 4px;
  }
  .compare-tools button:not(.btn) {
    padding: 7px 12px;
    font-weight: 600;
  }
  .compare-tools button[aria-pressed='false'] {
    color: var(--muted);
  }
  .compare-tools label {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-inline-start: 8px;
    min-height: 36px;
    cursor: pointer;
  }
  .cross {
    min-height: 10rem;
    overflow: auto;
    overscroll-behavior: contain;
    scroll-padding-top: 6rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md, 8px);
    background: var(--panel);
    container-type: inline-size;
  }
  .cross .no-rows {
    padding: 12px;
  }
  table {
    border-collapse: separate;
    border-spacing: 0;
    table-layout: fixed;
    width: 100%;
    margin: 0;
    font-size: 0.9rem;
  }
  th,
  td {
    padding: 12px clamp(10px, 1.45cqi, 22px);
    text-align: left;
    vertical-align: top;
    overflow-wrap: anywhere;
    white-space: normal;
  }
  tr:not(:last-child) > * {
    border-bottom: 1px solid var(--border);
  }
  tr > :not(:first-child) {
    border-inline-start: 1px solid var(--border);
  }
  thead {
    position: sticky;
    top: 0;
    z-index: 1;
  }
  thead th {
    background: var(--panel-raised);
    border-bottom: 1px solid var(--border-strong);
    font-weight: 600;
  }
  .label-column {
    width: 20%;
  }
  thead th:first-child {
    color: var(--muted);
  }
  thead th:not(:first-child),
  .cell-name {
    font: 600 0.94rem/1.45 var(--mono);
  }
  thead small,
  .cell-name small {
    margin-top: 3px;
    font-weight: 400;
    font-variant-numeric: tabular-nums;
  }
  tbody th {
    font-weight: 570;
  }
  tbody tr:is(:hover, :focus-within) > :not(.gap) {
    background: var(--panel-raised);
  }
  td button:not(.btn) {
    display: block;
    color: var(--text);
    min-height: 0;
    padding: 2px 0;
    font: 540 0.93rem/1.5 var(--font-sans);
    max-width: 100%;
    white-space: normal;
  }
  td button:not(.btn):is(:hover, :focus-visible) {
    color: var(--interface-accent);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  td small {
    margin-top: 3px;
  }
  .gap {
    background: var(--selection-surface);
  }
  .cell-name {
    display: none;
  }
  @media (max-width: 900px) {
    .desk-panel.comparing {
      inset-inline-start: 0;
      bottom: var(--dock-height);
    }
    :global(.reading) .desk-panel.comparing {
      bottom: 0;
      height: calc(100dvh - var(--console-toolbar-height));
    }
    .comparing .sheet {
      gap: 8px;
      padding: 10px 12px;
    }
    .compare-tools button:not(.btn),
    .compare-title button:not(.btn),
    .compare-tools label {
      min-height: 42px;
    }
    td button:not(.btn) {
      min-height: 36px;
    }
  }
  @media (max-width: 570px) {
    .compare-title {
      gap: 0 12px;
    }
    .compare-title h2 {
      font-size: 1.06rem;
    }
    .compare-title .close-compare {
      display: grid;
      place-items: center;
      padding: 0;
      width: 42px;
    }
    .close-compare i {
      display: grid;
      place-items: center;
    }
    .compare-title span {
      display: none;
    }
    .compare-tools button:not(.btn) {
      padding: 5px 7px;
    }
    .compare-tools label {
      margin-left: 2px;
      font-size: 0.83rem;
    }
  }
  @container (max-width:48rem) {
    .many colgroup {
      display: none;
    }
    table.many,
    .many tbody {
      display: block;
    }
    .many tr {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .many thead {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .many tbody th {
      grid-column: 1/-1;
      background: var(--panel-raised);
      padding-block: 7px;
    }
    .many .cell-name {
      display: block;
      font-size: 0.84rem;
      margin-bottom: 6px;
    }
    .many td {
      padding: 8px;
      font-size: 0.84rem;
      border-bottom: 1px solid var(--border);
    }
    .many td:nth-child(even) {
      border-inline-start: 0;
    }
  }
  @container (max-width:35rem) {
    colgroup {
      display: none;
    }
    table,
    thead,
    tbody {
      display: block;
    }
    tr {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .single tr {
      grid-template-columns: 1fr;
    }
    thead th:first-child {
      display: none;
    }
    tbody th {
      grid-column: 1/-1;
      background: var(--panel-raised);
      font-size: 0.84rem;
      padding: 6px 8px;
    }
    th,
    td {
      padding: 8px;
      font-size: 0.84rem;
    }
    tr > :nth-child(2) {
      border-inline-start: 0;
    }
    thead th:not(:first-child) {
      font-size: 0.85rem;
    }
    td button:not(.btn) {
      font-size: 0.875rem;
    }
    .cross small {
      font-size: 0.75rem;
    }
  }
  @media (max-height: 460px) {
    thead {
      position: static;
    }
    .comparing .sheet {
      gap: 2px;
      padding-block: 6px;
    }
  }
  @media print {
    .desk-panel {
      display: none;
    }
  }
</style>
