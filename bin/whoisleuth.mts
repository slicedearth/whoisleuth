#!/usr/bin/env node

import { createRequire } from 'node:module';
import EXIT_CODES from '../cli/exit-codes.mts';
import { CLI_META_ACTION_BY_ID } from '../packages/contracts/cli-grammar.mts';
import { presentTerminalOutput, terminalPresentation } from '../cli/terminal-presentation.mts';

let closeActiveOutput: (() => void) | undefined;
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EPIPE') {
      if (closeActiveOutput) closeActiveOutput();
      else process.exit(0);
      return;
    }
    throw error;
  });
}

const argv = process.argv.slice(2);
const versionOnly = argv.length === 1 && CLI_META_ACTION_BY_ID.version.aliases.includes(argv[0] ?? '');
const help = versionOnly ? null : (await import('../cli/command-reference.mts')).staticCliHelp(argv);
if (versionOnly) {
  const require = createRequire(import.meta.url);
  const metadata = require('../package.json') as { version?: unknown };
  if (typeof metadata.version !== 'string' || !metadata.version) {
    process.stderr.write('Internal CLI error: Package version is unavailable.\n');
    process.exitCode = 70;
  } else {
    process.stdout.write(`${metadata.version}\n`);
  }
} else if (help !== null) {
  process.stdout.write(presentTerminalOutput(help, terminalPresentation(process.stdout)));
} else {
  const [configModule, errorsModule, outputModule, runnerModule] = await Promise.all([
    import('../cli/config-profile.mts'),
    import('../cli/errors.mts'),
    import('../cli/output-file.mts'),
    import('../cli/runner.mts'),
  ]);
  let resolvedArgv: string[];
  let configurationInput: string | undefined;
  let profileResolutionFailed = false;
  try {
    resolvedArgv = await configModule.resolveCliProfileArguments(argv, {
      onConfigRead: path => { configurationInput = path; },
    });
  } catch (error) {
    process.stderr.write(errorsModule.formatCliProblem('Usage error', error, 'Invalid CLI profile'));
    process.exitCode = EXIT_CODES.USAGE;
    profileResolutionFailed = true;
    resolvedArgv = [];
  }
  const cancellation = new AbortController();
  let interruptionCount = 0;
  let requestedExitCode = 130;
  let pipeClosed = false;
  closeActiveOutput = () => {
    pipeClosed = true;
    cancellation.abort(new DOMException('Output closed', 'AbortError'));
  };
  const interrupt = (signal: 'SIGINT' | 'SIGTERM') => {
    interruptionCount += 1;
    if (interruptionCount === 1) {
      requestedExitCode = signal === 'SIGTERM' ? 143 : 130;
      cancellation.abort(new DOMException('Aborted', 'AbortError'));
    }
    else {
      outputModule.cleanupPendingOutputFilesSync();
      process.exit(requestedExitCode);
    }
  };
  const onSigint = () => interrupt('SIGINT');
  const onSigterm = () => interrupt('SIGTERM');
  process.on('SIGINT', onSigint);
  process.on('SIGTERM', onSigterm);

  const execution = profileResolutionFailed
    ? Promise.resolve(process.exitCode || EXIT_CODES.USAGE)
    : runnerModule.runCli(resolvedArgv, {
      signal: cancellation.signal, ...(configurationInput ? { configurationInput } : {}),
    });
  execution.then((code) => {
    if (pipeClosed && interruptionCount === 0) code = 0;
    if (code === 130) {
      process.removeListener('SIGINT', onSigint);
      process.removeListener('SIGTERM', onSigterm);
      process.exit(requestedExitCode);
    }
    process.exitCode = code;
  }).catch((error: unknown) => {
    process.stderr.write(errorsModule.formatCliProblem('Internal CLI error', error, 'Unexpected command failure'));
    process.exitCode = 70;
  }).finally(() => {
    closeActiveOutput = undefined;
    process.removeListener('SIGINT', onSigint);
    process.removeListener('SIGTERM', onSigterm);
  });
}
