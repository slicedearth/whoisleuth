import { createCliProgressEvents } from './progress-events.mts';
import type { CliArguments } from './arguments.mts';
import { boundedCliErrorMessage, createCliDiagnosticOutput, CliReviewError, CliUsageError } from './errors.mts';
import EXIT_CODES from './exit-codes.mts';
import { formatJsonDocument } from '../packages/interchange/json-output.mts';
import type { WorkflowStepInputs } from './investigation-artifacts.mts';
import type { CliCommand } from './command-reference.mts';
import { createBufferedOutput, formatReopenableJson } from './output-file.mts';
import type { CliWorkflowContext, LookupDependency, CliDependencies } from './runner-types.mts';
import type { BoundedTextStream } from './bulk.mts';
import type { TerminalEnvironment } from './terminal-presentation.mts';
import { boundedInteractiveAnswer, canReadInteractiveLine, interactivePath, readBoundedInteractiveLine } from './terminal-input.mts';
import { WORKFLOW_INLINE_COMMANDS } from './inline-command-families.mts';
import { quoteCommandArgument } from '../packages/analysis/command-argument.mts';
import type { CandidateWatchInput } from '../packages/workspace/candidate-watch-plan.mts';
import { MAX_WATCHLIST_IMPORT_BYTES } from '../packages/contracts/workspace-portability.mts';
import { runDiscriminatedCommandHandler, type DiscriminatedCommandHandlerMap } from './discriminated-command-handlers.mts';

export type WorkflowCommandDependencies = {
  readDomainFeedInput?: (source: string, signal?: AbortSignal) => AsyncIterable<Uint8Array>;
  stdin?: BoundedTextStream;
  environment?: TerminalEnvironment;
  signal?: AbortSignal;
  workflowResumeInput?: string;
  /** The run that was just written ends in a failed step, and the resume reader accepts it. */
  onRetryableWorkflow?: () => void;
  workflowQuestion?: (prompt: string) => Promise<string>;
  runUnifiedLookup?: LookupDependency;
  readExportInput?: (source?: string | null) => string | Promise<string>;
  readArtifactInput?: (source?: string | null) => string | Promise<string>;
  readCompareInput?: (source?: string | null) => string | Promise<string>;
  readSourceReliabilityInput?: (source?: string | null) => string | Promise<string>;
  readDiffInput?: (source: string) => string | Promise<string>;
};

type WorkflowInlineCommand = typeof WORKFLOW_INLINE_COMMANDS[number];
type WorkflowCommandArguments = Extract<CliArguments, { action: WorkflowInlineCommand }>;

async function runMonitorTickCommand(args: Extract<WorkflowCommandArguments, { action: 'monitor-tick' }>, dependencies: WorkflowCommandDependencies, context: CliWorkflowContext): Promise<number> {
  context.setFailureLabel('Local monitoring');
  const events = createCliProgressEvents(context.stderr, { command: 'monitor-tick', enabled: args.events === true, now: context.now });
  context.setEventProgress(events);
  events.emit({ event: 'started' });
  const { readLocalMonitoringPlan, prepareLocalMonitorState, previewLocalMonitorTick, runLocalMonitorTick } = await import('./local-monitor.mts');
  const { MAX_LOCAL_MONITOR_STATE_BYTES } = await import('../packages/contracts/monitoring-plan.mts');
  if (!args.approveNetwork) {
    const raw = dependencies.readArtifactInput ? await dependencies.readArtifactInput(args.source) : await context.readInput(args.source, MAX_WATCHLIST_IMPORT_BYTES, 'Monitoring plan');
    const at = context.now(), plan = readLocalMonitoringPlan(raw, at);
    const preview = args.previewState
      ? previewLocalMonitorTick(plan, await prepareLocalMonitorState(plan, await context.readInput(args.stateSource!, MAX_LOCAL_MONITOR_STATE_BYTES, 'Local monitor state'), at), at)
      : plan;
    if (!args.quiet) context.writeStdout(formatJsonDocument(preview));
    return EXIT_CODES.SUCCESS;
  }
  if (!args.stateSource) throw new CliUsageError('Explicit monitoring execution requires one private --state file.');
  const { prepareLocalDocumentWrite } = await import('./local-document-checkpoint.mts');
  const checkpoint = await prepareLocalDocumentWrite({ destination: args.stateSource, source: args.source, force: true,
    allowSourceReplacement: false, maximumInputBytes: MAX_WATCHLIST_IMPORT_BYTES,
    maximumOutputBytes: MAX_LOCAL_MONITOR_STATE_BYTES, label: 'Monitor state', ...(dependencies.signal ? { signal: dependencies.signal } : {}) });
  let result: Awaited<ReturnType<typeof runLocalMonitorTick>>;
  let dailyLimit: number;
  try {
    const plan = readLocalMonitoringPlan(checkpoint.sourceInput!, context.now());
    dailyLimit = plan.localLimits.maxLookupsPerDay;
    const state = await prepareLocalMonitorState(plan, checkpoint.destinationInput, context.now());
    const lookup = dependencies.runUnifiedLookup ?? (await import('../lib/lookup.mts')).runUnifiedLookup;
    result = await runLocalMonitorTick({ plan, state, lookup, persist: checkpoint.checkpoint, now: context.now,
      onLookupSettled: ({ attempt, ok }) => events.emit({ event: 'item_settled', index: attempt - 1, ok }),
      ...(dependencies.signal ? { signal: dependencies.signal } : {}) });
  } finally {
    if (await checkpoint.release()) throw new CliUsageError('Local monitor file lease cleanup could not be confirmed. Inspect its state directory.');
  }
  if (!args.quiet && !events.enabled) context.writeStderr(`Local monitoring: ${result.status}; ${result.lookupDeliveries} lookup attempt(s); ${result.stopReason}. Daily attempts: ${result.state.quota.attempts}/${dailyLimit}.\n`);
  if (result.stopReason === 'cancelled') { events.emit({ event: 'cancelled', reason: result.stopReason }); return EXIT_CODES.CANCELLED; }
  if (!args.quiet) context.writeStdout(formatJsonDocument(result.watchlists));
  const exitCode = result.status === 'partial' ? EXIT_CODES.PARTIAL_FAILURE : EXIT_CODES.SUCCESS;
  events.emit({ event: 'completed', state: result.status, reason: result.stopReason, exitCode });
  return exitCode;
}

async function runMonitorReviewCommand(args: Extract<WorkflowCommandArguments, { action: 'monitor-review' }>, dependencies: WorkflowCommandDependencies, context: CliWorkflowContext): Promise<number> {
  context.setFailureLabel('Local monitoring review');
  const { reviewLocalMonitorChanges, formatLocalMonitorReview } = await import('./monitor-review.mts');
  const { MAX_LOCAL_MONITOR_STATE_BYTES } = await import('../packages/contracts/monitoring-plan.mts');
  const review = (raw: string) => reviewLocalMonitorChanges(raw, { domains: args.domains, acknowledge: args.acknowledge, at: context.now() });
  let document: ReturnType<typeof review>['document'];
  if (args.acknowledge === null) {
    document = review(await context.readInput(args.stateSource, MAX_LOCAL_MONITOR_STATE_BYTES, 'Local monitor state')).document;
  } else {
    const { prepareLocalDocumentWrite } = await import('./local-document-checkpoint.mts');
    const checkpoint = await prepareLocalDocumentWrite({ destination: args.stateSource, source: args.stateSource, force: true,
      maximumInputBytes: MAX_LOCAL_MONITOR_STATE_BYTES, maximumOutputBytes: MAX_LOCAL_MONITOR_STATE_BYTES, label: 'Monitor state',
      ...(dependencies.signal ? { signal: dependencies.signal } : {}) });
    try {
      const reviewed = review(checkpoint.sourceInput!);
      await checkpoint.publish(reviewed.stateText!);
      document = reviewed.document;
    } finally {
      if (await checkpoint.release()) throw new CliUsageError('Local monitor file lease cleanup could not be confirmed. Inspect its state directory.');
    }
  }
  if (!args.quiet) {
    const quote = (value: string) => quoteCommandArgument(value, process.platform === 'win32' ? 'powershell' : 'posix');
    const command = ['whoisleuth monitor-review', quote(args.stateSource), ...args.domains.map(domain => `--select ${quote(domain)}`)].join(' ');
    context.writeStdout(args.output === 'json' ? formatJsonDocument(document) : formatLocalMonitorReview(document, command));
  }
  return EXIT_CODES.SUCCESS;
}

async function runWatchlistReviewCommand(args: Extract<WorkflowCommandArguments, { action: 'watchlist-review' }>, dependencies: WorkflowCommandDependencies, context: CliWorkflowContext): Promise<number> {
  const { reviewCandidateWatchInput } = await import('./watchlist-review.mts');
  const raw = dependencies.readArtifactInput ? await dependencies.readArtifactInput(args.source) : await context.readInput(args.source, MAX_WATCHLIST_IMPORT_BYTES, 'Candidate watch selection');
  const document = reviewCandidateWatchInput(raw, args.operation, context.now());
  if (!args.quiet) context.writeStdout(formatJsonDocument(document));
  return EXIT_CODES.SUCCESS;
}

async function runDomainFeedCommand(args: Extract<WorkflowCommandArguments, { action: 'domain-feed' }>, dependencies: WorkflowCommandDependencies, context: CliWorkflowContext): Promise<number> {
  context.setFailureLabel('Offline domain-feed review');
  const { parseCandidateWatchInput } = await import('./watchlist-review.mts');
  const { readDomainFeedFile } = await import('./domain-feed.mts');
  const { scanDomainFeed, buildDomainFeedWatchInput, normalizeDomainFeedSelection } = await import('../packages/monitoring/domain-feed.mts');
  const handoff = args.contextSource ? parseCandidateWatchInput(dependencies.readArtifactInput
    ? await dependencies.readArtifactInput(args.contextSource)
    : await context.readInput(args.contextSource, MAX_WATCHLIST_IMPORT_BYTES, 'Candidate watch context')) : null;
  const watchSelection = handoff?.selection as CandidateWatchInput | undefined;
  if (watchSelection && watchSelection.candidates.length) throw new CliUsageError('The watch-input context must have an empty candidates array; only reviewed feed matches may be nominated.');
  const selection = normalizeDomainFeedSelection({ ...args.selection, brandProfileId: watchSelection?.brandProfileId ?? null });
  const review = await scanDomainFeed((dependencies.readDomainFeedInput ?? readDomainFeedFile)(args.source, dependencies.signal), {
    feedId: args.feedId, selection, importedAt: context.now(), ...(dependencies.signal ? { signal: dependencies.signal } : {}),
  }).catch((cause: unknown) => {
    if (cause instanceof TypeError && cause.message === 'Feed rows must contain only plain domain names; no review was produced.')
      throw new CliReviewError('Use one plain domain per row without a URL or path. No review was produced.');
    throw cause;
  });
  const document = watchSelection && handoff
    ? buildDomainFeedWatchInput(review, review.matches.map(match => match.domain), watchSelection, handoff.watchlists)
    : review;
  if (!args.quiet) context.writeStdout(formatJsonDocument(document));
  return EXIT_CODES.SUCCESS;
}

async function boundWorkflowInputs(command: CliCommand, inputs: WorkflowStepInputs, dependencies: WorkflowCommandDependencies, context: CliWorkflowContext): Promise<Partial<CliDependencies>> {
  if (!inputs.size) return {};
  const read = <Source extends string | null | undefined>(
    source: Source,
    fallback: ((source: Source) => string | Promise<string>) | undefined,
    maximumBytes: number,
    label: string,
  ) => typeof source === 'string' && inputs.has(source)
    ? inputs.get(source)!
    : fallback ? fallback(source) : context.readInput(source, maximumBytes, label);
  const { MAX_SAVED_LOOKUP_INPUT_BYTES } = await import('./saved-lookup.mts');
  const { MAX_OFFLINE_ARTIFACT_BYTES } = await import('./artifact-verify.mts');
  const { MAX_SHARING_REVIEW_BYTES } = await import('./sharing-review.mts');
  const { MAX_COMPARE_INPUT_BYTES } = await import('./compare.mts');
  const { MAX_SOURCE_RELIABILITY_INPUT_BYTES } = await import('./source-reliability.mts');
  const { MAX_RETAINED_ARTIFACT_DIFF_BYTES } = await import('./retained-artifact-diff.mts');
  switch (command) {
    case 'export': return { readExportInput: (source) => read(source, dependencies.readExportInput,
      MAX_SAVED_LOOKUP_INPUT_BYTES, 'Evidence export input') };
    case 'verify-artifact': return { readArtifactInput: (source) => read(source, dependencies.readArtifactInput,
      MAX_OFFLINE_ARTIFACT_BYTES, 'Artefact input') };
    case 'sharing-review': return { readArtifactInput: (source) => read(source, dependencies.readArtifactInput,
      MAX_SHARING_REVIEW_BYTES, 'Sharing review input') };
    case 'compare': return { readCompareInput: (source) => read(source, dependencies.readCompareInput,
      MAX_COMPARE_INPUT_BYTES, 'Comparison input') };
    case 'source-report': return { readSourceReliabilityInput: (source) => read(source, dependencies.readSourceReliabilityInput,
      MAX_SOURCE_RELIABILITY_INPUT_BYTES, 'Source reliability input') };
    case 'diff':
    case 'timeline': return { readDiffInput: (source) => read(source, dependencies.readDiffInput,
      command === 'diff' ? MAX_RETAINED_ARTIFACT_DIFF_BYTES : MAX_SAVED_LOOKUP_INPUT_BYTES,
      command === 'diff' ? 'Retained diff input' : 'Lookup timeline input') };
    default: throw new CliUsageError('This fixed-workflow command does not accept retained artefacts.');
  }
}

async function runMonitorOnceCommand(
  args: Extract<WorkflowCommandArguments, { action: 'monitor-once' }>,
  dependencies: WorkflowCommandDependencies,
  context: CliWorkflowContext,
): Promise<number> {
  context.setFailureLabel('One-shot domain control review');
  const { MAX_OFFLINE_EVIDENCE_INPUT_BYTES } = await import('./offline-evidence-review.mts');
  const { formatDomainControlMonitor, runDomainControlMonitor } = await import('./domain-control-monitor.mts');
  const { MAX_DOMAIN_CONTROL_MONITOR_INPUT_BYTES } = await import('../packages/contracts/domain-control-monitor.mts');
  const { formatCliJunit } = await import('./ci-report.mts');
  const { evaluateCliFailPolicies, formatFailPolicyNotice } = await import('./fail-policy.mts');
  let manifestInput: string;
  let previousInput: string | null = null;
  try {
    manifestInput = dependencies.readArtifactInput
      ? await dependencies.readArtifactInput(args.source)
      : await context.readInput(args.source, MAX_OFFLINE_EVIDENCE_INPUT_BYTES, 'Domain-control manifest input');
    if (args.previousSource) {
      previousInput = dependencies.readDiffInput
        ? await dependencies.readDiffInput(args.previousSource)
        : await context.readInput(args.previousSource, MAX_OFFLINE_EVIDENCE_INPUT_BYTES, 'Prior monitor snapshot');
    }
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read monitor input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  if (!manifestInput.trim()) throw new CliUsageError('monitor-once requires one domain-control manifest file or a document on stdin.');
  const executeLookup = dependencies.runUnifiedLookup || (await import('../lib/lookup.mts')).runUnifiedLookup;
  const progress = context.beginProgress('Collecting bounded domain-control evidence');
  let document;
  let currentSourceFailureCount = 0;
  try {
    document = await runDomainControlMonitor(manifestInput, previousInput, {
      executeLookup,
      now: context.now,
      limit: args.limit,
      concurrency: args.concurrency,
      ...(dependencies.signal ? { signal: dependencies.signal } : {}),
      ...(args.failOn?.includes('source-failure') ? {
        onSourceFailures: (count: number) => { currentSourceFailureCount = count; },
      } : {}),
      onSettled: (completed, total) => progress.update(`Collected ${completed} of ${total} owned domains`),
    });
  } finally {
    context.endProgress();
  }
  if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? formatReopenableJson(document, MAX_DOMAIN_CONTROL_MONITOR_INPUT_BYTES, 'The monitor checkpoint')
      : args.output === 'junit'
        ? formatCliJunit(document)
        : context.terminal(formatDomainControlMonitor(document), args.color));
  }
  const policyFindings = evaluateCliFailPolicies(document, args.failOn || [], null, currentSourceFailureCount);
  if (policyFindings.length) context.writeStderr(formatFailPolicyNotice(policyFindings));
  return document.collection.failed || policyFindings.length
    ? EXIT_CODES.PARTIAL_FAILURE
    : EXIT_CODES.SUCCESS;
}

async function runWorkflowPlanCommand(
  args: Extract<WorkflowCommandArguments, { action: 'workflow-plan' }>,
  dependencies: WorkflowCommandDependencies,
  context: CliWorkflowContext,
): Promise<number> {
  context.setFailureLabel('Investigation plan');
  const { buildInvestigationPlan, buildWorkflowRecipeCatalogue, formatInvestigationPlan, formatWorkflowRecipeCatalogue } =
    await import('./investigation-plan.mts');
  if ('discovery' in args) {
    const catalogue = buildWorkflowRecipeCatalogue(args.discovery === 'explain' ? args.recipe : null);
    if (!args.quiet) {
      context.writeStdout(args.output === 'json'
        ? formatJsonDocument(catalogue)
        : context.terminal(formatWorkflowRecipeCatalogue(catalogue), args.color));
    }
    return EXIT_CODES.SUCCESS;
  }
  const document = buildInvestigationPlan(args.recipe, args.subject, context.now());
  if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? formatJsonDocument(document)
      : context.terminal(formatInvestigationPlan(document), args.color));
  }
  return EXIT_CODES.SUCCESS;
}

async function runWorkflowRecipeCommand(
  args: Extract<WorkflowCommandArguments, { action: 'workflow-run' }>,
  dependencies: WorkflowCommandDependencies,
  context: CliWorkflowContext,
): Promise<number> {
  context.setFailureLabel('Investigation workflow');
  const { MAX_INVESTIGATION_RUN_BYTES, formatInvestigationRun, investigationRunExitCode, readBackInvestigationRun, runInvestigationRecipe,
    previewInvestigationRecipe, formatInvestigationPreview } = await import('./investigation-run.mts');
  const input = (dependencies.stdin ?? process.stdin) as Parameters<typeof canReadInteractiveLine>[0];
  if (args.interactive && !canReadInteractiveLine(input, context.stderr, dependencies.environment)) {
    throw new CliUsageError('--interactive requires terminal input and terminal stderr. Use --select for unattended workflows.');
  }
  let resumeInput: string | null = null;
  if (args.resumeSource) {
    try {
      resumeInput = dependencies.workflowResumeInput !== undefined
        ? dependencies.workflowResumeInput
        : dependencies.readDiffInput
          ? await dependencies.readDiffInput(args.resumeSource)
          : await context.readInput(args.resumeSource, MAX_INVESTIGATION_RUN_BYTES, 'Investigation resume state');
    } catch (error) {
      if (error instanceof CliUsageError) throw error;
      throw new CliUsageError(`Could not read investigation resume state: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
    }
  }
  if (args.preview) {
    const preview = previewInvestigationRecipe(args.recipe, args.subject, {
      resumeInput, selections: args.selections, artifactBindings: args.artifactBindings, generatedAt: context.now(),
    });
    context.writeStdout(args.output === 'json' ? formatJsonDocument(preview) : context.terminal(formatInvestigationPreview(preview), args.color));
    return EXIT_CODES.SUCCESS;
  }
  const document = await runInvestigationRecipe(args.recipe, args.subject, {
    approveNetwork: args.approveNetwork,
    ...(args.destination ? { outputPath: args.destination } : {}),
    selections: args.selections,
    artifactBindings: args.artifactBindings,
    confirmedReviews: args.confirmedReviews,
    ...(args.interactive ? { selectInputs: async (request: Readonly<{ stepId: string; label: string; inputs: readonly string[] }>) => {
      context.writeStderr(`${request.label}\nEnter literal input paths or values. Leave blank to pause; no approval is implied.\n`);
      const answers: string[] = [];
      for (const placeholder of request.inputs) {
        const prompt = `${request.stepId} ${placeholder}: `;
        const answer = boundedInteractiveAnswer(await (dependencies.workflowQuestion
          ? dependencies.workflowQuestion(prompt)
          : readBoundedInteractiveLine(prompt, { input: input!, output: context.stderr,
            ...(dependencies.signal ? { signal: dependencies.signal } : {}) })));
        if (!answer) break;
        answers.push(placeholder.endsWith('.json>') ? interactivePath(answer) : answer);
      }
      return answers;
    } } : {}),
    resumeInput,
    generatedAt: context.now(),
    ...(dependencies.signal ? { signal: dependencies.signal } : {}),
    execute: async (command, stepArguments, inputs) => {
      const stepStdout = createBufferedOutput();
      const stepStderr = createCliDiagnosticOutput();
      try {
        const exitCode = await context.executeCli([command, ...stepArguments], {
          stdout: stepStdout.stream,
          stderr: stepStderr.stream,
          ...await boundWorkflowInputs(command, inputs, dependencies, context),
        });
        return { exitCode, stdout: stepStdout.value() };
      } finally {
        const diagnostic = stepStderr.value();
        if (diagnostic) context.writeStderr(`${command}: ${diagnostic}\n`);
      }
    },
  });
  if (!args.quiet && args.output === 'json') {
    const content = formatReopenableJson(document, MAX_INVESTIGATION_RUN_BYTES, 'The workflow checkpoint');
    const retryableStepId = readBackInvestigationRun(args.recipe, args.subject, content, document.generatedAt);
    context.writeStdout(content);
    if (retryableStepId !== null) dependencies.onRetryableWorkflow?.();
  } else if (!args.quiet) context.writeStdout(context.terminal(formatInvestigationRun(document), args.color));
  return investigationRunExitCode(document);
}

// Each handler loads its own workflow, so reading a plan does not start every review module.
const WORKFLOW_COMMAND_HANDLERS = Object.freeze({
  'monitor-tick': runMonitorTickCommand,
  'monitor-review': runMonitorReviewCommand,
  'domain-feed': runDomainFeedCommand,
  'watchlist-review': runWatchlistReviewCommand,
  'monitor-once': runMonitorOnceCommand,
  'workflow-plan': runWorkflowPlanCommand,
  'workflow-run': runWorkflowRecipeCommand,
} satisfies DiscriminatedCommandHandlerMap<
  WorkflowCommandArguments,
  [WorkflowCommandDependencies, CliWorkflowContext],
  number
>);

function runWorkflowCommand(
  args: WorkflowCommandArguments,
  dependencies: WorkflowCommandDependencies,
  context: CliWorkflowContext,
): Promise<number> {
  return runDiscriminatedCommandHandler(WORKFLOW_COMMAND_HANDLERS, args, dependencies, context);
}

export { WORKFLOW_COMMAND_HANDLERS, runWorkflowCommand };
