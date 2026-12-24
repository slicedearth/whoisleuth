import { openFileForInspection } from '../lib/bounded-file.mts';
import { classifyQuery, isDirectLookupTarget } from '../lib/classify.mts';
import { boundedCliErrorMessage, CliUsageError } from './errors.mts';
import { CLI_COMMAND_REGISTRY, HELP_COMMANDS_BY_GROUP, commandDefinition, commandNetworkLabel, commandPurpose, isCliCommand, type CliHelpGroup } from './command-reference.mts';
import { selectCliCommands } from './command-catalogue.mts';
import { clipTerminalLine } from './lookup-browser-view.mts';
import {
  INVESTIGATION_PLAN_RECIPE_LABELS,
  INVESTIGATION_PLAN_RECIPES,
} from './investigation-plan.mts';
import { buildCliLookupPlan, presentLookupPlan } from './lookup-plan.mts';
import {
  canBrowseLookup,
  type LookupBrowserInput,
  type LookupBrowserOutput,
} from './lookup-browser.mts';
import { terminalPresentation, tone, wrapTerminalOutput, type TerminalEnvironment } from './terminal-presentation.mts';
import { MAX_INTERACTIVE_ANSWER_BYTES, MAX_INTERACTIVE_ANSWER_SCALARS, boundedInteractiveAnswer, interactivePath, readBoundedInteractiveLine } from './terminal-input.mts';

type InteractiveLauncherInput = LookupBrowserInput;

type InteractiveLauncherOutput = LookupBrowserOutput;

type InteractiveQuestion = (prompt: string) => Promise<string>;

type InteractiveLauncherOptions = Readonly<{
  input: InteractiveLauncherInput;
  output: InteractiveLauncherOutput;
  environment?: TerminalEnvironment;
  signal?: AbortSignal;
  question?: InteractiveQuestion;
}>;

const GROUPS: ReadonlyMap<string, CliHelpGroup> = new Map([
  ['i', 'investigate'], ['r', 'respond'], ['a', 'assure'], ['u', 'utilities'],
]);

// Templates describe the next step only. Neither a search term nor a later
// answer can enter the equivalent command. Lookup starts with an offline plan.
type Choice = readonly [key: string, label: string, group: string, template: string | null, detail?: string];
const PLAN = 'Lookup · confirm before collecting';
const OFFLINE = 'Plan and discover · offline';
const REVIEW = 'Review saved evidence · offline';
const HELP = 'Command help · offline';
const ACTIONS: readonly Choice[] = [
  ['1', 'Fast Lookup · registration first', PLAN, 'lookup "<target>" --fast --plan', ', DNS fallback for domains'],
  ['2', 'Deep Lookup · more sources', PLAN, 'lookup "<target>" --deep --plan', ', including website and TLS'],
  ['3', 'Workflow plan', OFFLINE, 'workflow-plan "<recipe>" "<subject>"'],
  ['4', 'List commands', OFFLINE, 'commands'],
  ['5', 'Browse a saved Lookup', REVIEW, 'view --browse -- "<file>"'],
  ['6', 'Compare two saved Lookups', REVIEW, 'diff --browse -- "<left>" "<right>"'],
  ['7', 'Certificate-log proof files', REVIEW, 'review-evidence --assist-proof ct'],
  ['8', 'Timestamp proof files', REVIEW, 'review-evidence --assist-proof timestamp'],
  ['9', 'Check a Case claim', REVIEW, 'verify-artifact --package --pick-claim -- "<zip>"'],
  ['v', 'Verify a file', REVIEW, 'verify-artifact -- "<file>"\nFor ZIP, add --package before --'],
  ['b', 'Build command · preview only', HELP, null],
  ['s', 'Search by task, format or flag', HELP, 'commands --find "<term>"'],
  ...Array.from(GROUPS, ([key, group]) => [key, 'Help · ' + group, HELP, 'commands --group ' + group] as const),
  ['q', 'Exit', HELP, null],
];

function launcherRows(choices: readonly Choice[], index: number, height: number, width: number, color: boolean) {
  const rows: { label: string; heading: string }[] = [];
  let current = 0;
  for (const [slot, [key, label, group, , detail = '']] of choices.entries()) {
    const heading = tone(clipTerminalLine(group, width), 'info', color);
    if (group !== choices[slot - 1]?.[2]) rows.push({ label: heading, heading });
    const selected = slot === index;
    if (selected) current = rows.length;
    const item = clipTerminalLine(`${selected ? '›' : ' '} ${key.length === 1 ? key + '  ' : ''}${label}${width >= 65 ? detail : ''}`, width);
    rows.push({ label: selected ? tone(item, 'accent', color) : item, heading });
  }
  if (!rows.length) return { lines: ['No matches. Backspace to edit.'], clipped: false };
  // Repeat a clipped heading at the top when scrolling inside a group.
  const start = Math.max(0, Math.min(rows.length - height, current - Math.floor(height / 2)));
  const visible = rows.slice(start, start + height);
  if (visible.length > 1 && current > start && visible[0]!.label !== visible[0]!.heading) {
    if (visible[1]!.label === visible[1]!.heading) visible.shift();
    else visible[0] = { ...visible[0]!, label: visible[0]!.heading };
  }
  if (visible.at(-1)!.label === visible.at(-1)!.heading) visible.pop();
  return { lines: visible.map(row => row.label), clipped: rows.length > height };
}

/** Search the installed catalogue, but never execute a command selected by text. */
async function navigateLauncher(options: InteractiveLauncherOptions): Promise<string> {
  const { output } = options;
  const { color } = terminalPresentation(output, true, options.environment);
  let query = '';
  let index = 0;
  let choices = ACTIONS;
  const render = (text: string, movement: number) => {
    const next = text.trim().toLowerCase();
    if (next !== query) {
      query = next;
      index = 0;
      const shortcut = ACTIONS.find(([key]) => key === (query === 'quit' || query === 'exit' ? 'q' : query));
      const actions = ACTIONS.filter(([, label, group]) => label.toLowerCase().includes(query) || group.toLowerCase().includes(query));
      const matches = query ? selectCliCommands(CLI_COMMAND_REGISTRY, { common: false, group: null, mode: null, find: query }) : [];
      choices = shortcut ? [shortcut] : [
        ...actions,
        ...matches.map(command => [command, `Help · ${command} · ${commandPurpose(command)}`,
          'Help · ' + commandDefinition(command).help.group, command + ' --help'] as const),
      ];
    }
    const width = Math.max(1, Math.min(160, (output.columns ?? 80) - 1));
    if (choices.length) index = (index + movement + choices.length) % choices.length;
    const controls = 'Type to filter · ↑↓ move · Enter open';
    const wide = width >= 64;
    const choice = choices[index];
    const hint = choice?.[3] ? 'Equivalent: whoisleuth ' + choice[3]
      : choice?.[0] === 'b' ? 'Preview only · nothing runs' : 'No command selected';
    const preview = wrapTerminalOutput(hint, Math.max(1, width - 2)).split('\n');
    const exit = 'Esc cancel · q + Enter quit';
    const prompt = '› Select: ' + (choices.length ? text : '…');
    const footer = wide ? [exit + '   ' + prompt] : [exit, prompt];
    const height = Math.max(1, Math.min(80, output.rows ?? 24) - (wide ? 1 : 2) - preview.length - footer.length);
    const menu = launcherRows(choices, index, height, width, color);
    const title = 'WHOISleuth' + (query || menu.clipped ? ` · ${choices.length ? index + 1 : 0}/${choices.length}` : '');
    const heading = wide ? [title + '   ' + controls] : [title, controls];
    const frame = [
      ...heading.map(line => tone(clipTerminalLine(line, width), 'accent', color)),
      ...menu.lines,
      ...preview.map((line, i) => tone(clipTerminalLine((i ? '  ' : '─ ') + line, width), 'info', color)),
      ...footer.map(line => clipTerminalLine(line, width)),
    ].join('\n');
    output.write('\u001b[2J\u001b[H' + frame);
  };
  try {
    output.write('\u001b[?1049h');
    return await readBoundedInteractiveLine('', { ...options, navigation: {
      render, select: () => choices[index]?.[0] ?? null,
      listen: callback => output.on?.('resize', callback),
      unlisten: callback => output.off?.('resize', callback),
    } });
  } finally {
    output.write('\u001b[?1049l');
  }
}

function launchMenu(output: InteractiveLauncherOutput): string {
  if ((output.columns ?? 80) < 66 || (output.rows ?? 24) < 24) return [
    'WHOISleuth · check plan before Lookup',
    ' 1 Fast Lookup      2 Deep Lookup',
    'Work offline',
    ' 3 Workflow plan    4 List commands',
    ' 5 Browse Lookup    6 Compare Lookups',
    ' 7 Log proof        8 Timestamp proof',
    ' 9 Check a claim    v Verify a file',
    'Command help',
    ' i Investigate      r Respond',
    ' a Assure           u Utilities',
    ' b Build command   s Search   q Exit',
    '',
  ].join('\n');
  return [
    'WHOISleuth interactive launch',
    ...launcherRows(ACTIONS, -1, 22, (output.columns ?? 80) - 1, false).lines,
    '',
  ].join('\n');
}

/** Keep each command with its request label and summary on the same page. */
function commandPages(group: CliHelpGroup, output: InteractiveLauncherOutput): string[][] {
  const width = Math.max(39, Math.min(160, (output.columns ?? 80) - 1));
  const height = Math.max(9, Math.min(80, (output.rows ?? 24) - 3));
  let page: string[] = [];
  const pages = [page];
  for (const [index, command] of HELP_COMMANDS_BY_GROUP[group].entries()) {
    const title = `${String(index + 1).padStart(2)}  ${command} [${commandNetworkLabel(command)}]`;
    const lines = wrapTerminalOutput(`${title}\n    ${commandPurpose(command)}`, width).split('\n');
    if (page.length + lines.length > height) {
      page = [];
      pages.push(page);
    }
    page.push(...lines);
  }
  return pages;
}

function canLaunchInteractiveCli(
  input: InteractiveLauncherInput | null | undefined,
  output: InteractiveLauncherOutput | null | undefined,
  environment: TerminalEnvironment = process.env,
): boolean {
  return input?.isTTY === true
    && canBrowseLookup(input, output, environment);
}

/** Route by the local ZIP header, never the filename. The prefix is not
 * evidence: the chosen verifier reads and validates the entire input afresh. */
async function savedFileCommand(path: string, signal?: AbortSignal): Promise<string[]> {
  try {
    const { handle, before } = await openFileForInspection(path, 'Saved file', signal ? { signal } : {});
    try {
      if (!before.isFile() || before.size === 0n) throw new CliUsageError('Choose a non-empty regular file.');
      const header = Buffer.alloc(4);
      let offset = 0;
      while (offset < header.length && offset < before.size) {
        signal?.throwIfAborted();
        const { bytesRead } = await handle.read(header, offset, header.length - offset, offset);
        if (!bytesRead) throw new CliUsageError('The saved file changed. Select it again.');
        offset += bytesRead;
      }
      const zip = offset === header.length && header.readUInt32LE() === 0x04034b50;
      return ['verify-artifact', ...(zip ? ['--package'] : []), '--', path];
    } finally {
      await handle.close();
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError('Could not open the saved file. Choose a readable local file, not a link or folder.');
  }
}

async function launchInteractiveCli(options: InteractiveLauncherOptions): Promise<string[] | null> {
  const environment = options.environment || process.env;
  if (!canLaunchInteractiveCli(options.input, options.output, environment)) {
    throw new CliUsageError('Interactive launch requires terminal input and output.');
  }
  if (options.signal?.aborted) throw options.signal.reason || new DOMException('Aborted', 'AbortError');

  const question = options.question || ((prompt: string) => readBoundedInteractiveLine(prompt, options));

  const ask = async (prompt: string) => boundedInteractiveAnswer(await question('› ' + prompt));
  const write = (value: string) => options.output.write(value);
  async function promptUntilValid(prompt: string, accepts: (value: string) => boolean, hint: string) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const value = await ask(prompt);
      if (accepts(value)) return value;
      if (attempt < 3) write(`${hint}\n`);
    }
    throw new CliUsageError(hint);
  }
  const leave = () => {
    write('Closed without starting collection.\n');
    return null;
  };
  let selection: string;
  for (;;) {
    if (options.question) {
      write(launchMenu(options.output));
      selection = (await promptUntilValid('Select a number or letter: ',
        value => ACTIONS.some(([key]) => key === value.toLowerCase()) || /^(?:quit|exit)?$/iu.test(value),
        'Choose a listed number or letter, or q to quit.')).toLowerCase();
    } else selection = await navigateLauncher(options);
    if (isCliCommand(selection)) return [selection, '--help'];
    const group = GROUPS.get(selection);
    if (!group) break;
    const commands = HELP_COMMANDS_BY_GROUP[group];
    const pages = commandPages(group, options.output);
    let page = 0;
    for (;;) {
      write(`\nHelp · ${group} · ${page + 1}/${pages.length}\n${pages[page]!.join('\n')}\n`);
      const choice = (await promptUntilValid(`No.  ${pages.length > 1 ? 'n/p page  ' : ''}Enter back  q exit: `,
        value => /^[bq]?$/iu.test(value) || (pages.length > 1 && /^[np]$/iu.test(value))
          || (/^[1-9]\d*$/u.test(value) && Number(value) <= commands.length),
        'Choose a listed number for help, Enter to go back or q to quit.')).toLowerCase();
      if (!choice || choice === 'b') break;
      if (choice === 'q') return leave();
      if (choice === 'n' || choice === 'p') page = (page + (choice === 'n' ? 1 : -1) + pages.length) % pages.length;
      else return [commands[Number(choice) - 1]!, '--help'];
    }
  }
  if (selection === 'b') {
    const { previewInteractiveCommand } = await import('./interactive-command.mts');
    await previewInteractiveCommand(ask, options.output);
    return null;
  }
  if (selection === 's') {
    const term = await ask('Search (for example, --browse): ');
    return term ? ['commands', '--find', term] : leave();
  }
  if (selection === 'v') {
    const path = interactivePath(await ask('Saved file (Enter to cancel): '));
    if (!path) return leave();
    if (path === '-') throw new CliUsageError('Choose a named local file.');
    return savedFileCommand(path, options.signal);
  }
  if (!/^[1-9]$/u.test(selection)) return leave();
  if (selection === '4') return ['commands'];
  if (selection === '7' || selection === '8') return ['review-evidence', '--assist-proof', selection === '7' ? 'ct' : 'timestamp'];
  if (selection === '9') {
    const archive = interactivePath(await ask('Evidence package ZIP file: '));
    if (!archive || archive === '-') throw new CliUsageError('Choose a named local evidence package ZIP file.');
    return ['verify-artifact', '--package', '--pick-claim', '--', archive];
  }
  if (selection === '5' || selection === '6') {
    write(selection === '5' ? 'Choose a saved CLI Lookup or a portable Lookup evidence export.\n'
      : 'Choose two saved domain Lookups or two evidence exports of the same target. Do not mix formats.\n');
    const left = interactivePath(await ask(selection === '5' ? 'Saved Lookup file: ' : 'Earlier or left Lookup file: '));
    if (!left || left === '-') throw new CliUsageError('Choose a named saved Lookup file.');
    if (selection === '5') return ['view', '--browse', '--', left];
    const right = interactivePath(await ask('Later or right Lookup file: '));
    if (!right || right === '-') throw new CliUsageError('Choose a second named saved Lookup file.');
    return ['diff', '--browse', '--', left, right];
  }
  if (selection === '3') {
    write(`\n${INVESTIGATION_PLAN_RECIPES.map((recipe, index) => `  ${index + 1}  ${INVESTIGATION_PLAN_RECIPE_LABELS[recipe]}`).join('\n')}\n\n`);
    const recipeSelection = await promptUntilValid(`[1-${INVESTIGATION_PLAN_RECIPES.length}] Workflow: `,
      value => /^[1-9]\d*$/u.test(value) && Number(value) <= INVESTIGATION_PLAN_RECIPES.length, 'Choose one listed workflow number.');
    const recipe = INVESTIGATION_PLAN_RECIPES[Number(recipeSelection) - 1];
    if (!recipe) throw new CliUsageError('Choose one listed workflow number.');
    const subject = await ask('Domain or brand subject: ');
    if (!subject) throw new CliUsageError('A workflow plan requires one domain or brand subject.');
    return ['workflow-plan', recipe, subject];
  }
  const query = await promptUntilValid('Domain, IP address, or ASN: ', value => isDirectLookupTarget(value),
    'Enter an unambiguous domain with a recognised public suffix, public IP, or ASN.');
  const deep = selection === '2';
  let classified;
  try {
    classified = classifyQuery(query);
  } catch (error) {
    throw new CliUsageError(boundedCliErrorMessage(error, 'Invalid Lookup target'));
  }
  const plan = buildCliLookupPlan(query, classified, deep);
  write(`\n${presentLookupPlan(plan, terminalPresentation(options.output, true, environment))}\n`);
  const confirmed = (await ask('Start this collection and open the evidence browser? [y/N] ')).toLowerCase();
  if (confirmed !== 'y' && confirmed !== 'yes') return leave();
  return ['lookup', query, deep ? '--deep' : '--fast', '--browse'];
}

export {
  MAX_INTERACTIVE_ANSWER_BYTES,
  MAX_INTERACTIVE_ANSWER_SCALARS,
  boundedInteractiveAnswer,
  canLaunchInteractiveCli,
  launchInteractiveCli,
  readBoundedInteractiveLine,
};
export type {
  InteractiveLauncherInput,
  InteractiveLauncherOptions,
  InteractiveLauncherOutput,
  InteractiveQuestion,
};
