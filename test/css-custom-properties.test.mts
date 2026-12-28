import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const FRONTEND_SOURCE = fileURLToPath(new URL('../frontend/src/', import.meta.url));

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(?:css|svelte)$/u.test(entry.name) ? [path] : [];
  });
}

type StyleSource = Readonly<{ file: string; source: string }>;

/** A stylesheet or inline declaration, or the directive that a component uses to set the property on one element. */
const DECLARATION = /(?<![\w-])(--[a-z][\w-]*)\s*:/giu;
const STYLE_DIRECTIVE = /(?<=\s)style:(--[a-z][\w-]*)(?:\|important)?=/giu;

function unresolvedCustomProperties(sources: readonly StyleSource[]): string[] {
  const definitions = new Set<string>();
  const references: Array<{ file: string; property: string; hasFallback: boolean }> = [];
  for (const { file, source } of sources) {
    for (const mechanism of file.endsWith('.svelte') ? [DECLARATION, STYLE_DIRECTIVE] : [DECLARATION]) {
      for (const match of source.matchAll(mechanism)) definitions.add(match[1]!);
    }
    for (const match of source.matchAll(/var\(\s*(--[a-z][\w-]*)(\s*,)?/giu)) {
      references.push({ file, property: match[1]!, hasFallback: Boolean(match[2]) });
    }
  }
  return references
    .filter(({ property, hasFallback }) => !definitions.has(property) && !hasFallback)
    .map(({ file, property }) => `${file}: ${property}`)
    .sort();
}

test('every CSS custom-property reference has a definition or explicit fallback', () => {
  const sources = sourceFiles(FRONTEND_SOURCE).map(file => ({ file: relative(FRONTEND_SOURCE, file), source: readFileSync(file, 'utf8') }));
  assert.ok(sources.some(({ file }) => file.endsWith('.css')) && sources.some(({ file }) => file.endsWith('.svelte')));
  assert.deepEqual(unresolvedCustomProperties(sources), []);
});

test('a property set by a stylesheet, an inline style or a component directive resolves, and its missing neighbour does not', () => {
  const stylesheet = { file: 'app.css', source: ':root { --surface: white; } .card { background: var(--surface); }' };
  const meter = (assignment: string, extra = '') => ({ file: 'Meter.svelte',
    source: `<span class="meter" ${assignment}></span>\n<style>.meter { width: var(--progress); ${extra} }</style>` });
  for (const assignment of ['style:--progress={value + "%"}', 'style:--progress="40%"', 'style:--progress|important={value}', 'style="--progress: 40%"']) {
    assert.deepEqual(unresolvedCustomProperties([stylesheet, meter(assignment)]), [], assignment);
    assert.deepEqual(unresolvedCustomProperties([stylesheet, meter(assignment, 'color: var(--progress-text);')]),
      ['Meter.svelte: --progress-text'], assignment);
  }
  assert.deepEqual(unresolvedCustomProperties([meter('', 'color: var(--progress-text, black);')]), ['Meter.svelte: --progress']);
  // A similar name, a passing mention and a stylesheet cannot stand in for the directive.
  for (const other of [meter('style:--progress-limit={value}'), meter('title="style:--progress"'),
    { file: 'meter.css', source: '/* style:--progress={value} */ .meter { width: var(--progress); }' }]) {
    assert.deepEqual(unresolvedCustomProperties([other]), [`${other.file}: --progress`]);
  }
});
