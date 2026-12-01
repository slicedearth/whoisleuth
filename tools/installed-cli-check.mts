import { execFile as execFileCallback } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import assertNoFixtureEgress from './browser-server-egress-report.mts';

const execFile = promisify(execFileCallback);
export const CLI_PACKAGE_INSTALLED_CHECK_TIMEOUT_MS = 15_000;
export type RunInstalledCli = (args: readonly string[], label: string, expectedExitCode?: number, expectedDiagnostics?: RegExp) => Promise<string>;

const egressGuard = fileURLToPath(new URL('./browser-server-egress-guard.mts', import.meta.url));

export function offlineInstalledCliProcess(executable: string, cwd: string, environment: NodeJS.ProcessEnv) {
  const env: NodeJS.ProcessEnv = { ...environment, FORCE_COLOR: '0', NO_COLOR: '1' };
  delete env.NODE_OPTIONS;
  delete env.NODE_PATH;
  return {
    args: (args: readonly string[]) => ['--import', egressGuard, path.resolve(executable), ...args],
    options: { cwd, env },
    verifyEgress: () => assertNoFixtureEgress({ webServer: { cwd } }),
  };
}

/** A report contains only invocations that actually met their process contract. */
export function createInstalledCliRunner(executable: string, cwd: string, environment: NodeJS.ProcessEnv = process.env) {
  const completed: string[] = [];
  const invocation = offlineInstalledCliProcess(executable, cwd, environment);
  const run: RunInstalledCli = async (args, label, expectedExitCode = 0, expectedDiagnostics) => {
    let output: { stdout: string; stderr: string };
    let exitCode = 0;
    try {
      output = await execFile(process.execPath, invocation.args(args), {
        encoding: 'utf8', timeout: CLI_PACKAGE_INSTALLED_CHECK_TIMEOUT_MS,
        killSignal: 'SIGTERM', maxBuffer: 2 * 1024 * 1024,
        ...invocation.options,
      });
    } catch (cause) {
      const error = cause as { code?: unknown; stdout?: unknown; stderr?: unknown; killed?: unknown };
      if (error.code !== expectedExitCode || error.killed || typeof error.stdout !== 'string' || typeof error.stderr !== 'string') throw cause;
      exitCode = Number(error.code);
      output = { stdout: error.stdout, stderr: error.stderr };
    }
    // Inherited preloads also protect workers. A parent that handles a worker
    // exit successfully must not make an egress attempt count as a pass.
    await invocation.verifyEgress();
    if (exitCode !== expectedExitCode) throw new TypeError(`Installed CLI ${label} returned an unexpected exit code.`);
    if (expectedDiagnostics ? !expectedDiagnostics.test(output.stderr) : output.stderr) throw new TypeError(`Installed CLI ${label} wrote unexpected diagnostics.`);
    completed.push(label);
    return output.stdout;
  };
  return { run, completed: () => Object.freeze([...completed]) };
}
