// What the DNS HTTPS records advertised for a name, beside what the one retained TLS sample negotiated. Presentation
// only: it reads evidence already in the Lookup and adds no collection, score or stored field. The TLS sample is one TCP
// handshake to port 443 offering h2 and http/1.1, so an advertised option it could not exercise is reported as not
// tested, never as a mismatch, and alternate endpoints, ports, address hints and ECH are never described as tested.

import { isValidAsciiHostname } from '../../../../packages/contracts/domain-name.mts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
import {
  LOOKUP_TLS_OFFERED_ALPN,
  LOOKUP_TLS_PORT,
  MAX_LOOKUP_DNS_RECORDS_PER_TYPE,
} from '../../../../packages/analysis/lookup-network-evidence-bounds.mts';
import { rec, type JsonRecord } from './lookup-display-shared.ts';

const MAX_LISTED_SERVICES = 8;
const MAX_LISTED_ALPN = 8;
const ALPN_ID = /^[\x21-\x7e]{1,32}$/u;
const QUIC_ALPN = /^h3(?:-\d{1,3})?$/u;
const ECH_KEY = 5;

export type AdvertisedHttpsService = Readonly<{
  priority: number;
  /** The service target; null means the record's own name. */
  target: string | null;
  alpn: readonly string[];
  /** RFC 9460: without no-default-alpn, http/1.1 is also implied. */
  defaultAlpn: boolean;
  port: number | null;
  addressHints: boolean;
  ech: boolean;
}>;

export type AlpnOutcome = 'negotiated' | 'offered_not_selected' | 'not_tested_quic' | 'not_tested';
export type HttpsSettingsView = Readonly<{
  advertised: Readonly<{
    name: string | null; observedAt: string | null;
    state: 'service' | 'alias_only' | 'none' | 'unavailable';
    services: readonly AdvertisedHttpsService[]; omittedServices: number;
  }>;
  sample: Readonly<{
    sniHost: string | null; port: number; observedAt: string | null; protocol: string | null; alpn: string | null;
    offered: readonly string[];
  }> | null;
  /** One outcome for each distinct advertised ALPN identifier, in first-advertised order. */
  alpn: readonly Readonly<{ id: string; outcome: AlpnOutcome }>[];
  untested: Readonly<{ otherTarget: boolean; otherPort: boolean; addressHints: boolean; ech: boolean }>;
  /** The advertised record name and the sample's SNI host are different names. */
  differentNames: boolean;
}>;

const hostname = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const name = value.toLowerCase().replace(/\.$/u, '');
  return name.length <= 253 && isValidAsciiHostname(name) ? name : null;
};
const integer = (value: unknown, maximum: number): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum ? value : null;

function service(value: JsonRecord): AdvertisedHttpsService | null {
  const priority = integer(value.priority, 0xffff);
  if (value.mode !== 'service' || value.serviceUnavailable === true || !priority) return null;
  const parameters = rec(value.parameters);
  const alpn = (Array.isArray(parameters.alpn) ? parameters.alpn : [])
    .filter((id): id is string => typeof id === 'string' && ALPN_ID.test(id)).slice(0, MAX_LISTED_ALPN);
  const opaque = Array.isArray(parameters.opaque) ? parameters.opaque.map(rec) : [];
  return Object.freeze({
    priority,
    target: value.targetIsOwner === true ? null : hostname(value.target),
    alpn: Object.freeze(alpn),
    defaultAlpn: parameters.noDefaultAlpn !== true,
    port: integer(parameters.port, 0xffff),
    addressHints: [parameters.ipv4hint, parameters.ipv6hint].some(hints => Array.isArray(hints) && hints.length > 0),
    ech: opaque.some(item => item.key === ECH_KEY),
  });
}

/** Build the comparison when the Lookup retained an HTTPS record query or a TLS sample; otherwise there is nothing to show. */
export function buildHttpsSettingsView(input: Readonly<{
  dnsEvidence: JsonRecord; dnsRecords: JsonRecord; tlsEvidence: JsonRecord; observationHostname: string | null;
}>): HttpsSettingsView | null {
  const httpsQuery = rec(rec(input.dnsEvidence.diagnostics).https);
  const rawRecords = Array.isArray(input.dnsRecords.https) ? input.dnsRecords.https.slice(0, MAX_LOOKUP_DNS_RECORDS_PER_TYPE).map(rec) : null;
  const tls = input.tlsEvidence.source === 'tls' && ['success', 'partial'].includes(String(input.tlsEvidence.status)) ? input.tlsEvidence : null;
  if (!rawRecords && !Object.keys(httpsQuery).length && !tls) return null;

  const services = (rawRecords ?? []).map(service).filter((item): item is AdvertisedHttpsService => item !== null)
    .sort((left, right) => left.priority - right.priority);
  const owners = new Set((rawRecords ?? []).map(item => hostname(item.owner)).filter(Boolean));
  const queried = rawRecords !== null && ['success', 'not_found'].includes(String(httpsQuery.status));
  const state = services.length ? 'service' as const
    : rawRecords?.some(item => item.mode === 'alias') ? 'alias_only' as const
      : queried && !rawRecords?.length ? 'none' as const : 'unavailable' as const;
  // A single owner names the advertised scope; otherwise the observed hostname the query was made for.
  const name = owners.size === 1 ? [...owners][0]! : hostname(input.observationHostname);

  const sample = tls ? Object.freeze({
    sniHost: hostname(tls.sniHost), port: integer(tls.port, 0xffff) ?? LOOKUP_TLS_PORT,
    observedAt: normalizeExplicitIsoTimestamp(tls.observedAt),
    protocol: typeof tls.protocol === 'string' && /^[\x21-\x7e]{1,32}$/u.test(tls.protocol) ? tls.protocol : null,
    alpn: typeof tls.alpnProtocol === 'string' && ALPN_ID.test(tls.alpnProtocol) ? tls.alpnProtocol : null,
    offered: LOOKUP_TLS_OFFERED_ALPN,
  }) : null;

  const listed = services.slice(0, MAX_LISTED_SERVICES);
  const ids = [...new Set(listed.flatMap(item => [...item.alpn, ...(item.defaultAlpn ? ['http/1.1'] : [])]))];
  const offered: readonly string[] = LOOKUP_TLS_OFFERED_ALPN;
  const alpn = ids.map(id => Object.freeze({ id, outcome: (
    QUIC_ALPN.test(id) ? 'not_tested_quic'
      : sample?.alpn === id ? 'negotiated'
        : sample && offered.includes(id) ? 'offered_not_selected'
          : 'not_tested') as AlpnOutcome }));
  const sampleHost = sample?.sniHost ?? null;
  return Object.freeze({
    advertised: Object.freeze({
      name, observedAt: normalizeExplicitIsoTimestamp(input.dnsEvidence.observedAt), state,
      services: Object.freeze(listed), omittedServices: Math.max(0, services.length - listed.length),
    }),
    sample,
    alpn: Object.freeze(alpn),
    untested: Object.freeze({
      otherTarget: listed.some(item => item.target !== null && item.target !== sampleHost),
      otherPort: listed.some(item => item.port !== null && item.port !== (sample?.port ?? LOOKUP_TLS_PORT)),
      addressHints: listed.some(item => item.addressHints),
      ech: listed.some(item => item.ech),
    }),
    differentNames: Boolean(name && sampleHost && name !== sampleHost),
  });
}
