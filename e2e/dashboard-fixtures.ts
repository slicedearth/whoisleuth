import { INVESTIGATION_GUIDE_KEY } from '../frontend/src/lib/investigation-guide-storage';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { currentBrandProfileBrowserStore, currentBrowserLocalDocument, migrateLegacyBrowserData, openDashboardSecondaryWorkspaces } from './helpers';

export const DASHBOARD_FIXTURE_TIME = '2026-07-14T08:00:00.000Z';
export const UNRELATED_STORAGE_FIXTURE = Object.freeze({ key: 'unrelated-browser-note', value: 'must-not-export' });

export function caseRecord(id: string, domain: string, status: string) {
  return {
    id,
    domain,
    status,
    disposition: 'unreviewed',
    brandProfileIds: [],
    tags: [],
    notes: [],
    source: 'lookup',
    evidenceHistory: [],
    ...(status === 'resolved' ? {
      closures: {
        records: [{
          id: `${id}-closure`,
          reason: 'risk_accepted',
          summary: 'The reserved fixture was deliberately closed after bounded review.',
          observedEffectReviewId: null,
          actionId: null,
          limitations: [],
          createdAt: DASHBOARD_FIXTURE_TIME,
        }],
        omitted: 0,
        preV13HistoryUnavailable: false,
        limitations: [],
      },
    } : {}),
    createdAt: DASHBOARD_FIXTURE_TIME,
    updatedAt: DASHBOARD_FIXTURE_TIME,
  };
}

export async function seedArchiveWorkspace(page: import('@playwright/test').Page) {
  const archiveCase = {
      id: 'archive-case', domain: 'archive-case.invalid', status: 'new', disposition: 'unreviewed',
      tags: ['archive'], notes: [{ id: 'archive-note', body: 'Analyst archive note', createdAt: DASHBOARD_FIXTURE_TIME }],
      source: 'lookup', evidenceHistory: [], createdAt: DASHBOARD_FIXTURE_TIME, updatedAt: DASHBOARD_FIXTURE_TIME,
    };
  const archiveProfile = {
      id: 'archive-profile', name: 'Archive profile', officialDomains: ['official.invalid'], productNames: [], tlds: [],
      approvedPartnerDomains: [], allowlistedDomains: [], allowlistedRegistrars: [], dkimSelectors: [],
      trademarkOwner: '', trademarkRegistration: '', officialFaviconHash: '', officialFaviconPHash: '', pageBaseline: null,
      createdAt: DASHBOARD_FIXTURE_TIME, updatedAt: DASHBOARD_FIXTURE_TIME,
    };
  await page.evaluate((key) => sessionStorage.setItem(key, JSON.stringify({ domain: 'private.invalid' })), INVESTIGATION_GUIDE_KEY);
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [archiveCase] },
    'whoisleuth-campaigns-v1': currentBrowserLocalDocument('campaigns', { campaigns: [{
      id: 'archive-campaign', name: 'Archive campaign', description: 'Portable workspace fixture',
      domains: ['archive-case.invalid'], createdAt: DASHBOARD_FIXTURE_TIME, updatedAt: DASHBOARD_FIXTURE_TIME,
    }] }),
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([archiveProfile]),
    'whois-rdap-active-brand-profile-v1': 'archive-profile',
    'whois-rdap-watchlist-v1': currentBrowserLocalDocument('watchlists', {
      watchlists: { 'Archive watchlist': { updatedAt: DASHBOARD_FIXTURE_TIME, results: [], baseline: [], history: [] } },
    }),
    'whois-rdap-shortlist-v1': currentBrowserLocalDocument('shortlist', {
      entries: [{ domain: 'archive-case.invalid', availability: 'unknown', mutationTypes: [], savedAt: DASHBOARD_FIXTURE_TIME }],
    }),
    'whoisleuth-detection-rules-v1': currentBrowserLocalDocument('detection_rules', {
      rules: [{ id: 'archive-rule', name: 'Archive rule', enabled: true, match: 'all',
        conditions: [{ field: 'status', operator: 'equals', value: 'new' }], riskDelta: 0, tag: 'archive' }],
    }),
    'whoisleuth-relationship-observations-v1': currentBrowserLocalDocument('relationship_observations', {
      observations: [{
        id: 'relationship-fixture-alias',
        type: 'ip_address',
        label: 'Shared IP address',
        method: 'Exact normalized address',
        normalizedValue: '192.0.2.20',
        displayValue: '192.0.2.20',
        domains: ['archive-case.invalid', 'archive-related.invalid'],
        description: 'Bounded relationship fixture.',
        classification: 'derived',
        source: 'bulk_relationship_analysis',
        sourceVersion: 2,
        observedAt: DASHBOARD_FIXTURE_TIME,
        retainedAt: DASHBOARD_FIXTURE_TIME,
        complete: true,
        truncated: false,
        limitations: ['Shared infrastructure is not proof of common control.'],
      }],
    }),
    'whoisleuth-website-snapshots-v1': currentBrowserLocalDocument('website_snapshots', {
      snapshots: [{
        id: 'archive-website-snapshot',
        domain: 'archive-case.invalid',
        observedAt: DASHBOARD_FIXTURE_TIME,
        savedAt: DASHBOARD_FIXTURE_TIME,
        complete: true,
        truncated: false,
        technologies: [{ id: 'cms-one', name: 'CMS One', category: 'cms', confidence: 'high' }],
        posture: [{ id: 'https', state: 'observed' }],
        identity: {
          normalizedHtml: 'a'.repeat(64),
          visibleText: null,
          domStructure: null,
          formStructure: null,
          resourceHosts: null,
          trackingIdentifiers: null,
          faviconHash: null,
        },
        sources: [{ source: 'page', state: 'success' }],
      }],
    }),
    'whoisleuth-investigation-templates-v1': currentBrowserLocalDocument('investigation_templates', {
      templates: [{
        id: 'archive-investigation-template',
        label: 'Archive review template',
        summary: 'A portable bounded guide template.',
        recipeId: 'new_domain_triage',
        stages: [{
          id: 'lookup',
          label: 'Collect evidence',
          detail: 'Review one bounded target.',
          expectedEvidence: 'Separately attributed evidence.',
          completionCriteria: 'Source states were reviewed.',
          instructions: ['Run a Deep lookup.'],
          requiresApproval: true,
        }],
        createdAt: DASHBOARD_FIXTURE_TIME,
        updatedAt: DASHBOARD_FIXTURE_TIME,
      }],
    }),
    'whoisleuth-bulk-review-v1': currentBrowserLocalDocument('bulk_review', {
      presets: [{
        kind: 'preset',
        id: 'archive-review-view',
        name: 'Archive priority review',
        view: {
          primaryFilter: 'high_risk',
          mutationFilter: '',
          signalFilters: [],
          sourceFilter: '',
          lifecycleFilter: '',
          ageFilter: '',
          mailFilter: '',
          registrarFilter: '',
          caseDispositionFilter: '',
          reviewStateFilter: 'reviewing',
          groupBy: '',
          sortKey: 'risk',
          sortDirection: -1,
        },
        createdAt: DASHBOARD_FIXTURE_TIME,
        updatedAt: DASHBOARD_FIXTURE_TIME,
      }],
      rows: [{
        kind: 'row',
        domain: 'archive-case.invalid',
        state: 'reviewing',
        updatedAt: DASHBOARD_FIXTURE_TIME,
      }],
    }),
    'whoisleuth:theme:v1': 'light',
    [UNRELATED_STORAGE_FIXTURE.key]: UNRELATED_STORAGE_FIXTURE.value,
  }, { clearStorage: true });
  await openDashboardSecondaryWorkspaces(page);
}
