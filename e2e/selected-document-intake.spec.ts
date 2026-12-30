import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { test, expect, isLookupEndpointUrl } from './fixtures';
import type { Locator, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { selectedPdfFixture, selectedDocxFixture, selectedHarFixture, selectedQrFixture } from '../fixtures/selected-input-examples.mts';
import { expectNoHorizontalOverflow, useTheme } from './helpers';

function harWithMeasuredDuration() {
  const archive = JSON.parse(new TextDecoder().decode(selectedHarFixture()));
  archive.log.entries.push({ startedDateTime: '2026-09-20T00:01:00.050Z', time: 100,
    request: { method: 'GET', url: 'https://asset.example/private?access_token=private-value' },
    response: { status: 200, content: { mimeType: 'image/png' } },
    timings: { blocked: 0, dns: 5, connect: 50, ssl: 30, send: 5, wait: 25, receive: 15 }, _resourceType: 'image' });
  return new TextEncoder().encode(JSON.stringify(archive));
}

const selectedDocuments = [
  { kind: 'qr', bytes: selectedQrFixture, hostname: 'document-qr.example' },
  { kind: 'pdf', bytes: () => selectedPdfFixture(), hostname: 'document-qr.example' },
  { kind: 'docx', bytes: () => selectedDocxFixture(), hostname: 'docx-link.example' },
  { kind: 'har', bytes: harWithMeasuredDuration, hostname: 'request.example' },
] as const;

test('payment change review compares selected invoice text without exposing payment values', async ({ page }) => {
  const { collectionCount } = await openOfflineIntake(page);
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Payment change', exact: true }).press('Enter');
  const earlier = 'BSB: 000-000\nAccount number: 123456789';
  const later = 'BSB: 000-000\nAccount number: 987654321';
  await page.getByLabel('Earlier trusted file', { exact: true }).setInputFiles({
    name: 'earlier.pdf', mimeType: 'application/pdf', buffer: Buffer.from(selectedPdfFixture(false, earlier.split('\n'))),
  });
  await page.getByLabel('New payment request', { exact: true }).setInputFiles({
    name: 'later.pdf', mimeType: 'application/pdf', buffer: Buffer.from(selectedPdfFixture(false, later.split('\n'))),
  });
  await page.getByRole('button', { name: 'Compare payment details', exact: true }).click();
  const payment = page.locator('details.payment-review');
  await expect(payment).toContainText('Different supplied values');
  await expect(payment).toContainText('Page 1');
  await expect(payment).not.toContainText(/123456789|987654321/u);
  for (const [width, theme] of [[360, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
  }
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Lookup', exact: true }).click();
  await expect(payment).toBeHidden();
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Payment change', exact: true }).click();
  await expect(payment.getByRole('button', { name: 'Compare payment details', exact: true })).toBeDisabled();
  expect(collectionCount()).toBe(0);
});

async function openOfflineIntake(page: Page) {
  let collections = 0;
  await page.route(url => isLookupEndpointUrl(url.href), route => { collections++; return route.abort(); });
  await page.goto('/lookup');
  const intake = page.locator('details.intake');
  const summary = page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Message, link or file', exact: true });
  await expect(summary).toBeVisible();
  await expect(intake.getByLabel('Input type')).toHaveCount(0);
  await summary.press('Enter');
  return { intake, collectionCount: () => collections };
}

async function reviewDocument(intake: Locator, document: typeof selectedDocuments[number], occurrences = 1) {
  await intake.getByLabel('Input type').selectOption(document.kind);
  await intake.getByLabel('Select a file', { exact: true }).setInputFiles({
    name: `selected.${document.kind === 'qr' ? 'png' : document.kind}`,
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(document.bytes()),
  });
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  await expect(intake.getByRole('heading', { name: 'Extracted destinations' })).toBeFocused();
  await expect(intake.getByRole('button', { name: 'Remove file', exact: true })).toHaveAccessibleDescription('Select a file');
  const destinations = intake.getByRole('button', { name: `Use ${document.hostname} in Lookup`, exact: true });
  await expect(destinations).toHaveCount(occurrences);
  for (const destination of await destinations.all()) await expect(destination).toBeVisible();
}

test('reused QR graphics have separate private scan and click comparisons', async ({ page }) => {
  const { intake, collectionCount } = await openOfflineIntake(page);
  await page.setViewportSize({ width: 320, height: 760 });
  await reviewDocument(intake, { kind: 'pdf', bytes: () => selectedPdfFixture(false, [], 'repeat'), hostname: 'document-qr.example' }, 3);
  const review = intake.getByRole('region', { name: 'Scan versus click' });
  const difference = review.getByRole('row', { name: /Same origin, different URL/u });
  await difference.getByRole('button').press('Enter');
  await expect(review.getByRole('img')).toHaveAccessibleName(/Same origin, different URL/u);
  await expect(review.getByRole('row', { name: /Same exact URL/u })).toBeVisible();
  await expect(review).not.toContainText('private-value');
  await expectNoHorizontalOverflow(page);
  expect(collectionCount()).toBe(0);
});

test('document and HTTP-archive intake share offline navigation, provenance and minimised downloads', async ({ page }) => {
  const { intake, collectionCount } = await openOfflineIntake(page);
  for (const document of selectedDocuments) {
    const { kind, hostname } = document;
    await reviewDocument(intake, document);
    if (kind === 'har') {
      const sequence = intake.getByRole('region', { name: 'Recorded HTTP sequence' });
      const records = sequence.getByRole('list', { name: 'HTTP request records' }).getByRole('listitem');
      await expect(sequence).toContainText('Duration unavailable');
      await expect(sequence).toContainText('0 ms');
      await expect(records.first()).toContainText('#1 · POST · https://request.example');
      // Hosts are grouped by registrable domain, with the recorded page's domain separated from others.
      const hosts = sequence.getByRole('region', { name: 'Hosts contacted' });
      await expect(hosts).toContainText('Page domain request.example, from the first recorded document request.');
      await expect(hosts.locator('tr[data-domain="page"]').getByRole('rowheader')).toContainText('request.example');
      await expect(hosts.locator('tr[data-domain="other"]')).toHaveCount(2);
      await expect(hosts).not.toContainText('private');
      const beforeOrder = await page.evaluate(() => ({
        hash: location.hash, local: Object.fromEntries(Object.entries(localStorage)), session: Object.fromEntries(Object.entries(sessionStorage)),
      }));
      await sequence.getByLabel('Request order').focus();
      await sequence.getByLabel('Request order').selectOption('started');
      await expect(sequence.getByLabel('Request order')).toHaveValue('started');
      await expect(sequence.getByLabel('Request order')).toBeFocused();
      await expect(records.first()).toContainText('#2 · GET · https://later.example');
      await expect(records.nth(1)).toContainText('Starts 1000 ms after the earliest reported request');
      await records.nth(1).getByText('Reported timings', { exact: true }).focus();
      await page.keyboard.press('Enter');
      await expect(records.nth(1)).toContainText('TLS (part of connect)');
      expect(await page.evaluate(() => ({
        hash: location.hash, local: Object.fromEntries(Object.entries(localStorage)), session: Object.fromEntries(Object.entries(sessionStorage)),
      }))).toEqual(beforeOrder);
      expect(collectionCount()).toBe(0);
    } else if (kind !== 'qr') {
      await expect(intake.getByRole('region', { name: 'Document extraction coverage' })).toContainText('partial');
      if (kind === 'pdf') await expect(intake).toContainText('page 1');
    }
    const [download] = await Promise.all([page.waitForEvent('download'), intake.getByRole('button', { name: 'Download review', exact: true }).click()]);
    const chunks: Buffer[] = []; for await (const chunk of (await download.createReadStream())!) chunks.push(Buffer.from(chunk));
    const output = Buffer.concat(chunks).toString('utf8'), report = JSON.parse(output);
    expect(report.source.kind).toBe(kind); expect(output).not.toMatch(/private-value|private-body|Bearer|access_token|\/private/u);
    if (kind === 'har') {
      expect(report.harReview.entries.map((entry: { sequence: number }) => entry.sequence)).toEqual([1, 2, 3]);
      expect(report.harReview.entries.map((entry: { durationMs: number | null }) => entry.durationMs)).toEqual([0, null, 100]);
    }
    await intake.getByRole('button', { name: `Use ${hostname} in Lookup`, exact: true }).click();
    await expect(page.locator('#query')).toHaveValue(hostname); await expect(page.locator('#query')).toBeFocused();
    expect(collectionCount()).toBe(0);
    await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Message, link or file', exact: true }).click();
  }
  await intake.getByLabel('Input type').selectOption('har');
  for (const entries of [
    [{ time: 10, request: { method: 'GET', url: 'https://undated.example/' }, response: { status: 200 } }], [],
  ]) {
    await intake.getByLabel('Select a file', { exact: true }).setInputFiles({ name: 'undated.har', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ log: { version: '1.2', entries } })) });
    await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
    const sequence = intake.getByRole('region', { name: 'Recorded HTTP sequence' });
    await expect(sequence).toContainText('No usable start times were reported');
    await expect(sequence.getByRole('list', { name: 'HTTP request records' }).getByRole('listitem')).toHaveCount(entries.length);
    if (!entries.length) await expect(sequence).toContainText('No request records to display');
  }
  await intake.getByLabel('Input type').selectOption('pdf');
  await intake.getByLabel('Select a file', { exact: true }).setInputFiles({ name: 'encrypted.pdf', mimeType: 'application/pdf', buffer: Buffer.from(selectedPdfFixture(true)) });
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  await expect(intake.getByRole('region', { name: 'Document extraction coverage' })).toContainText('encrypted');
  await expect(intake.getByRole('textbox', { name: /password/iu })).toHaveCount(0);
  expect(collectionCount()).toBe(0);
});

for (const document of selectedDocuments) {
  for (const theme of ['light', 'dark'] as const) {
    test(`${document.kind} intake remains accessible across viewports in ${theme}`, async ({ page }, testInfo) => {
      const { intake, collectionCount } = await openOfflineIntake(page);
      await reviewDocument(intake, document);
      await useTheme(page, theme);
      if (document.kind === 'har') {
        const timingSummaries = intake.getByRole('region', { name: 'Recorded HTTP sequence' }).getByText('Reported timings', { exact: true });
        await timingSummaries.first().click();
        await timingSummaries.last().click();
      }
      for (const width of [320, 390, 1024, 1280]) {
        await test.step(`${width}px`, async () => {
          await page.setViewportSize({ width, height: width < 500 ? 844 : 768 });
          await expectNoHorizontalOverflow(page);
          expect((await new AxeBuilder({ page }).include('.intake').analyze()).violations).toEqual([]);
          if (document.kind === 'har' && (width === 320 || width === 1280)) {
            if (captureVisualEvidenceEnabled()) { await intake.getByRole('region', { name: 'Recorded HTTP sequence' }).screenshot({
              path: testInfo.outputPath(`har-${width}-${theme}.png`),
            });
              const sequence = intake.getByRole('region', { name: 'Recorded HTTP sequence' });
              const previousDensity = await page.evaluate(() => globalThis.document.documentElement.dataset.density);
              for (const density of ['comfortable', 'compact']) {
                await page.evaluate(value => { globalThis.document.documentElement.dataset.density = value; }, density);
                await expectNoHorizontalOverflow(page);
                await sequence.getByLabel('Request order').scrollIntoViewIfNeeded();
                await page.screenshot({ path: testInfo.outputPath(`har-context-${width}-${theme}-${density}.png`) });
                await sequence.getByRole('listitem').last().locator('dl').scrollIntoViewIfNeeded();
                await page.screenshot({ path: testInfo.outputPath(`har-phases-${width}-${theme}-${density}.png`) });
              }
              await page.evaluate(value => {
                if (value === undefined) delete globalThis.document.documentElement.dataset.density;
                else globalThis.document.documentElement.dataset.density = value;
              }, previousDensity);
            }
          }
        });
      }
      expect(collectionCount()).toBe(0);
    });
  }
}

test('HAR intake without a document request lets the analyst select the page origin', async ({ page }) => {
  const { intake, collectionCount } = await openOfflineIntake(page);
  const har = { log: { version: '1.2', entries: [
    { startedDateTime: '2026-09-20T00:00:00Z', time: 1, request: { method: 'GET', url: 'https://api.other.example/a' }, response: { status: 401, content: { mimeType: 'text/html' } }, timings: {}, _resourceType: 'fetch' },
    { startedDateTime: '2026-09-20T00:00:01Z', time: 1, request: { method: 'POST', url: 'https://portal.request.example/b' }, response: { status: 200, content: { mimeType: 'application/json' } }, timings: {}, _resourceType: 'fetch' },
  ] } };
  await intake.getByLabel('Input type').selectOption('har');
  await intake.getByLabel('Select a file', { exact: true }).setInputFiles({ name: 'selected.har', mimeType: 'application/octet-stream', buffer: Buffer.from(JSON.stringify(har)) });
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  const hosts = intake.getByRole('region', { name: 'Hosts contacted' });
  // A fetch that returned HTML is not taken as the page.
  await expect(hosts).toContainText('No document request identifies the page');
  await expect(hosts.locator('tr[data-domain="unknown"]')).toHaveCount(2);
  const choice = hosts.getByLabel('Page origin');
  await expect(choice.locator('option')).toHaveText(['Not selected', 'https://api.other.example', 'https://portal.request.example']);
  await choice.selectOption('https://portal.request.example');
  await expect(hosts).toContainText('Page domain request.example, selected by you because the archive does not record a document request.');
  await expect(hosts.locator('tr[data-domain="page"]').getByRole('rowheader')).toContainText('request.example');
  await choice.selectOption('');
  await expect(hosts).toContainText('No document request identifies the page');
  expect(collectionCount()).toBe(0);
});

test('HAR review shows declared redirect origins and filters request rows by host group without exposing private URL parts', async ({ page }, testInfo) => {
  // Record exactly what the intake worker posts back to the page.
  await page.addInitScript(() => {
    const NativeWorker = window.Worker, posted: string[] = [];
    Object.defineProperty(window, '__intakeWorkerMessages', { value: posted });
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (options?.name === 'message-intake') this.addEventListener('message', event => posted.push(JSON.stringify(event.data)));
      }
    };
  });
  const { intake, collectionCount } = await openOfflineIntake(page);
  const at = (seconds: number) => new Date(Date.parse('2026-09-20T00:00:00Z') + seconds * 1000).toISOString();
  const entry = (url: string, status: number, seconds: number, redirectURL = '', resource = 'document') => ({ startedDateTime: at(seconds), time: 5,
    request: { method: 'GET', url, headers: [] }, response: { status, headers: [], content: { mimeType: 'text/html' }, redirectURL }, timings: {}, _resourceType: resource });
  const entries = [
    entry('https://start.request.example/sign-in?session=PRIVATE-QUERY', 302, 0, '/landing/PRIVATE-PATH?token=PRIVATE-TOKEN'),
    entry('https://start.request.example/landing/PRIVATE-PATH?token=PRIVATE-TOKEN', 200, 1),
    entry('https://start.request.example/out', 301, 2, 'https://elsewhere.example/PRIVATE-ELSEWHERE'),
    // Twenty-five requests to another host group, so the filtered view still pages.
    ...Array.from({ length: 25 }, (_, index) => entry(`https://cdn.other.example/asset-${index}.js`, 200, 3 + index, '', 'script')),
  ];
  await intake.getByLabel('Input type').selectOption('har');
  await intake.getByLabel('Select a file', { exact: true }).setInputFiles({ name: 'redirects.har', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ log: { version: '1.2', entries } })) });
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  const redirects = intake.getByRole('region', { name: 'Declared redirect destinations' });
  const declarations = redirects.getByRole('listitem');
  await expect(declarations).toHaveCount(2);
  await expect(declarations.locator('code')).toHaveText([
    'https://start.request.example',
    'https://elsewhere.example',
  ]);
  await expect(declarations.first()).toContainText('#1 · status 302');
  await expect(declarations.first()).toContainText('not shown to follow');
  await expect(declarations.first().getByRole('button', { name: 'Show candidate request #2 for redirect #1', exact: true })).toBeVisible();
  await expect(declarations.last()).toContainText('#3 · status 301');
  await expect(declarations.last()).toContainText('not established');
  await expect(redirects.getByRole('button', { name: /^Show candidate request/u })).toHaveCount(1);
  await expect(redirects.getByRole('link')).toHaveCount(0);
  const sequence = intake.getByRole('region', { name: 'Recorded HTTP sequence' });
  const records = sequence.getByRole('list', { name: 'HTTP request records' }).getByRole('listitem');
  await expect(records).toHaveCount(20);
  // Show one host group's rows from the keyboard; the filter applies before paging and keeps the order.
  const show = intake.getByRole('button', { name: 'Show request records for request.example' });
  await show.focus(); await page.keyboard.press('Enter');
  const status = sequence.getByRole('status').filter({ hasText: 'Showing' });
  await expect(status).toHaveText('Showing 3 of 28 request records for request.example.');
  await expect(status).toBeFocused();
  await expect(show).toHaveAttribute('aria-pressed', 'true');
  await expect(records.locator('strong')).toHaveText(['#1 · GET · https://start.request.example', '#2 · GET · https://start.request.example', '#3 · GET · https://start.request.example']);
  await expect(sequence.getByRole('navigation', { name: 'HTTP sequence pages' })).toHaveCount(0);
  await expect(sequence).toContainText('28 request records');
  const other = intake.getByRole('button', { name: 'Show request records for other.example' });
  await other.focus(); await page.keyboard.press('Enter');
  await expect(status).toHaveText('Showing 25 of 28 request records for other.example.');
  await expect(records).toHaveCount(20);
  await expect(sequence.getByRole('navigation', { name: 'HTTP sequence pages' })).toBeVisible();
  for (const [width, theme] of [[320, 'light'], [320, 'dark'], [1280, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await redirects.scrollIntoViewIfNeeded();
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await sequence.screenshot({ path: testInfo.outputPath(`har-redirects-${width}-${theme}.png`) });
  }
  await sequence.getByRole('button', { name: 'Show all hosts' }).press('Enter');
  await expect(status).toHaveCount(0);
  await expect(other).toBeFocused();
  await expect(other).toHaveAttribute('aria-pressed', 'false');
  // Neither the posted worker result, the page nor the download carries private URL parts.
  const posted = await page.evaluate(() => (window as unknown as { __intakeWorkerMessages: string[] }).__intakeWorkerMessages);
  expect(posted.length).toBeGreaterThan(0);
  for (const value of ['PRIVATE-PATH', 'PRIVATE-TOKEN', 'PRIVATE-QUERY', 'PRIVATE-ELSEWHERE']) {
    expect(posted.join('\n')).not.toContain(value);
    await expect(intake).not.toContainText(value);
  }
  const download = page.waitForEvent('download');
  await intake.getByRole('button', { name: 'Download review', exact: true }).first().click();
  const chunks: Buffer[] = [];
  for await (const chunk of (await (await download).createReadStream())!) chunks.push(Buffer.from(chunk));
  const saved = Buffer.concat(chunks).toString('utf8');
  expect(saved).not.toMatch(/PRIVATE-|redirectURL|declared destination|elsewhere\.example/u);
  expect(collectionCount()).toBe(0);
});

test('a declared redirect jumps to its retained request records across host filter and page boundaries and returns', async ({ page }, testInfo) => {
  const { intake, collectionCount } = await openOfflineIntake(page);
  const at = (seconds: number) => new Date(Date.parse('2026-09-20T00:00:00Z') + seconds * 1000).toISOString();
  const entry = (url: string, status: number, seconds: number, redirectURL = '', resource = 'document') => ({ startedDateTime: at(seconds), time: 5,
    request: { method: 'GET', url, headers: [] }, response: { status, headers: [], content: { mimeType: 'text/html' }, redirectURL }, timings: {}, _resourceType: resource });
  const entries = [
    entry('https://start.request.example/sign-in?session=PRIVATE-QUERY', 302, 0, '/landing/PRIVATE-PATH'),
    // Twenty-five requests to another host group put the candidate on the second page in archive order.
    ...Array.from({ length: 25 }, (_, index) => entry(`https://cdn.other.example/asset-${index}.js`, 200, 1 + index, '', 'script')),
    entry('https://start.request.example/landing/PRIVATE-PATH', 200, 30),
    entry('https://start.request.example/out', 301, 31, 'https://elsewhere.example/PRIVATE-ELSEWHERE'),
    entry('https://start.request.example/twice', 302, 32, 'https://dup.example/x'),
    entry('https://dup.example/x', 200, 33),
    entry('https://dup.example/x', 200, 34),
  ];
  await intake.getByLabel('Input type').selectOption('har');
  await intake.getByLabel('Select a file', { exact: true }).setInputFiles({ name: 'jump.har', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ log: { version: '1.2', entries } })) });
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  const redirects = intake.getByRole('region', { name: 'Declared redirect destinations' });
  const sequence = intake.getByRole('region', { name: 'Recorded HTTP sequence' });
  const records = sequence.getByRole('list', { name: 'HTTP request records' }).getByRole('listitem');
  const status = (text: string) => sequence.getByRole('status').filter({ hasText: text });
  // A candidate is offered only when it is the single eligible later request; no jump for none or an ambiguous match.
  await expect(redirects.getByRole('button')).toHaveText(['Show request #1', 'Show candidate #27', 'Show request #28', 'Show request #29']);
  await expect(redirects.getByRole('link')).toHaveCount(0);

  // Filter to the other host group on page 1, then jump to the candidate, which that filter hides.
  const other = intake.getByRole('button', { name: 'Show request records for other.example' });
  await other.focus(); await page.keyboard.press('Enter');
  await expect(status('Showing 25 of 31 request records for other.example.')).toBeVisible();
  const candidate = redirects.getByRole('button', { name: 'Show candidate request #27 for redirect #1', exact: true });
  await candidate.focus(); await page.keyboard.press('Enter');
  const target = records.filter({ hasText: '#27 · GET · https://start.request.example' });
  await expect(target).toBeFocused();
  const returnControl = sequence.getByRole('button', { name: 'Return to previous view' });
  await expect(returnControl).toHaveCount(1);
  await expect(target.getByRole('status')).toHaveText('Showing request #27 from the declared redirect list. The host filter for other.example is paused so the record can be shown.');
  await expect(sequence.getByRole('navigation', { name: 'HTTP sequence pages' })).toContainText('Page 2 of 2');
  await expect(other).toHaveAttribute('aria-pressed', 'false');
  // From the focused record, the next Tab stop is the return control inside it. Return restores the paused filter,
  // its page and focus on the control that started the jump.
  const targetReturn = target.getByRole('button', { name: 'Return to previous view' });
  await expect(target).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(targetReturn).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(candidate).toBeFocused();
  await expect(status('Showing 25 of 31 request records for other.example.')).toBeVisible();
  await expect(other).toHaveAttribute('aria-pressed', 'true');
  await expect(sequence.getByRole('navigation', { name: 'HTTP sequence pages' })).toContainText('Page 1 of 2');
  await expect(status('Showing request #')).toHaveCount(0);
  // The same jumped state stays within the page at each supported width and theme.
  await candidate.focus(); await page.keyboard.press('Enter');
  await expect(target.getByRole('status')).toContainText('is paused');
  for (const [width, theme] of [[320, 'light'], [320, 'dark'], [1280, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await sequence.screenshot({ path: testInfo.outputPath(`har-jump-${width}-${theme}.png`) });
  }
  await targetReturn.click();
  await expect(candidate).toBeFocused();
  await expect(other).toHaveAttribute('aria-pressed', 'true');
  await expect(status('Showing request #')).toHaveCount(0);

  // Without a filter, the source request on page 1 is shown from page 2 in the current order, and return restores page 2.
  await sequence.getByRole('button', { name: 'Show all hosts' }).press('Enter');
  await sequence.getByRole('navigation', { name: 'HTTP sequence pages' }).getByRole('button', { name: 'Next' }).click();
  const source = redirects.getByRole('button', { name: 'Show request #1, the redirect response', exact: true });
  await source.focus(); await page.keyboard.press('Enter');
  const first = records.filter({ hasText: '#1 · GET · https://start.request.example' });
  await expect(first).toBeFocused();
  await expect(first.getByRole('status')).toHaveText('Showing request #1 from the declared redirect list.');
  await expect(sequence.getByRole('navigation', { name: 'HTTP sequence pages' })).toContainText('Page 1 of 2');
  await page.keyboard.press('Tab');
  await expect(first.getByRole('button', { name: 'Return to previous view' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(source).toBeFocused();
  await expect(sequence.getByRole('navigation', { name: 'HTTP sequence pages' })).toContainText('Page 2 of 2');

  // Reviewing another archive clears an active jump.
  await source.focus(); await page.keyboard.press('Enter');
  await expect(status('Showing request #1')).toBeVisible();
  await intake.getByLabel('Select a file', { exact: true }).setInputFiles({ name: 'other.har', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ log: { version: '1.2', entries: entries.slice(0, 3) } })) });
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  await expect(sequence).toContainText('3 request records');
  await expect(status('Showing request #')).toHaveCount(0);
  for (const value of ['PRIVATE-PATH', 'PRIVATE-QUERY', 'PRIVATE-ELSEWHERE']) await expect(intake).not.toContainText(value);
  expect(collectionCount()).toBe(0);
});

test('a HAR record focus composes with the host filter, and a redirect jump pauses both and returns from the keyboard', async ({ page }, testInfo) => {
  const { intake, collectionCount } = await openOfflineIntake(page);
  const at = (seconds: number) => new Date(Date.parse('2026-09-21T00:00:00Z') + seconds * 1000).toISOString();
  const entry = (url: string, method: string, status: number, seconds: number, extra: Record<string, unknown> = {}, redirectURL = '') => ({ startedDateTime: at(seconds), time: 5,
    request: { method, url, headers: [] }, response: { status, headers: [], content: { mimeType: 'text/html' }, redirectURL }, timings: {}, _resourceType: 'document', ...extra });
  const entries = [
    entry('https://start.request.example/sign-in', 'GET', 302, 0, {}, '/landing'),
    ...Array.from({ length: 22 }, (_, index) => entry(`https://cdn.other.example/asset-${index}.js`, 'GET', 200, 1 + index, { _resourceType: 'script' })),
    // A reported failure with no HTTP status, and a write method; then a request with no status and no reported failure.
    entry('https://api.request.example/submit', 'POST', 0, 24, { _error: 'net::ERR_CONNECTION_RESET' }),
    entry('https://start.request.example/pending', 'GET', 0, 25),
    entry('https://api.other.example/update', 'PUT', 500, 26),
    entry('https://start.request.example/landing', 'GET', 200, 27),
    entry('https://img.static.example/logo.png', 'GET', 200, 28),
    // An unreadable entry is omitted by the reader, not checked by any view.
    {},
  ];
  await intake.getByLabel('Input type').selectOption('har');
  await intake.getByLabel('Select a file', { exact: true }).setInputFiles({ name: 'focus.har', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ log: { version: '1.2', entries } })) });
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  const redirects = intake.getByRole('region', { name: 'Declared redirect destinations' });
  const sequence = intake.getByRole('region', { name: 'Recorded HTTP sequence' });
  const records = sequence.getByRole('list', { name: 'HTTP request records' }).getByRole('listitem');
  const shown = records.locator('strong:first-child');
  const focus = sequence.getByRole('combobox', { name: 'Show records' });
  const filterStatus = sequence.locator('.host-filter').getByRole('status');
  await expect(sequence).toContainText('28 request records · 1 invalid entries omitted');
  await expect(focus.locator('option')).toHaveText(['All (28)', 'Recorded failures (2)', 'Write-method requests (2)']);

  // Host and focus intersect: the failure without a status counts, the request with no status and no failure does not.
  const request = intake.getByRole('button', { name: 'Show request records for request.example' });
  await request.focus(); await page.keyboard.press('Enter');
  await expect(focus.locator('option')).toHaveText(['All (4)', 'Recorded failures (1)', 'Write-method requests (1)']);
  await focus.selectOption('failures');
  await expect(shown).toHaveText(['#24 · POST · https://api.request.example']);
  await expect(filterStatus).toHaveText('Showing 1 of 28 request records for request.example, recorded failures only.');
  await expect(sequence).toContainText('A missing status alone is neither a failure nor a successful collection.');
  await focus.selectOption('writes');
  await expect(shown).toHaveText(['#24 · POST · https://api.request.example']);
  await expect(sequence).toContainText('The method alone does not show what a request sent or changed.');
  await focus.selectOption('all');
  await expect(shown).toHaveText(['#1 · GET · https://start.request.example', '#24 · POST · https://api.request.example', '#25 · GET · https://start.request.example', '#27 · GET · https://start.request.example']);

  // No match is not the same as unreadable input.
  await intake.getByRole('button', { name: 'Show request records for static.example' }).click();
  await focus.selectOption('failures');
  await expect(records).toHaveCount(0);
  await expect(sequence).toContainText('No retained request record matches this view. 1 invalid entry was omitted from the archive and cannot be checked.');

  // With another host and the failure focus, the candidate is hidden twice; the jump pauses both and names them.
  const other = intake.getByRole('button', { name: 'Show request records for other.example' });
  await other.click();
  await expect(shown).toHaveText(['#26 · PUT · https://api.other.example']);
  const candidate = redirects.getByRole('button', { name: 'Show candidate request #27 for redirect #1', exact: true });
  await candidate.focus(); await page.keyboard.press('Enter');
  const target = records.filter({ hasText: '#27 · GET · https://start.request.example' });
  await expect(target).toBeFocused();
  await expect(target.getByRole('status')).toHaveText('Showing request #27 from the declared redirect list. The host filter for other.example and the Recorded failures view are paused so the record can be shown.');
  await expect(sequence.getByRole('navigation', { name: 'HTTP sequence pages' })).toContainText('Page 2 of 2');
  await expect(focus).toHaveValue('all');
  await page.keyboard.press('Tab');
  await expect(target.getByRole('button', { name: 'Return to previous view' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(candidate).toBeFocused();
  await expect(focus).toHaveValue('failures');
  await expect(other).toHaveAttribute('aria-pressed', 'true');
  await expect(shown).toHaveText(['#26 · PUT · https://api.other.example']);
  await expect(filterStatus).toHaveText('Showing 1 of 28 request records for other.example, recorded failures only.');

  // Showing all hosts removes only the host constraint; the chosen record focus stays in effect and is stated.
  const allHosts = sequence.getByRole('button', { name: 'Show all hosts' });
  await allHosts.focus(); await page.keyboard.press('Enter');
  await expect(other).toBeFocused();
  await expect(focus).toHaveValue('failures');
  await expect(shown).toHaveText(['#24 · POST · https://api.request.example', '#26 · PUT · https://api.other.example']);
  await expect(filterStatus).toHaveText('Showing 2 of 28 request records, recorded failures only.');
  await expect(allHosts).toHaveCount(0);

  for (const [width, theme] of [[320, 'light'], [320, 'dark'], [1280, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await sequence.screenshot({ path: testInfo.outputPath(`har-focus-${width}-${theme}.png`) });
  }
  expect(collectionCount()).toBe(0);
});
