<script lang="ts">
  import { onMount, tick, type Snippet } from 'svelte';
  import { handlesLocalLink } from '#lib/link-activation.ts';
  import { borderSize } from '#lib/resize-entry.ts';

  let {
    label,
    links,
    subject,
    coverage,
    trackCurrent = false,
    onnavigate,
    action,
    shelf,
    height = $bindable(0),
  }: {
    label: string;
    links: Array<{ href: `#${string}`; label: string }>;
    subject?: string;
    coverage?: { complete: number; limited: number };
    trackCurrent?: boolean;
    onnavigate?: (href: `#${string}`) => void;
    action?: Snippet | undefined;
    shelf?: Snippet;
    height?: number;
  } = $props();

  let activeHref = $state('');
  let condensed = $state(false);
  let shell: HTMLDivElement;
  let navigation = $state<HTMLElement>();
  let showStartFade = $state(false);
  let showEndFade = $state(false);
  const linkElements: Record<string, HTMLAnchorElement> = {};

  function registerLink(element: HTMLAnchorElement, href: string) {
    linkElements[href] = element;
    return () => {
      if (linkElements[href] === element) delete linkElements[href];
    };
  }

  function updateOverflowCues() {
    if (!navigation) return;
    showStartFade = navigation.scrollLeft > 4;
    showEndFade = navigation.scrollLeft + navigation.clientWidth < navigation.scrollWidth - 4;
  }

  function keepActiveVisible(href: string) {
    const element = linkElements[href];
    if (!navigation || !element || navigation.scrollWidth <= navigation.clientWidth) return;
    const start = element.offsetLeft;
    const end = start + element.offsetWidth;
    const visibleStart = navigation.scrollLeft + 14;
    const visibleEnd = navigation.scrollLeft + navigation.clientWidth - 14;
    if (start >= visibleStart && end <= visibleEnd) return;
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    navigation.scrollTo({
      left: Math.max(0, start - (navigation.clientWidth - element.offsetWidth) / 2),
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });
  }

  function selectHref(href: string) {
    activeHref = href;
    void tick().then(() => keepActiveVisible(href));
  }

  function jumpToSection(event: Event) {
    const href = (event.currentTarget as HTMLSelectElement).value;
    if (!href.startsWith('#')) return;
    const sectionHref = href as `#${string}`;
    selectHref(sectionHref);
    if (onnavigate) {
      onnavigate(sectionHref);
      return;
    }
    window.location.hash = sectionHref.slice(1);
  }

  function activateLink(event: MouseEvent, href: `#${string}`) {
    if (!handlesLocalLink(event)) return;
    selectHref(href);
    if (!onnavigate) return;
    event.preventDefault();
    onnavigate(href);
  }

  onMount(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      updateOverflowCues();
      if (subject) {
        // The result heading already identifies the subject until this index docks.
        condensed = shell.getBoundingClientRect().top <= parseFloat(getComputedStyle(shell).top) + 1;
      }
      if (trackCurrent && links.length > 0) {
        const sections = links
          .map((link) => ({ link, element: document.getElementById(link.href.slice(1)) }))
          .filter((entry): entry is { link: (typeof links)[number]; element: HTMLElement } => Boolean(entry.element));
        if (sections.length === 0) return;
        let current = sections[0]?.link.href ?? '';
        for (const section of sections) {
          const threshold = (Number.parseFloat(getComputedStyle(section.element).scrollMarginTop) || 0) + 2;
          if (section.element.getBoundingClientRect().top <= threshold) current = section.link.href;
        }
        if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) {
          current = sections.at(-1)?.link.href ?? current;
        }
        if (current !== activeHref) selectHref(current);
      }
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    navigation?.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      navigation?.removeEventListener('scroll', schedule);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frame) window.cancelAnimationFrame(frame);
    };
  });
</script>

<div class={['local-nav-shell', {
  'track-current': trackCurrent,
  'with-action': Boolean(action),
  'show-start-fade': showStartFade,
  'show-end-fade': showEndFade && !action,
}]} bind:this={shell} bind:borderBoxSize={null, boxes => { ({ height } = borderSize(boxes)); }}>
  {#if subject}
    <a class={['reading-subject', { condensed }]} href="#overview" onclick={event => activateLink(event, '#overview')}>
      <bdi dir="ltr">{subject}</bdi>
      {#if coverage && coverage.complete + coverage.limited > 0}
        <span class="coverage" aria-label="Check coverage">
          <span>{coverage.complete} complete</span>
          <span>{coverage.limited} limited</span>
        </span>
      {/if}
      <span>Back to summary</span>
    </a>
  {/if}
  {#if trackCurrent}
    <label class="local-nav-select">
      <span>Jump to<span> section</span></span>
      <select aria-label="Jump to section" value={activeHref || links[0]?.href || ''} onchange={jumpToSection}>
        {#each links as link}<option value={link.href}>{link.label}</option>{/each}
      </select>
    </label>
  {/if}
  <nav class="local-nav" aria-label={label} bind:this={navigation}>
    {#each links as link}
      <a
        href={link.href}
        {@attach node => registerLink(node, link.href)}
        class={{ active: trackCurrent && activeHref === link.href }}
        aria-current={trackCurrent && activeHref === link.href ? 'location' : undefined}
        onclick={(event) => activateLink(event, link.href)}
      >{link.label}</a>
    {/each}
  </nav>
  {#if action}<div class="local-nav-action">{@render action()}</div>{/if}
  {@render shelf?.()}
</div>

<style>
  /* Docking adds a row above navigation without moving the evidence
     under the pointer. The wide sidebar already has its own column. */
  @container lookup (width < 73rem) {
    @media (min-height:441px) {
      .local-nav-shell:has(.reading-subject:is(.condensed,:focus)) {
        margin-bottom:calc(4px - var(--subject-row));
      }
    }
  }
  .reading-subject {
    grid-column:1/-1; display:flex; align-items:center; justify-content:space-between;
    min-width:0; min-height:var(--subject-row); padding:5px 10px; gap:10px;
    color:var(--text); background:var(--panel); border-bottom:1px solid var(--border);
    font:650 var(--text-xs)/1.35 var(--mono); text-decoration:none;
  }
  .reading-subject bdi { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .reading-subject:not(.condensed):not(:focus) { position:absolute; width:1px; height:1px; min-height:0; padding:0; clip-path:inset(50%); overflow:hidden }
  .reading-subject > span { flex:none; color:var(--interface-accent); font-family:var(--font-sans); }
  .reading-subject:hover > span:last-child { text-decoration:underline; text-underline-offset:.2em; }
  .reading-subject .coverage { display:flex; gap:10px; color:var(--muted); font-weight:550; font-size:var(--text-2xs); white-space:nowrap }
  .coverage span { border-bottom:2px solid var(--interface-accent) }
  .coverage span+span { border-bottom:2px dashed var(--amber) }
  @media(max-width:820px) { .reading-subject .coverage { display:none } }
  .reading-subject:focus-visible { outline-offset:-3px; }
  @media (max-height:440px), print { .reading-subject { display:none !important; } }
  .with-action { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
  .local-nav-action { padding-inline: 4px 6px; }
  @media (max-width: 600px) {
    .with-action.track-current .local-nav-select { grid-template-columns: minmax(0, 1fr); }
    .with-action .local-nav-select span { display: none; }
  }
  @media (max-width:520px) {
    .with-action { grid-template-columns:minmax(0,1fr); }
    .local-nav-action { padding:0 6px 6px; }
  }
</style>
