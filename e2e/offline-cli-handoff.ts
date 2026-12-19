import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CLI_SOURCE_EXECUTABLE } from '../tools/cli-source-executable.mts';

/** The page and fixture server guards do not cover a separately launched CLI. */
export function runOfflineCliHandoff(args: readonly string[], options: Readonly<{ input?: string; maxBuffer: number }>) {
  const environment = { ...process.env };
  for (const name of ['FORCE_COLOR', 'NO_COLOR', 'NODE_OPTIONS', 'NODE_PATH']) delete environment[name];
  const root = process.cwd();
  const result = spawnSync(process.execPath, [
    '--import', pathToFileURL(resolve(root, 'tools/browser-server-egress-guard.mts')).href,
    resolve(root, CLI_SOURCE_EXECUTABLE), ...args,
  ], {
    ...options, encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL', env: environment,
  });
  if (result.error) {
    const code = 'code' in result.error && typeof result.error.code === 'string' ? result.error.code : 'process error';
    throw new Error(`The offline CLI fixture did not complete (${code}).`);
  }
  return result;
}
