import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  INCIDENT_PLATFORMS,
  PLATFORM_REPORTING_ROUTES,
  incidentPlatformForUrl,
  platformReportingCatalogueHealth,
  resolvePlatformReportingRoutes,
} from '../packages/cases/platform-reporting-routes.mts';

describe('platform reporting routes', () => {
  test('matches only exact reviewed platform host suffixes', () => {
    assert.equal(incidentPlatformForUrl('https://www.instagram.com/example/p/7')?.id, 'instagram');
    assert.equal(incidentPlatformForUrl('https://subdomain.x.com/example/status/7')?.id, 'x');
    assert.equal(incidentPlatformForUrl('https://x.com.attacker.example/status/7'), null);
    assert.equal(incidentPlatformForUrl('https://user:secret@t.me/example'), null);
  });

  test('offers generic and type-specific routes without inferring a violation', () => {
    const generic = resolvePlatformReportingRoutes('https://www.tiktok.com/@example/video/7', [], new Date('2026-09-04T00:00:00Z'));
    assert.equal(generic.state, 'found');
    assert.deepEqual(generic.routes.map((route) => route.id), ['tiktok-report']);
    const rights = resolvePlatformReportingRoutes('https://www.tiktok.com/@example/video/7', ['copyright_infringement'], new Date('2026-09-04T00:00:00Z'));
    assert.deepEqual(rights.routes.map((route) => route.id), ['tiktok-report', 'tiktok-copyright']);
    assert.match(rights.limitation, /not policy breach/iu);
  });

  test('fails closed when catalogue guidance reaches its recheck date', () => {
    const result = resolvePlatformReportingRoutes('https://t.me/example/7', ['copyright_infringement'], new Date('2027-03-04T00:00:00Z'));
    assert.equal(result.state, 'stale');
    assert.deepEqual(result.routes, []);
    assert.match(result.limitation, /recheck date/iu);
  });

  test('warns for the final review month and becomes stale at the exact deadline', () => {
    const beforeReview = platformReportingCatalogueHealth(new Date('2026-09-03T23:59:59.999Z'));
    assert.equal(beforeReview.state, 'unavailable');
    assert.equal(beforeReview.ageDays, null);
    const reviewed = platformReportingCatalogueHealth(new Date('2026-09-04T00:00:00Z'));
    assert.equal(reviewed.state, 'limited');
    assert.equal(reviewed.ageDays, 0);
    assert.equal(reviewed.unavailableRouteCount, 7);
    assert.equal(reviewed.latestReviewedAt, '2026-12-03T00:00:00.000Z');
    const current = platformReportingCatalogueHealth(new Date('2027-02-01T00:00:00.000Z'));
    const limited = platformReportingCatalogueHealth(new Date('2027-02-02T00:00:00.000Z'));
    const stale = platformReportingCatalogueHealth(new Date('2027-03-04T00:00:00.000Z'));
    assert.equal(current.state, 'current');
    assert.equal(limited.state, 'limited');
    assert.equal(limited.reviewDueInDays, 30);
    assert.equal(stale.state, 'stale');
    assert.equal(stale.reviewDueInDays, 0);
    assert.throws(() => platformReportingCatalogueHealth(new Date('invalid')), /valid review time/iu);
  });

  test('withholds platform routes when the evaluation clock is unavailable or predates their review', () => {
    for (const now of [new Date('invalid'), new Date('2026-09-03T23:59:59.999Z')]) {
      const result = resolvePlatformReportingRoutes('https://t.me/example/7', [], now);
      assert.equal(result.platform?.id, 'telegram');
      assert.equal(result.state, 'unavailable');
      assert.deepEqual(result.routes, []);
      assert.doesNotMatch(result.limitation, /reached their recheck date/iu);
    }
    assert.equal(resolvePlatformReportingRoutes('https://t.me/example/7', [], new Date('2026-09-04T00:00:00Z')).state, 'found');
    assert.equal(resolvePlatformReportingRoutes('https://t.me/example/7', [], new Date('2027-03-03T23:59:59.999Z')).state, 'found');
  });

  test('keeps every route on an official platform-controlled origin with reviewed dates and preparation guidance', () => {
    const roots = new Set(INCIDENT_PLATFORMS.flatMap((platform) => platform.hosts));
    roots.add('meta.com');
    roots.add('shopify.com');
    assert.equal(new Set(PLATFORM_REPORTING_ROUTES.map((route) => route.id)).size, PLATFORM_REPORTING_ROUTES.length);
    for (const route of PLATFORM_REPORTING_ROUTES) {
      const guidance = new URL(route.guidanceUrl);
      assert.ok([...roots].some((root) => guidance.hostname === root || guidance.hostname.endsWith(`.${root}`))
        || guidance.hostname === 'support.google.com'
        || guidance.hostname === 'help.x.com');
      if (route.channel === 'url') {
        const contact = new URL(route.contact);
        assert.equal(contact.protocol, 'https:');
      } else {
        assert.match(route.contact, /^[^@\s]+@[^@\s]+\.[^@\s]+$/u);
      }
      assert.match(route.reviewedAt, /^\d{4}-\d{2}-\d{2}$/u);
      assert.ok(Date.parse(route.reviewAfter) > Date.parse(route.reviewedAt));
      assert.ok(route.preparation.length >= 3);
      assert.ok(route.privacyNote.length > 20);
    }
  });

  test('new families match product hosts, never a general provider domain or an arbitrary custom storefront', () => {
    assert.equal(incidentPlatformForUrl('https://example.myshopify.com/products/example')?.id, 'shopify');
    assert.equal(incidentPlatformForUrl('https://play.google.com/store/apps/details?id=example.package')?.id, 'google_play');
    assert.equal(incidentPlatformForUrl('https://docs.google.com/forms/d/example')?.id, 'google_drive');
    for (const value of ['https://google.com/search?q=example', 'https://shop.example/item', 'https://example.com', 'https://play.google.com.attacker.example/listing']) assert.equal(incidentPlatformForUrl(value), null);
    const now = new Date('2026-10-03T00:00:00.000Z');
    const manual = resolvePlatformReportingRoutes('https://shop.example/item', ['copyright_infringement'], now, 'shopify');
    assert.deepEqual(manual.routes.map(route => route.id), ['shopify-merchant', 'shopify-rights']);
    assert.match(manual.limitation, /selected by the analyst.*must be evidenced/u);
    const ad = resolvePlatformReportingRoutes('https://distribution.example/ad/7', [], now, 'google_ads');
    assert.deepEqual(ad.routes.map(route => route.id), ['google-ad-report']);
    assert.equal(resolvePlatformReportingRoutes('https://user:password@shop.example/', [], now, 'shopify').state, 'unsupported');
  });

  test('each new family has its own review window without falsely refreshing older routes', () => {
    const at = new Date('2026-10-03T00:00:00.000Z');
    const before = new Date(at.getTime() - 1);
    const deadline = new Date('2027-04-03T00:00:00.000Z');
    for (const platform of ['shopify', 'google_play', 'google_drive', 'google_ads'] as const) {
      assert.equal(resolvePlatformReportingRoutes('https://object.example/item', [], before, platform).state, 'unavailable');
      assert.equal(resolvePlatformReportingRoutes('https://object.example/item', [], at, platform).state, 'found');
      assert.equal(resolvePlatformReportingRoutes('https://object.example/item', [], deadline, platform).state, 'stale');
    }
    const mixed = platformReportingCatalogueHealth(new Date('2027-03-04T00:00:00Z'));
    assert.equal(mixed.state, 'stale');
    assert.equal(mixed.staleRouteCount, PLATFORM_REPORTING_ROUTES.length - 7);
    assert.equal(mixed.currentRouteCount, 7);
  });

  test('admits one exact marketplace listing and keeps policy and rights reporting separate', () => {
    const host = INCIDENT_PLATFORMS.find(platform => platform.id === 'ebay')!.hosts[3];
    const item = `https://${host}/itm/sample-item/000000000001?tracking=ignored`;
    const at = new Date('2026-12-03T00:00:00Z');
    const selected = resolvePlatformReportingRoutes(item, ['counterfeit_goods'], at);
    assert.equal(selected.state, 'found');
    assert.deepEqual(selected.routes.map(route => route.id), ['ebay-listing-policy', 'ebay-listing-rights']);
    assert.match(selected.limitation, /000000000001/u);
    assert.doesNotMatch(selected.limitation, /tracking/u);
    assert.deepEqual(resolvePlatformReportingRoutes(item, [], at).routes.map(route => route.id), ['ebay-listing-policy']);
    assert.equal(resolvePlatformReportingRoutes(item, [], new Date('2026-12-02T23:59:59Z')).state, 'unavailable');
    assert.equal(resolvePlatformReportingRoutes(item, [], new Date('2027-06-03T00:00:00Z')).state, 'stale');
    for (const invalid of [
      `https://${host}/`, `https://${host}/str/sample`, `https://${host}/itm/not-an-id`,
      `https://${host}.example/itm/000000000001`, `https://${host}:444/itm/000000000001`,
      `https://user@${host}/itm/000000000001`, `http://${host}/itm/000000000001`,
    ]) {
      assert.equal(incidentPlatformForUrl(invalid), null);
      assert.equal(resolvePlatformReportingRoutes(invalid, ['counterfeit_goods'], at, 'ebay').state, 'unsupported');
    }
  });
});
