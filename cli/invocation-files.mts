import { realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

import type { CliArguments } from './arguments.mts';
import { CliUsageError } from './errors.mts';

export type SelectedCliFile = Readonly<{ path: string; role: string }>;

const RETAINED_WRITES = new Set(['--checkpoint', '--observation-snapshot', '--state']);

async function identity(path: string) {
  const absolute = resolve(path);
  const directory = await realpath(dirname(absolute)).catch(() => dirname(absolute));
  const present = await stat(path, { bigint: true }).catch(() => null);
  // Compare physical identity when present, including file and directory aliases.
  // For new paths be conservative on hosts with commonly case-insensitive volumes.
  const name = join(directory, basename(absolute));
  return {
    name: process.platform === 'win32' || process.platform === 'darwin' ? name.normalize('NFC').toUpperCase() : name,
    inode: present?.ino ? `${present.dev}:${present.ino}` : null,
  };
}

function reportRole(role: string): boolean {
  return role === '--output' || role === '--save-lookup';
}

function aliases(left: Awaited<ReturnType<typeof identity>>, right: Awaited<ReturnType<typeof identity>>) {
  return left.name === right.name || (left.inode !== null && left.inode === right.inode);
}

export async function refuseWorkflowInputReplacement(output: string, inputs: readonly SelectedCliFile[]) {
  if (!inputs.length) return;
  const selected = await identity(output);
  for (const input of inputs) {
    if (aliases(selected, await identity(input.path))) {
      throw new CliUsageError('The workflow output must use a different file from its selected step inputs.', 'conflicting_options');
    }
  }
}

export function invocationFileChecks(args: CliArguments, files: readonly SelectedCliFile[]) {
  // These commands explicitly own and verify their same-document updates.
  const ownedSource = args.action === 'case' && args.operation !== 'show' ? 'source'
    : args.action === 'workflow-run' ? '--resume' : null;
  const report = files.find(file => reportRole(file.role));
  const writes = files.filter(file => reportRole(file.role) || RETAINED_WRITES.has(file.role));
  if (!writes.length) return null;

  const conflict = () => new CliUsageError(
    'Output, retained state and input files must use different paths unless the command explicitly updates its source.', 'conflicting_options',
  );
  return {
    async beforeExecution() {
      const identified = await Promise.all(files.map(async file => ({ file, key: await identity(file.path) })));
      for (const { file, key } of identified) {
        if (!writes.includes(file)) continue;
        for (const other of identified) {
          if (other.file === file || (file === report && other.file.role === ownedSource)) continue;
          if (aliases(key, other.key)) throw conflict();
        }
      }
    },
    async beforeReport(target: string) {
      if (!report) return;
      const selected = await identity(target);
      for (const file of files) {
        if (file !== report && file.role !== ownedSource && aliases(selected, await identity(file.path))) throw conflict();
      }
    },
  };
}
