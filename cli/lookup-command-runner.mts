import { formatJsonDocument } from '../packages/interchange/json-output.mts';
import { classifyQuery } from '../lib/classify.mts';
import type { CliArguments } from './arguments.mts';
import { CliUsageError } from './errors.mts';
import EXIT_CODES from './exit-codes.mts';
import { buildCliLookupPlan, formatCliLookupPlan, presentLookupPlan } from './lookup-plan.mts';
import { plainLookupPlan } from './formatters/lookup-reading.mts';
import { createCliProgressEvents } from './progress-events.mts';
import type { CliCommandContext, LookupDependency } from './runner-types.mts';
import type { BoundedTextStream } from './bulk.mts';
import type { TerminalEnvironment } from './terminal-presentation.mts';
import { browseRestriction } from './terminal-input.mts';
import type { browseLookupOperation, canBrowseLookup } from './lookup-browser.mts';
import type { writePrivateFile } from './output-file.mts';
import { prepareLookupCollectionTarget, prepareSelectedLookupUrl } from '../packages/evidence/lookup-target.mts';

export type LookupCommandDependencies = {
  stdin?: BoundedTextStream;
  environment?: TerminalEnvironment;
  now?: () => string;
  signal?: AbortSignal;
  classifyQuery?: typeof classifyQuery;
  runUnifiedLookup?: LookupDependency;
  canBrowseLookup?: typeof canBrowseLookup;
  browseLookupOperation?: typeof browseLookupOperation;
  writePrivateFile?: typeof writePrivateFile;
  loadEvidenceExport?: () => Promise<typeof import('../lib/evidence-export.mts')>;
};

export type LookupCommandArguments = Extract<CliArguments, { action: 'lookup' }>;

async function runLookupCommand(
  args: LookupCommandArguments,
  dependencies: LookupCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  if (args.browse === true) {
    if (!args.query) throw new CliUsageError('--browse requires a positional target because interactive stdin is reserved for navigation.');
    const input = dependencies.stdin ?? process.stdin;
    const environment = dependencies.environment ?? process.env;
    const supported = dependencies.canBrowseLookup?.(input, context.stdout, environment);
    const restriction = browseRestriction(input, context.stdout, environment);
    if (!(supported ?? !restriction)) throw new CliUsageError(restriction ?? '--browse requires interactive terminal input and output.');
  }
  const eventProgress = createCliProgressEvents(context.stderr, {
    command: 'lookup',
    enabled: args.events,
    ...(dependencies.now ? { now: dependencies.now } : {}),
  });
  context.setEventProgress(eventProgress);
  eventProgress.emit({ event: 'started' });
  const input = args.query || await context.readSingleInput();
  if (!input) throw new CliUsageError('lookup requires one domain, IP address, or ASN as an argument or on stdin.', 'missing_input');
  const classify = dependencies.classifyQuery || classifyQuery;
  let classified;
  let query: string;
  let selectedUrl: string | undefined;
  try {
    query = prepareLookupCollectionTarget(input);
    classified = classify(query);
    if (args.exactUrl) {
      if (!args.deep || classified.type !== 'domain') throw new TypeError();
      selectedUrl = prepareSelectedLookupUrl(input, classified.inputHostname);
    }
  } catch {
    throw new CliUsageError(args.exactUrl ? '--exact-url requires --deep and an HTTP(S) domain URL without credentials or a custom port.' : 'Invalid domain, IP address, ASN or credential-free HTTP(S) URL.');
  }
  if ((args.output === 'markdown' || args.output === 'html') && classified.type !== 'domain') {
    throw new CliUsageError('Markdown and HTML reports support domain lookups only.');
  }

  if (args.plan) {
    const plan = buildCliLookupPlan(query, classified, args.deep, Boolean(selectedUrl));
    if (args.output === 'json') context.writeStdout(formatJsonDocument(plan));
    else if (args.reading) {
      context.writeStdout(context.terminal(args.reading === 'plain' ? plainLookupPlan(plan) : formatCliLookupPlan(plan), args.color));
    } else context.writeStdout(presentLookupPlan(plan, context.presentation(args.color)));
    return EXIT_CODES.SUCCESS;
  }
  const { runLookupCollection } = await import('./lookup-collection-runner.mts');
  return runLookupCollection(args, dependencies, context, { query, classified, selectedUrl }, eventProgress);
}

export { runLookupCommand };
