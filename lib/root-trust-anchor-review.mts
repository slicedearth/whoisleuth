import { BitString, ObjectIdentifier, OctetString } from 'asn1js';
import { BasicConstraints, Certificate, CertificateChainValidationEngine, ContentInfo, CryptoEngine,
  ExtKeyUsage, IssuerAndSerialNumber, SignedData } from 'pkijs';
import { SaxesParser } from 'saxes';
import { boundedCryptoText, decodeCryptoBase64, parseCertificatePem, parseCryptoDer,
  supportedCertificateSignature } from '../packages/evidence/bounded-crypto-material.mts';
import { sha256ArtifactBytes } from '../packages/evidence/artifact-integrity.mts';
import { normalizeExplicitIsoTimestamp } from '../packages/evidence/observation.mts';
import { dnskeyMatchesPublishedDs } from './dnssec-evidence-validation.mts';

export const MAX_ROOT_ANCHOR_XML_BYTES = 64 * 1024;
export const MAX_ROOT_ANCHOR_SIGNATURE_BYTES = 64 * 1024;
export const MAX_ROOT_ANCHOR_CA_PEM_BYTES = 64 * 1024;
const MAX_CERTIFICATE_BYTES = 16 * 1024;
const MAX_DIGESTS = 16;
const DATA_OID = '1.2.840.113549.1.7.1';
const SHA256_OID = '2.16.840.1.101.3.4.2.1';
const SUPPORTED_DNSKEY_ALGORITHMS = new Set([8, 10, 13, 14, 15, 16]);
const DS_DIGEST_LENGTHS = new Map([[1, 40], [2, 64], [4, 96]]);
const DIGEST_NAMES = ['KeyTag', 'Algorithm', 'DigestType', 'Digest', 'PublicKey', 'Flags'];
const CERT_SIGN_OID = '2.5.29.15';
const SMIME_PURPOSE_OID = '1.3.6.1.5.5.7.3.4';
type FieldMap = Map<string, string>;

function invalidXml(): never { throw new TypeError('Select a bounded RFC 9718 root trust-anchor XML document.'); }

function parseAnchorXml(bytes: Uint8Array<ArrayBuffer>) {
  if (!bytes.byteLength || bytes.byteLength > MAX_ROOT_ANCHOR_XML_BYTES) return invalidXml();
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const parser = new SaxesParser({ xmlns: false });
  const path: string[] = [];
  const rows: { validFrom: string; validUntil: string | null; fields: FieldMap }[] = [];
  const ids = new Set<string>();
  let root = false, zone = false, text = '', nodes = 0;
  const identifier = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9_.-]{1,120}$/u.test(value);
  const attrsAllowed = (attributes: Record<string, string>, keys: readonly string[]) => Object.keys(attributes).every(key => keys.includes(key));
  parser.on('doctype', invalidXml);
  parser.on('processinginstruction', invalidXml);
  parser.on('cdata', invalidXml);
  parser.on('error', invalidXml);
  parser.on('xmldecl', value => { if (value.version !== '1.0' || value.encoding && !/^utf-8$/iu.test(value.encoding)) invalidXml(); });
  parser.on('opentag', node => {
    const attributes = node.attributes;
    if (++nodes > 128 || path.length >= 3 || text.trim()) invalidXml();
    text = '';
    if (!path.length) {
      if (root || node.name !== 'TrustAnchor' || !attrsAllowed(attributes, ['id', 'source'])
        || !identifier(attributes.id) || !attributes.source || attributes.source.length > 256) invalidXml();
      root = true;
    } else if (path.length === 1 && node.name === 'KeyDigest') {
      const validFrom = normalizeExplicitIsoTimestamp(attributes.validFrom), validUntil = normalizeExplicitIsoTimestamp(attributes.validUntil);
      if (!attrsAllowed(attributes, ['id', 'validFrom', 'validUntil']) || !zone || rows.length >= MAX_DIGESTS
        || !identifier(attributes.id) || ids.has(attributes.id!) || !validFrom
        || attributes.validUntil !== undefined && (!validUntil || Date.parse(validUntil) <= Date.parse(validFrom))) invalidXml();
      ids.add(attributes.id!);
      rows.push({ validFrom, validUntil, fields: new Map() });
    } else if (path.length === 1 && node.name === 'Zone') {
      if (zone || rows.length || Object.keys(attributes).length) invalidXml();
    } else if (path.length === 2 && path[1] === 'KeyDigest' && DIGEST_NAMES.includes(node.name)) {
      if (rows.at(-1)?.fields.has(node.name) || Object.keys(attributes).length) invalidXml();
    } else invalidXml();
    path.push(node.name);
  });
  parser.on('text', value => {
    text += value;
    if (text.length > 4_096) invalidXml();
  });
  parser.on('closetag', node => {
    if (node.name !== path.pop()) invalidXml();
    if (node.name === 'Zone') {
      if (text.trim() !== '.') invalidXml();
      zone = true;
    } else if (path.length === 2) {
      rows.at(-1)!.fields.set(node.name, text.trim());
    } else if (text.trim()) invalidXml();
    text = '';
  });
  parser.write(xml).close();
  if (!root || !zone || !rows.length) invalidXml();
  return rows;
}

function integer(fields: FieldMap, name: string, max: number): number {
  const value = fields.get(name);
  if (!value || !/^\d{1,5}$/u.test(value) || Number(value) > max) return invalidXml();
  return Number(value);
}

function publicationDigests(bytes: Uint8Array<ArrayBuffer>, referenceAt: string) {
  const at = Date.parse(referenceAt);
  const identities = new Set<string>();
  return parseAnchorXml(bytes).map(row => {
    const { fields, validFrom, validUntil } = row;
    const keyTag = integer(fields, 'KeyTag', 65_535), algorithm = integer(fields, 'Algorithm', 255), digestType = integer(fields, 'DigestType', 255);
    const digest = (fields.get('Digest') ?? '').replace(/\s/gu, '').toUpperCase();
    const expected = DS_DIGEST_LENGTHS.get(digestType);
    if (!/^(?:[A-F0-9]{2}){1,256}$/u.test(digest) || (expected !== undefined && digest.length !== expected)) invalidXml();
    const identity = `${keyTag} ${algorithm} ${digestType} ${digest}`;
    if (identities.has(identity)) invalidXml();
    identities.add(identity);
    const publicKey = fields.get('PublicKey'), hasFlags = fields.has('Flags');
    if ((publicKey !== undefined) !== hasFlags) invalidXml();
    const supported = SUPPORTED_DNSKEY_ALGORITHMS.has(algorithm) && (digestType === 2 || digestType === 4);
    let keyBinding: 'not_supplied' | 'unsupported' | 'matches' | 'mismatch' = supported ? 'not_supplied' : 'unsupported';
    if (publicKey !== undefined) {
      const key = publicKey.replace(/\s/gu, '');
      decodeCryptoBase64(key, 1_024, 'Published DNSKEY');
      const flags = integer(fields, 'Flags', 65_535);
      if (supported) keyBinding = dnskeyMatchesPublishedDs('.', { flags, protocol: 3, algorithm, publicKeyBase64: key },
        { keyTag, algorithm, digestType, digest }) ? 'matches' : 'mismatch';
    }
    const publishedWindow = at < Date.parse(validFrom) ? 'not_yet_valid' as const
      : validUntil && at >= Date.parse(validUntil) ? 'window_ended' as const : 'within_window' as const;
    return { keyTag, algorithm, digestType, digest, validFrom, validUntil, publishedWindow, keyBinding };
  });
}

type SignatureInput = Readonly<{ bytes: Uint8Array<ArrayBuffer>; caPem: string; expectedCaSha256: string }>;
type SignatureCheck = 'matches' | 'mismatch' | 'not_checked';

function keyUsage(certificate: Certificate, bit: number): boolean {
  const usage = certificate.extensions?.find(extension => extension.extnID === CERT_SIGN_OID)?.parsedValue;
  return usage instanceof BitString && Boolean((usage.valueBlock.valueHexView[0] ?? 0) & bit);
}

function caCertificate(certificate: Certificate): boolean {
  const constraints = certificate.extensions?.find(extension => extension.extnID === '2.5.29.19')?.parsedValue;
  return constraints instanceof BasicConstraints && constraints.cA;
}

async function verifySelectedSignature(xml: Uint8Array<ArrayBuffer>, input: SignatureInput | undefined, reviewedAt: string, signal?: AbortSignal) {
  const checks: { caPin: SignatureCheck; signature: SignatureCheck; signerPurpose: SignatureCheck; path: SignatureCheck } = {
    caPin: 'not_checked', signature: 'not_checked', signerPurpose: 'not_checked', path: 'not_checked',
  };
  if (!input) return { state: 'not_requested' as const, checks, selectedCaSha256: null, signatureSha256: null };
  const expected = input.expectedCaSha256.toLowerCase().replace(/^sha256:/u, '');
  if (!/^[a-f0-9]{64}$/u.test(expected)) throw new TypeError('Supply an independently verified SHA-256 fingerprint of one trusted CA certificate.');
  const pem = boundedCryptoText(input.caPem, MAX_ROOT_ANCHOR_CA_PEM_BYTES, 'Selected CA material');
  const supplied = parseCertificatePem(pem, 4, MAX_CERTIFICATE_BYTES);
  const pinned = (await Promise.all(supplied.map(async certificate => ({
    ...certificate, digest: await sha256ArtifactBytes(certificate.raw),
  })))).filter(candidate => candidate.digest === `sha256:${expected}`);
  const selectedCa = pinned.length === 1 && caCertificate(pinned[0]!.certificate) && keyUsage(pinned[0]!.certificate, 0x04) ? pinned[0]! : null;
  checks.caPin = selectedCa ? 'matches' : 'mismatch';

  const envelope = new ContentInfo({ schema: parseCryptoDer(input.bytes, MAX_ROOT_ANCHOR_SIGNATURE_BYTES, 'Detached signature DER') });
  if (envelope.contentType !== ContentInfo.SIGNED_DATA) throw new TypeError('Select the detached CMS signature published with the XML.');
  const signed = new SignedData({ schema: envelope.content });
  const signer = signed.signerInfos[0], certificates = signed.certificates;
  if (signed.version !== 1 || signed.signerInfos.length !== 1 || !signer || !(signer.sid instanceof IssuerAndSerialNumber)
    || signed.encapContentInfo.eContentType !== DATA_OID || signed.encapContentInfo.eContent
    || signed.crls?.length || signed.ocsps?.length || !certificates || !certificates.length || certificates.length > 6
    || !certificates.every(certificate => certificate instanceof Certificate)
    || signed.digestAlgorithms.length !== 1 || signed.digestAlgorithms[0]?.algorithmId !== SHA256_OID
    || signer.digestAlgorithm.algorithmId !== SHA256_OID
    || !['1.2.840.113549.1.1.1', '1.2.840.113549.1.1.11'].includes(signer.signatureAlgorithm.algorithmId)) {
    throw new TypeError('The detached signature is not a supported single-signer RSA and SHA-256 CMS publication.');
  }
  const sid = signer.sid;
  const candidates = certificates.filter(cert => cert.issuer.isEqual(sid.issuer) && cert.serialNumber.isEqual(sid.serialNumber));
  if (candidates.length !== 1 || certificates.some(cert => {
    const ids = cert.extensions?.map(extension => extension.extnID) ?? [];
    return ids.length !== new Set(ids).size;
  })) throw new TypeError('The selected signature has ambiguous signer or certificate material.');
  const signingCertificate = candidates[0]!;
  const eku = signingCertificate.extensions?.find(extension => extension.extnID === '2.5.29.37')?.parsedValue;
  const purpose = !caCertificate(signingCertificate) && keyUsage(signingCertificate, 0x80)
    && eku instanceof ExtKeyUsage && eku.keyPurposes.includes(SMIME_PURPOSE_OID);
  checks.signerPurpose = purpose ? 'matches' : 'mismatch';

  const attributes = signer.signedAttrs?.attributes ?? [];
  const content = attributes.find(attribute => attribute.type === '1.2.840.113549.1.9.3');
  const message = attributes.find(attribute => attribute.type === '1.2.840.113549.1.9.4');
  if (attributes.length > 16 || attributes.some(attribute => !attribute.values.length || attribute.values.length > 16)
    || new Set(attributes.map(attribute => attribute.type)).size !== attributes.length
    || content?.values.length !== 1 || !(content.values[0] instanceof ObjectIdentifier) || content.values[0].valueBlock.toString() !== DATA_OID
    || message?.values.length !== 1 || !(message.values[0] instanceof OctetString)) {
    throw new TypeError('The detached signature has missing, ambiguous or unsupported signed attributes.');
  }
  const engine = new CryptoEngine({ name: 'offline-root-anchor-review', crypto });
  const material = selectedCa ? [...certificates, selectedCa.certificate] : certificates;
  for (const certificate of material) {
    signal?.throwIfAborted();
    if (!await supportedCertificateSignature(certificate, engine)) throw new TypeError('The selected signature certificate profile is unsupported.');
  }
  const messageDigest = new Uint8Array(message.values[0].getValue());
  const xmlDigest = new Uint8Array(await crypto.subtle.digest('SHA-256', xml));
  checks.signature = 'mismatch';
  if (messageDigest.length === xmlDigest.length && xmlDigest.every((byte, index) => byte === messageDigest[index])) {
    try {
      const verified = await signed.verify({ signer: 0, data: xml.buffer, checkChain: false, extendedMode: true }, engine);
      if (typeof verified === 'object' && verified.signatureVerified && verified.signerCertificate === signingCertificate)
        checks.signature = 'matches';
    } catch { /* A verification exception is not a signature match. */ }
  }
  if (selectedCa && purpose && checks.signature === 'matches') {
    checks.path = 'mismatch';
    try {
      const chain = new CertificateChainValidationEngine({
        trustedCerts: [selectedCa.certificate],
        certs: [...certificates.filter(certificate => certificate !== signingCertificate), signingCertificate],
        checkDate: new Date(reviewedAt),
      });
      if ((await chain.verify({ passedWhenNotRevValues: true }, engine)).result) checks.path = 'matches';
    } catch { /* No issuer retrieval or ambient trust fallback. */ }
  }
  signal?.throwIfAborted();
  return { state: Object.values(checks).every(value => value === 'matches') ? 'verified_to_selected_ca' as const : 'not_verified' as const,
    checks, selectedCaSha256: selectedCa?.digest ?? null, signatureSha256: await sha256ArtifactBytes(input.bytes) };
}

export async function reviewRootTrustAnchors(input: Readonly<{
  xml: Uint8Array<ArrayBuffer>; referenceAt: string; signature?: SignatureInput;
}>, reviewedAtValue: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const referenceAt = normalizeExplicitIsoTimestamp(input.referenceAt), reviewedAt = normalizeExplicitIsoTimestamp(reviewedAtValue);
  if (!referenceAt || !reviewedAt) throw new TypeError('Supply a date and time with an explicit timezone for the publication window.');
  // Work with exact-sized buffers even when the selected bytes were a Buffer view.
  if (!input.xml.byteLength || input.xml.byteLength > MAX_ROOT_ANCHOR_XML_BYTES) invalidXml();
  const xml = new Uint8Array(input.xml);
  const keys = publicationDigests(xml, referenceAt);
  const signature = await verifySelectedSignature(xml, input.signature, reviewedAt, signal);
  const eligible = keys.filter(key => key.publishedWindow === 'within_window');
  return {
    zone: '.', referenceAt, reviewedAt, xmlSha256: await sha256ArtifactBytes(xml), keys, signature,
    observedSigning: 'not_assessed', revocation: 'not_checked', networkRequestsMade: false,
    gate: { pass: signature.state === 'verified_to_selected_ca' && eligible.length > 0
      && eligible.every(key => key.keyBinding === 'matches' || key.keyBinding === 'not_supplied') },
    limitations: [
      'The publication window concerns the selected file, not which key actually signed the root, resolver state or a validated DNSSEC chain.',
      'The detached signature checks the exact bytes against an independently pinned CA at review time. The selected publication date is not the certificate validation time.',
      'Revocation is not checked. This review does not install, replace or authorise a trust anchor.',
    ],
  };
}
