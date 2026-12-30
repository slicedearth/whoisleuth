import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { TestContext } from 'node:test';

import { runCli } from '../../cli/runner.mts';
import { fetchCompactBulkLookup } from '../../frontend/src/lib/analysis/bulk-lookup-controller.ts';
import {
  bulkSessionInputDigest,
  fromBulkSessionResult,
  bulkMonitorRecord,
  toBulkSessionResult,
  type ScanResult,
} from '../../frontend/src/lib/analysis/bulk-result-model.ts';
import { normalizeBulkScanResult } from '../../frontend/src/lib/analysis/bulk-scan-normalizer.ts';
import { buildLookupCheckpointFacts } from '../../frontend/src/lib/analysis/case-evidence-checkpoint.ts';
import { readRetainedRecheckFacts } from '../../frontend/src/lib/analysis/case-recheck-retained-evidence.ts';
import { buildLookupRouteAnalysis } from '../../frontend/src/lib/analysis/lookup-route-analysis.ts';
import { buildLookupWatchlistRecord } from '../../frontend/src/lib/analysis/lookup-watchlist-handoff.ts';
import { LookupCaseController } from '../../frontend/src/lib/controllers/lookup-case-controller.ts';
import { collectDnsIntelligence } from '../../lib/dns-intelligence.mts';
import { checkDomainAvailability } from '../../lib/domain-availability.mts';
import { networkFeaturePolicy } from '../../lib/feature-policy.mts';
import { parseLookupEvidenceReplay } from '../../lib/lookup-evidence-replay.mts';
import { prepareLookupHttpOperation } from '../../lib/lookup-http-operation.mts';
import { buildLookupKeyFacts } from '../../lib/lookup-key-facts.mts';
import { requestLookup } from '../../lib/lookup-request.mts';
import {
  createLookupHttpResponse,
  createLookupViewModel,
} from '../../lib/lookup-response-contract.mts';
import { runUnifiedLookup } from '../../lib/lookup.mts';
import { collectObservedNetworkContext } from '../../lib/observed-network-context.mts';
import { fetchRdapFromBases, fetchRegistrarRdapRecord } from '../../lib/rdap.mts';
import { buildWhoisChainUncached } from '../../lib/whois-chain.mts';
import { normalizeCaseStore } from '../../packages/cases/case-migration-model.mts';
import type { CaseInput, CaseRecord } from '../../packages/cases/case-record-contracts.mts';
import { openOrCreateCase, updateCase } from '../../packages/cases/case-record-operations.mts';
import { serializeCaseStore } from '../../packages/cases/case-storage-model.mts';
import {
  BULK_SESSION_SCHEMA,
  BULK_SESSION_SCHEMA_VERSION,
  normalizeBulkSessionStore,
  serializeBulkSessionStore,
} from '../../packages/workspace/bulk-session-model.mts';
import type { MailFlag } from '../../packages/evidence/dns-query-outcome.mts';
import { scheduledLookupResult } from '../../packages/monitoring/scheduled-monitor-dispatcher.mts';
import { projectHostedWatchlistEntry } from '../../packages/monitoring/scheduled-monitor-model.mts';
import {
  appendWatchlistScan,
  normalizeWatchlistEntry,
} from '../../packages/workspace/watchlist-history.mts';
import {
  applyReviewedWatchlistUpdate,
  normalizeWatchlistStore,
  planWatchlistUpdate,
  serializeWatchlistStore,
  type WatchlistCollection,
} from '../../packages/workspace/watchlist-store.mts';

export const SUBJECT = 'subject.example';
/** Every fixture time is a whole second after midnight, so that a second names one clock. */
export const at = (second: number) => new Date(Date.UTC(2026, 7, 2, 0, 0, second)).toISOString();

type Publisher = 'registry' | 'referral' | 'whois';
type Publication = Readonly<{
  /** The domain the answer names. Null leaves the answer unnamed. */
  domain?: string | null;
  at?: string | null;
  /** The type of an RDAP notice, such as a server's own truncation notice. */
  notice?: string;
  /** Another registrar name, for a registration that changed hands. */
  registrar?: string;
}>;
/** The raw values that a resolver returned, or its error code. */
type Answer = readonly unknown[] | string;
type DnsFamily = 'a' | 'aaaa' | 'mx' | 'spf' | 'dmarc';
export type Published = Readonly<
  Partial<Record<Publisher, Publication | null>> & {
    dns?: Partial<Record<DnsFamily, Answer>>;
    /** The time of the DNS collection, if it is not the fixture's own, or the clock that each of its readings asks. */
    dnsAt?: string | (() => string);
    /** How many minutes after the first collection this one ran. It moves every clock that a scenario does not set. */
    minute?: number;
    /** Recorded DNS query outcomes that replace those of this producer, as another producer could have saved them. */
    outcomes?: Partial<Record<DnsFamily, Readonly<Record<string, string | number | boolean>>>>;
    /** MX records that replace those of this producer beside the same query. */
    mxRecords?: readonly Readonly<{ priority: number; exchange: string }>[];
    /** Mail flags that replace those of this producer beside the same records. */
    flags?: Partial<Record<MailFlag, boolean>>;
    /** The domain name or the time beside the registry's values, if another producer stored a different one. */
    storedRegistry?: Readonly<{ domain?: string | null; at?: string }>;
  }
>;

/** Every publisher states a different value, so a value that a reader shows also names its publisher. */
const STATED = {
  registry: {
    registrar: 'Registry Registrar',
    created: '2001-01-01T00:00:00Z',
    expires: '2031-01-01T00:00:00Z',
    nameservers: ['ns1.registry.example', 'ns2.registry.example'],
    desk: 'desk@registry.example',
    second: 1,
  },
  referral: {
    registrar: 'Referral Registrar',
    created: '2010-01-01T00:00:00Z',
    expires: '2033-01-01T00:00:00Z',
    nameservers: ['ns1.referral.example'],
    desk: 'desk@referral.example',
    second: 2,
  },
  whois: {
    registrar: 'Directory Registrar',
    created: '2015-01-01T00:00:00Z',
    expires: '2032-01-01T00:00:00Z',
    nameservers: ['ns1.directory.example'],
    desk: 'desk@directory.example',
    second: 4,
  },
} as const;
export const ADDRESS = '192.0.2.10';
export const ADDRESS_V6 = '2001:db8::25';
/** The registry's own contact. Its answer also repeats a contact of the registrar. */
const REGISTRY_OFFICE = 'office@registry.example';
const RESOLVER_NAMESERVER = 'ns1.resolver.example',
  AUTHORITY_ADDRESS = '1.1.1.1';
export const FULL_DNS = {
  a: [ADDRESS],
  mx: [{ priority: 10, exchange: 'mx.subject.example' }],
  spf: [['v=spf1 -all']],
  dmarc: [['v=DMARC1; p=reject']],
} as const;

const REFUSED = 'ECONNREFUSED';
const failure = (code: string) => Object.assign(new Error('No usable answer.'), { code });
const unavailable = async (): Promise<never> => {
  throw failure(REFUSED);
};
const reply = (text: string) => async () => ({ status: 200, ok: true, text });

/** The body that an RDAP server sends. The real client reads and validates it. */
function rdapBody(
  publisher: 'registry' | 'referral',
  { domain = SUBJECT, notice, registrar }: Publication,
  referral?: string,
) {
  const stated = STATED[publisher];
  const card = (property: string, value: string) => ['vcard', [[property, {}, 'text', value]]];
  return JSON.stringify({
    objectClassName: 'domain',
    ...(domain === null ? {} : { ldhName: domain }),
    events: [
      { eventAction: 'registration', eventDate: stated.created },
      { eventAction: 'expiration', eventDate: stated.expires },
    ],
    nameservers: stated.nameservers.map((ldhName) => ({ objectClassName: 'nameserver', ldhName })),
    entities: [
      {
        objectClassName: 'entity',
        roles: ['registrar'],
        vcardArray: card('fn', registrar ?? stated.registrar),
        entities: [
          { objectClassName: 'entity', roles: ['abuse'], vcardArray: card('email', stated.desk) },
        ],
      },
      ...(publisher === 'registry'
        ? [
            {
              objectClassName: 'entity',
              roles: ['abuse'],
              vcardArray: card('email', REGISTRY_OFFICE),
            },
          ]
        : []),
    ],
    ...(notice
      ? {
          notices: [{ title: 'Notice', type: notice, description: ['Some content is not shown.'] }],
        }
      : {}),
    ...(referral
      ? { links: [{ rel: 'related', type: 'application/rdap+json', href: referral }] }
      : {}),
  });
}

/** A client records its own clock. A scenario replaces only that time, and may leave none, which the collector's type rules out. */
const timed = (publisher: Publisher, publication: Publication | null, minute: number) =>
  (publication?.at === undefined
    ? at(minute * 60 + STATED[publisher].second)
    : publication.at) as string;

async function whoisAnswer(domain: string, publication: Publication, minute: number) {
  const { created, expires, nameservers, desk } = STATED.whois,
    { domain: name = SUBJECT, registrar = STATED.whois.registrar } = publication;
  const chain = await buildWhoisChainUncached(domain, {
    whoisQuery: async (server: string) =>
      server === 'whois.iana.org'
        ? 'domain: EXAMPLE\nrefer: whois.registry.example'
        : [
            ...(name === null ? [] : [`Domain Name: ${name}`]),
            `Registrar: ${registrar}`,
            `Creation Date: ${created}`,
            `Registry Expiry Date: ${expires}`,
            ...nameservers.map((host) => `Name Server: ${host}`),
            `Registrar Abuse Contact Email: ${desk}`,
          ].join('\n'),
  });
  return chain.map((hop, index) => ({
    ...hop,
    queriedAt: index ? timed('whois', publication, minute) : at(minute * 60 + 3),
  }));
}

type LookupCollectors = NonNullable<Parameters<typeof runUnifiedLookup>[1]>;
type DnsEvidence = Awaited<ReturnType<typeof collectDnsIntelligence>>;

let collections = 0;
/** Only the transports are replaced. Everything that reads their answers is the application's own code. */
function transports({
  registry = {},
  referral = null,
  whois = {},
  dns = FULL_DNS,
  minute = 0,
  dnsAt = at(minute * 60 + 5),
}: Published) {
  // The registrar client keeps its answers, so every collection has its own registrar address.
  const registrarAddress = `https://rdap-${++collections}.registrar.example/domain/${SUBJECT}`;
  const resolve =
    (answer: Answer = 'ENODATA') =>
    async () => {
      if (typeof answer === 'string') throw failure(answer);
      return answer;
    };
  const none = resolve(),
    delegated = async () => [RESOLVER_NAMESERVER];
  const addresses = resolve(dns.a),
    hostAddresses = resolve([AUTHORITY_ADDRESS]),
    spf = resolve(dns.spf),
    dmarc = resolve(dns.dmarc);
  const resolvers = {
    resolve4: (host: string) => (host === SUBJECT ? addresses() : hostAddresses()),
    resolve6: resolve(dns.aaaa),
    resolveNs: delegated,
    resolveMx: resolve(dns.mx),
    resolveTxt: (name: string) => (name.startsWith('_dmarc.') ? dmarc() : spf()),
    resolveCname: none,
    resolveCaa: none,
    resolveSoa: none,
    resolveHttps: none,
  };
  const queryAuthority = async () => ({
    nameservers: [RESOLVER_NAMESERVER],
    soaPrimary: RESOLVER_NAMESERVER,
    errorCode: null,
    error: null,
  });
  return {
    featurePolicy: { ...networkFeaturePolicy({}), website_probe: false, tls_intelligence: false },
    fetchRdapRecord: async (type, value) => {
      const record = await fetchRdapFromBases(
        type,
        value,
        ['https://rdap.registry.example/'],
        registry
          ? reply(rdapBody('registry', registry, referral ? registrarAddress : undefined))
          : unavailable,
      );
      return record && { ...record, fetchedAt: timed('registry', registry, minute) };
    },
    fetchRegistrarRdapRecord: async (domain, record) => {
      const answer = await fetchRegistrarRdapRecord(domain, record, {
        fetchUpstream: referral ? reply(rdapBody('referral', referral)) : unavailable,
      });
      return answer.fetchedAt
        ? { ...answer, fetchedAt: timed('referral', referral, minute) }
        : answer;
    },
    buildWhoisChain: async (domain) => (whois ? whoisAnswer(domain, whois, minute) : unavailable()),
    collectObservedNetworkContext: () => collectObservedNetworkContext(null),
    checkDomainAvailability: (domain, options) =>
      checkDomainAvailability(domain, {
        ...options,
        resolveNs: delegated,
        collectDnsIntelligence: (host, collection) =>
          collectDnsIntelligence(host, {
            ...collection,
            observedAt: typeof dnsAt === 'string' ? () => dnsAt : dnsAt,
            queryAuthority,
            resolvers,
          }),
      }),
  } satisfies LookupCollectors;
}

/** One collection, as the page, the Bulk client and the command line each receive it from the real producers. */
export async function collect(t: TestContext, published: Published = {}) {
  const finishedAt = at((published.minute ?? 0) * 60 + 9);
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(finishedAt) });
  const answers = transports(published);
  const run: typeof runUnifiedLookup = async (query, options) => {
    const result = await runUnifiedLookup(query, { ...options, ...answers });
    // Another producer could have stored these details, so they are replaced after collection.
    if (published.outcomes) {
      assert.ok('dns' in result.availability);
      // The response passes on the collector's own evidence, but does not declare its type.
      const { diagnostics } = result.availability.dns as DnsEvidence;
      for (const [family, outcome] of Object.entries(published.outcomes)) {
        const query = diagnostics[family];
        assert.ok(typeof query === 'object');
        diagnostics[family] = { ...query, ...outcome };
      }
    }
    if (published.mxRecords) {
      assert.ok('dns' in result.availability);
      (result.availability.dns as DnsEvidence).records.mx = [...published.mxRecords];
    }
    Object.assign(result.availability, published.flags);
    // Only a full response holds the registry's publication.
    if (published.storedRegistry && 'rdap' in result) {
      const { rdap, diagnostics } = result,
        { domain, at: time } = published.storedRegistry;
      assert.ok('parsed' in rdap && rdap.parsed && 'domain' in rdap.parsed);
      if (domain !== undefined) rdap.parsed = { ...rdap.parsed, domain };
      if (time !== undefined) {
        rdap.fetchedAt = diagnostics.rdap.fetchedAt = time;
        delete diagnostics.rdap.timeStatus;
      }
    }
    return result;
  };
  const server = async (url: RequestInfo | URL) => {
    const operation = prepareLookupHttpOperation({
      params: new URL(String(url), 'https://localhost').searchParams,
      method: 'GET',
      featurePolicy: answers.featurePolicy,
    });
    assert.ok(operation.ok);
    return Response.json(
      await operation.run(
        { runUnifiedLookup: run, createLookupHttpResponse },
        new AbortController().signal,
      ),
    );
  };
  const command = async (args: string[], input?: string) => {
    let output = '';
    const code = await runCli(args, {
      runUnifiedLookup: run,
      now: () => finishedAt,
      ...(input === undefined
        ? {}
        : { readArtifactInput: () => input, readExportInput: () => input }),
      stdout: {
        write(value) {
          output += value;
        },
      },
      stderr: { write() {} },
    });
    assert.equal(code, 0, `The ${args[0]} command failed.`);
    return output;
  };
  const page = await requestLookup(`/api/lookup?q=${SUBJECT}`, { fetchImpl: server });
  assert.ok(page.ok, 'The page refused the Lookup response.');
  const compact = await fetchCompactBulkLookup(SUBJECT, 'deep', new AbortController().signal, {
    fetch: server,
  });
  const saved = await command(['lookup', SUBJECT, '--deep', '--json']);
  return {
    page: page.value,
    compact,
    saved,
    portable: await command(['export', '--compact'], saved),
    command,
    finishedAt,
  };
}
type Collected = Awaited<ReturnType<typeof collect>>;

function analyse({ page, finishedAt }: Collected) {
  return buildLookupRouteAnalysis({
    now: finishedAt,
    result: page,
    lookupView: createLookupViewModel(page),
    profile: null,
    task: 'general',
    completedLookupDepth: 'deep',
  });
}

/** Save what the page would save to a Case, through the page's own controller, and read it back from its stored form. */
export async function saveCase(
  collected: Collected,
  stored: string | null = null,
  alter: Row = {},
) {
  const { finishedAt, page } = collected;
  let cases: CaseRecord[] = stored ? normalizeCaseStore(JSON.parse(stored)).cases : [];
  const controller = new LookupCaseController({
    getForDomain: async (domain: string) => cases.filter((record) => record.domain === domain),
    open: async (input: CaseInput) => {
      const opened = openOrCreateCase(cases, input, finishedAt);
      cases = opened.cases;
      return { ...opened, pruned: 0 };
    },
    edit: async (id: string, patch: CaseInput) => {
      const edited = updateCase(cases, id, patch, finishedAt);
      cases = edited.cases;
      return { ...edited, pruned: 0 };
    },
  } as unknown as ConstructorParameters<typeof LookupCaseController>[0]);
  const { caseEvidence, abuseRecipientResolution } = analyse(collected);
  let { record } = await controller.open(SUBJECT, { ...caseEvidence, ...alter }, 'deep');
  assert.ok(record, 'The Case was not saved.');
  const facts = buildLookupCheckpointFacts(page, { collectionDepth: 'deep' });
  for (const { field, category } of facts)
    if (category === 'registration' || category === 'dns')
      ({ record } = await controller.recordCheckpoint(record, facts, [field]));
  for (const recipient of abuseRecipientResolution.recipients)
    ({ record } = await controller.recordRecipient(record, recipient));
  const text = serializeCaseStore(cases);
  return { text, record: normalizeCaseStore(JSON.parse(text)).cases[0]! };
}

export type Field = 'registrar' | 'created' | 'expires' | 'nameservers' | DnsFamily | 'check';
export type Readings = Partial<Record<Field, string>>;
type Row = Readonly<Record<string, unknown>>;
/**
 * What a surface says about a value. Leave a key out only when the surface is not meant to record that detail. A key without
 * a usable value is a loss, which a reading shows as "from no source", "@unstated" or "limit unstated".
 */
type Provenance = Readonly<{ source?: unknown; at?: unknown; state?: unknown }>;

const SOURCES: Readonly<Record<string, string>> = {
  rdap: 'registry',
  whois: 'whois',
  dns: 'resolver',
  'Registry RDAP': 'registry',
  WHOIS: 'whois',
  DNS: 'resolver',
};
const FIELDS: Readonly<Record<string, Field>> = {
  registrar: 'registrar',
  created: 'created',
  expires: 'expires',
  'name-servers': 'nameservers',
  'mail-exchanger': 'mx',
  spf: 'spf',
  dmarc: 'dmarc',
  'registration.registrar': 'registrar',
  'registration.created': 'created',
  'registration.expires': 'expires',
  'registration.nameservers': 'nameservers',
  'dns.a': 'a',
  'dns.aaaa': 'aaaa',
  'dns.mx': 'mx',
  'dns.spf': 'spf',
  'dns.dmarc': 'dmarc',
};
const REGISTRATION_FIELDS: ReadonlySet<string> = new Set([
  'registrar',
  'created',
  'expires',
  'nameservers',
]);
const COMPLETE_STATES: ReadonlySet<unknown> = new Set(['success', 'complete', 'not_found']);
/** Some surfaces state a value's completeness beside the state of its source. */
const stateOf = (state: unknown, complete: unknown) => (complete === false ? 'partial' : state);
const words = (value: unknown) =>
  (Array.isArray(value) ? value : String(value).split(/[\s,·]+/u)).filter(Boolean).sort().join(' ');
const isEmpty = (value: unknown) =>
  value === null ||
  value === undefined ||
  value === '' ||
  value === '—' ||
  (Array.isArray(value) && !value.length);

/** Names the publisher of a value, or says whether a DNS query found a record. The value itself never reaches a failure message. */
function meaning(field: Field, value: unknown, state?: unknown) {
  if (
    field === 'registrar' ||
    field === 'created' ||
    field === 'expires' ||
    field === 'nameservers'
  ) {
    if (isEmpty(value)) return 'none';
    for (const [publisher, stated] of Object.entries(STATED)) {
      // Only a date has more than one form. A longer registrar name is another registrar.
      if (
        field === 'nameservers'
          ? words(value) === words(stated.nameservers)
          : field === 'registrar'
            ? value === stated.registrar
            : String(value)
                .replace('.000Z', 'Z')
                .startsWith(stated[field].slice(0, String(value).length > 10 ? undefined : 10))
      )
        return publisher;
    }
    return field === 'nameservers' && words(value) === RESOLVER_NAMESERVER
      ? 'resolver'
      : 'another value';
  }
  if ((field === 'a' && value === ADDRESS) || (field === 'aaaa' && value === ADDRESS_V6)) return 'found';
  if (value === true || value === 'Observed' || value === 'mx.subject.example')
    return 'found';
  if (
    value === false ||
    (typeof value === 'string' && /^(?:No data|Not observed)/u.test(value)) ||
    (isEmpty(value) && state === 'not_found')
  )
    return 'absent';
  return isEmpty(value) || value === 'Inconclusive' ? 'unknown' : 'another value';
}

/** Writes one reading, such as "whois@4" or "registry from whois@4, limited", with only the details that the surface records. */
export function reading(field: Field, value: unknown, provenance: Provenance): string {
  const { source, at: time, state } = provenance,
    isRegistration = REGISTRATION_FIELDS.has(field),
    meant = meaning(field, value, state);
  const limit =
    !('state' in provenance) || COMPLETE_STATES.has(state)
      ? ''
      : typeof state === 'string'
        ? ', limited'
        : ', limit unstated';
  if (meant === 'none' || meant === 'unknown') return meant;
  // The text of a failed query is neither a record nor an absence.
  if (!isRegistration && meant === 'another value' && limit) return 'unknown';
  const named = source ? (SOURCES[String(source)] ?? 'another source') : 'no source';
  const origin =
    'source' in provenance && named !== (isRegistration ? meant : 'resolver')
      ? ` from ${named}`
      : '';
  const clock = !('at' in provenance)
    ? ''
    : time === null
      ? '@undated'
      : `@${time === undefined ? 'unstated' : (Date.parse(String(time)) - Date.parse(at(0))) / 1000}`;
  return `${meant}${origin}${clock}${limit}`;
}

const readings = (
  facts: readonly (readonly [id: string, value: unknown, provenance: Provenance])[],
): Readings =>
  Object.fromEntries(
    facts.flatMap(([id, value, provenance]) => {
      const field = FIELDS[id];
      return field ? [[field, reading(field, value, provenance)]] : [];
    }),
  );

/** A compact row has flags for mail and no time for any value. */
function compactReadings(row: Row, provenance: (key: string) => Provenance = () => ({})): Readings {
  return Object.fromEntries(
    (
      [
        ['registrar', 'registrarName'],
        ['created', 'createdDate'],
        ['expires', 'expiryDate'],
        ['nameservers', 'nameservers'],
        ['mx', 'hasMx'],
        ['spf', 'hasSpf'],
        ['dmarc', 'hasDmarc'],
      ] as const
    ).map(([field, key]) => [
      field,
      reading(field, row[key], REGISTRATION_FIELDS.has(field) ? provenance(key) : {}),
    ]),
  );
}
/** The publisher that a compact row records for one of its registration values. */
const compactSource = (row: Row, key: string) =>
  (row.registrationFieldSources as Row | undefined)?.[key] ?? row.registrationSource;

/** Bulk states its limits for each source, and for each DNS query that it can qualify until the row is saved. */
function bulkReadings(row: ScanResult, keepsQueryStates: boolean): Readings {
  const stateFor = (source: unknown) =>
    row.sourceCoverage.find((item) => item.source === source)?.state;
  const query = (family: DnsFamily, value: unknown) => [
    family,
    reading(family, value, {
      state: (keepsQueryStates ? row.dnsQueryStates?.[family] : undefined) ?? stateFor('dns'),
    }),
  ];
  return {
    ...compactReadings(row.saved, (key) => {
      const source = compactSource(row.saved, key);
      return { source, state: stateFor(source) };
    }),
    ...Object.fromEntries([
      query('a', row.dns?.records.a[0]),
      query('aaaa', row.dns?.records.aaaa[0]),
      query('mx', row.saved.hasMx),
      query('spf', row.saved.hasSpf),
      query('dmarc', row.saved.hasDmarc),
    ]),
  };
}

/** Read a list back from its stored form. Its one time is that of the check, or of the receipt when nothing dated the check. */
function storedLists(source: WatchlistCollection) {
  const text = serializeWatchlistStore(source);
  return { text, lists: normalizeWatchlistStore(JSON.parse(text)).watchlists };
}
/** These two fixture values occur only in resolver answers. Check the entire stored document, not
 * just the summary columns. A reader can discard a leaked value, and the hosted form precedes local packing. */
export function monitorReadings({
  lists, text, hosted,
}: ReturnType<typeof storedLists> & { hosted?: ReturnType<typeof projectHostedWatchlistEntry> }): Readings {
  const row = lists.Review!.results[0]!;
  const records = JSON.stringify([lists, hosted]);
  const retained = (address: string) => text.includes(address) || records.includes(address);
  return {
    ...compactReadings(row, (key) => ({ source: compactSource(row, key) })),
    ...(retained(ADDRESS) ? { a: 'found' } : {}),
    ...(retained(ADDRESS_V6) ? { aaaa: 'found' } : {}),
    check: checkReading(row.observedAt, row.observedAtBasis),
  };
}
const checkReading = (time: unknown, basis?: unknown) =>
  `${basis ?? 'observed'}@${time ? (Date.parse(String(time)) - Date.parse(at(0))) / 1000 : 'unstated'}`;

export function bulkRow({ compact }: Collected): ScanResult {
  return normalizeBulkScanResult(compact, {
    targetDomain: SUBJECT,
    mode: 'deep',
    profile: null,
    candidate: null,
  });
}

/** Save a Lookup to Monitor, as the page does for one domain. */
export function monitorLookup(
  collected: Collected,
  lists: WatchlistCollection = {},
  alter: Row = {},
) {
  const { watchlistEvidence, lookupObservedAt } = analyse(collected);
  const record = buildLookupWatchlistRecord(SUBJECT, watchlistEvidence, 'deep');
  assert.ok(record && lookupObservedAt, 'Monitor refused the Lookup.');
  const { entry, changes } = appendWatchlistScan(
    lists.Review ?? null,
    [{ ...record, ...alter, observedAt: lookupObservedAt }],
    { mode: 'deep', checkedAt: lookupObservedAt },
  );
  return { ...storedLists({ ...lists, Review: entry }), changes };
}

export function monitorBulk(row: ScanResult, lists: WatchlistCollection = {}) {
  const { watchlists, changes } = applyReviewedWatchlistUpdate(
    lists,
    planWatchlistUpdate(lists, 'Review', [bulkMonitorRecord(row)], 'deep', 'merge'),
  );
  return { ...storedLists(watchlists), changes };
}

/** The compact answer that a scheduled Deep check stores in its hosted list. The worker dates it from its own Lookup. */
export function monitorScheduled(
  { compact, finishedAt }: Collected,
  lists: WatchlistCollection = {},
  { domain = SUBJECT, mode = 'deep' }: Readonly<{ domain?: string; mode?: 'fast' | 'deep' }> = {},
) {
  const row = scheduledLookupResult({ domain }, { ...compact, observedAt: finishedAt }, mode);
  const { entry, changes } = appendWatchlistScan(lists.Review ?? null, [row], {
    mode,
    checkedAt: finishedAt,
  });
  const hosted = projectHostedWatchlistEntry(entry);
  assert.ok(hosted, 'The hosted list refused the check.');
  return { ...storedLists({ Review: normalizeWatchlistEntry(hosted) }), hosted, changes };
}

/** Save a Bulk row in a session, and read it back from the stored form. */
async function savedBulkRow(row: ScanResult, finishedAt: string): Promise<ScanResult> {
  const text = serializeBulkSessionStore({
    schema: BULK_SESSION_SCHEMA,
    version: BULK_SESSION_SCHEMA_VERSION,
    sessions: [
      {
        id: 'session-review',
        name: 'Review',
        mode: 'deep',
        state: 'complete',
        domains: [SUBJECT],
        results: [toBulkSessionResult(row)],
        profileContext: row.saved.profileContext,
        inputDigest: await bulkSessionInputDigest([SUBJECT], 'deep'),
        startedAt: finishedAt,
        updatedAt: finishedAt,
        completedAt: finishedAt,
      },
    ],
  });
  const result = normalizeBulkSessionStore(JSON.parse(text)).sessions[0]?.results[0];
  assert.ok(result, 'The Bulk session was not saved.');
  return fromBulkSessionResult(result);
}

/** The facts that a Case recheck can take from one retained original. */
export async function recheckFacts(text: string) {
  const bytes = new TextEncoder().encode(text);
  const read = await readRetainedRecheckFacts(new Blob([bytes]), {
    byteLength: bytes.byteLength,
    digestSha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
  });
  assert.ok(read.state === 'facts', 'The retained original was not read.');
  return read;
}

const checkpointReadings = (
  facts: readonly Readonly<{
    field?: string | null;
    value: string | null;
    source: string;
    observedAt: string | null;
    completeness: string;
  }>[],
): Readings =>
  readings(
    facts.map(({ field, value, source, observedAt, completeness }) => [
      field ?? '',
      value,
      { source, at: observedAt, state: completeness },
    ]),
  );

/** What every consumer shows for one collection. Each entry goes through that consumer's own writer and reader. */
export async function consumerReadings(collected: Collected) {
  const { page, saved, portable, command, finishedAt } = collected;
  const { record } = await saveCase(collected);
  const snapshot = record.evidenceHistory[0];
  const bulk = bulkRow(collected);
  const brief = JSON.parse(await command(['brief', '--json'], saved)) as {
    facts: {
      id: string;
      value: string | null;
      source: { id: string; state: string; observedAt: string | null };
    }[];
  };
  const verified = JSON.parse(
    await command(['verify-artifact', '--json', '--strict-exit'], portable),
  ) as Row;
  assert.equal(verified.state, 'structure_valid', 'The export did not verify.');
  const replay = await parseLookupEvidenceReplay(portable, { includePublishedNameservers: true });
  const clocks = new Map(replay.sources.map((source) => [source.id, source.observedAt]));
  return {
    'Lookup page': readings(
      buildLookupKeyFacts(page).map(({ id, value, source, observedAt, complete, sourceState }) => [
        id,
        value,
        { source, at: observedAt, state: stateOf(sourceState, complete) },
      ]),
    ),
    'Case snapshot': {
      ...compactReadings({ ...snapshot, registrarName: snapshot?.registrar }),
      check: checkReading(snapshot?.capturedAt),
    },
    'Case checkpoints': checkpointReadings(record.evidencePins),
    'Case recheck from a saved Lookup': checkpointReadings((await recheckFacts(saved)).facts),
    'Case recheck from an export': checkpointReadings((await recheckFacts(portable)).facts),
    'Bulk row': bulkReadings(bulk, true),
    'saved Bulk session': bulkReadings(await savedBulkRow(bulk, finishedAt), false),
    'Monitor from Lookup': monitorReadings(monitorLookup(collected)),
    'Monitor from Bulk': monitorReadings(monitorBulk(bulk)),
    'scheduled Monitor check': monitorReadings(monitorScheduled(collected)),
    'command-line brief': readings(
      brief.facts.map(({ id, value, source }) => [
        id,
        value,
        { source: source.id, at: source.observedAt, state: source.state },
      ]),
    ),
    'export replay': readings(
      replay.facts.map(({ id, value, sourceId, sourceState, sourceComplete }) => [
        id,
        value,
        { source: sourceId, at: clocks.get(sourceId), state: stateOf(sourceState, sourceComplete) },
      ]),
    ),
  } satisfies Record<string, Readings>;
}
export type Consumer = keyof Awaited<ReturnType<typeof consumerReadings>>;
