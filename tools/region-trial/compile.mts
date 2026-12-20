/** Offline maintainer check. Production builds use the reviewed bytes. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readBoundedRegularFile } from '../../lib/bounded-file.mts';
import { discoverSchemaIdentifiersInSource, MAX_SCHEMA_SOURCE_FILE_BYTES } from '../schema-source-parsers.mts';

const source = 'tools/region-trial/score.rs';
const input = await readBoundedRegularFile(source, { maximumBytes: MAX_SCHEMA_SOURCE_FILE_BYTES, label: 'Region kernel source' });
discoverSchemaIdentifiersInSource(input.toString('utf8'), source);
const version = execFileSync('rustc', ['--version'], { encoding: 'utf8' }).trim();
if (!version.startsWith('rustc 1.100.1 (20ddd0171 ')) throw new Error('Use the reviewed 1.100.1 compiler and wasm32-unknown-unknown target.');
const directory = await mkdtemp(join(tmpdir(), 'region-kernel-'));
try {
  const target = join(directory, 'score.wasm');
  execFileSync('rustc', ['--edition=2024', '--target=wasm32-unknown-unknown', '--crate-type=cdylib',
    '-C', 'panic=abort', '-C', 'opt-level=3', '-C', 'lto=fat', '-C', 'strip=symbols', '-C', 'link-arg=--max-memory=2097152',
    '--crate-name=score', '-', '-o', target], { input });
  const bytes = await readBoundedRegularFile(target, { maximumBytes: 1024 * 1024, label: 'Region kernel' });
  const digest = createHash('sha256').update(bytes).digest('hex');
  const output = [
    '// Rebuild and verify with tools/region-trial/compile.mts.',
    `export const KERNEL_LENGTH = ${bytes.length};`,
    `export const KERNEL_SHA256 = '${digest}';`,
    `export const KERNEL_BYTES = '${bytes.toString('base64')}';`, '',
  ].join('\n');
  const file = new URL('../../packages/comparison/region-kernel.mts', import.meta.url);
  if (process.argv[2] === '--write') await writeFile(file, output);
  else if ((await readFile(file, 'utf8')).replaceAll('\r\n', '\n') !== output)
    throw new Error('Rebuilt region kernel differs from the reviewed bytes.');
  console.log(`Region kernel: ${bytes.length} bytes, SHA-256 ${digest}`);
} finally { await rm(directory, { force: true, recursive: true }); }
