// What Watchlist version 9 can say in a file: an export, a backup section, the lists in a monitoring plan and the CLI's
// output. Every 3.x release writes this version, whatever version the store has, and 3.0 has to read it. A reader leaves out
// a field or value that it does not know, so a list that says more is refused here and no file is written. The literals are
// fixed. A later store that needs more also needs a later exchange version, which a person asks for.

import { WATCHLIST_EXCHANGE_VERSION } from '../contracts/workspace-portability.mts';

/** A number is the longest text that is read back whole. A set holds the values that are known. */
type Shape = 'count' | 'flag' | number | ReadonlySet<unknown> | { list: Shape; maximum: number } | { fields: Readonly<Record<string, Shape>> } | ((item: Readonly<Record<string, unknown>>) => Shape);

const oneOf = (...values: (string | number)[]): Shape => new Set<unknown>(values);
const list = (item: Shape, maximum: number): Shape => ({ list: item, maximum });
const record = (fields: Readonly<Record<string, Shape>>): Shape => ({ fields });

const DOMAIN = 253, TIME = 64, ID = 128, NAME = 12, DOMAINS = 2_000;
const SOURCE = oneOf('rdap', 'whois', 'dns'), MODE = oneOf('fast', 'deep', 'saved');
const QUALITY = oneOf('complete', 'partial', 'unavailable', 'not_collected', 'unknown');

/** The evidence fields, which a check, a recorded change and a change awaiting review all use. */
const EVIDENCE: Readonly<Record<string, Shape>> = {
  availability: oneOf('available', 'registered', 'for_sale', 'expiring', 'unknown', 'error'),
  registrarName: 300, nameservers: list(DOMAIN, 12), createdDate: TIME, expiryDate: TIME, privacyProtected: 'flag',
  hasMx: 'flag', hasNullMx: 'flag', hasSpf: 'flag', hasDmarc: 'flag',
  activityStatus: oneOf('active', 'parked', 'unreachable', 'no_site'), pageTitle: 200,
  httpEvidenceStatus: oneOf('success', 'partial'), httpFinalOrigin: 300, httpResponseStatus: 'count', httpTransportSecurity: oneOf('http', 'https'),
  httpRedirectCount: 'count', httpCrossOriginRedirect: 'flag', httpHttpsDowngrade: 'flag', httpContentType: 100,
  httpSecurityHeaders: list(oneOf('content-security-policy', 'content-type-protection', 'frame-protection', 'hsts', 'referrer-policy'), 5),
  faviconHash: 128, faviconMatch: 'flag', faviconNearMatch: 'flag', hasPasswordField: 'flag', hasExternalPasswordForm: 'flag',
  phishingLanguageMatch: 200, reusesOfficialAssets: 'flag', riskScore: 'count',
};
const FIELD = new Set<unknown>(Object.keys(EVIDENCE));
const REGISTRATION = ['registrarName', 'nameservers', 'createdDate', 'expiryDate', 'privacyProtected'] as const;
const registration = (shape: (field: string) => Shape): Shape => record(Object.fromEntries(REGISTRATION.map(field => [field, shape(field)])));
/** The value of a named field. A name that is not known is refused as the name. */
const valueOf = (field: unknown): Shape => typeof field === 'string' && Object.hasOwn(EVIDENCE, field) ? EVIDENCE[field]! : 'count';

const ROW = record({
  ...EVIDENCE, domain: DOMAIN, scanDepth: oneOf('fast', 'deep'), observedAt: TIME, observedAtBasis: oneOf('receipt'),
  webCollectionQuality: record({ version: oneOf(1), page: QUALITY, favicon: QUALITY, combined: QUALITY }), httpSummaryVersion: oneOf(1), riskModelVersion: 'count',
  registrationSource: SOURCE, registrationFieldSources: registration(() => oneOf('rdap', 'whois', 'dns', 'not_recorded')),
  registrationAlternates: registration(field => record({ source: SOURCE, value: EVIDENCE[field]! })), mutationTypes: list(60, 30),
});
const CHANGE: Shape = change => record({
  domain: DOMAIN, field: FIELD, before: valueOf(change.field), after: valueOf(change.field), observedAt: TIME, source: SOURCE, riskModelVersion: 'count',
  kind: oneOf('new_registration', 'released', 'availability_changed', 'risk_signal_added', 'mail_activated', 'high_risk', 'infrastructure_changed', 'field_changed'),
  tone: oneOf('danger', 'warn', 'good', 'neutral'),
});
const EVENT = record({ checkedAt: TIME, mode: MODE, resultCount: 'count', conclusiveCount: 'count', changeCount: 'count', omittedChanges: 'count',
  webComparisonLimitedCount: 'count', changes: list(CHANGE, 500) });
const CONDITION: Shape = condition => record({
  id: oneOf('registered', 'unregistered', 'registrar', 'nameservers', 'no_mail', 'parked', 'no_password'), confirmedAt: TIME, source: SOURCE,
  value: valueOf(condition.id === 'nameservers' ? 'nameservers' : 'registrarName'),
});
const METADATA = record({
  domain: DOMAIN,
  contexts: list(record({ brandProfileId: ID, priority: oneOf('unassigned', 'p1', 'p2', 'p3', 'p4'), reason: 300, changedAt: TIME, reviewDueAt: TIME, conditions: list(CONDITION, 6) }), 20),
  candidate: record({
    domain: DOMAIN, matches: list(record({ brandProfileId: ID, ruleKey: ID, term: 300, reason: 300 }), 20),
    sources: list(record({ source: 100, revision: 128, observedHostname: DOMAIN, sourceFirstObservedAt: TIME, sourceLastObservedAt: TIME, firstLocalObservedAt: TIME,
      completeness: oneOf('complete', 'partial', 'unknown'), gap: 300 }), 12),
  }),
});
const NAMES = { count: 'count', ids: list(NAME, 48), mark: NAME } as const;
const RUN = { ...NAMES, n: 'count', firstAt: TIME, lastAt: TIME, undated: 'flag', mayRepeat: 'count' } as const;
const WAITING: Shape = change => record({
  field: FIELD, source: SOURCE, riskModelVersion: 'count', before: valueOf(change.field), unconfirmed: 'count', skipped: list(record(RUN), 105),
  steps: list(record({ n: 'count', at: TIME, recordedBy: TIME, mode: MODE, value: valueOf(change.field), prior: NAME, mayRepeat: 'flag' }), 4),
});
const ENTRY = record({
  updatedAt: TIME, results: list(ROW, DOMAINS), baseline: list(ROW, DOMAINS), history: list(EVENT, 12), domainMetadata: list(METADATA, DOMAINS),
  outstanding: record({ from: TIME, earlier: oneOf('known', 'unknown'), members: list(record({
    domain: DOMAIN, n: 'count', changes: list(WAITING, 200), shortened: list(record({ ...RUN, fields: list(FIELD, 100) }), 200),
    reviews: list(record({ brandProfileId: ID, reviewedAt: TIME, through: 'count', mark: NAME, settled: record(NAMES) }), 20), sets: list(29, 16),
  }), DOMAINS) }),
  membershipRecovery: oneOf('legacy_overflow'),
});

/** Where a value says something that the shape does not hold, or null. Only field names are given, never a value. */
function outside(shape: Shape, value: unknown, path: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof shape === 'string') return (shape === 'flag' ? typeof value === 'boolean' : Number.isSafeInteger(value) && Number(value) >= 0) ? null : path;
  if (typeof shape === 'number') return typeof value === 'string' && value.length <= shape ? null : path;
  if (shape instanceof Set) return shape.has(value) ? null : path;
  if (typeof value !== 'object') return path;
  if (typeof shape === 'function') return outside(shape(value as Record<string, unknown>), value, path);
  if ('list' in shape) {
    if (!Array.isArray(value) || value.length > shape.maximum) return path;
    for (const item of value) { const found = outside(shape.list, item, `${path}[]`); if (found) return found; }
    return null;
  }
  if (!('fields' in shape) || Array.isArray(value)) return path;
  for (const [field, item] of Object.entries(value)) {
    if (item === undefined) continue;
    const name = path ? `${path}.${field}` : field;
    const found = Object.hasOwn(shape.fields, field) ? outside(shape.fields[field]!, item, name) : name;
    if (found) return found;
  }
  return null;
}

export class WatchlistExchangeError extends Error {
  override name = 'WatchlistExchangeError';
}

/** Refuse normalised lists that version 9 cannot hold in full. Nothing is left out, renamed or marked as version 9 instead. */
export function assertWatchlistExchange(watchlists: Readonly<Record<string, unknown>>): void {
  for (const entry of Object.values(watchlists)) {
    const field = outside(ENTRY, entry, '');
    if (field) throw new WatchlistExchangeError(`Watchlist version ${WATCHLIST_EXCHANGE_VERSION} cannot hold everything that these lists record (${field}). No file was written, and the lists are unchanged.`);
  }
}
