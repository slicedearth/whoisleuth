<script lang="ts">
  let { name, registration, compare }: {
    name: string;
    registration?: string | null;
    compare?: string | null | undefined;
  } = $props();

  // Use only the supplied registration boundary. A shared suffix or a string
  // match alone says nothing about which organisation operates a hostname.
  const parts = $derived.by(() => {
    if (name.length > 253 || !/^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/u.test(name) || /^[\d.]+$/u.test(name)) return null;
    if (compare && compare !== name && compare.length <= 253) {
      let start = 0;
      while (name[start] === compare[start]) start++;
      let tail = 0;
      const remaining = Math.min(name.length, compare.length) - start;
      while (tail < remaining && name.at(-tail - 1) === compare.at(-tail - 1)) tail++;
      const end = name.length - tail;
      // An insertion on the other side has no changed characters here.
      if (end === start) return null;
      return { before: name.slice(0, start), focus: name.slice(start, end), after: name.slice(end), change: true };
    }
    if (!registration || !(name === registration || name.endsWith('.' + registration))) return null;
    const dot = registration.indexOf('.');
    if (dot < 1) return null;
    return { before: name.slice(0, -registration.length), focus: registration.slice(0, dot), after: registration.slice(dot), change: false };
  });
</script>

<bdi dir="ltr" class="domain-reading" class:encoded={name.startsWith('xn--')}>{#if parts}<span class:prefix={!parts.change}>{parts.before}</span><span class:change={parts.change} class:base={!parts.change}>{parts.focus}</span><span class:suffix={!parts.change}>{parts.after}</span>{:else}{name}{/if}</bdi>

<style>
  bdi{overflow-wrap:anywhere;font-family:var(--mono);font-variant-ligatures:none;font-variant-numeric:slashed-zero;letter-spacing:normal}
  .encoded{line-break:anywhere}
  .encoded .change + span{display:inline-block;max-width:100%;line-break:auto}
  .change{color:var(--text);text-decoration:underline var(--interface-accent) .11em;text-underline-offset:.16em;text-decoration-skip-ink:none}
  .prefix,.suffix{color:var(--muted);font-weight:500}
  .base{color:var(--text);text-decoration:underline var(--evidence-derived) .09em;text-underline-offset:.19em;text-decoration-skip-ink:none}
  @media(forced-colors: active){.change,.base{text-decoration-color:currentColor}}
</style>
