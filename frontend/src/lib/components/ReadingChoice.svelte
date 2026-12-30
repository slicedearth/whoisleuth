<script lang="ts">
  import { sectionStrip } from '#lib/section-strip.ts';
  import { readingChoice } from '#lib/controllers/result-reading.ts';
  const change = readingChoice();
  let {
    options,
    active,
    choose,
    title,
  }: {
    options: readonly { key: string; label: string }[];
    active: string;
    choose: (value: string) => void;
    title: string;
  } = $props();
</script>
{#if options.length > 1}
  <div
    class="reading-choice workspace-view-nav section-strip"
    {@attach sectionStrip}
    role="group"
    aria-label={title}
  >
    {#each options as option}
      <button
        type="button"
        aria-pressed={option.key === active}
        onclick={(event) => {
          if (active === option.key) return;
          if (change) change(location.hash, () => choose(option.key), event.currentTarget);
          else choose(option.key);
        }}>{option.label}</button
      >
    {/each}
  </div>
{/if}
<style>
  .reading-choice {
    margin: 12px 0 20px;
  }
  @media (max-width: 540px) {
    .reading-choice button {
      padding-inline: 8px;
    }
  }
  @media print {
    .reading-choice {
      display: none;
    }
  }
</style>
