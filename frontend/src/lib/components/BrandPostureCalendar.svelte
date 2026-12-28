<script lang="ts">
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { brandChangeWindowHref, brandChangeWindows, buildBrandPostureCalendar, type BrandPostureControlState } from '#lib/analysis/brand-posture-calendar.ts';
  import type { BrandProfile } from '#lib/brand-profiles.ts';

  let { profile, now }: { profile: BrandProfile; now: string } = $props();

  const calendar = $derived(buildBrandPostureCalendar(profile, now));
  const ended = $derived(brandChangeWindows(profile, now).filter(item => item.state === 'ended'));
  const STATE_LABELS = { overdue: 'Due', active: 'In progress', upcoming: 'Upcoming' } as const;
  const CONTROL_LABELS: Record<BrandPostureControlState, string> = {
    pass: 'Pass', review: 'Review', action: 'Action', unavailable: 'Unavailable', not_observed: 'Not observed',
  };
</script>

<section class="calendar card" aria-labelledby="brand-calendar-title">
  <header>
    <h2 id="brand-calendar-title">Renewal and posture calendar</h2>
    <p>Dates retained in this profile for the next {calendar.windowDays} days, and each official domain's latest reviewed settings. The settings review does not collect registry expiry. Prepare a Lookup from the relevant row, then decide whether to run it.</p>
  </header>
  {#if calendar.events.length}
    <ol class="events" aria-label="Upcoming and due dates">
      {#each calendar.events as event (event.id)}
        <li>
          <time datetime={event.at}>{formatEvidenceDate(event.at)}</time>
          <span class="what"><strong>{event.domain ?? 'Profile'}</strong> {event.label}{#if event.endsAt} · until <time datetime={event.endsAt}>{formatEvidenceDate(event.endsAt)}</time>{/if}
            {#if event.kind === 'change_window' && event.state === 'active'}<a class="text-link" href={brandChangeWindowHref(event.id.slice('change_window:'.length))} aria-label={`Compare ${event.label} for ${event.domain} with saved changes`}>Compare with saved changes</a>{/if}</span>
          <span class={`chip state-${event.state}`}>{STATE_LABELS[event.state]}</span>
        </li>
      {/each}
    </ol>
    {#if calendar.eventsTruncated}<p class="note">Showing the earliest dates only.</p>{/if}
  {:else}
    <p class="note">No renewal review, change window or account-control expiry is due in this period.</p>
  {/if}
  {#if ended.length}
    <p class="note">{ended.length} approved change {ended.length === 1 ? 'window has' : 'windows have'} ended. The latest was {ended[0]!.window.summary || 'a change'} for {ended[0]!.domain}. <a class="text-link" href={brandChangeWindowHref(ended[0]!.key)}>Compare it with saved changes</a></p>
  {/if}
  {#if calendar.domains.length}
    <div class="table-wrap">
      <table>
        <caption class="sr-only">Latest reviewed settings for each official domain</caption>
        <thead><tr><th scope="col">Domain</th><th scope="col">Reviewed</th><th scope="col">Transfer lock</th><th scope="col">DNSSEC</th><th scope="col">CAA</th></tr></thead>
        <tbody>
          {#each calendar.domains as row (row.domain)}
            <tr>
              <th scope="row" data-label="Domain">{row.domain}
                <a class="expiry-link text-link" href={`/lookup?q=${encodeURIComponent(row.domain)}&depth=fast#query`} aria-label={`Prepare expiry Lookup for ${row.domain}`}>Prepare expiry Lookup</a>
              </th>
              <td data-label="Reviewed">{#if row.observedAt}<time datetime={row.observedAt}>{formatEvidenceDate(row.observedAt)}</time>{:else if row.observation === 'ambiguous'}Conflicting reviews{:else}Not reviewed{/if}</td>
              {#each ['registration_lock', 'dnssec', 'caa'] as const as control}
                <td data-label={control === 'registration_lock' ? 'Transfer lock' : control === 'dnssec' ? 'DNSSEC' : 'CAA'}><span class={`chip control-${row.controls[control]}`}>{CONTROL_LABELS[row.controls[control]]}</span></td>
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</section>

<style>
  .calendar{display:grid;gap:14px;min-width:0;margin-top:16px;padding:var(--card-pad)}
  header h2{margin:0;font:700 var(--text-lg) var(--font-heading)}
  header p,.note{margin:6px 0 0;max-width:80ch;color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .events{display:grid;margin:0;padding:0;list-style:none}
  .events li{display:grid;grid-template-columns:minmax(8rem,auto) minmax(0,1fr) auto;gap:8px 14px;align-items:baseline;padding:10px 0;border-top:1px solid var(--border)}
  .events time{font:var(--text-xs) var(--mono);color:var(--muted)}
  .what{min-width:0;overflow-wrap:anywhere;font-size:var(--text-sm)}
  .state-overdue,.control-action{color:var(--danger)}
  .state-active,.control-review{color:var(--amber)}
  .control-pass{color:var(--accent2)}
  .table-wrap{min-width:0;overflow-x:auto}
  table{width:100%;border-collapse:collapse;font-size:var(--text-xs)}
  th,td{padding:8px 10px;border-top:1px solid var(--border);text-align:left;vertical-align:top}
  tbody th{font-family:var(--mono);font-weight:600;overflow-wrap:anywhere}
  .expiry-link{display:flex;align-items:center;min-height:32px;width:fit-content;margin-top:.25rem;font:var(--text-xs) var(--font-sans)}
  @media(max-width:640px){
    .events li{grid-template-columns:minmax(0,1fr) auto}.events time{grid-column:1/-1}
    /* Each domain becomes a labelled block instead of a sideways-scrolling row. */
    thead{display:none}
    tr{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px 12px;padding:10px 0;border-top:1px solid var(--border)}
    tbody th{grid-column:1/-1}
    th,td{padding:0;border:0}
    td::before{content:attr(data-label);display:block;margin-bottom:2px;color:var(--muted);font-size:var(--text-2xs)}
  }
</style>
