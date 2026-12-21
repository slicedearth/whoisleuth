<script lang="ts">
  import ComparedValue from './ComparedValue.svelte';

  let { name, registration, compare, highlightTld = false }: {
    name: string;
    highlightTld?: boolean;
    registration?: string | null;
    compare?: string | null | undefined;
  } = $props();

  // Use only the supplied registration boundary. A shared suffix or a string
  // match alone says nothing about which organisation operates a hostname.
  function comparable(value: string) {
    return value.length <= 253 && /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/u.test(value) && !/^[\d.]+$/u.test(value);
  }
  // In an explicit TLD exercise the unit being compared is the final label.
  const suffixStart = $derived(name.lastIndexOf('.') + 1);
  const changedTld = $derived(highlightTld && compare && compare !== name
    && comparable(name) && comparable(compare)
    && name.slice(0, suffixStart) === compare.slice(0, compare.lastIndexOf('.') + 1));
  const parts = $derived.by(() => {
    if (!comparable(name)) return null;
    if (!registration || !(name === registration || name.endsWith('.' + registration))) return null;
    const dot = registration.indexOf('.');
    if (dot < 1) return null;
    return { before: name.slice(0, -registration.length), focus: registration.slice(0, dot), after: registration.slice(dot) };
  });
</script>

<bdi dir="ltr" class="domain-reading" class:encoded={name.startsWith('xn--')}>{#if changedTld}{name.slice(0, suffixStart)}<mark class="value-change">{name.slice(suffixStart)}</mark>{:else if compare && compare !== name}<ComparedValue value={name} other={compare} comparable={comparable(name) && comparable(compare)} />{:else if parts}<span class="prefix">{parts.before}</span><span class="base">{parts.focus}</span><span class="suffix">{parts.after}</span>{:else}{name}{/if}</bdi>

<style>
  bdi{overflow-wrap:anywhere;font-family:var(--mono);font-variant-ligatures:none;font-variant-numeric:slashed-zero;letter-spacing:normal}
  .encoded{line-break:anywhere}
  .prefix,.suffix{color:var(--muted);font-weight:500}
  .base{color:var(--text);font-weight:750}
</style>
