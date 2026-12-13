<script lang="ts">
  import type { CommandShell } from '../../../../packages/analysis/command-argument.mts';

  const id = $props.id();
  let { shell = $bindable() }: { shell: CommandShell } = $props();
</script>

<div>
  <label for={id}>Shell</label>
  <select {id} bind:value={shell}>
    <option value="posix">Bash, zsh or sh</option>
    <option value="powershell">PowerShell</option>
  </select>
</div>

<style>
  div{display:grid;gap:6px;min-width:0;font-size:var(--text-sm)}
  select{max-width:100%;min-width:0;min-height:44px}
</style>
