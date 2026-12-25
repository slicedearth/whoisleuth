import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { compile } from 'svelte/compiler';

import {
  discoverSchemaIdentifiersInSource,
  discoverSchemaSources,
  MAX_SCHEMA_SOURCE_CANDIDATE_BYTES,
  MAX_SCHEMA_SOURCE_DIRECTORY_DEPTH,
  MAX_SCHEMA_SOURCE_FILE_BYTES,
  MAX_SCHEMA_SOURCE_STATIC_EVALUATION_STEPS,
  SCHEMA_SOURCE_NON_SOURCE_FILES,
  SCHEMA_SOURCE_ROOTS,
  validateSchemaSourceCoverage,
} from '../tools/schema-source-coverage.mts';
import { discoverSchemaIdentifiersInSource as discoverSchemaIdentifiersInParser } from '../tools/schema-source-parsers.mts';
import type { SchemaCompatibilityEntry } from '../packages/contracts/schema-compatibility.mts';

const POLICY_SOURCE_FILE_BYTES = 2_097_152;
const POLICY_SOURCE_DIRECTORY_DEPTH = 32;
const POLICY_SCHEMA_CANDIDATE_BYTES = 4_096;
const POLICY_STATIC_EVALUATION_STEPS = 4_096;
const POLICY_SOURCE_ROOTS = Object.freeze([
  'bin',
  'cli',
  'frontend',
  'lib',
  'netlify/functions',
  'packages',
  'tools',
]);
const POLICY_NON_SOURCE_FILES = Object.freeze([
  'frontend/src/app.html',
  'lib/generated/cisa-kev-catalog.sha256',
  'lib/generated/retire-browser-catalog.sha256',
]);

async function fixtureRepository(t: { after(callback: () => Promise<void>): void }): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'whoisleuth-schema-source-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await Promise.all(POLICY_SOURCE_ROOTS.map((relative) => mkdir(path.join(root, relative), { recursive: true })));
  for (const relative of POLICY_NON_SOURCE_FILES) {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await writeFile(path.join(root, relative), '', 'utf8');
  }
  await writeFile(path.join(root, 'server.mts'), 'export {};\n', 'utf8');
  return root;
}

function fixtureEntry(owner = 'lib/owner.mts'): SchemaCompatibilityEntry {
  return {
    id: 'derived.fixture',
    tier: 'internal',
    kind: 'derived',
    schema: 'whoisleuth.fixture',
    currentVersion: 1,
    supportedVersions: [1],
    acceptsUnversionedLegacy: false,
    futureVersionBehavior: 'reject',
    migration: 'exact_current_only',
    writeSemantics: 'none',
    byteBudget: null,
    owner,
    note: 'Synthetic schema-source ownership fixture.',
  };
}

describe('schema source coverage', () => {
  test('keeps the repository closure facade bound to the pure source parser', () => {
    assert.equal(discoverSchemaIdentifiersInSource, discoverSchemaIdentifiersInParser);
  });

  test('discovers runtime propagation identically after a helper moves', () => {
    const source = `
      export function copyMarker(value: { schema: string }) {
        return { schema: value.schema };
      }
    `;
    const results = ['packages/contracts/schema-lifecycle.mts', 'lib/extracted-helper.mts']
      .map((file) => discoverSchemaIdentifiersInSource(source, file));
    for (const result of results) {
      assert.equal(result.emitters.length, 1);
      assert.equal(result.emitters[0]?.identifier, null);
      assert.deepEqual(result.dynamicConstructions, []);
    }
  });

  test('does not treat selection, helper calls or boolean schema checks as new identities', () => {
    const result = discoverSchemaIdentifiersInSource(`
      import { FIRST_SCHEMA, SECOND_SCHEMA } from './contracts.mts';
      export function copy(value: { schema: string }, choose: boolean) {
        const selected = choose ? FIRST_SCHEMA : SECOND_SCHEMA;
        const schema = value.schema === selected;
        return { schema, checked: { schema: validate(value.schema, selected) } };
      }
    `, 'lib/new-adapter.mts');
    assert.ok(result.emitters.length >= 2);
    assert.deepEqual(result.definitions, []);
    assert.deepEqual(result.dynamicConstructions, []);
  });

  test('keeps the independent source-scope and parser-bound policy fixed', () => {
    assert.deepEqual(SCHEMA_SOURCE_ROOTS, POLICY_SOURCE_ROOTS);
    assert.deepEqual(SCHEMA_SOURCE_NON_SOURCE_FILES, POLICY_NON_SOURCE_FILES);
    assert.equal(MAX_SCHEMA_SOURCE_FILE_BYTES, POLICY_SOURCE_FILE_BYTES);
    assert.equal(MAX_SCHEMA_SOURCE_DIRECTORY_DEPTH, POLICY_SOURCE_DIRECTORY_DEPTH);
    assert.equal(MAX_SCHEMA_SOURCE_CANDIDATE_BYTES, POLICY_SCHEMA_CANDIDATE_BYTES);
    assert.equal(MAX_SCHEMA_SOURCE_STATIC_EVALUATION_STEPS, POLICY_STATIC_EVALUATION_STEPS);
  });

  test('counts repeated names once without collapsing file-scoped schema uses or admitting excess names', async (t) => {
    const root = await fixtureRepository(t);
    for (let i = 0; i < 10; i++) {
      const names = Array.from({ length: 10_000 }, (_, j) => `ref${i}_${j}`);
      await writeFile(path.join(root, 'lib', `refs${i}.mts`), `[${names.join(',')}];`);
    }
    for (const file of ['left', 'right']) {
      await writeFile(path.join(root, 'lib', `${file}.mts`), `export default { schema: ref0_0 };`);
    }
    const discovery = await discoverSchemaSources(root);
    assert.deepEqual(discovery.emitters.map(({ file, symbol }) => [file, symbol]), [
      ['lib/left.mts', 'ref0_0'], ['lib/right.mts', 'ref0_0'],
    ]);
    await writeFile(path.join(root, 'lib', 'extra.mts'), 'anotherName;');
    await assert.rejects(discoverSchemaSources(root), /100000 distinct symbol names/u);
  });

  test('records each declared name once per file, however often it is reused', async (t) => {
    const root = await fixtureRepository(t);
    const reuse = Array.from({ length: 60 }, (_, i) => `export function use${i}(item: string) { const value = item; return value; }`).join('\n');
    for (const file of ['first', 'second']) await writeFile(path.join(root, 'lib', `${file}.mts`), reuse);
    const { localDeclarations } = await discoverSchemaSources(root);
    const repeated = localDeclarations.filter(({ symbol }) => symbol === 'item' || symbol === 'value').map(({ file, symbol }) => `${file} ${symbol}`);
    assert.deepEqual(repeated.sort(), ['lib/first.mts item', 'lib/first.mts value', 'lib/second.mts item', 'lib/second.mts value']);
    assert.equal(localDeclarations.filter(({ file }) => file === 'lib/first.mts').length, 62);
  });

  test('discovers literals and definitions while excluding comments', () => {
    const result = discoverSchemaIdentifiersInSource(`
      // const HIDDEN_SCHEMA = 'whoisleuth.hidden';
      const FIRST_SCHEMA = 'whoisleuth.alpha';
      const second = "https://whoisleuth.com/reference";
      const third = \`whoisleuth.beta\`;
      const dynamic = \`whoisleuth.dynamic-\${suffix}\`;
    `, 'fixture.mts');

    assert.deepEqual(
      [...new Set(result.occurrences.map((item) => item.identifier))].sort(),
      ['whoisleuth.alpha', 'whoisleuth.beta', 'whoisleuth.com'],
    );
    assert.deepEqual(result.definitions.map((item) => [item.identifier, item.symbol]), [
      ['whoisleuth.alpha', 'FIRST_SCHEMA'],
    ]);
    assert.equal(result.dynamicConstructions.length, 1);
    assert.equal(result.dynamicConstructions[0]?.identifier, null);
  });

  test('rejects case-shifted and dynamically assembled schema declarations', () => {
    const result = discoverSchemaIdentifiersInSource(`
      const CASE_SCHEMA = 'WHOISleuth.CaseShifted';
      const JOIN_SCHEMA = ['whoisleuth', '.joined'].join('');
      const REPLACE_SCHEMA = 'whoisleuth.base'.replace('base', 'replaced');
      const SPLIT_SCHEMA = 'whoisleuth' + '.split';
    `, 'fixture.mts');
    assert.ok(result.dynamicConstructions.some((item) => item.reason === 'case_changed'));
    assert.ok(result.dynamicConstructions.filter((item) => item.reason === 'non_literal_schema_declaration').length >= 3);
    assert.ok(result.dynamicConstructions.some((item) => item.identifier === 'whoisleuth.joined'));
    assert.ok(result.dynamicConstructions.some((item) => item.identifier === 'whoisleuth.replaced'));
    assert.ok(result.dynamicConstructions.some((item) => item.identifier === 'whoisleuth.split'));
  });

  test('bounds static reconstruction before allocation and rejects unresolved schema slots', () => {
    const joinParts = Array.from({ length: 5_000 }, () => "''").join(',');
    const separator = 'x'.repeat(10_000);
    assert.throws(
      () => discoverSchemaIdentifiersInSource(
        `const AMPLIFIED_SCHEMA = [${joinParts}].join('${separator}');`,
        'join-amplification.mts',
      ),
      (error: unknown) => error instanceof TypeError
        && !(error instanceof RangeError)
        && /candidate bytes/iu.test(error.message),
    );
    assert.throws(
      () => discoverSchemaIdentifiersInSource(
        `const AMPLIFIED_SCHEMA = 'whoisleuth.fixture'.replaceAll('', '${'x'.repeat(5_000)}');`,
        'replace-amplification.mts',
      ),
      (error: unknown) => error instanceof TypeError
        && !(error instanceof RangeError)
        && /candidate bytes/iu.test(error.message),
    );

    const reduce = discoverSchemaIdentifiersInSource(
      "export const output = { schema: ['whoisleuth', '.hidden'].reduce((left, right) => left + right) };",
      'reduce.mts',
    );
    assert.ok(reduce.dynamicConstructions.some((item) => item.reason === 'unresolved_schema_emitter'));
    assert.ok(reduce.emitters.some((item) => item.role === 'writer' && item.identifier === null));

    const dag = ["const S0 = '';", ...Array.from(
      { length: 32 },
      (_, index) => `const S${index + 1} = S${index} + S${index};`,
    ), "const DAG_SCHEMA = S32 + 'whoisleuth.fixture';"].join('\n');
    const dagResult = discoverSchemaIdentifiersInSource(dag, 'shared-dag.mts');
    assert.ok(dagResult.dynamicConstructions.some((item) => item.identifier === 'whoisleuth.fixture'));

    const stepParts = Array.from({ length: POLICY_STATIC_EVALUATION_STEPS + 1 }, () => "''").join(',');
    assert.throws(
      () => discoverSchemaIdentifiersInSource(
        `const STEP_SCHEMA = [${stepParts}].join('');`,
        'step-budget.mts',
      ),
      /static-evaluation steps/iu,
    );
  });

  test('does not truncate malformed or underscore-suffixed identifiers into valid tokens', () => {
    const result = discoverSchemaIdentifiersInSource(`
      const values = [
        'whoisleuth.false_extra',
        'whoisleuth.bad..suffix',
        'xwhoisleuth.false',
        'whoisleuth.valid-contract',
      ];
    `, 'boundaries.mts');
    assert.deepEqual(result.occurrences.map((item) => item.identifier), ['whoisleuth.valid-contract']);

    for (const value of ['whoisleuth.hidden_bad', 'whoisleuth.bad..suffix', 'whoisleuth.trailing.']) {
      const typeScript = discoverSchemaIdentifiersInSource(`export const value = { schema: '${value}' };`, 'malformed.mts');
      const json = discoverSchemaIdentifiersInSource(JSON.stringify({ schema: value }), 'malformed.json');
      assert.ok(typeScript.dynamicConstructions.some((item) => item.reason === 'malformed_schema_identifier'));
      assert.ok(json.dynamicConstructions.some((item) => item.reason === 'malformed_schema_identifier'));
    }
  });

  test('discovers Svelte script and markup identifiers without reading comments', () => {
    const result = discoverSchemaIdentifiersInSource(`
      <!-- whoisleuth.hidden -->
      <script lang="ts">
        export const PANEL_SCHEMA = 'whoisleuth.panel';
      </script>
      <a href="https://whoisleuth.com/help">Help</a>
    `, 'fixture.svelte');
    assert.deepEqual(
      [...new Set(result.occurrences.map((item) => item.identifier))].sort(),
      ['whoisleuth.com', 'whoisleuth.panel'],
    );
    assert.equal(result.definitions[0]?.symbol, 'PANEL_SCHEMA');
  });

  test('parses quoted greater-than characters in Svelte script attributes', () => {
    const result = discoverSchemaIdentifiersInSource(`
      <script lang="ts" data-label="angle > marker">
        export const PANEL_SCHEMA = 'whoisleuth.panel';
      </script>
    `, 'quoted-attribute.svelte');
    assert.equal(result.definitions[0]?.identifier, 'whoisleuth.panel');
  });

  test('ignores commented Svelte scripts and expression comments', () => {
    const result = discoverSchemaIdentifiersInSource(`
      <!-- <script>const HIDDEN_SCHEMA = 'whoisleuth.hidden-script';</script> -->
      { /* whoisleuth.hidden-expression */ '' }
      <script lang="ts">export const VISIBLE_SCHEMA = 'whoisleuth.visible';</script>
    `, 'fixture.svelte');
    assert.deepEqual(result.occurrences.map((item) => item.identifier), ['whoisleuth.visible']);
  });

  test('reports the exact line for repeated Svelte markup identifiers', () => {
    const result = discoverSchemaIdentifiersInSource([
      '<p>whoisleuth.com</p>',
      '<p>unrelated</p>',
      '<p>whoisleuth.com</p>',
    ].join('\n'), 'fixture.svelte');
    assert.deepEqual(result.occurrences.map((item) => item.line), [1, 3]);
  });

  test('accepts compiler-valid expression syntax and uses decoded attribute values', () => {
    for (const expression of ["'x'.replace(/{/g, '')", "'x'.replace(/}/g, '')", "`x${'y'}`", "(() => { /* } */ return 'x'; })()"] ) {
      const source = `<p data-note="angle > marker">{${expression}}</p><p>whoisleuth.visible</p>`;
      assert.doesNotThrow(() => compile(source, { generate: false }));
      const result = discoverSchemaIdentifiersInSource(source, 'valid-expression.svelte');
      assert.deepEqual(result.occurrences.map((item) => item.identifier), ['whoisleuth.visible']);
      assert.deepEqual(result.dynamicConstructions, []);
    }
    const decoded = discoverSchemaIdentifiersInSource('<Widget schema="whois&#108;euth&period;fixture" />', 'decoded.svelte');
    assert.deepEqual(decoded.emitters.map((item) => item.identifier), ['whoisleuth.fixture']);
    assert.deepEqual(decoded.occurrences.map((item) => item.identifier), ['whoisleuth.fixture']);
    assert.throws(() => discoverSchemaIdentifiersInSource('<p>{value</p>', 'invalid.svelte'), /valid bounded Svelte syntax/u);
  });

  test('discovers identifiers in parsed JSON values', () => {
    const result = discoverSchemaIdentifiersInSource(JSON.stringify({
      schema: 'whoisleuth.fixture',
      homepage: 'https://whoisleuth.com/',
    }), 'fixture.json');
    assert.deepEqual(
      [...new Set(result.occurrences.map((item) => item.identifier))].sort(),
      ['whoisleuth.com', 'whoisleuth.fixture'],
    );
    assert.deepEqual(result.definitions, []);
  });

  test('reports source lines for JSON keys, values, writers, and malformed identities', () => {
    const result = discoverSchemaIdentifiersInSource([
      '{',
      '  "whoisleuth.key-contract": true,',
      '  "nested": {',
      '    "schema": "whoisleuth.writer-contract",',
      '    "malformed": { "schema": "whoisleuth.bad..suffix" },',
      '    "reference": "https://whoisleuth.com/reference"',
      '  }',
      '}',
    ].join('\n'), 'fixture.json');
    assert.deepEqual(
      result.occurrences.map((item) => [item.identifier, item.line]),
      [
        ['whoisleuth.key-contract', 2],
        ['whoisleuth.writer-contract', 4],
        ['whoisleuth.com', 6],
      ],
    );
    assert.deepEqual(result.emitters.map((item) => [item.identifier, item.line]), [
      ['whoisleuth.writer-contract', 4],
    ]);
    assert.ok(result.dynamicConstructions.some((item) => (
      item.reason === 'malformed_schema_identifier' && item.line === 5
    )));
  });

  test('discovers JSON keys without prefix false positives and bounds deep input', () => {
    const result = discoverSchemaIdentifiersInSource(JSON.stringify({
      'whoisleuth.key-contract': true,
      unrelated: 'notwhoisleuth.false-positive',
    }), 'fixture.json');
    assert.deepEqual(result.occurrences.map((item) => item.identifier), ['whoisleuth.key-contract']);

    const deep = `${'['.repeat(5_000)}null${']'.repeat(5_000)}`;
    assert.throws(
      () => discoverSchemaIdentifiersInSource(deep, 'deep.json'),
      (error: unknown) => error instanceof TypeError && !(error instanceof RangeError) && /nesting|level/iu.test(error.message),
    );
  });

  test('scans every admitted JavaScript and TypeScript source extension and rejects invalid syntax', () => {
    for (const extension of ['cjs', 'cts', 'js', 'jsx', 'mjs', 'mts', 'ts', 'tsx']) {
      const result = discoverSchemaIdentifiersInSource(
        `export const FIXTURE_SCHEMA = 'whoisleuth.${extension}-fixture';`,
        `fixture.${extension}`,
      );
      assert.equal(result.definitions[0]?.identifier, `whoisleuth.${extension}-fixture`);
    }
    assert.throws(
      () => discoverSchemaIdentifiersInSource('const BROKEN_SCHEMA = ;', 'broken.ts'),
      /valid source syntax/iu,
    );
    const deeplyNested = `${'('.repeat(1_000)}'whoisleuth.fixture'${')'.repeat(1_000)}`;
    assert.throws(
      () => discoverSchemaIdentifiersInSource(deeplyNested, 'deep.ts'),
      (error: unknown) => error instanceof TypeError
        && !(error instanceof RangeError)
        && /nesting|levels/iu.test(error.message),
    );
  });

  test('enforces the per-file source bound before parsing', () => {
    assert.throws(
      () => discoverSchemaIdentifiersInSource('x'.repeat(POLICY_SOURCE_FILE_BYTES + 1), 'oversize.mts'),
      /exceeds/iu,
    );
  });

  test('uses deterministic repository-relative evidence and refuses linked or invalid source bytes', async (t) => {
    const root = await fixtureRepository(t);
    await writeFile(path.join(root, 'lib', 'fixture.mts'), "export const FIXTURE_SCHEMA = 'whoisleuth.fixture';\n", 'utf8');
    const first = await discoverSchemaSources(root);
    const second = await discoverSchemaSources(root);
    assert.deepEqual(first.files, ['lib/fixture.mts', 'server.mts']);
    assert.equal(first.digestSha256, second.digestSha256);
    assert.equal(first.repositoryRoot, root);

    await symlink(path.join(root, 'lib', 'fixture.mts'), path.join(root, 'cli', 'linked.mts'));
    await assert.rejects(discoverSchemaSources(root), /must not be a symbolic link/iu);
    await rm(path.join(root, 'cli', 'linked.mts'));
    await writeFile(path.join(root, 'cli', 'invalid.mts'), Buffer.from([0xc3, 0x28]));
    await assert.rejects(discoverSchemaSources(root), /valid UTF-8/iu);
  });

  test('ordinary imports across modules use the repository reference budget rather than one file budget', async (t) => {
    const root = await fixtureRepository(t);
    const names = Array.from({ length: 51 }, (_, index) => `consumer-${index}.mts`);
    await writeFile(path.join(root, 'lib', 'owner.mts'), 'export const value = 1;\n', 'utf8');
    await Promise.all(names.map((name) => writeFile(path.join(root, 'lib', name),
      `import { ${Array.from({ length: 200 }, (_, index) => `value as item${index}`).join(', ')} } from './owner.mts';\n`, 'utf8')));
    const result = await discoverSchemaSources(root);
    assert.equal(result.imports.length, 10_200);
    assert.equal(new Set(result.imports.map((item) => item.file)).size, 51);
    assert.ok(result.imports.every((item) => item.imported === 'value' && item.specifier === './owner.mts'));
    assert.throws(() => discoverSchemaIdentifiersInSource(
      `import { ${Array.from({ length: 10_001 }, (_, index) => `value as item${index}`).join(', ')} } from './owner.mts';`, 'oversized-imports.mts'), /exceeds.*bindings/u);
  });

  test('discovers many small modules within aggregate traversal and byte admission', async (t) => {
    const root = await fixtureRepository(t);
    const names = Array.from({ length: 1_025 }, (_, index) => `part-${String(index).padStart(4, '0')}.mts`);
    for (let offset = 0; offset < names.length; offset += 32) {
      await Promise.all(names.slice(offset, offset + 32).map((name) => writeFile(path.join(root, 'lib', name), 'export {};\n')));
    }
    const found = await discoverSchemaSources(root);
    assert.equal(found.files.length, names.length + 1);
    assert.equal(found.totalBytes, (names.length + 1) * Buffer.byteLength('export {};\n'));
    assert.ok(found.files.includes('lib/part-1024.mts'));
  });

  test('enforces byte and traversal bounds before source accumulation', async (t) => {
    const root = await fixtureRepository(t);
    await writeFile(path.join(root, 'lib', 'oversize.mts'), Buffer.alloc(POLICY_SOURCE_FILE_BYTES + 1, 0x20));
    await assert.rejects(discoverSchemaSources(root), /exceeds .* bytes/iu);
    await rm(path.join(root, 'lib', 'oversize.mts'));

    let directory = path.join(root, 'lib');
    for (let depth = 0; depth <= POLICY_SOURCE_DIRECTORY_DEPTH; depth += 1) {
      directory = path.join(directory, `d${depth}`);
      await mkdir(directory);
    }
    await assert.rejects(discoverSchemaSources(root), /exceeds .* levels/iu);
  });

  test('fails closed when a new top-level source area is not classified', async (t) => {
    const root = await fixtureRepository(t);
    await mkdir(path.join(root, 'new-runtime'));
    await writeFile(
      path.join(root, 'new-runtime', 'contract.mts'),
      "export const NEW_SCHEMA = 'whoisleuth.new-runtime';\n",
      'utf8',
    );
    await assert.rejects(discoverSchemaSources(root), /unclassified source path.*new-runtime/iu);
    await rm(path.join(root, 'new-runtime'), { recursive: true, force: true });

    await mkdir(path.join(root, '.runtime'));
    await writeFile(path.join(root, '.runtime', 'contract.mts'), 'export {};\n', 'utf8');
    await assert.rejects(discoverSchemaSources(root), /unclassified source path.*\.runtime/iu);
    await rm(path.join(root, '.runtime'), { recursive: true, force: true });

    await mkdir(path.join(root, 'new-runtime'));
    await writeFile(path.join(root, 'new-runtime', 'contract.py'), 'SCHEMA = "whoisleuth.hidden"\n', 'utf8');
    await assert.rejects(discoverSchemaSources(root), /unclassified source path.*new-runtime/iu);
  });

  test('admits only the exact non-source files reviewed inside source roots', async (t) => {
    const root = await fixtureRepository(t);
    const discovery = await discoverSchemaSources(root);
    assert.deepEqual(discovery.files, ['server.mts']);

    await writeFile(
      path.join(root, 'frontend', 'src', 'unreviewed.html'),
      '<script type="application/json">{"schema":"whoisleuth.hidden"}</script>\n',
      'utf8',
    );
    await assert.rejects(discoverSchemaSources(root), /unclassified source path.*unreviewed\.html/iu);
    await rm(path.join(root, 'frontend', 'src', 'unreviewed.html'));

    const removedAllowance = POLICY_NON_SOURCE_FILES[0];
    assert.ok(removedAllowance);
    await rm(path.join(root, removedAllowance));
    await assert.rejects(discoverSchemaSources(root), /allowance is stale or missing.*app\.html/iu);
  });

  test('discovers frontend stylesheets without individual schema exemptions in a checkout or source archive', async (t) => {
    const root = await fixtureRepository(t);
    for (const relative of ['frontend/src/app.css', 'frontend/src/lib/components/stage.css', 'frontend/src/styles/tokens.CSS']) {
      await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
      await writeFile(path.join(root, relative), '.stage { color: var(--text); }\n');
    }
    await writeFile(path.join(root, 'frontend/src/lib/components/stage.ts'), 'export const label = "Stage";\n');
    const expected = ['frontend/src/lib/components/stage.ts', 'server.mts'];
    assert.deepEqual((await discoverSchemaSources(root)).files, expected);
    execFileSync('git', ['init', '--quiet'], { cwd: root, stdio: 'pipe' });
    assert.deepEqual((await discoverSchemaSources(root)).files, expected);
    await symlink(path.join(root, 'frontend/src/app.css'), path.join(root, 'frontend/src/styles/linked.css'));
    await assert.rejects(discoverSchemaSources(root), /must not be a symbolic link/u);
    await rm(path.join(root, 'frontend/src/styles/linked.css'));
    await writeFile(path.join(root, 'frontend/src/lib/components/stage.html'), '<script>{"schema":"whoisleuth.hidden"}</script>');
    await assert.rejects(discoverSchemaSources(root), /unclassified source path.*stage\.html/u);
  });

  test('checks the exact numeric kernel and rejects unreviewed Rust sources', async () => {
    const file = 'tools/region-trial/score.rs';
    const source = await readFile(new URL('../' + file, import.meta.url), 'utf8');
    assert.deepEqual(discoverSchemaIdentifiersInSource(source, file).occurrences, []);
    assert.throws(() => discoverSchemaIdentifiersInSource(source, 'tools/other.rs'), /requires review/u);
    assert.throws(() => discoverSchemaIdentifiersInSource(source + 'const ID: &str = "example";', file), /requires review/u);
  });

  test('treats only browser companion page markup and styles as non-source; its scripts stay schema sources', async (t) => {
    const root = await fixtureRepository(t);
    await mkdir(path.join(root, 'packages/browser-companion/nested'), { recursive: true });
    await writeFile(path.join(root, 'packages/browser-companion/popup.html'), '<!doctype html><script type="module" src="popup.js"></script>\n');
    await writeFile(path.join(root, 'packages/browser-companion/popup.css'), 'main { display: grid; }\n');
    await writeFile(path.join(root, 'packages/browser-companion/popup.js'), 'export const label = "Companion";\n');
    const expected = ['packages/browser-companion/popup.js', 'server.mts'];
    assert.deepEqual((await discoverSchemaSources(root)).files, expected);
    execFileSync('git', ['init', '--quiet'], { cwd: root, stdio: 'pipe' });
    assert.deepEqual((await discoverSchemaSources(root)).files, expected);
    await writeFile(path.join(root, 'packages/browser-companion/nested/page.html'), '<p>nested</p>');
    await assert.rejects(discoverSchemaSources(root), /unclassified source path.*nested\/page\.html/u);
  });

  test('discovers frontend build helpers without a filename exception and excludes generated and static assets', async (t) => {
    const root = await fixtureRepository(t);
    await writeFile(path.join(root, 'frontend/build-helper.ts'), 'export const revision = "fixture";\n');
    await writeFile(path.join(root, 'frontend/vite.config.ts'), 'export default {};\n');
    for (const directory of ['.svelte-kit', 'build', 'static']) {
      await mkdir(path.join(root, 'frontend', directory));
      await writeFile(path.join(root, 'frontend', directory, 'output.bin'), 'not source');
    }
    const expected = ['frontend/build-helper.ts', 'frontend/vite.config.ts', 'server.mts'];
    assert.deepEqual((await discoverSchemaSources(root)).files, expected);
    execFileSync('git', ['init', '--quiet'], { cwd: root, stdio: 'pipe' });
    await writeFile(path.join(root, '.gitignore'), 'frontend/.svelte-kit/\nfrontend/build/\n.DS_Store\n');
    await writeFile(path.join(root, 'frontend/.DS_Store'), 'ignored editor metadata');
    assert.deepEqual((await discoverSchemaSources(root)).files, expected);
  });

  test('discovers ordinary modules and conventional documentation without per-file exceptions', async (t) => {
    const root = await fixtureRepository(t);
    await mkdir(path.join(root, 'packages', 'example'));
    await writeFile(path.join(root, 'CONTRIBUTING.md'), '# Contributing\n');
    await writeFile(path.join(root, 'packages', 'example', 'README.md'), '# Example package\n');
    await writeFile(path.join(root, 'packages', 'example', 'helper.mts'), 'export const value = 1;\n');
    const expected = ['packages/example/helper.mts', 'server.mts'];
    assert.deepEqual((await discoverSchemaSources(root)).files, expected);
    execFileSync('git', ['init', '--quiet'], { cwd: root, stdio: 'pipe' });
    assert.deepEqual((await discoverSchemaSources(root)).files, expected);
    await writeFile(path.join(root, 'CONTRIBUTING.mts'), 'export const value = 1;\n');
    await assert.rejects(discoverSchemaSources(root), /unclassified repository path.*CONTRIBUTING\.mts/u);
  });

  test('editor preferences need no schema registration in a checkout or source archive', async (t) => {
    const root = await fixtureRepository(t);
    await writeFile(path.join(root, '.prettierrc.json'), '{"singleQuote":true}\n');
    await writeFile(path.join(root, '.prettierignore'), '**/fixtures/**\n');
    await writeFile(path.join(root, '.editorconfig'), 'root = true\n');
    const expected = ['server.mts'];
    assert.deepEqual((await discoverSchemaSources(root)).files, expected);
    execFileSync('git', ['init', '--quiet'], { cwd: root, stdio: 'pipe' });
    assert.deepEqual((await discoverSchemaSources(root)).files, expected);
    // A similarly named runtime module is still inspected rather than hidden
    // by its basename. Unknown root code must still receive explicit scope.
    await writeFile(path.join(root, 'lib', 'prettier.config.mts'), "export const SCHEMA = 'whoisleuth.fixture';\n");
    assert.ok((await discoverSchemaSources(root)).identifiers.includes('whoisleuth.fixture'));
    await writeFile(path.join(root, '.editorconfig.mts'), 'export {};\n');
    await assert.rejects(discoverSchemaSources(root), /unclassified repository path.*\.editorconfig\.mts/u);
  });

  test('resolves imported identities, rejects false ownership and permits repeated literal references', async (t) => {
    const root = await fixtureRepository(t);
    await mkdir(path.join(root, 'packages', 'contracts'), { recursive: true });
    await writeFile(
      path.join(root, 'packages', 'contracts', 'fixture.mts'),
      "export const FIXTURE_SCHEMA = 'whoisleuth.fixture';\n",
      'utf8',
    );
    await writeFile(
      path.join(root, 'lib', 'owner.mts'),
      "import { FIXTURE_SCHEMA as IMPORTED_SCHEMA } from '../packages/contracts/fixture.mts';\nconst OWNER_SCHEMA = IMPORTED_SCHEMA;\nexport const document = { schema: OWNER_SCHEMA };\n",
      'utf8',
    );
    const imported = await discoverSchemaSources(root);
    assert.equal((await validateSchemaSourceCoverage([fixtureEntry()], imported, [])).inventoriedIdentifiers, 1);

    await writeFile(path.join(root, 'lib', 'owner.mts'),
      "import { FIXTURE_SCHEMA } from '../packages/contracts/fixture.mts';\nexport function accepts(value: { schema: string }) { return value.schema === FIXTURE_SCHEMA; }\n");
    assert.equal((await validateSchemaSourceCoverage([fixtureEntry()], await discoverSchemaSources(root), [])).inventoriedIdentifiers, 1);

    await writeFile(path.join(root, 'lib', 'owner.mts'),
      "import { FIXTURE_SCHEMA } from '../packages/contracts/fixture.mts';\nexport const reference = FIXTURE_SCHEMA;\n");
    await assert.rejects(validateSchemaSourceCoverage([fixtureEntry()], await discoverSchemaSources(root), []),
      /not the canonical definition or a reviewed producer or reader/iu);

    await writeFile(
      path.join(root, 'lib', 'owner.mts'),
      "import { FIXTURE_SCHEMA as IMPORTED_SCHEMA } from '../packages/contracts/fixture.mts';\nfunction wrap(IMPORTED_SCHEMA: string) { return { schema: IMPORTED_SCHEMA }; }\nexport { wrap };\n",
      'utf8',
    );
    const shadowed = await discoverSchemaSources(root);
    await assert.rejects(
      validateSchemaSourceCoverage([fixtureEntry()], shadowed, []),
      /not the canonical definition or a reviewed producer or reader/iu,
    );

    await writeFile(
      path.join(root, 'lib', 'owner.mts'),
      "declare const FIXTURE_SCHEMA: string;\nexport const document = { schema: FIXTURE_SCHEMA };\n",
      'utf8',
    );
    const unrelated = await discoverSchemaSources(root);
    await assert.rejects(
      validateSchemaSourceCoverage([fixtureEntry()], unrelated, []),
      /not the canonical definition or a reviewed producer or reader/iu,
    );

    await writeFile(
      path.join(root, 'packages', 'contracts', 'fixture.mts'),
      "export const FIXTURE_SCHEMA = 'whoisleuth.fixture';\n",
      'utf8',
    );
    await writeFile(path.join(root, 'lib', 'owner.mts'), "export const first = { schema: 'whoisleuth.fixture' };\n", 'utf8');
    await writeFile(path.join(root, 'cli', 'second.mts'), "export const second = { schema: 'whoisleuth.fixture' };\n", 'utf8');
    const disconnected = await discoverSchemaSources(root);
    assert.equal((await validateSchemaSourceCoverage([fixtureEntry()], disconnected, [])).inventoriedIdentifiers, 1);

    await writeFile(path.join(root, 'packages', 'contracts', 'fixture.mts'), 'export {};\n', 'utf8');
    await writeFile(path.join(root, 'lib', 'owner.mts'), "export const first = { schema: 'whoisleuth.fixture' };\n", 'utf8');
    await writeFile(path.join(root, 'cli', 'second.mts'), "export const second = { schema: 'whoisleuth.fixture' };\n", 'utf8');
    const duplicated = await discoverSchemaSources(root);
    assert.equal((await validateSchemaSourceCoverage([fixtureEntry()], duplicated, [])).inventoriedIdentifiers, 1);
  });

  test('fails closed for every reviewed dynamic schema-emitter form', async (t) => {
    const root = await fixtureRepository(t);
    const cases = [
      "export const value = { schema: 'whoisleuth'.concat('.hidden') };\n",
      "const schema = 'whoisleuth'.concat('.hidden'); export const value = { schema };\n",
      "const key = 'schema'; const value = 'whoisleuth.hidden'; export const output = { [key]: value };\n",
      "export const value = Object.freeze({ schema: 'whoisleuth'.concat('.hidden') });\n",
      "export const value = { schema: ['whoisleuth', '.hidden'].reduce((left, right) => left + right) };\n",
      "export const value = { get schema() { return 'whoisleuth'.concat('.hidden'); } };\n",
      "export class Value { schema = 'whoisleuth'.concat('.hidden'); }\n",
      "const value: Record<string, unknown> = {}; value.schema ||= 'whoisleuth'.concat('.hidden'); export { value };\n",
      "const value = {}; Object.defineProperty(value, 'schema', { value: 'whoisleuth'.concat('.hidden'), enumerable: true }); export { value };\n",
      "const value = {}; Reflect.set(value, 'schema', 'whoisleuth'.concat('.hidden')); export { value };\n",
      "const value = {}; Reflect.defineProperty(value, 'schema', { value: 'whoisleuth'.concat('.hidden'), enumerable: true }); export { value };\n",
      "export const value = <Widget schema={'whoisleuth'.concat('.hidden')} />;\n",
      "const key = ['sch', 'ema'].reduce((left, right) => left + right); const prefix = 'whois' + 'leuth'; export const value = { [key]: prefix + '.hidden' };\n",
      "const key = 'schema'; const value: Record<string, unknown> = {}; value[key] = 'whoisleuth.hidden'; export { value };\n",
      "const key = 'schema'; export const value = Object.fromEntries([[key, 'whoisleuth.hidden']]);\n",
      "const key = ['sch', 'ema'].reduce((left, right) => left + right); const prefix = ['whois', 'leuth'].reduce((left, right) => left + right); export const value = { [key]: prefix + '.hidden' };\n",
    ];
    for (const [index, source] of cases.entries()) {
      const extension = source.includes('<Widget') ? 'tsx' : 'mts';
      await writeFile(path.join(root, 'lib', `dynamic-${index}.${extension}`), source, 'utf8');
      const discovery = await discoverSchemaSources(root);
      assert.ok(discovery.emitters.length > 0 || discovery.dynamicConstructions.length > 0);
      await assert.rejects(
        validateSchemaSourceCoverage([], discovery, []),
        /unsafe|do(?:es)? not resolve|not inventoried/iu,
      );
      await rm(path.join(root, 'lib', `dynamic-${index}.${extension}`));
    }


    for (const [index, source] of [
      "<Widget schema={'whoisleuth'.concat('.hidden')} />",
      "<Widget value={{ schema: 'whoisleuth'.concat('.hidden') }} />",
      '<Widget schema="whoisleuth.hidden" />',
      '<Widget schema="whois&#108;euth.hidden" />',
      '<Widget schema="whois&#x6c;euth.hidden" />',
      '<Widget schema="whoisleuth&period;hidden" />',
      "<script>const schema = 'whoisleuth'.concat('.hidden');</script><Widget {schema} />",
      "<script>const schema = 'whoisleuth'.concat('.hidden');</script><Widget {...schema} />",
      "<script>const marker = 'whoisleuth'.concat('.hidden');</script><Widget bind:schema={marker} />",
    ].entries()) {
      await writeFile(path.join(root, 'frontend', 'src', `dynamic-markup-${index}.svelte`), source, 'utf8');
      const discovery = await discoverSchemaSources(root);
      assert.ok(discovery.emitters.length > 0 || discovery.dynamicConstructions.length > 0);
      await assert.rejects(validateSchemaSourceCoverage([], discovery, []), /unsafe|do(?:es)? not resolve|not inventoried/iu);
      await rm(path.join(root, 'frontend', 'src', `dynamic-markup-${index}.svelte`));
    }

    await mkdir(path.join(root, 'packages', 'contracts'), { recursive: true });
    await writeFile(
      path.join(root, 'packages', 'contracts', 'fixture.mts'),
      "export const FIXTURE_SCHEMA = 'whoisleuth.fixture';\n",
      'utf8',
    );
    await writeFile(
      path.join(root, 'lib', 'renamed-import.mts'),
      "import { FIXTURE_SCHEMA as marker } from '../packages/contracts/fixture.mts';\ndeclare function key(): string;\nconst aliased = marker;\nconst pairs = [['schema', marker]];\nlet reassigned: unknown[] = []; reassigned = [['schema', marker]];\nconst pushed: unknown[] = []; pushed.push(['schema', marker]);\nconst first = { [key()]: marker };\nconst second: Record<string, unknown> = {}; second[key()] = aliased;\nconst third = Object.fromEntries(pairs);\nconst fourth = Object.fromEntries(reassigned);\nconst fifth = Object.fromEntries(pushed);\nexport { first, second, third, fourth, fifth };\n",
      'utf8',
    );
    const renamedImport = await discoverSchemaSources(root);
    assert.ok(renamedImport.emitters.filter((item) => item.file === 'lib/renamed-import.mts').length >= 5
      || renamedImport.dynamicConstructions.filter((item) => item.file === 'lib/renamed-import.mts').length >= 5);
    await assert.rejects(
      validateSchemaSourceCoverage([fixtureEntry('packages/contracts/fixture.mts')], renamedImport, []),
      /unsafe|do(?:es)? not resolve|not inventoried|unreviewed disconnected/iu,
    );

    for (const source of [
      "import { FIXTURE_SCHEMA as marker } from '../packages/contracts/fixture.mts'; declare function key(): string; { const value = 'ordinary'; void value; } { const value = marker; const output: Record<string, unknown> = {}; output[key()] = value; void output; }",
      "import { FIXTURE_SCHEMA as marker } from '../packages/contracts/fixture.mts'; { const pairs: unknown[] = []; void pairs; } { const pairs = [['schema', marker]]; Object.fromEntries(pairs); }",
      "import { FIXTURE_SCHEMA as marker } from '../packages/contracts/fixture.mts'; { const pair: unknown[] = []; void pair; } { const pair = ['schema', marker]; Object.fromEntries([pair]); }",
    ]) {
      const collision = discoverSchemaIdentifiersInSource(source, 'lib/collision.mts');
      assert.ok(collision.emitters.length > 0 || collision.dynamicConstructions.length > 0);
    }
  });

  test('does not let non-schema classifications or metadata registries mask ownership', async (t) => {
    const root = await fixtureRepository(t);
    await writeFile(path.join(root, 'lib', 'project-metadata.mts'), "export const homepage = 'https://whoisleuth.com/';\n", 'utf8');
    await writeFile(path.join(root, 'cli', 'emitter.mts'), "export const output = { schema: 'whoisleuth.com' };\n", 'utf8');
    const masked = await discoverSchemaSources(root);
    await assert.rejects(validateSchemaSourceCoverage([], masked, [{
      identifier: 'whoisleuth.com',
      kind: 'non_schema',
      reason: 'public_site_hostname',
      note: 'Synthetic public hostname classification.',
    }]), /cannot mask a schema emitter/iu);

    await writeFile(path.join(root, 'cli', 'emitter.mts'), "export class Contract { schema = 'whoisleuth.com'; }\n", 'utf8');
    const classFieldMasked = await discoverSchemaSources(root);
    await assert.rejects(validateSchemaSourceCoverage([], classFieldMasked, [{
      identifier: 'whoisleuth.com',
      kind: 'non_schema',
      reason: 'public_site_hostname',
      note: 'Synthetic public hostname classification.',
    }]), /cannot mask a schema emitter/iu);

    await rm(path.join(root, 'cli', 'emitter.mts'));
    await rm(path.join(root, 'lib', 'project-metadata.mts'));
    await mkdir(path.join(root, 'packages', 'contracts'), { recursive: true });
    await writeFile(
      path.join(root, 'packages', 'contracts', 'fixture.mts'),
      "export const FIXTURE_SCHEMA = 'whoisleuth.fixture';\n",
      'utf8',
    );
    await writeFile(
      path.join(root, 'tools', 'schema-compatibility.mts'),
      "import { FIXTURE_SCHEMA } from '../packages/contracts/fixture.mts';\nexport const reference = FIXTURE_SCHEMA;\n",
      'utf8',
    );
    const circular = await discoverSchemaSources(root);
    await assert.rejects(
      validateSchemaSourceCoverage([fixtureEntry('tools/schema-compatibility.mts')], circular, []),
      /not the canonical definition or a reviewed producer or reader/iu,
    );


    await writeFile(
      path.join(root, 'tools', 'schema-catalogue.mts'),
      "import { FIXTURE_SCHEMA } from '../packages/contracts/fixture.mts';\nexport const catalogue = [{ marker: FIXTURE_SCHEMA }];\n",
      'utf8',
    );
    const newlyNamedMetadata = await discoverSchemaSources(root);
    await assert.rejects(
      validateSchemaSourceCoverage([fixtureEntry('tools/schema-catalogue.mts')], newlyNamedMetadata, []),
      /not the canonical definition or a reviewed producer or reader/iu,
    );
  });

});
