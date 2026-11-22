<script lang="ts">
  import PublicCliExplorer from '#lib/components/PublicCliExplorer.svelte';
  import PublicReferenceDocument from '#lib/components/PublicReferenceDocument.svelte';
  import PublicSeo from '#lib/components/PublicSeo.svelte';
  import { PUBLIC_CLI_INDEX } from '#lib/generated/public-cli-index.ts';
</script>

<PublicSeo
  title="WHOISleuth CLI command reference | WHOISleuth"
  description="Search every WHOISleuth CLI command by task, network mode and output, with generated options, examples and limits."
  path="/cli/commands"
/>

<PublicReferenceDocument
  currentHref="/cli/commands"
  eyebrow="Command line"
  title="CLI command reference"
  summary={[`Search all ${PUBLIC_CLI_INDEX.commands.length} commands, then open one for its options, output formats, request boundary and examples.`]}
>
  {#snippet actions()}
    <a class="btn" href="/cli">Install and get started</a>
  {/snippet}

<section class="cli-section" id="commands" aria-label="Command reference">
  <PublicCliExplorer />
</section>
</PublicReferenceDocument>

<style>
  .cli-section{min-width:0;padding:22px 0 36px;scroll-margin-top:74px}
  @media(max-width:720px){.cli-section{padding:16px 0 30px;scroll-margin-top:20px}}
</style>
