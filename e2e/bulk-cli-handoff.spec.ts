import { readFile } from 'node:fs/promises';
import { BULK_REVIEW_MANIFEST_VERSION } from '../packages/contracts/investigation-portability.mts';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { captureDownloads } from './bulk-analysis-fixtures';
import { expect, test } from './fixtures';
import { expectNoHorizontalOverflow, openBulkFilters, readBrowserLocalCollection, runBulkScan, selectBulkResultView, useTheme } from './helpers';
import { runOfflineCliHandoff } from './offline-cli-handoff';

test.use({ allowExpectedBulkLookup400Noise: true });

test.beforeEach(async ({ page }) => {
  await page.goto('/bulk');
});

test('filters, groups, and selected-only actions use compact observed evidence', {
  tag: ['@analyst-journey', '@journey-bulk-peer-triage'],
}, async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    const limited = domain.startsWith('limited');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: {
          applicable: true,
          domain,
          observedAt: '2026-07-20T00:05:00.000Z',
          state: limited ? 'registered' : 'available',
          confidence: 'high',
          registrar: limited ? { name: 'Example Registrar' } : null,
          createdDate: limited ? '2026-07-20T00:00:00.000Z' : null,
          nameservers: limited ? ['ns1.shared.example'] : [],
          hasMx: limited,
          hasSpf: limited,
          hasDmarc: false,
        },
        diagnostics: {
          version: 7,
          rdap: { status: limited ? 'partial' : 'complete', fetchedAt: '2026-07-20T00:00:00.000Z' },
          whois: { status: 'skipped' },
          availability: { status: 'complete' },
        },
      }),
    });
  });
  await runBulkScan(page, ['limited-one.example', 'available-two.example']);

  for (const state of ['registered', 'available']) {
    const value = page.locator(`.results-table .state[data-registration-state='${state}']`);
    expect(await value.evaluate((element) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--text)';
      document.body.append(probe);
      const matches = getComputedStyle(element).color === getComputedStyle(probe).color;
      probe.remove();
      return matches;
    })).toBe(true);
  }

  await openBulkFilters(page);
  await page.getByRole('combobox', { name: 'Source coverage', exact: true }).selectOption('limited');
  await expect(page.locator('.results-table tbody tr')).toHaveCount(1);
  await expect(page.getByText('1 of 2 results matched')).toBeVisible();

  await page.getByLabel('Group summary').selectOption('nameserver');
  await selectBulkResultView(page, 'Analysis');
  await page.getByRole('button', { name: /^Group summary\b/u }).click();
  const groups = page.getByRole('region', { name: '1 observed group' });
  await expect(groups).toContainText('ns1.shared.example');
  await groups.getByRole('button', { name: 'Select group' }).click();
  await expect(page.getByText('1 selected in the filtered set')).toBeVisible();

  const stored = await readBrowserLocalCollection(page, 'shortlist', { minimumRecords: 1 });
  expect(stored.records[0]?.value).toMatchObject({ domain: 'limited-one.example' });
  await page.getByRole('region', { name: 'Undo analyst change' }).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText('1 selected in the filtered set')).toBeHidden();
  await groups.getByRole('button', { name: 'Select group' }).click();
  await expect(page.getByText('1 selected in the filtered set')).toBeVisible();

  await page.getByRole('combobox', { name: 'Desktop result sort', exact: true }).selectOption('confidence');
  const downloads = await captureDownloads(
    page,
    () => page.getByRole('button', { name: 'Export selected CSV' }).click(),
    2,
  );
  const download = downloads.find((item) => item.suggestedFilename().endsWith('.csv'));
  const manifest = downloads.find((item) => item.suggestedFilename().endsWith('.manifest.json'));
  expect(download).toBeDefined();
  expect(manifest).toBeDefined();
  expect(download!.suggestedFilename()).toMatch(/^whoisleuth-selected-/);
  const content = await readFile((await download!.path())!, 'utf8');
  expect(content).toContain('limited-one.example');
  expect(content).not.toContain('available-two.example');
  expect(content).toContain('technology_ids,tls_issuer,tls_spki_sha256');
  const manifestPath = (await manifest!.path())!;
  const manifestRaw = await readFile(manifestPath, 'utf8');
  const manifestContent = JSON.parse(manifestRaw);
  expect(manifestContent).toMatchObject({
    schema: 'whoisleuth.bulk-review-manifest',
    version: BULK_REVIEW_MANIFEST_VERSION,
    selection: { count: 1, domains: ['limited-one.example'] },
    lookupProfile: 'fast',
    view: { sortKey: 'confidence' },
  });
  expect(manifestContent.rows[0].sourceCoverage).toEqual(expect.arrayContaining([
    { source: 'rdap', state: 'partial', observedAt: '2026-07-20T00:00:00.000Z' },
    { source: 'whois', state: 'skipped', observedAt: null },
    { source: 'availability', state: 'complete', observedAt: '2026-07-20T00:05:00.000Z' },
  ]));
  expect(manifestContent.rows[0].sourceCoverage[0].observedAt).not.toBe(manifestContent.generatedAt);
  // The response gave no overall time. When the browser received it is not an observation time.
  expect(manifestContent.rows[0].observedAt).toBeNull();
  expect(manifestContent.rows[0].profileContext).toEqual({
    sourceState: 'ready',
    activeProfileId: null,
    profileUpdatedAt: null,
    limitation: '',
  });
  expect(manifestContent.integrity.digestSha256).toMatch(/^sha256:[a-f0-9]{64}$/u);
  const verification = runOfflineCliHandoff(['verify-artifact', manifestPath, '--json', '--strict-exit'], {
    maxBuffer: 2 * 1024 * 1024,
  });
  expect(verification.status, verification.stderr).toBe(0);
  expect(verification.stderr).toBe('');
  expect(JSON.parse(verification.stdout)).toMatchObject({ state: 'verified', checks: { contentIntegrity: 'verified', structure: 'verified' } });

  const restoreDigest = await page.evaluateHandle(() => {
    const original = SubtleCrypto.prototype.digest;
    SubtleCrypto.prototype.digest = () => Promise.reject(new Error('The selected manifest could not be prepared.'));
    return () => { SubtleCrypto.prototype.digest = original; };
  });
  const failedDownloads: string[] = [];
  const recordDownload = (item: import('@playwright/test').Download) => { failedDownloads.push(item.suggestedFilename()); };
  page.on('download', recordDownload);
  try {
    await page.getByRole('button', { name: 'Export selected CSV' }).click();
    const exportStatus = page.getByRole('status', { name: 'Bulk review action status', exact: true });
    await expect(exportStatus).toHaveText('The selected manifest could not be prepared.');
    await expect(exportStatus).toBeVisible();
    expect(failedDownloads).toEqual([]);
    await expect(page.getByText('1 selected in the filtered set')).toBeVisible();
    for (const viewport of [{ width: 1280, height: 720 }, { width: 1024, height: 768 }, { width: 390, height: 844 }, { width: 320, height: 700 }]) {
      await page.setViewportSize(viewport);
      for (const theme of ['light', 'dark'] as const) {
        await useTheme(page, theme);
        await exportStatus.scrollIntoViewIfNeeded();
        await expect(exportStatus).toBeInViewport();
        await expectNoHorizontalOverflow(page);
        const filters = page.getByRole('group', { name: 'Bulk result filters', exact: true });
        await expect(filters).toBeVisible();
        const splitWords = await filters.evaluate((element) => {
          const split: string[] = [];
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
          let node: Node | null;
          while ((node = walker.nextNode())) for (const match of (node.textContent ?? '').matchAll(/\S+/gu)) {
            const range = document.createRange();
            range.setStart(node, match.index);
            range.setEnd(node, match.index + match[0].length);
            if (range.getClientRects().length > 1) split.push(match[0]);
          }
          return split;
        });
        expect(splitWords).toEqual([]);
        if (captureVisualEvidenceEnabled()) { await test.info().attach(`bulk-export-status-${viewport.width}-${theme}`, { body: await page.screenshot(), contentType: 'image/png' }); }
      }
    }
  } finally {
    page.off('download', recordDownload);
    await restoreDigest.evaluate((restore) => restore());
    await restoreDigest.dispose();
  }
});
