import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { expect, test } from './fixtures';
import { expectNoHorizontalOverflow, useTheme } from './helpers';

test('contact handoff keeps the draft local and reveals only the selected role route', async ({ page }) => {
  const submissions: unknown[] = [];
  let releaseSubmission = () => {};
  let markSubmissionStarted = () => {};
  const submissionGate = new Promise<void>((resolve) => { releaseSubmission = resolve; });
  const submissionStarted = new Promise<void>((resolve) => { markSubmissionStarted = resolve; });

  await page.route('**/api/contact-route', async (route) => {
    const request = route.request();
    if (request.method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          available: true,
          siteKey: 'public-test-key',
          categories: ['privacy', 'security'],
        }),
      });
      return;
    }

    submissions.push(request.postDataJSON());
    markSubmissionStarted();
    await submissionGate;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ category: 'privacy', route: 'privacy!office+report@example.test' }),
    });
  });
  await page.route(
    'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
    async (route) => route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: `window.turnstile={
        render:(container,options)=>{
          const verification=document.createElement('button');
          verification.type='button';
          verification.textContent='Verification ready';
          verification.style.width=options.size==='compact'?'150px':'300px';
          verification.style.height=options.size==='compact'?'140px':'65px';
          container.replaceChildren(verification);
          queueMicrotask(()=>options.callback('fixture'));
          return 'contact-widget';
        },
        reset:()=>{},
        remove:()=>{}
      };`,
    }),
  );

  await page.goto('/contact');

  await expect(page.getByRole('heading', { name: 'Prepare a contact email' })).toBeVisible();
  await expect(page.getByText('Your draft stays in this browser.')).toBeVisible();
  await expect(page.getByText('Verification ready')).toBeVisible();
  const challenge = page.getByRole('button', { name: 'Verification ready' });
  const fits = () => challenge.evaluate(button => {
    const control = button.getBoundingClientRect(), shell = button.closest('.challenge-shell')!.getBoundingClientRect();
    return control.left >= shell.left && control.right <= shell.right && control.bottom <= shell.bottom;
  });
  await expect(challenge).toHaveCSS('width', '300px');
  expect(await fits()).toBe(true);
  await expect(page.locator('body')).not.toContainText('privacy!office+report@example.test');

  await page.getByLabel('Subject').fill('A bounded privacy request');
  await page.getByLabel('Message').fill('This private draft must not cross the application boundary.');
  await page.getByRole('button', { name: 'Verify and prepare email' }).click();
  await submissionStarted;
  await expect(page.getByLabel('Contact category')).toBeDisabled();
  await page.getByLabel('Contact category').evaluate((element) => {
    const select = element as HTMLSelectElement;
    select.value = 'security';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.getByLabel('Contact category')).toHaveValue('security');
  releaseSubmission();

  await expect.poll(() => submissions).toEqual([
    { category: 'privacy', token: 'fixture' },
  ]);
  const draftLink = page.getByRole('link', { name: 'Open email draft' });
  await expect(draftLink).toBeVisible();
  await expect(page.getByText('privacy!office+report@example.test', { exact: true })).toBeVisible();
  await expect(draftLink).toHaveAttribute(
    'href',
    /subject=A%20bounded%20privacy%20request&body=Contact%20category%3A%20Privacy%20request/u,
  );
  await expect(page.getByText('Nothing has been sent.')).toBeVisible();

  await page.getByLabel('Subject').fill('Updated local subject');
  await page.getByLabel('Message').fill('Updated local message.');
  await expect(draftLink).toHaveAttribute(
    'href',
    'mailto:privacy!office%2Breport@example.test?subject=Updated%20local%20subject&body=Contact%20category%3A%20Privacy%20request%0A%0AUpdated%20local%20message.',
  );
  expect(submissions).toEqual([{ category: 'privacy', token: 'fixture' }]);
  await expectNoHorizontalOverflow(page);

  await page.setViewportSize({ width: 320, height: 700 });
  await expect(challenge).toHaveCSS('width', '150px');
  expect(await fits()).toBe(true);
  await challenge.focus();
  await expect(challenge).toBeFocused();
  await expectNoHorizontalOverflow(page);
  await useTheme(page, 'dark');
  await page.reload();
  await expect(challenge).toHaveCSS('width', '150px');
  expect(await fits()).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(challenge).toHaveCSS('width', '300px');
  expect(await fits()).toBe(true);
});

test('contact handoff fails closed when a deployment is not configured', async ({ page }) => {
  await page.route('**/api/contact-route', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ available: false, siteKey: null, categories: [] }),
  }));

  await page.goto('/contact');

  await expect(page.getByText('The protected contact route is not available on this deployment.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Verify and prepare email' })).toBeDisabled();
  await expect(page.locator('script[src*="challenges.cloudflare.com"]')).toHaveCount(0);
});

test('the contact form precedes route guidance on narrow screens without losing disclosures', async ({ page }, testInfo) => {
  await page.route('**/api/contact-route', route => route.fulfill({ json: { available: false, siteKey: null, categories: [] } }));
  await page.goto('/contact');
  await expect(page.getByRole('heading', { name: 'Prepare a contact email' })).toBeVisible();
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => scrollTo(0, 0));
      const form = page.locator('.contact-form');
      const guidance = page.locator('.contact-notes');
      await expect(form.getByText('Your draft stays in this browser.')).toBeVisible();
      await expect(guidance).toContainText('does not submit third-party abuse reports');
      await expect(page.getByLabel('Subject')).toBeInViewport({ ratio: 1 });
      const formBox = await form.boundingBox();
      const guidanceBox = await guidance.boundingBox();
      expect(formBox).not.toBeNull();
      expect(guidanceBox).not.toBeNull();
      expect(formBox!.y + formBox!.height).toBeLessThanOrEqual(guidanceBox!.y);
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`contact-${theme}-${width}.png`) }); }
    }
  }
});
