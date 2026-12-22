<script lang="ts">
  import { tick } from 'svelte';
  import LookupFactValue from './LookupFactValue.svelte';
  import type { LookupKeyFact, LookupKeyFactSection } from '../../../../lib/lookup-key-facts.mts';

  let { facts, selected, toggle, returnToShelf }: {
    facts: readonly LookupKeyFact[];
    selected: readonly string[];
    toggle: (id: string) => void;
    returnToShelf: (id: string) => void;
  } = $props();

  const GROUPS: readonly Readonly<{ section: LookupKeyFactSection; label: string; link: string }>[] = [
    { section: 'registry', label: 'Registration facts', link: 'Registration sources' },
    { section: 'web-evidence', label: 'Web and DNS facts', link: 'Web and DNS evidence' },
  ];
  const groups = $derived(GROUPS
    .map((group) => ({ ...group, facts: facts.filter((item) => item.section === group.section) }))
    .filter((group) => group.facts.length));
  let keyFacts = $state<HTMLElement>();
  let origin = $state.raw<LookupKeyFact | null>(null);
  $effect(() => {
    if (origin && (!facts.includes(origin) || !selected.includes(origin.id))) origin = null;
  });

  export async function focusFact(id: string, fromShelf = false) {
    const exact = facts.filter(item => item.id === id);
    if (exact.length !== 1) return;
    const item = exact[0]!;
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
    let pressed = false;
    function reveal() {
      frame = 0;
      const control = document.activeElement;
      if (pressed || !(control instanceof HTMLElement) || !root.contains(control)) return;
      const row = control.closest<HTMLElement>('[data-fact-id]');
      if (!row) return;
      const rowBox = row.getBoundingClientRect();
      const top = Math.max(Number.parseFloat(getComputedStyle(row).scrollMarginTop) || 0, (viewport?.offsetTop ?? 0) + 8);
      const bottom = (viewport ? viewport.offsetTop + viewport.height : window.innerHeight) - 10;
      const box = rowBox.height <= bottom - top ? rowBox : control.getBoundingClientRect();
      if (box.top < top) window.scrollBy({ top: Math.floor(box.top - top), behavior: 'instant' });
      else if (box.bottom > bottom && box.height <= bottom - top) {
        window.scrollBy({ top: Math.ceil(box.bottom - bottom), behavior: 'instant' });
      }
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(reveal); };
    const down = () => { pressed = true; };
    const up = () => { pressed = false; };
    const resize = new ResizeObserver(schedule);
    resize.observe(root);
    if (navigation) resize.observe(navigation);
    root.addEventListener('focusin', schedule);
    root.addEventListener('change', schedule);
    root.addEventListener('pointerdown', down);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('blur', up);
    viewport?.addEventListener('resize', schedule);
    return { destroy() {
      resize.disconnect();
      cancelAnimationFrame(frame);
      root.removeEventListener('focusin', schedule);
      root.removeEventListener('change', schedule);
      root.removeEventListener('pointerdown', down);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('blur', up);
      viewport?.removeEventListener('resize', schedule);
    } };
  }

</script>

{#if groups.length}
  <section class="key-facts" aria-labelledby="lookup-key-facts-title" bind:this={keyFacts} use:keepRowVisible>
    <div class="facts-heading">
      <h4 id="lookup-key-facts-title">Key facts</h4>
      <span role="status">{selected.length ? selected.length + ' on comparison shelf' : 'Select facts to compare or present'}</span>
    </div>
    <div class="groups">
      {#each groups as group (group.section)}
        <div class="group">
          <div class="group-heading"><h5>{group.label}</h5><a href={`#${group.section}`}>{group.link}</a></div>
          <dl>
            {#each group.facts as item (item.id)}
              <div data-fact-id={item.id} class={{ origin: origin === item }}>
                <dt>
                  <label>
                    <input type="checkbox" checked={selected.includes(item.id)} onchange={() => toggle(item.id)}>
                    <span><span class="sr-only">Keep on comparison shelf: </span>{item.label}</span>
                  </label>
                </dt>
                <dd>
                  <LookupFactValue {item} />
                  {#if origin === item}
                    <button type="button" class="text-link" onclick={() => { origin = null; returnToShelf(item.id); }}>Return to shelf</button>
                  {/if}
                </dd>
              </div>
            {/each}
          </dl>
        </div>
      {/each}
    </div>
  </section>
{/if}

<style>
  .key-facts{container-type:inline-size;display:grid;gap:12px;min-width:0;margin-block:16px;padding:4px 0}
  h4{margin:0;font:700 var(--text-md)/1.3 var(--font-heading)}
  .groups{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 24px;align-items:start}
  .group{min-width:0}
  .group-heading{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:4px 12px;padding-bottom:6px;border-bottom:1px solid var(--border)}
  h5{margin:0;color:var(--muted);font:650 var(--text-xs) var(--font-heading)}
  .group-heading a{color:var(--accent);font-size:var(--text-xs)}
  dl{display:grid;margin:0}
  dl>div{display:grid;grid-template-columns:minmax(7.5rem,.42fr) minmax(0,1fr);gap:2px 12px;padding:7px 8px;border-bottom:1px solid var(--border)}
  dl>div:last-child{border-bottom:0}
  .facts-heading{display:flex;align-items:center;gap:6px 14px;flex-wrap:wrap;justify-content:space-between;color:var(--muted);font-size:var(--text-xs)}
  h4{color:var(--text)}
  dt{color:var(--text);font:600 var(--text-xs)/1.45 var(--font-sans)}
  label{display:flex;align-items:center;gap:8px;min-height:44px;cursor:pointer;overflow-wrap:anywhere}
  input{margin:0;flex:none;inline-size:16px;block-size:16px}
  dl>div:has(input:checked){background:var(--selection-surface);border-radius:var(--radius-sm)}
  dl>div:has(input:checked):has(+div input:checked){border-end-start-radius:0;border-end-end-radius:0;border-color:var(--rule-minor)}
  dl>div:has(input:checked)+div:has(input:checked){border-start-start-radius:0;border-start-end-radius:0}
  [data-fact-id],input,button{scroll-margin-top:var(--local-nav-anchor-offset);scroll-margin-bottom:12px}
  .origin{box-shadow:inset 3px 0 var(--interface-accent)}
  button.text-link{min-height:44px;font-size:var(--text-xs)}
  @media print{input,.facts-heading span,button.text-link{display:none}}
  dd{align-self:center;min-width:0;margin:0}
  @container (max-width:760px){.groups{grid-template-columns:minmax(0,1fr)}}
  @media(max-width:520px){dl>div{grid-template-columns:minmax(0,1fr)}dd{padding-inline-start:24px}}
</style>
