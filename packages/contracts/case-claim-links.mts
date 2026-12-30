/** A separate analyst selection. The Case and its encrypted container stay unchanged. */
export const CASE_CLAIM_LINKS_SCHEMA = 'whoisleuth.case-claim-links';
export const CASE_CLAIM_LINKS_VERSION = 1;
export const MAX_CASE_CLAIM_LINKS_BYTES = 8 * 1024;
export const CASE_CLAIM_LINKS_KEYS = ['schema', 'version', 'bindingSha256', 'links'] as const;
