// Browser-safe collection bounds shared by the network evidence producers,
// the Lookup response trust boundary, and the display projection.
export const MAX_LOOKUP_DNS_RECORDS_PER_TYPE = 16;
export const MAX_LOOKUP_REVERSE_DNS_PTR_RECORDS = 8;
export const TLS_PROFILE_VERSION = 3;
/** The one TLS sample is a TCP handshake to port 443 offering only these ALPN identifiers, so it can never select h3. */
export const LOOKUP_TLS_PORT = 443;
export const LOOKUP_TLS_OFFERED_ALPN = Object.freeze(['h2', 'http/1.1'] as const);
export const MAX_LOOKUP_TLS_CHAIN_CERTIFICATES = 8;
export const MAX_LOOKUP_TLS_ALT_NAMES = 50;
export const MAX_LOOKUP_TLS_NAME_VALUES = 4;
export const MAX_LOOKUP_TLS_FINDINGS = 5;
export const MAX_LOOKUP_TLS_CERTIFICATE_POLICIES = 16;
