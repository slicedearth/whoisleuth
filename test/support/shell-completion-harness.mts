import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { unitTestExecutablePath } from '../../tools/toolchain-compatibility.mts';
import { CLI_SOURCE_EXECUTABLE } from '../../tools/cli-source-executable.mts';

type CompletionResult = Readonly<{
  key: string;
  candidates: readonly string[];
}>;

const START_MARKER = '__WHOISLEUTH_COMPLETION_START_';
const END_MARKER = '__WHOISLEUTH_COMPLETION_END_';

// A hang guard for one fixture operation, not a completion-latency budget.
export const SHELL_COMPLETION_PROCESS_OPTIONS = Object.freeze({
  encoding: 'utf8' as const,
  timeout: 60_000,
  killSignal: 'SIGKILL' as const,
});

export function shellCompletionBatchProcessOptions(caseCount: number) {
  const timeout = SHELL_COMPLETION_PROCESS_OPTIONS.timeout * caseCount;
  if (!Number.isSafeInteger(caseCount) || caseCount < 1 || !Number.isSafeInteger(timeout)) {
    throw new TypeError('A shell completion batch requires a positive bounded case count.');
  }
  // Each case can launch the real CLI. Adding cases must not reduce the
  // watchdog allowance of every existing case or impose a machine-speed gate.
  return { ...SHELL_COMPLETION_PROCESS_OPTIONS, timeout };
}

export function assertSuccessfulShellProcess(child: SpawnSyncReturns<string>, label: string): void {
  const detail = typeof child.stderr === 'string' ? child.stderr.trim().slice(0, 2_048) : '';
  const outcome = (child.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT'
    ? 'exceeded its process deadline'
    : child.error
      ? `failed to start: ${child.error.message.slice(0, 512)}`
      : child.signal
        ? `terminated by ${child.signal}`
        : `exited with status ${String(child.status)}`;
  assert.equal(child.status, 0, `${label} ${outcome}${detail ? `: ${detail}` : ''}`);
}

function completionKey(words: readonly string[]): string {
  return JSON.stringify(words);
}

function shellLiteral(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function parseMarkedResults(stdout: string, expected: readonly (readonly string[])[]): ReadonlyMap<string, readonly string[]> {
  const lines = stdout.split(/\r?\n/gu);
  const results = new Map<string, readonly string[]>();
  let index = 0;
  while (index < lines.length) {
    const match = new RegExp(`^${START_MARKER}(\\d+)__$`, 'u').exec(lines[index] ?? '');
    if (!match) {
      index += 1;
      continue;
    }
    const caseIndex = Number(match[1]);
    assert.ok(Number.isSafeInteger(caseIndex) && caseIndex >= 0 && caseIndex < expected.length);
    const candidates: string[] = [];
    index += 1;
    while (index < lines.length && lines[index] !== `${END_MARKER}${caseIndex}__`) {
      if (lines[index]) candidates.push(lines[index]!);
      index += 1;
    }
    assert.equal(lines[index], `${END_MARKER}${caseIndex}__`, `Completion batch ${caseIndex} did not terminate.`);
    const key = completionKey(expected[caseIndex]!);
    assert.equal(results.has(key), false, `Completion input is duplicated: ${key}`);
    results.set(key, Object.freeze(candidates));
    index += 1;
  }
  assert.equal(results.size, expected.length, 'Completion batch did not return every requested case.');
  return results;
}

function lookupResult(
  results: ReadonlyMap<string, readonly string[]>,
  input: readonly string[],
): readonly string[] {
  const key = completionKey(input);
  const result = results.get(key);
  assert.ok(result, `Completion input was not included in the prepared batch: ${key}`);
  return result;
}

export function prepareBashCompletionBatch(
  script: string,
  cases: readonly (readonly string[])[],
  repositoryRoot: string,
): (words: readonly string[]) => readonly string[] {
  const invocations = cases.map((words, index) => `
COMP_WORDS=(${words.map(shellLiteral).join(' ')})
COMP_CWORD=${words.length - 1}
printf '${START_MARKER}${index}__\\n'
"\${completion_function}"
printf '%s\\n' "\${COMPREPLY[@]}"
printf '${END_MARKER}${index}__\\n'
`).join('\n');
  const harness = `whoisleuth() { "$WHOISLEUTH_TEST_NODE" ${CLI_SOURCE_EXECUTABLE} "$@"; }
${script}
completion_registration=$(complete -p whoisleuth)
completion_function="\${completion_registration#* -F }"
completion_function="\${completion_function%% *}"
declare -F "$completion_function" >/dev/null || exit 7
${invocations}`;
  const child = spawnSync(unitTestExecutablePath('bash'), ['--noprofile', '--norc'], {
    input: harness,
    ...shellCompletionBatchProcessOptions(cases.length),
    cwd: repositoryRoot,
    env: { ...process.env, WHOISLEUTH_TEST_NODE: process.execPath },
  });
  assertSuccessfulShellProcess(child, 'Bash completion batch');
  const results = parseMarkedResults(child.stdout, cases);
  return (words) => lookupResult(results, words);
}

export function prepareZshCompletionBatch(
  script: string,
  cases: readonly (readonly string[])[],
  repositoryRoot: string,
): (words: readonly string[]) => readonly string[] {
  const invocations = cases.map((words, index) => `
words=(${words.map(shellLiteral).join(' ')})
CURRENT=${words.length}
printf '${START_MARKER}${index}__\\n'
"\${completion_function}"
printf '${END_MARKER}${index}__\\n'
`).join('\n');
  const harness = `
whoisleuth() { "$WHOISLEUTH_TEST_NODE" ${CLI_SOURCE_EXECUTABLE} "$@"; }
compdef() { completion_function="$1"; }
_describe() { :; }
_files() { print -r -- __FILES__; }
_message() { print -r -- __MESSAGE__; }
compadd() {
  local after_separator=0 value
  for value in "$@"; do
    if [[ "$value" == "--" ]]; then after_separator=1; continue; fi
    (( after_separator )) && print -r -- "$value"
  done
}
${script}
typeset -f "$completion_function" >/dev/null || exit 7
${invocations}`;
  const child = spawnSync(unitTestExecutablePath('zsh'), ['-f'], {
    input: harness,
    ...shellCompletionBatchProcessOptions(cases.length),
    cwd: repositoryRoot,
    env: { ...process.env, WHOISLEUTH_TEST_NODE: process.execPath },
  });
  assertSuccessfulShellProcess(child, 'Zsh completion batch');
  const results = parseMarkedResults(child.stdout, cases);
  return (words) => lookupResult(results, words);
}

export function prepareFishCompletionBatch(
  script: string,
  lines: readonly string[],
  repositoryRoot: string,
): (line: string) => readonly string[] {
  const literal = (value: string) => `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
  const invocations = lines.map((line, index) => `
printf '${START_MARKER}${index}__\\n'
complete --do-complete ${literal(line)}
printf '${END_MARKER}${index}__\\n'
`).join('\n');
  const harness = `
function whoisleuth
    command "$WHOISLEUTH_TEST_NODE" ${CLI_SOURCE_EXECUTABLE} $argv
end
${script}
${invocations}`;
  const directory = mkdtempSync(join(tmpdir(), 'whoisleuth-fish-completion-'));
  try {
    // Older Fish versions reject socket-backed stdin. A private script also
    // keeps the whole batch out of the command-line argument limit.
    const file = join(directory, 'completion.fish');
    writeFileSync(file, harness, { flag: 'wx', mode: 0o600 });
    const child = spawnSync(unitTestExecutablePath('fish'), ['--no-config', '--private', file], {
      ...shellCompletionBatchProcessOptions(lines.length),
      cwd: repositoryRoot,
      env: { ...process.env, WHOISLEUTH_TEST_NODE: process.execPath,
        XDG_CONFIG_HOME: directory, XDG_DATA_HOME: directory, XDG_CACHE_HOME: directory },
    });
    assertSuccessfulShellProcess(child, 'Fish completion batch');
    assert.equal(child.stderr.trim(), '', `Fish completion diagnostics: ${child.stderr.trim().slice(0, 2_048)}`);
    const results = parseMarkedResults(child.stdout, lines.map((line) => [line]));
    return (line) => lookupResult(results, [line]).map((candidate) => candidate.split('\t')[0]!);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function parsePowerShellResults(stdout: string, expected: readonly string[]): ReadonlyMap<string, readonly string[]> {
  const parsed = JSON.parse(stdout) as unknown;
  assert.ok(Array.isArray(parsed), 'PowerShell completion batch must return an array.');
  const results = new Map<string, readonly string[]>();
  for (const value of parsed) {
    assert.ok(value && typeof value === 'object' && !Array.isArray(value));
    const record = value as Partial<CompletionResult>;
    if (typeof record.key !== 'string' || !Array.isArray(record.candidates)) {
      throw new TypeError('PowerShell completion batch returned a malformed result.');
    }
    assert.equal(results.has(record.key), false, `PowerShell completion input is duplicated: ${record.key}`);
    if (!record.candidates.every((candidate) => typeof candidate === 'string')) {
      throw new TypeError('PowerShell completion batch returned a non-string candidate.');
    }
    results.set(record.key, Object.freeze(record.candidates.filter((candidate) => candidate.trim().length > 0)));
  }
  assert.equal(results.size, expected.length, 'PowerShell completion batch did not return every requested case.');
  return results;
}

export function preparePowerShellCompletionBatch(
  script: string,
  lines: readonly string[],
  repositoryRoot: string,
): (line: string) => readonly string[] {
  const invocation = `${script}
function global:whoisleuth { & $env:WHOISLEUTH_TEST_NODE ${CLI_SOURCE_EXECUTABLE} @args }
$lines = [Console]::In.ReadToEnd() | ConvertFrom-Json
$results = foreach ($lineValue in $lines) {
  $line = [string]$lineValue
  $completion = [System.Management.Automation.CommandCompletion]::CompleteInput($line, $line.Length, $null)
  [pscustomobject]@{
    key = $line
    candidates = @($completion.CompletionMatches | ForEach-Object { $_.CompletionText })
  }
}
$results | ConvertTo-Json -Compress -Depth 4 -AsArray`;
  // The generated completion alone can exceed the native command-line limit.
  // PowerShell already consumes standard input for the JSON cases.
  const directory = mkdtempSync(join(tmpdir(), 'whoisleuth-completion-'));
  try {
    const file = join(directory, 'completion.ps1');
    writeFileSync(file, invocation, { flag: 'wx', mode: 0o600 });
    const child = spawnSync(unitTestExecutablePath('pwsh'), ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', file], {
      ...shellCompletionBatchProcessOptions(lines.length),
      cwd: repositoryRoot,
      input: JSON.stringify(lines),
      env: { ...process.env, WHOISLEUTH_TEST_NODE: process.execPath },
    });
    assertSuccessfulShellProcess(child, 'PowerShell completion batch');
    const results = parsePowerShellResults(child.stdout, lines);
    return (line) => {
      const result = results.get(line);
      assert.ok(result, `PowerShell completion input was not included in the prepared batch: ${line}`);
      return result;
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
