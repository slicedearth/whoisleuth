<script lang="ts">
  import type { PageMap } from '#lib/analysis/pdf-placements.ts';
  let { map }: {map:PageMap} = $props();
  let selected = $state(0);
  const row = $derived(map.rows[selected]);
  function position([x,y,right,bottom]: [number,number,number,number]) {
    return [x,y,right-x,bottom-y].map(value => Math.round(value*100)).join(', ');
  }
</script>
<section aria-label="Scan versus click">
  <h4>Would scanning and clicking go to the same place?</h4>
  {#if row}
    <p>Page {row.page} · {row.basis}. Solid outline: QR area. Dashed outline: overlapping link.</p>
    <svg role="img" aria-label={'Page ' + row.page + ' · ' + row.basis} viewBox="0 0 100 100" preserveAspectRatio="none" style:aspect-ratio={row.aspect}>
      {#each [row.area,row.overlay] as box, i}
        {#if box}<rect x={100*box[0]} y={100*box[1]} width={100*(box[2]-box[0])} height={100*(box[3]-box[1])} class={{ link: i===1 }} vector-effect="non-scaling-stroke" />{/if}
      {/each}
    </svg>
    <table>
      <caption>Page-relative left, top, width and height (%)</caption>
      <thead><tr><th>Page and area</th><th>Scan / click · exact comparison</th></tr></thead>
      <tbody>
        {#each map.rows as item, i}
          <tr>
            <th scope="row"><button type="button" class="btn" aria-pressed={i===selected} onclick={() => {selected=i;}}>Page {item.page} · area {i+1}</button><br />{position(item.area)}</th>
            <td>Scan: {item.scan}<br />Click: {item.click}<br /><strong>{item.basis}</strong></td>
          </tr>
        {/each}
      </tbody>
    </table>
  {:else}<p>No decodable QR placement was mapped.</p>{/if}
  <p>Approximate areas of embedded images and link annotations only. The diagram does not render the PDF or open links.</p>
  {#if map.partial}<p>Some placements or annotations could not be mapped. Check the original separately.</p>{/if}
</section>

<style>
  section{display:grid;gap:12px;min-width:0}
  svg{width:min(100%,22rem);max-height:20rem;margin:auto;border:1px solid var(--border)}
  rect{stroke:currentColor;stroke-width:2;fill:none}
  rect.link{stroke:var(--interface-accent);stroke-dasharray:5 3;stroke-width:3}
  table{width:100%;table-layout:fixed;border-collapse:collapse}
  th,td,caption{vertical-align:top;text-align:left;overflow-wrap:anywhere;padding:6px;font-size:var(--text-xs)}
  th,td{border-top:1px solid var(--border)}
  th:first-child{width:38%}
  button{white-space:normal;max-width:100%}
  h4,p{margin:0;overflow-wrap:anywhere}
</style>
