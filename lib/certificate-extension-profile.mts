// Narrow X.509 extension parsing for fields unavailable through Node's native
// X509Certificate API. Raw certificates and extension locations are never
// retained; malformed extensions fail soft and leave an explicit partial flag.

import { AsnParser } from '@peculiar/asn1-schema';
import * as x509 from '@peculiar/asn1-x509';
import { parseCryptoDer } from '../packages/evidence/bounded-der.mts';
import { MAX_LOOKUP_TLS_CERTIFICATE_POLICIES } from './lookup-network-evidence-bounds.mts';

const MAX_CERTIFICATE_BYTES = 256 * 1024;
export const MAX_CERTIFICATE_POLICIES = MAX_LOOKUP_TLS_CERTIFICATE_POLICIES;
export const MAX_CRL_DISTRIBUTION_POINTS = 32;

// The profile reports only policies and distribution schemes. Still check the
// other recognised extensions so malformed data cannot become a complete parse.
const EXTENSION_TYPES = new Map<string, new () => object>([
  [x509.id_ce_certificatePolicies, x509.CertificatePolicies],
  [x509.id_ce_cRLDistributionPoints, x509.CRLDistributionPoints],
  [x509.id_ce_basicConstraints, x509.BasicConstraints],
  [x509.id_ce_extKeyUsage, x509.ExtendedKeyUsage],
  [x509.id_ce_keyUsage, x509.KeyUsage],
  [x509.id_ce_subjectKeyIdentifier, x509.SubjectKeyIdentifier],
  [x509.id_ce_authorityKeyIdentifier, x509.AuthorityKeyIdentifier],
  [x509.id_ce_subjectAltName, x509.SubjectAlternativeName],
  [x509.id_ce_issuerAltName, x509.GeneralNames],
  [x509.id_pe_authorityInfoAccess, x509.AuthorityInfoAccessSyntax],
]);

export type CertificateExtensionProfile = Readonly<{
  certificatePolicies: Readonly<{ oids: readonly string[]; truncated: boolean }>;
  crlDistributionPoints: Readonly<{
    total: number;
    http: number;
    https: number;
    ldap: number;
    other: number;
    truncated: boolean;
  }>;
  parsed: boolean;
  partial: boolean;
}>;

function emptyProfile(partial = false): CertificateExtensionProfile {
  return Object.freeze({
    certificatePolicies: Object.freeze({ oids: Object.freeze([]), truncated: false }),
    crlDistributionPoints: Object.freeze({ total: 0, http: 0, https: 0, ldap: 0, other: 0, truncated: false }),
    parsed: false,
    partial,
  });
}

function distributionUris(points: x509.CRLDistributionPoints): string[] {
  const uris: string[] = [];
  for (const point of points.slice(0, MAX_CRL_DISTRIBUTION_POINTS + 1)) {
    for (const name of point.distributionPoint?.fullName ?? []) {
      if (typeof name.uniformResourceIdentifier === 'string') uris.push(name.uniformResourceIdentifier);
      if (uris.length > MAX_CRL_DISTRIBUTION_POINTS) return uris;
    }
  }
  return uris;
}

export function parseCertificateExtensionProfile(raw: unknown): CertificateExtensionProfile {
  if (!Buffer.isBuffer(raw) || raw.length === 0 || raw.length > MAX_CERTIFICATE_BYTES) return emptyProfile();
  try {
    const der = parseCryptoDer(Uint8Array.from(raw), MAX_CERTIFICATE_BYTES, 'Certificate DER');
    const certificate = AsnParser.fromASN(der, x509.Certificate);
    const seen = new Set<string>();
    let policies: string[] = [];
    let uris: string[] = [];
    for (const { extnID, extnValue } of certificate.tbsCertificate.extensions ?? []) {
      if (seen.has(extnID)) return emptyProfile(true);
      seen.add(extnID);
      const schema = EXTENSION_TYPES.get(extnID);
      if (!schema) continue;
      const value = parseCryptoDer(new Uint8Array(extnValue.buffer), MAX_CERTIFICATE_BYTES, 'Extension DER');
      const extension = AsnParser.fromASN(value, schema);
      if (extension instanceof x509.CertificatePolicies) policies = extension.map(policy => policy.policyIdentifier);
      if (extension instanceof x509.CRLDistributionPoints) uris = distributionUris(extension);
    }
    const retainedPolicies = [...new Set(policies.filter((oid) => /^\d+(?:\.\d+)+$/u.test(oid)))]
      .slice(0, MAX_CERTIFICATE_POLICIES);
    const retainedUris = uris.slice(0, MAX_CRL_DISTRIBUTION_POINTS);
    const schemes = { http: 0, https: 0, ldap: 0, other: 0 };
    for (const uri of retainedUris) {
      let protocol = '';
      try { protocol = new URL(uri).protocol.toLowerCase(); } catch { /* counted as other */ }
      if (protocol === 'http:') schemes.http += 1;
      else if (protocol === 'https:') schemes.https += 1;
      else if (protocol === 'ldap:' || protocol === 'ldaps:') schemes.ldap += 1;
      else schemes.other += 1;
    }
    return Object.freeze({
      certificatePolicies: Object.freeze({
        oids: Object.freeze(retainedPolicies),
        truncated: policies.length > retainedPolicies.length,
      }),
      crlDistributionPoints: Object.freeze({
        total: retainedUris.length,
        ...schemes,
        truncated: uris.length > retainedUris.length,
      }),
      parsed: true,
      partial: policies.length > retainedPolicies.length || uris.length > retainedUris.length,
    });
  } catch {
    return emptyProfile(true);
  }
}
