import { commandTerms, matchesCommandTerms, matchingTasks, suggestTerm } from '../../../packages/analysis/command-search.mts';
import { PUBLIC_CLI_INDEX } from './generated/public-cli-index.ts';
import { CLI_REFERENCE_NETWORK_LABELS } from './public-cli-sections.ts';

const commands = PUBLIC_CLI_INDEX.commands;
const dictionary = new Set(commands.flatMap(item => [item.id, ...item.options.split(' ')]));
const index = commands.map(item => ({
  item,
  options: item.options.split(' '),
  text: [item.id, item.group, item.summary, ...item.tasks, item.options, CLI_REFERENCE_NETWORK_LABELS[item.networkEffect],
    item.networkDefault, ...PUBLIC_CLI_INDEX.examples.filter(e => e.command === item.id).map(e => e.input + ' ' + e.output)]
    .join(' ').toLowerCase(),
}));

export function findCommands(query: string) {
  const terms = commandTerms(query);
  return index.filter(({text, options}) => matchesCommandTerms(terms, text, options)).map(({item}) => item);
}

/** The jobs of one command that the search names, shown beside its result. */
export function matchedCommandTasks(query: string, tasks: readonly string[]) {
  return matchingTasks(commandTerms(query), tasks);
}

export function suggestCommand(query: string) {
  return suggestTerm(query, dictionary);
}
