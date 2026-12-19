import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const execFileAsync = promisify(execFile);
const MAX_TRACKED_FILE_LIST_BYTES = 2 * 1024 * 1024;
const JAVASCRIPT_EXTENSIONS = new Set(['.cjs', '.js', '.jsx', '.mjs']);
const TYPESCRIPT_CONFIGS = [
  'tsconfig.json',
  'e2e/tsconfig.json',
  'frontend/analysis-tsconfig.json',
  'frontend/tsconfig.json',
  'test/tsconfig.json',
  'packages/browser-companion/tsconfig.json',
] as const;

type TypeScriptConfig = Readonly<{
  files?: readonly string[];
  include?: readonly unknown[];
  compilerOptions?: Readonly<{
    allowJs?: unknown;
    checkJs?: unknown;
    strict?: unknown;
  }>;
}>;

async function authoredJavaScriptFiles(): Promise<string[]> {
  const { stdout } = await execFileAsync('git', ['ls-files', '-z'], {
    cwd: REPOSITORY_ROOT,
    encoding: 'utf8',
    maxBuffer: MAX_TRACKED_FILE_LIST_BYTES,
  });
  return stdout
    .split('\0')
    .filter((entry) => entry && JAVASCRIPT_EXTENSIONS.has(path.extname(entry)))
    .sort();
}

async function readTypeScriptConfig(relativePath: string): Promise<TypeScriptConfig> {
  const source = await readFile(path.join(REPOSITORY_ROOT, relativePath), 'utf8');
  return JSON.parse(source) as TypeScriptConfig;
}

describe('repository TypeScript boundary', () => {
  test('only the strictly checked unpacked browser extension ships native scripts', async () => {
    const root = 'packages/browser-companion/';
    const scripts = ['background.js', 'companion-core.js', 'popup.js'];
    assert.deepEqual(await authoredJavaScriptFiles(), scripts.map(file => root + file));
    const config = await readTypeScriptConfig(root + 'tsconfig.json');
    assert.equal(config.compilerOptions?.allowJs, true);
    assert.equal(config.compilerOptions?.checkJs, true);
    for (const file of scripts) {
      assert.ok(config.files?.includes(file), file);
      const source = await readFile(path.join(REPOSITORY_ROOT, root, file), 'utf8');
      assert.doesNotMatch(source, /@ts-(?:nocheck|ignore|expect-error)/u);
    }
  });

  test('keeps every maintained TypeScript project in strict mode', async () => {
    for (const configPath of TYPESCRIPT_CONFIGS) {
      const config = await readTypeScriptConfig(configPath);
      assert.equal(config.compilerOptions?.strict, true, `${configPath} must keep strict mode enabled`);
    }

    const rootConfig = await readTypeScriptConfig('tsconfig.json');
    assert.ok(rootConfig.include?.includes('server.mts'), 'the Express runtime entry point must be checked directly');

    const frontendConfig = await readTypeScriptConfig('frontend/tsconfig.json');
    assert.ok(frontendConfig.include?.includes('*.ts'), 'frontend root configuration must remain in its TypeScript project');
    assert.equal(frontendConfig.compilerOptions?.allowJs, true);
    assert.equal(
      frontendConfig.compilerOptions?.checkJs,
      true,
      'Svelte component virtual modules must remain checked alongside the TypeScript sources',
    );
  });
});
