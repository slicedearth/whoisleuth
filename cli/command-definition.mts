import { CLI_META_ACTIONS, CLI_META_ACTION_BY_ID } from '../packages/contracts/cli-grammar.mts';
import { INVESTIGATION_PLAN_RECIPES } from './investigation-recipes.mts';
import type { CliOptionValueKind, CliOptionOccurrence, CliOptionScope, CliPositionalValueKind, CliPositionalInputSource, CliMetaActionId, CliOptionIntegerRange, CliOptionSpec, CliPositionalSpec, CliGrammarConstraint, CliCommandGrammar } from '../packages/contracts/cli-grammar.mts';
import { WHOISLEUTH_SOURCE_REPOSITORY_URL } from '../packages/analysis/project-metadata.mts';
import { LOOKUP_EVIDENCE_SCHEMA_VERSION, SUPPORTED_LOOKUP_EVIDENCE_SCHEMA_VERSIONS, V1_PUBLIC_LOOKUP_EVIDENCE_SCHEMA_VERSION } from '../packages/contracts/lookup-evidence.mts';
import { SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS, WORKSPACE_ARCHIVE_VERSION } from '../packages/contracts/case-portability.mts';
import { type CliCommand, type CliHelpGroup } from '../packages/contracts/cli-command-semantics.mts';
import { CLI_FAIL_POLICIES_BY_COMMAND, type CliFailPolicyCommand } from './fail-policy-options.mts';
import { MAX_INVESTIGATION_MANIFEST_ARTIFACTS } from '../packages/contracts/investigation-package-limits.mts';
import { IDENTITY_ACTIONS } from '../packages/contracts/message-intake.mts';
import { MAX_DKIM_SIGNATURES } from '../packages/contracts/dkim-verification.mts';
import { bulkQueryLimit, bulkConcurrencyLimit } from '../lib/bulk-limits.mts';
import { RECON_JSONL_FORMATS } from '../packages/contracts/external-observation-interchange.mts';

const LEGACY_WORKSPACE_ARCHIVE_VERSIONS = SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS
  .filter((version) => version !== WORKSPACE_ARCHIVE_VERSION);
const LEGACY_WORKSPACE_ARCHIVE_DESCRIPTION = LEGACY_WORKSPACE_ARCHIVE_VERSIONS
  .map((version) => `version-${version}`)
  .join(' and ');
const PUBLISHED_V2_LOOKUP_EVIDENCE_VERSIONS = SUPPORTED_LOOKUP_EVIDENCE_SCHEMA_VERSIONS
  .filter((version) => version > V1_PUBLIC_LOOKUP_EVIDENCE_SCHEMA_VERSION && version !== LOOKUP_EVIDENCE_SCHEMA_VERSION)
  .join(', ');
const LEGACY_WORKSPACE_ARCHIVE_SCOPE = LEGACY_WORKSPACE_ARCHIVE_VERSIONS
  .map((version) => `v${version}`)
  .join(' and ');

type CompletionShell = 'bash' | 'zsh' | 'fish' | 'powershell';
type CommandDetail = Readonly<{
  description: string;
  example: string;
  boundary: string;
}>;
type CommandCollection = Readonly<{
  mode: 'offline' | 'network';
  scope: string;
}>;
type CliNetworkEffect = 'offline' | 'always_network' | 'conditional_network';
type CliInvocationNetworkEffect = 'offline' | 'network';
type CliDisclosureClass = 'none' | 'bounded_passive' | 'conditional_bounded_passive' | 'bounded_authorised_active';
type CliHandlerOwner =
  | 'bulk'
  | 'discovery'
  | 'discovery_scan'
  | 'evidence'
  | 'inline'
  | 'lookup'
  | 'network';
const INLINE_COMMAND_FAMILIES = ['support', 'review', 'assurance', 'workflow', 'history'] as const;
type InlineCommandFamily = typeof INLINE_COMMAND_FAMILIES[number];
type CliExecutionOwner = Exclude<CliHandlerOwner, 'inline'> | InlineCommandFamily;

type CliCommandDefinition = Readonly<{
  command: CliCommand;
  order: number;
  reference: Readonly<CommandDetail & { usage: string }>;
  collection: CommandCollection;
  completion: Readonly<{
    description: string;
    commonOptions: readonly string[];
    options: readonly string[];
  }>;
  grammar: CliCommandGrammar & Readonly<{ parserKey: CliCommand }>;
  execution: Readonly<{
    handlerOwner: CliHandlerOwner;
    networkEffect: CliNetworkEffect;
  }>;
  help: Readonly<{
    group: CliHelpGroup;
    summary: string;
  }>;
  documentation: Readonly<{
    common: boolean;
    disclosureClass: CliDisclosureClass;
    explicitAuthorisationRequired: boolean;
    planSupport: boolean;
    failurePolicySupport: boolean;
    supportedSchemaIdentifiers: readonly string[];
    inputLimits: readonly string[];
    outputLimits: readonly string[];
    outputFormats: readonly string[];
    presentationOptions: readonly Readonly<{ option: string; format: string }>[];
    fileOutput: boolean;
    primaryEvidenceArtefacts: readonly string[];
  }>;
}>;

const CLI_CASE_OPERATIONS = ['show', 'compare', 'open', 'note', 'pin', 'link', 'withdraw-link', 'assess', 'recheck', 'incident-link', 'action', 'action-event', 'recheck-question', 'close-object'] as const;
const CLI_INDICATOR_OPERATIONS = ['revise', 'inspect', 'stix', 'misp', 'impact'] as const;

// Human-facing command reference kept separate from command execution so
// additions do not expand the already broad runtime controller.

const HELP_INTRO = `WHOISleuth CLI
Domain investigation from your terminal.

Quick start:
  whoisleuth lookup example.test --plan
  whoisleuth commands --common
  whoisleuth lookup --help

These commands make no requests. A plan shows the sources and limits.
With no arguments, an interactive terminal can open a launcher;
it shows a plan and asks before collecting. Otherwise you see this help.

Live collection:
  whoisleuth example.test
  whoisleuth lookup example.test --deep
  cat domains.txt | whoisleuth bulk --jsonl

These commands contact sources immediately, without a confirmation prompt.
Fast lookup is the default; deep collection is optional and can disclose
the target to additional sources.
`;

const HELP_FOOTER = `
Run "whoisleuth commands" for the full list, including specialist tools.
Search by task, format or flag: whoisleuth commands --find "compare saved lookups"
Explain a flag offline: whoisleuth commands --explain --browse
In a terminal, run whoisleuth with no arguments and choose b to build a command without running it.
Run "whoisleuth <command> --help" for usage, examples and limits.

Common options (where supported):
  --json, --jsonl    Machine-readable output; diagnostics go to stderr
  --output <file>    Save privately and atomically; --force replaces a file
  --no-color         Disable terminal colours
  --config <file>    Read explicit defaults; --profile selects a named set
                     For registry-scaffold, --profile selects a fixture; --config is not accepted.

Copyright 2026 slicedearth. Licensed under AGPL-3.0-only.
Source and licence: ${WHOISLEUTH_SOURCE_REPOSITORY_URL}
`;

const COMMON_OPTIONS = Object.freeze([
  '--help', '--output', '--force', '--config', '--profile', '--palette',
] as const satisfies readonly (keyof typeof CLI_OPTION_DEFINITIONS)[]);
const REGISTRY_SCAFFOLD_COMMON_OPTIONS = Object.freeze(
  COMMON_OPTIONS.filter((option) => option !== '--config' && option !== '--profile'),
);

function commonOptionsForSeed(seed: Pick<CliCommandSeed, 'bootstrapProfile' | 'commonOptions'>): readonly CliOption[] {
  return seed.commonOptions ?? (seed.bootstrapProfile === 'command_owned' ? REGISTRY_SCAFFOLD_COMMON_OPTIONS : COMMON_OPTIONS);
}

function positional(
  name: string,
  valueKind: CliPositionalValueKind,
  minimum: number,
  maximum: number,
  values: readonly string[] = [],
  inputSource: CliPositionalInputSource = 'argv',
  requiredWhenOptions: readonly string[] = [],
): CliPositionalSpec {
  return Object.freeze({
    name,
    valueKind,
    minimum,
    maximum,
    values: Object.freeze([...values]),
    inputSource,
    requiredWhenOptions: Object.freeze([...requiredWhenOptions]),
  });
}

const NO_POSITIONALS: readonly CliPositionalSpec[] = Object.freeze([]);
const OPTIONAL_FILE_POSITIONAL = Object.freeze([positional('source', 'file', 0, 1, [], 'argv_or_stdin')]);
const OPTIONAL_TEXT_POSITIONAL = Object.freeze([positional('subject', 'text', 0, 1, [], 'argv_or_stdin')]);


type CliOptionDefinition = Readonly<{
  description: (command: CliCommand) => string;
  defaultValue: (command: CliCommand, deep: boolean) => string | number | null;
  valueKind: (command: CliCommand) => CliOptionValueKind;
  values: (command: CliCommand) => readonly string[];
  occurrence: CliOptionOccurrence;
  acceptsOptionLikeValue: boolean;
  metaAction: CliMetaActionId | null;
  integerRanges: (command: CliCommand) => readonly CliOptionIntegerRange[];
}>;

const NO_INTEGER_RANGES = () => Object.freeze([] as CliOptionIntegerRange[]);
const BASE_INTEGER_RANGE = (minimum: number, maximum: number): CliOptionIntegerRange => (
  Object.freeze({ minimum, maximum, whenOptionPresent: null })
);
const DEEP_INTEGER_RANGE = (minimum: number, maximum: number): CliOptionIntegerRange => (
  Object.freeze({ minimum, maximum, whenOptionPresent: '--deep' })
);
function optionDefinition(
  valueKind: CliOptionValueKind | ((command: CliCommand) => CliOptionValueKind),
  description: string | ((command: CliCommand) => string),
  options: Readonly<{
    defaultValue?: string | number | ((command: CliCommand, deep: boolean) => string | number | null);
    values?: readonly string[] | ((command: CliCommand) => readonly string[]);
    occurrence?: CliOptionOccurrence;
    acceptsOptionLikeValue?: boolean;
    metaAction?: CliMetaActionId;
    integerRanges?: (command: CliCommand) => readonly CliOptionIntegerRange[];
  }> = {},
): CliOptionDefinition {
  const configuredValues = options.values;
  const configuredDefault = options.defaultValue;
  return Object.freeze({
    description: typeof description === 'function' ? description : () => description,
    defaultValue: typeof configuredDefault === 'function' ? configuredDefault : () => configuredDefault ?? null,
    valueKind: typeof valueKind === 'function' ? valueKind : () => valueKind,
    values: typeof configuredValues === 'function'
      ? configuredValues
      : () => Object.freeze([...(configuredValues ?? [])]),
    occurrence: options.occurrence ?? 'once',
    acceptsOptionLikeValue: options.acceptsOptionLikeValue ?? false,
    metaAction: options.metaAction ?? null,
    integerRanges: options.integerRanges ?? NO_INTEGER_RANGES,
  });
}

const flag = (description: string, occurrence: CliOptionOccurrence = 'once') => optionDefinition('flag', description, { occurrence });
const file = (description: string) => optionDefinition('file', description);
const text = (description: string, acceptsOptionLikeValue = false) => optionDefinition('text', description, { acceptsOptionLikeValue });
const enumeration = (description: string, values: readonly string[], defaultValue?: string) => optionDefinition('enum', description, { values, ...(defaultValue === undefined ? {} : { defaultValue }) });
const integer = (description: string, ranges: (command: CliCommand) => readonly CliOptionIntegerRange[], defaultValue: CliOptionDefinition['defaultValue']) => (
  optionDefinition('integer', description, { integerRanges: ranges, defaultValue })
);

const MANIFEST_ENTRY_IDS = Array.from({ length: MAX_INVESTIGATION_MANIFEST_ARTIFACTS }, (_, index) => `artifact-${index + 1}`);
const CLI_OPTION_DEFINITIONS = Object.freeze({
  '--input-format': enumeration('Select the local observation input format.', ['mapping', ...RECON_JSONL_FORMATS], 'mapping'),
  '--stdio': flag('Serve the optional local read-only MCP protocol on stdin/stdout.'),
  '--allow-model-disclosure': flag('Acknowledge that the connected client may send selected evidence to its model provider.'),
  '--help': optionDefinition('flag', 'Show command usage, options and an example without executing it.', { metaAction: 'help' }),
  '--output': file('Write output atomically to this local file.'),
  '--force': flag('Allow replacement of the selected output file.'),
  '--recover-output': flag('On a failed save, offer one interactive retry or a new file without repeating the command.'),
  '--config': file('Load explicit versioned CLI configuration from this file.'),
  '--profile': text('Select a named profile from the supplied configuration.', true),
  '--palette': enumeration('Choose the terminal colour palette; redirected output and no-colour settings still take precedence.', ['auto', 'light', 'dark']),
  '--network': flag('Include the optional public DNS, HTTPS and WHOIS (port 43) runtime checks.'),
  '--json': flag('Write structured JSON to stdout or the selected output file.'),
  '--reported-action': optionDefinition('enum', 'Record an analyst-reported identity action; repeat for separate actions.', { values: IDENTITY_ACTIONS.map(action => action.id), occurrence: 'repeatable' }),
  '--trusted-auth-header': optionDefinition('text', 'Select a recognised receiver header by part:header-index. This records analyst trust, not independent authentication; repeat for separate headers.', { occurrence: 'repeatable' }),
  '--page-origin': optionDefinition('text', 'For HAR intake without a recorded document request, select which recorded origin was the page. The terminal summary labels it as your selection.'),
  '--intake-context': optionDefinition('file', 'Read one selected version-1 distribution declaration or version-2 digest-bound phone/destination selection file. Declarations remain attributed claims.'),
  '--locate-selected': flag('Show private excerpts at explicitly selected phone ranges in the exact matching plaintext original. Terminal output only.'),
  '--inventory': optionDefinition('file', 'Select an offline known-good hostname inventory for indicator-set impact.'),
  '--package': flag('Verify a portable evidence ZIP or encrypted package rather than a single report.'),
  '--folder': file('Verify the evidence package within this selected folder.'),
  '--quiet': flag('Suppress ordinary terminal presentation.', 'idempotent'),
  '--no-color': flag('Suppress ANSI colour in terminal output.', 'idempotent'),
  '--common': flag('Show only commands marked as common.'),
  '--find': text('Find a task, format or exact option such as --browse. Quote multiple words to require all of them.', true),
  '--group': enumeration('Filter commands by task group.', ['investigate', 'respond', 'assure', 'utilities']),
  '--mode': enumeration('Filter commands by offline or network collection mode.', ['offline', 'network']),
  '--workflow': text('Label the workflow recorded in the evidence manifest.', true),
  '--configuration-digest': text('Record a supplied configuration digest in the manifest provenance.', true),
  '--junit': flag('Write JUnit XML for automated result reporting.'),
  '--markdown': flag('Write a Markdown report.'),
  '--html': flag('Write an HTML report.'),
  '--no-attribution': flag('Omit the optional product attribution from presentation output.'),
  '--fast': flag('Select registration-first Fast collection.'),
  '--deep': flag('Select broader Deep collection and its additional source requests.'),
  '--exact-url': flag('With Deep Lookup, send the selected URL path and query to the website; omit its fragment.'),
  '--observer': text('Attach the supplied observer label to the retained observation.'),
  '--vantage': text('Attach the supplied collection-vantage label.'),
  '--plan': flag('Describe intended collection and limits without making requests.'),
  '--summary': flag('Show a concise terminal result.'),
  '--verbose': flag('Show the detailed terminal result.'),
  '--browse': flag('Open the interactive terminal evidence browser.'),
  '--plain': flag('Print a compact text summary for pipelines without colour, wrapping or progress. Use --json for a versioned document.'),
  '--linear': flag('Read the report in order, without columns, colour, moving progress or screen redraws.'),
  '--interactive': flag('Prompt for missing supported inputs on an interactive terminal.'),
  '--save-lookup': file('After a normal evidence-browser close, save the completed private Lookup JSON to a new file.'),
  '--strict-exit': flag('Use the command’s strict outcome policy when deciding the exit status.'),
  '--brand-profile': file('Read a local Brand Profile export for danger-policy comparisons; no additional requests or profile retention.'),
  '--brand-id': text('Select an exact profile ID when --brand-profile contains multiple profiles.'),
  '--source-edition': file('Apply a reviewed local edition to a Deep Lookup, or recheck a saved Deep Lookup against SSLBL.'),
  '--source-digest': text('Verify the edition against its separately obtained sha256: digest.'),
  '--source-cache': file('Read an SSLBL or KEV cache for a Deep Lookup, or SSLBL for offline certificate review; never refresh it.'),
  '--fail-on': optionDefinition('policy_list', 'Return a failure-policy exit status for the selected comma-separated outcomes.', {
    values: (command) => CLI_FAIL_POLICIES_BY_COMMAND[command as CliFailPolicyCommand] ?? [],
  }),
  '--events': flag('Emit collection progress events on stderr.'),
  '--jsonl': flag('Write one JSON record per line.'),
  '--stream': flag('With --jsonl, write each record as its target settles, in completion order; each record keeps its input index.'),
  '--csv': flag('Write compact CSV rows.'),
  '--csv-with-metadata': flag('Write CSV with source, observation-time and collection-state metadata.'),
  '--domains': flag('Write the selected domain names only.'),
  '--queries': flag('Write the selected original queries only.'),
  '--registered-only': flag('Keep registered results in the presented output.'),
  '--inconclusive-only': flag('Keep inconclusive results in the presented output.'),
  '--errors-only': flag('Keep error results in the presented output.'),
  // Higher ceilings do not automatically increase the default collection load.
  '--concurrency': integer('Set the maximum number of concurrent collection tasks.',
    () => Object.freeze([
      BASE_INTEGER_RANGE(1, bulkConcurrencyLimit('fast')),
      DEEP_INTEGER_RANGE(1, bulkConcurrencyLimit('deep')),
    ]), (_command, deep) => Math.min(deep ? 2 : 4, bulkConcurrencyLimit(deep ? 'deep' : 'fast'))),
  '--checkpoint': file('Save resumable collection state to this local file.'),
  '--resume': flag('Resume collection from the selected checkpoint.'),
  '--tlds': text('Use this comma-separated set of domain endings. The TLD typo family separately adds delegated typing variants of the seed\'s ending; leave it out with --families.', true),
  '--preset': enumeration('Choose candidate-generation families; explicit families select a custom set instead.', ['common', 'impersonation', 'all'], 'all'),
  '--families': text('Select the candidate-generation families explicitly.'),
  '--keyboard': enumeration('Choose keyboard layouts for adjacent-key candidates.', ['qwerty', 'azerty', 'qwertz', 'all'], 'qwerty'),
  '--dictionary': file('Read candidate words from this local dictionary.'),
  '--snapshot': file('Use this retained observation snapshot.'),
  '--popularity-list': file('Mark candidates found in this ranked domain list, such as a downloaded Tranco CSV.'),
  '--scan-limit': integer('Limit the number of generated candidates to collect.', () => Object.freeze([
    BASE_INTEGER_RANGE(1, bulkQueryLimit('fast')),
    DEEP_INTEGER_RANGE(1, bulkQueryLimit('deep')),
  ]), (_command, deep) => Math.min(deep ? 50 : 100, bulkQueryLimit(deep ? 'deep' : 'fast'))),
  '--chunk-size': integer('Set the number of candidates processed per checkpoint chunk.', () => Object.freeze([BASE_INTEGER_RANGE(1, 100)]), () => 25),
  '--resolver': text('Choose the supported DNS resolver for collection.'),
  '--resolvers': text('Explicitly select two HTTPS DNS resolvers: cloudflare,google.', true),
  '--permitted-use': flag('Acknowledge permitted operational use or existing permission under the selected directory’s terms.'),
  '--allowlist': file('Read reviewed domains whose priority should be suppressed, without changing their evidence.'),
  '--observation-snapshot': file('Compare with this retained observation snapshot.'),
  '--acquisition-only': flag('Present only acquisition candidates.'),
  '--suppressed-only': flag('Present only candidates suppressed by the allowlist.'),
  '--selectors': text('Supply explicit DKIM selectors; no selector enumeration is performed.', true),
  '--signature-index': integer('Choose the DKIM signature ordinal in original header order when more than one is present.', () => Object.freeze([BASE_INTEGER_RANGE(1, MAX_DKIM_SIGNATURES)]), () => null),
  '--retired-selectors': text('Supply previously retired DKIM selectors for review.', true),
  '--mail-profile': enumeration('Choose the expected mail posture for the review.', ['standard', 'defensive-no-mail', 'parked'], 'standard'),
  '--sarif': flag('Write the posture review as SARIF.'),
  '--owned-domain': flag('Declare that the reviewed domain is owned by the analyst.'),
  '--include-identifiers': flag('Include observation hostnames and retained leaf SHA-1 fingerprints, which are omitted by default.'),
  '--include-inherited-dns': flag('Explicitly review inherited DMARC, reporting boundaries and parent-delegation evidence.'),
  '--trust-anchor': file('Read the analyst-selected DNSSEC trust anchor.'),
  '--owned-or-authorized': flag('Acknowledge ownership or permission for this active collection.'),
  '--active-probe': flag('Explicitly enable the bounded active protocol exchange.'),
  '--suffix': text('Select the registry suffix.', true),
  '--scenario': enumeration('Choose the expected registry fixture outcome.', ['registered', 'not_found', 'inconclusive']),
  '--summary-json': flag('Write the concise structured summary.'),
  '--passphrase-file': file('Read the archive passphrase from a local file, not a command-line value.'),
  '--manifest': file('Use the selected investigation manifest.'),
  '--bagit': flag('Verify the selected package as BagIt 1.0.'),
  '--manifest-entry': enumeration('Select an artefact entry from the supplied manifest or baseline evidence package.', MANIFEST_ENTRY_IDS),
  '--comparison-manifest-entry': enumeration('Select the response packet entry from the comparison evidence package.', MANIFEST_ENTRY_IDS),
  '--comparison-passphrase-file': file('Read the comparison package passphrase from a separate local file.'),
  '--search': text('Search the selected local archive.'),
  '--require-match': flag('Require the local archive search to find a match.'),
  '--reveal': flag('Include retained values otherwise redacted by archive inspection.'),
  '--expect-content-digest': text('Compare archive content with the supplied version-qualified or historical digest.', true),
  '--private-key-file': file('Read the private signing key from this local file.'),
  '--public-key-file': file('Read the public verification key from this local file.'),
  '--trust-store-file': file('Read the analyst-selected signer trust store.'),
  '--mmdb': file('Read one selected local MMDB (up to 512 MiB); version-2 queries require a justified freshness policy.'),
  '--against-lookup': file('Compare a saved DNS change rehearsal with one later saved domain Lookup or evidence export.'),
  '--check-intended': enumeration('Also compare one intended rehearsal record set with the later Lookup; reported separately from the strict NS/DS result.', ['mx']),
  '--require-intended': enumeration('Return exit 4 unless the requested intended record comparison matches; a mismatch and an unverified result both fail, with their reasons kept in the report.', ['mx']),
  '--anchor-at': text('Review a selected root trust-anchor XML at this explicit date and time, including timezone.'),
  '--anchor-signature': file('Verify a selected detached CMS signature over the unchanged root trust-anchor XML.'),
  '--anchor-ca': file('Read the certificate-only PEM containing the deliberately selected signing CA.'),
  '--anchor-ca-sha256': text('Match an independently verified SHA-256 fingerprint of the selected signing CA certificate.'),
  '--assist-proof': enumeration('Select bounded local proof files interactively; prompts use stderr and no request is made.', ['ct', 'timestamp']),
  '--audience': enumeration('Choose the export audience and its field-disclosure policy.', ['internal', 'trusted', 'public']),
  '--reviewed': flag('Confirm the required human review of the exported material.'),
  '--previous': file('Compare against this earlier retained report.'),
  '--new-only': flag('Keep only results absent from the --previous output.'),
  '--ct-results': file('Read certificate-log search JSON written by ct-search --json.'),
  '--archive-history': file('Read web archive history JSON written by archive-history --json.'),
  '--state': file('Retain bounded local monitoring progress and attempt accounting in this private file.'),
  '--preview-state': flag('Inspect initial dispatch and available attempts from the selected local monitor state, without executing or writing.'),
  '--limit': integer('Limit the number of watchlist targets checked in this run.', () => Object.freeze([BASE_INTEGER_RANGE(1, 20)]), () => 20),
  '--marking': enumeration('Declare the information-sharing marking.', ['clear', 'green', 'amber', 'amber-strict', 'red']),
  '--recipient-scope': enumeration('Declare the intended recipient scope.', ['public', 'community', 'organization', 'named-recipients']),
  '--purpose': text('Record the purpose of the intended sharing.'),
  '--human-reviewed': flag('Confirm that a person reviewed the material.', 'idempotent'),
  '--personal-data-reviewed': flag('Confirm that personal-data disclosure was reviewed.', 'idempotent'),
  '--redactions-confirmed': flag('Confirm that the intended redactions were checked.', 'idempotent'),
  '--list': flag('List available workflow recipes.'),
  '--explain': enumeration('Explain a selected workflow without executing it.', INVESTIGATION_PLAN_RECIPES),
  '--select': optionDefinition('text', 'Bind a literal input to a workflow step; repeat for further inputs.', { occurrence: 'repeatable', acceptsOptionLikeValue: true }),
  '--use-artifact': optionDefinition('text', 'Connect a step input to an earlier compatible output.', { occurrence: 'repeatable' }),
  '--confirm-review': optionDefinition('text', 'Confirm human review for the named step in this invocation.', { occurrence: 'repeatable' }),
  '--approve-network': flag('Approve the workflow’s declared network steps for this invocation.'),
  '--preview': flag('Preview locally without running a workflow, writing a checkpoint or opening an MCP session.'),
  '--preview-summary': flag('Summarise selected MCP evidence and potential disclosure scope locally without printing tool results or starting a client session.'),
  '--left-session': text('Select the left-hand retained capture session.', true),
  '--right-session': text('Select the right-hand retained capture session.', true),
  '--compact': flag('Write a compact report presentation.'),
  '--case-id': text('Select the retained case identifier.'),
  '--claim-pin': optionDefinition('text', 'Select a Case pin by ID. Repeat for up to five pins in one Case. For a leading hyphen use --claim-pin=ID. Reports omit IDs.', { occurrence: 'repeatable' }),
  '--claim-file': text('Select the Case original by attachment ID, not a path. For a leading hyphen use --claim-file=ID. Reports omit IDs.'),
  '--pick-claim': flag('Choose one eligible Case observation and one original it references from a local ZIP package at a terminal prompt on stderr.'),
  '--domain': text('Supply the case domain.'),
  '--title': text('Supply the case title.'),
  '--new-incident': flag('Create a separate incident instead of updating a matching case.'),
  '--text': text('Supply the note text directly.'),
  '--note-file': file('Read note text from a selected local file.'),
  '--input': file('Read the selected local input file.'),
  '--expect-file-digest': text('Require the input file to match this SHA-256 digest.'),
  '--receipt-digest': text('Require the baseline response packet to match this recorded delivery-receipt digest.'),
  '--comparison-receipt-digest': text('Require the comparison response packet to match its own recorded delivery-receipt digest.'),
  '--show-values': flag('Include the compared values; otherwise only fields, record IDs and change states are shown.'),
} as const satisfies Readonly<Record<string, CliOptionDefinition>>);

type CliOption = keyof typeof CLI_OPTION_DEFINITIONS;

function constraint(
  value: CliGrammarConstraint,
): CliGrammarConstraint {
  if (value.kind === 'mutually_exclusive') {
    return Object.freeze({ ...value, options: Object.freeze([...value.options]) });
  }
  if (value.kind === 'required') {
    return Object.freeze({ ...value, options: Object.freeze([...value.options]) });
  }
  if (value.kind === 'excludes_all' || value.kind === 'value_excludes') {
    return Object.freeze({ ...value, excludedOptions: Object.freeze([...value.excludedOptions]) });
  }
  return Object.freeze({ ...value, requiredOptions: Object.freeze([...value.requiredOptions]) });
}

const EMPTY_CONSTRAINTS: readonly CliGrammarConstraint[] = Object.freeze([]);
const FILE_OUTPUT_CONSTRAINTS = Object.freeze([
  constraint({ kind: 'requires_all', option: '--force', requiredOptions: ['--output'] }),
] satisfies readonly CliGrammarConstraint[]);
const QUIET_OUTPUT_CONSTRAINT = constraint({
  kind: 'mutually_exclusive',
  options: ['--quiet', '--output'],
});
const PRESENTATION_OPTIONS = Object.freeze([
  ['--json', 'JSON', 'json'], ['--jsonl', 'JSON Lines', 'jsonl'], ['--junit', 'JUnit XML', 'junit'],
  ['--csv', 'CSV', 'csv'],
  ['--csv-with-metadata', 'CSV with evidence metadata', 'csv_metadata'],
  ['--domains', 'domain list', 'domains'], ['--queries', 'query list', 'queries'],
  ['--markdown', 'Markdown', 'markdown'], ['--html', 'HTML', 'html'], ['--sarif', 'SARIF', 'sarif'],
  ['--summary-json', 'summary JSON', 'summary_json'],
] as const);
const MACHINE_OUTPUT_OPTIONS: readonly string[] = Object.freeze(PRESENTATION_OPTIONS.map(([option]) => option));

function optionSpec(command: CliCommand, option: CliOption, scope: CliOptionScope, definition: CliOptionDefinition = CLI_OPTION_DEFINITIONS[option]): CliOptionSpec {
  const valueKind = definition.valueKind(command);
  const values = definition.values(command);
  return Object.freeze({
    option,
    scope,
    arity: valueKind === 'flag' ? 0 : 1,
    valueKind,
    values: Object.freeze([...values]),
    integerRanges: Object.freeze([...definition.integerRanges(command)]),
    occurrence: definition.occurrence,
    acceptsOptionLikeValue: definition.acceptsOptionLikeValue,
    metaAction: definition.metaAction,
  });
}

function grammarConstraints(
  commandOptions: readonly CliOption[],
  commandConstraints: readonly CliGrammarConstraint[],
  commonOptions: readonly CliOption[] = COMMON_OPTIONS,
): readonly CliGrammarConstraint[] {
  const machineOutputOptions = commandOptions.filter((option) => MACHINE_OUTPUT_OPTIONS.includes(option));
  return Object.freeze([
    ...(commonOptions.includes('--output') ? FILE_OUTPUT_CONSTRAINTS : []),
    ...(commandOptions.includes('--recover-output') ? [constraint({
      kind: 'requires_any', option: '--recover-output',
      requiredOptions: commandOptions.includes('--save-lookup') ? ['--output', '--save-lookup'] : ['--output'],
    })] : []),
    ...(commandOptions.includes('--quiet') && commonOptions.includes('--output') ? [QUIET_OUTPUT_CONSTRAINT] : []),
    ...(commandOptions.includes('--quiet') && machineOutputOptions.length > 0
      ? [constraint({ kind: 'excludes_all', option: '--quiet', excludedOptions: machineOutputOptions })]
      : []),
    ...(commandOptions.includes('--events') && commonOptions.includes('--output')
      ? [constraint({ kind: 'mutually_exclusive', options: ['--events', '--output'] })]
      : []),
    ...(commandOptions.includes('--browse') && commonOptions.includes('--output')
      ? [constraint({ kind: 'mutually_exclusive', options: ['--browse', '--output'] })]
      : []),
    ...(commandOptions.includes('--plain') && commandOptions.includes('--linear')
      ? [
          constraint({ kind: 'mutually_exclusive', options: ['--plain', '--linear'] }),
          ...['--plain', '--linear'].map(option => constraint({
            kind: 'excludes_all', option,
            excludedOptions: [...machineOutputOptions, ...commandOptions.filter(item =>
              ['--browse', '--summary', '--verbose', '--quiet', '--events', '--recover-output'].includes(item))],
          })),
        ] : []),
    ...commandConstraints,
  ]);
}

type CliCommandSeed = Readonly<{
  reference: CommandDetail;
  collection: CommandCollection;
  summary: string;
  options: readonly CliOption[];
  optionOverrides?: Readonly<Partial<Record<CliOption, CliOptionDefinition>>>;
  positionals: readonly CliPositionalSpec[];
  constraints: readonly CliGrammarConstraint[];
  handlerOwner: CliExecutionOwner;
  networkEffect: CliNetworkEffect;
  common: boolean;
  commonOptions?: readonly typeof COMMON_OPTIONS[number][];
  schemaIdentifiers: readonly string[];
  primaryArtefacts: readonly string[];
  planSupport: boolean;
  additionalOutputFormats: readonly string[];
  bootstrapProfile: 'allowed' | 'command_owned';
}>;

function commandSeed<const Owner extends CliExecutionOwner, const Options extends readonly CliOption[]>(
  seed: Omit<CliCommandSeed, 'collection' | 'handlerOwner' | 'options' | 'optionOverrides'> & {
    collection: Pick<CommandCollection, 'scope'>;
    handlerOwner: Owner;
    options: Options;
    optionOverrides?: Readonly<Partial<Record<NoInfer<Options[number]> | typeof COMMON_OPTIONS[number], CliOptionDefinition>>>;
  },
): CliCommandSeed & { readonly handlerOwner: Owner; readonly options: readonly Options[number][] } {
  const admitted = new Set<string>([...seed.options, ...commonOptionsForSeed(seed)]);
  for (const option of Object.keys(seed.optionOverrides ?? {})) {
    if (!admitted.has(option)) throw new TypeError(`Cannot override an undeclared command option: ${option}.`);
  }
  return Object.freeze({
    ...seed,
    reference: Object.freeze({ ...seed.reference }),
    collection: Object.freeze({
      mode: seed.networkEffect === 'offline' ? 'offline' : 'network',
      scope: seed.collection.scope,
    }),
    options: Object.freeze([...seed.options]),
    ...(seed.commonOptions ? { commonOptions: Object.freeze([...seed.commonOptions]) } : {}),
    ...(seed.optionOverrides ? { optionOverrides: Object.freeze({ ...seed.optionOverrides }) } : {}),
    positionals: Object.freeze([...seed.positionals]),
    constraints: Object.freeze([...seed.constraints]),
    schemaIdentifiers: Object.freeze([...seed.schemaIdentifiers]),
    primaryArtefacts: Object.freeze([...seed.primaryArtefacts]),
    additionalOutputFormats: Object.freeze([...seed.additionalOutputFormats]),
  });
}

export { LEGACY_WORKSPACE_ARCHIVE_VERSIONS, LEGACY_WORKSPACE_ARCHIVE_DESCRIPTION, PUBLISHED_V2_LOOKUP_EVIDENCE_VERSIONS, LEGACY_WORKSPACE_ARCHIVE_SCOPE, INLINE_COMMAND_FAMILIES, CLI_CASE_OPERATIONS, CLI_INDICATOR_OPERATIONS, CLI_META_ACTIONS, CLI_META_ACTION_BY_ID, HELP_INTRO, HELP_FOOTER, COMMON_OPTIONS, REGISTRY_SCAFFOLD_COMMON_OPTIONS, commonOptionsForSeed, positional, NO_POSITIONALS, OPTIONAL_FILE_POSITIONAL, OPTIONAL_TEXT_POSITIONAL, NO_INTEGER_RANGES, BASE_INTEGER_RANGE, DEEP_INTEGER_RANGE, optionDefinition, flag, file, text, enumeration, integer, CLI_OPTION_DEFINITIONS, constraint, EMPTY_CONSTRAINTS, FILE_OUTPUT_CONSTRAINTS, QUIET_OUTPUT_CONSTRAINT, PRESENTATION_OPTIONS, MACHINE_OUTPUT_OPTIONS, optionSpec, grammarConstraints, commandSeed };
export type { CompletionShell, CommandDetail, CommandCollection, CliNetworkEffect, CliInvocationNetworkEffect, CliDisclosureClass, CliHandlerOwner, InlineCommandFamily, CliExecutionOwner, CliCommandDefinition, CliOptionDefinition, CliOption, CliCommandSeed };
