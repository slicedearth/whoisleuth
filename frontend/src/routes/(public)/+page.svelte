<script lang="ts">
  import { getContext } from 'svelte';
  import { PUBLIC_SESSION_CONTEXT, type PublicSessionGetter } from '#lib/public-session.ts';
  import CommandTokens from '#lib/components/CommandTokens.svelte';
  import PublicSeo from '#lib/components/PublicSeo.svelte';
  import HomepageProductPreview from '#lib/components/HomepageProductPreview.svelte';
  import PublicConsoleCta from '#lib/components/PublicConsoleCta.svelte';
  import PublicGoalPaths from '#lib/components/PublicGoalPaths.svelte';
  import PublicResourceCards from '#lib/components/PublicResourceCards.svelte';
  import IntelligenceIcon from '#lib/components/IntelligenceIcon.svelte';
  import { publicGuideGoals } from '#lib/public-guide.ts';
  import { PUBLIC_RESOURCES } from '#lib/public-resources.ts';
  import { revealOnScroll } from '#lib/reveal.ts';

  const session = getContext<PublicSessionGetter>(PUBLIC_SESSION_CONTEXT);
  const evidenceSources = [
    { title: 'Registration first', description: 'Compare the registry’s RDAP and WHOIS records separately. When the registry gives no clear answer, an authoritative DNS delegation can support a finding of registration.' },
    { title: 'Supporting context', description: 'DNS, certificates, mail and website checks help explain a domain without overriding registration evidence.' },
    { title: 'Offline intake', description: 'Review supplied text, messages and supported files locally without opening their links.', guide: { label: 'Read the intake guide', href: '/resources#tool-lookup-input' } },
    { title: 'Evidence handoff', description: 'Save sources and decisions in a Case. Choose what to share, preview the recipient’s copy and export it for delivery.', guide: { label: 'Read the handoff guide', href: '/resources/reporting-and-takedown-guidance' } },
  ];

</script>

<PublicSeo
  title="WHOISleuth | WHOIS, RDAP and domain investigation"
  description="Review domain registration and supporting evidence, inspect supplied material locally, and prepare selected case evidence for a deliberate handoff."
  path="/"
  website
/>

<section class="hero">
  <div class="hero-copy lens-field">
    <p class="eyebrow page-kicker hero-kicker">Domain intelligence console</p>
    <h1>Understand a domain.<br><span>Before you act.</span></h1>
    <p class="lede">Compare registration, DNS and website evidence. Decide what to check next.</p>
    <div class="hero-actions">
      <a class="primary" href="/demo">Explore the demo</a>
      <a class="btn" href="/link-inspector">Inspect a link<span class="sr-only"> without opening it</span></a>
    </div>
    {#if session() !== 'authenticated'}
      <p class="access-note">Try either without signing in.</p>
    {/if}
  </div>
  <div class="hero-preview">
    <HomepageProductPreview />
  </div>
  <div class="hero-actions start-options">
    <PublicConsoleCta />
  </div>
</section>

<section class="local-tools" aria-labelledby="local-title">
  <div>
    <h2 id="local-title">Work from your own computer</h2>
    <div class="local-links">
      <a class="text-link" href="/cli#quick-tasks">Use the CLI</a>
      <a class="text-link" href="/cli#local-application">Run the console locally</a>
    </div>
  </div>
  <div class="plan" aria-label="Fictional lookup plan" role="group">
    <code><CommandTokens value="whoisleuth lookup example.test --deep --plan" /></code>
    <samp>Network requests made: no</samp>
  </div>
</section>

<section class="jobs" id="features" aria-labelledby="jobs-title" {@attach revealOnScroll}>
  <div class="section-intro"><p class="eyebrow">Investigate · Respond · Assure</p><h2 id="jobs-title">Start with the work in front of you</h2><p>Choose a domain, a suspicious message, a brand candidate or a saved case. The guides and worked examples are open to everyone; your own investigations use the console.</p></div>
  <PublicGoalPaths goals={publicGuideGoals} />
</section>

<section class="evidence" aria-labelledby="evidence-title" {@attach revealOnScroll}>
  <div class="section-intro"><h2 id="evidence-title">Follow the evidence behind a finding</h2><p>Collect relevant sources or start with supplied material. Compare observations, keep the useful evidence and choose what to share.</p></div>
  <div class="evidence-grid">{#each evidenceSources as source}<article><h3>{source.title}</h3><div><p>{source.description}</p>{#if source.guide}<a class="evidence-guide" href={source.guide.href}>{source.guide.label} <IntelligenceIcon name="arrow-right" size={16} /></a>{/if}</div></article>{/each}</div>
</section>

<section class="learn" aria-labelledby="learn-title" {@attach revealOnScroll}>
  <div class="section-intro"><h2 id="learn-title">Learn how the evidence fits together</h2><p>Choose a source, follow a worked example and decide what to review next.</p></div>
  <PublicResourceCards resources={PUBLIC_RESOURCES.slice(0,4)} compact />
  <a class="all-resources" href="/resources">Browse the topic library <IntelligenceIcon name="arrow-right" size={16} /></a>
</section>

<section class="principles card" aria-labelledby="principles-title" {@attach revealOnScroll}>
  <div><p class="eyebrow">Privacy and storage</p><h2 id="principles-title">Browser-local by default</h2><p>Profiles, cases, watchlists, campaigns, selected relationships and search baselines stay in the current browser by default. Optional scheduled monitoring is a separate configured service.</p></div>
</section>

<style>
  .hero {
    display:grid;
    grid-template-columns:minmax(326px,.82fr) minmax(510px,1.18fr);
    grid-template-rows:auto auto;
    align-items:center;
    gap:0 clamp(26px,4vw,54px);
    padding-bottom:clamp(42px,6vw,78px);
  }
  .hero-copy {
    container-type:inline-size;
    align-self:end;
    min-width:0;
    padding-bottom:6px;
    --lens-centre:76% 41%;
  }
  @media screen and (min-width:981px) and (forced-colors:none){
    .hero-copy.lens-field::before {
      --size:min(25cqi,6rem);
      --lens-centre:38% 38%;
      --lens-line:rgb(var(--interface-accent-rgb) / .12);
      inset:auto 0 calc(100% + .5rem) auto;
      width:var(--size);
      aspect-ratio:1;
      background:
        radial-gradient(circle at var(--lens-centre),transparent 20%,var(--lens-line) 20.6%,transparent 21.1% 29%,var(--lens-line) 29.5%,transparent 30%),
        radial-gradient(circle at var(--lens-centre),rgb(var(--interface-accent-rgb) / .07),transparent 48%),
        linear-gradient(45deg,transparent 48%,var(--lens-line) 48% 52%,transparent 52%) 99% 99% / 44% 44% no-repeat;
      mask-image:radial-gradient(ellipse 70% 76% at center, #000 36%, transparent);
    }
  }
  /* The desktop masthead already carries the descriptor beside the wordmark. */
  .hero-kicker {display:none;margin:0 0 16px}
  .hero h1 {
    margin:0 0 18px;
    font:660 clamp(1.6rem,9cqi,3.65rem)/1.105 var(--font-heading);
    letter-spacing:-.016em;
  }
  .hero h1 span {display:block;color:var(--accent)}
  @media screen and (forced-colors:none) {
    @supports (background-clip:text) {
      :global(:root:not([data-effects="minimal"])) .hero h1 span {
        width:fit-content;
        background:linear-gradient(105deg,var(--accent) 18%,var(--source-registrar-text));
        background-clip:text;
        color:transparent;
      }
    }
  }
  .lede {margin:0;max-width:42ch;color:var(--muted);font-size:clamp(1rem,1.45vw,1.16rem);line-height:1.6}
  .hero-actions {display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:22px}
  .hero-copy .hero-actions a {flex:1 1 130px;min-width:0;padding:9px 6px;font-size:.915rem}
  .access-note {margin:10px 0 0;color:var(--muted);font-size:var(--text-xs)}
  .hero-preview {container:homepage-preview / inline-size;grid-column:2;grid-row:1/3;min-width:0}
  .start-options {align-self:start;gap:0 clamp(.625rem,1.1vw,1rem);margin:0}
  .start-options :global(a) {display:inline-flex;align-items:center;min-height:44px;padding:0;border:0;background:none;color:var(--muted);font:550 var(--text-xs)/1.45 var(--font-sans);text-decoration:underline;text-underline-offset:.22em}
  .start-options :global(a:is(:hover,:focus-visible)){color:var(--accent)}
  .local-tools{display:grid;grid-template-columns:minmax(0,.82fr) minmax(0,1.18fr);gap:16px clamp(26px,4vw,54px);align-items:center;padding-block:30px;border-top:1px solid var(--rule-major)}
  .local-tools h2{font:650 var(--text-lg)/1.35 var(--font-sans);margin:0}
  .local-links{display:flex;align-items:center;flex-wrap:wrap;gap:0 20px}
  .local-links a{display:inline-flex;align-items:center;min-height:44px;font-size:var(--text-sm)}
  .plan{display:grid;gap:8px;min-width:0;padding:16px 20px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel);font-size:var(--text-sm);line-height:1.45;overflow-wrap:anywhere}
  .plan code{font-weight:650}
  .plan samp{color:var(--muted);font-size:var(--text-xs)}
  .jobs,.evidence,.learn{position:relative;padding:72px 0;border-top:1px solid var(--rule-major)}
  .evidence::before,.learn::before{content:"";position:absolute;top:-2px;left:0;width:36px;height:3px;background:linear-gradient(to right,var(--brand-mark-primary) 55%,transparent 55% 63%,var(--brand-mark-secondary) 63%)}
  :global(:root[data-effects="minimal"]) :is(.evidence,.learn)::before{display:none}
  .section-intro{max-width:780px;margin-bottom:30px}.section-intro h2,.principles h2{margin:.3rem 0 .7rem;font:700 clamp(1.65rem,3.5vw,2.55rem) var(--font-heading);letter-spacing:var(--title-tracking)}.section-intro>p:not(.eyebrow),.principles p{color:var(--muted);line-height:1.65}
  .evidence{display:grid;grid-template-columns:minmax(0,.82fr) minmax(0,1.18fr);gap:clamp(34px,7vw,82px);align-items:start}.evidence .section-intro{margin:0}.evidence-grid{display:grid}.evidence-grid article{display:grid;grid-template-columns:minmax(130px,.42fr) minmax(0,1fr);gap:24px;padding:18px 0;border-top:1px solid var(--border)}.evidence-grid article:last-child{border-bottom:1px solid var(--border)}.evidence-grid h3{margin:0;font:700 1rem var(--font-heading)}.evidence-grid p{margin:0;color:var(--muted);font-size:var(--text-sm);line-height:1.65}
  .evidence-grid article>div{min-width:0}.evidence-guide{display:inline-flex;align-items:center;gap:5px;min-height:44px;margin-top:4px;color:var(--accent);font:700 var(--text-xs) var(--font-sans)}
  .principles{margin:35px 0;padding:clamp(24px,5vw,46px);box-shadow:none}.principles>div{max-width:780px}
  .all-resources{display:inline-flex;align-items:center;gap:6px;min-height:44px;margin-top:18px;color:var(--accent);font:700 var(--text-sm) var(--font-sans)}
  @media(max-width:980px){
    .hero{grid-template-columns:minmax(0,1fr);grid-template-rows:auto;max-width:760px;margin-inline:auto}
    .hero-kicker{display:flex}
    .hero-copy{max-width:550px;padding:0 0 24px}
    .hero-copy.lens-field::before{display:none}
    .hero-preview{grid-area:auto}
    .start-options{margin-top:14px}
  }
  @media(max-width:680px){
    .local-tools{grid-template-columns:minmax(0,1fr);gap:6px}
    .local-links{column-gap:12px}
    .plan{padding:12px}
    .hero-kicker{margin-bottom:10px}
    .hero h1{margin-bottom:12px}
    .hero-actions{margin-top:16px}
    .jobs,.evidence,.learn{padding:38px 0}
    .evidence{grid-template-columns:1fr}
    .evidence-grid article{grid-template-columns:1fr;gap:7px}
  }
</style>
