import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { expect, test } from './fixtures';
import { openCaseSection } from './console-navigation';
import { expectCloseToRespectFocus } from './dialog-focus';
import { boundingBox, expectNoHorizontalOverflow, readBrowserLocalCollection, useTheme } from './helpers';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { CASE_REPORT_SCHEMA_VERSION } from '../frontend/src/lib/analysis/case-report';

const packageVersion = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;

// Every domain here is a local/invalid value (RFC 2606 .invalid, or dotless
// bad-domain-* that classifyQuery rejects with a 400). Case features are
// entirely browser-local: creating and editing a case never reaches an
// upstream service, and the shared fixture's network guard enforces that.

import { caseRecord, openSeededTimelineCase, snapshot } from './case-test-fixtures';


test.describe('evidence timeline', () => {
  test('period selection keeps snapshot details, comparison context and the full reset accessible', async ({ page }) => {
    const evidenceHistory = Array.from({ length: 8 }, (_, index) => {
      const capturedAt = new Date(Date.UTC(2026, 5, index + 1)).toISOString();
      return snapshot({ id: 'period-' + index, capturedAt, firstCapturedAt: capturedAt, registrar: 'Example registrar ' + index });
    });
    await openSeededTimelineCase(page, 'period.invalid', [caseRecord({
      id: 'period-case', domain: 'period.invalid', evidenceHistory, updatedAt: evidenceHistory[7]!.capturedAt,
    })], CASE_SCHEMA_VERSION);
    const controls = page.getByRole('group', { name: 'Timeline periods', exact: true });
    const periods = controls.getByRole('button', { name: / 2 records · UTC$/u });
    await expect(periods).toHaveCount(4);
    const entries = page.locator('.timeline-entry');
    await expect(entries).toHaveCount(8);
    await entries.first().locator('.timeline-toggle').press('Enter');
    await periods.last().press('Enter');
    await expect(entries).toHaveCount(2);
    await expect(entries.last()).toContainText('Example registrar 5');
    await expect(entries.last().locator('.timeline-incomparable')).toBeVisible();
    await expect(entries.last().locator('.timeline-changes')).toHaveCount(0);
    await expect(entries.first().locator('.timeline-detail')).toBeVisible();
    await page.setViewportSize({ width: 320, height: 700 });
    await periods.first().press('Space');
    await expect(entries.last().locator('.timeline-baseline')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await controls.getByRole('button', { name: 'All periods' }).press('Enter');
    await expect(entries).toHaveCount(8);
    await expect(entries.first().locator('.timeline-detail')).toBeVisible();
  });

  test('an incomplete web check stays visible without claiming removed signals or reduced Risk', async ({ page }, testInfo) => {
    await openSeededTimelineCase(page, 'quality.invalid', [caseRecord({ id: 'quality-case', domain: 'quality.invalid', evidenceHistory: [
      snapshot({ id: 'quality-before', capturedAt: '2026-06-01T00:00:00.000Z', riskScore: 80, hasPasswordField: true,
        webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' } }),
      snapshot({ id: 'quality-after', capturedAt: '2026-07-01T00:00:00.000Z', riskScore: 10, hasPasswordField: false,
        webCollectionQuality: { version: 1, page: 'unavailable', favicon: 'unknown', combined: 'partial' } }),
    ] })], CASE_SCHEMA_VERSION);
    const latest = page.locator('.timeline-entry').first();
    await expect(latest).toContainText('Collection limits comparison');
    await expect(latest.locator('.timeline-change')).toHaveCount(0);
    await expect(latest.locator('.timeline-incomparable-note')).toContainText('not treated as additions or removals');
    const riskSummary = page.locator('dl.evidence dt').filter({ hasText: /^Risk$/ }).locator('..').locator('dd').nth(1);
    await expect(riskSummary).toContainText('10');
    await expect(riskSummary).toContainText('Incomplete or unknown web collection; score is not comparable.');
    for (const width of [1280, 1024, 390, 320]) for (const theme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: width < 400 ? 844 : 768 });
      await useTheme(page, theme);
      await expectNoHorizontalOverflow(page);
      await expect(latest.locator('.timeline-incomparable-note')).toBeVisible();
      if (width === 1280 || width === 320) if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`collection-quality-${width}-${theme}.png`) }); }
    }
  });

  test('equal-time conflicting snapshots stay reviewable without a chosen summary or temporal change', async ({ page }) => {
    await openSeededTimelineCase(page, 'equal-time.invalid', [caseRecord({
      id: 'case-equal-time', domain: 'equal-time.invalid', evidenceHistory: [
        snapshot({ id: 'low', riskScore: 10 }), snapshot({ id: 'high', riskScore: 90 }),
      ],
    })], CASE_SCHEMA_VERSION);
    await expect(page.getByText(/Distinct snapshots share the latest capture time/)).toBeVisible();
    await expect(page.locator('dl.evidence')).toHaveCount(0);
    await expect(page.locator('.timeline-entry')).toHaveCount(2);
    await expect(page.locator('.timeline-changes')).toHaveCount(0);
    await expect(page.locator('.timeline-baseline')).toHaveCount(0);
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      for (const button of await page.locator('.timeline-toggle').all()) {
        if (await button.getAttribute('aria-expanded') !== 'true') { await button.focus(); await button.press('Enter'); }
      }
      await expect(page.locator('.timeline-detail')).toHaveCount(2);
      await expectNoHorizontalOverflow(page);
    }
  });

  test('a case with no evidence shows the empty state', async ({ page }) => {
    await openSeededTimelineCase(page, 'no-evidence.invalid', [
      caseRecord({ id: 'empty-ev', domain: 'no-evidence.invalid', evidenceHistory: [] }),
    ]);

    await expect(page.locator('.timeline-empty')).toBeVisible();
    await expect(page.locator('.timeline-empty')).toHaveText(/No evidence captured yet/);
    await expect(page.locator('.timeline-list')).toHaveCount(0);
    await expect(page.locator('.timeline-controls button')).toHaveCount(0);
  });

  test('a single snapshot shows as a baseline with no changes', async ({ page }) => {
    await openSeededTimelineCase(page, 'baseline.invalid', [
      caseRecord({
        id: 'single-snap',
        domain: 'baseline.invalid',
        source: 'lookup',
        evidenceHistory: [
          snapshot({ id: 'ev-abc', fingerprint: 'abc', nameservers: ['ns1.example.com'], hasMx: true, activityStatus: 'active', pageTitle: 'Example Site' }),
        ],
      }),
    ]);

    await expect(page.locator('.timeline-header small')).toHaveText('1 snapshot');
    await expect(page.locator('.timeline-badge.timeline-baseline')).toBeVisible();
    await expect(page.locator('.timeline-badge.timeline-changed')).toHaveCount(0);
    await expect(page.locator('.timeline-changes')).toHaveCount(0);
  });

  test('multiple snapshots display newest-first with changes', async ({ page }) => {
    await openSeededTimelineCase(page, 'multi.invalid', [
      caseRecord({
        id: 'multi-snap',
        domain: 'multi.invalid',
        status: 'reviewing',
        disposition: 'suspicious',
        source: 'lookup',
        evidenceHistory: [
          snapshot({
            id: 'ev-older', fingerprint: 'older',
            webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
            firstCapturedAt: '2026-05-01T00:00:00.000Z', capturedAt: '2026-05-01T00:00:00.000Z',
            availability: 'available', riskScore: 20, registrar: 'Old Registrar', hasMx: false,
          }),
          snapshot({
            id: 'ev-newer', fingerprint: 'newer',
            webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
            firstCapturedAt: '2026-06-01T00:00:00.000Z', capturedAt: '2026-06-01T00:00:00.000Z',
            source: 'bulk', availability: 'registered', riskScore: 85, registrar: 'New Registrar',
            hasMx: true, activityStatus: 'active', pageTitle: 'New Site', nameservers: ['ns1.new.example'],
          }),
        ],
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
      }),
    ], CASE_SCHEMA_VERSION);

    await expect(page.locator('.timeline-header small')).toHaveText('2 snapshots');
    const entries = page.locator('.timeline-entry');
    await expect(entries).toHaveCount(2);

    const firstEntry = entries.first();
    await expect(firstEntry.locator('.timeline-index')).toHaveText('#1');
    await expect(firstEntry.locator('.timeline-badge.timeline-changed')).toBeVisible();
    const firstChanges = firstEntry.locator('.timeline-change');
    await expect(firstChanges.first()).toBeVisible();
    await expect(firstEntry.locator('.timeline-change strong').filter({ hasText: 'Risk score' })).toBeVisible();
  });

  test('compact HTTP evidence renders without retaining a URL path or header values', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openSeededTimelineCase(page, 'http-summary.invalid', [
      caseRecord({
        id: 'http-summary', domain: 'http-summary.invalid',
        evidenceHistory: [snapshot({
          id: 'ev-http', fingerprint: 'http-summary',
          httpSummaryVersion: 1,
          httpEvidenceStatus: 'success',
          httpFinalOrigin: 'https://login.http-summary.invalid/private/path?token=secret',
          httpResponseStatus: 200,
          httpTransportSecurity: 'https',
          httpRedirectCount: 2,
          httpCrossOriginRedirect: true,
          httpHttpsDowngrade: false,
          httpContentType: 'text/html; charset=utf-8',
          httpSecurityHeaders: ['hsts', 'content-security-policy'],
        })],
      }),
    ]);

    await page.locator('.timeline-toggle').click();
    const group = page.locator('.timeline-group', { hasText: 'HTTP' });
    await expect(group).toContainText('https://login.http-summary.invalid');
    await expect(group).toContainText('Content Security Policy, HSTS');
    await expect(group).not.toContainText('/private/path');
    await expect(group).not.toContainText('token=secret');
    await expectNoHorizontalOverflow(page);
  });

  test('current Case evidence presents profile provenance and its limitation beside Risk', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openSeededTimelineCase(page, 'profile-provenance.invalid', [
      caseRecord({
        id: 'profile-provenance',
        domain: 'profile-provenance.invalid',
        evidenceHistory: [snapshot({
          id: 'ev-profile-provenance',
          fingerprint: 'profile-provenance',
          riskScore: 73,
          profileContextState: 'unavailable',
          profileContextLimitation: 'Brand Profile context was unavailable; profile-derived evidence remains unevaluated.',
        })],
      }),
    ], CASE_SCHEMA_VERSION);

    const summary = page.locator('.evidence');
    await expect(summary).toContainText('Risk');
    await expect(summary).toContainText(/73\s*· model v1/u);
    await expect(summary).toContainText('Profile context');
    await expect(summary).toContainText('unavailable');
    await expect(summary.getByText('Brand Profile context was unavailable; profile-derived evidence remains unevaluated.', { exact: true })).toBeVisible();

    await page.locator('.timeline-toggle').click();
    const provenance = page.locator('.timeline-group', { hasText: 'Profile provenance and limitations' });
    await expect(provenance.getByRole('heading', { name: 'Profile provenance and limitations' })).toBeVisible();
    await expect(provenance).toContainText('Brand Profile context');
    await expect(provenance).toContainText('Profile-context limitation');
    await expect(provenance).toContainText('unavailable');
    await expectNoHorizontalOverflow(page);
  });

  test('repeated identical evidence shows first/last observed', async ({ page }) => {
    await openSeededTimelineCase(page, 'repeat.invalid', [
      caseRecord({
        id: 'repeat-ev',
        domain: 'repeat.invalid',
        source: 'lookup',
        evidenceHistory: [
          snapshot({
            id: 'ev-same', fingerprint: 'same-material',
            firstCapturedAt: '2026-05-01T00:00:00.000Z', capturedAt: '2026-07-01T00:00:00.000Z',
            riskScore: 50, registrar: 'StableReg', hasMx: false,
          }),
        ],
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-07-01T00:00:00.000Z',
      }),
    ]);

    await expect(page.locator('.timeline-header small')).toHaveText('1 snapshot');
    const lastObserved = page.getByRole('button', { name: /Last observed/u });
    await expect(lastObserved.locator('time')).toHaveCount(2);
    await expect(lastObserved.locator('time').first()).toHaveAttribute('datetime', '2026-07-01T00:00:00.000Z');
    await expect(lastObserved.locator('time').last()).toHaveAttribute('datetime', '2026-05-01T00:00:00.000Z');
    await expect(page.getByText(/^First observed\b/u)).toBeVisible();
  });

  test('changed-only retains the baseline and reliable changes', async ({ page }) => {
    await openSeededTimelineCase(page, 'changed.invalid', [
      caseRecord({
        id: 'changed-only',
        domain: 'changed.invalid',
        source: 'lookup',
        evidenceHistory: [
          snapshot({
            id: 'ev-base', fingerprint: 'base',
            webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
            firstCapturedAt: '2026-05-01T00:00:00.000Z', capturedAt: '2026-05-01T00:00:00.000Z',
            riskScore: 40, registrar: 'StableReg',
          }),
          snapshot({
            id: 'ev-changed', fingerprint: 'changed',
            webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
            firstCapturedAt: '2026-07-01T00:00:00.000Z', capturedAt: '2026-07-01T00:00:00.000Z',
            riskScore: 90, registrar: 'StableReg',
          }),
        ],
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-07-01T00:00:00.000Z',
      }),
    ], CASE_SCHEMA_VERSION);

    // Both the baseline and the reliable material change are visible.
    await expect(page.locator('.timeline-entry')).toHaveCount(2);

    // Click "Material changes only".
    await page.locator('.timeline-controls button', { hasText: 'Material changes only' }).click();

    // Filtering retains both entries because one is the baseline and the other
    // has a reliable field-level change.
    await expect(page.locator('.timeline-entry')).toHaveCount(2);
    await expect(page.locator('.timeline-badge.timeline-baseline')).toBeVisible();
    await expect(page.locator('.timeline-badge.timeline-changed')).toBeVisible();
  });

  test('deep→fast incomparable shows depth warning and changed-only reduces to baseline', async ({ page }) => {
    // Baseline deep snapshot with deep-only evidence (faviconMatch, risk score, etc.).
    // Later fast snapshot differs only by scan depth / unevaluated deep fields.
    // No favicon removal or cross-depth risk change should appear.
    // Changed-only should reduce visible count to 1 (baseline only) with the
    // depth-incomparable explanation.
    await openSeededTimelineCase(page, 'deepfast.invalid', [
      caseRecord({
        id: 'deep-fast',
        domain: 'deepfast.invalid',
        source: 'lookup',
        evidenceHistory: [
          snapshot({
            id: 'ev-deep', fingerprint: 'deep-baseline',
            firstCapturedAt: '2026-05-01T00:00:00.000Z', capturedAt: '2026-05-01T00:00:00.000Z',
            scanDepth: 'deep', availability: 'registered', riskScore: 40,
            activityStatus: 'active', hasMx: true, faviconMatch: true,
          }),
          snapshot({
            id: 'ev-fast', fingerprint: 'fast-incomp',
            firstCapturedAt: '2026-06-01T00:00:00.000Z', capturedAt: '2026-06-01T00:00:00.000Z',
            scanDepth: 'fast', availability: 'registered', riskScore: 40,
            // deep-only fields are null in a fast capture (unevaluated).
            activityStatus: null, hasMx: null, faviconMatch: null,
          }),
        ],
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
      }),
    ]);

    // Both entries visible before filtering.
    await expect(page.locator('.timeline-entry')).toHaveCount(2);

    // The later (fast) entry should show "Depth prevents comparison".
    const fastEntry = page.locator('.timeline-entry').first();
    await expect(fastEntry.locator('.timeline-badge.timeline-incomparable')).toBeVisible();
    await expect(fastEntry.locator('.timeline-incomparable-note')).toBeVisible();

    // No favicon removal change displayed.
    await expect(fastEntry.locator('.timeline-change strong').filter({ hasText: /favicon/i })).toHaveCount(0);
    // No risk change displayed.
    await expect(fastEntry.locator('.timeline-change strong').filter({ hasText: /Risk score/i })).toHaveCount(0);

    // Click "Material changes only".
    await page.locator('.timeline-controls button', { hasText: 'Material changes only' }).click();

    // Only baseline remains.
    await expect(page.locator('.timeline-entry')).toHaveCount(1);
    await expect(page.locator('.timeline-badge.timeline-baseline')).toBeVisible();

    // The bounded comparability explanation is visible.
    await expect(page.locator('.timeline-filter-note')).toBeVisible();
    await expect(page.locator('.timeline-filter-note')).toContainText('No reliable comparable changes matched');
    await expect(page.locator('.timeline-filter-note')).toContainText('context, scan depth, or score-model comparability');
  });

  test('risk model changes stay readable without creating a false score change', async ({ page }) => {
    await openSeededTimelineCase(page, 'model-version.invalid', [
      caseRecord({
        id: 'model-version', domain: 'model-version.invalid',
        evidenceHistory: [
          snapshot({
            id: 'legacy-risk', fingerprint: 'legacy-risk', capturedAt: '2026-05-01T00:00:00.000Z',
            riskModelVersion: null, riskScore: 95, registrar: 'Old Registrar',
          }),
          snapshot({
            id: 'current-risk', fingerprint: 'current-risk', capturedAt: '2026-06-01T00:00:00.000Z',
            riskModelVersion: 1, riskScore: 42, registrar: 'New Registrar',
          }),
        ],
      }),
    ]);

    const current = page.locator('.timeline-entry').first();
    await expect(current.locator('.timeline-badge.timeline-incomparable')).toContainText('Risk models differ');
    await expect(current.locator('.timeline-incomparable-note')).toContainText('numeric difference is not treated as a domain change');
    await expect(current.locator('.timeline-change strong').filter({ hasText: 'Risk score' })).toHaveCount(0);
    await expect(current.locator('.timeline-change strong').filter({ hasText: 'Registrar' })).toHaveCount(0);
    await expect(current.locator('.timeline-publications')).toContainText('Old Registrar');
    await expect(current.locator('.timeline-publications')).toContainText('New Registrar');
  });

  test('timeline controls reset when a different case is opened', async ({ page }) => {
    await openSeededTimelineCase(page, 'first.invalid', [
      caseRecord({ id: 'first', domain: 'first.invalid', evidenceHistory: [snapshot({ id: 'ev-first' })] }),
      caseRecord({ id: 'second', domain: 'second.invalid', evidenceHistory: [snapshot({ id: 'ev-second' })] }),
    ]);

    await page.locator('.timeline-controls button', { hasText: 'Material changes only' }).click();
    await page.locator('.timeline-controls button', { hasText: 'Collapse all' }).click();
    await expect(page.locator('.timeline-list')).toHaveCount(0);

    await page.getByRole('link', { name: 'All Cases', exact: true }).click();
    await page.locator('.case-head', { hasText: 'second.invalid' }).click();
    await openCaseSection(page, 'Evidence');
    await expect(page.locator('.timeline-list')).toBeVisible();
    await expect(page.locator('.timeline-controls button', { hasText: 'Material changes only' })).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.timeline-controls button', { hasText: 'Collapse all' })).toHaveAttribute('aria-expanded', 'true');
  });

  test('keyboard-accessible disclosure controls work', async ({ page }) => {
    await openSeededTimelineCase(page, 'a11y.invalid', [
      caseRecord({
        id: 'a11y',
        domain: 'a11y.invalid',
        source: 'lookup',
        evidenceHistory: [
          snapshot({ id: 'ev-a', fingerprint: 'a', riskScore: 30 }),
          snapshot({ id: 'ev-b', fingerprint: 'b', firstCapturedAt: '2026-07-01T00:00:00.000Z', capturedAt: '2026-07-01T00:00:00.000Z', riskScore: 70 }),
        ],
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-07-01T00:00:00.000Z',
      }),
    ]);

    // Expand/collapse toggle has accessible name via aria-expanded.
    const toggle = page.locator('.timeline-toggle').first();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    // Detail region is revealed.
    await expect(page.locator('.timeline-detail').first()).toBeVisible();

    // Collapse-all button works.
    await page.locator('.timeline-controls button', { hasText: 'Collapse all' }).click();
    await expect(page.locator('.timeline-list')).toHaveCount(0);
    // Expand-all restores.
    await page.locator('.timeline-controls button', { hasText: 'Expand all' }).click();
    await expect(page.locator('.timeline-list')).toBeVisible();
  });

  test('no horizontal overflow at 390px with long values', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await openSeededTimelineCase(page, 'overflow.invalid', [
      caseRecord({
        id: 'overflow',
        domain: 'overflow.invalid',
        source: 'lookup',
        evidenceHistory: [
          snapshot({
            id: 'ev-long', fingerprint: 'long',
            registrar: 'A Very Long Registrar Name That Should Not Cause Overflow Ltd.',
            nameservers: ['ns1.very-long-nameserver-name.example.com', 'ns2.another-long-nameserver.example.org'],
            pageTitle: 'This is an extremely long page title that should wrap gracefully without causing horizontal overflow in the timeline detail view',
          }),
        ],
      }),
    ]);

    // Expand the snapshot detail.
    await page.locator('.timeline-toggle').first().click();
    await expect(page.locator('.timeline-detail').first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});

test.describe('cross-case comparison', () => {
  test('shows bounded relationships from latest stored evidence and opens a related case', async ({ page }) => {
    const http = {
      httpSummaryVersion: 1,
      httpEvidenceStatus: 'success',
      httpFinalOrigin: 'https://shared-landing.invalid',
      httpResponseStatus: 200,
      httpTransportSecurity: 'https',
      httpRedirectCount: 1,
    } as const;
    await openSeededTimelineCase(page, 'primary.invalid', [
      caseRecord({
        id: 'primary', domain: 'primary.invalid',
        evidenceHistory: [snapshot({ id: 'primary-ev', nameservers: ['ns2.shared.invalid', 'ns1.shared.invalid'], ...http })],
      }),
      caseRecord({
        id: 'dns-related', domain: 'dns-related.invalid',
        evidenceHistory: [snapshot({ id: 'dns-ev', nameservers: ['NS1.SHARED.INVALID.', 'NS2.SHARED.INVALID.'] })],
      }),
      caseRecord({
        id: 'web-related', domain: 'web-related.invalid',
        evidenceHistory: [snapshot({ id: 'web-ev', nameservers: ['ns.other.invalid'], ...http })],
      }),
    ]);

    const region = page.getByRole('region', { name: 'Related cases for primary.invalid' });
    await expect(region).toContainText('2 observed relationships');
    await expect(region.getByText('Shared nameserver set', { exact: true })).toBeVisible();
    await expect(region.getByText('Shared final website origin', { exact: true })).toBeVisible();
    await expect(region).toContainText('A match alone doesn’t establish who runs the sites or why.');

    await region.getByRole('button', { name: 'Open dns-related.invalid' }).click();
    await expect(page.getByRole('heading', { name: 'dns-related.invalid', exact: true })).toBeVisible();
  });

  test('does not render a relationship section when no other case matches', async ({ page }) => {
    await openSeededTimelineCase(page, 'standalone.invalid', [
      caseRecord({
        id: 'standalone', domain: 'standalone.invalid',
        evidenceHistory: [snapshot({ id: 'standalone-ev', nameservers: ['ns.unique.invalid'] })],
      }),
    ]);
    await expect(page.getByRole('region', { name: 'Related cases for standalone.invalid' })).toHaveCount(0);
  });

  test('relationship cards remain usable without horizontal overflow on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    const records = ['mobile-a.invalid', 'mobile-b.invalid'].map((domain, index) => caseRecord({
      id: `mobile-${index}`,
      domain,
      evidenceHistory: [snapshot({
        id: `mobile-ev-${index}`,
        nameservers: ['an-extremely-long-but-valid-nameserver-label-for-overflow.invalid'],
      })],
    }));
    await openSeededTimelineCase(page, 'mobile-a.invalid', records);
    await expect(page.getByRole('region', { name: 'Related cases for mobile-a.invalid' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});

test.describe('case report export', () => {
  test('prepared brief and exact statement references retain evidence and leave download bytes unchanged', async ({ page }, testInfo) => {
    const at = '2026-10-01T00:00:00.000Z';
    const requests: string[] = [];
    page.on('request', request => { const pathname = new URL(request.url()).pathname;
      if (pathname.startsWith('/api/') && !['/api/session', '/api/capabilities'].includes(pathname)) requests.push(pathname);
    });
    await openSeededTimelineCase(page, 'prepared-reading.invalid', [caseRecord({ id: 'prepared-reading', domain: 'prepared-reading.invalid',
      notes: [{ body: 'PRIVATE-NOTE-NOT-SELECTED', createdAt: at }],
      evidencePins: [{ id: 'prepared-pin', checkpointId: null, field: 'http.status', category: 'http', label: 'Prepared source observation', value: 'Retained partial response',
        source: 'Retained fixture', sourceState: 'partial', sourceSchema: null, observedAt: null, collectionDepth: 'deep', completeness: 'partial', truncated: true,
        transitionExpectation: null, limitations: ['Incomplete source scope.'], createdAt: at },
      { id: 'contrary-prepared-pin', checkpointId: null, field: 'http.status', category: 'http', label: 'Opposing retained observation', value: 'Conflicting retained context',
        source: 'Separate retained fixture', sourceState: 'partial', sourceSchema: null, observedAt: null, collectionDepth: 'deep', completeness: 'partial', truncated: false,
        transitionExpectation: null, limitations: ['Separate observation scope.'], createdAt: at }],
      assertions: [{ id: 'prepared-assessment', kind: 'hypothesis', state: 'open', statement: 'Which source applies?', rationale: 'Opposing context needs review.',
        evidencePinIds: ['prepared-pin', 'contrary-prepared-pin'], evidenceRelations: [{ evidencePinId: 'prepared-pin', stance: 'supports' }, { evidencePinId: 'contrary-prepared-pin', stance: 'contradicts' }], createdAt: at, updatedAt: at },
      { id: 'prepared-next', kind: 'next_step', state: 'open', statement: 'Review the retained scope', rationale: null, evidencePinIds: [], createdAt: at, updatedAt: at }],
      decisions: [{ id: 'prepared-decision-a', summary: 'Keep review open', rationale: 'One source remains partial.', confidence: 'low', confidenceBasis: 'Recorded reasoning', evidencePinIds: ['prepared-pin'], createdAt: at },
      { id: 'prepared-decision-b', summary: 'Consider the opposing explanation', rationale: 'Equally timed alternative reasoning.', confidence: 'low', confidenceBasis: 'Recorded reasoning', evidencePinIds: [], createdAt: at }],
    })], CASE_SCHEMA_VERSION);
    const savedBefore = await readBrowserLocalCollection(page, 'cases');
    await openCaseSection(page, 'Response');
    const trigger = page.locator('.export-controls').getByRole('button', { name: 'Preview report', exact: true });
    await trigger.click();
    const preview = page.getByRole('dialog', { name: 'Case report preview', exact: true });
    await expect(preview.locator('.case-report-reading > header')).toContainText('Report prepared:');
    await preview.getByText('Exact JSON download', { exact: true }).click();
    const exactJson = preview.getByRole('region', { name: 'Exact report JSON', exact: true });
    const beforeBytes = await exactJson.locator('pre').textContent();
    expect(beforeBytes).not.toContain('PRIVATE-NOTE-NOT-SELECTED');
    await preview.getByRole('button', { name: 'Decision brief', exact: true }).click();
    const brief = preview.getByRole('region', { name: 'Prepared decision brief' });
    await expect(brief.getByText('Keep review open', { exact: true })).toBeVisible();
    await expect(brief.getByText('Consider the opposing explanation', { exact: true })).toBeVisible();
    await brief.getByLabel('Recorded assessment to focus').selectOption('prepared-assessment');
    const assessment = brief.getByRole('article', { name: 'Selected prepared assessment' });
    const evidenceSummary = assessment.locator('summary');
    await expect(evidenceSummary).toBeVisible(); await evidenceSummary.focus(); await evidenceSummary.press('Enter');
    await expect(assessment.getByText('Retained partial response', { exact: true })).toBeVisible();
    await expect(assessment.getByText('Supports this statement', { exact: true })).toBeVisible();
    await expect(assessment.getByText('Contradicts this statement', { exact: true })).toBeVisible();
    await expect(assessment.getByText('Conflicting retained context', { exact: true })).toBeVisible();
    await expect(assessment.getByText('Observation time unavailable', { exact: true })).toHaveCount(2);
    await expect(assessment.getByText('Incomplete source scope.', { exact: true })).toBeVisible();
    expect(await exactJson.locator('pre').textContent()).toBe(beforeBytes);
    for (const theme of ['light', 'dark'] as const) {
      await preview.getByRole('button', { name: 'Close report preview', exact: true }).click();
      await useTheme(page, theme); await trigger.click();
      await preview.getByRole('button', { name: 'Decision brief', exact: true }).click();
      for (const width of [320, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        await expectNoHorizontalOverflow(page);
        expect((await new AxeBuilder({ page }).include('dialog[open]').analyze()).violations).toEqual([]);
        if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`prepared-brief-${theme}-${width}.png`) });
      }
    }
    // Each reopened preview has its own preparation time. Compare within that exact preparation.
    await preview.getByText('Exact JSON download', { exact: true }).click();
    const currentBytes = await exactJson.locator('pre').textContent();
    await preview.getByRole('button', { name: 'Full report', exact: true }).click();
    const full = preview.getByRole('article', { name: 'Case report contents' });
    const statement = full.getByRole('heading', { name: 'Which source applies?', exact: true }).locator('..');
    await statement.locator('summary').click();
    await expect(statement.getByText('Retained partial response', { exact: true })).toBeVisible();
    expect(await exactJson.locator('pre').textContent()).toBe(currentBytes);
    const downloadPromise = page.waitForEvent('download');
    await preview.getByRole('button', { name: /^Download previewed JSON/u }).click();
    const download = await downloadPromise;
    expect(Buffer.concat(await (await download.createReadStream()).toArray()).toString('utf8')).toBe(currentBytes);
    await preview.getByRole('button', { name: 'Close report preview', exact: true }).click();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expectCloseToRespectFocus(preview, preview.getByRole('button', { name: 'Close report preview', exact: true }), trigger,
      page.locator('.export-controls').getByRole('checkbox').first());
    const savedAfter = await readBrowserLocalCollection(page, 'cases');
    expect(savedAfter.records).toEqual(savedBefore.records); expect(savedAfter.manifest.revision).toBe(savedBefore.manifest.revision);
    expect(requests).toEqual([]);
  });

  test('export JSON for a case with correct filename and content', async ({ page }, testInfo) => {
    await openSeededTimelineCase(page, 'export-json.invalid', [
      caseRecord({
        id: 'export-json',
        domain: 'export-json.invalid',
        source: 'lookup',
        evidenceHistory: [
          snapshot({
            id: 'ev-1', fingerprint: 'fp1', capturedAt: '2026-06-01T00:00:00.000Z',
            webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
            riskScore: 20, availability: 'registered', registrar: 'TestReg',
          }),
          snapshot({
            id: 'ev-2', fingerprint: 'fp2', firstCapturedAt: '2026-07-01T00:00:00.000Z',
            webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
            capturedAt: '2026-07-01T00:00:00.000Z', riskScore: 85,
            availability: 'registered', registrar: 'TestReg',
          }),
        ],
      }),
    ], CASE_SCHEMA_VERSION);

    await openCaseSection(page, 'Response');
    const previewTrigger = page.locator('.export-controls').getByRole('button', { name: 'Preview report', exact: true });
    await previewTrigger.click();
    const preview = page.getByRole('dialog', { name: 'Case report preview', exact: true });
    await expect(preview).toContainText('export-json.invalid');
    for (const [width, height] of [[320, 700], [390, 844], [1024, 768], [1280, 720]] as const) {
      await page.setViewportSize({ width, height });
      for (const theme of ['light', 'dark'] as const) {
        await preview.getByRole('button', { name: 'Close report preview', exact: true }).click();
        await useTheme(page, theme);
        await previewTrigger.click();
        await expect(preview).toBeVisible();
        await expectNoHorizontalOverflow(page);
        expect((await new AxeBuilder({ page }).include('dialog[open]').analyze()).violations).toEqual([]);
        if (width === 320 || width === 1280) if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`report-${theme}-${width}.png`) }); }
      }
    }
    await preview.getByText('Exact JSON download', { exact: true }).click();
    const previewedJson = await preview.locator('details').filter({ has: page.getByText('Exact JSON download', { exact: true }) }).locator('pre').textContent();
    const downloadPromise = page.waitForEvent('download');
    await preview.getByRole('button', { name: /^Download previewed JSON/u }).click();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toMatch(/^whoisleuth-case-export-json\.invalid-.*\.json$/);
    expect(download.suggestedFilename()).not.toContain('/');

    const body = await (await download.createReadStream()).toArray();
    const text = Buffer.concat(body).toString('utf-8');
    expect(text).toBe(previewedJson);
    await preview.getByRole('button', { name: 'Close report preview', exact: true }).click();
    await expect(previewTrigger).toBeFocused();
    const parsed = JSON.parse(text);

    expect(parsed.schema).toBe('whoisleuth.case-report');
    expect(parsed.schemaVersion).toBe(CASE_REPORT_SCHEMA_VERSION);
    expect(parsed.application).toEqual({
      name: 'WHOISleuth',
      version: packageVersion,
      projectUrl: 'https://github.com/slicedearth/whoisleuth',
    });
    expect(parsed.case.domain).toBe('export-json.invalid');
    expect(parsed.case.notesIncluded).toBe(false);
    expect(parsed.evidenceTimeline.length).toBe(2);
    expect(parsed.evidenceTimeline[1].changes).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'riskScore', before: 20, after: 85 })]),
    );
  });

  test('ordinary report print uses the complete prepared report and restores focus after cancellation', async ({ page }, testInfo) => {
    const note = 'Unicode 東京 | literal <script>not executable</script> ' + 'LongEvidence語'.repeat(100);
    await openSeededTimelineCase(page, 'print-report.invalid', [caseRecord({
      id: 'print-report', domain: 'print-report.invalid', notes: [{ createdAt: '2026-06-01T00:00:00.000Z', body: note }],
      evidenceHistory: [snapshot({ id: 'print-one', capturedAt: '2026-06-01T00:00:00.000Z' }), snapshot({ id: 'print-two', capturedAt: '2026-07-01T00:00:00.000Z' })],
    })], CASE_SCHEMA_VERSION);
    await openCaseSection(page, 'Response');
    const controls = page.locator('.export-controls'), trigger = controls.getByRole('button', { name: 'Preview report', exact: true });
    await controls.getByRole('checkbox', { name: /^Include analyst notes/u }).check();
    await trigger.click();
    const preview = page.getByRole('dialog', { name: 'Case report preview', exact: true });
    const printable = preview.getByRole('article', { name: 'Complete prepared ordinary Case report', includeHidden: true });
    await expect(printable).toHaveCount(1); await expect(printable).toBeHidden();
    for (const format of ['Markdown', 'JSON']) {
      const disclosure = preview.getByText(`Exact ${format} download`, { exact: true });
      await disclosure.click();
      const text = preview.getByRole('region', { name: `Exact report ${format}`, exact: true });
      await text.focus();
      await expect(text).toBeFocused();
      await page.keyboard.press('PageDown');
      await expect.poll(() => text.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
      expect((await new AxeBuilder({ page }).include('dialog[open]').analyze()).violations).toEqual([]);
      await disclosure.click();
    }
    await page.evaluate(() => { window.print = () => { Reflect.set(window, 'ordinaryReportPrintCalls', Number(Reflect.get(window, 'ordinaryReportPrintCalls') ?? 0) + 1); window.dispatchEvent(new Event('beforeprint')); }; });
    const print = preview.getByRole('button', { name: 'Print or save PDF', exact: true });
    await print.focus(); await page.keyboard.press('Enter');
    await expect(preview).toHaveClass(/print-approved/u);
    expect(await page.evaluate(() => Reflect.get(window, 'ordinaryReportPrintCalls'))).toBe(1);
    await page.emulateMedia({ media: 'print' });
    await expect(printable).toBeVisible();
    await expect(printable.getByRole('heading', { name: 'Evidence Timeline', exact: true })).toBeVisible();
    await expect(printable.getByRole('heading', { name: 'Analyst Notes', exact: true })).toBeVisible();
    await expect(printable.getByRole('heading', { name: 'Limitations & Provenance', exact: true })).toBeVisible();
    await expect(printable).toContainText(note);
    await expect(printable).toContainText('Snapshot hostnames are excluded');
    await expect(printable).toContainText('2026-06-01T00:00:00.000Z');
    if (captureVisualEvidenceEnabled()) await printable.screenshot({ path: testInfo.outputPath('ordinary-case-print.png') });
    await expect(printable.locator('script')).toHaveCount(0);
    expect(await printable.locator('table').count()).toBeGreaterThan(0);
    expect(await printable.evaluate(element => [...element.querySelectorAll('pre,details')].every(item => item.getClientRects().length === 0))).toBe(true);
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(print).toBeFocused(); await expect(preview).not.toHaveClass(/print-approved/u);
    await preview.getByRole('button', { name: 'Close report preview', exact: true }).click();
    await expect(trigger).toBeFocused();
    // Regeneration after changed note selection never reuses the earlier print.
    await controls.getByRole('checkbox', { name: /^Include analyst notes/u }).uncheck(); await trigger.click();
    await preview.getByRole('button', { name: 'Print or save PDF', exact: true }).click(); await page.emulateMedia({ media: 'print' });
    await expect(printable).not.toContainText(note); await expect(printable.getByRole('heading', { name: 'Analyst Notes', exact: true })).toHaveCount(0);
    await page.emulateMedia({ media: 'screen' }); await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await preview.getByRole('button', { name: 'Close report preview', exact: true }).click(); await expect(trigger).toBeFocused();
  });

  test('export Markdown for a case with correct filename and content', async ({ page }) => {
    await openSeededTimelineCase(page, 'export-md.invalid', [
      caseRecord({
        id: 'export-md',
        domain: 'export-md.invalid',
        source: 'lookup',
        evidenceHistory: [
          snapshot({ id: 'ev-1', fingerprint: 'fp1', riskScore: 40 }),
        ],
      }),
    ]);

    await openCaseSection(page, 'Response');
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export report Markdown' }).click();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toMatch(/^whoisleuth-case-export-md\.invalid-.*\.md$/);

    const body = await (await download.createReadStream()).toArray();
    const text = Buffer.concat(body).toString('utf-8');

    expect(text).toContain('# Case Report: export-md.invalid');
    expect(text).toContain('## Evidence Timeline');
    expect(text).toContain('## Limitations & Provenance');
  });

  test('notes absent by default in export', async ({ page }) => {
    await openSeededTimelineCase(page, 'no-notes.invalid', [
      caseRecord({
        id: 'no-notes',
        domain: 'no-notes.invalid',
        notes: [{ createdAt: '2026-06-01T00:00:00.000Z', body: 'Secret note.' }],
        source: 'lookup',
        evidenceHistory: [snapshot({ id: 'ev-1', fingerprint: 'fp1' })],
      }),
    ]);

    await openCaseSection(page, 'Response');
    const downloadPromise = page.waitForEvent('download');
    await page.locator('.export-controls').getByRole('button', { name: 'Export report JSON' }).click();
    const download = await downloadPromise;

    const body = await (await download.createReadStream()).toArray();
    const parsed = JSON.parse(Buffer.concat(body).toString('utf-8'));

    expect(parsed.case.notesIncluded).toBe(false);
    expect('notes' in parsed.case).toBe(false);
  });

  test('notes included after explicit opt-in', async ({ page }) => {
    await openSeededTimelineCase(page, 'with-notes.invalid', [
      caseRecord({
        id: 'with-notes',
        domain: 'with-notes.invalid',
        notes: [{ createdAt: '2026-06-01T00:00:00.000Z', body: 'Investigation detail.' }],
        source: 'lookup',
        evidenceHistory: [snapshot({ id: 'ev-1', fingerprint: 'fp1' })],
      }),
    ]);

    // Check the "Include analyst notes" checkbox.
    await openCaseSection(page, 'Response');
    await page.getByRole('checkbox', { name: 'Include analyst notes' }).check();

    const downloadPromise = page.waitForEvent('download');
    await page.locator('.export-controls').getByRole('button', { name: 'Export report JSON' }).click();
    const download = await downloadPromise;

    const body = await (await download.createReadStream()).toArray();
    const parsed = JSON.parse(Buffer.concat(body).toString('utf-8'));

    expect(parsed.case.notesIncluded).toBe(true);
    expect(parsed.case.notes.length).toBe(1);
    expect(parsed.case.notes[0].body).toBe('Investigation detail.');
  });

  test('note opt-in resets when switching cases', async ({ page }) => {
    await openSeededTimelineCase(page, 'first-export.invalid', [
      caseRecord({ id: 'first-export', domain: 'first-export.invalid' }),
      caseRecord({ id: 'second-export', domain: 'second-export.invalid' }),
    ]);

    await openCaseSection(page, 'Response');
    await page.getByRole('checkbox', { name: 'Include analyst notes' }).check();
    await page.getByRole('link', { name: 'All Cases', exact: true }).click();
    await page.locator('.case-head', { hasText: 'second-export.invalid' }).click();
    await openCaseSection(page, 'Response');

    await expect(page.getByRole('checkbox', { name: 'Include analyst notes' })).not.toBeChecked();
  });

  test('whole-store backup remains available and distinct', async ({ page }) => {
    await openSeededTimelineCase(page, 'backup-test.invalid', [
      caseRecord({
        id: 'backup-test',
        domain: 'backup-test.invalid',
        source: 'lookup',
        evidenceHistory: [snapshot({ id: 'ev-1', fingerprint: 'fp1' })],
      }),
    ]);

    await page.getByRole('link', { name: 'All Cases', exact: true }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.locator('.file-tools > summary').click();
    await page.locator('.case-toolbar .top-actions button', { hasText: 'Export Cases JSON' }).click();
    const download = await downloadPromise;
    const body = await (await download.createReadStream()).toArray();
    const parsed = JSON.parse(Buffer.concat(body).toString('utf-8'));

    expect(download.suggestedFilename()).toMatch(/^whoisleuth-cases-.*\.json$/);
    expect(parsed.version).toBe(CASE_SCHEMA_VERSION);
    expect(parsed.cases).toEqual(expect.arrayContaining([
      expect.objectContaining({ domain: 'backup-test.invalid' }),
    ]));
    expect(parsed.schema).toBeUndefined();
  });

  test('mobile controls remain usable without horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await openSeededTimelineCase(page, 'mobile-export.invalid', [
      caseRecord({
        id: 'mobile-export',
        domain: 'mobile-export.invalid',
        source: 'lookup',
        evidenceHistory: [snapshot({ id: 'ev-1', fingerprint: 'fp1' })],
      }),
    ]);

    await openCaseSection(page, 'Response');
    const controls = page.locator('.export-controls');
    const notesCheckbox = controls.getByRole('checkbox', { name: 'Include analyst notes' });
    const attributionCheckbox = controls.getByRole('checkbox', { name: 'Include generator footer' });
    await expect(controls).toBeVisible();
    for (const checkbox of [notesCheckbox, attributionCheckbox]) {
      const checkboxBox = await boundingBox(checkbox);
      expect(checkboxBox.width).toBeLessThanOrEqual(20);
      expect(checkboxBox.height).toBeLessThanOrEqual(20);
    }
    await expect(controls.getByText('Notes may contain sensitive information.')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
