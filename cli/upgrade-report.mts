// What a script written for an earlier release has to know about this one.
//
// This module is fixed text. It runs no command, opens no file, reads no Git history and makes no request. The runner
// handles the common --config, --profile and --output options. Each entry belongs to the release that made the change and
// says what that release does, so versions are written out here and do not follow later code. A report lists the entries of
// every release after the earlier one, up to the installed one. An entry that was written for a release still to come
// appears once that release is installed. test/cli-upgrade-report.test.mts compares the reports with the recorded contracts and
// with the installed command registry and schema inventory, and runs every example. A missing or wrong entry fails there.

import { CLI_UPGRADE_REPORT_SCHEMA, CLI_UPGRADE_REPORT_VERSION, type CliUpgradeSourceRelease } from '../packages/contracts/cli-doctor.mts';
import { LOCAL_MONITOR_REVIEW_SCHEMA, LOCAL_MONITOR_STATE_SCHEMA } from '../packages/contracts/monitoring-plan.mts';
import { WATCHLIST_SCHEMA } from '../packages/contracts/workspace-portability.mts';
import type { CliCommand } from './command-reference.mts';

/** `update`: a script that uses this can break. `check`: the same field, file or exit status can now mean something else. `added`: new, and nothing earlier depends on it. */
export const CLI_UPGRADE_ACTIONS = Object.freeze(['update', 'check', 'added'] as const);
type CliUpgradeAction = typeof CLI_UPGRADE_ACTIONS[number];

type CliUpgradeOutput = Readonly<{
  schema: string;
  /** Null when the earlier release had no such output. */
  previousVersion: number | null;
  currentVersion: number;
  /** Versions that the commands accept as input since this change. Empty when no command reads this output. */
  readsVersions: readonly number[];
}>;

/** One command's exit status in the situation that the change describes, not for every use of the command. */
type CliUpgradeExit = Readonly<{ command: CliCommand; previous: readonly number[]; current: number }>;

export type CliUpgradeChange = Readonly<{
  id: string;
  /** The release that made the change. */
  release: string;
  action: CliUpgradeAction;
  title: string;
  commands: readonly CliCommand[];
  /** Options that this change adds. */
  addedOptions: readonly string[];
  outputs: readonly CliUpgradeOutput[];
  exits: readonly CliUpgradeExit[];
  previous: string;
  current: string;
  migration: string;
  example: Readonly<{ commands: readonly string[]; shows: string }>;
}>;

export type CliUpgradeReport = Readonly<{
  schema: typeof CLI_UPGRADE_REPORT_SCHEMA;
  version: typeof CLI_UPGRADE_REPORT_VERSION;
  previousRelease: CliUpgradeSourceRelease;
  installedRelease: string;
  removedCommands: readonly CliCommand[];
  removedOptions: readonly string[];
  changes: readonly CliUpgradeChange[];
  limitations: readonly string[];
}>;

type ChangeInput = Pick<CliUpgradeChange, 'id' | 'action' | 'title' | 'commands' | 'previous' | 'current' | 'migration' | 'example'>
  & Partial<Pick<CliUpgradeChange, 'addedOptions' | 'outputs' | 'exits'>>;

const changeIn = (release: string) => (input: ChangeInput): CliUpgradeChange => ({
  id: input.id, release, action: input.action, title: input.title, commands: input.commands,
  addedOptions: input.addedOptions ?? [], outputs: input.outputs ?? [], exits: input.exits ?? [],
  previous: input.previous, current: input.current, migration: input.migration, example: input.example,
});

const change = changeIn('3.0.0');
const CHANGES_IN_3_0: readonly CliUpgradeChange[] = [
  change({
    id: 'workflow-run-saved-run-kept', action: 'update', title: 'A text report no longer replaces a saved workflow',
    commands: ['workflow-run'], exits: [{ command: 'workflow-run', previous: [0, 4], current: 2 }],
    previous: 'With --output and --force but no --json, the text report replaced the saved workflow in that file. The workflow could not be resumed, although the command could exit 0.',
    current: 'The command exits 2 before any step runs, and the file is left exactly as it was. An ordinary text report can still be replaced.',
    migration: 'Add --json to update the saved workflow, or write the text report to another file.',
    example: {
      commands: [
        'whoisleuth workflow-run evidence-handoff example-review --resume run.json --output run.json --force --json',
        'whoisleuth workflow-run evidence-handoff example-review --resume run.json --output report.txt',
      ],
      shows: 'The first command updates the saved workflow. The second writes a text report and leaves the workflow alone.',
    },
  }),
  change({
    id: 'watchlist-version', action: 'update', title: 'Exported Watchlists use a packed format',
    commands: ['watchlist-review', 'monitor-tick'],
    outputs: [{ schema: WATCHLIST_SCHEMA, previousVersion: 7, currentVersion: 9, readsVersions: [2, 3, 4, 5, 6, 7, 8, 9] }],
    previous: 'watchlist-review export and an approved monitor-tick --json wrote version 7, with one record for each domain in results.',
    current: 'Both write version 9. The names are in domains and their values are in columns under current. Both read versions 2 to 9. In 2.14.0, watchlist-review plan and export exit 3 for input that holds a version 9 list. monitor-tick exits 3 for a plan that holds one, with a version 1 or version 2 state file.',
    migration: 'Upgrade each computer that runs watchlist-review or monitor-tick on these files before you give it a new one, and update any script that reads results. Keep the version 7 files if you may return to 2.14.0, because 3.0.0 does not write that version.',
    example: { commands: ['whoisleuth watchlist-review export selection.json'], shows: 'The exported document has version 9, and each list has domains instead of results.' },
  }),
  change({
    id: 'monitor-state-version', action: 'update', title: 'The monitor-tick state file is rewritten in a newer format',
    commands: ['monitor-tick'],
    outputs: [{ schema: LOCAL_MONITOR_STATE_SCHEMA, previousVersion: 1, currentVersion: 2, readsVersions: [1, 2] }],
    previous: 'The state file was version 1.',
    current: 'monitor-tick and monitor-review read versions 1 and 2. The next cycle or review that is saved writes version 2. --preview-state does not change the file. In 2.14.0, monitor-tick exits 2 for a version 2 file when the plan is one that it can read, also with --preview-state. It makes no lookups and leaves the file alone.',
    migration: 'Copy the state file, and the plan with its version 7 lists, before the first approved cycle. Use one CLI release for each state file.',
    example: { commands: ['whoisleuth monitor-tick plan.json --state monitor-state.json --preview-state --json'], shows: 'The preview reads a version 1 state file and does not change it.' },
  }),
  change({
    id: 'nameserver-review-version', action: 'update', title: 'The nameserver review has a new version and state',
    commands: ['review-evidence'],
    outputs: [{ schema: 'whoisleuth.nameserver-preflight.review', previousVersion: 1, currentVersion: 2, readsVersions: [] }],
    previous: 'result.version was 1. A nameserver that was only partly observed could have the addressState ready.',
    current: 'result.version is 2, and result.dependencies lists what the nameservers share. A partly observed nameserver has the addressState unknown. The input and the outer document are still version 1. A partial observation still exits 0, or 4 with --strict-exit.',
    migration: 'Accept result.version 2 and treat unknown as not yet checked. Keep sending version 1 input.',
    example: { commands: ['whoisleuth review-evidence nameservers.json --json'], shows: 'result.version is 2 for the same version 1 input.' },
  }),
  change({
    id: 'workflow-run-failed-step-saved', action: 'check', title: 'A workflow is saved when a step fails',
    commands: ['workflow-run'],
    previous: 'With --json and --output, a failed step left no output file.',
    current: 'The completed steps and the failed one are saved, a line on stderr says so, and resuming retries the failed step. The exit status is still that of the failed step.',
    migration: 'Read the exit status or the state field, which is step_failed. A new file no longer means that every step succeeded.',
    example: { commands: ['whoisleuth workflow-run evidence-handoff example-review --resume run.json --preview --json'], shows: 'The step to retry has the state retryable_failure. No step runs.' },
  }),
  change({
    id: 'reopenable-json', action: 'check', title: 'Large JSON is written so that it can be opened again',
    commands: ['view', 'monitor-once', 'workflow-run'], exits: [{ command: 'view', previous: [0], current: 2 }],
    previous: 'The indented JSON could be larger than the same command accepts, so a saved file could not always be opened again.',
    current: 'When only the unindented JSON fits, it is written on one line. When that is also too large, the command exits 2 and writes nothing.',
    migration: 'Parse the whole document instead of reading it line by line, and check the exit status before you use the file.',
    example: { commands: ['whoisleuth view lookup.json --json --output copy.json', 'whoisleuth view copy.json --json'], shows: 'The second command opens what the first one saved.' },
  }),
  change({
    id: 'domain-feed-selector-exit', action: 'check', title: 'A refused feed selector is reported as wrong input',
    commands: ['domain-feed'], exits: [{ command: 'domain-feed', previous: [70], current: 2 }],
    previous: 'An invalid host, a term that is too short or more than 20 terms exited 70, the status for an internal error.',
    current: 'The command exits 2 and says which rule the selector broke.',
    migration: 'Correct the selector when the status is 2. Remove any retry or alert that treated 70 as this mistake.',
    example: { commands: ['whoisleuth domain-feed review tif-mini feed.txt --select term:example --json'], shows: 'The command exits 0. With a term shorter than 3 characters, it exits 2.' },
  }),
  change({
    id: 'evidence-registration-mismatch', action: 'check', title: 'Evidence about another registration is refused',
    commands: ['view', 'verify-artifact', 'diff'],
    exits: [{ command: 'view', previous: [0], current: 2 }, { command: 'verify-artifact', previous: [0], current: 3 }, { command: 'diff', previous: [0], current: 2 }],
    previous: 'view, verify-artifact and diff accepted an evidence export whose availability decision named a different registration from its Lookup.',
    current: 'view and diff exit 2, and verify-artifact exits 3, for such an export with schemaVersion 33, and for an earlier one that also holds DNS, web or other observations of a host. An earlier one without those observations still opens, and view reports its availability as unknown.',
    migration: 'Run the Lookup again and export it. Do not edit the saved export to make it pass.',
    example: { commands: ['whoisleuth verify-artifact evidence.json --json'], shows: 'The command exits 3 for a mismatched export and 0 for a sound one.' },
  }),
  change({
    id: 'risk-calibrate-providers', action: 'check', title: 'Provider results for another domain are not scored',
    commands: ['risk-calibrate'], exits: [{ command: 'risk-calibrate', previous: [0], current: 2 }],
    previous: 'A provider result was scored even when its target was another domain. When one provider had two results, the first was used.',
    current: 'A target that is not the registrable domain of its record exits 2. Results from one provider that contradict each other add nothing to the score.',
    migration: 'Correct each target and keep one result for each provider. Review any threshold that was chosen from the earlier scores.',
    example: { commands: ['whoisleuth risk-calibrate calibration.json --json'], shows: 'The command exits 0 when every target matches. Otherwise it exits 2 and names the record.' },
  }),
  change({
    id: 'domain-spelling', action: 'check', title: 'Two spellings of one domain are compared as one domain',
    commands: ['diff', 'timeline', 'reconcile', 'domain-control', 'page-compare'],
    exits: [
      { command: 'diff', previous: [2], current: 0 }, { command: 'timeline', previous: [2], current: 0 },
      { command: 'reconcile', previous: [2], current: 0 }, { command: 'domain-control', previous: [3], current: 0 },
      { command: 'page-compare', previous: [0], current: 2 },
    ],
    previous: 'Saved Lookups for EXAMPLE.TEST and example.test counted as different domains. diff, timeline, reconcile and domain-control refused them, and page-compare compared the domain with itself.',
    current: 'Letter case and a final dot do not matter. The first four commands accept the files, and page-compare exits 2 because it needs two domains.',
    migration: 'Remove any step that rewrote the domain before a comparison, and any check that relied on the earlier refusal.',
    example: { commands: ['whoisleuth timeline earlier.json later.json --json'], shows: 'Two copies that spell one domain differently give one timeline.' },
  }),
  change({
    id: 'dns-answer-time', action: 'check', title: 'DNS answers without a usable time are not compared',
    commands: ['lookup', 'bulk', 'discover-scan', 'diff', 'timeline', 'reconcile', 'brief', 'mcp'],
    previous: 'A DNS answer counted even when its time was unreadable or later than the file that held it, so a mail record could be reported as equal or different.',
    current: 'lookup, bulk and discover-scan leave that time empty, and the last two mark the DNS answer as partial. diff and timeline report unavailable, reconcile reports non_comparable, brief marks a refused DNS source as partial, and mcp shows both address lists without calling them different. Mail facts from such an answer add nothing to the risk score, so --fail-on danger can give a different exit status.',
    migration: 'Treat unavailable, non_comparable and partial as not checked. They do not mean that nothing changed. Collect again if you need the comparison.',
    example: { commands: ['whoisleuth diff earlier.json later.json --json'], shows: 'comparison.rows gives dns-mx the state unavailable when the later answer has an impossible time.' },
  }),
  change({
    id: 'uninspected-page-values', action: 'check', title: 'A page that was not inspected gives null, not false',
    commands: ['lookup', 'bulk', 'discover-scan'],
    previous: 'availability.hasPasswordField was false when the homepage refused the request, for example with HTTP 403, or was only partly read. A partial HTTP 206 response was read as a whole page. A TXT record such as v=spf10 counted as SPF.',
    current: 'hasPasswordField is null unless the whole page was inspected or a password field was found. Only the response details of an HTTP 206 answer are used. hasSpf is true only for a real SPF record.',
    migration: 'Compare with true and with false. A test such as "not hasPasswordField" also accepts null, which means not checked.',
    example: { commands: ['whoisleuth view lookup.json --json'], shows: 'A saved Lookup keeps availability.hasPasswordField as null, so you can test a script with it offline.' },
  }),
  change({
    id: 'registrar-abuse-contact', action: 'check', title: 'Registrar abuse contacts are labelled as the registrar\'s',
    commands: ['lookup'],
    previous: 'registryInsights.abuseRouting gave the kind registry to every abuse contact that the registry published, including one listed for the registrar.',
    current: 'A contact listed for the registrar has the kind registrar. An address that the answers list for both of them, or for another party, is left out.',
    migration: 'Choose the recipient by kind in a new Lookup, and allow for an empty list. A saved Lookup keeps the label that it was saved with.',
    example: { commands: ['whoisleuth view lookup.json --json'], shows: 'registryInsights.abuseRouting lists the kind and contact that the saved Lookup holds.' },
  }),
  change({
    id: 'posture-incomplete-evidence', action: 'check', title: 'Posture checks report incomplete evidence as info',
    commands: ['posture'],
    previous: 'An invalid MX answer or an incomplete list of registry statuses could still pass. An incomplete list of registry nameservers could cause a warning.',
    current: 'The MX and registry status checks have the status info and say that the evidence is incomplete. Nameservers are compared only with a complete registry list.',
    migration: 'Do not count info as a pass or as a failure. Run posture again when a result has to be conclusive.',
    example: { commands: ['whoisleuth workflow-plan owned-domain-review example.test --json'], shows: 'The plan lists the posture request and the review that follows it. No request is made.' },
  }),
  change({
    id: 'discover-scan-baseline', action: 'check', title: 'The first usable scan answer is a baseline, not a change',
    commands: ['discover-scan'],
    previous: 'With --observation-snapshot, a domain that failed once and then answered was listed in snapshot.changed. generatedAt was the time before collection.',
    current: 'That first answer is counted in neither changed nor unchanged, and snapshot.limitations says how many there were. generatedAt is the time after collection.',
    migration: 'Do not expect the changed, unchanged and unavailable domains to add up to the whole scan.',
    example: { commands: ['whoisleuth discover-scan example.test --scan-limit 2 --plan --json'], shows: 'The plan describes the scan. No request is made and no snapshot is written.' },
  }),
  change({
    id: 'portfolio-overdue-days', action: 'check', title: 'Overdue renewals count every started day',
    commands: ['review-evidence'],
    previous: 'In a domain portfolio review, daysUntilExpiry was -1 for a renewal 36 hours overdue and 0 for one 12 hours overdue.',
    current: 'The values are -2 and -1. A renewal due in 36 hours still gives 2.',
    migration: 'Review any rule that compares daysUntilExpiry with 0 or a negative number. Use expiresAt when you need the exact time.',
    example: { commands: ['whoisleuth review-evidence portfolio.json --json'], shows: 'result.renewalQueue has the value -2 for a renewal 36 hours overdue.' },
  }),
  change({
    id: 'command-search', action: 'check', title: 'Command search also finds everyday tasks',
    commands: ['commands'],
    previous: 'commands --find takedown listed no commands.',
    current: 'It lists three. The JSON is still version 1, but a search can return more commands.',
    migration: 'Name the exact command in a script. Do not run the first search result.',
    example: { commands: ['whoisleuth commands --find takedown --json'], shows: 'The list includes registrar-route.' },
  }),
  change({
    id: 'monitor-review', action: 'added', title: 'Review what local monitoring found',
    commands: ['monitor-review'], exits: [{ command: 'monitor-review', previous: [2], current: 0 }],
    outputs: [{ schema: LOCAL_MONITOR_REVIEW_SCHEMA, previousVersion: null, currentVersion: 1, readsVersions: [] }],
    previous: 'There was no such command.',
    current: 'monitor-review lists the changes in a monitor-tick state file that nobody has reviewed. It changes the file only with --acknowledge.',
    migration: 'Nothing to change. Check for the command before a shared script uses it, because 2.14.0 exits 2.',
    example: { commands: ['whoisleuth monitor-review monitor-state.json --json'], shows: 'The outstanding changes are listed and the state file is not changed.' },
  }),
  change({
    id: 'timeline-field', action: 'added', title: 'Follow one registration field through saved copies',
    commands: ['timeline'], addedOptions: ['--field', '--domain'], exits: [{ command: 'timeline', previous: [2], current: 0 }],
    outputs: [{ schema: 'whoisleuth.cli.field-history', previousVersion: null, currentVersion: 1, readsVersions: [] }],
    previous: 'timeline had neither option.',
    current: 'timeline --field compares the registrar, a date or the nameservers across saved copies, and writes a different document. --domain chooses one domain when the copies share several. Without --field, timeline still writes the Lookup timeline.',
    migration: 'Nothing to change. Read the schema of the output before you use its fields.',
    example: { commands: ['whoisleuth timeline earlier.json later.json --field registrar --json'], shows: 'The output is a field history instead of a Lookup timeline.' },
  }),
  change({
    id: 'doctor-upgrade-from', action: 'added', title: 'Read this report',
    commands: ['doctor'], addedOptions: ['--upgrade-from'], exits: [{ command: 'doctor', previous: [2], current: 0 }],
    outputs: [{ schema: CLI_UPGRADE_REPORT_SCHEMA, previousVersion: null, currentVersion: 1, readsVersions: [] }],
    previous: 'doctor had no such option.',
    current: 'doctor --upgrade-from 2.14.0 prints this report as text or JSON. Without the option, doctor still writes its runtime report.',
    migration: 'Nothing to change.',
    example: { commands: ['whoisleuth doctor --upgrade-from 2.14.0 --json'], shows: 'changes has one entry for each difference.' },
  }),
];

/** The changes of each release, oldest first. A later release that adds something gets a list of its own here. */
export const CLI_UPGRADE_CHANGES: readonly CliUpgradeChange[] = [...CHANGES_IN_3_0];
/** The release that a build belongs to. A preview or a build label of 3.1.0 already has the changes of 3.1.0. */
const releaseOf = (version: string) => version.split(/[-+]/u)[0]!;
const isLater = (left: string, right: string) => releaseOf(left).localeCompare(releaseOf(right), 'en', { numeric: true }) > 0;

const limitations = (previousRelease: string, changed: boolean): readonly string[] => [
  `Every ${previousRelease} command and option still exists, with the same defined choices and number ranges or wider ones, and the list of exit statuses is the same.${changed ? ' A command can still refuse an input or a combination that it accepted before, as the entries above say.' : ''}`,
  'Limits that apply while a command runs, such as file sizes, record counts and request limits, were not compared as a whole. An entry names one only where it was tested.',
  'The report covers commands, options, output versions, exit statuses, saved files and JSON values. Terminal wording and help text can also change. Use --json in scripts.',
  'An entry that names a command or a file version applies to that command and version only. The report does not look for or read your scripts or saved results, and it runs none of the examples.',
];

/** Everything that changed after `previousRelease`, up to and including the installed release. */
function buildCliUpgradeReport(previousRelease: CliUpgradeSourceRelease, installedRelease: string, all = CLI_UPGRADE_CHANGES): CliUpgradeReport {
  const changes = all.filter(item => isLater(item.release, previousRelease) && !isLater(item.release, installedRelease));
  return {
    schema: CLI_UPGRADE_REPORT_SCHEMA, version: CLI_UPGRADE_REPORT_VERSION, previousRelease, installedRelease,
    removedCommands: [], removedOptions: [], changes, limitations: limitations(previousRelease, changes.length > 0),
  };
}

const ACTION_HEADINGS: Readonly<Record<CliUpgradeAction, string>> = Object.freeze({
  update: 'Update scripts that use these', check: 'Check scripts that depend on these', added: 'New commands and options',
});

function outputText({ schema, previousVersion, currentVersion }: CliUpgradeOutput): string {
  return `${schema} ${previousVersion === null ? `version ${currentVersion}, new` : `was version ${previousVersion}, now ${currentVersion}`}`;
}

function changeLines(item: CliUpgradeChange): string[] {
  const row = (label: string, value: string) => `  ${label.padEnd(12)} ${value}`;
  return [
    item.title,
    row('Commands', item.commands.join(', ')),
    ...(item.addedOptions.length ? [row('New options', item.addedOptions.join(', '))] : []),
    ...item.outputs.map(output => row('Output', outputText(output))),
    ...item.exits.map(exit => row('Exit status', `${exit.command}: was ${exit.previous.join(' or ')}, now ${exit.current}`)),
    row('Before', item.previous),
    row(`Since ${item.release}`, item.current),
    row('What to do', item.migration),
    row('Example', item.example.shows),
    ...item.example.commands.map(command => `    ${command}`),
    '',
  ];
}

function formatCliUpgradeReport(report: CliUpgradeReport): string {
  const lines = [`Changes for scripts from ${report.previousRelease} to ${report.installedRelease}`, ''];
  for (const action of CLI_UPGRADE_ACTIONS) {
    const items = report.changes.filter(item => item.action === action);
    if (items.length) lines.push(`${ACTION_HEADINGS[action]}:`, '', ...items.flatMap(changeLines));
  }
  if (!report.changes.length) lines.push(report.previousRelease === report.installedRelease ? 'This is the same release, so there is nothing to change.' : 'Nothing that this report covers has changed.', '');
  lines.push('Removed:', `  Commands     ${report.removedCommands.join(', ') || 'none'}`, `  Options      ${report.removedOptions.join(', ') || 'none'}`, '', 'Limits:', ...report.limitations.map(item => `  ${item}`));
  return `${lines.join('\n')}\n`;
}

export { buildCliUpgradeReport, formatCliUpgradeReport };
