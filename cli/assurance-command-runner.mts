import { Buffer } from 'node:buffer';
import { readBoundedRegularFile } from '../lib/bounded-file.mts';

import { scanBoundedJson } from '../packages/analysis/bounded-json.mts';
import {
  MAX_ASSURANCE_INPUT_BYTES,
  buildDomainAssurance,
  formatDomainAssurance,
} from '../lib/domain-assurance.mts';
import {
  MAX_DOMAIN_CHANGE_PACKET_INPUT_BYTES,
  buildDomainChangePacket,
  formatDomainChangePacket,
} from '../lib/domain-change-packet.mts';
import {
  DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA,
  buildDomainControlFlightRecorder,
  formatDomainControlFlightRecorder,
  serializeDomainControlFlightRecorder,
} from '../lib/domain-control-flight-recorder.mts';
import {
  DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA,
  DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA,
  buildDomainControlManifest,
  formatDomainControlResult,
  reviewDomainControlManifest,
} from '../lib/domain-control-manifest.mts';
import { serializeDomainControlManifest } from '../packages/evidence/domain-control-runtime.mts';
import { MAX_DOMAIN_CONTROL_REVIEW_COMMAND_BYTES } from '../packages/contracts/domain-control-review.mts';
import type { CliArguments } from './arguments.mts';
import { boundedCliErrorMessage, CliUsageError } from './errors.mts';
import EXIT_CODES from './exit-codes.mts';
import { formatJsonDocument } from '../packages/interchange/json-output.mts';
import {
  MAX_INVESTIGATION_MANIFEST_ARTIFACT_BYTES,
  MAX_INVESTIGATION_MANIFEST_TOTAL_BYTES,
  buildInvestigationManifest,
  formatInvestigationManifest,
  investigationFileMediaType,
  type InvestigationManifestArtifactInput,
} from './investigation-manifest.mts';
import type { CliCommandContext } from './runner-types.mts';
import { ASSURANCE_INLINE_COMMANDS } from './inline-command-families.mts';

import { runDiscriminatedCommandHandler, type DiscriminatedCommandHandlerMap } from './discriminated-command-handlers.mts';

export type AssuranceCommandDependencies = {
  signal?: AbortSignal;
  readBinaryArtifactInput?: (source: string) => Uint8Array | Promise<Uint8Array>;
  readDiffInput?: (source: string) => string | Promise<string>;
  readArtifactInput?: (source?: string | null) => string | Promise<string>;
};

type AssuranceInlineCommand = typeof ASSURANCE_INLINE_COMMANDS[number];
type AssuranceCommandArguments = Extract<CliArguments, { action: AssuranceInlineCommand }>;

async function runManifestCommand(
  args: Extract<AssuranceCommandArguments, { action: 'manifest' }>,
  dependencies: AssuranceCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Investigation manifest');
  const artifacts: InvestigationManifestArtifactInput[] = [];
  let totalBytes = 0;
  try {
    for (const source of args.sources) {
      if (args.package || args.folder) {
        const content = dependencies.readBinaryArtifactInput ? await dependencies.readBinaryArtifactInput(source)
          : await readBoundedRegularFile(source, { maximumBytes: MAX_INVESTIGATION_MANIFEST_ARTIFACT_BYTES, minimumBytes: 1, label: 'Package artefact input', ...(dependencies.signal ? { signal: dependencies.signal } : {}) });
        if (content.byteLength > MAX_INVESTIGATION_MANIFEST_TOTAL_BYTES - totalBytes) throw new CliUsageError('Package artefacts exceed the combined byte limit.');
        totalBytes += content.byteLength;
        artifacts.push({ content, mediaType: investigationFileMediaType(source) });
        continue;
      }
      const content = dependencies.readDiffInput
        ? await dependencies.readDiffInput(source)
        : await context.readInput(source, MAX_INVESTIGATION_MANIFEST_ARTIFACT_BYTES, 'Manifest artefact input');
      totalBytes += Buffer.byteLength(content, 'utf8');
      if (totalBytes > MAX_INVESTIGATION_MANIFEST_TOTAL_BYTES) {
        throw new CliUsageError(`Manifest artefacts exceed the ${MAX_INVESTIGATION_MANIFEST_TOTAL_BYTES}-byte combined limit.`);
      }
      artifacts.push({ content });
    }
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read manifest artefact input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  let document;
  try {
    if (args.package) {
      const buildPackage = args.bagit
        ? (await import('../packages/investigation/investigation-bagit.mts')).buildInvestigationBagIt
        : (await import('../packages/investigation/investigation-package.mts')).buildInvestigationPackage;
      const built = await buildPackage({ workflow: args.workflow, configurationDigestSha256: args.configurationDigestSha256, artifacts }, context.now(), context.packageVersion);
      dependencies.signal?.throwIfAborted();
      if (!context.writeBinaryOutput) throw new CliUsageError('Package output requires an explicit file destination.');
      const output = args.passphraseSource
        ? await (await import('../packages/investigation/investigation-package-crypto.mts')).encryptInvestigationPackage(built.bytes, await context.readPassphraseSource(args.passphraseSource))
        : built.bytes;
      dependencies.signal?.throwIfAborted();
      context.writeBinaryOutput(output);
      return EXIT_CODES.SUCCESS;
    }
    const input = {
      workflow: args.workflow,
      configurationDigestSha256: args.configurationDigestSha256,
      artifacts,
    };
    if (args.bagit && args.folder) {
      const { prepareInvestigationBagIt } = await import('../packages/investigation/investigation-bagit.mts');
      const { writePreparedEvidenceFolder } = await import('./investigation-folder.mts');
      const prepared = await prepareInvestigationBagIt(input, context.now(), context.packageVersion);
      await writePreparedEvidenceFolder(args.folder, prepared.files, 'data', 'tagmanifest-sha512.txt', dependencies.signal);
      document = prepared.manifest;
    } else document = args.folder
      ? await (await import('./investigation-folder.mts')).writeInvestigationFolder(args.folder, input, context.now(), context.packageVersion, dependencies.signal)
      : await buildInvestigationManifest(input, context.now(), context.packageVersion);
  } catch (error) {
    throw new CliUsageError(boundedCliErrorMessage(error, 'Investigation manifest input is invalid'));
  }
  if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? formatJsonDocument(document)
      : context.terminal(`${args.folder ? 'Created a new private evidence folder.\n' : ''}${formatInvestigationManifest(document)}`, args.color));
  }
  return EXIT_CODES.SUCCESS;
}

async function runObservationBridgeCommand(
  args: Extract<AssuranceCommandArguments, { action: 'map-observations' | 'oam-export' }>,
  dependencies: AssuranceCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  const mapping = args.action === 'map-observations';
  const reconFormat = args.action === 'map-observations' && args.inputFormat !== 'mapping' ? args.inputFormat : undefined;
  context.setFailureLabel(mapping ? 'External observation mapping' : 'Open Asset Model export');
  const { MAX_EXTERNAL_OBSERVATION_MAPPING_BYTES, formatExternalObservationMapping, mapExternalObservations } =
    await import('./external-observation-mapping.mts');
  const { buildOpenAssetModelBridge, formatOpenAssetModelBridge } = await import('./open-asset-model-bridge.mts');
  const { convertReconJsonl } = await import('../packages/interchange/recon-jsonl-import.mts');
  const { MAX_EXTERNAL_FINDINGS_IMPORT_BYTES } = await import('../packages/interchange/external-findings-import.mts');
  let input: string;
  try {
    input = dependencies.readArtifactInput
      ? await dependencies.readArtifactInput(args.source)
      : await context.readInput(
        args.source,
        reconFormat ? MAX_EXTERNAL_FINDINGS_IMPORT_BYTES : MAX_EXTERNAL_OBSERVATION_MAPPING_BYTES,
        mapping ? 'External observation mapping input' : 'Open Asset Model bridge input',
      );
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read ${mapping ? 'observation mapping' : 'asset bridge'} input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  if (!input.trim()) throw new CliUsageError(`${args.action} requires one non-empty input file or document on stdin.`);
  if (reconFormat) {
    let report;
    try { report = convertReconJsonl(input, reconFormat); }
    catch (error) { throw new CliUsageError(boundedCliErrorMessage(error, 'Reconnaissance input is invalid')); }
    if (!args.quiet) context.writeStdout(args.output === 'json' ? formatJsonDocument(report.document)
      : context.terminal(formatExternalObservationMapping(report.document), args.color));
    context.writeStderr(`Imported preview: ${report.accepted} findings from ${report.inputRows} rows; ${report.rejected} rejected, ${report.duplicates} duplicates, retained limits ${report.truncated ? 'reached' : 'not reached'}. No Case was changed.\n`);
    return report.rejected || report.truncated ? EXIT_CODES.PARTIAL_FAILURE : EXIT_CODES.SUCCESS;
  }
  let parsed: unknown;
  try {
    scanBoundedJson(input);
    parsed = JSON.parse(input);
  } catch {
    throw new CliUsageError(`${mapping ? 'External observation mapping' : 'Open Asset Model bridge'} input is not valid bounded JSON without duplicate keys.`);
  }
  let document;
  try {
    document = mapping
      ? mapExternalObservations(parsed)
      : buildOpenAssetModelBridge(parsed, context.now());
  } catch (error) {
    throw new CliUsageError(boundedCliErrorMessage(error, `${mapping ? 'External observation mapping' : 'Open Asset Model bridge'} input is invalid`));
  }
  if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? formatJsonDocument(document)
      : context.terminal(mapping
        ? formatExternalObservationMapping(document as ReturnType<typeof mapExternalObservations>)
        : formatOpenAssetModelBridge(document as ReturnType<typeof buildOpenAssetModelBridge>), args.color));
  }
  return EXIT_CODES.SUCCESS;
}

async function runDomainControlCommand(
  args: Extract<AssuranceCommandArguments, { action: 'domain-control' }>,
  dependencies: AssuranceCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Domain control review');
  const { CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA, MAX_DOMAIN_CONTROL_REVIEW_JSON_DEPTH, MAX_DOMAIN_CONTROL_REVIEW_JSON_KEYS,
    MAX_DOMAIN_CONTROL_REVIEW_JSON_VALUES, buildCliDomainControlReview, formatCliDomainControlReview } =
    await import('./domain-control-observations.mts');
  let input: string;
  try {
    input = dependencies.readArtifactInput
      ? await dependencies.readArtifactInput(args.source)
      : await context.readInput(args.source, MAX_DOMAIN_CONTROL_REVIEW_COMMAND_BYTES, 'Domain control input');
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read domain control input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  if (!input.trim()) throw new CliUsageError('domain-control requires one JSON file or a document on stdin.');
  const normalisedInput = input.replace(/^\uFEFF/u, '');
  let parsed: unknown;
  try {
    scanBoundedJson(normalisedInput, {
      maximumDepth: MAX_DOMAIN_CONTROL_REVIEW_JSON_DEPTH,
      maximumKeys: MAX_DOMAIN_CONTROL_REVIEW_JSON_KEYS,
      maximumValues: MAX_DOMAIN_CONTROL_REVIEW_JSON_VALUES,
    });
    parsed = JSON.parse(normalisedInput);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : '';
    if (detail.startsWith('Artefact JSON ')) {
      throw new CliUsageError(`Domain control input ${detail.slice('Artefact JSON '.length)}`);
    }
    throw new CliUsageError('Domain control input is not valid JSON.');
  }
  const schema = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>).schema
    : null;
  const document = schema === DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA
    ? buildDomainControlManifest(parsed, context.now())
    : schema === DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA
      ? reviewDomainControlManifest(parsed, context.now())
      : schema === CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA
        ? buildCliDomainControlReview(input, context.now())
        : schema === DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA
          ? buildDomainControlFlightRecorder(parsed, context.now())
          : null;
  if (!document) {
    throw new CliUsageError('Domain control input must use a supported manifest, review, saved-Lookup review, or flight-recorder schema.');
  }
  const terminalDocument = schema === CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA
    ? formatCliDomainControlReview(document as ReturnType<typeof buildCliDomainControlReview>)
    : schema === DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA
      ? formatDomainControlFlightRecorder(document as ReturnType<typeof buildDomainControlFlightRecorder>)
      : formatDomainControlResult(document as ReturnType<typeof buildDomainControlManifest> | ReturnType<typeof reviewDomainControlManifest>);
  if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? schema === DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA
        ? serializeDomainControlManifest(document)
        : schema === DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA
          ? serializeDomainControlFlightRecorder(document as ReturnType<typeof buildDomainControlFlightRecorder>)
          : formatJsonDocument(document)
      : context.terminal(terminalDocument, args.color));
  }
  return EXIT_CODES.SUCCESS;
}

async function runAssuranceReviewCommand(
  args: Extract<AssuranceCommandArguments, { action: 'assurance' }>,
  dependencies: AssuranceCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Domain assurance review');
  let input: string;
  try {
    input = dependencies.readArtifactInput
      ? await dependencies.readArtifactInput(args.source)
      : await context.readInput(args.source, MAX_ASSURANCE_INPUT_BYTES, 'Domain assurance input');
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read domain assurance input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  if (!input.trim()) throw new CliUsageError('assurance requires one versioned JSON file or a document on stdin.');
  let parsed: unknown;
  try {
    scanBoundedJson(input);
    parsed = JSON.parse(input);
  } catch {
    throw new CliUsageError('Domain assurance input is not valid bounded JSON without duplicate keys.');
  }
  let document;
  try {
    document = buildDomainAssurance(parsed, context.now());
  } catch (error) {
    throw new CliUsageError(boundedCliErrorMessage(error, 'Domain assurance input is invalid'));
  }
  if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? formatJsonDocument(document)
      : context.terminal(formatDomainAssurance(document), args.color));
  }
  return EXIT_CODES.SUCCESS;
}

async function runChangePacketCommand(
  args: Extract<AssuranceCommandArguments, { action: 'change-packet' }>,
  dependencies: AssuranceCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Domain change packet');
  let input: string;
  try {
    input = dependencies.readArtifactInput
      ? await dependencies.readArtifactInput(args.source)
      : await context.readInput(args.source, MAX_DOMAIN_CHANGE_PACKET_INPUT_BYTES, 'Domain change packet input');
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read domain change packet input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  if (!input.trim()) throw new CliUsageError('change-packet requires one versioned JSON file or a document on stdin.');
  let parsed: unknown;
  try {
    scanBoundedJson(input);
    parsed = JSON.parse(input);
  } catch {
    throw new CliUsageError('Domain change packet input is not valid bounded JSON without duplicate keys.');
  }
  let document;
  try {
    document = await buildDomainChangePacket(parsed, context.now());
  } catch (error) {
    throw new CliUsageError(boundedCliErrorMessage(error, 'Domain change packet input is invalid'));
  }
  if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? formatJsonDocument(document)
      : context.terminal(formatDomainChangePacket(document), args.color));
  }
  return document.gate.pass ? EXIT_CODES.SUCCESS : EXIT_CODES.PARTIAL_FAILURE;
}

async function runSharingReviewCommand(
  args: Extract<AssuranceCommandArguments, { action: 'sharing-review' }>,
  dependencies: AssuranceCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Evidence sharing review');
  const { MAX_SHARING_REVIEW_BYTES, buildSharingReview, formatSharingReview } = await import('./sharing-review.mts');
  let input: string;
  try {
    input = dependencies.readArtifactInput
      ? await dependencies.readArtifactInput(args.source)
      : await context.readInput(args.source, MAX_SHARING_REVIEW_BYTES, 'Sharing review input');
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read sharing review input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  if (!input.trim()) throw new CliUsageError('sharing-review requires one artefact JSON file or a document on stdin.');
  let document;
  try {
    document = await buildSharingReview(input, {
      marking: args.marking,
      recipientScope: args.recipientScope,
      purpose: args.purpose,
      humanReviewed: args.humanReviewed,
      personalDataReviewed: args.personalDataReviewed,
      redactionsConfirmed: args.redactionsConfirmed,
    }, context.now());
  } catch (error) {
    throw new CliUsageError(boundedCliErrorMessage(error, 'Sharing review input is invalid'));
  }
  if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? formatJsonDocument(document)
      : context.terminal(formatSharingReview(document), args.color));
  }
  return document.summary.status === 'blocked' ? EXIT_CODES.PARTIAL_FAILURE : EXIT_CODES.SUCCESS;
}

async function runCertificateIntakeCommand(
  args: Extract<AssuranceCommandArguments, { action: 'ct-intake' }>,
  dependencies: AssuranceCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Certificate event intake');
  const { MAX_CT_EVENT_INPUT_BYTES, buildCtEventFindings, formatCtEventFindings } = await import('./ct-event-intake.mts');
  let input: string;
  try {
    input = dependencies.readArtifactInput
      ? await dependencies.readArtifactInput(args.source)
      : await context.readInput(args.source, MAX_CT_EVENT_INPUT_BYTES, 'Certificate event input');
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read certificate event input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  if (!input.trim()) throw new CliUsageError('ct-intake requires one versioned JSON file or a document on stdin.');
  let parsed: unknown;
  try {
    scanBoundedJson(input);
    parsed = JSON.parse(input);
  } catch {
    throw new CliUsageError('Certificate event input is not valid bounded JSON without duplicate keys.');
  }
  let document;
  try {
    document = buildCtEventFindings(parsed);
  } catch (error) {
    throw new CliUsageError(boundedCliErrorMessage(error, 'Certificate event input is invalid'));
  }
  if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? formatJsonDocument(document)
      : context.terminal(formatCtEventFindings(document), args.color));
  }
  return EXIT_CODES.SUCCESS;
}

// Each handler loads its own reader, so one command does not start every assurance module.
const ASSURANCE_COMMAND_HANDLERS = Object.freeze({
  'manifest': runManifestCommand,
  'map-observations': runObservationBridgeCommand,
  'oam-export': runObservationBridgeCommand,
  'domain-control': runDomainControlCommand,
  'assurance': runAssuranceReviewCommand,
  'change-packet': runChangePacketCommand,
  'sharing-review': runSharingReviewCommand,
  'ct-intake': runCertificateIntakeCommand,
} satisfies DiscriminatedCommandHandlerMap<
  AssuranceCommandArguments,
  [AssuranceCommandDependencies, CliCommandContext],
  number
>);

function runAssuranceCommand(
  args: AssuranceCommandArguments,
  dependencies: AssuranceCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  return runDiscriminatedCommandHandler(ASSURANCE_COMMAND_HANDLERS, args, dependencies, context);
}

export { ASSURANCE_COMMAND_HANDLERS, runAssuranceCommand };
