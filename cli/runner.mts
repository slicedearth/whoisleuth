import { abortable } from '../lib/abort.mts';
import { isCliCommandForOwner, parseCliArguments } from './arguments.mts';
import type { CliArguments } from './arguments.mts';
import type { BoundedTextStream } from './bulk.mts';
import {
  HELP,
  VERSION,
  commandDefinition,
  commandHelp,
  isCliCommand,
} from './command-reference.mts';
import { boundedCliErrorMessage, CliUsageError, formatCliProblem } from './errors.mts';
import EXIT_CODES from './exit-codes.mts';
import { readCliHeaderInput, readCliTextInput } from './input.mts';
import { INLINE_CLI_COMMANDS, runInlineCommand } from './inline-command-runner.mts';
import type { InteractiveLauncherInput, InteractiveLauncherOutput } from './interactive-launcher.mts';
import { invocationFileChecks, type SelectedCliFile } from './invocation-files.mts';
import { checkNewReportSupport, cleanupPendingOutputFiles, createBufferedOutput, preflightPrivateOutput, writePrivateFile, MAX_CLI_OUTPUT_BYTES } from './output-file.mts';
import { createTerminalProgress, type TerminalProgress } from './progress.mts';
import { boundedInteractiveAnswer, canReadInteractiveLine, interactivePath, readBoundedInteractiveLine } from './terminal-input.mts';
import { createCliProgressEvents, type CliProgressEvents } from './progress-events.mts';
import type { CliWorkflowContext, CliDependencies, WritableLike } from './runner-types.mts';
import {
  neutralizeTerminalText,
  presentTerminalOutput,
  terminalPresentation,
  type TerminalEnvironment,
  type TerminalPalette,
} from './terminal-presentation.mts';

const MAX_STDIN_BYTES = 4096;

async function readStdinBounded(
  stream: BoundedTextStream | null | undefined,
  limit = MAX_STDIN_BYTES,
  signal?: AbortSignal,
): Promise<string> {
  const text = (await readCliTextInput(null, stream, {
    maximumBytes: limit,
    label: 'Standard input',
    ...(signal ? { signal } : {}),
  })).trim();
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length > 1) throw new CliUsageError('Single-value commands accept one stdin line. Use the bulk command for multiple inputs.');
  return lines[0] || '';
}

function write(stream: WritableLike | null | undefined, value: string): void {
  if (stream && typeof stream.write === 'function') stream.write(value);
}

function formatForTerminal(
  value: string,
  stream: WritableLike,
  color: boolean,
  environment: TerminalEnvironment,
  palette: TerminalPalette,
): string {
  return presentTerminalOutput(neutralizeTerminalText(value), terminalPresentation(stream, color, environment, palette));
}

function isCancellation(error: unknown, signal?: AbortSignal): boolean {
  if (error instanceof AggregateError) {
    return error.errors.length > 0 && error.errors.every((item) => isCancellation(item));
  }
  return signal?.aborted === true
    || Boolean(error && typeof error === 'object' && 'name' in error && error.name === 'AbortError');
}

async function runParsedCli(args: CliArguments, dependencies: CliDependencies = {}, writeBinaryOutput?: (value: Uint8Array) => void): Promise<number> {
  const stdout = dependencies.stdout || process.stdout;
  const stderr = dependencies.stderr || process.stderr;
  const environment = dependencies.environment || process.env;
  let progress: TerminalProgress | null = null;
  const eventProgress: { current: CliProgressEvents | null } = { current: null };
  let failureLabel = 'Lookup';
  try {
    const palette = args.palette || 'auto';
    const reading = 'reading' in args && args.reading;
    const terminal = (value: string, color = true) => {
      if (!reading) return formatForTerminal(value, stdout, color, environment, palette);
      const text = neutralizeTerminalText(value);
      if (reading === 'plain') return text;
      // Speak aligned labels and values in sequence, without a fixed column
      // width. Leave existing punctuation and evidence values intact.
      return text.split('\n').map(line => line.trim().replace(/^(.{1,60}?) {2,}(?=\S)/u,
        (_, label: string) => label.endsWith(':') ? label + ' ' : label + ': ')).join('\n');
    };
    const beginProgress = (message: string): TerminalProgress => {
      const terminalOutput = 'output' in args
        && args.output === 'terminal'
        && 'quiet' in args
        && 'color' in args;
      const eventOutput = 'events' in args && args.events;
      const enabled = terminalOutput && !args.quiet && !eventOutput && !reading;
      progress = createTerminalProgress(stderr, {
        enabled,
        color: terminalOutput ? args.color : false,
        environment,
        palette,
        ...(dependencies.nowMs ? { now: dependencies.nowMs } : {}),
      });
      progress.start(message);
      return progress;
    };
    const endProgress = () => {
      progress?.stop();
      progress = null;
    };
    const withProgress = async <T,>(message: string, operation: () => T | Promise<T>): Promise<T> => {
      beginProgress(message);
      try {
        return await abortable(operation, dependencies.signal);
      } finally {
        endProgress();
      }
    };
    const readSingleInput = async (): Promise<string> => (
      dependencies.readStdin
        ? await dependencies.readStdin()
        : await readStdinBounded(dependencies.stdin || process.stdin, MAX_STDIN_BYTES, dependencies.signal)
    );
    const readInput = async (source: string | null | undefined, maximumBytes: number, label: string): Promise<string> => (
      readCliTextInput(source, dependencies.stdin || process.stdin, {
        maximumBytes,
        label,
        ...(dependencies.signal ? { signal: dependencies.signal } : {}),
      })
    );
    const readHeaderInput = async (source: string | null | undefined, maximumBytes: number, label: string): Promise<string> => (
      readCliHeaderInput(source, dependencies.stdin || process.stdin, {
        maximumBytes,
        label,
        ...(dependencies.signal ? { signal: dependencies.signal } : {}),
      })
    );
    const readPassphraseSource = async (source: string): Promise<string> => {
      let passphraseText: string;
      try {
        const { MAX_OFFLINE_PASSPHRASE_FILE_BYTES } = await import('./artifact-verify.mts');
        passphraseText = dependencies.readPassphraseFile
          ? await dependencies.readPassphraseFile(source)
          : await readInput(source, MAX_OFFLINE_PASSPHRASE_FILE_BYTES, 'Passphrase file');
      } catch (error) {
        if (error instanceof CliUsageError) throw error;
        throw new CliUsageError(`Could not read passphrase file: ${boundedCliErrorMessage(error, 'File could not be read')}`, 'input_unavailable');
      }
      const passphrase = passphraseText.replace(/\r?\n$/u, '');
      if (!passphrase || /[\r\n\u0000]/u.test(passphrase)) {
        throw new CliUsageError('Passphrase file must contain exactly one non-empty UTF-8 line.');
      }
      return passphrase;
    };
    const commandContext: CliWorkflowContext = Object.freeze({
      packageVersion: VERSION,
      stdout,
      stderr,
      terminal,
      presentation: (color: boolean) => terminalPresentation(stdout, color, environment, palette),
      writeStdout: (value: string) => write(stdout, value),
      ...(writeBinaryOutput ? { writeBinaryOutput } : {}),
      writeStderr: (value: string) => write(stderr, value),
      readSingleInput,
      readInput,
      readHeaderInput,
      readPassphraseSource,
      now: () => dependencies.now ? dependencies.now() : new Date().toISOString(),
      beginProgress,
      endProgress,
      withProgress,
      setEventProgress: (next: CliProgressEvents) => {
        eventProgress.current = next;
      },
      setFailureLabel: (label: string) => {
        failureLabel = label;
      },
      executeCli: (argv: readonly string[], overrides: CliDependencies = {}) => runCli(argv, {
        ...dependencies,
        ...overrides,
      }),
    });
    if (args.action === 'help') {
      write(stdout, terminal(args.command ? commandHelp(args.command) : HELP));
      return EXIT_CODES.SUCCESS;
    }
    if (args.action === 'version') { write(stdout, `${VERSION}\n`); return EXIT_CODES.SUCCESS; }

    const handlerOwner = commandDefinition(args.action).execution.handlerOwner;
    if (handlerOwner === 'bulk') {
      if (args.action !== 'bulk') throw new Error('Bulk command registry ownership is inconsistent.');
      failureLabel = 'Bulk lookup';
      const { runBulkCommand } = await import('./bulk-command-runner.mts');
      return await runBulkCommand(args, dependencies, commandContext);
    }
    if (handlerOwner === 'discovery') {
      if (args.action !== 'discover') throw new Error('Discovery command registry ownership is inconsistent.');
      failureLabel = 'Candidate generation';
      const { runDiscoveryCommand } = await import('./discovery-command-runner.mts');
      return await runDiscoveryCommand(args, dependencies, commandContext);
    }
    if (handlerOwner === 'discovery_scan') {
      if (args.action !== 'discover-scan') throw new Error('Discovery-scan command registry ownership is inconsistent.');
      failureLabel = 'Candidate scan';
      const { runDiscoveryScanCommand } = await import('./discovery-scan-command-runner.mts');
      return await runDiscoveryScanCommand(args, dependencies, commandContext);
    }
    if (handlerOwner === 'evidence') {
      const { evidenceCommandFailureLabel, isEvidenceCommand, runEvidenceCommand } = await import('./evidence-command-runner.mts');
      if (!isEvidenceCommand(args)) throw new Error('Evidence command registry ownership is inconsistent.');
      failureLabel = evidenceCommandFailureLabel(args.action);
      const evidenceStdout = args.action !== 'sign-artifact' && args.output === 'terminal'
        ? { write: (value: string) => write(stdout, terminal(value, args.color)) }
        : stdout;
      return await runEvidenceCommand(args, {
        stdout: evidenceStdout,
        stdin: dependencies.stdin || process.stdin,
        readArtifactInput: dependencies.readArtifactInput,
        readPassphraseFile: dependencies.readPassphraseFile,
        readPrivateKeyFile: dependencies.readPrivateKeyFile,
        readPublicKeyFile: dependencies.readPublicKeyFile,
        now: dependencies.now,
        signal: dependencies.signal,
      });
    }
    if (handlerOwner === 'network') {
      if (!isCliCommandForOwner(args, 'network')) {
        throw new Error('Network command registry ownership is inconsistent.');
      }
      const { runNetworkCommand } = await import('./network-command-runner.mts');
      return await runNetworkCommand(args, dependencies, commandContext);
    }
    if (handlerOwner === 'lookup') {
      if (args.action !== 'lookup') throw new Error('Lookup command registry ownership is inconsistent.');
      const { runLookupCommand } = await import('./lookup-command-runner.mts');
      return await runLookupCommand(args, dependencies, commandContext);
    }
    if (handlerOwner !== 'inline' || !INLINE_CLI_COMMANDS.includes(args.action)) {
      throw new Error('No CLI execution route is registered for the parsed command.');
    }

    return await runInlineCommand(args, dependencies, commandContext);
  } catch (error) {
    (progress as TerminalProgress | null)?.stop();
    progress = null;
    if (isCancellation(error, dependencies.signal)) {
      eventProgress.current?.emit({ event: 'cancelled', exitCode: EXIT_CODES.CANCELLED });
      if (!eventProgress.current?.enabled) write(stderr, 'Cancelled by analyst.\n');
      return EXIT_CODES.CANCELLED;
    }
    if (error instanceof CliUsageError) {
      eventProgress.current?.emit({
        event: 'failed',
        state: 'usage',
        reason: error.reason,
        exitCode: EXIT_CODES.USAGE,
      });
      if (!eventProgress.current?.enabled) write(stderr, formatCliProblem('Usage error', error, 'Invalid command.', args.action));
      return EXIT_CODES.USAGE;
    }
    eventProgress.current?.emit({ event: 'failed', state: 'operational', exitCode: EXIT_CODES.LOOKUP_FAILED });
    if (!eventProgress.current?.enabled) write(stderr, formatCliProblem(`${failureLabel} failed`, error,
      'The operation did not complete. Diagnostic details withheld.', args.action));
    return EXIT_CODES.LOOKUP_FAILED;
  }
}

async function runCliCommand(argv: unknown, dependencies: CliDependencies = {}): Promise<number> {
  const stdout = dependencies.stdout || process.stdout;
  const stderr = dependencies.stderr || process.stderr;
  const environment = dependencies.environment || process.env;
  if (Array.isArray(argv) && argv.length === 0) {
    const { canLaunchInteractiveCli, launchInteractiveCli } = await import('./interactive-launcher.mts');
    const input = (dependencies.stdin || process.stdin) as InteractiveLauncherInput;
    const output = stdout as InteractiveLauncherOutput;
    const supportsInteractiveLaunch = dependencies.canLaunchInteractiveCli || canLaunchInteractiveCli;
    if (supportsInteractiveLaunch(input, output, environment)) {
      const launch = dependencies.launchInteractiveCli || launchInteractiveCli;
      try {
        const launchedArgv = await launch({
          input,
          output,
          environment,
          ...(dependencies.signal ? { signal: dependencies.signal } : {}),
        });
        if (launchedArgv === null) return EXIT_CODES.SUCCESS;
        argv = launchedArgv;
      } catch (error) {
        if (isCancellation(error, dependencies.signal)) {
          write(stderr, 'Cancelled by analyst.\n');
          return EXIT_CODES.CANCELLED;
        }
        if (error instanceof CliUsageError) {
          write(stderr, formatCliProblem('Usage error', error, 'Invalid interactive selection.'));
          return EXIT_CODES.USAGE;
        }
        write(stderr, formatCliProblem('CLI startup failed', error, 'Interactive launch failed.'));
        return EXIT_CODES.INTERNAL_ERROR;
      }
    }
  }
  let args: CliArguments;
  const files: SelectedCliFile[] = dependencies.configurationInput ? [{ path: dependencies.configurationInput, role: '--config' }] : [];
  try {
    args = parseCliArguments(argv, files);
  } catch (error) {
    if (error instanceof CliUsageError) {
      const command = Array.isArray(argv) && isCliCommand(argv[0]) ? argv[0] : undefined;
      write(stderr, formatCliProblem('Usage error', error, 'Invalid command.', command));
      return EXIT_CODES.USAGE;
    }
    write(stderr, formatCliProblem('CLI startup failed', error, 'Unexpected command failure.'));
    return EXIT_CODES.INTERNAL_ERROR;
  }
  let checkpoint: Readonly<{ publish(content: string): Promise<void>; release(): Promise<number> }> | null = null;
  let capturedSource: string | null = null;
  try {
    const input = dependencies.stdin ?? process.stdin;
    if (args.recoverOutput && (!stdout.isTTY || !canReadInteractiveLine(input, stderr, environment))) {
      throw new CliUsageError('--recover-output needs an interactive terminal. Omit it for unattended commands.');
    }
    const fileChecks = invocationFileChecks(args, files);
    try {
      await fileChecks?.beforeExecution();
    } catch (error) {
      if (error instanceof CliUsageError && 'events' in args && args.events) {
        const events = createCliProgressEvents(stderr, {
          command: args.action, enabled: true, ...(dependencies.now ? { now: dependencies.now } : {}),
        });
        events.emit({ event: 'started' });
        events.emit({ event: 'failed', state: 'usage', reason: error.reason, exitCode: EXIT_CODES.USAGE });
        return EXIT_CODES.USAGE;
      }
      throw error;
    }
    const selectedReport = args.destination ?? (args.action === 'lookup' ? args.saveLookup : undefined);
    if (selectedReport && args.action !== 'case' && args.action !== 'workflow-run' && args.action !== 'indicator-set') {
      const admission = await preflightPrivateOutput(selectedReport, args.force === true);
      if (!admission.force && isCliCommand(args.action) && commandDefinition(args.action).execution.networkEffect !== 'offline'
        && !('plan' in args && args.plan)) {
        dependencies.signal?.throwIfAborted();
        await (dependencies.checkNewReportSupport ?? checkNewReportSupport)(selectedReport);
      }
      const save = dependencies.writePrivateFile ?? writePrivateFile;
      const { signal } = dependencies;
      const ask = async (prompt: string) => boundedInteractiveAnswer(
        await readBoundedInteractiveLine(prompt, { input, output: stderr, ...(signal ? { signal } : {}) }),
      );
      dependencies = {
        ...dependencies,
        writePrivateFile: (path, content, options) => save(path, content, {
          ...options,
          force: admission.force,
          async beforePublish(target) {
            await options?.beforePublish?.(target);
            await fileChecks?.beforeReport(target);
            await admission.beforePublish(target);
            signal?.throwIfAborted();
          },
          ...(args.recoverOutput ? { async recover(message: string, canRetry: boolean) {
            write(stderr, `${message}\n`);
            const prompt = `${canRetry ? '[r] Retry, ' : ''}[s] Save as a new file, or [Enter] Cancel: `;
            for (let answer = 0; answer < 3; answer += 1) {
              const action = (await ask(prompt)).toLowerCase();
              if (canRetry && (action === 'r' || action === 'retry')) return 'retry';
              if (action === 's' || action === 'save' || action === 'save as') {
                const saveAs = interactivePath(await ask('New file path (Enter to cancel): '));
                if (saveAs) return { saveAs };
                break;
              }
              if (!action || action === 'cancel') break;
              if (answer === 2) throw new CliUsageError('No valid save choice was entered. Output was not saved.');
              write(stderr, 'Choose one of the available save actions.\n');
            }
            throw new DOMException('Save cancelled', 'AbortError');
          } } : {}),
        }),
      };
    }
    if (!args.destination) return await runParsedCli(args, dependencies);
    const buffered = createBufferedOutput({ binary: args.action === 'manifest' && args.package === true });
    if (args.action === 'workflow-run') {
      const { prepareInvestigationCheckpoint } = await import('./investigation-checkpoint.mts');
      const workflowCheckpoint = await prepareInvestigationCheckpoint({
        destination: args.destination, resumeSource: args.resumeSource, force: args.force === true,
        ...(dependencies.signal ? { signal: dependencies.signal } : {}),
      });
      checkpoint = workflowCheckpoint;
      capturedSource = workflowCheckpoint.resumeInput;
      if (args.output !== 'json' && workflowCheckpoint.replacedInput !== null) {
        const { holdsInvestigationRun } = await import('./investigation-run.mts');
        if (holdsInvestigationRun(workflowCheckpoint.replacedInput)) {
          throw new CliUsageError('The output file holds a saved workflow, and a text report cannot be resumed. Add --json to update it, or choose another --output path.', 'conflicting_options');
        }
      }
    } else if (args.action === 'case') {
      const { prepareLocalDocumentWrite } = await import('./local-document-checkpoint.mts');
      const { MAX_EDITABLE_CASE_INPUT_BYTES, MAX_EDITABLE_CASE_OUTPUT_BYTES } = await import('../packages/contracts/case-portability.mts');
      const caseCheckpoint = await prepareLocalDocumentWrite({
        destination: args.destination, source: args.source, force: args.force === true, label: 'Case',
        allowSourceReplacement: args.operation !== 'show',
        maximumInputBytes: MAX_EDITABLE_CASE_INPUT_BYTES, maximumOutputBytes: MAX_EDITABLE_CASE_OUTPUT_BYTES,
        ...(dependencies.signal ? { signal: dependencies.signal } : {}),
      });
      checkpoint = caseCheckpoint;
      capturedSource = caseCheckpoint.sourceInput;
    } else if (args.action === 'indicator-set') {
      const { prepareLocalDocumentWrite } = await import('./local-document-checkpoint.mts');
      const { MAX_MANAGED_INDICATOR_PLAN_BYTES, MAX_MANAGED_INDICATOR_SET_BYTES } = await import('../packages/contracts/analyst-interchange.mts');
      const indicatorCheckpoint = await prepareLocalDocumentWrite({
        destination: args.destination, source: args.source,
        force: args.force === true, label: 'Indicator revision', allowSourceReplacement: false,
        maximumInputBytes: args.operation === 'revise' ? MAX_MANAGED_INDICATOR_PLAN_BYTES : MAX_MANAGED_INDICATOR_SET_BYTES,
        maximumOutputBytes: MAX_CLI_OUTPUT_BYTES,
        ...(dependencies.signal ? { signal: dependencies.signal } : {}),
      });
      checkpoint = indicatorCheckpoint;
      capturedSource = indicatorCheckpoint.sourceInput;
    }
    // Only a run that was read back and ends in a failed step may be saved with a failing exit status.
    let retryableWorkflow = false;
    const code = await runParsedCli(args, {
      ...dependencies, stdout: buffered.stream,
      ...(args.action === 'workflow-run' ? { onRetryableWorkflow: () => { retryableWorkflow = true; } } : {}),
      ...(args.action === 'workflow-run' && args.resumeSource && capturedSource !== null
        ? { workflowResumeInput: capturedSource }
        : {}),
      ...(args.action === 'case' && capturedSource !== null ? { caseFileInput: capturedSource } : {}),
      ...(args.action === 'indicator-set' && capturedSource !== null ? { readArtifactInput: async () => capturedSource! } : {}),
    }, buffered.writeBinary);
    if (code !== EXIT_CODES.SUCCESS && code !== EXIT_CODES.PARTIAL_FAILURE && !retryableWorkflow) return code;
    const content = buffered.value();
    if (checkpoint) {
      if (typeof content !== 'string') throw new TypeError('Local document output must be text.');
      await checkpoint.publish(content);
      if (retryableWorkflow) write(stderr, 'The checkpoint was saved. Resuming it retries the failed step.\n');
    } else await (dependencies.writePrivateFile ?? writePrivateFile)(args.destination, content, {
      force: args.force === true,
      beforePublish: async () => { dependencies.signal?.throwIfAborted(); },
    });
    return code;
  } catch (error) {
    if (isCancellation(error, dependencies.signal)) {
      write(stderr, 'Cancelled by analyst.\n');
      return EXIT_CODES.CANCELLED;
    }
    if (error instanceof CliUsageError) {
      write(stderr, formatCliProblem('Usage error', error, 'Output file could not be written.', args.action));
      return EXIT_CODES.USAGE;
    }
    write(stderr, formatCliProblem('Output failed', error, 'Output file could not be written.', args.action));
    return EXIT_CODES.LOOKUP_FAILED;
  } finally {
    if (checkpoint && await checkpoint.release() > 0) {
      write(stderr, `${args.action === 'case' ? 'Case' : args.action === 'indicator-set' ? 'Indicator revision' : 'Workflow'} cleanup warning: File ownership changed or a lease could not be removed. Inspect the selected directory before resuming.\n`);
    }
  }
}

async function runCli(argv: unknown, dependencies: CliDependencies = {}): Promise<number> {
  const stderr = dependencies.stderr || process.stderr;
  try {
    return await runCliCommand(argv, dependencies);
  } finally {
    const cleanup = dependencies.cleanupPendingOutputFiles || cleanupPendingOutputFiles;
    try {
      const report = await cleanup();
      if (report.retainedPublished > 0) {
        write(stderr, `Output cleanup warning: Published output is intact, but ${report.retainedPublished} linked temporary output ${report.retainedPublished === 1 ? 'file remains' : 'files remain'} in the selected output directory.\n`);
      }
      if (report.retainedUnpublished > 0) {
        write(stderr, `Output cleanup warning: ${report.retainedUnpublished} unpublished temporary output ${report.retainedUnpublished === 1 ? 'file remains' : 'files remain'} in the selected output directory.\n`);
      }
    } catch {
      write(stderr, 'Output cleanup warning: Temporary output cleanup could not be verified.\n');
    }
  }
}

export { HELP, INLINE_CLI_COMMANDS, MAX_STDIN_BYTES, VERSION, readStdinBounded, runCli };
export type { CliDependencies, WritableLike };
