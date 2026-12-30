import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './fixtures';
import { MAX_EMBEDDED_LINK_DEPTH, MAX_INTAKE_LINKS } from '../packages/contracts/message-intake.mts';
import type { Page } from '@playwright/test';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { MAX_PUBLIC_LINK_TEXT_BYTES, MAX_PUBLIC_LINK_URL_BYTES } from '../frontend/src/lib/analysis/public-link-inspector.ts';
import { expectNoHorizontalOverflow, useTheme } from './helpers';

const MARKER = 'private-review-marker';
const LINK = `https://destination.example/private?token=${MARKER}#local`;
type PublicState = { databaseCalls: number; copies: string[]; failCopy: boolean; releaseCopy?: () => void; holdCopy: boolean; execution: boolean };

async function openInspector(page: Page, authenticated: boolean) {
  await page.addInitScript(() => {
    const state: PublicState = { databaseCalls: 0, copies: [], failCopy: false, holdCopy: false, execution: false };
    Object.assign(window, { publicLinkState: state });
    for (const name of ['open', 'deleteDatabase', 'databases'] as const) {
      const original = IDBFactory.prototype[name];
      if (typeof original === 'function') Object.defineProperty(IDBFactory.prototype, name, { configurable: true, value: (..._args: unknown[]) => {
        state.databaseCalls += 1;
        throw new Error('Public processing must not access a saved database.');
      } });
    }
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value: string) => {
      state.copies.push(value);
      if (state.failCopy) throw new Error('Private clipboard implementation detail');
      if (state.holdCopy) await new Promise<void>(resolve => { state.releaseCopy = resolve; });
    } } });
  });
  await page.route('**/api/session', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ authenticated }) }));
  const session = page.waitForResponse(response => new URL(response.url()).pathname === '/api/session');
  await page.goto('/link-inspector');
  await session;
  const inspector = page.getByRole('region', { name: 'Offline Link Inspector', exact: true });
  await expect(inspector).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.public-navigation-desktop .console-link')).toHaveAttribute('href', authenticated ? '/dashboard' : '/login');
  return inspector;
}

async function storageSnapshot(page: Page) {
  return page.evaluate(() => ({ local: Object.fromEntries(Object.entries(localStorage)), session: Object.fromEntries(Object.entries(sessionStorage)) }));
}

for (const authenticated of [false, true]) {
  test(`public link processing is inert and request/storage-free after ${authenticated ? 'authenticated' : 'anonymous'} page entry`, async ({ page }) => {
    const requests: { url: string; body: string | null; type: string }[] = [];
    const messages: string[] = [];
    const downloads: string[] = [];
    page.on('request', request => requests.push({ url: request.url(), body: request.postData(), type: request.resourceType() }));
    page.on('console', message => messages.push(message.text()));
    page.on('pageerror', error => messages.push(error.message));
    page.on('download', download => downloads.push(download.suggestedFilename()));
    const inspector = await openInspector(page, authenticated);
    const initialRequests = requests.length;
    const before = await storageSnapshot(page);
    await page.getByLabel('Link to inspect', { exact: true }).fill(LINK);
    await page.getByLabel('Displayed link text (optional)', { exact: true }).fill('different.example');
    await inspector.getByRole('button', { name: 'Review links', exact: true }).click();
    const results = inspector.getByRole('region', { name: 'Parsed links', exact: true });
    await expect(results).toContainText('destination.example');
    await expect(results).toContainText('Different hostname');
    const parts = results.getByRole('group', { name: 'Address parts for link 1', exact: true });
    await expect(parts.locator('dt')).toHaveText(['Protocol', 'Hostname', 'Registrable domain']);
    await expect(parts.locator('dd code')).toHaveText(['https://', 'destination.example', 'destination.example']);
    await expect(parts.getByText('1 non-empty segment', { exact: true })).toBeVisible();
    await expect(results).not.toContainText(MARKER);
    await expect(parts).not.toContainText('/private');
    await parts.locator('summary').filter({ hasText: 'Path' }).press('Enter');
    await expect(parts.getByText('/private', { exact: true })).toBeVisible();
    await expect(parts).not.toContainText(MARKER);
    await expect(results.getByRole('link')).toHaveCount(0);
    await expect(results.locator('iframe,img,script')).toHaveCount(0);
    await expect(results.locator('pre')).not.toBeVisible();
    await results.getByRole('button', { name: 'Copy hostname for link 1', exact: true }).click();
    await expect(inspector.getByRole('status').filter({ hasText: 'Copied the selected value.' })).toBeVisible();
    const reveal = results.locator('details').filter({ has: page.getByText('Reveal parsed URL for link 1', { exact: true }) });
    await reveal.locator('summary').focus(); await page.keyboard.press('Enter');
    await expect(reveal.locator('pre')).toHaveText(LINK);
    await expect(parts).not.toContainText(MARKER);
    await reveal.getByRole('button', { name: 'Copy parsed URL for link 1', exact: true }).click();
    expect(await page.evaluate(() => (window as typeof window & { publicLinkState: PublicState }).publicLinkState.copies)).toEqual(['destination.example', LINK]);
    expect(await storageSnapshot(page)).toEqual(before);
    expect(await page.evaluate(() => (window as typeof window & { publicLinkState: PublicState }).publicLinkState.databaseCalls)).toBe(0);
    await page.evaluate(value => {
      const input = document.getElementById('public-link-input') as HTMLTextAreaElement;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.form!.requestSubmit();
    }, `https://replacement.example/private?token=${MARKER}-replacement`);
    await expect(results).toContainText('replacement.example');
    await expect(results.locator('pre')).toHaveCount(1);
    await expect(results.locator('pre')).not.toBeVisible();
    await page.emulateMedia({ media: 'print' });
    const printed = page.getByRole('region', { name: 'Offline Link Inspector', exact: true, includeHidden: true });
    await expect(printed).toHaveCount(1); await expect(printed).not.toBeVisible();
    await page.emulateMedia({ media: 'screen' });
    const clear = inspector.getByRole('button', { name: 'Clear input and results', exact: true });
    await clear.click();
    await expect(page.getByLabel('Link to inspect', { exact: true })).toHaveValue('');
    await expect(page.getByLabel('Link to inspect', { exact: true })).toBeFocused();
    await expect(clear).toHaveCount(0);
    await expect(results).toHaveCount(0);
    await expect(page).toHaveURL('/link-inspector');
    expect(await storageSnapshot(page)).toEqual(before);
    const after = requests.slice(initialRequests);
    for (const request of after) {
      expect(request.body).toBeNull();
      const url = new URL(request.url);
      expect(url.origin).toBe(new URL(page.url()).origin);
      if (url.pathname === '/favicon.svg') {
        expect(url.search).toBe('');
        expect(['image', 'other']).toContain(request.type);
      } else {
        expect(url.pathname).toMatch(/^\/_app\//u);
        expect(['script', 'stylesheet', 'font', 'image']).toContain(request.type);
      }
    }
    expect(requests.some(request => request.url.includes(MARKER) || request.url.includes('destination.example') || request.body?.includes(MARKER))).toBe(false);
    expect(messages.join('\n')).not.toContain(MARKER);
    expect(downloads).toEqual([]);
  });
}

test('pasted markup and unsupported links stay inert; edits and navigation clear revealed results', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  const inspector = await openInspector(page, false);
  const results = inspector.getByRole('region', { name: 'Parsed links', exact: true });
  const review = inspector.getByRole('button', { name: 'Review links', exact: true });
  const singleLink = page.getByLabel('Link to inspect', { exact: true });
  await singleLink.fill('hxxps://signin.example/?next=https%3A%2F%2Faccounts.example%2Fverify');
  await page.getByLabel('Displayed link text (optional)', { exact: true }).fill('portal.example');
  await review.click();
  const parent = results.getByRole('article', { name: 'Link 1', exact: true });
  await expect(parent).toContainText('signin.example');
  await expect(parent.getByText('Embedded addresses', { exact: true })).toBeVisible();
  await expect(parent.getByText('accounts.example · link 2', { exact: true })).toBeVisible();
  await expect(parent).not.toContainText('?next=');
  await expect(parent).toContainText('portal.example');
  await expect(parent).toContainText('Different hostname');
  const child = results.getByRole('article', { name: /^Link 2/u });
  await expect(child).toContainText('accounts.example');
  await expect(child.locator('dd').last()).toHaveText('Link 1');
  await expect(results.getByRole('link')).toHaveCount(0);
  await singleLink.fill('https://identity.example/authorize?client_id=practice&scope=read&scope=write');
  await expect(results).toHaveCount(0);
  await review.click();
  await results.getByText('Sign-in settings in the link', { exact: true }).click();
  await expect(results.locator('dl > div').filter({ hasText: 'Requested scopes' })).toContainText('Repeated in the link');
  await page.getByRole('radio', { name: 'Pasted text', exact: true }).check();
  const input = page.getByLabel('Text containing links', { exact: true });
  await input.fill(`<script>window.publicLinkState.execution=true</script><img src="https://image.example/${MARKER}"> hxxps://EXAMPLE[.]COM/report!`);
  await inspector.getByRole('button', { name: 'Review links', exact: true }).click();
  await expect(results).toContainText('example.com');
  await expect(results.locator('img,script,a,iframe')).toHaveCount(0);
  expect(await page.evaluate(() => (window as typeof window & { publicLinkState: PublicState }).publicLinkState.execution)).toBe(false);
  expect(requests.some(url => url.includes('image.example') || url.includes(MARKER))).toBe(false);
  await input.fill('https://replacement.example/');
  await expect(results).toHaveCount(0);
  await inspector.getByRole('button', { name: 'Review links', exact: true }).click();
  await expect(results).toContainText('replacement.example');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(input).toHaveValue('');
  await expect(results).toHaveCount(0);
  await input.fill('https://replacement.example/');
  await inspector.getByRole('button', { name: 'Review links', exact: true }).click();
  await page.goto('/resources');
  await expect(page.getByRole('button', { name: 'Print this guide', exact: true })).toBeEnabled();
  await page.goBack();
  await expect(inspector).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByRole('textbox', { name: /^(?:Link to inspect|Text containing links)$/u })).toHaveValue('');
  await expect(page.getByRole('region', { name: 'Parsed links', exact: true })).toHaveCount(0);
  expect(requests.some(url => /(?:signin|accounts|portal|identity)\.example/u.test(url) || url.includes(MARKER))).toBe(false);
});

test('differences highlight only changed characters without making hostnames look like links', async ({ page }) => {
  const inspector = await openInspector(page, false);
  await page.getByLabel('Link to inspect', { exact: true }).fill('https://shop.example/');
  await page.getByLabel('Displayed link text (optional)', { exact: true }).fill('shop-new.example');
  await inspector.getByRole('button', { name: 'Review links', exact: true }).click();
  const summary = inspector.getByRole('group', { name: 'Summary', exact: true });
  await expect(summary.getByText('Hostnames differ')).toBeVisible();
  await expect(summary.locator('.domain-reading')).toHaveText(['shop-new.example', 'shop.example']);
  await expect(summary.locator('mark')).toHaveText('-new');
  await expect(summary.locator('mark')).toHaveCSS('text-decoration-line', 'none');
  await expect(summary.locator('mark')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(summary.locator('.base')).toHaveCount(0);

  await page.getByLabel('Link to inspect', { exact: true }).fill('https://sh0p-01.example/');
  await page.getByLabel('Displayed link text (optional)', { exact: true }).fill('shop-11.example');
  await inspector.getByRole('button', { name: 'Review links', exact: true }).click();
  await expect(summary.locator('.domain-reading')).toHaveText(['shop-11.example', 'sh0p-01.example']);
  await expect(summary.locator('mark')).toHaveText(['o', '1', '0', '0']);
  await expect(summary.locator('.substitution')).toHaveCount(0);
  await page.getByLabel('Displayed link text (optional)', { exact: true }).fill('shop-01.example');
  await inspector.getByRole('button', { name: 'Review links', exact: true }).click();
  const loupe = summary.locator('.substitution');
  await expect(loupe).toContainText('Character 3');
  await expect(loupe.locator('b')).toHaveText(['o', '0']);
  await expect(summary.getByRole('link')).toHaveCount(0);
});

test('a familiar prefix is shown apart from the registrable domain, and a message without a link has a next step', async ({ page }) => {
  const inspector = await openInspector(page, false);
  const results = inspector.getByRole('region', { name: 'Parsed links', exact: true });
  const review = inspector.getByRole('button', { name: 'Review links', exact: true });
  const summary = results.getByRole('group', { name: 'Summary', exact: true });
  const domain = summary.locator('dl > div').filter({ has: page.getByText('Registrable domain', { exact: true }) }).locator('dd');
  await page.getByLabel('Link to inspect', { exact: true }).fill('https://accounts.example.com.signin.example/start');
  await review.click();
  await expect(domain.locator('.registrable')).toHaveText('signin.example');
  await expect(domain).toContainText('starts with accounts.example.com, but that is only text in front of signin.example.');
  await expect(domain).toContainText('not in the bundled suffix list');
  await page.getByLabel('Link to inspect', { exact: true }).fill('https://example.com/start');
  await review.click();
  await expect(domain).toHaveText('example.com');

  await page.getByRole('radio', { name: 'Pasted text', exact: true }).check();
  const input = page.getByLabel('Text containing links', { exact: true });
  await input.fill('https://example.com-signin.example/a and https://mail.example.org/b');
  await review.click();
  await expect(results.getByRole('article', { name: 'Link 1', exact: true })).toContainText('starts with example.com, but that is only text in front of com-signin.example.');
  await expect(results.getByRole('article', { name: 'Link 2', exact: true })).toContainText('mail is only text in front of example.org.');
  await input.fill('Your account is on hold. Call us within one hour.');
  await review.click();
  await expect(results.getByRole('status')).toHaveText('No supported HTTP or HTTPS links were found.');
  await expect(results).toContainText('a channel you already trust');
  await expect(results.getByRole('link')).toHaveCount(0);
  await input.fill('Pay at ftp://files.example/invoice today');
  await review.click();
  await expect(results).toContainText('a channel you already trust');
  await page.setViewportSize({ width: 320, height: 800 });
  await expectNoHorizontalOverflow(page);
});

test('the link summary distinguishes excluded and unexamined nested links from none', async ({ page }) => {
  const inspector = await openInspector(page, false);
  const summary = inspector.getByRole('group', { name: 'Summary', exact: true });
  const parent = 'https://portal.example/';
  const within = (value: string) => parent + '?next=' + encodeURIComponent(value);
  const inspect = async (url: string) => {
    await page.getByLabel('Link to inspect', { exact: true }).fill(url);
    await inspector.getByRole('button', { name: 'Review links', exact: true }).click();
  };
  await inspect(parent);
  await expect(summary).toContainText('None found');
  await inspect(within('https://notice.example:8443/'));
  await expect(summary).toContainText('excluded from review');
  await expect(summary).not.toContainText('None found');
  let nested = 'https://notice.example/';
  for (let depth = 0; depth < MAX_EMBEDDED_LINK_DEPTH; depth++) nested = within(nested);
  await inspect(nested);
  await expect(summary).not.toContainText('Only part of the input was examined');
  await inspect(within(nested));
  await expect(summary).toContainText('Only part of the input was examined');
  await inspect(within('https://notice.example/'));
  await expect(summary).toContainText('notice.example');
  await expect(summary).not.toContainText('excluded from review');
});

test('a full link list says more may be left out, and a shorter list does not', async ({ page }) => {
  const inspector = await openInspector(page, false);
  const results = inspector.getByRole('region', { name: 'Parsed links', exact: true });
  await page.getByRole('radio', { name: 'Pasted text', exact: true }).check();
  for (const count of [MAX_INTAKE_LINKS - 1, MAX_INTAKE_LINKS, MAX_INTAKE_LINKS + 1]) {
    await page.getByLabel('Text containing links', { exact: true })
      .fill(Array.from({ length: count }, (_, index) => `https://link-${index}.example/`).join('\n'));
    await inspector.getByRole('button', { name: 'Review links', exact: true }).click();
    await expect(results.getByRole('status').first()).toContainText(`${Math.min(count, MAX_INTAKE_LINKS)} addresses found`);
    await expect(results.getByText('may be left out')).toHaveCount(count < MAX_INTAKE_LINKS ? 0 : 2);
    await expect(results).not.toContainText('Only part of');
  }
});

test('the parsed result attributes direct and embedded addresses, and the worked example leaves the visitor review intact', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  const inspector = await openInspector(page, false);
  const results = inspector.getByRole('region', { name: 'Parsed links', exact: true });
  const singleLink = page.getByLabel('Link to inspect', { exact: true });
  const displayed = page.getByLabel('Displayed link text (optional)', { exact: true });
  const visitorLink = 'https://login.example/start?return=https%3A%2F%2Fpayments.example%2Fconfirm';
  await singleLink.fill(visitorLink);
  await displayed.fill('help.example');
  await inspector.getByRole('button', { name: 'Review links', exact: true }).click();
  const summary = results.getByRole('group', { name: 'Summary', exact: true });
  const row = (term: string) => summary.locator('dl > div').filter({ has: page.getByText(term, { exact: true }) }).locator('dd');
  await expect(row('Name shown to you')).toHaveText('help.example');
  await expect(row('Site named by the link')).toHaveText('login.example');
  // The l is shared, as is the domain ending.
  await expect(summary.locator('code mark')).toHaveText(['he', 'p', 'ogin']);
  const embedded = row('Addresses written inside it');
  await expect(embedded.locator('li')).toHaveText('payments.example · link 2');
  await expect(summary).toContainText('This compares names only. It isn’t a safety or ownership check.');
  await expect(embedded).toContainText('not evidence of a redirect. No address was opened.');
  const [directLeft, insideLeft] = await results.locator('article').evaluateAll(articles => articles.map(item => item.getBoundingClientRect().left));
  expect(insideLeft!).toBeGreaterThan(directLeft!);
  await expect(results.getByRole('article', { name: 'Link 2 · inside another link', exact: true })).toContainText('Found insideLink 1');

  const toggle = inspector.getByRole('button', { name: 'Try this example', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  const example = inspector.getByRole('region', { name: 'Fictional example', exact: true });
  await expect(inspector.getByRole('button', { name: 'Hide the fictional example', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(inspector.getByRole('button', { name: 'Hide the fictional example', exact: true })).toHaveAttribute('aria-controls', 'public-link-example');
  const exampleSummary = example.getByRole('group', { name: 'Example summary', exact: true });
  await expect(exampleSummary.locator('dl > div').filter({ hasText: 'Name shown to you' }).locator('dd')).toHaveText('portal.example');
  await expect(exampleSummary.locator('dl > div').filter({ hasText: 'Site named by the link' }).locator('dd')).toHaveText('signin.example');
  await expect(exampleSummary.locator('dl > div').filter({ hasText: 'Addresses written inside it' }).locator('li')).toHaveText('accounts.example · example link 2');
  await expect(example.getByRole('article', { name: 'Example link 2 · inside another link', exact: true })).toContainText('Found insideExample link 1');
  await expect(exampleSummary.locator('code mark')).toHaveText(['portal', 'signin']);
  await expect(example.getByRole('link')).toHaveCount(0);
  // The visitor's input, displayed text and review are untouched by the example.
  await expect(singleLink).toHaveValue(visitorLink);
  await expect(displayed).toHaveValue('help.example');
  await expect(row('Site named by the link')).toHaveText('login.example');
  await expect(inspector.getByRole('button', { name: 'Copy hostname for link 1', exact: true })).toHaveCount(1);
  await expect(inspector.getByRole('button', { name: 'Copy hostname for example link 1', exact: true })).toHaveCount(1);
  await inspector.getByRole('button', { name: 'Hide the fictional example', exact: true }).click();
  await expect(example).toHaveCount(0);
  await expect(row('Site named by the link')).toHaveText('login.example');

  // Editing still invalidates only the visitor review; the example is independent.
  await toggle.click();
  await displayed.fill('help');
  await expect(results).toHaveCount(0);
  await expect(example).toBeVisible();
  await inspector.getByRole('button', { name: 'Review links', exact: true }).click();
  await expect(row('Name shown to you')).toHaveText('The displayed text was supplied, but no site name could be read from it.');
  await expect(summary).not.toContainText('compares names only');
  await inspector.getByRole('button', { name: 'Clear input and results', exact: true }).click();
  await expect(results).toHaveCount(0);
  await expect(singleLink).toHaveValue('');
  await expect(example).toBeVisible();
  expect(requests.some(url => /(?:login|payments|help|signin|accounts|portal)\.example/u.test(url))).toBe(false);
});

test('pasted text gets one scoped summary and the worked example opens by its toggle by keyboard at narrow and desktop widths', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  const inspector = await openInspector(page, false);
  await page.getByRole('radio', { name: 'Pasted text', exact: true }).check();
  const input = page.getByLabel('Text containing links', { exact: true });
  const pasted = 'Old notice https://first.example/a and hxxps://second.example/b?next=https%3A%2F%2Finner.example%2Fc then https://third.example/';
  await input.fill(pasted);
  await inspector.getByRole('button', { name: 'Review links', exact: true }).click();
  const results = inspector.getByRole('region', { name: 'Parsed links', exact: true });
  const summary = results.getByRole('group', { name: 'Summary', exact: true });
  await expect(summary).toContainText('In the reviewed text: 3 links, with 1 address written inside them.');
  await expect(results.getByText('not evidence of a redirect. No address was opened.', { exact: false })).toHaveCount(1);
  await expect(summary.locator('dl')).toHaveCount(0);
  await expect(results.getByRole('article')).toHaveCount(4);
  await expect(results.getByRole('article', { name: 'Link 3 · inside another link', exact: true })).toContainText('Found insideLink 2');
  for (const [width, theme] of [[320, 'light'], [320, 'dark'], [1280, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 760 });
    await useTheme(page, theme);
    const show = inspector.getByRole('button', { name: 'Try this example', exact: true });
    await show.focus();
    await page.keyboard.press('Enter');
    const hide = inspector.getByRole('button', { name: 'Hide the fictional example', exact: true });
    const example = inspector.getByRole('region', { name: 'Fictional example', exact: true });
    await expect(hide).toBeFocused();
    await expect(example.getByRole('heading', { name: 'Fictional example', exact: true })).toBeInViewport();
    expect(await example.evaluate((node, other) => Boolean(node.compareDocumentPosition(other!) & Node.DOCUMENT_POSITION_FOLLOWING),
      await results.elementHandle())).toBe(true);
    await expect(input).toHaveValue(pasted);
    await expect(results.getByRole('article')).toHaveCount(4);
    await expectNoHorizontalOverflow(page);
    await page.keyboard.press('Enter');
    await expect(example).toHaveCount(0);
    await expect(show).toBeFocused();
    await expect(results.getByRole('article')).toHaveCount(4);
  }
  expect(requests.some(url => /(?:first|second|inner|third)\.example/u.test(url))).toBe(false);
});

test('rejects oversized browser input without reviewing a shortened prefix', async ({ page }) => {
  const inspector = await openInspector(page, false);
  const review = inspector.getByRole('button', { name: 'Review links', exact: true });
  const results = inspector.getByRole('region', { name: 'Parsed links', exact: true });
  const link = inspector.getByLabel('Link to inspect', { exact: true });
  const displayed = inspector.getByLabel('Displayed link text (optional)', { exact: true });
  await link.fill('https://previous.example/');
  await review.click();
  await expect(results).toContainText('previous.example');
  const prefix = 'https://signin.example/?context=';
  await link.selectText();
  await page.keyboard.insertText(prefix + 'a'.repeat(MAX_PUBLIC_LINK_URL_BYTES - prefix.length) + '&next=https%3A%2F%2Faccounts.example%2F');
  await expect(link).toHaveValue('https://previous.example/');
  await expect(link).toHaveAttribute('aria-invalid', 'true');
  await expect(inspector.getByRole('alert')).toBeVisible();
  await expect(review).toBeDisabled();
  await expect(results).toHaveCount(0);
  await link.fill('https://smaller.example/');
  await displayed.fill('é'.repeat(MAX_PUBLIC_LINK_URL_BYTES / 2 + 1));
  await expect(displayed).toHaveAttribute('aria-invalid', 'true');
  await expect(review).toBeDisabled();
  await displayed.fill('shown.example');
  await review.click();
  await expect(results).toContainText('smaller.example');

  await inspector.getByRole('radio', { name: 'Pasted text', exact: true }).check();
  const prose = inspector.getByLabel('Text containing links', { exact: true });
  await prose.focus();
  await page.keyboard.insertText('https://first.example/\n' + 'a'.repeat(MAX_PUBLIC_LINK_TEXT_BYTES) + '\nhttps://last.example/');
  await expect(prose).toHaveValue('');
  await expect(prose).toHaveAttribute('aria-invalid', 'true');
  await expect(inspector.getByRole('alert')).toBeVisible();
  await expect(review).toBeDisabled();
  await expect(results).toHaveCount(0);
  await prose.fill('https://last.example/');
  await review.click();
  await expect(results).toContainText('last.example');
});

test('clipboard failures are sanitised and late completions cannot restore a cleared review', async ({ page }) => {
  const inspector = await openInspector(page, false);
  await page.getByLabel('Link to inspect', { exact: true }).fill(LINK);
  await inspector.getByRole('button', { name: 'Review links', exact: true }).click();
  await page.evaluate(() => { (window as typeof window & { publicLinkState: PublicState }).publicLinkState.failCopy = true; });
  await inspector.getByRole('button', { name: 'Copy hostname for link 1', exact: true }).click();
  await expect(inspector.getByRole('status').filter({ hasText: 'Copy was unavailable.' })).toBeVisible();
  await expect(inspector).not.toContainText('Private clipboard implementation detail');
  await page.evaluate(() => { const state = (window as typeof window & { publicLinkState: PublicState }).publicLinkState; state.failCopy = false; state.holdCopy = true; });
  await inspector.getByRole('button', { name: 'Copy hostname for link 1', exact: true }).click();
  await page.evaluate(() => { const state = (window as typeof window & { publicLinkState: PublicState }).publicLinkState; state.failCopy = true; state.holdCopy = false; });
  await inspector.getByText('Reveal parsed URL for link 1', { exact: true }).click();
  await inspector.getByRole('button', { name: 'Copy parsed URL for link 1', exact: true }).click();
  await expect(inspector.getByRole('status').filter({ hasText: 'Copy was unavailable.' })).toBeVisible();
  await page.evaluate(async () => { (window as typeof window & { publicLinkState: PublicState }).publicLinkState.releaseCopy?.(); await Promise.resolve(); });
  await expect(inspector.getByRole('status').filter({ hasText: 'Copy was unavailable.' })).toBeVisible();
  await expect(inspector.getByRole('status').filter({ hasText: 'Copied the selected value.' })).toHaveCount(0);
  await page.evaluate(() => { const state = (window as typeof window & { publicLinkState: PublicState }).publicLinkState; state.failCopy = false; state.holdCopy = true; });
  await inspector.getByRole('button', { name: 'Copy hostname for link 1', exact: true }).click();
  await inspector.getByRole('button', { name: 'Clear input and results', exact: true }).click();
  await page.evaluate(() => (window as typeof window & { publicLinkState: PublicState }).publicLinkState.releaseCopy?.());
  await expect(inspector.getByRole('region', { name: 'Parsed links', exact: true })).toHaveCount(0);
  await expect(inspector.getByRole('status')).toHaveCount(0);
});

test('the mobile inspector leads with the form and returns focus from searchable documentation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const inspector = await openInspector(page, false);
  await expect(inspector.getByRole('button', { name: 'Review links', exact: true })).toBeInViewport({ ratio: 1 });
  const documentation = page.getByRole('button', { name: 'Browse documentation' });
  await documentation.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Documentation', exact: true });
  await expect(dialog.getByRole('searchbox')).toBeFocused();
  await expect(dialog.getByRole('link', { name: 'Read the result', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(documentation).toBeFocused();
});

test('local link review supports keyboard operation, both themes and narrow reading without active destinations', async ({ page }, testInfo) => {
  const inspector = await openInspector(page, false);
  await page.getByLabel('Link to inspect', { exact: true }).fill('https://long-name.example/' + 'a'.repeat(250));
  const submit = inspector.getByRole('button', { name: 'Review links', exact: true });
  await submit.focus(); await page.keyboard.press('Enter');
  await expect(inspector.getByRole('region', { name: 'Parsed links', exact: true })).toContainText('long-name.example');
  await inspector.getByText('Reveal parsed URL for link 1', { exact: true }).focus(); await page.keyboard.press('Enter');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1280, 2560]) {
      await page.setViewportSize({ width, height: 844 });
      await expectNoHorizontalOverflow(page);
      await expect(inspector.getByRole('button', { name: 'Copy parsed URL for link 1', exact: true })).toBeEnabled();
      const a11y = await new AxeBuilder({ page }).include('.inspector').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
      expect(a11y.violations).toEqual([]);
      if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`public-links-${theme}-${width}.png`), fullPage: true });
    }
  }
});

test('prerendered link controls cannot submit supplied input before client initialisation', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto('/link-inspector');
    await expect(page.getByRole('button', { name: 'Review links', exact: true })).toBeDisabled();
    await expect(page.getByLabel('Link to inspect', { exact: true })).toBeDisabled();
    await expect(page.getByRole('region', { name: 'Parsed links', exact: true })).toHaveCount(0);
  } finally { await context.close(); }
});
