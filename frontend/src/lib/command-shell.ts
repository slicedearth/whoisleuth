import { getContext } from 'svelte';
import type { CommandShell } from '../../../packages/analysis/command-argument.mts';

export const COMMAND_SHELL = Symbol('command-shell');
export type ShellPreference = { value: CommandShell };

export function commandShell(): ShellPreference {
  return getContext<ShellPreference>(COMMAND_SHELL);
}
