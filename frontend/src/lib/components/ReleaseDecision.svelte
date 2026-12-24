<script lang="ts">
  import { tick } from 'svelte';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import type { ReleaseReview } from '../../../../packages/investigation/release-dependencies.mts';
  let { review }: { review: ReleaseReview } = $props();
  let selected = $state(0);
  let detail = $state<HTMLElement>(), returnTo = $state<HTMLButtonElement | null>(null);
  const row = $derived(review.rows[selected]!);
  async function select(button: HTMLButtonElement, index: number) {
    returnTo = button;
    selected = index;
    await tick();
    detail?.focus();
  }
</script>

<h3>{review.service} · {review.target}</h3>
<p>Releases that list the host ({review.policy === 'all_releases' ? 'all versions' : 'current, upcoming or unknown support'}): <strong>{review.references}</strong>.
  {review.incomplete ? 'Coverage is incomplete. Check support dates and missing releases.' : 'This covers only the declared inventory.'}</p>
<div class="review-pair">
  <div class="choices-vertical" role="group" aria-label="Client releases">
    {#each review.rows as row, index}
      <button class="btn" type="button" aria-pressed={selected === index} onclick={event => select(event.currentTarget, index)}>
        {row.version} · {row.status === 'unknown' ? 'support unknown' : row.status}
        <small>{row.reference.replace('_', ' ')}{row.reintroduced ? ' · reintroduced' : ''}{row.gap ? ' · gap' : ''}</small>
      </button>
    {/each}
  </div>
  <article bind:this={detail} tabindex="-1" aria-label="Release evidence">
    <h4>{row.version} · {row.complete ? 'Complete inventory' : 'Partial inventory'}</h4>
    <p>{row.roles.length ? 'Used for: ' + row.roles.join(', ') : row.complete ? 'Host not listed.' : 'No entry found in the supplied portion.'}</p>
    <dl>
      <dt>Evidence date</dt>
      <dd><time datetime={row.observedAt}>{formatEvidenceDate(row.observedAt)}</time></dd>
      {#if row.support}
        <dt>Supported from</dt>
        <dd><time datetime={row.support.from}>{formatEvidenceDate(row.support.from)}</time></dd>
        <dt>Supported until</dt>
        <dd><time datetime={row.support.until}>{formatEvidenceDate(row.support.until)}</time></dd>
      {:else}
        <dt>Support dates</dt><dd>Not supplied</dd>
      {/if}
    </dl>
    {#if row.gap}<p>Check for missing releases or evidence dates out of sequence.</p>{/if}
    {#if returnTo}<button class="btn" type="button" onclick={() => returnTo?.focus()}>Return to release</button>{/if}
  </article>
</div>
<p>Confirm the endpoint has been replaced for each affected client before retiring it.</p>

<style>
  dl { display: grid; gap: 4px 12px; margin: 0; font-size: var(--text-sm); }
  dt { color: var(--muted); }
  dd { margin: 0 0 6px; }
  article button { justify-self: start; }
</style>
