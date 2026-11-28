import { MAX_MESSAGE_INTAKE_BYTES } from './message-intake.mts';

export const DKIM_VERIFICATION_SCHEMA = 'whoisleuth.dkim-verification';
export const DKIM_VERIFICATION_VERSION = 1;
export const MAX_DKIM_KEY_BYTES = 4_096;
export const MAX_DKIM_MESSAGE_BYTES = MAX_MESSAGE_INTAKE_BYTES;
export const MAX_DKIM_SIGNATURES = 16;
export type DkimScope = Readonly<{ signingDomain: string; selector: string }>;
export type DkimCheck = 'match' | 'mismatch' | 'not_checked';
export type DkimVerification = Readonly<{
  schema: typeof DKIM_VERIFICATION_SCHEMA; schemaVersion: typeof DKIM_VERIFICATION_VERSION;
  state: 'matches_supplied_key' | 'mismatch' | 'unavailable';
  reason: string | null; signatureCount: number; signatureIndex: number | null;
  scope: DkimScope | null; messageDigestSha256: string;
  signedHeaders: readonly Readonly<{ name: string; position: number }>[];
  body: DkimCheck; headers: DkimCheck;
}>;
export const DKIM_VERIFICATION_STATES = {
  matches_supplied_key: 'Matches supplied key and body digest',
  mismatch: 'Signature or body digest does not match',
  unavailable: 'Verification unavailable',
} as const satisfies Record<DkimVerification['state'], string>;
