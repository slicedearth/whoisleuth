<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { afterNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import DisclosureToggleIcon from './DisclosureToggleIcon.svelte';
  import CopyableCommand from '#lib/components/CopyableCommand.svelte';
  import CommandTokens from './CommandTokens.svelte';
  import DeferredSurface from './DeferredSurface.svelte';
  import PublicExampleGallery from './PublicExampleGallery.svelte';
  import { findCommands, matchedCommandTasks, suggestCommand } from '#lib/command-search.ts';
  import { PUBLIC_CLI_INDEX } from '#lib/generated/public-cli-index.ts';
  import { PUBLIC_EXAMPLES_INDEX } from '#lib/generated/public-examples-index.ts';
  import { CLI_REFERENCE_FILTER_KEYS, CLI_REFERENCE_NETWORK_LABELS, commandReferenceSections, resolveCommandReferenceHash } from '#lib/public-cli-sections.ts';
  import { revealDocumentationTarget } from '#lib/documentation-anchors.ts';
  import { preloadOnIdle } from '#lib/idle-preload.ts';
  import { handlesLocalLink } from '#lib/link-activation.ts';
  import {
    DEFERRED_MODULE_RECOVERY_DETAIL,
    loadDeferredModule,
    reloadDeferredModulePage,
  } from '#lib/deferred-module.ts';

  type FullCatalogue = typeof import('#lib/generated/public-cli-catalogue.ts')['PUBLIC_CLI_CATALOGUE'];
  type CommandDetail = FullCatalogue['commands'][number];

  let query = $state('');
  let group = $state('all');
  let mode = $state('all');
  let commonOnly = $state(false);
  let exampleInput = $state('');
  let exampleOutput = $state('');
  const exampleInputs = [...new Set(PUBLIC_CLI_INDEX.examples.map(example => example.input))].sort();
  const exampleOutputs = [...new Set(PUBLIC_CLI_INDEX.examples.map(example => example.output))].sort();
  let expandedId = $state('');
  let loadingId = $state('');
  let loadError = $state('');
  let catalogue = $state<FullCatalogue | null>(null);
  let cataloguePromise: Promise<FullCatalogue> | null = null;
  let loadGeneration = 0;
  let locationGeneration = 0;
  let changingCommand = false;
  let navigationError = $state('');
  let active = true;
  let commandIndex = $state<HTMLElement>();
  let urlSyncReady = $state(false);
  let clientReady = $state(false);
  let builderOpen = $state(false);
  $effect(() => { expandedId; builderOpen = false; });
  const moduleController = new AbortController();
  const runnableWorkflows = PUBLIC_CLI_INDEX.workflows.filter((recipe) => recipe.runnableByWorkflowRun);
  const planningWorkflows = PUBLIC_CLI_INDEX.workflows.filter((recipe) => !recipe.runnableByWorkflowRun);

  let filtersOpen = $state(false);
  const filterCount = $derived([group !== 'all', mode !== 'all', commonOnly, exampleInput, exampleOutput].filter(Boolean).length);
  const filtered = $derived.by(() => {
    const orderedCommands = findCommands(query).sort((a, b) => Number(b.common) - Number(a.common));
    return orderedCommands.filter((command) => (
      (group === 'all' || command.group === group)
      && (mode === 'all' || (mode === 'network' ? command.networkEffect !== 'offline' : command.networkEffect === mode))
      && (!commonOnly || command.common)
      && (!(exampleInput || exampleOutput) || PUBLIC_CLI_INDEX.examples.some(example => example.command === command.id
        && (!exampleInput || example.input === exampleInput) && (!exampleOutput || example.output === exampleOutput)))
    ));
  });

  const correction = $derived(filtered.length ? null : suggestCommand(query));

  function detailFor(id: string): CommandDetail | null {
    return catalogue?.commands.find((command) => command.id === id) ?? null;
  }

  async function ensureCatalogue(): Promise<FullCatalogue> {
    if (catalogue) return catalogue;
    cataloguePromise ??= loadDeferredModule(
      () => import('#lib/generated/public-cli-catalogue.ts'),
      { signal: moduleController.signal },
    )
      .then((module) => module.PUBLIC_CLI_CATALOGUE)
      .catch((error) => {
        cataloguePromise = null;
        throw error;
      });
    catalogue = await cataloguePromise;
    return catalogue;
  }

  function preloadCatalogue() {
    if (loadError) return;
    void ensureCatalogue().catch(() => undefined);
  }

  function currentSelection(request: number): boolean {
    return active && request === loadGeneration;
  }

  function clearCommandSelection(): number {
    loadGeneration += 1;
    expandedId = '';
    loadingId = '';
    return loadGeneration;
  }

  async function openCommand(id: string, request: number) {
    if (expandedId === id || loadError) return;
    loadError = '';
    loadingId = id;
    try {
      await ensureCatalogue();
      if (!currentSelection(request)) return;
      expandedId = id;
    } catch {
      if (!currentSelection(request)) return;
      loadError = 'Command details are unavailable.';
    } finally {
      if (currentSelection(request)) loadingId = '';
    }
  }

  async function revealCommand(id: string, anchor = `command-${id}`): Promise<void> {
    const request = ++loadGeneration;
    if (!filtered.some((command) => command.id === id)) {
      resetFilters();
      await tick();
    }
    if (!currentSelection(request)) return;
    await openCommand(id, request);
    if (!currentSelection(request) || expandedId !== id) return;
    await tick();
    requestAnimationFrame(() => {
      if (!currentSelection(request)) return;
      const target = document.getElementById(anchor);
      if (target) revealDocumentationTarget(target);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'start' });
      requestAnimationFrame(() => {
        if (!currentSelection(request) || !target?.isConnected) return;
        // A side index never covers the article. Only compensate for an overlapping toolbar.
        const bar = document.querySelector('.filters')?.getBoundingClientRect();
        const filterBottom = bar && bar.right > target.getBoundingClientRect().left ? bar.bottom : 0;
        const targetTop = target.getBoundingClientRect().top;
        if (targetTop < filterBottom + 12) window.scrollBy(0, targetTop - filterBottom - 12);
      });
    });
  }

  async function selectCommandLocation(id: string): Promise<void> {
    const intent = ++locationGeneration;
    ++loadGeneration;
    changingCommand = true;
    navigationError = '';
    try {
      await goto(`#command-${id}`, { shallow: true, reset: false, state: page.state });
      if (!active || intent !== locationGeneration) return;
      await revealCommand(id);
    } catch {
      if (active && intent === locationGeneration) navigationError = 'The command link could not be opened. Try again.';
    } finally {
      if (intent === locationGeneration) {
        changingCommand = false;
        if (active) syncFiltersToLocation();
      }
    }
  }

  function navigateToCommand(event: MouseEvent, id: string): void {
    if (event.currentTarget instanceof HTMLAnchorElement && !handlesLocalLink(event)) return;
    event.preventDefault();
    if (!loadError) void selectCommandLocation(id);
  }

  function selectCommand(event: Event): void {
    const id = (event.currentTarget as HTMLSelectElement).value;
    if (!id) return;
    void selectCommandLocation(id);
  }

  async function returnToResults(event: MouseEvent): Promise<void> {
    if (!handlesLocalLink(event)) return;
    event.preventDefault();
    const returnId = expandedId;
    const intent = ++locationGeneration;
    ++loadGeneration;
    changingCommand = true;
    navigationError = '';
    try {
      await goto('#commands', { shallow: true, reset: false, state: page.state });
    } catch {
      if (active && intent === locationGeneration) navigationError = 'The command list link could not be opened. Try again.';
      return;
    } finally {
      if (intent === locationGeneration) changingCommand = false;
    }
    if (!active || intent !== locationGeneration) return;
    const request = clearCommandSelection();
    syncFiltersToLocation();
    await tick();
    requestAnimationFrame(() => {
      if (!currentSelection(request)) return;
      const target = document.querySelector<HTMLAnchorElement>(`article[data-command="${CSS.escape(returnId)}"] .command-open`);
      const control = target ?? document.querySelector<HTMLInputElement>('.filters input[type=search]');
      control?.focus();
      control?.scrollIntoView({ block: 'center' });
    });
  }

  function labelToken(value: string): string {
    const label = value.replaceAll('_', ' ');
    return `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
  }

  function inputCardinality(input: CommandDetail['inputs'][number]): string {
    if (input.minimum === input.maximum) return input.minimum === 1 ? 'Required' : `${input.minimum} required`;
    if (input.minimum === 0 && input.maximum === 1) return 'Optional';
    return `${input.minimum}–${input.maximum}`;
  }

  function exitBehaviour(detail: CommandDetail): string {
    const canReportPartial = detail.failurePolicySupport || (detail.capability.outcomes as readonly string[]).includes('partial');
    return canReportPartial
      ? '0 reports command completion. Invalid invocation uses 2, an operational failure uses 3, and a declared partial or failure-policy outcome can use 4. Bootstrap failure and process signals use 70, 130, or 143.'
      : '0 reports command completion. Invalid invocation uses 2 and an operational failure uses 3. Bootstrap failure and process signals use 70, 130, or 143.';
  }

  function relatedCommands(id: string): CommandDetail[] {
    if (!catalogue) return [];
    const relatedIds = new Set<string>();
    for (const recipe of catalogue.workflows.recipes) {
      if (!recipe.steps.some((step) => step.command === id)) continue;
      for (const step of recipe.steps) if (step.command !== id) relatedIds.add(step.command);
    }
    return catalogue.commands.filter((command) => relatedIds.has(command.id));
  }

  function resetFilters() {
    query = '';
    exampleInput = '';
    exampleOutput = '';
    group = 'all';
    mode = 'all';
    commonOnly = false;
  }

  function readFiltersFromLocation() {
    const url = new URL(location.href);
    const nextGroup = url.searchParams.get(CLI_REFERENCE_FILTER_KEYS.group) ?? 'all';
    const nextMode = url.searchParams.get(CLI_REFERENCE_FILTER_KEYS.mode) ?? 'all';
    query = url.searchParams.get(CLI_REFERENCE_FILTER_KEYS.query) ?? '';
    group = nextGroup === 'all' || PUBLIC_CLI_INDEX.groups.includes(nextGroup as (typeof PUBLIC_CLI_INDEX.groups)[number]) ? nextGroup : 'all';
    mode = Object.hasOwn(CLI_REFERENCE_NETWORK_LABELS, nextMode) ? nextMode : 'all';
    commonOnly = url.searchParams.get(CLI_REFERENCE_FILTER_KEYS.common) === '1';
    exampleInput = exampleInputs.find(value => value === url.searchParams.get(CLI_REFERENCE_FILTER_KEYS.input)) ?? '';
    exampleOutput = exampleOutputs.find(value => value === url.searchParams.get(CLI_REFERENCE_FILTER_KEYS.output)) ?? '';
  }

  function syncFiltersToLocation() {
    // Command navigation owns the hash. Apply filter changes only after that
    // asynchronous transition settles, so a stale hash cannot replace it.
    if (changingCommand) return;
    const url = new URL(location.href);
    const values = [
      [CLI_REFERENCE_FILTER_KEYS.query, query.trim()],
      [CLI_REFERENCE_FILTER_KEYS.group, group === 'all' ? '' : group],
      [CLI_REFERENCE_FILTER_KEYS.mode, mode === 'all' ? '' : mode],
      [CLI_REFERENCE_FILTER_KEYS.common, commonOnly ? '1' : ''],
      [CLI_REFERENCE_FILTER_KEYS.input, exampleInput],
      [CLI_REFERENCE_FILTER_KEYS.output, exampleOutput],
    ] as const;
    for (const [key, value] of values) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    const href = `${url.pathname}${url.search}${url.hash}`;
    if (href === `${location.pathname}${location.search}${location.hash}`) return;
    const intent = ++locationGeneration;
    void goto(href, { shallow: true, replace: true, reset: false, state: page.state }).catch(() => {
      if (active && intent === locationGeneration) navigationError = 'The filter link could not be updated. Try again.';
    });
  }

  function adjacentCommand(direction: -1 | 1) {
    const index = filtered.findIndex((command) => command.id === expandedId);
    return index < 0 ? null : filtered[index + direction] ?? null;
  }

  function openHashCommand() {
    const selected = resolveCommandReferenceHash(location.hash);
    if (selected) void revealCommand(selected.id, selected.anchor);
    else clearCommandSelection();
  }

  // Same-page search uses routed navigation, which need not emit a native hashchange.
  afterNavigate(({ from, to }) => {
    if (!from || !to || from.url.pathname !== to.url.pathname || changingCommand || from.url.hash === to.url.hash) return;
    readFiltersFromLocation();
    openHashCommand();
  });

  onMount(() => {
    readFiltersFromLocation();
    urlSyncReady = true;
    openHashCommand();
    addEventListener('hashchange', openHashCommand);
    addEventListener('popstate', readFiltersFromLocation);
    const cancelPreload = preloadOnIdle(preloadCatalogue);
    clientReady = true;
    return () => {
      active = false;
      loadGeneration += 1;
      moduleController.abort();
      removeEventListener('hashchange', openHashCommand);
      removeEventListener('popstate', readFiltersFromLocation);
      cancelPreload();
    };
  });

  $effect(() => {
    // Keep the selection visible without scrolling the article or taking keyboard focus.
    if (!expandedId || !commandIndex || !filtered.length) return;
    const current = commandIndex.querySelector<HTMLElement>('[aria-current]');
    if (!current) return;
    const bounds = commandIndex.getBoundingClientRect();
    const row = current.getBoundingClientRect();
    if (row.top < bounds.top || row.bottom > bounds.bottom) {
      commandIndex.scrollTop += row.top - bounds.top - (bounds.height - row.height) / 2;
    }
  });

  $effect(() => {
    query;
    group;
    mode;
    commonOnly;
    exampleInput;
    exampleOutput;
    if (urlSyncReady && typeof location !== 'undefined') syncFiltersToLocation();
  });

</script>

<section
  class={['catalogue', { 'reading-command': Boolean(expandedId) }]}
  id="commands"
  aria-labelledby={expandedId ? 'selected-command-title' : 'cli-catalogue-title'}
  data-testid="public-cli-catalogue"
  data-client-ready={clientReady ? 'true' : 'false'}
>
  {#if navigationError}<p role="status">{navigationError}</p>{/if}
  <h2 class="sr-only" id="cli-catalogue-title" hidden={Boolean(expandedId)}>All commands</h2>

  <div class="explorer-layout">
  <div class="filter-pane">
  <form class="filters" onsubmit={(event) => event.preventDefault()} aria-label="Filter CLI commands">
    <label class="search"><span>Search commands</span><input type="search" bind:value={query} disabled={!clientReady} placeholder="Name, task or option" autocomplete="off"></label>
    <button type="button" class="btn filter-toggle" disabled={!clientReady} aria-expanded={filtersOpen} aria-controls="command-extra-filters" onclick={() => filtersOpen = !filtersOpen}>
      Filters{filterCount ? ` (${filterCount} active)` : ''}<DisclosureToggleIcon expanded={filtersOpen} />
    </button>
    <div id="command-extra-filters" class={['extra-filters', { expanded: filtersOpen }]}>
    <label><span>Group</span><select bind:value={group} disabled={!clientReady}><option value="all">All groups</option>{#each PUBLIC_CLI_INDEX.groups as item}<option value={item}>{labelToken(item)}</option>{/each}</select></label>
    <label><span>Mode</span><select bind:value={mode} disabled={!clientReady}><option value="all">All modes</option>{#each Object.entries(CLI_REFERENCE_NETWORK_LABELS) as [value, label]}<option {value}>{label}</option>{/each}</select></label>
    <label class="check"><input type="checkbox" bind:checked={commonOnly} disabled={!clientReady}><span>Common commands only</span></label>
    <details class="example-filters" open={Boolean(exampleInput || exampleOutput) || undefined}>
      <summary>Find a worked example by input or output</summary>
      <label><span>Example input</span><select bind:value={exampleInput} disabled={!clientReady}><option value="">Any input</option>{#each exampleInputs as value}<option {value}>{value}</option>{/each}</select></label>
      <label><span>Example output</span><select bind:value={exampleOutput} disabled={!clientReady}><option value="">Any output</option>{#each exampleOutputs as value}<option {value}>{value}</option>{/each}</select></label>
    </details>
    </div>
  </form>
  {#if correction}<p>Did you mean <button type="button" class="text-link" onclick={() => query = correction ?? query}>{correction}</button>?</p>{/if}
  <p class="filter-status" role="status" aria-live="polite">Showing {filtered.length} of {PUBLIC_CLI_INDEX.commandCount} commands.</p>
  {#if expandedId}
    <nav class="command-index" aria-label="Filtered commands" bind:this={commandIndex}>
      {#each filtered as item (item.id)}
        <a href={`#command-${item.id}`} aria-current={expandedId === item.id ? 'page' : undefined}
          onclick={(event) => navigateToCommand(event, item.id)}>
          <code>{item.id}</code><span>{item.networkDefault ?? CLI_REFERENCE_NETWORK_LABELS[item.networkEffect]}</span>
        </a>
      {:else}
        <button type="button" class="btn" onclick={resetFilters}>Clear filters</button>
      {/each}
    </nav>
  {/if}
  </div>
  {#if loadError}<div class="load-error" role="alert"><p>{loadError}</p><small>{DEFERRED_MODULE_RECOVERY_DETAIL}</small><button type="button" onclick={reloadDeferredModulePage}>Reload page</button></div>{/if}

  {#if expandedId && detailFor(expandedId)}
    {const command = $derived(PUBLIC_CLI_INDEX.commands.find((item) => item.id === expandedId)!)}
    {const detail = $derived(detailFor(expandedId)!)}
    {const related = $derived(relatedCommands(expandedId))}
    {const previousCommand = $derived(adjacentCommand(-1))}
    {const nextCommand = $derived(adjacentCommand(1))}
    {#key expandedId}
    <article class="command-workspace" id={`command-${command.id}`} data-command-detail={command.id} tabindex="-1">
      <header class="command-detail-heading">
        <nav class="command-detail-navigation" aria-label="Command reference navigation">
          <a class="back-to-results" href="#commands" onclick={returnToResults}>{#if filtered.length}Back to {filtered.length} filtered command{filtered.length === 1 ? '' : 's'}{:else}Back to search{/if}</a>
          <a href={`#command-${command.id}`} aria-label={`Direct link to ${command.id} command`} onclick={(event) => navigateToCommand(event, command.id)}>Direct link</a>
        </nav>
        <label class="command-jump"><span>Jump to command</span><select value={command.id} onchange={selectCommand}>{#each PUBLIC_CLI_INDEX.commands as item}<option value={item.id}>{item.id}</option>{/each}</select></label>
        <p>{labelToken(command.group)} · {command.networkDefault ?? CLI_REFERENCE_NETWORK_LABELS[command.networkEffect]}{command.common ? ' · Common' : ''}</p>
        <h2 id="selected-command-title"><code>{command.id}</code></h2>
        <p class="command-purpose">{command.summary}</p>
        {#if command.tasks.length}<ul class="command-tasks" aria-label={`Common uses of ${command.id}`}>{#each command.tasks as task}<li>{task}.</li>{/each}</ul>{/if}
        <nav class="command-contents" aria-label={`${command.id} command sections`}>
          {#each commandReferenceSections(command.id) as section}<a href={section.href}>{section.label}</a>{/each}
        </nav>
      </header>
      <div class="command-detail" id={`command-detail-${command.id}`}>
        <p class="command-description">{detail.description}</p>
        <div class="command-examples" id={`command-${command.id}--example`} tabindex="-1">
          <section><h3>Example</h3>
            {#if detail.example.includes('$PUBLIC_RESOLVER_IP')}
              <p>Replace <code>$PUBLIC_RESOLVER_IP</code> with your chosen public resolver address. In PowerShell, a saved environment variable uses <code>$env:PUBLIC_RESOLVER_IP</code>.</p>
            {/if}
            {#each detail.example.split('\n') as line, index}
              <CopyableCommand command={line.trim()} label={`${command.id} example ${index + 1}`} compact />
            {/each}
          </section>
          <details class="compact-disclosure usage"><summary>Full command syntax</summary><CopyableCommand command={detail.usage} showCopy={false} compact /></details>
        </div>
        <p class="network-summary"><strong>{detail.networkEffect === 'offline' ? 'Runs locally.' : detail.networkEffect === 'conditional_network' ? 'Network use depends on the selected options.' : 'Makes network requests.'}</strong> {detail.collection.scope}{#if detail.explicitAuthorisationRequired}{' '}Explicit authorisation is required.{/if}</p>
        <details class="compact-disclosure" bind:open={builderOpen}><summary>Build this command</summary>
          {#if builderOpen}<DeferredSurface load={() => import('./CliCommandBuilder.svelte')} props={{command:command.id}} loadingLabel="Opening command builder…" unavailableLabel="The command builder is unavailable. The command syntax remains above." />{/if}
        </details>
        <div class="command-inputs" id={`command-${command.id}--inputs`} tabindex="-1">
          <section>
            <h3>Inputs</h3>
            {#if detail.inputs.length}
              <dl>{#each detail.inputs as input}<div><dt><code>{input.name}</code></dt><dd>{inputCardinality(input)} {labelToken(input.valueKind)}{input.inputSource === 'argv_or_stdin' ? ' · argument or standard input' : ''}{input.values.length ? ` · ${input.values.join(', ')}` : ''}</dd></div>{/each}</dl>
            {:else}<p>No positional input.</p>{/if}
            {#each PUBLIC_EXAMPLES_INDEX.examples.filter(example => example.direction === 'input' && example.command.split(' ')[1] === command.id) as example}<a class="output-example" href={`/examples#example-${example.id}`}><strong>Input example: {example.title}</strong><span>{example.summary}</span></a>{/each}
          </section>
          <section>
            <h3>Command options</h3>
            <dl class="option-descriptions">{#each detail.options.filter(option => option.scope === 'command') as option}<div><dt><code>{option.usage}</code></dt><dd>{option.description}{#if option.defaultDescription}<small>Default: {option.defaultDescription}.</small>{/if}{#if option.repeatable}<small>May be repeated.</small>{/if}{#each option.ranges as range}<small>{range.whenOptionPresent ? `With ${range.whenOptionPresent}: ` : 'Range: '}{range.minimum}–{range.maximum}.</small>{/each}{#if option.values.length && !option.values.every(value => option.usage.includes(value))}<details class="compact-disclosure"><summary>Accepted values</summary><p>{option.values.join(', ')}</p></details>{/if}</dd></div>{/each}</dl>
            <details class="common-options compact-disclosure"><summary>Common options</summary><dl class="option-descriptions">{#each detail.options.filter(option => option.scope === 'common') as option}<div><dt><code>{option.usage}</code></dt><dd>{option.description}</dd></div>{/each}</dl></details>
            <p><code><CommandTokens value={`whoisleuth ${command.id} --help`} /></code> describes the version installed on your machine. This reference covers {PUBLIC_CLI_INDEX.version}. Check yours with <code>whoisleuth --version</code>.</p>
          </section>
        </div>
        <section class="command-output" id={`command-${command.id}--output`} tabindex="-1">
          <h3>Output</h3>
          <dl class="command-facts">
            <div><dt>Result</dt><dd>{detail.primaryEvidenceArtefacts.length ? detail.primaryEvidenceArtefacts.join(', ') : 'Terminal command output.'}</dd></div>
            <div><dt>Formats</dt><dd>{#if detail.presentationOptions.length}<ul>{#each detail.presentationOptions as format}<li><code>{format.option}</code> · {format.format}</li>{/each}</ul>{:else}Native command output.{/if}</dd></div>
            <div><dt>Destination</dt><dd>{#if detail.fileOutput}<code>--output &lt;file&gt;</code> writes a local file atomically. Replacing a file requires <code>--force</code>. Required file outputs are identified in the command syntax.{:else}See the syntax for command-specific files.{/if}</dd></div>
            <div><dt>Exit status</dt><dd>{exitBehaviour(detail)}</dd></div>
          </dl>
          {#if PUBLIC_EXAMPLES_INDEX.examples.some(example => example.direction === 'output' && example.command.split(' ')[1] === command.id)}<PublicExampleGallery command={command.id} />{/if}
        </section>
        {#if related.length}
          <nav class="related-commands" aria-label={`Commands related to ${command.id}`}><strong>Related commands</strong><div>{#each related as item}<a href={`#command-${item.id}`} onclick={(event) => navigateToCommand(event, item.id)}><code>{item.id}</code><span>{item.summary}</span></a>{/each}</div></nav>
        {/if}
        <details class="contract-details compact-disclosure" id={`command-${command.id}--interpretation`} tabindex="-1">
          <summary>Interpretation and limits</summary>
          <section class="boundary" aria-label="Operational boundary"><p>{detail.boundary}</p></section>
          <dl>
            <div><dt>Input limits</dt><dd><ul>{#each detail.inputLimits as item}<li>{item}</li>{/each}</ul></dd></div>
            <div><dt>Output limits</dt><dd><ul>{#each detail.outputLimits as item}<li>{item}</li>{/each}</ul></dd></div>
            <div><dt>Policies</dt><dd>Plan: {detail.planSupport ? 'supported' : 'not declared'} · Failure policy: {detail.failurePolicySupport ? 'supported' : 'not declared'}</dd></div>
            <div><dt>Evidence completeness</dt><dd>{#if detail.capability.documentStates.length}Document states: {detail.capability.documentStates.join(', ')}. {/if}Exit 0 reports command completion; source states and limitations describe the evidence.</dd></div>
            <div><dt>Schemas</dt><dd>{detail.supportedSchemaIdentifiers.length ? detail.supportedSchemaIdentifiers.join(', ') : 'None declared.'}</dd></div>
            <div><dt>Privacy limits</dt><dd>{detail.capability.privacyLimitations.join(' ')}</dd></div>
          </dl>
        </details>
      </div>
      <nav class="command-pagination" aria-label="Command pages">
        {#if previousCommand}<a href={`#command-${previousCommand.id}`} onclick={(event) => navigateToCommand(event, previousCommand.id)}><span>Previous command</span><strong>{previousCommand.id}</strong></a>{:else}<span></span>{/if}
        {#if nextCommand}<a class="next" href={`#command-${nextCommand.id}`} onclick={(event) => navigateToCommand(event, nextCommand.id)}><span>Next command</span><strong>{nextCommand.id}</strong></a>{/if}
      </nav>
    </article>
    {/key}
  {:else}
    <div class="command-list">
      {#each filtered as command (command.id)}
        <article id={`command-${command.id}`} data-command={command.id}>
          <div class="command-row">
            <a
              class="command-open"
              href={`#command-${command.id}`}
              aria-busy={loadingId === command.id}
              aria-disabled={loadError ? 'true' : undefined}
              onfocus={preloadCatalogue}
              onpointerenter={preloadCatalogue}
              onclick={(event) => navigateToCommand(event, command.id)}
            >
              <span class="command-copy">
                <span class="command-identity"><code>{command.id}</code><small>{labelToken(command.group)} · {command.networkDefault ?? CLI_REFERENCE_NETWORK_LABELS[command.networkEffect]}{command.common ? ' · Common' : ''}</small></span>
                <span class="command-summary" id={`command-summary-${command.id}`}>{command.summary}</span>
                {#each matchedCommandTasks(query, command.tasks) as task}<span class="command-summary">{task}.</span>{/each}
              </span>
              <span class={['command-action', { 'sr-only': loadingId !== command.id }]}>{loadingId === command.id ? 'Loading…' : 'View command'}</span>
            </a>
          </div>
          {#if !clientReady}<code class="offline-help"><CommandTokens value={`whoisleuth ${command.id} --help`} /></code>{/if}
        </article>
      {:else}
        <div class="empty" role="status"><p>No commands match all selected filters.</p><button type="button" onclick={resetFilters}>Clear filters</button></div>
      {/each}
    </div>
  {/if}

  </div>
  {#if !expandedId}<section class="recipes" aria-labelledby="command-recipes-title">
    <div><p class="eyebrow">Command recipes</p><h3 id="command-recipes-title">Multi-step tasks</h3><p>Plan a multi-step task, check its inputs, then choose when to run it.</p></div>
    <div class="recipe-groups">
      <section aria-labelledby="runnable-recipes-title"><header><h4 id="runnable-recipes-title">Runnable workflows</h4><span>{runnableWorkflows.length}</span></header><p>Inspect with <code>workflow-plan --explain &lt;recipe&gt;</code>, then run deliberately with <code>workflow-run</code>.</p><ul>{#each runnableWorkflows as recipe}<li><code>{recipe.id}</code><strong>{recipe.label}</strong><span>{recipe.objective}</span><small>Runnable · {labelToken(recipe.subjectRequirement)}</small></li>{/each}</ul></section>
      {#if planningWorkflows.length}<section aria-labelledby="planning-recipes-title"><header><h4 id="planning-recipes-title">Planning templates</h4><span>{planningWorkflows.length}</span></header><p>These sequences require manual execution.</p><ul>{#each planningWorkflows as recipe}<li><code>{recipe.id}</code><strong>{recipe.label}</strong><span>{recipe.objective}</span><small>Plan only · {labelToken(recipe.subjectRequirement)}</small></li>{/each}</ul></section>{/if}
    </div>
  </section>{/if}
</section>

<style>
  .example-filters{grid-column:1/-1}.example-filters summary{cursor:pointer;color:var(--accent)}.example-filters label{margin-top:8px}
  .command-description{margin:0 0 20px;max-width:75ch;font-size:var(--text-sm);line-height:1.65;overflow-wrap:anywhere}
  .catalogue{container:catalogue / inline-size;min-width:0;padding-bottom:36px;scroll-margin-top:var(--reference-anchor-offset)}
  .recipes h3{margin:.3rem 0 .55rem;font:700 clamp(1.45rem,2.5vw,1.9rem)/1.3 var(--font-sans);letter-spacing:-.025em}.recipes p{margin:0;color:var(--muted);line-height:1.6}
  .filters{display:grid;position:sticky;z-index:6;top:8px;grid-template-columns:minmax(0,1fr) max-content max-content auto;gap:8px;align-items:end;padding:13px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}.filters label{display:grid;gap:6px;min-width:0}.filters label>span{color:var(--muted);font:650 var(--text-2xs) var(--font-sans)}.filters input[type='search'],.filters select{width:100%;min-width:0;padding-block:9px}.filters .check{display:flex;min-height:40px;align-items:center;gap:8px;padding:0 5px}.filters .check input{width:18px;height:18px;margin:0}.filters .check span{color:var(--text)}
  .filter-status{margin:10px 0;color:var(--muted);font-size:var(--text-2xs)}.load-error{display:flex;min-width:0;align-items:center;justify-content:space-between;gap:12px;padding:10px;border-left:2px dotted var(--muted);background:var(--panel-raised);color:var(--muted);font-size:var(--text-xs)}.load-error p,.load-error small{margin:0;overflow-wrap:anywhere}.load-error p{color:var(--danger)}.load-error small{flex:1}.load-error button{flex:0 0 auto}
  [hidden] { display: none; }
  .command-jump { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin-bottom: 28px; }
  .command-jump span { color: var(--muted); font-size: var(--text-xs); }
  .command-jump select { width: min(100%, 320px); min-height: 44px; padding-block: 8px; }
  .command-list { border-block: 1px solid var(--border); }
  .command-list article { min-width: 0; }
  .command-list article + article { border-top: 1px solid var(--border); }
  .extra-filters{display:contents}
  button.filter-toggle,.offline-help{display:none}
  article:target .offline-help{display:block;margin:0 12px 12px;overflow-wrap:anywhere}
  @media(max-width:640px){
    .filters .search{grid-column:1/-1}
    .command-identity small{flex-basis:100%}
    button.filter-toggle{grid-column:1/-1;display:flex;align-items:center;justify-content:space-between;min-height:44px;font-size:var(--text-xs)}
    .extra-filters:not(.expanded){display:none}
  }
  .command-open {
    display: grid;
    text-decoration: none;
    width: 100%;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 20px;
    align-items: center;
    padding: 18px 12px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text);
    text-align: left;
  }
  .command-open:hover, .command-open:focus-visible { background: var(--control-hover); }
  .command-copy { display: grid; min-width: 0; gap: 7px; }
  .command-identity { display: flex; flex-wrap: wrap; align-items: baseline; gap: 5px 16px; min-width: 0; }
  .command-identity code { color: var(--accent); font: 700 var(--text-md) var(--mono); overflow-wrap: anywhere; text-decoration:underline; text-underline-offset:.22em; }
  .command-identity small { color: var(--muted); font: 450 var(--text-xs)/1.5 var(--font-sans); }
  .command-summary { color: var(--muted); font: 400 var(--text-sm)/1.5 var(--font-sans); overflow-wrap: anywhere; }
  .command-action { color: var(--accent); font: 650 var(--text-xs) var(--mono); white-space: nowrap; }
  .filter-pane{display:contents}
  .reading-command .filter-pane{display:none}
  .command-index{display:grid;gap:2px;min-height:0;overflow-y:auto;padding:4px;scrollbar-gutter:stable}
  .command-index a{display:grid;gap:2px;min-width:0;padding:9px 10px;border-radius:var(--radius-sm);text-decoration:none;overflow-wrap:anywhere}
  .command-index code{font:650 var(--text-xs)/1.4 var(--mono);color:var(--text)}
  .command-index span{color:var(--muted);font:500 var(--text-2xs)/1.4 var(--font-sans)}
  .command-index a:hover{background:var(--control-hover)}
  .command-index a[aria-current]{box-shadow:inset 3px 0 var(--interface-accent);background:var(--selection-surface)}
  @container catalogue (min-width:55rem){
    .reading-command .explorer-layout{display:grid;grid-template-columns: minmax(15rem,27%) minmax(0,1fr);gap:20px;align-items:start}
    .reading-command .filter-pane{display:flex;flex-direction:column;position:sticky;top:calc(var(--public-header-height, 80px) + var(--reference-anchor-offset));max-height:calc(100dvh - var(--public-header-height, 80px) - var(--reference-anchor-offset) - 1rem);min-width:0;overflow:auto}
    .reading-command .filters{position:static;grid-template-columns:minmax(0,1fr);padding:12px;gap:10px}
    .reading-command .filters :is(input,select){font-size:var(--text-xs)}
    .reading-command .example-filters summary{font-size:var(--text-xs);line-height:1.55}
    .reading-command .example-filters[open]{grid-template-columns:minmax(0,1fr)}
    .reading-command .command-index{min-height:9rem}
    .reading-command .command-facts,.reading-command .command-inputs{grid-template-columns:minmax(0,1fr)}
  }
  @media print{.reading-command .explorer-layout{display:block}.reading-command .explorer-layout .filter-pane{display:none}}
  .command-workspace { min-width: 0; scroll-margin-top: var(--reference-anchor-offset, 24px); outline: none; }
  .command-tasks { display: grid; gap: 4px; margin: 0; padding-left: 18px; color: var(--muted); font-size: var(--text-sm); }
  .command-workspace:focus-visible { outline: 2px solid var(--focus); outline-offset: 6px; }
  .command-detail-heading { padding: 0 0 24px; border-bottom: 1px solid var(--border); }
  .command-detail-navigation { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 20px; margin-bottom: 22px; }
  .command-detail-navigation a { display: inline-flex; align-items: center; min-height: 40px; padding-block: 6px; color: var(--accent); font: 650 var(--text-xs) var(--mono); }
  .command-detail-heading>p { margin: 0; color: var(--muted); font: 650 var(--text-2xs) var(--mono); }
  .command-detail-heading h2 { margin: 8px 0 10px; font: 750 clamp(1.55rem,4vw,2.25rem) var(--font-heading); letter-spacing: -.04em; overflow-wrap: anywhere; }
  .command-detail-heading h2 code { color: var(--accent); }
  .command-detail-heading .command-purpose { max-width: 75ch; color: var(--text); font: 400 var(--text-sm)/1.6 var(--font-sans); }
  .command-contents{display:flex;flex-wrap:wrap;gap:4px 20px;margin-top:20px}
  .command-contents a{display:inline-flex;align-items:center;min-height:36px;color:var(--accent);font:600 var(--text-sm)/1.5 var(--font-sans);text-decoration:underline;text-underline-offset:3px}
  .command-detail { padding-block: 24px; }
  .command-examples h3, .command-inputs h3, .command-output h3, .related-commands>strong {
    color: var(--text);
    font: 700 var(--text-md)/1.4 var(--font-sans);
  }
  .command-examples { display: grid; gap: 18px; }
  .command-examples section { display: grid; gap: 8px; min-width: 0; }
  .command-examples h3 { margin: 0; }
  .command-facts, .contract-details dl { display: grid; margin: 28px 0 0; padding: 0; }
  .command-facts>div, .contract-details dl>div {
    display: grid;
    grid-template-columns: minmax(130px, .3fr) minmax(0, 1fr);
    gap: 10px 24px;
    min-width: 0;
    padding-block: 16px;
    border-top: 1px solid var(--border);
  }
  dt { color: var(--interface-accent); font: 700 var(--text-xs)/1.55 var(--mono); }
  dd { min-width: 0; margin: 0; color: var(--muted); font-size: var(--text-sm); line-height: 1.55; overflow-wrap: anywhere; }
  dd ul { margin: 6px 0 0; padding-left: 18px; }
  .command-inputs { display: grid; gap: 12px; margin-top: 12px; }
  .command-inputs>section { min-width: 0; padding-block: 20px; border-top: 1px solid var(--border); }
  .command-inputs h3 { margin: 0 0 12px; }
  .command-inputs dl { display: grid; gap: 10px; margin: 0; }
  .command-inputs dl>div { display: grid; grid-template-columns: minmax(90px,.35fr) minmax(0,.65fr); gap: 8px; }
  .command-inputs dd, .command-inputs p { margin: 0; color: var(--muted); font-size: var(--text-xs); line-height: 1.55; }
  .command-inputs>section>p:last-child { margin-top: 12px; }
  .network-summary { margin: 24px 0; padding: 14px 16px; background: var(--panel); border-left: 3px solid var(--border-strong); color: var(--muted); line-height: 1.6; }
  .network-summary strong { color: var(--text); }
  .command-inputs .option-descriptions>div { grid-template-columns: minmax(120px,.4fr) minmax(0,.6fr); border-top: 1px solid var(--border); padding-block: 14px; }
  .option-descriptions code { overflow-wrap: anywhere; }
  .option-descriptions small { display: block; margin-top: 6px; }
  .common-options { margin-top: 18px; }
  .common-options summary,.usage summary { min-height: 44px; padding: 12px; }
  .common-options dl { padding: 0 12px; }
  .output-example { display: grid; gap: 6px; padding: 16px; margin-top: 20px; border: 1px solid var(--border); border-radius: var(--radius-sm); }
  .output-example strong { color: var(--accent); }.output-example span { color: var(--muted); line-height: 1.5; }
  .command-output { padding-block: 20px; }.command-output h3 { margin: 0; }
  .related-commands { display: grid; gap: 12px; margin-top: 12px; padding-block: 20px; border-top: 1px solid var(--border); }
  .related-commands>div { display: flex; flex-wrap: wrap; gap: 8px; }
  .related-commands a { display: grid; gap: 4px; min-width: 145px; flex: 1 1 180px; padding: 12px; border: 1px solid var(--border); border-radius: var(--radius-sm); }
  .related-commands a:hover, .related-commands a:focus-visible { border-color: var(--accent); background: var(--control-hover); }
  .related-commands a code { color: var(--accent); font-size: var(--text-xs); }
  .related-commands a span { color: var(--muted); font-size: var(--text-xs); line-height: 1.5; }
  .contract-details { margin-top: 12px; border: 0; border-block: 1px solid var(--border); border-radius: 0; background: transparent; }
  .contract-details summary { min-height: 48px; padding: 12px 4px; font: 700 var(--text-xs) var(--font-heading); }
  .contract-details summary:hover { background: var(--control-hover); }
  .boundary p { margin: 0; padding: 0 4px 20px; color: var(--muted); font-size: var(--text-sm); line-height: 1.65; }
  .contract-details dl { margin: 0; padding: 0 4px; }
  .command-pagination { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; margin-top: 12px; }
  .command-pagination a { display: grid; gap: 5px; padding: 16px; border: 1px solid var(--border); border-radius: var(--radius-sm); }
  .command-pagination a:hover, .command-pagination a:focus-visible { background: var(--control-hover); }
  .command-pagination a.next { text-align: right; }
  .command-pagination span { color: var(--muted); font: 650 var(--text-2xs) var(--mono); }
  .command-pagination strong { color: var(--accent); font: 700 var(--text-xs) var(--mono); overflow-wrap: anywhere; }
  .empty { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 18px; color: var(--muted); }
  .empty p { margin: 0; }
  .empty button { padding: 7px 10px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--panel); font: 700 var(--text-xs) var(--mono); }
  .recipes{display:grid;grid-template-columns:minmax(210px,.45fr) minmax(0,1.55fr);gap:24px;margin-top:40px;padding-top:32px;border-top:1px solid var(--border)}.recipe-groups{display:grid;gap:10px}.recipe-groups>section{display:grid;gap:9px;padding:16px 0;border-top:1px solid var(--border)}.recipe-groups header{display:flex;align-items:baseline;justify-content:space-between;gap:10px}.recipe-groups h4{margin:0;font:700 var(--text-sm) var(--mono)}.recipe-groups header span{color:var(--interface-accent);font:700 var(--text-xs) var(--mono)}.recipe-groups>section>p{font-size:var(--text-xs)}.recipes ul{display:grid;gap:6px;margin:0;padding:0;list-style:none}.recipes li{display:grid;grid-template-columns:minmax(135px,.35fr) minmax(0,.65fr);gap:4px 11px;padding:12px 0;border-top:1px solid var(--border)}.recipes li code{color:var(--accent);font-size:var(--text-xs)}.recipes li strong{font:700 var(--text-xs) var(--mono)}.recipes li span,.recipes li small{grid-column:1/-1;color:var(--muted);font-size:var(--text-xs);line-height:1.55}.recipes li small{color:var(--interface-accent);text-transform:uppercase}
  @media(max-width:560px){.load-error{align-items:stretch;flex-direction:column}.load-error button{width:100%}}
  @media(max-width:640px){.command-inputs .option-descriptions>div { grid-template-columns: 1fr; gap: 8px; }}
  @media(max-width:800px){.filters{position:static;grid-template-columns:repeat(2,minmax(0,1fr));box-shadow:none;backdrop-filter:none}.recipes{grid-template-columns:1fr}.command-facts,.contract-details dl,.command-inputs{grid-template-columns:1fr}}
  @media(max-width:520px){.command-action{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}.filters{grid-template-columns:1fr}.command-open{grid-template-columns:minmax(0,1fr);gap:10px;padding:16px 8px}.command-facts>div,.contract-details dl>div{grid-template-columns:1fr;gap:6px}.command-pagination{grid-template-columns:1fr}.command-pagination>span{display:none}.command-pagination a.next{text-align:left}.recipes li{grid-template-columns:1fr}.recipes li strong,.recipes li span,.recipes li small{grid-column:1}}
</style>
