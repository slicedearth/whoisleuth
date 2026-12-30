// The public form of hosted monitoring: what a host sends to a page or another
// client, and what it accepts from one. It is versioned apart from the state
// that a host stores. Every name, choice and limit of protocol version 2 is
// written out here instead of being taken from the storage model, so a change
// to stored data cannot alter a reply or widen a command by itself.

import { SCHEDULED_MONITOR_SCHEMA } from '../contracts/monitoring-portability.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { createIncrementalSha256 } from '../evidence/record-identity.mts';
import { SCHEDULED_MONITOR_PROTOCOL_VERSION } from './scheduled-monitor-command.mts';
import {
  createScheduledWatchlist,
  isScheduledMonitorId,
  normalizeScheduledMonitorState,
  normalizeScheduledWatchlistName,
  projectHostedWatchlistEntry,
  scheduledNextRunAt,
  type ScheduledMonitorRecoveryCategories,
  type ScheduledMonitorRecoveryReport,
  type ScheduledMonitorState,
} from './scheduled-monitor-model.mts';

/** Pages already read this name in version 2 replies. A new name for the stored state must leave this one as it is. */
export const SCHEDULED_MONITOR_PROTOCOL_SCHEMA = SCHEDULED_MONITOR_SCHEMA;
/** The largest reply that every version 2 page reads. */
export const MAX_SCHEDULED_MONITOR_REPLY_BYTES = 2 * 1024 * 1024;

const MAX_WATCHLISTS = 20;
const MAX_WATCHLIST_INPUTS = 80;
const MAX_DOMAINS = 100;
const MAX_COUNT = 1_000_000;
const INTERVAL_HOURS = [6, 12, 24, 168] as const;
const STATUSES = ['idle', 'queued', 'running', 'complete', 'partial', 'failed', 'paused'] as const;
const REGISTRATION_SOURCES = ['rdap', 'whois', 'dns'] as const;
const CHANGE_FIELDS = [
  'availability',
  'registrarName',
  'nameservers',
  'createdDate',
  'expiryDate',
  'privacyProtected',
  'hasNullMx',
  'hasMx',
  'hasSpf',
  'hasDmarc',
  'activityStatus',
  'pageTitle',
  'httpEvidenceStatus',
  'httpFinalOrigin',
  'httpResponseStatus',
  'httpTransportSecurity',
  'httpRedirectCount',
  'httpCrossOriginRedirect',
  'httpHttpsDowngrade',
  'httpContentType',
  'httpSecurityHeaders',
  'faviconHash',
  'faviconMatch',
  'faviconNearMatch',
  'hasPasswordField',
  'phishingLanguageMatch',
  'reusesOfficialAssets',
  'riskScore',
] as const;
const RECOVERY_CATEGORIES = [
  'invalidWatchlists',
  'duplicateIdentifiers',
  'duplicateNames',
  'truncatedInputs',
  'normalisedWatchlists',
  'invalidActiveRuns',
  'releasedMalformedLeases',
  'resetInconsistentStatuses',
] as const;

/** Stored monitoring data that protocol version 2 has no form for. It is never sent in part. */
export class ScheduledMonitorProtocolError extends Error {
  constructor(field: string) {
    super(
      `Hosted monitoring protocol version ${SCHEDULED_MONITOR_PROTOCOL_VERSION} cannot represent "${field}".`,
    );
    this.name = 'ScheduledMonitorProtocolError';
  }
}

/**
 * Copies one value with only the fields that version 2 names, or refuses a value that it does not define. Every value
 * comes from the storage model, which has already read it together with what qualifies it, such as the kind of its time or
 * the coverage of its source. Removing names from unread input would lose those limits and keep the value.
 */
type Rule = (value: unknown) => unknown;
type Rules = Readonly<Record<string, Rule>>;
const OUTSIDE = Symbol('outside the protocol');

const accepts =
  (test: (value: unknown) => boolean): Rule =>
  (value) =>
    test(value) ? value : OUTSIDE;
/** A field that limits what another one means. Without it, the rest would say more than was recorded. */
const unsupported: Rule = () => OUTSIDE;
const oneOf = (...choices: readonly unknown[]): Rule => accepts((value) => choices.includes(value));
const integer = (minimum: number, maximum: number): Rule =>
  accepts(
    (value) => Number.isSafeInteger(value) && Number(value) >= minimum && Number(value) <= maximum,
  );
const text = (maximum: number): Rule =>
  accepts((value) => typeof value === 'string' && value.length <= maximum);
const matching = (pattern: RegExp): Rule =>
  accepts((value) => typeof value === 'string' && pattern.test(value));
const flag = accepts((value) => typeof value === 'boolean');
const nullable =
  (rule: Rule): Rule =>
  (value) =>
    value === null ? null : rule(value);

const list =
  (rule: Rule, maximum: number): Rule =>
  (value) => {
    if (!Array.isArray(value) || value.length > maximum) return OUTSIDE;
    const output = value.map(rule);
    return output.includes(OUTSIDE) ? OUTSIDE : output;
  };

function object(required: Rules, optional: Rules = {}): Rule {
  const rules = new Map([...Object.entries(required), ...Object.entries(optional)]);
  const names = Object.keys(required);
  return (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return OUTSIDE;
    const output: Record<string, unknown> = {};
    for (const [name, item] of Object.entries(value)) {
      const rule = item === undefined ? undefined : rules.get(name);
      if (!rule) continue;
      const read = rule(item);
      if (read === OUTSIDE) throw new ScheduledMonitorProtocolError(name);
      output[name] = read;
    }
    const missing = names.find((name) => !Object.hasOwn(output, name));
    if (missing !== undefined) throw new ScheduledMonitorProtocolError(missing);
    return output;
  };
}

const time = matching(/^(?:\d{4}|[+-]\d{6})-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u);
const count = integer(0, Number.MAX_SAFE_INTEGER);
const ordinal = integer(1, Number.MAX_SAFE_INTEGER);
const changeName = matching(/^[0-9a-f]{12}$/u);
const domain = text(253);
const riskModel = integer(1, 1_000);
const collection = oneOf('complete', 'partial', 'unavailable', 'not_collected', 'unknown');
const evidenceValue: Rule = accepts(
  (value) =>
    value === null ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value)) ||
    (typeof value === 'string' && value.length <= 300) ||
    (Array.isArray(value) &&
      value.length <= 20 &&
      value.every((item) => typeof item === 'string' && item.length <= 253)),
);

const registrationFields = (rule: Rule): Rules => ({
  registrarName: rule,
  nameservers: rule,
  createdDate: rule,
  expiryDate: rule,
  privacyProtected: rule,
});
const RECORD: Rules = {
  domain,
  scanDepth: oneOf('fast', 'deep'),
  availability: oneOf('available', 'registered', 'for_sale', 'expiring', 'unknown', 'error', null),
  registrarName: nullable(text(300)),
  nameservers: list(domain, 12),
  createdDate: nullable(text(10)),
  expiryDate: nullable(text(10)),
  privacyProtected: nullable(flag),
  hasMx: nullable(flag),
  hasSpf: nullable(flag),
  hasDmarc: nullable(flag),
  activityStatus: oneOf('active', 'parked', 'unreachable', 'no_site', null),
  pageTitle: nullable(text(200)),
  faviconHash: nullable(text(128)),
  faviconMatch: nullable(flag),
  faviconNearMatch: nullable(flag),
  hasPasswordField: nullable(flag),
  phishingLanguageMatch: nullable(text(200)),
  reusesOfficialAssets: nullable(flag),
  riskModelVersion: nullable(riskModel),
  riskScore: nullable(integer(0, 100)),
  mutationTypes: list(text(60), 30),
};
const OPTIONAL_RECORD: Rules = {
  observedAtBasis: unsupported,
  sourceCoverage: unsupported,
  webCollectionQuality: object({
    version: oneOf(1),
    page: collection,
    favicon: collection,
    combined: collection,
  }),
  registrationSource: oneOf(...REGISTRATION_SOURCES),
  registrationFieldSources: object(
    {},
    registrationFields(oneOf(...REGISTRATION_SOURCES, 'not_recorded')),
  ),
  httpSummaryVersion: oneOf(1),
  httpEvidenceStatus: oneOf('success', 'partial'),
  httpFinalOrigin: nullable(text(300)),
  httpResponseStatus: integer(100, 599),
  httpTransportSecurity: oneOf('http', 'https', null),
  httpRedirectCount: nullable(count),
  httpCrossOriginRedirect: nullable(flag),
  httpHttpsDowngrade: nullable(flag),
  httpContentType: nullable(text(100)),
  httpSecurityHeaders: nullable(
    list(
      oneOf(
        'content-security-policy',
        'content-type-protection',
        'frame-protection',
        'hsts',
        'referrer-policy',
      ),
      5,
    ),
  ),
};
const alternate = object({ source: oneOf(...REGISTRATION_SOURCES), value: evidenceValue });

const EVENT = object(
  {
    checkedAt: nullable(time),
    mode: oneOf('fast', 'deep', 'saved'),
    resultCount: count,
    conclusiveCount: count,
    changeCount: count,
    omittedChanges: count,
    changes: list(
      object(
        {
          domain,
          field: oneOf(...CHANGE_FIELDS),
          before: evidenceValue,
          after: evidenceValue,
          kind: oneOf(
            'new_registration',
            'released',
            'availability_changed',
            'risk_signal_added',
            'mail_activated',
            'high_risk',
            'infrastructure_changed',
            'field_changed',
          ),
          tone: oneOf('danger', 'warn', 'good', 'neutral'),
        },
        {
          observedAt: nullable(time),
          source: oneOf(...REGISTRATION_SOURCES),
          riskModelVersion: riskModel,
        },
      ),
      100,
    ),
  },
  { webComparisonLimitedCount: count },
);

const changeNames: Rules = { ids: list(changeName, 48), mark: changeName };
const run: Rules = { n: ordinal, count: ordinal, firstAt: nullable(time), lastAt: nullable(time) };
const runLimits: Rules = { ...changeNames, undated: oneOf(true), mayRepeat: ordinal };
const OUTSTANDING = object({
  from: nullable(time),
  earlier: oneOf('known', 'unknown'),
  members: list(
    object(
      {
        domain,
        n: ordinal,
        changes: list(
          object(
            {
              field: oneOf(...CHANGE_FIELDS),
              source: oneOf(...REGISTRATION_SOURCES, null),
              steps: list(
                object(
                  {
                    n: ordinal,
                    at: nullable(time),
                    mode: oneOf('fast', 'deep', 'saved'),
                    value: evidenceValue,
                  },
                  { recordedBy: time, prior: changeName, mayRepeat: oneOf(true) },
                ),
                4,
              ),
            },
            {
              before: evidenceValue,
              riskModelVersion: riskModel,
              skipped: list(object(run, runLimits), 105),
              unconfirmed: ordinal,
            },
          ),
          200,
        ),
        // Everyone signed in to a host shares one review. A Brand of one workspace is never part of it.
        reviews: list(
          object(
            { brandProfileId: oneOf(null), reviewedAt: time, through: ordinal },
            { mark: changeName, settled: object({ count: ordinal }, changeNames) },
          ),
          1,
        ),
      },
      {
        shortened: list(
          object(
            { ...run, fields: list(oneOf(...CHANGE_FIELDS), CHANGE_FIELDS.length) },
            runLimits,
          ),
          200,
        ),
        sets: list(matching(/^[1-9]\d{0,15}:[0-9a-f]{12}$/u), 16),
      },
    ),
    MAX_DOMAINS,
  ),
});

/** A command never carries changes awaiting review. The host keeps its own. */
const COMMAND_ENTRY: Rules = {
  updatedAt: nullable(time),
  results: list(object(RECORD, { ...OPTIONAL_RECORD, observedAt: time }), MAX_DOMAINS),
  baseline: list(
    object(RECORD, {
      ...OPTIONAL_RECORD,
      registrationAlternates: object({}, registrationFields(alternate)),
    }),
    MAX_DOMAINS,
  ),
  history: list(EVENT, 6),
};
const RECOVERY: Rules = { membershipRecovery: unsupported };
const commandEntry = object(COMMAND_ENTRY, RECOVERY);
const replyEntry = object(COMMAND_ENTRY, { ...RECOVERY, outstanding: OUTSTANDING });

const WATCHLIST: Rules = {
  id: matching(/^[A-Za-z0-9_-]{16,64}$/u),
  name: text(100),
  enabled: flag,
  intervalHours: oneOf(...INTERVAL_HOURS),
  revision: ordinal,
  domainCount: integer(1, MAX_DOMAINS),
  updatedAt: time,
  nextRunAt: nullable(time),
  lastRunAt: nullable(time),
  status: oneOf(...STATUSES),
  lastError: nullable(text(300)),
  prunedHistoryEvents: integer(0, MAX_COUNT),
  entry: replyEntry,
  progress: nullable(
    object({ completed: integer(0, MAX_DOMAINS), total: integer(1, MAX_DOMAINS) }),
  ),
};
const replyWatchlist = object(WATCHLIST);

export type HostedWatchlistEntry = NonNullable<ReturnType<typeof projectHostedWatchlistEntry>>;

/** One hosted watchlist as version 2 describes it, without its content token. */
export type HostedWatchlistContent = Readonly<{
  id: string;
  name: string;
  enabled: boolean;
  intervalHours: number;
  revision: number;
  domainCount: number;
  updatedAt: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
  status: (typeof STATUSES)[number];
  lastError: string | null;
  prunedHistoryEvents: number;
  entry: HostedWatchlistEntry;
  progress: { completed: number; total: number } | null;
}>;

/** `contentToken` names exactly this content. A client returns it unread, so its form can change without the client. */
export type HostedWatchlist = HostedWatchlistContent & Readonly<{ contentToken: string }>;

export type HostedMonitorState = {
  schema: typeof SCHEDULED_MONITOR_PROTOCOL_SCHEMA;
  version: typeof SCHEDULED_MONITOR_PROTOCOL_VERSION;
  watchlists: HostedWatchlist[];
};

const TOKEN_PREFIX = 'watchlist-content-v1:';
/** A token from another release still names a copy, only not one that this release can confirm. */
const TOKEN_PATTERN = /^watchlist-content-v[1-9]\d?:[0-9a-f]{64}$/u;
const OPAQUE_TOKEN_PATTERN = /^[\x21-\x7e]{1,128}$/u;

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function contentToken(content: unknown): string {
  const digest = createIncrementalSha256(MAX_SCHEDULED_MONITOR_REPLY_BYTES);
  digest.update(new TextEncoder().encode(canonicalJson(content)));
  return `${TOKEN_PREFIX}${digest.digestHex()}`;
}

/**
 * The token for a reply from a version 2 host that does not send one. Such a host compares the same digest of all that
 * the reply shows: the saved history, the schedule and any run in progress.
 */
export function scheduledWatchlistContentPrecondition(
  watchlist: Omit<HostedWatchlistContent, 'entry' | 'status'> &
    Readonly<{ entry: unknown; status: string }>,
): string {
  const entry = projectHostedWatchlistEntry(watchlist.entry);
  if (!entry) throw new TypeError('The hosted watchlist has no readable content.');
  return contentToken(replyWatchlist({ ...watchlist, entry }));
}

export function isScheduledWatchlistContentPrecondition(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

/** The reply form of one stored watchlist. Throws when version 2 cannot represent it exactly. */
export function publicHostedWatchlist(
  state: ScheduledMonitorState,
  watchlist: ScheduledMonitorState['watchlists'][number],
): HostedWatchlist {
  const content = replyWatchlist({
    id: watchlist.id,
    name: watchlist.name,
    enabled: watchlist.enabled,
    intervalHours: watchlist.intervalHours,
    revision: watchlist.revision,
    domainCount: watchlist.sources.length,
    updatedAt: watchlist.updatedAt,
    nextRunAt: scheduledNextRunAt(watchlist),
    lastRunAt: watchlist.lastRunAt,
    status: watchlist.status,
    lastError: watchlist.lastError,
    prunedHistoryEvents: watchlist.prunedHistoryEvents,
    entry: watchlist.entry,
    progress:
      state.activeRun?.watchlistId === watchlist.id
        ? { completed: state.activeRun.cursor, total: state.activeRun.sources.length }
        : null,
  }) as HostedWatchlistContent;
  return { ...content, contentToken: contentToken(content) };
}

export function scheduledMonitorPublicState(value: unknown): HostedMonitorState {
  const state = normalizeScheduledMonitorState(value);
  if (state.watchlists.length > MAX_WATCHLISTS)
    throw new ScheduledMonitorProtocolError('watchlists');
  return {
    schema: SCHEDULED_MONITOR_PROTOCOL_SCHEMA,
    version: SCHEDULED_MONITOR_PROTOCOL_VERSION,
    watchlists: state.watchlists.map((watchlist) => publicHostedWatchlist(state, watchlist)),
  };
}

/** The corrections that version 2 can name. A kind that it cannot name is left out of the total as well. */
export function publicScheduledMonitorRecovery(
  report: ScheduledMonitorRecoveryReport | null,
): ScheduledMonitorRecoveryReport | null {
  if (!report) return null;
  const categories = Object.fromEntries(
    RECOVERY_CATEGORIES.map((category) => [category, report.categories[category]]),
  ) as unknown as ScheduledMonitorRecoveryCategories;
  const recoveredItems = Object.values(categories).reduce((total, value) => total + value, 0);
  return recoveredItems ? { version: 1, recoveredItems, categories } : null;
}

/**
 * The entry of a create or replace command, both as a page sends it and as a host accepts it, or null for a list without
 * an observed domain. The storage model reads the input first, so a limited or undated value is withheld and not only
 * its limit. What that model may keep beyond version 2 then stays out of the command.
 */
export function hostedWatchlistCommandEntry(value: unknown): HostedWatchlistEntry | null {
  const entry = projectHostedWatchlistEntry(value, 'write');
  return entry && (commandEntry(entry) as HostedWatchlistEntry);
}

/** Compare only what the command set. The host owns pending reviews and omits observation times after admission. */
export function confirmsHostedEntry(sent: HostedWatchlistEntry, saved: HostedWatchlist): boolean {
  const admitted = createScheduledWatchlist({
    id: saved.id, name: saved.name, intervalHours: saved.intervalHours, now: saved.updatedAt, entry: sent,
  });
  return canonicalJson(commandEntry(admitted.entry)) === canonicalJson(commandEntry(saved.entry));
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function wholeNumber(value: unknown, minimum: number, maximum: number): number | null {
  return Number.isSafeInteger(value) && Number(value) >= minimum && Number(value) <= maximum
    ? Number(value)
    : null;
}

/** Undefined marks a value that is neither a time nor an allowed null. */
function readTime(value: unknown): string | null | undefined {
  return value === null ? null : (normalizeExplicitIsoTimestamp(value) ?? undefined);
}

function readError(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/u.test(value)) return undefined;
  const message = value.replace(/\s+/gu, ' ').trim();
  return message && message.length <= 300 ? message : undefined;
}

function readProgress(
  value: unknown,
  domainCount: number,
): HostedWatchlistContent['progress'] | undefined {
  if (value === null) return null;
  const input = record(value),
    completed = wholeNumber(input?.completed, 0, domainCount);
  return completed !== null && input?.total === domainCount
    ? { completed, total: domainCount }
    : undefined;
}

function readEntry(value: unknown): HostedWatchlistEntry | null {
  try {
    const entry = projectHostedWatchlistEntry(value);
    return entry && (replyEntry(entry) as HostedWatchlistEntry);
  } catch (error) {
    if (error instanceof TypeError || error instanceof ScheduledMonitorProtocolError) return null;
    throw error;
  }
}

function readWatchlist(value: unknown): HostedWatchlistContent | null {
  const input = record(value);
  if (!input || !isScheduledMonitorId(input.id)) return null;
  const name = normalizeScheduledWatchlistName(input.name);
  const intervalHours = INTERVAL_HOURS.find((hours) => hours === input.intervalHours);
  const status = STATUSES.find((item) => item === input.status);
  const revision = wholeNumber(input.revision, 1, Number.MAX_SAFE_INTEGER);
  const domainCount = wholeNumber(input.domainCount, 1, MAX_DOMAINS);
  const prunedHistoryEvents = wholeNumber(input.prunedHistoryEvents, 0, MAX_COUNT);
  const updatedAt = normalizeExplicitIsoTimestamp(input.updatedAt),
    nextRunAt = readTime(input.nextRunAt),
    lastRunAt = readTime(input.lastRunAt);
  const lastError = readError(input.lastError);
  if (
    !name ||
    typeof input.enabled !== 'boolean' ||
    !intervalHours ||
    !status ||
    revision === null ||
    domainCount === null ||
    prunedHistoryEvents === null ||
    !updatedAt ||
    nextRunAt === undefined ||
    lastRunAt === undefined ||
    lastError === undefined
  )
    return null;
  const progress = readProgress(input.progress, domainCount),
    entry = readEntry(input.entry);
  if (progress === undefined || !entry || entry.results.length !== domainCount) return null;
  return {
    id: input.id,
    name,
    enabled: input.enabled,
    intervalHours,
    revision,
    domainCount,
    updatedAt,
    nextRunAt,
    lastRunAt,
    status,
    lastError,
    prunedHistoryEvents,
    entry,
    progress,
  };
}

/**
 * Read the state of a version 2 reply. A list that cannot be read makes the whole reply unreadable, because a page that
 * hid it could not show what a change would replace. A host runs the same check on a change before it saves it.
 */
export function readHostedMonitorState(value: unknown): HostedMonitorState | null {
  const input = record(value);
  if (
    !input ||
    input.schema !== SCHEDULED_MONITOR_PROTOCOL_SCHEMA ||
    input.version !== SCHEDULED_MONITOR_PROTOCOL_VERSION ||
    !Array.isArray(input.watchlists) ||
    input.watchlists.length > MAX_WATCHLIST_INPUTS
  )
    return null;
  // Earlier version 2 hosts send no tokens. A reply that has them for only some lists is damaged.
  const tokens = input.watchlists.filter((item) => record(item)?.contentToken !== undefined).length;
  if (tokens && tokens !== input.watchlists.length) return null;
  const watchlists: HostedWatchlist[] = [];
  const ids = new Set<string>(),
    names = new Set<string>();
  for (const item of input.watchlists) {
    const watchlist = readWatchlist(item);
    if (!watchlist) return null;
    const token = tokens
      ? record(item)?.contentToken
      : scheduledWatchlistContentPrecondition(watchlist);
    if (typeof token !== 'string' || !OPAQUE_TOKEN_PATTERN.test(token)) return null;
    const nameKey = watchlist.name.toLowerCase();
    if (ids.has(watchlist.id) || names.has(nameKey)) continue;
    if (watchlists.length >= MAX_WATCHLISTS) return null;
    ids.add(watchlist.id);
    names.add(nameKey);
    watchlists.push({ ...watchlist, contentToken: token });
  }
  return {
    schema: SCHEDULED_MONITOR_PROTOCOL_SCHEMA,
    version: SCHEDULED_MONITOR_PROTOCOL_VERSION,
    watchlists,
  };
}
