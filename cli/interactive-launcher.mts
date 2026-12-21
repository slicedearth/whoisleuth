import { classifyQuery, isDirectLookupTarget } from '../lib/classify.mts';
import { boundedCliErrorMessage, CliUsageError } from './errors.mts';
import {
  INVESTIGATION_PLAN_RECIPE_LABELS,
  INVESTIGATION_PLAN_RECIPES,
} from './investigation-plan.mts';
import { buildCliLookupPlan, formatCliLookupPlan } from './lookup-plan.mts';
import {
  canBrowseLookup,
  type LookupBrowserInput,
  type LookupBrowserOutput,
} from './lookup-browser.mts';
import type { TerminalEnvironment } from './terminal-presentation.mts';
import { MAX_INTERACTIVE_ANSWER_BYTES, MAX_INTERACTIVE_ANSWER_SCALARS, boundedInteractiveAnswer, readBoundedInteractiveLine } from './terminal-input.mts';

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

function canLaunchInteractiveCli(
  input: InteractiveLauncherInput | null | undefined,
  output: InteractiveLauncherOutput | null | undefined,
  environment: TerminalEnvironment = process.env,
): boolean {
  return input?.isTTY === true
    && canBrowseLookup(input, output, environment);
}

async function launchInteractiveCli(options: InteractiveLauncherOptions): Promise<string[] | null> {
  const environment = options.environment || process.env;
  if (!canLaunchInteractiveCli(options.input, options.output, environment)) {
    throw new CliUsageError('Interactive launch requires terminal input and output.');
  }
  if (options.signal?.aborted) throw options.signal.reason || new DOMException('Aborted', 'AbortError');

  const question = options.question || ((prompt: string) => readBoundedInteractiveLine(prompt, options));

  const ask = async (prompt: string) => boundedInteractiveAnswer(await question(prompt));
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
  write([
      'WHOISleuth interactive launch',
      '',
      'Collect after checking the plan',
      '  1  Fast Lookup · registration and DNS',
      '  2  Deep Lookup · includes website and TLS checks',
      '',
      'Work offline',
      '  3  Build an investigation workflow plan',
      '  4  List commands',
      '  5  Browse a saved Lookup',
      '  6  Compare two saved Lookups',
      '  7  Review certificate-log proof files',
      '  8  Review timestamp-token files',
      '  9  Check one Case claim in a local evidence ZIP',
      '',
      '  q  Exit',
      '',
    ].join('\n'));
  const selection = await promptUntilValid('Select [1-9, q]: ',
    value => /^(?:[1-9]|q|quit|exit)?$/iu.test(value), 'Choose a listed number or q.');
  if (!/^[1-9]$/u.test(selection)) return leave();
  if (selection === '4') return ['commands'];
  if (selection === '7' || selection === '8') return ['review-evidence', '--assist-proof', selection === '7' ? 'ct' : 'timestamp'];
  if (selection === '9') {
    const archive = await ask('Evidence package ZIP file: ');
    if (!archive || archive === '-') throw new CliUsageError('Choose a named local evidence package ZIP file.');
    return ['verify-artifact', '--package', '--pick-claim', '--', archive];
  }
  if (selection === '5' || selection === '6') {
    write('Use the original CLI Lookup JSON, not a browser replay export.\n');
    const left = await ask(selection === '5' ? 'Saved Lookup file: ' : 'Earlier or left Lookup file: ');
    if (!left || left === '-') throw new CliUsageError('Choose a named saved Lookup file.');
    if (selection === '5') return ['view', '--browse', '--', left];
    const right = await ask('Later or right Lookup file: ');
    if (!right || right === '-') throw new CliUsageError('Choose a second named saved Lookup file.');
    return ['diff', '--browse', '--', left, right];
  }
  if (selection === '3') {
    write(`\n${INVESTIGATION_PLAN_RECIPES.map((recipe, index) => `  ${index + 1}  ${INVESTIGATION_PLAN_RECIPE_LABELS[recipe]}`).join('\n')}\n\n`);
    const recipeSelection = await promptUntilValid(`Workflow [1-${INVESTIGATION_PLAN_RECIPES.length}]: `,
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
  write(`\n${formatCliLookupPlan(plan)}\n`);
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
