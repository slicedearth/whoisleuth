<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  import { revealSection } from '#lib/section-strip.ts';
  import { handlesLocalLink } from '#lib/link-activation.ts';
  import { borderSize } from '#lib/resize-entry.ts';

  let {
    label,
    links,
    subject,
    coverage,
    current,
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
    current?: string | undefined;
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
    if (navigation && element) revealSection(navigation, element);
  }

  $effect(() => {
    const href = current;
    if (href) void tick().then(() => keepActiveVisible(href));
  });

  // Docking resizes the strip. Follow the selection only if the analyst
  // hasn't already scrolled it out of view to browse other sections.
  function setDocked(next: boolean) {
    if (next === condensed) return;
    const active = linkElements[current || activeHref]?.getBoundingClientRect();
    const strip = navigation?.getBoundingClientRect();
    const browsing = active && strip && (active.left < strip.left - 1 || active.right > strip.right + 1);
    const atEnd = navigation && navigation.scrollLeft > 0 &&
      navigation.scrollLeft + navigation.clientWidth >= navigation.scrollWidth - 1;
    condensed = next;
    void tick().then(() => {
      if (!navigation) return;
      if (!browsing) keepActiveVisible(current || activeHref);
      else if (atEnd) navigation.scrollLeft = navigation.scrollWidth;
      updateOverflowCues();
    });
  }

  function selectHref(href: string) {
    activeHref = href;
    void tick().then(() => keepActiveVisible(href));
  }

  const compactLabels: Record<string,string> = {
    '#registry': 'Registry', '#relationships-history': 'History',
    '#source-quality': 'Sources', '#case-response': 'Case', '#advanced-evidence': 'Advanced',
  };

  function activateLink(event: MouseEvent, href: `#${string}`) {
    if (!handlesLocalLink(event)) return;
    selectHref(href);
    if (!onnavigate) return;
    event.preventDefault();
    onnavigate(href);
  }

  // Re-evaluate when a fixed tab selection gives way to the scrolling report,
  // even if the document can stay at the exact same offset.
  $effect(() => {
    const fixed = current;
    if (!trackCurrent && !subject) return;
    let frame = 0;
    let viewportWidth = window.innerWidth;
    const update = () => {
      frame = 0;
      if (viewportWidth !== window.innerWidth) {
        viewportWidth = window.innerWidth;
        keepActiveVisible(fixed || activeHref);
      }
      updateOverflowCues();
      if (subject) {
        // The result heading already identifies the subject until this index docks.
        setDocked(shell.getBoundingClientRect().top <= parseFloat(getComputedStyle(shell).top) + 1);
      }
      if (!fixed && trackCurrent && links.length > 0) {
        const sections = links
          .map((link) => ({ link, element: document.getElementById(link.href.slice(1)) }))
          .filter((entry): entry is { link: (typeof links)[number]; element: HTMLElement } => Boolean(entry.element && !entry.element.closest('[hidden]')));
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
  docked: condensed,
  'track-current': trackCurrent,
  'with-action': Boolean(action),
  'show-start-fade': showStartFade,
  'show-end-fade': showEndFade && !action,
}]} bind:this={shell} bind:borderBoxSize={null, boxes => { ({ height } = borderSize(boxes)); }}>
  {#if subject}
    <a class={['reading-subject', { condensed }]} href="#overview" onclick={event => activateLink(event, '#overview')}>
      <bdi class="subject-end" dir="rtl" title={subject}><bdi dir="ltr">{subject}</bdi></bdi>
      {#if coverage && coverage.complete + coverage.limited > 0}
        <span class="coverage" aria-label="Check coverage">
          <span>{coverage.complete} complete</span>
          <span>{coverage.limited} limited</span>
        </span>
      {/if}
      <span class="return-label">Back to summary</span><i class="return-icon"><IntelligenceIcon name="arrow-up" size={17}/></i>
    </a>
  {/if}
  <nav class="local-nav" aria-label={label} bind:this={navigation}>
    {#each links as link}
      <a
        href={link.href}
        {@attach node => registerLink(node, link.href)}
        class={{ active: trackCurrent && (current || activeHref) === link.href }}
        aria-current={trackCurrent && (current || activeHref) === link.href ? 'location' : undefined}
        onclick={(event) => activateLink(event, link.href)}
      >
        {#if compactLabels[link.href]}
          <span class="long-name">{link.label}</span>
          <span class="short-name">{compactLabels[link.href]}</span>
        {:else}{link.label}{/if}
      </a>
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
  .return-icon{display:none}
  .reading-subject .subject-end { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .reading-subject:not(.condensed):not(:focus) { position:absolute; width:1px; height:1px; min-height:0; padding:0; clip-path:inset(50%); overflow:hidden }
  .reading-subject > span { flex:none; color:var(--interface-accent); font-family:var(--font-sans); }
  .reading-subject:hover > .return-label { text-decoration:underline; text-underline-offset:.2em; }
  .reading-subject .coverage { display:flex; gap:10px; color:var(--muted); font-weight:550; font-size:var(--text-2xs); white-space:nowrap }
  .coverage span { border-bottom:2px solid var(--interface-accent) }
  .coverage span+span { border-bottom:2px dashed var(--amber) }
  @media(max-width:820px) { .reading-subject .coverage { display:none } }
  .reading-subject:focus-visible { outline-offset:-3px; }
  @media (max-height:440px), print { .reading-subject { display:none !important; } }
  .with-action { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
  .local-nav-action { padding-inline: 4px 6px; }
  .short-name{display:none}
  @media (max-width:740px){
    .long-name{display:none}
    .short-name{display:inline}
    .local-nav-shell.track-current .local-nav{display:flex;flex-wrap:wrap;gap:0 2px;padding:3px;overflow:visible}
    .local-nav-shell.track-current .local-nav a{display:flex;align-items:center;justify-content:center;flex:1 0 22%;font-size:var(--text-xs);line-height:1.25;min-height:42px;padding:4px 0;letter-spacing:-.01em;white-space:normal;text-align:center}
    .local-nav-shell.track-current .local-nav a:is(:nth-child(-n+3),:nth-last-child(3):nth-child(4)){flex-basis:29%}
    .with-action{grid-template-columns:minmax(0,1fr)}
    .local-nav-action{padding:0 6px 6px}
  }
  @media (max-width:520px) {
    .with-action { grid-template-columns:minmax(0,1fr); }
    .local-nav-action { padding:0 6px 6px; }
  }
  @media screen and (max-width:900px) and (max-height:440px) {
    .local-nav-shell.track-current .local-nav {
      display:flex; flex-wrap:nowrap; overflow-x:auto; padding:0;
      scrollbar-width:thin;
    }
    .local-nav-shell.track-current .local-nav a:nth-child(n) {
      flex:1 0 auto; min-height:40px; padding-inline:8px; white-space:nowrap;
    }
  }
  @media screen and (max-width:900px), screen and (max-width:1000px) and (max-height:455px) {
    .track-current:has(.reading-subject) {
      --gutter:20px;
      border:0;
      border-bottom:1px solid var(--border-strong);
      border-radius:0;
      background:var(--bg);
      overflow:visible;
      backdrop-filter:none;
    }
    @media(max-width:720px){.track-current:has(.reading-subject){--gutter:12px}}
    .track-current:has(.reading-subject)::before,.track-current:has(.reading-subject)::after{display:none}
    .track-current.docked:has(.reading-subject) {
      margin-inline:calc(-1 * var(--gutter));
      max-width:none;
      background:var(--panel);
      box-shadow:0 3px 5px rgb(0 0 0 / .045);
    }
    .track-current.docked .local-nav-action{grid-column:1/-1}
    .track-current:has(.reading-subject) .local-nav a {
      min-height:44px;
      display:inline-flex;
      align-items:center;
      justify-content:center;
      position:relative;
    }
    .track-current:has(.reading-subject) .local-nav a[aria-current]{
      background:none;
      color:var(--interface-accent);
      border-radius:0;
    }
    .track-current:has(.reading-subject) .local-nav a[aria-current]::after {
      content:"";
      position:absolute;
      inset:auto 7px 0;
      height:3px;
      background:currentColor;
      border-radius:2px 2px 0 0;
    }
    .track-current .local-nav a:focus-visible{outline-offset:-3px}
    @media(min-height:441px) {
      /* Reserve the space above the tabs when pinning, keeping the
         scrollable strip and the first evidence row in normal flow. */
      :global(.shell .reading-grid) .local-nav-shell.track-current:has(.reading-subject) {
        top:calc(var(--reading-top) + var(--subject-row));
        margin-bottom:8px;
      }
      .track-current .reading-subject:is(.condensed,:focus) {
        position:absolute;
        inset:auto 0 100%;
        gap:9px;
        padding:0 var(--gutter);
        border:0;
        font-size:.875rem;
      }
      .reading-subject .coverage{display:none}
      .reading-subject > .return-label{font-size:.78rem;font-weight:560}
      @media(max-width:540px){
        .reading-subject > .return-label{position:absolute;overflow:hidden;clip-path:inset(50%);width:1px;height:1px}
        .return-icon{display:grid;place-items:center;color:var(--interface-accent)}
        .track-current .reading-subject:is(.condensed,:focus){font-size:.82rem;gap:7px}
      }
    }
  }
  @media screen and (max-width:900px), screen and (max-width:1000px) and (max-height:455px){
    :global(.single-line) .local-nav-shell.track-current .local-nav {overflow-x:auto;flex-wrap:nowrap;padding:0 6px;scrollbar-width:none;overscroll-behavior-inline:contain}
    :global(.single-line) .local-nav-shell.track-current .local-nav a:nth-child(n) {flex:0 0 auto;min-height:44px;padding-inline:10px;white-space:nowrap}
    :global(.single-line) .track-current.docked .local-nav{
      padding-inline:calc(var(--gutter) - 6px);
    }
    .track-current.show-end-fade .local-nav {--edge-end:transparent}
    .track-current.show-start-fade .local-nav {--edge-start:transparent}
    .track-current .local-nav:not(:focus-visible):not(:has(:focus-visible)) {
      mask-image:linear-gradient(to right,var(--edge-start,black),black 18px,black calc(100% - 18px),var(--edge-end,black));
    }
  }
</style>
