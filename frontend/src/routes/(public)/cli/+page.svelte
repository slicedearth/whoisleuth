<script lang="ts">
  import InvestigationSketch from '#lib/components/InvestigationSketch.svelte';
  import CopyableCommand from '#lib/components/CopyableCommand.svelte';
  import CopyButton from '#lib/components/CopyButton.svelte';
  import CommandTokens from '#lib/components/CommandTokens.svelte';
  import PublicReferenceDocument from '#lib/components/PublicReferenceDocument.svelte';
  import PublicSeo from '#lib/components/PublicSeo.svelte';
  import IntelligenceIcon from '#lib/components/IntelligenceIcon.svelte';
  import PublicTerminalDemo from '#lib/components/PublicTerminalDemo.svelte';
  import { PUBLIC_CLI_GUIDANCE } from '#lib/generated/public-cli-guidance.ts';
  import { PUBLIC_CLI_INDEX } from '#lib/generated/public-cli-index.ts';
  import { PUBLIC_EXAMPLES_INDEX } from '#lib/generated/public-examples-index.ts';
  import { publicExampleReadings } from '#lib/analysis/public-example-readings.ts';
  import { PUBLIC_EXAMPLE_LOADERS, type PublicExampleOutput } from '#lib/generated/public-examples.ts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import { loadDeferredModule } from '#lib/deferred-module.ts';
  import { PUBLIC_CLI_LOOKUP_SAMPLES } from '../../../../../packages/contracts/public-product.mts';
  import { WHOISLEUTH_SOURCE_REPOSITORY_URL } from '../../../../../packages/analysis/project-metadata.mts';
  import { onDestroy, onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { CLI_REFERENCE_FILTER_KEYS, resolveCommandReferenceHash } from '#lib/public-cli-sections.ts';
  const localMode = PUBLIC_CLI_GUIDANCE.operationModes.find(mode => mode.id === 'local-console');

  // Command details and searches used to live on this page; keep their earlier links working.
  function followMovedReference() {
    const { hash, search } = window.location;
    const params = new URLSearchParams(search);
    const legacyFilters = (!hash || hash === '#commands') && Object.values(CLI_REFERENCE_FILTER_KEYS).some(key => params.has(key));
    if (resolveCommandReferenceHash(hash) || legacyFilters) void goto(`/cli/commands${search}${hash}`, { replaceState: true });
  }
  onMount(() => {
    followMovedReference();
    window.addEventListener('hashchange', followMovedReference);
    return () => window.removeEventListener('hashchange', followMovedReference);
  });

  const pageSections = [
    { href: '#start', label: 'Install and run' },
    { href: '#first', label: 'Your first investigation' },
    { href: '#quick-tasks', label: 'Common workflows' },
    { href: '#tasks', label: 'Commands by task' },
    { href: '#task-examples', label: 'From browser to terminal' },
    { href: '#terminal', label: 'Terminal preview' },
    { href: '#browser-handoff', label: 'Browser handoff' },
    { href: '#commands', label: 'Command reference' },
    { href: '#behaviour', label: 'Requests, files and exit codes' },
    { href: '#trouble', label: 'Troubleshooting and verification' },
    { href: '#more', label: 'Further reading' },
    { href: '#choose-mode', label: 'Compare ways to run' },
    { href: '#capture-companion', label: 'Optional rendered capture' },
    { href: '#local-application', label: 'Optional filesystem console' },
  ] as const;

  const jobDefinitions = [
    {
      id: 'investigate',
      label: 'Investigate',
      description: 'Collect or review evidence for a known target.',
    },
    {
      id: 'respond',
      label: 'Respond',
      description: 'Maintain local case files and prepare reviewed handoffs.',
    },
    {
      id: 'assure',
      label: 'Assure',
      description: 'Compare retained evidence or inspect a repeatable recipe.',
    },
  ] as const;

  function commandId(command: string): string {
    return command.match(/^whoisleuth\s+([^\s]+)/u)?.[1] ?? '';
  }

  // The first things most visitors come to do, each with what goes in, what comes out and
  // whether anything leaves the device. Commands come from the generated CLI guidance.
  const workflow = (id: (typeof PUBLIC_CLI_GUIDANCE.commonWorkflows)[number]['id']) => {
    const found = PUBLIC_CLI_GUIDANCE.commonWorkflows.find((item) => item.id === id);
    if (!found) throw new Error(`The CLI guidance has no "${id}" workflow.`);
    return found.command;
  };
  const quickTasks = [
    { id: 'inspect', label: 'Inspect a saved file', input: 'A saved Lookup JSON file', output: 'A navigable terminal view', requests: 'No request', command: workflow('inspect'), samples: ['earlier'] },
    { id: 'compare', label: 'Compare observations', input: 'Two saved Lookup files', output: 'A JSON comparison report', requests: 'No request', command: workflow('compare'), samples: ['earlier', 'later'] },
    { id: 'plan', label: 'Plan a lookup', input: 'A domain name', output: 'The planned sources and limits as JSON', requests: 'No request; the plan does not collect', command: workflow('plan'), samples: [] },
  ] as const;
  const taskRoutes = [
    { href: '#start', label: 'Install or run once' },
    { href: '#task-group-investigate', label: 'Investigate a domain or saved file' },
    { href: '/cli/commands#command-timeline', label: 'Explain a date, registrar or nameserver across saved files' },
    { href: '#task-group-respond', label: 'Update a local Case file' },
    { href: '#task-group-assure', label: 'Compare evidence or inspect a recipe' },
    { href: '#browser-handoff', label: 'Move reviewed work to or from the browser' },
    { href: '#local-application', label: 'Run the console from a folder you choose' },
    { href: '#behaviour', label: 'Check request limits, files and exit codes' },
  ] as const;
  const walkthroughs = ([
    {
      id: 'lookup-preflight', title: 'Plan a Deep Lookup', guide: '/resources#tool-lookup',
      browser: 'In Lookup, choose a domain and review the Deep sources before collection.',
      input: 'Use the reserved example domain. Keep --plan to inspect the disclosures without collecting.',
    },
    {
      id: 'case-handoff', title: 'Review a public Case copy', guide: '/resources#tool-cases',
      browser: 'In Cases, preview a public copy and check each field for disclosure.',
      input: 'Start with a fictional Cases export named synthetic-cases.json. Only use --reviewed after checking it.',
    },
    {
      id: 'claim-check-package', title: 'Check a mail claim', guide: '/examples#mail-claim',
      browser: 'In the package reviewer, compare the Case’s MX hosts with the original Lookup.',
      input: 'Download the example ZIP. Keep it zipped. In the download folder, run the command and choose 1 at each prompt.',
    },
  ] as const).map(task => {
    const sample = PUBLIC_EXAMPLES_INDEX.examples.find(example => example.id === task.id);
    if (!sample) throw new Error(`Missing CLI walkthrough example: ${task.id}`);
    return { ...task, sample, reading: publicExampleReadings[task.id], command: commandId(sample.command) };
  });
  const sampleDownloads = new AbortController();
  let downloading = $state(false), sampleError = $state(''), sampleStatus = $state('');
  onDestroy(() => sampleDownloads.abort());

  async function downloadSample(when: keyof typeof PUBLIC_CLI_LOOKUP_SAMPLES) {
    if (downloading) return;
    downloading = true; sampleError = ''; sampleStatus = '';
    const { signal } = sampleDownloads;
    try {
      const sample = await loadDeferredModule<PublicExampleOutput>(PUBLIC_EXAMPLE_LOADERS[PUBLIC_CLI_LOOKUP_SAMPLES[when].id], { signal });
      if (signal.aborted) return;
      downloadLocalFile(new Blob([sample.content], { type: sample.mediaType }), sample.downloadName);
      sampleStatus = `${sample.downloadName} downloaded.`;
    } catch {
      if (!signal.aborted) sampleError = 'The sample could not be opened. Try again or open the Examples page.';
    } finally { if (!signal.aborted) downloading = false; }
  }

  const commonTaskGroups = jobDefinitions.map((job) => ({
    ...job,
    tasks: PUBLIC_CLI_GUIDANCE.commonWorkflows.filter((workflow) => {
      const metadata = PUBLIC_CLI_INDEX.commands.find((command) => command.id === commandId(workflow.command));
      return metadata?.group === job.id;
    }),
  }));
</script>

<PublicSeo
  title="WHOISleuth CLI commands | WHOISleuth"
  description="Install WHOISleuth CLI, start with common investigation tasks and browse the generated command reference."
  path="/cli"
/>

<PublicReferenceDocument
  currentHref="/cli"
  eyebrow="Command line"
  title="WHOISleuth CLI"
  summary={['Collect domain evidence and review saved investigations from your terminal.']}
  sections={pageSections}
>
<section class="cli-section" id="start" aria-labelledby="start-title">
  <div class="section-intro"><h2 id="start-title">Install and run</h2><p>Requires Node.js 24 or later and npm.</p></div>
  <div class="first-commands">
    <ol class="start-steps">
      <li><span aria-hidden="true">1</span><div><h3>Install once</h3>
        <CopyableCommand command={PUBLIC_CLI_GUIDANCE.install[0]} label="installation command" />
      </div></li>
      <li><span aria-hidden="true">2</span><div><h3>Open the launcher</h3>
        <CopyableCommand command={PUBLIC_CLI_GUIDANCE.launch} label="launcher command" />
        <p>Type to filter, then press Enter to choose a task. If you see help instead, use the commands below.</p>
      </div></li>
    </ol>
    <figure class="terminal-sample">
      <figcaption>Launcher preview</figcaption>
      <samp><b>WHOISleuth</b>   Type to filter<span>Lookup · confirm before collecting</span><strong>› 1  Fast Lookup</strong><span class="command">  2  Deep Lookup</span><span>Plan and discover · offline</span><span class="command">  3  Workflow plan</span><span class="command">  4  List commands</span><span>Review saved evidence · offline</span><span class="command">  5  Browse a saved Lookup</span><span class="command">  6  Compare two saved Lookups</span></samp>
      <small>First six options · q + Enter to exit</small>
    </figure>
  </div>
  <div class="run-once">
    <h3>Or try help without a global install</h3>
    <CopyableCommand command={PUBLIC_CLI_GUIDANCE.runOnce[0]} label="run-once help command" compact />
    <p>npm and npx may download the package. Showing help makes no Lookup requests.</p>
  </div>
</section>

<section class="cli-section" id="first" aria-labelledby="first-title">
  <div class="section-intro"><h2 id="first-title">Your first investigation</h2><p>Plan a Lookup without contacting any sources. No files needed.</p></div>
  <div class="worked-command"><strong>Run</strong>
  <CopyableCommand command={PUBLIC_CLI_GUIDANCE.firstPlan} label="lookup plan command" />
  <strong>Expected output · excerpt</strong>
  <samp class="first-result">Target: example.test
Type: domain
Mode: Fast
Network requests made: no</samp>
  <p><strong>Look for “Network requests made: no”.</strong> The plan also lists the sources and limits. Without <code>--plan</code>, a target starts collection.</p>
  <a href="/examples#example-lookup-preflight">Try this example · fictional Deep plan</a></div>
</section>

<section id="quick-tasks" class="cli-section quick-tasks" aria-labelledby="quick-tasks-title">
  <h2 id="quick-tasks-title">Common workflows</h2>
  <p class="quick-task-links">
    <a href="#start">Installation steps</a>
    <a href="#terminal">Try the terminal preview</a>
    <a href="/cli/commands">All commands</a>
  </p>
  <ul>
    {#each quickTasks as task (task.id)}
      <li>
        <header><InvestigationSketch scene={task.id === 'inspect' ? 'terminal' : task.id === 'compare' ? 'records' : 'connections'} /><h3>{task.label}</h3></header>
        <CopyButton manualText={CommandTokens} value={task.command} description={`Copy ${task.label} command`} />
        <dl><div><dt>In</dt><dd>{task.input}</dd></div><div><dt>Out</dt><dd>{task.output}</dd></div><div><dt>Requests</dt><dd>{task.requests}</dd></div></dl>
        {#if task.samples.length}
          <div class="sample-downloads" role="group" aria-label={`Fictional inputs for ${task.label}`}>
            <span>{task.samples.length === 1 ? 'Fictional sample:' : 'Fictional samples:'}</span>
            {#each task.samples as sample}
              {const label = $derived(sample === 'earlier' ? 'Earlier JSON' : 'Later JSON')}
              {const filename = $derived(PUBLIC_CLI_LOOKUP_SAMPLES[sample].filename)}
              <button class="btn small" type="button" aria-disabled={downloading} aria-label={`${label} — download ${filename} for ${task.label}`} onclick={() => void downloadSample(sample)}><IntelligenceIcon name="download" size={15} />{filename}</button>
            {/each}
          </div>
        {:else if task.id === 'plan'}
          <div class="sample-downloads">
            <span>Fictional output:</span>
            <a class="text-link" href="/examples#example-lookup-preflight">Read a fictional lookup plan</a>
          </div>
        {/if}
        <CopyableCommand command={task.command} compact showCopy={false} />
      </li>
    {/each}
  </ul>
  <p class="sr-only" role="status">{sampleStatus}</p>
  {#if sampleError}<p role="alert">{sampleError} <a href="/examples">Open examples</a></p>{/if}
  <nav class="task-routes" aria-labelledby="task-routes-title">
    <h3 id="task-routes-title">Other tasks</h3>
    <ul>{#each taskRoutes as route (route.href)}<li><a href={route.href}>{route.label}</a></li>{/each}</ul>
  </nav>
</section>

<section class="cli-section" id="tasks" aria-labelledby="tasks-title">
  <div class="section-intro"><p class="eyebrow">Common tasks</p><h2 id="tasks-title">Commands by task</h2><p>Examples use reserved domains or local files chosen by the user.</p></div>
  <div class="task-groups">
    {#each commonTaskGroups as group}
      <details class="compact-disclosure">
        <summary><h3 id={`task-group-${group.id}`}>{group.label}</h3><span>{group.description}</span></summary>
        <ul>{#each group.tasks as task}<li><strong>{task.label}</strong><CopyableCommand command={task.command} label={`${task.label} command`} compact /></li>{/each}</ul>
        {#if group.id === 'respond'}<p><a href={`${WHOISLEUTH_SOURCE_REPOSITORY_URL}/blob/main/docs/cli.md#local-case-files`}>Case file inputs and examples</a></p>{/if}
      </details>
    {/each}
  </div>
</section>

<section class="cli-section" id="task-examples" aria-labelledby="task-examples-title">
  <div class="section-intro">
    <h2 id="task-examples-title">From browser to terminal</h2>
    <p>Follow a task through both tools. The commands shown here run offline. Opening an example uses fictional data and runs no command.</p>
  </div>
  {#each walkthroughs as task}
    <details class="walkthrough compact-disclosure">
      <summary>{task.title}</summary>
      <dl>
        <div><dt>Browser</dt><dd>{task.browser} <a href={task.guide}>Read the browser steps</a></dd></div>
        <div><dt>Terminal</dt><dd>{task.input}
          <CopyableCommand command={task.sample.command} label={`${task.title} walkthrough command`} compact />
          <a href={`/cli/commands#command-${task.command}`}>{task.command} reference</a>
        </dd></div>
        <div><dt>Output</dt><dd><samp>{task.reading.cue}</samp> {task.reading.meaning}
          <a href={`/examples#example-${task.id}`}>See {task.sample.title}</a>
        </dd></div>
        <div><dt>Next step</dt><dd>{task.reading.next}</dd></div>
      </dl>
    </details>
  {/each}
</section>

<section class="cli-section" id="terminal" aria-labelledby="terminal-title">
  <div class="section-intro"><h2 id="terminal-title">Terminal preview</h2><p>Open saved Lookups and compare observations offline. Run <code>whoisleuth</code> without arguments for the interactive launcher, or use the commands below.</p></div>
  <PublicTerminalDemo />
</section>

<section class="cli-section browser-handoff" id="browser-handoff" aria-labelledby="browser-handoff-title">
  <div class="section-intro"><p class="eyebrow">Interoperability</p><h2 id="browser-handoff-title">Browser handoff</h2><p>Use existing versioned exports, check them locally, and preview browser imports before applying records.</p></div>
  <div class="handoff-recipes">
    {#each PUBLIC_CLI_GUIDANCE.interchangeRecipes as recipe}
      <details class="compact-disclosure">
        <summary><h3>{recipe.label}</h3></summary>
        <div class="recipe-commands">{#each recipe.commands as command,step}<CopyableCommand {command} label={recipe.commands.length > 1 ? `${recipe.label} step ${step + 1} of ${recipe.commands.length} command` : `${recipe.label} command`} compact />{/each}</div>
        <p>{recipe.result}</p>
      </details>
    {/each}
  </div>
  <p class="handoff-boundary">These checks do not upload, submit or publish an artefact. Browser import remains a separate reviewed action.</p>
</section>

<section class="cli-section" id="commands" aria-labelledby="commands-title">
  <div class="section-intro"><h2 id="commands-title">Command reference</h2><p>Search all {PUBLIC_CLI_INDEX.commands.length} commands by task, network mode and output, then open one for its options, request boundary and examples.</p></div>
  <a class="primary" href="/cli/commands">Browse the command reference <IntelligenceIcon name="arrow-right" size={16} /></a>
</section>

<section class="cli-section" id="behaviour" aria-labelledby="behaviour-title">
  <div class="section-intro"><p class="eyebrow">CLI behaviour</p><h2 id="behaviour-title">Requests, files and exit codes</h2><p>Each command declares whether it is offline or networked and which output formats it supports.</p></div>
  <div class="boundary-list">{#each PUBLIC_CLI_GUIDANCE.boundaries as boundary}<p>{boundary}</p>{/each}</div>

  <section class="exit-codes" aria-labelledby="exit-codes-title">
    <h3 id="exit-codes-title">Exit codes</h3>
    <table><tbody>{#each PUBLIC_CLI_GUIDANCE.exitCodes as item}<tr><th scope="row">{item.code}</th><td>{item.meaning}</td></tr>{/each}</tbody></table>
    <p><code>--strict-exit</code> and <code>--fail-on</code> are available only on commands that declare them.</p>
  </section>

  <div class="additional-behaviour independent-grid">
    <details class="compact-disclosure"><summary>Configuration profiles</summary><ul>{#each PUBLIC_CLI_GUIDANCE.configuration as item}<li>{item}</li>{/each}</ul></details>
    <details class="compact-disclosure"><summary>Browser and evidence handoffs</summary><ul>{#each PUBLIC_CLI_GUIDANCE.handoffs as item}<li>{item}</li>{/each}</ul></details>
  </div>
</section>

<section class="cli-section" id="trouble" aria-labelledby="trouble-title">
  <div class="section-intro"><h2 id="trouble-title">Troubleshooting and verification</h2>
    <p>Command not found? Reopen the terminal and check <code>node --version</code> and <code>npm --version</code>. For an installed CLI, check the runtime offline:</p>
  </div>
  <CopyableCommand command={PUBLIC_CLI_GUIDANCE.install[1]} label="runtime check command" compact />
  <p>On Windows, use <code>npm.cmd</code>, <code>npx.cmd</code> or <code>whoisleuth.cmd</code> if PowerShell blocks a launcher. Save UTF-8 files with <code>--output</code> where supported, not PowerShell redirection.</p>
  <div class="start-notes independent-grid">
    <p>Use <code>whoisleuth &lt;command&gt; --help</code> for the exact options installed on your machine.</p>
    <details class="update-instructions compact-disclosure"><summary>Update an installed package</summary><div>{#each PUBLIC_CLI_GUIDANCE.update as command,step}<CopyableCommand {command} label={PUBLIC_CLI_GUIDANCE.update.length > 1 ? `update step ${step + 1} of ${PUBLIC_CLI_GUIDANCE.update.length} command` : 'update command'} compact />{/each}</div></details>
  </div>

  <aside class="package-verification">
    <div><h3>Verify the release you intended to install</h3><p>Application {__WHOISLEUTH_VERSION__} · Node.js 24 or later. {PUBLIC_CLI_GUIDANCE.verification[0]}</p></div>
    <nav aria-label="Release evidence">
      <a href={`${WHOISLEUTH_SOURCE_REPOSITORY_URL}/releases`} target="_blank" rel="noopener">Reviewed releases<span class="sr-only"> (opens in a new tab)</span></a>
      <a href="https://www.npmjs.com/package/@slicedearth/whoisleuth-cli" target="_blank" rel="noopener">npm integrity and provenance<span class="sr-only"> (opens in a new tab)</span></a>
      <a href="https://api.github.com/repos/slicedearth/whoisleuth/dependency-graph/sbom" target="_blank" rel="noopener">Repository SBOM<span class="sr-only"> (opens in a new tab)</span></a>
      <a href={`${WHOISLEUTH_SOURCE_REPOSITORY_URL}/blob/main/packages/cli/README.md`} target="_blank" rel="noopener">Package guide<span class="sr-only"> (opens in a new tab)</span></a>
    </nav>
  </aside>
</section>

<section class="cli-section" id="more" aria-labelledby="more-title">
  <div class="section-intro"><p class="eyebrow">More documentation</p><h2 id="more-title">Further reading</h2></div>
  <nav class="more-links" aria-label="CLI documentation links">
    <a href="/examples#mail-claim"><strong>Check a Case claim</strong><span>Try one fictional evidence ZIP in the terminal and console.</span></a>
    <a href="/examples"><strong>Example output</strong><span>Inspect fictional command and export output.</span></a>
    <a href="/methodology"><strong>Evidence methodology</strong><span>Review provenance and interpretation rules.</span></a>
    <a href="/request-policy"><strong>Request policy</strong><span>Understand network and automation boundaries.</span></a>
    <a href="/privacy"><strong>Privacy</strong><span>See recipients, storage, export and deletion behaviour.</span></a>
  </nav>

</section>

<section class="cli-section" id="choose-mode" aria-labelledby="choose-mode-title">
  <div class="section-intro"><h2 id="choose-mode-title">Compare ways to run</h2><p>Choose where you work and where requests originate. Opening this guide does not install anything or start collection.</p></div>
  <div class="operation-modes">
    {#each PUBLIC_CLI_GUIDANCE.operationModes as mode}
      <article aria-labelledby={`mode-${mode.id}`}>
        <header><p class="availability">{mode.availability}</p><h3 id={`mode-${mode.id}`}>{mode.title}</h3><p>{mode.task}</p></header>
        <details class="compact-disclosure"><summary>Needs, requests and saved work<span class="sr-only"> for {mode.title}</span></summary>
        <dl>
          <dt>What you need</dt><dd>{#if mode.nodeRequirement}Node.js <code>{mode.nodeRequirement}</code>.{' '}{/if}{mode.prerequisites}</dd>
          <dt>Where requests run</dt><dd>{mode.requests}</dd>
          <dt>Where work is saved</dt><dd>{mode.storage}</dd>
          <dt>Working offline</dt><dd>{mode.offline}</dd>
        </dl>
        </details>
        <a class="reference-link" href={mode.href}>{mode.linkLabel} <IntelligenceIcon name="arrow-right" size={16} /></a>
      </article>
    {/each}
  </div>
  <p>These are distribution channels, not a claim that this page’s application revision has been published to each one. Check the intended release or local candidate report before installing; the two optional archives have their own package versions.</p>
</section>

<section class="cli-section" id="capture-companion" aria-labelledby="capture-companion-title">
  <div class="section-intro"><h2 id="capture-companion-title">Optional rendered capture</h2><p>A separate local companion captures an explicitly authorised page or compares two captures offline. It is not included in the main CLI or hosted application.</p></div>
  <p>Install it from a verified local archive, then install its browser explicitly. Cases can prepare a command for a retained Incident URL and import reviewed manifest metadata. Screenshots remain local files.</p>
  <a class="btn" href={`${WHOISLEUTH_SOURCE_REPOSITORY_URL}/blob/main/packages/web-capture/README.md`}>Capture installation, output and limits</a>
</section>

<section class="cli-section" id="local-application" aria-labelledby="local-application-title">
  <div class="section-intro"><h2 id="local-application-title">Optional filesystem console</h2><p>The separate local application serves the console on your machine and saves records, drafts and original files in a folder you choose. It requires Node.js <code>{localMode?.nodeRequirement ?? 'as declared by the package'}</code> and a verified local package archive.</p></div>
  <CopyableCommand command={PUBLIC_CLI_GUIDANCE.localArchive.initialize} label="new offline local workspace command" />
  <details class="compact-disclosure"><summary>Verify and install a local archive</summary>
    <ul>{#each PUBLIC_CLI_GUIDANCE.localArchive.verification as item}<li>{item}</li>{/each}</ul>
    <CopyableCommand command={PUBLIC_CLI_GUIDANCE.localArchive.install} label="offline reviewed local archive installation command" />
  </details>
  <details class="compact-disclosure"><summary>Upgrade without replacing saved work</summary>
    <ol>{#each PUBLIC_CLI_GUIDANCE.localArchive.upgrade as item}<li>{item}</li>{/each}</ol>
    <CopyableCommand command={PUBLIC_CLI_GUIDANCE.localArchive.checkContents} label="check a stopped filesystem workspace command" />
    <CopyableCommand command={PUBLIC_CLI_GUIDANCE.localArchive.reopen} label="reopen an existing offline filesystem workspace command" />
  </details>
  <p>Open the private launch link printed in the terminal. Omit <code>--init</code> when reopening the folder. The workspace is plaintext at rest; use operating-system protection and encrypted portable backups. Browser preferences remain browser-local.</p>
  <p>It listens only on loopback. Starting it makes no collection request; omitting <code>--offline</code> enables the existing explicit collection actions from your machine.</p>
  <a class="btn" href={`${WHOISLEUTH_SOURCE_REPOSITORY_URL}/blob/main/packages/local-application/README.md`}>Local installation, backup and recovery</a>
</section>
</PublicReferenceDocument>

<style>
  .quick-tasks{container-type:inline-size}
  .quick-tasks ul{display:grid;grid-template-columns:minmax(0,1fr);gap:20px;margin:0;padding:0;list-style:none}
  .quick-tasks li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;min-width:0;padding:12px 0 0;border-top:1px solid var(--border)}
  .quick-tasks li header > :global(svg){width:clamp(3.25rem,5vw,4.5rem);flex:none}
  .quick-tasks h3{margin:0 auto 0 0;font:680 var(--text-md)/1.35 var(--font-sans)}
  .quick-tasks li header{display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px;align-items:center;min-width:0}
  .quick-tasks li>:global(.copy-control){align-self:center;justify-self:end}
  .quick-tasks li>:global(.copy-control button){min-height:44px}
  .quick-tasks li:has(:global(.copy-fallback))>:global(.copyable-command){display:none}
  .quick-tasks li>:global(.copy-control:has(.copy-fallback)),.quick-tasks dl,.sample-downloads,.quick-tasks li>:global(.copyable-command){grid-column:1/-1}
  .quick-tasks p,.quick-tasks dl{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .quick-tasks dl{display:grid;gap:6px;padding-block:4px}.quick-tasks dl div{display:flex;gap:6px;min-width:0}
  .quick-tasks dt{flex:none;min-width:5rem;color:var(--text);font-weight:650}.quick-tasks dd{margin:0;min-width:0;overflow-wrap:anywhere}
  .sample-downloads{display:flex;align-items:center;flex-wrap:wrap;gap:.35rem;font-size:var(--text-xs);color:var(--muted)}
  .sample-downloads .text-link{display:inline-flex;align-items:center;min-height:44px}
  .sample-downloads button{min-height:44px;gap:4px;padding-inline:6px;font:600 var(--text-xs)/1.4 var(--mono)}
  .sample-downloads:has(button + button) span{flex-basis:100%}
  @container (min-width:45rem){
    .quick-tasks ul{grid-template-columns:repeat(3,minmax(0,1fr))}
    .quick-tasks li{grid-row:span 4;grid-template-rows:subgrid}
    .quick-tasks li header > :global(svg){width:clamp(2.5rem,5cqi,4rem)}
    .quick-tasks li>:global(.copyable-command){grid-row:4}
    .quick-tasks li:has(:global(.copy-fallback)) header{grid-column:1/-1}
    .quick-tasks li>:global(.copy-control:has(.copy-fallback)){grid-row:4;grid-column:1/-1;background:var(--bg);border:1px solid var(--border);border-radius:var(--radius-sm)}
    .quick-tasks dl,.sample-downloads{align-content:start}
    .sample-downloads span{flex-basis:100%}
  }
  .quick-tasks .quick-task-links{display:flex;align-items:center;flex-wrap:wrap;gap:0 16px;margin-bottom:10px}
  .quick-task-links a{display:inline-flex;text-decoration:underline;text-underline-offset:.2em;align-items:center;min-height:44px;font-weight:650}
  .cli-section{padding:36px 0;border-top:1px solid var(--border);scroll-margin-top:74px}.cli-section:first-child{padding-top:0;border-top:none}.section-intro{max-width:790px;margin-bottom:24px}.section-intro h2{margin:.3rem 0 .65rem}.section-intro>p:not(.eyebrow){margin:0;color:var(--muted);line-height:1.65}
  .start-steps{display:grid;gap:0;margin:0;padding:0;list-style:none}.start-steps>li{display:grid;grid-template-columns:34px minmax(0,1fr);gap:14px;padding:18px 0;border-top:1px solid var(--border)}.start-steps>li:last-child{border-bottom:1px solid var(--border)}
  .start-steps>li>span{display:flex;flex-direction:column;gap:12px;align-items:center;color:var(--interface-accent);font:550 clamp(1.2rem,2.4vw,1.65rem)/1 var(--font-heading);font-variant-numeric:tabular-nums}
  .start-steps>li:not(:last-child)>span::after{content:'';flex:1;min-height:1.5rem;border-inline-start:1px solid var(--border-strong)}
  .start-steps h3{margin:2px 0 12px;font:680 var(--text-md)/1.4 var(--font-sans)}.start-steps p{margin:0 0 13px;color:var(--muted);font-size:var(--text-sm);line-height:1.55}.start-steps :global(.copyable-command)+:global(.copyable-command){margin-top:7px}.update-instructions{margin-top:14px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}.update-instructions summary{padding:14px 16px;font:700 var(--text-xs) var(--mono)}.update-instructions>div{display:grid;gap:7px;padding:0 14px 14px}
  .start-notes{grid-template-columns:minmax(0,1fr) minmax(260px,.6fr);gap:10px;margin-top:14px}.start-notes>p{margin:0;padding:14px 16px;border-left:3px solid var(--interface-accent);background:var(--panel);color:var(--muted);font-size:var(--text-xs);line-height:1.55}.start-notes>p code{color:var(--accent)}.update-instructions{margin:0}
  .task-groups,.handoff-recipes{display:grid;gap:8px}
  .task-groups>details>:not(summary),.handoff-recipes>details>:not(summary){margin-inline:12px}
  .task-groups summary h3,.handoff-recipes summary h3{display:inline;margin:0;font:650 var(--text-md)/1.4 var(--font-sans)}
  .task-groups summary span{display:block;margin:2px 0 0 1.1rem;color:var(--muted);font-size:var(--text-sm);font-weight:400;line-height:1.5}
  .task-groups ul{display:grid;gap:16px;margin-block:4px 18px;padding:0;list-style:none}
  .task-groups li{display:grid;gap:6px;min-width:0}
  .task-groups li strong{font:650 var(--text-sm)/1.4 var(--font-sans)}
  .task-routes{margin-top:24px;padding-top:16px;border-top:1px solid var(--border)}
  .task-routes ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr));gap:0 28px;margin:4px 0 0;padding:0;list-style:none}
  .quick-tasks .task-routes li{display:block;padding:0;border:0}
  .task-routes a{display:flex;align-items:center;min-height:44px;font-size:var(--text-sm);text-decoration:underline;text-underline-offset:.2em}
  .walkthrough{border-top:1px solid var(--border)}
  .walkthrough summary{padding-block:15px;font-weight:650}
  .walkthrough dl{display:grid;gap:18px;margin:0 0 24px;font-size:var(--text-sm)}
  .walkthrough dl div{display:grid;grid-template-columns:7rem minmax(0,1fr);gap:4px 16px}
  .walkthrough dd{margin:0;min-width:0;max-width:65ch;overflow-wrap:anywhere}
  .walkthrough dt{color:var(--muted);font-weight:600}
  .walkthrough :global(.copyable-command){margin:8px 0}
  .walkthrough samp{display:block;margin:8px 0;font-family:var(--mono);white-space:pre-wrap}
  @media(max-width:640px){.walkthrough dl div{grid-template-columns:minmax(0,1fr)}}
  .recipe-commands{display:grid;gap:6px;margin-block:4px 0}
  .handoff-recipes p{margin-block:13px 18px;color:var(--muted);font-size:var(--type-supporting-size);line-height:1.55}
  .handoff-boundary{margin:13px 0 0;padding:12px 14px;border-left:3px solid var(--interface-accent);background:var(--panel);color:var(--muted);font-size:var(--type-supporting-size);line-height:1.5}
  .operation-modes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px 32px}
  .operation-modes article{min-width:0;padding:18px 0;border-top:1px solid var(--border)}
  .operation-modes h3{margin:6px 0 10px;font:700 var(--text-lg)/1.35 var(--font-sans)}
  .operation-modes p,.operation-modes dd{margin:0;line-height:1.6;overflow-wrap:anywhere}
  .operation-modes .availability{font-size:var(--text-xs);color:var(--muted)}
  .operation-modes dl{margin:0 12px 18px}
  .operation-modes details{margin-block:14px}
  .operation-modes dt{margin-top:14px;font-weight:700;font-size:var(--text-sm)}
  .operation-modes dd{margin-top:4px;color:var(--muted);font-size:var(--text-sm)}
  #choose-mode>p{max-width:85ch;line-height:1.6;color:var(--muted);font-size:var(--text-sm)}
  .boundary-list p{margin:0;padding:14px 0;border-bottom:1px solid var(--border);color:var(--muted);font-size:var(--text-sm);line-height:1.55}
  .exit-codes{margin-top:34px}
  .exit-codes h3{margin:0 0 12px;font:700 var(--text-md) var(--font-heading)}
  .exit-codes table{width:100%;border:1px solid var(--border);border-spacing:0;border-radius:var(--radius-sm);overflow:hidden}
  .exit-codes tr:first-child>*{border-top:0}
  .exit-codes th,.exit-codes td{padding:11px 13px;border-top:1px solid var(--border);text-align:left}
  .exit-codes th{width:64px;color:var(--interface-accent);background:var(--panel-raised);font:750 var(--text-sm) var(--mono)}
  .exit-codes td{color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .exit-codes>p{margin:11px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .additional-behaviour{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:28px}
  .additional-behaviour details{border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
  .additional-behaviour summary{padding:14px;font:700 var(--text-xs) var(--font-heading)}
  .additional-behaviour ul{margin:0;padding:0 18px 16px 34px}
  .additional-behaviour li{color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .additional-behaviour li+li{margin-top:7px}
  .more-links{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 28px}
  .more-links a{display:grid;gap:6px;padding:16px 0;border-bottom:1px solid var(--border)}
  .more-links a:hover,.more-links a:focus-visible{border-color:var(--accent);background:rgb(var(--accent-rgb) / .06)}
  .more-links strong{color:var(--accent);font:700 var(--text-sm) var(--font-heading)}
  .more-links span{color:var(--muted);font-size:var(--text-xs);line-height:1.45}
  .package-verification{display:flex;align-items:center;justify-content:space-between;gap:24px;margin-top:20px;padding:20px;border-left:3px solid var(--interface-accent);background:var(--panel)}
  .package-verification h3{margin:0;font:700 var(--text-sm) var(--font-heading)}
  .package-verification p{max-width:65ch;margin:7px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .package-verification nav{display:flex;flex:0 0 auto;align-items:flex-end;flex-direction:column;gap:6px}
  .package-verification a{color:var(--accent);font:700 var(--text-xs) var(--font-heading)}
  .package-verification nav a{display:inline-flex;align-items:center;min-height:32px;padding:4px 2px}
  @media(max-width:900px){.start-notes{grid-template-columns:1fr}.operation-modes{grid-template-columns:1fr}}
  @media(max-width:720px){.cli-section{padding:30px 0;scroll-margin-top:20px}.additional-behaviour,.more-links{grid-template-columns:1fr}.package-verification{align-items:flex-start;flex-direction:column;gap:12px}}
  @media(max-width:440px){#start .section-intro{margin-bottom:16px}.start-steps>li{grid-template-columns:28px minmax(0,1fr);gap:10px;padding:14px 0}.exit-codes th{width:48px}.exit-codes th,.exit-codes td{padding:10px}}
  .first-commands{display:grid;grid-template-columns:minmax(0,1fr) minmax(16rem, .7fr);align-items:start;gap:16px 28px}
  .first-commands li>div{min-width:0}
  .first-commands .start-steps li:last-child{border-bottom:0}
  .first-commands .start-steps p,.run-once p{margin:10px 0 0;color:var(--muted);font-size:.88rem;line-height:1.5}
  #start .section-intro{margin-bottom:12px}
  .terminal-sample,.first-result{padding:16px 18px;margin:0;background:var(--panel);min-width:0;border:1px solid var(--border);border-radius:var(--radius-md)}
  .terminal-sample samp,.first-result{display:block;white-space:pre-wrap;font:500 .84rem/1.65 var(--mono);overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
  .terminal-sample figcaption{color:var(--muted);font-size:.8rem;margin-bottom:12px}
  .terminal-sample span,.terminal-sample small{color:var(--muted)}
  .terminal-sample small{display:block;margin-top:8px;font-size:.78rem}
  .terminal-sample b{color:var(--accent2)}
  .terminal-sample samp :is(span,strong){display:block}
  .terminal-sample samp .command{color:var(--text)}
  .terminal-sample samp span:not(.command){margin-top:8px}
  .terminal-sample strong{color:var(--interface-accent)}
  .run-once{margin-top:20px;padding-top:16px;border-top:1px solid var(--border)}
  .run-once h3{margin:0 0 10px}
  .first-result{margin-top:8px;background:transparent;border-radius:0;border:0;border-left:3px solid var(--accent2)}
  @media(max-width:1130px){.first-commands{grid-template-columns:minmax(0,1fr);gap:4px}}
  @media(max-width:600px){
    .first-commands .start-steps>li{grid-template-columns:minmax(0,1fr);gap:0}
    .first-commands .start-steps>li>span{display:none}
    .first-commands .start-steps{counter-reset:command}
    .first-commands h3:before{counter-increment:command;content:counter(command) ". ";color:var(--interface-accent)}
    .cli-section{padding-block:24px}
    .terminal-sample{padding:12px}
  }
  .worked-command{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;border-inline-start:3px solid var(--interface-accent);padding:4px 0 4px 14px}
  .worked-command>strong{font:620 var(--text-sm)/1.5 var(--font-sans);color:var(--muted)}
  .worked-command .first-result{margin:0}
  @media(min-width:1180px){
    .worked-command{display:grid;align-items:start;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px 28px}
    .worked-command>strong:nth-of-type(2){grid-column:2;grid-row:1}
    .worked-command .first-result{grid-column:2;grid-row:2;margin:0}
  }
</style>
