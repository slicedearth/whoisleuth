<script lang="ts">
  import { CLAIM_WALKTHROUGH as example } from '#lib/generated/public-examples-index.ts';
  import CopyableCommand from './CopyableCommand.svelte';
  import InvestigationSketch from './InvestigationSketch.svelte';
  import { handlesLocalLink } from '#lib/link-activation.ts';

  let { showFile }: { showFile: () => void } = $props();
</script>

<section class="walkthrough" aria-labelledby="mail-claim">
  <header>
    <InvestigationSketch scene="records" />
    <div>
      <p class="eyebrow">One fictional Case · two ways to check it</p>
      <h2 id="mail-claim">Does the saved DNS answer list both mail servers?</h2>
    </div>
  </header>
  <p>Someone recorded two mail servers for <code>{example.domain}</code> in a Case.
    An MX record tells senders where to deliver mail. Check the saved answer from
    <time datetime={example.observedAt}>{example.observedAt.slice(0, 10)} UTC</time>, not today’s DNS.</p>
  <ul aria-label="Mail servers named in the Case">
    {#each example.hosts as host}<li><code>{host}</code></li>{/each}
  </ul>
  <details>
    <summary>Reveal the original MX answer</summary>
    <p>In <code>{example.original}</code>, the answer for <code>{example.domain}</code> at
      <time datetime={example.observedAt}>{example.observedAt.slice(0, 16).replace('T', ' ')} UTC</time> was:</p>
    <ol aria-label="Mail servers in the original">
      {#each example.records as record}
        <li><code>{record.exchange}</code> (priority {record.priority})</li>
      {/each}
    </ol>
    <p><strong>Both names match.</strong> The Case lists them alphabetically. The file puts the
      preferred server first (lower number). This claim checks the names, not their priorities.</p>
  </details>
  <p><a href="#example-claim-check-package" onclick={event => {
    if (handlesLocalLink(event)) { event.preventDefault(); showFile(); }
  }}>Open the example ZIP in the gallery</a>, then choose <strong>Download example</strong>.
    Keep the file zipped. Choose either route below.</p>
  <div class="routes">
    <article>
      <h3>In the console</h3>
      <ol>
        <li><a href="/dashboard?review=package">Open the package reviewer</a> after signing in.</li>
        <li>Under <strong>Review evidence package</strong>, choose <code>{example.file}</code>. Open the temporary Case review.</li>
        <li>Tick <strong>MX hosts</strong>, choose <code>{example.original}</code> and select <strong>Check claim</strong>.</li>
      </ol>
    </article>
    <article>
      <h3>In the terminal</h3>
      <p>From the download folder, run this offline command with the <a href="/cli">installed CLI</a>.</p>
      <CopyableCommand command={example.command} label="mail claim command" compact />
      <p>Enter <kbd>1</kbd> for the observation, then <kbd>1</kbd> for the original.
        Look for <samp>Claim check: Reproduced from this copy</samp>.</p>
    </article>
  </div>
  <details>
    <summary>What can I record in the Case?</summary>
    <p><strong>Reproduced from this copy.</strong> Both names match the saved answer. Record that the original supports the claim at that time. This does not test mail delivery.</p>
    <p>If the original is missing, request it. If it records a different answer for the same domain and time,
      keep both versions and flag the difference for review.</p>
  </details>
</section>

<style>
  .walkthrough{container:lesson/inline-size;margin-bottom:42px;overflow-wrap:anywhere}
  header{display:flex;gap:18px;align-items:center}
  header :global(svg){flex-shrink:0;max-width:19%}
  h2,h3,.eyebrow{margin:0}
  h2{margin-top:4px;font-size:clamp(1.2rem,3vw,1.65rem);line-height:1.25}
  h3{font:700 var(--type-card-size)/1.35 var(--font-heading)}
  p,ol{line-height:1.65}
  ul{list-style:none;padding:0;display:flex;flex-wrap:wrap;gap:8px}
  ul li{min-width:0;background:var(--panel-raised);padding:5px 10px;border-radius:var(--radius-sm)}
  details{border-block:1px solid var(--border)}
  summary{padding:12px 0;min-height:44px;font-weight:650}
  details p{margin:0 0 14px}
  .routes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin:18px 0}
  article{padding:var(--card-pad);min-width:0;background:var(--panel);border-radius:var(--radius-md);box-shadow:var(--elevation-1)}
  article :is(p,ol){margin:12px 0 0;font-size:var(--text-sm)}
  ol{padding-left:1.35em}ol li+li{margin-top:10px}
  article p:first-of-type{margin-bottom:10px}
  a{color:var(--interface-accent);text-decoration:underline;text-underline-offset:.2em}
  @container lesson (max-width:42rem){.routes{grid-template-columns:1fr}}
  @media print{article{break-inside:avoid;box-shadow:none;outline:1px solid var(--border)}}
</style>
