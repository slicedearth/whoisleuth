import { REGISTRY_CAPABILITIES_VERSION, registryCapabilityFor } from '../lib/registry-capabilities.mts';
import { buildRiskCalibrationSummaryReport } from '../packages/analysis/risk-calibration-summary.mts';
import { explainRiskScore, explainRiskScoreV8, RISK_MODEL_VERSION, RISK_REVIEW_THRESHOLD } from '../packages/analysis/risk-scoring.mts';
import type { CliArguments } from './arguments.mts';
import { buildCliCommandCatalogue, formatCliCommandCatalogue, selectCliCommands } from './command-catalogue.mts';
import {
  CLI_COMMAND_REGISTRY,
  CLI_COMMANDS,
  COMMAND_COLLECTION,
  COMMAND_DETAILS,
  COMMAND_USAGE,
} from './command-reference.mts';
import { buildShellCompletion } from './completion.mts';
import { buildDoctorReport, buildDoctorSummary, formatDoctorReport } from './doctor.mts';
import { boundedCliErrorMessage, CliUsageError } from './errors.mts';
import EXIT_CODES from './exit-codes.mts';
import { formatJsonDocument } from './formatters/json.mts';
import {
  formatTerminalRegistrySupport,
  formatTerminalRiskCalibration,
} from './formatters/terminal.mts';
import { buildCliManual } from './manual.mts';
import {
  MAX_LOOKALIKE_CALIBRATION_BYTES,
  buildLookalikeCalibration,
  formatLookalikeCalibration,
} from './lookalike-calibration.mts';
import {
  MAX_REGISTRY_COHORT_INPUT_BYTES,
  buildRegistryCohortReport,
  formatRegistryCohortReport,
} from './registry-cohort.mts';
import { buildRegistryDoctorReport, formatRegistryDoctorReport } from './registry-doctor.mts';
import { buildRegistryFixtureScaffold } from './registry-fixture-scaffold.mts';
import { buildRegistrySupportDocument } from './registry-support.mts';
import { buildRegistrarRouteDocument, formatRegistrarRouteDocument } from './registrar-route.mts';
import {
  MAX_RISK_CALIBRATION_INPUT_BYTES,
  buildRiskCalibrationReport,
  parseRiskCalibrationDataset,
  serializeRiskCalibrationReport,
} from './risk-calibration.mts';
import type { CliCommandContext } from './runner-types.mts';
import type { RegistryCompatibilityRow } from '../lib/registry-capabilities.mts';
import type { resolvePublicAddresses, safeFetch } from '../lib/safe-fetch.mts';
import type { whoisQuery } from '../lib/whois-transport.mts';
import { MAX_SAVED_LOOKUP_INPUT_BYTES } from './saved-lookup.mts';
import { SUPPORT_INLINE_COMMANDS } from './inline-command-families.mts';

import { runDiscriminatedCommandHandler, type DiscriminatedCommandHandlerMap } from './discriminated-command-handlers.mts';
import type { SourceSyncDependencies } from './source-sync-command.mts';

export type SupportCommandDependencies = SourceSyncDependencies & {
  resolvePublicAddresses?: typeof resolvePublicAddresses;
  safeFetch?: typeof safeFetch;
  whoisQuery?: typeof whoisQuery;
  registryCapabilityFor?: (value: unknown) => RegistryCompatibilityRow | null;
  registryCapabilitiesVersion?: number;
  readCompareInput?: (source?: string | null) => string | Promise<string>;
  readRiskCalibrationInput?: (source?: string | null) => string | Promise<string>;
  explainRiskScore?: typeof explainRiskScore;
  riskModelVersion?: number;
  riskReviewThreshold?: number;
};

type SupportInlineCommand = typeof SUPPORT_INLINE_COMMANDS[number];
type SupportCommandArguments = Extract<CliArguments, { action: SupportInlineCommand }>;


async function runCompletionCommand(
  args: Extract<SupportCommandArguments, { action: 'completion' }>,
  dependencies: SupportCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.writeStdout(buildShellCompletion(args.shell));
  return EXIT_CODES.SUCCESS;
}

async function runCommandCatalogueCommand(
  args: Extract<SupportCommandArguments, { action: 'commands' }>,
  dependencies: SupportCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  const selectedCommands = selectCliCommands(CLI_COMMAND_REGISTRY, {
    common: args.common,
    group: args.group,
    mode: args.mode,
  });
  const catalogue = buildCliCommandCatalogue({
    commands: selectedCommands,
    collections: COMMAND_COLLECTION,
    details: COMMAND_DETAILS,
    usage: COMMAND_USAGE,
    packageVersion: context.packageVersion,
  });
  if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? formatJsonDocument(catalogue)
      : context.terminal(formatCliCommandCatalogue(catalogue), args.color));
  }
  return EXIT_CODES.SUCCESS;
}

async function runManualCommand(
  args: Extract<SupportCommandArguments, { action: 'manual' }>,
  dependencies: SupportCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.writeStdout(buildCliManual({
    commands: CLI_COMMANDS,
    collections: COMMAND_COLLECTION,
    details: COMMAND_DETAILS,
    usage: COMMAND_USAGE,
    version: context.packageVersion,
  }));
  return EXIT_CODES.SUCCESS;
}

async function runDoctorCommand(
  args: Extract<SupportCommandArguments, { action: 'doctor' }>,
  dependencies: SupportCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('CLI diagnostics');
  const buildReport = () => buildDoctorReport({
    version: context.packageVersion,
    generatedAt: context.now(),
    network: args.network,
    presentation: context.presentation(args.color),
    ...(dependencies.resolvePublicAddresses ? { resolveAddresses: dependencies.resolvePublicAddresses } : {}),
    ...(dependencies.safeFetch ? { fetchHttps: dependencies.safeFetch } : {}),
    ...(dependencies.whoisQuery ? { queryWhois: dependencies.whoisQuery } : {}),
  });
  const report = args.network
    ? await context.withProgress('Checking public DNS, HTTPS, and WHOIS connectivity', buildReport)
    : await buildReport();
  if (!args.quiet) {
    context.writeStdout(args.output === 'summary_json'
      ? formatJsonDocument(buildDoctorSummary(report))
      : args.output === 'json'
        ? formatJsonDocument(report)
        : context.terminal(formatDoctorReport(report), args.color));
  }
  return report.state === 'partial' ? EXIT_CODES.PARTIAL_FAILURE : EXIT_CODES.SUCCESS;
}

async function runRegistrySupportCommand(
  args: Extract<SupportCommandArguments, { action: 'registry-support' }>,
  dependencies: SupportCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Registry support');
  const requestedInput = args.target || await context.readSingleInput();
  if (!requestedInput) throw new CliUsageError('registry-support requires one domain or suffix as an argument or on stdin.');
  const lookupCapability = dependencies.registryCapabilityFor || registryCapabilityFor;
  const capability = lookupCapability(requestedInput);
  if (!capability) throw new CliUsageError('registry-support requires a valid domain or suffix.');
  const catalogueVersion = dependencies.registryCapabilitiesVersion || REGISTRY_CAPABILITIES_VERSION;
  const document = buildRegistrySupportDocument(requestedInput, capability, catalogueVersion, context.now());
  if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? formatJsonDocument(document)
      : context.terminal(formatTerminalRegistrySupport(document), args.color));
  }
  return EXIT_CODES.SUCCESS;
}

async function runRegistrarRouteCommand(
  args: Extract<SupportCommandArguments, { action: 'registrar-route' }>,
  _dependencies: SupportCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Registrar route');
  const ianaId = args.ianaId?.trim() ?? null;
  if (ianaId !== null && (!/^\d{1,8}$/u.test(ianaId) || Number(ianaId) === 0)) {
    throw new CliUsageError('registrar-route requires a numeric registrar IANA ID.');
  }
  const document = buildRegistrarRouteDocument(ianaId, new Date(context.now()));
  if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? formatJsonDocument(document)
      : context.terminal(formatRegistrarRouteDocument(document), args.color));
  }
  return EXIT_CODES.SUCCESS;
}

async function runRegistryDoctorCommand(
  args: Extract<SupportCommandArguments, { action: 'registry-doctor' }>,
  dependencies: SupportCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Registry compatibility diagnostic');
  let input: string;
  try {
    input = dependencies.readCompareInput
      ? await dependencies.readCompareInput(args.source)
      : await context.readInput(args.source, MAX_SAVED_LOOKUP_INPUT_BYTES, 'Registry doctor input');
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read registry doctor input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  if (!input.trim()) throw new CliUsageError('registry-doctor requires one saved Lookup JSON file or a document on stdin.');
  const report = buildRegistryDoctorReport(input, context.now());
  if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? formatJsonDocument(report)
      : context.terminal(formatRegistryDoctorReport(report), args.color));
  }
  return report.summary.investigate ? EXIT_CODES.PARTIAL_FAILURE : EXIT_CODES.SUCCESS;
}

async function runRegistryCohortCommand(
  args: Extract<SupportCommandArguments, { action: 'registry-cohort' }>,
  dependencies: SupportCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Registry quality cohort');
  let input: string;
  try {
    input = dependencies.readCompareInput
      ? await dependencies.readCompareInput(args.source)
      : await context.readInput(args.source, MAX_REGISTRY_COHORT_INPUT_BYTES, 'Registry cohort input');
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read registry cohort input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  const report = buildRegistryCohortReport(input, context.now());
  if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? formatJsonDocument(report)
      : context.terminal(formatRegistryCohortReport(report), args.color));
  }
  return report.cohorts.some((cohort) => cohort.state === 'review')
    ? EXIT_CODES.PARTIAL_FAILURE
    : EXIT_CODES.SUCCESS;
}

async function runRegistryScaffoldCommand(
  args: Extract<SupportCommandArguments, { action: 'registry-scaffold' }>,
  dependencies: SupportCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Registry fixture scaffold');
  try {
    context.writeStdout(buildRegistryFixtureScaffold(args.profile, args.suffix, args.scenario));
  } catch (error) {
    throw new CliUsageError(boundedCliErrorMessage(error, 'Registry fixture scaffold failed'));
  }
  return EXIT_CODES.SUCCESS;
}

async function runRiskCalibrationCommand(
  args: Extract<SupportCommandArguments, { action: 'risk-calibrate' }>,
  dependencies: SupportCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Risk calibration');
  let input: string;
  try {
    input = dependencies.readRiskCalibrationInput
      ? await dependencies.readRiskCalibrationInput(args.source)
      : await context.readInput(args.source, MAX_RISK_CALIBRATION_INPUT_BYTES, 'Risk calibration input');
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read Risk calibration input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  if (!input.trim()) throw new CliUsageError('risk-calibrate requires one dataset JSON file or a dataset on stdin.');
  const dataset = parseRiskCalibrationDataset(input);
  const report = buildRiskCalibrationReport(dataset, dependencies.explainRiskScore || explainRiskScore, {
    generatedAt: context.now(),
    modelVersion: dependencies.riskModelVersion || RISK_MODEL_VERSION,
    reviewThreshold: dependencies.riskReviewThreshold || RISK_REVIEW_THRESHOLD,
    ...(!dependencies.explainRiskScore ? {
      previousModelVersion: 8,
      explainPreviousRiskScore: explainRiskScoreV8,
    } : {}),
  });
  if (!args.quiet) {
    context.writeStdout(args.output === 'summary_json'
      ? serializeRiskCalibrationReport(buildRiskCalibrationSummaryReport(report))
      : args.output === 'json'
        ? serializeRiskCalibrationReport(report)
        : context.terminal(formatTerminalRiskCalibration(report), args.color));
  }
  return EXIT_CODES.SUCCESS;
}

async function runLookalikeCalibrationCommand(
  args: Extract<SupportCommandArguments, { action: 'lookalike-calibrate' }>,
  dependencies: SupportCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  context.setFailureLabel('Lookalike review-yield calibration');
  let input: string;
  try {
    input = dependencies.readRiskCalibrationInput
      ? await dependencies.readRiskCalibrationInput(args.source)
      : await context.readInput(args.source, MAX_LOOKALIKE_CALIBRATION_BYTES, 'Lookalike calibration input');
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(`Could not read lookalike calibration input: ${boundedCliErrorMessage(error, 'Input could not be read')}`);
  }
  if (!input.trim()) throw new CliUsageError('lookalike-calibrate requires one dataset JSON file or a document on stdin.');
  let report;
  try {
    report = buildLookalikeCalibration(input, context.now());
  } catch (error) {
    throw new CliUsageError(boundedCliErrorMessage(error, 'Lookalike calibration input is invalid'));
  }
  if (!args.quiet) {
    context.writeStdout(args.output === 'json'
      ? formatJsonDocument(report)
      : context.terminal(formatLookalikeCalibration(report), args.color));
  }
  return EXIT_CODES.SUCCESS;
}

const SUPPORT_COMMAND_HANDLERS = Object.freeze({
  'completion': runCompletionCommand,
  'commands': runCommandCatalogueCommand,
  'manual': runManualCommand,
  'doctor': runDoctorCommand,
  async sources(args, dependencies, context) {
    const { runSourceSync } = await import('./source-sync-command.mts');
    return runSourceSync(args, dependencies, context);
  },
  'registry-support': runRegistrySupportCommand,
  'registry-doctor': runRegistryDoctorCommand,
  'registry-cohort': runRegistryCohortCommand,
  'registrar-route': runRegistrarRouteCommand,
  'registry-scaffold': runRegistryScaffoldCommand,
  'risk-calibrate': runRiskCalibrationCommand,
  'lookalike-calibrate': runLookalikeCalibrationCommand,
} satisfies DiscriminatedCommandHandlerMap<
  SupportCommandArguments,
  [SupportCommandDependencies, CliCommandContext],
  number
>);

function runSupportCommand(
  args: SupportCommandArguments,
  dependencies: SupportCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  return runDiscriminatedCommandHandler(SUPPORT_COMMAND_HANDLERS, args, dependencies, context);
}

export { SUPPORT_COMMAND_HANDLERS, runSupportCommand };
