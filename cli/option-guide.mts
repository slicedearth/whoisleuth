import { commandDefinition, commandNetworkLabel, commandOptionHelp, type CliCommand } from './command-reference.mts';
import { optionExclusions } from './completion.mts';
import { CliUsageError } from './errors.mts';

/** Describe only registered options, never the supplied search text. Shared with the preview prompts. */
export function optionGuide(command: CliCommand, key: string): string[] {
  const help = commandOptionHelp(command).find(option => option.option === key);
  if (!help) return [];
  const { grammar } = commandDefinition(command);
  const lines = [help.usage, help.description];
  if (help.defaultDescription) lines.push(`Default: ${help.defaultDescription}.`);
  if (help.repeatable) lines.push('May be repeated.');
  if (help.values.length && !help.usage.includes(help.values.join('|'))) lines.push(`Values: ${help.values.join(', ')}.`);
  for (const range of help.ranges) lines.push(`${range.whenOptionPresent ? 'With ' + range.whenOptionPresent : 'Range'}: ${range.minimum} to ${range.maximum}.`);
  for (const positional of grammar.positionals) {
    if (positional.requiredWhenOptions.includes(key)) lines.push(`Requires a positional ${positional.name}.`);
  }
  for (const rule of grammar.constraints) {
    if (rule.kind === 'required' && rule.options.includes(key)) lines.push('Required for this command.');
    if ((rule.kind === 'requires_any' || rule.kind === 'requires_all') && rule.option === key) {
      lines.push(`Requires: ${rule.requiredOptions.join(rule.kind === 'requires_any' ? ' or ' : ' and ')}.`);
    }
    if (rule.kind === 'value_excludes' && rule.option === key) {
      lines.push(`With ${rule.value}, incompatible with: ${rule.excludedOptions.join(', ')}.`);
    }
  }
  const excluded = optionExclusions(command, key);
  if (excluded.length) lines.push(`Incompatible with: ${excluded.join(', ')}.`);
  return lines;
}

export function explainCommandOption(commands: readonly CliCommand[], key: string): string {
  const sections: string[] = [];
  for (const command of commands) {
    const lines = optionGuide(command, key);
    if (!lines.length) continue;
    const { grammar, reference } = commandDefinition(command);
    const spec = grammar.options.find(option => option.option === key)!;
    const sample = spec.values[0] ?? spec.integerRanges[0]?.minimum
      ?? (spec.valueKind === 'file' ? 'example.json' : key === '--explain' ? '--browse' : 'example');
    const example = reference.example.split('\n').find(line => line.split(/\s+/u).includes(key));
    sections.push([
      `${command} [${commandNetworkLabel(command)}]`,
      ...lines.map(line => '  ' + line),
      example ? `  Example: ${example.trim()}` : `  Example option: ${key}${spec.arity ? ' ' + sample : ''}`,
      `  Full syntax: whoisleuth ${command} --help`,
    ].join('\n'));
  }
  if (!sections.length) throw new CliUsageError('No matching option. Use an exact flag such as --browse, or remove the command filters.');
  return ['Option guide (offline). Examples are not run.', ...sections].join('\n\n') + '\n';
}
