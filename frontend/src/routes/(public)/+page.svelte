<script lang="ts">
  import PublicSeo from '#lib/components/PublicSeo.svelte';
  import HomepageProductPreview from '#lib/components/HomepageProductPreview.svelte';
  import PublicConsoleCta from '#lib/components/PublicConsoleCta.svelte';
  import PublicGoalPaths from '#lib/components/PublicGoalPaths.svelte';
  import PublicResourceCards from '#lib/components/PublicResourceCards.svelte';
  import IntelligenceIcon from '#lib/components/IntelligenceIcon.svelte';
  import { publicGuideGoals } from '#lib/public-guide.ts';
  import { PUBLIC_RESOURCES } from '#lib/public-resources.ts';
  import { revealOnScroll } from '#lib/reveal.ts';

  const evidenceSources = [
    { title: 'Registration first', description: 'WHOIS and RDAP stay separate. Authoritative registry evidence takes priority; positive authoritative DNS delegation can support registered status when registry results are inconclusive.' },
    { title: 'Supporting context', description: 'DNS, certificates, mail and website checks help explain a domain without overriding registration evidence.' },
    { title: 'Offline intake', description: 'Review supplied text, messages and supported files locally without opening their links.', guide: { label: 'Read the intake guide', href: '/resources#tool-lookup-input' } },
    { title: 'Evidence handoff', description: 'Keep sources and decisions in a case, review the selected disclosure and export a packet to share yourself.', guide: { label: 'Read the handoff guide', href: '/resources/reporting-and-takedown-guidance' } },
  ];

</script>

<PublicSeo
  title="WHOISleuth | WHOIS, RDAP and domain investigation"
  description="Review domain registration and supporting evidence, inspect supplied material locally, and prepare selected case evidence for a deliberate handoff."
  path="/"
  website
/>

<section class="hero lens-field">
  <div class="hero-copy">
    <p class="eyebrow hero-kicker">Domain intelligence console</p>
    <h1>Understand a domain.<br><span>Before you act.</span></h1>
    <p class="lede">Compare registration, DNS and website evidence. Decide what to check next.</p>
    <div class="hero-actions">
      <a class="primary" href="/demo">Explore the demo</a>
      <a class="btn" href="/link-inspector">Inspect a link<span class="sr-only"> without opening it</span></a>
    </div>
    <p class="access-note">Try either without signing in.</p>
  </div>
  <div class="hero-preview">
    <HomepageProductPreview />
  </div>
  <div class="hero-actions start-options">
    <PublicConsoleCta />
    <a class="text-link" href="/cli#quick-tasks">Use the CLI</a>
    <a class="text-link" href="/cli#local-application">Run the console locally</a>
  </div>
</section>

<section class="jobs" id="features" aria-labelledby="jobs-title" use:revealOnScroll>
  <div class="section-intro"><p class="eyebrow">Investigate · Respond · Assure</p><h2 id="jobs-title">Start with the work in front of you</h2><p>Choose a domain, a suspicious message, a brand candidate or a saved case. The guides and worked examples are open to everyone; your own investigations use the console.</p></div>
  <PublicGoalPaths goals={publicGuideGoals} />
</section>

<section class="evidence" aria-labelledby="evidence-title" use:revealOnScroll>
  <div class="section-intro"><h2 id="evidence-title">Follow the evidence behind a finding</h2><p>Collect relevant sources or start with supplied material. Compare observations, keep the useful evidence and choose what to share.</p></div>
  <div class="evidence-grid">{#each evidenceSources as source}<article><h3>{source.title}</h3><div><p>{source.description}</p>{#if source.guide}<a class="evidence-guide" href={source.guide.href}>{source.guide.label} <IntelligenceIcon name="arrow-right" size={16} /></a>{/if}</div></article>{/each}</div>
</section>

<section class="learn" aria-labelledby="learn-title" use:revealOnScroll>
  <div class="section-intro"><h2 id="learn-title">Learn how the evidence fits together</h2><p>Choose a source, follow a worked example and decide what to review next.</p></div>
  <PublicResourceCards resources={PUBLIC_RESOURCES.slice(0,4)} compact />
  <a class="all-resources" href="/resources">Browse the topic library <IntelligenceIcon name="arrow-right" size={16} /></a>
</section>

<section class="principles card" aria-labelledby="principles-title" use:revealOnScroll>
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
    padding-bottom:22px;
  }
  .hero-kicker {display:flex;align-items:center;gap:.75rem;margin:0 0 16px}
  .hero-kicker::before {content:"";width:2.25rem;height:3px;background:linear-gradient(to right,var(--brand-mark-primary) 55%,transparent 55% 63%,var(--brand-mark-secondary) 63%);border-radius:2px}
  .hero h1 {
    margin:0 0 18px;
    font:740 clamp(1.6rem,9.12cqi,3.65rem)/1.09 var(--font-heading);
    letter-spacing:-.032em;
  }
  .hero h1 span {display:block;color:var(--accent)}
  .lede {margin:0;max-width:42ch;color:var(--muted);font-size:clamp(1rem,1.45vw,1.16rem);line-height:1.6}
  .hero-actions {display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:22px}
  .hero-copy .hero-actions a {flex:1 1 130px;min-width:0;padding:9px 6px;font-size:.915rem}
  .access-note {margin:10px 0 0;color:var(--muted);font-size:var(--text-xs)}
  .hero-preview {container:homepage-preview / inline-size;grid-column:2;grid-row:1/3;min-width:0}
  .start-options {align-self:start;gap:6px 16px;padding-top:12px;border-top:1px solid var(--border);margin:0;font-size:.875rem}
  .start-options .text-link {display:inline-flex;align-items:center;min-height:44px}
  .start-options :global(.btn) {border:none;padding:0;color:var(--interface-accent);text-decoration:underline;text-underline-offset:.18em}
  .jobs,.evidence,.learn{padding:72px 0;border-top:1px solid var(--border)}
  .section-intro{max-width:780px;margin-bottom:30px}.section-intro h2,.principles h2{margin:.3rem 0 .7rem;font:700 clamp(1.65rem,3.5vw,2.55rem) var(--font-heading);letter-spacing:var(--title-tracking)}.section-intro>p:not(.eyebrow),.principles p{color:var(--muted);line-height:1.65}
  .evidence{display:grid;grid-template-columns:minmax(0,.82fr) minmax(0,1.18fr);gap:clamp(34px,7vw,82px);align-items:start}.evidence .section-intro{margin:0}.evidence-grid{display:grid}.evidence-grid article{display:grid;grid-template-columns:minmax(130px,.42fr) minmax(0,1fr);gap:24px;padding:18px 0;border-top:1px solid var(--border)}.evidence-grid article:last-child{border-bottom:1px solid var(--border)}.evidence-grid h3{margin:0;font:700 1rem var(--font-heading)}.evidence-grid p{margin:0;color:var(--muted);font-size:var(--text-sm);line-height:1.65}
  .evidence-grid article>div{min-width:0}.evidence-guide{display:inline-flex;align-items:center;gap:5px;min-height:44px;margin-top:4px;color:var(--accent);font:700 var(--text-xs) var(--font-sans)}
  .principles{margin:35px 0;padding:clamp(24px,5vw,46px);box-shadow:none}.principles>div{max-width:780px}
  .all-resources{display:inline-flex;align-items:center;gap:6px;min-height:44px;margin-top:18px;color:var(--accent);font:700 var(--text-sm) var(--font-sans)}
  @media(max-width:980px){
    .hero{grid-template-columns:minmax(0,1fr);grid-template-rows:auto;max-width:760px;margin-inline:auto}
    .hero-copy{max-width:550px;padding:0 0 24px}
    .hero-preview{grid-area:auto}
    .start-options{margin-top:14px}
  }
  @media(max-width:680px){
    .hero-kicker{margin-bottom:10px}
    .hero h1{margin-bottom:12px}
    .hero-actions{margin-top:16px}
    .jobs,.evidence,.learn{padding:38px 0}
    .evidence{grid-template-columns:1fr}
    .evidence-grid article{grid-template-columns:1fr;gap:7px}
  }
</style>
