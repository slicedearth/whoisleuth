<script lang="ts">
  import PublicCliExplorer from '#lib/components/PublicCliExplorer.svelte';
  import PublicReferenceDocument from '#lib/components/PublicReferenceDocument.svelte';
  import PublicSeo from '#lib/components/PublicSeo.svelte';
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
  summary={['Find syntax, examples and network requirements for each command.']}
>
  <PublicCliExplorer />
</PublicReferenceDocument>
