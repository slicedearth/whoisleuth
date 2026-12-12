// Bounded DNS evidence for investigative deep scans. This collector keeps
// resolver-reported negative answers distinct from failures, preserves only record
// types that aid domain triage, and never treats shared infrastructure as proof
// of common ownership or maliciousness.

import { promises as dns } from 'node:dns';
import * as net from 'node:net';

import { classifyMxRecords } from './dns-mx.mts';
import { normalizeResolverMxRecord } from '../packages/evidence/domain-control-runtime.mts';
import {
  collectDnsDelegationHealth,
  skippedDnsDelegationHealth,
  type AuthorityQuery,
} from './dns-delegation-health.mts';
import { createObservation } from '../packages/evidence/observation.mts';
import {
  MAX_LOOKUP_DNS_RECORDS_PER_TYPE,
  MAX_LOOKUP_REVERSE_DNS_PTR_RECORDS,
} from './lookup-network-evidence-bounds.mts';
import { isPrivateAddress } from './safe-fetch.mts';
import { resolveServiceBindingRecords } from './service-binding-dns.mts';
import { canonicalRegistrableDomain } from '../packages/analysis/registrable-domain.mts';
import { DNS_QUERY_OUTCOMES, dnsQueryFailureOutcome, type DnsQueryOutcome } from '../packages/evidence/dns-query-outcome.mts';

type MxRecord = { priority: number; exchange: string };
type CaaRecord = { critical: number; tag: string; value: string };
type SoaRecord = {
  nsname: string;
  hostmaster: string;
  serial: number;
  refresh: number;
  retry: number;
  expire: number;
  minttl: number;
};
type NormalizedRecords<T> = { records: T[]; truncated: boolean; discarded: number };
type DnsQueryResult<T> = NormalizedRecords<T> & { status: 'success' | 'not_found' | 'error'; error: string | null; detail: DnsQueryOutcome };
type DnsResolver = (value: string) => Promise<unknown>;
type DnsIntelligenceOptions = {
  signal?: AbortSignal;
  resolvers?: Record<string, DnsResolver>;
  includeExtendedContext?: boolean;
  includeInheritedCaa?: boolean;
  timeoutMs?: number;
  now?: () => number;
  observedAt?: () => string;
  registryEvidence?: unknown;
  registrationDomain?: string;
  queryAuthority?: AuthorityQuery;
};
type ReverseDnsIntelligenceOptions = {
  resolver?: DnsResolver;
  isEligibleAddress?: (value: string) => boolean;
  timeoutMs?: number;
  now?: () => number;
  observedAt?: () => string;
};
type ServiceBindingRecord = {
  type: 'HTTPS';
  owner: string;
  ttl: number;
  priority: number;
  mode: 'alias' | 'service';
  target: string | null;
  targetIsOwner: boolean;
  serviceUnavailable: boolean;
  compatible: boolean;
  parametersIgnored: boolean;
  parameters: {
    mandatory: number[];
    alpn: string[];
    noDefaultAlpn: boolean;
    port: number | null;
    ipv4hint: string[];
    ipv6hint: string[];
    opaque: Array<{ key: number; name: string | null; length: number }>;
    unknownKeys: number[];
    unsupportedMandatoryKeys: number[];
  };
};

const DNS_TIMEOUT_MS = 5000;
const MAX_RECORDS_PER_TYPE = MAX_LOOKUP_DNS_RECORDS_PER_TYPE;
const MAX_PTR_RECORDS = MAX_LOOKUP_REVERSE_DNS_PTR_RECORDS;
const MAX_HOSTNAME_LENGTH = 253;
const MAX_POLICY_LENGTH = 1024;
const MAX_ERROR_LENGTH = 180;
const MAX_DNS_UINT32 = 0xffff_ffff;
const MAX_SERVICE_PARAMETER_KEYS = 24;
const MAX_SERVICE_ALPN_IDS = 16;
const MAX_SERVICE_ADDRESS_HINTS = 8;
const MAX_CAA_TREE_QUERIES = 8;
const DNS_CONTROL_CHARACTER_RE = /[\u0000-\u001f\u007f]/u;

function skippedDnsIntelligence(
  detail = 'DNS intelligence is disabled by deployment policy.',
  {
    includeExtendedContext = false,
    includeInheritedCaa = false,
  }: {
    includeExtendedContext?: boolean;
    includeInheritedCaa?: boolean;
  } = {},
) {
  const skipped = { status: 'skipped', error: null, truncated: false, discarded: 0 };
  const recordTypes = ['a', 'aaaa', 'cname', 'ns', 'mx', 'spf', 'dmarc', 'caa'];
  if (includeExtendedContext) recordTypes.push('soa', 'https');
  const diagnostics = Object.fromEntries(recordTypes
    .map((name) => [name, { ...skipped }]));
  return {
    ...createObservation({
      status: 'skipped',
      scanMode: 'deep',
      source: 'dns',
      complete: false,
      limitations: [detail],
      diagnostics,
    }),
    records: {
      a: [], aaaa: [], cname: [], ns: [], mx: [], spf: [], dmarc: [], caa: [],
      ...(includeExtendedContext ? { soa: [], https: [] } : {}),
    },
    ...(includeInheritedCaa ? {
      caaPolicy: {
        ...createObservation({
          status: 'skipped',
          scanMode: 'deep',
          source: 'dns',
          complete: false,
          limitations: [detail],
          diagnostics: {
            tree: { status: 'skipped', count: 0, truncated: false },
          },
        }),
        policyVersion: 1,
        queryLimit: MAX_CAA_TREE_QUERIES,
        queriedOwners: [],
        effectiveOwner: null,
        inherited: null,
        records: [],
      },
    } : {}),
    hasMx: null,
    hasNullMx: null,
    mxHosts: [],
    hasSpf: null,
    hasDmarc: null,
    delegation: includeExtendedContext
      ? skippedDnsDelegationHealth(detail)
      : null,
  };
}

function skippedReverseDnsIntelligence(detail = 'Reverse DNS intelligence is disabled by deployment policy.') {
  return {
    ...createObservation({
      status: 'skipped',
      scanMode: 'deep',
      source: 'reverse_dns',
      complete: false,
      limitations: [detail],
      diagnostics: {
        ptr: { status: 'skipped', error: null, truncated: false, discarded: 0 },
      },
    }),
    records: { ptr: [] },
  };
}

function failedReverseDnsIntelligence(error: unknown) {
  const detail = boundedError(error);
  return {
    ...createObservation({
      status: 'error',
      scanMode: 'deep',
      source: 'reverse_dns',
      complete: false,
      limitations: [
        'Reverse DNS collection failed. Resolver failure is not evidence that no PTR record exists.',
      ],
      diagnostics: {
        ptr: { status: 'error', error: detail, truncated: false, discarded: 0 },
      },
    }),
    records: { ptr: [] },
  };
}

function boundedError(error: unknown): string {
  return String(error instanceof Error ? error.message : error || 'DNS query failed').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, MAX_ERROR_LENGTH);
}

function normalizeHostname(value: unknown): string | null {
  const hostname = String(value || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!hostname || hostname.length > MAX_HOSTNAME_LENGTH || /[\u0000-\u0020\u007f]/.test(hostname)) return null;
  if (!hostname.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) return null;
  return hostname;
}

function boundedUnique(values: string[], limit = MAX_RECORDS_PER_TYPE): { records: string[]; truncated: boolean } {
  const unique = [...new Set(values)].sort();
  return { records: unique.slice(0, limit), truncated: unique.length > limit };
}

function normalizeAddresses(records: unknown, family: number): NormalizedRecords<string> {
  const values: string[] = [];
  let discarded = Array.isArray(records) ? 0 : 1;
  for (const record of Array.isArray(records) ? records : []) {
    const value = typeof record === 'string' ? record : record && typeof record === 'object' ? (record as Record<string, unknown>).address : null;
    if (typeof value !== 'string' || net.isIP(value) !== family) discarded += 1;
    else values.push(value.toLowerCase());
  }
  return { ...boundedUnique(values), discarded };
}

function normalizeHostnames(records: unknown): NormalizedRecords<string> {
  const values: string[] = [];
  let discarded = Array.isArray(records) ? 0 : 1;
  for (const record of Array.isArray(records) ? records : []) {
    const value = normalizeHostname(record);
    if (value) values.push(value);
    else discarded += 1;
  }
  return { ...boundedUnique(values), discarded };
}

function normalizeMx(records: unknown): NormalizedRecords<MxRecord> {
  const byKey = new Map<string, MxRecord>();
  let discarded = Array.isArray(records) ? 0 : 1;
  for (const record of Array.isArray(records) ? records : []) {
    const value = normalizeResolverMxRecord(record);
    if (!value) { discarded += 1; continue; }
    const { priority } = value;
    const exchange = value.exchange === '.' ? '' : value.exchange;
    byKey.set(`${priority}:${exchange}`, { priority, exchange });
  }
  const values = [...byKey.values()].sort((a, b) => a.priority - b.priority || a.exchange.localeCompare(b.exchange));
  return { records: values.slice(0, MAX_RECORDS_PER_TYPE), truncated: values.length > MAX_RECORDS_PER_TYPE, discarded };
}

function normalizeTxtPolicies(records: unknown, prefix: string): NormalizedRecords<string> {
  const values: string[] = [];
  let discarded = Array.isArray(records) ? 0 : 1;
  for (const chunks of Array.isArray(records) ? records : []) {
    if (!Array.isArray(chunks) || chunks.some((chunk) => typeof chunk !== 'string')) { discarded += 1; continue; }
    const value = chunks.join('').trim();
    if (!value.toLowerCase().startsWith(prefix) || !value || value.length > MAX_POLICY_LENGTH || /[\u0000-\u001f\u007f]/.test(value)) {
      if (value.toLowerCase().startsWith(prefix)) discarded += 1;
      continue;
    }
    values.push(value);
  }
  return { ...boundedUnique(values), discarded };
}

function normalizeCaa(records: unknown): NormalizedRecords<CaaRecord> {
  const byKey = new Map<string, CaaRecord>();
  let discarded = Array.isArray(records) ? 0 : 1;
  for (const record of Array.isArray(records) ? records : []) {
    const entry = record && typeof record === 'object' ? record as Record<string, unknown> : {};
    const critical = Number(entry.critical);
    const nodeTags = ['issue', 'issuewild', 'iodef'].filter((tag) => Object.hasOwn(entry, tag));
    const hasPair = Object.hasOwn(entry, 'tag') || Object.hasOwn(entry, 'value');
    const tag = hasPair
      ? String(entry.tag || '').trim().toLowerCase()
      : nodeTags.length === 1 ? nodeTags[0]! : '';
    const rawValue = hasPair ? entry.value : tag ? entry[tag] : undefined;
    const value = typeof rawValue === 'string' ? rawValue.trim() : '';
    if (!Number.isInteger(critical) || critical < 0 || critical > 255 || !/^[a-z0-9-]{1,15}$/.test(tag) || !value || value.length > MAX_POLICY_LENGTH || /[\u0000-\u001f\u007f]/.test(value)) {
      discarded += 1;
      continue;
    }
    byKey.set(`${critical}:${tag}:${value}`, { critical, tag, value });
  }
  const values = [...byKey.values()].sort((a, b) => a.tag.localeCompare(b.tag) || a.value.localeCompare(b.value) || a.critical - b.critical);
  return { records: values.slice(0, MAX_RECORDS_PER_TYPE), truncated: values.length > MAX_RECORDS_PER_TYPE, discarded };
}

function dnsUint32(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_DNS_UINT32
    ? value
    : null;
}

function normalizeSoa(record: unknown): NormalizedRecords<SoaRecord> {
  const entry = record && typeof record === 'object' && !Array.isArray(record)
    ? record as Record<string, unknown>
    : {};
  const nsname = normalizeHostname(entry.nsname);
  const hostmaster = normalizeHostname(entry.hostmaster);
  const serial = dnsUint32(entry.serial);
  const refresh = dnsUint32(entry.refresh);
  const retry = dnsUint32(entry.retry);
  const expire = dnsUint32(entry.expire);
  const minttl = dnsUint32(entry.minttl);
  if (!nsname || [serial, refresh, retry, expire, minttl].some((value) => value === null)) {
    return { records: [], truncated: false, discarded: 1 };
  }
  return {
    records: [{
      nsname,
      hostmaster: hostmaster ?? '',
      serial: serial as number,
      refresh: refresh as number,
      retry: retry as number,
      expire: expire as number,
      minttl: minttl as number,
    }],
    truncated: false,
    // The SOA mailbox has different syntax from a host. Do not retain an unsupported mailbox
    // value or discard the separately readable primary, serial and timers.
    discarded: hostmaster ? 0 : 1,
  };
}

function boundedUint16List(value: unknown, limit: number): number[] | null {
  if (!Array.isArray(value)) return null;
  const values: number[] = [];
  for (const item of value.slice(0, limit)) {
    const number = Number(item);
    if (!Number.isInteger(number) || number < 0 || number > 0xffff) return null;
    values.push(number);
  }
  return values;
}

function boundedAlpnList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const values: string[] = [];
  for (const item of value.slice(0, MAX_SERVICE_ALPN_IDS)) {
    if (
      typeof item !== 'string'
      || !item
      || item.length > 132
      || DNS_CONTROL_CHARACTER_RE.test(item)
      || !/^(?:hex:[0-9a-f]+|[\x21-\x7e]+)$/u.test(item)
    ) return null;
    values.push(item);
  }
  return values;
}

function boundedAddressHints(value: unknown, family: 4 | 6): string[] | null {
  if (!Array.isArray(value)) return null;
  const values: string[] = [];
  for (const item of value.slice(0, MAX_SERVICE_ADDRESS_HINTS)) {
    if (typeof item !== 'string' || net.isIP(item) !== family) return null;
    values.push(item.toLowerCase());
  }
  return values;
}

function normalizeServiceBindings(value: unknown): NormalizedRecords<ServiceBindingRecord> {
  const envelope = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
  const input = Array.isArray(value)
    ? value
    : Array.isArray(envelope?.records)
      ? envelope.records
      : [];
  const records: ServiceBindingRecord[] = [];
  let discarded = 0;
  let truncated = envelope?.truncated === true || input.length > MAX_RECORDS_PER_TYPE;

  for (const candidate of input.slice(0, MAX_RECORDS_PER_TYPE)) {
    const record = candidate && typeof candidate === 'object' && !Array.isArray(candidate)
      ? candidate as Record<string, unknown>
      : {};
    const parameters = record.parameters && typeof record.parameters === 'object' && !Array.isArray(record.parameters)
      ? record.parameters as Record<string, unknown>
      : {};
    const owner = normalizeHostname(record.owner);
    const target = record.target === null ? null : normalizeHostname(record.target);
    const ttl = dnsUint32(record.ttl);
    const priority = Number(record.priority);
    const mode = record.mode;
    const mandatory = boundedUint16List(parameters.mandatory, MAX_SERVICE_PARAMETER_KEYS);
    const alpn = boundedAlpnList(parameters.alpn);
    const ipv4hint = boundedAddressHints(parameters.ipv4hint, 4);
    const ipv6hint = boundedAddressHints(parameters.ipv6hint, 6);
    const unknownKeys = boundedUint16List(parameters.unknownKeys, MAX_SERVICE_PARAMETER_KEYS);
    const unsupportedMandatoryKeys = boundedUint16List(
      parameters.unsupportedMandatoryKeys,
      MAX_SERVICE_PARAMETER_KEYS,
    );
    const port = parameters.port === null ? null : Number(parameters.port);
    const opaqueInput = Array.isArray(parameters.opaque) ? parameters.opaque : [];
    const opaque: Array<{ key: number; name: string | null; length: number }> = [];
    let invalidOpaque = opaqueInput.length > MAX_SERVICE_PARAMETER_KEYS;
    for (const item of opaqueInput.slice(0, MAX_SERVICE_PARAMETER_KEYS)) {
      const entry = item && typeof item === 'object' && !Array.isArray(item)
        ? item as Record<string, unknown>
        : {};
      const key = Number(entry.key);
      const length = Number(entry.length);
      const name = entry.name === null ? null : String(entry.name || '');
      if (
        !Number.isInteger(key) || key < 0 || key > 0xffff
        || !Number.isInteger(length) || length < 0 || length > 0xffff
        || (name !== null && !/^[a-z0-9-]{1,63}$/u.test(name))
      ) {
        invalidOpaque = true;
        break;
      }
      opaque.push({ key, name, length });
    }

    if (
      record.type !== 'HTTPS'
      || !owner
      || (record.serviceUnavailable !== true && !target)
      || ttl === null
      || !Number.isInteger(priority) || priority < 0 || priority > 0xffff
      || (mode !== 'alias' && mode !== 'service')
      || mode !== (priority === 0 ? 'alias' : 'service')
      || typeof record.targetIsOwner !== 'boolean'
      || typeof record.serviceUnavailable !== 'boolean'
      || typeof record.compatible !== 'boolean'
      || typeof record.parametersIgnored !== 'boolean'
      || !mandatory || !alpn || !ipv4hint || !ipv6hint || !unknownKeys || !unsupportedMandatoryKeys
      || invalidOpaque
      || typeof parameters.noDefaultAlpn !== 'boolean'
      || (port !== null && (!Number.isInteger(port) || port < 0 || port > 0xffff))
    ) {
      discarded += 1;
      continue;
    }

    records.push({
      type: 'HTTPS',
      owner,
      ttl,
      priority,
      mode,
      target,
      targetIsOwner: record.targetIsOwner,
      serviceUnavailable: record.serviceUnavailable,
      compatible: record.compatible,
      parametersIgnored: record.parametersIgnored,
      parameters: {
        mandatory,
        alpn,
        noDefaultAlpn: parameters.noDefaultAlpn,
        port,
        ipv4hint,
        ipv6hint,
        opaque,
        unknownKeys,
        unsupportedMandatoryKeys,
      },
    });
  }

  const unique = new Map(records.map((record) => [JSON.stringify(record), record]));
  return {
    records: [...unique.values()].sort((left, right) => (
      left.priority - right.priority
      || left.owner.localeCompare(right.owner)
      || String(left.target).localeCompare(String(right.target))
      || left.ttl - right.ttl
    )),
    truncated,
    discarded,
  };
}

function normalizePtr(records: unknown): NormalizedRecords<string> {
  const normalized = normalizeHostnames(records);
  return {
    records: normalized.records.slice(0, MAX_PTR_RECORDS),
    truncated: normalized.truncated || normalized.records.length > MAX_PTR_RECORDS,
    discarded: normalized.discarded,
  };
}

function withTimeout<T>(factory: () => Promise<T> | T, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error('DNS query timed out'), { code: 'ETIMEOUT' })), timeoutMs);
    Promise.resolve().then(factory).then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); }
    );
  });
}

async function query<T>(factory: () => Promise<unknown>, normalize: (value: unknown) => NormalizedRecords<T>, timeoutMs: number): Promise<DnsQueryResult<T>> {
  try {
    const normalized = normalize(await withTimeout(factory, timeoutMs));
    const unusable = !normalized.records.length && (normalized.truncated || normalized.discarded > 0);
    return {
      status: unusable ? 'error' : normalized.records.length ? 'success' : 'not_found',
      detail: unusable ? 'invalid_response' : normalized.records.length ? 'records' : 'empty_answer',
      records: normalized.records,
      error: unusable ? 'The returned record family could not be retained completely; absence is unknown.' : null,
      truncated: normalized.truncated,
      discarded: normalized.discarded || 0,
    };
  } catch (error) {
    const detail = dnsQueryFailureOutcome(error && typeof error === 'object' ? (error as NodeJS.ErrnoException).code : undefined);
    const missing = DNS_QUERY_OUTCOMES[detail].status === 'not_found';
    return { status: missing ? 'not_found' : 'error', detail, records: [], error: missing ? null : boundedError(error), truncated: false, discarded: 0 };
  }
}

function completeQuery(result: DnsQueryResult<unknown>): boolean {
  return result.status !== 'error' && !result.truncated && result.discarded === 0;
}

function observedPresence(result: DnsQueryResult<unknown>): boolean | null {
  return result.records.length > 0 ? true : completeQuery(result) ? false : null;
}

type CaaPolicyQuery = {
  owner: string;
  status: DnsQueryResult<CaaRecord>['status'];
  error: string | null;
  truncated: boolean;
  discarded: number;
};

type EffectiveCaaOptions = {
  signal?: AbortSignal;
  resolver?: DnsResolver;
  directResult?: DnsQueryResult<CaaRecord>;
  timeoutMs?: number;
  now?: () => number;
  observedAt?: () => string;
  queryLimit?: number;
};

async function collectEffectiveCaaPolicy(domain: string, options: EffectiveCaaOptions = {}) {
  options.signal?.throwIfAborted();
  const normalizedDomain = normalizeHostname(domain);
  const queryLimit = Math.max(
    1,
    Math.min(MAX_CAA_TREE_QUERIES, Math.floor(options.queryLimit || MAX_CAA_TREE_QUERIES)),
  );
  const now = options.now || Date.now;
  const started = now();
  const limitations = [
    'The effective CAA policy is the first non-empty RRset found from the exact hostname toward, but not including, the DNS root, following RFC 8659.',
    'The deployment resolver handles CNAME or DNAME alias processing. WHOISleuth does not independently follow aliases during the parent-tree walk.',
    `The tree walk is capped at ${queryLimit} owner names. Resolver failure is not treated as an empty RRset and stops the walk.`,
  ];
  if (!normalizedDomain) {
    return {
      ...createObservation({
        status: 'error',
        observedAt: (options.observedAt || (() => new Date().toISOString()))(),
        scanMode: 'deep',
        source: 'dns',
        durationMs: Math.max(0, now() - started),
        complete: false,
        limitations,
        diagnostics: {
          tree: { status: 'error', detail: 'The CAA owner name was invalid.', count: 0, truncated: false },
        },
      }),
      policyVersion: 1,
      queryLimit,
      queriedOwners: [] as CaaPolicyQuery[],
      effectiveOwner: null,
      inherited: null,
      records: [] as CaaRecord[],
    };
  }

  const labels = normalizedDomain.split('.');
  const allOwners = labels.map((_, index) => labels.slice(index).join('.'));
  const owners = allOwners.slice(0, queryLimit);
  const limitReached = allOwners.length > owners.length;
  const resolver = options.resolver || dns.resolveCaa;
  const timeoutMs = options.timeoutMs || DNS_TIMEOUT_MS;
  const queries: CaaPolicyQuery[] = [];

  for (const [index, owner] of owners.entries()) {
    options.signal?.throwIfAborted();
    const result = index === 0 && options.directResult
      ? options.directResult
      : await query(() => resolver(owner), normalizeCaa, timeoutMs);
    options.signal?.throwIfAborted();
    queries.push({
      owner,
      status: result.status,
      error: result.error,
      truncated: result.truncated,
      discarded: result.discarded,
    });
    if (result.status === 'error' && !result.truncated && result.discarded === 0) {
      return {
        ...createObservation({
          status: index === 0 ? 'error' : 'partial',
          observedAt: (options.observedAt || (() => new Date().toISOString()))(),
          scanMode: 'deep',
          source: 'dns',
          durationMs: Math.max(0, now() - started),
          complete: false,
          limitations,
          diagnostics: {
            tree: {
              status: index === 0 ? 'error' : 'partial',
              error: result.error,
              count: queries.length,
              truncated: false,
            },
          },
        }),
        policyVersion: 1,
        queryLimit,
        queriedOwners: queries,
        effectiveOwner: null,
        inherited: null,
        records: [] as CaaRecord[],
      };
    }
    if (result.records.length > 0) {
      const incomplete = result.truncated || result.discarded > 0;
      return {
        ...createObservation({
          status: incomplete ? 'partial' : 'success',
          observedAt: (options.observedAt || (() => new Date().toISOString()))(),
          scanMode: 'deep',
          source: 'dns',
          durationMs: Math.max(0, now() - started),
          complete: !incomplete,
          truncated: result.truncated,
          limitations,
          diagnostics: {
            tree: {
              status: incomplete ? 'partial' : 'success',
              detail: owner,
              count: queries.length,
              truncated: result.truncated,
              discarded: result.discarded,
            },
          },
        }),
        policyVersion: 1,
        queryLimit,
        queriedOwners: queries,
        effectiveOwner: owner,
        inherited: owner !== normalizedDomain,
        records: result.records,
      };
    }
    if (result.truncated || result.discarded > 0) {
      return {
        ...createObservation({
          status: 'partial',
          observedAt: (options.observedAt || (() => new Date().toISOString()))(),
          scanMode: 'deep',
          source: 'dns',
          durationMs: Math.max(0, now() - started),
          complete: false,
          truncated: result.truncated,
          limitations,
          diagnostics: {
            tree: {
              status: 'partial',
              detail: `The CAA answer at ${owner} contained discarded or truncated records, so parent inheritance was not evaluated.`,
              count: queries.length,
              truncated: result.truncated,
              discarded: result.discarded,
            },
          },
        }),
        policyVersion: 1,
        queryLimit,
        queriedOwners: queries,
        effectiveOwner: null,
        inherited: null,
        records: [] as CaaRecord[],
      };
    }
  }

  return {
    ...createObservation({
      status: limitReached ? 'partial' : 'not_found',
      observedAt: (options.observedAt || (() => new Date().toISOString()))(),
      scanMode: 'deep',
      source: 'dns',
      durationMs: Math.max(0, now() - started),
      complete: !limitReached,
      truncated: limitReached,
      limitations,
      diagnostics: {
        tree: {
          status: limitReached ? 'partial' : 'not_found',
          detail: limitReached
            ? 'The owner-name query cap was reached before the DNS root.'
            : 'No applicable CAA RRset was observed.',
          count: queries.length,
          truncated: limitReached,
        },
      },
    }),
    policyVersion: 1,
    queryLimit,
    queriedOwners: queries,
    effectiveOwner: null,
    inherited: null,
    records: [] as CaaRecord[],
  };
}

async function collectDnsIntelligence(domain: string, options: DnsIntelligenceOptions = {}) {
  options.signal?.throwIfAborted();
  const registrationDomain = options.registrationDomain ?? domain;
  if (options.registrationDomain !== undefined && canonicalRegistrableDomain(domain) !== registrationDomain) {
    throw new TypeError('DNS registration context must match the hostname being observed.');
  }
  const resolvers = options.resolvers || {};
  const includeExtendedContext = options.includeExtendedContext === true;
  const includeInheritedCaa = options.includeInheritedCaa === true;
  const timeoutMs = options.timeoutMs || DNS_TIMEOUT_MS;
  const now = options.now || Date.now;
  const started = now();
  const invoke = (name: string, fallback: DnsResolver, value = domain) => () => {
    options.signal?.throwIfAborted();
    return (resolvers[name] || fallback)(value);
  };
  const aPromise = query(invoke('resolve4', dns.resolve4), (records) => normalizeAddresses(records, 4), timeoutMs);
  const aaaaPromise = query(invoke('resolve6', dns.resolve6), (records) => normalizeAddresses(records, 6), timeoutMs);
  const cnamePromise = query(invoke('resolveCname', dns.resolveCname), normalizeHostnames, timeoutMs);
  const nsPromise = query(invoke('resolveNs', dns.resolveNs), normalizeHostnames, timeoutMs);
  const mxPromise = query(invoke('resolveMx', dns.resolveMx), normalizeMx, timeoutMs);
  const spfPromise = query(invoke('resolveTxt', dns.resolveTxt), (records) => normalizeTxtPolicies(records, 'v=spf1'), timeoutMs);
  const dmarcPromise = query(invoke('resolveTxt', dns.resolveTxt, `_dmarc.${domain}`), (records) => normalizeTxtPolicies(records, 'v=dmarc1'), timeoutMs);
  const caaPromise = query(invoke('resolveCaa', dns.resolveCaa), normalizeCaa, timeoutMs);
  const caaPolicyPromise = includeInheritedCaa
    ? caaPromise.then((directResult) => collectEffectiveCaaPolicy(domain, {
        resolver: resolvers.resolveCaa || dns.resolveCaa,
        directResult,
        timeoutMs,
        now,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.observedAt ? { observedAt: options.observedAt } : {}),
      }))
    : Promise.resolve(null);
  const soaPromise = includeExtendedContext
    ? query(invoke('resolveSoa', dns.resolveSoa), normalizeSoa, timeoutMs)
    : Promise.resolve(null);
  const httpsPromise = includeExtendedContext
    ? query(
        invoke(
          'resolveHttps',
          (value) => resolveServiceBindingRecords(value, 'HTTPS', { timeoutMs, ...(options.signal ? { signal: options.signal } : {}) }),
        ),
        normalizeServiceBindings,
        timeoutMs,
      )
    : Promise.resolve(null);
  const registrationNsPromise = includeExtendedContext && registrationDomain !== domain
    ? query(invoke('resolveNs', dns.resolveNs, registrationDomain), normalizeHostnames, timeoutMs)
    : nsPromise;
  const delegationPromise = includeExtendedContext
    ? registrationNsPromise.then((parentNameservers) => collectDnsDelegationHealth(registrationDomain, parentNameservers, {
        registryEvidence: options.registryEvidence,
        resolve4: (resolvers.resolve4 || dns.resolve4) as (hostname: string) => Promise<unknown>,
        resolve6: (resolvers.resolve6 || dns.resolve6) as (hostname: string) => Promise<unknown>,
        ...(options.queryAuthority ? { queryAuthority: options.queryAuthority } : {}),
        timeoutMs,
        now,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.observedAt ? { observedAt: options.observedAt } : {}),
      }))
    : Promise.resolve(null);
  const pending = [
    aPromise,
    aaaaPromise,
    cnamePromise,
    nsPromise,
    mxPromise,
    spfPromise,
    dmarcPromise,
    caaPromise,
    caaPolicyPromise,
    soaPromise,
    httpsPromise,
    delegationPromise,
  ] as const;
  // A rejected continuation must not release the lookup while sibling queries
  // are still running. Their existing bounded resolver deadlines remain active.
  const [a, aaaa, cname, ns, mx, spf, dmarc, caa, caaPolicy, soa, https, delegation] = await Promise.all(pending)
    .finally(() => Promise.allSettled(pending));
  options.signal?.throwIfAborted();
  const queries = {
    a, aaaa, cname, ns, mx, spf, dmarc, caa,
    ...(soa ? { soa } : {}),
    ...(https ? { https } : {}),
  };
  const values = Object.values(queries);
  const errorCount = values.filter((item) => item.status === 'error').length;
  const truncated = values.some((item) => item.truncated) || delegation?.truncated === true;
  const discardedCount = values.reduce((sum, item) => sum + item.discarded, 0);
  const incomplete = errorCount > 0
    || truncated
    || discardedCount > 0
    || (caaPolicy !== null && caaPolicy.complete !== true)
    || (delegation !== null && delegation.status !== 'success');
  const classifiedMx = classifyMxRecords(mx.records);
  const mxComplete = completeQuery(mx);

  return {
    ...createObservation({
    status: errorCount === values.length ? 'error' : incomplete ? 'partial' : 'success',
    observedAt: (options.observedAt || (() => new Date().toISOString()))(),
    scanMode: 'deep',
    source: 'dns',
    durationMs: Math.max(0, now() - started),
    complete: !incomplete,
    truncated,
    limitations: [
      'DNS answers are point-in-time resolver observations and may change or differ by location.',
      'CNAME targets are not followed recursively, and shared DNS infrastructure does not prove common ownership.',
      'Only SPF and DMARC policy TXT records are retained; unrelated TXT records are discarded.',
      ...(soa ? ['SOA publication is operator context and does not prove hosting control, ownership, intent, or maliciousness.'] : []),
      ...(https ? [
        'HTTPS service-binding records are published connection hints. WHOISleuth does not follow their aliases or connect to their targets, ports, or address hints.',
        'SVCB uses protocol-specific underscored query names. The domain lookup therefore queries the HTTPS-compatible record only; the shared resolver supports SVCB for explicit future service queries.',
      ] : []),
      ...(delegation ? ['Delegation health compares separately attributed registry, recursive parent-view, and direct nameserver evidence and never decides domain availability.'] : []),
      ...(caaPolicy ? ['Effective CAA is separately attributed from the exact-owner CAA answer and never affects availability or Risk.'] : []),
    ],
    diagnostics: {
      ...Object.fromEntries(Object.entries(queries).map(([name, item]) => [name, {
        status: item.status,
        detail: item.detail,
        error: item.error,
        truncated: item.truncated,
        discarded: item.discarded,
      }])),
      ...(delegation ? {
        delegation: {
          status: delegation.status,
          truncated: delegation.truncated,
          count: delegation.authorities.length,
        },
      } : {}),
      ...(caaPolicy ? {
        caa_policy: {
          status: caaPolicy.status,
          detail: caaPolicy.effectiveOwner || 'No effective owner observed',
          truncated: caaPolicy.truncated,
          count: caaPolicy.queriedOwners.length,
        },
      } : {}),
    },
    }),
    records: {
      a: a.records,
      aaaa: aaaa.records,
      cname: cname.records,
      ns: ns.records,
      mx: mx.records,
      spf: spf.records,
      dmarc: dmarc.records,
      caa: caa.records,
      ...(soa ? { soa: soa.records } : {}),
      ...(https ? { https: https.records } : {}),
    },
    hasMx: classifiedMx.hasMx ? true : mxComplete ? false : null,
    hasNullMx: mxComplete ? classifiedMx.hasNullMx : null,
    mxHosts: classifiedMx.mxHosts,
    hasSpf: observedPresence(spf),
    hasDmarc: observedPresence(dmarc),
    delegation,
    ...(caaPolicy ? { caaPolicy } : {}),
  };
}

async function collectReverseDnsIntelligence(
  address: string,
  options: ReverseDnsIntelligenceOptions = {},
) {
  const eligible = options.isEligibleAddress
    || ((value: string) => net.isIP(value) !== 0 && !isPrivateAddress(value));
  if (!eligible(address)) {
    return {
      ...createObservation({
        status: 'unsupported',
        scanMode: 'deep',
        source: 'reverse_dns',
        complete: false,
        limitations: [
          'Reverse DNS is collected only for validated public IP addresses.',
        ],
        diagnostics: {
          ptr: {
            status: 'unsupported',
            detail: 'The address is invalid, private, reserved, or otherwise outside the public PTR lookup boundary.',
            truncated: false,
            discarded: 0,
          },
        },
      }),
      records: { ptr: [] },
    };
  }

  const timeoutMs = options.timeoutMs || DNS_TIMEOUT_MS;
  const now = options.now || Date.now;
  const started = now();
  const ptr = await query(
    () => (options.resolver || dns.reverse)(address),
    normalizePtr,
    timeoutMs,
  );
  const incomplete = ptr.status === 'error' || ptr.truncated || ptr.discarded > 0;
  return {
    ...createObservation({
      status: ptr.status === 'error'
        ? 'error'
        : incomplete
          ? 'partial'
          : ptr.status,
      observedAt: (options.observedAt || (() => new Date().toISOString()))(),
      scanMode: 'deep',
      source: 'reverse_dns',
      durationMs: Math.max(0, now() - started),
      complete: !incomplete,
      truncated: ptr.truncated,
      limitations: [
        'PTR records are point-in-time reverse-DNS publications controlled by the address operator.',
        'A PTR name can be absent, stale, generic, or misleading and does not prove hosting control, ownership, service identity, intent, or maliciousness.',
      ],
      diagnostics: {
        ptr: {
          status: ptr.status,
          error: ptr.error,
          truncated: ptr.truncated,
          discarded: ptr.discarded,
        },
      },
    }),
    records: { ptr: ptr.records },
  };
}

export {
  collectDnsIntelligence,
  collectEffectiveCaaPolicy,
  collectReverseDnsIntelligence,
  failedReverseDnsIntelligence,
  skippedDnsIntelligence,
  skippedReverseDnsIntelligence,
  normalizeAddresses,
  normalizeHostnames,
  normalizeMx,
  normalizeTxtPolicies,
  normalizeCaa,
  normalizeSoa,
  normalizeServiceBindings,
  normalizePtr,
};

export type { DnsResolver };
