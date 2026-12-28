import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { compilerHeapOptions } from './compiler-heap.mts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const COMPILER = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const CACHE = path.join(ROOT, 'node_modules', '.cache', 'whoisleuth-typecheck');
const PROJECTS = [
  'tsconfig.json',
  'frontend/analysis-tsconfig.json',
  'frontend/tsconfig.json',
  'e2e/tsconfig.json',
  'test/tsconfig.json',
  'packages/browser-companion/tsconfig.json',
] as const;

function typecheck(args: readonly string[]): number {
  const incremental = args.length === 1 && args[0] === '--incremental';
  if (args.length && !incremental) {
    process.stderr.write('Usage: npm run typecheck [-- --incremental]\n');
    return 2;
  }

  if (incremental) mkdirSync(CACHE, { recursive: true });
  for (const project of PROJECTS) {
    const flags = ['--noEmit', '-p', project];
    if (incremental) {
      const cacheFile = `${project.replaceAll('/', '-').replace(/\.json$/u, '')}.tsbuildinfo`;
      flags.push('--incremental', '--tsBuildInfoFile', path.join(CACHE, cacheFile));
    }
    const result = spawnSync(process.execPath, [...compilerHeapOptions(project), COMPILER, ...flags], { cwd: ROOT, stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) return result.status ?? 1;
  }
  return 0;
}

process.exitCode = typecheck(process.argv.slice(2));
