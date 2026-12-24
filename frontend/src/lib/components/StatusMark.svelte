<script module lang="ts">
  import type { DecisionFactPresentationIcon } from '../../../../packages/evidence/decision-fact.mts';

  const strokes = {
    minus: 'M4.5 8h7',
    cross: 'm5 5 6 6m0-6-6 6',
    equal: 'M4.5 6.5h7m-7 3h7',
    different: 'M4.5 6.5h7m-7 3h7m-1-5.5-5 8',
    check: 'm4 8 2.7 2.7L12 5.3',
    approximate: 'M4 8.5c2.4-3.1 5.6 2.1 8-1',
    warning: 'M8 4.3v4.5',
    unknown: 'M5.25 5.7c0-1.2 1.1-2 2.75-2 1.6 0 2.7.9 2.7 2.1 0 1.1-.55 1.55-1.6 2.1-.75.4-1.1.8-1.1 1.2',
    direct: 'M1.25 8Q8 -1.5 14.75 8Q8 17.5 1.25 8ZM10 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    reported: 'M3.5 2.25h9a1.5 1.5 0 0 1 1.5 1.5V10a1.5 1.5 0 0 1-1.5 1.5H7l-3.75 2.25V11.5A1.5 1.5 0 0 1 2 10V3.75a1.5 1.5 0 0 1 1.5-1.5ZM5 5.5h6M5 8.25h3.5',
    analyst: 'M2 14l1-4 8-8 3 3-8 8-4 1ZM9 4l3 3',
    derived: 'M2 2.5h1.5C7 2.5 5 8 9 8H14M2 13.5h1.5C7 13.5 5 8 9 8M11 5l3 3-3 3',
  } as const;
  type Mark = keyof typeof strokes | 'dot' | 'ring' | 'partial' | 'disclosure';
  const evidenceMarks = {
    'evidence-observed': 'dot', 'observation-current': 'dot',
    'bounded-non-observation': 'ring', 'collection-not-run': 'minus',
    'state-not-applicable': 'minus', 'evidence-limited': 'partial',
    'source-unsupported': 'cross', 'source-unavailable': 'warning',
    'observation-stale': 'warning', 'state-unknown': 'unknown',
    'source-agreement': 'equal', 'source-disagreement': 'different',
    'evidence-direct': 'direct', 'evidence-reported': 'reported',
    'evidence-analyst-supplied': 'analyst', 'evidence-derived': 'derived',
  } satisfies Record<DecisionFactPresentationIcon, Mark>;
  export type StatusMarkName = Mark | DecisionFactPresentationIcon;
  function markFor(name: StatusMarkName): Mark {
    return Object.hasOwn(evidenceMarks, name) ? evidenceMarks[name as DecisionFactPresentationIcon] : name as Mark;
  }
</script>

<script lang="ts">
  let { name, size = 14, circled = false, x, y, className = '' }: {
    name: StatusMarkName; size?: number; circled?: boolean; x?: number; y?: number; className?: string;
  } = $props();
  const mark = $derived(markFor(name));
</script>

<svg class={`status-mark ${className}`} data-icon={name} viewBox="0 0 16 16" width={size} height={size} {x} {y}
  aria-hidden="true" focusable="false">
  {#if circled}<circle class="outline" cx="8" cy="8" r="7.45" />{/if}
  <g class="ink">
    {#if mark === 'dot'}
      <circle class="solid" cx="8" cy="8" r="2.5" />
    {:else if mark === 'disclosure'}
      <path class="solid" d="M4 3.5 12.5 8 4 12.5Z" />
    {:else if mark === 'ring' || mark === 'partial'}
      <circle cx="8" cy="8" r="3.25" />
      {#if mark === 'partial'}<path class="solid" d="M8 4.75a3.25 3.25 0 1 0 0 6.5z" />{/if}
    {:else}
      <path d={strokes[mark]} />
      {#if mark === 'warning'}<circle class="solid" cx="8" cy="11.6" r=".85" />{/if}
      {#if mark === 'unknown'}<circle class="solid" cx="8" cy="11.75" r="1.05" />{/if}
    {/if}
  </g>
</svg>

<style>
  svg{display:block;flex:none;color:inherit;overflow:visible}
  .outline,.ink{fill:none;stroke:currentColor}
  .outline{stroke-width:1.1}
  .ink{stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round}
  .solid{fill:currentColor;stroke:none}
</style>
