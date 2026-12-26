<script lang="ts">
  import { projectWatchlistActivity, type WatchlistActivityInput } from '#lib/analysis/visualization-models.ts';

  let { events }: { events: WatchlistActivityInput[] } = $props();
  const activity = $derived(projectWatchlistActivity(events));
  const activeDays = $derived(activity.days.filter(day => day.checks > 0));
  const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-AU')} ${count === 1 ? one : many}`;
  // One date for each week keeps the key readable at every width.
  const KEY_DAYS = 7;
</script>

{#if activity.days.length || activity.undatedChecks}
  <section class="activity card" aria-labelledby="watchlist-activity-title">
    <h2 id="watchlist-activity-title">Watchlist activity</h2>
    {#if activity.days.length}
      <p>{plural(activity.totalChecks, 'saved check')} on {plural(activeDays.length, 'day')}, with {plural(activity.totalChanges, 'material change')}. The 28 days end at the latest check, in UTC.</p>
      <div class="strip" role="img" aria-label="{plural(activity.totalChecks, 'saved check')} with {plural(activity.totalChanges, 'material change')} from {activity.windowStart} to {activity.windowEnd}, by UTC day. The table below has the exact numbers.">
        {#each activity.days as day, index (day.date)}
          <span class={['day', { checked: day.checks > 0, changed: day.changes > 0 }]} data-state={day.changes > 0 ? 'changed' : day.checks > 0 ? 'checked' : 'empty'} title="{day.label} UTC: {plural(day.checks, 'saved check')}, {plural(day.changes, 'material change')}">
            <i></i>{#if index % KEY_DAYS === 0 || index === activity.days.length - 1}<time datetime={day.date}>{day.label}</time>{/if}
          </span>
        {/each}
      </div>
      <ul class="key" aria-label="Activity key"><li><i></i>No saved check</li><li><i class="checked"></i>Checked, no change</li><li><i class="changed"></i>Changed</li></ul>
      <details>
        <summary>Exact activity by day</summary>
        <div class="table-wrap">
          <table>
            <caption class="sr-only">Saved watchlist checks by UTC day</caption>
            <thead><tr><th scope="col">Day (UTC)</th><th scope="col">Checks</th><th scope="col">Changes</th></tr></thead>
            <tbody>{#each activeDays as day (day.date)}<tr><th scope="row"><time datetime={day.date}>{day.date}</time></th><td>{day.checks}</td><td>{day.changes}</td></tr>{/each}</tbody>
          </table>
        </div>
        <p>A day that is not listed has no saved check.</p>
      </details>
    {/if}
    {#if activity.undatedChecks}<p>{plural(activity.undatedChecks, 'saved check')} {activity.undatedChecks === 1 ? 'has' : 'have'} an unknown time and {activity.undatedChecks === 1 ? 'is' : 'are'} not shown by day. The history of the list has the details.</p>{/if}
  </section>
{/if}

<style>
  .activity{display:grid;gap:10px;min-width:0;margin-top:16px;padding:var(--card-pad)}
  h2,p{margin:0}
  h2{font-size:var(--text-md)}
  p{color:var(--muted);font-size:var(--text-xs);line-height:1.5;overflow-wrap:anywhere}
  .strip{display:grid;grid-template-columns:repeat(28,minmax(0,1fr));gap:2px;padding-bottom:20px}
  .day{position:relative;min-width:0}
  i{display:block;box-sizing:border-box;height:20px;border:1px dashed var(--border-strong);border-radius:2px}
  .checked i,i.checked{border-style:solid;border-color:var(--source-network-stroke);background:color-mix(in srgb,var(--source-network-stroke) 22%,var(--panel))}
  /* Height and stripes repeat what the colour says. */
  .changed i,i.changed{border-style:solid;border-color:var(--source-whois-stroke);background:repeating-linear-gradient(135deg,var(--source-whois-stroke) 0 3px,color-mix(in srgb,var(--source-whois-stroke) 55%,var(--panel)) 3px 6px)}
  .strip i{height:28px}
  .strip .checked:not(.changed) i{height:18px;margin-top:10px}
  .strip .day:not(.checked) i{height:8px;margin-top:20px}
  .day time{position:absolute;top:32px;left:0;color:var(--muted);font-size:var(--text-2xs);line-height:1.3;white-space:nowrap}
  .day:last-child time{right:0;left:auto}
  .key{display:flex;flex-wrap:wrap;gap:4px 16px;margin:0;padding:0;list-style:none;color:var(--muted);font-size:var(--text-2xs)}
  .key li{display:flex;align-items:center;gap:6px}
  .key i{width:12px;height:12px}
  summary{cursor:pointer;font-size:var(--text-xs)}
  details>*+*{margin-top:8px}
  table{font-variant-numeric:tabular-nums}
  @media(max-width:480px){.day:nth-child(8) time,.day:nth-child(22) time{display:none}}
</style>
