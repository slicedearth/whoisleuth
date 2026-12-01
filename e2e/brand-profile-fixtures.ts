import { migrateLegacyBrowserData } from './helpers';

export const PROFILES_KEY = 'whois-rdap-brand-profiles-v1';
export const ACTIVE_KEY = 'whois-rdap-active-brand-profile-v1';
export const ISO = '2026-07-13T04:05:06.000Z';

export function profileFixture() {
  return {
    id: 'profile-1',
    name: 'Stored Brand',
    officialDomains: ['stored.example'],
    productNames: [],
    tlds: ['example'],
    approvedPartnerDomains: [],
    allowlistedDomains: [],
    allowlistedRegistrars: [],
    dkimSelectors: [],
    retiredDkimSelectors: [],
    mailProtectionProfile: 'standard',
    protectionAttestations: [],
    trademarkOwner: '',
    trademarkRegistration: '',
    officialFaviconHash: '',
    officialFaviconPHash: '',
    pageBaseline: null,
    createdAt: ISO,
    updatedAt: ISO,
  };
}

export async function cleanBrandStorage(page: import('@playwright/test').Page) {
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: null,
    [ACTIVE_KEY]: null,
  });
}

export async function openProfileForm(page: import('@playwright/test').Page, options?: 'Official-site identity' | 'Matching and mail settings' | 'Rights and official channels') {
  await page.getByRole('button', { name: 'New profile' }).click();
  await page.getByLabel('Brand name').fill('Example Brand');
  await page.getByLabel('Official domains').fill('example.com');
  if (options) await page.getByText(options, { exact: true }).click();
}
