import { createECDH, createHash, createPrivateKey, sign } from 'node:crypto';

const TYPES = { DS: 43, RRSIG: 46, DNSKEY: 48 } as const;
type ExampleRecord = Readonly<{ owner: string; type: number; rdata: Buffer }>;

const u16 = (value: number) => { const bytes = Buffer.alloc(2); bytes.writeUInt16BE(value); return bytes; };
const u32 = (value: number) => { const bytes = Buffer.alloc(4); bytes.writeUInt32BE(value); return bytes; };
const wireName = (name: string) => Buffer.concat([...name.split('.').filter(Boolean).flatMap(label => [Buffer.from([label.length]), Buffer.from(label, 'latin1')]), Buffer.from([0])]);
const wireRecord = ({ owner, type, rdata }: ExampleRecord) => Buffer.concat([wireName(owner), u16(type), u16(1), u32(300), u16(rdata.length), rdata]);
/** The key tag of RFC 4034, appendix B. */
function keyTag(rdata: Buffer): number {
  let sum = 0;
  for (const [index, byte] of rdata.entries()) sum += index % 2 ? byte : byte << 8;
  return (sum + (sum >>> 16)) & 0xffff;
}
/** A P-256 zone key that follows from the name of the zone, so that a saved trust anchor matches every later run. */
function zoneKey(zone: string) {
  const secret = createHash('sha256').update(`Example zone ${zone}`).digest(), curve = createECDH('prime256v1');
  curve.setPrivateKey(secret);
  const point = curve.getPublicKey().subarray(1), coordinate = (start: number) => point.subarray(start, start + 32).toString('base64url');
  return { zone, dnskey: { owner: zone, type: TYPES.DNSKEY, rdata: Buffer.concat([Buffer.from([1, 1, 3, 13]), point]) },
    signingKey: createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: coordinate(0), y: coordinate(32), d: secret.toString('base64url') } }) };
}
type ZoneKey = ReturnType<typeof zoneKey>;
const digestOf = ({ zone, dnskey }: ZoneKey) => createHash('sha256').update(wireName(zone)).update(dnskey.rdata).digest();
function signatureOf(record: ExampleRecord, key: ZoneKey, now: number): ExampleRecord {
  const labels = record.owner.split('.').filter(Boolean).length;
  const head = Buffer.concat([u16(record.type), Buffer.from([13, labels]), u32(300), u32(now + 3_600), u32(now - 60), u16(keyTag(key.dnskey.rdata)), wireName(key.zone)]);
  const signature = sign('sha256', Buffer.concat([head, wireRecord(record)]), { key: key.signingKey, dsaEncoding: 'ieee-p1363' });
  return { owner: record.owner, type: TYPES.RRSIG, rdata: Buffer.concat([head, signature]) };
}

/** Synthetic signed answers for the root, `test` and `example.test`, with the trust anchor that they lead to. */
export function dnssecChainExample(now: string) {
  const zones = ['', 'test', 'example.test'].map(zoneKey), seconds = Math.floor(Date.parse(now) / 1000);
  const answers = new Map<string, readonly ExampleRecord[]>();
  zones.forEach((key, index) => {
    answers.set(`${key.zone} ${TYPES.DNSKEY}`, [key.dnskey, signatureOf(key.dnskey, key, seconds)]);
    const parent = zones[index - 1];
    if (!parent) return;
    const ds = { owner: key.zone, type: TYPES.DS, rdata: Buffer.concat([u16(keyTag(key.dnskey.rdata)), Buffer.from([13, 2]), digestOf(key)]) };
    answers.set(`${key.zone} ${TYPES.DS}`, [ds, signatureOf(ds, parent, seconds)]);
  });
  const root = zones[0]!;
  return {
    anchor: { schema: 'whoisleuth.dnssec-trust-anchor', version: 1, zone: '.', source: 'Example root anchor', reviewedAt: '2026-08-11T00:00:00.000Z',
      dsRecords: [{ keyTag: keyTag(root.dnskey.rdata), algorithm: 13, digestType: 2, digest: digestOf(root).toString('hex') }] },
    /** Answer one DNS query, and nothing that the example does not contain. */
    exchange: async (query: Buffer): Promise<Buffer> => {
      const labels: string[] = [];
      let at = 12;
      for (let length = query[at]!; length; length = query[at]!) { labels.push(query.toString('latin1', at + 1, at + 1 + length).toLowerCase()); at += length + 1; }
      const type = query.readUInt16BE(at + 1), name = labels.join('.'), answer = answers.get(`${name} ${type}`);
      if (!answer) throw new Error(`The DNSSEC example has no answer for ${name || '.'} type ${type}.`);
      return Buffer.concat([query.subarray(0, 2), u16(0x8180), u16(1), u16(answer.length), u32(0), wireName(name), u16(type), u16(1), ...answer.map(wireRecord)]);
    },
  };
}
