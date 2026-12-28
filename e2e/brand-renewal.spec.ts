import { createHash } from 'node:crypto';
import { expect, test } from './fixtures';
import { currentBrandProfileBrowserStore, expectNoHorizontalOverflow, migrateLegacyBrowserData, useTheme } from './helpers';
import { buildLookupEvidence } from '../lib/evidence-export.mts';
import { PROFILES_KEY, ACTIVE_KEY, ISO, profileFixture } from './brand-profile-fixtures';

function renewalEvidenceFile(domain: string, suffix: string) {
  return { name: `${suffix}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(buildLookupEvidence({
    query: domain, registrableDomain: domain, type: 'domain',
    availability: { state: 'registered', confidence: 'high', domain },
    rdap: { parsed: { domain, registrar: { name: 'Fixture registrar' }, events: [
      { action: 'expiration', date: '2027-01-20T00:00:00.000Z' },
      { action: 'registrar expiration', date: '2027-01-19T00:00:00.000Z' },
    ] }, fetchedAt: ISO },
    whois: { parsed: {}, chain: [] },
    diagnostics: { rdap: { status: 'success', fetchedAt: ISO }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
  }, { generatedAt: '2026-07-15T00:00:00.000Z', applicationVersion: '2.11.0' }))) };
}

test('the Brand calendar prepares a Fast Lookup for the selected official domain without collecting', async ({ page }) => {
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: currentBrandProfileBrowserStore([
    { ...profileFixture(), officialDomains: ['stored.example', 'second.example'] },
  ]), [ACTIVE_KEY]: 'profile-1' }, { destination: '/brands' });
  const queries: string[] = [];
  await page.route('**/api/lookup?*', route => { queries.push(route.request().url()); return route.abort(); });
  const calendar = page.getByRole('region', { name: 'Renewal and posture calendar', exact: true });
  const link = calendar.getByRole('link', { name: 'Prepare expiry Lookup for second.example', exact: true });
  expect(await link.evaluate(node => node.getBoundingClientRect().height)).toBeGreaterThanOrEqual(24);
  const discover = page.locator('#brand-candidate-review').getByRole('link', { name: 'Open Discover', exact: true });
  await expect(discover).toHaveAttribute('href', '/discover');
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 844 }); await useTheme(page, theme);
    for (const action of [link, discover]) {
      await expect(action).toBeVisible();
      await expect(action).toHaveCSS('text-decoration-line', 'underline');
    }
    await expectNoHorizontalOverflow(page);
  }
  await link.press('Enter');
  await expect(page).toHaveURL(/\/lookup\?q=second\.example&depth=fast#query$/u);
  await expect(page.locator('#query')).toHaveValue('second.example');
  expect(queries).toEqual([]);
});

test('the renewal ledger keeps source dates and exact file identities across selected Brands', async ({ page }) => {
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: currentBrandProfileBrowserStore([
    profileFixture(), { ...profileFixture(), id: 'profile-2', name: 'Other Brand', officialDomains: ['second.example'] },
  ]), [ACTIVE_KEY]: 'profile-1' }, { destination: '/brands' });
  const requests: string[] = [];
  await page.route('**/api/lookup?*', route => { requests.push(route.request().url()); return route.abort(); });
  const toggle = page.getByText('Review expiry across Brands', { exact: true });
  await toggle.press('Enter');
  const ledger = page.getByRole('region', { name: 'Brand renewal evidence ledger', exact: true });
  const plain = renewalEvidenceFile('stored.example', 'first');
  const marked = { ...plain, name: 'utf8-marker.json', buffer: Buffer.concat([Buffer.from('\uFEFF'), plain.buffer]) };
  await ledger.getByLabel('Saved Lookup evidence files', { exact: true }).setInputFiles([
    plain, { ...plain, name: 'same-bytes.json' }, marked, renewalEvidenceFile('second.example', 'other'),
    renewalEvidenceFile('outside.example', 'outside'),
    { name: 'unreadable.json', mimeType: 'application/json', buffer: Buffer.from('not JSON') },
  ]);
  await expect(ledger.getByRole('status')).toContainText('3 in-scope files · 1 outside scope · 1 identical files skipped · 1 unreadable or unsupported.');
  const rows = ledger.getByRole('listitem');
  await expect(rows).toHaveCount(3);
  const stored = rows.filter({ has: page.getByRole('heading', { name: 'stored.example', exact: true }) });
  await expect(stored).toHaveCount(2);
  for (const row of await stored.all()) {
    await row.getByText('Saved file identity', { exact: true }).press('Enter');
    await expect(row.locator('code')).toBeVisible();
  }
  expect((await stored.locator('code').allTextContents()).sort()).toEqual([plain, marked].map(file => createHash('sha256').update(file.buffer).digest('hex')).sort());
  const other = rows.filter({ hasText: 'second.example' });
  await expect(other).toContainText('Other Brand'); await expect(other).toContainText('Observed');
  await expect(other.locator('dl > div').filter({ has: page.getByText('Registry expiry event', { exact: true }) }).locator('dd')).toContainText('2027-01-20');
  await expect(other.locator('dl > div').filter({ has: page.getByText('Registrar registration expiration event', { exact: true }) }).locator('dd')).toContainText('2027-01-19');
  await expect(ledger).not.toContainText('outside.example');
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 760 }); await useTheme(page, theme); await expectNoHorizontalOverflow(page);
  }
  await toggle.press('Enter'); await expect(ledger).toHaveCount(0);
  await toggle.press('Enter'); await expect(ledger.getByRole('listitem')).toHaveCount(0);
  expect(requests).toEqual([]);
});

test('closing renewal review terminates the held batch and permits a new selection', async ({ page }) => {
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: currentBrandProfileBrowserStore([
    { ...profileFixture(), officialDomains: ['stored.example', 'second.example'] },
  ]), [ACTIVE_KEY]: 'profile-1' }, { destination: '/brands' });
  await page.evaluate(() => {
    const state = { held: false, terminated: false };
    Reflect.set(window, '__renewalBatchState', state);
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      readonly tracksRenewal: boolean;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.tracksRenewal = options?.name === 'lookup-evidence-replay';
        if (!this.tracksRenewal) return;
        window.Worker = NativeWorker;
        this.addEventListener('message', event => {
          if (event.data?.kind !== 'renewal') return;
          event.stopImmediatePropagation();
          state.held = true;
        }, { once: true });
      }
      override terminate() {
        if (this.tracksRenewal) state.terminated = true;
        super.terminate();
      }
    };
  });
  const batchState = () => page.evaluate(() => Reflect.get(window, '__renewalBatchState'));
  const toggle = page.getByText('Review expiry across Brands', { exact: true });
  const ledger = page.getByRole('region', { name: 'Brand renewal evidence ledger', exact: true });
  const picker = ledger.getByLabel('Saved Lookup evidence files', { exact: true });
  await toggle.press('Enter');
  await picker.setInputFiles(renewalEvidenceFile('stored.example', 'held'));
  await expect.poll(batchState).toEqual({ held: true, terminated: false });
  await expect(ledger).toHaveAttribute('aria-busy', 'true');
  await expect(ledger.getByRole('listitem')).toHaveCount(0);

  await toggle.press('Enter');
  await expect(ledger).toHaveCount(0);
  await expect.poll(batchState).toEqual({ held: true, terminated: true });
  await toggle.press('Enter');
  await picker.setInputFiles(renewalEvidenceFile('second.example', 'replacement'));
  await expect(ledger.getByRole('heading', { name: 'second.example', exact: true })).toBeVisible();
  await expect(ledger.getByRole('heading', { name: 'stored.example', exact: true })).toHaveCount(0);
});

test('the Brands calendar displays distinct records scheduled for the same date', async ({ page }) => {
  const date = '2026-08-01';
  const startsAt = `${date}T00:00:00.000Z`;
  const endsAt = '2026-08-02T00:00:00.000Z';
  const profile = { ...profileFixture(),
    protectionAttestations: ['registrar_mfa', 'registry_lock'].map(control => ({ control, state: 'observed', assertedAt: ISO, expiresAt: date })),
    desiredPostureBaselines: [{ domain: 'stored.example', approvedChangeWindows: [
      { id: 'dns-review', startsAt, endsAt, summary: 'Review DNS records' },
      { id: 'mail-review', startsAt, endsAt, summary: 'Review mail settings' },
    ] }],
  };
  await page.clock.setFixedTime(ISO);
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: currentBrandProfileBrowserStore([profile]), [ACTIVE_KEY]: profile.id }, { destination: '/brands' });
  const events = page.getByRole('region', { name: 'Renewal and posture calendar' }).getByRole('list', { name: 'Upcoming and due dates' });
  await expect(events.getByRole('listitem')).toHaveCount(4);
  for (const label of ['registrar mfa', 'registry lock', 'Review DNS records', 'Review mail settings']) {
    await expect(events.getByText(label, { exact: false })).toBeVisible();
  }
  await page.setViewportSize({ width: 375, height: 780 });
  await expectNoHorizontalOverflow(page);
});
