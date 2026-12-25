import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { test, expect } from './fixtures';
import { expectNoHorizontalOverflow, openBulkWorkspaceTools, readBrowserLocalCollection, reopenDisclosureAtOnce, useTheme } from './helpers';
import { captureDownloads } from './bulk-analysis-fixtures';
import { buildManagedIndicatorRevision, parseManagedIndicatorJson, readManagedIndicatorSet, serializeManagedIndicatorSet } from '../packages/interchange/managed-indicator-set.mts';
import { MAX_MANAGED_INDICATOR_SET_BYTES } from '../packages/contracts/analyst-interchange.mts';

test('near-limit indicator files survive browser renewal, download and reimport unchanged', async ({ page }) => {
  const now = '2026-10-04T00:00:00.000Z';
  const rows = Array.from({ length: 1_000 }, (_, index) => ({ domain: `entry-${index}.example.test`, availability: 'registered', risk: 85,
    analystDisposition: 'suspicious', profileContext: { sourceState: 'ready' } }));
  const baseline = (await buildManagedIndicatorRevision({ name: 'Large retained set', basis: 'é'.repeat(930),
    expiresAt: '2026-11-04T00:00:00.000Z', rows, selectedDomains: rows.map(row => row.domain) }, now)).manifest;
  expect(Buffer.byteLength(JSON.stringify(baseline, null, 2))).toBeGreaterThan(MAX_MANAGED_INDICATOR_SET_BYTES);
  await page.clock.setFixedTime(new Date('2026-10-05T00:00:00.000Z'));
  await page.goto('/bulk');
  await openBulkWorkspaceTools(page, 'indicators');
  const section = page.getByRole('region', { name: 'Indicator revisions', exact: true });
  await section.getByLabel('Preview a retained revision').setInputFiles({ name: 'large.json', mimeType: 'application/json', buffer: Buffer.from(serializeManagedIndicatorSet(baseline)) });
  await expect(section.getByLabel('Imported indicator revision preview')).toContainText('Retained identities: 1000');
  const disclosure = section.getByText('Review deadlines', { exact: true });
  await disclosure.press('Enter');
  const deadlines = section.getByRole('region', { name: 'Managed indicator deadlines' });
  const counts = deadlines.getByRole('status').filter({ hasText: /upcoming/u });
  await expect(counts).toContainText('1000 upcoming · 0 expired · 0 withdrawn');
  await expect(deadlines.getByRole('listitem')).toHaveCount(12);
  await deadlines.getByLabel('Upcoming window').selectOption({ label: '7 days' });
  await expect(counts).toContainText('0 upcoming');
  await expect(deadlines.getByRole('listitem')).toHaveCount(0);
  await disclosure.press('Enter'); await expect(deadlines).toHaveCount(0);
  await section.getByRole('button', { name: 'Use this revision as baseline' }).click();
  const form = section.getByRole('form', { name: 'Prepare indicator revision' });
  await form.getByLabel(`Renew ${baseline.entries[0]!.domain}`, { exact: true }).check();
  await form.getByLabel(`Withdraw ${baseline.entries[1]!.domain}`, { exact: true }).check();
  await form.getByLabel('Review basis', { exact: true }).fill('Reviewed "quoted" evidence \\ again');
  await form.getByLabel('Expiry for additions and renewals (UTC)', { exact: true }).fill('2026-12-04T00:00:00.000Z');
  await form.getByRole('button', { name: 'Prepare revision preview' }).click();
  const preview = section.getByRole('region', { name: 'Prepared indicator revision' });
  const [download] = await captureDownloads(page, () => preview.getByRole('button', { name: 'Download revision manifest', exact: true }).click(), 1);
  const bytes = await readFile((await download!.path())!);
  expect(bytes.byteLength).toBeLessThanOrEqual(MAX_MANAGED_INDICATOR_SET_BYTES);
  const reopened = await readManagedIndicatorSet(parseManagedIndicatorJson(bytes.toString('utf8')));
  expect(reopened.entries.map(entry => entry.id)).toEqual(baseline.entries.map(entry => entry.id));
  expect(reopened.entries[0]!.expiresAt).toBe('2026-12-04T00:00:00.000Z');
  expect(reopened.entries[1]!.withdrawal?.reason).toBe('Reviewed "quoted" evidence \\ again');
  expect(reopened.entries.slice(2)).toEqual(baseline.entries.slice(2));
  await section.getByLabel('Preview a retained revision').setInputFiles({ name: 'downloaded.json', mimeType: 'application/json', buffer: bytes });
  await expect(section.getByLabel('Imported indicator revision preview')).toContainText('Large retained set · revision 2');
  await expect(section.getByLabel('Imported indicator revision preview')).toContainText('Retained identities: 1000');
});

async function openRetainedIndicators(page: import('@playwright/test').Page) {
  await page.clock.setFixedTime(new Date('2026-11-01T01:00:00.000Z'));
  await page.goto('/bulk');
  await openBulkWorkspaceTools(page, 'indicators');
  const section = page.getByRole('region', { name: 'Indicator revisions', exact: true });
  await expect(section).toBeVisible();
  await section.getByLabel('Preview a retained revision').setInputFiles('test/fixtures/extracted-domain-lifecycle/managed-indicator-set-v1.json');
  await expect(section.getByLabel('Imported indicator revision preview')).toContainText('expired');
  await expect(section).not.toContainText('Baseline revision 1');
  await section.getByRole('button', { name: 'Use this revision as baseline' }).click();
  await expect(section).toContainText('Baseline revision 1');
  return section;
}

test('an indicator comparison ends with its panel, even when the panel reopens at once', { tag: '@timing-sensitive' }, async ({ page }) => {
  const revision = (await buildManagedIndicatorRevision({ name: 'Selected indicator fixture', basis: 'Reviewed records',
    expiresAt: '2026-11-04T00:00:00.000Z', selectedDomains: ['www.example.test'],
    rows: [{ domain: 'www.example.test', availability: 'registered', risk: 85, analystDisposition: 'suspicious', profileContext: { sourceState: 'ready' } }],
  }, '2026-10-04T00:00:00.000Z')).manifest;
  await page.goto('/bulk'); await openBulkWorkspaceTools(page, 'indicators');
  const section = page.getByRole('region', { name: 'Indicator revisions', exact: true });
  await section.getByLabel('Preview a retained revision').setInputFiles({
    name: 'revision.json', mimeType: 'application/json', buffer: Buffer.from(serializeManagedIndicatorSet(revision)),
  });
  const toggle = section.getByText('Compare with a saved DNS snapshot', { exact: true });
  const review = section.getByRole('region', { name: 'Exact DNS name comparison', exact: true });
  const input = review.getByLabel('Saved infrastructure snapshot', { exact: true });
  const matches = review.getByRole('list', { name: 'Exact queried-name matches', exact: true });
  const snapshot = 'test/fixtures/infrastructure-observations/infrastructure-observation-v1.json';
  const expectCleared = async () => {
    await expect(review).toBeVisible(); await expect(input).toHaveValue('');
    await expect(matches).toHaveCount(0); await expect(review.getByRole('status')).toHaveCount(0); await expect(review.getByRole('alert')).toHaveCount(0);
  };
  await toggle.press('Enter');
  await input.setInputFiles(snapshot); await expect(matches).toContainText('www.example.test');
  await reopenDisclosureAtOnce(toggle);
  await expectCleared();

  // A read of the closed review that is released in the same task cannot show its result in the reopened one.
  const gate = await page.evaluateHandle(() => {
    const read = Blob.prototype.arrayBuffer;
    let release!: () => void, enter!: () => void, finish!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { enter = resolve; }), finished = new Promise<void>(resolve => { finish = resolve; });
    Blob.prototype.arrayBuffer = async function() {
      Blob.prototype.arrayBuffer = read; enter();
      const bytes = await read.call(this); await held; finish(); return bytes;
    };
    return { started: () => started, finished: () => finished, release: () => { Blob.prototype.arrayBuffer = read; release(); } };
  });
  try {
    await input.setInputFiles(snapshot); await gate.evaluate(control => control.started());
    await expect(review.getByRole('status')).toHaveCount(1);
    await toggle.evaluate(async (summary: HTMLElement, control) => {
      summary.click(); summary.click(); control.release();
      await control.finished(); await new Promise(resolve => requestAnimationFrame(resolve));
    }, gate);
    await expectCleared();
  } finally { await gate.evaluate(control => control.release()); await gate.dispose(); }
  await input.setInputFiles(snapshot); await expect(matches).toContainText('www.example.test');
});

test('a verified indicator revision compares exact query names in just one local snapshot', async ({ page }) => {
  const now = '2026-10-04T00:00:00.000Z';
  const domains = ['www.example.test', 'edge.example.test', 'example.test'];
  const revision = (await buildManagedIndicatorRevision({ name: 'Selected indicator fixture', basis: 'Reviewed records',
    expiresAt: '2026-11-04T00:00:00.000Z', selectedDomains: domains,
    rows: domains.map(domain => ({ domain, availability: 'registered', risk: 85, analystDisposition: 'suspicious', profileContext: { sourceState: 'ready' } })),
  }, now)).manifest;
  const collection: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) collection.push(request.url()); });
  await page.goto('/bulk'); await openBulkWorkspaceTools(page, 'indicators');
  const section = page.getByRole('region', { name: 'Indicator revisions', exact: true });
  await section.getByLabel('Preview a retained revision').setInputFiles({
    name: 'revision.json', mimeType: 'application/json', buffer: Buffer.from(serializeManagedIndicatorSet(revision)),
  });
  const toggle = section.getByText('Compare with a saved DNS snapshot', { exact: true });
  await toggle.press('Enter');
  const review = section.getByRole('region', { name: 'Exact DNS name comparison', exact: true });
  await review.getByLabel('Saved infrastructure snapshot', { exact: true }).setInputFiles('test/fixtures/infrastructure-observations/infrastructure-observation-v1.json');
  await expect(review.getByRole('status')).toContainText('1 exact name matched across 4 selected DNS rows');
  const list = review.getByRole('list', { name: 'Exact queried-name matches', exact: true });
  await expect(list).toContainText('www.example.test');
  await expect(list).not.toContainText('edge.example.test');
  await list.getByText('2 matching DNS rows · 1 retained identity', { exact: true }).click();
  await expect(list.getByRole('list', { name: 'DNS observation rows' })).toContainText('Selected DNS fixture');
  await expect(list.getByRole('list', { name: 'DNS observation rows' })).not.toContainText('198.51.100.1');
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 700 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
  }
  await toggle.press('Enter'); await expect(review).toHaveCount(0);
  await expect(toggle).toBeFocused();
  await expect(review.getByRole('list', { name: 'Exact queried-name matches', exact: true })).toHaveCount(0);
  await toggle.press('Enter'); await expect(review.getByRole('status')).toHaveCount(0);
  expect(collection.filter(url => /\/api\/(?:lookup|bulk|discover|ct-search)/u.test(url))).toEqual([]);
});

test('retained indicators require an explicit reviewed withdrawal and preserve native identities without storage or collection', async ({ page }, info) => {
  const section = await openRetainedIndicators(page);
  const before = await readBrowserLocalCollection(page, 'cases');
  const form = section.getByRole('form', { name: 'Prepare indicator revision' });
  await form.getByLabel('Withdraw candidate.example.test', { exact: true }).check();
  await form.getByLabel('Review basis', { exact: true }).fill('The reviewed attribution was corrected.');
  const prepare = form.getByRole('button', { name: 'Prepare revision preview' });
  await prepare.focus(); await expect(prepare).toBeFocused();
  await page.keyboard.press('Enter');
  const preview = section.getByRole('region', { name: 'Prepared indicator revision' });
  await expect(preview).toContainText('candidate.example.test · withdrawn');
  await expect(prepare).toBeFocused();
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const [width, height] of [[320, 700], [390, 844], [1024, 768], [1280, 720], [2560, 1440], [3840, 2160]] as const) {
      await page.setViewportSize({ width, height });
      await expectNoHorizontalOverflow(page);
      expect((await new AxeBuilder({ page }).include('.managed-indicators').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .options({ rules: { 'target-size': { enabled: true } } }).analyze()).violations).toEqual([]);
      if (captureVisualEvidenceEnabled()) { await section.screenshot({ path: info.outputPath(`indicators-${theme}-${width}.png`) }); }
      if ((theme === 'light' && width === 1280) || (theme === 'dark' && width === 390)) {
        await section.getByRole('heading', { name: 'Indicator revisions', exact: true }).scrollIntoViewIfNeeded();
        if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: info.outputPath(`indicator-viewport-${theme}-${width}.png`) }); }
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  const documents: Record<string, any> = {};
  for (const [format, name] of [['manifest', 'Download revision manifest'], ['stix', 'Download STIX'], ['misp', 'Download MISP JSON']] as const) {
    const [download] = await captureDownloads(page, () => preview.getByRole('button', { name, exact: true }).click(), 1);
    documents[format!] = JSON.parse(await readFile((await download!.path())!, 'utf8'));
  }
  const manifest = documents.manifest;
  expect(manifest).toMatchObject({ revision: 2, previous: { revisionId: '00000000-0000-4000-8000-000000000003' } });
  expect(manifest.entries[0]).toMatchObject({ domain: 'candidate.example.test', observation: { observedAt: null }, withdrawal: { reason: 'The reviewed attribution was corrected.' } });
  expect(documents.stix.objects.find((item: { type: string }) => item.type === 'indicator')).toMatchObject({ id: `indicator--${manifest.entries[0].id}`, revoked: true });
  expect(documents.misp.Event.Attribute[0]).toMatchObject({ uuid: manifest.entries[0].id, deleted: true, to_ids: false });
  expect((await readBrowserLocalCollection(page, 'cases')).records).toEqual(before.records);
  await section.getByLabel('Preview a retained revision').setInputFiles({ name: 'changed.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...manifest, version: 999 })) });
  await expect(section.getByRole('status')).toContainText('Unsupported managed indicator');
  await expect(section).toContainText('Baseline revision 1');
  await expect(form.getByLabel('Review basis', { exact: true })).toHaveValue('The reviewed attribution was corrected.');
});

test('editing during indicator preparation cannot reinstate a stale downloadable revision', async ({ page }) => {
  const section = await openRetainedIndicators(page);
  const form = section.getByRole('form', { name: 'Prepare indicator revision' });
  await form.getByLabel('Withdraw candidate.example.test', { exact: true }).check();
  await form.getByLabel('Review basis', { exact: true }).fill('Initial basis');
  await page.evaluate(() => {
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    (window as unknown as { releaseIndicatorDigest: () => void }).releaseIndicatorDigest = () => { crypto.subtle.digest = digest; release(); };
    crypto.subtle.digest = async (algorithm, data) => { await gate; return digest(algorithm, data); };
  });
  await form.getByRole('button', { name: 'Prepare revision preview' }).click();
  await expect(form.getByRole('button', { name: 'Prepare revision preview' })).toBeDisabled();
  await form.getByLabel('Review basis', { exact: true }).fill('Revised basis');
  await page.evaluate(() => (window as unknown as { releaseIndicatorDigest: () => void }).releaseIndicatorDigest());
  await expect(section.getByRole('status')).toContainText('Inputs changed while preparing');
  await expect(section.getByRole('region', { name: 'Prepared indicator revision' })).toHaveCount(0);
  await form.getByRole('button', { name: 'Prepare revision preview' }).click();
  await expect(section.getByRole('region', { name: 'Prepared indicator revision' })).toContainText('withdrawn');
});
