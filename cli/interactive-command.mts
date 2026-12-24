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
import { wrapTerminalOutput, type WritableTerminal } from './terminal-presentation.mts';

type Display = (value: string) => void;

async function chooseCommand(ask: InteractiveQuestion, write: Display): Promise<CliCommand | null> {
  let matches: readonly CliCommand[] = ['lookup', 'view', 'diff'];
  for (let attempt = 0; attempt < 8; attempt++) {
    for (const [i, command] of matches.slice(0, 9).entries()) {
      write(`${i + 1}  ${command} · ${commandDefinition(command).help.summary}\n`);
    }
    if (matches.length > 9) write('Showing the first nine. Type a more specific term to narrow the list.\n');
    write('Enter selects · Esc or q cancels\n');
    const value = (await ask('Number, command or search term: ')).toLowerCase();
    if (!value || value === 'q') return null;
    if (isCliCommand(value)) return value;
    if (/^[1-9]$/u.test(value) && Number(value) <= matches.length) return matches[Number(value) - 1]!;
    matches = selectCliCommands(CLI_COMMAND_REGISTRY, { common: false, group: null, mode: null, find: value });
    if (!matches.length) write('No match. Try lookup, view or diff.\n');
  }
  throw new CliUsageError('Choose one command from the installed catalogue.');
}

async function promptPositionals(command: CliCommand, ask: InteractiveQuestion, write: Display) {
  const values: string[] = [];
  const summary: string[] = [];
  for (const spec of commandDefinition(command).grammar.positionals) {
    const start = values.length;
    if (spec.values.length) write(`Choices: ${spec.values.join(', ')}\n`);
    for (let i = 0; i < spec.maximum; i++) {
      const optional = i >= spec.minimum;
      const hint = spec.inputSource === 'argv_or_stdin' ? 'Enter for stdin' : optional ? 'Enter to skip' : 'required';
      const number = spec.maximum > 1 ? ` ${i + 1}/${spec.maximum}` : '';
      const progress = i ? [...summary, spec.name + ' ×' + i] : summary;
      if (progress.length) write(`Arguments: ${progress.join(', ')}\n`);
      const answer = await ask(`${spec.name}${number} (${hint}): `);
      if (answer === 'q') return null;
      if (!answer && optional) break;
      if (!answer || (spec.values.length && !spec.values.includes(answer))) {
        throw new CliUsageError(`Choose a valid ${spec.name} for ${command}.`);
      }
      values.push(spec.valueKind === 'file' ? interactivePath(answer) : answer);
    }
    const count = values.length - start;
    const provided = spec.valueKind === 'enum' ? values.slice(start).join(', ') : count > 1 ? '×' + count : 'set';
    summary.push(`${spec.name} ${count ? provided : spec.inputSource === 'argv_or_stdin' ? 'stdin' : 'skipped'}`);
  }
  return { values, summary };
}

function optionColumns(flags: string[], width: number): string {
  if (!flags.length) return 'Available: none\n';
  const cell = Math.max(...flags.map(flag => flag.length)) + 2;
  const columns = Math.max(1, Math.floor(width / cell));
  const lines = ['Available:'];
  for (let i = 0; i < flags.length; i += columns) {
    lines.push(flags.slice(i, i + columns).map(flag => '  ' + flag.padEnd(cell - 2)).join('').trimEnd());
  }
  return lines.join('\n') + '\n';
}

/** Construct literal arguments only. Never hand a preview back to the command dispatcher. */
export async function previewInteractiveCommand(ask: InteractiveQuestion, output: WritableTerminal): Promise<void> {
  const width = () => Math.max(39, Math.min(159, (output.columns ?? 80) - 1));
  const write = (value: string) => output.write(wrapTerminalOutput(value, width()));
  write('Build a command offline · preview only\nValues appear on screen. Do not enter secrets.\n');
  const command = await chooseCommand(ask, write);
  if (!command) return;
  const { grammar, reference, documentation } = commandDefinition(command);
  write(`${command} [${commandNetworkLabel(command)}] · ${reference.description}\n`);
  if (documentation.planSupport) write('Choose --plan for a no-request preflight.\n');
  const defaultShell = process.platform === 'win32' ? 'powershell' : 'posix';
  const shell = (await ask(`Shell: posix or powershell [${defaultShell}]: `)).toLowerCase() || defaultShell;
  if (shell === 'q') return;
  if (shell !== 'posix' && shell !== 'powershell') throw new CliUsageError('Choose posix or powershell for shell-safe quoting.');
  const inputs = await promptPositionals(command, ask, write);
  if (!inputs) return;
  const positionals = inputs.values;
  const available = grammar.options.filter(isBuildableCliOption);
  const selections: { option: string; value: string }[] = [];
  const preview = (options: Record<string, string[]>, shell: CommandShell) => {
    const built = buildCliCommand(command, grammar, { positionals, options, shell });
    // Some operations have additional command-owned checks beyond the grammar.
    parseCliArguments([command, ...built.args]);
    const effect = cliInvocationNetworkEffect(command, built.args);
    write(`\nPreview only · ${shell === 'powershell' ? 'PowerShell' : 'POSIX shell'} · nothing executed\n`);
    write(`If run: ${effect === 'network' ? 'network requests possible' : 'offline'}. See "whoisleuth ${command} --help" for limits.\n`);
    output.write(built.command + '\n');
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
    write(optionColumns(compatible.map(item => item.option), width()));
    // Repeat only grammar labels and counts, not paths, targets or free-text values.
    write(`Draft: ${command} · ${shell}\nArguments: ${inputs.summary.join(', ') || 'none'}\n`);
    const selected = Object.entries(options).map(([flag, entries]) => entries.length > 1 ? flag + ' ×' + entries.length : flag);
    write(`Selected: ${selected.join(' ') || 'none'}\n`);
    if (needed.length) write(`Needed: ${[...new Set(needed)].join(', ')}\n`);
    write('Enter previews · Esc or q cancels\n');
    const choice = await ask('Option or undo: ');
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
    if (value === 'q') return;
    if (spec.arity && !value) continue;
    if (blocked.has(`${spec.option}=${value}`) || (spec.valueKind === 'enum' && !spec.values.includes(value))) {
      write('Choose a listed value compatible with your selections.\n');
      continue;
    }
    selections.push({ option: spec.option, value: spec.valueKind === 'file' ? interactivePath(value) : value });
  }
  throw new CliUsageError('The command builder reached its bounded selection limit. Nothing ran.');
}
