import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const CONSOLE_LAYOUT = new URL('../frontend/src/routes/(console)/+layout.svelte', import.meta.url);
const PUBLIC_LAYOUT = new URL('../frontend/src/routes/(public)/+layout.svelte', import.meta.url);

test('both layouts use the shared session boundary instead of calling the endpoints directly', () => {
  for (const path of [CONSOLE_LAYOUT, PUBLIC_LAYOUT]) {
    const source = readFileSync(path, 'utf8');
    assert.match(source, /from ['"]#lib\/public-session\.ts['"]/u);
    assert.match(source, /\bendSession\(\)/u);
    assert.match(source, /\breadSessionStatus\(\)/u);
    assert.doesNotMatch(source, /['"]\/api\/(?:logout|session)['"]/u);
  }
});
