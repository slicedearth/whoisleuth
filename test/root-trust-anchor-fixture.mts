import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { X509CertificateGenerator, BasicConstraintsExtension, KeyUsagesExtension, KeyUsageFlags, ExtendedKeyUsageExtension } from '@peculiar/x509';
import { fromBER, ObjectIdentifier, OctetString } from 'asn1js';
import { Certificate, CryptoEngine, ContentInfo, EncapsulatedContentInfo, Attribute, SignerInfo, IssuerAndSerialNumber, SignedAndUnsignedAttributes, SignedData } from 'pkijs';

const newCa = () => crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const firstCaKey = newCa();
const otherCaKey = newCa();
let rsaKeys: Promise<CryptoKeyPair> | undefined;
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest();

export async function detachedRootAnchorSignatureFixture(xml: Uint8Array<ArrayBuffer>, options: {
  differentCa?: boolean; purpose?: string;
} = {}) {
  const ca = await (options.differentCa ? otherCaKey : firstCaKey);
  const signingKeys = await (rsaKeys ??= crypto.subtle.generateKey({
    name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256',
  }, true, ['sign', 'verify']));
  const signatureAlgorithm = { name: 'ECDSA', hash: 'SHA-256' };
  const notBefore = new Date('2026-01-01T00:00:00Z'), notAfter = new Date('2027-01-01T00:00:00Z');
  const root = await X509CertificateGenerator.createSelfSigned({ name: 'CN=Example Root Publication CA',
    serialNumber: '01', keys: ca, notBefore, notAfter, signingAlgorithm: signatureAlgorithm,
    extensions: [new BasicConstraintsExtension(true, 1, true), new KeyUsagesExtension(KeyUsageFlags.keyCertSign, true)] }, crypto);
  const leaf = await X509CertificateGenerator.create({ subject: 'CN=Example Publication Signer', issuer: root.subject,
    publicKey: signingKeys.publicKey, signingKey: ca.privateKey, serialNumber: '02', notBefore, notAfter, signingAlgorithm: signatureAlgorithm,
    extensions: [new BasicConstraintsExtension(false, undefined, true), new KeyUsagesExtension(KeyUsageFlags.digitalSignature, true),
      new ExtendedKeyUsageExtension([options.purpose ?? '1.3.6.1.5.5.7.3.4'], false)] }, crypto);
  const issuer = new Certificate({ schema: fromBER(root.rawData).result });
  const certificate = new Certificate({ schema: fromBER(leaf.rawData).result });
  const contentType = '1.2.840.113549.1.7.1';
  const signed = new SignedData({ version: 1, certificates: [certificate, issuer],
    encapContentInfo: new EncapsulatedContentInfo({ eContentType: contentType }),
    signerInfos: [new SignerInfo({ version: 1, sid: new IssuerAndSerialNumber({ issuer: certificate.issuer, serialNumber: certificate.serialNumber }),
      signedAttrs: new SignedAndUnsignedAttributes({ type: 0, attributes: [
        new Attribute({ type: '1.2.840.113549.1.9.3', values: [new ObjectIdentifier({ value: contentType })] }),
        new Attribute({ type: '1.2.840.113549.1.9.4', values: [new OctetString({ valueHex: new Uint8Array(digest(xml)).buffer })] }),
      ] }) })] });
  await signed.sign(signingKeys.privateKey, 0, 'SHA-256', new Uint8Array(xml).buffer, new CryptoEngine({ name: 'synthetic-detached-publication', crypto }));
  return {
    bytes: new Uint8Array(new ContentInfo({ contentType: ContentInfo.SIGNED_DATA, content: signed.toSchema(true) }).toSchema().toBER(false)),
    caPem: root.toString('pem'), expectedCaSha256: digest(new Uint8Array(root.rawData)).toString('hex'),
  };
}
