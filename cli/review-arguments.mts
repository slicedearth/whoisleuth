import { type ParsedCommandArguments } from './command-argument-grammar.mts';
import { MAX_CASE_CLAIM_GROUP } from '../packages/contracts/investigation-package-limits.mts';
import type { CaseClaimSelection, CaseClaimGroupSelection } from '../lib/case-claim-evidence.mts';
import { CliUsageError } from './errors.mts';
import { CLI_CASE_OPERATIONS, CLI_INDICATOR_OPERATIONS } from './command-reference.mts';
import {
  terminalOptions,
  jsonOutput,
  parseTwoFileComparisonArguments,
  singleInputAction,
  type TerminalOptions,
} from './argument-values.mts';

type VerifyArtifactArguments = {
  action: 'verify-artifact';
  source: string | null;
  passphraseSource: string | null;
  manifestSource: string | null;
  manifestEntryId: string | null;
  package?: true;
  bagit?: true;
  folder?: string;
  claim?: CaseClaimSelection | CaseClaimGroupSelection;
  pickClaim?: true;
  output: 'terminal' | 'json';
  strictExit: boolean;
} & TerminalOptions;

type CaseArguments = {
  action: 'case';
  operation: (typeof CLI_CASE_OPERATIONS)[number];
  source: string | null;
  caseId: string | null;
  domain: string | null;
  title: string | null;
  newIncident: boolean;
  text: string | null;
  noteSource: string | null;
  inputSource: string | null;
  expectedFileDigest: string | null;
  receiptDigest: string | null;
  comparisonReceiptDigest?: string;
  comparisonPackageEntryId?: string;
  comparisonPassphraseSource?: string;
  packageEntryId?: string;
  passphraseSource?: string;
  showValues: boolean;
  browse?: true;
  output: 'terminal' | 'json';
} & TerminalOptions;

type InterchangeReportArguments = {
  action: 'interchange-report';
  source: string | null;
  passphraseSource: string | null;
  output: 'terminal' | 'json';
} & TerminalOptions;

type SourceReportArguments = {
  action: 'source-report';
  source: string | null;
  output: 'terminal' | 'json';
} & TerminalOptions;

type CompareArguments = {
  action: 'compare';
  source: string | null;
  output: 'terminal' | 'json';
} & TerminalOptions;

type PageCompareArguments = {
  action: 'page-compare';
  leftSource: string;
  rightSource: string;
  output: 'terminal' | 'json';
} & TerminalOptions;

type MailReviewArguments = {
  action: 'mail-review';
  source: string | null;
  output: 'terminal' | 'json';
} & TerminalOptions;

type MailHeadersArguments = {
  action: 'mail-headers';
  source: string | null;
  trustedAuthHeaders?: readonly string[];
  output: 'terminal' | 'json';
} & TerminalOptions;

type VerifyDkimArguments = {
  action: 'verify-dkim';
  messageSource: string;
  keySource: string;
  signatureIndex?: number;
  strictExit: boolean;
  output: 'terminal' | 'json';
} & TerminalOptions;

type IntakeArguments = {
  action: 'intake';
  kind: import('../packages/contracts/message-intake.mts').MessageIntakeKind;
  reportedActions: readonly import('../packages/contracts/message-intake.mts').IdentityAction[];
  trustedAuthHeaders?: readonly string[];
  intakeContextSource?: string;
  locateSelected?: boolean;
  pageOrigin?: string;
  source: string | null;
  output: 'terminal' | 'json';
  strictExit: boolean;
} & TerminalOptions;

type ReviewEvidenceArguments = {
  action: 'review-evidence';
  source: string | null;
  mmdbSource: string | null;
  againstLookupSource: string | null;
  intendedChecks?: readonly 'mx'[];
  requiredIntendedChecks?: readonly 'mx'[];
  anchorAt: string | null;
  anchorSignatureSource: string | null;
  anchorCaSource: string | null;
  anchorCaSha256: string | null;
  assistProof?: 'ct' | 'timestamp';
  output: 'terminal' | 'json';
  strictExit: boolean;
} & TerminalOptions;

type BriefArguments = {
  action: 'brief';
  source: string | null;
  output: 'terminal' | 'json';
} & TerminalOptions;

type IndicatorSetArguments = {
  action: 'indicator-set';
  operation: (typeof CLI_INDICATOR_OPERATIONS)[number];
  source: string | null;
  inventorySource?: string;
  previousRuleSource?: string;
  output: 'terminal' | 'json';
} & TerminalOptions;

type CasePackArguments = {
  action: 'case-pack';
  source: string | null;
  output: 'terminal' | 'json';
  audience: 'internal' | 'trusted' | 'public';
  reviewed: true;
} & TerminalOptions;

function parseVerifyArtifactArguments(parsed: ParsedCommandArguments<VerifyArtifactArguments['action']>): VerifyArtifactArguments {
  if (parsed.hasOption('--folder') && parsed.positionalValue('source'))
    throw new CliUsageError('--folder selects its own input; do not also supply a file or stdin marker.');
  const pinIds = parsed.optionValues('--claim-pin');
  if (pinIds.length > MAX_CASE_CLAIM_GROUP || new Set(pinIds).size !== pinIds.length)
    throw new CliUsageError(`Choose up to ${MAX_CASE_CLAIM_GROUP} distinct claim pins from one Case.`);
  const attachmentId = parsed.optionValue('--claim-file')!;
  return {
    action: 'verify-artifact',
    source: parsed.positionalValue('source'),
    passphraseSource: parsed.optionValue('--passphrase-file'),
    manifestSource: parsed.optionValue('--manifest'),
    manifestEntryId: parsed.optionValue('--manifest-entry'),
    ...(parsed.hasOption('--package') ? { package: true as const } : {}),
    ...(parsed.hasOption('--bagit') ? { bagit: true as const } : {}),
    ...(parsed.optionValue('--folder') ? { folder: parsed.optionValue('--folder')! } : {}),
    ...(pinIds.length ? { claim: pinIds.length === 1 ? { pinId: pinIds[0]!, attachmentId } : { pinIds, attachmentId } } : {}),
    ...(parsed.hasOption('--pick-claim') ? { pickClaim: true as const } : {}),
    output: jsonOutput(parsed),
    strictExit: parsed.hasOption('--strict-exit'),
    ...terminalOptions(parsed),
  };
}

function parseCaseArguments(parsed: ParsedCommandArguments<CaseArguments['action']>): CaseArguments {
  const operation = parsed.positionalValue('operation') as (typeof CLI_CASE_OPERATIONS)[number];
  const source = parsed.positionalValue('source');
  const domain = parsed.optionValue('--domain');
  const caseId = parsed.optionValue('--case-id');
  const title = parsed.optionValue('--title');
  const newIncident = parsed.hasOption('--new-incident');
  const text = parsed.optionValue('--text');
  const noteSource = parsed.optionValue('--note-file');
  const inputSource = parsed.optionValue('--input');
  const expectedFileDigest = parsed.optionValue('--expect-file-digest');
  const receiptDigest = parsed.optionValue('--receipt-digest');
  const packageEntryId = parsed.optionValue('--manifest-entry');
  const passphraseSource = parsed.optionValue('--passphrase-file');
  const comparisonReceiptDigest = parsed.optionValue('--comparison-receipt-digest');
  const comparisonPackageEntryId = parsed.optionValue('--comparison-manifest-entry');
  const comparisonPassphraseSource = parsed.optionValue('--comparison-passphrase-file');
  const showValues = parsed.hasOption('--show-values');
  const browse = parsed.hasOption('--browse');
  if (source === '-' || inputSource === '-' || noteSource === '-')
    throw new CliUsageError('Case operations require selected files, not stdin.');
  if (operation !== 'open' && !source) throw new CliUsageError(`${operation} requires a Case file.`);
  if (operation !== 'compare' && (receiptDigest !== null || showValues))
    throw new CliUsageError('--receipt-digest and --show-values belong to case compare.');
  if (operation !== 'compare' && browse) throw new CliUsageError('--browse belongs to case compare.');
  if (operation !== 'compare' && (packageEntryId !== null || passphraseSource !== null))
    throw new CliUsageError('--manifest-entry and --passphrase-file belong to case compare with a baseline package.');
  if (operation !== 'compare' && (comparisonReceiptDigest !== null || comparisonPackageEntryId !== null || comparisonPassphraseSource !== null))
    throw new CliUsageError('Comparison receipt and evidence package options belong to case compare.');
  if (operation === 'compare') {
    if (!inputSource) throw new CliUsageError('case compare requires the comparison file with --input.');
    if (parsed.hasOption('--output') || caseId || domain || title || newIncident || text !== null || noteSource !== null || expectedFileDigest !== null)
      throw new CliUsageError('case compare is read-only. Choose a baseline and a comparison file without mutation options.');
    for (const [flag, digest] of [['--receipt-digest', receiptDigest], ['--comparison-receipt-digest', comparisonReceiptDigest]] as const) {
      if (digest !== null && !/^[a-f0-9]{64}$/u.test(digest))
        throw new CliUsageError(`${flag} requires the 64 lowercase hexadecimal characters recorded on the delivery receipt.`);
    }
    if (passphraseSource === '-') throw new CliUsageError('--passphrase-file requires a separate local file.');
    if (comparisonPassphraseSource === '-') throw new CliUsageError('--comparison-passphrase-file requires a separate local file.');
    return {
      action: 'case', operation, source, caseId, domain, title, newIncident, text, noteSource, inputSource, expectedFileDigest,
      receiptDigest, showValues, ...(packageEntryId === null ? {} : { packageEntryId }),
      ...(passphraseSource === null ? {} : { passphraseSource }),
      ...(comparisonReceiptDigest === null ? {} : { comparisonReceiptDigest }),
      ...(comparisonPackageEntryId === null ? {} : { comparisonPackageEntryId }),
      ...(comparisonPassphraseSource === null ? {} : { comparisonPassphraseSource }),
      ...(browse ? { browse: true as const } : {}), output: jsonOutput(parsed), ...terminalOptions(parsed),
    };
  }
  if (operation !== 'show' && !parsed.hasOption('--output'))
    throw new CliUsageError('Case mutations require --output; nothing was changed.');
  if (operation === 'open' && !domain) throw new CliUsageError('case open requires --domain.');
  if (operation !== 'open' && (title || newIncident))
    throw new CliUsageError('--title and --new-incident belong to case open.');
  if (newIncident && (!title || caseId))
    throw new CliUsageError(
      '--new-incident requires a distinguishing --title and cannot select an existing --case-id.',
    );
  if (operation === 'note' ? text === null && !noteSource : text !== null || noteSource !== null) {
    throw new CliUsageError('Only case note accepts and requires --text or --note-file.');
  }
  if (
    ['pin', 'link', 'withdraw-link', 'assess', 'recheck', 'incident-link', 'action', 'action-event', 'recheck-question', 'close-object'].includes(operation)
      ? !inputSource
      : inputSource !== null
  ) {
    throw new CliUsageError(
      'This Case mutation requires --input; show, open and note do not accept it.',
    );
  }
  if (expectedFileDigest !== null && (!source || !/^sha256:[a-f0-9]{64}$/u.test(expectedFileDigest))) {
    throw new CliUsageError(
      '--expect-file-digest requires a source file and sha256:<64 lowercase hexadecimal characters>.',
    );
  }
  return {
    action: 'case',
    operation,
    source,
    caseId,
    domain,
    title,
    newIncident,
    text,
    noteSource,
    inputSource,
    expectedFileDigest,
    receiptDigest,
    showValues,
    output: jsonOutput(parsed),
    ...terminalOptions(parsed),
  };
}

export const REVIEW_ARGUMENT_PARSERS = Object.freeze({
  'verify-artifact': parseVerifyArtifactArguments,
  'interchange-report': (parsed: ParsedCommandArguments<InterchangeReportArguments['action']>): InterchangeReportArguments => ({
    action: 'interchange-report',
    source: parsed.positionalValue('source'),
    passphraseSource: parsed.optionValue('--passphrase-file'),
    output: jsonOutput(parsed),
    ...terminalOptions(parsed),
  }),
  'source-report': (parsed: ParsedCommandArguments<SourceReportArguments['action']>): SourceReportArguments =>
    singleInputAction('source-report', parsed),
  compare: (parsed: ParsedCommandArguments<CompareArguments['action']>): CompareArguments => singleInputAction('compare', parsed),
  'page-compare': (parsed: ParsedCommandArguments<PageCompareArguments['action']>): PageCompareArguments => ({
    action: 'page-compare',
    ...parseTwoFileComparisonArguments(parsed, 'page-compare'),
  }),
  'mail-review': (parsed: ParsedCommandArguments<MailReviewArguments['action']>): MailReviewArguments =>
    singleInputAction('mail-review', parsed),
  'mail-headers': (parsed: ParsedCommandArguments<MailHeadersArguments['action']>): MailHeadersArguments => ({
    ...singleInputAction('mail-headers', parsed),
    ...(parsed.hasOption('--trusted-auth-header')
      ? { trustedAuthHeaders: parsed.optionValues('--trusted-auth-header') }
      : {}),
  }),
  'verify-dkim': (parsed: ParsedCommandArguments<VerifyDkimArguments['action']>): VerifyDkimArguments => ({
    action: 'verify-dkim',
    messageSource: parsed.positionalValue('message')!,
    keySource: parsed.positionalValue('key')!,
    ...(parsed.hasOption('--signature-index') ? { signatureIndex: Number(parsed.optionValue('--signature-index')) } : {}),
    strictExit: parsed.hasOption('--strict-exit'),
    output: jsonOutput(parsed),
    ...terminalOptions(parsed),
  }),
  intake: (parsed: ParsedCommandArguments<IntakeArguments['action']>): IntakeArguments => ({
    action: 'intake',
    kind: parsed.positionalValue(
      'kind',
    ) as import('../packages/contracts/message-intake.mts').MessageIntakeKind,
    reportedActions: parsed.optionValues(
      '--reported-action',
    ) as readonly import('../packages/contracts/message-intake.mts').IdentityAction[],
    ...(parsed.hasOption('--intake-context') ? { intakeContextSource: parsed.optionValue('--intake-context')! } : {}),
    ...(parsed.hasOption('--locate-selected') ? { locateSelected: true } : {}),
    ...(parsed.hasOption('--page-origin') ? { pageOrigin: parsed.optionValue('--page-origin')! } : {}),
    ...(parsed.hasOption('--trusted-auth-header')
      ? { trustedAuthHeaders: parsed.optionValues('--trusted-auth-header') }
      : {}),
    source: parsed.positionalValue('source'),
    output: jsonOutput(parsed),
    strictExit: parsed.hasOption('--strict-exit'),
    ...terminalOptions(parsed),
  }),
  'review-evidence': (parsed: ParsedCommandArguments<ReviewEvidenceArguments['action']>): ReviewEvidenceArguments => ({
    action: 'review-evidence',
    source: parsed.positionalValue('source'),
    mmdbSource: parsed.optionValue('--mmdb'),
    againstLookupSource: parsed.optionValue('--against-lookup'),
    ...(parsed.hasOption('--check-intended') ? { intendedChecks: [parsed.optionValue('--check-intended') as 'mx'] } : {}),
    ...(parsed.hasOption('--require-intended') ? { requiredIntendedChecks: [parsed.optionValue('--require-intended') as 'mx'] } : {}),
    anchorAt: parsed.optionValue('--anchor-at'),
    anchorSignatureSource: parsed.optionValue('--anchor-signature'),
    anchorCaSource: parsed.optionValue('--anchor-ca'),
    anchorCaSha256: parsed.optionValue('--anchor-ca-sha256'),
    ...(parsed.hasOption('--assist-proof') ? { assistProof: parsed.optionValue('--assist-proof') as 'ct' | 'timestamp' } : {}),
    output: jsonOutput(parsed),
    strictExit: parsed.hasOption('--strict-exit'),
    ...terminalOptions(parsed),
  }),
  brief: (parsed: ParsedCommandArguments<BriefArguments['action']>): BriefArguments => singleInputAction('brief', parsed),
  case: parseCaseArguments,
  'indicator-set': (parsed: ParsedCommandArguments<IndicatorSetArguments['action']>): IndicatorSetArguments => {
    const operation = parsed.positionalValue('operation') as IndicatorSetArguments['operation'];
    const source = parsed.positionalValue('source');
    const inventorySource = parsed.optionValue('--inventory');
    const previousRuleSource = parsed.optionValue('--previous');
    if (operation === 'impact') {
      if (!source || source === '-' || !inventorySource || inventorySource === '-' || parsed.hasOption('--output') || parsed.hasOption('--force'))
        throw new CliUsageError('indicator-set impact requires selected rules and --inventory files. It reports to standard output only.');
      if (previousRuleSource === '-') throw new CliUsageError('--previous requires a selected earlier DNS rule file.');
    } else if (inventorySource) throw new CliUsageError('--inventory applies only to indicator-set impact.');
    else if (previousRuleSource) throw new CliUsageError('--previous applies only to indicator-set impact.');
    return { action: 'indicator-set', operation, source, ...(inventorySource ? { inventorySource } : {}),
      ...(previousRuleSource ? { previousRuleSource } : {}), output: jsonOutput(parsed), ...terminalOptions(parsed) };
  },
  'case-pack': (parsed: ParsedCommandArguments<CasePackArguments['action']>): CasePackArguments => ({
    action: 'case-pack',
    source: parsed.positionalValue('source'),
    output: jsonOutput(parsed),
    audience: parsed.optionValue('--audience') as 'internal' | 'trusted' | 'public',
    reviewed: true,
    ...terminalOptions(parsed),
  }),
});
