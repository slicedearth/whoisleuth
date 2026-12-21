<script lang="ts">
  import IntelligenceIcon, { type IntelligenceIconName } from '#lib/components/IntelligenceIcon.svelte';
  import {
    projectEvidenceTopology,
    type EvidenceTopologyInput,
    type EvidenceTopologyTarget,
  } from '#lib/analysis/evidence-topology.ts';

  let {
    id = 'evidence-topology',
    title = 'Evidence topology',
    description = 'Inspect how each separately attributed source connects to this lookup.',
    target,
    nodes,
    embedded = false,
    compact = false,
    highlightedSection = '',
    headingLevel = 4,
    onnavigate,
  }: {
    id?: string;
    title?: string;
    description?: string;
    target: EvidenceTopologyTarget;
    nodes: EvidenceTopologyInput[];
    embedded?: boolean;
    compact?: boolean;
    highlightedSection?: string;
    headingLevel?: 2 | 3 | 4;
    onnavigate?: ((href: string) => void) | undefined;
  } = $props();

  let hoveredNodeId = $state('');
  let focusedNodeId = $state('');
  const activeNodeId = $derived(focusedNodeId || hoveredNodeId);
  const graph = $derived(projectEvidenceTopology(target, nodes));
  const statusLabel = (value: string) => value.replaceAll('_', ' ');
  const FAMILY_COLOURS: Readonly<Record<string, string>> = Object.freeze({
    registry: 'var(--evidence-registry)',
    network: 'var(--evidence-network)',
    web: 'var(--evidence-web)',
    derived: 'var(--evidence-derived)',
    analyst: 'var(--evidence-analyst)',
  });
  const sourceColour = (family: string): string => FAMILY_COLOURS[family] ?? 'var(--muted)';
  const wrapsSourceLabel = (label: string): boolean => label.length > 15 && label.includes(' ');
  const chamferedPoints = (node: { x: number; y: number; width: number; height: number }) => {
    const cut = 9;
    return [
      `${node.x + cut},${node.y}`,
      `${node.x + node.width - cut},${node.y}`,
      `${node.x + node.width},${node.y + cut}`,
      `${node.x + node.width},${node.y + node.height - cut}`,
      `${node.x + node.width - cut},${node.y + node.height}`,
      `${node.x + cut},${node.y + node.height}`,
      `${node.x},${node.y + node.height - cut}`,
      `${node.x},${node.y + cut}`,
    ].join(' ');
  };
  const setHoveredNode = (nodeId: string) => {
    hoveredNodeId = nodeId;
  };
  const clearHoveredNode = (nodeId: string) => {
    if (hoveredNodeId === nodeId) hoveredNodeId = '';
  };
  const setFocusedNode = (nodeId: string) => {
    focusedNodeId = nodeId;
  };
  const clearFocusedNode = (nodeId: string) => {
    if (focusedNodeId === nodeId) focusedNodeId = '';
  };
  const sourceIconName = (sourceId: string): IntelligenceIconName => {
    if (sourceId === 'registry-rdap' || sourceId === 'registry') return 'registry';
    if (sourceId === 'registrar-rdap') return 'registrar';
    if (sourceId === 'whois') return 'whois';
    if (sourceId === 'network') return 'network';
    if (sourceId === 'dns' || sourceId === 'reverse-dns') return 'dns';
    if (sourceId === 'http' || sourceId === 'website') return 'http';
    if (sourceId === 'tls' || sourceId === 'certificate') return 'tls';
    if (sourceId === 'page') return 'page';
    if (sourceId === 'security-txt' || sourceId === 'sslbl') return 'security';
    if (sourceId === 'technology') return 'technology';
    if (sourceId === 'posture' || sourceId === 'analysis' || sourceId === 'assessment') return 'analysis';
    return 'search';
  };
  const openNodeHref = (href: string) => {
    if (!href) return;
    if (onnavigate) {
      onnavigate(href);
      return;
    }
    window.location.hash = href.slice(1);
  };
  type PointerStart = { nodeId: string; x: number; y: number };
  let pointerStart: PointerStart | null = null;
  const startNodePointer = (event: PointerEvent, nodeId: string, href: string) => {
    if (!href || (event.pointerType === 'mouse' && event.button !== 0)) {
      pointerStart = null;
      return;
    }
    pointerStart = { nodeId, x: event.clientX, y: event.clientY };
  };
  const moveNodePointer = (event: PointerEvent) => {
    if (!pointerStart) return;
    if (Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 8) {
      pointerStart = null;
    }
  };
  const finishNodePointer = (event: PointerEvent, nodeId: string, href: string) => {
    const start = pointerStart;
    pointerStart = null;
    if (!start || start.nodeId !== nodeId) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 8) openNodeHref(href);
  };
  const cancelNodePointer = () => {
    pointerStart = null;
  };
</script>

{#snippet topologyHeading(className = '')}
  {#if headingLevel === 2}
    <h2 id={`${id}-title`} class={className}>{title}</h2>
  {:else if headingLevel === 3}
    <h3 id={`${id}-title`} class={className}>{title}</h3>
  {:else}
    <h4 id={`${id}-title`} class={className}>{title}</h4>
  {/if}
{/snippet}

{#snippet sourceIcon(sourceId: string, family: string)}
  <IntelligenceIcon name={sourceIconName(sourceId)} className={`source-icon family-${family}`} />
{/snippet}

<section
  class:embedded
  class:compact
  class="evidence-topology card"
  aria-labelledby={`${id}-title`}
>
  {#if !embedded}
    <header class="topology-heading">
      <div>
        <p class="eyebrow">Evidence map</p>
        {@render topologyHeading()}
        <p>{description}</p>
      </div>
      <div class="topology-summary" role="group" aria-label={`${graph.nodes.length} mapped evidence items: ${graph.provenanceCounts.direct} direct sources and ${graph.provenanceCounts.derived} derived analyses`}>
        <strong>{graph.nodes.length}</strong>
        <span>mapped items</span>
        <small>{graph.provenanceCounts.direct} direct · {graph.provenanceCounts.derived} derived</small>
      </div>
    </header>
  {:else}
    {@render topologyHeading('sr-only')}
  {/if}

  {#if !compact}
    <div class="visual-key" role="group" aria-label="Evidence topology visual key">
      <span class="key-intro"><i class="source-spectrum" aria-hidden="true"></i>Colour, shape, and icon identify each evidence family:</span>
      <span class="key-item family-registry"><i aria-hidden="true"></i>Registry</span>
      <span class="key-item family-network"><i aria-hidden="true"></i>Network</span>
      <span class="key-item family-web"><i aria-hidden="true"></i>Web</span>
      <span class="key-item family-derived"><i aria-hidden="true"></i>Derived</span>
      <span class="key-item family-analyst"><i aria-hidden="true"></i>Analyst</span>
      <span class="key-state"><i aria-hidden="true"></i>Dot and label show evidence state</span>
    </div>
  {/if}

  <div class="topology-frame" role="img" aria-label={`${title} visual overview`}>
    <svg class="data-chart" width={graph.width} height={graph.height} viewBox={`0 0 ${graph.width} ${graph.height}`} aria-hidden="true">
      <defs>
        <pattern id={`${id}-grid`} width="22" height="22" patternUnits="userSpaceOnUse">
          <path d="M 22 0 L 0 0 0 22" class="grid-line" />
        </pattern>
        <filter id={`${id}-glow`} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="3" result="blur" />
          <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>
      <rect width={graph.width} height={graph.height} class="graph-background" />
      <rect width={graph.width} height={graph.height} fill={`url(#${id}-grid)`} />

      <g class="topology-edges">
        {#each graph.edges as edge (edge.id)}
          <path
            d={edge.path}
            class:active={activeNodeId === edge.nodeId}
            class:highlighted={highlightedSection === edge.nodeId}
            class:dimmed={Boolean(activeNodeId) && activeNodeId !== edge.nodeId && highlightedSection !== edge.nodeId}
            class:derived={edge.provenance === 'derived'}
            class:success={edge.status === 'success'}
            class:partial={edge.status === 'partial' || edge.status === 'warning' || edge.status === 'inconclusive' || edge.status === 'rate_limited'}
            class:failed={edge.status === 'error' || edge.status === 'unavailable'}
            class:limited={edge.status === 'unsupported' || edge.status === 'skipped' || edge.status === 'disabled' || edge.status === 'not_found'}
          />
        {/each}
      </g>

      <g class="target-node">
        <title>{graph.target.label}: {graph.target.detail || graph.target.status}</title>
        <rect x={graph.target.x} y={graph.target.y} width={graph.target.width} height={graph.target.height} rx="12" filter={`url(#${id}-glow)`} class="node-surface" />
        <text x={graph.target.x + 16} y={graph.target.y + 27} class="node-kicker">LOOKUP TARGET</text>
        <foreignObject
          x={graph.target.x + 16}
          y={graph.target.y + 34}
          width={graph.target.width - 32}
          height="18"
          class="node-copy target-title-copy"
        >
          <div xmlns="http://www.w3.org/1999/xhtml" class="node-title">{graph.target.label}</div>
        </foreignObject>
        <foreignObject
          x={graph.target.x + 16}
          y={graph.target.y + 55}
          width={graph.target.width - 32}
          height="18"
          class="node-copy target-detail-copy"
        >
          <div xmlns="http://www.w3.org/1999/xhtml" class="node-detail">{graph.target.detail || graph.target.status}</div>
        </foreignObject>
      </g>

      <g class="source-nodes">
        {#each graph.nodes as node (node.id)}
          <g
            role="presentation"
            class:linked={Boolean(node.href)}
            onmouseenter={() => setHoveredNode(node.id)}
            onmouseleave={() => clearHoveredNode(node.id)}
            onpointerdown={(event) => startNodePointer(event, node.id, node.href)}
            onpointermove={moveNodePointer}
            onpointerup={(event) => finishNodePointer(event, node.id, node.href)}
            onpointercancel={cancelNodePointer}
          >
            <g
              class={`source-node family-${node.family} state-${node.status}`}
              class:active={activeNodeId === node.id}
              class:highlighted={highlightedSection === node.id}
              class:dimmed={Boolean(activeNodeId) && activeNodeId !== node.id && highlightedSection !== node.id}
              data-source-id={node.id}
              style={`--source-color:${sourceColour(node.family)}`}
            >
              <title>{node.label}: {node.detail || statusLabel(node.status)}</title>
              {#if node.family === 'network' || node.family === 'derived'}
                <polygon points={chamferedPoints(node)} class="node-surface" />
              {:else}
                <rect
                  x={node.x}
                  y={node.y}
                  width={node.width}
                  height={node.height}
                  rx={node.family === 'web' ? 15 : node.family === 'analyst' ? 11 : 4}
                  class="node-surface"
                />
              {/if}
              <circle cx={node.x + 22} cy={node.y + node.height / 2} r="12" class="glyph-disc" />
              <g transform={`translate(${node.x + 12} ${node.y + node.height / 2 - 10})`} class="node-source-icon">
                {@render sourceIcon(node.id, node.family)}
              </g>
              <foreignObject
                x={node.x + 42}
                y={node.y + (wrapsSourceLabel(node.label) ? 6 : 10)}
                width={node.width - 70}
                height={wrapsSourceLabel(node.label) ? 36 : 18}
                class:wrapped={wrapsSourceLabel(node.label)}
                class="node-copy source-title-copy"
              >
                <div xmlns="http://www.w3.org/1999/xhtml" class="node-title">{node.label}</div>
              </foreignObject>
              <foreignObject
                x={node.x + 42}
                y={node.y + (wrapsSourceLabel(node.label) ? 45 : 35)}
                width={node.width - 56}
                height="18"
                class="node-copy source-detail-copy"
              >
                <div xmlns="http://www.w3.org/1999/xhtml" class="node-detail">{node.detail}</div>
              </foreignObject>
              <circle cx={node.x + node.width - 14} cy={node.y + 14} r="4" class="status-dot" />
            </g>
          </g>
        {/each}
      </g>
    </svg>
  </div>

  <div class="mobile-target" aria-hidden="true">
    <span>Lookup target</span>
    <strong>{graph.target.label}</strong>
    <small>{graph.target.detail || graph.target.status}</small>
  </div>

  <ol class="source-rail" aria-label="Evidence item status">
    {#each graph.nodes as node (node.id)}
      <li
        class={`family-${node.family} state-${node.status}`}
        class:active={activeNodeId === node.id}
        class:highlighted={highlightedSection === node.id}
        data-source-id={node.id}
        style={`--source-color:${sourceColour(node.family)}`}
        onmouseenter={() => setHoveredNode(node.id)}
        onmouseleave={() => clearHoveredNode(node.id)}
        onfocusin={() => setFocusedNode(node.id)}
        onfocusout={() => clearFocusedNode(node.id)}
      >
        {#if node.href}
          <a
            href={node.href}
            onclick={(event) => {
              if (!onnavigate) return;
              event.preventDefault();
              openNodeHref(node.href);
            }}
          >
            <span class="source-glyph" aria-hidden="true">{@render sourceIcon(node.id, node.family)}</span>
            <span class="source-copy"><strong>{node.label}</strong><small>{node.detail || 'No additional source detail'}</small><span class="source-family">{node.family}</span></span>
            <span class="source-state">{statusLabel(node.status)}</span>
          </a>
        {:else}
          <div>
            <span class="source-glyph" aria-hidden="true">{@render sourceIcon(node.id, node.family)}</span>
            <span class="source-copy"><strong>{node.label}</strong><small>{node.detail || 'No additional source detail'}</small><span class="source-family">{node.family}</span></span>
            <span class="source-state">{statusLabel(node.status)}</span>
          </div>
        {/if}
      </li>
    {/each}
  </ol>

  {#if graph.truncated}
    <p class="topology-note">This overview reached its {graph.nodes.length}-item display limit. Other evidence remains available below.</p>
  {:else if !compact}
    <p class="topology-note"><span class="solid-sample" aria-hidden="true"></span><span class="derived-sample" aria-hidden="true"></span> Lines connect source sections and derived analyses to this result. Read each item’s state for collection status.</p>
  {/if}
</section>

<style>
  .sr-only{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0}
  .evidence-topology{min-width:0;padding:var(--card-pad);overflow:hidden;background:linear-gradient(145deg,var(--panel),color-mix(in srgb,var(--panel-raised) 82%,var(--accent) 3%))}
  .topology-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:20px}
  .topology-heading h4{margin:0;font-size:var(--text-lg)}
  .topology-heading p:not(.eyebrow){max-width:680px;margin:5px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .topology-summary{display:grid;flex:0 0 auto;min-width:70px;padding:9px 12px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel-raised);text-align:right}
  .topology-summary strong{color:var(--accent);font:750 var(--text-xl) var(--mono);white-space:nowrap}
  .topology-summary span{color:var(--muted);font:var(--text-2xs) var(--mono);text-transform:uppercase}
  .topology-summary small{color:var(--muted);font:var(--text-2xs) var(--mono);white-space:nowrap}
  .visual-key{display:flex;flex-wrap:wrap;align-items:center;gap:5px 10px;margin-top:13px;color:var(--muted);font:var(--text-2xs) var(--mono)}
  .key-intro{display:inline-flex;flex:0 0 auto;align-items:center;gap:6px}
  .source-spectrum{display:inline-block;width:28px;height:7px;border-radius:999px;background:linear-gradient(90deg,var(--evidence-registry),var(--evidence-network),var(--evidence-web),var(--evidence-derived),var(--evidence-analyst))}
  .key-item,.key-state{display:inline-flex;align-items:center;gap:5px}
  .key-item{--key-color:var(--muted)}
  .key-item.family-registry{--key-color:var(--evidence-registry)}
  .key-item.family-network{--key-color:var(--evidence-network)}
  .key-item.family-web{--key-color:var(--evidence-web)}
  .key-item.family-derived{--key-color:var(--evidence-derived)}
  .key-item.family-analyst{--key-color:var(--evidence-analyst)}
  .key-item i{display:inline-block;width:12px;height:9px;border:1.5px solid var(--key-color);border-radius:2px;background:color-mix(in srgb,var(--key-color) 7%,transparent)}
  .key-item.family-network i{clip-path:polygon(24% 0,76% 0,100% 50%,76% 100%,24% 100%,0 50%)}
  .key-item.family-web i{border-radius:999px}
  .key-item.family-derived i{border-style:dashed;clip-path:polygon(24% 0,76% 0,100% 50%,76% 100%,24% 100%,0 50%)}
  .key-item.family-analyst i{border-radius:4px}
  .key-state{margin-left:auto}
  .key-state i{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--accent2);box-shadow:0 0 5px rgb(var(--accent2-rgb) / .35)}
  .topology-frame{max-width:100%;margin-top:14px;overflow:auto;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel-raised);overscroll-behavior-x:contain}
  .topology-frame>svg{min-width:680px}
  .graph-background{fill:var(--panel-raised)}
  .grid-line{fill:none;stroke:color-mix(in srgb,var(--border) 55%,transparent);stroke-width:1}
  .topology-edges path{fill:none;stroke:color-mix(in srgb,var(--accent) 58%,var(--border));stroke-width:var(--chart-line);stroke-linecap:round;stroke-linejoin:round;transition:opacity .16s,stroke-width .16s,filter .16s}
  .topology-edges path.active{stroke-width:3;filter:drop-shadow(0 0 4px rgb(var(--accent-rgb) / .55))}
  .topology-edges path.highlighted{stroke-width:3}
  .topology-edges path.dimmed{opacity:.18}
  .topology-edges path.derived{stroke-dasharray:6 5}
  .topology-edges path.success{stroke:color-mix(in srgb,var(--success) 72%,var(--border))}
  .topology-edges path.partial{stroke:color-mix(in srgb,var(--amber) 72%,var(--border))}
  .topology-edges path.failed{stroke:color-mix(in srgb,var(--danger) 56%,var(--border));stroke-dasharray:3 5}
  .topology-edges path.limited{stroke:color-mix(in srgb,var(--muted) 55%,var(--border));stroke-dasharray:2 6}
  .target-node rect{fill:color-mix(in srgb,var(--accent) 11%,var(--panel));stroke:var(--accent);stroke-width:2}
  .node-kicker,.node-title,.node-detail{font-family:var(--mono)}
  .node-kicker{fill:var(--accent);font-size:12px;font-weight:750;letter-spacing:.04em}
  .node-copy{overflow:hidden}
  .node-copy div{display:block;min-width:0;overflow:hidden;color:var(--text);font-family:var(--font-sans);font-size:14px;font-weight:650;line-height:18px;text-overflow:ellipsis;white-space:nowrap}
  .source-title-copy.wrapped .node-title{display:-webkit-box;overflow:hidden;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;text-overflow:clip;white-space:normal}
  .node-copy .node-detail{color:var(--muted);font-size:12px;font-weight:400;line-height:16px}
  .source-node{--source-color:var(--muted);transform-box:fill-box;transform-origin:center;transition:opacity .16s,filter .16s,transform .16s;animation:source-reveal .32s ease-out both}
  .source-nodes>g.linked{cursor:pointer}
  .source-node .node-surface{fill:var(--panel);stroke:color-mix(in srgb,var(--source-color) 72%,var(--border));stroke-width:1.5}
  .source-node.family-derived .node-surface{stroke-dasharray:5 3}
  .source-node .glyph-disc{fill:color-mix(in srgb,var(--source-color) 12%,transparent);stroke:color-mix(in srgb,var(--source-color) 72%,var(--border))}
  .node-source-icon{color:var(--source-color)}
  :global(.source-icon){display:block;width:20px;min-width:0;max-width:20px;height:20px;max-height:20px;overflow:visible;color:var(--source-color)}
  .source-node.active .node-surface{stroke:var(--accent);stroke-width:2.5}
  .source-node.highlighted .node-surface{stroke:var(--interface-accent);stroke-width:3}
  .source-node.active{filter:drop-shadow(0 0 7px rgb(var(--accent-rgb) / .4));transform:translateY(-1px)}
  .source-node.dimmed{opacity:.32}
  .source-node .status-dot{fill:var(--muted)}
  .source-node.state-success .status-dot{fill:var(--success)}
  .source-node.state-partial .status-dot,.source-node.state-warning .status-dot,.source-node.state-inconclusive .status-dot,.source-node.state-rate_limited .status-dot{fill:var(--amber)}
  .source-node.state-error .status-dot{fill:var(--danger)}
  .source-node.state-unavailable .status-dot,.source-node.state-unsupported .status-dot,.source-node.state-not_found .status-dot,.source-node.state-skipped .status-dot,.source-node.state-disabled .status-dot{fill:var(--muted)}
  .mobile-target{display:none}
  .source-rail{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(138px,100%),1fr));gap:7px;margin:10px 0 0;padding:0;list-style:none}
  .source-rail li{display:grid;min-width:0;--source-color:var(--muted)}
  .source-rail li.highlighted a{box-shadow:inset 4px 0 var(--interface-accent);background:var(--selection-surface)}
  .source-rail a,.source-rail li>div{display:grid;grid-template-columns:26px minmax(0,1fr);gap:7px;align-items:center;min-height:44px;padding:6px 7px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel);color:var(--text);text-decoration:none;transition:border-color .16s,background .16s,box-shadow .16s}
  .source-rail a:hover,.source-rail a:focus-visible,.source-rail li.active a,.source-rail li.active>div{border-color:var(--accent);background:rgb(var(--accent-rgb) / .06);box-shadow:inset 2px 0 var(--accent)}
  .source-glyph{display:grid;grid-row:1 / span 2;width:24px;height:24px;place-items:center;border:1px solid color-mix(in srgb,var(--source-color) 68%,var(--border));border-radius:50%;background:color-mix(in srgb,var(--source-color) 8%,transparent);color:var(--source-color)}
  .source-glyph :global(.source-icon){width:16px;height:16px}
  .source-copy{min-width:0}
  .source-copy strong{display:block;overflow-wrap:anywhere}
  .source-copy strong{font:650 var(--text-xs) var(--mono)}
  .source-copy small{display:none}
  .source-family{display:block;color:var(--muted);font:650 var(--text-2xs) var(--mono);letter-spacing:.04em;text-transform:uppercase}
  .source-state{grid-column:2;padding:0;border:0;color:var(--muted);font:650 var(--text-2xs) var(--mono);overflow-wrap:anywhere}
  .state-success .source-state{color:var(--success)}
  .state-partial .source-state,.state-warning .source-state,.state-inconclusive .source-state,.state-rate_limited .source-state{color:var(--amber)}
  .state-error .source-state{color:var(--danger)}
  .topology-note{margin:10px 0 0;color:var(--muted);font-size:var(--text-2xs);line-height:1.5}
  .solid-sample,.derived-sample{display:inline-block;width:18px;margin:0 4px 3px 0;border-top:2px solid var(--accent);vertical-align:middle}
  .derived-sample{margin-left:8px;border-top-style:dashed}
  .embedded{padding:0;border:0;border-radius:0;background:transparent;box-shadow:none}
  .embedded .topology-frame{margin-top:0;border:0;border-radius:0}
  .compact .topology-frame>svg{min-width:680px}
  .compact .source-rail{grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));padding:8px;margin:0;border-top:1px solid var(--border)}
  .compact .source-rail a,.compact .source-rail li>div{display:flex;flex-wrap:wrap;gap:6px;min-height:44px;padding:7px}
  .compact .source-copy small,.compact .source-glyph,.compact .source-family{display:none}
  .compact .source-copy strong{font-size:var(--text-xs)}
  .compact .source-state{margin-left:auto;padding:2px 4px;font-size:var(--text-2xs)}
  @keyframes source-reveal{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}
  @media(prefers-reduced-motion:reduce){.source-node{animation:none;transition:none}.topology-edges path,.source-rail a,.source-rail li>div{transition:none}}
  @media(max-width:700px){
    .topology-heading{align-items:stretch;flex-direction:column}.topology-summary{grid-template-columns:auto minmax(0,1fr);align-items:baseline;gap:4px 7px;min-width:0;text-align:left}
    .topology-summary small{grid-column:1 / -1}
    .key-intro{flex-basis:100%}.key-state{flex-basis:100%;margin-left:0}
    .topology-frame{display:none}
    .mobile-target{display:grid;position:relative;gap:2px;margin-top:14px;padding:10px 12px 11px;border:1px solid var(--accent);border-radius:var(--radius-md);background:color-mix(in srgb,var(--accent) 9%,var(--panel));box-shadow:0 0 18px rgb(var(--accent-rgb) / .08)}
    .mobile-target span{color:var(--accent);font:750 var(--text-2xs) var(--mono);letter-spacing:.06em;text-transform:uppercase}
    .mobile-target strong,.mobile-target small{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .mobile-target strong{font:750 var(--text-sm) var(--mono)}
    .mobile-target small{color:var(--muted);font:var(--text-2xs) var(--mono)}
    .source-rail,.compact .source-rail{position:relative;grid-template-columns:minmax(0,1fr);gap:8px;margin-top:18px;padding:0 0 0 22px;border-top:0}
    .source-rail li{position:relative}
    .source-rail li::after{content:"";position:absolute;top:-8px;bottom:0;left:-11px;border-left:1.5px solid color-mix(in srgb,var(--accent) 58%,var(--border))}
    .source-rail li:first-child::after{top:-18px}
    .source-rail li:last-child::after{bottom:50%}
    .source-rail li::before{content:"";position:absolute;z-index:0;top:50%;left:-11px;width:11px;border-top:1.5px solid color-mix(in srgb,var(--accent) 58%,var(--border))}
    .source-rail a,.source-rail li>div,.compact .source-rail a,.compact .source-rail li>div{display:grid;position:relative;z-index:1;grid-template-columns:30px minmax(0,1fr);gap:8px;min-height:58px;padding:8px 9px}
    .source-glyph,.compact .source-glyph{display:grid;width:28px;height:28px}
    .key-item:is(.family-network,.family-derived) i{clip-path:none;border-radius:4px 1px}
    .family-registry .source-glyph{border-radius:4px}
    .family-analyst .source-glyph{border-radius:9px}
    :is(.family-network,.family-derived) .source-glyph{border-radius:7px 2px}
    .family-derived .source-glyph{border-style:dashed}
    .source-rail .family-derived::before{border-top-style:dashed}
    .source-glyph :global(.source-icon){width:18px;height:18px}
    .source-copy strong,.compact .source-copy strong{font-size:var(--text-xs)}
    .source-copy small,.compact .source-copy small{display:block;margin-top:2px;color:var(--muted);font-size:var(--text-xs);line-height:1.5;overflow-wrap:anywhere}
    .source-family,.compact .source-family{display:inline;margin-right:6px;font-size:var(--text-2xs)}
    .source-state,.compact .source-state{display:flex;align-items:center;gap:5px;grid-column:2;margin:0;padding:0;font-size:var(--text-2xs)}
    .source-state::before{content:"";flex:none;border:3.5px solid currentColor;border-radius:50%}
  }
  @media(forced-colors:active){
    .source-spectrum{display:none}
    .key-state i{border:3.5px solid CanvasText}
  }
</style>
