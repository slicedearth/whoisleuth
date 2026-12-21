import { buildCliCommand, isBuildableCliOption, type CommandShell } from '../packages/analysis/cli-command-builder.mts';
import { CliGrammarError } from '../packages/analysis/cli-argument-grammar.mts';
import { MAX_CLI_ARGUMENTS } from '../packages/contracts/cli-grammar.mts';
import { parseCliArguments } from './arguments.mts';
import { selectCliCommands } from './command-catalogue.mts';
import {
  CLI_COMMAND_REGISTRY, cliInvocationNetworkEffect, commandDefinition, commandNetworkLabel, isCliCommand,
  type CliCommand,
} from './command-reference.mts';
import { optionExclusions } from './completion.mts';
import { CliUsageError } from './errors.mts';
import type { InteractiveQuestion } from './interactive-launcher.mts';
import { optionGuide } from './option-guide.mts';
import { interactivePath } from './terminal-input.mts';

type Display = (value: string) => void;

async function chooseCommand(ask: InteractiveQuestion, write: Display): Promise<CliCommand | null> {
  let matches: readonly CliCommand[] = [];
  for (let attempt = 0; attempt < 8; attempt++) {
    const value = (await ask('Command, search term or listed number (Enter cancels): ')).toLowerCase();
    if (!value) return null;
    if (isCliCommand(value)) return value;
    if (/^[1-9]$/u.test(value) && Number(value) <= matches.length) return matches[Number(value) - 1]!;
    matches = selectCliCommands(CLI_COMMAND_REGISTRY, { common: false, group: null, mode: null, find: value });
    if (!matches.length) write('No match. Try lookup, view or diff.\n');
    for (const [i, command] of matches.slice(0, 9).entries()) {
      write(`${i + 1}  ${command} · ${commandDefinition(command).help.summary}\n`);
    }
    if (matches.length > 9) write('Showing the first nine. Type a more specific term to narrow the list.\n');
  }
  throw new CliUsageError('Choose one command from the installed catalogue.');
}

async function promptPositionals(command: CliCommand, ask: InteractiveQuestion, write: Display) {
  const values: string[] = [];
  for (const spec of commandDefinition(command).grammar.positionals) {
    if (spec.values.length) write(`Choices: ${spec.values.join(', ')}\n`);
    for (let i = 0; i < spec.maximum; i++) {
      const optional = i >= spec.minimum;
      const hint = spec.inputSource === 'argv_or_stdin' ? 'Enter for stdin' : optional ? 'Enter to skip' : 'required';
      const number = spec.maximum > 1 ? ` ${i + 1}/${spec.maximum}` : '';
      const answer = await ask(`${spec.name}${number} (${hint}): `);
      if (!answer && optional) break;
      if (!answer || (spec.values.length && !spec.values.includes(answer))) {
        throw new CliUsageError(`Choose a valid ${spec.name} for ${command}.`);
      }
      values.push(spec.valueKind === 'file' ? interactivePath(answer) : answer);
    }
  }
  return values;
}

/** Construct literal arguments only. Never hand a preview back to the command dispatcher. */
export async function previewInteractiveCommand(ask: InteractiveQuestion, write: Display): Promise<void> {
  write('Build a command offline · preview only. Values appear on screen. Do not enter secrets.\n');
  const command = await chooseCommand(ask, write);
  if (!command) return;
  const { grammar, reference, documentation } = commandDefinition(command);
  write(`${command} [${commandNetworkLabel(command)}] · ${reference.description}\n`);
  if (documentation.planSupport) write('Choose --plan for a no-request preflight.\n');
  const defaultShell = process.platform === 'win32' ? 'powershell' : 'posix';
  const shell = (await ask(`Shell: posix or powershell [${defaultShell}]: `)).toLowerCase() || defaultShell;
  if (shell !== 'posix' && shell !== 'powershell') throw new CliUsageError('Choose posix or powershell for shell-safe quoting.');
  const positionals = await promptPositionals(command, ask, write);
  const available = grammar.options.filter(isBuildableCliOption);
  const selections: { option: string; value: string }[] = [];
  const preview = (options: Record<string, string[]>, shell: CommandShell) => {
    const built = buildCliCommand(command, grammar, { positionals, options, shell });
    // Some operations have additional command-owned checks beyond the grammar.
    parseCliArguments([command, ...built.args]);
    const effect = cliInvocationNetworkEffect(command, built.args);
    write(`\nPreview only · ${shell === 'powershell' ? 'PowerShell' : 'POSIX shell'} · nothing executed\n`);
    write(`If run: ${effect === 'network' ? 'network requests possible' : 'offline'}. See "whoisleuth ${command} --help" for limits.\n`);
    write(built.command + '\n');
  };
  for (let step = 0; step < MAX_CLI_ARGUMENTS; step++) {
    const options: Record<string, string[]> = {};
    const blocked = new Set<string>();
    for (const { option, value } of selections) {
      (options[option] ??= []).push(value);
      for (const key of [option, `${option}=${value}`]) {
        for (const excluded of optionExclusions(command, key)) blocked.add(excluded);
      }
    }
    const compatible = available.filter(spec => !blocked.has(spec.option)
      && (!options[spec.option] || spec.occurrence === 'repeatable')
      && (positionals.length || !grammar.positionals.some(item => item.requiredWhenOptions.includes(spec.option))));
    const needed = grammar.constraints.flatMap(rule => {
      if (rule.kind === 'required') return rule.options.filter(item => !options[item]);
      if (rule.kind === 'requires_all' && options[rule.option]) return rule.requiredOptions.filter(item => !options[item]);
      if (rule.kind === 'requires_any' && options[rule.option] && !rule.requiredOptions.some(item => options[item])) {
        return [rule.requiredOptions.join(' or ')];
      }
      return [];
    });
    if (selections.length) write(`Selected: ${selections.map(item => item.option).join(' ')}\n`);
    if (needed.length) write(`Needed: ${[...new Set(needed)].join(', ')}\n`);
    write(`Available: ${compatible.map(item => item.option).join(' ') || 'none'}\n`);
    const choice = await ask('Option, undo, q to cancel, or Enter to preview: ');
    if (choice === 'q') return;
    if (choice === 'undo') { selections.pop(); continue; }
    if (!choice) {
      try { preview(options, shell); return; }
      catch (error) {
        if (error instanceof CliGrammarError) {
          write(`Cannot preview: ${error.message} Adjust the options or cancel.\n`);
          continue;
        }
        if (error instanceof CliUsageError) throw new CliUsageError(`The command needs different inputs. Run "whoisleuth ${command} --help".`);
        throw new CliUsageError('Cannot preview this command. Use bounded, visible arguments.');
      }
    }
    const spec = compatible.find(item => item.option === choice || item.option.slice(2) === choice);
    if (!spec) { write('Choose a compatible option from the list.\n'); continue; }
    write(optionGuide(command, spec.option).join('\n') + '\n');
    const value = spec.arity ? await ask('Value (Enter skips this option): ') : '';
    if (spec.arity && !value) continue;
    if (blocked.has(`${spec.option}=${value}`) || (spec.valueKind === 'enum' && !spec.values.includes(value))) {
      write('Choose a listed value compatible with your selections.\n');
      continue;
    }
    selections.push({ option: spec.option, value: spec.valueKind === 'file' ? interactivePath(value) : value });
  }
  throw new CliUsageError('The command builder reached its bounded selection limit. Nothing ran.');
}
