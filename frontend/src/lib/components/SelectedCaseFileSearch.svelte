<script lang="ts">
  import { onMount } from 'svelte';
  import { createInvestigationSearchSession, type InvestigationSearchSession } from '#lib/investigation-search-session.ts';
  import InvestigationSearch from './InvestigationSearch.svelte';

  let { file }: { file: File } = $props();
  let session = $state.raw<InvestigationSearchSession | null>(null);
  let loadError = $state('');

  async function open(source: File, signal: AbortSignal) {
    try {
      const next = await createInvestigationSearchSession(source, [], { signal });
      if (signal.aborted) next.dispose();
      else session = next;
    } catch {
      if (!signal.aborted) loadError = 'Could not search this file. Select a supported ordinary Case export within the file and record limits.';
    }
  }

  onMount(() => {
    const request = new AbortController();
    void open(file, request.signal);
    return () => request.abort();
  });
</script>

<InvestigationSearch {session} {loadError} selectedFile />
