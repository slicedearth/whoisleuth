import type { CliArguments } from './arguments.mts';
import { runIntakeCommand } from './intake-command.mts';
import { runIndicatorSetCommand } from './indicator-set-command.mts';
import { CONTEXT_REVIEW_KINDS } from '../packages/contracts/context-review.mts';
import { decodeBoundedUtf8, readBoundedRegularFile } from '../lib/bounded-file.mts';
import { DKIM_VERIFICATION_STATES, MAX_DKIM_KEY_BYTES, MAX_DKIM_MESSAGE_BYTES, type DkimVerification } from '../packages/contracts/dkim-verification.mts';
import { MAX_ENCRYPTED_INVESTIGATION_PACKAGE_BYTES } from '../packages/contracts/investigation-package-limits.mts';
import { verifyOfflineInvestigationFolder, verifyOfflineInvestigationPackage } from './investigation-package-review.mts';
import { readInvestigationFolder } from './investigation-folder.mts';
import { readBagItFolder } from './bagit-folder.mts';
import { verifyOfflineBagIt } from './bagit-review.mts';
import { MAX_BAGIT_ZIP_BYTES } from '../packages/interchange/bagit.mts';
import {
  MAX_OFFLINE_ARTIFACT_BYTES,
  formatOfflineArtifactVerification,
  isCompleteOfflineArtifactVerification,
  UnsupportedOfflineArtifactError,
  verifyOfflineArtifact,
} from './artifact-verify.mts';
import { MAX_CASE_PACK_INPUT_BYTES, buildCliCasePack, formatCliCasePack } from './case-pack.mts';
import {
  MAX_COMPARE_INPUT_BYTES,
  compareLookupDocument,
  parseCliLookupDocument,
} from './compare.mts';
import { boundedCliErrorMessage, CliReviewError, CliUsageError } from './errors.mts';
import { InvalidJsonTextError } from '../packages/analysis/bounded-json.mts';
import { ArtifactIntegrityError } from '../packages/evidence/artifact-integrity.mts';
import { LOCAL_MMDB_REVIEW_SCHEMA, LOCAL_MMDB_REVIEW_VERSION } from './local-mmdb-review.mts';
import EXIT_CODES from './exit-codes.mts';
import {
  MAX_OFFLINE_EVIDENCE_INPUT_BYTES,
  buildOfflineEvidenceReviewWithLocalResources,
  formatOfflineEvidenceReview,
} from './offline-evidence-review.mts';
import { buildCliLookupBrief, formatCliLookupBrief } from './lookup-brief.mts';
import { runCaseCommand } from './case-command.mts';
import {
  MAX_MAIL_REVIEW_INPUT_BYTES,
  buildCliMailReview,
  formatCliMailReview,
} from './mail-review.mts';
import {
  MAX_MAIL_HEADER_INPUT_BYTES,
  buildCliMailHeaderReview,
  formatCliMailHeaderReview,
} from './mail-header-review.mts';
import { buildCliPageComparison, formatCliPageComparison } from './page-compare.mts';
import {
  MAX_SOURCE_RELIABILITY_INPUT_BYTES,
  buildSourceReliabilityReport,
  formatSourceReliabilityReport,
} from './source-reliability.mts';
import {
  buildInterchangeFidelityReport,
  formatInterchangeFidelityReport,
} from './interchange-report.mts';
import {
  buildCliCompareDocument,
  formatJsonDocument,
} from './formatters/json.mts';
import { formatTerminalCompare } from './formatters/terminal.mts';
import type { CliCommandContext } from './runner-types.mts';
import type { CaseCommandDependencies } from './case-command.mts';
import type { IntakeCommandDependencies } from './intake-command.mts';
import type { IndicatorSetCommandDependencies } from './indicator-set-command.mts';
import { MAX_SAVED_LOOKUP_INPUT_BYTES } from './saved-lookup.mts';
import { REVIEW_INLINE_COMMANDS } from './inline-command-families.mts';
import { readAssistedProofInput } from './selected-proof-input.mts';
import { assertClaimPickerAvailable, createClaimPicker } from './claim-picker.mts';

import { runDiscriminatedCommandHandler, type DiscriminatedCommandHandlerMap } from './discriminated-command-handlers.mts';

export type ReviewCommandDependencies = CaseCommandDependencies & IntakeCommandDependencies & IndicatorSetCommandDependencies & {
  proofQuestion?: (prompt: string) => Promise<string>;
  /** Test seam for --pick-claim answers; the terminal is used otherwise. */
  claimQuestion?: (prompt: string) => Promise<string>;
  readArtifactInput?: (source?: string | null) => string | Promise<string>;
  readBinaryArtifactInput?: (source: string) => Uint8Array | Promise<Uint8Array>;
  readSourceReliabilityInput?: (source?: string | null) => string | Promise<string>;
  readCompareInput?: (source?: string | null) => string | Promise<string>;
  loadRegistryComparison?: () => Promise<typeof import('../lib/registry-comparison.mts')>;
  readDiffInput?: (source: string) => string | Promise<string>;
  readMailReviewInput?: (source?: string | null) => string | Promise<string>;
  readMailHeaderInput?: (source?: string | null) => string | Promise<string>;
};

type ReviewInlineCommand = typeof REVIEW_INLINE_COMMANDS[number];
type ReviewCommandArguments = Extract<CliArguments, { action: ReviewInlineCommand }>;

/** Readers retain their command-specific bounds and injection points. Only
 * usage-error presentation and empty-input handling are shared. */
async function readReviewInput(
  read: () => Promise<string>,
  label: string,
  emptyMessage?: string,
): Promise<string> {
  let input: string;
  try { input = await read(); }
  catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read ${label}: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  if (emptyMessage && !input.trim()) throw new CliUsageError(emptyMessage);
  return input;
}

function writeReviewReport<T>(
  context: CliCommandContext,
  args: Readonly<{ quiet: boolean; output: string; color: boolean }>,
  report: T,
  format: (report: T) => string,
): void {
  if (!args.quiet) context.writeStdout(args.output === 'json'
    ? formatJsonDocument(report)
    : context.terminal(format(report), args.color));
}

async function runVerifyArtifactCommand(
  args: Extract<ReviewCommandArguments, { action: 'verify-artifact' }>,
  dependencies: ReviewCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Artefact verification');
  if (args.folder) {
    let files: Map<string, Uint8Array>;
    try { files = await (args.bagit ? readBagItFolder : readInvestigationFolder)(args.folder, dependencies.signal); }
    catch (cause) {
      dependencies.signal?.throwIfAborted();
      if (!(cause instanceof TypeError)) throw new CliUsageError('The selected folder is unavailable or could not be read.', 'input_unavailable');
      throw new CliUsageError('The selected folder is unavailable or does not meet the evidence folder requirements.');
    }
    const report = args.bagit ? await verifyOfflineBagIt(files) : await verifyOfflineInvestigationFolder(files, args.claim);
    dependencies.signal?.throwIfAborted();
    writeReviewReport(context, args, report, formatOfflineArtifactVerification);
    return args.strictExit && !isCompleteOfflineArtifactVerification(report) ? EXIT_CODES.PARTIAL_FAILURE : EXIT_CODES.SUCCESS;
  }
  if (args.package) {
    if (!args.source || args.source === '-') throw new CliUsageError('--package requires a selected ZIP file; binary stdin is not accepted.');
    const pickerOptions = { output: context.stderr, ...(dependencies.signal ? { signal: dependencies.signal } : {}),
      ...(dependencies.claimQuestion ? { question: dependencies.claimQuestion } : {}) };
    if (args.pickClaim) assertClaimPickerAvailable(pickerOptions);
    let bytes: Uint8Array;
    try {
      bytes = dependencies.readBinaryArtifactInput ? await dependencies.readBinaryArtifactInput(args.source)
        : await readBoundedRegularFile(args.source, { maximumBytes: args.bagit ? MAX_BAGIT_ZIP_BYTES : MAX_ENCRYPTED_INVESTIGATION_PACKAGE_BYTES, minimumBytes: 22, label: 'Investigation package', ...(dependencies.signal ? { signal: dependencies.signal } : {}) });
    } catch (error) {
      if (error instanceof CliUsageError) throw error;
      throw new CliUsageError(`Could not read package input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
    }
    const passphrase = args.passphraseSource ? await context.readPassphraseSource(args.passphraseSource) : undefined;
    const report = args.bagit ? await verifyOfflineBagIt(bytes)
      : await verifyOfflineInvestigationPackage(bytes, passphrase, args.pickClaim ? createClaimPicker(pickerOptions) : args.claim);
    dependencies.signal?.throwIfAborted();
    writeReviewReport(context, args, report, formatOfflineArtifactVerification);
    return args.strictExit && !isCompleteOfflineArtifactVerification(report) ? EXIT_CODES.PARTIAL_FAILURE : EXIT_CODES.SUCCESS;
  }
  const input = await readReviewInput(
    async () => dependencies.readArtifactInput
      ? await dependencies.readArtifactInput(args.source)
      : await context.readInput(args.source, MAX_OFFLINE_ARTIFACT_BYTES, 'Artefact input'),
    'artefact input',
    'verify-artifact requires one JSON file or an artefact on stdin.',
  );

  const passphrase = args.passphraseSource ? await context.readPassphraseSource(args.passphraseSource) : null;
  let manifest: Readonly<{ raw: string; entryId: string }> | null = null;
  if (args.manifestSource && args.manifestEntryId) {
    let raw: string;
    try {
      raw = dependencies.readArtifactInput
        ? await dependencies.readArtifactInput(args.manifestSource)
        : await context.readInput(args.manifestSource, MAX_OFFLINE_ARTIFACT_BYTES, 'Investigation manifest input');
    } catch (error) {
      if (error instanceof CliUsageError) throw error;
      throw new CliUsageError(`Could not read investigation manifest input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
    }
    if (!raw.trim()) throw new CliUsageError('The investigation manifest input is empty.');
    manifest = Object.freeze({ raw, entryId: args.manifestEntryId });
  }

  const report = await verifyOfflineArtifact(input, { passphrase, manifest }).catch((error: unknown) => {
    if (error instanceof InvalidJsonTextError) throw new CliReviewError(error.reason === 'duplicate'
      ? 'Found a duplicate JSON key. Request an unambiguous export.'
      : 'Found invalid JSON. Check for a truncated file or export it again.');
    if (error instanceof UnsupportedOfflineArtifactError) throw new CliReviewError('Found an unsupported schema or version. Check the export type and verifier version.');
    if (error instanceof ArtifactIntegrityError) throw new CliReviewError('An integrity check failed. Compare with the original export before relying on this copy.');
    if (error instanceof TypeError) throw new CliReviewError('Could not verify the document structure or limits. Check the file format and export it again.');
    throw error;
  });
  writeReviewReport(context, args, report, formatOfflineArtifactVerification);
  return args.strictExit && !isCompleteOfflineArtifactVerification(report)
    ? EXIT_CODES.PARTIAL_FAILURE
    : EXIT_CODES.SUCCESS;
}

async function runInterchangeReportCommand(
  args: Extract<ReviewCommandArguments, { action: 'interchange-report' }>,
  dependencies: ReviewCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Interchange fidelity report');
  const input = await readReviewInput(
    async () => dependencies.readArtifactInput
      ? await dependencies.readArtifactInput(args.source)
      : await context.readInput(args.source, MAX_OFFLINE_ARTIFACT_BYTES, 'Interchange input'),
    'interchange input',
    'interchange-report requires one JSON file or an artefact on stdin.',
  );
  const passphrase = args.passphraseSource ? await context.readPassphraseSource(args.passphraseSource) : null;
  const report = await buildInterchangeFidelityReport(input, {
    generatedAt: context.now(),
    passphrase,
  });
  writeReviewReport(context, args, report, formatInterchangeFidelityReport);
  return EXIT_CODES.SUCCESS;
}

async function runSourceReportCommand(
  args: Extract<ReviewCommandArguments, { action: 'source-report' }>,
  dependencies: ReviewCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Source reliability report');
  const input = await readReviewInput(
    async () => dependencies.readSourceReliabilityInput
      ? await dependencies.readSourceReliabilityInput(args.source)
      : await context.readInput(args.source, MAX_SOURCE_RELIABILITY_INPUT_BYTES, 'Source reliability input'),
    'source reliability input',
    'source-report requires one JSON file or lookup documents on stdin.',
  );
  const report = buildSourceReliabilityReport(input, context.now());
  writeReviewReport(context, args, report, formatSourceReliabilityReport);
  return EXIT_CODES.SUCCESS;
}

async function runCompareCommand(
  args: Extract<ReviewCommandArguments, { action: 'compare' }>,
  dependencies: ReviewCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Registry comparison');
  const input = await readReviewInput(
    async () => dependencies.readCompareInput
      ? await dependencies.readCompareInput(args.source)
      : await context.readInput(args.source, MAX_COMPARE_INPUT_BYTES, 'Comparison input'),
    'comparison input',
    'compare requires one lookup JSON file or a lookup document on stdin.',
  );
  const parsed = parseCliLookupDocument(input);
  const loadComparison = dependencies.loadRegistryComparison || (() => import('../lib/registry-comparison.mts'));
  const comparisonModule = await loadComparison();
  const result = compareLookupDocument(
    parsed,
    comparisonModule.compareRegistrySources,
    comparisonModule.compareRdapPublications,
  );
  const document = buildCliCompareDocument(result, context.now());
  writeReviewReport(context, args, document, formatTerminalCompare);
  return EXIT_CODES.SUCCESS;
}

async function runPageCompareCommand(
  args: Extract<ReviewCommandArguments, { action: 'page-compare' }>,
  dependencies: ReviewCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Static page comparison');
  const readDiffInput = dependencies.readDiffInput
    || ((source: string) => context.readInput(source, MAX_SAVED_LOOKUP_INPUT_BYTES, 'Page comparison input'));
  let leftInput: string;
  let rightInput: string;
  try {
    [leftInput, rightInput] = await Promise.all([
      readDiffInput(args.leftSource),
      readDiffInput(args.rightSource),
    ]);
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read page comparison input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  const document = buildCliPageComparison(leftInput, rightInput, context.now());
  writeReviewReport(context, args, document, formatCliPageComparison);
  return EXIT_CODES.SUCCESS;
}

async function runMailReviewCommand(
  args: Extract<ReviewCommandArguments, { action: 'mail-review' }>,
  dependencies: ReviewCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Passive mail review');
  const input = await readReviewInput(
    async () => dependencies.readMailReviewInput
      ? await dependencies.readMailReviewInput(args.source)
      : await context.readInput(args.source, MAX_MAIL_REVIEW_INPUT_BYTES, 'Mail review input'),
    'mail review input',
  );
  const document = buildCliMailReview(input, context.now());
  writeReviewReport(context, args, document, formatCliMailReview);
  return EXIT_CODES.SUCCESS;
}

async function runMailHeadersCommand(
  args: Extract<ReviewCommandArguments, { action: 'mail-headers' }>,
  dependencies: ReviewCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Mail-header review');
  const input = await readReviewInput(
    async () => dependencies.readMailHeaderInput
      ? await dependencies.readMailHeaderInput(args.source)
      : await context.readHeaderInput(args.source, MAX_MAIL_HEADER_INPUT_BYTES, 'Mail-header input'),
    'mail-header input',
    'mail-headers requires one message or header file, or headers on stdin.',
  );
  const document = buildCliMailHeaderReview(input, context.now(), args.trustedAuthHeaders);
  writeReviewReport(context, args, document, formatCliMailHeaderReview);
  return EXIT_CODES.SUCCESS;
}

async function runOfflineEvidenceReviewCommand(
  args: Extract<ReviewCommandArguments, { action: 'review-evidence' }>,
  dependencies: ReviewCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Offline evidence review');
  if (args.anchorAt !== null) return runRootTrustAnchorCommand(args, dependencies, context);
  if (args.againstLookupSource) {
    if (args.assistProof || args.mmdbSource || args.againstLookupSource === '-' || args.againstLookupSource === args.source) {
      throw new CliUsageError('Select a separate named Lookup evidence file without assisted proof review or a database.');
    }
    const { readDnsChangePlan, MAX_DNS_CHANGE_PLAN_BYTES, projectSavedLookupDnsChangeObservation, verifyDnsChange, DNS_CHANGE_ROW_LABELS,
      reviewDnsChangeMx, formatDnsChangeMxLines } = await import('../packages/investigation/dns-change-verification.mts');
    const { readCliLookupReviewInput } = await import('./lookup-evidence-format.mts');
    const read = (path: string | null, maximum: number, label: string) => readReviewInput(
      async () => dependencies.readArtifactInput ? await dependencies.readArtifactInput(path) : await context.readInput(path, maximum, label), label,
    );
    const raw = await read(args.source, MAX_DNS_CHANGE_PLAN_BYTES, 'DNS change rehearsal');
    const later = await read(args.againstLookupSource, MAX_SAVED_LOOKUP_INPUT_BYTES, 'Later Lookup evidence');
    let result: ReturnType<typeof verifyDnsChange>;
    let intendedChecks: ReturnType<typeof reviewDnsChangeMx>[] = [];
    try {
      const plan = readDnsChangePlan(raw);
      const selection = readCliLookupReviewInput(later);
      let observation;
      if (selection.kind === 'saved_lookup') {
        observation = projectSavedLookupDnsChangeObservation(selection.document);
      } else {
        const { parseLookupEvidenceReplay } = await import('../lib/lookup-evidence-replay.mts');
        observation = (await parseLookupEvidenceReplay(later, { includeDnsChangeObservation: true })).dnsChangeObservation;
      }
      if (!observation) throw new TypeError('Select evidence from a later domain Lookup.');
      result = verifyDnsChange(plan, observation);
      if (args.requiredIntendedChecks?.some(check => !args.intendedChecks?.includes(check))) {
        throw new CliUsageError('--require-intended must name a record set also selected with --check-intended.');
      }
      intendedChecks = args.intendedChecks?.includes('mx')
        ? [reviewDnsChangeMx(plan, observation, { required: args.requiredIntendedChecks?.includes('mx') === true })] : [];
    } catch (error) {
      throw new CliUsageError(boundedCliErrorMessage(error, 'Could not compare the selected files.'));
    }
    dependencies.signal?.throwIfAborted();
    writeReviewReport(context, args, {
      schema: 'whoisleuth.cli.offline-evidence-review', version: 1, generatedAt: context.now(), kind: 'dns_change_verification', result,
      ...(intendedChecks.length ? { intendedChecks } : {}),
    }, ({ result: review }) => [
      `DNS change verification · ${review.domain}`,
      `Plan prepared: ${review.planGeneratedAt}`,
      ...(review.baselineComplete ? [] : ['The rehearsal records an incomplete baseline.']),
      ...intendedChecks.flatMap(check => formatDnsChangeMxLines(check)),
      ...review.rows.map(row => [
        `  ${row.source} · ${row.record}: ${DNS_CHANGE_ROW_LABELS[row.state]}`,
        `    Before: ${row.before?.join(' · ') || 'Not retained'}`,
        `    Planned: ${row.planned ? row.planned.join(' · ') || 'No DS records intended' : 'Not specified'}`,
        `    Observed: ${row.observed ? row.observed.join(' · ') || (row.state === 'matches' || row.state === 'differs' ? 'Published unsigned' : 'No values retained') : 'Not retained'}${row.observedAt ? ` (${row.observedAt})` : ''}`,
        ...(row.detail ? [`    ${row.detail}`] : []),
      ].join('\n')),
      ...review.limitations, '',
    ].join('\n'));
    // Each requested gate is independent; when both are requested, both must pass.
    const strictFailed = args.strictExit && !result.gate.pass;
    const requiredFailed = intendedChecks.some(check => 'required' in check && check.required && check.state !== 'matches');
    return strictFailed || requiredFailed ? EXIT_CODES.PARTIAL_FAILURE : EXIT_CODES.SUCCESS;
  }
  if (args.assistProof && (args.source || args.mmdbSource)) throw new CliUsageError('Assisted proof review cannot be combined with a JSON input or MMDB file.');
  const input = args.assistProof ? JSON.stringify(await readAssistedProofInput(args.assistProof, {
    output: context.stderr, ...(dependencies.signal ? { signal: dependencies.signal } : {}),
    ...(dependencies.proofQuestion ? { question: dependencies.proofQuestion } : {}),
    ...(dependencies.readBinaryArtifactInput ? { readFile: dependencies.readBinaryArtifactInput } : {}),
  })) : await readReviewInput(
    async () => dependencies.readArtifactInput
      ? await dependencies.readArtifactInput(args.source)
      : await context.readInput(args.source, MAX_OFFLINE_EVIDENCE_INPUT_BYTES, 'Offline evidence input'),
    'offline evidence input',
    'review-evidence requires one JSON file or a document on stdin.',
  );
  const document = await buildOfflineEvidenceReviewWithLocalResources(input, context.now(), {
    ...(args.mmdbSource ? { mmdbPath: args.mmdbSource } : {}), ...(dependencies.signal ? { signal: dependencies.signal } : {}),
  });
  dependencies.signal?.throwIfAborted();
  writeReviewReport(context, args, document, formatOfflineEvidenceReview);
  if (args.strictExit) {
    const result = document.result && typeof document.result === 'object' && !Array.isArray(document.result)
      ? document.result as Record<string, unknown>
      : {};
    const gate = result.gate && typeof result.gate === 'object' && !Array.isArray(result.gate)
      ? result.gate as Record<string, unknown>
      : null;
    const zoneMismatch = document.kind === 'zone_intent' && (
      result.complete !== true
      || (result.counts && typeof result.counts === 'object' && !Array.isArray(result.counts)
        && ['different', 'missing', 'unexpected', 'incomplete'].some((key) => Number((result.counts as Record<string, unknown>)[key]) > 0))
    );
    const contextPartial = ((CONTEXT_REVIEW_KINDS as readonly string[]).includes(document.kind) || document.kind === 'internal_containment') && result.state === 'partial';
    const mmdbIncomplete = result.schema === LOCAL_MMDB_REVIEW_SCHEMA && result.version === LOCAL_MMDB_REVIEW_VERSION && result.completeness !== 'complete';
    const infrastructureIncomplete = document.kind === 'infrastructure' ? result.state !== 'complete'
      : document.kind === 'infrastructure_comparison' && result.state !== 'compared';
    const cryptographicIncomplete = (document.kind === 'bimi_certificate' || document.kind === 'ct_inclusion' || document.kind === 'timestamp_token') && result.state !== 'checks_passed';
    const selectedContextIncomplete = document.kind === 'selected_service_context' && result.state === 'partial';
    // Only a rehearsal that distinguishes every selected input passes; collateral, misses and untested inputs do not.
    const rehearsalUnresolved = document.kind === 'containment_rehearsal' && result.result !== 'distinguishes_selected_inputs';
    if (gate?.pass === false || zoneMismatch || contextPartial || mmdbIncomplete || infrastructureIncomplete || cryptographicIncomplete || selectedContextIncomplete || rehearsalUnresolved) return EXIT_CODES.PARTIAL_FAILURE;
  }
  return EXIT_CODES.SUCCESS;
}

async function runRootTrustAnchorCommand(
  args: Extract<ReviewCommandArguments, { action: 'review-evidence' }>,
  dependencies: ReviewCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  const { anchorAt, anchorSignatureSource, anchorCaSource, anchorCaSha256, source } = args;
  const paths = [source, anchorSignatureSource, anchorCaSource].filter((path): path is string => path !== null);
  const signatureRequested = anchorSignatureSource !== null || anchorCaSource !== null || anchorCaSha256 !== null;
  if (!source || !anchorAt || paths.includes('-') || new Set(paths).size !== paths.length
    || (signatureRequested && (!anchorSignatureSource || !anchorCaSource || !anchorCaSha256))) {
    throw new CliUsageError('Select a named XML file and, for signature review, separate signature and CA files plus an independent CA fingerprint.');
  }
  const { reviewRootTrustAnchors, MAX_ROOT_ANCHOR_XML_BYTES, MAX_ROOT_ANCHOR_SIGNATURE_BYTES, MAX_ROOT_ANCHOR_CA_PEM_BYTES } =
    await import('../lib/root-trust-anchor-review.mts');
  const signal = dependencies.signal;
  async function read(path: string, maximumBytes: number, label: string) {
    try {
      const data = dependencies.readBinaryArtifactInput ? await dependencies.readBinaryArtifactInput(path)
        : await readBoundedRegularFile(path, { maximumBytes, label, ...(signal ? { signal } : {}) });
      if (!data.byteLength || data.byteLength > maximumBytes) throw new RangeError('Unsupported file size.');
      return new Uint8Array(data);
    } catch {
      signal?.throwIfAborted();
      throw new CliUsageError(`Could not read the selected ${label} within its file limit.`);
    }
  }
  let result: Awaited<ReturnType<typeof reviewRootTrustAnchors>>;
  const reviewedAt = context.now();
  try {
    const xml = await read(source, MAX_ROOT_ANCHOR_XML_BYTES, 'root trust-anchor XML');
    const signature = anchorSignatureSource && anchorCaSource && anchorCaSha256 ? {
      bytes: await read(anchorSignatureSource, MAX_ROOT_ANCHOR_SIGNATURE_BYTES, 'detached signature'),
      caPem: new TextDecoder('utf-8', { fatal: true }).decode(await read(anchorCaSource, MAX_ROOT_ANCHOR_CA_PEM_BYTES, 'CA certificate PEM')),
      expectedCaSha256: anchorCaSha256,
    } : undefined;
    result = await reviewRootTrustAnchors({ xml, referenceAt: anchorAt, ...(signature ? { signature } : {}) }, reviewedAt, signal);
  } catch (error) {
    signal?.throwIfAborted();
    throw new CliUsageError(boundedCliErrorMessage(error, 'Could not review the selected root trust anchors.'));
  }
  writeReviewReport(context, args, {
    schema: 'whoisleuth.cli.offline-evidence-review', version: 1, generatedAt: reviewedAt, kind: 'root_trust_anchors', result,
  }, ({ result: report }) => [
    'Root trust-anchor publication review',
    `Selected date: ${report.referenceAt} · File ${report.xmlSha256}`,
    `Detached signature: ${report.signature.state.replaceAll('_', ' ')}`,
    ...(report.signature.selectedCaSha256 ? [`Selected CA: ${report.signature.selectedCaSha256}`] : []),
    ...Object.entries(report.signature.checks).map(([name, state]) => `  ${name}: ${state.replaceAll('_', ' ')}`),
    ...report.keys.flatMap(key => [
      `  DS ${key.keyTag} ${key.algorithm} ${key.digestType} ${key.digest}`,
      `    ${key.publishedWindow.replaceAll('_', ' ')} · ${key.validFrom} to ${key.validUntil ?? 'no end published'} · published DNSKEY binding ${key.keyBinding.replaceAll('_', ' ')}`,
    ]),
    'Observed signing: not assessed. Revocation: not checked.',
    ...report.limitations, '',
  ].join('\n'));
  return args.strictExit && !result.gate.pass ? EXIT_CODES.PARTIAL_FAILURE : EXIT_CODES.SUCCESS;
}

function formatDkimVerification(report: DkimVerification): string {
  const lines = [DKIM_VERIFICATION_STATES[report.state], 'Selected message: ' + report.messageDigestSha256];
  if (report.scope) lines.push('Signing domain: ' + report.scope.signingDomain + ' · selector: ' + report.scope.selector);
  if (report.signatureIndex !== null) lines.push('Signature ' + report.signatureIndex + ' of ' + report.signatureCount);
  if (report.reason) lines.push(report.reason);
  if (report.signedHeaders.length) {
    lines.push('Selected header signature: ' + report.headers.replaceAll('_', ' ') + ' · canonicalized body: ' + report.body.replaceAll('_', ' '),
      'Covered original fields: ' + report.signedHeaders.map(field => field.name + ' (#' + field.position + ')').join(', '));
  }
  lines.push('This does not verify key publication, expiry, sender identity or authorisation.');
  return lines.join('\n') + '\n';
}

async function runVerifyDkimCommand(
  args: Extract<ReviewCommandArguments, { action: 'verify-dkim' }>,
  dependencies: ReviewCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Selected DKIM verification');
  if (args.messageSource === '-' || args.keySource === '-' || args.messageSource === args.keySource)
    throw new CliUsageError('Select two different named files: the original message and key declaration.');
  const signal = dependencies.signal;
  async function read(path: string, maximumBytes: number, label: string) {
    signal?.throwIfAborted();
    try {
      return dependencies.readBinaryArtifactInput ? await dependencies.readBinaryArtifactInput(path)
        : await readBoundedRegularFile(path, { maximumBytes, minimumBytes: 1, label, ...(signal ? { signal } : {}) });
    } catch { signal?.throwIfAborted(); throw new CliUsageError(label + ' is unavailable or outside its byte bounds.'); }
  }
  const message = await read(args.messageSource, MAX_DKIM_MESSAGE_BYTES, 'Message file');
  let key: Uint8Array | null = null;
  try {
    key = await read(args.keySource, MAX_DKIM_KEY_BYTES, 'Key declaration');
    if (!key.byteLength || key.byteLength > MAX_DKIM_KEY_BYTES || !message.byteLength || message.byteLength > MAX_DKIM_MESSAGE_BYTES)
      throw new CliUsageError('The selected files are empty or outside their byte bounds.');
    let keyText: string;
    try { keyText = decodeBoundedUtf8(key, 'Key declaration'); }
    catch { throw new CliUsageError('The key declaration must be UTF-8 JSON.'); }
    const { verifyDkimWithSelectedKey } = await import('../packages/evidence/dkim-verification.mts');
    const document = await verifyDkimWithSelectedKey(message, keyText, args.signatureIndex);
    signal?.throwIfAborted();
    writeReviewReport(context, args, document, formatDkimVerification);
    return args.strictExit && document.state !== 'matches_supplied_key' ? EXIT_CODES.PARTIAL_FAILURE : EXIT_CODES.SUCCESS;
  } finally {
    // Injected inputs can be caller-owned and are never modified.
    if (!dependencies.readBinaryArtifactInput) { message.fill(0); key?.fill(0); }
  }
}

async function runBriefOrCasePackCommand(
  args: Extract<ReviewCommandArguments, { action: 'brief' | 'case-pack' }>,
  dependencies: ReviewCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  const isBrief = args.action === 'brief';
  context.setFailureLabel(isBrief ? 'Lookup brief' : 'Case pack');
  const input = await readReviewInput(
    async () => dependencies.readArtifactInput
      ? await dependencies.readArtifactInput(args.source)
      : await context.readInput(
        args.source,
        isBrief ? MAX_SAVED_LOOKUP_INPUT_BYTES : MAX_CASE_PACK_INPUT_BYTES,
        isBrief ? 'Lookup brief input' : 'Case-pack input',
      ),
    `${isBrief ? 'Lookup brief' : 'case-pack'} input`,
    `${args.action} requires one JSON file or a document on stdin.`,
  );
  if (args.action === 'brief') {
    const document = buildCliLookupBrief(input, context.now());
    writeReviewReport(context, args, document, formatCliLookupBrief);
  } else {
    const document = buildCliCasePack(input, { audience: args.audience, reviewed: args.reviewed }, context.now());
    writeReviewReport(context, args, document, formatCliCasePack);
  }
  return EXIT_CODES.SUCCESS;
}

const REVIEW_COMMAND_HANDLERS = Object.freeze({
  'verify-artifact': runVerifyArtifactCommand,
  'interchange-report': runInterchangeReportCommand,
  'source-report': runSourceReportCommand,
  'compare': runCompareCommand,
  'page-compare': runPageCompareCommand,
  'mail-review': runMailReviewCommand,
  'mail-headers': runMailHeadersCommand,
  'verify-dkim': runVerifyDkimCommand,
  intake: runIntakeCommand,
  'review-evidence': runOfflineEvidenceReviewCommand,
  'brief': runBriefOrCasePackCommand,
  'case': runCaseCommand,
  'case-pack': runBriefOrCasePackCommand,
  'indicator-set': runIndicatorSetCommand,
} satisfies DiscriminatedCommandHandlerMap<
  ReviewCommandArguments,
  [ReviewCommandDependencies, CliCommandContext],
  number
>);

function runReviewCommand(
  args: ReviewCommandArguments,
  dependencies: ReviewCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  return runDiscriminatedCommandHandler(REVIEW_COMMAND_HANDLERS, args, dependencies, context);
}

export { REVIEW_COMMAND_HANDLERS, runReviewCommand };
