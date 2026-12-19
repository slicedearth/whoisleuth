import type { MailAuthenticationReview } from './mail-authentication.mts';
import type { DocumentReview } from './document-intake.mts';
import type { HarReview } from './har-review.mts';
import type { IdentityEventReview } from './identity-events.mts';

export const INTAKE_CONTEXT_SCHEMA = 'whoisleuth.intake-context';
export const MESSAGE_INTAKE_SCHEMA = 'whoisleuth.message-intake';
export const MESSAGE_INTAKE_VERSION = 2;
export const MESSAGE_INTAKE_LEGACY_VERSION = 1;
export const MESSAGE_INTAKE_KINDS = ['text', 'email', 'calendar', 'qr', 'pdf', 'docx', 'har', 'identity'] as const;
export type MessageIntakeKind = typeof MESSAGE_INTAKE_KINDS[number];
export const MESSAGE_INTAKE_INPUTS = {
  text: { label: 'Pasted text or links', accept: '.txt,text/plain', binary: false },
  email: { label: 'Email (.eml, including nested messages)', accept: '.eml,message/rfc822', binary: false },
  calendar: { label: 'Calendar invitation (.ics)', accept: '.ics,text/calendar', binary: false },
  qr: { label: 'QR image (still PNG)', accept: '.png,image/png', binary: true },
  pdf: { label: 'PDF document', accept: '.pdf,application/pdf', binary: true },
  docx: { label: 'Word document (.docx)', accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document', binary: true },
  har: { label: 'HTTP archive (.har)', accept: '.har,application/json', binary: false },
  identity: { label: 'Identity events (selected JSON)', accept: '.json,application/json', binary: false },
} as const satisfies Record<MessageIntakeKind, Readonly<{ label: string; accept: string; binary: boolean }>>;
export const IDENTITY_ACTIONS = [
  { id: 'opened_link', label: 'Opened the link' },
  { id: 'entered_password', label: 'Entered a password' },
  { id: 'approved_signin', label: 'Approved a sign-in or MFA request' },
  { id: 'granted_consent', label: 'Granted application consent' },
  { id: 'entered_device_code', label: 'Entered a device code' },
  { id: 'executed_command', label: 'Ran a command or installed software' },
] as const;
export type IdentityAction = typeof IDENTITY_ACTIONS[number]['id'];
export type IdentityReviewStep = Readonly<{ id: string; title: string; detail: string }>;
// Byte admission, extraction work and decoded pixels are independent bounds.
export const MAX_MESSAGE_INTAKE_BYTES = 16 * 1024 * 1024;
export const MAX_MESSAGE_BATCH_FILES = 12;
export const MAX_MESSAGE_BATCH_GROUPS = 25;
export const MAX_MESSAGE_PARTS = 256;
export const MAX_MESSAGE_DEPTH = 12;
export const MAX_MESSAGE_HTML_NODES = 50_000;
export const MAX_INTAKE_LINKS = 512;
export const MAX_INTAKE_URL_LENGTH = 8_192;
export const MAX_EMBEDDED_LINK_DEPTH = 8;
export const MAX_AUTH_SCOPES = 64;
export const MAX_INTAKE_INDICATORS = 512;
export const MAX_INTAKE_INDICATOR_CANDIDATES = 4_096;
export const INTAKE_DISTRIBUTION_CHANNELS = ['email', 'sms', 'messaging', 'social', 'advertisement', 'website', 'document', 'other', 'unknown'] as const;
export type IntakeDistributionContext = Readonly<{
  channel: typeof INTAKE_DISTRIBUTION_CHANNELS[number];
  observedAt: string | null;
  sourceLabel: string;
  reference: string | null;
  observerLabel: string | null;
  vantageLabel: string | null;
}>;
export type IntakeIndicatorLocation = Readonly<{ partId: string; page: number | null }>;
export type IntakeIndicator = Readonly<{
  id: string;
  kind: 'ipv4' | 'ipv6' | 'md5' | 'sha1' | 'sha256';
  value: string;
  source: 'text' | 'calendar' | 'document_text';
  location: IntakeIndicatorLocation;
  basis: 'literal_text';
}>;

export const INTAKE_TEXT_BASES = ['supplied_text', 'manual_transcription', 'ocr_text', 'unknown'] as const;
export const INTAKE_PHONE_ROLES = ['advertised_support_contact', 'sender_or_caller_id_claim', 'unknown'] as const;
export type IntakeEvidenceDeclaration = Readonly<{
  sourceLabel: string;
  observedAt: string | null;
  basis: typeof INTAKE_TEXT_BASES[number];
}>;
export type IntakePhoneDeclaration = IntakeEvidenceDeclaration & Readonly<{
  role: typeof INTAKE_PHONE_ROLES[number];
  countryCallingCode: string | null;
}>;
export type IntakePhoneCandidate = Readonly<{
  id: string; original: string; start: number; end: number;
  canonical: string | null; extension: string | null;
  state: 'international_candidate' | 'national_ambiguous' | 'unsupported';
  issues: readonly string[];
}>;
/** Offsets index the exact UTF-8 decoded input, including a leading BOM, in UTF-16 code units. */
export type IntakePhoneReview = Readonly<{
  version: 1; sourceDigestSha256: string; sourceTextLength: number;
  offsetUnit: 'utf16_code_unit'; state: 'reviewed' | 'partial';
  candidatesReviewed: number; candidates: readonly IntakePhoneCandidate[];
}>;
export type IntakeSelectedPhone = Readonly<{
  canonical: string | null; extension: string | null;
  state: 'international_candidate' | 'national_ambiguous' | 'country_context_conflict';
  declaration: IntakePhoneDeclaration;
  occurrences: readonly Readonly<{ original: string; start: number; end: number }>[];
}>;
export type IntakeDestinationProjection = Readonly<{
  state: 'parsed' | 'missing' | 'unsupported';
  hostname: string | null; origin: string | null; registrationDomain: string | null;
  hasPrivateLocation: boolean; normalisation: readonly string[];
}>;
export type IntakeDestinationDeclaration = IntakeEvidenceDeclaration & Readonly<{
  role: 'displayed_claim' | 'claimed_landing' | 'supplied_redirect';
}>;
export type IntakeDestinationPair = Readonly<{
  displayed: IntakeDestinationProjection;
  destination: IntakeDestinationProjection;
  displayedDeclaration: IntakeDestinationDeclaration;
  destinationDeclaration: IntakeDestinationDeclaration;
  state: 'same_host' | 'different_host' | 'insufficient_evidence';
}>;
export type IntakeSelectedEvidence = Readonly<{
  version: 1; sourceDigestSha256: string; sourceTextLength: number | null;
  phoneCoverage: Readonly<{ state: 'reviewed' | 'partial' | 'not_reviewed'; candidatesReviewed: number; candidatesShown: number }>;
  offsetUnit: 'utf16_code_unit'; phones: readonly IntakeSelectedPhone[];
  destinationPair: IntakeDestinationPair | null; limitations: readonly string[];
}>;

export type AuthorisationLinkReview = Readonly<{
  kind: 'authorisation_parameters' | 'device_code_reference';
  clientId: string | null;
  scopes: readonly string[];
  redirectOrigin: string | null;
  responseTypes: readonly string[];
  prompt: readonly string[];
  duplicateParameters: readonly string[];
  omittedParameters: boolean;
}>;
export type IntakeLink = Readonly<{
  id: string;
  origin: string;
  hostname: string;
  registrationDomain: string | null;
  source: 'text' | 'html_link' | 'html_form' | 'html_frame' | 'calendar' | 'qr' | 'embedded_parameter' | 'document_text' | 'document_link' | 'document_qr' | 'har_request';
  location?: Readonly<{ partId: string; page: number | null }>;
  parentId: string | null;
  displayedHostname: string | null;
  displayedDestination: 'same_host' | 'different_host' | 'not_a_hostname';
  hasPrivateLocation: boolean;
  authorisation: AuthorisationLinkReview | null;
}>;
/** Exact values exist only in the transient review, never in its saved report. */
/**
 * Transient only, never part of the report: the exact admitted URL and, for an authorisation link, whether its own
 * scope declaration was stated once and every token was retained.
 */
export type SignInInputField = 'origin' | 'tenant' | 'client_id' | 'redirect_uri' | 'scope';
export type IntakeTarget = Readonly<{ id: string; exactUrl: string; scopesComplete?: boolean; ambiguousSignInFields?: readonly SignInInputField[] }>;
export const MESSAGE_ACTION_HINTS = ['clipboard_instruction', 'shell_instruction', 'verification_prompt', 'device_code_instruction', 'consent_instruction'] as const;
export type MessageActionHint = typeof MESSAGE_ACTION_HINTS[number];
export type MessageIdentity = Readonly<{ part: number; role: 'from' | 'reply_to' | 'return_path' | 'dkim' | 'authentication_service'; domain: string }>;
export type MessageAuthenticationClaim = Readonly<{ part: number; method: 'spf' | 'dkim' | 'dmarc' | 'arc'; result: string }>;
type MessageIntakeReportFields = Readonly<{
  schema: typeof MESSAGE_INTAKE_SCHEMA;
  reviewedAt: string;
  source: Readonly<{ kind: MessageIntakeKind; digestSha256: string; byteLength: number }>;
  coverage: Readonly<{ state: 'reviewed' | 'partial'; reviewedParts: number; unreviewedAttachments: number; rejectedLinks: number; boundsReached: readonly string[] }>;
  identities: readonly MessageIdentity[];
  authenticationClaims: readonly MessageAuthenticationClaim[];
  authenticationReview: MailAuthenticationReview;
  messageParts: readonly Readonly<{ part: number; parentPart: number | null; digestSha256: string; byteLength: number }>[];
  documentReview?: DocumentReview;
  harReview?: HarReview;
  identityEventReview?: IdentityEventReview;
  links: readonly IntakeLink[];
  actionHints: readonly MessageActionHint[];
  identityRecovery: Readonly<{ reportedActions: readonly IdentityAction[]; nextSteps: readonly IdentityReviewStep[] }>;
}>;
export type LegacyMessageIntakeReport = MessageIntakeReportFields & Readonly<{ schemaVersion: typeof MESSAGE_INTAKE_LEGACY_VERSION }>;
export type CurrentMessageIntakeReport = MessageIntakeReportFields & Readonly<{
  schemaVersion: typeof MESSAGE_INTAKE_VERSION;
  indicators: readonly IntakeIndicator[];
  indicatorCoverage: Readonly<{ state: 'reviewed' | 'partial' | 'not_reviewed'; candidatesReviewed: number }>;
  distributionContext: IntakeDistributionContext | null;
  selectedEvidence?: IntakeSelectedEvidence;
}>;
export type MessageIntakeReport = LegacyMessageIntakeReport | CurrentMessageIntakeReport;
export type MessageIntakeResult = Readonly<{ report: MessageIntakeReport; targets: readonly IntakeTarget[]; phoneReview?: IntakePhoneReview }>;
