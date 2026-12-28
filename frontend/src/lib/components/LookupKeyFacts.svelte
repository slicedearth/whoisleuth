<script lang="ts">
  import { tick } from 'svelte';
  import { displayKeyFact } from '#lib/analysis/display-key-fact.ts';
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  import LookupFactValue from './LookupFactValue.svelte';
  import type { LookupKeyFactQuestion } from '#lib/analysis/lookup-key-fact-questions.ts';
  import { DATE_ONLY_ORDER_UNKNOWN } from '../../../../packages/evidence/registry-dates.mts';
  import type { LookupKeyFact, LookupKeyFactSection } from '../../../../lib/lookup-key-facts.mts';

  import { lookupKeyFactProvenance } from '../../../../lib/lookup-key-facts.mts';
  import { desk,relativeDate,inspect,collect, copyValue, notify } from '#lib/investigation.svelte.ts';
  let { subject, web, fast, full = false, facts, questions, selected, toggle, returnToShelf, shelf }: {
    shelf?:import('svelte').Snippet | undefined;
    subject: string;
    web: boolean; fast: boolean;
    full?: boolean;
    facts: readonly LookupKeyFact[];
    /** Open questions by the fact each one concerns. */
    questions: ReadonlyMap<string, readonly LookupKeyFactQuestion[]>;
    selected: readonly string[];
    toggle: (id: string) => void;
    returnToShelf: (id: string) => void;
  } = $props();

  const GROUPS: readonly Readonly<{ section: LookupKeyFactSection; label: string; link: string }>[] = [
    { section: 'registry', label: 'Registration facts', link: 'Registration sources' },
    { section: 'web-evidence', label: 'Web and DNS facts', link: 'Web and DNS evidence' },
  ];
  // A failed source can leave several adjacent fields without a value.
  // Keep each field selectable and explain their shared observation once.
  function sameFailure(item: LookupKeyFact, other?: LookupKeyFact) {
    return item.value === null && item.complete === false && !item.registrarAmbiguous
      && other?.value === null && other.complete === false && !other.registrarAmbiguous
      && item.source === other.source && item.sourceState === other.sourceState
      && item.observedAt === other.observedAt
      && lookupKeyFactProvenance(item) === lookupKeyFactProvenance(other);
  }

  const groups = $derived(GROUPS
    .map((group) => {
      const items = facts.filter((item) => item.section === group.section);
      const untimed = items.filter((item) => !displayKeyFact(item).checked);
      return {
        ...group, facts: items,
        sharedTime: items.length > 1 && items.every(item => item.source === items[0]?.source && item.observedAt === items[0]?.observedAt && displayKeyFact(item).checked) ? displayKeyFact(items[0]!).checked : null,
        sharedSource: items.length > 1 && items.every(item => item.source === items[0]?.source) ? items[0]?.source : null,
        dateOnly: items.filter((item) => item.dateOnlyOrderUnknown).map((item) => item.label),
        // One statement covers every value without a check time. A single one keeps its own.
        untimed: untimed.length > 1 ? untimed : [],
      };
    })
    .filter((group) => group.facts.length));
  let highlighted = $state('');
  let comparing = $state(false);
  let keyFacts = $state<HTMLElement>();
  let origin = $state.raw<LookupKeyFact | null>(null);
  $effect(() => {
    if (origin && (!facts.includes(origin) || !selected.includes(origin.id))) origin = null;
  });

  export async function focusFact(id: string, fromShelf = false) {
    const exact = facts.filter(item => item.id === id);
    if (exact.length !== 1) return;
    const item = exact[0]!;
    highlighted = id;
    comparing = true;
    origin = fromShelf ? item : null;
    await tick();
    if (!facts.includes(item) || !keyFacts?.isConnected) return;
    const row = [...keyFacts.querySelectorAll<HTMLElement>('[data-fact-id]')].find(node => node.dataset.factId === id);
    row?.querySelector('input')?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  // Native focus scrolling knows only about the checkbox. Keep its value
  // and provenance in the readable space too, if the complete row fits.
  function keepRowVisible(root: HTMLElement) {
    const navigation = root.closest('.reading-grid')?.querySelector('.local-nav-shell');
    const viewport = window.visualViewport;
    let frame = 0;
    let keyboardControl: HTMLElement | null = null;
    function release() {
      keyboardControl = null;
    }
    function reveal() {
      frame = 0;
      const control = document.activeElement;
      if (!keyboardControl || control !== keyboardControl || !root.contains(control)) return;
      const row = control.closest<HTMLElement>('[data-fact-id]');
      if (!row) return;
      const rowBox = row.getBoundingClientRect();
      const pageTop = viewport?.offsetTop ?? 0;
      const pageBottom = pageTop + (viewport?.height ?? window.innerHeight);
      const dock = root.closest('.shell')?.querySelector('.phone-nav');
      const top = Math.max(pageTop, navigation?.getBoundingClientRect().bottom ?? 0) + 8;
      const bottom = Math.min(pageBottom, dock?.getClientRects().length ? dock.getBoundingClientRect().top : pageBottom) - 8;
      const box = rowBox.height <= bottom - top ? rowBox : control.getBoundingClientRect();
      if (box.top < top) window.scrollBy({ top: Math.floor(box.top - top), behavior: 'instant' });
      else if (box.bottom > bottom && box.height <= bottom - top) {
        window.scrollBy({ top: Math.ceil(box.bottom - bottom), behavior: 'instant' });
      }
    }
    function schedule() {
      if (keyboardControl && !frame) frame = requestAnimationFrame(reveal);
    }
    // Browser chrome changes the visual viewport during a swipe. A pointer-
    // focused fact must not drag the reader back to it on the next resize.
    function focus(event: FocusEvent) {
      const target = event.target;
      keyboardControl = target instanceof HTMLElement && target.matches(':focus-visible') ? target : null;
      schedule();
    }
    function changed(event: Event) {
      // Adding the first comparison introduces a shelf above this row.
      // Reveal the selected control once; a swipe still releases it.
      if (event.target instanceof HTMLInputElement) {
        keyboardControl = event.target;
        schedule();
      }
    }
    const resize = new ResizeObserver(schedule);
    resize.observe(root);
    if (navigation) resize.observe(navigation);
    root.addEventListener('change', changed);
    root.addEventListener('focusin', focus);
    root.addEventListener('focusout', release);
    window.addEventListener('pointerdown', release, true);
    window.addEventListener('wheel', release, { passive: true });
    viewport?.addEventListener('resize', schedule);
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
      root.removeEventListener('change', changed);
      root.removeEventListener('focusin', focus);
      root.removeEventListener('focusout', release);
      window.removeEventListener('pointerdown', release, true);
      window.removeEventListener('wheel', release);
      viewport?.removeEventListener('resize', schedule);
    };
  }

</script>

{#if groups.length}
  <section class="key-facts" aria-labelledby="lookup-key-facts-title" bind:this={keyFacts} {@attach keepRowVisible}>
    <div class="facts-heading">
      <h4 id="lookup-key-facts-title">Key facts</h4>
      <span role="status" class={{'sr-only':!!shelf && !!selected.length}}>{selected.length ? selected.length + ' on comparison shelf' : ''}</span>
      {@render shelf?.()}
      <button class="text-link" type="button" aria-pressed={comparing} onclick={()=>comparing=!comparing}>{comparing?'Finish selecting':'Select facts'}</button>
    </div>
    {#if !full}<p class="fact-cue">Select a value for actions.</p>{/if}
    <div class="columns">
      <div>
        {#each groups as group (group.section)}
          {const omitted = $derived(!web && group.section==='web-evidence')}
          <div class="fact-group">
            <div class="fact-source">
              <h5>{group.label}{#if group.sharedSource}<small>{group.sharedSource}{#if group.sharedTime}{' · '}<time datetime={group.sharedTime.datetime}>{group.sharedTime.readable}</time>{/if}</small>{/if}</h5>
              <a href={omitted ? '#evidence-http' : '#'+group.section}>{group.link}</a>
            </div>
            {#if group.dateOnly.length}<p class="group-note" id="lookup-date-only-{group.section}">{group.dateOnly.join(' and ')}: {DATE_ONLY_ORDER_UNKNOWN}</p>{/if}
            {#if omitted && fast}<p class="group-note">Detailed website and DNS checks require Deep Lookup.</p>{:else if group.untimed.length}<p class="group-note"><strong>{group.untimed.length === group.facts.length ? 'All of these facts' : group.untimed.map(item=>item.label).join(', ')}:</strong> Check time not recorded.</p>{/if}
            {#each group.facts as item, index (item.id)}
              {const fact = $derived(displayKeyFact(item))}
              {const here = $derived(highlighted===item.id)}
          {const continuation = $derived(sameFailure(item, group.facts[index - 1]))}
          {const sharedFailure = $derived(continuation || sameFailure(item, group.facts[index + 1]))}
          {const qualified = $derived(!sharedFailure && (full || item.complete === false || item.registrarAmbiguous || !fact.checked))}
          {const detailId = $derived(qualified ? 'lookup-detail-' + item.id : undefined)}
          {#if sharedFailure && !continuation}
            <p class="source-failure">
              <strong>{lookupKeyFactProvenance(item)}</strong>
              {#if fact.checked} · <time datetime={fact.checked.datetime}>{fact.checked.readable}</time>{:else if !group.untimed.includes(item)} · Check time not recorded{/if}
              <br />{fact.value}
            </p>
          {/if}
              <div data-fact-id={item.id} class={{ here, picked:selected.includes(item.id) }}>
                {#if comparing}
                  <label><input type="checkbox" checked={selected.includes(item.id)} aria-describedby={item.dateOnlyOrderUnknown ? `lookup-date-only-${group.section}` : undefined} onchange={()=>toggle(item.id)} /><span class="sr-only">Keep on comparison shelf: {item.label}</span></label>
                  {#if origin === item}<button type="button" class="text-link" onclick={()=>{origin=null;returnToShelf(item.id)}}>Return to shelf</button>{/if}
                {/if}
                <button class="fact" type="button" aria-expanded={here} aria-describedby={[detailId, item.dateOnlyOrderUnknown && `lookup-date-only-${group.section}`].filter(Boolean).join(' ') || undefined} onclick={()=>{highlighted=here?'':item.id}}>
                  <span>{item.label}</span>
                  <bdi class={{ 'sr-only': sharedFailure }}>{#if fact.datetime}<time datetime={fact.datetime}>{fact.value}</time>{#if relativeDate(fact.datetime)} <small class="wide-action">{relativeDate(fact.datetime)}</small>{/if}{:else}{here ? fact.value : item.preview ?? fact.value}{/if}</bdi>
                  {#if !qualified}<small class={{ 'sr-only': !!group.sharedSource || sharedFailure || here }}>{item.source}</small>{/if}
                </button>
                {#if desk.current}
            <div class="fact-tools wide-action">
              {#if item.value}<button type="button" title="Copy value" aria-label={'Copy '+item.label} onclick={async()=>notify(await copyValue(item.value!))}><svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="7" y="7" width="10" height="10" rx="2"/><path d="M12 5V4Q12 2 10 2H4Q2 2 2 4V10Q2 12 4 12H5"/></svg></button>{/if}
              <button type="button" title="Inspect evidence" aria-label={'Inspect '+item.label} onclick={()=>{const r=desk.current?.report.facts.find(f=>f.id===item.id);if(r)inspect(r)}}><IntelligenceIcon name="ellipsis" size={18} /></button>
            </div>
            {/if}
                {#if qualified}
                  <div class="qualification" id={detailId}><LookupFactValue {item} explained={item.dateOnlyOrderUnknown===true} untimed={group.untimed.includes(item)} /></div>
                {/if}
                {#if here}<div class="phone-source">{#if !sharedFailure && !qualified}<LookupFactValue {item}/>{/if}{#if item.value}
                  <button type="button" class="text-link" onclick={async()=>notify(await copyValue(item.value!))}>Copy value</button>
                {/if}
                <a href={omitted ? (item.source==='TLS'?'#evidence-tls':item.source==='DNS'?'#evidence-dns':'#evidence-http') : '#'+item.section}>Inspect source</a>
                {#if item.value}
                  <button type="button" class="text-link" onclick={()=>collect({subject, tool:'Lookup', field:item.label, source:lookupKeyFactProvenance(item), value:item.value!, time:fact.checked?.datetime ?? null, note:item.registrarAmbiguous?'Multiple registrar entities':''})}>Add to tray</button>
                {/if}<button class="text-link" type="button" onclick={()=>toggle(item.id)}>{selected.includes(item.id)?'Remove from comparison':'Add to comparison'}</button></div>{/if}
                {#each questions.get(item.id) ?? [] as question (question.id)}
                  <div class="fact-question" role="group" aria-label={'Open question for '+item.label}>
                    <p>{question.sources.every(source=>source.state==='Not requested in Fast') ? 'Available in Deep Lookup' : question.question}</p>
                    {#each question.sources as source (source.label)}
                      <div class="question-source">
                        <a href={source.href} data-lookup-question-source>{source.label}</a>
                        <span>{source.state}</span>
                      </div>
                    {/each}
                  </div>
                {/each}
              </div>
            {/each}
          </div>
        {/each}
      </div>

    </div>
  </section>
{/if}
<style>
  .key-facts{container:facts / inline-size; margin:18px 0;min-width:0}
  .facts-heading,.columns,.fact,[data-fact-id]{display:flex;align-items:center;gap:12px;min-width:0;flex-wrap:wrap}
  h4,h5,p{margin:0}
  h4{font:650 var(--type-section-size)/1.3 var(--font-heading)}
  .facts-heading span{margin-left:auto;color:var(--muted);font-size:var(--text-xs)}
  .columns{display:grid;grid-template-columns:minmax(0,1fr);align-items:start;gap:5%;margin-top:18px}
  h5,.group-note{font:500 var(--type-supporting-size)/1.5 var(--font-sans);color:var(--muted);margin-bottom:9px}
  .source-failure { padding:10px 14px; color:var(--muted); background:var(--panel-raised); font-size:var(--text-sm) }
  .source-failure strong { color:var(--text) }
  .fact:has(bdi.sr-only) { display:flex; text-decoration:underline; text-underline-offset:4px; text-decoration-color:var(--border-strong) }
  .fact-group+.fact-group{margin-top:22px}
  [data-fact-id]{gap:0;border-top:1px solid var(--border);scroll-margin-top:165px}
  .here,[data-fact-id]:hover{background:var(--panel-raised)}
  .here{box-shadow:inset 3px 0 var(--accent2)}
  .fact{display:grid;grid-template-columns:23% 1fr auto;min-height:46px;flex:1;border:0;border-radius:0;text-align:left;padding:10px 14px;font:480 .94rem/1.5 var(--font-sans);background:none;color:var(--text);overflow-wrap:anywhere}
  .fact span,.fact small{color:var(--muted);font-size:var(--type-supporting-size)}
  .fact bdi{min-width:0;font-variant-numeric:tabular-nums}
  .here .fact span{color:var(--text)}
  .question-source {display:flex;align-items:baseline;flex-wrap:wrap;gap:0 10px;margin-top:4px}
  .question-source a {color:var(--interface-accent);text-decoration:underline;text-underline-offset:3px;padding-block:4px}
  .question-source span {color:var(--muted)}
  .fact-question,.qualification,.phone-source{width:100%;padding:0 14px 12px;font-size:var(--text-sm)}
  .qualification :global(bdi),.phone-source :global(bdi){display:none}
  label{display:grid;place-items:center;width:38px;min-height:44px;cursor:pointer}
  .phone-source{display:flex;align-items:baseline;gap:14px;flex-wrap:wrap;align-content:start}
  .fact-source{display:flex;align-items:baseline;gap:8px 16px;justify-content:space-between;flex-wrap:wrap;font-size:var(--text-xs)}
  .fact-source a{padding-block:8px;color:var(--interface-accent)}
  .fact-group h5{display:flex;flex-wrap:wrap;align-items:baseline;gap:3px 12px;font:630 var(--text-md)/1.4 var(--font-heading);color:var(--text)}
  .fact-group h5 small{font:400 var(--type-supporting-size)/1.5 var(--font-sans);color:var(--muted)}
  @container facts (max-width:500px){
    .fact-source{gap:0 10px;padding-block:7px}
    .fact-source h5{display:contents}
    .fact-source h5 small{order:2;width:100%;padding-bottom:4px}
    .fact-source a{padding-block:5px}
  }
  .fact-group .fact{min-height:42px;padding-block:8px}
  .fact-group .fact small{color:var(--muted);font:400 .8125rem/1.45 var(--font-sans)}
  .facts-heading button{font:550 var(--text-xs)/1.4 var(--font-sans)}
  .columns{margin-top:6px}
  @container facts (max-width:830px){
    .columns{grid-template-columns:minmax(0,1fr)}
    .phone-source{display:grid;gap:10px}
    .fact{grid-template-columns:28% minmax(0,1fr)}.fact small{grid-column:2}
  }
  @container facts (max-width:500px){.fact{grid-template-columns:minmax(0,1fr);gap:2px}.fact small{grid-column:auto}.facts-heading{gap:6px}}
  @media print{.phone-source{display:block}}
  .fact-cue{margin:0 0 8px;color:var(--muted);font:400 var(--text-xs)/1.45 var(--font-sans)}
  .fact bdi {text-decoration:underline;text-decoration-color:var(--border-strong);text-underline-offset:4px}
  .fact:hover bdi,.fact:focus-visible bdi,.here .fact bdi {text-decoration-color:var(--interface-accent)}
  .here{box-shadow:none;border-inline-start:3px solid var(--accent2)}
  .phone-source {gap:0 16px}
  .phone-source :is(button,a) {display:inline-flex;align-items:center;min-height:44px}
  .columns .picked {background:var(--selection-surface);box-shadow:inset 3px 0 var(--interface-accent)}
  .fact-group .fact {min-height:44px}
  @media(max-width:650px){.fact-cue{display:none}.facts-heading{gap:2px 12px}}
</style>
