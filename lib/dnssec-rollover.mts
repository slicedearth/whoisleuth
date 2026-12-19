import { Buffer } from 'node:buffer';
import { DNSSEC_ROLLOVER_SCHEMA } from '../packages/contracts/dnssec-rollover.mts';
import { array, domain, enumeration, exact, text } from '../packages/evidence/artifact-structure.mts';
import { normalizeExplicitIsoTimestamp as timestamp } from '../packages/evidence/observation.mts';
import {
  DNS_TYPE_A, DNS_TYPE_AAAA, DNS_TYPE_NS, DNS_TYPE_DNSKEY, DNS_TYPE_RRSIG, dsMatchesKey,
  parseDnssecResponse, parseDnssecTrustAnchor, verifyRrset, type DnsWireRecord,
} from './dnssec-chain-validation.mts';

const answerTypes = { A: DNS_TYPE_A, AAAA: DNS_TYPE_AAAA, NS: DNS_TYPE_NS };
const supported = new Set([8,10,13,14,15,16]);

function ttl(value: unknown) {
  if (!Number.isInteger(value) || Number(value) < 0 || Number(value) > 604800) throw new TypeError('Supply TTL seconds from 0 to 604800.');
  return Number(value);
}

function readWire(value: unknown, name: string, type: number, at: Date) {
  if (value === null) return null;
  const item = exact(value, ['observedAt','ttl','wire'], 'DNS response');
  const sampled = timestamp(item.observedAt);
  const encoded = text(item.wire, 'base64 DNS response', 21848);
  const bytes = Buffer.from(encoded, 'base64');
  if (!sampled || bytes.length < 12 || bytes.length > 16384 || bytes.toString('base64') !== encoded) {
    throw new TypeError('Provide a dated base64 wire response without a TCP length prefix, up to 16 KiB.');
  }
  const response = parseDnssecResponse(bytes, { transactionId: bytes.readUInt16BE(0), name, type });
  const records = response.records.filter(row => row.type === type);
  const signatures = response.records.filter(row => row.type === DNS_TYPE_RRSIG);
  const age = at.getTime() - Date.parse(sampled);
  const usable = response.rcode === 0 && age >= 0 && age < ttl(item.ttl) * 1000 &&
    records.length > 0 && records.length <= 16 && signatures.length > 0 && signatures.length <= 4 &&
    response.records.every(row => row.section === 'answer' && row.owner === name && row.class === 1 &&
      age < row.ttl * 1000 && (row.type === type || (row.data.kind === 'RRSIG' &&
        row.data.typeCovered === type && age < row.data.originalTtl * 1000)));
  return { response, records, signatures, usable };
}

type Outcome = { state: 'passed' | 'failed' | 'untested'; reason: string };
const untested = (reason: string): Outcome => ({state:'untested', reason});

function checkSet(set: ReturnType<typeof readWire>, keys: readonly DnsWireRecord[], zone: string, at: Date): Outcome {
  if (!set?.usable) return untested('Missing, expired or unsupported response.');
  if (set.signatures.some(row => row.data.kind !== 'RRSIG' || !supported.has(row.data.algorithm) ||
      row.data.signerName !== zone || row.data.labels !== row.owner.split('.').length)) {
    return untested('Unsupported signature algorithm, signer or wildcard.');
  }
  const { response } = set;
  const result = verifyRrset(response, response.name, response.type, keys, zone, at);
  if (result.state === 'valid') return {state:'passed',reason:result.detail};
  if (result.state === 'unsupported') return untested(result.detail);
  // Complete selected sets with supported signatures but no matching key are
  // incompatible in this specific pairing, not a general chain verdict.
  return {state:'failed',reason:result.detail};
}

export function rehearseDnssecRollover(value: unknown) {
  const doc = exact(value, ['schema','version','parent','parentTtl','at','owner','record','providers'], 'rollover rehearsal');
  const instant = timestamp(doc.at);
  if (doc.schema !== DNSSEC_ROLLOVER_SCHEMA || doc.version !== 1 || !instant) throw new TypeError('Use a dated version 1 rollover rehearsal.');
  const at = new Date(instant);
  const parent = parseDnssecTrustAnchor(doc.parent);
  const parentAge = at.getTime() - Date.parse(parent.reviewedAt), lifetime = ttl(doc.parentTtl);
  const owner = text(doc.owner, 'answer name', 253);
  domain(owner, 'answer name');
  if (owner !== parent.zone && !owner.endsWith('.' + parent.zone)) throw new TypeError('Select an answer within the anchored zone.');
  const record = enumeration(doc.record, ['A','AAAA','NS'] as const, 'answer type');
  const usableDs = parent.dsRecords.filter(ds => [2, 4].includes(ds.digestType) && supported.has(ds.algorithm));
  const skippedDs = parent.dsRecords.length - usableDs.length;
  const providers = array(doc.providers, 'providers', 2, 2).map(value => {
    const item = exact(value,['id','keys','answer'],'provider');
    const id = text(item.id,'provider alias',40);
    if (!/^[a-z0-9_-]+$/iu.test(id)) throw new TypeError('Use short provider aliases.');
    const keys = readWire(item.keys, parent.zone, DNS_TYPE_DNSKEY, at);
    const answer = readWire(item.answer, owner, answerTypes[record], at);
    function authenticate(): Outcome {
      if (parentAge < 0 || parentAge >= lifetime * 1000) return untested('Parent evidence outside its declared window.');
      if (!keys?.usable) return untested('Missing, expired or incomplete DNSKEY response.');
      if (!usableDs.length ||
          keys.records.some(key => key.data.kind !== 'DNSKEY' || !supported.has(key.data.algorithm) || key.data.publicKey.length > 1024)) {
        return untested('Unsupported key or parent DS parameters.');
      }
      const trusted = keys.records.filter(key => usableDs.some(ds => dsMatchesKey(parent.zone, ds, key)));
      if (!trusted.length) return skippedDs ? untested('No supported parent DS matched; other records could not be tested.')
        : {state:'failed',reason:'No supplied parent DS matched this key set.'};
      return checkSet(keys, trusted, parent.zone, at);
    }
    return {id, keys, answer, authentication:authenticate()};
  });
  if (providers[0]!.id === providers[1]!.id) throw new TypeError('Use distinct provider aliases.');
  const pairs = providers.flatMap(source => providers.map(destination => {
    const keys = source.authentication;
    const result = keys.state === 'passed' ? checkSet(destination.answer, source.keys!.records, parent.zone, at)
      : { ...keys, reason:'DNSKEY: ' + keys.reason };
    return { keys:source.id, answer:destination.id, ...result };
  }));
  return {owner, record, zone:parent.zone, at:instant, skippedDs, pairs, gate:{pass:pairs.every(row => row.state === 'passed')}};
}

export function formatRollover(report: ReturnType<typeof rehearseDnssecRollover>) {
  return [
    'Can either cached key set validate both answers? ' + (report.gate.pass ? 'Yes, for these samples' : 'Not established'),
    report.owner + ' ' + report.record + ' · ' + report.at,
    ...(report.skippedDs ? ['Unsupported parent DS records not tested: ' + report.skippedDs] : []),
    ...report.pairs.map(row => row.keys + ' keys / ' + row.answer + ' answer: ' + row.state + ' · ' + row.reason),
    'Assumes the supplied parent DS and cache times. No live propagation or wider chain check.',
  ].join('\n');
}
