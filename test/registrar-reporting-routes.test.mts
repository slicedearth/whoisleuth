import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  REGISTRAR_REPORTING_ROUTE_CATALOGUE,
  registrarReportingCatalogueHealth,
  resolveRegistrarReportingRoute,
} from '../packages/investigation/registrar-reporting-routes.mts';
import { resolveAbuseRecipients } from '../frontend/src/lib/analysis/abuse-recipient-resolver.ts';
import { readCaseRouteGuidance } from '../packages/cases/case-route-guidance.mts';
import { buildCliLookupDocument } from '../cli/formatters/json.mts';
import { formatTerminalLookup } from '../cli/formatters/terminal.mts';
import { classifyQuery } from '../lib/classify.mts';
import { buildRegistrarStanding } from '../lib/registrar-standing.mts';

// Assertions read the catalogue itself, so adding, rechecking or rewording an
// entry does not require test changes; only the matching contract is fixed.
const [ENTRY] = REGISTRAR_REPORTING_ROUTE_CATALOGUE;
assert.ok(ENTRY, 'the catalogue must not be empty');
const IANA_ID = String(ENTRY.ianaIds[0]);
const DAY_MS = 86_400_000;
const withinReview = new Date(Date.parse(`${ENTRY.reviewedAt}T00:00:00.000Z`) + DAY_MS);
const afterReview = new Date(Date.parse(`${ENTRY.reviewAfter}T00:00:00.000Z`) + DAY_MS);
const uncataloguedId = String(Math.max(...REGISTRAR_REPORTING_ROUTE_CATALOGUE.flatMap((item) => item.ianaIds)) + 1);

describe('registrar reporting-route catalogue', () => {
  test('every entry is bounded, attributed and inside a valid review window', () => {
    const ids = new Set<string>();
    const ianaIds = new Set<number>();
    for (const item of REGISTRAR_REPORTING_ROUTE_CATALOGUE) {
      assert.ok(!ids.has(item.id), `duplicate entry ${item.id}`);
      ids.add(item.id);
      assert.ok(item.ianaIds.length > 0);
      for (const id of item.ianaIds) {
        assert.ok(Number.isSafeInteger(id) && id > 0, `${item.id} has an invalid IANA ID`);
        assert.ok(!ianaIds.has(id), `IANA ID ${id} is catalogued twice`);
        ianaIds.add(id);
      }
      assert.doesNotThrow(() => readCaseRouteGuidance({
        sourceUrl: item.officialSourceUrl, notes: item.reportingNotes, reviewAfter: `${item.reviewAfter}T00:00:00.000Z`,
      }), `${item.id} guidance must be recordable in a Case`);
      if (item.channel === 'url') {
        const url = new URL(item.contact);
        assert.equal(url.protocol, 'https:');
        assert.equal(url.search, '', `${item.id} route must not carry tracking parameters`);
      } else {
        assert.match(item.contact, /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/u);
      }
      assert.ok(Date.parse(item.reviewAfter) > Date.parse(item.reviewedAt));
    }
  });

  test('matches only a single resolved registrar IANA ID inside the review window', () => {
    const found = resolveRegistrarReportingRoute(IANA_ID, withinReview);
    assert.equal(found.state, 'found');
    assert.equal(found.route?.contact, ENTRY.contact);
    assert.equal(found.route?.officialSourceUrl, ENTRY.officialSourceUrl);
    assert.deepEqual(found.route?.reportingNotes, ENTRY.reportingNotes);
    assert.equal(resolveRegistrarReportingRoute(Number(IANA_ID), withinReview).state, 'found');
    assert.equal(resolveRegistrarReportingRoute(` 0${IANA_ID} `, withinReview).state, 'found');

    assert.equal(resolveRegistrarReportingRoute(uncataloguedId, withinReview).state, 'not_catalogued');
    for (const value of [null, '', 'abc', `${IANA_ID},${uncataloguedId}`, '0', -1, 1.5]) {
      assert.equal(resolveRegistrarReportingRoute(value, withinReview).state, 'unavailable', String(value));
    }
  });

  test('withholds a route past its review date or before it was reviewed', () => {
    const stale = resolveRegistrarReportingRoute(IANA_ID, afterReview);
    assert.equal(stale.state, 'stale');
    assert.equal(stale.route, null);
    const early = resolveRegistrarReportingRoute(IANA_ID, new Date(Date.parse(`${ENTRY.reviewedAt}T00:00:00.000Z`) - DAY_MS));
    assert.equal(early.state, 'unavailable');
    assert.equal(resolveRegistrarReportingRoute(IANA_ID, new Date(Number.NaN)).state, 'unavailable');
  });

  test('adds the catalogue route after the routes registration sources published', () => {
    const publicationTime = '2026-01-01T01:02:03.000Z';
    const resolution = resolveAbuseRecipients({
      registryInsights: {
        version: 1,
        publications: [],
        abuseRouting: [{ kind: 'registrar', channel: 'email', contact: 'abuse@registrar.example', source: 'Registry RDAP registrar entity', observedAt: publicationTime }],
      },
      registrarIanaId: IANA_ID,
      registrationObservedAt: withinReview.toISOString(),
      now: withinReview,
    });
    const registrarRoutes = resolution.recipients.filter((item) => item.kind === 'registrar');
    assert.equal(registrarRoutes[0]?.contact, 'abuse@registrar.example');
    assert.equal(registrarRoutes[0]?.observedAt, publicationTime);
    const catalogued = registrarRoutes.find((item) => item.routeGuidance?.sourceUrl === ENTRY.officialSourceUrl);
    assert.ok(catalogued, 'catalogue route should be offered alongside the published route');
    assert.equal(catalogued.actionType, 'registrar_report');
    // The calendar recheck date becomes an explicit UTC instant so a recorded route keeps it.
    assert.equal(catalogued.reviewAfter, `${ENTRY.reviewAfter}T00:00:00.000Z`);
    assert.equal(catalogued.observedAt, withinReview.toISOString());
    assert.deepEqual(catalogued.routeGuidance?.notes, ENTRY.reportingNotes);
    assert.match(catalogued.source, new RegExp(`IANA ID ${IANA_ID}`, 'u'));

    const stale = resolveAbuseRecipients({ registrarIanaId: IANA_ID, now: afterReview });
    assert.equal(stale.recipients.some((item) => item.routeGuidance?.sourceUrl === ENTRY.officialSourceUrl), false);
    assert.equal(resolveAbuseRecipients({ registrarIanaId: uncataloguedId, now: withinReview }).recipients.length, 0);
  });

  test('keeps separate guidance on one published destination without changing its provenance', () => {
    const publicationTime = '2026-01-01T01:02:03.000Z';
    const evidence = {
      registrarIanaId: IANA_ID,
      registrationObservedAt: withinReview.toISOString(),
      registryInsights: {
        version: 1,
        publications: [],
        abuseRouting: [{ kind: 'registrar', channel: ENTRY.channel, contact: ENTRY.contact, source: 'Registry RDAP registrar entity', observedAt: publicationTime }],
      },
    };
    const routes = resolveAbuseRecipients({ ...evidence, now: withinReview }).recipients;
    assert.equal(routes.length, 1);
    assert.equal(routes[0]?.source, 'Registry RDAP registrar entity');
    assert.equal(routes[0]?.observedAt, publicationTime);
    assert.equal(routes[0]?.reviewAfter, null);
    assert.deepEqual(routes[0]?.routeGuidance, {
      sourceUrl: ENTRY.officialSourceUrl,
      notes: ENTRY.reportingNotes,
      reviewAfter: `${ENTRY.reviewAfter}T00:00:00.000Z`,
    });
    const stale = resolveAbuseRecipients({ ...evidence, now: afterReview }).recipients;
    assert.equal(stale.length, 1);
    assert.equal(stale[0]?.contact, routes[0]?.contact);
    assert.equal(stale[0]?.routeGuidance, undefined);
  });

  test('terminal Lookup output evaluates catalogue freshness when it renders', () => {
    const document = buildCliLookupDocument('example.test', classifyQuery('example.test'), {
      rdap: { parsed: { domain: 'EXAMPLE.TEST', registrarIanaId: IANA_ID } },
      whois: { skipped: true, detail: 'WHOIS is omitted in fast mode.' },
      availability: { applicable: true, domain: 'example.test', state: 'registered', confidence: 'high' },
      diagnostics: { version: 4, rdap: { status: 'success' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
      registrarStanding: buildRegistrarStanding({ registrarIanaId: IANA_ID, now: withinReview }),
    }, withinReview.toISOString());

    const current = formatTerminalLookup(document, { now: withinReview });
    assert.ok(current.includes(ENTRY.contact));
    assert.ok(current.includes(ENTRY.officialSourceUrl));
    const verbose = formatTerminalLookup(document, { detail: 'verbose', now: withinReview });
    for (const note of ENTRY.reportingNotes) assert.ok(verbose.includes(note));
    assert.ok(!formatTerminalLookup(document, { detail: 'summary', now: withinReview }).includes(ENTRY.contact));

    const stale = formatTerminalLookup(document, { now: afterReview });
    assert.ok(!stale.includes(ENTRY.contact));
    assert.ok(stale.includes(ENTRY.reviewAfter));
  });

  test('maintainer health follows the earliest review window', () => {
    const earliestReview = REGISTRAR_REPORTING_ROUTE_CATALOGUE.map((item) => item.reviewedAt).sort()[0] ?? ENTRY.reviewedAt;
    const earliestDeadline = REGISTRAR_REPORTING_ROUTE_CATALOGUE.map((item) => item.reviewAfter).sort()[0] ?? ENTRY.reviewAfter;
    const at = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS);
    assert.equal(registrarReportingCatalogueHealth(at(earliestReview, -1)).state, 'unavailable');
    assert.equal(registrarReportingCatalogueHealth(at(earliestDeadline, -31)).state, 'current');
    assert.equal(registrarReportingCatalogueHealth(at(earliestDeadline, -1)).state, 'limited');
    const stale = registrarReportingCatalogueHealth(at(earliestDeadline, 0));
    assert.equal(stale.state, 'stale');
    assert.ok(stale.staleRouteCount >= 1);
    assert.throws(() => registrarReportingCatalogueHealth(new Date(Number.NaN)), /valid review time/u);
  });
});
