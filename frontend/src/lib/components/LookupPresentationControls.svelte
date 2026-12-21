<script lang="ts">
  let {
    allSectionsExpanded,
    anySectionsExpanded,
    expandAll,
    collapseAll,
  }: {
    allSectionsExpanded: boolean;
    anySectionsExpanded: boolean;
    expandAll: () => void;
    collapseAll: () => void;
  } = $props();

</script>

<section class="presentation" aria-labelledby="lookup-presentation-title">
  <h3 id="lookup-presentation-title">Evidence families</h3>
  <div class="section-visibility">
    <div role="group" aria-label="Evidence family visibility">
      <button type="button" aria-disabled={allSectionsExpanded} onclick={() => { if (!allSectionsExpanded) expandAll(); }}>Expand all</button>
      <button type="button" aria-disabled={!anySectionsExpanded} onclick={() => { if (anySectionsExpanded) collapseAll(); }}>Collapse all</button>
    </div>
  </div>
</section>

<style>
  .presentation{display:flex;flex-wrap:wrap;gap:2px 16px;align-items:center;justify-content:space-between;margin-block:6px 0}
  .presentation h3{margin:0;font:650 var(--text-sm) var(--font-sans)}
  .section-visibility>div{display:flex;flex-wrap:wrap;gap:4px}
  button{min-height:var(--control-h);padding:0 8px;border:1px solid transparent;border-radius:var(--radius-sm);background:none;color:var(--interface-accent);font:600 var(--text-xs) var(--font-sans);white-space:nowrap;text-underline-offset:.2em}
  button[aria-disabled='false']{text-decoration:underline;cursor:pointer}
  button:hover:not([aria-disabled='true']){text-decoration-thickness:2px}
  button[aria-disabled='true']{cursor:not-allowed;color:var(--muted);font-weight:500;background:var(--panel-raised);border-color:var(--border)}
</style>
