import { openCaseSection, openConsoleView } from './console-navigation';
import type { Page, TestInfo } from '@playwright/test';
import { caseStoreAtCapacity } from '../test/workspace-backup-capacity-fixture.mts';
import { updateCase } from '../packages/cases/case-record-operations.mts';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { expect } from './fixtures';
import { convertWorkspace, migrateLegacyBrowserData } from './helpers';
import type { CaseRecord } from '../packages/cases/case-record-contracts.mts';

export interface SnapshotOverrides {
  id?: string;
  fingerprint?: string;
  firstCapturedAt?: string;
  capturedAt?: string;
  source?: string;
  inputHostname?: string | null;
  scanDepth?: 'fast' | 'deep';
  webCollectionQuality?: CaseRecord['evidenceHistory'][number]['webCollectionQuality'];
  availability?: string | null;
  riskModelVersion?: number | null;
  riskScore?: number | null;
  profileContextState?: 'ready' | 'loading' | 'unavailable' | null;
  profileContextLimitation?: string | null;
  registrar?: string | null;
  createdDate?: string | null;
  activityStatus?: string | null;
  hasMx?: boolean | null;
  faviconMatch?: boolean | null;
  hasPasswordField?: boolean | null;
  nameservers?: string[];
  pageTitle?: string | null;
  httpSummaryVersion?: number | null;
  httpEvidenceStatus?: string | null;
  httpFinalOrigin?: string | null;
  httpResponseStatus?: number | null;
  httpTransportSecurity?: string | null;
  httpRedirectCount?: number | null;
  httpCrossOriginRedirect?: boolean | null;
  httpHttpsDowngrade?: boolean | null;
  httpContentType?: string | null;
  httpSecurityHeaders?: string[] | null;
}

/** Import-shaped input: normalisation derives retained snapshot IDs. For an
 * exact-reference browser action, resolve the admitted collection's IDs. */
export function snapshot(overrides: SnapshotOverrides = {}) {
  const id = overrides.id ?? 'ev-abc';
  const capturedAt = overrides.capturedAt ?? '2026-06-01T00:00:00.000Z';
  return {
    id,
    fingerprint: overrides.fingerprint ?? id,
    firstCapturedAt: overrides.firstCapturedAt ?? capturedAt,
    capturedAt,
    source: overrides.source ?? 'lookup',
    inputHostname: overrides.inputHostname ?? null,
    scanDepth: overrides.scanDepth ?? 'deep',
    ...(overrides.webCollectionQuality ? { webCollectionQuality: overrides.webCollectionQuality } : {}),
    availability: overrides.availability ?? 'registered',
    confidence: null,
    riskModelVersion: Object.hasOwn(overrides, 'riskModelVersion')
      ? overrides.riskModelVersion
      : 1,
    riskScore: overrides.riskScore ?? 40,
    profileContextState: overrides.profileContextState ?? null,
    profileContextLimitation: overrides.profileContextLimitation ?? null,
    opportunityScore: null,
    riskFactors: [],
    opportunityFactors: [],
    registrar: overrides.registrar ?? 'Example Registrar',
    createdDate: overrides.createdDate ?? null,
    expiryDate: null,
    nameservers: overrides.nameservers ?? [],
    hasMx: overrides.hasMx ?? null,
    hasSpf: null,
    hasDmarc: null,
    activityStatus: overrides.activityStatus ?? null,
    websiteProbeDetail: null,
    pageTitle: overrides.pageTitle ?? null,
    httpSummaryVersion: overrides.httpSummaryVersion ?? null,
    httpEvidenceStatus: overrides.httpEvidenceStatus ?? null,
    httpFinalOrigin: overrides.httpFinalOrigin ?? null,
    httpResponseStatus: overrides.httpResponseStatus ?? null,
    httpTransportSecurity: overrides.httpTransportSecurity ?? null,
    httpRedirectCount: overrides.httpRedirectCount ?? null,
    httpCrossOriginRedirect: overrides.httpCrossOriginRedirect ?? null,
    httpHttpsDowngrade: overrides.httpHttpsDowngrade ?? null,
    httpContentType: overrides.httpContentType ?? null,
    httpSecurityHeaders: overrides.httpSecurityHeaders ?? null,
    faviconMatch: overrides.faviconMatch ?? null,
    faviconNearMatch: null,
    reusesOfficialAssets: null,
    hasPasswordField: overrides.hasPasswordField ?? null,
    phishingLanguageMatch: null,
    mutationTypes: [],
  };
}

export interface CaseOverrides {
  id?: string;
  domain?: string;
  status?: string;
  disposition?: string;
  brandProfileIds?: string[];
  source?: string;
  evidenceHistory?: ReturnType<typeof snapshot>[];
  evidencePins?: unknown[];
  actions?: unknown[];
  assertions?: unknown[];
  decisions?: CaseRecord['decisions'];
  manualTrail?: unknown[];
  branches?: unknown[];
  sightings?: unknown[];
  createdAt?: string;
  updatedAt?: string;
  notes?: Array<{ createdAt: string; body: string }>;
}

export function caseRecord(overrides: CaseOverrides = {}) {
  return {
    id: overrides.id ?? 'case-1',
    domain: overrides.domain ?? 'test.invalid',
    status: overrides.status ?? 'new',
    disposition: overrides.disposition ?? 'unreviewed',
    brandProfileIds: overrides.brandProfileIds ?? [],
    tags: [],
    notes: overrides.notes ?? [],
    source: overrides.source ?? 'lookup',
    evidenceHistory: overrides.evidenceHistory ?? [],
    evidencePins: overrides.evidencePins ?? [],
    actions: overrides.actions ?? [],
    assertions: overrides.assertions ?? [],
    decisions: overrides.decisions ?? [],
    manualTrail: overrides.manualTrail ?? [],
    branches: overrides.branches ?? [],
    sightings: overrides.sightings ?? [],
    createdAt: overrides.createdAt ?? '2026-06-01T00:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-06-01T00:00:00.000Z',
  };
}

export async function openSeededTimelineCase(
  page: Page,
  domain: string,
  records: Array<CaseRecord | ReturnType<typeof caseRecord>>,
  schemaVersion = 13,
) {
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': { version: schemaVersion, cases: records },
  }, { destination: '/monitor' });
  if (schemaVersion < CASE_SCHEMA_VERSION) await convertWorkspace(page);
  await openConsoleView(page, 'cases');
  await page.locator('.case-head', { hasText: domain }).click();
  await openCaseSection(page, 'Evidence');
}

export async function openCasesView(page: Page) {
  await page.goto('/cases');
  await expect(page.getByRole('heading', { name: 'Cases', exact: true })).toBeVisible();
}

export async function createCase(page: Page, domain: string) {
  if (new URL(page.url()).searchParams.has('case')) await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  await page.locator('#new-case').fill(domain);
  await page.getByRole('button', { name: 'Open or create Case' }).click();
  const heading = page.getByRole('heading', { name: domain, exact: true });
  await expect(heading).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Case sections', exact: true })).toBeVisible();
}

export async function openCaseResponseWorkspace(
  page: Page,
  caseId = '',
  presentation: 'quick' | 'advanced' = 'advanced',
  section: 'Evidence' | 'Assessment' | 'Response' = 'Evidence',
) {
  await openCaseSection(page, section);
  const workspace = caseId ? page.locator(`#case-response-${caseId}`) : page.locator('.response-workspace');
  await expect(workspace).toBeVisible();
  const presentationControl = workspace
    .getByRole('group', { name: 'Case response presentation' })
    .getByRole('button', { name: presentation === 'quick' ? 'Essentials' : 'All tools', exact: true });
  await expect(presentationControl).toBeVisible();
  if (await presentationControl.getAttribute('aria-pressed') !== 'true') await presentationControl.click();
  await expect(presentationControl).toHaveAttribute('aria-pressed', 'true');
  return workspace;
}

/** Response editors open on request. Open one through its own disclosure when it is still closed. */
export async function openResponseEditor(page: Page, editor: 'action' | 'recheck') {
  await openCaseSection(page, 'Response');
  const details = page.locator(`details[id^="case-response-${editor === 'action' ? 'decision' : 'outcome'}-"]`);
  await expect(details).toBeVisible();
  if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
  await expect(details).toHaveAttribute('open', '');
  return details;
}

const JOURNEY_CASE_ID = 'capacity-case-317';
const JOURNEY_DOMAIN = 'case-317.example';
const JOURNEY_SOURCE = 'Fixture page capture';

/** The full-capacity Case fixture, with one Case carrying a sourced evidence pin. */
export function populatedJourneyStore() {
  return caseStoreAtCapacity(cases => {
    const index = cases.findIndex(item => item.id === JOURNEY_CASE_ID);
    cases[index] = updateCase(cases, JOURNEY_CASE_ID, { evidencePin: {
      field: 'web.title', category: 'web', label: 'Recorded page title', value: 'Synthetic sign-in page',
      source: JOURNEY_SOURCE, observedAt: '2026-09-08T00:00:00.000Z', completeness: 'complete',
    } }, '2026-09-09T00:00:00.000Z').record;
  });
}

/**
 * Find one Case among the populated workspace, open its supporting evidence and
 * return to the list and back with the selection intact. Elapsed times are
 * attached as local observations, not gates.
 */
export async function populatedCaseSourceJourney(page: Page, testInfo: TestInfo, runtime: string) {
  const elapsed: Record<string, number> = {};
  const mark = async (step: string) => { elapsed[step] = await page.evaluate(() => Math.round(performance.now())); };
  const filters = page.locator('.case-filters');
  const search = filters.getByLabel('Search', { exact: true });
  const row = page.locator(`#case-head-${JOURNEY_CASE_ID}`);
  await expect(page.locator('.case-head').first()).toBeVisible({ timeout: 30_000 });
  await mark('listReady');
  await search.fill(JOURNEY_DOMAIN);
  await expect(page.locator('.case-head')).toHaveCount(1);
  await mark('found');
  await row.focus();
  await row.press('Enter');
  await expect(page.getByRole('heading', { name: JOURNEY_DOMAIN, exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`[?&]case=${JOURNEY_CASE_ID}(?:&|$)`, 'u'));
  await openCaseSection(page, 'Evidence');
  const source = page.getByRole('region', { name: 'Case observations', exact: true }).locator('.evidence-fact').filter({ hasText: JOURNEY_SOURCE });
  await expect(source).toHaveCount(1);
  await expect(source).toContainText('Synthetic sign-in page');
  await mark('sourceOpen');
  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  await expect(row).toBeFocused();
  await expect(search).toHaveValue(JOURNEY_DOMAIN);
  await expect(page.locator('.case-head')).toHaveCount(1);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`[?&]case=${JOURNEY_CASE_ID}(?:&|$)`, 'u'));
  await expect(page.getByRole('heading', { name: JOURNEY_DOMAIN, exact: true })).toBeVisible();
  await expect(source).toBeVisible();
  await mark('returned');
  await testInfo.attach(`${runtime}-populated-case-journey`, { contentType: 'application/json', body: JSON.stringify({
    runtime, cases: 500, elapsedMs: elapsed,
    interpretation: 'Browser elapsed time at each assertion on this host; a local observation, not a performance threshold.',
  }) });
}
