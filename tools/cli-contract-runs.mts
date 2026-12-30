// Command runs with fixed input. They show what the grammar cannot: the exit status and the JSON or CSV that a command really
// prints. The contract record keeps the result of each run, and an installed package repeats every run that needs no network.

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { RunInstalledCli } from './installed-cli-check.mts';

/** What one run printed: `path type` for each JSON field, or the value itself for a format name, a version or a CSV column. */
export type CliRunContract = Readonly<{ args: readonly string[]; exit: number; fields: readonly string[] }>;

const FIXTURES = 'test/fixtures';
/** Input files that never change, because each belongs to a version that was published. */
const FILES: Readonly<Record<string, string>> = {
  'lookup.json': 'cli-lookup-v3.json',
  'evidence.json': 'lookup-evidence-v31-comparison.json',
  'cases.json': 'case-lifecycle/case-export-v24.json',
  'lists.json': 'cli-release-3.0.0/watchlists-v9.json',
  'earlier-lists.json': 'cli-release-2.14.0/watchlists-v7.json',
  'monitor-state.json': 'cli-release-2.14.0/monitor-state-v1.json',
  'control-input.json': 'cli-domain-control-review-input-v3.json',
  'calibration.json': 'risk-calibration-dataset-v3.json',
};
const candidate = (watchlists: unknown) => ({
  schema: 'whoisleuth.candidate-watch-input', version: 1, watchlists,
  selection: {
    name: 'Contract review', brandProfileId: 'example-brand', priority: 'p2', reason: 'Review the exact match before collection.',
    candidates: [{
      domain: 'contract.example', matches: [{ brandProfileId: 'example-brand', ruleKey: 'keyword:example', term: 'example', reason: 'Selected exact keyword' }],
      sources: [{ source: 'Imported record', revision: 'fixture-1', observedHostname: 'login.contract.example', sourceFirstObservedAt: '2000-01-01T00:00:00.000Z',
        sourceLastObservedAt: '2000-01-02T00:00:00.000Z', firstLocalObservedAt: '2000-01-03T00:00:00.000Z', completeness: 'partial', gap: 'The interval is not continuous.' }],
    }],
  },
});
const plan = (watchlists: unknown) => ({ schema: 'whoisleuth.monitoring-plan.input', version: 2, watchlists, purpose: 'registration', intervalHours: 24 });

const SERVERS = ['ns1.example.net', 'ns2.example.net'];
const nameservers = { schema: 'whoisleuth.nameserver-preflight.input', version: 1, domain: 'example.test', intendedNameservers: SERVERS,
  observations: SERVERS.map((nameserver, index) => ({ nameserver, state: index ? 'partial' : 'observed', source: 'supplied record', observedAt: '2026-10-29T00:00:00.000Z',
    addresses: [`8.8.${index}.8`], authoritative: true, servedNameservers: SERVERS, soaPrimary: SERVERS[0], soaSerial: 1 })) };

/** `collects`: the run would use the network, so it runs only here, with a saved answer in place of the collector. */
type Run = Readonly<{ line: string; exit?: number; diagnostics?: RegExp; collects?: boolean }>;
/** A word with a file ending names a file in the folder of the run. */
const RUNS: Readonly<Record<string, string | Run>> = {
  'command catalogue': 'commands --json',
  'runtime report': 'doctor --json',
  'runtime summary': 'doctor --summary-json',
  'upgrade report': 'doctor --upgrade-from 2.14.0 --json',
  'Lookup plan': 'lookup example.test --deep --plan --json',
  'Bulk plan': 'bulk domains.txt --plan --json',
  'scan plan': 'discover-scan example.test --scan-limit 2 --plan --json',
  'candidate list': 'discover example.test --families character_omission --tlds test --json',
  'registry support': 'registry-support example.test --json',
  'registrar route': 'registrar-route --json',
  'workflow plan': 'workflow-plan domain-triage example.test --json',
  'workflow list': 'workflow-plan --list --json',
  'saved Lookup': 'view lookup.json --json',
  'Lookup evidence': 'export lookup.json',
  'evidence verification': 'verify-artifact evidence.json --json',
  'Lookup comparison': 'diff lookup.json later.json --json',
  'Lookup timeline': 'timeline lookup.json later.json --json',
  'field history': 'timeline lookup.json later.json --field registrar --json',
  'source reconciliation': 'reconcile lookup.json later.json --json',
  'Case summary': 'case show cases.json --json',
  'message headers': 'mail-headers message.eml --json',
  'domain control review': 'domain-control control-input.json --json',
  'risk calibration': 'risk-calibrate calibration.json --json',
  'nameserver review': 'review-evidence nameservers.json --json',
  'nameserver review with incomplete evidence': { line: 'review-evidence nameservers.json --quiet --strict-exit', exit: 4 },
  'Watchlist plan': 'watchlist-review plan selection.json --json',
  'Watchlist export': 'watchlist-review export selection.json --json',
  'Watchlist export from version 7': 'watchlist-review export earlier-selection.json --json',
  'monitoring preview': 'monitor-tick plan.json --json',
  'monitoring state preview': 'monitor-tick earlier-plan.json --state monitor-state.json --preview-state --json',
  'monitoring cycle with nothing due': { line: 'monitor-tick earlier-plan.json --state waiting-state.json --approve-network --json', diagnostics: /\S/u },
  'monitoring review': 'monitor-review monitor-state.json --json',
  'Lookup': { line: 'lookup example.test --json', collects: true },
  'Bulk result': { line: 'bulk domains.txt --json', collects: true },
  'Bulk lines': { line: 'bulk domains.txt --jsonl', collects: true },
  'Bulk table': { line: 'bulk domains.txt --csv', collects: true },
  'Bulk table with metadata': { line: 'bulk domains.txt --csv-with-metadata', collects: true },
  'scan result': { line: 'discover-scan example.test --scan-limit 2 --json', collects: true },
  'scan lines': { line: 'discover-scan example.test --scan-limit 2 --jsonl', collects: true },
  'scan table': { line: 'discover-scan example.test --scan-limit 2 --csv', collects: true },
  'unknown option': { line: 'diff lookup.json later.json --unknown', exit: 2, diagnostics: /\S/u },
  'missing file': { line: 'view missing.json --json', exit: 2, diagnostics: /\S/u },
  'invalid artefact': { line: 'verify-artifact message.json --json', exit: 3, diagnostics: /\S/u },
};
const runOf = (name: string): Run => { const run = RUNS[name]!; return typeof run === 'string' ? { line: run } : run; };
export const isOfflineRun = (name: string): boolean => name in RUNS && !runOf(name).collects;

/** Put the input of every run into an empty folder. */
export async function writeContractInputs(repositoryRoot: string, directory: string): Promise<void> {
  const save = (name: string, value: unknown) => writeFile(path.join(directory, name), typeof value === 'string' ? value : JSON.stringify(value), { mode: 0o600, flag: 'wx' });
  const contents: Record<string, any> = {};
  for (const [name, source] of Object.entries(FILES)) {
    const text = await readFile(path.join(repositoryRoot, FIXTURES, source), 'utf8');
    await save(name, text);
    contents[name] = JSON.parse(text);
  }
  const { exportedAt: _time, ...lists } = contents['lists.json'], state = contents['monitor-state.json'];
  await save('later.json', { ...contents['lookup.json'], generatedAt: '2026-10-30T00:00:00.000Z' });
  await save('domains.txt', 'example.test\nexample.org\n');
  await save('message.eml', 'Authentication-Results: mx.example.test; spf=pass; dkim=pass; dmarc=pass\r\nFrom: sender@example.test\r\n\r\n');
  await save('message.json', { message: 'No artefact' });
  await save('nameservers.json', nameservers);
  await save('selection.json', candidate(lists));
  await save('earlier-selection.json', candidate(contents['earlier-lists.json']));
  await save('plan.json', plan(lists));
  await save('earlier-plan.json', plan(contents['earlier-lists.json']));
  // The next check is far away, so an approved cycle has nothing to collect at any time that the run can happen.
  await save('waiting-state.json', { ...state, scheduler: { ...state.scheduler, watchlists: state.scheduler.watchlists.map((list: object) => ({ ...list, nextRunAt: '2999-01-01T00:00:00.000Z' })) } });
}

const typeOf = (value: unknown) => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
const DEPTH = 2;
/** The fields of a JSON document, down to two levels. Entries of a list count as one field with every type that occurs. */
export function jsonFields(document: unknown): string[] {
  const found = new Map<string, Set<string>>();
  const add = (at: string, text: string) => found.set(at, (found.get(at) ?? new Set()).add(text));
  const visit = (value: unknown, at: string, depth: number): void => {
    if (Array.isArray(value)) { for (const item of value) { add(`${at}[]`, typeOf(item)); visit(item, `${at}[]`, depth); } return; }
    if (!value || typeof value !== 'object' || depth === DEPTH) return;
    for (const [key, item] of Object.entries(value)) {
      const name = at ? `${at}.${key}` : key, isVersion = /^(?:schema|version|schemaVersion)$/u.test(key) && (typeof item === 'number' || String(item).startsWith('whoisleuth.'));
      add(name, isVersion ? `= ${item}` : typeOf(item));
      visit(item, name, depth + 1);
    }
  };
  visit(document, '', 0);
  return [...found].map(([at, types]) => `${at} ${[...types].sort().join('|')}`).sort();
}

/** The fields of a result. A line of JSON Lines counts as an entry of a list, and a CSV column has a fixed place. */
function resultFields(args: readonly string[], text: string): string[] {
  if (args.some(word => word.startsWith('--csv'))) return text.split(/\r?\n/u)[0]!.split(',').map((column, index) => `columns[${index}] = ${column}`);
  return jsonFields(args.includes('--jsonl') ? text.trim().split('\n').map(line => JSON.parse(line)) : JSON.parse(text));
}

/** Run every example, or the offline ones, and return what each printed. `run` fails when an exit status or the diagnostics differ. */
export async function runContractExamples(directory: string, run: RunInstalledCli, offlineOnly = false): Promise<Record<string, CliRunContract>> {
  const result: Record<string, CliRunContract> = {};
  for (const name of Object.keys(RUNS).filter(item => !offlineOnly || isOfflineRun(item))) {
    const { line, exit = 0, diagnostics } = runOf(name), args = line.split(' ');
    const stdout = await run(args.map(word => /\.(?:json|txt|eml)$/u.test(word) ? path.join(directory, word) : word), `contract ${name}`, exit, diagnostics);
    if (exit && stdout) throw new TypeError(`The contract run "${name}" printed a result with exit status ${exit}.`);
    result[name] = { args, exit, fields: exit ? [] : resultFields(args, stdout) };
  }
  return result;
}

/** Fields that a recorded run printed and a later one does not, or not in the same way. Further fields are fine. */
export function runBreaks(name: string, before: CliRunContract, after: CliRunContract | undefined): string[] {
  if (!after) return [`the run "${name}" is gone`];
  if (before.args.join(' ') !== after.args.join(' ')) return [`the run "${name}" is no longer "whoisleuth ${before.args.join(' ')}"`];
  if (before.exit !== after.exit) return [`"whoisleuth ${before.args.join(' ')}" exits ${after.exit}, not ${before.exit}`];
  const split = (field: string) => { const at = field.lastIndexOf(' ', field.includes(' = ') ? field.lastIndexOf(' = ') : undefined); return [field.slice(0, at), field.slice(at + 1)] as const; };
  const now = new Map(after.fields.map(split));
  return before.fields.flatMap(field => {
    const [at, type] = split(field), found = now.get(at);
    if (found === undefined) return [`"whoisleuth ${before.args.join(' ')}" no longer prints ${at}`];
    // A value that was not known can become known. Any other new type would surprise a script.
    const allowed = type.startsWith('=') ? found === type : type === 'null' || found.split('|').every(item => type.split('|').includes(item));
    return allowed ? [] : [`"whoisleuth ${before.args.join(' ')}" prints ${at} as ${found.replace('= ', '')}, not ${type.replace('= ', '')}`];
  });
}
