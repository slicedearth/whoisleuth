<script lang="ts">
  import PublicSeo from '#lib/components/PublicSeo.svelte';
  import HomepageProductPreview from '#lib/components/HomepageProductPreview.svelte';
  import PublicConsoleCta from '#lib/components/PublicConsoleCta.svelte';
  import PublicGoalPaths from '#lib/components/PublicGoalPaths.svelte';
  import PublicResourceCards from '#lib/components/PublicResourceCards.svelte';
  import SyntheticTopologyBackdrop from '#lib/components/SyntheticTopologyBackdrop.svelte';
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

<section class="hero">
  <SyntheticTopologyBackdrop />
  <div class="hero-copy">
    <p class="eyebrow hero-kicker">Domain intelligence console</p>
    <h1>Understand a domain.<br><span>Before you act.</span></h1>
    <p class="lede">Investigate a domain or inspect material you already have. Compare source evidence, keep a case and prepare a reviewed handoff.</p>
    <div class="hero-actions">
      <a class="primary" href="/demo">Explore the demo</a>
      <PublicConsoleCta />
    </div>
    <p class="hero-alternatives"><a href="/link-inspector">Inspect a link without opening it</a> · No sign-in</p>
    <p class="hero-alternatives">Prefer your own machine? <a href="/cli#start">Use the CLI</a> or <a href="/cli#local-application">run the console locally</a>.</p>
  </div>
  <div class="hero-preview">
    <HomepageProductPreview />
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
  .hero{position:relative;isolation:isolate;display:grid;grid-template-columns:minmax(320px,.78fr) minmax(520px,1.22fr);gap:clamp(30px,5vw,64px);align-items:center;padding:18px 0 78px;overflow:hidden}
  .hero-copy,.hero-preview{position:relative;z-index:1}
  .hero-kicker{margin:0 0 18px}
  .hero h1{max-width:620px;margin:.35rem 0 1rem;font:750 clamp(2.45rem,4vw,3rem)/1 var(--mono);letter-spacing:-.065em}
  .hero h1 span{display:block;color:var(--accent)}
  .lede{max-width:56ch;color:var(--muted);font-size:clamp(1rem,1.5vw,1.1rem);line-height:1.7}
  .hero-actions{display:flex;flex-wrap:wrap;align-items:flex-start;gap:14px 10px;margin-top:28px}
  .hero-actions a{display:inline-flex;min-height:44px;align-items:center;justify-content:center;padding:10px 16px;border-radius:var(--radius-sm);font:750 var(--text-xs) var(--font-sans)}
  .hero-actions > :global(a){min-height:44px}
  .hero-actions .primary{color:var(--primary-text);background:linear-gradient(135deg,var(--primary-start),var(--primary-end))}
  .hero-alternatives{margin:16px 0 0;color:var(--muted);font-size:var(--text-xs)}.hero-alternatives a{display:inline-flex;align-items:center;min-height:24px;color:var(--accent);text-underline-offset:3px}
  .hero-alternatives + .hero-alternatives{margin-top:6px}
  .hero-preview{container:homepage-preview / inline-size;min-width:0}
  .jobs,.evidence,.learn{padding:72px 0;border-top:1px solid var(--border)}
  .section-intro{max-width:780px;margin-bottom:30px}.section-intro h2,.principles h2{margin:.3rem 0 .7rem;font:700 clamp(1.65rem,3.5vw,2.55rem) var(--mono);letter-spacing:-.045em}.section-intro>p:not(.eyebrow),.principles p{color:var(--muted);line-height:1.65}
  .evidence{display:grid;grid-template-columns:minmax(0,.82fr) minmax(0,1.18fr);gap:clamp(34px,7vw,82px);align-items:start}.evidence .section-intro{margin:0}.evidence-grid{display:grid}.evidence-grid article{display:grid;grid-template-columns:minmax(130px,.42fr) minmax(0,1fr);gap:24px;padding:18px 0;border-top:1px solid var(--border)}.evidence-grid article:last-child{border-bottom:1px solid var(--border)}.evidence-grid h3{margin:0;font:700 1rem var(--mono)}.evidence-grid p{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.65}
  .evidence-grid article>div{min-width:0}.evidence-guide{display:inline-flex;align-items:center;gap:5px;min-height:44px;margin-top:4px;color:var(--accent);font:700 var(--text-xs) var(--font-sans)}
  .principles{margin:35px 0;padding:clamp(24px,5vw,46px);box-shadow:none}.principles>div{max-width:780px}
  .all-resources{display:inline-flex;align-items:center;gap:6px;min-height:44px;margin-top:18px;color:var(--accent);font:700 var(--text-xs) var(--mono)}
  @media(max-width:980px){.hero{grid-template-columns:1fr}.hero-preview{max-width:760px}}
  @media(max-width:680px){.hero{padding-bottom:62px}.hero h1{font-size:clamp(2.25rem,10vw,2.7rem)}.evidence{grid-template-columns:1fr}.evidence-grid article{grid-template-columns:1fr;gap:7px}}
</style>
