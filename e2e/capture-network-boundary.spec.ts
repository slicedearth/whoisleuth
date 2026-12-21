import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { test, expect } from './fixtures';
import { collectPageElements, installPageObservationBoundary } from '../packages/web-capture/page-observation-boundary.mts';

test('the capture page admits complete inline scripts by aggregate UTF-8 bytes', async ({ context, page }) => {
  await installPageObservationBoundary(context);
  await page.route('**/inline-capture-fixture', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><meta charset="utf-8"><body></body>',
  }));
  await page.goto('/inline-capture-fixture');
  await page.evaluate(() => {
    for (const text of ['界'.repeat(100_000), '界'.repeat(87_380), '😀', 'x']) {
      const script = document.createElement('script');
      script.type = 'application/json';
      script.textContent = text;
      document.body.append(script);
    }
  });
  const result = await collectPageElements(page);
  expect(result.partial).toBe(true);
  expect(result.elements.map(row => row.inlineText === null ? null : Buffer.byteLength(row.inlineText)))
    .toEqual([null, 262_140, 4, null]);
});

test('capture denies direct and teardown connections for the complete sandboxed browser lifetime', async () => {
  // Native Node owns the companion's worker modules; the browser-test
  // transform must not reinterpret their import.meta or package resolution.
  const result = await promisify(execFile)(process.execPath, [path.resolve(__dirname, '../tools/capture-browser-check.mts')], {
    // Independently bounded captures plus direct-denial and cleanup.
    timeout: 75_000, maxBuffer: 64 * 1024,
  });
  expect(JSON.parse(result.stdout)).toEqual({ directConnections: 0, rows: [
    { teardown: false, completeness: 'complete' }, { teardown: true, completeness: 'partial' },
  ], navigationRefusals: ['form', 'redirect'], navigationSteps: ['captured', 'captured', 'blocked', 'not_attempted'] });
});
