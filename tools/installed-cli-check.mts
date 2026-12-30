import { execFile as execFileCallback } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { readBoundedRegularTextFile } from '../lib/bounded-file.mts';
import assertNoFixtureEgress from './browser-server-egress-report.mts';
import { assertInstalledCliCheckLabel } from './package-resource-bounds.mts';

const execFile = promisify(execFileCallback);
export const CLI_PACKAGE_INSTALLED_CHECK_TIMEOUT_MS = 15_000;
export type RunInstalledCli = (args: readonly string[], label: string, expectedExitCode?: number, expectedDiagnostics?: RegExp) => Promise<string>;

const egressGuard = new URL('./browser-server-egress-guard.mts', import.meta.url).href;

const launchers = {
  cli: '.\\node_modules\\.bin\\whoisleuth.cmd',
  local: '.\\node_modules\\.bin\\whoisleuth-local.cmd',
  capture: '.\\node_modules\\.bin\\whoisleuth-capture.cmd',
} as const;

/** Only fixed fixture text enters these shells; neither the installation
 * directory nor an archive's manifest is interpolated into a command. */
export async function checkWindowsLaunchers(
  cwd: string, environment: NodeJS.ProcessEnv, version: string,
  companion?: { kind: 'local' | 'capture'; help: string },
): Promise<string[]> {
  if (process.platform !== 'win32') return [];
  const checks: string[] = [];
  const launcher = launchers[companion?.kind ?? 'cli'];
  const title = 'Café review';
  for (const shell of ['cmd', 'powershell', 'pwsh']) {
    const file = `Analyst's café ${shell}.json`;
    const env = { ...environment, NODE_OPTIONS: `--import=${egressGuard}`, NO_COLOR: '1', FIXTURE_FILE: file, FIXTURE_TITLE: title };
    const invoke = async (command: string) => {
      const cmd = shell === 'cmd';
      const args = cmd
        ? ['/d', '/s', '/c', `${launcher} ${command}`]
        : ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `& ${launcher} ${command}; exit $LASTEXITCODE`];
      const { stdout, stderr } = await execFile(`${shell}.exe`, args, {
        cwd, env, encoding: 'utf8', timeout: CLI_PACKAGE_INSTALLED_CHECK_TIMEOUT_MS,
        windowsVerbatimArguments: cmd, maxBuffer: 256 * 1024,
      });
      await assertNoFixtureEgress({ webServer: { cwd } });
      if (stderr) throw new Error(`Installed CLI launcher emitted diagnostics in ${shell}.`);
      return stdout.trim();
    };
    if (await invoke('--version') !== version) throw new Error(`Unexpected CLI launcher version in ${shell}.`);
    checks.push(`${shell} launcher version`);
    if (companion) {
      if (await invoke('--help') !== companion.help.trim()) throw new Error(`Unexpected ${companion.kind} help in ${shell}.`);
      checks.push(`${shell} launcher help`);
      continue;
    }
    const output = shell === 'cmd' ? '"%FIXTURE_FILE%"' : '$env:FIXTURE_FILE';
    const label = shell === 'cmd' ? '"%FIXTURE_TITLE%"' : '$env:FIXTURE_TITLE';
    if (await invoke(`case open --domain example.test --title ${label} --output ${output}`)) {
      throw new Error(`Installed CLI launcher repeated file output in ${shell}.`);
    }
    const text = await readBoundedRegularTextFile(path.join(cwd, file), { maximumBytes: 256 * 1024, label: 'Fixture Case' });
    const saved = JSON.parse(text);
    if (saved.cases?.length !== 1 || saved.cases[0]?.title !== title
      || !(await invoke(`case show ${output}`)).includes('example.test')) {
      throw new Error(`Installed CLI launcher did not round-trip the UTF-8 Case in ${shell}.`);
    }
    checks.push(`${shell} launcher UTF-8 handoff`);
  }
  return checks;
}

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
    assertInstalledCliCheckLabel(label);
    let output: { stdout: string; stderr: string };
    let exitCode = 0;
    const started = performance.now();
    try {
      output = await execFile(process.execPath, invocation.args(args), {
        encoding: 'utf8', timeout: CLI_PACKAGE_INSTALLED_CHECK_TIMEOUT_MS,
        killSignal: 'SIGTERM', maxBuffer: 2 * 1024 * 1024,
        ...invocation.options,
      });
    } catch (cause) {
      const error = cause as { code?: unknown; stdout?: unknown; stderr?: unknown; killed?: unknown; signal?: unknown };
      if (error.code !== expectedExitCode || error.killed || typeof error.stdout !== 'string' || typeof error.stderr !== 'string') {
        // The raw process error includes the command, local paths and stderr, but omits the exit status.
        let reason = 'could not complete';
        if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') reason = 'exceeded the output limit';
        else if (error.killed) reason = `was terminated (limit ${CLI_PACKAGE_INSTALLED_CHECK_TIMEOUT_MS} ms)`;
        else if (typeof error.signal === 'string') reason = `received ${error.signal}`;
        else if (typeof error.code === 'number') reason = `exited with code ${error.code} (expected ${expectedExitCode})`;
        throw new Error(`Installed CLI ${label} ${reason} after ${Math.round(performance.now() - started)} ms.`);
      }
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
