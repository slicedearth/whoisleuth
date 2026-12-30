import type { CliCommand } from '../packages/contracts/cli-command-semantics.mts';
import type { CapabilityManifest } from '../packages/contracts/capability-manifest.mts';

type Boundary = Readonly<{
  task: string;
  browser: readonly string[];
  commands: readonly CliCommand[];
  difference: string;
}>;

/** One primary comparison per command, not an equivalence between collectors. */
export const WORKFLOW_BOUNDARIES: readonly Boundary[] = [
  {
    task: 'Check a target', browser: ['/lookup'], commands: ['lookup', 'http', 'tls'],
    difference: 'The console groups results by target; the CLI also exposes individual checks.',
  },
  {
    task: 'Inspect infrastructure', browser: ['/lookup'],
    commands: ['posture', 'resolver-compare', 'peeringdb-context', 'archive-history', 'dnssec-validate'],
    difference: 'Related evidence can appear in Lookup. Standalone requests and offline verification are command-specific.',
  },
  {
    task: 'Authorised mail transport', browser: [], commands: ['mail-transport'],
    difference: 'Explicit protocol checks require a local operator. Reading mail evidence is separate.',
  },
  {
    task: 'Compare or inspect retained files', browser: ['/lookup'],
    commands: ['compare', 'page-compare', 'diff', 'view', 'brief', 'prior-registration', 'review-evidence'],
    difference: 'The console shows supported local previews; file formats, filters and terminal output differ.',
  },
  {
    task: 'Read a message, link or report', browser: ['/lookup', '/link-inspector'],
    commands: ['mail-review', 'mail-headers', 'verify-dkim', 'intake'],
    difference: 'Public inspection is limited to pasted links and text. File tools use the console or local CLI.',
  },
  {
    task: 'Triage a list', browser: ['/bulk'], commands: ['bulk'],
    difference: 'Interactive review and saved sessions are browser features. File input and scripted output use the CLI.',
  },
  {
    task: 'Review candidate names', browser: ['/discover'], commands: ['discover', 'discover-scan'],
    difference: 'Generation and collection are separate; running a scan is an explicit choice.',
  },
  {
    task: 'Review brands', browser: ['/brands'], commands: ['lookalike-calibrate'],
    difference: 'Saved profiles remain in the workspace. File-based calibration does not update them.',
  },
  {
    task: 'Inspect registration support', browser: ['/registry-support'],
    commands: ['registry-support', 'registry-cohort', 'registrar-route'],
    difference: 'Interactive support tables and local routing or cohort reports use different selections.',
  },
  {
    task: 'Maintain source editions', browser: [],
    commands: ['registry-doctor', 'registry-scaffold', 'sources', 'source-report', 'risk-calibrate'],
    difference: 'Local files, source maintenance and evaluation datasets are not edited by the site.',
  },
  {
    task: 'Review Cases and handoffs', browser: ['/cases'],
    commands: ['case', 'case-pack', 'sharing-review', 'change-packet'],
    difference: 'Commands operate on supplied copies, not a live browser Case. Linked handoff downloads are browser-only.',
  },
  {
    task: 'Inspect an archive or original', browser: ['/dashboard', '/cases'],
    commands: ['verify-artifact', 'inspect-archive'],
    difference: 'Local command verification is not an import. The browser previews selected records before recovery.',
  },
  {
    task: 'Exchange evidence', browser: ['/cases', '/lookup'],
    commands: ['export', 'manifest', 'indicator-set', 'interchange-report', 'oam-export', 'map-observations'],
    difference: 'These commands offer additional conversions; a browser download is not a general interchange reader.',
  },
  {
    task: 'Sign or verify a file signature', browser: [], commands: ['sign-artifact', 'verify-signature'],
    difference: 'Signing material and detached signature checks stay with the local operator.',
  },
  {
    task: 'Review a change or assurance plan', browser: ['/brands', '/monitor?view=timeline'],
    commands: ['domain-control', 'assurance', 'reconcile', 'timeline'],
    difference: 'Stored history is workspace-specific. File-based reconciliation cannot alter a workspace.',
  },
  {
    task: 'Review certificates', browser: ['/monitor?view=certificates', '/lookup'],
    commands: ['ct-search', 'ct-intake', 'certificate-editions'],
    difference: 'A search, an imported observation and a comparison of retained editions are distinct operations.',
  },
  {
    task: 'Plan and run repeated checks', browser: ['/monitor?view=watchlists'],
    commands: ['monitor-once', 'monitor-tick', 'monitor-review', 'watchlist-review', 'domain-feed'],
    difference: 'The console can simulate a plan. A simulation does not start a local run or configure a schedule.',
  },
  {
    task: 'Review saved work', browser: ['/monitor', '/monitor?view=campaigns',
      '/monitor?view=relationships', '/monitor?view=rules'], commands: [],
    difference: 'The review inbox, campaign graph and interactive rule replay require workspace context.',
  },
  {
    task: 'Run local workflows', browser: [], commands: ['workflow-plan', 'workflow-run', 'mcp'],
    difference: 'Local process control and automation do not run in the hosted browser.',
  },
  {
    task: 'Review examples and interpretation', browser: ['/resources', '/examples', '/coverage', '/methodology'],
    commands: [], difference: 'Interactive examples and reference navigation are published resources, not installed commands.',
  },
  {
    task: 'Find command help', browser: ['/cli', '/cli/commands'], commands: ['commands', 'manual'],
    difference: 'The public reference describes the site version; installed help describes your copy.',
  },
  {
    task: 'Check an installation', browser: [], commands: ['completion', 'doctor'],
    difference: 'Shell setup and runtime checks depend on the local installation.',
  },
];

export function checkWorkflowBoundaries(
  manifest: CapabilityManifest,
  destinations?: readonly string[],
  rows = WORKFLOW_BOUNDARIES,
) {
  const commands = new Set(manifest.cliOperations.map(item => item.command));
  const routes = destinations && new Set(destinations);
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.task.trim() || !row.difference.trim() || !(row.browser.length || row.commands.length))
      throw new Error('A workflow needs a name, an entry point and a reason.');
    for (const command of row.commands) {
      if (!commands.delete(command)) throw new Error('Unknown or repeated CLI entry: ' + command);
    }
    for (const route of row.browser) {
      if (routes && !routes.has(route)) throw new Error('Unknown browser entry: ' + route);
      seen.add(route);
    }
  }
  const missing = [...commands, ...(destinations ?? []).filter(route => !seen.has(route))];
  if (missing.length) throw new Error('Unreviewed workflow entries: ' + missing.join(', '));
}
