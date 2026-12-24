import { CliUsageError } from './errors.mts';

export const CLI_FAIL_POLICIES = ['source-failure', 'inconclusive', 'danger', 'material-drift'] as const;
export type CliFailPolicy = typeof CLI_FAIL_POLICIES[number];
export const CLI_FAIL_POLICIES_BY_COMMAND = Object.freeze({
  lookup: Object.freeze(['source-failure', 'inconclusive', 'danger']),
  bulk: Object.freeze(['source-failure', 'inconclusive', 'danger']),
  'discover-scan': Object.freeze(['source-failure', 'inconclusive', 'danger']),
  'monitor-once': Object.freeze(['source-failure', 'inconclusive', 'material-drift']),
} as const satisfies Readonly<Record<string, readonly CliFailPolicy[]>>);
export type CliFailPolicyCommand = keyof typeof CLI_FAIL_POLICIES_BY_COMMAND;

export function parseCliFailPolicies(value: unknown, command: CliFailPolicyCommand): CliFailPolicy[] {
  if (typeof value !== 'string' || !value || value.length > 100) throw new CliUsageError('--fail-on requires a comma-separated policy list.');
  const policies = [...new Set(value.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean))];
  const supported = CLI_FAIL_POLICIES_BY_COMMAND[command];
  if (!policies.length || policies.some((item) => !(supported as readonly string[]).includes(item))) {
    throw new CliUsageError(`--fail-on for ${command} supports: ${supported.join(', ')}.`);
  }
  return policies as CliFailPolicy[];
}
