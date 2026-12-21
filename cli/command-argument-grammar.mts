import { CliUsageError } from './errors.mts';
import { commandDefinition, type CliCommand } from './command-reference.mts';
import type { COMMON_OPTIONS } from './command-definition.mts';
import type { COMMAND_SEEDS } from './command-seeds.mts';
import type { SelectedCliFile } from './invocation-files.mts';
import { CliGrammarError, parseCliGrammar, type ParsedCommandArguments as ParsedGrammarArguments } from '../packages/analysis/cli-argument-grammar.mts';

/** Command parsers read their declared options plus common output controls.
 * Shared helpers use the default union; runtime grammar still admits input. */
export type ParsedCommandArguments<Command extends CliCommand = CliCommand> = ParsedGrammarArguments<
  CliCommand,
  (typeof COMMAND_SEEDS)[Command]['options'][number] | (typeof COMMON_OPTIONS)[number]
>;

export function parseCommandArguments<Command extends CliCommand>(command: Command, argv: readonly string[]): ParsedCommandArguments<Command> {
  try { return parseCliGrammar(command, commandDefinition(command).grammar, argv); }
  catch (cause) {
    if (cause instanceof CliGrammarError) {
      // Use only known, request-free invocations. Never complete an example
      // with a pasted target, file name or unrecognised option.
      const hint = command === 'lookup' ? 'whoisleuth lookup example.test --plan' : `whoisleuth ${command} --help`;
      throw new CliUsageError(cause.message.includes('whoisleuth ') ? cause.message : `${cause.message} Try "${hint}".`);
    }
    throw cause;
  }
}

export function selectedCliFiles(parsed: ParsedCommandArguments): SelectedCliFile[] {
  const { grammar } = commandDefinition(parsed.command);
  const files: SelectedCliFile[] = [];
  for (const spec of grammar.positionals) {
    if (spec.valueKind !== 'file') continue;
    for (const path of parsed.positionalValues(spec.name)) if (path !== '-') files.push({ path, role: spec.name });
  }
  for (const spec of grammar.options) {
    if (spec.valueKind !== 'file') continue;
    for (const path of parsed.optionValues(spec.option as Parameters<ParsedCommandArguments['optionValues']>[0])) {
      files.push({ path, role: spec.option });
    }
  }
  return files;
}
