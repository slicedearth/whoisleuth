// Offline view of the reviewed registrar reporting-route catalogue. One IANA ID
// resolves through the same freshness-gated resolver Lookup uses; without an ID
// the command lists every entry and its review window. Nothing is fetched.

import {
  REGISTRAR_REPORTING_ROUTE_CATALOGUE,
  registrarReportingCatalogueHealth,
  resolveRegistrarReportingRoute,
  type RegistrarReportingRoute,
} from '../packages/investigation/registrar-reporting-routes.mts';

export const REGISTRAR_ROUTE_SCHEMA = 'whoisleuth.cli.registrar-route';
export const REGISTRAR_ROUTE_SCHEMA_VERSION = 1;

type RegistrarRouteState = 'found' | 'stale' | 'not_catalogued' | 'unavailable';
type CatalogueEntryState = 'current' | 'stale' | 'not_yet_reviewed';

export type RegistrarRouteDocument = Readonly<{
  schema: typeof REGISTRAR_ROUTE_SCHEMA;
  version: typeof REGISTRAR_ROUTE_SCHEMA_VERSION;
  evaluatedAt: string;
  request: Readonly<{ ianaId: string }> | null;
  resolution: Readonly<{
    state: RegistrarRouteState;
    detail: string;
    route: RegistrarReportingRoute | null;
  }> | null;
  catalogue: Readonly<{
    state: ReturnType<typeof registrarReportingCatalogueHealth>['state'];
    entryCount: number;
    registrarIdCount: number;
    earliestReviewAfter: string;
    entries: readonly Readonly<{
      id: string;
      registrarLabel: string;
      ianaIds: readonly number[];
      channel: string;
      reviewAfter: string;
      state: CatalogueEntryState;
    }>[];
  }>;
  interpretation: string;
}>;

const DAY_MS = 86_400_000;

function entryState(reviewedAt: string, reviewAfter: string, now: Date): CatalogueEntryState {
  const time = now.getTime();
  if (time < Date.parse(`${reviewedAt}T00:00:00.000Z`)) return 'not_yet_reviewed';
  return time >= Date.parse(`${reviewAfter}T00:00:00.000Z`) ? 'stale' : 'current';
}

export function buildRegistrarRouteDocument(ianaId: string | null, now: Date): RegistrarRouteDocument {
  const health = registrarReportingCatalogueHealth(now);
  const resolution = ianaId === null ? null : resolveRegistrarReportingRoute(ianaId, now);
  return Object.freeze({
    schema: REGISTRAR_ROUTE_SCHEMA,
    version: REGISTRAR_ROUTE_SCHEMA_VERSION,
    evaluatedAt: now.toISOString(),
    request: ianaId === null ? null : Object.freeze({ ianaId: String(Number(ianaId.trim())) }),
    resolution: resolution && Object.freeze({ state: resolution.state, detail: resolution.detail, route: resolution.route }),
    catalogue: Object.freeze({
      state: health.state,
      entryCount: health.routeCount,
      registrarIdCount: health.registrarIdCount,
      earliestReviewAfter: health.reviewAfter.slice(0, 10),
      entries: Object.freeze(REGISTRAR_REPORTING_ROUTE_CATALOGUE.map((item) => Object.freeze({
        id: item.id,
        registrarLabel: item.registrarLabel,
        ianaIds: item.ianaIds,
        channel: item.channel,
        reviewAfter: item.reviewAfter,
        state: entryState(item.reviewedAt, item.reviewAfter, now),
      }))),
    }),
    interpretation: 'Routes are matched only by registrar IANA ID and were reviewed on each registrar\'s own site. '
      + 'Contacts published in RDAP or WHOIS remain the primary, separately attributed routes. Nothing was sent or tested.',
  });
}

function formatRoute(route: RegistrarReportingRoute): string[] {
  return [
    `Registrar      ${route.registrarLabel} (IANA ID ${route.ianaId})`,
    `Route          ${route.channel === 'email' ? 'Email' : 'Reporting page'} · ${route.contact}`,
    `Source         ${route.officialSourceUrl}`,
    `Review         reviewed ${route.reviewedAt}, recheck before ${route.reviewAfter}`,
    ...route.reportingNotes.map((note) => `Note           ${note}`),
  ];
}

export function formatRegistrarRouteDocument(document: RegistrarRouteDocument): string {
  const { catalogue, resolution } = document;
  if (resolution) {
    return `${(resolution.route ? formatRoute(resolution.route) : [resolution.detail]).join('\n')}\n`;
  }
  const dueSoon = catalogue.entries.filter((item) => item.state === 'current'
    && Date.parse(`${item.reviewAfter}T00:00:00.000Z`) - Date.parse(document.evaluatedAt) < 30 * DAY_MS).length;
  const rows = catalogue.entries.map((item) => {
    const ids = item.ianaIds.length > 3 ? `${item.ianaIds.slice(0, 3).join(', ')} +${item.ianaIds.length - 3}` : item.ianaIds.join(', ');
    const state = item.state === 'current' ? `recheck before ${item.reviewAfter}` : item.state === 'stale' ? `withheld since ${item.reviewAfter}` : 'not yet reviewed';
    return `${item.registrarLabel} · IANA ${ids} · ${state}`;
  });
  return [
    `Registrar reporting routes: ${catalogue.entryCount} entries covering ${catalogue.registrarIdCount} IANA IDs`,
    `Earliest recheck ${catalogue.earliestReviewAfter}${dueSoon ? ` · ${dueSoon} due within 30 days` : ''}`,
    '',
    ...rows,
    '',
    'Run with an IANA ID to show one route and its notes.',
  ].join('\n') + '\n';
}
